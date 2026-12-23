import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import {
  discoveryShortfall,
  ideaHeat,
  ideaIsChecked,
} from "@t3tools/client-runtime/state/discovery";
import {
  DISCOVERY_AT_MOST,
  discoveryAttention,
  type DiscoveryBoard,
  type DiscoveryIdea,
  type DiscoveryRunning,
} from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import { part, plural, T, useGT, useMessages } from "gt-react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  ideaSummary,
  isUnchecked,
  kindLabel,
  moodLabel,
  statusLabel,
  statusTone,
} from "./discoveryBoard.logic";
import { AttentionDial } from "./DiscoveryDial";
import { DiscoveryEffort } from "./DiscoveryEffort";
import { HeatMark, heatText, HeatTrail, MomentIcon } from "./DiscoveryHeat";
import type { DiscoveryActions } from "./useDiscoveryActions";

const ROW_TINT = [
  "",
  "",
  "",
  "bg-linear-to-r from-amber-500/8 to-transparent to-60%",
  "bg-linear-to-r from-orange-500/12 to-transparent to-70%",
  "bg-linear-to-r from-fuchsia-500/14 via-orange-500/8 to-transparent",
] as const;

/** How a direction feels to whoever is on it, in words, bars and color. */
export function DirectionMood({ idea }: { readonly idea: DiscoveryIdea }) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const { pulse } = idea;
  const heat = ideaHeat(idea);
  const checked = ideaIsChecked(idea);
  if (pulse === undefined || heat === undefined) {
    return (
      <span className="flex items-center gap-2 text-xs text-muted-foreground">
        <HeatMark heat={undefined} />
        {gt`No word from the researchers yet`}
      </span>
    );
  }
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
      <HeatMark heat={heat} />
      <span className={cn("inline-flex items-center gap-1 text-sm font-semibold", heatText[heat])}>
        <MomentIcon momentum={pulse.momentum} className="size-3.5" />
        {m(moodLabel(pulse.momentum, checked))}
      </span>
      <span className="text-muted-foreground">
        {formatRelativeTimeLabel(pulse.at, m, now)}
        {!checked && isUnchecked({ kind: "update", heat, momentum: pulse.momentum })
          ? ` · ${gt`not checked yet`}`
          : null}
      </span>
    </span>
  );
}

function Direction({
  idea,
  board,
  running,
  actions,
  open,
}: {
  readonly idea: DiscoveryIdea;
  readonly board: DiscoveryBoard;
  /** Everything at work on the board. */
  readonly running: ReadonlyArray<DiscoveryRunning>;
  readonly actions: DiscoveryActions;
  readonly open: (ideaId: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { pulse, waiting, state, trail } = idea;
  const { atOnce, atMost = DISCOVERY_AT_MOST } = board.engine;
  const own = running.filter((row) => row.ideaId === idea.id && !row.idle && !row.unreachable);
  const missing = discoveryShortfall(idea, board, running);
  const attention = discoveryAttention(idea, board.engine);
  const more = Math.min(atMost, atOnce + missing);
  const say = pulse?.say ?? ideaSummary(idea);
  return (
    <li className={cn("px-4 py-3 text-sm", ROW_TINT[ideaHeat(idea) ?? 0])}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-72">
          <DirectionMood idea={idea} />
          <button
            type="button"
            onClick={() => open(idea.id)}
            className="mt-1 block cursor-pointer text-left font-semibold underline-offset-2 wrap-anywhere hover:underline"
          >
            {idea.title}
          </button>
        </div>
        <AttentionDial
          name={idea.title}
          value={attention}
          canOperate={actions.canOperate}
          change={(to) => actions.tune.idea(idea.id, to)}
        />
      </div>
      {say ? <p className="mt-0.5 line-clamp-3 text-foreground/80 wrap-anywhere">{say}</p> : null}
      {pulse?.outlook ? (
        <p className="mt-1 line-clamp-2 text-muted-foreground wrap-anywhere">
          {gt`Where it is heading: ${{ outlook: pulse.outlook }}`}
        </p>
      ) : null}
      {own.length > 0 ? (
        <ul className="mt-1.5 space-y-0.5 text-xs">
          {own.map((row) => (
            <li key={row.id} className="flex min-w-0 items-center gap-1.5">
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  row.asks ? "bg-warning" : "bg-success",
                )}
              />
              <span className="shrink-0 font-medium">
                {row.model ? formatModelSlugName(row.model) : m(kindLabel[row.kind])}
              </span>
              <span className="min-w-0 truncate text-muted-foreground">
                {row.asks
                  ? gt`asks you something`
                  : row.windingDown
                    ? gt`finishing up`
                    : (row.doing ?? m(kindLabel[row.kind]))}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        {own.length === 0 || state === "checking" ? (
          <Badge variant={statusTone(idea)}>{m(statusLabel(idea))}</Badge>
        ) : null}
        <span>
          <DiscoveryEffort idea={idea} />
          {waiting?.until
            ? ` · ${gt`until ${{ when: formatDateTimeTimestamp(waiting.until, timestampFormat) }}`}`
            : null}
        </span>
        {trail && trail.length > 1 ? (
          <span className="flex items-center gap-1.5">
            <T>Lately</T>
            <HeatTrail trail={trail} />
          </span>
        ) : null}
        {missing > 0 && (attention === "more" || attention === "all_in") ? (
          <span className="flex flex-wrap items-center gap-2 text-foreground">
            {gt`${plural(
              { count: missing },
              {
                one: part`1 more waits for a free place`,
                other: part`${{ count: missing }} more wait for a free place`,
              },
            )}`}
            {more > atOnce ? (
              <Button
                size="xs"
                variant="outline"
                disabled={!actions.canOperate}
                onClick={() => void actions.tune.atOnce(more)}
              >
                {gt`Let ${{ count: more }} run at once`}
              </Button>
            ) : null}
          </span>
        ) : null}
      </div>
    </li>
  );
}

/** Every direction somebody has worked on and nobody has closed, the hottest on top. */
export function DiscoveryDirections({
  ideas,
  ...rest
}: {
  readonly ideas: ReadonlyArray<DiscoveryIdea>;
  readonly board: DiscoveryBoard;
  readonly running: ReadonlyArray<DiscoveryRunning>;
  readonly actions: DiscoveryActions;
  readonly open: (ideaId: string) => void;
}) {
  return (
    <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border bg-card">
      {ideas.map((idea) => (
        <Direction key={idea.id} idea={idea} {...rest} />
      ))}
    </ul>
  );
}
