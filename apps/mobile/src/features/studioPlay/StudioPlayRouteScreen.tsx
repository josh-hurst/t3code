import {
  studioPlayRequestSettled,
  studioPlayScreen,
  studioPlayStartFailureMessage,
  studioPlayView,
  type StudioPlayRequest,
} from "@t3tools/client-runtime/state/studioPlay";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { StudioPlayStats } from "@t3tools/client-runtime/studio-play/client";
import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { requireOptionalNativeModule } from "expo";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ControlPill } from "../../components/ui/ControlPill";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { SheetCloseButton } from "../../components/ui/SheetHeader";
import { m } from "../../i18n/messages";
import { useAppForeground } from "../../lib/appState";
import { uuidv4 } from "../../lib/uuid";
import { useEnvironmentQuery } from "../../state/query";
import {
  renewStudioPlayAccess,
  studioPlayEnvironment,
  useStudioPlayAccess,
} from "../../state/studioPlay";
import { useAtomCommand } from "../../state/use-atom-command";
import { StudioPlayWebView } from "./StudioPlayWebView";

const GAME_BACKGROUND = "#000000";

const nativeControls = requireOptionalNativeModule<{
  readonly setLandscapeAllowed?: (allowed: boolean) => void;
}>("T3NativeControls");

type StudioPlayRouteScreenProps = StaticScreenProps<{
  readonly environmentId: string;
  readonly threadId: string;
  readonly projectId: string;
}>;

export function StudioPlayRouteScreen({ route }: StudioPlayRouteScreenProps) {
  const navigation = useNavigation();
  const onClose = () => navigation.goBack();
  // The app is portrait-only on iPhone, and iOS aborts presenting a landscape-only screen there, so
  // landscape is allowed during the first render, before the native screen is presented.
  useState(() => nativeControls?.setLandscapeAllowed?.(true));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- returns the app to portrait-only when the player closes
  useEffect(() => () => nativeControls?.setLandscapeAllowed?.(false), []);
  const { environmentId, threadId, projectId } = route.params;
  const isBlankLink = [environmentId, threadId, projectId].some(
    (value) => (value ?? "").trim().length === 0,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pops a deep-linked route with a blank environment, thread or project off the navigator
  useEffect(() => {
    if (isBlankLink) onClose();
  }, [isBlankLink, onClose]);
  if (isBlankLink) return null;
  return (
    <StudioPlayScreen
      environmentId={EnvironmentId.make(environmentId)}
      threadId={ThreadId.make(threadId)}
      projectId={ProjectId.make(projectId)}
      onClose={onClose}
    />
  );
}

function StudioPlayScreen(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly onClose: () => void;
}) {
  const { environmentId, threadId, projectId } = props;
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const state = useEnvironmentQuery(studioPlayEnvironment.state({ environmentId, input: {} }));
  const start = useAtomCommand(studioPlayEnvironment.start, { reportFailure: false });
  const stop = useAtomCommand(studioPlayEnvironment.stop, { reportFailure: false });
  // The mount starts a playtest, so the first frame already shows it starting.
  const [request, setRequest] = useState<StudioPlayRequest>({ kind: "sending" });
  const [showStats, setShowStats] = useState(false);
  const [stats, setStats] = useState<StudioPlayStats | null>(null);

  if (studioPlayRequestSettled(request, state.data)) setRequest({ kind: "none" });
  const view = studioPlayView(request, state.data, projectId);

  const sendStart = () =>
    start({
      environmentId,
      input: { projectId, threadId, screen: studioPlayScreen(window.width, window.height) },
    });
  const settleStart = (result: Awaited<ReturnType<typeof sendStart>>) =>
    setRequest(
      result._tag === "Success"
        ? { kind: "sent", startedAt: result.value.startedAt }
        : {
            kind: "failed",
            message: studioPlayStartFailureMessage(squashAtomCommandFailure(result), m),
          },
    );
  const retry = () => {
    setRequest({ kind: "sending" });
    void sendStart().then(settleStart);
  };

  const begin = useEffectEvent(sendStart);
  const begun = useEffectEvent(settleStart);
  // Stop is not scoped to a project, so another project's playtest must be left running.
  const end = useEffectEvent(() => {
    const session = state.data?.session ?? null;
    const ours =
      session === null
        ? request.kind === "sending" || request.kind === "sent"
        : session.projectId === projectId;
    if (ours) void stop({ environmentId, input: {} });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the playtest on the Mac when the screen opens (the server returns this project's running one) and stops it when the screen closes
  useEffect(() => {
    void begin().then(begun);
    return () => end();
  }, []);

  const live = view.kind === "live";
  return (
    <View className="flex-1" style={{ backgroundColor: GAME_BACKGROUND }}>
      {live && focused && foreground ? (
        <LiveStudioPlay
          environmentId={environmentId}
          onStats={(next) => {
            if (showStats) setStats(next);
          }}
        />
      ) : (
        <View className="flex-1 items-center justify-center gap-4 px-6">
          {view.kind === "starting" ||
          view.kind === "waiting" ||
          view.kind === "stopping" ||
          view.kind === "live" ? (
            <AppActivityIndicator color="#ffffff" />
          ) : null}
          <AppText
            accessibilityLiveRegion="polite"
            selectable={view.kind === "failed" || view.kind === "error"}
            className="text-center text-sm text-white/70"
          >
            {view.kind === "starting"
              ? gt`Starting playtest…`
              : view.kind === "waiting"
                ? gt`Roblox Studio is in use by an agent. Waiting for it…`
                : view.kind === "stopping"
                  ? gt`Stopping playtest…`
                  : view.kind === "live"
                    ? gt`Connecting to Studio…`
                    : view.kind === "failed"
                      ? (view.detail ?? gt`The playtest stopped unexpectedly.`)
                      : view.kind === "error"
                        ? view.message
                        : view.kind === "busy"
                          ? gt`Another project's playtest is running. Stop it first.`
                          : gt`The playtest has stopped.`}
          </AppText>
          {view.kind === "failed" ||
          view.kind === "error" ||
          view.kind === "busy" ||
          view.kind === "idle" ? (
            <View className="items-center">
              <Button
                label={view.kind === "idle" ? gt`Start playtest` : gt`Retry`}
                tone="secondary"
                onPress={retry}
              />
            </View>
          ) : null}
        </View>
      )}
      <View
        pointerEvents="box-none"
        className="absolute items-end gap-1"
        style={{ top: Math.max(insets.top, 8), right: Math.max(insets.right, 8) }}
      >
        <GlassSurface className="flex-row items-center gap-1 p-1">
          {live ? (
            <ControlPill
              accessibilityLabel={showStats ? gt`Hide stream stats` : gt`Show stream stats`}
              icon="chart.bar.xaxis"
              onPress={() => {
                setShowStats(!showStats);
                setStats(null);
              }}
            />
          ) : null}
          <SheetCloseButton accessibilityLabel={gt`Close playtest`} onClose={props.onClose} />
        </GlassSurface>
        {live && showStats ? (
          <AppText className="rounded-md bg-black/60 px-2 py-1 font-mono text-2xs text-white tabular-nums">
            {stats === null
              ? "–"
              : gt`${{ fps: stats.fps }} fps · age ${{ age: stats.ageMs ?? "–" }} ms · ping ${{ ping: stats.pingMs ?? "–" }} ms`}
          </AppText>
        ) : null}
      </View>
    </View>
  );
}

function LiveStudioPlay(props: {
  readonly environmentId: EnvironmentId;
  readonly onStats: (stats: StudioPlayStats) => void;
}) {
  const gt = useGT();
  const [viewer] = useState(uuidv4);
  const { access, error, refresh } = useStudioPlayAccess(props.environmentId, viewer);
  if (access) {
    return (
      <StudioPlayWebView
        access={access}
        onRefreshAccess={() => renewStudioPlayAccess(props.environmentId)}
        colors={{ background: GAME_BACKGROUND }}
        onStats={props.onStats}
      />
    );
  }
  return (
    <View className="flex-1 items-center justify-center gap-4 px-6">
      {error ? (
        <>
          <AppText selectable className="text-center text-sm text-white/70">
            {error}
          </AppText>
          <View className="items-center">
            <Button label={gt`Retry`} tone="secondary" onPress={refresh} />
          </View>
        </>
      ) : (
        <>
          <AppActivityIndicator color="#ffffff" />
          <AppText className="text-sm text-white/70">{gt`Connecting to Studio…`}</AppText>
        </>
      )}
    </View>
  );
}
