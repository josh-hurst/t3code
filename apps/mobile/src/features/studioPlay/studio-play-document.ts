import type { DeviceHubAccess } from "@t3tools/client-runtime/device/hub-access";
import { isMarked, type Marked } from "@t3tools/client-runtime/errors";
import type { StudioPlayStats } from "@t3tools/client-runtime/studio-play/client";
import type { PlatformOSType } from "react-native";

export interface StudioPlayConfiguration {
  readonly access: DeviceHubAccess;
  readonly background: string;
  /** Draw the fps, age and ping readout inside the WebView. */
  readonly showStats: boolean;
  /** Post `stats` messages to React Native. */
  readonly reportStats: boolean;
  /** Translated in React Native: the WebView cannot load the catalogs. */
  readonly labels: { readonly screen: string };
}

/** WebCodecs needs a secure context: `file:///` is one on iOS, a synthetic https origin on Android. */
export function studioPlayBaseUrl(viewerPlatform: PlatformOSType) {
  return viewerPlatform === "android" ? "https://localhost/" : "file:///";
}

export function studioPlayDocument(
  configuration: string,
  script: string,
  stoppedDetail = "Studio Play viewer stopped unexpectedly.",
) {
  const safeConfiguration = configuration.replace(/</g, "\\u003c");
  const safeScript = script.replace(/<\/script/gi, "<\\/script");
  const safeStoppedDetail = JSON.stringify(stoppedDetail).replace(/</g, "\\u003c");
  const failure = `window.ReactNativeWebView.postMessage(JSON.stringify({type:"status",status:"error",detail:${safeStoppedDetail}}));`;
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover"></head><body><script>window.addEventListener("error",function(){${failure}});window.addEventListener("unhandledrejection",function(){${failure}});\n${safeScript}\ntry{T3StudioPlayStream.start(${safeConfiguration});}catch{${failure}}</script></body></html>`;
}

export type StudioPlayMessage =
  | { readonly type: "access" }
  | { readonly type: "input"; readonly connected: boolean }
  | { readonly type: "stats"; readonly stats: StudioPlayStats }
  | {
      readonly type: "status";
      readonly status: "connecting" | "streaming" | "error";
      readonly detail: Marked | undefined;
    };

const markedDetail = (message: object): Marked | undefined =>
  "detail" in message && isMarked(message.detail) ? message.detail : undefined;

const finiteOrNull = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

export function studioPlayMessage(data: string): StudioPlayMessage | null {
  try {
    const message: unknown = JSON.parse(data);
    if (typeof message !== "object" || message === null || !("type" in message)) return null;
    if (message.type === "access") return { type: "access" };
    if (message.type === "input" && "connected" in message) {
      return typeof message.connected === "boolean"
        ? { type: "input", connected: message.connected }
        : null;
    }
    if (message.type === "stats" && "fps" in message) {
      return {
        type: "stats",
        stats: {
          fps: finiteOrNull(message.fps) ?? 0,
          ageMs: "ageMs" in message ? finiteOrNull(message.ageMs) : null,
          pingMs: "pingMs" in message ? finiteOrNull(message.pingMs) : null,
        },
      };
    }
    if (
      message.type === "status" &&
      "status" in message &&
      (message.status === "connecting" ||
        message.status === "streaming" ||
        message.status === "error")
    ) {
      return { type: "status", status: message.status, detail: markedDetail(message) };
    }
  } catch {}
  return null;
}
