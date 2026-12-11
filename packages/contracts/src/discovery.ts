import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, ProjectId, ThreadId } from "./baseSchemas.ts";

/** An agent-chosen slug, so the same idea is written to under the same id by every thread. */
export const DiscoveryIdeaId = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,47}$/));
export type DiscoveryIdeaId = typeof DiscoveryIdeaId.Type;

/** An agent-chosen slug for one effort on a board, such as `math` or `patents`. */
export const DiscoveryGoalId = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,47}$/));
export type DiscoveryGoalId = typeof DiscoveryGoalId.Type;

/** Listed in the order a board sorts by: what most needs the owner comes first. */
export const DISCOVERY_STATUSES = [
  "waiting_on_you",
  "win",
  "blocked",
  "waiting_on_other",
  "slow",
  "closer",
] as const;
export const DiscoveryStatus = Schema.Literals(DISCOVERY_STATUSES);
export type DiscoveryStatus = typeof DiscoveryStatus.Type;

export const DiscoveryStepState = Schema.Literals(["done", "current", "upcoming"]);
export type DiscoveryStepState = typeof DiscoveryStepState.Type;

export const DiscoveryStep = Schema.Struct({
  name: Schema.String,
  state: DiscoveryStepState,
  /** What the step produced, or what is happening in it. */
  note: Schema.optionalKey(Schema.String),
});
export type DiscoveryStep = typeof DiscoveryStep.Type;

export const DiscoveryPayoff = Schema.Struct({
  grade: Schema.String,
  gradedBy: Schema.optionalKey(Schema.String),
  disputed: Schema.optionalKey(Schema.Boolean),
});
export type DiscoveryPayoff = typeof DiscoveryPayoff.Type;

/** `closed`: a test or a source ended it. `open`: tried and not ended. `untried`: only named. */
export const DiscoveryWayState = Schema.Literals(["closed", "open", "untried"]);
export type DiscoveryWayState = typeof DiscoveryWayState.Type;

export const DiscoveryWaySource = Schema.Literals(["agent", "user", "rescuer"]);
export type DiscoveryWaySource = typeof DiscoveryWaySource.Type;

export const DiscoveryWay = Schema.Struct({
  name: Schema.String,
  state: DiscoveryWayState,
  attempts: NonNegativeInt,
  note: Schema.optionalKey(Schema.String),
  source: DiscoveryWaySource,
});
export type DiscoveryWay = typeof DiscoveryWay.Type;

/**
 * `untested` is what a stop argued for without a test or a source becomes: it is never recorded as
 * killed, so it stays on the shelf where it can be picked up again.
 */
export const DiscoveryEndingHow = Schema.Literals([
  "won",
  "killed_by_test",
  "ruled_out_by_source",
  "shelved",
  "untested",
]);
export type DiscoveryEndingHow = typeof DiscoveryEndingHow.Type;

export const DiscoveryEnding = Schema.Struct({
  how: DiscoveryEndingHow,
  reason: Schema.String,
  reopenWhen: Schema.optionalKey(Schema.String),
  leftBehind: Schema.optionalKey(Schema.String),
  at: IsoDateTime,
});
export type DiscoveryEnding = typeof DiscoveryEnding.Type;

/** Counted by the server from the threads that wrote to the idea; no agent can set it. */
export const DiscoveryEffort = Schema.Struct({
  threads: NonNegativeInt,
  models: NonNegativeInt,
  attempts: NonNegativeInt,
  /** A check was recorded by a model that recorded none of the attempts. */
  checkedByOther: Schema.Boolean,
});
export type DiscoveryEffort = typeof DiscoveryEffort.Type;

export const DiscoveryIdea = Schema.Struct({
  id: DiscoveryIdeaId,
  name: Schema.String,
  /** What the idea claims and how it got here. Shown when it is opened, not on its tile. */
  about: Schema.optionalKey(Schema.String),
  /** The goal it is filed under. Absent when the thread that opened it was on no goal. */
  goalId: Schema.optionalKey(DiscoveryGoalId),
  status: DiscoveryStatus,
  /** The one of its goal's paths it follows, when its steps come from one. */
  path: Schema.optionalKey(Schema.String),
  /**
   * Why the idea reads badly, as the server judged it: `long` text written before tiles had
   * limits, or `no_steps_ahead` on an idea no other model has checked, which cannot be at its end.
   */
  rewrite: Schema.optionalKey(Schema.Array(Schema.Literals(["long", "no_steps_ahead"]))),
  /** The current step's measure in a few words, such as a score against its target. */
  headline: Schema.optionalKey(Schema.String),
  detail: Schema.optionalKey(Schema.String),
  steps: Schema.Array(DiscoveryStep),
  payoff: Schema.optionalKey(DiscoveryPayoff),
  ways: Schema.Array(DiscoveryWay),
  ending: Schema.optionalKey(DiscoveryEnding),
  effort: DiscoveryEffort,
  /** The thread that last wrote to it. */
  threadId: Schema.optionalKey(ThreadId),
  /**
   * Read out of old threads by an agent. Its ways and attempts are that agent's account of them;
   * the threads and models in `effort` are still checked by the server.
   */
  imported: Schema.optionalKey(Schema.Boolean),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type DiscoveryIdea = typeof DiscoveryIdea.Type;

export const DiscoveryDecision = Schema.Struct({
  id: Schema.String,
  ideaId: Schema.optionalKey(DiscoveryIdeaId),
  question: Schema.String,
  detail: Schema.optionalKey(Schema.String),
  /** The first is the one the asker recommends. */
  options: Schema.Array(Schema.String),
  /** What choosing each option leads to, in the order of `options`. */
  leadsTo: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Why the asker recommends the first option. */
  why: Schema.optionalKey(Schema.String),
  /** What the asker does when the owner never answers. */
  ifNothing: Schema.optionalKey(Schema.String),
  threadId: Schema.optionalKey(ThreadId),
  askedAt: IsoDateTime,
});
export type DiscoveryDecision = typeof DiscoveryDecision.Type;

export const DiscoveryErrand = Schema.Struct({
  id: Schema.String,
  text: Schema.String,
  note: Schema.optionalKey(Schema.String),
  ideaId: Schema.optionalKey(DiscoveryIdeaId),
  done: Schema.Boolean,
  createdAt: IsoDateTime,
});
export type DiscoveryErrand = typeof DiscoveryErrand.Type;

/** A choice an agent made in the owner's place, kept so the owner can see it was made. */
export const DiscoveryDecided = Schema.Struct({
  id: Schema.String,
  text: Schema.String,
  reason: Schema.optionalKey(Schema.String),
  ideaId: Schema.optionalKey(DiscoveryIdeaId),
  threadId: Schema.optionalKey(ThreadId),
  at: IsoDateTime,
});
export type DiscoveryDecided = typeof DiscoveryDecided.Type;

/**
 * Something the owner wrote from the board, and what the thread it went to said back. The board
 * takes the reply from the end of the run the words started, so the owner reads it where they
 * asked and does not open the thread.
 */
export const DiscoveryTalk = Schema.Struct({
  id: Schema.String,
  /** What it was written about: a question, an idea, or a goal as a whole. */
  decisionId: Schema.optionalKey(Schema.String),
  ideaId: Schema.optionalKey(DiscoveryIdeaId),
  goalId: Schema.optionalKey(DiscoveryGoalId),
  text: Schema.String,
  threadId: ThreadId,
  askedAt: IsoDateTime,
  reply: Schema.optionalKey(Schema.String),
  repliedAt: Schema.optionalKey(IsoDateTime),
});
export type DiscoveryTalk = typeof DiscoveryTalk.Type;

/** Rented machines an agent launched for the work, recorded by the agent that launched them. */
export const DiscoveryCompute = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** Where it runs and what it is, in the agent's words: `AWS us-east-2, c8g.48xlarge Spot`. */
  where: Schema.String,
  ideaId: Schema.optionalKey(DiscoveryIdeaId),
  /** US dollars an hour for everything in the record. */
  costPerHour: Schema.optionalKey(Schema.Finite),
  /** When the machines turn themselves off, from the timer set at launch. */
  shutsDownAt: Schema.optionalKey(IsoDateTime),
  /** The provider's ids, such as EC2 instance ids. The cloud check matches on them. */
  machineIds: Schema.Array(Schema.String),
  threadId: Schema.optionalKey(ThreadId),
  startedAt: IsoDateTime,
  stoppedAt: Schema.optionalKey(IsoDateTime),
});
export type DiscoveryCompute = typeof DiscoveryCompute.Type;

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

/**
 * The stages one kind of idea goes through toward a goal, first to last. An idea names the path it
 * follows and the stage it is at, and the board shows the rest as the work still ahead.
 */
export const DiscoveryPath = Schema.Struct({
  name: Schema.String,
  steps: Schema.Array(Schema.String),
  /**
   * The stage after `steps` where the result has to be big enough for the goal's bar. Passing the
   * stages before it shows a claim is true; this one is whether it matters.
   */
  bar: Schema.optionalKey(Schema.String),
});
export type DiscoveryPath = typeof DiscoveryPath.Type;

/** A path's stages in order, the bar last. */
export const discoveryPathStages = (path: DiscoveryPath): ReadonlyArray<string> =>
  path.bar === undefined ? path.steps : [...path.steps, path.bar];

/**
 * What a goal's lead would do next, which the owner reads before anything else on the board. The
 * ideas it names are the ones being pursued; the rest are shown as set aside.
 */
export const DiscoveryPlan = Schema.Struct({
  /** Where the goal stands, in a sentence or two. */
  standing: Schema.String,
  /** Most important first. */
  next: Schema.Array(
    Schema.Struct({
      text: Schema.String,
      ideaId: Schema.optionalKey(DiscoveryIdeaId),
      /**
       * What the owner last said about this move from the board. `text` is the choice they
       * pressed on a question about the move's idea, or the start of what they typed. It stays
       * while the lead keeps the move as written.
       */
      said: Schema.optionalKey(
        Schema.Struct({
          answer: Schema.Literals(["go", "not_now", "note"]),
          text: Schema.optionalKey(Schema.String),
          at: IsoDateTime,
        }),
      ),
    }),
  ),
  at: IsoDateTime,
});
export type DiscoveryPlan = typeof DiscoveryPlan.Type;

/**
 * What the board last did to keep a goal moving while the owner is away. The board writes it; no
 * agent can. It wakes the goal's deputy, or its lead while it has none.
 */
export const DiscoveryDrive = Schema.Struct({
  /**
   * `woke`: the goal stopped with moves it could make, and was sent back to work. `stalled`: it
   * was sent back and stopped again with nothing new recorded, so it is left alone.
   */
  state: Schema.Literals(["woke", "stalled"]),
  /** Wake-ups in a row after which nothing new was recorded. */
  stalls: NonNegativeInt,
  /** The goal's records at that time; a different one later means work was recorded. */
  mark: Schema.String,
  at: IsoDateTime,
});
export type DiscoveryDrive = typeof DiscoveryDrive.Type;

export const DiscoveryBrief = Schema.Struct({
  goal: Schema.String,
  bar: Schema.optionalKey(Schema.String),
  edge: Schema.optionalKey(Schema.String),
  rules: Schema.Array(Schema.String),
  paths: Schema.optionalKey(Schema.Array(DiscoveryPath)),
  /** What reaching the end is called, such as `Problem solved`. Every idea's steps end at it. */
  finish: Schema.optionalKey(Schema.String),
  plan: Schema.optionalKey(DiscoveryPlan),
  /** The owner paused the goal: the board wakes none of its threads until it is resumed. */
  paused: Schema.optionalKey(Schema.Boolean),
  drive: Schema.optionalKey(DiscoveryDrive),
  /**
   * The thread that runs the goal's work under its lead: the board sends it every thread's report
   * and every wake-up, so the lead hears only what the deputy brings it. The board starts it.
   */
  deputyThreadId: Schema.optionalKey(ThreadId),
});
export type DiscoveryBrief = typeof DiscoveryBrief.Type;

/**
 * One effort on a board, with its own aim, rules, lead and deputy. A project can hold unrelated efforts,
 * so a thread is on the goal it joined or the goal of the thread that started it.
 */
export const DiscoveryGoal = Schema.Struct({
  id: DiscoveryGoalId,
  name: Schema.String,
  ...DiscoveryBrief.fields,
  /** The thread the owner talks to about this goal. */
  leadThreadId: Schema.NullOr(ThreadId),
});
export type DiscoveryGoal = typeof DiscoveryGoal.Type;

export const DiscoveryEndedCounts = Schema.Struct({
  won: NonNegativeInt,
  killedByTest: NonNegativeInt,
  ruledOutBySource: NonNegativeInt,
  shelved: NonNegativeInt,
  untested: NonNegativeInt,
});
export type DiscoveryEndedCounts = typeof DiscoveryEndedCounts.Type;

export const DiscoveryBoard = Schema.Struct({
  projectId: ProjectId,
  enabled: Schema.Boolean,
  /** Oldest first. */
  goals: Schema.Array(DiscoveryGoal),
  /** Ideas being worked on, sorted by `DISCOVERY_STATUSES`. */
  ideas: Schema.Array(DiscoveryIdea),
  decisions: Schema.Array(DiscoveryDecision),
  /** Open errands, and those ticked off in the last day so a tick can be undone. */
  errands: Schema.Array(DiscoveryErrand),
  /** The last day's, newest first. */
  decided: Schema.Array(DiscoveryDecided),
  /** Running first, then those stopped in the last day so a stop can be undone. */
  compute: Schema.Array(DiscoveryCompute),
  /** What the owner wrote from the board in the last days and the replies, oldest first. */
  talk: Schema.Array(DiscoveryTalk),
  ended: DiscoveryEndedCounts,
});
export type DiscoveryBoard = typeof DiscoveryBoard.Type;

export const DiscoveryProjectInput = Schema.Struct({ projectId: ProjectId });
export type DiscoveryProjectInput = typeof DiscoveryProjectInput.Type;

export const DiscoveryBoardsResult = Schema.Struct({
  /** Projects whose board is on. */
  projectIds: Schema.Array(ProjectId),
});
export type DiscoveryBoardsResult = typeof DiscoveryBoardsResult.Type;

export const DiscoverySetEnabledInput = Schema.Struct({
  projectId: ProjectId,
  enabled: Schema.Boolean,
});
export type DiscoverySetEnabledInput = typeof DiscoverySetEnabledInput.Type;

const OwnerNote = Schema.String.check(Schema.isMaxLength(8_000));

export const DiscoveryAnswerDecisionInput = Schema.Struct({
  projectId: ProjectId,
  decisionId: Schema.String,
  /** Index into the decision's `options`. Absent when the owner typed a reply instead. */
  option: Schema.optionalKey(NonNegativeInt),
  note: Schema.optionalKey(OwnerNote),
});
export type DiscoveryAnswerDecisionInput = typeof DiscoveryAnswerDecisionInput.Type;

export const DiscoverySetErrandInput = Schema.Struct({
  projectId: ProjectId,
  errandId: Schema.String,
  done: Schema.Boolean,
});
export type DiscoverySetErrandInput = typeof DiscoverySetErrandInput.Type;

export const DiscoverySetComputeInput = Schema.Struct({
  projectId: ProjectId,
  computeId: Schema.String,
  running: Schema.Boolean,
});
export type DiscoverySetComputeInput = typeof DiscoverySetComputeInput.Type;

export const DiscoverySetIdeaInput = Schema.Struct({
  projectId: ProjectId,
  ideaId: DiscoveryIdeaId,
  action: Schema.Literals(["shelve", "reopen"]),
  note: Schema.optionalKey(OwnerNote),
});
export type DiscoverySetIdeaInput = typeof DiscoverySetIdeaInput.Type;

export const DiscoveryListEndedInput = Schema.Struct({
  projectId: ProjectId,
  how: Schema.optionalKey(DiscoveryEndingHow),
});
export type DiscoveryListEndedInput = typeof DiscoveryListEndedInput.Type;

export const DiscoveryListEndedResult = Schema.Struct({
  /** Newest first, capped; `total` counts every match. */
  ideas: Schema.Array(DiscoveryIdea),
  total: NonNegativeInt,
});
export type DiscoveryListEndedResult = typeof DiscoveryListEndedResult.Type;

/**
 * The owner's words about one idea, about a goal as a whole, or about an open question before
 * answering it. One of the three is named. With `tidy` and a goal, the board's own request to
 * rewrite that goal's badly written ideas is sent in place of `text`.
 */
export const DiscoveryTellLeadInput = Schema.Struct({
  projectId: ProjectId,
  goalId: Schema.optionalKey(DiscoveryGoalId),
  ideaId: Schema.optionalKey(DiscoveryIdeaId),
  /** An open question the owner asks about. It stays open; the answer comes back to the board. */
  decisionId: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(OwnerNote),
  tidy: Schema.optionalKey(Schema.Boolean),
  /** One move of the goal's plan, by its place in `next`, answered or written about. */
  move: Schema.optionalKey(
    Schema.Struct({
      index: NonNegativeInt,
      answer: Schema.optionalKey(Schema.Literals(["go", "not_now"])),
    }),
  ),
  /** Pauses the goal, or resumes it, and tells its lead. */
  hold: Schema.optionalKey(Schema.Boolean),
});
export type DiscoveryTellLeadInput = typeof DiscoveryTellLeadInput.Type;

export const DiscoveryFailureReason = Schema.Literals([
  "project_not_found",
  "board_off",
  "not_found",
  "no_lead_thread",
  "goal_required",
  "send_failed",
  "storage",
]);
export type DiscoveryFailureReason = typeof DiscoveryFailureReason.Type;

export class DiscoveryError extends Schema.TaggedError<DiscoveryError>()("DiscoveryError", {
  reason: DiscoveryFailureReason,
}) {
  override get message(): string {
    return {
      project_not_found: "The project was not found.",
      board_off: "Discovery is off for this project.",
      not_found: "That item is no longer on the board.",
      no_lead_thread: "No thread has worked on this yet, so there is nowhere to send it.",
      goal_required: "A new goal needs its goal text.",
      send_failed: "The message could not be sent to the thread.",
      storage: "The Discovery board could not be read or saved.",
    }[this.reason];
  }
}
