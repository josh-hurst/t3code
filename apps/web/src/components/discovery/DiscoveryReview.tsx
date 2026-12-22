import type { DiscoveryBoard, DiscoveryDirector, EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { BookOpenCheckIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { discoveryEnvironment } from "../../state/discovery";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";

interface ReviewProps {
  readonly board: DiscoveryBoard;
  readonly environmentId: EnvironmentId;
}

export function DiscoveryReview({
  board,
  environmentId,
  history = false,
}: ReviewProps & { readonly history?: boolean }) {
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const director = board.director;
  if (!director || (!director.active && !director.failed && !director.reports.length)) return null;
  return (
    <div className={history ? "flex flex-col gap-1.5" : "mb-3 flex flex-col gap-1.5"}>
      {director.active || director.failed ? (
        <p className="m-0 text-xs text-muted-foreground" role="status">
          {director.active ? (
            <T>An independent review is underway.</T>
          ) : (
            <T>The review ended without a report. Retry from Rules.</T>
          )}
        </p>
      ) : null}
      {director.reports.slice(0, history ? undefined : 1).map((report) => (
        <details key={report.threadId} className="group/report rounded-xl border bg-card px-3 py-2">
          <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 text-xs [&::-webkit-details-marker]:hidden">
            <BookOpenCheckIcon aria-hidden className="size-4 shrink-0 text-primary" />
            <span className="shrink-0 font-semibold">
              <T>Independent review</T>
            </span>
            <span className="order-last w-full min-w-0 truncate @md/discovery:order-none @md/discovery:w-auto @md/discovery:flex-1">
              {report.text.split("\n", 1)[0]?.replace(/[#*_]/g, "")}
            </span>
            <span className="ml-auto shrink-0 text-muted-foreground">
              {formatRelativeTimeLabel(report.at, m, now)}
            </span>
            <ChevronRightIcon
              aria-hidden
              className="size-3.5 shrink-0 text-muted-foreground group-open/report:rotate-90"
            />
          </summary>
          <div className="mt-2 border-t pt-2">
            <ChatMarkdown
              text={report.text}
              environmentId={environmentId}
              cwd={undefined}
              className="text-row-title [overflow-wrap:anywhere]"
            />
            <Button
              size="xs"
              variant="ghost"
              render={
                <Link
                  to="/$environmentId/$threadId"
                  params={{ environmentId, threadId: report.threadId }}
                />
              }
            >
              <T>Open the thread</T>
            </Button>
          </div>
        </details>
      ))}
    </div>
  );
}

export function DiscoveryReviewSettings({
  board,
  environmentId,
  canOperate,
}: ReviewProps & { readonly canOperate: boolean }) {
  const director = board.director;
  const configure = useAtomCommand(discoveryEnvironment.setEnabled);
  const [busy, setBusy] = useState(false);
  const gt = useGT();
  if (!director || !board.goals.length) return null;
  const enabled = canOperate && !busy;
  const hasLead = board.goals.some((goal) => !!goal.leadThreadId && !goal.paused);
  const send = async (every?: DiscoveryDirector["every"]) => {
    setBusy(true);
    await configure({
      environmentId,
      input: {
        projectId: board.projectId,
        enabled: true,
        ...(every === undefined ? { reviewNow: true } : { reviewEvery: every }),
      },
    });
    setBusy(false);
  };
  return (
    <section className="flex flex-col gap-2 rounded-xl border bg-card px-4 py-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="m-0 text-sm font-semibold">
          <T>Independent scientific review</T>
        </h3>
        <Button
          size="xs"
          disabled={!enabled || !!director.active || !hasLead}
          onClick={() => void send()}
        >
          <T>Review now</T>
        </Button>
      </div>
      <p className="m-0 text-muted-foreground">
        <T>
          A fresh agent reviews the board and shelf for missed opportunities and weak evidence. Each
          review uses the first active lead’s model and reports directly to you in Updates.
        </T>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <span>
          <T>Review after this many results</T>
        </span>
        <div className="flex items-center gap-1" role="group" aria-label={gt`Review frequency`}>
          {([0, 10, 25, 50] as const).map((every) => (
            <Button
              key={every}
              size="xs"
              variant={director.every === every ? "default" : "ghost"}
              aria-pressed={director.every === every}
              disabled={!enabled || (every > 0 && !hasLead)}
              onClick={() => {
                if (director.every !== every) void send(every);
              }}
            >
              {every || <T>Off</T>}
            </Button>
          ))}
        </div>
        {!hasLead ? (
          <span className="text-muted-foreground">
            <T>Requires an active lead.</T>
          </span>
        ) : director.every > 0 && !director.active ? (
          <span className="text-muted-foreground">
            {gt`${{ left: Math.max(0, director.every - director.progress) }} until the next review`}
          </span>
        ) : null}
      </div>
      <DiscoveryReview history board={board} environmentId={environmentId} />
    </section>
  );
}
