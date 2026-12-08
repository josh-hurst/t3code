import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  studioPlayRequestSettled,
  studioPlayScreen,
  studioPlayStartFailureMessage,
  studioPlayView,
  type StudioPlayRequest,
} from "@t3tools/client-runtime/state/studioPlay";
import type { ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { ActivityIcon, Gamepad2 } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { m } from "~/i18n/messages";
import { randomUUID } from "~/lib/utils";
import {
  rightPanelHostRef,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "~/rightPanelStore";
import { useEnvironmentQuery } from "~/state/query";
import {
  renewStudioPlayAccess,
  studioPlayEnvironment,
  subscribeStudioPlayStart,
  useStudioPlayAccess,
} from "~/state/studioPlay";
import { useAtomCommand } from "~/state/use-atom-command";

import { StudioPlayView } from "./StudioPlayView";

/** The thread's Roblox Studio playtest: start it, watch it, play it, stop it. */
export function StudioPlayPanel(props: {
  readonly threadRef: ScopedThreadRef;
  readonly projectId: ProjectId;
  readonly visible: boolean;
}) {
  const { threadRef, projectId } = props;
  const { environmentId } = threadRef;
  const gt = useGT();
  const resolve = useMessages();
  const state = useEnvironmentQuery(
    studioPlayEnvironment.state({ environmentId, input: {} }),
    resolve,
  );
  const start = useAtomCommand(studioPlayEnvironment.start, { reportFailure: false });
  const stop = useAtomCommand(studioPlayEnvironment.stop, { reportFailure: false });
  const [request, setRequest] = useState<StudioPlayRequest>({ kind: "none" });
  const [showStats, setShowStats] = useState(false);

  if (studioPlayRequestSettled(request, state.data)) setRequest({ kind: "none" });
  const view = studioPlayView(request, state.data, projectId);

  const requestStart = async () => {
    setRequest({ kind: "sending" });
    const result = await start({
      environmentId,
      input: {
        projectId,
        threadId: threadRef.threadId,
        screen: studioPlayScreen(window.innerWidth, window.innerHeight),
      },
    });
    setRequest(
      result._tag === "Success"
        ? { kind: "sent", startedAt: result.value.startedAt }
        : {
            kind: "failed",
            message: studioPlayStartFailureMessage(squashAtomCommandFailure(result), m),
          },
    );
  };
  const requestStop = () => {
    setRequest({ kind: "none" });
    void stop({ environmentId, input: {} });
  };

  const startRequested = useEffectEvent(() => void requestStart());
  // Closing the tab stops the playtest; hiding it, or leaving the thread, lets the server's
  // idle timeout stop it. Stop is not scoped to a project, so another project's is left alone.
  const unmounted = useEffectEvent(() => {
    const panel = selectThreadRightPanelState(
      useRightPanelStore.getState().byThreadKey,
      rightPanelHostRef(threadRef),
    );
    if (panel.surfaces.some((surface) => surface.kind === "studio-play")) return;
    const session = state.data?.session ?? null;
    const ours =
      session === null
        ? request.kind === "sending" || request.kind === "sent"
        : session.projectId === projectId;
    if (ours) void stop({ environmentId, input: {} });
  });
  const threadKey = scopedThreadKey(threadRef);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for the command palette's start request and stops the playtest when the tab is closed
  useEffect(() => {
    const unsubscribe = subscribeStudioPlayStart(threadKey, startRequested);
    return () => {
      unsubscribe();
      unmounted();
    };
  }, [threadKey]);

  const active = view.kind === "starting" || view.kind === "waiting" || view.kind === "live";
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b px-3">
        <Gamepad2 className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {view.kind === "live" ? (
            <T>Playing in Roblox Studio</T>
          ) : view.kind === "starting" || view.kind === "waiting" ? (
            <T>Starting playtest…</T>
          ) : view.kind === "stopping" ? (
            <T>Stopping playtest…</T>
          ) : (
            <T>Studio playtest</T>
          )}
        </span>
        {view.kind === "live" ? (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={showStats ? gt`Hide stream stats` : gt`Show stream stats`}
            aria-pressed={showStats}
            title={showStats ? gt`Hide stream stats` : gt`Show stream stats`}
            onClick={() => setShowStats(!showStats)}
          >
            <ActivityIcon />
          </Button>
        ) : null}
        {active ? (
          <Button size="compact" variant="outline" onClick={requestStop}>
            <T>Stop</T>
          </Button>
        ) : null}
      </div>
      {view.kind === "live" && props.visible ? (
        <LiveStudioPlay threadRef={threadRef} showStats={showStats} />
      ) : (
        <div
          role="status"
          className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-3 text-center"
        >
          <div className="flex max-w-sm items-center gap-2 text-xs text-muted-foreground">
            {active || view.kind === "stopping" ? <Spinner size="xs" /> : null}
            <span className="whitespace-pre-line break-words">
              {view.kind === "starting"
                ? gt`Starting playtest…`
                : view.kind === "waiting"
                  ? gt`Roblox Studio is in use by an agent. Waiting for it…`
                  : view.kind === "stopping"
                    ? gt`Stopping playtest…`
                    : view.kind === "live"
                      ? gt`Playing in Roblox Studio`
                      : view.kind === "failed"
                        ? (view.detail ?? gt`The playtest stopped unexpectedly.`)
                        : view.kind === "error"
                          ? view.message
                          : view.kind === "busy"
                            ? gt`Another project's playtest is running. Stop it first.`
                            : gt`Play this game in Roblox Studio on the Mac and control it from here.`}
            </span>
          </div>
          {view.kind === "idle" ? (
            <Button size="sm" onClick={() => void requestStart()}>
              <T>Start playtest</T>
            </Button>
          ) : view.kind === "failed" || view.kind === "error" || view.kind === "busy" ? (
            <Button size="sm" variant="outline" onClick={() => void requestStart()}>
              <T>Retry</T>
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}

function LiveStudioPlay(props: {
  readonly threadRef: ScopedThreadRef;
  readonly showStats: boolean;
}) {
  const { environmentId } = props.threadRef;
  const [viewer] = useState(randomUUID);
  const access = useStudioPlayAccess(environmentId, viewer);
  if (access === null) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center gap-2 px-3 text-xs text-muted-foreground">
        <Spinner size="xs" />
        <T>Connecting to Studio…</T>
      </div>
    );
  }
  return (
    <StudioPlayView
      className="flex-1"
      access={access}
      refreshAccess={() => renewStudioPlayAccess(environmentId)}
      showStats={props.showStats}
    />
  );
}
