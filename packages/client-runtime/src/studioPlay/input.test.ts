import { describe, expect, it, vi } from "vite-plus/test";

import type { StudioPlayVideoSize } from "./client.ts";
import { bindStudioPlayInput, containedVideoRect, robloxKeyCode } from "./input.ts";

class FakeSurface extends EventTarget {
  readonly style = Object.assign(
    { touchAction: "", userSelect: "", webkitUserSelect: "" },
    { setProperty: vi.fn(), removeProperty: vi.fn() },
  );
  readonly captured: number[] = [];
  readonly rect = { left: 10, top: 20, width: 400, height: 300 };
  getBoundingClientRect() {
    return this.rect;
  }
  setPointerCapture(id: number) {
    this.captured.push(id);
  }
  focus = vi.fn();
}

function pointer(
  type: string,
  pointerId: number,
  clientX: number,
  clientY: number,
  extra: { pointerType?: string; button?: number } = {},
) {
  return Object.assign(new Event(type, { cancelable: true }), {
    pointerId,
    clientX,
    clientY,
    pointerType: extra.pointerType ?? "touch",
    button: extra.button ?? 0,
  });
}

function key(type: "keydown" | "keyup", code: string, metaKey = false) {
  return Object.assign(new Event(type, { cancelable: true }), { code, metaKey });
}

function setup(video: StudioPlayVideoSize | null, keyboard = false) {
  const surface = new FakeSurface();
  const touches: Array<[number, string, number, number]> = [];
  const keys: Array<[string, boolean]> = [];
  const client = {
    sendTouch: (id: number, phase: string, x: number, y: number) => touches.push([id, phase, x, y]),
    sendKey: (code: string, down: boolean) => keys.push([code, down]),
    videoSize: () => video,
  };
  const unbind = bindStudioPlayInput(surface as unknown as HTMLElement, client, { keyboard });
  return { surface, touches, keys, unbind };
}

describe("robloxKeyCode", () => {
  it.each([
    ["KeyA", "A"],
    ["KeyZ", "Z"],
    ["Digit0", "Zero"],
    ["Digit7", "Seven"],
    ["ArrowUp", "Up"],
    ["ArrowLeft", "Left"],
    ["Space", "Space"],
    ["ShiftLeft", "LeftShift"],
    ["ShiftRight", "RightShift"],
    ["ControlLeft", "LeftControl"],
    ["Enter", "Return"],
    ["Escape", "Escape"],
    ["Tab", "Tab"],
    ["MetaLeft", null],
    ["F5", null],
    ["Keyboard", null],
  ])("maps %s to %s", (code, expected) => {
    expect(robloxKeyCode(code)).toBe(expected);
  });
});

describe("containedVideoRect", () => {
  it("centers a wide video in a taller box", () => {
    expect(
      containedVideoRect({ left: 0, top: 0, width: 400, height: 400 }, { width: 800, height: 400 }),
    ).toEqual({ left: 0, top: 100, width: 400, height: 200 });
  });
});

describe("bindStudioPlayInput", () => {
  it("sends two simultaneous pointers as two touches in letterboxed video fractions", () => {
    // 400x300 surface at (10, 20) with a 2:1 video: drawn 400x200 from y = 70.
    const { surface, touches } = setup({ width: 1280, height: 640 });
    surface.dispatchEvent(pointer("pointerdown", 11, 110, 120));
    surface.dispatchEvent(pointer("pointerdown", 12, 310, 220));
    surface.dispatchEvent(pointer("pointermove", 11, 210, 170));
    surface.dispatchEvent(pointer("pointermove", 12, 410, 300));
    surface.dispatchEvent(pointer("pointerup", 11, 210, 170));
    surface.dispatchEvent(pointer("pointercancel", 12, 410, 300));
    surface.dispatchEvent(pointer("pointermove", 11, 0, 0));
    expect(touches).toEqual([
      [11, "down", 0.25, 0.25],
      [12, "down", 0.75, 0.75],
      [11, "move", 0.5, 0.5],
      // Moves past the video edge are clamped to it.
      [12, "move", 1, 1],
      [11, "up", 0.5, 0.5],
      [12, "cancel", 1, 1],
    ]);
    expect(surface.captured).toEqual([11, 12]);
  });

  it("ignores presses on the letterbox bars and non-primary mouse buttons", () => {
    const { surface, touches } = setup({ width: 1280, height: 640 });
    surface.dispatchEvent(pointer("pointerdown", 1, 110, 40));
    surface.dispatchEvent(pointer("pointerup", 1, 110, 40));
    surface.dispatchEvent(pointer("pointerdown", 2, 110, 120, { pointerType: "mouse", button: 2 }));
    expect(touches).toEqual([]);
  });

  it("ends a pointer once when capture is lost after it lifted", () => {
    const { surface, touches } = setup(null);
    surface.dispatchEvent(pointer("pointerdown", 5, 10, 20));
    surface.dispatchEvent(pointer("pointerup", 5, 10, 20));
    surface.dispatchEvent(pointer("lostpointercapture", 5, 10, 20));
    expect(touches.map(([, phase]) => phase)).toEqual(["down", "up"]);
  });

  it("sends mapped keys once per press and releases held keys on blur and unbind", () => {
    const { surface, keys, touches, unbind } = setup(null, true);
    surface.dispatchEvent(key("keydown", "KeyW"));
    surface.dispatchEvent(key("keydown", "KeyW"));
    surface.dispatchEvent(key("keydown", "KeyR", true));
    surface.dispatchEvent(key("keydown", "F1"));
    surface.dispatchEvent(key("keyup", "KeyW"));
    surface.dispatchEvent(key("keydown", "Space"));
    surface.dispatchEvent(new Event("blur"));
    surface.dispatchEvent(key("keydown", "ShiftLeft"));
    surface.dispatchEvent(pointer("pointerdown", 9, 10, 20));
    unbind();
    expect(keys).toEqual([
      ["W", true],
      ["W", false],
      ["Space", true],
      ["Space", false],
      ["LeftShift", true],
      ["LeftShift", false],
    ]);
    expect(touches.at(-1)).toEqual([9, "cancel", 0, 0]);
    expect(surface.style.touchAction).toBe("");
  });

  it("makes the surface touch-only while bound", () => {
    const { surface } = setup(null);
    expect(surface.style.touchAction).toBe("none");
    expect(surface.style.setProperty).toHaveBeenCalledWith("-webkit-touch-callout", "none");
  });
});
