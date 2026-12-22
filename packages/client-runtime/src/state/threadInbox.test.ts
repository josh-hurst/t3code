import { EnvironmentId, ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createInboxReturnTracker, sortInboxThreadsByReturn } from "./threadInbox.ts";
import { resolveThreadListStatus } from "./threadStatus.ts";

const environmentId = EnvironmentId.make("environment-1");

function thread(id: string, working: boolean) {
  return {
    id: ThreadId.make(id),
    environmentId,
    createdAt: "2026-06-01T00:00:00.000Z",
    unsettledAt: null,
    latestRun: null,
    hasActionableProposedPlan: false,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    interactionMode: "default" as const,
    runtime: working
      ? {
          status: "running" as const,
          activeRunId: null,
          providerInstanceId: ProviderInstanceId.make("codex"),
          providerName: "Codex",
          lastError: null,
          updatedAt: "2026-06-01T00:00:00.000Z",
        }
      : null,
  };
}

describe("createInboxReturnTracker", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("stamps a thread immediately when it stops working, never on the first observation", () => {
    const tracker = createInboxReturnTracker();
    const first = tracker.observe([thread("a", true), thread("b", false)]);
    expect(first(thread("a", true))).toBeUndefined();
    expect(first(thread("b", false))).toBeUndefined();

    const second = tracker.observe([thread("a", false), thread("b", false)]);
    expect(second(thread("a", false))).toBe(10_000);
    expect(second(thread("b", false))).toBeUndefined();
    expect(tracker.returnedAt(thread("a", false))).toBe(10_000);
    expect(vi.getTimerCount()).toBe(0);
    // Earlier observations keep their snapshot, so lists built from them stay valid.
    expect(first(thread("a", false))).toBeUndefined();
  });

  it("keeps manual placement until the next return, and drops a return a later move replaces", () => {
    const moved = {
      ...thread("moved", false),
      activeOrderKey: "t",
      activeOrderAt: "2026-06-02T00:00:00Z",
    };
    const top = { ...moved, id: ThreadId.make("top"), activeOrderKey: "0n" };
    const middle = thread("middle", false);
    expect(sortInboxThreadsByReturn([moved, middle, top])).toEqual([top, middle, moved]);

    const returned = {
      ...moved,
      latestRun: {
        runId: RunId.make("next"),
        status: "completed" as const,
        assistantMessageId: null,
        requestedAt: "2026-06-02T01:00:00Z",
        startedAt: "2026-06-02T01:00:00Z",
        completedAt: "2026-06-02T01:00:01Z",
      },
    };
    expect(sortInboxThreadsByReturn([middle, top, returned])).toEqual([returned, top, middle]);

    const tracker = createInboxReturnTracker();
    tracker.observe([{ ...moved, ...thread("moved", true) }]);
    tracker.observe([returned]);
    expect(tracker.returnedAt(returned)).toBe(10_000);
    // A move after the return wins, even when its server stamp reads older than the return.
    tracker.observe([{ ...returned, activeOrderAt: "2026-06-02T01:00:00Z" }]);
    expect(tracker.returnedAt(returned)).toBeUndefined();
  });

  it("counts a running thread with a pending guest request as returned", () => {
    const tracker = createInboxReturnTracker();
    tracker.observe([thread("a", true)]);
    tracker.observe([{ ...thread("a", true), pendingGuestMessageCount: 1 }]);
    expect(tracker.returnedAt(thread("a", true))).toBe(10_000);
  });

  it("orders returning threads by their observed return order", () => {
    const tracker = createInboxReturnTracker();
    const a = { ...thread("a", false), createdAt: "1970-01-01T00:00:00Z" };
    const b = { ...thread("b", false), createdAt: "1970-01-01T00:00:00Z" };
    tracker.observe([thread("a", true), thread("b", true)]);
    tracker.observe([a, thread("b", true)]);
    vi.advanceTimersByTime(500);
    const after = tracker.observe([a, b]);
    expect(after(a)).toBe(10_000);
    expect(after(b)).toBe(10_500);
    expect(sortInboxThreadsByReturn([a, b], after).map((entry) => entry.id)).toEqual(["b", "a"]);
  });

  it("clears tracked returns for removed threads and disabled shelves", () => {
    const tracker = createInboxReturnTracker();
    tracker.observe([thread("a", true)]);
    tracker.observe([thread("a", false)]);
    expect(tracker.returnedAt(thread("a", false))).toBe(10_000);
    tracker.observe([]);
    expect(tracker.returnedAt(thread("a", false))).toBeUndefined();

    tracker.observe([thread("a", true)]);
    tracker.observe([thread("a", false)]);
    tracker.observe(null);
    expect(tracker.returnedAt(thread("a", false))).toBeUndefined();
  });
});

describe("sortInboxThreadsByReturn", () => {
  const at = (hour: number) => `2026-06-01T${String(hour).padStart(2, "0")}:00:00.000Z`;
  const ran = (hour: number) => ({
    runId: RunId.make(`run-${hour}`),
    status: "completed" as const,
    assistantMessageId: null,
    requestedAt: at(hour),
    startedAt: at(hour),
    completedAt: at(hour),
  });
  const group = { id: "group", name: "Group" };

  it("holds a group at the place its origin had when the group formed", () => {
    // A move saved before the origin's last return no longer holds.
    const origin = {
      ...thread("origin", false),
      createdAt: at(9),
      latestRun: ran(11),
      activeOrderKey: "m",
      activeOrderAt: at(10),
      group,
    };
    const other = { ...thread("other", false), createdAt: at(10) };
    const child = { ...thread("child", false), createdAt: at(12), group };
    const order = (threads: (typeof origin | typeof other)[]) =>
      sortInboxThreadsByReturn(threads).map((entry) => entry.id);
    expect(order([origin, other, child])).toEqual(["origin", "child", "other"]);
    // The origin's next run neither lifts it above a newer row nor drops it to its creation.
    const newer = { ...thread("newer", false), createdAt: at(13) };
    expect(order([{ ...origin, latestRun: ran(14) }, other, child, newer])).toEqual([
      "newer",
      "origin",
      "child",
      "other",
    ]);
    const idle = { ...origin, id: ThreadId.make("idle"), latestRun: null, activeOrderKey: null };
    expect(order([idle, other, child])).toEqual(["other", "idle", "child"]);
  });
});

describe("resolveThreadListStatus", () => {
  const runtime = {
    status: "running" as const,
    activeRunId: null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: "Codex",
    lastError: null,
    updatedAt: "2026-03-09T10:00:00.000Z",
  };
  const idle = { hasPendingApprovals: false, hasPendingUserInput: false, runtime: null };

  it("prioritizes awaiting input over a running runtime, below approval", () => {
    expect(
      resolveThreadListStatus({
        ...idle,
        hasPendingUserInput: true,
        runtime,
        blockedOnThreadWait: true,
      }),
    ).toBe("input");
    expect(
      resolveThreadListStatus({
        ...idle,
        hasPendingApprovals: true,
        hasPendingUserInput: true,
        blockedOnThreadWait: true,
        runtime,
      }),
    ).toBe("approval");
  });

  it("reports worktree setup as preparing, and failed only while the latest run failed", () => {
    expect(
      resolveThreadListStatus({
        ...idle,
        runtime: { ...runtime, status: "preparing" as const },
      }),
    ).toBe("preparing");
    expect(
      resolveThreadListStatus({
        ...idle,
        runtime: { ...runtime, status: "failed" as const, lastError: "boom" },
      }),
    ).toBe("failed");
    expect(
      resolveThreadListStatus({
        ...idle,
        runtime: { ...runtime, status: "completed" as const, lastError: "persisted" },
      }),
    ).toBe("ready");
    expect(
      resolveThreadListStatus({
        ...idle,
        runtime: { ...runtime, status: "idle" as const, lastError: "persisted" },
      }),
    ).toBe("waiting");
  });
});
