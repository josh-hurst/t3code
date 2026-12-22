// What happens next with an idea, decided from its sessions alone. No agent rules on another's work:
// a result needs a reader who tried to break it, and an ending needs a second try that failed.
//
// The rules come from this fork's own research history. Results came out of single sessions of four
// to ten hours, and most ideas that died had one short session behind them.
import type {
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
/** Failures in a row after which an idea rests, twice as long after each further one. */
const FAILURES = 4;
/** A session this long is worth waiting for when a usage limit ended it. */
const WORTH_WAITING_MINUTES = 30;
const WORTH_WAITING_MS = 2 * HOUR_MS;

/** A partial result this big is claimed by itself before its idea is given up. */
const SALVAGE_LEVEL = 3;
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
  readonly checks?: DiscoveryChecks;
}

type Idea = Pick<StoredIdea, "size" | "ending" | "waiting" | "reopenedAt">;

const WORK_OUTCOMES = new Set(["result", "progress", "nothing", "dead", "blocked"]);
const reportedWork = (session: SessionRow) =>
  (session.kind === "work" || session.kind === "linked") &&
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

/**
 * A move after the sessions of its kind that ended without a report. One error is picked up in the
 * same thread, a second goes to another model, and a run of them rests the idea for a while.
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
  const goOn = (reason: DiscoveryNextReason): SessionMove => ({ ...move, reason, continues: last });
  if (last.outcome === "stopped") {
    return last.threadId === undefined ? move : goOn("retry");
  }
  const failed = failures.filter((session) => session.outcome === "failed");
  const worthIt = minutesOf(last, now) >= WORTH_WAITING_MINUTES && last.threadId !== undefined;
  if (last.limitUntil !== undefined) {
    const left = at(last.limitUntil) - now;
    if (worthIt && left <= 0) return goOn("retry");
    if (worthIt && left <= WORTH_WAITING_MS) {
      return { do: "wait", waiting: { on: "limit", until: last.limitUntil } };
    }
  } else if (failed.length === 1 && last.threadId !== undefined) {
    return goOn("retry");
  }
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

/** The checks a claimed result still needs, or what they found. */
function afterResult(
  idea: Idea,
  sessions: ReadonlyArray<SessionRow>,
  works: ReadonlyArray<SessionRow>,
  claim: SessionRow,
  now: number,
): { readonly moves: ReadonlyArray<Move>; readonly checks: DiscoveryChecks } {
  const claimed = at(claim.endedAt);
  const verdict = workReportOf(claim)?.verdict;
  const statement = verdict?.outcome === "result" ? verdict.statement : undefined;
  const level =
    (verdict?.outcome === "result" ? verdict.size.level : undefined) ?? idea.size?.level ?? 0;
  const needed = level >= TWO_READERS_LEVEL ? 2 : 1;
  const readings = sessions.filter(
    (session) => reported("check")(session) && at(session.startedAt) >= claimed,
  );
  const passed = readings.filter((session) => session.outcome === "holds").length;
  const searches = sessions.filter(reported("prior"));
  const search = searches.findLast((session) => session.about === statement);
  const checks: DiscoveryChecks = {
    passed,
    needed,
    ...(search === undefined ? {} : { isNew: search.outcome === "new" }),
  };
  const move = (next: Omit<SessionMove, "do">, since = claimed) =>
    afterFailures({ do: "session", ...next }, sessions, since, now);
  const author = modelsOf([claim]);

  if (readings.some((session) => session.outcome !== "holds")) {
    const claims = works.filter(
      (session) => threadOf(session) === threadOf(claim) && session.outcome === "result",
    ).length;
    return {
      checks,
      moves: [
        claims >= CLAIMS
          ? move({ kind: "work", reason: "fresh", avoid: author })
          : move({ kind: "work", reason: "repair", continues: claim, avoid: author }),
      ],
    };
  }
  if (search?.outcome === "known") {
    return {
      checks,
      moves: [
        searches.filter((session) => session.outcome === "known").length > 1
          ? { do: "end", how: "known", reason: search.headline ?? "" }
          : move({ kind: "work", reason: "narrow", continues: claim, avoid: author }),
      ],
    };
  }
  const moves: Array<Move> = [];
  if (passed < needed) {
    // With two models, the second reader is the author's model in a fresh thread: its blind spots
    // differ more from the first reader's than a second reading by that same reader.
    const readers = modelsOf(readings);
    moves.push(move({ kind: "check", reason: "check", avoid: [...readers, ...author] }));
  }
  if (search === undefined) {
    moves.push(move({ kind: "prior", reason: "prior", avoid: author }));
  }
  if (moves.length > 0) return { checks, moves };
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

function movesFor(
  idea: Idea,
  sessions: ReadonlyArray<SessionRow>,
  now: number,
): { readonly moves: ReadonlyArray<Move>; readonly checks?: DiscoveryChecks } {
  const reopened = at(idea.reopenedAt);
  const current = sessions.filter((session) => at(session.startedAt) >= reopened);
  const works = current.filter(reportedWork);
  const last = works.at(-1);
  const work = (next: Omit<SessionMove, "do" | "kind">) => ({
    moves: [
      afterFailures(
        { do: "session", kind: "work", ...next },
        current,
        at(last?.endedAt ?? idea.reopenedAt),
        now,
      ),
    ],
  });

  if (last === undefined) {
    const earlier = sessions.findLast((session) => session.endedAt !== undefined);
    return work({
      reason: earlier === undefined ? "start" : "fresh",
      avoid: modelsOf([sessions.findLast(reportedWork)]),
    });
  }
  if (last.outcome === "result") return afterResult(idea, current, works, last, now);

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
      return { moves: [{ do: "wait", waiting: { on: "computation", until: resumeAt } }] };
    }
    const recent = inThread.slice(-IDLE_SESSIONS);
    const idle =
      recent.length === IDLE_SESSIONS &&
      recent.every(
        (session) => session.outcome === "progress" && minutesOf(session, now) < IDLE_MINUTES,
      );
    if (hours >= floor * PROGRESS_FLOORS || (idle && threads >= THREADS_MAX)) {
      const salvage = salvageable(works);
      return salvage === undefined
        ? {
            moves: [
              {
                do: "end",
                how: "set_aside",
                reason:
                  `${Math.max(1, Math.round(hours))} hours without a result. ${last.headline ?? ""}`.trim(),
              },
            ],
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
      moves: [
        {
          do: "end",
          how: killed?.outcome === "dead" ? killed.cause : "disproved",
          reason: killer.headline ?? "",
          ...(killed?.outcome === "dead" ? { reopen: killed.reopen } : {}),
        },
      ],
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
    ? { moves: [{ do: "end", how: "exhausted", reason: last.headline ?? "" }] }
    : work({ reason: "salvage", continues: salvage, avoid: [] });
}

const STATE_OF_ENDING: Record<DiscoveryEndingHow, DiscoveryState> = {
  found: "found",
  set_aside: "set_aside",
  disproved: "dead",
  known: "dead",
  too_small: "dead",
  exhausted: "dead",
};

/** Where an idea stands and what comes next, given every session it has had, oldest first. */
export function planIdea(idea: Idea, sessions: ReadonlyArray<SessionRow>, now: number): IdeaPlan {
  if (idea.ending !== undefined) return { state: STATE_OF_ENDING[idea.ending.how], moves: [] };
  const running = sessions.filter((session) => session.endedAt === undefined);
  const { moves, checks } = movesFor(idea, sessions, now);
  const claimed = checks !== undefined;
  const withChecks = claimed ? { checks } : {};
  if (running.length > 0) {
    const atWork = running.some((session) => session.kind === "work" || session.kind === "linked");
    return {
      ...withChecks,
      state: atWork && !claimed ? "working" : "checking",
      // One session of a kind at a time, and nothing is read or ended while its author works on it.
      moves: atWork
        ? []
        : moves.filter(
            (move) =>
              move.do === "session" &&
              (move.kind === "check" || move.kind === "prior") &&
              !running.some((other) => other.kind === move.kind),
          ),
    };
  }
  const { waiting } = idea;
  if (waiting !== undefined && (waiting.until === undefined || at(waiting.until) > now)) {
    return { ...withChecks, state: "waiting", moves: [{ do: "wait", waiting }] };
  }
  return {
    ...withChecks,
    state: moves.every((move) => move.do === "wait") ? "waiting" : claimed ? "checking" : "next",
    moves,
  };
}

/** What a researcher is told to repair, taken from the readings of the claim it made. */
export const objectionsTo = (sessions: ReadonlyArray<SessionRow>, claim: SessionRow) =>
  sessions
    .filter((session) => session.kind === "check" && at(session.startedAt) >= at(claim.endedAt))
    .flatMap((session) => {
      const verdict = checkReportOf(session)?.verdict;
      return verdict === undefined || verdict.outcome === "holds" ? [] : verdict.objections;
    });

/** The search that found a claim published already. */
export const coveringSearch = (sessions: ReadonlyArray<SessionRow>) =>
  priorReportOf(sessions.findLast((session) => session.outcome === "known"));

export interface Turn {
  readonly idea: Pick<StoredIdea, "byOwner" | "firstAt" | "size" | "createdAt">;
  readonly move: Pick<SessionMove, "kind" | "reason">;
}

const rank = ({ idea, move }: Turn) =>
  move.kind !== "work" || ["repair", "narrow", "salvage"].includes(move.reason)
    ? 0
    : idea.firstAt !== undefined
      ? 1
      : move.reason !== "start"
        ? 2
        : 3;

/**
 * Whose turn it is when a place is free: a claimed result is seen through first, then what the
 * owner asked for, then ideas already under way, then new ones, the owner's and the biggest first.
 */
export function compareTurns(left: Turn, right: Turn): number {
  const byRank = rank(left) - rank(right);
  if (byRank !== 0) return byRank;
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
