import "~/index.css";
import { expect, it, vi } from "vite-plus/test";

import { act, render, stubGlobal } from "../../../test/render";
import { StudioPlayView } from "./StudioPlayView";

const access = { httpBase: "http://test", wsBase: "ws://test", query: {}, credentials: true };

function packet(tag: number, seq: number, payload: number[] = [9]) {
  const bytes = new Uint8Array(7 + payload.length);
  bytes[0] = tag;
  new DataView(bytes.buffer).setUint32(1, seq, false);
  bytes.set(payload, 7);
  return bytes.buffer;
}

function setup() {
  const sockets: FakeSocket[] = [];
  class FakeSocket {
    readyState = 0;
    binaryType = "";
    sent: string[] = [];
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() {
      sockets.push(this);
    }
    send(text: string) {
      this.sent.push(text);
    }
    close() {
      this.readyState = 3;
    }
  }
  let decoder: { output: (frame: VideoFrame) => void } | null = null;
  const socketStub = stubGlobal("WebSocket", FakeSocket);
  const decoderStub = stubGlobal(
    "VideoDecoder",
    class {
      state = "unconfigured";
      decodeQueueSize = 0;
      constructor(init: { output: (frame: VideoFrame) => void }) {
        decoder = init;
      }
      configure() {
        this.state = "configured";
      }
      decode() {}
      close() {
        this.state = "closed";
      }
    },
  );
  const chunkStub = stubGlobal("EncodedVideoChunk", vi.fn());
  const socket = () => sockets.at(-1)!;
  return {
    sockets,
    [Symbol.dispose]() {
      socketStub[Symbol.dispose]();
      decoderStub[Symbol.dispose]();
      chunkStub[Symbol.dispose]();
    },
    open() {
      socket().readyState = 1;
      socket().onopen?.();
    },
    receive(data: ArrayBuffer | string) {
      socket().onmessage?.({ data });
    },
    /** Decodes one 200x100 frame: a 2:1 video. */
    paint(seq: number) {
      const source = new OffscreenCanvas(200, 100);
      source.getContext("2d")!.fillRect(0, 0, 200, 100);
      decoder!.output(new VideoFrame(source, { timestamp: seq }));
    },
    touches: () =>
      socket()
        .sent.map((text) => JSON.parse(text) as { t: string })
        .filter((message) => message.t === "t"),
  };
}

const options = { router: false } as const;

function view(onInputConnected = vi.fn()) {
  return (
    <div style={{ width: 400, height: 400 }}>
      <StudioPlayView
        access={access}
        refreshAccess={() => Promise.resolve(access)}
        onInputConnected={onInputConnected}
        showStats
      />
    </div>
  );
}

it("paints the stream, reports input, and sends each finger in video fractions", async () => {
  using stream = setup();
  const onInputConnected = vi.fn();
  await using screen = await render(view(onInputConnected), options);
  await expect.element(screen.getByText("Connecting to Studio…")).toBeVisible();
  await act(() => {
    stream.open();
    stream.receive(packet(1, 0, [1, 0x64, 0, 0x1f]));
    stream.receive(packet(2, 1));
    stream.paint(1);
  });
  await expect.element(screen.getByText("Waiting for Studio input…")).toBeVisible();
  expect(screen.container.querySelector("canvas")!.width).toBe(200);
  await act(() => stream.receive(JSON.stringify({ t: "state", studio: true })));
  expect(onInputConnected).toHaveBeenLastCalledWith(true);
  await expect.element(screen.getByText("Waiting for Studio input…")).not.toBeInTheDocument();

  const surface = screen.getByRole("application").element() as HTMLElement;
  // Synthetic pointer ids have no browser capture state.
  surface.setPointerCapture = () => {};
  const rect = surface.getBoundingClientRect();
  // The 2:1 video in a 400x400 surface is letterboxed to 400x200 from y = 100.
  const send = (type: string, pointerId: number, x: number, y: number) =>
    surface.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId,
        pointerType: "touch",
        clientX: rect.left + x,
        clientY: rect.top + y,
      }),
    );
  send("pointerdown", 1, 100, 150);
  send("pointerdown", 2, 300, 250);
  send("pointerup", 2, 300, 250);
  send("pointerup", 1, 100, 150);
  expect(stream.touches()).toEqual([
    { t: "t", i: 1, a: "d", x: 0.25, y: 0.25 },
    { t: "t", i: 2, a: "d", x: 0.75, y: 0.75 },
    { t: "t", i: 2, a: "u", x: 0.75, y: 0.75 },
    { t: "t", i: 1, a: "u", x: 0.25, y: 0.25 },
  ]);
});

it("shows the helper's error and reconnects on request", async () => {
  using stream = setup();
  await using screen = await render(view(), options);
  await act(() => {
    stream.open();
    stream.receive(JSON.stringify({ t: "error", message: "Studio window not found" }));
    stream.sockets.at(-1)!.onclose?.();
  });
  await expect.element(screen.getByText("Studio window not found")).toBeVisible();
  await screen.getByRole("button", { name: "Reconnect" }).click();
  expect(stream.sockets).toHaveLength(2);
  await expect.element(screen.getByText("Connecting to Studio…")).toBeVisible();
});
