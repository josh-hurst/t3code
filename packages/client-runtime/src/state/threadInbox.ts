import { threadRuntimeIsActive, type EnvironmentThreadShell } from "./models.ts";
import {
  activeOrderKeyAt,
  sortActiveThreadsByOrderKey,
  type ActiveOrder,
  toSortableTimestamp,
} from "./threadSort.ts";

type WorkingThreadInput = Pick<
  EnvironmentThreadShell,
  | "hasActionableProposedPlan"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "pendingGuestMessageCount"
  | "interactionMode"
  | "latestRun"
  | "runtime"
  | "remoteWorking"
>;

export function isThreadWorking(thread: WorkingThreadInput): boolean {
  if ((thread.pendingGuestMessageCount ?? 0) > 0) return false;
  return isThreadRunWorking(thread);
}

/** Like `isThreadWorking`, but a pending guest request does not pause the run itself. */
export function isThreadRunWorking(thread: WorkingThreadInput): boolean {
  if (thread.hasPendingApprovals || thread.hasPendingUserInput) return false;
  if (thread.pendingSubagentRequest != null) return false;
  if (thread.remoteWorking) return true;
  if (!threadRuntimeIsActive(thread.runtime) && thread.runtime?.status !== "idle") return false;
  const run = thread.latestRun;
  const runSettled =
    run !== null &&
    run.status !== "preparing" &&
    run.status !== "queued" &&
    run.status !== "starting" &&
    run.status !== "running" &&
    run.status !== "waiting" &&
    thread.runtime?.activeRunId !== run.runId;
  return !(thread.interactionMode === "plan" && thread.hasActionableProposedPlan && runSettled);
}

/**
 * A thread its own client is launching reads as preparing until its first run lands.
 * The server commits the thread before its run, so the list would otherwise place it twice.
 */
export function asLaunchingThread<T extends EnvironmentThreadShell>(thread: T): T {
  if (thread.latestRun !== null || thread.runtime !== null) return thread;
  return {
    ...thread,
    runtime: {
      status: "preparing",
      activeRunId: null,
      providerInstanceId: thread.providerInstanceId,
      providerName: null,
      lastError: null,
      updatedAt: thread.updatedAt,
    },
  };
}

type InboxThreadInput = Pick<
  EnvironmentThreadShell,
  "id" | "environmentId" | "createdAt" | "unsettledAt" | "latestRun"
> &
  Partial<
    Pick<EnvironmentThreadShell, "activeOrderKey" | "activeOrderAt" | "archivedAt" | "group">
  >;

const ORDER_CLOCK_SKEW_MS = 60_000;

// Shells are immutable, so an unchanged row keeps its key while others stream updates.
const inboxKeys = new WeakMap<InboxThreadInput, { at: number | undefined; key: string }>();

function inboxThreadSortKey(thread: InboxThreadInput, observedReturnAt?: number): string {
  const cached = inboxKeys.get(thread);
  if (cached !== undefined && cached.at === observedReturnAt) return cached.key;
  const key = computeInboxThreadSortKey(thread, observedReturnAt);
  inboxKeys.set(thread, { at: observedReturnAt, key });
  return key;
}

function computeInboxThreadSortKey(thread: InboxThreadInput, observedReturnAt?: number): string {
  const returnedAt = Math.max(
    toSortableTimestamp(thread.createdAt) ?? 0,
    toSortableTimestamp(thread.unsettledAt ?? undefined) ?? 0,
    toSortableTimestamp(thread.latestRun?.requestedAt ?? undefined) ?? 0,
    toSortableTimestamp(thread.latestRun?.completedAt ?? undefined) ?? 0,
  );
  // The tracker drops an observed return when it sees a later move, so one still here is newer
  // than the move. Comparing it to the stamp would mix two clocks.
  return (
    (observedReturnAt === undefined ? arrangedInboxKey(thread, returnedAt) : null) ??
    activeOrderKeyAt(Math.max(returnedAt, observedReturnAt ?? 0))
  );
}

function arrangedInboxKey(thread: InboxThreadInput, returnedAt: number): string | null {
  const orderedAt = toSortableTimestamp(thread.activeOrderAt ?? undefined);
  // No stamp: saved before Working allowed moves, or by a server too old to stamp. Sort by return.
  if (thread.activeOrderKey == null || orderedAt === null || returnedAt > orderedAt) return null;
  // A midpoint above the first row can sort years into the future. A later return must beat it.
  // The margin keeps a drop above a fresh return in place when the two servers' clocks differ.
  const top = activeOrderKeyAt(orderedAt + ORDER_CLOCK_SKEW_MS);
  return thread.activeOrderKey < top ? top : thread.activeOrderKey;
}

/** Active order with the Working section on: a thread goes to the top when it returns. */
export function inboxActiveOrder<T extends InboxThreadInput>(
  observedReturnAt?: (thread: T) => number | undefined,
): ActiveOrder<T> {
  return {
    key: (thread) => inboxThreadSortKey(thread, observedReturnAt?.(thread)),
    arrangedKey: arrangedInboxKey,
    originAt: inboxOriginAt,
  };
}

// The run a group's first thread last returned from before the group formed, by thread and
// formation time. One entry per group seen, so it stays small.
const originReturns = new Map<string, number>();

// The shell keeps only the latest run, so a run after the group formed hides the earlier return.
// This client then uses the return it saw before. A client that never saw it uses the formation
// time: the latest place the thread could have had, and exact when it opened the child mid-run.
function inboxOriginAt(thread: InboxThreadInput, formedAt: number): number {
  const requestedAt = toSortableTimestamp(thread.latestRun?.requestedAt ?? undefined) ?? 0;
  const completedAt = toSortableTimestamp(thread.latestRun?.completedAt ?? undefined) ?? 0;
  const key = `${thread.environmentId}:${thread.id}:${formedAt}`;
  if (requestedAt > formedAt || completedAt > formedAt) return originReturns.get(key) ?? formedAt;
  const returnedAt = requestedAt > completedAt ? requestedAt : completedAt;
  if (formedAt !== Number.POSITIVE_INFINITY) originReturns.set(key, returnedAt);
  return returnedAt;
}

export function sortInboxThreadsByReturn<T extends InboxThreadInput>(
  threads: readonly T[],
  observedReturnAt?: (thread: T) => number | undefined,
  context?: readonly T[],
): T[] {
  return sortActiveThreadsByOrderKey(threads, inboxActiveOrder(observedReturnAt), context);
}

type WorkingSortInput = Pick<
  EnvironmentThreadShell,
  "id" | "environmentId" | "createdAt" | "latestRun" | "latestUserAuthoredMessageAt"
>;

export function sortWorkingThreadsBySend<T extends WorkingSortInput>(threads: readonly T[]): T[] {
  const timestamps = new Map(
    threads.map((thread) => [
      thread,
      Math.max(
        toSortableTimestamp(thread.createdAt) ?? 0,
        toSortableTimestamp(
          (thread.latestUserAuthoredMessageAt === undefined
            ? thread.latestRun?.requestedAt
            : thread.latestUserAuthoredMessageAt) ?? undefined,
        ) ?? 0,
      ),
    ]),
  );
  return sortNewestFirst(threads, timestamps);
}

function sortNewestFirst<T extends Pick<EnvironmentThreadShell, "id" | "environmentId">>(
  threads: readonly T[],
  timestamps: ReadonlyMap<T, number>,
): T[] {
  return [...threads].sort(
    (left, right) =>
      timestamps.get(right)! - timestamps.get(left)! ||
      left.id.localeCompare(right.id) ||
      left.environmentId.localeCompare(right.environmentId),
  );
}

type ThreadKeyInput = Pick<EnvironmentThreadShell, "environmentId" | "id">;

/**
 * Keep one at module scope so the inbox order survives routes that unmount the
 * list. Call `observe` with every thread shell whenever the shells change, or
 * with null to reset while the Working shelf is off. It returns the return times
 * as of that observation, which stay fixed so a list built from them can be cached.
 */
export function createInboxReturnTracker() {
  const keyOf = (thread: ThreadKeyInput) => `${thread.environmentId}:${thread.id}`;
  let lastWorkingKeys: ReadonlySet<string> | null = null;
  const orderedAts = new Map<string, string | null>();
  const returns = new Map<string, number>();
  let observed: ((thread: ThreadKeyInput) => number | undefined) | null = null;
  return {
    observe(
      threads: ReadonlyArray<
        WorkingThreadInput & ThreadKeyInput & Partial<Pick<EnvironmentThreadShell, "activeOrderAt">>
      > | null,
    ): (thread: ThreadKeyInput) => number | undefined {
      if (threads === null) {
        lastWorkingKeys = null;
        orderedAts.clear();
        returns.clear();
        observed = null;
        return () => undefined;
      }
      // oxlint-disable-next-line effecttsgo/global-date -- Return order compares wall-clock times across web and native clients.
      const at = Date.now();
      const working = new Set<string>();
      const present = new Set<string>();
      let returnsChanged = false;
      for (const thread of threads) {
        const key = keyOf(thread);
        present.add(key);
        if (isThreadWorking(thread)) working.add(key);
        else if (lastWorkingKeys?.has(key)) {
          returns.set(key, at);
          returnsChanged = true;
        }
        // A move seen after the return replaces it, whatever the client and server clocks say.
        const orderedAt = thread.activeOrderAt ?? null;
        if (orderedAts.has(key) && orderedAts.get(key) !== orderedAt && returns.delete(key)) {
          returnsChanged = true;
        }
        orderedAts.set(key, orderedAt);
      }
      for (const key of orderedAts.keys()) {
        if (!present.has(key)) {
          orderedAts.delete(key);
          if (returns.delete(key)) returnsChanged = true;
        }
      }
      lastWorkingKeys = working;
      // The same function while no return changed, so a list memoized on it does not rebuild.
      if (observed === null || returnsChanged) {
        const snapshot = new Map(returns);
        observed = (thread) => snapshot.get(keyOf(thread));
      }
      return observed;
    },
    returnedAt: (thread: ThreadKeyInput) => returns.get(keyOf(thread)),
  };
}
