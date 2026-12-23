// What a report says about how an idea is going, and the news it makes. Researchers say it in
// their own words. This only decides which words count and never adds excitement of its own.
import {
  DISCOVERY_BIG_NEWS,
  discoveryHeat,
  type DiscoveryMomentum,
  type DiscoveryNews,
  type DiscoveryOutcome,
  type DiscoveryPulse,
} from "@t3tools/contracts";

import { workReportOf } from "./DiscoveryReports.ts";
import type { IdeaRow, SessionRow } from "./DiscoveryStore.ts";

const TRAIL = 12;
const HOUR_MS = 60 * 60_000;
/** A claim is told of whatever its size, so what a reader makes of it has to be as well. */
const ALWAYS_TOLD: ReadonlyArray<DiscoveryNews["kind"]> = [
  "claim",
  "objection",
  "close",
  "known",
  "found",
];

/** For reports from before researchers said how it goes. */
const MOMENTUM: Partial<Record<DiscoveryOutcome, DiscoveryMomentum>> = {
  result: "major",
  progress: "steady",
  nothing: "stuck",
  dead: "setback",
};

type Moment = Pick<DiscoveryNews, "kind"> & { readonly pulse: DiscoveryPulse };

/** What the end of a session changes about how its idea is going. */
export function momentOf(session: SessionRow, before?: DiscoveryMomentum): Moment | undefined {
  const { endedAt: at, headline: say, outcome } = session;
  if (at === undefined || say === undefined || outcome === undefined) return undefined;
  const moment = (kind: DiscoveryNews["kind"], momentum: DiscoveryMomentum): Moment => ({
    kind,
    pulse: { at, say, momentum },
  });
  const atLeastMajor = before === "breakthrough" ? before : "major";
  switch (outcome) {
    case "holds":
      return moment("passed", atLeastMajor);
    case "gaps":
      return moment("objection", "slight");
    case "wrong":
      return moment("objection", "setback");
    case "new":
      return moment("new", atLeastMajor);
    case "close":
      return moment("close", "setback");
    case "known":
      return moment("known", "setback");
    default: {
      if (session.kind !== "work" && session.kind !== "linked") return undefined;
      const report = workReportOf(session);
      const momentum = report?.momentum ?? MOMENTUM[outcome];
      if (momentum === undefined) return undefined;
      const { kind, pulse } = moment(outcome === "result" ? "claim" : "update", momentum);
      const { outlook } = report ?? {};
      return { kind, pulse: { ...pulse, ...(outlook === undefined ? {} : { outlook }) } };
    }
  }
}

/**
 * Whether the owner is called over for a moment. A major one always counts. With several
 * researchers on a big question the ordinary steps come every few minutes, so those count once an
 * hour.
 */
export const callsOwner = (news: DiscoveryNews, before: ReadonlyArray<DiscoveryNews>): boolean =>
  ALWAYS_TOLD.includes(news.kind) ||
  (news.heat >= DISCOVERY_BIG_NEWS &&
    (news.momentum === "major" ||
      news.momentum === "breakthrough" ||
      !before.some(
        (other) =>
          other.ideaId === news.ideaId &&
          other.heat >= DISCOVERY_BIG_NEWS &&
          other.quiet !== true &&
          Math.abs(Date.parse(news.at) - Date.parse(other.at)) < HOUR_MS,
      )));

export const withPulse = (idea: IdeaRow, pulse: DiscoveryPulse): IdeaRow => ({
  ...idea,
  pulse,
  trail: [...(idea.trail ?? []), pulse.momentum].slice(-TRAIL),
});

export const newsAbout = (
  idea: Pick<IdeaRow, "id" | "title" | "size">,
  { kind, pulse }: Moment,
  id: string,
  by: Pick<SessionRow, "threadId" | "environmentId" | "model"> = {},
): DiscoveryNews => {
  const level = idea.size?.level;
  const { threadId, environmentId, model } = by;
  return {
    id,
    kind,
    at: pulse.at,
    ideaId: idea.id,
    title: idea.title,
    say: pulse.say,
    momentum: pulse.momentum,
    heat: discoveryHeat(pulse.momentum, level, kind === "passed" || kind === "found"),
    ...(level === undefined ? {} : { level }),
    ...(model === undefined ? {} : { model }),
    ...(threadId === undefined ? {} : { threadId }),
    ...(environmentId === undefined ? {} : { environmentId }),
  };
};
