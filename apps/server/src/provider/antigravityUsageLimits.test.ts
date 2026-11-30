import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { makeAntigravityUsageProbe } from "./antigravityUsageLimits.ts";

// Trimmed from agy 1.5.20's `-p /quota --output-format json`.
const QUOTA_JSON = JSON.stringify({
  conversation_id: "",
  status: "SUCCESS",
  num_turns: 0,
  command: {
    name: "usage",
    data: {
      groups: [
        {
          name: "Gemini Models",
          buckets: [
            {
              id: "gemini-weekly",
              name: "Weekly Limit Remaining",
              window: "weekly",
              remaining_fraction: 0.75,
              reset_time: "2026-12-07T00:35:15Z",
            },
            {
              id: "gemini-5h",
              name: "Five Hour Limit Remaining",
              window: "5h",
              remaining_fraction: 0.5,
              reset_time: "2026-11-30T05:35:15Z",
            },
          ],
        },
        {
          name: "Claude and GPT models",
          buckets: [
            {
              id: "3p-5h",
              name: "Five Hour Limit Remaining",
              window: "5h",
              remaining_fraction: 1,
              reset_time: "1970-01-01T00:00:00Z",
            },
          ],
        },
      ],
    },
  },
});

const probe = (run: { exitCode: number; stdout: string }) =>
  makeAntigravityUsageProbe({ authMethod: "oauth-personal", runQuota: Effect.succeed(run) });

describe("makeAntigravityUsageProbe", () => {
  it.effect("reads the CLI's quota groups as windows", () =>
    Effect.gen(function* () {
      const limits = yield* probe({ exitCode: 0, stdout: QUOTA_JSON });
      expect(limits.unavailable).toBeUndefined();
      expect(limits.windows).toHaveLength(3);
      expect(limits.windows).toEqual(
        expect.arrayContaining([
          {
            id: "gemini-weekly",
            label: "Gemini · Weekly",
            kind: "weekly",
            usedPercent: 25,
            resetsAt: "2026-12-07T00:35:15.000Z",
            windowDurationMins: 7 * 24 * 60,
          },
          {
            id: "gemini-5h",
            label: "Gemini · 5-hour",
            kind: "session",
            usedPercent: 50,
            resetsAt: "2026-11-30T05:35:15.000Z",
            windowDurationMins: 5 * 60,
          },
          // An untouched pool reports the Unix epoch, which is no reset.
          {
            id: "3p-5h",
            label: "Claude & GPT (shared) · 5-hour",
            kind: "session",
            usedPercent: 0,
            windowDurationMins: 5 * 60,
          },
        ]),
      );
    }),
  );

  it.effect.each([
    [
      "a signed-out CLI",
      { exitCode: 1, stdout: '{"status":"ERROR"}' },
      "Check that it is signed in",
    ],
    ["output that is not JSON", { exitCode: 0, stdout: "Usage of agy:" }, "usable quota"],
  ] as const)("reports %s as unavailable", ([, run, message]) =>
    Effect.gen(function* () {
      const limits = yield* probe(run);
      expect(limits.windows).toEqual([]);
      expect(limits.unavailable?.reason).toBe("probeFailed");
      expect(limits.unavailable?.message).toContain(message);
    }),
  );

  it.effect("never runs the CLI for billed sign-in methods", () =>
    Effect.gen(function* () {
      const limits = yield* makeAntigravityUsageProbe({
        authMethod: "gemini-api-key",
        runQuota: Effect.die("must not run"),
      });
      expect(limits.unavailable?.reason).toBe("unsupported");
    }),
  );

  it.effect("turns a failed launch into a retryable notice", () =>
    Effect.gen(function* () {
      const limits = yield* makeAntigravityUsageProbe({
        authMethod: "oauth-personal",
        runQuota: Effect.fail("spawn failed"),
      });
      expect(limits.unavailable?.reason).toBe("probeFailed");
      expect(limits.unavailable?.message).toContain("Refresh provider status");
    }),
  );
});
