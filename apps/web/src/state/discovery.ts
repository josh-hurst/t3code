import { useAtomValue } from "@effect/atom-react";
import { createDiscoveryEnvironmentAtoms } from "@t3tools/client-runtime/state/discovery";
import type { DiscoveryNavigation, EnvironmentId, ProjectId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";

import { connectionAtomRuntime } from "../connection/runtime";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { environmentSummaries } from "./presentation";

export const discoveryEnvironment = createDiscoveryEnvironmentAtoms(connectionAtomRuntime);

export interface DiscoveryBoardRef extends DiscoveryNavigation {
  readonly environmentId: EnvironmentId;
}

/** A reconnect must not briefly reinsert every research conversation in Recents. */
export const discoveryBoardRefsAtom = Atom.make((get): ReadonlyArray<DiscoveryBoardRef> => {
  const previous = Option.getOrElse(get.self<ReadonlyArray<DiscoveryBoardRef>>(), () => []);
  const connected = new Set(get(environmentSummaries.connectedEnvironmentIdsAtom));
  return get(environmentSummaries.environmentIdsAtom).flatMap((environmentId) => {
    const result = connected.has(environmentId)
      ? get(discoveryEnvironment.boards({ environmentId, input: {} }))
      : undefined;
    if (!result || result._tag !== "Success") {
      return previous.filter((entry) => entry.environmentId === environmentId);
    }
    return result.value.boards.map((board) => ({ environmentId, ...board }));
  });
}).pipe(Atom.withLabel("discovery:board-refs"));

export function useDiscoveryBoardRefs(): ReadonlyArray<DiscoveryBoardRef> {
  return useAtomValue(discoveryBoardRefsAtom);
}

const SeenThrough = Schema.Record(Schema.String, Schema.Number);
const boardKey = (environmentId: EnvironmentId, projectId: ProjectId) =>
  `${environmentId}\n${projectId}`;

/** Only acknowledge records actually received. A remote host's clock may differ from ours. */
export function useDiscoverySeen(what: "results" | "news" = "results") {
  const [seen, setSeen] = useLocalStorage(`discovery:${what}-seen`, {}, SeenThrough);
  return {
    through: (environmentId: EnvironmentId, projectId: ProjectId) =>
      seen[boardKey(environmentId, projectId)] ?? 0,
    mark: (environmentId: EnvironmentId, projectId: ProjectId, sequence: number) => {
      const key = boardKey(environmentId, projectId);
      setSeen((current) => ({ ...current, [key]: Math.max(sequence, current[key] ?? 0) }));
    },
  };
}

export function useDiscoveryShortcut() {
  const boards = useDiscoveryBoardRefs();
  const seen = useDiscoverySeen();
  const heard = useDiscoverySeen("news");
  const target =
    boards.find((entry) => entry.needsYou > 0) ??
    boards.find(
      (entry) =>
        entry.foundAt &&
        Date.parse(entry.foundAt) > seen.through(entry.environmentId, entry.projectId),
    ) ??
    boards.find(
      (entry) =>
        entry.latest &&
        Date.parse(entry.latest.at) > heard.through(entry.environmentId, entry.projectId),
    ) ??
    boards.find((entry) => entry.on) ??
    boards[0];
  return { search: target ? { env: target.environmentId, project: target.projectId } : {} };
}
