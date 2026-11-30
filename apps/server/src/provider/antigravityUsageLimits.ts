import type { AntigravitySettings, ServerProviderUsageWindow } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  makeUnavailableUsageLimits,
  makeUsageLimits,
} from "@t3tools/provider-core/server/usageLimits";

/**
 * Limits come from the CLI's own `agy -p /quota --output-format json`, so the CLI makes its usual
 * quota request and T3 never calls Google's internal APIs or reads the sign-in itself.
 */
export const ANTIGRAVITY_QUOTA_ARGS = ["-p", "/quota", "--output-format", "json"] as const;

const WINDOWS = new Map([
  ["5h", { kind: "session", label: "5-hour", mins: 5 * 60 }],
  ["weekly", { kind: "weekly", label: "Weekly", mins: 7 * 24 * 60 }],
] as const);
const Bucket = Schema.Struct({
  id: Schema.NonEmptyString,
  name: Schema.optional(Schema.String),
  window: Schema.optional(Schema.String),
  remaining_fraction: Schema.optional(Schema.Number),
  reset_time: Schema.optional(Schema.String),
});
const QuotaResult = Schema.Struct({
  status: Schema.String,
  command: Schema.optional(
    Schema.Struct({
      data: Schema.optional(
        Schema.Struct({
          groups: Schema.optional(
            Schema.Array(
              Schema.Struct({
                name: Schema.optional(Schema.String),
                buckets: Schema.optional(Schema.Array(Bucket)),
              }),
            ),
          ),
        }),
      ),
    }),
  ),
});
const decodeQuotaResult = Schema.decodeEffect(Schema.fromJsonString(QuotaResult));

// The CLI reports an untouched pool's reset as the Unix epoch.
function resetIso(value: string | undefined): string | undefined {
  const parsed = value ? DateTime.make(value) : Option.none();
  return Option.isSome(parsed) && DateTime.toEpochMillis(parsed.value) > 0
    ? DateTime.formatIso(parsed.value)
    : undefined;
}

function family(bucketId: string, group: string | undefined): string {
  // Argon and Carbon are metered separately from the default Gemini buckets.
  if (bucketId.startsWith("gemini-argon-")) return group?.trim() || "Gemini Argon";
  if (bucketId.startsWith("gemini-carbon-")) return group?.trim() || "Gemini Carbon";
  if (bucketId.startsWith("gemini-")) return "Gemini";
  if (bucketId.startsWith("3p-")) return "Claude & GPT (shared)";
  return group?.trim() || bucketId;
}

/** Usage windows from the JSON that `agy -p /quota --output-format json` prints. */
const antigravityQuotaWindows = (stdout: string) =>
  decodeQuotaResult(stdout).pipe(
    Effect.map((result) => {
      if (result.status !== "SUCCESS") return [];
      const windows = new Map<string, ServerProviderUsageWindow>();
      for (const group of result.command?.data?.groups ?? []) {
        for (const bucket of group.buckets ?? []) {
          const fraction = bucket.remaining_fraction;
          if (fraction === undefined || !Number.isFinite(fraction)) continue;
          const window = WINDOWS.get((bucket.window ?? "") as "5h" | "weekly");
          const resetsAt = resetIso(bucket.reset_time);
          windows.set(bucket.id, {
            id: bucket.id,
            label: `${family(bucket.id, group.name)} · ${window?.label ?? bucket.name?.trim() ?? "Quota"}`,
            kind: window?.kind ?? "other",
            usedPercent: (1 - Math.max(0, Math.min(1, fraction))) * 100,
            ...(resetsAt ? { resetsAt } : {}),
            ...(window ? { windowDurationMins: window.mins } : {}),
          });
        }
      }
      return [...windows.values()];
    }),
  );

export function makeAntigravityUsageProbe<E>(input: {
  readonly authMethod: AntigravitySettings["authMethod"];
  /** Runs the managed CLI with the instance's profile and `ANTIGRAVITY_QUOTA_ARGS`. */
  readonly runQuota: Effect.Effect<{ readonly exitCode: number; readonly stdout: string }, E>;
}) {
  const unavailable = (message: string) =>
    DateTime.now.pipe(
      Effect.map((now) =>
        makeUnavailableUsageLimits({
          checkedAt: DateTime.formatIso(now),
          reason: "probeFailed",
          message,
        }),
      ),
    );
  return Effect.gen(function* () {
    const checkedAt = DateTime.formatIso(yield* DateTime.now);
    // API keys and Agent Platform bill usage; only Google sign-ins have plan quota.
    if (input.authMethod !== "oauth-personal" && input.authMethod !== "oauth-business") {
      return makeUnavailableUsageLimits({ checkedAt, reason: "unsupported" });
    }
    const { exitCode, stdout } = yield* input.runQuota;
    const windows = yield* antigravityQuotaWindows(stdout).pipe(Effect.orElseSucceed(() => []));
    if (windows.length === 0) {
      return yield* unavailable(
        exitCode === 0
          ? "Antigravity did not return usable quota information."
          : "Antigravity could not read its limits. Check that it is signed in, then refresh.",
      );
    }
    return makeUsageLimits({ checkedAt, windows });
  }).pipe(
    // Each CLI launch unpacks its runtime first, so allow more than a network read would need.
    Effect.timeout("60 seconds"),
    Effect.catch(() =>
      unavailable("Could not read Antigravity limits. Refresh provider status to retry."),
    ),
  );
}
