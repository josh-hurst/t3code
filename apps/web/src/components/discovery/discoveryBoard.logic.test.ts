import { discoveryMembers, discoveryOwnState } from "@t3tools/client-runtime/state/discovery";
import {
  ThreadId,
  EnvironmentId,
  DiscoveryGoalId,
  type DiscoveryIdea,
  type DiscoveryCloud,
  type DiscoveryCompute,
  type DiscoveryUpdate,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  discoveryActions,
  discoveryByProgress,
  discoveryCloudRows,
  discoveryGoalTree,
  discoveryTreeView,
  type DiscoveryMember,
  discoveryIdeasByGoal,
  discoveryNews,
  discoveryMissionRows,
  discoveryOutcome,
  discoveryPreview,
  discoveryReports,
  discoveryRequests,
  discoveryStages,
  discoveryTimeline,
  discoveryThreadMatch,
} from "./discoveryBoard.logic";

const record = (
  id: string,
  machineIds: ReadonlyArray<string>,
  more: Partial<DiscoveryCompute> = {},
): DiscoveryCompute => ({
  id,
  name: id,
  where: "AWS",
  machineIds,
  startedAt: "2026-01-01T00:00:00.000Z",
  ...more,
});
const machine = (id: string) => ({
  id,
  type: "c8g.48xlarge",
  spot: true,
  launchedAt: "2026-01-01T00:00:00.000Z",
});
const now = Date.parse("2026-01-01T02:00:00.000Z");

describe("discoveryCloudRows", () => {
  it("shows where the record and the cloud account disagree", () => {
    const cloud: DiscoveryCloud = {
      available: true,
      machines: [machine("i-kept"), machine("i-left-on"), machine("i-nobody")],
    };
    const view = discoveryCloudRows(
      [
        record("kept", ["i-kept"], { costPerHour: 2, shutsDownAt: "2026-01-01T01:30:00.000Z" }),
        record("gone", ["i-gone"]),
        record("left-on", ["i-left-on"], { stoppedAt: "2026-01-01T01:00:00.000Z", costPerHour: 2 }),
      ],
      cloud,
      now,
    );

    const [kept, gone] = view.running;
    expect(kept).toMatchObject({ listed: 1, spend: 4, shutsDownInMs: -30 * 60_000 });
    expect(gone).toMatchObject({ listed: 0, spend: null, shutsDownInMs: null });
    // Recorded as stopped an hour in, and still running in the account.
    expect(view.stopped[0]).toMatchObject({ listed: 1, spend: 2 });
    expect(view.unrecorded.map((entry) => entry.id)).toEqual(["i-nobody"]);
    expect(view.ratePerHour).toBe(2);
  });

  it("claims nothing about the account when it could not be read", () => {
    const view = discoveryCloudRows(
      [record("kept", ["i-kept"])],
      { available: false, machines: [] },
      now,
    );
    expect(view.running[0]?.listed).toBeNull();
    expect(view.unrecorded).toEqual([]);
  });
});

describe("discoveryIdeasByGoal", () => {
  it("keeps every goal, and puts ideas with no goal or a goal that is gone last", () => {
    const goal = (id: string) => ({ id, name: id, goal: id, rules: [], leadThreadId: null });
    const idea = (id: string, goalId?: string) =>
      ({ id, ...(goalId === undefined ? {} : { goalId }) }) as never;
    const groups = discoveryIdeasByGoal({
      goals: [goal("math"), goal("patents")],
      ideas: [idea("a", "patents"), idea("b"), idea("c", "gone")],
    });
    expect(groups.map((group) => [group.goal?.id, group.ideas.map((entry) => entry.id)])).toEqual([
      ["math", []],
      ["patents", ["a"]],
      [undefined, ["b", "c"]],
    ]);
  });
});

const update = (
  sequence: number,
  kind: DiscoveryUpdate["kind"],
  ideaId: string,
  more: Partial<DiscoveryUpdate> = {},
): DiscoveryUpdate => ({
  sequence,
  kind,
  ideaId,
  name: ideaId,
  at: `2026-01-01T00:00:${String(sequence).padStart(2, "0")}.000Z`,
  ...more,
});
const active = (
  id: string,
  status: DiscoveryIdea["status"] = "slow",
  checkedByOther = false,
): DiscoveryIdea => ({
  id,
  name: id,
  status,
  steps: [],
  ways: [],
  effort: { checkedByOther, attempts: 1, threads: 1, models: 1 },
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:01:00.000Z",
});

describe("Discovery project navigation", () => {
  it("puts the named conversation above partial matches and its workers", () => {
    const rank = (title: string) =>
      discoveryThreadMatch("worker", title, ["site", "17"], () => "Water leak · site 17");
    expect(rank("Water leak · Site 17")).toBeLessThan(rank("Water leak · Site 170")!);
    expect(rank("Water leak · Site 17")).toBeLessThan(rank("Calibration")!);
    expect(discoveryThreadMatch("site-17", "Calibration", ["site-17"], () => "")).toBe(0);
    expect(discoveryThreadMatch("other", "Notes", ["site", "17"], () => "")).toBeUndefined();
  });
  it("keeps a crowded project together without absorbing unrelated conversations or ordinary forks", () => {
    const lead = ThreadId.make("lead");
    const legacy = ThreadId.make("legacy");
    const children = Array.from({ length: 245 }, (_, i) => ({
      id: ThreadId.make(`worker-${i}`),
      lineage: {
        rootThreadId: lead,
        parentThreadId: i ? ThreadId.make(`worker-${i - 1}`) : lead,
        relationshipToParent: "subagent" as const,
      },
    }));
    const fork = {
      parentThreadId: lead,
      rootThreadId: lead,
      relationshipToParent: "fork" as const,
    };
    const side = ThreadId.make("side");
    const code = ThreadId.make("unrelated");
    const threads = [
      ...children.reverse(),
      { id: side, lineage: { ...fork, sideChat: true } },
      { id: code, lineage: fork },
      {
        id: ThreadId.make("app-worker"),
        lineage: { ...fork, parentThreadId: code, relationshipToParent: "subagent" as const },
      },
    ];
    const group = (choices = new Map<ThreadId, boolean>()) =>
      discoveryMembers([lead, legacy], threads, (id) => choices.get(id));
    expect(group().size).toBe(248);
    expect(group().has(code)).toBe(false);
    expect(group().has(side)).toBe(true);
    expect(group(new Map([[legacy, false]])).size).toBe(247);
    expect(group().has(ThreadId.make("app-worker"))).toBe(false);
    expect(group(new Map([[code, true]])).size).toBe(250);
    expect(group(new Map([[lead, false]])).size).toBe(247);
    expect(group().has(legacy)).toBe(true);
  });
});

describe("discoveryMissionRows", () => {
  it("only shows a current explicit plan as the next test, never a milestone or stale step note", () => {
    const idea = {
      ...active("pilot"),
      goalId: "g",
      headline: "Recheck passed",
      steps: [
        { name: "Audit", state: "done" as const, note: "Failed before repair" },
        { name: "Scale up", state: "upcoming" as const },
      ],
    };
    const move = { text: "Repeat with dataset B", ideaId: idea.id };
    const goal = {
      id: "g",
      goal: "Experiment",
      name: "Experiment",
      rules: [],
      leadThreadId: null,
      plan: { standing: "", at: idea.updatedAt, next: [move] },
    };
    const row = (item: DiscoveryIdea, g = goal) =>
      discoveryMissionRows({ ideas: [item], goals: [g] }, [])[0];
    expect(row(idea)).toMatchObject({ next: move.text, evidence: idea.headline });
    expect(row(idea, { ...goal, plan: { ...goal.plan, next: [] } })?.next).toBeUndefined();
    expect(row({ ...idea, updatedAt: "2026-01-02T00:00:00.000Z" })?.next).toBeUndefined();
    for (const status of ["blocked", "waiting_on_you", "waiting_on_other", "win"] as const)
      expect(row({ ...idea, status })?.next).toBeUndefined();
    expect(
      discoveryMissionRows({ ideas: [idea], goals: [{ ...goal, paused: true }] }, [])[0],
    ).toMatchObject({ paused: true, next: undefined });
  });

  it("prioritizes withdrawn support over a recorded win and preserves the closed methods", () => {
    const ideas = [
      { ...active("blocked", "blocked"), detail: "Waiting on data" },
      {
        ...active("old", "win", true),
        withdrawn: "Reading missing",
        ways: [
          { name: "Rounding", state: "closed" as const, attempts: 2, source: "agent" as const },
        ],
      },
    ];
    const updates = [
      update(4, "withdrawn", "old", { note: "Reading missing" }),
      update(3, "finding", "blocked", { note: "Waiting on data" }),
      update(2, "win", "old", { after: "Confirmed" }),
    ];
    const rows = discoveryMissionRows({ goals: [], ideas, updates }, []);
    expect(rows[0]).toMatchObject({
      blocker: "Reading missing",
      evidence: undefined,
      next: undefined,
    });
    expect(rows[0]?.failed[0]?.name).toBe("Rounding");
    expect(rows[1]?.evidence).toBeUndefined();
    expect(discoveryNews({ ideas, updates }, 0).map((item) => item.kind)).toEqual([
      "withdrawn",
      "blocked",
    ]);
  });
});

describe("discoveryNews", () => {
  it("counts an identical blocked report once within a goal without merging different evidence", () => {
    const report = {
      ...active("a", "blocked"),
      headline: "Audit inconclusive",
      detail: "Missing readings",
    };
    const ideas = [
      report,
      { ...report, id: "copy" },
      { ...report, id: "other", detail: "Insufficient sample" },
      { ...report, id: "separate", goalId: "other" },
    ];
    const rows = discoveryMissionRows({ ideas, goals: [] }, []);
    expect(rows).toHaveLength(3);
    expect(rows[0]?.relatedIdeas.map((idea) => idea.id)).toEqual(["copy"]);
    expect(discoveryMissionRows({ ideas, goals: [] }, [], new Map([["copy", true]]))).toHaveLength(
      4,
    );
    expect(discoveryNews({ ideas }, 0).map((row) => row.ideaId)).toEqual([
      "a",
      "other",
      "separate",
    ]);
  });

  it("answers with the strongest unseen result per idea and leaves out what was seen", () => {
    const news = discoveryNews(
      {
        ideas: [active("a"), active("b")],
        // Newest first, as the board sends them.
        updates: [
          update(5, "attempt", "a"),
          update(4, "gain", "a"),
          update(3, "step", "b"),
          update(2, "step", "a"),
          update(1, "gain", "b"),
        ],
      },
      1,
    );
    expect(news.map((entry) => [entry.ideaId, entry.kind])).toEqual([
      ["a", "gain"],
      ["b", "step"],
    ]);
  });

  it("does not celebrate a result a later setback undid, or one the record no longer backs", () => {
    const news = discoveryNews(
      {
        ideas: [active("undone"), active("stuck", "blocked"), active("claimed", "closer")],
        updates: [
          update(6, "setback", "undone"),
          update(5, "step", "undone"),
          update(4, "step", "stuck"),
          update(3, "win", "claimed"),
          update(2, "ended", "gone", { how: "killed_by_test" }),
          update(1, "gain", "gone"),
        ],
      },
      0,
    );
    expect(news).toMatchObject([{ kind: "blocked", ideaId: "stuck", sequence: 0 }]);
  });

  it("puts a verified solution before a major advance, a new blocker and an incremental gain", () => {
    const updates = [
      update(6, "gain", "minor"),
      update(5, "blocked", "stalled"),
      update(4, "breakthrough", "major"),
      update(3, "target", "candidate"),
      update(2, "win", "won"),
      update(1, "gain", "stalled"),
    ];
    const ideas = [
      active("minor"),
      active("stalled", "blocked"),
      active("major", "waiting_on_other"),
      active("candidate"),
      active("won", "win", true),
    ];
    expect(discoveryNews({ ideas, updates }, 0).map((entry) => entry.kind)).toEqual([
      "win",
      "target",
      "breakthrough",
      "blocked",
      "gain",
    ]);
    const recovered = discoveryNews(
      { ideas: [active("stalled")], updates: [update(7, "unblocked", "stalled"), ...updates] },
      0,
    );
    expect(recovered.some((item) => item.ideaId === "stalled")).toBe(false);
  });

  it("shows a failed measurement in Blocked without changing the idea's status", () => {
    const news = discoveryNews(
      {
        ideas: [active("review")],
        updates: [
          update(3, "evidence", "review"),
          update(2, "failed_check", "review"),
          update(1, "target", "review"),
        ],
      },
      0,
    );
    expect(news.map((item) => item.kind)).toEqual(["failed_check"]);
    expect(discoveryOutcome("failed_check")).toBe("blocked");
    const followUp = discoveryNews(
      {
        ideas: [active("confirmed", "win", true), active("stalled", "blocked")],
        updates: [
          update(8, "evidence", "confirmed"),
          update(7, "failed_check", "confirmed"),
          update(6, "failed_check", "stalled"),
          update(5, "failed_check", "archived", { how: "won" }),
          update(4, "win", "archived"),
          update(3, "blocked", "stalled"),
          update(2, "win", "confirmed"),
        ],
      },
      0,
    );
    expect(followUp.map((item) => item.kind)).toEqual([
      "failed_check",
      "failed_check",
      "failed_check",
    ]);
  });

  it("shows a win once a different model checked it", () => {
    const news = discoveryNews(
      { ideas: [active("won", "win", true)], updates: [update(1, "win", "won")] },
      0,
    );
    expect(news.map((entry) => entry.kind)).toEqual(["win"]);
  });

  it("shows completed stages on older boards without notifying or promoting routine attempts", () => {
    const idea = {
      ...active("legacy", "waiting_on_other"),
      steps: [{ name: "Reduce the cases", state: "done" as const }],
      headline: "Asked for a copy",
    };
    const ideas = [idea, { ...idea, id: "new" }];
    expect(discoveryNews({ ideas, updates: [update(9, "attempt", "new")] }, 0)).toMatchObject([
      {
        sequence: 0,
        kind: "step",
        ideaId: "legacy",
        before: "Reduce the cases",
        after: "Asked for a copy",
      },
    ]);
  });

  it("keeps a new blocker and small gain visible even after a run of wins", () => {
    const fresh = [
      update(7, "win", "a"),
      update(6, "win", "b"),
      update(5, "win", "c"),
      update(4, "target", "d"),
      update(3, "breakthrough", "e"),
      update(2, "blocked", "f"),
      update(1, "gain", "g"),
    ];
    expect(discoveryPreview(fresh).map((item) => item.kind)).toEqual([
      "win",
      "target",
      "breakthrough",
      "blocked",
      "gain",
    ]);
  });

  it("keeps a recovery after a setback and surfaces new findings ahead of read results", () => {
    const board = {
      ideas: [active("a", "waiting_on_other"), active("b")],
      updates: [
        update(4, "finding", "a"),
        update(3, "setback", "a"),
        update(2, "target", "b"),
        update(1, "target", "a"),
      ],
    };
    expect(discoveryNews(board, 2).map((item) => item.sequence)).toEqual([4, 2]);
    expect(discoveryNews(board, 4).map((item) => item.sequence)).toEqual([2, 4]);
  });
});

describe("discoveryActions", () => {
  it("counts each hold once and never hides a question based on an unrelated later choice", () => {
    const askedAt = "2026-01-01T00:00:00.000Z";
    const question = (id: string) => ({
      id,
      ideaId: id,
      question: "Resume?",
      options: ["Wait", "Resume"],
      askedAt,
      laterChoice: "The owner asked to wait.",
    });
    const board = {
      ideas: [
        active("waiting", "waiting_on_you"),
        active("noQuestion", "waiting_on_you"),
        active("old"),
      ],
      decisions: [
        question("old"),
        question("waiting"),
        question("chat"),
        { ...question("superseded"), ideaId: "waiting", askedAt: "2025-12-31T23:00:00.000Z" },
        { id: "next", ideaId: "old", question: "Start more?", options: ["Yes", "No"], askedAt },
        { ...question("stop"), heldStop: true },
      ],
      errands: [{ id: "done", text: "Review", createdAt: askedAt, done: true }],
      talk: [
        {
          id: "message",
          decisionId: "chat",
          askedAt,
          text: "Why?",
          threadId: ThreadId.make("lead"),
        },
      ],
    };
    const result = discoveryActions(board);
    expect(result.count).toBe(7);
    expect(result.decisions.map((item) => item.id)).toContain("next");
    expect(result.waiting.map((idea) => idea.id)).toEqual(["noQuestion"]);
    expect(result.decisions.map((entry) => entry.id)).toEqual(
      expect.arrayContaining(["old", "chat", "superseded"]),
    );
    expect(result.done).toHaveLength(1);
    const task = {
      id: "task",
      text: "Fetch a table",
      ideaId: "noQuestion",
      createdAt: askedAt,
      done: false,
    };
    const withTask = discoveryActions({ ...board, errands: [task] });
    expect(withTask.count).toBe(7);
    expect(withTask.waiting).toEqual([]);
    expect(withTask.errands).toEqual([task]);
  });

  it("shows one owner request at the deputy, leaving routine worker questions and unrelated threads out", () => {
    const deputyId = ThreadId.make("deputy");
    const workerId = ThreadId.make("worker");
    const board = {
      goals: [
        {
          id: "goal",
          name: "Test",
          goal: "Test",
          rules: [],
          leadThreadId: ThreadId.make("lead"),
          deputyThreadId: deputyId,
        },
      ],
      ideas: [{ ...active("idea", "waiting_on_you"), threadId: workerId }],
      decisions: [],
      errands: [],
      talk: [],
    };
    const deputy = {
      id: deputyId,
      title: "Deputy",
      hasPendingUserInput: false,
      hasPendingApprovals: false,
      lineage: { rootThreadId: deputyId, parentThreadId: null, relationshipToParent: null },
    };
    const worker = {
      ...deputy,
      id: workerId,
      hasPendingApprovals: true,
      lineage: {
        rootThreadId: deputyId,
        parentThreadId: deputyId,
        relationshipToParent: "subagent" as const,
      },
    };
    const other = { ...deputy, id: ThreadId.make("unrelated"), hasPendingUserInput: true };
    const requests = discoveryRequests(board, [
      { ...deputy, pendingSubagentRequest: "approval" },
      worker,
      other,
    ]);
    expect(requests.map((thread) => thread.id)).toEqual([deputyId]);
    expect(discoveryActions(board, requests).count).toBe(1);
    const side = {
      ...worker,
      id: ThreadId.make("side"),
      lineage: { ...worker.lineage, sideChat: true, relationshipToParent: "fork" as const },
    };
    const members = new Set([deputy.id, side.id]);
    const inParent = discoveryRequests(
      board,
      [{ ...deputy, pendingSubagentRequest: "approval" }, side],
      members,
    );
    expect(inParent.map((t) => t.id)).toEqual([deputyId]);
    expect(discoveryRequests(board, [side], members).map((t) => t.id)).toEqual([side.id]);
    const cleared = discoveryRequests(board, [
      deputy,
      { ...worker, hasPendingApprovals: false, hasPendingUserInput: true },
      other,
    ]);
    expect(cleared).toEqual([]);
    const standalone = { ...other, id: ThreadId.make("legacy"), title: "Site 17" };
    const grouped = new Set([deputyId, standalone.id]);
    const pending = discoveryRequests(board, [deputy, standalone, other], grouped);
    expect(pending.map((request) => request.id)).toEqual([standalone.id]);
    expect(
      discoveryRequests(
        board,
        [deputy, { ...standalone, hasPendingUserInput: false }, other],
        grouped,
      ),
    ).toEqual([]);
    expect(discoveryActions({ ...board, ideas: [active("idea")] }, cleared).count).toBe(0);
  });
});

describe("discoveryTimeline", () => {
  it("keeps current reports before history is available and folds repeated launches without losing an idea", () => {
    const report = (id: string) =>
      ({ id, headline: "Starting", updatedAt: update(1, "opened", id).at }) as never;
    const ideas = [report("a"), report("b"), report("c")];
    const updates = [update(1, "opened", "c")];
    expect(discoveryReports({ ideas, updates })).toEqual([ideas]);
    expect(discoveryTimeline({ ideas, updates, decided: [], talk: [] })).toHaveLength(1);
  });

  it("merges changes, answers, choices and talk by time and folds a run of attempts", () => {
    const at = (second: number) => `2026-01-01T00:00:${String(second).padStart(2, "0")}.000Z`;
    const timeline = discoveryTimeline({
      ideas: [],
      updates: [
        update(7, "attempt", "a"),
        update(6, "attempt", "a"),
        update(5, "attempt", "b"),
        update(3, "step", "a"),
      ],
      decided: [{ id: "d", text: "Paused the climb", at: at(4) }],
      answered: [{ id: "q", question: "Run it?", answer: "Run it", at: at(8) }],
      talk: [
        { id: "t", text: "Any news?", threadId: "lead" as never, askedAt: at(1), repliedAt: at(9) },
        // Talk about an open question is shown with that question.
        { id: "u", decisionId: "q2", text: "Why?", threadId: "lead" as never, askedAt: at(2) },
      ],
    });
    expect(
      timeline.map((entry) =>
        entry.type === "update" ? `${entry.update.kind}:${entry.attempts}` : entry.type,
      ),
    ).toEqual(["talk", "answered", "attempt:2", "attempt:1", "decided", "step:1"]);
  });
});

describe("discoveryStages", () => {
  const step = (name: string, state: "done" | "current" | "upcoming") => ({ name, state });
  const idea = (more: Partial<Parameters<typeof discoveryStages>[0]>) => ({
    steps: [step("Build", "done"), step("Check", "current"), step("Climb", "upcoming")],
    status: "slow" as const,
    effort: { checkedByOther: false, attempts: 0, threads: 0, models: 0 },
    ...more,
  });

  it("runs from the first step to the finish, adding the board's own two marks", () => {
    expect(
      discoveryStages(idea({})).map((stage) => `${stage.kind}:${stage.done}:${stage.here}`),
    ).toEqual([
      "step:true:false",
      "step:false:true",
      "step:false:false",
      "check:false:false",
      "finish:false:false",
    ]);
    // With every listed step behind it, the idea stands at the first mark it has not reached.
    const past = discoveryStages(idea({ steps: [step("Build", "done")] }));
    expect(past.map((stage) => stage.here)).toEqual([false, true, false]);
    expect(discoveryStages(idea({ status: "win" })).at(-1)).toMatchObject({ done: true });
  });

  it("puts the idea closest to the finish first, a win before all", () => {
    const far = { id: "far", ...idea({}) };
    const near = { id: "near", ...idea({ steps: [step("Build", "done")] }) };
    const won = { id: "won", ...idea({ status: "win" }) };
    const ordered = discoveryByProgress([far, near, won]);
    expect(ordered.map((entry) => entry.id)).toEqual(["won", "near", "far"]);
  });
});

describe("discoveryGoalTree", () => {
  const environmentId = EnvironmentId.make("mac"),
    windows = EnvironmentId.make("windows");
  const goal = {
    id: DiscoveryGoalId.make("campaign"),
    leadThreadId: ThreadId.make("lead"),
    deputyThreadId: ThreadId.make("deputy"),
  };
  const thread = (
    id: string,
    parent?: string,
    more: Partial<DiscoveryMember> = {},
  ): DiscoveryMember => ({
    id: ThreadId.make(id),
    title: id,
    environmentId,
    machine: "Mac",
    role: "worker",
    updatedAt: "2026-12-10T10:00:00Z",
    ideaIds: [],
    status: "finished",
    ...(parent && { parentId: ThreadId.make(parent) }),
    ...more,
  });
  const head = [
    thread("lead", undefined, { role: "lead" }),
    thread("deputy", undefined, { role: "deputy" }),
  ];
  const tree = (threads: DiscoveryMember[]) =>
    discoveryGoalTree({ goal, environmentId, ideas: [], threads });

  it("counts unique conversations at every depth and exposes finished siblings only on demand", () => {
    const win = { environmentId: windows, machine: "Windows", status: "running" } as const;
    const rows = [
      ...head,
      thread("earlier", undefined, { role: "standalone", goalId: goal.id }),
      ...Array.from({ length: 655 }, (_, i) => thread("site " + i, "earlier")),
      thread("round", "site 17"),
      thread("run", "round", { status: "running" }),
      thread("run", "round", win),
      thread("run", "round", win),
      thread("sibling", "round", win),
      thread("idle", "lead", { status: "idle" }),
      thread("hidden", "deputy", { role: "side_chat" }),
      thread("other"),
      thread("unrelated", "other"),
      thread("another goal", "lead", { goalId: DiscoveryGoalId.make("other") }),
      thread("excluded", "another goal"),
    ];
    const t = tree(rows);
    expect(t).toMatchObject({ running: 3, finished: 659, unknown: 0 });
    expect(new Set(t.rows.map((r) => r.key)).size).toBe(663);
    const active = discoveryTreeView(t.rows, "", false, new Map());
    expect(active.filter((r) => r.thread.status === "running")).toHaveLength(3);
    const nested = tree([
      ...rows,
      thread("nested", "run", { ...win, parentEnvironmentId: windows }),
    ]);
    const path = discoveryTreeView(nested.rows, "nested", false, new Map());
    expect(path.map((r) => r.thread.environmentId)).toEqual([
      environmentId,
      environmentId,
      environmentId,
      windows,
      windows,
    ]);
    expect(nested.running).toBe(4);
    expect(active.find((r) => r.thread.id === "earlier")).toMatchObject({
      belowWorking: 3,
      below: 659,
    });
    const search = discoveryTreeView(t.rows, "site 117", false, new Map());
    expect(search.map((r) => r.thread.title)).toEqual(["earlier", "site 117"]);
    const collapsed = discoveryTreeView(t.rows, "", true, new Map([[search[0]!.key, false]]));
    expect(collapsed.some((r) => r.thread.title === "site 17")).toBe(false);
    expect(collapsed.find((r) => r.thread.title === "earlier")?.belowWorking).toBe(3);
    expect(
      discoveryTreeView(t.rows, "", true, new Map([[search[0]!.key, true]])).some(
        (r) => r.thread.title === "site 17",
      ),
    ).toBe(true);
  });

  it("survives missing leads, cycles, offline peers and a reopened child", () => {
    const old = thread("old", "back", { goalId: goal.id });
    const current = (status: DiscoveryMember["status"] & string) =>
      tree([
        old,
        thread("back", "old"),
        thread("peer", "old", { environmentId: windows, status }),
        thread("orphan", "missing", { goalId: goal.id }),
      ]);
    expect(current("unknown")).toMatchObject({ finished: 3, running: 0, unknown: 1 });
    expect(current("running")).toMatchObject({ finished: 3, running: 1, unknown: 0 });
    expect(current("finished")).toMatchObject({ finished: 4, running: 0, unknown: 0 });
    expect(current("finished").rows).toHaveLength(4);
  });

  it("uses the thread's own run, never its busy descendants or delegated tasks", () => {
    const parent = {
      runningSubagentCount: 12,
      remoteWorking: true,
      runtime: null,
      latestRun: null,
      settledAt: null,
    };
    expect(discoveryOwnState(parent)).toBe("idle");
    expect(discoveryOwnState({ ...parent, blockedOnThreadWait: true })).toBe("idle");
    expect(discoveryOwnState({ ...parent, settledAt: "2026-12-10T10:00:00Z" })).toBe("finished");
    expect(discoveryOwnState({ ...parent, connectionPhase: "offline" })).toBe("unknown");
  });
});
