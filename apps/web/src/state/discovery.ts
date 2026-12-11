import { useAtomValue } from "@effect/atom-react";
import { createDiscoveryEnvironmentAtoms } from "@t3tools/client-runtime/state/discovery";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentSummaries } from "./presentation";

export const discoveryEnvironment = createDiscoveryEnvironmentAtoms(connectionAtomRuntime);

export interface DiscoveryBoardRef {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}

/** Every project with its board on, across the connected environments. */
const discoveryBoardRefsAtom = Atom.make((get): ReadonlyArray<DiscoveryBoardRef> =>
  get(environmentSummaries.connectedEnvironmentIdsAtom).flatMap((environmentId) =>
    AsyncResult.getOrElse(
      AsyncResult.map(get(discoveryEnvironment.boards({ environmentId, input: {} })), (boards) =>
        boards.projectIds.map((projectId) => ({ environmentId, projectId })),
      ),
      () => [],
    ),
  ),
).pipe(Atom.withLabel("discovery:board-refs"));

const hasBoards = (refs: ReadonlyArray<DiscoveryBoardRef>) => refs.length > 0;

export function useDiscoveryBoardRefs(): ReadonlyArray<DiscoveryBoardRef> {
  return useAtomValue(discoveryBoardRefsAtom);
}

/** Whether any project is in Discovery, which is when the app offers a way to the board. */
export function useDiscoveryInUse(): boolean {
  return useAtomValue(discoveryBoardRefsAtom, hasBoards);
}
