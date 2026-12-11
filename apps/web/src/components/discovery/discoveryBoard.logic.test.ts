import type { DiscoveryCloud, DiscoveryCompute } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  discoveryCloudRows,
  discoveryIdeasByGoal,
  discoveryIdeasInPlay,
  discoveryTileSteps,
  discoveryWaitingIdeas,
} from "./discoveryBoard.logic";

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

describe("discoveryIdeasByGoal", () => {
  it("keeps every goal, and puts ideas with no goal or a goal that is gone last", () => {
    const goal = (id: string) => ({ id, name: id, goal: id, rules: [], leadThreadId: null });
    const idea = (id: string, goalId?: string) =>
      ({ id, ...(goalId === undefined ? {} : { goalId }) }) as never;
    const groups = discoveryIdeasByGoal({
      goals: [goal("math"), goal("patents")],
      ideas: [idea("a", "patents"), idea("b"), idea("c", "gone")],
    });
    expect(groups.map((group) => [group.goal?.id, group.ideas.map((entry) => entry.id)])).toEqual([
      ["math", []],
      ["patents", ["a"]],
      [undefined, ["b", "c"]],
    ]);
  });
});

describe("discoveryWaitingIdeas", () => {
  it("lists ideas that wait on the owner with no question to answer", () => {
    const idea = (id: string, status: string) => ({ id, status }) as never;
    const waiting = discoveryWaitingIdeas({
      ideas: [
        idea("asked", "waiting_on_you"),
        idea("silent", "waiting_on_you"),
        idea("busy", "slow"),
      ],
      decisions: [{ ideaId: "asked" } as never],
    });
    expect(waiting.map((entry) => entry.id)).toEqual(["silent"]);
  });
});

describe("discoveryIdeasInPlay", () => {
  const idea = (id: string, status = "slow") => ({ id, status }) as never;
  const ideas = [idea("parked"), idea("second"), idea("first"), idea("won", "win")];

  it("shows the ideas the plan names in its order, a win, and sets the rest aside", () => {
    const view = discoveryIdeasInPlay(
      {
        plan: {
          standing: "",
          at: "2026-01-01T00:00:00.000Z",
          next: [{ text: "a", ideaId: "first" }, { text: "b" }, { text: "c", ideaId: "second" }],
        } as never,
      },
      ideas,
    );
    expect(view.pursued.map((entry) => entry.id)).toEqual(["first", "second", "won"]);
    expect(view.setAside.map((entry) => entry.id)).toEqual(["parked"]);
  });

  it("sets nothing aside when no plan says what is being pursued", () => {
    expect(discoveryIdeasInPlay({}, ideas).setAside).toEqual([]);
    const stale = { plan: { standing: "", at: "", next: [{ text: "a", ideaId: "gone" }] } };
    expect(discoveryIdeasInPlay(stale as never, ideas).pursued).toHaveLength(4);
  });
});

describe("discoveryTileSteps", () => {
  it("counts what is done and names only the next few steps", () => {
    const step = (name: string, state: string) => ({ name, state }) as never;
    const steps = [
      step("a", "done"),
      step("b", "done"),
      step("c", "current"),
      ...["d", "e", "f", "g"].map((name) => step(name, "upcoming")),
    ];
    const view = discoveryTileSteps({ steps, rewrite: ["no_steps_ahead"] }, steps[2]!);
    expect(view).toMatchObject({ done: 2, more: 1, unlisted: true });
    expect(view.ahead.map((entry) => entry.name)).toEqual(["d", "e", "f"]);
  });
});
