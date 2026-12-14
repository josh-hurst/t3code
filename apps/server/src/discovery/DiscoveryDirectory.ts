import type {
  DiscoveryGoal,
  DiscoveryGoalId,
  DiscoveryLinkedThread,
  EnvironmentId,
  DiscoveryIdeaId,
  DiscoveryNavigation,
  DiscoveryThread,
  ProjectId,
  PeerLinkThreadDirectory,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import type { PeerMcpClient } from "../peer/PeerMcpClient.ts";
import type { PeerThreadRelay } from "../peer/PeerThreadRelay.ts";
import type * as SqlClient from "effect/sql/SqlClient";
import { discoveryPacket } from "./DiscoveryAccess.ts";
import { OrchestratorMcpThreadBackgroundTask, ThreadId } from "@t3tools/contracts";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";

// Older coordinators could finish before their first write to the board. Only
// recognize their assignment, never a keyword in a title or a later reply.
export function discoveryAssignment(opening: string) {
  return (
    discoveryPacket(opening) !== undefined ||
    /^(?:You are the coordinator of one hill climb in this project\. The climb's slug is |You are the dedicated subject deputy for the [\w-]+ candidate search .{0,180} under Discovery campaign, goal |Import these threads into this project's Discovery board\.)/.test(
      opening,
    )
  );
}

export const directoryFor = Effect.fn("DiscoveryBoard.directoryFor")(function* (
  sql: SqlClient.SqlClient,
  projectId: ProjectId,
  goals: ReadonlyArray<DiscoveryGoal>,
  details: boolean,
) {
  const leads = new Set(goals.flatMap((goal) => (goal.leadThreadId ? [goal.leadThreadId] : [])));
  const deputies = new Set(
    goals.flatMap((goal) => (goal.deputyThreadId ? [goal.deputyThreadId] : [])),
  );
  const known = new Set([...leads, ...deputies]);
  const assigned = new Map<ThreadId, DiscoveryGoalId>();
  const withLead = goals.filter((g) => g.leadThreadId !== null);
  const sole = goals.length === 1 ? goals[0] : withLead.length === 1 ? withLead[0] : undefined;
  for (const goal of goals) {
    if (goal.leadThreadId) assigned.set(goal.leadThreadId, goal.id);
    if (goal.deputyThreadId) assigned.set(goal.deputyThreadId, goal.id);
  }
  const ideas = new Map<ThreadId, Set<DiscoveryIdeaId>>();
  const links = yield* sql<{
    readonly id: ThreadId | null;
    readonly idea: DiscoveryIdeaId | null;
    readonly goal: DiscoveryGoalId | null;
  }>`
    SELECT thread_id AS id, NULL AS idea, goal_id AS goal FROM tide_discovery_goal_threads WHERE project_id=${projectId}
    UNION ALL SELECT r.thread_id, r.idea_id, json_extract(i.payload_json,'$.goalId')
      FROM tide_discovery_idea_threads r LEFT JOIN tide_discovery_ideas i USING(project_id,idea_id)
      WHERE r.project_id=${projectId}
    UNION ALL SELECT json_extract(payload_json,'$.threadId'), idea_id, json_extract(payload_json,'$.goalId') FROM tide_discovery_ideas WHERE project_id=${projectId}
    UNION ALL SELECT json_extract(payload_json,'$.threadId'), NULL, json_extract(payload_json,'$.goalId') FROM tide_discovery_items WHERE project_id=${projectId}
  `;
  for (const row of links) {
    if (!row.id) continue;
    known.add(row.id);
    if (row.goal && !assigned.has(row.id)) assigned.set(row.id, row.goal);
    if (!row.idea) continue;
    const ids = ideas.get(row.id) ?? new Set<DiscoveryIdeaId>();
    ids.add(row.idea);
    ideas.set(row.id, ids);
  }
  // A historical assignment can reference another project. Include just that
  // conversation in the board without changing its home in the sidebar.
  const scope =
    details && known.size
      ? sql`(t.project_id=${projectId} OR ${sql.in("thread_id", [...known])})`
      : sql`t.project_id=${projectId}`;
  const rows = yield* sql<{
    readonly id: ThreadId;
    readonly external: number;
    readonly parent: ThreadId | null;
    readonly child: number;
    readonly side: number;
    readonly title: string;
    readonly model: string | null;
    readonly settled: string | null;
    readonly listed: number;
    readonly updated: string;
    readonly opening: string | null;
    readonly status: string | null;
  }>`
    SELECT t.thread_id AS id, t.project_id != ${projectId} AS external, ${details ? sql`t.title` : sql`''`} AS title, t.updated_at AS updated,
      ${details ? sql`(SELECT r.status FROM orchestration_v2_projection_runs r WHERE r.thread_id=t.thread_id ORDER BY r.ordinal DESC LIMIT 1)` : sql`NULL`} AS status,
      CASE WHEN json_extract(t.payload_json,'$.lineage.relationshipToParent') = 'subagent'
           OR json_extract(t.payload_json,'$.lineage.sideChat')
        THEN json_extract(t.payload_json,'$.lineage.parentThreadId')
        ELSE json_extract(t.payload_json,'$.nestedUnder') END AS parent,
      ${details ? sql`json_extract(t.payload_json,'$.modelSelection.model')` : sql`NULL`} AS model,
      json_extract(t.payload_json,'$.settledAt') AS settled,
      json_extract(t.payload_json,'$.settledOverride') = 'settled'
        AND json_type(t.payload_json, '$.delegatedFrom') IS NOT 'object'
        AND json_extract(t.payload_json, '$.lineage.workflowStep') IS NOT 1 AS listed,
      json_extract(t.payload_json,'$.lineage.relationshipToParent') = 'subagent' AS child,
      json_extract(t.payload_json,'$.lineage.sideChat') AS side,
      CASE WHEN t.project_id=${projectId} AND json_extract(t.payload_json,'$.lineage.parentThreadId') IS NULL THEN (
        SELECT substr(json_extract(m.payload_json,'$.text'),1,384)
        FROM orchestration_v2_projection_messages m WHERE m.thread_id=t.thread_id AND m.role='user'
        ORDER BY m.created_at,m.message_id LIMIT 1
      ) END AS opening
    FROM orchestration_v2_projection_threads t
    WHERE ${scope} AND t.archived_at IS NULL AND t.deleted_at IS NULL
  `;
  const children = new Map<ThreadId, ThreadId[]>();
  const directors = new Set<ThreadId>();
  for (const row of rows) {
    if (row.opening && discoveryAssignment(row.opening)) {
      known.add(row.id);
      if (!assigned.has(row.id) && !row.parent && sole) assigned.set(row.id, sole.id);
      if (discoveryPacket(row.opening) === "director") directors.add(row.id);
    }
    if (row.parent && !row.external) {
      const list = children.get(row.parent) ?? [];
      list.push(row.id);
      children.set(row.parent, list);
    }
  }
  // Set iteration visits additions, so arbitrarily deep trees cost a single traversal.
  for (const parent of known) for (const child of children.get(parent) ?? []) known.add(child);
  const members = rows.filter((row) => known.has(row.id));
  const visible = new Set(members.map((row) => row.id));
  const settledRoots = members.flatMap((row) =>
    row.listed && row.settled && !row.child && !row.side ? [{ id: row.id, at: row.settled }] : [],
  );
  const navigation: DiscoveryNavigation = {
    ...(settledRoots.length && { settledRoots }),
    projectId,
    leads: [...leads].filter((id) => visible.has(id)),
    deputies: [...deputies].filter((id) => visible.has(id)),
    roots: members
      .filter((row) => !row.child || !row.parent || !visible.has(row.parent))
      .map((row) => row.id),
    total: members.length,
  };
  const threads: DiscoveryThread[] = details
    ? members.map((row): DiscoveryThread => ({
        id: row.id,
        ...(row.external && { external: true }),
        ...(assigned.has(row.id) && { goalId: assigned.get(row.id)! }),
        status:
          row.status === null
            ? row.settled
              ? "finished"
              : "idle"
            : ["starting", "queued", "preparing", "running", "waiting"].includes(row.status)
              ? "running"
              : "finished",
        title: row.title,
        updatedAt: row.updated,
        ...(row.model && { model: row.model }),
        ...(row.settled && { settled: true }),
        role: leads.has(row.id)
          ? "lead"
          : deputies.has(row.id)
            ? "deputy"
            : directors.has(row.id)
              ? "director"
              : row.side
                ? "side_chat"
                : row.child
                  ? "worker"
                  : "standalone",
        ideaIds: [...(ideas.get(row.id) ?? [])],
        ...(!row.external && row.parent && visible.has(row.parent) && { parentId: row.parent }),
      }))
    : [];
  return { navigation, threads, visible };
});

const activity = Schema.Struct({
  threads: Schema.Array(
    Schema.Struct({
      threadId: ThreadId,
      parentThreadId: Schema.optionalKey(Schema.NullOr(ThreadId)),
      relationshipToParent: Schema.optionalKey(Schema.NullOr(Schema.String)),
      model: Schema.String,
      title: Schema.String,
      updatedAt: Schema.String,
      status: Schema.String,
      blockedOnThreadWait: Schema.optionalKey(Schema.Boolean),
      pendingBackgroundTasks: Schema.optionalKey(Schema.Array(OrchestratorMcpThreadBackgroundTask)),
    }),
  ),
  nextCursor: Schema.NullOr(Schema.Number),
});
const running = Effect.fn("DiscoveryBoard.linkedActivity")(function* (
  client: PeerMcpClient["Service"],
  environmentId: EnvironmentId,
) {
  const current = new Map<ThreadId, PeerLinkThreadDirectory[number]>();
  let cursor = 0;
  while (true) {
    const page = yield* client.call({
      environmentId,
      tool: "t3_thread_list",
      limits: { runtimeMode: "approval-required", interactionMode: "plan" },
      arguments: {
        allProjects: true,
        includeSubagents: true,
        statuses: ["starting", "queued", "preparing", "running", "waiting"],
        limit: 100,
        cursor,
      },
      success: activity,
    });
    for (const thread of page.threads) {
      const waiting =
        thread.blockedOnThreadWait ||
        (thread.status === "waiting" &&
          backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? []));
      current.set(thread.threadId, {
        id: thread.threadId,
        model: thread.model,
        title: thread.title,
        updatedAt: thread.updatedAt,
        status: waiting ? "idle" : "running",
        pending: false,
        ...(thread.relationshipToParent === "subagent" &&
          thread.parentThreadId && { parentId: thread.parentThreadId }),
      });
    }
    if (page.nextCursor === null) return current;
    if (page.nextCursor <= cursor) return undefined;
    cursor = page.nextCursor;
  }
});

export const linkedDirectory = Effect.fn("DiscoveryBoard.linkedDirectory")(function* (
  sql: SqlClient.SqlClient,
  projectId: ProjectId,
  members: ReadonlySet<ThreadId>,
  client?: PeerMcpClient["Service"],
  relay?: Pick<PeerThreadRelay["Service"], "directory">,
) {
  const tasks = yield* sql<{
    parent: ThreadId;
    id: ThreadId;
    environmentId: EnvironmentId;
    machine: string;
    title: string | null;
    model: string | null;
    updated: string;
    status: string;
    registered: number;
    opening: string | null;
  }>`
    SELECT a.thread_id AS parent, a.status, a.updated_at AS updated,
      (instr(a.subagent_id,'remote-delegate%3Adiscovery-')>0 OR
        instr(a.subagent_id,'command%3Amcp%3Adiscovery%253A')>0) AS registered,
      substr(json_extract(a.payload_json,'$.prompt'),1,384) AS opening,
      json_extract(a.payload_json,'$.remoteChild.threadId') AS id,
      json_extract(a.payload_json,'$.remoteChild.environmentId') AS environmentId,
      json_extract(a.payload_json,'$.remoteChild.label') AS machine,
      coalesce(json_extract(a.payload_json,'$.remoteChild.title'),json_extract(a.payload_json,'$.title')) AS title,
      coalesce(json_extract(a.payload_json,'$.executedModel'),json_extract(a.payload_json,'$.model')) AS model
    FROM orchestration_v2_projection_subagents a JOIN orchestration_v2_projection_threads t ON a.thread_id=t.thread_id
    WHERE t.project_id=${projectId} AND a.origin='app_owned' AND a.child_thread_id IS NULL
      AND json_type(a.payload_json,'$.remoteChild')='object'
    ORDER BY a.started_at, a.updated_at, a.subagent_id
  `;
  const groups = new Map<EnvironmentId, Map<ThreadId, (typeof tasks)[number]>>();
  for (const task of tasks) {
    if (!members.has(task.parent)) continue;
    const rows = groups.get(task.environmentId) ?? new Map<ThreadId, typeof task>();
    const previous = rows.get(task.id);
    if (!previous && !task.registered && !discoveryAssignment(task.opening ?? "")) continue;
    rows.set(task.id, {
      ...task,
      parent: previous?.parent ?? task.parent,
      title: previous?.title ?? task.title,
    });
    groups.set(task.environmentId, rows);
  }
  // Only known assignments can become rows. The live set catches a worker that restarted
  // on its original thread. A missing link can never turn its last receipt into a live count.
  const byMachine = yield* Effect.forEach(
    groups,
    ([environmentId, rows]) =>
      Effect.gen(function* () {
        const roster = relay
          ? yield* relay.directory({ environmentId, roots: [...rows.keys()] }).pipe(
              Effect.timeout(Duration.seconds(6)),
              Effect.catch((error) =>
                Effect.succeed(
                  error._tag === "PeerLinkThreadReadError" && error.reason === "incompatible"
                    ? ("legacy" as const)
                    : undefined,
                ),
              ),
            )
          : "legacy";
        // Older hosts only list active jobs. Use the local terminal receipt only
        // after such a host has confirmed that the conversation is no longer active.
        const live =
          roster === "legacy" && client
            ? yield* running(client, environmentId).pipe(
                Effect.timeout(Duration.seconds(6)),
                Effect.orElseSucceed(() => undefined),
              )
            : undefined;
        const byId =
          live ?? new Map((roster === "legacy" ? [] : (roster ?? [])).map((t) => [t.id, t]));
        const children = new Map<ThreadId, ThreadId[]>();
        for (const t of byId.values()) {
          if (!t.parentId || rows.has(t.id)) continue;
          const ids = children.get(t.parentId) ?? [];
          ids.push(t.id);
          children.set(t.parentId, ids);
        }
        const result = new Map<ThreadId, DiscoveryLinkedThread>();
        for (const task of rows.values()) {
          const current = byId.get(task.id);
          const model = current?.model ?? task.model;
          const finished =
            live && ["completed", "failed", "cancelled", "interrupted"].includes(task.status);
          result.set(task.id, {
            id: task.id,
            environmentId,
            machine: task.machine,
            parentId: task.parent,
            role: "worker",
            title: current?.title || task.title || task.id,
            updatedAt: current?.updatedAt ?? task.updated,
            ideaIds: [],
            ...(model && { model }),
            pending: current?.pending ?? false,
            status: current?.status ?? (finished ? "finished" : "unknown"),
          });
        }
        for (const [parentId, parent] of result)
          for (const id of children.get(parentId) ?? []) {
            if (result.has(id)) continue;
            const t = byId.get(id)!;
            result.set(id, {
              ...t,
              environmentId,
              machine: parent.machine,
              parentId,
              parentEnvironmentId: environmentId,
              role: "worker",
              ideaIds: [],
            });
          }
        return [...result.values()];
      }),
    { concurrency: 4 },
  );
  return byMachine.flat();
});
