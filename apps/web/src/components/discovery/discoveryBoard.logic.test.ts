import {
  discoveryAgentsByMachine,
  discoveryGroups,
  discoveryMood,
  discoveryShortfall,
  ideaHeat,
} from "@t3tools/client-runtime/state/discovery";
import {
  type DiscoveryBoard,
  discoveryHeat,
  type DiscoveryIdea,
  type DiscoveryMomentum,
  type DiscoveryNews,
  type DiscoveryRunning,
  EnvironmentId,
  ProjectId,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

const at = "2026-12-01T12:00:00.000Z";

const idea = (
  id: string,
  momentum?: DiscoveryMomentum,
  level = 3,
  rest: Partial<DiscoveryIdea> = {},
): DiscoveryIdea => ({
  id,
  title: id,
  area: "Speed",
  state: "working",
  stateAt: at,
  createdAt: at,
  sessions: 1,
  models: 1,
  minutes: 70,
  size: { level, why: "" },
  ...(momentum ? { pulse: { at, momentum, say: id } } : {}),
  ...rest,
});

const board = (
  ideas: ReadonlyArray<DiscoveryIdea>,
  news: ReadonlyArray<DiscoveryNews> = [],
): DiscoveryBoard => ({
  projectId: ProjectId.make("project"),
  enabled: true,
  goal: "",
  engine: { on: true, atOnce: 2, researchers: [] },
  ideas,
  needs: [],
  news,
});

const moment = (
  id: string,
  time: string,
  momentum: DiscoveryMomentum,
  level: number,
): DiscoveryNews => ({
  id,
  at: time,
  kind: "update",
  ideaId: id,
  title: id,
  say: id,
  momentum,
  level,
  heat: discoveryHeat(momentum, level, false),
});

it("ranks slight progress on a giant above good progress on something small", () => {
  const ideas = [
    idea("sum", "slight", 1),
    idea("small", "steady", 2),
    idea("fresh"),
    idea("giant", "slight", 8),
    idea("queued", undefined, 3, { state: "next", sessions: 0 }),
  ];
  const { underWay, next } = discoveryGroups(ideas);
  expect(underWay.map(({ id }) => id)).toEqual(["giant", "small", "fresh", "sum"]);
  expect(next.map(({ id }) => id)).toEqual(["queued"]);
  expect(discoveryMood(board(ideas), 0)).toMatchObject({ hot: 1, moving: 2, stuck: 0 });
});

it("keeps the top for a result someone else has checked", () => {
  const heat = (extra: Partial<DiscoveryIdea>) =>
    ideaHeat(idea("giant", "breakthrough", 8, { state: "checking", ...extra }));
  expect(heat({ checks: { passed: 0, needed: 2 } })).toBe(4);
  expect(heat({ checks: { passed: 1, needed: 2 } })).toBe(5);
});

it("leads with the best moment since the owner last looked, then with the best of the last day", () => {
  const news = [
    moment("latest", "2026-12-03T12:00:00.000Z", "steady", 3),
    moment("missed", "2026-12-02T18:00:00.000Z", "breakthrough", 5),
    moment("old", "2026-12-01T06:00:00.000Z", "breakthrough", 8),
  ];
  const headline = (seen: string) => discoveryMood(board([], news), Date.parse(seen)).headline?.id;
  expect(headline("2026-12-02T00:00:00.000Z")).toBe("missed");
  expect(headline("2026-12-02T20:00:00.000Z")).toBe("latest");
  expect(headline("2026-12-03T12:00:00.000Z")).toBe("missed");
});

const row: DiscoveryRunning = {
  id: "one",
  kind: "work",
  ideaId: "giant",
  title: "One",
  startedAt: at,
};

it("lists an agent under the machine it runs on and does not count one that stands still", () => {
  const desktop = EnvironmentId.make("desktop");
  const branches = discoveryAgentsByMachine(
    [
      {
        ...row,
        helpers: [
          { id: "a", title: "A" },
          { id: "b", parentId: "a", title: "B" },
          { id: "orphan", parentId: "ended", title: "Orphan" },
          { id: "away", title: "Away", environmentId: desktop },
        ],
      },
      { ...row, id: "waits", idle: true },
    ],
    [
      {
        environmentId: desktop,
        cpuCount: 8,
        cpuUsedPercent: 10,
        memoryAvailableGb: 8,
        memoryTotalGb: 16,
      },
    ],
  );
  expect(branches.map(({ key, count, load }) => [key, count, load?.cpuCount])).toEqual([
    [undefined, 4, undefined],
    [desktop, 1, 8],
  ]);
  expect(
    branches[0]?.agents[0]?.helpers.map(({ helper, helpers }) => [helper.id, helpers.length]),
  ).toEqual([
    ["a", 1],
    ["orphan", 0],
  ]);
});

it("asks for more places only when the board has too few for the effort an idea gets", () => {
  const giant = idea("giant", "major", 8, { attention: "all_in" });
  expect(discoveryShortfall(giant, board([giant]), [row])).toBe(2);
  expect(discoveryShortfall({ ...giant, attention: "more" }, board([giant]), [row])).toBe(0);
  const claimed = { ...giant, checks: { passed: 0, needed: 2 } };
  expect(discoveryShortfall(claimed, board([claimed]), [row])).toBe(0);
});
