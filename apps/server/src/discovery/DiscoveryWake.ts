import type { OrchestrationV2DomainEvent, RunId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import { forkParked } from "../serverActivation.ts";
import * as DiscoveryBoard from "./DiscoveryBoard.ts";

const SEEN_MAX = 512;

/** Tells the Discovery board when a thread's run ends, so a goal keeps moving without its owner. */
export class DiscoveryWake extends Context.Service<
  DiscoveryWake,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly handle: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
  }
>()("t3/discovery/DiscoveryWake") {}

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const board = yield* DiscoveryBoard.DiscoveryBoard;
  // A run that ended before this server started was dealt with then, or is too old to act on.
  const since = yield* DateTime.now;
  // A finished run is updated again, such as with its usage; it is one stop all the same.
  const seen = new Set<RunId>();

  // Runs for every domain event, token deltas included; all but a run's end return at once.
  const handle: DiscoveryWake["Service"]["handle"] = Effect.fnUntraced(function* (event) {
    if (event.type !== "run.updated") return;
    const run = event.payload;
    if (
      run.status !== "completed" &&
      run.status !== "failed" &&
      run.status !== "cancelled" &&
      run.status !== "interrupted"
    )
      return;
    if (run.startedAt === null || run.completedAt === null) return;
    if (DateTime.isLessThan(run.completedAt, since) || seen.has(run.id)) return;
    if (seen.size >= SEEN_MAX) seen.clear();
    seen.add(run.id);
    yield* board.threadStopped({
      threadId: event.threadId,
      runId: run.id,
      outcome: run.status,
    });
  });

  const start: DiscoveryWake["Service"]["start"] = Effect.fn("DiscoveryWake.start")(function* () {
    yield* board.recoverReviews();
    yield* forkParked(
      Stream.runForEach(engine.streamDomainEvents, handle).pipe(
        Effect.catchCause((cause) => Effect.logWarning("discovery wake stream failed", { cause })),
      ),
    );
  });

  return DiscoveryWake.of({ start, handle });
});

export const layer = Layer.effect(DiscoveryWake, make);
