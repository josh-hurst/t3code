import {
  type DiscoveryEndedCounts,
  type DiscoveryIdea,
  type DiscoveryStep,
  WS_METHODS,
} from "@t3tools/contracts";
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
    boards: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:discovery:boards",
      tag: WS_METHODS.discoveryBoards,
      staleTimeMs: 0,
    }),
    board: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:discovery:board",
      tag: WS_METHODS.discoverySubscribeBoard,
    }),
    ended: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:discovery:ended",
      tag: WS_METHODS.discoveryListEnded,
      staleTimeMs: 0,
    }),
    setEnabled: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:discovery:set-enabled",
      tag: WS_METHODS.discoverySetEnabled,
    }),
    answerDecision: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:discovery:answer-decision",
      tag: WS_METHODS.discoveryAnswerDecision,
    }),
    setErrand: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:discovery:set-errand",
      tag: WS_METHODS.discoverySetErrand,
    }),
    setIdea: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:discovery:set-idea",
      tag: WS_METHODS.discoverySetIdea,
    }),
    setCompute: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:discovery:set-compute",
      tag: WS_METHODS.discoverySetCompute,
    }),
    // The server reads the cloud account at most once a minute; asking sooner returns the same.
    cloud: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:discovery:cloud",
      tag: WS_METHODS.discoveryCloud,
      staleTimeMs: 60_000,
      refreshIntervalMs: 60_000,
    }),
    tellLead: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:discovery:tell-lead",
      tag: WS_METHODS.discoveryTellLead,
    }),
  };
}

/** The step a tile opens up: the current one, or the first not done when none is marked. */
export function discoveryCurrentStep(idea: Pick<DiscoveryIdea, "steps">): DiscoveryStep | null {
  return (
    idea.steps.find((step) => step.state === "current") ??
    idea.steps.find((step) => step.state === "upcoming") ??
    null
  );
}

export function discoveryWayCounts(idea: Pick<DiscoveryIdea, "ways">) {
  const tried = idea.ways.filter((way) => way.state !== "untried").length;
  return { tried, total: idea.ways.length };
}

export function discoveryEndedTotal(counts: DiscoveryEndedCounts): number {
  return (
    counts.won + counts.killedByTest + counts.ruledOutBySource + counts.shelved + counts.untested
  );
}
