// Keeps the research going without anyone relaying it. The engine starts sessions, reads what they
// report, and lets `DiscoveryPlan` say what follows. Agents only do the research.
import {
  DISCOVERY_BIG_NEWS,
  DISCOVERY_LANES,
  discoveryAttention,
  type DiscoveryEnding,
  type DiscoveryEngine as EngineSettings,
  DiscoveryError,
  type DiscoveryNews,
  type DiscoveryResearcher,
  type DiscoveryTrouble,
  type DiscoveryUpdate,
  isProviderAvailable,
  type ModelSelection,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import { withoutRoutineSpans } from "@t3tools/shared/observability";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as PeerThreadRelay from "../peer/PeerThreadRelay.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import { forkParked } from "../serverActivation.ts";
import { CARRY_ON, explainBrief, WIND_DOWN } from "./DiscoveryBriefs.ts";
import { newIdea } from "./discoveryIdeas.ts";
import { DiscoveryNotices } from "./DiscoveryNotices.ts";
import {
  compareTurns,
  hitLimit,
  type IdeaPlan,
  isShort,
  minutesOf,
  pickResearcher,
  planIdea,
  type SessionMove,
} from "./DiscoveryPlan.ts";
import { callsOwner, momentOf, newsAbout, withPulse } from "./discoveryPulse.ts";
import {
  checkReportOf,
  scoutReportOf,
  sortReportOf,
  workReportOf,
  writeReportOf,
} from "./DiscoveryReports.ts";
import * as DiscoverySessions from "./DiscoverySessions.ts";
import { type BoardRow, DiscoveryStore, type IdeaRow, type SessionRow } from "./DiscoveryStore.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** Looked at this often even when nothing happened, for limits that lift and lost events. */
const HEARTBEAT_MS = 10 * MINUTE_MS;
/** With fewer new ideas than this in the queue and a place free, a scout looks for more. */
const SCOUT_BELOW = 2;
/** New ideas that sessions come across are kept until the queue is this long. */
const QUEUE_MAX = 30;
/** When to look again for an outside reply that came with no date. */
const OTHERS_MS = 3 * 24 * HOUR_MS;
/** A thread knows more than a fresh one would, so it waits this long for its model. */
const WAIT_FOR_AUTHOR_MS = 2 * HOUR_MS;
/** A turn that fails this soon says more about its model or machine than about the idea. */
const QUICK_MINUTES = 5;
/** How often a linked machine is asked what its sessions said about their work. */
const LISTEN = Duration.minutes(1);
/** A report this soon after the same words on how it goes is no news by itself. */
const SAID_ALREADY_MS = 15 * MINUTE_MS;
/** While the owner stays in the chat, moments that come soon after an explanation share the next. */
const BETWEEN_EXPLANATIONS = Duration.minutes(10);
/** A usage limit is tried again at least this often, because one short session finds out. */
const LIMIT_REST_MINUTES = 30;
/** A session alive this long after a rest shows that its model answers again. */
const ANSWERS_MS = 2 * MINUTE_MS;
// Claude's generic 429, either from the linked thread or the workflow result.
const CLAUDE_LIMIT = /^(?:failed: )?Claude API rate limit reached\. Try again later\.$/i;

const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
/** A time an agent wrote down, or the fallback when it is no time. */
const timeOr = (time: string | undefined, fallback: number) => {
  const parsed = time === undefined ? Number.NaN : Date.parse(time);
  return iso(Number.isFinite(parsed) ? parsed : fallback);
};

const researcherKey = ({ machine, model }: DiscoveryResearcher) =>
  `${machine?.environmentId ?? ""}\n${model.instanceId}\n${model.model}`;

export const effortOf = (model: ModelSelection): string | undefined => {
  const value = model.options?.find(
    (option) => option.id === "effort" || option.id === "reasoningEffort",
  )?.value;
  return typeof value === "string" ? value : undefined;
};

const doneBy = (researcher: DiscoveryResearcher | undefined): Partial<SessionRow> => {
  if (researcher === undefined) return {};
  const effort = effortOf(researcher.model);
  const environmentId = researcher.machine?.environmentId;
  return {
    researcher,
    model: researcher.model.model,
    ...(effort === undefined ? {} : { effort }),
    ...(environmentId === undefined ? {} : { environmentId }),
  };
};

const lanesFor = (idea: IdeaRow, engine: EngineSettings | undefined) =>
  DISCOVERY_LANES[discoveryAttention(idea, engine ?? {})];

/** Where an idea's files are, or will be once its first session ends. */
const machineOf = (idea: IdeaRow, ofIdea: ReadonlyArray<SessionRow>) => {
  if (idea.machine !== undefined) return idea.machine;
  const first = ofIdea.find((session) => session.kind === "work");
  return first === undefined ? undefined : (first.environmentId ?? null);
};

/** Why a researcher cannot take a session now. */
interface Unavailable {
  readonly why: DiscoveryTrouble["why"];
  readonly until?: number;
  readonly text?: string;
}

interface Cooldown extends Unavailable {
  readonly since: number;
  readonly until: number;
  readonly failures: number;
  /** When the one session started that tries again before the others. */
  readonly trying?: number;
}

/** What keeps a whole board from starting anything: whatever lifts first. */
const troubleOf = (held: ReadonlyArray<Unavailable>): DiscoveryTrouble | undefined => {
  const first = held.toSorted((a, b) => (a.until ?? Infinity) - (b.until ?? Infinity))[0];
  return first === undefined
    ? undefined
    : {
        why: first.why,
        ...(first.text === undefined ? {} : { text: first.text }),
        ...(first.until === undefined ? {} : { until: iso(first.until) }),
      };
};

/** When the next session of a kind without an idea may start, given how its last ones went. */
const nextTry = (sessions: ReadonlyArray<SessionRow>) => {
  const last = sessions.at(-1);
  const empty = sessions.length - 1 - sessions.findLastIndex((one) => one.outcome === "done");
  return last?.endedAt === undefined || empty === 0
    ? 0
    : Date.parse(last.endedAt) + Math.min(12, 2 ** (empty - 1)) * HOUR_MS;
};

export class DiscoveryEngine extends Context.Service<
  DiscoveryEngine,
  {
    /** Picks up the sessions that were running when the server stopped and keeps boards moving. */
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    /** Looks at a board again, after something on it changed. */
    readonly look: (projectId: ProjectId) => Effect.Effect<void, DiscoveryError>;
    /** Serializes owner edits with the scheduler's read-modify-write pass. */
    readonly edit: <A>(
      projectId: ProjectId,
      writes: Effect.Effect<A, DiscoveryError>,
    ) => Effect.Effect<A, DiscoveryError>;
    /** Changes an idea by itself, so the change cannot cross one the engine is making. */
    readonly change: (
      projectId: ProjectId,
      ideaId: string,
      change: (idea: IdeaRow, now: string) => Effect.Effect<IdeaRow, DiscoveryError>,
    ) => Effect.Effect<IdeaRow | undefined, DiscoveryError>;
    /** Stops an idea's running sessions. */
    readonly stop: (projectId: ProjectId, ideaId: string) => Effect.Effect<void, DiscoveryError>;
    /** Passes words to the idea's running researcher. Without one, the next brief has them. */
    readonly tell: (
      projectId: ProjectId,
      ideaId: string,
      text: string,
    ) => Effect.Effect<void, DiscoveryError>;
    /** Records what a running session says about its work. Nothing when its idea is gone. */
    readonly hear: (
      projectId: ProjectId,
      from: Pick<SessionRow, "ideaId" | "environmentId" | "model"> & {
        readonly threadId: ThreadId;
      },
      update: DiscoveryUpdate,
    ) => Effect.Effect<DiscoveryNews | undefined, DiscoveryError>;
    /** Starts the session that rebuilds a converted board. */
    readonly sort: (projectId: ProjectId) => Effect.Effect<void, DiscoveryError>;
  }
>()("t3/discovery/DiscoveryEngine") {}

const make = Effect.gen(function* () {
  const store = yield* DiscoveryStore;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const random = yield* SecureRandom.SecureRandom;
  const sessions = yield* DiscoverySessions.make;
  const notices = yield* DiscoveryNotices;
  const relay = yield* PeerThreadRelay.PeerThreadRelay;
  // A moment is often saved inside a transaction, which its notice must not join.
  const moments = yield* Queue.unbounded<{
    readonly lead: ThreadId;
    readonly news: DiscoveryNews;
    readonly projectId: ProjectId;
  }>();
  const scope = yield* Effect.scope;
  // Taken around every change of an idea and every look, which read before they write.
  const locks = yield* KeyedLock.make<ProjectId>();
  const following = yield* FiberMap.make<string>();
  const alarms = yield* FiberMap.make<ProjectId>();
  const listening = yield* FiberMap.make<ProjectId>();
  const explaining = yield* FiberMap.make<ProjectId>();
  const resting = new Map<string, Cooldown>();

  const quietly = <A, E>(what: string, effect: Effect.Effect<A, E>) =>
    effect.pipe(
      Effect.catchCause((cause) => Effect.logWarning(`discovery.${what}`, { cause })),
      Effect.asVoid,
    );

  /** Has the lead say what moments mean, before the owner has to ask. */
  const explain = Effect.fnUntraced(function* (
    projectId: ProjectId,
    lead: ThreadId,
    told: Arr.NonEmptyReadonlyArray<DiscoveryNews>,
  ) {
    const board = yield* store.board(projectId);
    const about = yield* Effect.forEach(
      Object.values(Arr.groupBy(told, ({ ideaId }) => ideaId)),
      (moments) =>
        Effect.map(store.idea(projectId, moments[0].ideaId), (idea) => ({
          moments,
          idea,
          attention: idea === undefined ? "normal" : discoveryAttention(idea, board?.engine ?? {}),
        })),
    );
    const asked = yield* notices.ask(lead, {
      id: told[0].id,
      summary: told.length === 1 ? `What it means: ${told[0].title}` : "What the latest news means",
      text: explainBrief(about),
    });
    if (!asked) return;
    yield* store.explained(
      projectId,
      told.map(({ id }) => id),
    );
  });
  /** Explains all that has gathered, then what comes in while the owner stays. */
  const explainWhileViewed = (projectId: ProjectId, lead: ThreadId) =>
    store.snapshots(projectId, store.unexplained(projectId)).pipe(
      Stream.filter(Arr.isReadonlyArrayNonEmpty),
      Stream.runHead,
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.void,
          // Leaving right now must not drop the news between asking and noting that it was asked.
          onSome: (told) => Effect.uninterruptible(explain(projectId, lead, told)),
        }),
      ),
      (once) => quietly("explain-failed", once),
      Effect.andThen(Effect.sleep(BETWEEN_EXPLANATIONS)),
      Effect.forever,
    );
  /** An explanation takes a turn of the lead, so it waits until the owner looks at that chat. */
  const explainWhenViewed = (projectId: ProjectId) =>
    FiberMap.run(
      explaining,
      projectId,
      quietly(
        "explainer-failed",
        store
          .snapshots(
            projectId,
            Effect.map(store.board(projectId), (board) => board?.leadThreadId),
          )
          .pipe(
            Stream.switchMap((lead) =>
              lead === undefined
                ? Stream.empty
                : notices
                    .viewed(lead)
                    .pipe(
                      Stream.switchMap((viewed) =>
                        viewed
                          ? Stream.fromEffect(explainWhileViewed(projectId, lead))
                          : Stream.empty,
                      ),
                    ),
            ),
            Stream.runDrain,
          ),
      ),
      { onlyIfMissing: true },
    );
  yield* Queue.take(moments).pipe(
    Effect.flatMap(({ lead, news, projectId }) =>
      notices
        .announce(lead, news)
        .pipe(
          Effect.andThen(quietly("queue-failed", store.explainLater(projectId, news.id))),
          Effect.andThen(explainWhenViewed(projectId)),
        ),
    ),
    Effect.forever,
    Effect.forkScoped,
  );

  /** Puts a moment on the board and, when it matters, in the chat the owner follows it from. */
  const publish = Effect.fnUntraced(function* (projectId: ProjectId, news: DiscoveryNews) {
    const told = callsOwner(news, yield* store.news(projectId, 50));
    const quiet = !told && news.heat >= DISCOVERY_BIG_NEWS;
    if (!(yield* store.saveNews(projectId, quiet ? { ...news, quiet } : news))) return false;
    if (told) {
      const lead = (yield* store.board(projectId))?.leadThreadId;
      if (lead !== undefined) yield* Queue.offer(moments, { lead, news, projectId });
    }
    return true;
  });

  /** Works out where an idea stands, its ending included, and saves it if that is news. */
  const refresh = Effect.fn("DiscoveryEngine.refresh")(function* (
    projectId: ProjectId,
    saved: IdeaRow,
    ofIdea: ReadonlyArray<SessionRow>,
    engine: EngineSettings | undefined,
    changed: IdeaRow = saved,
  ) {
    const now = yield* Clock.currentTimeMillis;
    let idea = changed;
    if (idea.pulse === undefined) {
      const felt = ofIdea.map((session) => momentOf(session)).findLast(Boolean);
      if (felt !== undefined) idea = withPulse(idea, felt.pulse);
    }
    const wanted = lanesFor(idea, engine);
    let plan = planIdea(idea, ofIdea, now, wanted);
    const end = plan.moves.find((move) => move.do === "end");
    if (end !== undefined) {
      const ending: DiscoveryEnding = {
        how: end.how,
        reason: end.reason,
        ...(end.reopen === undefined ? {} : { reopen: end.reopen }),
        at: iso(now),
      };
      const { waiting: _waiting, firstAt: _firstAt, ...rest } = idea;
      idea = { ...rest, ending };
      if (end.how === "found") {
        const pulse = { at: ending.at, momentum: "breakthrough", say: end.reason } as const;
        idea = withPulse(idea, pulse);
      }
      plan = planIdea(idea, ofIdea, now, wanted);
      const kind =
        end.how === "found" ? "found" : end.how === "set_aside" ? "set_aside" : ("dead" as const);
      const momentum = end.how === "found" ? "breakthrough" : "stuck";
      yield* publish(
        projectId,
        newsAbout(
          idea,
          { kind, pulse: { at: ending.at, momentum, say: end.reason } },
          `${idea.id}:ended:${ending.at}`,
        ),
      );
    }
    if (idea.ending !== undefined && saved.ending === undefined) {
      for (const need of yield* store.needs(projectId)) {
        if (need.ideaId === idea.id) yield* store.closeNeed(projectId, need.id, iso(now));
      }
    }
    const next = plan.moves.find((move): move is SessionMove => move.do === "session")?.reason;
    const wait = plan.moves.find((move) => move.do === "wait")?.waiting;
    const line = ofIdea.findLast((session) => session.headline !== undefined)?.headline;
    const { next: _next, rest: _rest, checks: _checks, ...kept } = idea;
    const derived: IdeaRow = {
      ...kept,
      state: plan.state,
      stateAt: plan.state === saved.state ? saved.stateAt : iso(now),
      ...(line === undefined ? {} : { line }),
      ...(next === undefined ? {} : { next }),
      ...(plan.checks === undefined ? {} : { checks: plan.checks }),
      ...(wait === undefined || idea.waiting !== undefined ? {} : { rest: wait }),
      sessions: ofIdea.length,
      minutes: ofIdea.reduce(
        (sum, session) => sum + (session.endedAt === undefined ? 0 : minutesOf(session, now)),
        0,
      ),
      models: new Set(ofIdea.flatMap((session) => session.model ?? [])).size,
    };
    if (!Equal.equals(derived, saved)) yield* store.saveIdea(projectId, derived);
    return { idea: derived, plan };
  });

  const addIdeas = Effect.fnUntraced(function* (
    projectId: ProjectId,
    proposed: ReadonlyArray<Parameters<typeof newIdea>[1]>,
    at: string,
  ) {
    const ideas = [...(yield* store.ideas(projectId))];
    const queued = ideas.filter((idea) => idea.state === "next" && idea.sessions === 0).length;
    let added = 0;
    for (const input of proposed) {
      if (queued + added >= QUEUE_MAX) break;
      const idea = newIdea(ideas, input, at);
      if (idea === undefined) continue;
      ideas.push(idea);
      added += 1;
      yield* store.saveIdea(projectId, idea);
    }
    return added;
  });

  /** Saves how a session ended and what its report changes on the board. */
  const record = Effect.fnUntraced(function* (projectId: ProjectId, ended: SessionRow) {
    const at = ended.endedAt ?? ended.startedAt;
    if (ended.kind === "scout") {
      const added = yield* addIdeas(projectId, scoutReportOf(ended)?.ideas ?? [], at);
      const dry = ended.outcome === "done" && added === 0;
      yield* store.saveSession(projectId, dry ? { ...ended, outcome: "nothing" } : ended);
      return;
    }
    yield* store.saveSession(projectId, ended);
    const sorted = sortReportOf(ended);
    if (sorted !== undefined) {
      const ideas = new Map((yield* store.ideas(projectId)).map((row) => [row.id, row]));
      for (const input of sorted.ideas) {
        const old = input.existingId ? ideas.get(input.existingId) : undefined;
        // The owner can revive or set aside an idea while the organizer is reading it.
        if (input.existingId && !old?.carried) continue;
        const base = old ?? newIdea([...ideas.values()], input, at);
        if (!base) continue;
        const { carried: _carried, ending: _ending, next: _next, ...kept } = base;
        const resume = input.decision === "resume";
        const row: IdeaRow = {
          ...kept,
          title: input.title,
          question: input.question,
          area: input.area,
          why: input.why,
          ...(input.size ? { size: input.size } : {}),
          notes: [...kept.notes, { by: "agent", at, text: input.reason }],
          line: input.reason,
          stateAt: at,
          ...(resume
            ? { state: "next", next: "start", reopenedAt: at }
            : {
                state: input.decision === "set_aside" ? "set_aside" : "dead",
                ending: {
                  at,
                  how: input.decision,
                  reason: input.reason,
                  ...(input.reopen ? { reopen: input.reopen } : {}),
                },
              }),
        };
        ideas.set(row.id, row);
        yield* store.saveIdea(projectId, row);
      }
      for (const { carried, ...idea } of ideas.values()) {
        if (carried) yield* store.saveIdea(projectId, idea);
      }
      return;
    }
    const idea =
      ended.ideaId === undefined ? undefined : yield* store.idea(projectId, ended.ideaId);
    if (idea === undefined) return;

    const work = workReportOf(ended);
    const verdict = work?.verdict;
    const written = writeReportOf(ended);
    const size =
      (verdict?.outcome === "result" ? verdict.size : undefined) ??
      checkReportOf(ended)?.size ??
      written?.size;
    const blocked = verdict?.outcome === "blocked" ? verdict : undefined;
    // An extra researcher that cannot go on leaves the idea to the others.
    const alone = ended.lane === undefined;
    const waiting: IdeaRow["waiting"] = !alone
      ? idea.waiting
      : ended.outcome === "stopped"
        ? { on: "stopped" }
        : blocked === undefined
          ? undefined
          : {
              on: blocked.who,
              text: blocked.what,
              ...(blocked.who === "others"
                ? { until: timeOr(blocked.until, Date.parse(at) + OTHERS_MS) }
                : {}),
            };
    const { waiting: _waiting, firstAt, ...rest } = idea;
    let changed: IdeaRow = {
      ...rest,
      ...(idea.machine === undefined && ended.kind !== "linked"
        ? { machine: ended.environmentId ?? null }
        : {}),
      // Asked for while this session ran, it is still to come.
      ...(firstAt !== undefined && firstAt > ended.startedAt ? { firstAt } : {}),
      ...(size === undefined ? {} : { size }),
      ...(waiting === undefined || idea.ending !== undefined ? {} : { waiting }),
      ...(written === undefined
        ? {}
        : {
            summary: written.summary,
            use: written.use,
            doubts: written.doubts,
            file: written.file,
          }),
    };
    if (idea.ending === undefined) {
      const asked = (yield* store.needs(projectId)).filter((need) => need.ideaId === idea.id);
      const needs =
        blocked?.who === "owner" && !work?.needs?.length
          ? [{ kind: "access" as const, what: blocked.what }]
          : (work?.needs ?? []);
      // A research session was shown what is still open, and its report lists all that matters now.
      // What was asked meanwhile, and what the idea waits for because of another one, stays.
      for (const old of asked) {
        if (
          work !== undefined &&
          ended.kind === "work" &&
          old.askedAt < ended.startedAt &&
          (alone || !old.blocks) &&
          !needs.some((need) => need.what === old.what)
        ) {
          yield* store.closeNeed(projectId, old.id, at);
        }
      }
      for (const need of needs) {
        const old = asked.find((other) => other.what === need.what);
        yield* store.saveNeed(projectId, {
          ...need,
          id: old?.id ?? (yield* random.uuidV4()),
          ideaId: idea.id,
          blocks: alone ? blocked?.who === "owner" : (old?.blocks ?? false),
          askedAt: old?.askedAt ?? at,
        });
      }
    }
    if (work?.ideas !== undefined) yield* addIdeas(projectId, work.ideas, at);
    const moment = momentOf(ended, idea.pulse?.momentum);
    if (moment !== undefined) {
      changed = withPulse(changed, moment.pulse);
      const said =
        moment.kind === "update" &&
        (yield* store.news(projectId, 20)).some(
          (news) =>
            news.threadId === ended.threadId &&
            news.momentum === moment.pulse.momentum &&
            Date.parse(at) - Date.parse(news.at) < SAID_ALREADY_MS,
        );
      if (!said) {
        yield* publish(projectId, newsAbout(changed, moment, `${ended.id}:${moment.kind}`, ended));
      }
    }
    const board = yield* store.board(projectId);
    const ofIdea = yield* store.sessions(projectId, { ideaId: idea.id });
    yield* refresh(projectId, idea, ofIdea, board?.engine, changed);
  });

  const hear = Effect.fn("DiscoveryEngine.hear")(function* (
    projectId: ProjectId,
    from: Pick<SessionRow, "ideaId" | "environmentId" | "model"> & { readonly threadId: ThreadId },
    { id, size, ...pulse }: DiscoveryUpdate,
  ) {
    return yield* locks.withLock(
      projectId,
      store.atomically(
        projectId,
        Effect.gen(function* () {
          const idea =
            from.ideaId === undefined ? undefined : yield* store.idea(projectId, from.ideaId);
          if (idea === undefined) return undefined;
          const sized = idea.size !== undefined || size === undefined ? idea : { ...idea, size };
          const news = newsAbout(sized, { kind: "update", pulse }, id, from);
          if (!(yield* publish(projectId, news)) || idea.ending !== undefined) return news;
          const by = (yield* store.sessions(projectId, { ideaId: idea.id })).findLast(
            (session) =>
              session.threadId === from.threadId && session.environmentId === from.environmentId,
          );
          // A reader's view while it reads is no verdict yet.
          const counts =
            (by?.kind === "work" || by?.kind === "linked") && pulse.at >= (idea.pulse?.at ?? "");
          yield* store.saveIdea(projectId, counts ? withPulse(sized, pulse) : sized);
          return news;
        }),
      ),
    );
  });

  /** Asks linked machines what the sessions they run for this board said since. */
  const listen = Effect.fnUntraced(function* (
    projectId: ProjectId,
    remote: ReadonlyArray<SessionRow>,
  ) {
    const byMachine = Map.groupBy(remote, (session) => session.environmentId);
    for (const [environmentId, there] of byMachine) {
      const roots = there.flatMap((session) => session.threadId ?? []);
      if (environmentId === undefined || roots.length === 0) continue;
      const directory = yield* relay.directory({ environmentId, roots });
      for (const { ideaId, model, threadId } of there) {
        if (threadId === undefined) continue;
        for (const update of directory.find((one) => one.id === threadId)?.news ?? []) {
          yield* hear(
            projectId,
            { ideaId, environmentId, threadId, ...(model === undefined ? {} : { model }) },
            update,
          );
        }
      }
    }
  });
  const keepListening = (projectId: ProjectId): Effect.Effect<void> =>
    Effect.sleep(LISTEN).pipe(
      Effect.andThen(store.sessions(projectId, "running")),
      Effect.map((running) => running.filter((session) => session.environmentId !== undefined)),
      Effect.orElseSucceed(() => []),
      Effect.flatMap((remote) =>
        remote.length === 0
          ? Effect.void
          : quietly("listen-failed", listen(projectId, remote)).pipe(
              Effect.andThen(Effect.suspend(() => keepListening(projectId))),
            ),
      ),
    );

  /** Keeps other ideas off a researcher whose turns fail at once, longer each time. */
  const judge = Effect.fnUntraced(function* (ended: SessionRow, started: boolean) {
    if (ended.researcher === undefined || ended.outcome === "stopped") return;
    const key = researcherKey(ended.researcher);
    const now = yield* Clock.currentTimeMillis;
    const previous = resting.get(key);
    // Turns already running when the limit hit are one incident. Neither their late
    // failures nor their successes tell us whether the next request will work.
    if (previous?.why === "limits" && Date.parse(ended.startedAt) < previous.since) {
      if (ended.limitUntil === undefined || Date.parse(ended.limitUntil) <= (previous.until ?? 0)) {
        return;
      }
    }
    if (ended.outcome !== "failed") {
      resting.delete(key);
      return;
    }
    const failure = ended.failure ?? "";
    const limited = hitLimit(ended);
    if (started && !limited && (ended.minutes ?? 0) >= QUICK_MINUTES) return;
    // A linked Claude router may have another subscription ready, so one session tries right away.
    const routed =
      previous === undefined &&
      started &&
      ended.researcher.model.instanceId.startsWith("claude-hub") &&
      ended.environmentId !== undefined &&
      CLAUDE_LIMIT.test(failure);
    const failures = (previous?.failures ?? 0) + 1;
    const longest = limited ? LIMIT_REST_MINUTES : 120;
    const rest = routed ? 0 : Math.min(longest, 5 * 2 ** (failures - 1)) * MINUTE_MS;
    resting.set(key, {
      since: now,
      failures,
      why: limited ? "limits" : "errors",
      until: Date.parse(timeOr(ended.limitUntil, now + rest)),
      text: failure,
    });
  });

  const follow = (projectId: ProjectId, sessionId: string): Effect.Effect<void> =>
    quietly(
      "follow-failed",
      withoutRoutineSpans(
        Effect.gen(function* () {
          const end = yield* sessions.run(projectId, sessionId);
          if (end === undefined) return;
          if (end.session.environmentId !== undefined) {
            yield* quietly("listen-failed", listen(projectId, [end.session]));
          }
          yield* judge(end.session, end.started);
          yield* locks.withLock(
            projectId,
            end.started
              ? store.atomically(projectId, record(projectId, end.session))
              : store.removeSession(projectId, sessionId),
          );
          yield* look(projectId);
        }),
      ),
    );

  const attend = Effect.fnUntraced(function* (
    projectId: ProjectId,
    running: ReadonlyArray<SessionRow>,
  ) {
    if (running.every((session) => session.environmentId === undefined)) return;
    const quiet = withoutRoutineSpans(keepListening(projectId));
    yield* FiberMap.run(listening, projectId, quiet, { onlyIfMissing: true });
  });

  /** Takes a place for a session and sees it through in the background. */
  const begin = Effect.fnUntraced(function* (
    projectId: ProjectId,
    input: Pick<SessionRow, "kind"> & Partial<SessionRow>,
  ) {
    const id = yield* random.uuidV4();
    const session: SessionRow = {
      ...input,
      ...(input.reason === "join" && input.lane === undefined ? { lane: id } : {}),
      id,
      ideaId: input.ideaId,
      startedAt: iso(yield* Clock.currentTimeMillis),
      endedAt: undefined,
    };
    yield* store.saveSession(projectId, session);
    const key = session.researcher && researcherKey(session.researcher);
    const rest = key === undefined ? undefined : resting.get(key);
    if (key !== undefined && rest !== undefined) {
      resting.set(key, { ...rest, trying: Date.parse(session.startedAt) });
    }
    yield* FiberMap.run(following, session.id, follow(projectId, session.id));
    yield* attend(projectId, [session]);
    return session;
  });

  const availability = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const known = yield* providers.getProviders;
    for (const [key, { trying }] of resting) {
      if (trying !== undefined && trying + ANSWERS_MS <= now) resting.delete(key);
    }
    return (researcher: DiscoveryResearcher): Unavailable | undefined => {
      const rest = resting.get(researcherKey(researcher));
      if (rest !== undefined && rest.until > now) return rest;
      // One session goes first, or all of them would run into the same limit again.
      if (rest?.trying !== undefined) return { ...rest, until: rest.trying + ANSWERS_MS };
      // A linked machine's accounts are its own. Its sessions say when they hit a limit.
      if (researcher.machine !== undefined) return undefined;
      const provider = known.find((entry) => entry.instanceId === researcher.model.instanceId);
      if (
        provider === undefined ||
        !provider.enabled ||
        !provider.installed ||
        !isProviderAvailable(provider)
      ) {
        return { why: "errors", text: `${researcher.model.instanceId} is not available.` };
      }
      const window = exhaustedUsageWindow(provider, now, researcher.model.model);
      if (window === undefined) return undefined;
      const until = Date.parse(window.resetsAt ?? "");
      return { why: "limits", ...(Number.isFinite(until) ? { until } : {}) };
    };
  });

  const saveTrouble = Effect.fnUntraced(function* (
    { trouble, ...board }: BoardRow,
    next: DiscoveryTrouble | undefined,
  ) {
    if (Equal.equals(trouble, next)) return;
    yield* store.saveBoard({ ...board, ...(next === undefined ? {} : { trouble: next }) });
  });

  /** Records what follows for each idea, gives free places away and says when to look again. */
  const pass = Effect.fnUntraced(function* (projectId: ProjectId) {
    const board = yield* store.board(projectId);
    if (board === undefined) return undefined;
    const now = yield* Clock.currentTimeMillis;
    const wakes = [now + HEARTBEAT_MS];
    const wakeAt = () => Math.min(...wakes.filter((time) => time > now));

    const running = [...(yield* store.sessions(projectId, "running"))];
    for (const { id } of running) {
      yield* FiberMap.run(following, id, follow(projectId, id), { onlyIfMissing: true });
    }
    yield* attend(projectId, running);
    if (!board.enabled || !board.engine.on) {
      yield* saveTrouble(board, undefined);
      return running.length === 0 ? undefined : wakeAt();
    }
    const all = yield* store.ideas(projectId);
    const byIdea = Map.groupBy(
      yield* store.sessions(projectId, "open_ideas"),
      (session) => session.ideaId,
    );
    const open: Array<{ readonly idea: IdeaRow; readonly plan: IdeaPlan }> = [];
    for (const idea of all) {
      if (idea.ending !== undefined) continue;
      const looked = yield* refresh(projectId, idea, byIdea.get(idea.id) ?? [], board.engine);
      open.push(looked);
      const { surplus } = looked.plan;
      for (const session of byIdea.get(idea.id) ?? []) {
        const { threadId, windingDown = false } = session;
        if (session.endedAt !== undefined || threadId === undefined) continue;
        const wanted = !surplus.some((one) => one.id === session.id);
        if (wanted !== windingDown) continue;
        const { windingDown: _windingDown, ...rest } = session;
        yield* store.saveSession(projectId, wanted ? rest : { ...rest, windingDown: true });
        const words = wanted ? CARRY_ON : WIND_DOWN;
        yield* Effect.forkIn(
          quietly("tell-failed", sessions.tell(session, threadId, words)),
          scope,
        );
      }
      for (const move of looked.plan.moves) {
        if (move.do === "wait") wakes.push(Date.parse(move.waiting.until ?? ""));
      }
    }

    const { researchers } = board.engine;
    const unavailable = yield* availability;
    const held: Array<Unavailable> = [];
    const pick = (machine: string | null | undefined, avoid: ReadonlyArray<string>) => {
      const picked = pickResearcher({
        researchers,
        machine,
        avoid,
        unavailable: (researcher) => unavailable(researcher) !== undefined,
        load: (researcher) =>
          running.filter(
            (session) =>
              session.researcher !== undefined &&
              researcherKey(session.researcher) === researcherKey(researcher),
          ).length,
      });
      if (picked === undefined) held.push(...researchers.flatMap((one) => unavailable(one) ?? []));
      return picked;
    };
    /** Whether a thread can go on: its researcher is still wanted, and free or free soon. */
    const threadOf = (from: SessionRow | undefined) => {
      if (from?.threadId === undefined || from.researcher === undefined) return "gone";
      const key = researcherKey(from.researcher);
      if (!researchers.some((one) => researcherKey(one) === key)) return "gone";
      // A provider can move a thread to another model by itself, which nobody chose for this.
      if (from.model !== undefined && from.model !== from.researcher.model.model) return "gone";
      const missing = unavailable(from.researcher);
      if (missing === undefined) return "free";
      if (missing.until === undefined || missing.until - now > WAIT_FOR_AUTHOR_MS) return "gone";
      held.push(missing);
      return "soon";
    };

    const turns = open
      .flatMap(({ idea, plan }) =>
        plan.moves.flatMap((move) =>
          move.do === "session"
            ? [
                {
                  idea,
                  move,
                  claim: workReportOf(plan.claim)?.verdict,
                  attention: discoveryAttention(idea, board.engine),
                },
              ]
            : [],
        ),
      )
      .sort(compareTurns);
    let free = board.engine.atOnce - running.filter((one) => one.kind !== "linked").length;
    let queued = turns.filter(({ move }) => move.reason === "start").length;
    for (const { idea, move, claim } of turns) {
      if (free <= 0) break;
      const { continues: from } = move;
      const thread = threadOf(from);
      // Little is lost by starting over what had hardly begun, if another model is free for it.
      const movable = move.reason === "retry" && from !== undefined && isShort(from, now);
      if (thread === "soon" && !movable) continue;
      const goesOn = thread === "free";
      const machine = machineOf(idea, byIdea.get(idea.id) ?? []);
      const researcher = goesOn ? from?.researcher : pick(machine, move.avoid);
      if (researcher === undefined) continue;
      const about =
        move.kind !== "work" && claim?.outcome === "result" ? claim.statement : undefined;
      const session = yield* begin(projectId, {
        ideaId: idea.id,
        kind: move.kind,
        reason:
          !goesOn && ["continue", "push", "retry"].includes(move.reason) ? "fresh" : move.reason,
        ...(about === undefined ? {} : { about }),
        ...(move.lane === undefined ? {} : { lane: move.lane }),
        ...(goesOn && from?.threadId !== undefined ? { threadId: from.threadId } : {}),
        ...doneBy(researcher),
      });
      running.push(session);
      byIdea.set(idea.id, [...(byIdea.get(idea.id) ?? []), session]);
      yield* refresh(projectId, idea, byIdea.get(idea.id) ?? [], board.engine);
      free -= 1;
      if (move.reason === "start") queued -= 1;
    }

    if (
      free > 0 &&
      !running.some((session) => session.kind === "scout" || session.kind === "sort")
    ) {
      const before = yield* store.sessions(projectId, "without_idea");
      // What the older board left undecided comes before anything new. Its threads are here.
      const undecided =
        all.some((idea) => idea.carried) && researchers.some((one) => one.machine === undefined);
      const short =
        board.engine.scout !== false && board.goal.trim() !== "" && queued < SCOUT_BELOW;
      for (const kind of [
        ...(undecided ? (["sort"] as const) : []),
        ...(short ? (["scout"] as const) : []),
      ]) {
        const due = nextTry(before.filter((session) => session.kind === kind));
        if (due > now) {
          wakes.push(due);
          continue;
        }
        const researcher = pick(kind === "sort" ? null : undefined, []);
        if (researcher !== undefined) {
          running.push(yield* begin(projectId, { kind, ...doneBy(researcher) }));
        }
        break;
      }
    }

    for (const { until } of held) if (until !== undefined) wakes.push(until);
    yield* saveTrouble(
      board,
      researchers.length === 0
        ? { why: "no_researcher" }
        : running.length > 0
          ? undefined
          : troubleOf(held),
    );
    return wakeAt();
  });

  const look: DiscoveryEngine["Service"]["look"] = Effect.fn("DiscoveryEngine.look")(
    function* (projectId) {
      const wakeAt = yield* locks.withLock(projectId, pass(projectId));
      if (wakeAt === undefined) {
        yield* FiberMap.remove(alarms, projectId);
        return;
      }
      const wait = Duration.millis(Math.max(1_000, wakeAt - (yield* Clock.currentTimeMillis)));
      yield* FiberMap.run(
        alarms,
        projectId,
        Effect.sleep(wait).pipe(
          // Apart from the alarm, because the look sets the next one, which ends this one.
          Effect.andThen(Effect.forkIn(quietly("look-failed", look(projectId)), scope)),
        ),
      );
    },
  );

  const runningOf = (projectId: ProjectId, ideaId: string) =>
    store
      .sessions(projectId, { ideaId })
      .pipe(Effect.map((all) => all.filter((session) => session.endedAt === undefined)));

  return DiscoveryEngine.of({
    start: Effect.fn("DiscoveryEngine.start")(function* () {
      const boards = Effect.flatMap(store.enabled, (projects) =>
        Effect.forEach(
          projects,
          (projectId) =>
            Effect.andThen(explainWhenViewed(projectId), quietly("look-failed", look(projectId))),
          { discard: true },
        ),
      );
      yield* forkParked(quietly("start-failed", boards));
    }),
    look,
    hear,
    edit: Effect.fn("DiscoveryEngine.edit")((projectId, writes) =>
      locks.withLock(projectId, store.atomically(projectId, writes)),
    ),
    change: Effect.fn("DiscoveryEngine.change")(function* (projectId, ideaId, change) {
      return yield* locks.withLock(
        projectId,
        store.atomically(
          projectId,
          Effect.gen(function* () {
            const idea = yield* store.idea(projectId, ideaId);
            if (idea === undefined) return undefined;
            const now = iso(yield* Clock.currentTimeMillis);
            const ofIdea = yield* store.sessions(projectId, { ideaId });
            const board = yield* store.board(projectId);
            const changed = yield* change(idea, now);
            return (yield* refresh(projectId, idea, ofIdea, board?.engine, changed)).idea;
          }),
        ),
      );
    }),
    stop: Effect.fn("DiscoveryEngine.stop")(function* (projectId, ideaId) {
      for (const session of yield* runningOf(projectId, ideaId)) {
        if (session.threadId === undefined) {
          yield* FiberMap.remove(following, session.id);
          yield* store.removeSession(projectId, session.id);
        } else {
          yield* quietly("stop-failed", sessions.stop(session, session.threadId));
        }
      }
    }),
    tell: Effect.fn("DiscoveryEngine.tell")(function* (projectId, ideaId, text) {
      for (const session of yield* runningOf(projectId, ideaId)) {
        // A reader judges the result by itself, so only its author hears from the owner.
        if (session.threadId === undefined || session.kind === "check" || session.kind === "prior")
          continue;
        yield* quietly("tell-failed", sessions.tell(session, session.threadId, text));
      }
    }),
    sort: Effect.fn("DiscoveryEngine.sort")(function* (projectId) {
      yield* locks.withLock(
        projectId,
        Effect.gen(function* () {
          const board = yield* store.board(projectId);
          const running = yield* store.sessions(projectId, "running");
          if (!board?.enabled || running.some((session) => session.kind === "sort")) return;
          if (running.length >= board.engine.atOnce)
            return yield* new DiscoveryError({ reason: "invalid" });
          const available = yield* availability;
          const researcher = board.engine.researchers.find(
            (one) => !one.machine && !available(one),
          );
          if (!researcher) return yield* new DiscoveryError({ reason: "no_researcher" });
          yield* begin(projectId, { kind: "sort", ...doneBy(researcher) });
        }),
      );
    }),
  });
});

export const layer = Layer.effect(DiscoveryEngine, make);
