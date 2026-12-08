import {
  ProjectId,
  StudioPlayBusyError,
  StudioPlayUnavailableError,
  ThreadId,
  type StudioPlayState,
  type StudioPlayStatus,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { studioPlayPhase, studioPlayStartFailureMessage, studioPlayView } from "./studioPlay.ts";

const game = ProjectId.make("game");
const other = ProjectId.make("other");

const stateWith = (
  projectId: ProjectId,
  status: StudioPlayStatus,
  detail?: string,
): StudioPlayState => ({
  helperAvailable: true,
  session: {
    projectId,
    threadId: ThreadId.make("thread"),
    status,
    ...(detail === undefined ? {} : { detail }),
    startedAt: "2026-12-07T00:00:00.000Z",
  },
});

describe("studioPlayPhase", () => {
  it("is idle with no state or session", () => {
    expect(studioPlayPhase(null, game)).toEqual({ kind: "idle" });
    expect(studioPlayPhase({ helperAvailable: true, session: null }, game)).toEqual({
      kind: "idle",
    });
  });

  it("follows this project's session", () => {
    for (const status of ["starting", "waiting", "live", "stopping"] as const) {
      expect(studioPlayPhase(stateWith(game, status), game)).toEqual({ kind: status });
    }
    expect(studioPlayPhase(stateWith(game, "failed", "Studio quit"), game)).toEqual({
      kind: "failed",
      detail: "Studio quit",
    });
  });

  it("is busy only while another project's session holds the Studio", () => {
    for (const status of ["starting", "waiting", "live"] as const) {
      expect(studioPlayPhase(stateWith(other, status), game)).toEqual({ kind: "busy" });
    }
    // Starting here replaces a session that is ending anyway.
    expect(studioPlayPhase(stateWith(other, "failed"), game)).toEqual({ kind: "idle" });
    expect(studioPlayPhase(stateWith(other, "stopping"), game)).toEqual({ kind: "idle" });
  });
});

describe("studioPlayView", () => {
  it("shows a start until the state includes the session it returned", () => {
    const live = stateWith(game, "live");
    const startedAt = live.session!.startedAt;
    expect(studioPlayView({ kind: "sending" }, live, game)).toEqual({ kind: "starting" });
    // The answer can arrive before the state stream shows its session.
    expect(
      studioPlayView({ kind: "sent", startedAt }, { helperAvailable: true, session: null }, game),
    ).toEqual({ kind: "starting" });
    expect(studioPlayView({ kind: "sent", startedAt: "earlier" }, live, game)).toEqual({
      kind: "starting",
    });
    expect(studioPlayView({ kind: "sent", startedAt }, live, game)).toEqual({ kind: "live" });
    expect(studioPlayView({ kind: "none" }, null, game)).toEqual({ kind: "idle" });
    expect(studioPlayView({ kind: "failed", message: "Busy" }, live, game)).toEqual({
      kind: "error",
      message: "Busy",
    });
  });
});

describe("studioPlayStartFailureMessage", () => {
  it("names the reason Studio Play cannot start", () => {
    expect(studioPlayStartFailureMessage(new StudioPlayBusyError({ projectId: other }))).toBe(
      "Another project's playtest is running. Stop it first.",
    );
    expect(
      studioPlayStartFailureMessage(new StudioPlayUnavailableError({ reason: "not_roblox_repo" })),
    ).toBe("This project is not a Roblox game.");
    expect(studioPlayStartFailureMessage(new Error("socket closed"))).toBe("socket closed");
    expect(studioPlayStartFailureMessage(undefined)).toBe("Could not start the playtest.");
  });
});
