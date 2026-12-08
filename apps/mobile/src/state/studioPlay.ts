import {
  createStudioPlayEnvironmentAtoms,
  resolveStudioPlayAccess,
} from "@t3tools/client-runtime/state/studioPlay";
import type { DeviceHubAccess } from "@t3tools/client-runtime/device/hub-access";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { uuidv4 } from "../lib/uuid";
import { appAtomRegistry } from "./atom-registry";
import { useEnvironmentQuery } from "./query";
import { environmentSession, usePreparedConnection } from "./session";

export const studioPlayEnvironment = createStudioPlayEnvironmentAtoms(connectionAtomRuntime);

// Stream tickets are single use, so each viewer and each reconnect resolves its own access.
const studioPlayAccessAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.family((_viewer: string) =>
    connectionAtomRuntime
      .atom((get) => {
        const prepared = Option.getOrNull(
          get(environmentSession.preparedConnectionValueAtom(environmentId)),
        );
        return prepared === null ? Effect.never : resolveStudioPlayAccess(prepared);
      })
      .pipe(Atom.withLabel(`mobile-studio-play-access:${environmentId}`)),
  ),
);

export function useStudioPlayAccess(environmentId: EnvironmentId, viewer: string) {
  const prepared = usePreparedConnection(environmentId);
  const query = useEnvironmentQuery(studioPlayAccessAtom(environmentId)(viewer));
  const access = query.data && query.error === null && Option.isSome(prepared) ? query.data : null;
  return { access, error: query.error, refresh: query.refresh };
}

/** A fresh access for a reconnect; rejects when no ticket arrives. */
export function renewStudioPlayAccess(environmentId: EnvironmentId): Promise<DeviceHubAccess> {
  return Effect.runPromise(
    AtomRegistry.getResult(appAtomRegistry, studioPlayAccessAtom(environmentId)(uuidv4()), {
      suspendOnWaiting: true,
    }).pipe(Effect.timeout("10 seconds")),
  );
}

const NO_AVAILABILITY_ATOM = Atom.make(false).pipe(
  Atom.withLabel("mobile-studio-play-available:none"),
);

/** Whether the thread's project can be played here by this client. */
export function useStudioPlayAvailable(
  environmentId: EnvironmentId,
  projectId: ProjectId | null,
): boolean {
  const canOperate = useAtomValue(studioPlayEnvironment.start.permissionAtom(environmentId));
  return useAtomValue(
    canOperate && projectId !== null
      ? studioPlayAvailableAtom(JSON.stringify([environmentId, projectId]))
      : NO_AVAILABILITY_ATOM,
  );
}

// A boolean, so a re-read that leaves the answer as it was re-renders nothing.
const studioPlayAvailableAtom = Atom.family((key: string) => {
  const [environmentId, projectId] = JSON.parse(key) as [EnvironmentId, ProjectId];
  return Atom.make((get) =>
    AsyncResult.getOrElse(
      AsyncResult.map(
        get(studioPlayEnvironment.availability({ environmentId, input: { projectId } })),
        (availability) => availability.available,
      ),
      () => false,
    ),
  ).pipe(Atom.withLabel(`mobile-studio-play-available:${environmentId}`));
});
