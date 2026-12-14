import { useAtomValue } from "@effect/atom-react";
import { createDiscoveryEnvironmentAtoms } from "@t3tools/client-runtime/state/discovery";
import type { DiscoveryNavigation, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";

import { connectionAtomRuntime } from "../connection/runtime";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { environmentSummaries } from "./presentation";

export const discoveryEnvironment = createDiscoveryEnvironmentAtoms(connectionAtomRuntime);

export interface DiscoveryBoardRef {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly navigation: DiscoveryNavigation | undefined;
  readonly progress: number;
  readonly win: number;
  readonly wins: ReadonlyArray<number>;
  readonly breakthrough: number;
  readonly blocked: number;
}

/** A reconnect must not briefly reinsert every research conversation in Recents. */
const discoveryBoardRefsAtom = Atom.make((get): ReadonlyArray<DiscoveryBoardRef> => {
  const previous = Option.getOrElse(get.self<ReadonlyArray<DiscoveryBoardRef>>(), () => []);
  const connected = new Set(get(environmentSummaries.connectedEnvironmentIdsAtom));
  return get(environmentSummaries.environmentIdsAtom).flatMap((environmentId) => {
    const result = connected.has(environmentId)
      ? get(discoveryEnvironment.boards({ environmentId, input: {} }))
      : undefined;
    if (!result || result._tag !== "Success") {
      return previous.filter((entry) => entry.environmentId === environmentId);
    }
    const boards = result.value;
    return boards.projectIds.map((projectId) => {
      const latest = boards.highlights?.find((item) => item.projectId === projectId);
      return {
        environmentId,
        projectId,
        navigation: boards.navigation?.find((item) => item.projectId === projectId),
        progress: latest?.progress ?? 0,
        win: latest?.win ?? 0,
        wins: latest?.wins ?? [],
        breakthrough: latest?.breakthrough ?? 0,
        blocked: latest?.blocked ?? 0,
      };
    });
  });
}).pipe(Atom.withLabel("discovery:board-refs"));

export function useDiscoveryBoardRefs(): ReadonlyArray<DiscoveryBoardRef> {
  return useAtomValue(discoveryBoardRefsAtom);
}

const ThreadPlacement = Schema.Record(Schema.String, Schema.Boolean);
export function useDiscoveryPlacement() {
  const [choices, save] = useLocalStorage("discovery:thread-placement", {}, ThreadPlacement);
  const key = (env: EnvironmentId, project: ProjectId, id: ThreadId) =>
    JSON.stringify([env, project, id]);
  return {
    hasOverrides: Object.keys(choices).length > 0,
    placement: (env: EnvironmentId, project: ProjectId, id: ThreadId): boolean | undefined =>
      choices[key(env, project, id)],
    place: (env: EnvironmentId, project: ProjectId, id: ThreadId, inside: boolean | undefined) =>
      save((old) => {
        const next = { ...old };
        const at = key(env, project, id);
        if (inside === undefined) delete next[at];
        else next[at] = inside;
        return next;
      }),
  };
}

const SeenThrough = Schema.Record(Schema.String, Schema.Number);
const boardKey = (environmentId: EnvironmentId, projectId: ProjectId) =>
  `${environmentId}\n${projectId}`;

/** Only acknowledge records actually received. A remote host's clock may differ from ours. */
export function useDiscoverySeen() {
  const [seen, setSeen] = useLocalStorage("discovery:seen-through", {}, SeenThrough);
  return {
    through: (environmentId: EnvironmentId, projectId: ProjectId) =>
      seen[boardKey(environmentId, projectId)] ?? 0,
    mark: (environmentId: EnvironmentId, projectId: ProjectId, sequence: number) => {
      const key = boardKey(environmentId, projectId);
      setSeen((current) => ({ ...current, [key]: Math.max(sequence, current[key] ?? 0) }));
    },
  };
}

/** Take the palette to the most significant unseen result across connected hosts. */
export function useDiscoveryShortcut() {
  const boards = useDiscoveryBoardRefs();
  const seen = useDiscoverySeen();
  for (const kind of ["win", "breakthrough", "blocked", "progress"] as const) {
    const board = boards.find(
      (entry) => entry[kind] > seen.through(entry.environmentId, entry.projectId),
    );
    if (board) {
      return {
        available: true,
        kind,
        search: { env: board.environmentId, project: board.projectId },
      };
    }
  }
  return { available: boards.length > 0, kind: undefined, search: {} };
}
