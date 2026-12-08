import type { StudioPlayClient, StudioPlayVideoSize } from "./client.ts";

const NAMED_KEYS: Readonly<Record<string, string>> = {
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Space: "Space",
  ShiftLeft: "LeftShift",
  ShiftRight: "RightShift",
  ControlLeft: "LeftControl",
  ControlRight: "RightControl",
  Enter: "Return",
  NumpadEnter: "KeypadEnter",
  Escape: "Escape",
  Tab: "Tab",
};
const DIGITS = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];

/** The Roblox `Enum.KeyCode` name for a `KeyboardEvent.code`, or null when the game gets no key. */
export function robloxKeyCode(code: string): string | null {
  if (code.length === 4 && code.startsWith("Key")) return code[3]!;
  if (code.length === 6 && code.startsWith("Digit")) return DIGITS[Number(code[5])] ?? null;
  return NAMED_KEYS[code] ?? null;
}

export interface VideoRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Where a video of `video` size lands in `box` with `object-fit: contain`. */
export function containedVideoRect(box: VideoRect, video: StudioPlayVideoSize | null): VideoRect {
  if (!video || box.width <= 0 || box.height <= 0) return box;
  const scale = Math.min(box.width / video.width, box.height / video.height);
  const width = video.width * scale;
  const height = video.height * scale;
  return {
    left: box.left + (box.width - width) / 2,
    top: box.top + (box.height - height) / 2,
    width,
    height,
  };
}

type StudioPlayInputTarget = Pick<StudioPlayClient, "sendTouch" | "sendKey" | "videoSize">;

/**
 * Sends every pointer on `element` as its own touch, and keys while it has focus. The video must
 * be drawn centered with `object-fit: contain` over the whole element. Returns an unbind.
 */
export function bindStudioPlayInput(
  element: HTMLElement,
  client: StudioPlayInputTarget,
  options: { readonly keyboard?: boolean } = {},
): () => void {
  const active = new Set<number>();
  const heldKeys = new Set<string>();
  let rect: VideoRect = { left: 0, top: 0, width: 0, height: 0 };

  const measure = () => {
    rect = containedVideoRect(element.getBoundingClientRect(), client.videoSize());
  };
  const send = (event: PointerEvent, phase: "down" | "move" | "up" | "cancel") => {
    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;
    client.sendTouch(event.pointerId, phase, x < 0 ? 0 : x > 1 ? 1 : x, y < 0 ? 0 : y > 1 ? 1 : y);
  };

  const onDown = (event: PointerEvent) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    if (options.keyboard) element.focus({ preventScroll: true });
    // One layout read per gesture start, not per move: the surface does not move mid-touch.
    measure();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    if (x < 0 || y < 0 || x > rect.width || y > rect.height) return;
    active.add(event.pointerId);
    try {
      element.setPointerCapture(event.pointerId);
    } catch {}
    send(event, "down");
  };
  const onMove = (event: PointerEvent) => {
    if (active.has(event.pointerId)) send(event, "move");
  };
  const onEnd = (event: PointerEvent) => {
    if (!active.delete(event.pointerId)) return;
    send(event, event.type === "pointerup" ? "up" : "cancel");
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.metaKey) return;
    const code = robloxKeyCode(event.code);
    if (!code) return;
    event.preventDefault();
    const down = event.type === "keydown";
    if (down === heldKeys.has(code)) return;
    if (down) heldKeys.add(code);
    else heldKeys.delete(code);
    client.sendKey(code, down);
  };
  const releaseKeys = () => {
    for (const code of heldKeys) client.sendKey(code, false);
    heldKeys.clear();
  };
  const preventDefault = (event: Event) => event.preventDefault();

  const style = element.style;
  const previousStyle = {
    touchAction: style.touchAction,
    userSelect: style.userSelect,
    webkitUserSelect: style.webkitUserSelect,
  };
  style.touchAction = "none";
  style.userSelect = "none";
  style.webkitUserSelect = "none";
  style.setProperty("-webkit-touch-callout", "none");

  element.addEventListener("pointerdown", onDown);
  element.addEventListener("pointermove", onMove);
  element.addEventListener("pointerup", onEnd);
  element.addEventListener("pointercancel", onEnd);
  element.addEventListener("lostpointercapture", onEnd);
  element.addEventListener("contextmenu", preventDefault);
  if (options.keyboard) {
    element.addEventListener("keydown", onKey);
    element.addEventListener("keyup", onKey);
    element.addEventListener("blur", releaseKeys);
  }

  return () => {
    element.removeEventListener("pointerdown", onDown);
    element.removeEventListener("pointermove", onMove);
    element.removeEventListener("pointerup", onEnd);
    element.removeEventListener("pointercancel", onEnd);
    element.removeEventListener("lostpointercapture", onEnd);
    element.removeEventListener("contextmenu", preventDefault);
    element.removeEventListener("keydown", onKey);
    element.removeEventListener("keyup", onKey);
    element.removeEventListener("blur", releaseKeys);
    for (const id of active) client.sendTouch(id, "cancel", 0, 0);
    active.clear();
    releaseKeys();
    Object.assign(style, previousStyle);
    style.removeProperty("-webkit-touch-callout");
  };
}
