// Telemetry identity and owner harvesting are disabled in this fork.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const TelemetryOwnerSource = Schema.Literals(["connect", "device"]);
export type TelemetryOwnerSource = typeof TelemetryOwnerSource.Type;

export interface TelemetryOwner {
  readonly source: TelemetryOwnerSource;
  readonly ownerId: string;
}

/** Disabled in this fork: never reads provider auth files or creates `anonymous-id`. */
export const getTelemetryIdentity = Effect.succeed<{
  readonly distinctId: string | null;
  readonly installId: string | null;
}>({ distinctId: null, installId: null });

/** Disabled in this fork: never reads provider auth files or linked Connect secrets. */
export const getServerOwners = Effect.succeed<ReadonlyArray<TelemetryOwner>>([]);
