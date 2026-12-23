import {
  DISCOVERY_MAX_LEVEL,
  type DiscoveryHeat,
  type DiscoveryMomentum,
  type DiscoveryNews,
} from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import { T, useGT } from "gt-react";
import {
  CircleSlashIcon,
  FlameIcon,
  FootprintsIcon,
  SnowflakeIcon,
  TrendingDownIcon,
  TrendingUpIcon,
  TriangleAlertIcon,
  TrophyIcon,
  ZapIcon,
} from "lucide-react";

import { cn } from "../../lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { isUnchecked } from "./discoveryBoard.logic";

/**
 * From going nowhere to blazing. The words beside it say the same, so no color is needed to read
 * it.
 */
export const heatText = [
  "text-destructive-foreground",
  "text-sky-700 dark:text-sky-400",
  "text-teal-700 dark:text-teal-400",
  "text-amber-700 dark:text-amber-400",
  "text-orange-700 dark:text-orange-400",
  "text-fuchsia-700 dark:text-fuchsia-400",
] as const satisfies Record<DiscoveryHeat, string>;

const heatFill = [
  "bg-destructive/70",
  "bg-sky-500",
  "bg-teal-500",
  "bg-amber-500",
  "bg-orange-500",
  "bg-fuchsia-500",
] as const satisfies Record<DiscoveryHeat, string>;

export const heatSurface = [
  "bg-card",
  "bg-card",
  "bg-card",
  "border-amber-500/35 bg-linear-to-br from-amber-500/12 to-transparent to-70%",
  "border-orange-500/45 bg-linear-to-br from-orange-500/18 to-amber-500/6",
  "border-fuchsia-500/50 bg-linear-to-br from-fuchsia-500/20 via-orange-500/14 to-amber-500/10",
] as const satisfies Record<DiscoveryHeat, string>;

/** The color of a moment. Setting an idea aside is a choice and no bad news. */
export const momentText = ({ kind, heat }: Pick<DiscoveryNews, "kind" | "heat">) =>
  kind === "set_aside" ? "text-muted-foreground" : heatText[heat];

const MOMENTUM_ICON = {
  setback: TrendingDownIcon,
  stuck: SnowflakeIcon,
  slight: FootprintsIcon,
  steady: TrendingUpIcon,
  major: FlameIcon,
  breakthrough: ZapIcon,
} as const satisfies Record<DiscoveryMomentum, unknown>;

export function MomentIcon({
  kind = "update",
  momentum = "steady",
  className,
}: {
  readonly kind?: DiscoveryNews["kind"] | undefined;
  readonly momentum?: DiscoveryMomentum | undefined;
  readonly className: string;
}) {
  const Icon =
    kind === "found"
      ? TrophyIcon
      : kind === "objection" || kind === "close" || kind === "known"
        ? TriangleAlertIcon
        : kind === "dead" || kind === "set_aside"
          ? CircleSlashIcon
          : MOMENTUM_ICON[momentum];
  return <Icon aria-hidden="true" className={cn("shrink-0", className)} />;
}

/** Who brought the news, how much its question matters and whether anyone has checked it. */
export function MomentFacts({ news }: { readonly news: DiscoveryNews }) {
  const gt = useGT();
  const { model, level } = news;
  return (
    <>
      {model ? <span>· {formatModelSlugName(model)}</span> : null}
      {level ? <span>· {gt`Impact ${{ level }} of ${{ max: DISCOVERY_MAX_LEVEL }}`}</span> : null}
      {isUnchecked(news) ? (
        <span>
          · <T>its own word, not checked yet</T>
        </span>
      ) : null}
    </>
  );
}

const STEPS = [1, 2, 3, 4, 5] as const;
const HEIGHT = ["h-1.5", "h-2", "h-2.5", "h-3", "h-3.5"] as const;

/** Five bars, filled as far as it is hot. One in red goes nowhere, and none is no word yet. */
export function HeatMark({ heat }: { readonly heat: DiscoveryHeat | undefined }) {
  return (
    <span aria-hidden="true" className="inline-flex shrink-0 items-end gap-0.5">
      {STEPS.map((step, index) => (
        <span
          key={step}
          className={cn(
            "w-1 rounded-full",
            HEIGHT[index],
            heat !== undefined && step <= Math.max(heat, 1)
              ? heatFill[heat]
              : "bg-muted-foreground/20",
          )}
        />
      ))}
    </span>
  );
}

/** Not colored by how much the idea matters, or a new judgment of that would repaint the past. */
const TRAIL_BAR = {
  setback: cn(HEIGHT[0], heatFill[0]),
  stuck: cn(HEIGHT[0], heatFill[0]),
  slight: cn(HEIGHT[1], heatFill[2]),
  steady: cn(HEIGHT[2], heatFill[3]),
  major: cn(HEIGHT[3], heatFill[4]),
  breakthrough: cn(HEIGHT[4], heatFill[4]),
} as const satisfies Record<DiscoveryMomentum, string>;

/** How it went lately, one bar for each time the researchers said so. */
export function HeatTrail({ trail }: { readonly trail: ReadonlyArray<DiscoveryMomentum> }) {
  const gt = useGT();
  const label = gt`How it went over the last ${{ count: trail.length }} updates`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span role="img" aria-label={label} className="inline-flex shrink-0 items-end gap-0.5" />
        }
      >
        {trail.map((momentum, index) => (
          <span
            // oxlint-disable-next-line react/no-array-index-key -- the same step repeats and has no identity
            key={index}
            className={cn("w-1.5 rounded-xs", TRAIL_BAR[momentum])}
          />
        ))}
      </TooltipTrigger>
      <TooltipPopup side="top">{label}</TooltipPopup>
    </Tooltip>
  );
}
