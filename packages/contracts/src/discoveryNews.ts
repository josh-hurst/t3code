import * as Schema from "effect/Schema";

import { EnvironmentId, IsoDateTime, ThreadId } from "./baseSchemas.ts";

export const DISCOVERY_MAX_LEVEL = 8;
export const DiscoveryLevel = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: DISCOVERY_MAX_LEVEL }),
);

/** How much an idea matters if it works out. Judged again once there is a checked result. */
export const DiscoverySize = Schema.Struct({ level: DiscoveryLevel, why: Schema.String });
export type DiscoverySize = typeof DiscoverySize.Type;

/**
 * How the work is going in the eyes of whoever is doing it, from worst to best. `setback` is for bad
 * news that took good work to find, which otherwise gets called progress.
 */
export const DiscoveryMomentum = Schema.Literals([
  "setback",
  "stuck",
  "slight",
  "steady",
  "major",
  "breakthrough",
]);
export type DiscoveryMomentum = typeof DiscoveryMomentum.Type;

/** How the researchers feel about an idea, in the words of the last one that said so. */
export const DiscoveryPulse = Schema.Struct({
  at: IsoDateTime,
  momentum: DiscoveryMomentum,
  /** What just happened. */
  say: Schema.String,
  /** Where they think it is heading. */
  outlook: Schema.optionalKey(Schema.String),
});
export type DiscoveryPulse = typeof DiscoveryPulse.Type;

/** What a researcher says about its own work while it is at it. */
export const DiscoveryUpdate = Schema.Struct({
  ...DiscoveryPulse.fields,
  id: Schema.String,
  size: Schema.optionalKey(DiscoverySize),
});
export type DiscoveryUpdate = typeof DiscoveryUpdate.Type;

/** How exciting a moment is, from 0 (bad news) to 5 (big, and it passed a check). */
export const DiscoveryHeat = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }));
export type DiscoveryHeat = 0 | 1 | 2 | 3 | 4 | 5;

/** From here on a moment is announced outside the page it is on. */
export const DISCOVERY_BIG_NEWS = 3;

const HEAT: Record<
  "small" | "solid" | "big" | "giant",
  Record<DiscoveryMomentum, DiscoveryHeat>
> = {
  small: { setback: 0, stuck: 0, slight: 1, steady: 2, major: 2, breakthrough: 3 },
  solid: { setback: 0, stuck: 0, slight: 1, steady: 2, major: 3, breakthrough: 4 },
  big: { setback: 0, stuck: 1, slight: 2, steady: 3, major: 4, breakthrough: 5 },
  giant: { setback: 0, stuck: 1, slight: 3, steady: 3, major: 5, breakthrough: 5 },
};

const UNCHECKED_HEAT = 4;

/** How much is at stake, in the four steps the colors for it use. */
export const discoveryStakes = (level: number | undefined): keyof typeof HEAT =>
  level === undefined || level === 3 || level === 4
    ? "solid"
    : level <= 2
      ? "small"
      : level <= 6
        ? "big"
        : "giant";

/**
 * The same step forward is worth more on a bigger question: inching along is nothing much on a small
 * one and remarkable on one that nobody has moved in decades. The top is kept for what someone
 * other than its author has checked.
 */
export const discoveryHeat = (
  momentum: DiscoveryMomentum,
  level: number | undefined,
  checked: boolean,
): DiscoveryHeat => {
  const heat = HEAT[discoveryStakes(level)][momentum];
  return checked || heat <= UNCHECKED_HEAT ? heat : UNCHECKED_HEAT;
};

/**
 * One moment in the research. `update` is a researcher's own word on how it goes, `claim` a result
 * nobody checked yet, `passed` and `objection` what a reader made of it, `new`, `close` and `known`
 * what the search of published work found. The last three are how an idea ended.
 */
export const DiscoveryNews = Schema.Struct({
  id: Schema.String,
  at: IsoDateTime,
  kind: Schema.Literals([
    "update",
    "claim",
    "passed",
    "objection",
    "new",
    "close",
    "known",
    "found",
    "dead",
    "set_aside",
  ]),
  ideaId: Schema.String,
  /** The idea's title. */
  title: Schema.String,
  /** What happened, in the words of whoever did it. */
  say: Schema.String,
  momentum: Schema.optionalKey(DiscoveryMomentum),
  /** How much the idea matters, when that was known. */
  level: Schema.optionalKey(DiscoveryLevel),
  heat: DiscoveryHeat,
  /** Big, but one more step soon after others on the same idea, so nobody was called over for it. */
  quiet: Schema.optionalKey(Schema.Boolean),
  model: Schema.optionalKey(Schema.String),
  threadId: Schema.optionalKey(ThreadId),
  /** The linked machine the thread is on. Absent for this one. */
  environmentId: Schema.optionalKey(EnvironmentId),
});
export type DiscoveryNews = typeof DiscoveryNews.Type;
