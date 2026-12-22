import { type DiscoveryIdea, type DiscoveryRunning, WS_METHODS } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export function createDiscoveryEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    boards: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:discovery:boards",
      tag: WS_METHODS.discoverySubscribeBoards,
    }),
    board: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:discovery:board",
      tag: WS_METHODS.discoverySubscribeBoard,
    }),
    running: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:discovery:running",
      tag: WS_METHODS.discoverySubscribeRunning,
    }),
    idea: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:discovery:idea",
      tag: WS_METHODS.discoverySubscribeIdea,
    }),
    archive: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:discovery:archive",
      tag: WS_METHODS.discoveryArchive,
      staleTimeMs: 0,
    }),
    machine: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:discovery:machine",
      tag: WS_METHODS.discoveryMachine,
      staleTimeMs: 60_000,
    }),
    cloud: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:discovery:cloud",
      tag: WS_METHODS.discoveryCloud,
      staleTimeMs: 60_000,
      refreshIntervalMs: 60_000,
    }),
    setBoard: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:discovery:setBoard",
      tag: WS_METHODS.discoverySetBoard,
    }),
    addIdea: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:discovery:addIdea",
      tag: WS_METHODS.discoveryAddIdea,
    }),
    steer: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:discovery:steer",
      tag: WS_METHODS.discoverySteer,
    }),
    answer: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:discovery:answer",
      tag: WS_METHODS.discoveryAnswer,
    }),
  };
}

export function discoveryActivity(rows: ReadonlyArray<DiscoveryRunning>) {
  const live: DiscoveryRunning[] = [];
  const idle: DiscoveryRunning[] = [];
  const asks: DiscoveryRunning[] = [];
  const unknown: DiscoveryRunning[] = [];
  for (const row of rows) {
    if (row.unreachable) unknown.push(row);
    else if (row.asks) asks.push(row);
    else if (row.idle) idle.push(row);
    else live.push(row);
  }
  return { live, idle, asks, unknown };
}

/** Session rows already show the idea they are working on. Orphaned or queued checks stay visible. */
export function discoveryGroups(
  ideas: ReadonlyArray<DiscoveryIdea>,
  activity: ReadonlyArray<DiscoveryRunning>,
) {
  const shown = new Set(activity.map((item) => item.ideaId));
  return {
    current: ideas.filter(
      (idea) => (idea.state === "working" || idea.state === "checking") && !shown.has(idea.id),
    ),
    next: ideas.filter((idea) => idea.state === "next"),
    waiting: ideas.filter((idea) => idea.state === "waiting"),
    found: ideas.filter((idea) => idea.state === "found"),
    dead: ideas.filter((idea) => idea.state === "dead"),
    aside: ideas.filter((idea) => idea.state === "set_aside" && !idea.carried),
    carried: ideas.filter((idea) => idea.carried),
  };
}
