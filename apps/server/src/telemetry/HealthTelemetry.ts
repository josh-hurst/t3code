// Health events (crashes, update results, slow operations) are disabled in this fork.
import type { ServerSelfUpdateOutcome } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { constant } from "effect/Function";
import * as Layer from "effect/Layer";

export class HealthTelemetry extends Context.Service<
  HealthTelemetry,
  {
    /** No-op with telemetry disabled. */
    readonly updateSettled: (outcome: ServerSelfUpdateOutcome) => Effect.Effect<void>;
  }
>()("t3/telemetry/HealthTelemetry") {}

export const layer = Layer.succeed(HealthTelemetry, { updateSettled: constant(Effect.void) });
