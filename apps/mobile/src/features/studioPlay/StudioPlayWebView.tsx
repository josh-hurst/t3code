import studioPlayStreamScript from "@t3tools/mobile-studio-play-stream";
import type { DeviceHubAccess } from "@t3tools/client-runtime/device/hub-access";
import { isMarked, type Marked } from "@t3tools/client-runtime/errors";
import type { StudioPlayStats, StudioPlayStatus } from "@t3tools/client-runtime/studio-play/client";
import { msg, useGT, useMessages } from "gt-react-native";
import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Platform, View } from "react-native";
import { WebView } from "react-native-webview";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import type { MessageResolver } from "../../i18n/messages";

import {
  studioPlayBaseUrl,
  studioPlayDocument,
  studioPlayMessage,
  type StudioPlayConfiguration,
} from "./studio-play-document";

function detailText(detail: Marked, resolve: MessageResolver): string {
  if (typeof detail === "string") return detail;
  return resolve({
    ...detail,
    values: Object.fromEntries(
      Object.entries(detail.values).map(([name, value]) => [
        name,
        typeof value === "object" && isMarked(value) ? detailText(value, resolve) : value,
      ]),
    ),
  });
}

export interface StudioPlayWebViewProps {
  /** The `/api/studio-play` access; its socket is `${access.wsBase}/ws`. */
  readonly access: DeviceHubAccess;
  /** A fresh access for each reconnect, since a `wsTicket` is single-use. */
  readonly onRefreshAccess: () => Promise<DeviceHubAccess>;
  readonly colors: { readonly background: string };
  readonly showStats?: boolean;
  readonly onStatus?: (status: StudioPlayStatus, detail?: string) => void;
  readonly onInputConnected?: (connected: boolean) => void;
  /** Twice a second while connected; omit it to keep the stats off the bridge. */
  readonly onStats?: (stats: StudioPlayStats) => void;
}

interface ViewState {
  readonly status: StudioPlayStatus;
  readonly detail: string | null;
  readonly hasFrame: boolean;
  readonly inputConnected: boolean;
}

const INITIAL_STATE: ViewState = {
  status: "connecting",
  detail: null,
  hasFrame: false,
  inputConnected: false,
};

/** A Studio playtest in a WebView that decodes it; every finger is its own touch. */
export function StudioPlayWebView(props: StudioPlayWebViewProps) {
  const gt = useGT();
  const m = useMessages();
  const webView = useRef<WebView<object>>(null);
  const active = useRef(false);
  const processRetried = useRef(false);
  // The first access is in the document; later ones are injected, so it must not reload on them.
  const [initialAccess, setInitialAccess] = useState(props.access);
  const [generation, setGeneration] = useState(0);
  const [state, setState] = useState(INITIAL_STATE);

  const configuration = JSON.stringify({
    access: initialAccess,
    background: props.colors.background,
    showStats: props.showStats === true,
    reportStats: props.onStats !== undefined,
    labels: { screen: gt`Studio playtest` },
  } satisfies StudioPlayConfiguration);
  const source = {
    html: studioPlayDocument(
      configuration,
      studioPlayStreamScript,
      gt`Studio Play viewer stopped unexpectedly.`,
    ),
    baseUrl: studioPlayBaseUrl(Platform.OS),
  };

  const inject = (script: string) => webView.current?.injectJavaScript(`${script}; true;`);
  const update = (patch: Partial<ViewState>) => setState((current) => ({ ...current, ...patch }));
  const setInput = (connected: boolean) => {
    update({ inputConnected: connected });
    props.onInputConnected?.(connected);
  };
  const answerAccessRequest = () => {
    props.onRefreshAccess().then(
      (access) => {
        if (active.current)
          inject(`window.T3StudioPlayStream?.setAccess(${JSON.stringify(access)})`);
      },
      () => {
        if (active.current) inject("window.T3StudioPlayStream?.setAccess(null)");
      },
    );
  };
  /** A new document with a fresh access. */
  const reload = () => {
    setInput(false);
    props.onRefreshAccess().then(
      (access) => {
        if (!active.current) return;
        setInitialAccess(access);
        setGeneration((value) => value + 1);
      },
      () => {
        if (active.current)
          update({ status: "error", detail: m(msg("Could not connect to Studio Play.")) });
      },
    );
  };

  const resetInput = useEffectEvent(() => props.onInputConnected?.(false));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops the WebView's socket and decoder when this view unmounts
  useLayoutEffect(() => {
    active.current = true;
    const view = webView.current;
    return () => {
      active.current = false;
      view?.injectJavaScript("window.T3StudioPlayStream?.stop(); true;");
      resetInput();
    };
  }, []);

  const processTerminated = () => {
    if (!active.current) return;
    if (processRetried.current) {
      setInput(false);
      update({ status: "error", detail: gt`Studio Play viewer stopped. Reconnect to try again.` });
      return;
    }
    processRetried.current = true;
    reload();
  };

  const { status, detail, hasFrame, inputConnected } = state;
  const background = props.colors.background;
  return (
    <View className="flex-1" style={{ backgroundColor: background }}>
      <WebView<object>
        key={generation}
        ref={webView}
        source={source}
        originWhitelist={["*"]}
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        nestedScrollEnabled={false}
        textInteractionEnabled={false}
        allowsLinkPreview={false}
        dataDetectorTypes="none"
        setBuiltInZoomControls={false}
        setDisplayZoomControls={false}
        mixedContentMode="always"
        allowUniversalAccessFromFileURLs
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        setSupportMultipleWindows={false}
        style={{ flex: 1, backgroundColor: background }}
        onError={() => update({ status: "error", detail: gt`Studio Play viewer could not load.` })}
        onContentProcessDidTerminate={processTerminated}
        onRenderProcessGone={processTerminated}
        onShouldStartLoadWithRequest={(request) =>
          request.url === "about:blank" || request.url === source.baseUrl
        }
        onMessage={(event) => {
          if (!active.current) return;
          const message = studioPlayMessage(event.nativeEvent.data);
          if (!message) return;
          if (message.type === "access") answerAccessRequest();
          else if (message.type === "input") setInput(message.connected);
          else if (message.type === "stats") props.onStats?.(message.stats);
          else {
            const text = message.detail === undefined ? undefined : detailText(message.detail, m);
            if (message.status === "streaming") processRetried.current = false;
            setState((current) => ({
              ...current,
              status: message.status,
              detail: text ?? null,
              hasFrame: current.hasFrame || message.status === "streaming",
            }));
            props.onStatus?.(message.status, text);
          }
        }}
      />
      {status === "streaming" && !inputConnected ? (
        <StudioPlayNotice>{gt`Waiting for Studio input…`}</StudioPlayNotice>
      ) : null}
      {status === "connecting" && hasFrame ? (
        <StudioPlayNotice>{detail ?? gt`Reconnecting…`}</StudioPlayNotice>
      ) : null}
      {status === "error" || (status === "connecting" && !hasFrame) ? (
        <View
          className="absolute inset-0 items-center justify-center gap-4 px-6"
          style={{ backgroundColor: background }}
        >
          {status === "connecting" ? <AppActivityIndicator colorClassName="accent-icon" /> : null}
          <AppText
            accessibilityLiveRegion="polite"
            className="text-center text-sm text-foreground-muted"
          >
            {status === "error" ? (detail ?? gt`Studio Play stopped.`) : gt`Connecting to Studio…`}
          </AppText>
          {status === "error" ? (
            <View className="items-center">
              <Button
                label={gt`Reconnect`}
                tone="secondary"
                onPress={() => {
                  processRetried.current = false;
                  update({ status: "connecting", detail: null });
                  reload();
                }}
              />
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function StudioPlayNotice(props: { readonly children: string }) {
  return (
    <View pointerEvents="none" className="absolute inset-x-0 bottom-0 items-center p-3">
      <AppText className="rounded-md bg-background/85 px-2 py-1 text-xs text-foreground-muted">
        {props.children}
      </AppText>
    </View>
  );
}
