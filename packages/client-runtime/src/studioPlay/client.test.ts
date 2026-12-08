import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { DeviceHubAccess } from "../device/hubAccess.ts";
import { createStudioPlayClient, type StudioPlayStats } from "./client.ts";

const AVCC = [1, 0x64, 0x00, 0x1f, 0xff];

function packet(tag: number, seq: number, ageMs: number, payload: number[] = [9]) {
  const bytes = new Uint8Array(7 + payload.length);
  const view = new DataView(bytes.buffer);
  view.setUint8(0, tag);
  view.setUint32(1, seq, false);
  view.setUint16(5, ageMs, false);
  bytes.set(payload, 7);
  return bytes.buffer;
}

interface DecodedChunk {
  readonly type: string;
  readonly timestamp: number;
}

class FakeDecoder {
  static instances: FakeDecoder[] = [];
  state = "unconfigured";
  decodeQueueSize = 0;
  configs: VideoDecoderConfig[] = [];
  chunks: DecodedChunk[] = [];
  readonly init: VideoDecoderInit;
  constructor(init: VideoDecoderInit) {
    this.init = init;
    FakeDecoder.instances.push(this);
  }
  configure(config: VideoDecoderConfig) {
    this.configs.push(config);
    this.state = "configured";
  }
  decode(chunk: DecodedChunk) {
    this.chunks.push(chunk);
  }
  close() {
    this.state = "closed";
  }
  /** Emits a decoded frame for the chunk with this seq. */
  output(seq: number, width = 1280, height = 590) {
    const frame = { timestamp: seq, displayWidth: width, displayHeight: height, close: vi.fn() };
    this.init.output(frame as unknown as VideoFrame);
    return frame;
  }
  fail() {
    this.state = "closed";
    this.init.error(new DOMException("decode failed"));
  }
}

class FakeSocket {
  static instances: FakeSocket[] = [];
  readyState = 0;
  binaryType = "";
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readonly url: string;
  constructor(url: string) {
    this.url = url;
    FakeSocket.instances.push(this);
  }
  send(text: string) {
    this.sent.push(text);
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  receive(data: ArrayBuffer | string) {
    this.onmessage?.({ data });
  }
  drop() {
    this.readyState = 3;
    this.onclose?.();
  }
  messages() {
    return this.sent.map((text) => JSON.parse(text) as Record<string, unknown>);
  }
}

const access = (ticket: string): DeviceHubAccess => ({
  httpBase: "https://env.test/api/studio-play",
  wsBase: "wss://env.test/api/studio-play",
  credentials: false,
  query: { wsTicket: ticket },
});

function setup(options: { refresh?: boolean; stats?: boolean } = {}) {
  vi.useFakeTimers();
  FakeDecoder.instances = [];
  FakeSocket.instances = [];
  vi.stubGlobal("VideoDecoder", FakeDecoder);
  vi.stubGlobal(
    "EncodedVideoChunk",
    class {
      readonly type: string;
      readonly timestamp: number;
      constructor(init: EncodedVideoChunkInit) {
        this.type = init.type;
        this.timestamp = init.timestamp;
      }
    },
  );
  vi.stubGlobal("WebSocket", FakeSocket);
  const presented: Array<[number, number]> = [];
  const stats: StudioPlayStats[] = [];
  let tickets = 0;
  const events = {
    onStatus: vi.fn(),
    onInputConnected: vi.fn(),
    onVideoSize: vi.fn(),
    ...(options.stats ? { onStats: (next: StudioPlayStats) => stats.push(next) } : {}),
    ...(options.refresh
      ? { refreshAccess: vi.fn(() => Promise.resolve(access(`ticket-${++tickets}`))) }
      : {}),
  };
  const client = createStudioPlayClient(
    access("ticket-0"),
    {
      present: (_source, width, height) => {
        presented.push([width, height]);
        return true;
      },
    },
    events,
  );
  client.start();
  const socket = () => FakeSocket.instances.at(-1)!;
  const decoder = () => FakeDecoder.instances.at(-1)!;
  return { client, events, presented, stats, socket, decoder };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Studio Play client", () => {
  it("connects with the access query and decodes config, key and deltas in order", () => {
    const { socket, decoder, events } = setup();
    expect(socket().url).toBe("wss://env.test/api/studio-play/ws?wsTicket=ticket-0");
    expect(socket().binaryType).toBe("arraybuffer");
    socket().open();
    socket().receive(packet(1, 0, 0, AVCC));
    socket().receive(packet(2, 1, 12));
    socket().receive(packet(3, 2, 14));
    expect(decoder().configs).toEqual([
      { codec: "avc1.64001f", description: new Uint8Array(AVCC), optimizeForLatency: true },
    ]);
    expect(decoder().chunks).toEqual([
      { type: "key", timestamp: 1 },
      { type: "delta", timestamp: 2 },
    ]);
    expect(events.onStatus).toHaveBeenLastCalledWith("connecting");
    const frame = decoder().output(1);
    expect(frame.close).toHaveBeenCalled();
    expect(events.onStatus).toHaveBeenLastCalledWith("streaming");
    expect(events.onVideoSize).toHaveBeenCalledWith({ width: 1280, height: 590 });
  });

  it("paints each frame as it is decoded and acks about every fourth frame", () => {
    const { socket, decoder, presented } = setup();
    socket().open();
    socket().receive(packet(1, 0, 0, AVCC));
    socket().receive(packet(2, 1, 5));
    for (let seq = 2; seq <= 9; seq++) socket().receive(packet(3, seq, 5));
    for (let seq = 1; seq <= 9; seq++) decoder().output(seq);
    expect(presented).toHaveLength(9);
    expect(
      socket()
        .messages()
        .filter((message) => message.t === "ack"),
    ).toEqual([
      { t: "ack", seq: 4 },
      { t: "ack", seq: 8 },
    ]);
  });

  it("drops deltas and asks for a key frame when the stream starts without one", () => {
    const { socket, decoder } = setup();
    socket().open();
    socket().receive(packet(1, 0, 0, AVCC));
    socket().receive(packet(3, 1, 5));
    socket().receive(packet(3, 2, 5));
    expect(decoder().chunks).toEqual([]);
    // Requests are throttled while the same key frame is awaited.
    expect(
      socket()
        .messages()
        .filter((message) => message.t === "kf"),
    ).toHaveLength(1);
    socket().receive(packet(2, 3, 5));
    socket().receive(packet(3, 4, 5));
    expect(decoder().chunks.map((chunk) => chunk.timestamp)).toEqual([3, 4]);
  });

  it("acks dropped frames so the helper keeps sending while a key frame is awaited", () => {
    const { socket } = setup();
    socket().open();
    socket().receive(packet(1, 0, 0, AVCC));
    for (let seq = 1; seq <= 8; seq++) socket().receive(packet(3, seq, 5));
    expect(
      socket()
        .messages()
        .filter((message) => message.t === "ack"),
    ).toEqual([
      { t: "ack", seq: 4 },
      { t: "ack", seq: 8 },
    ]);
  });

  it("rebuilds the decoder from the last config and asks for a key frame after a decoder error", () => {
    const { socket, decoder } = setup();
    socket().open();
    socket().receive(packet(1, 0, 0, AVCC));
    socket().receive(packet(2, 1, 5));
    const failed = decoder();
    failed.fail();
    const rebuilt = decoder();
    expect(rebuilt).not.toBe(failed);
    expect(rebuilt.configs).toHaveLength(1);
    expect(socket().messages().at(-1)).toEqual({ t: "kf" });
    socket().receive(packet(3, 2, 5));
    expect(rebuilt.chunks).toEqual([]);
    socket().receive(packet(2, 3, 5));
    expect(rebuilt.chunks).toEqual([{ type: "key", timestamp: 3 }]);
  });

  it("drops to the next key frame when the decode queue backs up", () => {
    const { socket, decoder } = setup();
    socket().open();
    socket().receive(packet(1, 0, 0, AVCC));
    socket().receive(packet(2, 1, 5));
    decoder().decodeQueueSize = 4;
    socket().receive(packet(3, 2, 5));
    expect(socket().messages().at(-1)).toEqual({ t: "kf" });
    decoder().decodeQueueSize = 0;
    socket().receive(packet(3, 3, 5));
    expect(decoder().chunks.map((chunk) => chunk.timestamp)).toEqual([1]);
    socket().receive(packet(2, 4, 5));
    expect(decoder().chunks.map((chunk) => chunk.timestamp)).toEqual([1, 4]);
  });

  it("reports input from the state message and the helper's error", () => {
    const { socket, events } = setup();
    socket().open();
    socket().receive(
      JSON.stringify({ t: "state", studio: true, width: 873, height: 401, fps: 60 }),
    );
    expect(events.onInputConnected).toHaveBeenLastCalledWith(true);
    expect(events.onVideoSize).toHaveBeenLastCalledWith({ width: 873, height: 401 });
    socket().receive(JSON.stringify({ t: "state", studio: false, width: 873, height: 401 }));
    expect(events.onInputConnected).toHaveBeenLastCalledWith(false);
    socket().receive(JSON.stringify({ t: "error", message: "Studio window not found" }));
    socket().drop();
    expect(events.onStatus).toHaveBeenLastCalledWith("error", "Studio window not found");
    vi.runAllTimers();
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it("reconnects with a fresh access when the socket drops, then gives up after repeated failures", async () => {
    const { socket, events, decoder } = setup({ refresh: true });
    socket().open();
    socket().receive(JSON.stringify({ t: "state", studio: true }));
    socket().receive(packet(1, 0, 0, AVCC));
    socket().receive(packet(2, 1, 5));
    decoder().output(1);
    socket().drop();
    expect(events.onInputConnected).toHaveBeenLastCalledWith(false);
    expect(events.onStatus).toHaveBeenLastCalledWith(
      "connecting",
      "Connection lost. Reconnecting…",
    );
    await vi.advanceTimersByTimeAsync(250);
    expect(events.refreshAccess).toHaveBeenCalledTimes(1);
    expect(socket().url).toBe("wss://env.test/api/studio-play/ws?wsTicket=ticket-1");
    // A rejected upgrade never opens; the delays back off and the client stops.
    for (let attempt = 0; attempt < 5; attempt++) {
      socket().drop();
      await vi.advanceTimersByTimeAsync(2_000);
    }
    expect(FakeSocket.instances).toHaveLength(6);
    expect(events.onStatus).toHaveBeenLastCalledWith("error", "Could not connect to Studio Play.");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("resets the backoff once a reconnect opens, and starts a new stream with a new config", async () => {
    const { socket, decoder, events } = setup({ refresh: true });
    socket().open();
    socket().drop();
    await vi.advanceTimersByTimeAsync(250);
    socket().open();
    socket().receive(packet(1, 0, 0, AVCC));
    socket().receive(packet(2, 1, 5));
    expect(decoder().chunks).toEqual([{ type: "key", timestamp: 1 }]);
    decoder().output(1);
    expect(events.onStatus).toHaveBeenLastCalledWith("streaming");
    socket().drop();
    await vi.advanceTimersByTimeAsync(250);
    expect(FakeSocket.instances).toHaveLength(3);
  });

  it("restarts after an error with a fresh access, since the first ticket was consumed", async () => {
    const { client, socket, events } = setup({ refresh: true });
    socket().open();
    socket().receive(JSON.stringify({ t: "error", message: "Studio Play ended" }));
    socket().drop();
    expect(events.onStatus).toHaveBeenLastCalledWith("error", "Studio Play ended");
    client.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(events.refreshAccess).toHaveBeenCalledTimes(1);
    expect(socket().url).toBe("wss://env.test/api/studio-play/ws?wsTicket=ticket-1");
  });

  it("pings every two seconds and reports stats at most twice a second", () => {
    const { socket, decoder, stats } = setup({ stats: true });
    socket().open();
    socket().receive(packet(1, 0, 0, AVCC));
    socket().receive(packet(2, 1, 10));
    socket().receive(packet(3, 2, 20));
    decoder().output(1);
    decoder().output(2);
    vi.advanceTimersByTime(500);
    expect(stats).toEqual([{ fps: 4, ageMs: 15, pingMs: null }]);
    vi.advanceTimersByTime(1_500);
    const ping = socket()
      .messages()
      .find((message) => message.t === "ping")!;
    expect(ping).toEqual({ t: "ping", id: 1 });
    vi.advanceTimersByTime(7);
    socket().receive(JSON.stringify({ t: "pong", id: 1 }));
    vi.advanceTimersByTime(493);
    expect(stats).toHaveLength(5);
    expect(stats.at(-1)).toEqual({ fps: 0, ageMs: null, pingMs: 7 });
  });

  it("sends touches and keys in the protocol's shape", () => {
    const { client, socket } = setup();
    client.sendTouch(1, "down", 0.5, 0.5);
    expect(socket().sent).toEqual([]);
    socket().open();
    client.sendTouch(3, "down", 0.123456, 1);
    client.sendTouch(3, "move", 0.2, 0.3);
    client.sendTouch(3, "up", 0.2, 0.3);
    client.sendTouch(4, "cancel", 0, 0);
    client.sendKey("W", true);
    client.sendKey("W", false);
    expect(socket().messages()).toEqual([
      { t: "t", i: 3, a: "d", x: 0.1235, y: 1 },
      { t: "t", i: 3, a: "m", x: 0.2, y: 0.3 },
      { t: "t", i: 3, a: "u", x: 0.2, y: 0.3 },
      { t: "t", i: 4, a: "c", x: 0, y: 0 },
      { t: "k", c: "W", d: true },
      { t: "k", c: "W", d: false },
    ]);
  });

  it("fails without WebCodecs instead of connecting", () => {
    vi.stubGlobal("VideoDecoder", undefined);
    Reflect.deleteProperty(globalThis, "VideoDecoder");
    const onStatus = vi.fn();
    vi.stubGlobal("WebSocket", FakeSocket);
    FakeSocket.instances = [];
    const client = createStudioPlayClient(
      access("t"),
      { present: () => true },
      {
        onStatus,
        onInputConnected: vi.fn(),
      },
    );
    client.start();
    expect(onStatus).toHaveBeenCalledWith("error", "This browser cannot play Studio Play video.");
    expect(FakeSocket.instances).toHaveLength(0);
  });
});
