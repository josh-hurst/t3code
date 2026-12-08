import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { setAccess, start, stop } from "./studioplay-stream.browser";
import { studioPlayDocument, studioPlayMessage } from "./studio-play-document";

const access = (ticket: string) => ({
  httpBase: "https://environment.test/api/studio-play",
  wsBase: "wss://environment.test/api/studio-play",
  credentials: false,
  query: { wsTicket: ticket },
});

function viewerFixture(reportStats = false) {
  vi.useFakeTimers();
  const sockets: Array<{
    url: string;
    readyState: number;
    sent: string[];
    onopen: (() => void) | null;
    onclose: (() => void) | null;
  }> = [];
  vi.stubGlobal(
    "WebSocket",
    class {
      readyState = 0;
      sent: string[] = [];
      onopen: (() => void) | null = null;
      onclose: (() => void) | null = null;
      readonly url: string;
      constructor(url: string) {
        this.url = url;
        sockets.push(this);
      }
      send(text: string) {
        this.sent.push(text);
      }
      close() {}
    },
  );
  vi.stubGlobal(
    "VideoDecoder",
    class {
      state = "unconfigured";
    },
  );
  vi.stubGlobal("EncodedVideoChunk", vi.fn());
  const posted: Array<Record<string, unknown>> = [];
  vi.stubGlobal("ReactNativeWebView", {
    postMessage: (text: string) => posted.push(JSON.parse(text) as Record<string, unknown>),
  });
  start({
    access: access("first"),
    background: "black",
    showStats: true,
    reportStats,
    labels: { screen: "Studio playtest" },
  });
  const surface = document.querySelector<HTMLElement>("[role=application]")!;
  surface.getBoundingClientRect = () => new DOMRect(0, 0, 400, 200);
  surface.setPointerCapture = () => {};
  const open = () => {
    const socket = sockets.at(-1)!;
    socket.readyState = 1;
    socket.onopen?.();
    return socket;
  };
  return { sockets, posted, surface, open };
}

const pointer = (type: string, pointerId: number, clientX: number, clientY: number) =>
  Object.assign(new Event(type, { cancelable: true }), {
    pointerId,
    clientX,
    clientY,
    pointerType: "touch",
    button: 0,
  });

afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Studio Play WebView viewer", () => {
  it("sends every finger as its own touch and blocks page gestures", () => {
    const { surface, open, posted } = viewerFixture();
    expect(posted).toContainEqual({ type: "status", status: "connecting" });
    const socket = open();
    surface.dispatchEvent(pointer("pointerdown", 1, 100, 50));
    surface.dispatchEvent(pointer("pointerdown", 2, 300, 150));
    surface.dispatchEvent(pointer("pointerup", 1, 100, 50));
    expect(socket.sent.map((text) => JSON.parse(text) as unknown)).toEqual([
      { t: "t", i: 1, a: "d", x: 0.25, y: 0.25 },
      { t: "t", i: 2, a: "d", x: 0.75, y: 0.75 },
      { t: "t", i: 1, a: "u", x: 0.25, y: 0.25 },
    ]);
    expect(surface.style.touchAction).toBe("none");
    const pinch = new Event("gesturestart", { cancelable: true });
    document.dispatchEvent(pinch);
    expect(pinch.defaultPrevented).toBe(true);
  });

  it("asks React Native for a fresh access to reconnect", async () => {
    const { sockets, posted, open } = viewerFixture();
    open().onclose?.();
    await vi.advanceTimersByTimeAsync(250);
    expect(posted.at(-1)).toEqual({ type: "access" });
    expect(sockets).toHaveLength(1);
    setAccess(access("second"));
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets.at(-1)!.url).toBe("wss://environment.test/api/studio-play/ws?wsTicket=second");
  });

  it("reports stats to React Native only when asked", async () => {
    const quiet = viewerFixture(false);
    quiet.open();
    await vi.advanceTimersByTimeAsync(500);
    expect(quiet.posted.some((message) => message.type === "stats")).toBe(false);
    expect(document.body.lastElementChild!.textContent).toBe("0 fps · – ms · ping – ms");
    stop();
    const loud = viewerFixture(true);
    loud.open();
    await vi.advanceTimersByTimeAsync(500);
    expect(loud.posted.at(-1)).toEqual({ type: "stats", fps: 0, ageMs: null, pingMs: null });
  });
});

describe("Studio Play WebView messages", () => {
  it("parses the viewer's messages and rejects malformed ones", () => {
    expect(studioPlayMessage('{"type":"access"}')).toEqual({ type: "access" });
    expect(studioPlayMessage('{"type":"input","connected":true}')).toEqual({
      type: "input",
      connected: true,
    });
    expect(studioPlayMessage('{"type":"input","connected":"yes"}')).toBeNull();
    expect(studioPlayMessage('{"type":"stats","fps":58,"ageMs":14,"pingMs":null}')).toEqual({
      type: "stats",
      stats: { fps: 58, ageMs: 14, pingMs: null },
    });
    expect(studioPlayMessage('{"type":"status","status":"error","detail":"Gone"}')).toEqual({
      type: "status",
      status: "error",
      detail: "Gone",
    });
    expect(studioPlayMessage('{"type":"status","status":"paused"}')).toBeNull();
    expect(studioPlayMessage("not json")).toBeNull();
  });

  it("keeps configuration and script text from closing the document's script", () => {
    const html = studioPlayDocument('{"x":"</script>"}', "a('</script>')");
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(html).toContain("user-scalable=no");
  });
});
