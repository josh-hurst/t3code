import {
  STUDIO_PLAY_ROUTE_PREFIX,
  type ProjectId,
  type StudioPlayState,
  type StudioPlayUnavailableReason,
  WS_METHODS,
} from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";
import { mFallback, msg, type M } from "gt-i18n";

import type { PreparedConnection } from "../connection/model.ts";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import { resolveDeviceHubAccess } from "./deviceHubAccess.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export function createStudioPlayEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  // Start and stop share one lane per environment, so a stop never overtakes the start before it.
  const scheduler = createAtomCommandScheduler();
  const concurrency = {
    mode: "serial" as const,
    key: ({ environmentId }: { environmentId: string }) => environmentId,
  };
  return {
    state: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:studio-play:state",
      tag: WS_METHODS.studioPlayState,
    }),
    availability: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:studio-play:availability",
      tag: WS_METHODS.studioPlayAvailability,
      staleTimeMs: 0,
    }),
    start: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:studio-play:start",
      tag: WS_METHODS.studioPlayStart,
      scheduler,
      concurrency,
    }),
    stop: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:studio-play:stop",
      tag: WS_METHODS.studioPlayStop,
      scheduler,
      concurrency,
    }),
  };
}

/** Access to the stream socket, `${access.wsBase}/ws`. Each connection needs a fresh ticket. */
export const resolveStudioPlayAccess = (prepared: PreparedConnection) =>
  resolveDeviceHubAccess({ prepared, hubBasePath: STUDIO_PLAY_ROUTE_PREFIX });

export type StudioPlayPhase =
  /** No playtest for this project; one can start. */
  | { readonly kind: "idle" }
  /** Another project's playtest holds the Studio. */
  | { readonly kind: "busy" }
  | { readonly kind: "starting" | "waiting" | "live" | "stopping" }
  | { readonly kind: "failed"; readonly detail: string | undefined };

/** What a viewer of `projectId` shows for the environment's Studio Play state. */
export function studioPlayPhase(
  state: StudioPlayState | null,
  projectId: ProjectId,
): StudioPlayPhase {
  const session = state?.session ?? null;
  if (session === null) return { kind: "idle" };
  if (session.projectId !== projectId) {
    // The server replaces a failed or stopping session when another project starts.
    return session.status === "failed" || session.status === "stopping"
      ? { kind: "idle" }
      : { kind: "busy" };
  }
  return session.status === "failed"
    ? { kind: "failed", detail: session.detail }
    : { kind: session.status };
}

/** This viewer's `studioPlay.start` call, which the server's state may not show yet. */
export type StudioPlayRequest =
  | { readonly kind: "none" }
  | { readonly kind: "sending" }
  | { readonly kind: "sent"; readonly startedAt: string }
  | { readonly kind: "failed"; readonly message: string };

export type StudioPlayView = StudioPlayPhase | { readonly kind: "error"; readonly message: string };

/** The start request until the state includes the session it returned, then that session. */
export function studioPlayView(
  request: StudioPlayRequest,
  state: StudioPlayState | null,
  projectId: ProjectId,
): StudioPlayView {
  if (request.kind === "failed") return { kind: "error", message: request.message };
  if (
    request.kind === "sending" ||
    (request.kind === "sent" && !studioPlayRequestSettled(request, state))
  ) {
    return { kind: "starting" };
  }
  return studioPlayPhase(state, projectId);
}

/** Whether the state has caught up with a sent request, which can then be forgotten. */
export function studioPlayRequestSettled(
  request: StudioPlayRequest,
  state: StudioPlayState | null,
): boolean {
  return request.kind === "sent" && state?.session?.startedAt === request.startedAt;
}

const UNAVAILABLE_MESSAGES = {
  unsupported_platform: msg("Studio Play needs T3 Code running on a Mac."),
  project_not_found: msg("This project was not found."),
  not_roblox_repo: msg("This project is not a Roblox game."),
  rbx_studio_missing: msg("rbx-studio is not installed on the Mac running T3 Code."),
  helper_missing: msg("The Studio stream helper is not installed with T3 Code on this Mac."),
} satisfies Record<StudioPlayUnavailableReason, string>;

/** Why `studioPlay.start` failed, in words for the person who pressed Start. */
export function studioPlayStartFailureMessage(error: unknown, resolve: M = mFallback): string {
  const tagged = typeof error === "object" && error !== null ? (error as { _tag?: unknown }) : {};
  if (tagged._tag === "StudioPlayBusyError") {
    return resolve(msg("Another project's playtest is running. Stop it first."));
  }
  if (tagged._tag === "StudioPlayUnavailableError") {
    const reason = (error as { reason: StudioPlayUnavailableReason }).reason;
    return resolve(UNAVAILABLE_MESSAGES[reason]);
  }
  return error instanceof Error && error.message.trim().length > 0
    ? error.message
    : resolve(msg("Could not start the playtest."));
}

/** The viewer's size for `studioPlay.start`: the game is landscape, so the longest side is the width. */
export function studioPlayScreen(width: number, height: number) {
  const longest = Math.max(width, height, 1);
  return { width: longest, height: Math.max(Math.min(width, height), 1) };
}
