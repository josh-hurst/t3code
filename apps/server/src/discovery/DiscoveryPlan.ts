// What happens next with an idea, decided from its sessions alone. No agent rules on another's work:
// a result needs a reader who tried to break it, and an ending needs a second try that failed.
//
// The rules come from this fork's own research history. Results came out of single sessions of four
// to ten hours, and most ideas that died had one short session behind them.
import type {
  DiscoveryAttention,
  DiscoveryChecks,
  DiscoveryEndingHow,
  DiscoveryNextReason,
  DiscoveryResearcher,
  DiscoverySessionKind,
  DiscoveryState,
  DiscoveryWaiting,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { checkReportOf, priorReportOf, workReportOf } from "./DiscoveryReports.ts";
import type { SessionRow, StoredIdea } from "./DiscoveryStore.ts";

const HOUR_MS = 60 * 60_000;

/** Hours in one thread before a fresh one takes over from its notes. */
const THREAD_HOURS = 10;
/** Threads after which an idea that gets nowhere is given up, however short they were. */
const THREADS_MAX = 5;
/** Times one thread is asked to go on after it says nothing is left to try. */
const PUSHES = 2;
/** Times one author may claim a result that a reader then finds wrong. */
const CLAIMS = 4;
/** An idea may report progress for this many times its floor of hours without a result. */
const PROGRESS_FLOORS = 6;
/** Progress reported this quickly, this often in a row, is a session that is not working. */
const IDLE_MINUTES = 10;
const IDLE_SESSIONS = 3;
/** Extra researchers that came to nothing on an idea, after which no more are sent beside it. */
const DRY_LANES = 4;
/** Failures in a row after which an idea rests, twice as long after each further one. */
const FAILURES = 4;
/** A session this long is worth waiting for when a usage limit ended it. */
const WORTH_WAITING_MINUTES = 30;
const WORTH_WAITING_MS = 2 * HOUR_MS;

/** A partial result this big is claimed by itself before its idea is given up. */
const SALVAGE_LEVEL = 3;
/** What is left of a claim beside the closest published work has to matter this much. */
const LEFT_LEVEL = 3;
/** From this level on, two readers have to agree. */
const TWO_READERS_LEVEL = 5;

/** Hours of work an idea gets before "nothing works" is believed. More is at stake, more is tried. */
const hoursBeforeGivingUp = (level: number | undefined) =>
  level === undefined || level === 3 ? 4 : level >= 5 ? 12 : level === 4 ? 8 : 2;

export interface SessionMove {
  readonly do: "session";
  readonly kind: Extract<DiscoverySessionKind, "work" | "prior" | "check" | "write">;
  readonly reason: DiscoveryNextReason;
  /** The session whose thread goes on. Absent for a fresh thread. */
  readonly continues?: SessionRow;
  /** The lane it goes on in. A `join` opens its own, and the first lane has no name. */
  readonly lane?: string;
  /** Models to pass over while another is free, the least wanted first. */
  readonly avoid: ReadonlyArray<string>;
}

export type Move =
  | SessionMove
  | { readonly do: "wait"; readonly waiting: DiscoveryWaiting }
  | {
      readonly do: "end";
      readonly how: DiscoveryEndingHow;
      readonly reason: string;
      readonly reopen?: string;
    };

export interface IdeaPlan {
  readonly state: DiscoveryState;
  readonly moves: ReadonlyArray<Move>;
  /** The result being seen through, with how far its checks have come. */
  readonly claim?: SessionRow;
  readonly checks?: DiscoveryChecks;
  /** Researchers at work that are more than the idea gets now. */
  readonly surplus: ReadonlyArray<SessionRow>;
}

type Idea = Pick<
  StoredIdea,
  "size" | "byOwner" | "ending" | "waiting" | "reopenedAt" | "attentionAt"
>;

const WORK_OUTCOMES = new Set(["result", "progress", "nothing", "dead", "blocked"]);
const isWork = (session: SessionRow) => session.kind === "work" || session.kind === "linked";
const reportedWork = (session: SessionRow) =>
  isWork(session) &&
  session.endedAt !== undefined &&
  session.outcome !== undefined &&
  WORK_OUTCOMES.has(session.outcome);
const reported = (kind: DiscoverySessionKind) => (session: SessionRow) =>
  session.kind === kind &&
  session.endedAt !== undefined &&
  session.outcome !== undefined &&
  session.outcome !== "failed" &&
  session.outcome !== "stopped";

const threadOf = (session: SessionRow) =>
  `${session.environmentId ?? ""}\n${session.threadId ?? session.id}`;
const at = (time: string | undefined) => (time === undefined ? 0 : Date.parse(time));
export const minutesOf = (session: SessionRow, now: number) =>
  session.minutes ??
  Math.max(
    0,
    Math.round(
      ((session.endedAt === undefined ? now : at(session.endedAt)) - at(session.startedAt)) /
        60_000,
    ),
  );
const hoursOf = (sessions: ReadonlyArray<SessionRow>, now: number) =>
  sessions.reduce((sum, session) => sum + minutesOf(session, now), 0) / 60;
const modelsOf = (sessions: ReadonlyArray<SessionRow | undefined>) =>
  sessions.flatMap((session) => (session?.model === undefined ? [] : [session.model]));

const LIMIT_WORDS = /\b(usage|rate|session|weekly) limit|limit (reached|resets)|hit your limit/i;
/** Whether a usage limit ended it, which says nothing about the work. */
export const hitLimit = ({
  failure,
  limitUntil,
  outcome,
}: Pick<SessionRow, "failure" | "limitUntil" | "outcome">) =>
  outcome === "failed" && (limitUntil !== undefined || LIMIT_WORDS.test(failure ?? ""));
/** Whether too little was done in it to wait for its model while another is free. */
export const isShort = (session: SessionRow, now: number) =>
  minutesOf(session, now) < WORTH_WAITING_MINUTES;

/**
 * A move after the sessions of its kind that ended without a report. One error is picked up in the
 * same thread, a second goes to another model, and a run of them rests the idea for a while. What a
 * usage limit cut off goes on in its thread, however often the limit gets in the way.
 */
function afterFailures(
  move: SessionMove,
  sessions: ReadonlyArray<SessionRow>,
  since: number,
  now: number,
): Move {
  const tries = sessions.filter(
    (session) =>
      session.endedAt !== undefined &&
      at(session.startedAt) >= since &&
      (move.kind === "work" ? session.kind === "work" : session.kind === move.kind),
  );
  const failures: Array<SessionRow> = [];
  for (const session of tries.toReversed()) {
    if (session.outcome !== "failed" && session.outcome !== "stopped") break;
    failures.push(session);
  }
  const last = failures[0];
  if (last === undefined) return move;
  const goOn = (from: SessionRow): SessionMove => ({ ...move, reason: "retry", continues: from });
  if (last.outcome === "stopped") {
    return last.threadId === undefined ? move : goOn(last);
  }
  if (hitLimit(last)) {
    // The thread that got furthest, and of several that did not the first.
    const cut = failures
      .filter((session) => hitLimit(session) && session.threadId !== undefined)
      .toReversed()
      .toSorted((left, right) => minutesOf(right, now) - minutesOf(left, now))[0];
    if (cut !== undefined) {
      const until = last.limitUntil;
      const left = at(until) - now;
      return until !== undefined && left > 0 && left <= WORTH_WAITING_MS && !isShort(cut, now)
        ? { do: "wait", waiting: { on: "limit", until } }
        : { ...goOn(cut), avoid: [...modelsOf([cut]), ...move.avoid] };
    }
  }
  const failed = failures.filter((session) => session.outcome === "failed" && !hitLimit(session));
  if (failed.length === 1 && last.threadId !== undefined) return goOn(last);
  if (failed.length >= FAILURES) {
    const rest = Math.min(12, 2 ** (failed.length - FAILURES)) * HOUR_MS;
    const until = at(last.endedAt) + rest;
    if (until > now) {
      return {
        do: "wait",
        waiting: {
          on: "errors",
          ...(last.failure === undefined ? {} : { text: last.failure }),
          until: DateTime.formatIso(DateTime.makeUnsafe(until)),
        },
      };
    }
  }
  const { continues: _continues, ...fresh } = move;
  return { ...fresh, avoid: [...modelsOf(failed), ...move.avoid] };
}

/** Whether published work leaves too little of a claim to go on with it. */
const leavesLittle = (search: SessionRow | undefined) => {
  const left = search?.outcome === "close" ? priorReportOf(search)?.left : undefined;
  return left !== undefined && left.level < LEFT_LEVEL;
};

/**
 * The search of published work that covers a claim. A repair keeps the main answer, so the search
 * for the claim before it still counts, unless its author gives another answer or that search is
 * what sent the author on.
 */
export function searchFor(sessions: ReadonlyArray<SessionRow>, claim: SessionRow) {
  const searches = sessions.filter(reported("prior"));
  const claims = sessions.filter(
    (session) =>
      reportedWork(session) &&
      session.outcome === "result" &&
      threadOf(session) === threadOf(claim) &&
      at(session.endedAt) <= at(claim.endedAt),
  );
  for (const [index, one] of claims.toReversed().entries()) {
    const verdict = workReportOf(one)?.verdict;
    if (verdict?.outcome !== "result") return undefined;
    const search = searches.findLast((session) => session.about === verdict.statement);
    if (search !== undefined) {
      const sentOn = index > 0 && (search.outcome === "known" || leavesLittle(search));
      return sentOn ? undefined : search;
    }
    if (verdict.newAnswer === true || one.reason === "narrow" || one.reason === "salvage") break;
  }
  return undefined;
}

/** The checks a claimed result still needs, or what they found. */
function afterResult(
  idea: Idea,
  sessions: ReadonlyArray<SessionRow>,
  works: ReadonlyArray<SessionRow>,
  claim: SessionRow,
  wanted: number,
  now: number,
): { readonly moves: ReadonlyArray<Move>; readonly checks: DiscoveryChecks } {
  const claimed = at(claim.endedAt);
  const verdict = workReportOf(claim)?.verdict;
  const level =
    (verdict?.outcome === "result" ? verdict.size.level : undefined) ?? idea.size?.level ?? 0;
  const needed = level >= TWO_READERS_LEVEL ? 2 : 1;
  const readings = sessions.filter(
    (session) =>
      reported("check")(session) && at(session.startedAt) >= claimed && isAbout(session, claim),
  );
  const passed = readings.filter((session) => session.outcome === "holds").length;
  const search = searchFor(sessions, claim);
  const checks: DiscoveryChecks = {
    passed,
    needed,
    ...(search === undefined ? {} : { isNew: search.outcome !== "known" }),
  };
  const inLane = claim.lane === undefined ? {} : { lane: claim.lane };
  const move = (next: Omit<SessionMove, "do" | "lane">) =>
    afterFailures(
      { do: "session", ...next, ...(next.kind === "work" ? inLane : {}) },
      next.kind === "work" ? sessions.filter((session) => session.lane === claim.lane) : sessions,
      claimed,
      now,
    );
  const author = modelsOf([claim]);
  const claims = works.filter(
    (session) => threadOf(session) === threadOf(claim) && session.outcome === "result",
  ).length;
  const backToAuthor = (reason: "narrow" | "repair") =>
    claims >= CLAIMS
      ? move({ kind: "work", reason: "fresh", avoid: author })
      : move({ kind: "work", reason, continues: claim, avoid: author });

  if (leavesLittle(search)) {
    // What the owner asked for or turned up, and what has had little time, goes on past it instead.
    const early = hoursOf(works, now) < hoursBeforeGivingUp(idea.size?.level);
    return {
      checks,
      moves: [
        idea.byOwner === true || wanted > 1 || early
          ? backToAuthor("narrow")
          : { do: "end", how: "set_aside", reason: search?.headline ?? "" },
      ],
    };
  }
  if (readings.some((session) => session.outcome !== "holds")) {
    return { checks, moves: [backToAuthor("repair")] };
  }
  if (search?.outcome === "known") {
    return {
      checks,
      moves: [
        sessions.filter((session) => session.outcome === "known").length > 1
          ? { do: "end", how: "known", reason: search.headline ?? "" }
          : move({ kind: "work", reason: "narrow", continues: claim, avoid: author }),
      ],
    };
  }
  // Most claims turn out to be close to something published, so nobody reads one before that is known.
  if (search === undefined) {
    return { checks, moves: [move({ kind: "prior", reason: "prior", avoid: author })] };
  }
  if (passed < needed) {
    // With two models, the second reader is the author's model in a fresh thread: its blind spots
    // differ more from the first reader's than a second reading by that same reader.
    const avoid = [...modelsOf(readings), ...author];
    return { checks, moves: [move({ kind: "check", reason: "check", avoid })] };
  }
  const written = sessions.findLast(
    (session) => reported("write")(session) && at(session.startedAt) >= claimed,
  );
  return {
    checks,
    moves: [
      written === undefined
        ? move({ kind: "write", reason: "write", continues: claim, avoid: [] })
        : { do: "end", how: "found", reason: written.headline ?? claim.headline ?? "" },
    ],
  };
}

/** The best partial result nobody claimed yet, for an idea about to be given up. */
function salvageable(works: ReadonlyArray<SessionRow>) {
  if (works.some((session) => session.reason === "salvage")) return undefined;
  return works
    .flatMap((session) => {
      const verdict = workReportOf(session)?.verdict;
      return (verdict?.outcome === "progress" || verdict?.outcome === "nothing") &&
        verdict.partial !== undefined &&
        verdict.partial.size.level >= SALVAGE_LEVEL
        ? [{ session, level: verdict.partial.size.level }]
        : [];
    })
    .sort((left, right) => left.level - right.level)
    .at(-1)?.session;
}

/** The sessions of one researcher on an idea and those that took over from it. */
interface Lane {
  readonly id: string | undefined;
  readonly sessions: ReadonlyArray<SessionRow>;
  /** Its newest report. */
  readonly last: SessionRow | undefined;
  readonly busy: boolean;
}

/** The first lane comes first, although nobody may have worked in it yet. */
function lanesOf(current: ReadonlyArray<SessionRow>): readonly [Lane, ...ReadonlyArray<Lane>] {
  const works = current.filter(isWork);
  const lane = (id: string | undefined): Lane => {
    const sessions = works.filter((session) => session.lane === id);
    return {
      id,
      sessions,
      last: sessions
        .filter(reportedWork)
        .toSorted((left, right) => at(left.endedAt) - at(right.endedAt))
        .at(-1),
      busy: sessions.some((session) => session.endedAt === undefined),
    };
  };
  const named = new Set(works.flatMap((session) => session.lane ?? []));
  return [lane(undefined), ...[...named].map(lane)];
}

/** What a lane without a claimed result does next. */
function laneMove(
  idea: Idea,
  sessions: ReadonlyArray<SessionRow>,
  current: ReadonlyArray<SessionRow>,
  lane: Lane,
  wanted: number,
  now: number,
): Move {
  const works = current.filter(reportedWork);
  const { last } = lane;
  const work = (next: Omit<SessionMove, "do" | "kind" | "lane">) =>
    afterFailures(
      { do: "session", kind: "work", ...next, ...(lane.id === undefined ? {} : { lane: lane.id }) },
      lane.sessions,
      at(last?.endedAt ?? idea.reopenedAt),
      now,
    );

  if (last === undefined) {
    if (lane.id !== undefined) return work({ reason: "join", avoid: modelsOf(works) });
    const earlier = sessions.findLast((session) => session.endedAt !== undefined);
    return work({
      reason: earlier === undefined ? "start" : "fresh",
      avoid: modelsOf([sessions.findLast(reportedWork)]),
    });
  }

  const inThread = works.filter((session) => threadOf(session) === threadOf(last));
  const threads = new Set(works.map(threadOf)).size;
  const hours = hoursOf(works, now);
  const floor = hoursBeforeGivingUp(idea.size?.level);
  const threadIsFull = hoursOf(inThread, now) >= THREAD_HOURS;
  const verdict = workReportOf(last)?.verdict;
  const mine = modelsOf([last]);

  if (last.outcome === "blocked") {
    return work({ reason: "continue", continues: last, avoid: [] });
  }

  if (last.outcome === "progress") {
    const resumeAt = verdict?.outcome === "progress" ? verdict.resumeAt : undefined;
    if (resumeAt !== undefined && at(resumeAt) > now) {
      return { do: "wait", waiting: { on: "computation", until: resumeAt } };
    }
    const recent = inThread.slice(-IDLE_SESSIONS);
    const idle =
      recent.length === IDLE_SESSIONS &&
      recent.every(
        (session) => session.outcome === "progress" && minutesOf(session, now) < IDLE_MINUTES,
      );
    if (hours >= floor * PROGRESS_FLOORS * wanted || (idle && threads >= THREADS_MAX)) {
      const salvage = salvageable(works);
      return salvage === undefined
        ? {
            do: "end",
            how: "set_aside",
            reason:
              `${Math.max(1, Math.round(hours))} hours without a result. ${last.headline ?? ""}`.trim(),
          }
        : work({ reason: "salvage", continues: salvage, avoid: [] });
    }
    return threadIsFull || idle
      ? work({ reason: "fresh", avoid: mine })
      : work({ reason: "continue", continues: last, avoid: [] });
  }

  // `dead` and `nothing`: believed once a second thread, normally a different model, agrees.
  const elsewhere = current.filter(
    (session) =>
      (reportedWork(session) || reported("prior")(session)) &&
      threadOf(session) !== threadOf(last) &&
      (session.outcome === "dead" || session.outcome === "nothing" || session.outcome === "known"),
  );
  const killer =
    last.outcome === "dead" ? last : elsewhere.findLast((session) => session.outcome === "dead");
  if (
    killer !== undefined &&
    elsewhere.some(
      (other) => last.outcome !== "dead" || other.outcome === "dead" || other.outcome === "known",
    )
  ) {
    const killed = workReportOf(killer)?.verdict;
    return {
      do: "end",
      how: killed?.outcome === "dead" ? killed.cause : "disproved",
      reason: killer.headline ?? "",
      ...(killed?.outcome === "dead" ? { reopen: killed.reopen } : {}),
    };
  }
  if (last.outcome === "dead") return work({ reason: "second_opinion", avoid: mine });

  const pushes = inThread.filter((session) => session.reason === "push").length;
  if (pushes < PUSHES && !threadIsFull) {
    return work({ reason: "push", continues: last, avoid: [] });
  }
  if (threads < 2 || (hours < floor && threads < THREADS_MAX)) {
    return work({ reason: "fresh", avoid: mine });
  }
  const salvage = salvageable(works);
  return salvage === undefined
    ? { do: "end", how: "exhausted", reason: last.headline ?? "" }
    : work({ reason: "salvage", continues: salvage, avoid: [] });
}

/**
 * Whether an extra lane is over. It follows one line of attack, so it ends where the first lane
 * would start over, and what it needs from others is for the first lane to wait for.
 */
const closed = (lane: Lane, move: Move) =>
  lane.sessions.at(-1)?.outcome === "stopped" ||
  lane.last?.outcome === "blocked" ||
  // Its claim left nothing to see through.
  lane.last?.outcome === "result" ||
  move.do === "end" ||
  (move.do === "session" &&
    (move.reason === "second_opinion" ||
      move.reason === "salvage" ||
      (move.reason === "fresh" && lane.last?.outcome !== "progress")));

/** The result to see through: the oldest one no reader objected to, whose author is not at it. */
function standingClaim(
  idea: Idea,
  current: ReadonlyArray<SessionRow>,
  lanes: ReadonlyArray<Lane>,
  wanted: number,
  now: number,
) {
  const works = current.filter(reportedWork);
  return lanes
    .flatMap((lane) => {
      if (lane.last?.outcome !== "result") return [];
      const next = afterResult(idea, current, works, lane.last, wanted, now);
      const [move] = next.moves;
      // With nothing new in its claim, an extra lane leaves the idea to the others.
      if (lane.id !== undefined && move?.do === "end" && move.how !== "found") return [];
      const contested = move?.do === "session" && move.kind === "work";
      return [{ ...next, lane, claimedAt: at(lane.last.endedAt), late: lane.busy || contested }];
    })
    .toSorted(
      (left, right) =>
        Number(left.late) - Number(right.late) ||
        Number(left.lane.busy) - Number(right.lane.busy) ||
        left.claimedAt - right.claimedAt,
    )[0];
}

/** What the lanes of an idea without a claimed result do next, and who joins them. */
function lanesMoves(
  idea: Idea,
  sessions: ReadonlyArray<SessionRow>,
  current: ReadonlyArray<SessionRow>,
  lanes: readonly [Lane, ...ReadonlyArray<Lane>],
  wanted: number,
  now: number,
): ReadonlyArray<Move> {
  const [first, ...extra] = lanes;
  const next = (lane: Lane) => laneMove(idea, sessions, current, lane, wanted, now);
  const base: Move | undefined = first.busy
    ? undefined
    : isHeld(idea, now)
      ? { do: "wait", waiting: idea.waiting }
      : next(first);
  const beside = extra
    .filter((lane) => !lane.busy)
    .flatMap((lane) => {
      const move = next(lane);
      return closed(lane, move) ? [] : [move];
    });
  const startsOver = base?.do === "session" && base.continues === undefined;
  // A thread under way goes on before the first lane starts over or the idea is given up.
  const open = [
    ...(base?.do === "session" && !startsOver ? [base] : []),
    ...beside.filter((move) => move.do === "session"),
    ...(startsOver ? [base] : []),
  ];
  const waits = [...(base?.do === "wait" ? [base] : []), ...beside].filter(
    (move) => move.do === "wait",
  );
  const busy = lanes.filter((lane) => lane.busy).length;
  if (base?.do === "end" && open.length + waits.length + busy === 0) return [base];

  const free = Math.max(0, wanted - busy - waits.length);
  const moves: Array<Move> = open.slice(0, free);
  const latest = lanes.map((lane) => lane.sessions.at(-1));
  // Someone who stops an extra researcher does not want another in its place.
  const sentAway = latest.filter(
    (session) =>
      session?.lane !== undefined &&
      session.outcome === "stopped" &&
      at(session.endedAt) >= at(idea.attentionAt),
  ).length;
  const joins =
    base?.do !== "end" &&
    first.last?.outcome !== "dead" &&
    !latest.some((session) => session?.outcome === "failed" || session?.reason === "salvage") &&
    extra.filter((lane) => ["dead", "nothing", "blocked"].includes(lane.last?.outcome ?? ""))
      .length < DRY_LANES;
  if (joins) {
    const avoid = modelsOf(latest);
    while (moves.length < free - sentAway) {
      moves.push({ do: "session", kind: "work", reason: "join", avoid });
    }
  }
  return [...moves, ...waits];
}

const isHeld = (idea: Idea, now: number): idea is Idea & { readonly waiting: DiscoveryWaiting } =>
  idea.waiting !== undefined && (idea.waiting.until === undefined || at(idea.waiting.until) > now);

const STATE_OF_ENDING: Record<DiscoveryEndingHow, DiscoveryState> = {
  found: "found",
  set_aside: "set_aside",
  disproved: "dead",
  known: "dead",
  too_small: "dead",
  exhausted: "dead",
};

/**
 * Where an idea stands and what comes next, given every session it has had, oldest first, and how
 * many researchers may work on it side by side.
 */
export function planIdea(
  idea: Idea,
  sessions: ReadonlyArray<SessionRow>,
  now: number,
  wanted = 1,
): IdeaPlan {
  if (idea.ending !== undefined) {
    return { state: STATE_OF_ENDING[idea.ending.how], moves: [], surplus: [] };
  }
  const reopened = at(idea.reopenedAt);
  const current = sessions.filter((session) => at(session.startedAt) >= reopened);
  const running = sessions.filter((session) => session.endedAt === undefined);
  const working = running.filter(isWork);
  const lanes = lanesOf(current);
  const claim = standingClaim(idea, current, lanes, wanted, now);
  const checks = claim?.checks;
  const passed = checks !== undefined && checks.passed >= checks.needed && checks.isNew === true;
  const plan = (state: DiscoveryState, moves: ReadonlyArray<Move>): IdeaPlan => ({
    state,
    moves,
    ...(claim?.lane.last === undefined ? {} : { claim: claim.lane.last, checks: claim.checks }),
    // The newest go first, and the first lane last.
    surplus: working
      .filter((session) => session.kind === "work")
      .toSorted(
        (left, right) =>
          Number(left.lane === undefined) - Number(right.lane === undefined) ||
          at(right.startedAt) - at(left.startedAt),
      )
      .slice(0, passed ? undefined : Math.max(0, working.length - wanted)),
  });

  if (running.length === 0) {
    if (wanted === 0) return plan("waiting", [{ do: "wait", waiting: { on: "paused" } }]);
    if (isHeld(idea, now) && (idea.waiting.on === "stopped" || lanes.length === 1)) {
      return plan("waiting", [{ do: "wait", waiting: idea.waiting }]);
    }
  }
  const state = working.length > 0 && claim === undefined ? "working" : "checking";
  if (wanted === 0 || (isHeld(idea, now) && idea.waiting.on === "stopped")) return plan(state, []);

  const readers = running.filter((session) => !isWork(session));
  if (claim !== undefined) {
    // One session of a kind at a time, nothing is read while its author is at it, and nothing ends
    // while anyone works on it.
    const moves = claim.lane.busy
      ? []
      : readers.length > 0
        ? claim.moves.filter(
            (move) =>
              move.do === "session" &&
              (move.kind === "check" || move.kind === "prior") &&
              !readers.some((other) => other.kind === move.kind),
          )
        : claim.moves.filter((move) => move.do === "session" || working.length === 0);
    return plan(
      running.length === 0 && moves.every((move) => move.do === "wait") ? "waiting" : "checking",
      moves,
    );
  }
  if (readers.length > 0) return plan(state, []);
  const moves = lanesMoves(idea, sessions, current, lanes, wanted, now);
  return plan(
    running.length > 0 ? state : moves.every((move) => move.do === "wait") ? "waiting" : "next",
    moves,
  );
}

const isAbout = (session: SessionRow, claim: SessionRow) => {
  const verdict = workReportOf(claim)?.verdict;
  return (
    session.about === undefined ||
    verdict?.outcome !== "result" ||
    session.about === verdict.statement
  );
};

/** What readers of a claim found: what takes its main answer away, and what only needs correcting. */
export const objectionsTo = (sessions: ReadonlyArray<SessionRow>, claim: SessionRow) => {
  const reports = sessions
    .filter(
      (session) =>
        session.kind === "check" &&
        at(session.startedAt) >= at(claim.endedAt) &&
        isAbout(session, claim),
    )
    .flatMap((session) => checkReportOf(session) ?? []);
  return {
    objections: reports.flatMap(({ verdict }) =>
      verdict.outcome === "holds" ? [] : verdict.objections,
    ),
    corrections: reports.flatMap(({ corrections = [] }) => corrections),
  };
};

export interface Turn {
  readonly idea: Pick<StoredIdea, "byOwner" | "firstAt" | "size" | "createdAt">;
  readonly attention: DiscoveryAttention;
  readonly move: Pick<SessionMove, "kind" | "reason">;
}

const seesThrough = ({ move }: Turn) =>
  move.kind !== "work" || ["repair", "narrow", "salvage"].includes(move.reason);
const ATTENTION: ReadonlyArray<DiscoveryAttention> = ["all_in", "more", "normal", "less", "off"];

/**
 * Whose turn it is when a place is free: a claimed result is seen through first, then what the
 * owner asked for next, then what gets the most attention, then ideas already under way, then new
 * ones, the owner's and the biggest first.
 */
export function compareTurns(left: Turn, right: Turn): number {
  const through = Number(seesThrough(right)) - Number(seesThrough(left));
  if (through !== 0) return through;
  if (!seesThrough(left)) {
    const first = at(right.idea.firstAt) - at(left.idea.firstAt);
    if (first !== 0) return first;
  }
  const attention = ATTENTION.indexOf(left.attention) - ATTENTION.indexOf(right.attention);
  if (attention !== 0) return attention;
  const isNew = Number(left.move.reason === "start") - Number(right.move.reason === "start");
  if (isNew !== 0) return isNew;
  const first = at(right.idea.firstAt) - at(left.idea.firstAt);
  if (first !== 0) return first;
  const owner = Number(right.idea.byOwner ?? false) - Number(left.idea.byOwner ?? false);
  if (owner !== 0) return owner;
  const size = (right.idea.size?.level ?? 3) - (left.idea.size?.level ?? 3);
  return size !== 0 ? size : at(left.idea.createdAt) - at(right.idea.createdAt);
}

export interface PickInput {
  readonly researchers: ReadonlyArray<DiscoveryResearcher>;
  /** Where the idea's files are. Undefined when it has none yet, null for this machine. */
  readonly machine: string | null | undefined;
  readonly avoid: ReadonlyArray<string>;
  readonly unavailable: (researcher: DiscoveryResearcher) => boolean;
  /** Sessions it runs now. */
  readonly load: (researcher: DiscoveryResearcher) => number;
}

/** The free researcher that suits a move best, or none when every one on its machine is used up. */
export function pickResearcher(input: PickInput): DiscoveryResearcher | undefined {
  const onMachine = input.researchers.filter(
    (researcher) =>
      input.machine === undefined || (researcher.machine?.environmentId ?? null) === input.machine,
  );
  const unwanted = (researcher: DiscoveryResearcher) => {
    const index = input.avoid.indexOf(researcher.model.model);
    return index === -1 ? 0 : input.avoid.length - index;
  };
  // The owner may have taken the idea's machine off the list. It then goes on without its files.
  return (onMachine.length === 0 ? input.researchers : onMachine)
    .filter((researcher) => !input.unavailable(researcher))
    .map((researcher, order) => ({ researcher, order }))
    .sort(
      (left, right) =>
        unwanted(left.researcher) - unwanted(right.researcher) ||
        input.load(left.researcher) - input.load(right.researcher) ||
        left.order - right.order,
    )[0]?.researcher;
}
