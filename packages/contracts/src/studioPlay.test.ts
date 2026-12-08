import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { StudioPlayStartInput, StudioPlayState } from "./studioPlay.ts";

const decodeStart = Schema.decodeUnknownOption(StudioPlayStartInput);
const decodeState = Schema.decodeUnknownSync(StudioPlayState);

describe("Studio Play contracts", () => {
  it("requires a positive, finite screen size to start", () => {
    const start = (screen: unknown) =>
      decodeStart({ projectId: "project-1", threadId: "thread-1", screen });
    expect(start({ width: 390, height: 844 })._tag).toBe("Some");
    expect(start({ width: 0, height: 844 })._tag).toBe("None");
    expect(start({ width: 390, height: -1 })._tag).toBe("None");
    expect(start({ width: Number.POSITIVE_INFINITY, height: 844 })._tag).toBe("None");
  });

  it("decodes an idle state and a live session", () => {
    expect(decodeState({ helperAvailable: false, session: null })).toEqual({
      helperAvailable: false,
      session: null,
    });
    const session = {
      projectId: "project-1",
      threadId: "thread-1",
      status: "live",
      startedAt: "2026-12-07T12:00:00.000Z",
    };
    expect(decodeState({ helperAvailable: true, session }).session).toEqual(session);
    expect(() =>
      decodeState({ helperAvailable: true, session: { ...session, status: "paused" } }),
    ).toThrow();
  });
});
