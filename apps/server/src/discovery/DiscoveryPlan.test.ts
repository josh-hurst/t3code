import { assert, describe, it } from "@effect/vitest";
import {
  type DiscoveryAttention,
  type DiscoveryOutcome,
  type DiscoveryResearcher,
  type DiscoverySessionKind,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { compareTurns, pickResearcher, planIdea, type SessionMove } from "./DiscoveryPlan.ts";
import type { SessionRow, StoredIdea } from "./DiscoveryStore.ts";

const START = Date.parse("2026-12-22T00:00:00.000Z");
const HOUR = 60;
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

interface Past {
  readonly kind?: DiscoverySessionKind;
  readonly outcome?: DiscoveryOutcome;
  readonly model?: string;
  readonly thread?: string;
  readonly minutes?: number;
  readonly reason?: SessionRow["reason"];
  readonly verdict?: Record<string, unknown>;
  readonly about?: string;
  readonly limitUntil?: string;
  readonly failure?: string;
  /** How much a search left of the claim. */
  readonly left?: number;
  readonly running?: boolean;
  readonly lane?: string;
  /** Started together with the entry before it. */
  readonly beside?: boolean;
}

const size = (level: number) => ({ level, why: "It matters." });
const verdicts: Partial<Record<DiscoveryOutcome, Record<string, unknown>>> = {
  result: { statement: "Every graph has one.", size: size(4), weakest: "Step 3." },
  progress: { next: "Try n = 7." },
  nothing: { untried: "None." },
  dead: { cause: "disproved", evidence: "A counterexample.", reopen: "A weaker claim." },
  blocked: { who: "others", what: "A reply." },
  holds: { weakest: "Step 3." },
  gaps: { objections: [{ where: "Step 3", problem: "It does not follow." }] },
  close: {},
};

/** Sessions one after another, each ending as it says. */
function history(...past: ReadonlyArray<Past>): {
  readonly sessions: ReadonlyArray<SessionRow>;
  readonly now: number;
} {
  let now = START;
  let before = START;
  const sessions = past.map((entry, index): SessionRow => {
    if (entry.beside !== true) before = now;
    const startedAt = iso(before);
    if (entry.running !== true) now += (entry.minutes ?? HOUR) * 60_000;
    const kind = entry.kind ?? "work";
    const verdict = entry.verdict ?? verdicts[entry.outcome ?? "done"];
    return {
      id: `s${index}`,
      ideaId: "idea",
      kind,
      startedAt,
      endedAt: entry.running === true ? undefined : iso(now),
      model: entry.model ?? "model-a",
      threadId: ThreadId.make(entry.thread ?? "one"),
      headline: `headline ${index}`,
      ...(entry.reason === undefined ? {} : { reason: entry.reason }),
      ...(entry.lane === undefined ? {} : { lane: entry.lane }),
      ...(entry.about === undefined ? {} : { about: entry.about }),
      ...(entry.limitUntil === undefined ? {} : { limitUntil: entry.limitUntil }),
      ...(entry.failure === undefined ? {} : { failure: entry.failure }),
      ...(entry.outcome === undefined ? {} : { outcome: entry.outcome }),
      ...(verdict === undefined
        ? {}
        : {
            report: {
              verdict: { outcome: entry.outcome, ...verdict },
              headline: `headline ${index}`,
              learned: "Something.",
              ...(kind === "check" ? { size: size(4), files: [] } : { tried: [], files: [] }),
              ...(entry.left === undefined
                ? {}
                : { closest: "A patent.", sources: [], left: size(entry.left) }),
            } as never,
          }),
    };
  });
  return { sessions, now };
}

const planFor = (wanted: number, idea: Partial<StoredIdea>, ...past: ReadonlyArray<Past>) => {
  const { sessions, now } = history(...past);
  return planIdea(idea, sessions, now, wanted);
};
const plan = (idea: Partial<StoredIdea>, ...past: ReadonlyArray<Past>) => planFor(1, idea, ...past);

/** Each move in a few words: what, why, whose thread goes on, and the models passed over. */
const moves = (idea: Partial<StoredIdea>, ...past: ReadonlyArray<Past>) =>
  movesFor(1, idea, ...past);
const movesFor = (wanted: number, idea: Partial<StoredIdea>, ...past: ReadonlyArray<Past>) =>
  planFor(wanted, idea, ...past).moves.map((move) =>
    move.do === "session"
      ? [
          move.kind,
          move.reason,
          ...(move.continues === undefined ? [] : [`in ${move.continues.threadId}`]),
          ...(move.avoid.length === 0 ? [] : [`not ${move.avoid.join(", ")}`]),
        ].join(" · ")
      : move.do === "end"
        ? `end · ${move.how}`
        : `wait · ${move.waiting.on}`,
  );

const claim = "Every graph has one.";
const first = { outcome: "result" } as const;
const read = { kind: "check", outcome: "holds", model: "model-b", thread: "reader" } as const;
const searched = { kind: "prior", outcome: "new", model: "model-b", about: claim } as const;
const close = { ...searched, outcome: "close" } as const;
const cutOff = { outcome: "failed", failure: "Claude API rate limit reached." } as const;

describe("DiscoveryPlan", () => {
  it.each<[string, ReadonlyArray<string>, Partial<StoredIdea>, ...ReadonlyArray<Past>]>([
    ["a new idea starts", ["work · start"], {}],
    [
      "progress goes on in the same thread",
      ["work · continue · in one"],
      {},
      { outcome: "progress" },
    ],
    [
      "a full thread hands over to a fresh one",
      ["work · fresh · not model-a"],
      { size: size(5) },
      { outcome: "progress", minutes: 10 * HOUR },
    ],
    [
      "the first stop is pushed",
      ["work · push · in one"],
      {},
      { outcome: "nothing", minutes: 5 * HOUR },
    ],
    [
      "another model starts fresh once pushing got nowhere",
      ["work · fresh · not model-a"],
      {},
      { outcome: "nothing", minutes: 5 * HOUR },
      { outcome: "nothing", reason: "push" },
      { outcome: "nothing", reason: "push" },
    ],
    [
      "two models and enough hours give an idea up",
      ["end · exhausted"],
      {},
      { outcome: "nothing", minutes: 3 * HOUR },
      { outcome: "nothing", reason: "push" },
      { outcome: "nothing", reason: "push" },
      { outcome: "nothing", model: "model-b", thread: "two" },
      { outcome: "nothing", model: "model-b", thread: "two", reason: "push" },
      { outcome: "nothing", model: "model-b", thread: "two", reason: "push" },
    ],
    [
      "a bigger idea gets more hours first",
      ["work · fresh · not model-b"],
      { size: size(5) },
      { outcome: "nothing", minutes: 3 * HOUR },
      { outcome: "nothing", reason: "push" },
      { outcome: "nothing", reason: "push" },
      { outcome: "nothing", model: "model-b", thread: "two" },
      { outcome: "nothing", model: "model-b", thread: "two", reason: "push" },
      { outcome: "nothing", model: "model-b", thread: "two", reason: "push" },
    ],
    [
      "a verdict of dead gets a second opinion",
      ["work · second_opinion · not model-a"],
      {},
      { outcome: "dead", minutes: 5 },
    ],
    [
      "a second model that agrees ends it with the first one's cause",
      ["end · known"],
      {},
      { outcome: "dead", verdict: { ...verdicts["dead"], cause: "known" } },
      { outcome: "nothing", model: "model-b", thread: "two" },
    ],
    [
      "a second model that finds a way goes on",
      ["work · continue · in two"],
      {},
      { outcome: "dead" },
      { outcome: "progress", model: "model-b", thread: "two" },
    ],
    [
      "published work is searched before anyone reads a result",
      ["prior · prior · not model-a"],
      {},
      first,
    ],
    [
      "a result that is not published is read by another model",
      ["check · check · not model-a"],
      {},
      first,
      searched,
    ],
    [
      "a result that published work leaves little of is set aside",
      ["end · set_aside"],
      {},
      { ...first, minutes: 5 * HOUR },
      { ...close, left: 2 },
    ],
    [
      "an idea that had little time goes on past published work first",
      ["work · narrow · in one · not model-a"],
      {},
      first,
      { ...close, left: 2 },
    ],
    [
      "a result that is still worth having beside published work is read",
      ["check · check · not model-a"],
      {},
      first,
      { ...close, left: 3 },
    ],
    [
      "what the owner asked for goes on past published work",
      ["work · narrow · in one · not model-a"],
      { byOwner: true },
      first,
      { ...close, left: 2 },
    ],
    [
      "what went on past published work is searched for again",
      ["prior · prior · not model-a"],
      { byOwner: true },
      first,
      { ...close, left: 2 },
      { outcome: "failed", reason: "narrow" },
      { ...first, reason: "retry", verdict: { ...verdicts["result"], statement: "All have two." } },
    ],
    [
      "the author repairs what the reader found",
      ["work · repair · in one · not model-a"],
      {},
      first,
      searched,
      { ...read, outcome: "gaps" },
    ],
    [
      "a repaired claim is read again but not searched for again",
      ["check · check · not model-a"],
      {},
      first,
      searched,
      { ...read, outcome: "gaps" },
      { ...first, reason: "repair", verdict: { ...verdicts["result"], statement: "Most have." } },
    ],
    [
      "a repair that gives another answer is searched for again",
      ["prior · prior · not model-a"],
      {},
      first,
      searched,
      { ...read, outcome: "gaps" },
      {
        ...first,
        reason: "repair",
        verdict: { ...verdicts["result"], statement: "None has.", newAnswer: true },
      },
    ],
    [
      "the author's thread is left once its claims keep failing",
      ["work · fresh · not model-a"],
      {},
      ...[1, 2, 3, 4].flatMap(() => [first, { ...read, outcome: "gaps" } as const]),
    ],
    [
      "a published result is narrowed to what is new",
      ["work · narrow · in one · not model-a"],
      {},
      first,
      { ...searched, outcome: "known" },
      read,
    ],
    ["a result that passed is written up", ["write · write · in one"], {}, first, read, searched],
    [
      "a result nobody published is written up although something close was",
      ["write · write · in one"],
      {},
      first,
      read,
      { ...searched, outcome: "close" },
    ],
    [
      "a written result is found",
      ["end · found"],
      {},
      first,
      read,
      searched,
      { kind: "write", outcome: "done" },
    ],
    [
      "a big result needs a second reader, the author's model before the same reader again",
      ["check · check · not model-b, model-a"],
      {},
      { ...first, verdict: { ...verdicts["result"], size: size(5) } },
      read,
      searched,
    ],
    [
      "a partial result is claimed before its idea is given up",
      ["work · salvage · in one"],
      {},
      {
        outcome: "nothing",
        minutes: 9 * HOUR,
        verdict: { untried: "None.", partial: { statement: "For n < 9.", size: size(4) } },
      },
      { outcome: "nothing", reason: "push" },
      { outcome: "nothing", model: "model-b", thread: "two", minutes: 9 * HOUR },
      { outcome: "nothing", model: "model-b", thread: "two", reason: "push" },
    ],
    [
      "endless progress is set aside",
      ["end · set_aside"],
      { size: size(2) },
      { outcome: "progress", minutes: 12 * HOUR },
    ],
    [
      "progress in name only moves to another model",
      ["work · fresh · not model-a"],
      {},
      { outcome: "progress", minutes: 2 },
      { outcome: "progress", minutes: 2 },
      { outcome: "progress", minutes: 2 },
    ],
    ["one error is picked up in place", ["work · retry · in one"], {}, { outcome: "failed" }],
    [
      "a second error goes to another model",
      ["work · fresh · not model-a, model-a"],
      {},
      { outcome: "failed" },
      { outcome: "failed" },
    ],
    [
      "errors in a row rest the idea",
      ["wait · errors"],
      {},
      ...[1, 2, 3, 4].map(() => ({ outcome: "failed" }) as const),
    ],
    [
      "a long session waits out a short usage limit",
      ["wait · limit"],
      {},
      { outcome: "failed", minutes: 3 * HOUR, limitUntil: "2026-12-22T04:00:00.000Z" },
    ],
    [
      "a usage limit days away leaves the thread to whoever is free",
      ["work · retry · in one · not model-a"],
      {},
      { outcome: "failed", minutes: 3 * HOUR, limitUntil: "2026-12-26T00:00:00.000Z" },
    ],
    [
      "however often a limit gets in the way, the thread that got furthest goes on",
      ["work · retry · in one · not model-a"],
      {},
      { ...cutOff, minutes: 5 * HOUR },
      { ...cutOff, minutes: 0, reason: "retry" },
      ...["two", "three", "four"].map((thread) => ({ ...cutOff, minutes: 0, thread })),
    ],
    [
      "a session someone stopped is picked up in place once it may go on",
      ["work · retry · in one"],
      {},
      { outcome: "progress" },
      { outcome: "stopped" },
    ],
    [
      "effort before an idea was reopened no longer counts",
      ["work · fresh · not model-a"],
      { reopenedAt: "2026-12-22T09:00:00.000Z" },
      { outcome: "dead" },
      { outcome: "dead", thread: "two" },
    ],
  ])("%s", (_name, expected, idea, ...past) => {
    assert.deepEqual(moves(idea, ...past), expected);
  });

  it("starts nothing while an author works and only what is missing while a reader reads", () => {
    const writing = plan({}, first, { kind: "check", running: true });
    assert.equal(writing.state, "checking");
    assert.deepEqual(
      writing.moves.map((move) => (move as SessionMove).kind),
      ["prior"],
    );
    const working = plan({}, { running: true });
    assert.equal(working.state, "working");
    assert.deepEqual(working.moves, []);
    // A thread someone started by hand holds the engine off just the same.
    assert.deepEqual(plan({}, { kind: "linked", running: true }).moves, []);
  });

  const second = { lane: "s1", reason: "join", thread: "two", model: "model-b" } as const;
  const busy = { running: true } as const;
  it.each<[string, number, ReadonlyArray<string>, ...ReadonlyArray<Past>]>([
    ["more attention starts two at once", 2, ["work · start", "work · join"]],
    ["one joins an author at work", 2, ["work · join · not model-a"], busy],
    ["nobody joins a full idea", 2, [], busy, { ...second, ...busy, beside: true }],
    ["all in fills every place", 4, Array(3).fill("work · join · not model-a"), busy],
    [
      "each goes on in its own thread",
      2,
      ["work · continue · in one", "work · continue · in two"],
      { outcome: "progress" },
      { ...second, outcome: "progress", beside: true },
    ],
    [
      "with less attention the first goes on alone",
      1,
      ["work · continue · in one"],
      { outcome: "progress" },
      { ...second, outcome: "progress", beside: true },
    ],
    [
      "an idea is not given up while a second way in is moving",
      1,
      ["work · continue · in two"],
      { outcome: "nothing", minutes: 5 * HOUR },
      { outcome: "nothing", reason: "push" },
      { outcome: "nothing", reason: "push" },
      { ...second, outcome: "progress" },
    ],
    [
      "a claim is seen through while the other goes on, and nobody new joins",
      3,
      ["prior · prior · not model-b"],
      busy,
      { ...second, outcome: "result", beside: true },
    ],
    [
      "the author repairs a claim beside the other",
      2,
      ["work · repair · in two · not model-b"],
      busy,
      { ...second, outcome: "result", beside: true },
      { ...searched, model: "model-a" },
      { ...read, outcome: "gaps" },
    ],
    [
      "nobody replaces a second researcher that was stopped by hand",
      2,
      [],
      busy,
      { ...second, outcome: "stopped", beside: true },
    ],
    ["nobody joins a dead end", 2, ["work · second_opinion · not model-a"], { outcome: "dead" }],
    ["attention turned off starts nothing", 0, ["wait · paused"], { outcome: "progress" }],
  ])("%s", (_name, wanted, expected, ...past) => {
    assert.deepEqual(movesFor(wanted, {}, ...past), expected);
  });

  it("asks the ones that are too many to finish, the newest first", () => {
    const both = [busy, { ...second, ...busy, beside: true }] as const;
    const surplus = (wanted: number, ...past: ReadonlyArray<Past>) =>
      planFor(wanted, {}, ...past).surplus.map((session) => session.id);
    assert.deepEqual(surplus(2, ...both), []);
    assert.deepEqual(surplus(1, ...both), ["s1"]);
    assert.deepEqual(surplus(0, ...both), ["s1", "s0"]);
    // Once a result has passed everything, the others have nothing left to look for.
    assert.deepEqual(
      surplus(2, busy, { ...second, outcome: "result", beside: true }, read, searched),
      ["s0"],
    );
  });

  it("waits until the time it was given, then goes on", () => {
    const waiting = { on: "others", until: "2026-12-22T05:00:00.000Z" } as const;
    const blocked = { outcome: "blocked" } as const;
    assert.equal(plan({ waiting }, blocked).state, "waiting");
    assert.deepEqual(moves({ waiting }, { ...blocked, minutes: 6 * HOUR }), [
      "work · continue · in one",
    ]);
  });

  it("sees a claimed result through before it opens something new", () => {
    const turn = (
      move: Partial<SessionMove>,
      idea: Partial<StoredIdea> = {},
      attention: DiscoveryAttention = "normal",
    ) => ({
      attention,
      idea: { createdAt: "2026-12-22T00:00:00.000Z", ...idea },
      move: { do: "session", kind: "work", reason: "start", avoid: [], ...move } as SessionMove,
    });
    const check = turn({ kind: "check", reason: "check" });
    const asked = turn({}, { firstAt: "2026-12-22T01:00:00.000Z" });
    const underWay = turn({ reason: "continue" });
    const owners = turn({}, { byOwner: true, size: size(2) });
    const big = turn({}, { size: size(6) });
    const small = turn({}, { size: size(2) });
    const more = turn({}, { size: size(1) }, "more");
    const less = turn({ reason: "continue" }, { size: size(8) }, "less");
    assert.deepEqual([less, small, big, owners, underWay, more, asked, check].sort(compareTurns), [
      check,
      asked,
      more,
      underWay,
      owners,
      big,
      small,
      less,
    ]);
  });

  it("picks a different model on the machine that has the idea's files", () => {
    const desktop = EnvironmentId.make("desktop");
    const who = (model: string, environmentId?: EnvironmentId): DiscoveryResearcher => ({
      model: { instanceId: ProviderInstanceId.make("main"), model },
      ...(environmentId === undefined
        ? {}
        : { machine: { environmentId, projectId: ProjectId.make("lab") } }),
    });
    const researchers = [who("a"), who("b"), who("a", desktop), who("c", desktop)];
    const pick = (input: Partial<Parameters<typeof pickResearcher>[0]>) => {
      const found = pickResearcher({
        researchers,
        machine: null,
        avoid: [],
        unavailable: () => false,
        load: () => 0,
        ...input,
      });
      return found && `${found.model.model}@${found.machine?.environmentId ?? "here"}`;
    };
    assert.equal(pick({}), "a@here");
    assert.equal(pick({ avoid: ["a"] }), "b@here");
    assert.equal(pick({ avoid: ["b", "a"] }), "a@here");
    assert.equal(pick({ machine: desktop, avoid: ["a"] }), "c@desktop");
    assert.equal(
      pick({ machine: undefined, load: (one) => (one.machine === undefined ? 1 : 0) }),
      "a@desktop",
    );
    assert.equal(pick({ unavailable: (one) => one.machine === undefined }), undefined);
    assert.equal(pick({ machine: "gone" }), "a@here");
  });
});
