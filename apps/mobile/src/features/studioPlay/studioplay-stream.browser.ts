import type { DeviceHubAccess } from "@t3tools/client-runtime/device/hub-access";
import {
  createStudioPlayClient,
  type StudioPlayClient,
} from "@t3tools/client-runtime/studio-play/client";
import { bindStudioPlayInput } from "@t3tools/client-runtime/studio-play/input";

import type { StudioPlayConfiguration } from "./studio-play-document";

declare global {
  interface Window {
    ReactNativeWebView: { postMessage: (message: string) => void };
  }
}

let active: { readonly stream: StudioPlayClient; readonly unbind: () => void } | null = null;
let accessRequest: {
  readonly resolve: (access: DeviceHubAccess) => void;
  readonly reject: () => void;
} | null = null;

// The WebView has no catalogs: status details leave marked, and React Native resolves them.
const keepMarked = ((message: string) => message) as NonNullable<
  NonNullable<Parameters<typeof createStudioPlayClient>[3]>["resolve"]
>;

// oxlint-disable-next-line unicorn/require-post-message-target-origin -- The native WebView bridge takes one string.
const post = (message: object) => window.ReactNativeWebView.postMessage(JSON.stringify(message));

export function stop() {
  active?.unbind();
  active?.stream.stop();
  active = null;
  accessRequest?.reject();
  accessRequest = null;
}

/** React Native's answer to an `access` request; null when it could not get one. */
export function setAccess(access: DeviceHubAccess | null) {
  const request = accessRequest;
  accessRequest = null;
  if (access) request?.resolve(access);
  else request?.reject();
}

export function start(configuration: StudioPlayConfiguration) {
  stop();
  const background = configuration.background;
  Object.assign(document.documentElement.style, {
    height: "100%",
    overflow: "hidden",
    overscrollBehavior: "none",
  });
  Object.assign(document.body.style, {
    margin: "0",
    height: "100%",
    overflow: "hidden",
    background,
    webkitUserSelect: "none",
    userSelect: "none",
  });
  const surface = document.createElement("div");
  surface.setAttribute("role", "application");
  surface.setAttribute("aria-label", configuration.labels.screen);
  Object.assign(surface.style, { position: "fixed", inset: "0", background: "#000" });
  const canvas = document.createElement("canvas");
  Object.assign(canvas.style, {
    display: "block",
    width: "100%",
    height: "100%",
    objectFit: "contain",
    pointerEvents: "none",
  });
  surface.append(canvas);
  const stats = document.createElement("div");
  Object.assign(stats.style, {
    position: "fixed",
    top: "max(8px, env(safe-area-inset-top))",
    left: "max(8px, env(safe-area-inset-left))",
    padding: "2px 6px",
    borderRadius: "4px",
    background: "rgba(0,0,0,0.6)",
    color: "#fff",
    font: "11px ui-monospace, monospace",
    fontVariantNumeric: "tabular-nums",
    pointerEvents: "none",
    display: configuration.showStats ? "block" : "none",
  });
  document.body.replaceChildren(surface, stats);
  // iOS pinch and double-tap gestures are not pointer events; touch-action alone misses them.
  for (const type of ["gesturestart", "gesturechange", "dblclick"]) {
    document.addEventListener(type, (event) => event.preventDefault(), { passive: false });
  }
  document.addEventListener("touchmove", (event) => event.preventDefault(), { passive: false });

  const client = createStudioPlayClient(
    configuration.access,
    canvas,
    {
      onStatus: (status, detail) => {
        if (active?.stream === client) post({ type: "status", status, detail });
      },
      onInputConnected: (connected) => {
        if (active?.stream === client) post({ type: "input", connected });
      },
      onStats: (next) => {
        if (active?.stream !== client) return;
        if (configuration.showStats) {
          stats.textContent = `${next.fps} fps · ${next.ageMs ?? "–"} ms · ping ${next.pingMs ?? "–"} ms`;
        }
        if (configuration.reportStats) post({ type: "stats", ...next });
      },
      refreshAccess: () =>
        new Promise<DeviceHubAccess>((resolve, reject) => {
          accessRequest?.reject();
          accessRequest = { resolve, reject };
          post({ type: "access" });
        }),
    },
    { resolve: keepMarked },
  );
  active = { stream: client, unbind: bindStudioPlayInput(surface, client) };
  window.addEventListener("pagehide", stop, { once: true });
  client.start();
}
