import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import type { DiscoveryNews } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { isUnchecked, newsTitle } from "./discoveryBoard.logic";
import { MomentIcon, momentText } from "./DiscoveryHeat";

const SHOWN = 6;

/** Every moment as it happened, good and bad, the newest first. */
export function DiscoveryFeed({
  news,
  through,
  open,
}: {
  readonly news: ReadonlyArray<DiscoveryNews>;
  /** When the owner last looked. What came after is marked. */
  readonly through: number;
  readonly open: (ideaId: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const [all, setAll] = useState(false);
  return (
    <>
      <ol className="divide-y divide-border/60 overflow-hidden rounded-xl border bg-card">
        {news.slice(0, all ? undefined : SHOWN).map((item) => (
          <li key={item.id} className="motion-safe:animate-step-in">
            <button
              type="button"
              onClick={() => open(item.ideaId)}
              className="block w-full cursor-pointer px-4 py-2.5 text-left text-sm outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <span className="flex items-center gap-1.5 text-xs">
                <MomentIcon
                  kind={item.kind}
                  momentum={item.momentum}
                  className={cn("size-3.5", momentText(item))}
                />
                <span className={cn("min-w-0 flex-1 truncate font-semibold", momentText(item))}>
                  {m(newsTitle(item))}
                </span>
                {Date.parse(item.at) > through ? (
                  <span
                    role="img"
                    aria-label={gt`New`}
                    className="size-1.5 shrink-0 rounded-full bg-primary"
                  />
                ) : null}
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  {formatRelativeTimeLabel(item.at, m, now)}
                </span>
              </span>
              <span
                className={cn(
                  "mt-0.5 block wrap-anywhere",
                  item.heat >= 3 ? "font-medium" : "text-foreground/80",
                )}
              >
                {item.say}
              </span>
              <span className="mt-0.5 flex gap-1 text-xs text-muted-foreground">
                <span className="truncate">{item.title}</span>
                {isUnchecked(item) ? (
                  <span className="shrink-0">· {gt`not checked yet`}</span>
                ) : null}
              </span>
            </button>
          </li>
        ))}
      </ol>
      {news.length > SHOWN && !all ? (
        <div className="mt-1.5 px-2">
          <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
            {gt`Show ${{ count: news.length - SHOWN }} more`}
          </Button>
        </div>
      ) : null}
    </>
  );
}
