import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { AsyncResult, Atom } from "effect/reactivity";

import * as EnvironmentRegistry from "../connection/registry.ts";
import { visitThread, type VisitThreadInput } from "../operations/commands.ts";
import { parseThreadKey, threadKey } from "./entities.ts";
import * as EnvironmentSessions from "./environmentSessions.ts";
import * as EnvironmentShells from "./environmentShells.ts";
import { type AtomCommand, runAtomCommand } from "./runtime.ts";
import { selectThreadShell } from "./threadShell.ts";
import { type ThreadOpenLedger, ThreadOpens } from "./threadSearch.ts";

const IDLE_TRACKER: Atom.Atom<void> = Atom.make(undefined).pipe(
  Atom.withLabel("thread-visit-tracker:idle"),
);

interface VisitedShell {
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
  readonly updatedAt: string;
  readonly lastVisitedAt?: string | null | undefined;
  readonly latestRun: { readonly completedAt: string | null } | null;
  /**
   * When a scheduled wake the user is looking at took effect. A wake later
   * than `updatedAt` is an update the server never sent, so leaving records
   * the wake as seen too.
   */
  readonly wokeAt?: string | null | undefined;
}

/** Whether the user can see the app right now: a focused window, or an app in the foreground. */
export interface ThreadVisitLooking {
  readonly current: () => boolean;
  readonly subscribe: (onChange: () => void) => () => void;
}

/** Looking at a thread this long holds it from settling early; less is a glance. */
const THREAD_HELD_AFTER_LOOKED_MS = 15_000;

const ALWAYS_LOOKING: ThreadVisitLooking = { current: () => true, subscribe: () => () => {} };

export interface ThreadVisitTrackerOptions {
  readonly threadOpens: ThreadOpenLedger;
  readonly threadShellAtom: (ref: ScopedThreadRef) => Atom.Atom<VisitedShell | null>;
  readonly sessionGenerationAtom: (environmentId: EnvironmentId) => Atom.Atom<number>;
  readonly visit: AtomCommand<
    { readonly environmentId: EnvironmentId; readonly input: VisitThreadInput },
    unknown,
    unknown
  >;
  /**
   * Servers without visit tracking leave `lastVisitedAt` undefined; a client
   * that keeps its own watermark for them records the visit here instead.
   */
  readonly markLocalVisit?: (ref: ScopedThreadRef, visitedAt: string) => void;
  /** Without it, the whole stay counts as looked at. */
  readonly looking?: ThreadVisitLooking;
  /** Called when the user starts looking at a thread; what it returns, when they stop. */
  readonly onView?: (ref: ScopedThreadRef) => () => void;
}

/** A scheduled wake later than `updatedAt` is activity the server never sent. */
function activityOf(shell: VisitedShell): string {
  const wokeAtMs = shell.wokeAt ? Date.parse(shell.wokeAt) : NaN;
  return wokeAtMs > Date.parse(shell.updatedAt) && shell.wokeAt ? shell.wokeAt : shell.updatedAt;
}

/** The watermark an open sends: the thread's last visit, so opening alone marks nothing read. */
export function openVisitedAt(shell: Pick<VisitedShell, "updatedAt" | "lastVisitedAt">): string {
  return shell.lastVisitedAt ?? shell.updatedAt;
}

interface ThreadVisitTrackerHooks {
  readonly ref: ScopedThreadRef;
  readonly threadOpens: ThreadOpenLedger;
  readonly now: () => number;
  /** Runs `run` after `delayMs`; the returned function cancels it. */
  readonly schedule: (delayMs: number, run: () => void) => () => void;
  readonly sessionGeneration: () => number;
  readonly looking: () => boolean;
  /**
   * Sends the visit. `done` hears whether the server accepted it, and the session generation it
   * was sent in. A `leaving` visit must outlive the tracker.
   */
  readonly send: (
    target: { readonly environmentId: EnvironmentId; readonly input: VisitThreadInput },
    leaving: boolean,
    done: (accepted: boolean, generation: number) => void,
  ) => void;
  readonly markLocalVisit?: ((ref: ScopedThreadRef, visitedAt: string) => void) | undefined;
  readonly onView?: ((ref: ScopedThreadRef) => () => void) | undefined;
}

/**
 * The tracker both forms share. Starting it records the open; the caller reports each change of
 * the shell, the session generation and whether the user is looking, and `stop` is the leave.
 */
function startThreadVisitTracker(hooks: ThreadVisitTrackerHooks) {
  const { ref } = hooks;
  // Showing the thread is the open, whether or not its shell has arrived;
  // the shell only decides when the server hears about it.
  // Recorded even when the server cannot take opens, so recents follow
  // it. A palette pick already sent the open with its query.
  let openPending = hooks.threadOpens.claim(ref.environmentId, ref.threadId, hooks.now());
  let shell: VisitedShell | null = null;
  // The newest activity shown while here, and what leaving must not send:
  // activity already seen, or kept unread by a mark-unread made while here.
  let seenAt: string | null = null;
  let keepUnreadThroughMs = Number.NaN;
  // A failed open waits for a new session, so streaming updates cannot spin on it.
  let openFailedGeneration: number | null = null;
  let active = true;
  // Time looked at decides whether the visit holds the thread from settling early:
  // a glance or a misclick does not. The server also logs each stay on leaving.
  const shownAtMs = hooks.now();
  let lookedMs = 0;
  let lookingSinceMs: number | null = hooks.looking() ? shownAtMs : null;
  let endView = lookingSinceMs === null ? undefined : hooks.onView?.(ref);
  const lookedUntil = (nowMs: number) =>
    lookedMs + (lookingSinceMs === null ? 0 : nowMs - lookingSinceMs);
  const stayUntil = (nowMs: number): NonNullable<VisitThreadInput["stay"]> => ({
    forMs: Math.max(0, Math.round(nowMs - shownAtMs)),
    lookedMs: Math.max(0, Math.round(lookedUntil(nowMs))),
  });
  // Pending once looked at long enough; sent with the first visit the server can take.
  let heldPending = false;
  let heldSent = false;
  let cancelHeldTimer: (() => void) | undefined;

  const sendVisit = (
    visitedAt: string,
    extra: {
      readonly opened?: boolean;
      readonly held?: boolean;
      readonly stay?: NonNullable<VisitThreadInput["stay"]>;
    },
    leaving = false,
  ) =>
    hooks.send(
      {
        environmentId: ref.environmentId,
        input: {
          threadId: ref.threadId,
          visitedAt,
          ...(extra.opened ? { opened: true } : {}),
          ...(extra.held ? { held: true } : {}),
          ...(extra.stay ? { stay: extra.stay } : {}),
        },
      },
      leaving,
      (accepted, generation) => {
        if (!extra.opened || !active || accepted) return;
        openPending = true;
        openFailedGeneration = generation;
        sendPendingOpen();
      },
    );

  // The open rides on the first visit the server hears, however late
  // the shell arrives, so it still counts toward search ranking.
  const sendPendingOpen = () => {
    if (!openPending || shell === null || shell.lastVisitedAt === undefined) return;
    if (openFailedGeneration === hooks.sessionGeneration()) return;
    openPending = false;
    sendVisit(openVisitedAt(shell), { opened: true });
  };

  // A failed hold is not retried: leaving after a long enough look holds the thread again.
  const sendPendingHeld = () => {
    if (!heldPending || shell === null || shell.lastVisitedAt === undefined) return;
    heldPending = false;
    heldSent = true;
    sendVisit(openVisitedAt(shell), { held: true });
  };

  const clearHeldTimer = () => {
    cancelHeldTimer?.();
    cancelHeldTimer = undefined;
  };
  const armHeld = () => {
    clearHeldTimer();
    if (heldPending || heldSent || lookingSinceMs === null) return;
    cancelHeldTimer = hooks.schedule(
      Math.max(0, THREAD_HELD_AFTER_LOOKED_MS - lookedUntil(hooks.now())),
      () => {
        heldPending = true;
        sendPendingHeld();
      },
    );
  };
  armHeld();

  // Activity that arrives while the user looks elsewhere is seen once they look back.
  const see = () => {
    if (shell === null || !hooks.looking()) return;
    const activityAt = activityOf(shell);
    if (seenAt === null || Date.parse(activityAt) > Date.parse(seenAt)) seenAt = activityAt;
  };

  return {
    onShell: (next: VisitedShell | null) => {
      if (next === null) return;
      const updatedAtMs = Date.parse(next.updatedAt);
      if (Number.isNaN(updatedAtMs)) return;
      const previous = shell;
      shell = next;
      see();

      if (next.lastVisitedAt === undefined) return;
      sendPendingOpen();
      sendPendingHeld();
      // A watermark that moved back is a mark-unread; leaving keeps it.
      const lastVisitedAtMs = next.lastVisitedAt ? Date.parse(next.lastVisitedAt) : NaN;
      const previousVisitedAtMs = previous?.lastVisitedAt
        ? Date.parse(previous.lastVisitedAt)
        : NaN;
      if (lastVisitedAtMs < previousVisitedAtMs) {
        keepUnreadThroughMs = Date.parse(activityOf(next));
      }
    },
    onSessionGeneration: sendPendingOpen,
    onLooking: () => {
      const nowMs = hooks.now();
      if (!hooks.looking()) {
        if (lookingSinceMs !== null) lookedMs += nowMs - lookingSinceMs;
        lookingSinceMs = null;
        endView?.();
        endView = undefined;
      } else if (lookingSinceMs === null) {
        lookingSinceMs = nowMs;
        endView = hooks.onView?.(ref);
      }
      see();
      armHeld();
    },
    stop: () => {
      active = false;
      clearHeldTimer();
      endView?.();
      hooks.threadOpens.release(ref.environmentId, ref.threadId);
      if (shell === null) return;
      const seenAtMs = seenAt === null ? NaN : Date.parse(seenAt);
      // Activity seen while here, unless a mark-unread made here keeps it unread.
      const seen = seenAt !== null && !(seenAtMs <= keepUnreadThroughMs) ? seenAt : null;
      if (shell.lastVisitedAt === undefined) {
        if (seen !== null) hooks.markLocalVisit?.(ref, seen);
        return;
      }
      const lastVisitedAtMs = shell.lastVisitedAt ? Date.parse(shell.lastVisitedAt) : NaN;
      const marksRead = seen !== null && !(lastVisitedAtMs >= seenAtMs);
      // The stay always goes; a watermark that does not move forward changes no read state.
      // A long enough look holds the thread from when the user left, not when they arrived.
      const stay = stayUntil(hooks.now());
      sendVisit(
        marksRead ? seen : openVisitedAt(shell),
        { stay, held: stay.lookedMs >= THREAD_HELD_AFTER_LOOKED_MS },
        true,
      );
    },
  };
}

/**
 * Mounting records one open (it feeds search ranking) without marking anything read;
 * leaving marks read what was shown while the user was looking. A reply landing on a
 * screen nobody watches stays unread until the user moves on.
 */
export function createThreadVisitTracker(options: ThreadVisitTrackerOptions) {
  const looking = options.looking ?? ALWAYS_LOOKING;
  const family = Atom.family((key: string) => {
    const ref = parseThreadKey(key);
    return Atom.make((get) => {
      const registry = get.registry;
      const sessionGenerationAtom = options.sessionGenerationAtom(ref.environmentId);
      const tracker = startThreadVisitTracker({
        ref,
        threadOpens: options.threadOpens,
        // Atom subscriptions run outside an Effect runtime, so this form keeps the host clock.
        // oxlint-disable-next-line effecttsgo/global-date -- Atom subscriptions run outside an Effect runtime
        now: () => Date.now(),
        schedule: (delayMs, run) => {
          // oxlint-disable-next-line effecttsgo/global-timers -- Atom subscriptions run outside an Effect runtime
          const timer = setTimeout(run, delayMs);
          return () => clearTimeout(timer);
        },
        sessionGeneration: () => registry.get(sessionGenerationAtom),
        looking: looking.current,
        send: (target, leaving, done) => {
          const send = () => {
            const generation = registry.get(sessionGenerationAtom);
            void runAtomCommand(registry, options.visit, target, { reportFailure: false }).then(
              (result) => done(!AsyncResult.isFailure(result), generation),
            );
          };
          if (!leaving) return send();
          // A registry being disposed (sign-out, app exit) throws on access and has no connection left.
          try {
            send();
          } catch {}
        },
        markLocalVisit: options.markLocalVisit,
        onView: options.onView,
      });
      const stopLooking = looking.subscribe(tracker.onLooking);
      get.addFinalizer(() => {
        stopLooking();
        tracker.stop();
      });
      // `subscribe`, not `get`: a rebuild would reset the open and the seen
      // watermark, and run the finalizer as if the user had left.
      get.subscribe(options.threadShellAtom(ref), tracker.onShell, { immediate: true });
      get.subscribe(sessionGenerationAtom, tracker.onSessionGeneration);
    }).pipe(Atom.withLabel(`thread-visit-tracker:${key}`));
  });
  return (ref: ScopedThreadRef | null) => (ref === null ? IDLE_TRACKER : family(threadKey(ref)));
}

/**
 * Whether the user can see the app right now, such as a visible, focused document. Without it
 * the whole stay counts as looked at.
 */
export class ThreadViewing extends Context.Service<
  ThreadViewing,
  {
    /** The current value, then each change. */
    readonly changes: Stream.Stream<boolean>;
  }
>()("@t3tools/client-runtime/state/threadVisits/ThreadViewing") {}

/** The visit tracker as a service, for clients that read client-runtime without atoms. */
export class ThreadVisits extends Context.Service<
  ThreadVisits,
  {
    /**
     * While this runs, the user has the thread open: it records one open, and ending it marks
     * read what was shown while `ThreadViewing` held.
     */
    readonly track: (ref: ScopedThreadRef) => Effect.Effect<never>;
  }
>()("@t3tools/client-runtime/state/threadVisits") {}

const sameValue = <A>(left: A, right: A) => left === right;

const make = Effect.gen(function* () {
  const shells = yield* EnvironmentShells.EnvironmentShells;
  const sessions = yield* EnvironmentSessions.EnvironmentSessions;
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  const threadOpens = yield* ThreadOpens;
  const viewing = yield* Effect.serviceOption(ThreadViewing);
  // Visits already sent belong to the service, not the thread: leaving it does not cancel one.
  const runSent = yield* FiberSet.makeRuntime<SecureRandom.SecureRandom>();
  return ThreadVisits.of({
    track: Effect.fn("ThreadVisits.track")(function* (ref) {
      const clock = yield* Clock.Clock;
      // Timers and visits waiting for the socket end with the tracking.
      const runTracked = yield* FiberSet.makeRuntime();
      const latest = {
        generation: 0,
        viewing: Option.isNone(viewing),
      };
      const sendIn = (
        target: { readonly environmentId: EnvironmentId; readonly input: VisitThreadInput },
        generation: number,
        done: (accepted: boolean, generation: number) => void,
      ) =>
        runSent(
          registry.run(target.environmentId, visitThread(target.input)).pipe(
            Effect.exit,
            Effect.map((exit) => done(Exit.isSuccess(exit), generation)),
          ),
        );
      const tracker = startThreadVisitTracker({
        ref,
        threadOpens,
        sessionGeneration: () => latest.generation,
        looking: () => latest.viewing,
        now: () => clock.currentTimeMillisUnsafe(),
        schedule: (delayMs, run) => {
          const timer = runTracked(
            Effect.sleep(Duration.millis(delayMs)).pipe(Effect.andThen(Effect.sync(run))),
          );
          return () => {
            timer.interruptUnsafe();
          };
        },
        send: (target, leaving, done) => {
          if (leaving) {
            sendIn(target, latest.generation, done);
            return;
          }
          // A cached shell can arrive before the socket does. Sending then would fail and park the
          // open until the next session, so the visit waits for the environment's session.
          runTracked(
            sessions.transportSession(target.environmentId).pipe(
              Stream.filter(Option.isSome),
              Stream.runHead,
              Effect.andThen(
                sessions
                  .sessionGeneration(target.environmentId)
                  .pipe(Stream.runHead, Effect.map(Option.getOrElse(() => latest.generation))),
              ),
              Effect.andThen((generation) =>
                Effect.sync(() => {
                  latest.generation = Math.max(latest.generation, generation);
                  sendIn(target, latest.generation, done);
                }),
              ),
            ),
          );
        },
      });
      const follow = <A>(stream: Stream.Stream<A>, set: (value: A) => void) =>
        stream.pipe(
          Stream.changesWith(sameValue),
          Stream.runForEach((value) => Effect.sync(() => set(value))),
        );
      return yield* Effect.all(
        [
          follow(
            shells
              .changes(ref.environmentId)
              .pipe(
                Stream.map((state) => selectThreadShell(Option.getOrNull(state.snapshot), ref)),
              ),
            tracker.onShell,
          ),
          follow(sessions.sessionGeneration(ref.environmentId), (generation) => {
            latest.generation = generation;
            tracker.onSessionGeneration();
          }),
          Option.match(viewing, {
            onNone: () => Effect.void,
            onSome: (service) =>
              follow(service.changes, (value) => {
                latest.viewing = value;
                tracker.onLooking();
              }),
          }),
        ],
        { concurrency: "unbounded", discard: true },
      ).pipe(Effect.andThen(Effect.never), Effect.ensuring(Effect.sync(tracker.stop)));
    }, Effect.scoped),
  });
});

export const layer = Layer.effect(ThreadVisits, make);
