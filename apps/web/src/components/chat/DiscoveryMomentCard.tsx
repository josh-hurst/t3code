import type { DiscoveryNews, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import { Link } from "@tanstack/react-router";
import { T, useMessages } from "gt-react";
import { ArrowUpRightIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { useDiscoveryBoardRefs } from "../../state/discovery";
import { useThreadShell } from "../../state/entities";
import { isUnchecked, newsTitle } from "../discovery/discoveryBoard.logic";
import { DiscoveryConfetti } from "../discovery/DiscoveryConfetti";
import { ConversationLink } from "../discovery/DiscoveryConversations";
import { heatSurface, MomentIcon, momentText } from "../discovery/DiscoveryHeat";

const JUST_NOW_MS = 20_000;
/** Scrolling away and back mounts a row again, which is no second breakthrough. */
const celebrated = new Set<string>();
const isFresh = ({ id, at, kind, heat }: DiscoveryNews) => {
  if (celebrated.has(id) || (heat < 4 && kind !== "found")) return false;
  celebrated.add(id);
  return Math.abs(Date.now() - Date.parse(at)) < JUST_NOW_MS;
};

/** A moment in the research as it reached this chat, in the researcher's own words. */
export function DiscoveryMomentCard({
  news,
  environmentId,
  threadId,
}: {
  readonly news: DiscoveryNews;
  readonly environmentId: EnvironmentId;
  /** The chat it is shown in. */
  readonly threadId: ThreadId;
}) {
  const m = useMessages();
  const [fresh] = useState(() => isFresh(news));
  const projectId = useThreadShell({ environmentId, threadId })?.projectId;
  const hasBoard = useDiscoveryBoardRefs().some(
    (board) => board.environmentId === environmentId && board.projectId === projectId,
  );
  const { heat, kind, momentum, model, title } = news;
  return (
    <div
      data-v2-item-type="system_notice"
      className={cn("relative my-1.5 min-w-0 rounded-xl border px-4 py-3", heatSurface[heat])}
    >
      {fresh ? <DiscoveryConfetti contained /> : null}
      <p className={cn("flex items-center gap-1.5 text-sm font-semibold", momentText(news))}>
        <MomentIcon kind={kind} momentum={momentum} className="size-4" />
        {m(newsTitle(news))}
      </p>
      <p
        dir="auto"
        className={cn(
          "mt-1 wrap-anywhere text-foreground",
          heat >= 4 ? "text-lg font-semibold text-balance" : "text-sm",
        )}
      >
        {news.say}
      </p>
      <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
        {hasBoard && projectId ? (
          <Link
            to="/discovery"
            search={{ env: environmentId, project: projectId, idea: news.ideaId }}
            className="font-medium text-foreground underline-offset-2 wrap-anywhere hover:underline"
          >
            {title}
          </Link>
        ) : (
          <span className="wrap-anywhere">{title}</span>
        )}
        {model ? <span>· {formatModelSlugName(model)}</span> : null}
        {isUnchecked(news) ? (
          <span>
            · <T>its own word, not checked yet</T>
          </span>
        ) : null}
        {news.threadId && news.threadId !== threadId ? (
          <ConversationLink
            via={environmentId}
            environmentId={news.environmentId ?? environmentId}
            id={news.threadId}
            title={title}
            className="ml-auto inline-flex items-center gap-0.5 hover:text-foreground"
          >
            <T>Thread</T>
            <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
          </ConversationLink>
        ) : null}
      </p>
    </div>
  );
}
