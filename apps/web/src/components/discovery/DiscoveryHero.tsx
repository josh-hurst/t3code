import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import type { DiscoveryMood } from "@t3tools/client-runtime/state/discovery";
import { formatModelSlugName } from "@t3tools/shared/model";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { ArrowUpRightIcon, FlameIcon, SnowflakeIcon, TrendingUpIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { isUnchecked, newsTitle } from "./discoveryBoard.logic";
import { DiscoveryConfetti } from "./DiscoveryConfetti";
import { ConversationLink } from "./DiscoveryConversations";
import { heatSurface, heatText, MomentIcon, momentText } from "./DiscoveryHeat";
import type { DiscoveryActions } from "./useDiscoveryActions";

const SAY_SIZE = ["text-base", "text-lg", "text-lg", "text-xl", "text-2xl", "text-2xl"] as const;

function Tally({ icon, children }: { readonly icon?: ReactNode; readonly children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {icon} {children}
    </span>
  );
}

/** The answer to "how's it going?", in the words of whoever has the most to say. */
export function DiscoveryHero({
  mood,
  returning,
  celebrate,
  agents,
  machines,
  actions,
  open,
}: {
  readonly mood: DiscoveryMood;
  /** The owner looked at this board before, so what is new since then means something. */
  readonly returning: boolean;
  readonly celebrate: boolean;
  readonly agents: number;
  readonly machines: number;
  readonly actions: DiscoveryActions;
  readonly open: (ideaId: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const { headline, unseen, hot, moving, stuck } = mood;
  const { environmentId } = actions;
  const heat = headline?.heat ?? 0;
  return (
    <section
      aria-label={gt`How it is going`}
      className={cn("relative rounded-2xl border px-4 py-4", heatSurface[heat])}
    >
      {headline && celebrate ? <DiscoveryConfetti key={`confetti ${headline.id}`} /> : null}
      {headline ? (
        <div key={headline.id} className="motion-safe:animate-arrive">
          <p
            className={cn(
              "flex flex-wrap items-center gap-x-2 text-sm font-semibold",
              momentText(headline),
            )}
          >
            <MomentIcon kind={headline.kind} momentum={headline.momentum} className="size-4.5" />
            {m(newsTitle(headline))}
            <span className="text-xs font-normal text-muted-foreground">
              {formatRelativeTimeLabel(headline.at, m, now)}
            </span>
          </p>
          <p className={cn("mt-1.5 font-semibold text-balance wrap-anywhere", SAY_SIZE[heat])}>
            {headline.say}
          </p>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
            <button
              type="button"
              onClick={() => open(headline.ideaId)}
              className="cursor-pointer text-left font-medium text-foreground underline-offset-2 wrap-anywhere hover:underline"
            >
              {headline.title}
            </button>
            {headline.model ? <span>· {formatModelSlugName(headline.model)}</span> : null}
            {isUnchecked(headline) ? (
              <span>
                · <T>its own word, not checked yet</T>
              </span>
            ) : null}
            {headline.threadId ? (
              <ConversationLink
                via={environmentId}
                environmentId={headline.environmentId ?? environmentId}
                id={headline.threadId}
                title={headline.title}
                className="ml-auto inline-flex items-center gap-0.5 hover:text-foreground"
              >
                <T>Thread</T>
                <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
              </ConversationLink>
            ) : null}
          </p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {agents > 0
            ? gt`They are at work. The first update shows up here the moment somebody has something to tell.`
            : gt`Nothing to tell yet. What the researchers find shows up here as it happens.`}
        </p>
      )}
      <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border/60 pt-3 text-xs font-medium">
        {hot ? (
          <Tally icon={<FlameIcon aria-hidden="true" className={cn("size-3.5", heatText[4])} />}>
            {gt`${{ count: hot }} hot`}
          </Tally>
        ) : null}
        {moving ? (
          <Tally
            icon={<TrendingUpIcon aria-hidden="true" className={cn("size-3.5", heatText[2])} />}
          >
            {gt`${{ count: moving }} moving`}
          </Tally>
        ) : null}
        {stuck ? (
          <Tally
            icon={<SnowflakeIcon aria-hidden="true" className={cn("size-3.5", heatText[0])} />}
          >
            {gt`${{ count: stuck }} stuck`}
          </Tally>
        ) : null}
        <span className="text-muted-foreground">
          {agents === 0
            ? gt`Nobody at work right now`
            : machines > 1
              ? gt`${{ agents }} agents on ${{ machines }} machines`
              : gt`${plural(
                  { count: agents },
                  { one: part`1 agent at work`, other: part`${{ count: agents }} agents at work` },
                )}`}
        </span>
        {returning && unseen > 0 ? (
          <span className="text-muted-foreground">
            {gt`${plural(
              { count: unseen },
              { one: part`1 update`, other: part`${{ count: unseen }} updates` },
            )} since you last looked`}
          </span>
        ) : null}
      </p>
    </section>
  );
}
