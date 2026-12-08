import * as Schema from "effect/Schema";

import { IsoDateTime, ProjectId, ThreadId } from "./baseSchemas.ts";

/** The authenticated route that proxies a viewer to the stream helper's `/viewer` socket. */
export const STUDIO_PLAY_ROUTE_PREFIX = "/api/studio-play";

export const StudioPlayStatus = Schema.Literals([
  "starting",
  // Another agent holds the Studio; the session takes its turn when they finish.
  "waiting",
  "live",
  "stopping",
  "failed",
]);
export type StudioPlayStatus = typeof StudioPlayStatus.Type;

export const StudioPlaySession = Schema.Struct({
  projectId: ProjectId,
  threadId: ThreadId,
  status: StudioPlayStatus,
  detail: Schema.optional(Schema.String),
  startedAt: IsoDateTime,
});
export type StudioPlaySession = typeof StudioPlaySession.Type;

export const StudioPlayState = Schema.Struct({
  helperAvailable: Schema.Boolean,
  session: Schema.NullOr(StudioPlaySession),
});
export type StudioPlayState = typeof StudioPlayState.Type;

export const StudioPlayUnavailableReason = Schema.Literals([
  "unsupported_platform",
  "project_not_found",
  "not_roblox_repo",
  "rbx_studio_missing",
  "helper_missing",
]);
export type StudioPlayUnavailableReason = typeof StudioPlayUnavailableReason.Type;

export const StudioPlayAvailabilityInput = Schema.Struct({ projectId: ProjectId });
export type StudioPlayAvailabilityInput = typeof StudioPlayAvailabilityInput.Type;

export const StudioPlayAvailability = Schema.Struct({
  available: Schema.Boolean,
  reason: Schema.optional(StudioPlayUnavailableReason),
});
export type StudioPlayAvailability = typeof StudioPlayAvailability.Type;

const ScreenPoints = Schema.Finite.check(Schema.isGreaterThan(0));

export const StudioPlayStartInput = Schema.Struct({
  projectId: ProjectId,
  threadId: ThreadId,
  /** The viewer's screen in points; the Device Simulator preset nearest its aspect ratio is used. */
  screen: Schema.Struct({ width: ScreenPoints, height: ScreenPoints }),
});
export type StudioPlayStartInput = typeof StudioPlayStartInput.Type;

export const StudioPlayStopInput = Schema.Struct({});
export type StudioPlayStopInput = typeof StudioPlayStopInput.Type;

export class StudioPlayUnavailableError extends Schema.TaggedError<StudioPlayUnavailableError>()(
  "StudioPlayUnavailableError",
  { reason: StudioPlayUnavailableReason },
) {
  override get message(): string {
    return {
      unsupported_platform: "Studio Play needs a T3 server running on macOS.",
      project_not_found: "The project was not found.",
      not_roblox_repo: "This project is not a Roblox game repo (it has no default.project.json).",
      rbx_studio_missing: "rbx-studio is not on the T3 server's PATH.",
      helper_missing: "The Studio stream helper is not installed with this T3 server.",
    }[this.reason];
  }
}

export class StudioPlayBusyError extends Schema.TaggedError<StudioPlayBusyError>()(
  "StudioPlayBusyError",
  { projectId: ProjectId },
) {
  override get message(): string {
    return "Studio Play is already running for another project. Stop it first.";
  }
}

export const StudioPlayError = Schema.Union([StudioPlayUnavailableError, StudioPlayBusyError]);
export type StudioPlayError = typeof StudioPlayError.Type;
