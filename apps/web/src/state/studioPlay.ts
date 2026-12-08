import { useAtomValue } from "@effect/atom-react";
import type { DeviceHubAccess } from "@t3tools/client-runtime/device/hub-access";
import {
  createStudioPlayEnvironmentAtoms,
  resolveStudioPlayAccess,
} from "@t3tools/client-runtime/state/studioPlay";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { randomUUID } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentSession } from "./session";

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
      .pipe(Atom.withLabel(`studio-play-access:${environmentId}`)),
  ),
);

export function useStudioPlayAccess(
  environmentId: EnvironmentId,
  viewer: string,
): DeviceHubAccess | null {
  const result = useAtomValue(studioPlayAccessAtom(environmentId)(viewer));
  return AsyncResult.isSuccess(result) ? result.value : null;
}

/** A fresh access for a reconnect; rejects when no ticket arrives. */
export function renewStudioPlayAccess(environmentId: EnvironmentId): Promise<DeviceHubAccess> {
  return Effect.runPromise(
    AtomRegistry.getResult(appAtomRegistry, studioPlayAccessAtom(environmentId)(randomUUID()), {
      suspendOnWaiting: true,
    }).pipe(Effect.timeout("10 seconds")),
  );
}

const NO_AVAILABILITY_ATOM = Atom.make(false).pipe(Atom.withLabel("studio-play-available:none"));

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
  ).pipe(Atom.withLabel(`studio-play-available:${environmentId}`));
});

/** Whether this client may play the project in Roblox Studio on its environment's Mac. */
export function useStudioPlayAvailable(
  environmentId: EnvironmentId | null,
  projectId: ProjectId | null,
): boolean {
  const canOperate = useAtomValue(
    studioPlayEnvironment.start.permissionAtom(environmentId ?? ("" as EnvironmentId)),
  );
  return useAtomValue(
    canOperate && environmentId !== null && projectId !== null
      ? studioPlayAvailableAtom(JSON.stringify([environmentId, projectId]))
      : NO_AVAILABILITY_ATOM,
  );
}

const startListeners = new Map<string, () => void>();
const pendingStarts = new Set<string>();

/** Asks the thread's Studio Play panel to start; a panel not mounted yet starts when it mounts. */
export function requestStudioPlayStart(threadKey: string): void {
  const listener = startListeners.get(threadKey);
  if (listener) listener();
  else pendingStarts.add(threadKey);
}

export function subscribeStudioPlayStart(threadKey: string, listener: () => void): () => void {
  startListeners.set(threadKey, listener);
  if (pendingStarts.delete(threadKey)) listener();
  return () => {
    if (startListeners.get(threadKey) === listener) startListeners.delete(threadKey);
  };
}
