import { discoveryRequestRoots } from "@t3tools/client-runtime/state/discovery";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type {
  DiscoveryAnswered,
  DiscoveryThread,
  EnvironmentId,
  ThreadId,
  DiscoveryBoard,
  DiscoveryCloud,
  DiscoveryCompute,
  DiscoveryDecided,
  DiscoveryDecision,
  DiscoveryEndingHow,
  DiscoveryGoal,
  DiscoveryIdea,
  DiscoveryMissionJob,
  DiscoveryStatus,
  DiscoveryTalk,
  DiscoveryUpdate,
} from "@t3tools/contracts";
import { msg } from "gt-react";

export const DISCOVERY_STATUS_LABEL: Record<DiscoveryStatus, string> = {
  waiting_on_you: msg("Waiting on you"),
  win: msg("Verified win"),
  blocked: msg("Blocked"),
  waiting_on_other: msg("Waiting on someone else"),
  slow: msg("Open"),
  closer: msg("Progress reported"),
};

const RESULTS = {
  win: { rank: 0, group: "won" },
  target: { rank: 1, group: "major" },
  breakthrough: { rank: 2, group: "major" },
  blocked: { rank: 3, group: "blocked" },
  failed_check: { rank: 3, group: "blocked" },
  withdrawn: { rank: 3, group: "blocked" },
  gain: { rank: 4, group: "progress" },
  finding: { rank: 5, group: "progress" },
  step: { rank: 6, group: "progress" },
  evidence: { rank: 7, group: "progress" },
} as const;
type ResultKind = keyof typeof RESULTS;
const isResult = (kind: DiscoveryUpdate["kind"]): kind is ResultKind => kind in RESULTS;

export const discoveryOutcome = (kind: DiscoveryUpdate["kind"]) =>
  isResult(kind) ? RESULTS[kind].group : "other";

/** Show each level of change before filling spare rows with more of the same. */
export function discoveryPreview(fresh: ReadonlyArray<DiscoveryUpdate>) {
  const first = new Map<string, DiscoveryUpdate>();
  for (const update of fresh) {
    const level = update.kind === "target" ? "target" : discoveryOutcome(update.kind);
    if (!first.has(level)) first.set(level, update);
  }
  const shown = new Set(first.values());
  for (const update of fresh) {
    if (shown.size >= 4) break;
    shown.add(update);
  }
  return fresh.filter((update) => shown.has(update));
}

/** Newest first on the wire. A reversal disqualifies older results, never a later recovery. */
export function discoveryNews(
  board: Pick<DiscoveryBoard, "ideas" | "updates">,
  through: number,
): ReadonlyArray<DiscoveryUpdate> {
  const active = new Map(board.ideas.map((idea) => [idea.id, idea]));
  const recorded = new Set(board.updates?.map((update) => update.ideaId));
  const turned = new Set<string>();
  const results = new Map<string, DiscoveryUpdate>();
  const rank = (update: DiscoveryUpdate) => (isResult(update.kind) ? RESULTS[update.kind].rank : 9);
  const compare = (a: DiscoveryUpdate, b: DiscoveryUpdate) =>
    Number(b.sequence > through) - Number(a.sequence > through) ||
    rank(a) - rank(b) ||
    b.sequence - a.sequence ||
    b.at.localeCompare(a.at);
  for (const update of board.updates ?? []) {
    const { ideaId, kind } = update;
    if (turned.has(ideaId) || update.superseded) continue;
    if (kind === "setback" || kind === "ended" || kind === "reopened") {
      turned.add(ideaId);
      continue;
    }
    if (!isResult(kind)) continue;
    const current = active.get(ideaId);
    if (current?.withdrawn && kind !== "withdrawn") continue;
    if (kind === "win") {
      if (current !== undefined && (current.status !== "win" || !current.effort.checkedByOther))
        continue;
    } else if (kind === "failed_check" || kind === "withdrawn") {
      turned.add(ideaId);
      if (!current && update.how !== "won") continue;
    } else if (kind === "blocked") {
      turned.add(ideaId);
      if (current?.status !== "blocked") continue;
    } else if (
      current === undefined ||
      current.status === "blocked" ||
      (kind === "evidence" && current.status === "win")
    )
      continue;
    const best = results.get(ideaId);
    if (!best || compare(update, best) < 0) results.set(ideaId, update);
  }
  // Coverage for boards that predate the history. Sequence zero never alerts. A completed
  // stage is evidence of progress even if the idea now waits for someone else.
  for (const idea of board.ideas) {
    if (results.has(idea.id)) continue;
    const completed = idea.steps.findLast((stage) => stage.state === "done");
    const kind = idea.withdrawn
      ? "withdrawn"
      : idea.status === "blocked"
        ? "blocked"
        : idea.status === "win" && idea.effort.checkedByOther
          ? "win"
          : recorded.has(idea.id)
            ? undefined
            : idea.status === "closer" && idea.headline
              ? "gain"
              : completed
                ? "step"
                : undefined;
    if (!kind) continue;
    results.set(idea.id, {
      sequence: 0,
      ideaId: idea.id,
      name: idea.name,
      kind,
      at: idea.updatedAt,
      ...(kind === "step" && completed && { before: completed.name }),
      ...(idea.withdrawn ? { after: idea.withdrawn } : idea.headline && { after: idea.headline }),
      ...(idea.detail && { note: idea.detail }),
    });
  }
  // Count identical snapshot reports once. Keep the individual cards and dated observations.
  const reports = new Set<string>();
  return [...results.values()].toSorted(compare).filter((update) => {
    if (update.sequence || !update.after || !update.note || update.kind === "win") return true;
    const key = JSON.stringify([
      active.get(update.ideaId)?.goalId,
      update.kind,
      update.after,
      update.note,
    ]);
    if (reports.has(key)) return false;
    reports.add(key);
    return true;
  });
}

/** Snapshots fill in work that predates the log or has only a status update. A batch of
 * identical reports is one row, with every idea still accessible. */
export function discoveryReports(board: Pick<DiscoveryBoard, "ideas" | "updates">) {
  const latest = new Map<string, DiscoveryUpdate>();
  for (const update of board.updates ?? []) {
    if (!latest.has(update.ideaId)) latest.set(update.ideaId, update);
  }
  const groups = new Map<string, DiscoveryIdea[]>();
  for (const idea of board.ideas.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
    if (idea.withdrawn || (!idea.headline && !idea.detail)) continue;
    const change = latest.get(idea.id);
    if (change && change.kind !== "opened" && idea.updatedAt <= change.at) continue;
    const key = JSON.stringify([idea.goalId, idea.status, idea.headline ?? idea.detail]);
    const group = groups.get(key);
    if (group) group.push(idea);
    else groups.set(key, [idea]);
  }
  return [...groups.values()];
}

/** A direct match should beat an agent mentioning its parent, and site 17 should beat site 170. */
export function discoveryThreadMatch(
  id: string,
  title: string,
  words: readonly string[],
  more: () => string,
) {
  if (!words.length) return 0;
  if (words.length === 1 && id.toLocaleLowerCase() === words[0]) return 0;
  const name = title.toLocaleLowerCase();
  if (words.every((word) => name.includes(word))) {
    const tokens = name.split(/[^\p{L}\p{N}]+/u);
    return words.every((word) => tokens.includes(word)) ? 1 : 2;
  }
  const text = [name, id, more()].join(" ").toLocaleLowerCase();
  return words.every((word) => text.includes(word)) ? 3 : undefined;
}

type RequestThread = Pick<
  EnvironmentThreadShell,
  | "id"
  | "title"
  | "lineage"
  | "nestedUnder"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
>;

/** The runtime rolls up only requests a coordinator cannot answer. Read that once at the root
 * so a deputy's routine questions never reach the owner, even through several subagent levels. */
export function discoveryRequests(
  board: Pick<DiscoveryBoard, "goals" | "ideas">,
  threads: ReadonlyArray<RequestThread>,
  members?: ReadonlySet<RequestThread["id"]>,
) {
  const roots = new Set(board.goals.flatMap((goal) => [goal.leadThreadId, goal.deputyThreadId]));
  const working = new Set(board.ideas.map((idea) => idea.threadId));
  const workers = new Map<RequestThread["id"], Set<RequestThread["id"]>>();
  for (const thread of threads) {
    if (!working.has(thread.id)) continue;
    const root =
      thread.lineage.relationshipToParent === "subagent" ? thread.lineage.rootThreadId : thread.id;
    roots.add(root);
    if (thread.hasPendingApprovals || thread.hasPendingUserInput) {
      const group = workers.get(root) ?? new Set<RequestThread["id"]>();
      group.add(thread.id);
      workers.set(root, group);
    }
  }
  return discoveryRequestRoots(
    threads.filter(
      (thread) =>
        members?.has(thread.id) ||
        (!thread.lineage.sideChat &&
          (roots.has(thread.id) || (thread.nestedUnder != null && roots.has(thread.nestedUnder)))),
    ),
  ).map((thread) => ({ ...thread, workers: workers.get(thread.id) }));
}

/** A later choice is evidence to review, never permission to answer or start work. */
export function discoveryActions(
  board: Pick<DiscoveryBoard, "ideas" | "decisions" | "errands">,
  requests: ReturnType<typeof discoveryRequests> = [],
) {
  const ideas = new Map(board.ideas.map((idea) => [idea.id, idea]));
  const errands = board.errands.filter((errand) => !errand.done);
  const asked = new Set([...board.decisions, ...errands].map((item) => item.ideaId));
  const latest = new Map<string, DiscoveryDecision>();
  for (const item of board.decisions) {
    if (item.ideaId && (latest.get(item.ideaId)?.askedAt ?? "") <= item.askedAt)
      latest.set(item.ideaId, item);
  }
  const waiting = board.ideas.filter(
    (idea) =>
      idea.status === "waiting_on_you" &&
      !asked.has(idea.id) &&
      !requests.some(
        (thread) =>
          thread.id === idea.threadId || (idea.threadId && thread.workers?.has(idea.threadId)),
      ),
  );
  const decisions = [...board.decisions];
  const held = (item: DiscoveryDecision) =>
    item.heldStop ||
    (item.ideaId !== undefined &&
      ideas.get(item.ideaId)?.status === "waiting_on_you" &&
      latest.get(item.ideaId) === item);
  decisions.sort((a, b) => Number(held(b)) - Number(held(a)) || b.askedAt.localeCompare(a.askedAt));
  const done = board.errands.filter((errand) => errand.done);
  return {
    decisions,
    waiting,
    errands,
    done,
    requests,
    count: decisions.length + waiting.length + errands.length + requests.length,
  };
}

export type DiscoveryTimelineEntry =
  | {
      readonly type: "report";
      readonly key: string;
      readonly at: string;
      readonly ideas: ReadonlyArray<DiscoveryIdea>;
    }
  | {
      readonly type: "update";
      readonly key: string;
      readonly at: string;
      readonly update: DiscoveryUpdate;
      /** Attempts on the same idea recorded in a row, this one being the latest. */
      readonly attempts: number;
    }
  | {
      readonly type: "decided";
      readonly key: string;
      readonly at: string;
      readonly decided: DiscoveryDecided;
    }
  | {
      readonly type: "answered";
      readonly key: string;
      readonly at: string;
      readonly answered: DiscoveryAnswered;
    }
  | {
      readonly type: "talk";
      readonly key: string;
      readonly at: string;
      readonly talk: DiscoveryTalk;
    };

/**
 * Everything that happened on a board in the order it happened, newest first: recorded changes,
 * the owner's answers, choices agents made for them, and what the owner and the lead said. Talk
 * about one open question stays with that question.
 */
export function discoveryTimeline(
  board: Pick<DiscoveryBoard, "ideas" | "updates" | "decided" | "answered" | "talk">,
): ReadonlyArray<DiscoveryTimelineEntry> {
  const reports = discoveryReports(board);
  const reporting = new Set(reports.flatMap((ideas) => ideas.map((idea) => idea.id)));
  const merged: Array<DiscoveryTimelineEntry> = [
    ...reports.flatMap((ideas): Array<DiscoveryTimelineEntry> => {
      const first = ideas[0];
      return !first
        ? []
        : [{ type: "report", key: `report:${first.id}`, at: first.updatedAt, ideas }];
    }),
    ...(board.updates ?? [])
      .filter((update) => update.kind !== "opened" || !reporting.has(update.ideaId))
      .map((update): DiscoveryTimelineEntry => ({
        type: "update",
        key: `update:${update.sequence}`,
        at: update.at,
        update,
        attempts: 1,
      })),
    ...board.decided.map((decided): DiscoveryTimelineEntry => ({
      type: "decided",
      key: `decided:${decided.id}`,
      at: decided.at,
      decided,
    })),
    ...(board.answered ?? []).map((answered): DiscoveryTimelineEntry => ({
      type: "answered",
      key: `answered:${answered.id}`,
      at: answered.at,
      answered,
    })),
    ...board.talk.flatMap((talk): Array<DiscoveryTimelineEntry> =>
      talk.decisionId === undefined
        ? [{ type: "talk", key: `talk:${talk.id}`, at: talk.repliedAt ?? talk.askedAt, talk }]
        : [],
    ),
  ].toSorted((left, right) => right.at.localeCompare(left.at));
  const entries: Array<DiscoveryTimelineEntry> = [];
  for (const entry of merged) {
    const last = entries.at(-1);
    if (
      entry.type === "update" &&
      entry.update.kind === "attempt" &&
      last?.type === "update" &&
      last.update.kind === "attempt" &&
      last.update.ideaId === entry.update.ideaId
    ) {
      entries[entries.length - 1] = { ...last, attempts: last.attempts + 1 };
    } else {
      entries.push(entry);
    }
  }
  return entries;
}

export interface DiscoveryStage {
  readonly kind: "step" | "unlisted" | "check" | "finish";
  /** A step's own name. The board's marks are named where they are shown. */
  readonly name?: string;
  readonly done: boolean;
  /** The one being worked on. */
  readonly here: boolean;
}

/**
 * The whole way from an idea's first step to its goal's finish. After the listed steps the board
 * adds a check by a different model and the finish, ticked from what T3 Code counts and never
 * from an agent's say-so, so passing the listed steps is not mistaken for the end.
 */
export function discoveryStages(
  idea: Pick<DiscoveryIdea, "steps" | "ending" | "status" | "effort" | "rewrite">,
): ReadonlyArray<DiscoveryStage> {
  const ended = idea.ending !== undefined;
  const current = ended
    ? undefined
    : (idea.steps.find((step) => step.state === "current") ??
      idea.steps.find((step) => step.state === "upcoming"));
  const won = idea.ending?.how === "won" || idea.status === "win";
  const marks =
    ended && !won
      ? []
      : [
          { kind: "check" as const, done: won || idea.effort.checkedByOther },
          { kind: "finish" as const, done: won },
        ];
  const openMark = current === undefined && !ended ? marks.find((mark) => !mark.done) : undefined;
  return [
    ...idea.steps.map((step): DiscoveryStage => ({
      kind: "step",
      name: step.name,
      done: step.state === "done",
      here: step === current,
    })),
    ...(idea.rewrite?.includes("no_steps_ahead") === true
      ? [{ kind: "unlisted" as const, done: false, here: false }]
      : []),
    ...marks.map((mark): DiscoveryStage => ({ ...mark, here: mark === openMark })),
  ];
}

/** Break ties between active ideas by distance to the finish. */
export function discoveryByProgress<T extends Parameters<typeof discoveryStages>[0]>(
  ideas: ReadonlyArray<T>,
  priority?: (idea: T) => boolean,
): ReadonlyArray<T> {
  const reached = (idea: T) => {
    const stages = discoveryStages(idea);
    return stages.length === 0 ? 0 : stages.filter((stage) => stage.done).length / stages.length;
  };
  return ideas
    .map((idea) => ({
      idea,
      reached: reached(idea),
      order: idea.status === "win" ? 0 : priority?.(idea) ? 1 : idea.status === "blocked" ? 3 : 2,
    }))
    .toSorted((left, right) => left.order - right.order || right.reached - left.reached)
    .map((entry) => entry.idea);
}

export const DISCOVERY_ENDING_LABEL: Record<DiscoveryEndingHow, string> = {
  won: msg("Won"),
  killed_by_test: msg("Killed by a test"),
  ruled_out_by_source: msg("Ruled out by a source"),
  shelved: msg("Shelved"),
  untested: msg("Never tested"),
};

export const DISCOVERY_ENDING_BADGE = {
  won: "success",
  killed_by_test: "error",
  ruled_out_by_source: "outline",
  shelved: "secondary",
  untested: "warning",
} as const satisfies Record<DiscoveryEndingHow, string>;

/** One colour per status, used by the pill, the current step and the progress bar alike. */
export const DISCOVERY_STATUS_STYLE: Record<
  DiscoveryStatus,
  {
    readonly pill: string;
    readonly dot: string;
    readonly tint: string;
    readonly mark: string;
    readonly edge: string;
  }
> = {
  waiting_on_you: {
    pill: "bg-warning/8 text-warning-foreground dark:bg-warning/16",
    dot: "bg-warning",
    tint: "bg-warning/8 dark:bg-warning/10",
    mark: "bg-warning",
    edge: "border-warning/50",
  },
  win: {
    pill: "bg-success text-background",
    dot: "bg-background",
    tint: "bg-success/8 dark:bg-success/10",
    mark: "bg-success",
    edge: "border-success/50",
  },
  blocked: {
    pill: "bg-destructive/8 text-destructive-foreground dark:bg-destructive/16",
    dot: "bg-destructive",
    tint: "bg-destructive/8 dark:bg-destructive/10",
    mark: "bg-destructive",
    edge: "border-border",
  },
  waiting_on_other: {
    pill: "bg-muted-foreground/12 text-muted-foreground",
    dot: "bg-muted-foreground",
    tint: "bg-muted-foreground/8",
    mark: "bg-muted-foreground",
    edge: "border-border",
  },
  slow: {
    pill: "bg-muted-foreground/10 text-muted-foreground",
    dot: "bg-muted-foreground",
    tint: "bg-muted-foreground/8",
    mark: "bg-info",
    edge: "border-border",
  },
  closer: {
    pill: "bg-info/8 text-info-foreground dark:bg-info/16",
    dot: "bg-info",
    tint: "bg-info/8 dark:bg-info/10",
    mark: "bg-info",
    edge: "border-border",
  },
};

export interface DiscoveryComputeRow {
  readonly record: DiscoveryCompute;
  readonly ranMs: number;
  /** US dollars so far, or null when the agent gave no hourly cost. */
  readonly spend: number | null;
  /** Until it turns itself off: negative once that time has passed, null with no timer set. */
  readonly shutsDownInMs: number | null;
  /** How many of its machines the cloud account lists as running; null when it cannot be told. */
  readonly listed: number | null;
}

const HOUR_MS = 3_600_000;

/** What agents recorded, set against what the cloud account itself lists. */
export function discoveryCloudRows(
  compute: ReadonlyArray<DiscoveryCompute>,
  cloud: DiscoveryCloud | null,
  now: number,
) {
  const listedIds =
    cloud?.available === true ? new Set(cloud.machines.map((machine) => machine.id)) : null;
  const rows = compute.map((record): DiscoveryComputeRow => {
    const ranMs = Math.max(
      0,
      (record.stoppedAt === undefined ? now : Date.parse(record.stoppedAt)) -
        Date.parse(record.startedAt),
    );
    return {
      record,
      ranMs,
      spend: record.costPerHour === undefined ? null : (record.costPerHour * ranMs) / HOUR_MS,
      shutsDownInMs: record.shutsDownAt === undefined ? null : Date.parse(record.shutsDownAt) - now,
      listed:
        listedIds === null || record.machineIds.length === 0
          ? null
          : record.machineIds.filter((id) => listedIds.has(id)).length,
    };
  });
  const running = rows.filter((row) => row.record.stoppedAt === undefined);
  const recordedIds = new Set(compute.flatMap((record) => record.machineIds));
  return {
    running,
    stopped: rows.filter((row) => row.record.stoppedAt !== undefined),
    /** Running in the account with no record on this board, running or lately stopped. */
    unrecorded:
      cloud?.available === true
        ? cloud.machines.filter((machine) => !recordedIds.has(machine.id))
        : [],
    ratePerHour: running.reduce((total, row) => total + (row.record.costPerHour ?? 0), 0),
  };
}

/** The active ideas under the goal each works toward, goals in board order, unfiled ideas last. */
export function discoveryIdeasByGoal(
  board: Pick<DiscoveryBoard, "goals" | "ideas">,
): ReadonlyArray<{
  readonly goal: DiscoveryGoal | null;
  readonly ideas: ReadonlyArray<DiscoveryIdea>;
}> {
  const filed = new Set(board.goals.map((goal) => goal.id));
  const unfiled = board.ideas.filter(
    (idea) => idea.goalId === undefined || !filed.has(idea.goalId),
  );
  return [
    ...board.goals.map((goal) => ({
      goal,
      ideas: board.ideas.filter((idea) => idea.goalId === goal.id),
    })),
    ...(unfiled.length === 0 ? [] : [{ goal: null, ideas: unfiled }]),
  ];
}

export type DiscoveryMember = DiscoveryThread & {
  readonly environmentId: EnvironmentId;
  readonly machine: string;
  readonly pending?: boolean;
  readonly parentEnvironmentId?: EnvironmentId;
};

export function discoveryMemberKey(row: Pick<DiscoveryMember, "id" | "environmentId">) {
  return threadKey({ environmentId: row.environmentId, threadId: row.id });
}

export interface DiscoveryTreeRow {
  readonly key: string;
  readonly thread: DiscoveryMember;
  readonly depth: number;
  readonly parent?: string;
  readonly ideaName?: string;
  below: number;
  belowWorking: number;
  belowUnknown: number;
  belowPending: number;
}

/** Membership comes from assignments, never a title match. Index all descendants before
 * applying the view's expansion and search choices. A follow-up is still one conversation. */
export function discoveryGoalTree(input: {
  readonly environmentId: EnvironmentId;
  readonly goal: Pick<DiscoveryGoal, "id" | "leadThreadId" | "deputyThreadId">;
  readonly ideas: ReadonlyArray<Pick<DiscoveryIdea, "id" | "goalId" | "name" | "threadId">>;
  readonly threads: ReadonlyArray<DiscoveryMember>;
}) {
  const { environmentId, goal } = input;
  const local = (threadId: ThreadId) => threadKey({ environmentId, threadId });
  const lead = goal.leadThreadId && local(goal.leadThreadId);
  const deputy = goal.deputyThreadId && local(goal.deputyThreadId);
  const byKey = new Map<string, DiscoveryMember>();
  for (const t of input.threads) {
    if (t.role === "side_chat") continue;
    const key = discoveryMemberKey(t);
    const previous = byKey.get(key);
    if (!previous || previous.updatedAt <= t.updatedAt) byKey.set(key, t);
  }
  const names = new Map(input.ideas.filter((i) => i.goalId === goal.id).map((i) => [i.id, i.name]));
  const ideas = new Map(
    input.ideas.flatMap((i) =>
      i.threadId && i.goalId === goal.id ? [[local(i.threadId), i.name] as const] : [],
    ),
  );
  const children = new Map<string, string[]>(),
    parent = new Map<string, string>();
  const members = new Set<string>();
  const add = (p: string, k: string) => {
    const list = children.get(p) ?? [];
    list.push(k);
    children.set(p, list);
    parent.set(k, p);
  };
  for (const [key, t] of byKey) {
    const chair = key === lead || key === deputy;
    if (!chair && ((t.goalId && t.goalId !== goal.id) || t.role === "lead" || t.role === "deputy"))
      continue;
    const idea = t.ideaIds.map((id) => names.get(id)).find(Boolean);
    if (idea) ideas.set(key, idea);
    if (chair || t.goalId === goal.id || ideas.has(key)) members.add(key);
    if (key === lead) continue;
    const p =
      key === deputy && lead
        ? lead
        : t.parentId &&
          threadKey({
            environmentId: t.parentEnvironmentId ?? environmentId,
            threadId: t.parentId,
          });
    if (p && p !== key && byKey.has(p)) add(p, key);
  }
  // Only climb to recognized work. Ordinary forks and other goals are boundaries.
  for (const key of members) {
    const p = parent.get(key);
    if (!p) continue;
    const t = byKey.get(p);
    if (t && !t.goalId && t.role !== "lead" && t.role !== "deputy" && t.role !== "standalone")
      members.add(p);
  }
  for (const key of members) for (const child of children.get(key) ?? []) members.add(child);
  const roots = [...members].filter((k) => !members.has(parent.get(k) ?? ""));
  const rows: DiscoveryTreeRow[] = [];
  const index = new Map<string, DiscoveryTreeRow>();
  const walk = (start: string) => {
    const stack = [{ key: start, depth: 0 }];
    while (stack.length) {
      const { key, depth } = stack.pop()!;
      if (index.has(key)) continue;
      const t = byKey.get(key)!;
      const p = parent.get(key);
      const name = ideas.get(key);
      const row: DiscoveryTreeRow = {
        key,
        thread: t,
        depth,
        ...(p && depth ? { parent: p } : {}),
        ...(name && { ideaName: name }),
        below: 0,
        belowWorking: 0,
        belowUnknown: 0,
        belowPending: 0,
      };
      rows.push(row);
      index.set(key, row);
      for (const child of children.get(key) ?? [])
        if (members.has(child)) stack.push({ key: child, depth: depth + 1 });
    }
  };
  roots.forEach(walk);
  for (const key of members) if (!index.has(key)) walk(key); // A nesting cycle has no root.
  let running = 0,
    finished = 0,
    unknown = 0;
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i]!;
    const active = Number(r.thread.status === "running");
    const stale = Number(r.thread.status === "unknown");
    running += active;
    unknown += stale;
    finished += Number(r.thread.status === "finished");
    const p = r.parent && index.get(r.parent);
    if (p) {
      p.below += 1 + r.below;
      p.belowWorking += active + r.belowWorking;
      p.belowUnknown += stale + r.belowUnknown;
      p.belowPending += Number(!!r.thread.pending) + r.belowPending;
    }
  }
  const rank = (r: DiscoveryTreeRow) =>
    r.key === lead
      ? 0
      : r.key === deputy
        ? 1
        : r.thread.pending || r.belowPending
          ? 2
          : r.thread.status === "running" || r.belowWorking
            ? 3
            : r.thread.status === "unknown" || r.belowUnknown
              ? 4
              : 5;
  const sorted = new Map<string, DiscoveryTreeRow[]>();
  for (const row of rows) {
    const group = row.parent ?? "";
    const list = sorted.get(group) ?? [];
    list.push(row);
    sorted.set(group, list);
  }
  for (const list of sorted.values())
    list.sort(
      (a, b) =>
        rank(a) - rank(b) ||
        b.thread.updatedAt.localeCompare(a.thread.updatedAt) ||
        a.thread.title.localeCompare(b.thread.title),
    );
  const ordered: DiscoveryTreeRow[] = [];
  const todo = [...(sorted.get("") ?? [])].reverse();
  while (todo.length) {
    const row = todo.pop()!;
    ordered.push(row);
    const list = sorted.get(row.key);
    if (list) for (let i = list.length - 1; i >= 0; i--) todo.push(list[i]!);
  }
  return { rows: ordered, running, finished, unknown };
}

export function discoveryTreeView(
  rows: readonly DiscoveryTreeRow[],
  query: string,
  all: boolean,
  toggles: ReadonlyMap<string, boolean>,
) {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const included = new Set<string>();
  const branches = new Set<string>();
  for (let i = rows.length - 1; i >= 0; i--) {
    const { key, parent, thread: t, ideaName } = rows[i]!;
    const match = words.length
      ? discoveryThreadMatch(t.id, t.title, words, () =>
          [t.machine, t.model, t.role, ideaName, ...t.ideaIds].join(" "),
        ) !== undefined
      : all || t.role === "lead" || t.role === "deputy" || t.pending || t.status === "running";
    if (!match && !included.has(key)) continue;
    included.add(key);
    if (parent) {
      included.add(parent);
      branches.add(parent);
    }
  }
  const expanded = new Set<string>();
  return rows.flatMap((row) => {
    if (!included.has(row.key) || (row.parent && !expanded.has(row.parent))) return [];
    const open =
      branches.has(row.key) &&
      (toggles.get(row.key) ??
        (words.length > 0 ||
          !all ||
          row.belowWorking > 0 ||
          row.belowPending > 0 ||
          row.thread.role === "lead"));
    if (open) expanded.add(row.key);
    return [{ ...row, open, branch: branches.has(row.key) }];
  });
}

/** A path describes milestones. Only a current plan can supply an actual next action. */
export function discoveryNext(idea: DiscoveryIdea, goal: DiscoveryGoal | null | undefined) {
  if (
    !goal?.plan ||
    goal.paused ||
    idea.ending ||
    idea.withdrawn ||
    (idea.status !== "slow" && idea.status !== "closer")
  )
    return undefined;
  const plan = goal.plan;
  if (plan.next.some((move) => move.ideaId === idea.id && move.said?.answer === "not_now"))
    return undefined;
  return plan.next.find(
    (move) =>
      move.ideaId === idea.id &&
      (plan.at >= idea.updatedAt || (move.said?.answer === "go" && move.said.at >= idea.updatedAt)),
  );
}

/** Keep the most recent observation distinct from the current task and its predicted payoff. */
export function discoveryMissionRows(
  board: Pick<DiscoveryBoard, "ideas" | "goals" | "updates">,
  jobs: ReadonlyArray<DiscoveryMissionJob>,
  working?: Pick<ReadonlyMap<string, unknown>, "has">,
) {
  const latest = new Map<string, DiscoveryUpdate>();
  for (const update of board.updates ?? []) {
    if (update.superseded || latest.has(update.ideaId)) continue;
    switch (update.kind) {
      case "withdrawn":
      case "failed_check":
      case "gain":
      case "target":
      case "win":
      case "breakthrough":
      case "finding":
      case "evidence":
      case "check":
        if (update.note || update.after) latest.set(update.ideaId, update);
    }
  }
  const grouped = new Map<string, DiscoveryMissionJob[]>();
  for (const job of jobs)
    for (const id of job.ideaIds) {
      const group = grouped.get(id) ?? [];
      group.push(job);
      grouped.set(id, group);
    }
  const goals = new Map(board.goals.map((goal) => [goal.id, goal]));
  const rows = board.ideas
    .map((idea) => {
      const goal = idea.goalId ? goals.get(idea.goalId) : undefined;
      const related = grouped.get(idea.id) ?? [];
      const active = related.filter((job) => job.charged);
      const update = latest.get(idea.id);
      const validity = idea.assessment?.validity;
      const last = related
        .filter((job) => !!job.evidence && !job.withdrawn && job.state === "completed")
        .toSorted((a, b) => b.at.localeCompare(a.at))[0];
      const withdrawn = related.find((job) => job.withdrawn)?.withdrawn ?? idea.withdrawn;
      const failed = idea.ways.filter((method) => method.state === "closed");
      const paused =
        !!goal?.paused ||
        goal?.plan?.next.some((move) => move.ideaId === idea.id && move.said?.answer === "not_now");
      const next =
        withdrawn || paused || active.some((job) => job.blocker)
          ? undefined
          : discoveryNext(idea, goal)?.text;
      const blocker =
        withdrawn ??
        active.find((job) => job.blocker)?.blocker ??
        (idea.status === "blocked" ||
        idea.status === "waiting_on_other" ||
        idea.status === "waiting_on_you"
          ? (idea.detail ?? idea.headline)
          : undefined);
      const recent = !!last && (!update || Date.parse(last.at) > Date.parse(update.at));
      const report = recent ? last.evidence : (update?.note ?? update?.after);
      const evidence = withdrawn
        ? undefined
        : [report, validity?.summary, idea.headline].find(
            (text) => text && text.trim() !== blocker?.trim(),
          );
      const evidenceAt =
        evidence && evidence === report ? (recent ? last.at : update?.at) : undefined;
      const rank = withdrawn ? 0 : blocker || idea.status === "blocked" ? 1 : active.length ? 2 : 3;
      return {
        idea,
        relatedIdeas: [] as DiscoveryIdea[],
        goal,
        active,
        failed,
        evidence,
        evidenceAt,
        next,
        blocker,
        withdrawn,
        paused,
        rank,
      };
    })
    .toSorted((a, b) => a.rank - b.rank || b.idea.updatedAt.localeCompare(a.idea.updatedAt));
  const reports = new Map<string, (typeof rows)[number]>();
  return rows.filter((row) => {
    const { idea, blocker, evidence } = row;
    if (
      idea.status !== "blocked" ||
      !blocker ||
      !evidence ||
      row.withdrawn ||
      row.paused ||
      grouped.has(idea.id) ||
      working?.has(idea.id)
    )
      return true;
    const key = JSON.stringify([idea.goalId, blocker, evidence]);
    const same = reports.get(key);
    if (!same) {
      reports.set(key, row);
      return true;
    }
    same.relatedIdeas.push(idea);
    same.failed.push(...row.failed);
    return false;
  });
}
