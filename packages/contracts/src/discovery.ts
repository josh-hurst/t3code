import * as Schema from "effect/Schema";

import { EnvironmentId, IsoDateTime, NonNegativeInt, ProjectId, ThreadId } from "./baseSchemas.ts";
import {
  DiscoveryLevel,
  DiscoveryMomentum,
  DiscoveryNews,
  DiscoveryPulse,
  DiscoverySize,
} from "./discoveryNews.ts";
import { OrchestratorMcpProviderCapability } from "./orchestratorMcp.ts";
import { ModelSelection } from "./modelSelection.ts";

/** An agent-chosen slug, so every session writes to the same idea under the same id. */
export const DiscoveryIdeaId = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,47}$/));
export type DiscoveryIdeaId = typeof DiscoveryIdeaId.Type;
const isIdeaId = Schema.is(DiscoveryIdeaId);

const DISCOVERY_ORIGIN = "t3:discovery";

/** Marks a session's thread as the board's, the way a workflow marks its steps. */
export const discoveryOrigin = (
  projectId: ProjectId,
  ideaId: string | undefined,
  step: string,
) => ({
  runId: `${ideaId ?? ""}@${projectId}`,
  workflow: DISCOVERY_ORIGIN,
  step,
});

/** The board and the idea a thread works for, or nothing when it is not a Discovery session. */
export const parseDiscoveryOrigin = (
  origin: { readonly runId: string; readonly workflow: string } | null | undefined,
): { readonly projectId: ProjectId; readonly ideaId?: DiscoveryIdeaId } | undefined => {
  if (origin?.workflow !== DISCOVERY_ORIGIN) return undefined;
  const split = origin.runId.indexOf("@");
  if (split < 0 || split === origin.runId.length - 1) return undefined;
  const ideaId = origin.runId.slice(0, split);
  if (ideaId !== "" && !isIdeaId(ideaId)) return undefined;
  return {
    projectId: ProjectId.make(origin.runId.slice(split + 1)),
    ...(ideaId === "" ? {} : { ideaId }),
  };
};

/**
 * Where an idea stands, in the order the page lists them. The server works it out from the idea's
 * sessions. No agent or client sets it, so it cannot go stale.
 */
const DISCOVERY_STATES = [
  "working",
  "checking",
  "next",
  "waiting",
  "found",
  "set_aside",
  "dead",
] as const;
export const DiscoveryState = Schema.Literals(DISCOVERY_STATES);
export type DiscoveryState = typeof DiscoveryState.Type;

/** How much of the research goes to an idea or a topic, as the owner turns it up or down. */
export const DiscoveryAttention = Schema.Literals(["off", "less", "normal", "more", "all_in"]);
export type DiscoveryAttention = typeof DiscoveryAttention.Type;

/** Researchers that work on one idea side by side. */
export const DISCOVERY_LANES: Record<DiscoveryAttention, number> = {
  off: 0,
  less: 1,
  normal: 1,
  more: 2,
  all_in: 4,
};

/**
 * What a session is for. `work` pursues the idea, `prior` searches published work for its result,
 * `check` reads the result independently and `write` writes it up. `scout` looks for new ideas,
 * `sort` rebuilds a converted board, and `linked` is a thread someone started by hand.
 */
export const DiscoverySessionKind = Schema.Literals([
  "work",
  "prior",
  "check",
  "write",
  "scout",
  "sort",
  "linked",
]);
export type DiscoverySessionKind = typeof DiscoverySessionKind.Type;

/** What a session reported. The last two are how one ended that reported nothing. */
export const DiscoveryOutcome = Schema.Literals([
  // work
  "result",
  "progress",
  "nothing",
  "dead",
  "blocked",
  // prior
  "new",
  "close",
  "known",
  // check
  "holds",
  "gaps",
  "wrong",
  // write, scout, sort
  "done",
  "failed",
  "stopped",
]);
export type DiscoveryOutcome = typeof DiscoveryOutcome.Type;

/** Who can run a session: a model, on this machine or on a linked one. */
export const DiscoveryResearcher = Schema.Struct({
  model: ModelSelection,
  machine: Schema.optionalKey(
    Schema.Struct({
      environmentId: EnvironmentId,
      /** The project it works in there. */
      projectId: ProjectId,
      label: Schema.optionalKey(Schema.String),
    }),
  ),
});
export type DiscoveryResearcher = typeof DiscoveryResearcher.Type;

export const DiscoverySession = Schema.Struct({
  id: Schema.String,
  ideaId: Schema.optionalKey(DiscoveryIdeaId),
  kind: DiscoverySessionKind,
  /** What its thread is called, for one that was linked by hand. */
  title: Schema.optionalKey(Schema.String),
  /** Absent for a moment, until its thread exists. */
  threadId: Schema.optionalKey(ThreadId),
  /** The linked machine it runs on. Absent for this one. */
  environmentId: Schema.optionalKey(EnvironmentId),
  model: Schema.optionalKey(Schema.String),
  effort: Schema.optionalKey(Schema.String),
  startedAt: IsoDateTime,
  endedAt: Schema.optionalKey(IsoDateTime),
  /** Time spent working, which is less than the time between start and end for a linked thread. */
  minutes: Schema.optionalKey(NonNegativeInt),
  outcome: Schema.optionalKey(DiscoveryOutcome),
  /** What came of it, in one plain sentence. */
  headline: Schema.optionalKey(Schema.String),
});
export type DiscoverySession = typeof DiscoverySession.Type;

/** What a session handed in, kept for the reader. Which fields it has depends on its kind. */
export const DiscoveryReport = Schema.Struct({
  learned: Schema.optionalKey(Schema.String),
  tried: Schema.optionalKey(
    Schema.Array(Schema.Struct({ approach: Schema.String, result: Schema.String })),
  ),
  statement: Schema.optionalKey(Schema.String),
  weakest: Schema.optionalKey(Schema.String),
  next: Schema.optionalKey(Schema.String),
  files: Schema.optionalKey(Schema.Array(Schema.String)),
  sources: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type DiscoveryReport = typeof DiscoveryReport.Type;

/** Why the engine does what it does next with an idea. */
export const DiscoveryNextReason = Schema.Literals([
  "start",
  "continue",
  "push",
  "fresh",
  "second_opinion",
  "repair",
  "narrow",
  "salvage",
  "check",
  "prior",
  "write",
  "retry",
  /** One more researcher beside those already on it. */
  "join",
]);
export type DiscoveryNextReason = typeof DiscoveryNextReason.Type;

export const DiscoveryEndingHow = Schema.Literals([
  "found",
  /** A test, a proof or a measurement showed it does not work. */
  "disproved",
  /** Someone else already did it. */
  "known",
  /** It works, but not enough to matter. */
  "too_small",
  /** Several models ran out of approaches. */
  "exhausted",
  /** Stopped by choice, to be picked up again or not. */
  "set_aside",
]);
export type DiscoveryEndingHow = typeof DiscoveryEndingHow.Type;

export const DiscoveryEnding = Schema.Struct({
  how: DiscoveryEndingHow,
  reason: Schema.String,
  /** What would make it worth another try. */
  reopen: Schema.optionalKey(Schema.String),
  at: IsoDateTime,
});
export type DiscoveryEnding = typeof DiscoveryEnding.Type;

export const DiscoveryWaiting = Schema.Struct({
  /**
   * `owner` has a need to answer and `others` is a reply from outside. `computation` was left
   * running, `limit` is a usage limit, `errors` is a pause after sessions kept failing, `stopped`
   * is a session someone stopped by hand, and `paused` is attention turned off.
   */
  on: Schema.Literals(["owner", "others", "computation", "limit", "errors", "stopped", "paused"]),
  /** What exactly, in the words of whoever reported it. */
  text: Schema.optionalKey(Schema.String),
  until: Schema.optionalKey(IsoDateTime),
});
export type DiscoveryWaiting = typeof DiscoveryWaiting.Type;

/** How far the checks of a claimed result have come. */
export const DiscoveryChecks = Schema.Struct({
  /** Independent readings that passed since the claim last changed. */
  passed: NonNegativeInt,
  needed: NonNegativeInt,
  /** Whether a search of published work found no source that covers the result. */
  isNew: Schema.optionalKey(Schema.Boolean),
});
export type DiscoveryChecks = typeof DiscoveryChecks.Type;

export const DiscoveryIdea = Schema.Struct({
  id: DiscoveryIdeaId,
  title: Schema.String,
  /** The field it belongs to, which the page can be narrowed to. */
  area: Schema.String,
  state: DiscoveryState,
  /** When it entered that state. */
  stateAt: IsoDateTime,
  /** Where it stands, in one plain sentence. */
  line: Schema.optionalKey(Schema.String),
  size: Schema.optionalKey(DiscoverySize),
  pulse: Schema.optionalKey(DiscoveryPulse),
  /** How it went before that, oldest first and ending with the pulse. */
  trail: Schema.optionalKey(Schema.Array(DiscoveryMomentum)),
  /** Set for this idea alone. Absent, it follows its area. */
  attention: Schema.optionalKey(DiscoveryAttention),
  next: Schema.optionalKey(DiscoveryNextReason),
  waiting: Schema.optionalKey(DiscoveryWaiting),
  checks: Schema.optionalKey(DiscoveryChecks),
  ending: Schema.optionalKey(DiscoveryEnding),
  /** What has gone into it, counted by the server. */
  sessions: NonNegativeInt,
  minutes: NonNegativeInt,
  models: NonNegativeInt,
  byOwner: Schema.optionalKey(Schema.Boolean),
  priority: Schema.optionalKey(Schema.Boolean),
  carried: Schema.optionalKey(Schema.Boolean),
  /** Where a found result was sent, once the owner says so. */
  sent: Schema.optionalKey(
    Schema.Struct({ at: IsoDateTime, to: Schema.optionalKey(Schema.String) }),
  ),
  createdAt: IsoDateTime,
});
export type DiscoveryIdea = typeof DiscoveryIdea.Type;

export const DiscoveryNote = Schema.Struct({
  at: IsoDateTime,
  by: Schema.Literals(["owner", "agent"]),
  text: Schema.String,
  /** Present only for a direct owner message verified against the lead conversation. */
  source: Schema.optionalKey(
    Schema.Struct({
      environmentId: EnvironmentId,
      threadId: ThreadId,
      messageId: Schema.String,
      proposal: Schema.optionalKey(
        Schema.Struct({ messageId: Schema.String, text: Schema.String }),
      ),
    }),
  ),
});
export type DiscoveryNote = typeof DiscoveryNote.Type;

export const DiscoveryArchiveInput = Schema.Struct({
  projectId: ProjectId,
  ideaId: Schema.optionalKey(DiscoveryIdeaId),
  query: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  offset: Schema.optionalKey(NonNegativeInt),
});
export type DiscoveryArchiveInput = typeof DiscoveryArchiveInput.Type;

export const DiscoveryArchive = Schema.Struct({
  entries: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      text: Schema.optionalKey(Schema.String),
      threadId: Schema.optionalKey(ThreadId),
      environmentId: Schema.optionalKey(EnvironmentId),
      model: Schema.optionalKey(Schema.String),
      at: IsoDateTime,
      minutes: Schema.optionalKey(NonNegativeInt),
    }),
  ),
  nextOffset: Schema.optionalKey(NonNegativeInt),
});
export type DiscoveryArchive = typeof DiscoveryArchive.Type;

export const DiscoveryIdeaDetail = Schema.Struct({
  idea: DiscoveryIdea,
  question: Schema.String,
  why: Schema.optionalKey(Schema.String),
  /** What a found result means and what to do with it. */
  summary: Schema.optionalKey(Schema.String),
  use: Schema.optionalKey(Schema.String),
  doubts: Schema.optionalKey(Schema.String),
  file: Schema.optionalKey(Schema.String),
  notes: Schema.Array(DiscoveryNote),
  hasArchive: Schema.optionalKey(Schema.Boolean),
  /** Oldest first. */
  sessions: Schema.Array(
    Schema.Struct({ ...DiscoverySession.fields, report: Schema.optionalKey(DiscoveryReport) }),
  ),
});
export type DiscoveryIdeaDetail = typeof DiscoveryIdeaDetail.Type;

/** What only the owner can give. Everything else a session decides by itself. */
export const DiscoveryNeedKind = Schema.Literals(["spend", "outside", "access"]);
export type DiscoveryNeedKind = typeof DiscoveryNeedKind.Type;

export const DiscoveryNeed = Schema.Struct({
  id: Schema.String,
  ideaId: Schema.optionalKey(DiscoveryIdeaId),
  kind: DiscoveryNeedKind,
  what: Schema.String,
  why: Schema.optionalKey(Schema.String),
  /** The idea stands still until this is answered. Otherwise the work goes on without it. */
  blocks: Schema.Boolean,
  askedAt: IsoDateTime,
});
export type DiscoveryNeed = typeof DiscoveryNeed.Type;

const AtOnce = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));
/** The limit on `atOnce` until the owner sets another one. */
export const DISCOVERY_AT_MOST = 24;
export const DiscoveryEngine = Schema.Struct({
  /** Off, what is running finishes and nothing new starts. */
  on: Schema.Boolean,
  /** Search for more questions when the queue is short. Requires a goal. */
  scout: Schema.optionalKey(Schema.Boolean),
  atOnce: AtOnce,
  /** How far `atOnce` can go up. `DISCOVERY_AT_MOST` when absent. */
  atMost: Schema.optionalKey(AtOnce),
  /** In order of preference. A result is read by a different one than wrote it. */
  researchers: Schema.Array(DiscoveryResearcher).check(Schema.isMaxLength(32)),
  /** By area, for those that are not at `normal`. */
  attention: Schema.optionalKey(Schema.Record(Schema.String, DiscoveryAttention)),
});
export type DiscoveryEngine = typeof DiscoveryEngine.Type;

export const discoveryAttention = (
  idea: { readonly area: string; readonly attention?: DiscoveryAttention | undefined },
  engine: { readonly attention?: Readonly<Record<string, DiscoveryAttention>> | undefined },
): DiscoveryAttention => idea.attention ?? engine.attention?.[idea.area] ?? "normal";

/** Why nothing is starting although the engine is on. */
export const DiscoveryTrouble = Schema.Struct({
  why: Schema.Literals(["limits", "errors", "no_researcher"]),
  /** The last error, as the session reported it. */
  text: Schema.optionalKey(Schema.String),
  until: Schema.optionalKey(IsoDateTime),
});
export type DiscoveryTrouble = typeof DiscoveryTrouble.Type;

export const DiscoveryBoard = Schema.Struct({
  projectId: ProjectId,
  enabled: Schema.Boolean,
  /** What the owner is looking for and what counts, in their words. */
  goal: Schema.String,
  engine: DiscoveryEngine,
  trouble: Schema.optionalKey(DiscoveryTrouble),
  /** The thread the owner talks to about the research. */
  leadThreadId: Schema.optionalKey(ThreadId),
  /** Every idea, in the order the engine takes them, ended ones newest first. */
  ideas: Schema.Array(DiscoveryIdea),
  needs: Schema.Array(DiscoveryNeed),
  /** The latest moments, newest first. */
  news: Schema.Array(DiscoveryNews),
  /** Ideas carried over from the older board that nobody has sorted yet. */
  unsorted: Schema.optionalKey(NonNegativeInt),
});
export type DiscoveryBoard = typeof DiscoveryBoard.Type;

/** An agent another one started, at work now. */
export const DiscoveryHelper = Schema.Struct({
  id: Schema.String,
  /** The helper that started it. Absent when that was the thread the row is about. */
  parentId: Schema.optionalKey(Schema.String),
  title: Schema.String,
  threadId: Schema.optionalKey(ThreadId),
  environmentId: Schema.optionalKey(EnvironmentId),
  model: Schema.optionalKey(Schema.String),
  doing: Schema.optionalKey(Schema.String),
});
export type DiscoveryHelper = typeof DiscoveryHelper.Type;

/** One thing at work in the project now, whoever started it. */
export const DiscoveryRunning = Schema.Struct({
  id: Schema.String,
  /** `task` was handed out by another thread. `chat` is any other thread that is working. */
  kind: Schema.Literals([...DiscoverySessionKind.literals, "task", "chat"]),
  ideaId: Schema.optionalKey(DiscoveryIdeaId),
  title: Schema.String,
  threadId: Schema.optionalKey(ThreadId),
  environmentId: Schema.optionalKey(EnvironmentId),
  machine: Schema.optionalKey(Schema.String),
  model: Schema.optionalKey(Schema.String),
  effort: Schema.optionalKey(Schema.String),
  startedAt: IsoDateTime,
  /** What it last said it was doing. */
  doing: Schema.optionalKey(Schema.String),
  /** It asked something in its thread and waits for the answer. */
  asks: Schema.optionalKey(Schema.Boolean),
  helpers: Schema.optionalKey(Schema.Array(DiscoveryHelper)),
  /** It was asked to finish up, because its idea gets less attention now. */
  windingDown: Schema.optionalKey(Schema.Boolean),
  /** Its machine did not answer, so whether it still runs is not known. */
  unreachable: Schema.optionalKey(Schema.Boolean),
  idle: Schema.optionalKey(Schema.Boolean),
});
export type DiscoveryRunning = typeof DiscoveryRunning.Type;

/** How busy a machine is. */
export const DiscoveryMachineLoad = Schema.Struct({
  /** Absent for this one. */
  environmentId: Schema.optionalKey(EnvironmentId),
  cpuCount: NonNegativeInt,
  cpuUsedPercent: Schema.NullOr(Schema.Number),
  memoryAvailableGb: Schema.Number,
  memoryTotalGb: Schema.Number,
});
export type DiscoveryMachineLoad = typeof DiscoveryMachineLoad.Type;

export const DiscoveryRunningResult = Schema.Struct({
  running: Schema.Array(DiscoveryRunning),
  /** This one and each linked one that answered. Empty until they are read. */
  machines: Schema.Array(DiscoveryMachineLoad),
});
export type DiscoveryRunningResult = typeof DiscoveryRunningResult.Type;

export const DiscoveryNavigation = Schema.Struct({
  projectId: ProjectId,
  /** Shown with the board, so the sidebar leaves it out of the other threads. */
  leadThreadId: Schema.optionalKey(ThreadId),
  on: Schema.Boolean,
  /** Requests that research stands still for. */
  needsYou: NonNegativeInt,
  /** When the newest result passed its checks, for a mark until the owner has looked. */
  foundAt: Schema.optionalKey(IsoDateTime),
  /** The newest moment worth telling the owner about wherever they are in the app. */
  latest: Schema.optionalKey(DiscoveryNews),
});
export type DiscoveryNavigation = typeof DiscoveryNavigation.Type;

export const DiscoveryBoardsResult = Schema.Struct({
  /** Projects whose board is on. */
  boards: Schema.Array(DiscoveryNavigation),
});
export type DiscoveryBoardsResult = typeof DiscoveryBoardsResult.Type;

export const DiscoveryCloudMachine = Schema.Struct({
  id: Schema.String,
  type: Schema.String,
  spot: Schema.Boolean,
  launchedAt: IsoDateTime,
  /** Its `Project` tag, or its `Name` tag when it has no project. */
  label: Schema.optionalKey(Schema.String),
});
export type DiscoveryCloudMachine = typeof DiscoveryCloudMachine.Type;

/** What the cloud account itself says is running, read by the server and not by an agent. */
export const DiscoveryCloud = Schema.Struct({
  /** False when the server's machine has no AWS command line or could not list machines. */
  available: Schema.Boolean,
  /** The one region that was read. Machines in other regions are not seen. */
  region: Schema.optionalKey(Schema.String),
  machines: Schema.Array(DiscoveryCloudMachine),
});
export type DiscoveryCloud = typeof DiscoveryCloud.Type;

export const DiscoveryMachineInput = Schema.Struct({
  projectId: ProjectId,
  environmentId: EnvironmentId,
  search: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
});
export type DiscoveryMachineInput = typeof DiscoveryMachineInput.Type;

export const DiscoveryMachine = Schema.Struct({
  projects: Schema.Array(
    Schema.Struct({ id: ProjectId, title: Schema.String, workspaceRoot: Schema.String }),
  ),
  providers: Schema.Array(OrchestratorMcpProviderCapability),
});
export type DiscoveryMachine = typeof DiscoveryMachine.Type;

export const DiscoveryProjectInput = Schema.Struct({ projectId: ProjectId });
export type DiscoveryProjectInput = typeof DiscoveryProjectInput.Type;

export const DiscoveryIdeaInput = Schema.Struct({ projectId: ProjectId, ideaId: DiscoveryIdeaId });
export type DiscoveryIdeaInput = typeof DiscoveryIdeaInput.Type;

const OwnerText = Schema.String.check(Schema.isMaxLength(8_000));

export const DiscoverySetBoardInput = Schema.Struct({
  projectId: ProjectId,
  enabled: Schema.optionalKey(Schema.Boolean),
  goal: Schema.optionalKey(OwnerText),
  on: Schema.optionalKey(Schema.Boolean),
  scout: Schema.optionalKey(Schema.Boolean),
  atOnce: Schema.optionalKey(DiscoveryEngine.fields.atOnce),
  /** Set below `atOnce`, it takes that down with it. */
  atMost: DiscoveryEngine.fields.atMost,
  researchers: Schema.optionalKey(DiscoveryEngine.fields.researchers),
  leadThreadId: Schema.optionalKey(Schema.NullOr(ThreadId)),
  attention: Schema.optionalKey(Schema.Struct({ area: Schema.String, to: DiscoveryAttention })),
  /** Rebuild a converted board from the project's threads, or leave it as it is. */
  sort: Schema.optionalKey(Schema.Literals(["start", "skip"])),
});
export type DiscoverySetBoardInput = typeof DiscoverySetBoardInput.Type;

export const DiscoveryAddIdeaInput = Schema.Struct({
  projectId: ProjectId,
  title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  question: Schema.optionalKey(OwnerText),
  area: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  level: Schema.optionalKey(DiscoveryLevel),
});
export type DiscoveryAddIdeaInput = typeof DiscoveryAddIdeaInput.Type;

export const DiscoverySteerInput = Schema.Struct({
  projectId: ProjectId,
  ideaId: DiscoveryIdeaId,
  /**
   * `first` takes it next. `set_aside` stops its sessions and leaves it. `push` works on it again
   * after it ended or stopped. `note` is only for the researchers. `sent` records that a found
   * result went out. `attention` turns the effort up or down, and `size` says how much it matters.
   */
  action: Schema.Literals([
    "first",
    "unprioritize",
    "set_aside",
    "push",
    "note",
    "sent",
    "unsent",
    "attention",
    "size",
  ]),
  note: Schema.optionalKey(OwnerText),
  /** Null follows the idea's area again. */
  attention: Schema.optionalKey(Schema.NullOr(DiscoveryAttention)),
  level: Schema.optionalKey(DiscoveryLevel),
});
export type DiscoverySteerInput = typeof DiscoverySteerInput.Type;

export const DiscoveryAnswerInput = Schema.Struct({
  projectId: ProjectId,
  needId: Schema.String,
  answer: Schema.Literals(["yes", "no"]),
  note: Schema.optionalKey(OwnerText),
});
export type DiscoveryAnswerInput = typeof DiscoveryAnswerInput.Type;

export const DiscoveryFailureReason = Schema.Literals([
  "project_not_found",
  "machine_unavailable",
  "duplicate",
  "invalid",
  "board_off",
  "not_found",
  "no_researcher",
  "storage",
]);
export type DiscoveryFailureReason = typeof DiscoveryFailureReason.Type;

export class DiscoveryError extends Schema.TaggedError<DiscoveryError>()("DiscoveryError", {
  reason: DiscoveryFailureReason,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return {
      duplicate: "This idea is already on the board.",
      invalid: "This action is unavailable for the current state of the board.",
      machine_unavailable: "Could not read projects and models on that linked machine.",
      project_not_found: "The project was not found.",
      board_off: "Discovery is off for this project.",
      not_found: "That is no longer on the board.",
      no_researcher: "Choose at least one model to do the research first.",
      storage: "The Discovery board could not be read or saved.",
    }[this.reason];
  }
}
