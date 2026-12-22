import { discoveryActivity, discoveryGroups } from "@t3tools/client-runtime/state/discovery";
import type { DiscoveryIdea, DiscoveryRunning } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

it("keeps stalled or unconfirmed work out of the running count without losing queued checks", () => {
  const startedAt = "2026-12-01T12:00:00.000Z";
  const row = { title: "Exports", kind: "check", startedAt, ideaId: "exports" } as const;
  const rows: DiscoveryRunning[] = [
    { ...row, id: "reader" },
    { ...row, id: "search", kind: "prior", unreachable: true },
    { ...row, id: "task", kind: "task", idle: true },
    { ...row, id: "ask", kind: "chat", asks: true, idle: true },
  ];
  const groups = discoveryActivity(rows);
  expect(Object.values(groups).map((items) => items.map((item) => item.id))).toEqual([
    ["reader"],
    ["task"],
    ["ask"],
    ["search"],
  ]);
  const idea: DiscoveryIdea = {
    id: "exports",
    title: "Exports",
    area: "Speed",
    state: "checking",
    stateAt: startedAt,
    createdAt: startedAt,
    sessions: 3,
    models: 2,
    minutes: 70,
  };
  const queued = { ...idea, id: "imports" };
  expect(discoveryGroups([idea, queued], rows).current).toEqual([queued]);
});
