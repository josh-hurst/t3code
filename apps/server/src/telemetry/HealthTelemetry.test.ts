import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as HealthTelemetry from "./HealthTelemetry.ts";
import { countToolNames, toolNameKey } from "./toolNames.ts";

it.layer(NodeServices.layer)("HealthTelemetry", (it) => {
  it.effect("writes no run mark and reports nothing", () =>
    Effect.gen(function* () {
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const health = yield* HealthTelemetry.HealthTelemetry;
      yield* health.updateSettled({
        id: "update-1",
        fromVersion: "1.0.0",
        targetVersion: "1.1.0",
        status: "committed",
      });
      assert.isFalse(yield* fileSystem.exists(path.join(stateDir, "telemetry-health.json")));
    }).pipe(
      Effect.provide([
        HealthTelemetry.layer,
        ServerConfig.layerTest(process.cwd(), { prefix: "t3-health-" }),
      ]),
    ),
  );
});

describe("tool names", () => {
  it("counts a name from the closed list, and any other name as other", () => {
    assert.equal(toolNameKey("Read"), "Read");
    assert.equal(toolNameKey("mcp__t3-code__delegate_task"), "t3.delegate_task");
    assert.equal(toolNameKey("t3-code.delegate_task"), "t3.delegate_task");
    for (const custom of ["mcp__acme-internal__deploy", "acme.deploy", "Run manage_task", null]) {
      assert.equal(toolNameKey(custom), "other");
    }
    const many = Array.from({ length: 40 }, (_, index) => `tool-${index}`);
    const counts = countToolNames(["Read", "Read", ...many]);
    assert.equal(Object.keys(counts).length, 24);
    assert.deepInclude(counts, { Read: 2, other: 18 });
  });
});
