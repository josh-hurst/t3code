import type {
  DiscoveryAttention,
  DiscoveryEndingHow,
  DiscoveryIdea,
  DiscoveryMomentum,
  DiscoveryNews,
  DiscoveryNextReason,
  DiscoveryOutcome,
  DiscoveryResearcher,
  DiscoveryRunning,
  DiscoveryState,
  DiscoveryWaiting,
} from "@t3tools/contracts";
import { DISCOVERY_BIG_NEWS, discoveryStakes } from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import { msg } from "gt-react";

const stateLabel = {
  working: msg("Researching"),
  checking: msg("Checking"),
  next: msg("Up next"),
  waiting: msg("Waiting"),
  found: msg("Verified results"),
  set_aside: msg("Set aside"),
  dead: msg("Dead ends"),
} satisfies Record<DiscoveryState, string>;

export const kindLabel = {
  work: msg("Research"),
  check: msg("Independent check"),
  prior: msg("Prior work"),
  write: msg("Write-up"),
  scout: msg("Looking for new ideas"),
  sort: msg("Reviewing past work"),
  linked: msg("Linked thread"),
  chat: msg("Chat"),
  task: msg("Delegated task"),
} satisfies Record<DiscoveryRunning["kind"], string>;

export const outcomeLabel = {
  result: msg("Claimed result"),
  progress: msg("Progress"),
  nothing: msg("No result"),
  blocked: msg("Blocked"),
  dead: msg("Rejected"),
  failed: msg("Failed"),
  stopped: msg("Stopped"),
  new: msg("No match found"),
  close: msg("Close match found"),
  known: msg("Already known"),
  holds: msg("Passed"),
  gaps: msg("Gaps found"),
  wrong: msg("Refuted"),
  done: msg("Completed"),
} satisfies Record<DiscoveryOutcome, string>;

export const outcomeTone = {
  result: "success",
  progress: "info",
  nothing: "secondary",
  blocked: "warning",
  dead: "error",
  failed: "error",
  stopped: "secondary",
  new: "success",
  close: "warning",
  known: "error",
  holds: "success",
  gaps: "warning",
  wrong: "error",
  done: "secondary",
} as const satisfies Record<DiscoveryOutcome, string>;

const waitingLabel = {
  owner: msg("Needs you"),
  others: msg("Waiting for a reply"),
  computation: msg("Waiting for a computation"),
  limit: msg("Usage limit"),
  errors: msg("Retry scheduled"),
  stopped: msg("Stopped"),
  paused: msg("Turned off"),
} satisfies Record<DiscoveryWaiting["on"], string>;

const endingLabel = {
  found: msg("Verified"),
  disproved: msg("Disproved"),
  known: msg("Already known"),
  too_small: msg("Too small to pursue"),
  exhausted: msg("No approaches left"),
  set_aside: msg("Set aside"),
} satisfies Record<DiscoveryEndingHow, string>;

const nextLabel = {
  start: msg("Start research"),
  continue: msg("Continue research"),
  push: msg("Try another approach"),
  fresh: msg("Fresh perspective"),
  second_opinion: msg("Second opinion"),
  repair: msg("Address objections"),
  narrow: msg("Refine the claim"),
  salvage: msg("Check a partial result"),
  check: msg("Independent check"),
  prior: msg("Prior work"),
  write: msg("Write-up"),
  retry: msg("Retry"),
  join: msg("One more researcher"),
} satisfies Record<DiscoveryNextReason, string>;

/** Only how far the work got. How much the question matters is said beside it. */
const momentumLabel = {
  setback: msg("Setback"),
  stuck: msg("Stuck"),
  slight: msg("Inching forward"),
  steady: msg("Good progress"),
  major: msg("Major progress"),
  breakthrough: msg("Breakthrough"),
} satisfies Record<DiscoveryMomentum, string>;

export const moodLabel = (momentum: DiscoveryMomentum, checked: boolean) =>
  momentum === "breakthrough" && !checked ? msg("Claims a breakthrough") : momentumLabel[momentum];

const newsLabel = {
  claim: msg("Claims a result"),
  passed: msg("An independent check passed"),
  objection: msg("A reader found a problem"),
  new: msg("This looks new"),
  close: msg("Something close is already published"),
  known: msg("Already published"),
  found: msg("Verified result"),
  dead: msg("Dead end"),
  set_aside: msg("Set aside"),
} satisfies Record<Exclude<DiscoveryNews["kind"], "update">, string>;

export const newsTitle = ({ kind, level, momentum = "steady" }: DiscoveryNews) => {
  if (kind === "update" || (kind === "claim" && momentum === "breakthrough")) {
    return moodLabel(momentum, false);
  }
  return kind === "found" && discoveryStakes(level) === "giant"
    ? msg("Historic result")
    : newsLabel[kind];
};

/** Good news that so far rests on the word of whoever brought it. */
export const isUnchecked = ({
  kind,
  heat,
  momentum,
}: Pick<DiscoveryNews, "kind" | "heat" | "momentum">) =>
  kind === "claim" ||
  (kind === "update" &&
    heat >= DISCOVERY_BIG_NEWS &&
    momentum !== "stuck" &&
    momentum !== "slight");

export const ATTENTION_STEPS = [
  "off",
  "less",
  "normal",
  "more",
  "all_in",
] as const satisfies ReadonlyArray<DiscoveryAttention>;

export const attentionLabel = {
  off: msg("Off"),
  less: msg("Less"),
  normal: msg("Normal"),
  more: msg("More"),
  all_in: msg("All in"),
} satisfies Record<DiscoveryAttention, string>;

export const attentionHelp = {
  off: msg("Nothing new starts, and running work is wrapped up."),
  less: msg("One researcher, after everything else had its turn."),
  normal: msg("One researcher at a time."),
  more: msg("Two researchers at once, ahead of the rest."),
  all_in: msg("Up to four researchers at once, ahead of everything."),
} satisfies Record<DiscoveryAttention, string>;

/** How much an idea matters, for choosing it by hand. */
export const LEVELS = [
  msg("A small observation"),
  msg("Useful to a few people"),
  msg("A solid result"),
  msg("A strong result"),
  msg("A major open problem"),
  msg("Changes a whole field"),
  msg("Famous far beyond its field"),
  msg("One of the great problems"),
];

export function statusLabel(idea: DiscoveryIdea) {
  if (idea.carried) return msg("Undecided");
  if (idea.ending) return endingLabel[idea.ending.how];
  if (idea.waiting) return waitingLabel[idea.waiting.on];
  if (idea.next) return nextLabel[idea.next];
  return stateLabel[idea.state];
}

export const ideaSummary = (idea: DiscoveryIdea) =>
  idea.ending?.reason ?? idea.waiting?.text ?? idea.line;

export function matchesIdea(idea: DiscoveryIdea, query: string) {
  return [
    idea.title,
    idea.id,
    idea.area,
    idea.line,
    idea.ending?.reason,
    idea.ending?.reopen,
    idea.waiting?.text,
  ].some((value) => value?.toLowerCase().includes(query));
}

export function statusTone(idea: DiscoveryIdea) {
  if (idea.state === "found") return "success";
  if (idea.state === "dead") return "error";
  if (idea.state === "working" || idea.state === "checking") return "info";
  return idea.waiting?.on === "owner" ? "warning" : "secondary";
}

const EFFORT_OPTIONS: ReadonlyArray<string> = ["effort", "reasoningEffort"];
export const isEffortOption = (option: { readonly id: string }) =>
  EFFORT_OPTIONS.includes(option.id);

export const researcherName = ({ model }: DiscoveryResearcher) =>
  [formatModelSlugName(model.model), model.options?.find(isEffortOption)?.value]
    .filter((part) => typeof part === "string")
    .join(" · ");
