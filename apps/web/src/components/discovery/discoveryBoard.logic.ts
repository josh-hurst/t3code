import type {
  DiscoveryEndingHow,
  DiscoveryIdea,
  DiscoveryNextReason,
  DiscoveryOutcome,
  DiscoveryResearcher,
  DiscoveryRunning,
  DiscoveryState,
  DiscoveryWaiting,
} from "@t3tools/contracts";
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
} satisfies Record<DiscoveryNextReason, string>;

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
