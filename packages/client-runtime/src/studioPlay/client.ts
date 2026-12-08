// @effect-diagnostics globalTimers:off globalDate:off - This browser and WebView transport runs without an Effect runtime.

import { mFallback, msg } from "gt-i18n";
import type { M } from "gt-i18n";

import type { DeviceFrameSink } from "../device/frame.ts";
import { type DeviceHubAccess, withDeviceHubQuery } from "../device/hubAccess.ts";

export type StudioPlayStatus = "connecting" | "streaming" | "error";
export type StudioPlayTouchPhase = "down" | "move" | "up" | "cancel";

export interface StudioPlayStats {
  /** Frames painted per second over the last report window. */
  readonly fps: number;
  /** Mean of the helper's `ageMs` (Mac display to send) over the window; null without frames. */
  readonly ageMs: number | null;
  /** Round trip of the latest ping; null until one answers. */
  readonly pingMs: number | null;
}

export interface StudioPlayVideoSize {
  readonly width: number;
  readonly height: number;
}

export interface StudioPlayEvents {
  readonly onStatus: (status: StudioPlayStatus, detail?: string) => void;
  /** Whether the Studio payload is connected, so touches and keys reach the game. */
  readonly onInputConnected: (connected: boolean) => void;
  readonly onVideoSize?: (size: StudioPlayVideoSize) => void;
  /** At most twice a second while connected. */
  readonly onStats?: (stats: StudioPlayStats) => void;
  /**
   * A fresh access for each reconnect: a `wsTicket` is single-use. Without it the
   * first access is reused, which only works for a direct helper URL.
   */
  readonly refreshAccess?: () => Promise<DeviceHubAccess>;
}

export interface StudioPlayClientOptions {
  /** Socket path under `access.wsBase`. The T3 proxy serves `/ws`; the helper itself `/viewer`. */
  readonly path?: string;
  readonly resolve?: M;
}

export interface StudioPlayClient {
  readonly start: () => void;
  readonly stop: () => void;
  /** x and y are fractions of the video frame, origin top-left. */
  readonly sendTouch: (id: number, phase: StudioPlayTouchPhase, x: number, y: number) => void;
  /** `code` is a Roblox `Enum.KeyCode` name. */
  readonly sendKey: (code: string, down: boolean) => void;
  readonly videoSize: () => StudioPlayVideoSize | null;
}

const TAG_CONFIG = 1;
const TAG_KEY = 2;
const TAG_DELTA = 3;
const HEADER_BYTES = 7;
const ACK_EVERY = 4;
// Decoding takes about a millisecond, so a backlog means this viewer fell behind.
const MAX_DECODE_QUEUE = 3;
const KEYFRAME_REQUEST_INTERVAL_MS = 1_000;
const PING_INTERVAL_MS = 2_000;
const STATS_INTERVAL_MS = 500;
const RECONNECT_DELAYS_MS = [250, 500, 1_000, 2_000, 2_000];
const MAX_DECODER_FAILURES = 3;
const SOCKET_OPEN = 1;
const PHASE_CODE: Record<StudioPlayTouchPhase, string> = {
  down: "d",
  move: "m",
  up: "u",
  cancel: "c",
};

// Not imported from device/stream.ts: that module pulls Effect Schema into the WebView bundle.
const hex = (byte: number) => byte.toString(16).padStart(2, "0");
/** The WebCodecs codec string from an avcC record's profile, compatibility and level bytes. */
const avcCodecString = (record: Uint8Array) =>
  record.length < 4 ? "avc1.42E01E" : `avc1.${hex(record[1]!)}${hex(record[2]!)}${hex(record[3]!)}`;

const round4 = (value: number) => Math.round(value * 10_000) / 10_000;

function canvasSink(canvas: HTMLCanvasElement): DeviceFrameSink {
  let context: CanvasRenderingContext2D | null = null;
  return {
    present(source, width, height) {
      context ??= canvas.getContext("2d", { alpha: false, desynchronized: true });
      if (!context) return false;
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      context.drawImage(source, 0, 0, width, height);
      return true;
    },
  };
}

export function createStudioPlayClient(
  access: DeviceHubAccess,
  output: HTMLCanvasElement | DeviceFrameSink,
  events: StudioPlayEvents,
  options: StudioPlayClientOptions = {},
): StudioPlayClient {
  const resolve = options.resolve ?? mFallback;
  const path = options.path ?? "/ws";
  const sink = "present" in output ? output : canvasSink(output);

  let stopped = true;
  let lifecycle = 0;
  let socket: WebSocket | null = null;
  let currentAccess = access;
  // A `wsTicket` is single-use: once a socket has carried this access, the next one needs a new one.
  let accessUsed = false;
  let failedAttempts = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let tickTimer: ReturnType<typeof setInterval> | null = null;
  let helperError: string | null = null;

  let decoder: VideoDecoder | null = null;
  let config: VideoDecoderConfig | null = null;
  let awaitingKey = true;
  let lastKeyRequest = -Infinity;
  let lastSeq = -1;
  let unacked = 0;
  let handledSeq = -1;
  let decoderFailures = 0;
  let streaming = false;
  let size: StudioPlayVideoSize | null = null;
  let inputConnected = false;

  let windowStart = 0;
  let windowFrames = 0;
  let windowAgeSum = 0;
  let windowAgeCount = 0;
  let pingId = 0;
  let pingSentAt = 0;
  let pingMs: number | null = null;
  let ticks = 0;

  const send = (text: string) => {
    if (socket?.readyState === SOCKET_OPEN) socket.send(text);
  };

  const setInput = (connected: boolean) => {
    if (inputConnected === connected) return;
    inputConnected = connected;
    events.onInputConnected(connected);
  };

  const setSize = (width: number, height: number) => {
    if (size?.width === width && size.height === height) return;
    size = { width, height };
    events.onVideoSize?.(size);
  };

  const handled = (seq: number) => {
    // A dropped frame can be handled before an earlier one leaves the decoder.
    if (seq > handledSeq) handledSeq = seq;
    if (++unacked < ACK_EVERY) return;
    unacked = 0;
    send(`{"t":"ack","seq":${handledSeq}}`);
  };

  const requestKeyframe = () => {
    awaitingKey = true;
    const now = performance.now();
    if (now - lastKeyRequest < KEYFRAME_REQUEST_INTERVAL_MS) return;
    lastKeyRequest = now;
    send('{"t":"kf"}');
  };

  const closeDecoder = () => {
    const closing = decoder;
    decoder = null;
    awaitingKey = true;
    if (closing && closing.state !== "closed") {
      try {
        closing.close();
      } catch {}
    }
  };

  const fail = (detail: string) => {
    if (stopped) return;
    stop();
    setInput(false);
    events.onStatus("error", detail);
  };

  const makeDecoder = (): VideoDecoder | null => {
    if (!config) return null;
    const created: VideoDecoder = new VideoDecoder({
      output: (frame) => {
        try {
          if (decoder !== created || stopped) return;
          decoderFailures = 0;
          const width = frame.displayWidth;
          const height = frame.displayHeight;
          if (!sink.present(frame, width, height)) {
            fail(resolve(msg("Could not display the Studio Play video.")));
            return;
          }
          setSize(width, height);
          windowFrames++;
          handled(frame.timestamp);
          if (!streaming) {
            streaming = true;
            events.onStatus("streaming");
          }
        } finally {
          frame.close();
        }
      },
      error: () => {
        if (decoder !== created || stopped) return;
        closeDecoder();
        if (++decoderFailures >= MAX_DECODER_FAILURES) {
          fail(resolve(msg("This device cannot decode the Studio Play video.")));
          return;
        }
        decoder = makeDecoder();
        requestKeyframe();
      },
    });
    try {
      created.configure(config);
    } catch {
      return null;
    }
    return created;
  };

  const onConfig = (payload: Uint8Array) => {
    config = {
      codec: avcCodecString(payload),
      description: payload.slice(),
      optimizeForLatency: true,
    };
    closeDecoder();
    decoder = makeDecoder();
    if (!decoder) fail(resolve(msg("This device cannot decode the Studio Play video.")));
  };

  const onFrame = (key: boolean, seq: number, ageMs: number, payload: Uint8Array) => {
    const gap = lastSeq >= 0 && seq !== lastSeq + 1;
    lastSeq = seq;
    windowAgeSum += ageMs;
    windowAgeCount++;
    // A delta after a gap, or behind a decode backlog, is dropped up to the next key frame.
    if (!key && (awaitingKey || gap || (decoder?.decodeQueueSize ?? 0) > MAX_DECODE_QUEUE)) {
      requestKeyframe();
    }
    if ((!key && awaitingKey) || !decoder || decoder.state !== "configured") {
      // Dropped frames are acked too, or the helper would stop sending to this viewer.
      handled(seq);
      return;
    }
    awaitingKey = false;
    try {
      decoder.decode(
        new EncodedVideoChunk({ type: key ? "key" : "delta", timestamp: seq, data: payload }),
      );
    } catch {
      closeDecoder();
      decoder = makeDecoder();
      requestKeyframe();
    }
  };

  const onBinary = (buffer: ArrayBuffer) => {
    if (buffer.byteLength < HEADER_BYTES) return;
    const view = new DataView(buffer);
    const tag = view.getUint8(0);
    const payload = new Uint8Array(buffer, HEADER_BYTES);
    if (tag === TAG_CONFIG) onConfig(payload);
    else if (tag === TAG_KEY || tag === TAG_DELTA)
      onFrame(tag === TAG_KEY, view.getUint32(1, false), view.getUint16(5, false), payload);
  };

  const onText = (text: string) => {
    let message: unknown;
    try {
      message = JSON.parse(text);
    } catch {
      return;
    }
    if (typeof message !== "object" || message === null || !("t" in message)) return;
    if (message.t === "state") {
      const state = message as { studio?: unknown; width?: unknown; height?: unknown };
      setInput(state.studio === true);
      if (
        typeof state.width === "number" &&
        typeof state.height === "number" &&
        state.width > 0 &&
        state.height > 0
      )
        setSize(state.width, state.height);
    } else if (message.t === "pong") {
      if ((message as { id?: unknown }).id === pingId) pingMs = performance.now() - pingSentAt;
    } else if (message.t === "error") {
      const detail = (message as { message?: unknown }).message;
      helperError =
        typeof detail === "string" && detail ? detail : resolve(msg("Studio Play stopped."));
    }
  };

  const tick = () => {
    ticks++;
    if (ticks % (PING_INTERVAL_MS / STATS_INTERVAL_MS) === 0) {
      pingSentAt = performance.now();
      send(`{"t":"ping","id":${++pingId}}`);
    }
    if (!events.onStats) return;
    const now = performance.now();
    const elapsed = now - windowStart;
    events.onStats({
      fps: elapsed > 0 ? Math.round((windowFrames * 1_000) / elapsed) : 0,
      ageMs: windowAgeCount > 0 ? Math.round(windowAgeSum / windowAgeCount) : null,
      pingMs: pingMs === null ? null : Math.round(pingMs),
    });
    windowStart = now;
    windowFrames = 0;
    windowAgeSum = 0;
    windowAgeCount = 0;
  };

  const stopTicks = () => {
    if (tickTimer !== null) clearInterval(tickTimer);
    tickTimer = null;
  };

  const resetStream = () => {
    closeDecoder();
    config = null;
    lastSeq = -1;
    unacked = 0;
    handledSeq = -1;
    lastKeyRequest = -Infinity;
    streaming = false;
    pingMs = null;
  };

  const connectWithFreshAccess = () => {
    const attempt = lifecycle;
    if (!events.refreshAccess || !accessUsed) {
      connect();
      return;
    }
    events.refreshAccess().then(
      (fresh) => {
        if (stopped || attempt !== lifecycle) return;
        currentAccess = fresh;
        accessUsed = false;
        connect();
      },
      () => {
        if (stopped || attempt !== lifecycle) return;
        scheduleReconnect();
      },
    );
  };

  const scheduleReconnect = () => {
    if (stopped || reconnectTimer !== null) return;
    if (failedAttempts >= RECONNECT_DELAYS_MS.length) {
      fail(resolve(msg("Could not connect to Studio Play.")));
      return;
    }
    const delay = RECONNECT_DELAYS_MS[failedAttempts]!;
    failedAttempts++;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!stopped) connectWithFreshAccess();
    }, delay);
  };

  const connect = () => {
    const attempt = lifecycle;
    resetStream();
    helperError = null;
    const ws = new WebSocket(withDeviceHubQuery(`${currentAccess.wsBase}${path}`, currentAccess));
    accessUsed = true;
    ws.binaryType = "arraybuffer";
    socket = ws;
    let opened = false;
    const current = () => socket === ws && !stopped && attempt === lifecycle;
    ws.onopen = () => {
      if (!current()) return;
      opened = true;
      failedAttempts = 0;
      windowStart = performance.now();
      windowFrames = 0;
      ticks = 0;
      stopTicks();
      tickTimer = setInterval(tick, STATS_INTERVAL_MS);
    };
    ws.onmessage = (event: MessageEvent) => {
      if (!current()) return;
      const data: unknown = event.data;
      if (data instanceof ArrayBuffer) onBinary(data);
      else if (typeof data === "string") onText(data);
    };
    ws.onerror = () => ws.close();
    ws.onclose = () => {
      if (!current()) return;
      socket = null;
      stopTicks();
      setInput(false);
      if (helperError !== null) {
        fail(helperError);
        return;
      }
      events.onStatus(
        "connecting",
        opened ? resolve(msg("Connection lost. Reconnecting…")) : undefined,
      );
      scheduleReconnect();
    };
  };

  function stop() {
    if (stopped) return;
    stopped = true;
    lifecycle++;
    if (reconnectTimer !== null) clearTimeout(reconnectTimer);
    reconnectTimer = null;
    stopTicks();
    const closing = socket;
    socket = null;
    closing?.close();
    resetStream();
  }

  const start = () => {
    if (!stopped) return;
    stopped = false;
    lifecycle++;
    failedAttempts = 0;
    decoderFailures = 0;
    if (!("VideoDecoder" in globalThis) || !("EncodedVideoChunk" in globalThis)) {
      fail(resolve(msg("This browser cannot play Studio Play video.")));
      return;
    }
    events.onStatus("connecting");
    connectWithFreshAccess();
  };

  return {
    start,
    stop,
    sendTouch: (id, phase, x, y) =>
      send(`{"t":"t","i":${id},"a":"${PHASE_CODE[phase]}","x":${round4(x)},"y":${round4(y)}}`),
    sendKey: (code, down) => send(`{"t":"k","c":${JSON.stringify(code)},"d":${down}}`),
    videoSize: () => size,
  };
}
