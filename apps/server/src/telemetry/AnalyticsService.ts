// Product analytics and error reporting are disabled in this fork.
import { resolveTelemetryStatus } from "@t3tools/shared/otelEnvironment";
import type {
  ServerSetTelemetryTierInput,
  ServerSettingsError,
  ServerTelemetryStatus,
  TelemetryLockedError,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { constant } from "effect/Function";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import type { TelemetryOwner } from "./Identify.ts";

export interface AnalyticsErrorReport {
  readonly runtime: "server" | "web" | "desktop";
  readonly source: string;
  readonly errorTag: string;
  readonly appFrames?: ReadonlyArray<string> | undefined;
  readonly provider?: string | undefined;
  readonly rawModel?: string | undefined;
}

export class AnalyticsService extends Context.Service<
  AnalyticsService,
  {
    /** Always off. */
    readonly status: Effect.Effect<ServerTelemetryStatus>;
    readonly statusChanges: Stream.Stream<ServerTelemetryStatus>;

    /** Whether the event was queued to send; always false with telemetry disabled. */
    readonly record: (
      event: string,
      properties?: Readonly<Record<string, unknown>>,
    ) => Effect.Effect<boolean>;

    /** Whether the report was queued to send; always false with telemetry disabled. */
    readonly recordError: (report: AnalyticsErrorReport) => Effect.Effect<boolean>;

    /** Saves and sends nothing, and answers off. */
    readonly setTier: (
      input: ServerSetTelemetryTierInput,
    ) => Effect.Effect<ServerTelemetryStatus, TelemetryLockedError | ServerSettingsError>;

    readonly flush: Effect.Effect<void>;

    /** No-op with telemetry disabled. */
    readonly recordOwners: (
      owners: ReadonlyArray<TelemetryOwner>,
      observedBy: "server" | "client",
    ) => Effect.Effect<void>;

    /** No-op with telemetry disabled. */
    readonly watchOwners: (
      owners: ReadonlyArray<TelemetryOwner>,
      observedBy: "server" | "client",
    ) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("t3/telemetry/AnalyticsService") {}

const status = Effect.sync(resolveTelemetryStatus);

export const layer = Layer.succeed(AnalyticsService, {
  status,
  statusChanges: Stream.fromEffect(status),
  record: constant(Effect.succeed(false)),
  recordError: constant(Effect.succeed(false)),
  setTier: constant(status),
  flush: Effect.void,
  recordOwners: constant(Effect.void),
  watchOwners: constant(Effect.void),
});
