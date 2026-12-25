// What is at work in a project now, read from the threads themselves. Nobody reports it, so a
// thread that stopped is gone from the list.
import {
  DiscoveryError,
  type DiscoveryHelper,
  DiscoveryMachineLoad,
  type DiscoveryRunning,
  type DiscoveryRunningResult,
  EnvironmentId,
  ModelSelection,
  type OrchestrationV2DomainEvent,
  type PeerLinkThreadDirectory,
  type ProjectId,
  ThreadId,
  ThreadProgress,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as PeerThreadRelay from "../peer/PeerThreadRelay.ts";
import * as HostResources from "../resourceTelemetry/HostResources.ts";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { effortOf } from "./DiscoveryEngine.ts";
import { DiscoveryStore } from "./DiscoveryStore.ts";

/** What a thread is doing changes without an event of its own, so it is read again this often. */
const REFRESH = Duration.seconds(15);
const BATCH = Duration.millis(250);
const LINK_TIMEOUT = Duration.seconds(5);
const LOAD_REFRESH = Duration.minutes(1);

const { environmentId: _environmentId, ...load } = DiscoveryMachineLoad.fields;
const RemoteMachine = Schema.Struct({ machine: Schema.optionalKey(Schema.Struct(load)) });
const gigabytes = (bytes: number) => Math.round(bytes / 1e8) / 10;

const RemoteChild = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  label: Schema.optionalKey(Schema.String),
  title: Schema.optionalKey(Schema.String),
});
const decodeRemote = Schema.decodeUnknownOption(Schema.fromJsonString(RemoteChild));
const decodeModel = Schema.decodeUnknownOption(Schema.fromJsonString(ModelSelection));
const decodeProgress = Schema.decodeUnknownOption(Schema.fromJsonString(ThreadProgress));

const modelOf = (json: string | null) => {
  const model = Option.getOrUndefined(decodeModel(json));
  const effort = model === undefined ? undefined : effortOf(model);
  return {
    ...(model === undefined ? {} : { model: model.model }),
    ...(effort === undefined ? {} : { effort }),
  };
};

const starts = new Set<OrchestrationV2DomainEvent["type"]>([
  "run.created",
  "run.updated",
  "subagent.updated",
  "runtime-request.updated",
]);

export class DiscoveryActivity extends Context.Service<
  DiscoveryActivity,
  {
    readonly read: (
      projectId: ProjectId,
    ) => Effect.Effect<ReadonlyArray<DiscoveryRunning>, DiscoveryError>;
    /** The list now and each time it changes, for as long as someone looks at it. */
    readonly watch: (projectId: ProjectId) => Stream.Stream<DiscoveryRunningResult, DiscoveryError>;
  }
>()("t3/discovery/DiscoveryActivity") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* DiscoveryStore;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const relay = yield* PeerThreadRelay.PeerThreadRelay;
  const links = yield* PeerLinks.PeerLinks;
  const peers = yield* PeerMcpClient.PeerMcpClient;
  const host = yield* HostResources.HostResources;

  const loadHere = host.read.pipe(
    Effect.map((now): DiscoveryMachineLoad => ({
      cpuCount: now.cpuCount,
      cpuUsedPercent: now.cpuUtilization === null ? null : Math.round(now.cpuUtilization * 100),
      memoryAvailableGb: gigabytes(now.availableMemoryBytes),
      memoryTotalGb: gigabytes(now.totalMemoryBytes),
    })),
  );
  const loadThere = (environmentId: EnvironmentId) =>
    peers
      .call({
        environmentId,
        tool: "t3_environment_read",
        arguments: {},
        limits: { runtimeMode: "approval-required", interactionMode: "default" },
        success: RemoteMachine,
      })
      .pipe(
        Effect.timeout(LINK_TIMEOUT),
        Effect.map(({ machine }): ReadonlyArray<DiscoveryMachineLoad> =>
          machine === undefined ? [] : [{ ...machine, environmentId }],
        ),
        Effect.orElseSucceed((): ReadonlyArray<DiscoveryMachineLoad> => []),
      );
  /** This machine first, then each linked one that answers. */
  const readLoads = links.names.pipe(
    Effect.orElseSucceed(() => []),
    Effect.flatMap((linked) =>
      Effect.all(
        [
          loadHere,
          Effect.forEach(linked, (link) => loadThere(link.environmentId), {
            concurrency: "unbounded",
          }),
        ],
        {
          concurrency: "unbounded",
        },
      ),
    ),
    Effect.map(([here, there]) => [here, ...there.flat()]),
  );

  const read = Effect.fn("DiscoveryActivity.read")(
    function* (projectId: ProjectId) {
      const rows: Array<DiscoveryRunning> = [];
      /** The row each thread belongs to, so an agent's helpers count for it. */
      const rowOf = new Map<string, string>();
      const helpers = new Map<string, Array<DiscoveryHelper>>();
      /** The helper each thread is, for the ones it started itself. */
      const helperOf = new Map<string, string>();
      const addHelper = (rowId: string, parent: string, helper: DiscoveryHelper) => {
        const parentId = helperOf.get(parent);
        if (helper.threadId !== undefined) helperOf.set(helper.threadId, helper.id);
        const own = helpers.get(rowId) ?? [];
        own.push({ ...helper, ...(parentId === undefined ? {} : { parentId }) });
        helpers.set(rowId, own);
      };

      for (const session of yield* store.sessions(projectId, "running")) {
        const idea =
          session.ideaId === undefined ? undefined : yield* store.idea(projectId, session.ideaId);
        const { threadId, environmentId, researcher } = session;
        rows.push({
          id: session.id,
          kind: session.kind,
          title: idea?.title ?? session.title ?? "",
          startedAt: session.startedAt,
          ...(session.ideaId === undefined ? {} : { ideaId: session.ideaId }),
          ...(threadId === undefined ? {} : { threadId }),
          ...(environmentId === undefined ? {} : { environmentId }),
          ...(researcher?.machine?.label === undefined
            ? {}
            : { machine: researcher.machine.label }),
          ...(session.model === undefined ? {} : { model: session.model }),
          ...(session.effort === undefined ? {} : { effort: session.effort }),
          ...(session.windingDown === true ? { windingDown: true } : {}),
        });
        if (threadId !== undefined) rowOf.set(threadId, session.id);
      }
      const engineRows = new Set(rows.map((row) => row.id));
      const ideaOf = new Map(
        (yield* store.threads(projectId)).map((link) => [link.threadId, link.ideaId]),
      );

      const tasks = yield* sql<{
        readonly id: string;
        readonly parent: ThreadId;
        readonly child: ThreadId | null;
        readonly startedAt: string;
        readonly title: string | null;
        readonly prompt: string | null;
        readonly remote: string | null;
        readonly model: string | null;
        readonly native: string | null;
        readonly progress: string | null;
      }>`
      SELECT task.subagent_id AS id, task.thread_id AS parent, task.child_thread_id AS child,
        COALESCE(task.started_at, task.updated_at) AS "startedAt",
        json_extract(task.payload_json, '$.title') AS title,
        substr(json_extract(task.payload_json, '$.prompt'), 1, 400) AS prompt,
        json_extract(task.payload_json, '$.remoteChild') AS remote,
        json_extract(task.payload_json, '$.modelSelection') AS model,
        CASE task.origin WHEN 'provider_native'
          THEN COALESCE(json_extract(task.payload_json, '$.model'), '') END AS native,
        json_extract(parent.payload_json, '$.progress') AS progress
      FROM orchestration_v2_projection_subagents task
      JOIN orchestration_v2_projection_threads parent ON parent.thread_id = task.thread_id
      WHERE task.status = 'running'
        AND parent.project_id = ${projectId} AND parent.deleted_at IS NULL
      ORDER BY "startedAt"
    `;
      const seen = (task: (typeof tasks)[number]) => {
        const remote = Option.getOrUndefined(decodeRemote(task.remote));
        const threadId = remote?.threadId ?? task.child ?? undefined;
        const doing = Option.getOrUndefined(decodeProgress(task.progress))?.agents.find(
          (agent) => agent.subagentId === task.id,
        )?.line;
        const opening = task.prompt
          ?.split("\n")
          .map((line) => line.replace(/^[#\s]+/, "").trim())
          .find((line) => line !== "");
        return {
          id: task.id,
          title: task.title ?? remote?.title ?? opening ?? "",
          ...(threadId === undefined ? {} : { threadId }),
          ...(remote === undefined ? {} : { environmentId: remote.environmentId }),
          ...(remote?.label === undefined ? {} : { machine: remote.label }),
          ...(task.native ? { model: task.native } : {}),
          ...modelOf(task.model),
          ...(doing === undefined ? {} : { doing }),
        };
      };
      const startUnder = (task: (typeof tasks)[number], under: string) => {
        const { effort: _effort, machine: _machine, ...helper } = seen(task);
        addHelper(under, task.parent, helper);
        if (helper.threadId !== undefined) rowOf.set(helper.threadId, under);
      };
      // A task starts after the one that handed it out, so its row is known by then.
      for (const task of tasks) {
        if (task.native !== null) continue;
        const under = rowOf.get(task.parent);
        if (under !== undefined) {
          startUnder(task, under);
          continue;
        }
        const row = seen(task);
        const ideaId = row.threadId === undefined ? undefined : ideaOf.get(row.threadId);
        if (row.threadId !== undefined) rowOf.set(row.threadId, task.id);
        rows.push({
          ...row,
          kind: "task",
          startedAt: task.startedAt,
          ...(ideaId == null ? {} : { ideaId }),
        });
      }

      const working = yield* sql<{
        readonly id: ThreadId;
        readonly title: string;
        readonly startedAt: string;
        readonly model: string | null;
      }>`
      SELECT thread.thread_id AS id, thread.title AS title, MIN(run.requested_at) AS "startedAt",
        json_extract(thread.payload_json, '$.modelSelection') AS model
      FROM orchestration_v2_projection_runs run
      JOIN orchestration_v2_projection_threads thread ON thread.thread_id = run.thread_id
      WHERE run.status IN ('preparing', 'queued', 'starting', 'running', 'waiting')
        AND thread.project_id = ${projectId} AND thread.deleted_at IS NULL
        AND json_extract(thread.payload_json, '$.lineage.relationshipToParent') IS NOT 'subagent'
      GROUP BY thread.thread_id
    `;
      for (const thread of working) {
        if (rowOf.has(thread.id)) continue;
        rowOf.set(thread.id, thread.id);
        const ideaId = ideaOf.get(thread.id);
        rows.push({
          id: thread.id,
          kind: "chat",
          title: thread.title,
          threadId: thread.id,
          startedAt: thread.startedAt,
          ...(ideaId == null ? {} : { ideaId }),
          ...modelOf(thread.model),
        });
      }

      // An agent's own subagents are never a row of their own, so every row is known by now.
      for (const task of tasks) {
        const under = task.native === null ? undefined : rowOf.get(task.parent);
        if (under !== undefined) startUnder(task, under);
      }

      const machines = Map.groupBy(
        rows.filter((row) => row.environmentId !== undefined && row.threadId !== undefined),
        (row) => row.environmentId!,
      );
      const there = new Map<EnvironmentId, PeerLinkThreadDirectory | undefined>();
      yield* Effect.forEach(
        machines,
        ([environmentId, onIt]) =>
          relay.directory({ environmentId, roots: onIt.flatMap((row) => row.threadId ?? []) }).pipe(
            Effect.timeout(LINK_TIMEOUT),
            Effect.orElseSucceed(() => undefined),
            Effect.map((directory) => there.set(environmentId, directory)),
          ),
        { concurrency: "unbounded", discard: true },
      );

      const running: Array<DiscoveryRunning> = [];
      for (const row of rows) {
        let live: { readonly doing?: string | undefined; readonly asks: boolean } | undefined;
        const working = helpers.get(row.id) ?? [];
        let idle = false;
        if (row.environmentId !== undefined) {
          const directory = there.get(row.environmentId);
          const thread = directory?.find((one) => one.id === row.threadId);
          // The task here only learns that it ended once its machine reports back.
          if (row.kind === "task" && thread?.status === "finished") continue;
          const below = new Set(row.threadId === undefined ? [] : [row.threadId]);
          for (const one of directory ?? []) {
            if (one.parentId === undefined || !below.has(one.parentId)) continue;
            below.add(one.id);
            if (one.status !== "running" || working.some((other) => other.threadId === one.id))
              continue;
            working.push({
              id: one.id,
              title: one.title,
              threadId: one.id,
              environmentId: row.environmentId,
              model: one.model,
              ...(one.parentId === row.threadId ? {} : { parentId: one.parentId }),
              ...(one.doing === undefined ? {} : { doing: one.doing }),
            });
          }
          if (thread === undefined && row.threadId !== undefined) {
            running.push({ ...row, unreachable: true });
            continue;
          }
          idle = thread?.status === "idle" || thread?.status === "finished";
          if (thread !== undefined) live = { doing: thread.doing, asks: thread.pending };
        } else if (row.threadId !== undefined) {
          const shell = yield* threads
            .getThreadShell(row.threadId)
            .pipe(Effect.orElseSucceed(() => null));
          idle =
            shell?.blockedOnThreadWait === true ||
            backgroundWorkHoldsCompletion(shell?.pendingBackgroundTasks ?? []);
          if (shell && shell.activeRunId === null && !shell.pendingRuntimeRequest) {
            if (row.kind === "task" && shell.latestRunId) continue;
            idle = true;
          }
          live = {
            doing: shell?.activityDescription ?? shell?.progress?.line,
            asks: shell?.pendingRuntimeRequest != null,
          };
        }
        const doing = live?.doing ?? row.doing;
        running.push({
          ...row,
          ...(doing === undefined ? {} : { doing }),
          ...(idle ? { idle } : {}),
          ...(live?.asks === true ? { asks: true } : {}),
          ...(working.length === 0 ? {} : { helpers: working }),
        });
      }
      return running.toSorted(
        (left, right) =>
          Number(engineRows.has(right.id)) - Number(engineRows.has(left.id)) ||
          left.startedAt.localeCompare(right.startedAt),
      );
    },
    Effect.catchTags({
      SqlError: (cause) =>
        Effect.logWarning("discovery.activity.failed", { cause }).pipe(
          Effect.andThen(Effect.fail(new DiscoveryError({ reason: "storage" }))),
        ),
    }),
  );

  return DiscoveryActivity.of({
    read,
    watch: (projectId) =>
      Stream.mergeAll(
        [
          Stream.tick(REFRESH),
          store.changes.pipe(
            Stream.filter((changed) => changed === projectId),
            Stream.map(() => undefined),
          ),
          threads.streamDomainEvents.pipe(
            Stream.filter((event) => starts.has(event.type)),
            Stream.map(() => undefined),
            // The tick goes on without them.
            Stream.catchCause(() => Stream.never),
          ),
        ],
        { concurrency: "unbounded" },
      ).pipe(
        // What came in during a read is one batch, so a busy project is read no faster than this.
        Stream.chunks,
        Stream.mapEffect(() => Effect.andThen(Effect.sleep(BATCH), read(projectId))),
        // Apart from the list, so a linked machine that is asleep never holds the list up.
        Stream.zipLatestWith(
          Stream.tick(LOAD_REFRESH).pipe(
            Stream.mapEffect(() => readLoads),
            Stream.prepend<ReadonlyArray<DiscoveryMachineLoad>>([[]]),
          ),
          (running, machines) => ({ running, machines }),
        ),
        Stream.changesWith((before, after) => Equal.equals(before, after)),
      ),
  });
});

export const layer = Layer.effect(DiscoveryActivity, make);
