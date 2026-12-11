import type { DiscoveryCloud, DiscoveryCompute } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { discoveryCloudRows } from "./discoveryBoard.logic";

const record = (
  id: string,
  machineIds: ReadonlyArray<string>,
  more: Partial<DiscoveryCompute> = {},
): DiscoveryCompute => ({
  id,
  name: id,
  where: "AWS",
  machineIds,
  startedAt: "2026-01-01T00:00:00.000Z",
  ...more,
});
const machine = (id: string) => ({
  id,
  type: "c8g.48xlarge",
  spot: true,
  launchedAt: "2026-01-01T00:00:00.000Z",
});
const now = Date.parse("2026-01-01T02:00:00.000Z");

describe("discoveryCloudRows", () => {
  it("shows where the record and the cloud account disagree", () => {
    const cloud: DiscoveryCloud = {
      available: true,
      machines: [machine("i-kept"), machine("i-left-on"), machine("i-nobody")],
    };
    const view = discoveryCloudRows(
      [
        record("kept", ["i-kept"], { costPerHour: 2, shutsDownAt: "2026-01-01T01:30:00.000Z" }),
        record("gone", ["i-gone"]),
        record("left-on", ["i-left-on"], { stoppedAt: "2026-01-01T01:00:00.000Z", costPerHour: 2 }),
      ],
      cloud,
      now,
    );

    const [kept, gone] = view.running;
    expect(kept).toMatchObject({ listed: 1, spend: 4, shutsDownInMs: -30 * 60_000 });
    expect(gone).toMatchObject({ listed: 0, spend: null, shutsDownInMs: null });
    // Recorded as stopped an hour in, and still running in the account.
    expect(view.stopped[0]).toMatchObject({ listed: 1, spend: 2 });
    expect(view.unrecorded.map((entry) => entry.id)).toEqual(["i-nobody"]);
    expect(view.ratePerHour).toBe(2);
  });

  it("claims nothing about the account when it could not be read", () => {
    const view = discoveryCloudRows(
      [record("kept", ["i-kept"])],
      { available: false, machines: [] },
      now,
    );
    expect(view.running[0]?.listed).toBeNull();
    expect(view.unrecorded).toEqual([]);
  });
});
