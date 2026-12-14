import {
  type DiscoveryEndedCounts,
  type DiscoveryIdea,
  type DiscoveryNavigation,
  type ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import { threadRuntimeIsActive, type EnvironmentThreadShell } from "./models.ts";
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
      refreshIntervalMs: 60_000,
      isFinal: (boards) => boards.projectIds.length === 0 || boards.highlights === undefined,
    }),
    board: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:discovery:board",
      tag: WS_METHODS.discoverySubscribeBoard,
    }),
    missions: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:discovery:missions",
      tag: WS_METHODS.discoveryMissions,
      staleTimeMs: 0,
    }),
    directory: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:discovery:directory",
      tag: WS_METHODS.discoveryDirectory,
      staleTimeMs: 0,
      refreshIntervalMs: 60_000,
    }),
    linked: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:discovery:linked",
      tag: WS_METHODS.discoveryDirectory,
      staleTimeMs: 0,
      refreshIntervalMs: 15_000,
      isFinal: (data) => data.linked === undefined,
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

export function discoveryOwnState(
  thread: Pick<
    EnvironmentThreadShell,
    "runtime" | "latestRun" | "settledAt" | "connectionPhase" | "blockedOnThreadWait"
  >,
) {
  if (thread.connectionPhase && thread.connectionPhase !== "connected") return "unknown";
  if (thread.blockedOnThreadWait) return "idle";
  if (threadRuntimeIsActive(thread.runtime)) return "running";
  return thread.latestRun?.completedAt || thread.settledAt ? "finished" : "idle";
}

/** Membership changes presentation only. Forked conversations stay separate unless they are side chats. */
export function discoveryMembers(
  roots: DiscoveryNavigation["roots"],
  threads: ReadonlyArray<Pick<EnvironmentThreadShell, "id" | "lineage" | "nestedUnder">>,
  override: (id: ThreadId) => boolean | undefined,
) {
  const members = new Set(roots);
  const children = new Map<ThreadId, ThreadId[]>();
  for (const thread of threads) {
    if (override(thread.id) === true) members.add(thread.id);
    const parent =
      thread.lineage.relationshipToParent === "subagent" || thread.lineage.sideChat
        ? thread.lineage.parentThreadId
        : thread.nestedUnder;
    if (!parent) continue;
    const list = children.get(parent) ?? [];
    list.push(thread.id);
    children.set(parent, list);
  }
  for (const id of members) for (const child of children.get(id) ?? []) members.add(child);
  // Moving a conversation to Recents leaves its workers in the project directory.
  for (const id of members) if (override(id) === false) members.delete(id);
  return members;
}

/** A side chat can be the only reachable copy of a request when its parent isn't loaded. */
export function discoveryRequestRoots<
  T extends Pick<
    EnvironmentThreadShell,
    "id" | "lineage" | "hasPendingApprovals" | "hasPendingUserInput" | "pendingSubagentRequest"
  >,
>(threads: ReadonlyArray<T>): T[] {
  const pending = threads.filter(
    (thread) =>
      thread.lineage.relationshipToParent !== "subagent" &&
      (thread.hasPendingApprovals ||
        thread.hasPendingUserInput ||
        thread.pendingSubagentRequest != null),
  );
  const rolledUp = new Set(
    pending.filter((thread) => thread.pendingSubagentRequest != null).map((thread) => thread.id),
  );
  return pending.filter(
    ({ lineage }) =>
      !lineage.sideChat || !lineage.parentThreadId || !rolledUp.has(lineage.parentThreadId),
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
