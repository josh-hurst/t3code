import type { DeviceHubAccess } from "@t3tools/client-runtime/device/hub-access";
import {
  createStudioPlayClient,
  type StudioPlayClient,
  type StudioPlayStats,
  type StudioPlayStatus,
} from "@t3tools/client-runtime/studio-play/client";
import { bindStudioPlayInput } from "@t3tools/client-runtime/studio-play/input";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";

export interface StudioPlayViewProps {
  /** The `/api/studio-play` access; its socket is `${access.wsBase}/ws`. */
  readonly access: DeviceHubAccess;
  /** A fresh access for each reconnect, since a `wsTicket` is single-use. */
  readonly refreshAccess: () => Promise<DeviceHubAccess>;
  readonly showStats?: boolean;
  readonly onStatus?: (status: StudioPlayStatus, detail?: string) => void;
  readonly onInputConnected?: (connected: boolean) => void;
  readonly className?: string;
}

interface ViewState {
  readonly status: StudioPlayStatus;
  readonly detail: string | undefined;
  readonly hasFrame: boolean;
  readonly inputConnected: boolean;
}

const INITIAL_STATE: ViewState = {
  status: "connecting",
  detail: undefined,
  hasFrame: false,
  inputConnected: false,
};

/** A Roblox Studio playtest, fitted to its container; every pointer and mapped key goes to the game. */
export function StudioPlayView(props: StudioPlayViewProps) {
  const gt = useGT();
  const m = useMessages();
  const [surface, setSurface] = useState<HTMLDivElement | null>(null);
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const statsLine = useRef<HTMLSpanElement>(null);
  const client = useRef<StudioPlayClient | null>(null);
  const [state, setState] = useState(INITIAL_STATE);

  const statusChanged = useEffectEvent((status: StudioPlayStatus, detail?: string) => {
    setState((current) => ({
      ...current,
      status,
      detail,
      hasFrame: current.hasFrame || status === "streaming",
    }));
    props.onStatus?.(status, detail);
  });
  const inputChanged = useEffectEvent((connected: boolean) => {
    setState((current) => ({ ...current, inputConnected: connected }));
    props.onInputConnected?.(connected);
  });
  // Written straight to the DOM: stats arrive twice a second and must not re-render the view.
  const statsChanged = useEffectEvent((stats: StudioPlayStats) => {
    const line = statsLine.current;
    if (!line) return;
    line.textContent = gt`${{ fps: stats.fps }} fps · age ${{ age: stats.ageMs ?? "–" }} ms · ping ${{ ping: stats.pingMs ?? "–" }} ms`;
  });
  const refreshAccess = useEffectEvent(() => props.refreshAccess());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the Studio Play socket, decoder and input listeners for this access and canvas
  useEffect(() => {
    if (!surface || !canvas) return;
    const created = createStudioPlayClient(
      props.access,
      canvas,
      {
        onStatus: statusChanged,
        onInputConnected: inputChanged,
        onStats: statsChanged,
        refreshAccess,
      },
      { resolve: m },
    );
    client.current = created;
    const unbind = bindStudioPlayInput(surface, created, { keyboard: true });
    created.start();
    return () => {
      unbind();
      created.stop();
      if (client.current === created) client.current = null;
    };
  }, [props.access, surface, canvas, m]);

  const { status, detail, hasFrame, inputConnected } = state;
  return (
    <div
      className={cn("relative size-full min-h-0 min-w-0 overflow-hidden bg-black", props.className)}
    >
      <div
        ref={setSurface}
        tabIndex={0}
        role="application"
        aria-label={gt`Studio playtest`}
        className={cn(
          "absolute inset-0 outline-none",
          "after:pointer-events-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring",
        )}
      >
        <canvas ref={setCanvas} className="block size-full object-contain" />
      </div>
      {props.showStats ? (
        <span
          ref={statsLine}
          className="pointer-events-none absolute top-2 left-2 rounded-sm bg-black/60 px-1.5 py-0.5 font-mono text-2xs text-white tabular-nums"
        />
      ) : null}
      {status === "streaming" && !inputConnected ? (
        <StudioPlayNotice>
          <T>Waiting for Studio input…</T>
        </StudioPlayNotice>
      ) : null}
      {status === "connecting" && hasFrame ? (
        <StudioPlayNotice>{detail ?? gt`Reconnecting…`}</StudioPlayNotice>
      ) : null}
      {status === "error" || (status === "connecting" && !hasFrame) ? (
        <div
          role={status === "error" ? "alert" : "status"}
          className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background px-6 text-center"
        >
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {status === "connecting" ? <Spinner size="xs" /> : null}
            <span>
              {status === "error"
                ? (detail ?? gt`Studio Play stopped.`)
                : gt`Connecting to Studio…`}
            </span>
          </div>
          {status === "error" ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                client.current?.stop();
                client.current?.start();
              }}
            >
              <T>Reconnect</T>
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function StudioPlayNotice(props: { readonly children: React.ReactNode }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center p-2">
      <span className="rounded-md bg-background/85 px-2 py-1 text-xs text-muted-foreground">
        {props.children}
      </span>
    </div>
  );
}
