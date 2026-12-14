import {
  discoveryPathStages,
  discoveryStartsSinceQuestion,
  CommandId,
  DISCOVERY_STATUSES,
  DiscoveryAssessment,
  type DiscoveryEvidenceOutcome,
  DiscoveryBrief,
  DiscoveryDirector,
  DiscoveryDrive,
  DiscoveryEnding,
  DiscoveryEndingHow,
  DiscoveryError,
  DiscoveryGoalId,
  DiscoveryIdeaId,
  DiscoveryPayoff,
  DiscoveryStatus,
  DiscoveryStep,
  DiscoveryUpdate,
  DiscoveryWay,
  MessageId,
  NonNegativeInt,
  ThreadId,
  type RunId,
  type DiscoveryAnswered,
  type DiscoveryAnswerDecisionInput,
  type DiscoveryBoard as Board,
  type DiscoveryBoardsResult,
  type DiscoveryDirectory,
  type DiscoveryMissions,
  type DiscoveryCompute,
  type DiscoveryDecided,
  type DiscoveryDecision,
  type DiscoveryEffort,
  type DiscoveryEndedCounts,
  type DiscoveryErrand,
  type DiscoveryGoal,
  type DiscoveryIdea,
  type DiscoveryPath,
  type DiscoveryPlan,
  type DiscoveryListEndedInput,
  type DiscoveryListEndedResult,
  type DiscoverySetComputeInput,
  type DiscoverySetEnabledInput,
  type DiscoverySetErrandInput,
  type DiscoverySetIdeaInput,
  type DiscoveryTalk,
  type DiscoveryTellLeadInput,
  type DiscoveryWaySource,
  ProjectId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Stream from "effect/Stream";
import * as Struct from "effect/Struct";
import { packetOpening, threadPacket, verificationResult } from "./DiscoveryAccess.ts";
import * as SqlClient from "effect/sql/SqlClient";

import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { makeDiscoveryFeed } from "./DiscoveryAgentFeed.ts";
import { DiscoveryCoordinator, type Verification } from "./DiscoveryCoordinator.ts";
import { directorPacket } from "./DiscoveryDirector.ts";
import { directoryFor, linkedDirectory } from "./DiscoveryDirectory.ts";
import { PeerMcpClient } from "../peer/PeerMcpClient.ts";
import { PeerThreadRelay } from "../peer/PeerThreadRelay.ts";
import { discoveryChange } from "./DiscoveryUpdates.ts";

/**
 * A way that was worked on fewer times than this is not run dry, so an agent's wish to stop while
 * one is left goes to the owner. The owner's threads showed stops after one attempt that a second
 * attempt then solved.
 */
export const DISCOVERY_RUN_DRY_ATTEMPTS = 3;
const ENDED_LIST_MAX = 300;
const STEPS_MAX = 12;
const WAYS_MAX = 40;
const RULES_MAX = 24;
const MACHINE_IDS_MAX = 64;
const IMPORT_THREADS_MAX = 200;
const IMPORT_ATTEMPTS_MAX = 9_999;
/** How far up the threads that started a thread its goal is looked for. */
const GOAL_ANCESTRY_MAX = 8;
const STOP_OPTIONS = ["Push harder", "Let it stop"] as const;

const StoredIdea = Schema.Struct({
  name: Schema.String,
  about: Schema.optionalKey(Schema.String),
  path: Schema.optionalKey(Schema.String),
  goalId: Schema.optionalKey(DiscoveryGoalId),
  status: DiscoveryStatus,
  headline: Schema.optionalKey(Schema.String),
  detail: Schema.optionalKey(Schema.String),
  steps: Schema.Array(DiscoveryStep),
  payoff: Schema.optionalKey(DiscoveryPayoff),
  assessment: Schema.optionalKey(DiscoveryAssessment),
  withdrawn: Schema.optionalKey(Schema.String),
  ways: Schema.Array(DiscoveryWay),
  ending: Schema.optionalKey(DiscoveryEnding),
  threadId: Schema.optionalKey(ThreadId),
  imported: Schema.optionalKey(Schema.Boolean),
  /** A later result or a failed check superseded the previous independent check. */
  needsCheck: Schema.optionalKey(Schema.Boolean),
  /** Finishing the listed steps and reporting the actual target can be separate writes. */
  barMet: Schema.optionalKey(Schema.Boolean),
});
type StoredIdea = typeof StoredIdea.Type;

const StoredEnding = Schema.Struct({
  how: DiscoveryEndingHow,
  reason: Schema.String,
  reopenWhen: Schema.optionalKey(Schema.String),
  leftBehind: Schema.optionalKey(Schema.String),
});
type StoredEnding = typeof StoredEnding.Type;

const StoredDecision = Schema.Struct({
  ideaId: Schema.optionalKey(DiscoveryIdeaId),
  question: Schema.String,
  detail: Schema.optionalKey(Schema.String),
  options: Schema.Array(Schema.String),
  leadsTo: Schema.optionalKey(Schema.Array(Schema.String)),
  why: Schema.optionalKey(Schema.String),
  ifNothing: Schema.optionalKey(Schema.String),
  threadId: Schema.optionalKey(ThreadId),
  /** The side chat off the goal's lead in which the owner talks the question through. */
  chatThreadId: Schema.optionalKey(ThreadId),
  /** A stop the rules held for the owner: the last option ends the idea this way. */
  stop: Schema.optionalKey(StoredEnding),
  answer: Schema.optionalKey(
    // No `option` when the owner typed a reply instead of picking one.
    Schema.Struct({
      option: Schema.optionalKey(NonNegativeInt),
      note: Schema.optionalKey(Schema.String),
      /** The thread that closed the question for an answer given outside the board. */
      closedBy: Schema.optionalKey(ThreadId),
    }),
  ),
});
type StoredDecision = typeof StoredDecision.Type;

const StoredTalk = Schema.Struct({
  decisionId: Schema.optionalKey(Schema.String),
  ideaId: Schema.optionalKey(DiscoveryIdeaId),
  goalId: Schema.optionalKey(DiscoveryGoalId),
  text: Schema.String,
  threadId: ThreadId,
  /** The message that carried the words: the run it is in is the one that answers them. */
  messageId: MessageId,
  reply: Schema.optionalKey(Schema.String),
});

const StoredErrand = Schema.Struct({
  text: Schema.String,
  note: Schema.optionalKey(Schema.String),
  ideaId: Schema.optionalKey(DiscoveryIdeaId),
});

const StoredDecided = Schema.Struct({
  text: Schema.String,
  // Null is a separate choice. Only legacy records lack the field and may have answered
  // a question without closing it.
  answers: Schema.optionalKey(
    Schema.NullOr(Schema.Union([Schema.String, Schema.Array(Schema.String)])),
  ),
  reason: Schema.optionalKey(Schema.String),
  ideaId: Schema.optionalKey(DiscoveryIdeaId),
  threadId: Schema.optionalKey(ThreadId),
});

const StoredCompute = Schema.Struct({
  name: Schema.String,
  where: Schema.String,
  ideaId: Schema.optionalKey(DiscoveryIdeaId),
  costPerHour: Schema.optionalKey(Schema.Finite),
  shutsDownAt: Schema.optionalKey(Schema.String),
  machineIds: Schema.Array(Schema.String),
  threadId: Schema.optionalKey(ThreadId),
});
type StoredCompute = typeof StoredCompute.Type;

const IdeaJson = Schema.fromJsonString(StoredIdea);
const decodeIdea = Schema.decodeUnknownOption(IdeaJson);
const encodeIdea = Schema.encodeSync(IdeaJson);
const UpdateJson = Schema.fromJsonString(
  DiscoveryUpdate.mapFields(Struct.omit(["sequence", "superseded"])),
);
const decodeUpdate = Schema.decodeUnknownOption(UpdateJson);
const encodeUpdate = Schema.encodeSync(UpdateJson);
// Kept apart so a burst of routine attempts cannot push a win, a completed stage or an ended
// idea out of what the owner catches up on.
const UPDATE_LIMITS = {
  wins: 8,
  major: 12,
  progress: 20,
  blocks: 12,
  turns: 24,
  activity: 12,
} as const;
const UPDATE_BUCKET = {
  win: "wins",
  target: "major",
  breakthrough: "major",
  finding: "progress",
  evidence: "progress",
  failed_check: "blocks",
  withdrawn: "blocks",
  gain: "progress",
  step: "progress",
  blocked: "blocks",
  unblocked: "activity",
  opened: "activity",
  attempt: "activity",
  check: "activity",
  setback: "turns",
  ended: "turns",
  reopened: "turns",
} as const satisfies Record<DiscoveryUpdate["kind"], keyof typeof UPDATE_LIMITS>;
const directorJson = Schema.fromJsonString(DiscoveryDirector);
const encodeDirector = Schema.encodeSync(directorJson);
const decodeDirector = Schema.decodeUnknownOption(directorJson);
const BriefJson = Schema.fromJsonString(DiscoveryBrief);
const decodeBrief = Schema.decodeUnknownOption(BriefJson);
const encodeBrief = Schema.encodeSync(BriefJson);
const encodeDrive = Schema.encodeSync(Schema.fromJsonString(DiscoveryDrive));
const TalkJson = Schema.fromJsonString(StoredTalk);
const decodeTalk = Schema.decodeUnknownOption(TalkJson);
const encodeTalk = Schema.encodeSync(TalkJson);
const DecisionJson = Schema.fromJsonString(StoredDecision);
const decodeDecision = Schema.decodeUnknownOption(DecisionJson);
const encodeDecision = Schema.encodeSync(DecisionJson);
const ErrandJson = Schema.fromJsonString(StoredErrand);
const decodeErrand = Schema.decodeUnknownOption(ErrandJson);
const encodeErrand = Schema.encodeSync(ErrandJson);
const DecidedJson = Schema.fromJsonString(StoredDecided);
const decodeDecided = Schema.decodeUnknownOption(DecidedJson);
const encodeDecided = Schema.encodeSync(DecidedJson);
const ComputeJson = Schema.fromJsonString(StoredCompute);
const decodeCompute = Schema.decodeUnknownOption(ComputeJson);
const encodeCompute = Schema.encodeSync(ComputeJson);

/** Agents write free text; the board keeps what fits a tile instead of refusing the call. */
const clip = (value: string, max: number): string => {
  const trimmed = value.trim();
  return trimmed.length <= max ? trimmed : Array.from(trimmed).slice(0, max).join("").trimEnd();
};
const clipOptional = (value: string | undefined, max: number): string | undefined => {
  if (value === undefined) return undefined;
  const clipped = clip(value, max);
  return clipped.length === 0 ? undefined : clipped;
};

/** What a tile holds at a glance. The agent tools state the same numbers. */
export const DISCOVERY_TILE_LIMITS = {
  name: 48,
  headline: 80,
  detail: 160,
  stepName: 40,
  stepNote: 60,
} as const;
const ABOUT_MAX = 800;

/** A question is read at a glance and its options are buttons. The agent tool states the same. */
export const DISCOVERY_ASK_LIMITS = { text: 160, option: 40, optionNote: 140, why: 240 } as const;
const STOP_LEADS_TO = [
  "The agent keeps working the ways that are open or were never tried.",
  "The idea goes to the shelf, and you can reopen it from there.",
] as const;
const STOP_WHY =
  "A way counts as run dry only after three attempts, and this idea still has one short of that.";
const MISSING_QUESTION =
  "It shows as waiting on the owner, but the board holds no question for them. Ask it now with `t3_discovery_ask` (`decision`, this `ideaId`, 2 to 4 options) so they can answer with one click. The answer goes to the thread that worked on the idea.";
const TALK_DAYS = 7;
const ANSWERED_DAYS = 3;
const TALK_REPLY_MAX = 4_000;
const TALK_SCAN_MESSAGES = 200;

/**
 * Why a question for the owner is refused when it does not explain itself. The owner answers from
 * the board, so what an option leads to and why one is recommended have to be on the question.
 */
export function discoveryAskUnclear(input: {
  readonly options?: ReadonlyArray<string> | undefined;
  readonly optionNotes?: ReadonlyArray<string> | undefined;
  readonly why?: string | undefined;
}): string | undefined {
  const options = input.options ?? [];
  if (options.length < 2) {
    return "A question needs 2 to 4 `options`, a few words each, the one you recommend first.";
  }
  const notes = (input.optionNotes ?? []).map((note) => note.trim());
  if (notes.length !== options.length || notes.some((note) => note === "")) {
    return `The owner answers from the board and cannot ask you what a button means. Send \`optionNotes\`: one line for each of the ${options.length} options, in the same order, in plain words: what happens next if it is chosen, what it costs in time and money, and what is given up.`;
  }
  const long = notes.filter((note) => Array.from(note).length > DISCOVERY_ASK_LIMITS.optionNote);
  if (long.length > 0) {
    return `Each line of \`optionNotes\` is at most ${DISCOVERY_ASK_LIMITS.optionNote} characters. Too long: ${long.map((note) => `"${note}"`).join(", ")}.`;
  }
  const why = input.why?.trim() ?? "";
  if (why === "") {
    return "Send `why`: one or two plain sentences on why you recommend the first option over the others. The owner should not have to open your thread to learn it.";
  }
  return Array.from(why).length > DISCOVERY_ASK_LIMITS.why
    ? `\`why\` is at most ${DISCOVERY_ASK_LIMITS.why} characters.`
    : undefined;
}

/**
 * Why an item for the owner is refused, when it is too long to read at a glance. Refused and not
 * cut, so the owner never answers a question that lost its end; nothing is stored until it fits.
 */
export function discoveryAskTooLong(input: {
  readonly text: string;
  readonly options?: ReadonlyArray<string> | undefined;
}): string | undefined {
  const length = Array.from(input.text.trim()).length;
  if (length > DISCOVERY_ASK_LIMITS.text) {
    return `\`text\` is ${length} characters. The owner reads it at a glance: say it in one sentence of at most ${DISCOVERY_ASK_LIMITS.text} characters and put the background in \`note\`.`;
  }
  const long = (input.options ?? []).filter(
    (option) => Array.from(option.trim()).length > DISCOVERY_ASK_LIMITS.option,
  );
  return long.length === 0
    ? undefined
    : `Options are buttons: a few words each, at most ${DISCOVERY_ASK_LIMITS.option} characters. Too long: ${long.map((option) => `"${option}"`).join(", ")}.`;
}

/**
 * Text for a tile, cut at a word when it is too long. A cut is recorded in `over` so the writer
 * is told to send it shorter: a board of clipped paragraphs is the failure this prevents.
 */
const fit = (value: string, max: number, field: string, over: Map<string, number>): string => {
  const text = value.trim().replace(/\s+/g, " ");
  const characters = Array.from(text);
  if (characters.length <= max) return text;
  over.set(field, max);
  const cut = characters.slice(0, max - 1).join("");
  const word = cut.lastIndexOf(" ");
  return `${(word > max / 2 ? cut.slice(0, word) : cut).replace(/[\s.,;:·(-]+$/, "")}…`;
};
const fitOptional = (
  value: string | undefined,
  max: number,
  field: string,
  over: Map<string, number>,
): string | undefined => {
  if (value === undefined) return undefined;
  const fitted = fit(value, max, field, over);
  return fitted.length === 0 ? undefined : fitted;
};
const overNote = (over: ReadonlyMap<string, number>): ReadonlyArray<string> =>
  over.size === 0
    ? []
    : [
        `Too long and cut: ${Array.from(over, ([field, max]) => `\`${field}\` (${max} characters)`).join(", ")}. Send them again within those lengths. A tile is read at a glance; the idea's background goes in \`about\`.`,
      ];
/**
 * Said when steps listed by hand stop at the present, since the owner reads the rest as the work
 * left. The check by another model and the goal's finish are added by the board, so the last step
 * before them may be the current one; a list that stops there by habit is the fault.
 */
const stepsAheadNote = (steps: ReadonlyArray<DiscoveryStep>): ReadonlyArray<string> => {
  if (steps.length === 0) {
    return [
      "No steps are listed. Name the idea's `path` and `stage`, or send `steps`: what is done, the one `current` step, and every step still ahead as `upcoming`.",
    ];
  }
  return stopsAtPresent(steps)
    ? [
        "`steps` lists nothing after the current step, so the owner sees no work left before the check by another model, which the board adds itself. Name the idea's `path` and `stage`, or add each step still ahead as its own `upcoming` step. If the current step really is the last one before that check, leave it.",
      ]
    : [];
};
const stopsAtPresent = (steps: ReadonlyArray<DiscoveryStep>) =>
  steps.some((step) => step.state === "current") &&
  !steps.some((step) => step.state === "upcoming");

/**
 * Why an active idea reads badly on its tile. Judged here so the board can say it and ask for a
 * rewrite: text from before tiles had limits, or steps that stop at the present on an idea no
 * other model has checked, which by the board's own rule cannot be at its end.
 */
function rewriteReasons(
  idea: StoredIdea,
  checkedByOther: boolean,
): ReadonlyArray<"long" | "no_steps_ahead"> {
  if (idea.ending !== undefined) return [];
  const over = (text: string | undefined, max: number) =>
    text !== undefined && Array.from(text).length > max;
  const long =
    over(idea.name, DISCOVERY_TILE_LIMITS.name) ||
    over(idea.headline, DISCOVERY_TILE_LIMITS.headline) ||
    over(idea.detail, DISCOVERY_TILE_LIMITS.detail) ||
    idea.steps.some(
      (step) =>
        over(step.name, DISCOVERY_TILE_LIMITS.stepName) ||
        over(step.note, DISCOVERY_TILE_LIMITS.stepNote),
    );
  // A path is the lead's account of the whole way, so only steps sent by hand can stop short.
  const noStepsAhead =
    idea.path === undefined &&
    !idea.barMet &&
    !checkedByOther &&
    idea.status !== "win" &&
    (idea.steps.length === 0 || stopsAtPresent(idea.steps));
  return [
    ...(long ? (["long"] as const) : []),
    ...(noStepsAhead ? (["no_steps_ahead"] as const) : []),
  ];
}

/**
 * What the owner's "rewrite these" click sends a goal's lead: the faults the board found, idea by
 * idea, and the fields that fix them. It asks for records only, so it costs one short turn.
 */
function tidyRequest(input: {
  readonly goal: DiscoveryGoal;
  readonly ideas: ReadonlyArray<{
    readonly idea: DiscoveryIdea;
    readonly unasked: boolean;
  }>;
}): string {
  const paths = input.goal.paths ?? [];
  const fault = (entry: (typeof input.ideas)[number]) =>
    [
      ...(entry.idea.rewrite?.includes("long") === true ? ["text too long for a tile"] : []),
      ...(entry.idea.rewrite?.includes("no_steps_ahead") === true
        ? ["no steps listed after the current one"]
        : []),
      ...(entry.unasked ? ["waiting on the owner with no question asked"] : []),
    ].join("; ");
  return [
    `Discovery board: the owner asked for "${input.goal.name}" to be brought up to date, so they can read it at a glance and answer with a click. This updates records only: run no research, and send no \`attempt\` or \`check\`. Where a record does not say how things stand, read the thread that did the work.`,
    [
      paths.length === 0
        ? "1. Give the goal its paths and its finish first, with `t3_discovery_board` `brief`."
        : `1. The goal's paths: ${paths.map((path) => `\`${path.name}\` (${discoveryPathStages(path).join(" → ")})`).join("; ")}${input.goal.finish === undefined ? "" : `, ending at \`${input.goal.finish}\``}. Write \`brief.paths\` again where one breaks a rule below or an idea fits none; ideas on a path you rewrite keep their stage.`,
      "- `brief.paths`: one path per kind of idea this goal produces. `steps` are the stages that show a claim is true, in order from the first look, two or three plain words each. Use the owner's pipeline where the rules or your instructions describe one.",
      "- Each path's `bar` is the stage after those: the result is big enough for the goal's bar. An idea that passed every step with a small result is at `bar`, not near the end. Name it for the bar, such as `Beat 285.50`.",
      "- Leave out the check by another model and the finish: the board adds both after the bar and ticks them from what it counts. A decision by the owner is not a stage: the idea waits at the stage it is in.",
      "- `brief.finish`: what reaching the end is called, two or three words such as `Problem solved` or `Patent filed`.",
    ].join("\n"),
    "2. Write the goal's plan: call `t3_discovery_board` with `plan`. `standing` is one or two sentences on where the goal is now. `next` is what you would do next, most important first, each naming the `ideaId` it is about. The owner reads each move on the tile of the idea it names. End ideas that are dead with `end`.",
    "3. Check open questions and errands against the owner's replies and work already started. Close each answered or obsolete request with `t3_discovery_ask` `decided`, its exact id in `answers` and the outcome in `text`. Leave uncertain questions and held stops open. Never treat activity as approval or launch work again.",
    "For a new owner decision, use `t3_discovery_ask` `decision`, naming the `ideaId`: one sentence, 2 to 4 `options` with the one you recommend first, `optionNotes` for what each leads to, and `why` you recommend the first. Ask on the board. Refile an open question if it still needs the owner and lacks `optionNotes` or `why`.",
    ...(input.ideas.length === 0
      ? []
      : [
          [
            "4. For each idea listed below call `t3_discovery_idea` with its `ideaId` and:",
            "- `path` and `stage`: the path it follows and the stage it is really at now. The board then lists every stage still ahead. A result that passed its checks but is smaller than the goal's bar is at the path's `bar` stage; say its measure against the bar in `headline`.",
            `- \`name\`: what the idea is, in plain words, at most ${DISCOVERY_TILE_LIMITS.name} characters. No code names, ids or prefixes.`,
            `- \`headline\`: where it stands now, at most ${DISCOVERY_TILE_LIMITS.headline} characters.`,
            `- \`detail\`: one sentence, at most ${DISCOVERY_TILE_LIMITS.detail} characters. Background moves to \`about\`.`,
            "An idea marked as waiting on the owner with no question asked needs its question from step 3, or the status it really has.",
          ].join("\n"),
          `Ideas to rewrite:\n${input.ideas.map((entry) => `- \`${entry.idea.id}\` "${entry.idea.name}": ${fault(entry)}`).join("\n")}`,
        ]),
  ].join("\n\n");
}

/** FNV-1a: enough to tell whether a goal's records changed between two looks. */
const fingerprint = (text: string): string => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  return (hash >>> 0).toString(16);
};

/** A goal where nothing was recorded after this many wake-ups in a row is left alone. */
const DRIVE_STALLS_MAX = 2;
const TELL_MAX = 8_000;
const DRIVE_LISTED_MAX = 5;

/**
 * Sent to the thread that runs a goal when the goal stopped while its plan still had moves the
 * owner is not holding.
 */
const carryOn = (goal: DiscoveryGoal, moves: ReadonlyArray<DiscoveryPlan["next"][number]>) =>
  [
    `Discovery board: nothing is running on your goal "${goal.name}", and its plan still has moves that do not wait on the owner:`,
    "",
    ...moves
      .slice(0, DRIVE_LISTED_MAX)
      .map(
        (move, index) =>
          `${index + 1}. ${move.text}${move.ideaId === undefined ? "" : ` (idea \`${move.ideaId}\`)`}`,
      ),
    "",
    'Carry on with the first one now. The owner is away and reads the board, not this thread, so do not stop to report here or to ask here. When a move needs the owner, ask it with `t3_discovery_ask` `decision` and go on to the next move. If none of these can move without the owner, send `status: "waiting_on_you"` with `t3_discovery_idea` for each idea that waits on a question you asked, write the plan again to say so, and stop.',
  ].join("\n");

/** The first thing a goal's deputy reads, ahead of the report or wake-up that started it. */
const deputyBrief = (goal: DiscoveryGoal) =>
  [
    `Discovery board: you are the deputy for the goal "${goal.name}". The goal's lead talks with the owner. You run the work under it, so that the lead hears only what matters.`,
    [
      "- Select experiments and allocate only authorized capacity. Follow the project’s coordinator rules and holds. A registered coordinator owns launches and retries. Use t3_discovery_dispatch with managed true, empty jobs and only the notified task ids in completed. Otherwise follow the project's dispatch rules or use delegate_task. For blind tests use a new [T3 Discovery: blind] packet with only frozen inputs, never the prior answer.",
      "- The board tells you, and not the lead, each time a thread on this goal that is nobody's subagent ends a run. It also sends you back to work when the goal stops while its plan has a move that does not wait on the owner.",
      "- Read changes with the last board cursor when deciding what to do next. Batch routine results. Leave receipts, transfers, retries and resource checks to the dispatcher. Never rank, restart or cut work reserved to the owner.",
      "- Keep the goal's `plan` current with `t3_discovery_board` `plan`. The owner sees it beside the results.",
      "- What the goal's rules leave to the owner, ask on the board with `t3_discovery_ask` `decision`, and go on with the rest.",
      "- Tell the lead with t3_discovery_tell only when a decision, significant finding, decisive setback or strategy change merits interruption. Specify reason and the evidence or recommendation. Never escalate launches or status checks.",
      "- The lead passes you the owner's direction with the same tool. It comes before your own plan.",
    ].join("\n"),
    "Start by reading the board with `t3_discovery_board`. The lead has been asked to send you how the work is run here.",
  ].join("\n\n");

/**
 * What opens the side chat in which the owner talks an open question through with the goal's
 * lead: the whole question, since the lead may not have seen it, and how to answer.
 */
const chatOpening = (input: {
  readonly goal: DiscoveryGoal | undefined;
  readonly idea: { readonly name: string } | undefined;
  readonly decision: {
    readonly question: string;
    readonly detail?: string | undefined;
    readonly options: ReadonlyArray<string>;
    readonly leadsTo?: ReadonlyArray<string> | undefined;
    readonly why?: string | undefined;
    readonly ifNothing?: string | undefined;
    readonly ideaId?: string | undefined;
    readonly threadId?: string | undefined;
  };
  readonly words: string;
}) =>
  [
    `Discovery board: the owner wants to talk through an open question${input.goal === undefined ? "" : ` on "${input.goal.name}"`} before answering it. This is a side chat off the lead thread: nothing said here reaches that thread, and the question stays open until the owner answers it on the board.`,
    [
      `The question${input.idea === undefined ? "" : `, about "${input.idea.name}"${input.decision.ideaId === undefined ? "" : ` (idea \`${input.decision.ideaId}\`)`}`}: "${input.decision.question}"`,
      ...(input.decision.detail === undefined ? [] : [`What happened: ${input.decision.detail}`]),
      "The choices, the first being the one recommended:",
      ...input.decision.options.map(
        (option, index) =>
          `${index + 1}. ${option}${input.decision.leadsTo?.[index] === undefined ? "" : `: ${input.decision.leadsTo[index]}`}`,
      ),
      ...(input.decision.why === undefined
        ? []
        : [`Why the first is recommended: ${input.decision.why}`]),
      ...(input.decision.ifNothing === undefined
        ? []
        : [`If the owner does nothing: ${input.decision.ifNothing}`]),
      ...(input.decision.threadId === undefined
        ? []
        : [
            `Asked by thread \`${input.decision.threadId}\`; read it with \`t3_thread_read\` if you need what is behind the question.`,
          ]),
    ].join("\n"),
    "Answer the owner in plain words and keep it short, with your own view where they ask for one. The board shows them the last message of each of your runs here as your reply, so it has to make sense on its own. Do not start work, answer the question for them or change the board from this chat.",
    `The owner asks:\n\n${input.words}`,
  ].join("\n\n");

/** Sent to a goal's lead when the board starts its deputy. */
const deputyNotice = (goal: DiscoveryGoal, title: string) =>
  `Discovery board: "${goal.name}" now has a deputy, the thread "${title}". From now on the board tells it, and not you, when a thread on the goal ends a run, and sends it back to work when the goal stops. It keeps the plan. You hear from it only when something matters to the owner or needs your call.\n\nSend it now, with \`t3_discovery_tell\`, what it needs to run the work: which threads do what, the commands and files the work is run with, what is running, and what the owner last asked for. After that, pass on whatever the owner tells you that changes the work, and leave starting and steering workers to the deputy.`;

/** Sent to a goal's deputy when a thread on the goal that reports to nobody ends a run. */
const threadReport = (input: {
  readonly goal: DiscoveryGoal;
  readonly title: string;
  readonly failed: boolean;
  readonly ideas: ReadonlyArray<DiscoveryIdea>;
}) =>
  [
    `Discovery board: the thread "${input.title}" on your goal "${input.goal.name}" ${input.failed ? "stopped on an error" : "finished its run"}.`,
    ...(input.ideas.length === 0
      ? []
      : [
          "",
          "It works on:",
          ...input.ideas.slice(0, DRIVE_LISTED_MAX).map((idea) => {
            const stage = idea.steps.find((step) => step.state === "current")?.name;
            return `- "${idea.name}" (idea \`${idea.id}\`): ${[stage, idea.status, idea.headline].filter((part) => part !== undefined).join(" · ")}`;
          }),
        ]),
    "",
    "Read the board, write the plan again if this changes it, and start the next move that does not wait on the owner.",
  ].join("\n");

/** What the owner's answer to one move of the plan says to the thread it goes to. */
function moveReply(input: {
  readonly goal: DiscoveryGoal;
  readonly move: { readonly text: string; readonly ideaId?: DiscoveryIdeaId | undefined };
  readonly answer: "go" | "not_now" | undefined;
  readonly text: string | undefined;
}): string | undefined {
  const about = `this move from the plan for "${input.goal.name}"${input.move.ideaId === undefined ? "" : ` (idea \`${input.move.ideaId}\`)`}: "${input.move.text}"`;
  const more = input.text === undefined ? "" : `\n\n${input.text}`;
  return input.answer === "go"
    ? `Discovery board: the owner said go ahead on ${about}. Carry it out, then write the plan again with \`plan\`.${more}`
    : input.answer === "not_now"
      ? `Discovery board: the owner said not now to ${about}. Leave it, and write the plan again without it.${more}`
      : input.text === undefined
        ? undefined
        : `Discovery board: the owner wrote about ${about}${more}`;
}

const PATHS_MAX = 6;
const PLAN_NEXT_MAX = 5;
/** A stage that is the owner's call. The wait is a status, and what follows the answer is a stage. */
const DECISION_STAGE = /\b(decides?|decision|approv\w*|sign[- ]?off)\b/i;
export const DISCOVERY_PLAN_LIMITS = { standing: 240, next: 90 } as const;

/**
 * What a goal's record lacks, said to its lead each time it reads the board. The owner reads the
 * plan first, so a goal without one, or one whose plan names nothing on the board, is said here.
 */
function leadNotes(
  goal: DiscoveryGoal,
  ideas: ReadonlyArray<DiscoveryIdea>,
): ReadonlyArray<string> {
  const active = ideas.filter((idea) => idea.goalId === goal.id);
  const named = new Set((goal.plan?.next ?? []).flatMap((move) => move.ideaId ?? []));
  const unknown = Array.from(named).filter((id) => !active.some((idea) => idea.id === id));
  const unnamed = active.filter((idea) => !named.has(idea.id));
  const decisions = (goal.paths ?? []).flatMap((path) =>
    discoveryPathStages(path)
      .filter((step) => DECISION_STAGE.test(step))
      .map((step) => `\`${step}\``),
  );
  const noBar = (goal.paths ?? []).filter((path) => path.bar === undefined);
  // Ideas a rewritten path left behind: the stage they were at is no longer on it.
  const offPath = active.filter((idea) => {
    const path = (goal.paths ?? []).find(
      (known) => idea.path !== undefined && sameName(known.name, idea.path),
    );
    const at = idea.steps.find((step) => step.state === "current")?.name;
    return (
      path !== undefined &&
      at !== undefined &&
      !discoveryPathStages(path).some((step) => sameName(step, at))
    );
  });
  return [
    ...(decisions.length === 0
      ? []
      : [
          `Your paths have ${Array.from(new Set(decisions)).join(", ")} as a stage. A decision is not a stage: an idea that needs one stays at the stage it is in and shows as waiting once you ask with \`t3_discovery_ask\`. Write \`brief.paths\` again without it.`,
        ]),
    ...(noBar.length === 0
      ? []
      : [
          `These paths have no \`bar\` stage: ${noBar.map((path) => `\`${path.name}\``).join(", ")}. Passing a path's steps shows a claim is true, not that it is big enough to matter, so the owner reads an idea at the last step as nearly done. Write \`brief.paths\` again with each path's \`bar\`: the stage where the result has to meet the goal's bar, named for it. Leave out the check by another model and the finish; the board adds them.`,
        ]),
    ...(offPath.length === 0
      ? []
      : [
          `These ideas are at a stage their path no longer has: ${offPath.map((idea) => `\`${idea.id}\``).join(", ")}. Send each one's \`stage\` with \`t3_discovery_idea\`.`,
        ]),
    ...((goal.paths ?? []).length === 0
      ? [
          "Your goal has no `paths`. Write them with `brief.paths`, so each idea shows the work it has left.",
        ]
      : []),
    ...(goal.finish === undefined
      ? [
          "Your goal has no `finish`. Set `brief.finish` to what reaching the end is called, in two or three words such as `Problem solved` or `Patent filed`: the board ends every idea's steps at it.",
        ]
      : []),
    ...(goal.plan === undefined
      ? [
          "Your goal has no `plan`. Write it with `plan`: the owner reads it first, to know what is being pursued next.",
        ]
      : [
          ...(unknown.length === 0
            ? []
            : [
                `Your plan names ${unknown.map((id) => `\`${id}\``).join(", ")}, which the board does not list as active.`,
              ]),
          ...(unnamed.length === 0 || named.size === 0
            ? []
            : [
                `Not named in your plan, so shown to the owner as set aside: ${unnamed.map((idea) => `\`${idea.id}\``).join(", ")}. If one is being pursued, write the plan again with it; if one is dead, end it with \`end\`.`,
              ]),
        ]),
  ];
}

function normalizePaths(
  paths: ReadonlyArray<{
    readonly name: string;
    readonly steps: ReadonlyArray<string>;
    readonly bar?: string | undefined;
  }>,
  over: Map<string, number>,
): ReadonlyArray<DiscoveryPath> {
  const kept: Array<DiscoveryPath> = [];
  for (const path of paths.slice(0, PATHS_MAX)) {
    const name = clip(path.name, 40);
    const bar = fitOptional(path.bar, DISCOVERY_TILE_LIMITS.stepName, "paths[].bar", over);
    const steps = path.steps
      .slice(0, STEPS_MAX - 1)
      .map((step) => fit(step, DISCOVERY_TILE_LIMITS.stepName, "paths[].steps[]", over))
      .filter(
        (step, index, all) =>
          step.length > 0 &&
          all.indexOf(step) === index &&
          (bar === undefined || !sameName(step, bar)),
      );
    // Two stages make a path, and the bar is one of them.
    const stages = steps.length + (bar === undefined ? 0 : 1);
    if (name.length === 0 || stages < 2 || kept.some((known) => sameName(known.name, name))) {
      continue;
    }
    kept.push({ name, steps, ...(bar === undefined ? {} : { bar }) });
  }
  return kept;
}

/**
 * An idea's steps from the path it follows: everything before its stage is done and everything
 * after is still ahead, so the work left is on the tile without the writer listing it. Notes
 * already recorded for a stage are kept.
 */
function stepsOnPath(
  path: DiscoveryPath,
  /** `null` once every stage is behind it: the bar is met and the check by another model is next. */
  stage: string | null,
  notes: ReadonlyArray<DiscoveryStep>,
): ReadonlyArray<DiscoveryStep> | undefined {
  const stages = discoveryPathStages(path);
  const at = stage === null ? stages.length : stages.findIndex((step) => sameName(step, stage));
  if (at === -1) return undefined;
  return stages.map((name, index) => {
    const note = notes.find((step) => sameName(step.name, name))?.note;
    return {
      name,
      state: index < at ? "done" : index === at ? "current" : "upcoming",
      ...(note === undefined ? {} : { note }),
    };
  });
}
const sameName = (left: string, right: string) =>
  left.trim().toLowerCase() === right.trim().toLowerCase();

export type Escalation = "decision" | "finding" | "setback" | "strategy";

export interface DiscoveryCaller {
  readonly worker?: boolean;
  readonly threadId: ThreadId;
  readonly model: string;
}

export interface DiscoveryBriefWrite {
  readonly projectId: ProjectId;
  readonly caller?: DiscoveryCaller | undefined;
  /** The goal to write or join. Without it: the caller's goal, or a new one. */
  readonly goalId?: DiscoveryGoalId | undefined;
  readonly name?: string | undefined;
  readonly goal?: string | undefined;
  readonly bar?: string | undefined;
  readonly edge?: string | undefined;
  /** What reaching the end of this goal is called. */
  readonly finish?: string | undefined;
  readonly rules?: ReadonlyArray<string> | undefined;
  readonly paths?:
    | ReadonlyArray<{
        readonly name: string;
        readonly steps: ReadonlyArray<string>;
        readonly bar?: string | undefined;
      }>
    | undefined;
  readonly plan?:
    | {
        readonly standing: string;
        readonly next: ReadonlyArray<{
          readonly text: string;
          readonly ideaId?: DiscoveryIdeaId | undefined;
        }>;
      }
    | undefined;
  /** `true` takes the goal's lead; `false` writes the goal without joining or leading it. */
  readonly lead?: boolean | undefined;
}

export interface DiscoveryIdeaWrite {
  readonly resolves?: { readonly ids: ReadonlyArray<string>; readonly outcome: string } | undefined;
  readonly projectId: ProjectId;
  readonly caller?: DiscoveryCaller | undefined;
  readonly ideaId: DiscoveryIdeaId;
  /** Files the idea under this goal. Without it: where it is, or the caller's goal. */
  readonly goalId?: DiscoveryGoalId | undefined;
  readonly name?: string | undefined;
  /** What the idea claims and how it got here. Shown when the idea is opened, not on its tile. */
  readonly about?: string | undefined;
  /** The one of its goal's paths the idea follows, and the stage on it being worked on now. */
  readonly path?: string | undefined;
  readonly stage?: string | undefined;
  readonly status?: DiscoveryStatus | undefined;
  readonly headline?: string | undefined;
  readonly evidenceOnly?: boolean | undefined;
  readonly managedEvidence?: boolean | undefined;
  readonly evidenceOutcome?: DiscoveryEvidenceOutcome | undefined;
  readonly finding?: string | undefined;
  readonly breakthrough?: boolean | undefined;
  readonly detail?: string | undefined;
  readonly steps?: ReadonlyArray<DiscoveryStep> | undefined;
  readonly payoff?: DiscoveryPayoff | undefined;
  readonly assessment?: DiscoveryAssessment | undefined;
  readonly clearAssessment?: ReadonlyArray<keyof DiscoveryAssessment> | undefined;
  /** Ways to name without an attempt, so the board shows what is still untried. */
  readonly ways?:
    | ReadonlyArray<{
        readonly name: string;
        readonly source?: DiscoveryWaySource | undefined;
        readonly note?: string | undefined;
      }>
    | undefined;
  /** One attempt at a way. `closes` says what ended the way; without it the way stays open. */
  readonly attempt?:
    | {
        readonly way: string;
        readonly closes?: "test" | "source" | undefined;
        readonly note?: string | undefined;
      }
    | undefined;
  /** The caller checked the idea's current result independently. */
  readonly check?: boolean | undefined;
  /** The idea's measure reached its goal's bar: every step is done and the check is next. */
  readonly barMet?: boolean | undefined;
  readonly end?:
    | {
        readonly how: "won" | "killed" | "ruled_out" | "shelved";
        readonly evidence?: "test" | "source" | "argument" | undefined;
        readonly reason: string;
        readonly reopenWhen?: string | undefined;
        readonly leftBehind?: string | undefined;
      }
    | undefined;
}

/** One idea as an agent read it out of old threads, written in one call. */
export interface DiscoveryIdeaImport {
  readonly projectId: ProjectId;
  readonly caller?: DiscoveryCaller | undefined;
  readonly ideaId: DiscoveryIdeaId;
  readonly goalId?: DiscoveryGoalId | undefined;
  readonly name: string;
  readonly about?: string | undefined;
  readonly path?: string | undefined;
  readonly stage?: string | undefined;
  readonly status?: DiscoveryStatus | undefined;
  readonly headline?: string | undefined;
  readonly detail?: string | undefined;
  readonly steps?: ReadonlyArray<DiscoveryStep> | undefined;
  readonly payoff?: DiscoveryPayoff | undefined;
  readonly assessment?: DiscoveryAssessment | undefined;
  readonly clearAssessment?: ReadonlyArray<keyof DiscoveryAssessment> | undefined;
  readonly ways: ReadonlyArray<{
    readonly name: string;
    readonly attempts: number;
    readonly closedBy?: "test" | "source" | undefined;
    readonly note?: string | undefined;
    readonly source?: DiscoveryWaySource | undefined;
  }>;
  /** The old threads that worked on it. The server looks each one up and takes its model. */
  readonly threads: ReadonlyArray<{
    readonly threadId: ThreadId;
    readonly attempts?: number | undefined;
    readonly checked?: boolean | undefined;
  }>;
  readonly end?: DiscoveryIdeaWrite["end"];
}

export interface DiscoveryIdeaWriteResult {
  readonly idea: DiscoveryIdea;
  /** What the board did differently from what was asked, in words for the agent. */
  readonly notes: ReadonlyArray<string>;
}

export type DiscoveryAsk =
  | {
      readonly kind: "decision";
      readonly replaces?: string | undefined;
      readonly projectId: ProjectId;
      readonly caller?: DiscoveryCaller | undefined;
      readonly ideaId?: DiscoveryIdeaId | undefined;
      readonly question: string;
      readonly detail?: string | undefined;
      readonly options: ReadonlyArray<string>;
      /** What each option leads to, in the order of `options`. */
      readonly leadsTo?: ReadonlyArray<string> | undefined;
      readonly why?: string | undefined;
      readonly ifNothing?: string | undefined;
    }
  | {
      readonly kind: "errand" | "decided";
      readonly projectId: ProjectId;
      readonly caller?: DiscoveryCaller | undefined;
      readonly ideaId?: DiscoveryIdeaId | undefined;
      readonly text: string;
      readonly note?: string | undefined;
      /** Exact requests settled by this choice. An explicit empty list means a separate choice. */
      readonly answers?: string | ReadonlyArray<string> | undefined;
    };

export interface DiscoveryComputeWrite {
  readonly projectId: ProjectId;
  readonly caller?: DiscoveryCaller | undefined;
  /** The record to change. Without it a new record is made, which needs `name` and `where`. */
  readonly computeId?: string | undefined;
  readonly name?: string | undefined;
  readonly where?: string | undefined;
  readonly ideaId?: DiscoveryIdeaId | undefined;
  readonly costPerHour?: number | undefined;
  /** Minutes from now until the machines turn themselves off. */
  readonly shutsDownInMinutes?: number | undefined;
  readonly machineIds?: ReadonlyArray<string> | undefined;
  readonly stopped?: boolean | undefined;
}

function assess(existing: StoredIdea | undefined, write: DiscoveryIdeaWrite | DiscoveryIdeaImport) {
  const next = { ...existing?.assessment, ...write.assessment };
  for (const dimension of write.clearAssessment ?? []) delete next[dimension];
  return Object.keys(next).length === 0 ? {} : { assessment: next };
}

export interface DiscoveryAgentView {
  readonly role: "worker" | "lead" | "deputy" | "member";
  readonly board: Board;
  /** The goal the reading thread is on, through itself or the thread that started it. */
  readonly yourGoalId: DiscoveryGoalId | null;
  /** Ended ideas by name, so an agent does not start one that already ended. */
  readonly ended: ReadonlyArray<{
    readonly id: DiscoveryIdeaId;
    readonly name: string;
    readonly how: DiscoveryEndingHow;
    readonly reason: string;
    readonly reopenWhen?: string;
  }>;
  /** What the reading thread's own goal lacks, when it leads that goal. */
  readonly notes: ReadonlyArray<string>;
  /** Answers from the last day, including closures recorded by a thread. */
  readonly answers: ReadonlyArray<{
    readonly id: string;
    readonly question: string;
    readonly answer: string;
    readonly closedBy?: ThreadId;
    readonly note?: string;
    readonly ideaId?: DiscoveryIdeaId;
  }>;
}

export class DiscoveryBoard extends Context.Service<
  DiscoveryBoard,
  {
    /** Projects whose board is on. */
    readonly boards: Effect.Effect<DiscoveryBoardsResult, DiscoveryError>;
    readonly missions: (projectId: ProjectId) => Effect.Effect<DiscoveryMissions, DiscoveryError>;
    readonly directory: (
      projectId: ProjectId,
      linkedOnly?: boolean,
    ) => Effect.Effect<DiscoveryDirectory, DiscoveryError>;
    readonly recoverReviews: () => Effect.Effect<void>;
    readonly canDispatch: (
      projectId: ProjectId,
      threadId: ThreadId,
      collecting?: boolean,
      ideas?: ReadonlyArray<DiscoveryIdeaId>,
      verifierModel?: string,
    ) => Effect.Effect<boolean, DiscoveryError>;
    readonly verify: (
      projectId: ProjectId,
      deputy: ThreadId,
      result: {
        readonly childThreadId: ThreadId;
        readonly latestTerminalRunId: RunId | null;
        readonly executedModel?: string | null | undefined;
        readonly summary: string | null;
      },
    ) => Effect.Effect<typeof Verification.Type | undefined, DiscoveryError>;
    readonly dispatchableIdeas: (
      projectId: ProjectId,
      threadId: ThreadId,
    ) => Effect.Effect<
      | {
          readonly availableIdeas: ReadonlyArray<DiscoveryIdeaId>;
          readonly heldIdeas: ReadonlyArray<DiscoveryIdeaId>;
        }
      | undefined,
      DiscoveryError
    >;
    readonly dispatched: (
      projectId: ProjectId,
      worker: DiscoveryCaller,
      ideas: ReadonlyArray<DiscoveryIdeaId>,
    ) => Effect.Effect<void, DiscoveryError>;
    readonly isPacket: (threadId: ThreadId) => Effect.Effect<boolean>;
    /** False when the board is off, missing or unreadable. */
    readonly isEnabled: (projectId: ProjectId) => Effect.Effect<boolean>;
    readonly read: (projectId: ProjectId) => Effect.Effect<Board, DiscoveryError>;
    /** The board now, then again after each change to it. */
    readonly changes: (projectId: ProjectId) => Stream.Stream<Board, DiscoveryError>;
    readonly listEnded: (
      input: DiscoveryListEndedInput,
    ) => Effect.Effect<DiscoveryListEndedResult, DiscoveryError>;
    readonly setEnabled: (input: DiscoverySetEnabledInput) => Effect.Effect<void, DiscoveryError>;
    readonly answerDecision: (
      input: DiscoveryAnswerDecisionInput,
    ) => Effect.Effect<void, DiscoveryError>;
    readonly setErrand: (input: DiscoverySetErrandInput) => Effect.Effect<void, DiscoveryError>;
    readonly setIdea: (input: DiscoverySetIdeaInput) => Effect.Effect<void, DiscoveryError>;
    readonly setCompute: (input: DiscoverySetComputeInput) => Effect.Effect<void, DiscoveryError>;
    readonly tellLead: (input: DiscoveryTellLeadInput) => Effect.Effect<void, DiscoveryError>;
    /**
     * A message along a goal's chain, from the thread that wrote it: its lead to its deputy, its
     * deputy to its lead, and any other thread on the goal to the deputy.
     */
    readonly tell: (input: {
      readonly projectId: ProjectId;
      readonly caller: DiscoveryCaller;
      readonly text: string;
      readonly reason?: Escalation | undefined;
    }) => Effect.Effect<
      | { readonly sentTo: "lead" | "deputy"; readonly threadId: ThreadId }
      | { readonly sentTo: "nobody"; readonly note: string },
      DiscoveryError
    >;
    /**
     * A thread's run ended. This is what keeps a goal moving with the owner away: a thread that
     * reports to nobody is reported to its goal's deputy, which the board starts when the goal
     * has none, and a goal that stopped with moves it could still make is sent back to work.
     */
    readonly threadStopped: (input: {
      readonly threadId: ThreadId;
      readonly runId: RunId;
      readonly outcome: "completed" | "failed" | "cancelled" | "interrupted";
    }) => Effect.Effect<void>;
    readonly agentFeed: (
      projectId: ProjectId,
      caller: DiscoveryCaller,
      selection: Parameters<ReturnType<typeof makeDiscoveryFeed>>[2],
      afterWrite?: Board,
    ) => Effect.Effect<ReturnType<ReturnType<typeof makeDiscoveryFeed>>, DiscoveryError>;
    readonly readForAgent: (
      projectId: ProjectId,
      caller?: DiscoveryCaller,
      afterWrite?: Board,
    ) => Effect.Effect<DiscoveryAgentView, DiscoveryError>;
    readonly writeBrief: (input: DiscoveryBriefWrite) => Effect.Effect<Board, DiscoveryError>;
    readonly writeIdea: (
      input: DiscoveryIdeaWrite,
      verification?: { readonly deputy: ThreadId; readonly assigned: string },
    ) => Effect.Effect<DiscoveryIdeaWriteResult, DiscoveryError>;
    readonly ask: (input: DiscoveryAsk) => Effect.Effect<{ readonly id: string }, DiscoveryError>;
    readonly importIdea: (
      input: DiscoveryIdeaImport,
    ) => Effect.Effect<DiscoveryIdeaWriteResult, DiscoveryError>;
    readonly writeCompute: (
      input: DiscoveryComputeWrite,
    ) => Effect.Effect<DiscoveryCompute, DiscoveryError>;
  }
>()("t3/discovery/DiscoveryBoard") {}

interface EffortRow {
  readonly ideaId: string;
  readonly model: string;
  readonly attempts: number;
  readonly checks: number;
}

const NO_EFFORT: DiscoveryEffort = { threads: 0, models: 0, attempts: 0, checkedByOther: false };

function effortOf(rows: ReadonlyArray<EffortRow>): DiscoveryEffort {
  if (rows.length === 0) return NO_EFFORT;
  const attemptModels = new Set(rows.filter((row) => row.attempts > 0).map((row) => row.model));
  return {
    threads: rows.length,
    models: new Set(rows.map((row) => row.model)).size,
    attempts: rows.reduce((total, row) => total + row.attempts, 0),
    checkedByOther:
      attemptModels.size > 0 && rows.some((row) => row.checks > 0 && !attemptModels.has(row.model)),
  };
}

function effortByIdea(rows: ReadonlyArray<EffortRow>): Map<string, DiscoveryEffort> {
  const grouped = new Map<string, Array<EffortRow>>();
  for (const row of rows) {
    const list = grouped.get(row.ideaId);
    if (list === undefined) grouped.set(row.ideaId, [row]);
    else list.push(row);
  }
  return new Map(Array.from(grouped, ([ideaId, list]) => [ideaId, effortOf(list)]));
}

const isDiscoveryError = Schema.is(DiscoveryError);

/**
 * Sent with each turn in a Discovery project. A tool description alone was not enough: an agent
 * given a research question with no mention of the board answered it and recorded nothing.
 */
export const DISCOVERY_TURN_NOTE =
  "[T3 Code: Discovery project. Use t3_discovery_board for your role and rules before starting. Pass the last cursor as since for changes, or ideaId for one idea. Record attempts and results with t3_discovery_idea. When chat or a result settles an open question or errand, link its exact id using resolves on the report or answers on t3_discovery_ask decided. Never infer consent. Leave dispatch and receipts to the project coordinator.]";

/** Whether the project's board is on, for turn start, which is built before the board service. */
export const discoveryEnabled = (sql: SqlClient.SqlClient, projectId: ProjectId) =>
  sql<{ readonly enabled: number }>`
    SELECT enabled FROM tide_discovery_boards WHERE project_id = ${projectId}
  `.pipe(
    Effect.map((rows) => rows[0]?.enabled === 1),
    Effect.orElseSucceed(() => false),
  );

const statusRank = (status: DiscoveryStatus) => DISCOVERY_STATUSES.indexOf(status);

/** An id for a new goal from its name, kept apart from the goals the board already has. */
function freshGoalId(goals: ReadonlyArray<{ readonly id: string }>, from: string): string {
  const slug =
    from
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .split("-")
      .slice(0, 4)
      .join("-")
      .slice(0, 40) || "goal";
  for (let suffix = 1; ; suffix += 1) {
    const id = suffix === 1 ? slug : `${slug}-${suffix}`;
    if (!goals.some((goal) => goal.id === id)) return id;
  }
}

/** Why the rules will not let an agent shelve the idea itself, or null when it may. */
function discoveryEarlyStop(idea: { readonly ways: ReadonlyArray<DiscoveryWay> }): string | null {
  const attempts = idea.ways.reduce((total, way) => total + way.attempts, 0);
  // Nothing was tried, so nothing is being given up on: it goes to the shelf as untested.
  if (attempts === 0) return null;
  const thin = idea.ways.filter(
    (way) => way.state === "open" && way.attempts < DISCOVERY_RUN_DRY_ATTEMPTS,
  );
  const untried = idea.ways.filter((way) => way.state === "untried");
  if (thin.length === 0 && untried.length === 0) return null;
  const parts = [
    thin.length > 0
      ? `${thin.length} open ${thin.length === 1 ? "way has" : "ways have"} fewer than ${DISCOVERY_RUN_DRY_ATTEMPTS} attempts (${thin.map((way) => `${way.name}: ${way.attempts}`).join("; ")})`
      : null,
    untried.length > 0
      ? `${untried.length} named ${untried.length === 1 ? "way was" : "ways were"} never tried (${untried.map((way) => way.name).join("; ")})`
      : null,
  ].filter((part) => part !== null);
  return `A way counts as run dry after ${DISCOVERY_RUN_DRY_ATTEMPTS} attempts. ${parts.join(". ")}.`;
}

function normalizeSteps(
  steps: ReadonlyArray<DiscoveryStep>,
  over: Map<string, number>,
): ReadonlyArray<DiscoveryStep> {
  let current = false;
  return steps.slice(0, STEPS_MAX).flatMap((step) => {
    const name = fit(step.name, DISCOVERY_TILE_LIMITS.stepName, "steps[].name", over);
    if (name.length === 0) return [];
    // One step is current; a second claim reads as upcoming.
    const state = step.state === "current" && current ? "upcoming" : step.state;
    if (state === "current") current = true;
    const note = fitOptional(step.note, DISCOVERY_TILE_LIMITS.stepNote, "steps[].note", over);
    return [{ name, state, ...(note === undefined ? {} : { note }) }];
  });
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const launches = yield* ThreadLaunch.ThreadLaunchService;
  const coordinator = yield* Effect.serviceOption(DiscoveryCoordinator);
  const peerClient = yield* Effect.serviceOption(PeerMcpClient);
  const peerThreads = yield* Effect.serviceOption(PeerThreadRelay);
  const hub = yield* PubSub.unbounded<ProjectId>();
  const deputies = yield* Semaphore.make(1);

  const storage = <A, E, R>(effect: Effect.Effect<A, E | DiscoveryError, R>) =>
    effect.pipe(
      Effect.catchIf(
        (cause): cause is Exclude<E | DiscoveryError, DiscoveryError> => !isDiscoveryError(cause),
        (cause) =>
          Effect.logWarning("discovery.board.storage-failed", { cause }).pipe(
            Effect.andThen(Effect.fail(new DiscoveryError({ reason: "storage" }))),
          ),
      ),
    );
  const nowIso = Effect.map(DateTime.now, DateTime.formatIso);
  /** The thread that started this one, as a sub-thread or a delegated task. */
  const starterOf = (threadId: ThreadId): Effect.Effect<ThreadId | undefined> =>
    threads.getThreadShell(threadId).pipe(
      Effect.map(
        (shell) => shell?.lineage.parentThreadId ?? shell?.delegatedFrom?.threadId ?? undefined,
      ),
      Effect.orElseSucceed(() => undefined),
    );
  const changed = (projectId: ProjectId) => PubSub.publish(hub, projectId).pipe(Effect.asVoid);

  const boardRow = (projectId: ProjectId) =>
    sql<{ readonly enabled: number }>`
      SELECT enabled FROM tide_discovery_boards WHERE project_id = ${projectId}
    `.pipe(Effect.map((rows) => rows[0]));

  const goalRows = (projectId: ProjectId) =>
    sql<{
      readonly id: string;
      readonly name: string;
      readonly brief: string;
      readonly leadThreadId: string | null;
    }>`
      SELECT goal_id AS id, name, brief_json AS brief, lead_thread_id AS "leadThreadId"
      FROM tide_discovery_goals WHERE project_id = ${projectId}
      ORDER BY created_at, goal_id
    `.pipe(
      Effect.map((rows) =>
        rows.flatMap((row): Array<DiscoveryGoal> => {
          const brief = decodeBrief(row.brief);
          return Option.isNone(brief)
            ? []
            : [
                {
                  id: row.id,
                  name: row.name,
                  ...brief.value,
                  leadThreadId: row.leadThreadId === null ? null : ThreadId.make(row.leadThreadId),
                },
              ];
        }),
      ),
    );

  /**
   * The top-level thread above this one. The owner's own words go there, to the thread they would
   * otherwise open, and not to a worker it started.
   */
  const topOf = Effect.fnUntraced(function* (threadId: ThreadId) {
    let top = threadId;
    for (let depth = 0; depth < GOAL_ANCESTRY_MAX; depth += 1) {
      const starter = yield* starterOf(top);
      if (starter === undefined) break;
      top = starter;
    }
    return top;
  });

  /** A thread is on the goal it joined, or else the goal of the nearest thread that started it. */
  const goalOfThread = Effect.fnUntraced(function* (projectId: ProjectId, threadId: ThreadId) {
    const joined = new Map(
      (yield* sql<{ readonly threadId: string; readonly goalId: string }>`
        SELECT thread_id AS "threadId", goal_id AS "goalId"
        FROM tide_discovery_goal_threads WHERE project_id = ${projectId}
      `).map((row) => [row.threadId, row.goalId]),
    );
    let current: ThreadId | undefined = threadId;
    for (let depth = 0; joined.size > 0 && depth < GOAL_ANCESTRY_MAX; depth += 1) {
      if (current === undefined) break;
      const goalId = joined.get(current);
      if (goalId !== undefined) return goalId;
      current = yield* starterOf(current);
    }
    return undefined;
  });

  const requireOn = Effect.fnUntraced(function* (projectId: ProjectId) {
    const row = yield* boardRow(projectId);
    if (row === undefined || row.enabled !== 1) {
      return yield* new DiscoveryError({ reason: "board_off" });
    }
    return row;
  });

  const effortRows = (projectId: ProjectId, ended: boolean, ideaId?: string) =>
    sql<EffortRow>`
      SELECT worked.idea_id AS "ideaId", worked.model, worked.attempts, worked.checks
      FROM tide_discovery_idea_threads worked
      JOIN tide_discovery_ideas idea
        ON idea.project_id = worked.project_id AND idea.idea_id = worked.idea_id
      WHERE worked.project_id = ${projectId}
        AND ${ended ? sql`idea.ended_how IS NOT NULL` : sql`idea.ended_how IS NULL`}
        ${ideaId === undefined ? sql`` : sql`AND worked.idea_id = ${ideaId}`}
    `;

  interface IdeaRow {
    readonly id: string;
    readonly payload: string;
    readonly createdAt: string;
    readonly updatedAt: string;
  }
  const toIdea = (row: IdeaRow, efforts: Map<string, DiscoveryEffort>): Array<DiscoveryIdea> => {
    const stored = decodeIdea(row.payload);
    if (Option.isNone(stored)) return [];
    const { needsCheck, barMet: _barMet, ...idea } = stored.value;
    const counted = efforts.get(row.id) ?? NO_EFFORT;
    const effort = needsCheck || idea.withdrawn ? { ...counted, checkedByOther: false } : counted;
    const rewrite = rewriteReasons(stored.value, effort.checkedByOther);
    return [
      {
        ...idea,
        ...(idea.withdrawn && idea.status !== "waiting_on_you" && { status: "blocked" as const }),
        id: row.id,
        ...(rewrite.length === 0 ? {} : { rewrite }),
        effort,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      },
    ];
  };

  // Requests predating an agent's stop wait with the idea. A win may still need a decision,
  // and a question filed after any ending may be about the evidence it left behind.
  // Attaching that evidence changes updated_at, never the time of the ending.
  const currentRequest = sql`
    item.closed_at IS NULL AND NOT EXISTS (
      SELECT 1 FROM tide_discovery_ideas parked
      WHERE parked.project_id = item.project_id
        AND parked.idea_id = json_extract(CASE WHEN json_valid(item.payload_json) THEN item.payload_json END, '$.ideaId')
        AND parked.ended_how <> 'won'
        AND COALESCE(CASE WHEN json_valid(parked.payload_json)
          THEN json_extract(parked.payload_json, '$.ending.at') END, parked.updated_at) >= item.created_at
    )
  `;

  const reviewLock = yield* KeyedLock.make<ProjectId>();
  const directorState = Effect.fnUntraced(function* (projectId: ProjectId) {
    const [row] = yield* sql<{ readonly payload: string }>`
      SELECT payload_json AS payload FROM tide_discovery_items
      WHERE project_id = ${projectId} AND item_id = 'director' AND kind = 'director'
    `;
    return row ? Option.getOrUndefined(decodeDirector(row.payload)) : undefined;
  });
  const saveDirector = Effect.fnUntraced(function* (
    projectId: ProjectId,
    state: DiscoveryDirector,
  ) {
    yield* sql`INSERT INTO tide_discovery_items (project_id, item_id, kind, payload_json, created_at)
      VALUES (${projectId}, 'director', 'director', ${encodeDirector(state)}, ${yield* nowIso})
      ON CONFLICT (project_id,item_id) DO UPDATE SET payload_json = excluded.payload_json`;
  });

  const read: DiscoveryBoard["Service"]["read"] = Effect.fn("DiscoveryBoard.read")(function* (
    projectId,
  ) {
    const row = yield* boardRow(projectId);
    const dayAgo = DateTime.formatIso(DateTime.subtract(yield* DateTime.now, { days: 1 }));
    const talkSince = DateTime.formatIso(
      DateTime.subtract(yield* DateTime.now, { days: TALK_DAYS }),
    );
    const answeredSince = DateTime.formatIso(
      DateTime.subtract(yield* DateTime.now, { days: ANSWERED_DAYS }),
    );
    const ideaRows = yield* sql<IdeaRow>`
        SELECT idea_id AS id, payload_json AS payload, created_at AS "createdAt",
          updated_at AS "updatedAt"
        FROM tide_discovery_ideas
        WHERE project_id = ${projectId} AND ended_how IS NULL
      `;
    const efforts = effortByIdea(yield* effortRows(projectId, false));
    const goals = yield* goalRows(projectId);
    const ideas = ideaRows.flatMap((ideaRow) => toIdea(ideaRow, efforts));
    const itemRows = yield* sql<{
      readonly id: string;
      readonly kind: string;
      readonly closedAt: string | null;
      readonly payload: string;
      readonly createdAt: string;
      readonly laterChoice: string | null;
    }>`
        SELECT item_id AS id, kind, closed_at AS "closedAt", payload_json AS payload,
          created_at AS "createdAt",
          CASE WHEN kind = 'decision' AND closed_at IS NULL AND json_valid(payload_json) THEN (
            SELECT json_extract(next.payload_json, '$.text')
            FROM tide_discovery_items next
            WHERE next.project_id = item.project_id AND next.kind = 'decided'
              AND (next.created_at, next.rowid) > (item.created_at, item.rowid)
              AND json_valid(next.payload_json)
              AND json_type(next.payload_json, '$.answers') IS NULL
              AND json_extract(next.payload_json, '$.ideaId') = json_extract(item.payload_json, '$.ideaId')
            ORDER BY next.created_at, next.rowid LIMIT 1
          ) END AS "laterChoice"
        FROM tide_discovery_items item
        WHERE project_id = ${projectId} AND (
          (kind IN ('decision', 'errand') AND ${currentRequest})
          OR (kind = 'decision' AND closed_at > ${answeredSince})
          OR (kind = 'errand' AND closed_at > ${dayAgo})
          OR (kind = 'decided' AND created_at > ${dayAgo})
          OR (kind = 'compute' AND (closed_at IS NULL OR closed_at > ${dayAgo}))
          OR (kind = 'talk' AND created_at > ${talkSince})
        )
        ORDER BY created_at DESC, item_id
      `;
    const countRows = yield* sql<{ readonly how: string; readonly count: number }>`
        SELECT ended_how AS how, COUNT(*) AS count FROM tide_discovery_ideas
        WHERE project_id = ${projectId} AND ended_how IS NOT NULL GROUP BY ended_how
      `;
    const updates = yield* sql<{
      readonly sequence: number;
      readonly bucket: string;
      readonly payload: string;
    }>`
      SELECT sequence, bucket, payload_json AS payload FROM tide_discovery_updates
      WHERE project_id = ${projectId} ORDER BY sequence DESC
    `;
    const count = (how: DiscoveryEndingHow) =>
      countRows.find((entry) => entry.how === how)?.count ?? 0;
    const ended: DiscoveryEndedCounts = {
      won: count("won"),
      killedByTest: count("killed_by_test"),
      ruledOutBySource: count("ruled_out_by_source"),
      shelved: count("shelved"),
      untested: count("untested"),
    };
    const decisions: Array<DiscoveryDecision> = [];
    const answered: Array<DiscoveryAnswered> = [];
    const errands: Array<DiscoveryErrand> = [];
    const decided: Array<DiscoveryDecided> = [];
    const compute: Array<DiscoveryCompute> = [];
    const talk: Array<DiscoveryTalk> = [];
    for (const item of itemRows) {
      if (item.kind === "decision") {
        const stored = decodeDecision(item.payload);
        if (Option.isNone(stored)) continue;
        const { stop, answer, chatThreadId: _chat, ...shown } = stored.value;
        if (item.closedAt === null) {
          decisions.push({
            ...shown,
            id: item.id,
            askedAt: item.createdAt,
            ...(stop && { heldStop: true }),
            ...(item.laterChoice && { laterChoice: item.laterChoice }),
          });
          continue;
        }
        // One an agent closed is on the board as the choice it recorded.
        const said =
          answer === undefined || answer.closedBy !== undefined
            ? undefined
            : ((answer.option === undefined ? undefined : shown.options[answer.option]) ??
              answer.note);
        if (said !== undefined) {
          answered.push({
            id: item.id,
            ...(shown.ideaId === undefined ? {} : { ideaId: shown.ideaId }),
            question: shown.question,
            answer: clip(said, 200),
            at: item.closedAt,
          });
        }
      } else if (item.kind === "errand") {
        const stored = decodeErrand(item.payload);
        if (Option.isNone(stored)) continue;
        errands.push({
          ...stored.value,
          id: item.id,
          done: item.closedAt !== null,
          createdAt: item.createdAt,
        });
      } else if (item.kind === "decided") {
        const stored = decodeDecided(item.payload);
        if (Option.isNone(stored)) continue;
        const { answers: _answers, ...choice } = stored.value;
        decided.push({ ...choice, id: item.id, at: item.createdAt });
      } else if (item.kind === "compute") {
        const stored = decodeCompute(item.payload);
        if (Option.isNone(stored)) continue;
        compute.push({
          ...stored.value,
          id: item.id,
          startedAt: item.createdAt,
          ...(item.closedAt === null ? {} : { stoppedAt: item.closedAt }),
        });
      } else if (item.kind === "talk") {
        const stored = decodeTalk(item.payload);
        if (Option.isNone(stored)) continue;
        const { messageId: _messageId, ...shown } = stored.value;
        talk.push({
          ...shown,
          id: item.id,
          askedAt: item.createdAt,
          ...(item.closedAt === null ? {} : { repliedAt: item.closedAt }),
        });
      }
    }
    return {
      projectId,
      enabled: row?.enabled === 1,
      director: (yield* directorState(projectId)) ?? { every: 0, progress: 0, reports: [] },
      goals,
      ideas: ideas.toSorted(
        (left, right) =>
          statusRank(left.status) - statusRank(right.status) ||
          right.updatedAt.localeCompare(left.updatedAt),
      ),
      // Oldest first: the question waiting longest is read first.
      decisions: decisions.toReversed(),
      errands: errands.toReversed(),
      decided,
      compute: compute.toSorted(
        (left, right) =>
          Number(left.stoppedAt !== undefined) - Number(right.stoppedAt !== undefined),
      ),
      talk: talk.toReversed(),
      answered: answered.toSorted((left, right) => right.at.localeCompare(left.at)).slice(0, 24),
      updates: updates.flatMap(({ sequence, bucket, payload }) => {
        const change = decodeUpdate(payload);
        if (Option.isNone(change)) return [];
        const superseded = bucket === "turns" && UPDATE_BUCKET[change.value.kind] !== "turns";
        return [{ sequence, ...change.value, ...(superseded && { superseded: true }) }];
      }),
      ended,
    } satisfies Board;
  }, storage);

  const decodeWins = Schema.decodeUnknownOption(
    Schema.fromJsonString(Schema.Array(NonNegativeInt)),
  );
  const boards: DiscoveryBoard["Service"]["boards"] = sql<{
    readonly projectId: ProjectId;
    readonly wins: string;
    readonly breakthrough: number;
    readonly blocked: number;
    readonly progress: number;
  }>`
    SELECT b.project_id AS "projectId",
      (SELECT json_group_array(sequence) FROM tide_discovery_updates
        WHERE project_id = b.project_id AND bucket = 'wins') AS wins,
      COALESCE((SELECT MAX(sequence) FROM tide_discovery_updates
        WHERE project_id = b.project_id AND bucket = 'major'), 0) AS breakthrough,
      COALESCE((SELECT MAX(sequence) FROM tide_discovery_updates
        WHERE project_id = b.project_id AND bucket = 'blocks'), 0) AS blocked,
      COALESCE((SELECT MAX(sequence) FROM tide_discovery_updates
        WHERE project_id = b.project_id AND bucket = 'progress'), 0) AS progress
    FROM tide_discovery_boards b WHERE b.enabled = 1 ORDER BY b.project_id
  `.pipe(
    Effect.map((rows) =>
      rows.map(({ wins: raw, ...item }) => {
        const wins = Option.getOrElse(decodeWins(raw), () => []);
        return { ...item, win: Math.max(0, ...wins), ...(wins.length && { wins }) };
      }),
    ),
    Effect.flatMap((rows) =>
      Effect.forEach(rows, ({ projectId }) =>
        Effect.gen(function* () {
          return (yield* directoryFor(sql, projectId, yield* goalRows(projectId), false))
            .navigation;
        }),
      ).pipe(
        Effect.map((navigation) => ({
          projectIds: rows.map((row) => row.projectId),
          navigation,
          highlights: rows.filter(
            (row) => row.win || row.breakthrough || row.blocked || row.progress,
          ),
        })),
      ),
    ),
    storage,
    Effect.withSpan("DiscoveryBoard.boards"),
  );

  const isEnabled: DiscoveryBoard["Service"]["isEnabled"] = (projectId) =>
    discoveryEnabled(sql, projectId);

  const changes: DiscoveryBoard["Service"]["changes"] = (projectId) =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Subscribed before the first read, so a write between the two is not missed.
        const subscription = yield* PubSub.subscribe(hub);
        return Stream.concat(
          Stream.make(projectId),
          Stream.fromSubscription(subscription).pipe(Stream.filter((id) => id === projectId)),
        ).pipe(
          // Each read includes all committed changes. Drain a waiting batch in one snapshot.
          Stream.chunks,
          Stream.mapEffect(() => read(projectId)),
        );
      }),
    );

  const listEnded: DiscoveryBoard["Service"]["listEnded"] = Effect.fn("DiscoveryBoard.listEnded")(
    function* (input) {
      const matches =
        input.how === undefined ? sql`ended_how IS NOT NULL` : sql`ended_how = ${input.how}`;
      const byId = input.ideaId === undefined ? sql`` : sql`AND idea_id = ${input.ideaId}`;
      const rows = yield* sql<IdeaRow>`
        SELECT idea_id AS id, payload_json AS payload, created_at AS "createdAt",
          updated_at AS "updatedAt"
        FROM tide_discovery_ideas
        WHERE project_id = ${input.projectId} AND ${matches} ${byId}
        ORDER BY updated_at DESC, idea_id LIMIT ${ENDED_LIST_MAX}
      `;
      const [total] = yield* sql<{ readonly count: number }>`
        SELECT COUNT(*) AS count FROM tide_discovery_ideas
        WHERE project_id = ${input.projectId} AND ${matches} ${byId}
      `;
      const efforts = effortByIdea(yield* effortRows(input.projectId, true, input.ideaId));
      return {
        ideas: rows.flatMap((row) => toIdea(row, efforts)),
        total: total?.count ?? 0,
      };
    },
    storage,
  );

  const captureReview = (
    projectId: ProjectId,
    threadId: ThreadId,
    runId: RunId | undefined,
    success: boolean,
  ) =>
    reviewLock.withLock(
      projectId,
      Effect.gen(function* () {
        const state = yield* directorState(projectId);
        if (state?.active !== threadId) return false;
        const messages = success
          ? (yield* threads.getProjectThreadRecords({ projectId, threadId }, ["messages"], {
              recentMessageLimit: 12,
            })).messages
          : [];
        const answer = messages
          .findLast(
            (m) => m.role === "assistant" && m.runId === runId && !m.streaming && m.text.trim(),
          )
          ?.text.trim();
        const at = yield* nowIso;
        yield* sql.withTransaction(
          Effect.gen(function* () {
            const current = yield* directorState(projectId);
            if (current?.active !== threadId) return;
            const { active: _active, ...rest } = current;
            yield* saveDirector(
              projectId,
              answer
                ? {
                    ...rest,
                    reports: [{ threadId, at, text: clip(answer, 5000) }, ...current.reports].slice(
                      0,
                      3,
                    ),
                  }
                : { ...rest, failed: true },
            );
          }),
        );
        yield* changed(projectId);
        return true;
      }),
    );

  const requestReview = (projectId: ProjectId, manual = false) =>
    reviewLock.withLock(
      projectId,
      Effect.gen(function* () {
        const [pending] = yield* sql<{ readonly active: string | null; readonly due: number }>`
        SELECT json_extract(payload_json,'$.active') AS active,
          (json_extract(payload_json,'$.every')>0 AND json_extract(payload_json,'$.progress') >= json_extract(payload_json,'$.every')
            AND coalesce(json_extract(payload_json,'$.failed'),0)=0) AS due
        FROM tide_discovery_items WHERE project_id = ${projectId} AND item_id = 'director' AND kind = 'director'`;
        if (pending?.active || (!manual && !pending?.due)) return;
        if (!(yield* isEnabled(projectId))) return;
        const board = yield* read(projectId);
        let lead;
        for (const goal of board.goals) {
          if (!goal.leadThreadId || goal.paused) continue;
          const candidate = yield* threads.getThreadShell(goal.leadThreadId);
          if (candidate && candidate.archivedAt === null && candidate.deletedAt == null) {
            lead = candidate;
            break;
          }
        }
        if (!lead) {
          if (manual) return yield* new DiscoveryError({ reason: "no_lead_thread" });
          return;
        }
        const campaign = Option.isSome(coordinator)
          ? yield* coordinator.value.review(
              projectId,
              board.goals.flatMap((goal) => (goal.deputyThreadId ? [goal.deputyThreadId] : [])),
            )
          : undefined;
        const text = directorPacket(board, yield* listEnded({ projectId }), campaign);
        const threadId = ThreadId.make(yield* random.uuidV4());
        const identity = `discovery:review:${threadId}`;
        yield* sql.withTransaction(
          Effect.gen(function* () {
            const current = yield* directorState(projectId);
            yield* saveDirector(projectId, {
              every: current?.every ?? 0,
              progress: 0,
              reports: current?.reports ?? [],
              active: threadId,
            });
          }),
        );
        yield* changed(projectId);
        const started = yield* launches
          .launch({
            commandId: CommandId.make(identity),
            threadId,
            projectId,
            title: "Independent scientific review",
            titleRenamed: true,
            modelSelection: lead.modelSelection,
            runtimeMode: "approval-required",
            interactionMode: "plan",
            workspaceStrategy: { type: "root" },
            initialMessage: { messageId: MessageId.make(identity), text, attachments: [] },
            createdBy: manual ? "user" : "system",
            creationSource: "server",
          })
          .pipe(Effect.option);
        if (Option.isNone(started)) {
          yield* sql`UPDATE tide_discovery_items SET payload_json =
          json_set(json_remove(payload_json,'$.active'),'$.failed',json('true'))
          WHERE project_id=${projectId} AND item_id='director'`;
          yield* changed(projectId);
          if (manual) return yield* new DiscoveryError({ reason: "send_failed" });
        }
      }),
    );

  const recoverReviews: DiscoveryBoard["Service"]["recoverReviews"] = Effect.fn(
    "DiscoveryBoard.recoverReviews",
  )(
    function* () {
      const pending = yield* sql<{ readonly projectId: string; readonly active: string }>`
        SELECT project_id AS "projectId", json_extract(payload_json,'$.active') AS active
        FROM tide_discovery_items WHERE kind = 'director' AND item_id='director'
          AND json_valid(payload_json) AND json_type(payload_json,'$.active') = 'text'
      `;
      for (const row of pending) {
        const thread = ThreadId.make(row.active);
        const shell = yield* threads.getThreadShell(thread);
        if (shell && shell.activeRunId !== null) continue;
        yield* captureReview(
          ProjectId.make(row.projectId),
          thread,
          shell?.latestRunId ?? undefined,
          shell?.status === "completed",
        );
      }
    },
    Effect.catchCause((cause) => Effect.logWarning("discovery.review.recovery", { cause })),
  );

  const setEnabled: DiscoveryBoard["Service"]["setEnabled"] = Effect.fn(
    "DiscoveryBoard.setEnabled",
  )(function* (input) {
    if (input.reviewEvery !== undefined || input.reviewNow) {
      yield* requireOn(input.projectId);
      if (input.reviewEvery !== undefined) {
        const every = input.reviewEvery;
        yield* reviewLock.withLock(
          input.projectId,
          sql.withTransaction(
            Effect.gen(function* () {
              const prior = yield* directorState(input.projectId);
              yield* saveDirector(input.projectId, {
                every,
                progress: 0,
                reports: prior?.reports ?? [],
                ...(prior?.active && { active: prior.active }),
              });
            }),
          ),
        );
        yield* changed(input.projectId);
      }
      if (input.reviewNow) yield* requestReview(input.projectId, true);
      return;
    }
    const now = yield* nowIso;
    yield* sql`
      INSERT INTO tide_discovery_boards (project_id, enabled, updated_at)
      VALUES (${input.projectId}, ${input.enabled ? 1 : 0}, ${now})
      ON CONFLICT (project_id) DO UPDATE SET enabled = excluded.enabled,
        updated_at = excluded.updated_at
    `;
    yield* changed(input.projectId);
  }, storage);

  const loadIdea = Effect.fnUntraced(function* (projectId: ProjectId, ideaId: DiscoveryIdeaId) {
    const [row] = yield* sql<{ readonly payload: string }>`
      SELECT payload_json AS payload FROM tide_discovery_ideas
      WHERE project_id = ${projectId} AND idea_id = ${ideaId}
    `;
    return row === undefined ? Option.none<StoredIdea>() : decodeIdea(row.payload);
  });

  const pruneUpdates = (projectId: ProjectId, group: keyof typeof UPDATE_LIMITS) => sql`
    DELETE FROM tide_discovery_updates
    WHERE project_id = ${projectId} AND bucket = ${group} AND sequence <= (
      SELECT sequence FROM tide_discovery_updates
      WHERE project_id = ${projectId} AND bucket = ${group}
      ORDER BY sequence DESC LIMIT 1 OFFSET ${UPDATE_LIMITS[group]}
    )
  `;

  // Retire overturned results with their reversal. Otherwise a result could reappear
  // once the more recent reversal ages out of its own window.
  const retireUpdates = (projectId: ProjectId, ideaId: DiscoveryIdeaId, keepBlock: boolean) => sql`
    UPDATE tide_discovery_updates SET bucket = 'turns'
    WHERE project_id = ${projectId} AND bucket IN ('wins', 'major', 'progress', 'blocks')
      AND json_extract(payload_json, '$.ideaId') = ${ideaId}
      AND (json_extract(payload_json, '$.kind') <> 'blocked' OR ${keepBlock ? 0 : 1})
  `;

  const saveIdea = Effect.fnUntraced(function* (
    projectId: ProjectId,
    ideaId: DiscoveryIdeaId,
    idea: StoredIdea,
    before?: StoredIdea,
    report?: Parameters<typeof discoveryChange>[2],
  ) {
    const now = yield* nowIso;
    yield* sql`
      INSERT INTO tide_discovery_ideas (
        project_id, idea_id, ended_how, payload_json, created_at, updated_at
      ) VALUES (
        ${projectId}, ${ideaId}, ${idea.ending?.how ?? null}, ${encodeIdea(idea)}, ${now}, ${now}
      )
      ON CONFLICT (project_id, idea_id) DO UPDATE SET ended_how = excluded.ended_how,
        payload_json = excluded.payload_json, updated_at = excluded.updated_at
    `;
    // Imports and housekeeping writes describe an existing state, never a new result.
    if (!before && !report) return;
    let change = discoveryChange(before, idea, report);
    if ((change?.kind === "breakthrough" || change?.kind === "finding") && change.after) {
      // A retry can confirm the same finding without earning a second alert. A reversal
      // retires the original, so proving it again after a failed check still counts.
      const [repeat] = yield* sql`
        SELECT 1 FROM tide_discovery_updates
        WHERE project_id = ${projectId} AND bucket IN ('progress', 'major')
          AND json_extract(payload_json, '$.ideaId') = ${ideaId}
          AND json_extract(payload_json, '$.kind') IN ('breakthrough', ${change.kind})
          AND json_extract(payload_json, '$.after') = ${change.after}
        LIMIT 1
      `;
      if (repeat) change = discoveryChange(before, idea, { ...report, finding: undefined });
    }
    if (!change) return;
    const bucket =
      change.kind === "evidence" &&
      (idea.ending || idea.status === "blocked" || idea.status === "win")
        ? "activity"
        : UPDATE_BUCKET[change.kind];
    const retire =
      bucket === "turns" ||
      bucket === "blocks" ||
      bucket === "wins" ||
      (before?.status === "blocked" && change.kind !== "evidence");
    if (retire) {
      yield* retireUpdates(projectId, ideaId, idea.status === "blocked" && !idea.ending);
    }
    if (
      !retire &&
      (report?.validityChanged ||
        (report?.independentCheck && report.status === "win") ||
        (bucket === "major" && !report?.evidence))
    ) {
      yield* sql`UPDATE tide_discovery_updates SET bucket = 'turns'
        WHERE project_id=${projectId} AND bucket='blocks'
        AND json_extract(payload_json,'$.ideaId') = ${ideaId}
        AND json_extract(payload_json,'$.kind') IN ('failed_check', ${idea.withdrawn ? "failed_check" : "withdrawn"})`;
      yield* pruneUpdates(projectId, "turns");
    }
    const payload = encodeUpdate({
      ...change,
      ideaId,
      name: clip(idea.name, DISCOVERY_TILE_LIMITS.name),
      at: now,
      ...(change.before && { before: clip(change.before, DISCOVERY_TILE_LIMITS.headline) }),
      ...(change.after && { after: clip(change.after, 200) }),
      ...(change.note && { note: clip(change.note, 200) }),
    });
    yield* sql`
      INSERT INTO tide_discovery_updates (project_id, bucket, payload_json)
      VALUES (${projectId}, ${bucket}, ${payload})
    `;
    if (!["opened", "attempt", "reopened"].includes(change.kind)) {
      yield* sql`UPDATE tide_discovery_items SET payload_json =
        json_set(payload_json,'$.progress',json_extract(payload_json,'$.progress')+1)
        WHERE project_id=${projectId} AND item_id='director' AND kind='director'
        AND json_extract(payload_json,'$.every')>0`;
    }
    yield* pruneUpdates(projectId, bucket);
    if (retire && bucket !== "turns") yield* pruneUpdates(projectId, "turns");
  });

  const readIdea = Effect.fnUntraced(function* (projectId: ProjectId, ideaId: DiscoveryIdeaId) {
    const [row] = yield* sql<IdeaRow>`
      SELECT idea_id AS id, payload_json AS payload, created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM tide_discovery_ideas WHERE project_id = ${projectId} AND idea_id = ${ideaId}
    `;
    const worked = yield* sql<EffortRow>`
      SELECT idea_id AS "ideaId", model, attempts, checks FROM tide_discovery_idea_threads
      WHERE project_id = ${projectId} AND idea_id = ${ideaId}
    `;
    const idea = row === undefined ? undefined : toIdea(row, effortByIdea(worked))[0];
    if (idea === undefined) return yield* new DiscoveryError({ reason: "not_found" });
    return idea;
  });

  const insertItem = Effect.fnUntraced(function* (
    projectId: ProjectId,
    kind: "decision" | "errand" | "decided" | "compute" | "talk",
    payload: string,
  ) {
    const id = yield* random.uuidV4();
    yield* sql`
      INSERT INTO tide_discovery_items (project_id, item_id, kind, payload_json, created_at)
      VALUES (${projectId}, ${id}, ${kind}, ${payload}, ${yield* nowIso})
    `;
    return id;
  });

  /** A record that is already stopped keeps the time it stopped. */
  const closeCompute = Effect.fnUntraced(function* (
    projectId: ProjectId,
    computeId: string,
    stopped: boolean,
  ) {
    yield* stopped
      ? sql`
          UPDATE tide_discovery_items SET closed_at = ${yield* nowIso}
          WHERE project_id = ${projectId} AND item_id = ${computeId} AND kind = 'compute'
            AND closed_at IS NULL
        `
      : sql`
          UPDATE tide_discovery_items SET closed_at = NULL
          WHERE project_id = ${projectId} AND item_id = ${computeId} AND kind = 'compute'
        `;
  });

  const closeIdeaDecisions = Effect.fnUntraced(function* (
    projectId: ProjectId,
    ideaId: DiscoveryIdeaId,
    scope: "held" | "all",
  ) {
    yield* sql`
      UPDATE tide_discovery_items SET closed_at = ${yield* nowIso}
      WHERE project_id = ${projectId} AND kind = 'decision' AND closed_at IS NULL
        AND json_extract(payload_json, '$.ideaId') = ${ideaId}
        AND (${scope} = 'all' OR json_extract(payload_json, '$.stop') IS NOT NULL)
    `;
  });

  const send = Effect.fnUntraced(function* (input: {
    readonly projectId: ProjectId;
    readonly threadId: ThreadId;
    readonly text: string;
  }) {
    const identity = `discovery:${yield* random.uuidV4()}`;
    yield* threads.sendToThread({
      projectId: input.projectId,
      threadId: input.threadId,
      commandId: CommandId.make(identity),
      messageId: MessageId.make(identity),
      text: input.text,
      attachments: [],
      mode: "auto",
      createdBy: "user",
      creationSource: "server",
    });
    return MessageId.make(identity);
  });
  /**
   * Keeps what the owner wrote from the board, so the reply of the thread it went to can be shown
   * where they wrote it.
   */
  const recordTalk = (input: {
    readonly projectId: ProjectId;
    readonly about:
      | { readonly decisionId: string }
      | { readonly ideaId: DiscoveryIdeaId }
      | { readonly goalId: string };
    readonly text: string;
    readonly threadId: ThreadId;
    readonly messageId: MessageId;
  }) =>
    insertItem(
      input.projectId,
      "talk",
      encodeTalk({
        ...("goalId" in input.about
          ? { goalId: DiscoveryGoalId.make(input.about.goalId) }
          : input.about),
        text: input.text,
        threadId: input.threadId,
        messageId: input.messageId,
      }),
    );

  /**
   * A run ended: what the owner wrote into it from the board gets the run's last words as its
   * reply. Words still queued for a later run wait for that one.
   */
  const captureReplies = Effect.fnUntraced(
    function* (projectId: ProjectId, threadId: ThreadId, runId: RunId) {
      const waiting = yield* sql<{ readonly id: string; readonly payload: string }>`
        SELECT item_id AS id, payload_json AS payload FROM tide_discovery_items
        WHERE project_id = ${projectId} AND kind = 'talk' AND closed_at IS NULL
          AND json_extract(payload_json, '$.threadId') = ${threadId}
      `;
      if (waiting.length === 0) return;
      const { messages } = yield* threads.getProjectThreadRecords(
        { projectId, threadId },
        ["messages"],
        {
          recentMessageLimit: TALK_SCAN_MESSAGES,
        },
      );
      let answered = false;
      for (const row of waiting) {
        const stored = Option.getOrUndefined(decodeTalk(row.payload));
        if (stored === undefined) continue;
        const asked = messages.findIndex((message) => message.id === stored.messageId);
        if (asked === -1 || messages[asked]?.runId !== runId) continue;
        const reply = messages
          .slice(asked + 1)
          .findLast(
            (message) =>
              message.runId === runId && message.role === "assistant" && message.text.trim() !== "",
          )?.text;
        yield* sql`
          UPDATE tide_discovery_items SET closed_at = ${yield* nowIso},
            payload_json = ${encodeTalk({
              ...stored,
              ...(reply === undefined
                ? {}
                : { reply: Array.from(reply.trim()).slice(0, TALK_REPLY_MAX).join("") }),
            })}
          WHERE project_id = ${projectId} AND item_id = ${row.id}
        `;
        answered = true;
      }
      if (answered) yield* changed(projectId);
    },
    (effect, _projectId, threadId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("discovery.board.capture-reply-failed", { threadId, cause }),
        ),
      ),
  );
  /** An answer is kept even when its thread is gone; the agent reads it from the board instead. */
  const sendQuietly = (input: Parameters<typeof send>[0]) =>
    send(input).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("discovery.board.send-failed", { threadId: input.threadId, cause }),
      ),
    );

  /** A goal's deputy while its thread is still there. A deleted or archived one is gone. */
  const liveDeputy = Effect.fnUntraced(function* (goal: DiscoveryGoal) {
    if (goal.deputyThreadId === undefined) return undefined;
    const shell = yield* threads.getThreadShell(goal.deputyThreadId);
    return shell === null || shell.archivedAt !== null ? undefined : goal.deputyThreadId;
  });

  /**
   * Shows a thread under another in the thread list, so a goal reads as lead, deputy, workers.
   * Nesting changes only where the thread is listed and what a settle of the parent takes along.
   */
  const nestUnder = Effect.fnUntraced(
    function* (threadId: ThreadId, parentThreadId: ThreadId) {
      yield* threads.dispatch({
        type: "thread.nest",
        commandId: CommandId.make(`discovery:nest:${yield* random.uuidV4()}`),
        threadId,
        parentThreadId,
      });
    },
    (effect, threadId, parentThreadId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("discovery.board.nest-failed", { threadId, parentThreadId, cause }),
        ),
      ),
  );

  /**
   * Sends to a goal's deputy, starting one first when the goal has none. It runs on the lead's
   * model and settings. One at a time, so two reports arriving together start one deputy.
   */
  const toDeputy = (input: {
    readonly projectId: ProjectId;
    readonly goalId: string;
    readonly text: string;
  }) =>
    deputies.withPermits(1)(
      Effect.gen(function* () {
        const goal = (yield* goalRows(input.projectId)).find((known) => known.id === input.goalId);
        if (goal === undefined || goal.leadThreadId === null) return undefined;
        const deputy = yield* liveDeputy(goal);
        if (deputy !== undefined) {
          yield* send({ projectId: input.projectId, threadId: deputy, text: input.text });
          return deputy;
        }
        const lead = yield* threads.getThreadShell(goal.leadThreadId);
        if (lead === null) return undefined;
        const identity = `discovery:deputy:${yield* random.uuidV4()}`;
        const title = `${goal.name} deputy`;
        const launched = yield* launches.launch({
          commandId: CommandId.make(identity),
          projectId: input.projectId,
          title,
          titleRenamed: true,
          modelSelection: lead.modelSelection,
          runtimeMode: lead.runtimeMode,
          interactionMode: lead.interactionMode,
          workspaceStrategy: { type: "root" },
          initialMessage: {
            messageId: MessageId.make(identity),
            text: `${deputyBrief(goal)}\n\n${input.text}`,
            attachments: [],
          },
          createdBy: "user",
          creationSource: "server",
        });
        // Set in place: the goal's plan may have been written again since it was read.
        yield* sql`
          UPDATE tide_discovery_goals
          SET brief_json = json_set(brief_json, '$.deputyThreadId', ${launched.threadId})
          WHERE project_id = ${input.projectId} AND goal_id = ${goal.id}
        `;
        yield* sql`
          INSERT INTO tide_discovery_goal_threads (project_id, thread_id, goal_id)
          VALUES (${input.projectId}, ${launched.threadId}, ${goal.id})
          ON CONFLICT (project_id, thread_id) DO UPDATE SET goal_id = excluded.goal_id
        `;
        yield* nestUnder(launched.threadId, goal.leadThreadId);
        yield* changed(input.projectId);
        yield* sendQuietly({
          projectId: input.projectId,
          threadId: goal.leadThreadId,
          text: deputyNotice(goal, title),
        });
        return launched.threadId;
      }),
    );

  /**
   * An ended idea's threads are done, so each is settled, after its run if it is in one. A thread
   * that still works on a live idea, or leads or runs a goal, is left as it is.
   */
  const settleThreadsOf = Effect.fnUntraced(
    function* (projectId: ProjectId, ideaId: DiscoveryIdeaId) {
      const worked = yield* sql<{ readonly threadId: string }>`
        SELECT thread_id AS "threadId" FROM tide_discovery_idea_threads
        WHERE project_id = ${projectId} AND idea_id = ${ideaId}
      `;
      const busy = yield* sql<{ readonly threadId: string }>`
        SELECT DISTINCT worked.thread_id AS "threadId"
        FROM tide_discovery_idea_threads worked
        JOIN tide_discovery_ideas idea
          ON idea.project_id = worked.project_id AND idea.idea_id = worked.idea_id
        WHERE worked.project_id = ${projectId} AND idea.ended_how IS NULL
      `;
      const kept = new Set<string>([
        ...busy.map((row) => row.threadId),
        ...(yield* goalRows(projectId)).flatMap((goal) => [
          ...(goal.leadThreadId === null ? [] : [goal.leadThreadId]),
          ...(goal.deputyThreadId === undefined ? [] : [goal.deputyThreadId]),
        ]),
      ]);
      for (const row of worked) {
        if (kept.has(row.threadId)) continue;
        yield* threads
          .settleThread({
            threadId: ThreadId.make(row.threadId),
            commandId: CommandId.make(`discovery:settle:${yield* random.uuidV4()}`),
            byOwnAgent: true,
          })
          .pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("discovery.board.settle-failed", {
                threadId: row.threadId,
                cause,
              }),
            ),
          );
      }
    },
    (effect, _projectId, ideaId) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("discovery.board.settle-failed", { ideaId, cause }),
        ),
      ),
  );

  /**
   * The steps an idea gets from `path` and `stage`, or what to say when they do not fit. Without
   * either, the steps the writer sent stand, with a pointer to the goal's paths when it has some.
   */
  const stepsFromPath = (input: {
    readonly goal: DiscoveryGoal | undefined;
    readonly path: string | undefined;
    readonly stage: string | undefined;
    readonly known: {
      readonly path?: string | undefined;
      readonly steps: ReadonlyArray<DiscoveryStep>;
    };
    readonly sent: ReadonlyArray<DiscoveryStep> | undefined;
    /** The bar is met: every stage of the path is behind the idea. */
    readonly past: boolean;
    readonly notes: Array<string>;
  }): { readonly path: string; readonly steps: ReadonlyArray<DiscoveryStep> } | undefined => {
    const paths = input.goal?.paths ?? [];
    const listed = paths.map((path) => `\`${path.name}\``).join(", ");
    if (
      input.path === undefined &&
      input.stage === undefined &&
      !(input.past && input.known.path !== undefined)
    ) {
      if (input.sent !== undefined && paths.length > 0) {
        input.notes.push(
          `Your goal has paths (${listed}). Name the idea's \`path\` and \`stage\` and the board lists every stage still ahead; send \`steps\` only when no path fits.`,
        );
      }
      return undefined;
    }
    const name = input.path ?? input.known.path;
    const path = paths.find((known) => name !== undefined && sameName(known.name, name));
    if (path === undefined) {
      input.notes.push(
        paths.length === 0
          ? "The idea's goal has no `paths`, so `path` and `stage` were not used. The goal's lead writes them once with `brief`; until then send `steps`."
          : `The idea's goal has no path \`${name ?? ""}\`. Its paths: ${listed}.`,
      );
      return undefined;
    }
    const current = input.known.steps.find((step) => step.state === "current")?.name;
    const stage = input.past ? null : (input.stage ?? current ?? path.steps[0]);
    const steps =
      stage === undefined
        ? undefined
        : stepsOnPath(path, stage, [...input.known.steps, ...(input.sent ?? [])]);
    if (steps === undefined) {
      input.notes.push(
        `\`${stage ?? ""}\` is not a stage of the path \`${path.name}\`. Its stages: ${discoveryPathStages(
          path,
        )
          .map((step) => `\`${step}\``)
          .join(", ")}.`,
      );
      return undefined;
    }
    return { path: path.name, steps };
  };

  const hasOwnerRequest = Effect.fnUntraced(function* (
    projectId: ProjectId,
    ideaId: DiscoveryIdeaId,
  ) {
    const [open] = yield* sql`
      SELECT 1 FROM tide_discovery_items item
      WHERE project_id = ${projectId} AND kind IN ('decision', 'errand') AND ${currentRequest}
        AND json_valid(payload_json) AND json_extract(payload_json, '$.ideaId') = ${ideaId}
      LIMIT 1
    `;
    return open !== undefined;
  });

  const releaseWait = Effect.fnUntraced(function* (projectId: ProjectId, ideaId: DiscoveryIdeaId) {
    const idea = Option.getOrUndefined(yield* loadIdea(projectId, ideaId));
    if (
      idea?.status === "waiting_on_you" &&
      !idea.ending &&
      !(yield* hasOwnerRequest(projectId, ideaId))
    ) {
      yield* saveIdea(projectId, ideaId, { ...idea, status: "slow" });
    }
  });

  /** The goal an agent named, when the board has it; a wrong name is said and not obeyed. */
  const knownGoal = Effect.fnUntraced(function* (
    projectId: ProjectId,
    goalId: DiscoveryGoalId | undefined,
    notes: Array<string>,
  ) {
    if (goalId === undefined) return undefined;
    const [row] = yield* sql<{ readonly id: string }>`
      SELECT goal_id AS id FROM tide_discovery_goals
      WHERE project_id = ${projectId} AND goal_id = ${goalId}
    `;
    if (row !== undefined) return goalId;
    notes.push(
      `The board has no goal \`${goalId}\`, so the idea was not filed under it. Read the board for the goals it has.`,
    );
    return undefined;
  });

  const writeBrief: DiscoveryBoard["Service"]["writeBrief"] = Effect.fn(
    "DiscoveryBoard.writeBrief",
  )(function* (input) {
    const callerGoal =
      input.caller === undefined
        ? undefined
        : yield* goalOfThread(input.projectId, input.caller.threadId);
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* requireOn(input.projectId);
        const goals = yield* goalRows(input.projectId);
        const name = clipOptional(input.name, 60);
        const text = clipOptional(input.goal, 600);
        const goalId = input.goalId ?? callerGoal ?? freshGoalId(goals, name ?? text ?? "");
        const before = goals.find((known) => known.id === goalId);
        const goal = text ?? before?.goal;
        if (goal === undefined) return yield* new DiscoveryError({ reason: "goal_required" });
        const bar = clipOptional(input.bar, 400) ?? before?.bar;
        const edge = clipOptional(input.edge, 400) ?? before?.edge;
        const rules =
          input.rules === undefined
            ? (before?.rules ?? [])
            : input.rules
                .slice(0, RULES_MAX)
                .map((rule) => clip(rule, 240))
                .filter((rule) => rule.length > 0);
        const finish = clipOptional(input.finish, DISCOVERY_TILE_LIMITS.stepName) ?? before?.finish;
        // The board ends every idea at the finish itself, so a path does not list it again.
        const paths = (
          input.paths === undefined ? (before?.paths ?? []) : normalizePaths(input.paths, new Map())
        )
          .map((path) => ({
            ...path,
            steps: path.steps.filter((step) => finish === undefined || !sameName(step, finish)),
          }))
          .filter((path) => discoveryPathStages(path).length >= 2);
        const planNext = (input.plan?.next ?? [])
          .slice(0, PLAN_NEXT_MAX)
          .map((move) => ({
            text: fit(move.text, DISCOVERY_PLAN_LIMITS.next, "plan.next[].text", new Map()),
            ...(move.ideaId === undefined ? {} : { ideaId: move.ideaId }),
          }))
          .filter((move) => move.text.length > 0)
          // A move the lead wrote again unchanged keeps the owner's answer; a reworded one is a
          // new proposal and starts clean.
          .map((move) => {
            const said = before?.plan?.next.find(
              (known) => known.text === move.text && known.ideaId === move.ideaId,
            )?.said;
            return said === undefined ? move : { ...move, said };
          });
        const plan =
          input.plan === undefined
            ? before?.plan
            : {
                standing: fit(
                  input.plan.standing,
                  DISCOVERY_PLAN_LIMITS.standing,
                  "plan.standing",
                  new Map(),
                ),
                next: planNext,
                at: yield* nowIso,
              };
        // `lead: false` writes a goal for other threads, as an import does. Otherwise the writer
        // joins it, and the first to write a goal leads it until another takes it.
        const joining = input.lead === false ? undefined : input.caller;
        const lead =
          joining !== undefined && (input.lead === true || before?.leadThreadId == null)
            ? joining.threadId
            : (before?.leadThreadId ?? null);
        const now = yield* nowIso;
        yield* sql`
          INSERT INTO tide_discovery_goals (
            project_id, goal_id, name, brief_json, lead_thread_id, created_at, updated_at
          ) VALUES (
            ${input.projectId}, ${goalId}, ${name ?? before?.name ?? clip(goal, 40)},
            ${encodeBrief({
              goal,
              ...(bar === undefined ? {} : { bar }),
              ...(edge === undefined ? {} : { edge }),
              rules,
              ...(paths.length === 0 ? {} : { paths }),
              ...(finish === undefined ? {} : { finish }),
              ...(plan === undefined ? {} : { plan }),
              ...(before?.paused === true ? { paused: true } : {}),
              ...(before?.drive === undefined ? {} : { drive: before.drive }),
              ...(before?.deputyThreadId === undefined
                ? {}
                : { deputyThreadId: before.deputyThreadId }),
            })},
            ${lead}, ${now}, ${now}
          )
          ON CONFLICT (project_id, goal_id) DO UPDATE SET name = excluded.name,
            brief_json = excluded.brief_json, lead_thread_id = excluded.lead_thread_id,
            updated_at = excluded.updated_at
        `;
        // A path written again moves every idea on it: each keeps its stage and shows the new
        // stages ahead, so one write by the lead fixes the timeline of all of them.
        if (input.paths !== undefined || input.finish !== undefined) {
          const rows = yield* sql<{ readonly id: string; readonly payload: string }>`
            SELECT idea_id AS id, payload_json AS payload FROM tide_discovery_ideas
            WHERE project_id = ${input.projectId} AND ended_how IS NULL
          `;
          for (const row of rows) {
            const idea = Option.getOrUndefined(decodeIdea(row.payload));
            const path = paths.find(
              (known) => idea?.path !== undefined && sameName(known.name, idea.path),
            );
            const at = idea?.steps.find((step) => step.state === "current")?.name;
            if (idea === undefined || idea.goalId !== goalId || path === undefined) continue;
            const steps = at === undefined ? undefined : stepsOnPath(path, at, idea.steps);
            if (steps === undefined) continue;
            yield* sql`
              UPDATE tide_discovery_ideas SET payload_json = ${encodeIdea({ ...idea, steps })}
              WHERE project_id = ${input.projectId} AND idea_id = ${row.id}
            `;
          }
        }
        if (joining !== undefined) {
          yield* sql`
            INSERT INTO tide_discovery_goal_threads (project_id, thread_id, goal_id)
            VALUES (${input.projectId}, ${joining.threadId}, ${goalId})
            ON CONFLICT (project_id, thread_id) DO UPDATE SET goal_id = excluded.goal_id
          `;
        }
      }),
    );
    yield* changed(input.projectId);
    return yield* read(input.projectId);
  }, storage);

  const independentOfAttempts = Effect.fnUntraced(function* (
    projectId: ProjectId,
    ideaId: DiscoveryIdeaId,
    model: string,
  ) {
    const attempts = yield* sql<{ readonly model: string }>`
      SELECT model FROM tide_discovery_idea_threads WHERE project_id=${projectId} AND idea_id=${ideaId} AND attempts>0
    `;
    return attempts.length > 0 && attempts.every((row) => row.model && row.model !== model);
  });

  // Run inside the caller's transaction. A stale id invalidates the entire outcome, including
  // any associated report. Publishing notifications has to wait until after the commit.
  const recordChoice = Effect.fnUntraced(function* (
    input: Extract<DiscoveryAsk, { readonly text: string }>,
  ) {
    const { projectId, caller, answers } = input;
    const text = clip(input.text, 200);
    const reason = clipOptional(input.note, 300);
    const ids = typeof answers === "string" ? [answers] : (answers ?? []);
    if (!text || caller?.worker || new Set(ids).size !== ids.length) {
      return yield* new DiscoveryError({ reason: "not_found" });
    }
    if (answers === undefined) {
      const [pending] = yield* sql`
        SELECT 1 FROM tide_discovery_items item
        WHERE project_id = ${projectId} AND kind IN ('decision','errand') AND ${currentRequest}
          AND json_valid(payload_json) AND json_extract(payload_json, '$.stop') IS NULL
          AND (${input.ideaId ?? null} IS NULL OR json_extract(payload_json, '$.ideaId') = ${input.ideaId ?? null}) LIMIT 1
      `;
      if (pending) return yield* new DiscoveryError({ reason: "request_link_required" });
    }
    let ideaId = input.ideaId;
    const notify = new Map<ThreadId, string[]>();
    const at = yield* nowIso;
    for (const [index, id] of ids.entries()) {
      const [row] = yield* sql<{ readonly kind: string; readonly payload: string }>`
        SELECT kind, payload_json AS payload FROM tide_discovery_items item
        WHERE project_id = ${projectId} AND item_id = ${id} AND kind IN ('decision','errand') AND ${currentRequest}
      `;
      if (!row) return yield* new DiscoveryError({ reason: "not_found" });
      const question =
        row.kind === "decision" ? Option.getOrUndefined(decodeDecision(row.payload)) : undefined;
      const request =
        row.kind === "errand" ? Option.getOrUndefined(decodeErrand(row.payload)) : question;
      if (
        !request ||
        question?.stop ||
        (request.ideaId !== ideaId && (input.ideaId !== undefined || index > 0))
      ) {
        return yield* new DiscoveryError({ reason: "not_found" });
      }
      ideaId = request.ideaId;
      const payload = question
        ? encodeDecision({
            ...question,
            answer: { note: text, ...(caller && { closedBy: caller.threadId }) },
          })
        : row.payload;
      yield* sql`
        UPDATE tide_discovery_items SET closed_at = ${at}, payload_json = ${payload}
        WHERE project_id = ${projectId} AND item_id = ${id}
      `;
      if (question?.threadId && question.threadId !== caller?.threadId) {
        const questions = notify.get(question.threadId) ?? [];
        questions.push(question.question);
        notify.set(question.threadId, questions);
      }
    }
    if (ids.length && ideaId && caller) {
      const goal = yield* goalOfThread(projectId, caller.threadId);
      if (goal && Option.getOrUndefined(yield* loadIdea(projectId, ideaId))?.goalId !== goal)
        return yield* new DiscoveryError({ reason: "not_found" });
    }
    const id = yield* insertItem(
      projectId,
      "decided",
      encodeDecided({
        answers: ids.length === 0 ? null : ids.length === 1 ? ids[0]! : ids,
        ...(ideaId === undefined ? {} : { ideaId }),
        text,
        ...(reason === undefined ? {} : { reason }),
        ...(caller && { threadId: caller.threadId }),
      }),
    );
    return { id, ideaId, notify, text };
  });

  const tellAskers = Effect.fnUntraced(function* (
    projectId: ProjectId,
    choice: { readonly notify: ReadonlyMap<ThreadId, string[]>; readonly text: string },
  ) {
    for (const [threadId, questions] of choice.notify) {
      yield* sendQuietly({
        projectId,
        threadId,
        text: `Discovery board: another thread closed ${questions.map((q) => '"' + q + '"').join(", ")} and recorded: ${choice.text}`,
      });
    }
  });

  const writeIdea: DiscoveryBoard["Service"]["writeIdea"] = Effect.fn("DiscoveryBoard.writeIdea")(
    function* (input, verification) {
      const notes: Array<string> = [];
      let ended = false;
      let choice: Effect.Success<ReturnType<typeof recordChoice>> | undefined;
      const callerGoal =
        input.caller === undefined
          ? undefined
          : yield* goalOfThread(input.projectId, input.caller.threadId);
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* requireOn(input.projectId);
          const existing = Option.getOrUndefined(yield* loadIdea(input.projectId, input.ideaId));
          if (input.resolves) {
            if (
              !existing ||
              existing.ending ||
              verification ||
              input.evidenceOnly ||
              !input.resolves.ids.length ||
              input.resolves.outcome.length > 200
            )
              return yield* new DiscoveryError({ reason: "not_found" });
            choice = yield* recordChoice({
              kind: "decided",
              projectId: input.projectId,
              caller: input.caller,
              ideaId: input.ideaId,
              answers: input.resolves.ids,
              text: input.resolves.outcome,
            });
          }
          // A late verdict cannot certify a newer claim, a different goal or
          // an assignment whose receipt was already collected.
          if (verification && input.caller) {
            const [current] = yield* sql`
              SELECT 1 FROM tide_discovery_ideas i
              JOIN tide_discovery_goals g ON g.project_id=i.project_id AND g.goal_id=json_extract(i.payload_json,'$.goalId')
              JOIN tide_discovery_idea_threads w ON w.project_id=i.project_id AND w.idea_id=i.idea_id
              WHERE i.project_id=${input.projectId} AND i.idea_id=${input.ideaId}
                AND w.thread_id=${input.caller.threadId} AND w.checks=0
                AND i.updated_at < ${verification.assigned} AND g.updated_at < ${verification.assigned}
                AND json_extract(g.brief_json,'$.deputyThreadId')=${verification.deputy}
                AND NOT COALESCE(json_extract(g.brief_json,'$.paused'),0)
                AND json_extract(i.payload_json,'$.status') <> 'waiting_on_you'
            `;
            if (
              !current ||
              !(yield* independentOfAttempts(input.projectId, input.ideaId, input.caller.model))
            )
              return yield* new DiscoveryError({ reason: "not_found" });
          }
          if (input.caller?.worker) {
            if (input.goalId !== undefined && input.goalId !== callerGoal)
              return yield* new DiscoveryError({ reason: "not_found" });
            if (existing) {
              const [worked] = yield* sql`SELECT 1 FROM tide_discovery_idea_threads
                WHERE project_id = ${input.projectId} AND idea_id = ${input.ideaId} AND thread_id = ${input.caller.threadId}`;
              if (!worked || existing.ending || existing.goalId !== callerGoal)
                return yield* new DiscoveryError({ reason: "not_found" });
            }
          }
          if (input.evidenceOnly) {
            if (!existing || existing.goalId !== callerGoal || !input.assessment) {
              return yield* new DiscoveryError({ reason: "not_found" });
            }
            const changedEntry = (key: keyof DiscoveryAssessment) => {
              const field = input.assessment?.[key];
              return field?.source && field.summary !== existing.assessment?.[key]?.summary
                ? field
                : undefined;
            };
            const validity = changedEntry("validity");
            const outcome = input.evidenceOutcome;
            const measured =
              outcome === "failed_check" || outcome === "withdrawn"
                ? validity
                : outcome === "target"
                  ? changedEntry("magnitude")
                  : undefined;
            const entry =
              measured ??
              validity ??
              changedEntry("magnitude") ??
              changedEntry("applicability") ??
              changedEntry("commercial") ??
              changedEntry("potential");
            const { assessment: _old, withdrawn, ...kept } = existing;
            const missing =
              outcome === "withdrawn" && validity
                ? validity.summary
                : input.managedEvidence && validity
                  ? undefined
                  : withdrawn;
            const updated = {
              ...kept,
              ...assess(existing, input),
              ...(missing && { withdrawn: missing }),
            };
            if (encodeIdea(updated) !== encodeIdea(existing)) {
              yield* saveIdea(input.projectId, input.ideaId, updated, existing, {
                evidence: entry?.summary,
                evidenceOutcome: measured ? outcome : undefined,
                validityChanged: !!validity,
              });
            }
            if (existing.ending)
              notes.push(
                "The original ending remains in force. A review cannot restart this idea.",
              );
            return;
          }
          if (
            existing?.withdrawn &&
            (input.check ||
              input.attempt ||
              input.barMet ||
              input.finding ||
              input.status === "win" ||
              input.end?.how === "won")
          ) {
            return yield* new DiscoveryError({ reason: "not_found" });
          }
          if (
            existing?.ending &&
            (existing.ending.ownerHeld || input.assessment || input.clearAssessment)
          ) {
            if (input.assessment || input.clearAssessment) {
              const { assessment: _old, ...kept } = existing;
              yield* saveIdea(input.projectId, input.ideaId, {
                ...kept,
                ...assess(existing, input),
              });
            }
            notes.push("The original ending remains in force. A review cannot restart this idea.");
            return;
          }
          const goalId =
            (yield* knownGoal(input.projectId, input.goalId, notes)) ??
            existing?.goalId ??
            callerGoal;
          const over = new Map<string, number>();
          const base: StoredIdea = existing ?? {
            name: input.ideaId,
            status: "slow",
            steps: [],
            ways: [],
          };
          if (existing?.ending !== undefined && input.end === undefined) {
            notes.push(
              `"${existing.name}" had ended (${existing.ending.how}); it is active again.`,
            );
          }
          const name =
            fitOptional(input.name, DISCOVERY_TILE_LIMITS.name, "name", over) ?? base.name;
          const about = fitOptional(input.about, ABOUT_MAX, "about", over) ?? base.about;
          const headline =
            fitOptional(input.headline, DISCOVERY_TILE_LIMITS.headline, "headline", over) ??
            base.headline;
          const detail =
            fitOptional(input.detail, DISCOVERY_TILE_LIMITS.detail, "detail", over) ?? base.detail;
          const goal = (yield* goalRows(input.projectId)).find((known) => known.id === goalId);
          const sentSteps =
            input.steps === undefined ? undefined : normalizeSteps(input.steps, over);
          const onPath = stepsFromPath({
            goal,
            path: input.path,
            stage: input.stage,
            known: base,
            sent: sentSteps,
            past: input.barMet === true,
            notes,
          });
          const listed = onPath?.steps ?? sentSteps ?? base.steps;
          // With the bar met every step is behind the idea, whether a path gave them or not.
          const steps =
            input.barMet === true
              ? listed.map((step) => ({ ...step, state: "done" as const }))
              : listed;
          // Steps sent by hand leave the path; a path named again takes them back.
          const path = onPath?.path ?? (sentSteps === undefined ? base.path : undefined);
          const payoff =
            input.payoff === undefined
              ? base.payoff
              : (() => {
                  const gradedBy = clipOptional(input.payoff.gradedBy, 60);
                  return {
                    grade: clip(input.payoff.grade, 40),
                    ...(gradedBy === undefined ? {} : { gradedBy }),
                    ...(input.payoff.disputed === true ? { disputed: true } : {}),
                  };
                })();
          const ways = base.ways.map((way) => ({ ...way }));
          for (const named of input.ways ?? []) {
            const wayName = clip(named.name, 120);
            if (wayName.length === 0 || ways.some((way) => sameName(way.name, wayName))) continue;
            if (ways.length >= WAYS_MAX) break;
            const note = clipOptional(named.note, 200);
            ways.push({
              name: wayName,
              state: "untried",
              attempts: 0,
              source: named.source ?? "agent",
              ...(note === undefined ? {} : { note }),
            });
          }
          if (input.attempt !== undefined) {
            const wayName = clip(input.attempt.way, 120);
            const note = clipOptional(input.attempt.note, 200);
            const index = ways.findIndex((way) => sameName(way.name, wayName));
            const before = index === -1 ? undefined : ways[index];
            const next = {
              name: before?.name ?? wayName,
              // Only a test or a source closes a way; an argument leaves it open.
              state:
                input.attempt.closes !== undefined || before?.state === "closed"
                  ? ("closed" as const)
                  : ("open" as const),
              attempts: (before?.attempts ?? 0) + 1,
              source: before?.source ?? ("agent" as const),
              ...(note === undefined
                ? before?.note === undefined
                  ? {}
                  : { note: before.note }
                : { note }),
            };
            if (index === -1) ways.push(next);
            else ways[index] = next;
          }
          // A thread worked on an idea when it opened it or recorded an attempt or a check. One
          // that only rewrote the record, as a lead does when the owner asks for a tidy, is not
          // counted.
          const worksOnIt =
            input.attempt !== undefined || input.check === true || existing === undefined;
          if (input.caller !== undefined && worksOnIt) {
            yield* sql`
              INSERT INTO tide_discovery_idea_threads (
                project_id, idea_id, thread_id, model, attempts, checks
              ) VALUES (
                ${input.projectId}, ${input.ideaId}, ${input.caller.threadId},
                ${input.caller.model}, ${input.attempt === undefined ? 0 : 1},
                ${input.check === true ? 1 : 0}
              )
              ON CONFLICT (project_id, idea_id, thread_id) DO UPDATE SET
                model = excluded.model,
                attempts = tide_discovery_idea_threads.attempts + excluded.attempts,
                checks = tide_discovery_idea_threads.checks + excluded.checks
            `;
          }
          const worked = yield* sql<EffortRow>`
            SELECT idea_id AS "ideaId", model, attempts, checks FROM tide_discovery_idea_threads
            WHERE project_id = ${input.projectId} AND idea_id = ${input.ideaId}
          `;
          const effort = effortOf(worked);
          let status = input.status ?? (existing?.ending === undefined ? base.status : "slow");
          if (
            choice &&
            !input.status &&
            status === "waiting_on_you" &&
            !(yield* hasOwnerRequest(input.projectId, input.ideaId))
          )
            status = "slow";
          const barMet =
            status !== "blocked" &&
            (input.barMet === true
              ? !input.attempt?.closes
              : input.barMet !== false &&
                base.barMet === true &&
                !base.ending &&
                goalId === base.goalId &&
                steps.every((step) => step.state === "done"));
          const independentCheck =
            input.check === true &&
            input.caller !== undefined &&
            effort.attempts > 0 &&
            !worked.some((row) => row.model === input.caller?.model && row.attempts > 0);
          const needsCheck =
            status === "blocked" ||
            (!independentCheck &&
              (base.needsCheck ||
                !!base.ending ||
                !!input.attempt ||
                barMet !== !!base.barMet ||
                (base.status === "win" && status !== "win")));
          const verified = effort.checkedByOther && !needsCheck;
          if (status === "win" && !verified) {
            status = "closer";
            notes.push(
              "Not shown as a win yet. After the latest attempt, have a different model check the current result and call this tool with `check: true` from that thread.",
            );
          }
          let ending: StoredIdea["ending"];
          let heldStop: StoredEnding | undefined;
          if (input.end !== undefined) {
            const reason = clip(input.end.reason, 400) || "No reason given.";
            const reopenWhen = clipOptional(input.end.reopenWhen, 200);
            const leftBehind = clipOptional(input.end.leftBehind, 200);
            const rest = {
              reason,
              ...(reopenWhen === undefined ? {} : { reopenWhen }),
              ...(leftBehind === undefined ? {} : { leftBehind }),
            };
            const at = yield* nowIso;
            const attempts = ways.reduce((total, way) => total + way.attempts, 0);
            const wanted = input.end.how;
            if (wanted === "won") {
              if (verified) ending = { how: "won", ...rest, at };
              else {
                notes.push(
                  "Not ended as won: no thread on a different model has recorded a check of the result.",
                );
              }
            } else if (wanted === "killed" && input.end.evidence === "test") {
              ending = { how: "killed_by_test", ...rest, at };
            } else if (
              (wanted === "ruled_out" || wanted === "killed") &&
              input.end.evidence === "source"
            ) {
              ending = { how: "ruled_out_by_source", ...rest, at };
            } else {
              if (wanted !== "shelved") {
                notes.push(
                  "Not recorded as killed: an idea is killed only by a test or a source. It is treated as a request to shelve.",
                );
              }
              const early = discoveryEarlyStop({ ways });
              if (early === null) {
                ending = { how: attempts === 0 ? "untested" : "shelved", ...rest, at };
              } else {
                heldStop = { how: "shelved", ...rest };
                status = "waiting_on_you";
                notes.push(
                  `Not shelved: the stop went to the owner to decide. ${early} Keep working the open and untried ways, or wait for the answer.`,
                );
                const [pending] = yield* sql<{ readonly id: string }>`
                  SELECT item_id AS id FROM tide_discovery_items
                  WHERE project_id = ${input.projectId} AND kind = 'decision'
                    AND closed_at IS NULL
                    AND json_extract(payload_json, '$.ideaId') = ${input.ideaId}
                    AND json_extract(payload_json, '$.stop') IS NOT NULL
                `;
                if (pending === undefined) {
                  yield* insertItem(
                    input.projectId,
                    "decision",
                    encodeDecision({
                      ideaId: input.ideaId,
                      question: `${name}: let the agent stop?`,
                      detail: `${reason} ${early}`,
                      options: STOP_OPTIONS,
                      leadsTo: STOP_LEADS_TO,
                      why: STOP_WHY,
                      ...(input.caller === undefined ? {} : { threadId: input.caller.threadId }),
                      stop: heldStop,
                    }),
                  );
                }
              }
            }
          }
          if (ending !== undefined) {
            ended = true;
            yield* closeIdeaDecisions(input.projectId, input.ideaId, "held");
          }
          // Replies about the idea go to the thread that last worked on it, not to one that only
          // rewrote its record.
          const threadId =
            !verification && (worksOnIt || base.threadId === undefined)
              ? (input.caller?.threadId ?? base.threadId)
              : base.threadId;
          if (
            status === "waiting_on_you" &&
            !ending &&
            !heldStop &&
            !(yield* hasOwnerRequest(input.projectId, input.ideaId))
          ) {
            notes.push(MISSING_QUESTION);
          }
          if (
            existing &&
            !ending &&
            !verification &&
            !input.caller?.worker &&
            (choice || input.attempt || status !== existing.status || input.stage || input.check)
          ) {
            const pending = yield* sql<{ readonly id: string }>`
              SELECT item_id AS id FROM tide_discovery_items item
              WHERE project_id = ${input.projectId} AND kind IN ('decision', 'errand') AND ${currentRequest}
                AND json_valid(payload_json) AND json_extract(payload_json, '$.ideaId') = ${input.ideaId}
                AND json_extract(payload_json,'$.stop') IS NULL
            `;
            if (pending.length)
              notes.push(
                `Still open on this idea: ${pending.map((row) => row.id).join(", ")}. If this report settles a question or replaces an errand, use t3_discovery_ask decided with its exact id in answers and the actual outcome. Leave unrelated requests open. A report grants no approval.`,
              );
          }
          const shownHeadline = heldStop === undefined ? headline : "Agent wants to stop.";
          notes.push(...overNote(over));
          // Said about the list just sent, or a new idea opened without one: not on every write.
          if (
            ending === undefined &&
            heldStop === undefined &&
            status !== "win" &&
            path === undefined &&
            input.barMet !== true &&
            (input.steps !== undefined || existing === undefined)
          ) {
            notes.push(...stepsAheadNote(steps));
          }
          yield* saveIdea(
            input.projectId,
            input.ideaId,
            {
              name,
              ...(about === undefined ? {} : { about }),
              ...(path === undefined ? {} : { path }),
              ...(goalId === undefined ? {} : { goalId }),
              status,
              ...(shownHeadline === undefined ? {} : { headline: shownHeadline }),
              ...(detail === undefined ? {} : { detail }),
              steps,
              ...(payoff === undefined ? {} : { payoff }),
              ...assess(existing, input),
              ways,
              ...(ending === undefined ? {} : { ending }),
              ...(threadId === undefined ? {} : { threadId }),
              ...(base.imported === true ? { imported: true } : {}),
              ...(base.withdrawn && { withdrawn: base.withdrawn }),
              ...(needsCheck ? { needsCheck: true } : {}),
              ...(barMet ? { barMet: true } : {}),
            },
            existing,
            {
              status: input.status,
              finding: clipOptional(input.finding?.replace(/\s+/g, " "), 200),
              breakthrough: input.breakthrough,
              attempt: input.attempt,
              independentCheck,
            },
          );
        }),
      );
      yield* changed(input.projectId);
      if (choice) yield* tellAskers(input.projectId, choice);
      if (ended) yield* settleThreadsOf(input.projectId, input.ideaId);
      yield* requestReview(input.projectId).pipe(
        Effect.catchCause((cause) => Effect.logWarning("discovery.review.request", { cause })),
      );
      return { idea: yield* readIdea(input.projectId, input.ideaId), notes };
    },
    storage,
  );

  const importIdea: DiscoveryBoard["Service"]["importIdea"] = Effect.fn(
    "DiscoveryBoard.importIdea",
  )(function* (input) {
    const notes: Array<string> = [];
    const count = (value: number | undefined) =>
      value === undefined || !Number.isFinite(value)
        ? 0
        : Math.min(IMPORT_ATTEMPTS_MAX, Math.max(0, Math.trunc(value)));
    // Looked up outside the transaction: the threads live in another store.
    const sources = new Map<
      ThreadId,
      { readonly model: string; readonly attempts: number; readonly checks: number }
    >();
    for (const source of input.threads.slice(0, IMPORT_THREADS_MAX)) {
      const shell = yield* threads
        .getThreadShell(source.threadId)
        .pipe(Effect.orElseSucceed(() => null));
      if (shell === null) {
        notes.push(`Thread ${source.threadId} was not found, so it is not counted.`);
        continue;
      }
      const before = sources.get(source.threadId);
      sources.set(source.threadId, {
        model: shell.modelSelection.model,
        attempts: (before?.attempts ?? 0) + count(source.attempts),
        checks: (before?.checks ?? 0) + (source.checked === true ? 1 : 0),
      });
    }
    const callerGoal =
      input.caller === undefined
        ? undefined
        : yield* goalOfThread(input.projectId, input.caller.threadId);
    const mainSource = Array.from(sources, ([threadId, source]) => ({
      threadId,
      ...source,
    })).toSorted((left, right) => right.attempts - left.attempts)[0]?.threadId;
    const mainSourceTop = mainSource === undefined ? undefined : yield* topOf(mainSource);
    const written = yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* requireOn(input.projectId);
        const existing = Option.getOrUndefined(yield* loadIdea(input.projectId, input.ideaId));
        const goalId =
          (yield* knownGoal(input.projectId, input.goalId, notes)) ??
          existing?.goalId ??
          callerGoal;
        if (existing?.ending?.ownerHeld) {
          notes.push("The owner has shelved this idea.");
          return false;
        }
        if (existing !== undefined && existing.imported !== true) {
          notes.push(
            `Not imported: "${existing.name}" is already on the board from live work. Add to it with \`t3_discovery_idea\`, or import under another \`ideaId\`.`,
          );
          return false;
        }
        const ways: Array<DiscoveryWay> = [];
        for (const way of input.ways.slice(0, WAYS_MAX)) {
          const wayName = clip(way.name, 120);
          if (wayName.length === 0 || ways.some((known) => sameName(known.name, wayName))) continue;
          const attempts = count(way.attempts);
          const note = clipOptional(way.note, 200);
          ways.push({
            name: wayName,
            // Only a test or a source closes a way, in an old thread as in a new one.
            state: way.closedBy !== undefined ? "closed" : attempts > 0 ? "open" : "untried",
            attempts,
            source: way.source ?? "agent",
            ...(note === undefined ? {} : { note }),
          });
        }
        const rows = Array.from(sources, ([threadId, source]) => ({ threadId, ...source }));
        const effort = effortOf(
          rows.map((row) => ({
            ideaId: input.ideaId,
            model: row.model,
            attempts: row.attempts,
            checks: row.checks,
          })),
        );
        const tried = ways.reduce((total, way) => total + way.attempts, 0);
        if (tried !== effort.attempts) {
          notes.push(
            `The ways add up to ${tried} attempts and the threads to ${effort.attempts}. Import it again with numbers that agree.`,
          );
        }
        let status = input.status ?? "slow";
        if (status === "win" && !effort.checkedByOther) {
          status = "closer";
          notes.push(
            "Not shown as a win: none of its threads on a different model than the attempts is marked `checked`.",
          );
        }
        let ending: StoredIdea["ending"];
        if (input.end !== undefined) {
          const reopenWhen = clipOptional(input.end.reopenWhen, 200);
          const leftBehind = clipOptional(input.end.leftBehind, 200);
          const rest = {
            reason: clip(input.end.reason, 400) || "No reason given.",
            ...(reopenWhen === undefined ? {} : { reopenWhen }),
            ...(leftBehind === undefined ? {} : { leftBehind }),
            at: yield* nowIso,
          };
          const wanted = input.end.how;
          if (wanted === "won") {
            if (effort.checkedByOther) ending = { how: "won", ...rest };
            else {
              notes.push(
                "Not ended as won: none of its threads on a different model than the attempts is marked `checked`. It is on the board as active.",
              );
            }
          } else if (wanted === "killed" && input.end.evidence === "test") {
            ending = { how: "killed_by_test", ...rest };
          } else if (
            (wanted === "ruled_out" || wanted === "killed") &&
            input.end.evidence === "source"
          ) {
            ending = { how: "ruled_out_by_source", ...rest };
          } else {
            if (wanted !== "shelved") {
              notes.push(
                "Not recorded as killed: an idea is killed only by a test or a source. It is on the shelf as stopped.",
              );
            }
            // It stopped long ago, so there is no stop to hold: the shelf shows how little was tried.
            ending = { how: tried === 0 ? "untested" : "shelved", ...rest };
          }
        }
        yield* sql`
          DELETE FROM tide_discovery_idea_threads
          WHERE project_id = ${input.projectId} AND idea_id = ${input.ideaId}
        `;
        for (const row of rows) {
          yield* sql`
            INSERT INTO tide_discovery_idea_threads (
              project_id, idea_id, thread_id, model, attempts, checks
            ) VALUES (
              ${input.projectId}, ${input.ideaId}, ${row.threadId}, ${row.model},
              ${row.attempts}, ${row.checks}
            )
          `;
          // Work picked up again in an old thread is then on the goal it worked toward.
          if (goalId !== undefined) {
            yield* sql`
              INSERT INTO tide_discovery_goal_threads (project_id, thread_id, goal_id)
              VALUES (${input.projectId}, ${row.threadId}, ${goalId})
              ON CONFLICT (project_id, thread_id) DO NOTHING
            `;
          }
        }
        const over = new Map<string, number>();
        const headline = fitOptional(
          input.headline,
          DISCOVERY_TILE_LIMITS.headline,
          "headline",
          over,
        );
        const detail = fitOptional(input.detail, DISCOVERY_TILE_LIMITS.detail, "detail", over);
        const about = fitOptional(input.about, ABOUT_MAX, "about", over);
        const sentSteps = normalizeSteps(input.steps ?? [], over);
        const onPath = stepsFromPath({
          goal: (yield* goalRows(input.projectId)).find((known) => known.id === goalId),
          path: input.path,
          stage: input.stage,
          known: { steps: [] },
          sent: input.steps === undefined ? undefined : sentSteps,
          past: false,
          notes,
        });
        const steps = onPath?.steps ?? sentSteps;
        const gradedBy = clipOptional(input.payoff?.gradedBy, 60);
        // The thread that did the most opens from the idea, not the one that read it.
        const threadId = mainSource ?? input.caller?.threadId;
        // An imported goal is led by the thread that ran the old work, so the owner's notes have
        // somewhere to go.
        if (goalId !== undefined && mainSourceTop !== undefined) {
          yield* sql`
            UPDATE tide_discovery_goals SET lead_thread_id = ${mainSourceTop}
            WHERE project_id = ${input.projectId} AND goal_id = ${goalId}
              AND lead_thread_id IS NULL
          `;
        }
        if (
          status === "waiting_on_you" &&
          !(yield* hasOwnerRequest(input.projectId, input.ideaId))
        ) {
          notes.push(MISSING_QUESTION);
        }
        const name = fit(input.name, DISCOVERY_TILE_LIMITS.name, "name", over) || input.ideaId;
        notes.push(...overNote(over));
        if (ending === undefined && status !== "win" && onPath === undefined) {
          notes.push(...stepsAheadNote(steps));
        }
        if (
          existing &&
          (existing.status !== status ||
            existing.ending?.how !== ending?.how ||
            existing.headline !== headline)
        ) {
          yield* retireUpdates(input.projectId, input.ideaId, status === "blocked" && !ending);
          yield* pruneUpdates(input.projectId, "turns");
        }
        yield* saveIdea(input.projectId, input.ideaId, {
          name,
          ...(about === undefined ? {} : { about }),
          ...(onPath === undefined ? {} : { path: onPath.path }),
          ...(goalId === undefined ? {} : { goalId }),
          status,
          ...(headline === undefined ? {} : { headline }),
          ...(detail === undefined ? {} : { detail }),
          steps,
          ...(input.payoff === undefined
            ? {}
            : {
                payoff: {
                  grade: clip(input.payoff.grade, 40),
                  ...(gradedBy === undefined ? {} : { gradedBy }),
                  ...(input.payoff.disputed === true ? { disputed: true } : {}),
                },
              }),
          ways,
          ...(ending === undefined ? {} : { ending }),
          ...(threadId === undefined ? {} : { threadId }),
          ...assess(existing, input),
          imported: true,
        });
        return true;
      }),
    );
    if (written) yield* changed(input.projectId);
    return { idea: yield* readIdea(input.projectId, input.ideaId), notes };
  }, storage);

  const ask: DiscoveryBoard["Service"]["ask"] = Effect.fn("DiscoveryBoard.ask")(function* (input) {
    // A question an import files about old work is answered to the thread that did the work.
    const about =
      input.kind !== "decision" || input.ideaId === undefined
        ? undefined
        : Option.getOrUndefined(yield* loadIdea(input.projectId, input.ideaId));
    const answerTo =
      about?.imported === true && about.threadId !== undefined
        ? yield* topOf(about.threadId)
        : input.caller?.threadId;
    if (input.kind === "decided") {
      const choice = yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* requireOn(input.projectId);
          const result = yield* recordChoice(input);
          if (result.ideaId && input.answers?.length)
            yield* releaseWait(input.projectId, result.ideaId);
          return result;
        }),
      );
      yield* changed(input.projectId);
      yield* tellAskers(input.projectId, choice);
      return { id: choice.id };
    }
    const id = yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* requireOn(input.projectId);
        const threadId = input.kind === "decision" ? answerTo : input.caller?.threadId;
        const idea = input.ideaId === undefined ? {} : { ideaId: input.ideaId };
        if (input.kind === "decision") {
          const question = clip(input.question, 160);
          // The first button is shown as the recommendation, so the word is not said twice.
          const options = input.options
            .slice(0, 4)
            .map((option) => clip(option.replace(/\s*\(recommended\)\s*$/i, ""), 40))
            .filter((option) => option.length > 0);
          const detail = clipOptional(input.detail, 600);
          const ifNothing = clipOptional(input.ifNothing, 200);
          const why = clipOptional(input.why, DISCOVERY_ASK_LIMITS.why);
          // Kept only when there is one line for each button that is shown.
          const leadsTo =
            options.length >= 2 && input.leadsTo?.length === options.length
              ? input.leadsTo.map((note) => clip(note, DISCOVERY_ASK_LIMITS.optionNote))
              : undefined;
          // A shared idea is not enough to identify an earlier request.
          const rows = yield* sql<{ readonly id: string; readonly payload: string }>`
            SELECT item_id AS id, payload_json AS payload FROM tide_discovery_items
            WHERE project_id = ${input.projectId} AND kind = 'decision' AND closed_at IS NULL
            ORDER BY created_at, item_id
          `;
          const open = rows.flatMap((row) => {
            const stored = Option.getOrUndefined(decodeDecision(row.payload));
            return stored === undefined ||
              stored.stop !== undefined ||
              stored.ideaId !== input.ideaId
              ? []
              : [{ id: row.id, stored }];
          });
          const same =
            input.replaces === undefined
              ? open.find(({ stored }) => sameName(stored.question, question))
              : open.find(({ id }) => id === input.replaces);
          if (input.replaces !== undefined && !same)
            return yield* new DiscoveryError({ reason: "not_found" });
          const answeredTo = same?.stored.threadId ?? threadId;
          const chatThreadId = same?.stored.chatThreadId;
          const payload = encodeDecision({
            ...idea,
            question,
            ...(detail === undefined ? {} : { detail }),
            options: options.length >= 2 ? options : ["Yes", "No"],
            ...(leadsTo === undefined ? {} : { leadsTo }),
            ...(why === undefined ? {} : { why }),
            ...(ifNothing === undefined ? {} : { ifNothing }),
            ...(answeredTo === undefined ? {} : { threadId: answeredTo }),
            ...(chatThreadId === undefined ? {} : { chatThreadId }),
          });
          if (same === undefined) return yield* insertItem(input.projectId, "decision", payload);
          yield* sql`
            UPDATE tide_discovery_items SET payload_json = ${payload}, created_at = ${yield* nowIso}
            WHERE project_id = ${input.projectId} AND item_id = ${same.id}
          `;
          return same.id;
        }
        const text = clip(input.text, 160);
        const note = clipOptional(input.note, 160);
        const [existing] = yield* sql<{ readonly id: string; readonly payload: string }>`
            SELECT item_id AS id, payload_json AS payload FROM tide_discovery_items
            WHERE project_id = ${input.projectId} AND kind = 'errand' AND closed_at IS NULL
              AND json_valid(payload_json) AND json_extract(payload_json, '$.ideaId') IS ${input.ideaId ?? null}
              AND json_extract(payload_json, '$.text') = ${text} COLLATE NOCASE LIMIT 1
          `;
        if (existing) {
          yield* sql`
              UPDATE tide_discovery_items
              SET payload_json = ${note ? encodeErrand({ ...idea, text, note }) : existing.payload},
                created_at = ${yield* nowIso}
              WHERE project_id = ${input.projectId} AND item_id = ${existing.id}
            `;
          return existing.id;
        }
        return yield* insertItem(
          input.projectId,
          "errand",
          encodeErrand({ ...idea, text, ...(note === undefined ? {} : { note }) }),
        );
      }),
    );
    yield* changed(input.projectId);
    return { id };
  }, storage);

  const answerDecision: DiscoveryBoard["Service"]["answerDecision"] = Effect.fn(
    "DiscoveryBoard.answerDecision",
  )(function* (input) {
    const note = input.handled
      ? "Already handled elsewhere by the owner."
      : clipOptional(input.note, 8_000);
    let stopped: DiscoveryIdeaId | undefined;
    const answered = yield* sql.withTransaction(
      Effect.gen(function* () {
        const [row] = yield* sql<{ readonly payload: string; readonly askedAt: string }>`
          SELECT payload_json AS payload, created_at AS askedAt FROM tide_discovery_items item
          WHERE project_id = ${input.projectId} AND item_id = ${input.decisionId}
            AND kind = 'decision' AND ${currentRequest}
        `;
        const stored =
          row === undefined ? Option.none<StoredDecision>() : decodeDecision(row.payload);
        const decision = Option.getOrUndefined(stored);
        const option = input.option === undefined ? undefined : decision?.options[input.option];
        // An answer is one of the options, or the owner's own words in their place.
        if (
          decision === undefined ||
          (input.expectedAskedAt !== undefined && row?.askedAt !== input.expectedAskedAt) ||
          (input.expectedOption !== undefined && option !== input.expectedOption) ||
          (option === undefined && note === undefined) ||
          (input.handled &&
            (decision.stop !== undefined || input.option !== undefined || input.note !== undefined))
        ) {
          return yield* new DiscoveryError({ reason: "not_found" });
        }
        yield* sql`
          UPDATE tide_discovery_items SET closed_at = ${yield* nowIso},
            payload_json = ${encodeDecision({
              ...decision,
              answer: {
                ...(option === undefined ? {} : { option: input.option }),
                ...(note === undefined ? {} : { note }),
              },
            })}
          WHERE project_id = ${input.projectId} AND item_id = ${input.decisionId}
        `;
        if (decision.stop !== undefined && decision.ideaId !== undefined) {
          const idea = Option.getOrUndefined(yield* loadIdea(input.projectId, decision.ideaId));
          if (idea !== undefined && idea.ending === undefined) {
            const { headline: _headline, ...kept } = idea;
            // The last option is the stop; any other answer, typed ones too, puts the idea back
            // to work.
            const stops = option !== undefined && input.option === decision.options.length - 1;
            yield* saveIdea(
              input.projectId,
              decision.ideaId,
              stops
                ? { ...kept, ending: { ...decision.stop, ownerHeld: true, at: yield* nowIso } }
                : {
                    ...kept,
                    status: (yield* hasOwnerRequest(input.projectId, decision.ideaId))
                      ? "waiting_on_you"
                      : "slow",
                  },
              idea,
            );
            if (stops) {
              stopped = decision.ideaId;
              yield* closeIdeaDecisions(input.projectId, decision.ideaId, "all");
            }
          }
        }
        if (decision.stop === undefined && decision.ideaId !== undefined) {
          yield* releaseWait(input.projectId, decision.ideaId);
        }
        // The plan's move about this idea shows the answer where the question was.
        if (decision.ideaId !== undefined && !input.handled) {
          const ideaId = decision.ideaId;
          const about = Option.getOrUndefined(yield* loadIdea(input.projectId, ideaId));
          const goal = (yield* goalRows(input.projectId)).find(
            (known) => known.id === about?.goalId,
          );
          if (goal !== undefined) {
            yield* markMoves({
              projectId: input.projectId,
              goal,
              answer: "note",
              text: option ?? note,
              matches: (move) => move.ideaId === ideaId,
            });
          }
        }
        return { decision, option };
      }),
    );
    yield* changed(input.projectId);
    if (!input.handled && answered.decision.threadId !== undefined) {
      yield* sendQuietly({
        projectId: input.projectId,
        threadId: answered.decision.threadId,
        text:
          answered.option === undefined
            ? `Discovery board: the owner replied to "${answered.decision.question}":\n\n${note}`
            : `Discovery board: the owner answered "${answered.decision.question}" with "${answered.option}".${note === undefined ? "" : `\n\n${note}`}`,
      });
    }
    // After the answer is sent, so a thread it starts a run on settles when that run ends.
    if (stopped !== undefined) yield* settleThreadsOf(input.projectId, stopped);
  }, storage);

  const setErrand: DiscoveryBoard["Service"]["setErrand"] = Effect.fn("DiscoveryBoard.setErrand")(
    function* (input) {
      yield* sql.withTransaction(
        Effect.gen(function* () {
          const [item] = yield* sql<{ readonly payload: string }>`
            UPDATE tide_discovery_items AS item SET closed_at = ${input.done ? yield* nowIso : null}
            WHERE project_id = ${input.projectId} AND item_id = ${input.errandId} AND kind = 'errand'
              AND created_at = COALESCE(${input.expectedCreatedAt ?? null}, created_at)
              AND ${input.done ? currentRequest : sql`item.closed_at IS NOT NULL`}
            RETURNING payload_json AS payload
          `;
          if (!input.done || !item) return;
          const ideaId = Option.getOrUndefined(decodeErrand(item.payload))?.ideaId;
          if (ideaId !== undefined) yield* releaseWait(input.projectId, ideaId);
        }),
      );
      yield* changed(input.projectId);
    },
    storage,
  );

  const writeCompute: DiscoveryBoard["Service"]["writeCompute"] = Effect.fn(
    "DiscoveryBoard.writeCompute",
  )(function* (input) {
    const id = yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* requireOn(input.projectId);
        const [row] =
          input.computeId === undefined
            ? []
            : yield* sql<{ readonly payload: string }>`
                SELECT payload_json AS payload FROM tide_discovery_items
                WHERE project_id = ${input.projectId} AND item_id = ${input.computeId}
                  AND kind = 'compute'
              `;
        const before =
          row === undefined ? undefined : Option.getOrUndefined(decodeCompute(row.payload));
        if (input.computeId !== undefined && before === undefined) {
          return yield* new DiscoveryError({ reason: "not_found" });
        }
        const name = clipOptional(input.name, 80) ?? before?.name ?? "Cloud machine";
        const where = clipOptional(input.where, 120) ?? before?.where ?? "Not said";
        const ideaId = input.ideaId ?? before?.ideaId;
        const costPerHour =
          input.costPerHour !== undefined && Number.isFinite(input.costPerHour)
            ? Math.max(0, input.costPerHour)
            : before?.costPerHour;
        const shutsDownAt =
          input.shutsDownInMinutes !== undefined && Number.isFinite(input.shutsDownInMinutes)
            ? DateTime.formatIso(
                DateTime.add(yield* DateTime.now, {
                  minutes: Math.max(0, input.shutsDownInMinutes),
                }),
              )
            : before?.shutsDownAt;
        const machineIds =
          input.machineIds === undefined
            ? (before?.machineIds ?? [])
            : input.machineIds
                .slice(0, MACHINE_IDS_MAX)
                .map((machineId) => clip(machineId, 80))
                .filter((machineId) => machineId.length > 0);
        const threadId = input.caller?.threadId ?? before?.threadId;
        const payload = encodeCompute({
          name,
          where,
          ...(ideaId === undefined ? {} : { ideaId }),
          ...(costPerHour === undefined ? {} : { costPerHour }),
          ...(shutsDownAt === undefined ? {} : { shutsDownAt }),
          machineIds,
          ...(threadId === undefined ? {} : { threadId }),
        });
        if (input.computeId === undefined) {
          const created = yield* insertItem(input.projectId, "compute", payload);
          if (input.stopped === true) yield* closeCompute(input.projectId, created, true);
          return created;
        }
        yield* sql`
          UPDATE tide_discovery_items SET payload_json = ${payload}
          WHERE project_id = ${input.projectId} AND item_id = ${input.computeId}
        `;
        if (input.stopped !== undefined) {
          yield* closeCompute(input.projectId, input.computeId, input.stopped);
        }
        return input.computeId;
      }),
    );
    yield* changed(input.projectId);
    const [row] = yield* sql<{
      readonly payload: string;
      readonly createdAt: string;
      readonly closedAt: string | null;
    }>`
      SELECT payload_json AS payload, created_at AS "createdAt", closed_at AS "closedAt"
      FROM tide_discovery_items WHERE project_id = ${input.projectId} AND item_id = ${id}
    `;
    const stored =
      row === undefined ? undefined : Option.getOrUndefined(decodeCompute(row.payload));
    if (row === undefined || stored === undefined) {
      return yield* new DiscoveryError({ reason: "not_found" });
    }
    return {
      ...stored,
      id,
      startedAt: row.createdAt,
      ...(row.closedAt === null ? {} : { stoppedAt: row.closedAt }),
    };
  }, storage);

  const setCompute: DiscoveryBoard["Service"]["setCompute"] = Effect.fn(
    "DiscoveryBoard.setCompute",
  )(function* (input) {
    yield* closeCompute(input.projectId, input.computeId, !input.running);
    yield* changed(input.projectId);
  }, storage);

  const setIdea: DiscoveryBoard["Service"]["setIdea"] = Effect.fn("DiscoveryBoard.setIdea")(
    function* (input) {
      const note = clipOptional(input.note, 400);
      const told = yield* sql.withTransaction(
        Effect.gen(function* () {
          const idea = Option.getOrUndefined(yield* loadIdea(input.projectId, input.ideaId));
          if (idea === undefined) return yield* new DiscoveryError({ reason: "not_found" });
          // An idea no thread holds is the business of the thread leading its goal.
          const threadId =
            idea.threadId ??
            (yield* goalRows(input.projectId)).find((goal) => goal.id === idea.goalId)
              ?.leadThreadId ??
            undefined;
          if (input.action === "shelve") {
            if (idea.ending !== undefined) return undefined;
            const attempts = idea.ways.reduce((total, way) => total + way.attempts, 0);
            yield* saveIdea(
              input.projectId,
              input.ideaId,
              {
                ...idea,
                ending: {
                  how: attempts === 0 ? "untested" : "shelved",
                  ownerHeld: true,
                  reason: note ?? "Shelved by the owner.",
                  at: yield* nowIso,
                },
              },
              idea,
            );
            yield* closeIdeaDecisions(input.projectId, input.ideaId, "all");
            return {
              threadId,
              text: `Discovery board: the owner shelved "${idea.name}". Stop work on it.${note === undefined ? "" : `\n\n${note}`}`,
            };
          }
          if (idea.ending === undefined) return undefined;
          const { ending: _ending, headline: _headline, barMet: _barMet, ...kept } = idea;
          yield* saveIdea(
            input.projectId,
            input.ideaId,
            { ...kept, status: "slow", needsCheck: true },
            idea,
          );
          return {
            threadId,
            text: `Discovery board: the owner reopened "${idea.name}". It is active again.${note === undefined ? "" : `\n\n${note}`}`,
          };
        }),
      );
      yield* changed(input.projectId);
      if (told?.threadId !== undefined) {
        yield* sendQuietly({
          projectId: input.projectId,
          threadId: told.threadId,
          text: told.text,
        });
      }
      if (told !== undefined && input.action === "shelve") {
        yield* settleThreadsOf(input.projectId, input.ideaId);
      }
    },
    storage,
  );

  /**
   * The thread a goal's notes go to. A goal an import wrote has none until its first note: then it
   * is the top-level thread behind the idea last worked on, kept as the lead from there on.
   */
  const leadOf = Effect.fnUntraced(function* (projectId: ProjectId, goal: DiscoveryGoal) {
    if (goal.leadThreadId !== null) return goal.leadThreadId;
    const rows = yield* sql<{ readonly payload: string }>`
      SELECT payload_json AS payload FROM tide_discovery_ideas
      WHERE project_id = ${projectId} ORDER BY updated_at DESC, idea_id
    `;
    const worked = rows
      .flatMap((row) => Option.toArray(decodeIdea(row.payload)))
      .find((idea) => idea.goalId === goal.id && idea.threadId !== undefined)?.threadId;
    if (worked === undefined) return undefined;
    const lead = yield* topOf(worked);
    yield* sql`
      UPDATE tide_discovery_goals SET lead_thread_id = ${lead}
      WHERE project_id = ${projectId} AND goal_id = ${goal.id} AND lead_thread_id IS NULL
    `;
    return lead;
  });

  /**
   * Writes what the owner answered onto the plan's moves, so the plan shows it until its lead
   * writes the next one.
   */
  const markMoves = Effect.fnUntraced(function* (input: {
    readonly projectId: ProjectId;
    readonly goal: DiscoveryGoal;
    readonly answer: "go" | "not_now" | "note";
    readonly text?: string | undefined;
    readonly matches: (move: DiscoveryPlan["next"][number], index: number) => boolean;
  }) {
    const plan = input.goal.plan;
    if (plan === undefined || !plan.next.some(input.matches)) return;
    const { id: _id, name: _name, leadThreadId: _lead, ...brief } = input.goal;
    const text = clipOptional(input.text, 120);
    const said = {
      answer: input.answer,
      ...(text === undefined ? {} : { text }),
      at: yield* nowIso,
    };
    yield* sql`
      UPDATE tide_discovery_goals SET brief_json = ${encodeBrief({
        ...brief,
        plan: {
          ...plan,
          next: plan.next.map((move, index) =>
            input.matches(move, index) ? { ...move, said } : move,
          ),
        },
      })}
      WHERE project_id = ${input.projectId} AND goal_id = ${input.goal.id}
    `;
  });

  const tellLead: DiscoveryBoard["Service"]["tellLead"] = Effect.fn("DiscoveryBoard.tellLead")(
    function* (input) {
      yield* requireOn(input.projectId).pipe(storage);
      const goals = yield* goalRows(input.projectId).pipe(storage);
      const idea =
        input.ideaId === undefined
          ? undefined
          : Option.getOrUndefined(yield* loadIdea(input.projectId, input.ideaId).pipe(storage));
      const goal = goals.find((known) => known.id === (idea?.goalId ?? input.goalId));
      if (input.decisionId !== undefined) {
        const words = input.text?.trim() ?? "";
        const [row] = yield* sql<{ readonly payload: string }>`
          SELECT payload_json AS payload FROM tide_discovery_items item
          WHERE project_id = ${input.projectId} AND item_id = ${input.decisionId}
            AND kind = 'decision' AND ${currentRequest}
        `.pipe(storage);
        const decision =
          row === undefined ? undefined : Option.getOrUndefined(decodeDecision(row.payload));
        if (decision === undefined || words === "") {
          return yield* new DiscoveryError({ reason: "not_found" });
        }
        const about =
          decision.ideaId === undefined
            ? undefined
            : Option.getOrUndefined(
                yield* loadIdea(input.projectId, decision.ideaId).pipe(storage),
              );
        const asked = goals.find((known) => known.id === about?.goalId);
        const lead =
          asked === undefined ? undefined : yield* leadOf(input.projectId, asked).pipe(storage);
        const failed = (cause: unknown) =>
          Effect.logWarning("discovery.board.tell-lead-failed", { cause }).pipe(
            Effect.andThen(Effect.fail(new DiscoveryError({ reason: "send_failed" }))),
          );
        // The owner talks a question through with the goal's lead, in a side chat that has the
        // lead's context and leaves its own conversation alone. One chat a question.
        const open =
          decision.chatThreadId === undefined
            ? null
            : yield* threads
                .getThreadShell(decision.chatThreadId)
                .pipe(Effect.orElseSucceed(() => null));
        const chat =
          open !== null && open.archivedAt === null
            ? open.id
            : lead === undefined
              ? undefined
              : yield* Effect.gen(function* () {
                  const target = ThreadId.make(yield* random.uuidV4());
                  yield* threads.dispatch({
                    type: "thread.fork",
                    commandId: CommandId.make(`discovery:chat:${target}`),
                    createdBy: "user",
                    creationSource: "server",
                    sourceThreadId: lead,
                    targetThreadId: target,
                    sourcePoint: { type: "latest_stable" },
                    sideChat: true,
                    title: clip(`About: ${decision.question}`, 80),
                  });
                  yield* sql`
                    UPDATE tide_discovery_items
                    SET payload_json = json_set(payload_json, '$.chatThreadId', ${target})
                    WHERE project_id = ${input.projectId} AND item_id = ${input.decisionId}
                  `;
                  return target;
                }).pipe(Effect.catchCause(failed));
        // A goal with no lead yet: the thread that asked answers for its own question.
        const threadId = chat ?? decision.threadId;
        if (threadId === undefined) return yield* new DiscoveryError({ reason: "no_lead_thread" });
        const first = chat !== undefined && chat !== decision.chatThreadId;
        const messageId = yield* send({
          projectId: input.projectId,
          threadId,
          text:
            chat === undefined
              ? `Discovery board: before answering your question "${decision.question}", the owner asks:\n\n${words}\n\nAnswer in this thread, in plain words, and keep it short. The board shows your reply to the owner under the question, so it has to make sense to someone who has not read this thread. The question stays open: do not act as if it were answered.`
              : first
                ? chatOpening({ goal: asked, idea: about, decision, words })
                : words,
        }).pipe(Effect.catchCause(failed));
        yield* recordTalk({
          projectId: input.projectId,
          about: { decisionId: input.decisionId },
          text: words,
          threadId,
          messageId,
        }).pipe(storage);
        yield* changed(input.projectId);
        return;
      }
      if (input.ideaId !== undefined ? idea === undefined : goal === undefined) {
        return yield* new DiscoveryError({ reason: "not_found" });
      }
      if (input.hold !== undefined && goal !== undefined) {
        // Resuming starts the count of idle wake-ups again.
        const {
          id: _id,
          name: _name,
          leadThreadId: _lead,
          paused: _paused,
          drive: _drive,
          ...kept
        } = goal;
        yield* sql`
          UPDATE tide_discovery_goals
          SET brief_json = ${encodeBrief(input.hold ? { ...kept, paused: true } : kept)}
          WHERE project_id = ${input.projectId} AND goal_id = ${goal.id}
        `.pipe(storage);
        yield* changed(input.projectId);
        const lead = yield* leadOf(input.projectId, goal).pipe(storage);
        const deputy = yield* liveDeputy(goal).pipe(Effect.orElseSucceed(() => undefined));
        // Both hear it: the lead answers for the goal, and the deputy is the one running it.
        for (const threadId of [lead, deputy]) {
          if (threadId === undefined) continue;
          yield* sendQuietly({
            projectId: input.projectId,
            threadId,
            text: input.hold
              ? `Discovery board: the owner paused "${goal.name}". Record where the step you are in stands, stop, and start nothing new, in this thread or any you started, until the owner resumes it.`
              : threadId === lead && deputy !== undefined
                ? `Discovery board: the owner resumed "${goal.name}". Its deputy carries on with the plan.`
                : `Discovery board: the owner resumed "${goal.name}". Read the board and carry on with the plan.`,
          });
        }
        return;
      }
      const deputy =
        goal === undefined
          ? undefined
          : yield* liveDeputy(goal).pipe(Effect.orElseSucceed(() => undefined));
      const top = idea?.threadId === undefined ? undefined : yield* topOf(idea.threadId);
      // The owner's own words go to the lead, also about an idea the deputy wrote last. A button
      // on a move of the plan goes to the deputy, which carries the plan out.
      const threadId =
        input.move?.answer !== undefined && idea === undefined && deputy !== undefined
          ? deputy
          : top === undefined || top === deputy
            ? goal === undefined
              ? undefined
              : yield* leadOf(input.projectId, goal).pipe(storage)
            : top;
      if (threadId === undefined) return yield* new DiscoveryError({ reason: "no_lead_thread" });
      const move =
        input.move === undefined || idea !== undefined
          ? undefined
          : goal?.plan?.next[input.move.index];
      if (input.move !== undefined && move === undefined) {
        return yield* new DiscoveryError({ reason: "not_found" });
      }
      if (input.tidy && input.ideaId !== undefined && idea !== undefined) {
        if (
          idea.ending ||
          idea.status !== "waiting_on_you" ||
          (yield* hasOwnerRequest(input.projectId, input.ideaId).pipe(storage))
        )
          return;
        yield* send({
          projectId: input.projectId,
          threadId,
          text: `Discovery board: "${idea.name}" (idea \`${input.ideaId}\`). ${MISSING_QUESTION} Include a recommendation, the reason and the consequences of each option. Do not start work or treat this request as an answer.`,
        }).pipe(
          Effect.tapError((cause) =>
            Effect.logWarning("discovery.board.tidy-failed", { threadId, cause }),
          ),
          Effect.mapError(() => new DiscoveryError({ reason: "send_failed" })),
        );
        return;
      }
      const text =
        move !== undefined && goal !== undefined
          ? moveReply({ goal, move, answer: input.move?.answer, text: input.text })
          : input.tidy === true && goal !== undefined && idea === undefined
            ? yield* Effect.gen(function* () {
                const board = yield* read(input.projectId);
                const ideas = board.ideas
                  .filter((known) => known.goalId === goal.id)
                  .map((known) => ({
                    idea: known,
                    unasked:
                      known.status === "waiting_on_you" &&
                      !board.decisions.some((decision) => decision.ideaId === known.id) &&
                      !board.errands.some((errand) => !errand.done && errand.ideaId === known.id),
                  }))
                  .filter((entry) => entry.idea.rewrite !== undefined || entry.unasked);
                return tidyRequest({ goal, ideas });
              }).pipe(storage)
            : input.text === undefined
              ? undefined
              : idea === undefined
                ? input.text
                : `Discovery board: the owner wrote about "${idea.name}" (idea \`${input.ideaId}\`):\n\n${input.text}`;
      if (text === undefined) return;
      const messageId = yield* send({
        projectId: input.projectId,
        threadId,
        text,
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("discovery.board.tell-lead-failed", { cause }).pipe(
            Effect.andThen(Effect.fail(new DiscoveryError({ reason: "send_failed" }))),
          ),
        ),
      );
      // The owner's own words get the thread's reply shown where they were written.
      if (input.text !== undefined && input.tidy !== true && input.move?.answer === undefined) {
        yield* recordTalk({
          projectId: input.projectId,
          about:
            input.ideaId !== undefined
              ? { ideaId: input.ideaId }
              : { goalId: goal?.id ?? input.goalId ?? "" },
          text: input.text,
          threadId,
          messageId,
        }).pipe(storage);
      }
      if (move !== undefined && goal !== undefined && input.move !== undefined) {
        const at = input.move.index;
        yield* markMoves({
          projectId: input.projectId,
          goal,
          answer: input.move.answer ?? "note",
          text: input.move.answer === undefined ? input.text : undefined,
          matches: (_move, index) => index === at,
        }).pipe(storage);
      }
      // Work might have changed while the message was in flight. Re-read the wait before clearing it.
      const answeredIdea = input.move?.answer === "go" ? move?.ideaId : input.ideaId;
      if (answeredIdea !== undefined) {
        yield* sql.withTransaction(releaseWait(input.projectId, answeredIdea)).pipe(storage);
      }
      yield* changed(input.projectId);
    },
  );

  const canDispatch: DiscoveryBoard["Service"]["canDispatch"] = Effect.fn(
    "DiscoveryBoard.canDispatch",
  )(function* (projectId, threadId, collecting = false, ideas = [], verifierModel) {
    yield* requireOn(projectId);
    const id = yield* goalOfThread(projectId, threadId);
    const goal = (yield* goalRows(projectId)).find((row) => row.id === id);
    for (const ideaId of ideas) {
      const idea = Option.getOrUndefined(yield* loadIdea(projectId, ideaId));
      if (
        !idea ||
        idea.goalId !== id ||
        idea.ending ||
        idea.withdrawn ||
        idea.status === "waiting_on_you"
      )
        return false;
      if (
        verifierModel &&
        (idea.status === "blocked" ||
          !(yield* independentOfAttempts(projectId, ideaId, verifierModel)))
      )
        return false;
    }
    return (
      !!goal &&
      (collecting || !goal.paused) &&
      goal.deputyThreadId === threadId &&
      goal.leadThreadId !== null &&
      (yield* liveDeputy(goal)) === threadId
    );
  }, storage);

  // The coordinator can skip a held idea before assigning slots or staging files.
  // Recheck at dispatch, as a hold can arrive while the batch is being prepared.
  const dispatchableIdeas: DiscoveryBoard["Service"]["dispatchableIdeas"] = Effect.fn(
    "DiscoveryBoard.dispatchableIdeas",
  )(function* (projectId, threadId) {
    if (!(yield* canDispatch(projectId, threadId))) return;
    const goal = yield* goalOfThread(projectId, threadId);
    if (!goal) return;
    const rows = yield* sql<{ readonly id: DiscoveryIdeaId; readonly available: number }>`
      SELECT idea_id AS id,
        (ended_how IS NULL AND json_extract(payload_json,'$.withdrawn') IS NULL AND json_extract(payload_json,'$.status') <> 'waiting_on_you') AS available
      FROM tide_discovery_ideas
      WHERE project_id = ${projectId} AND json_extract(payload_json,'$.goalId') = ${goal}
    `;
    const availableIdeas: DiscoveryIdeaId[] = [];
    const heldIdeas: DiscoveryIdeaId[] = [];
    for (const row of rows) (row.available ? availableIdeas : heldIdeas).push(row.id);
    return { availableIdeas, heldIdeas };
  }, storage);

  const dispatched: DiscoveryBoard["Service"]["dispatched"] = Effect.fn(
    "DiscoveryBoard.dispatched",
  )(function* (projectId, worker, ideas) {
    for (const ideaId of ideas) {
      yield* sql`
          INSERT OR IGNORE INTO tide_discovery_idea_threads
            (project_id,idea_id,thread_id,model,attempts,checks)
          VALUES (${projectId}, ${ideaId}, ${worker.threadId}, ${worker.model}, 0, 0)
        `;
      // An owner can shelve a case while the provider is accepting its assignment.
      if (Option.getOrUndefined(yield* loadIdea(projectId, ideaId))?.ending)
        yield* settleThreadsOf(projectId, ideaId);
    }
    if (ideas.length) yield* changed(projectId);
  }, storage);

  // Resolve the idea from the original assignment and the result from the
  // provider. The deputy only supplies the task id on collection.
  const verify: DiscoveryBoard["Service"]["verify"] = Effect.fn("DiscoveryBoard.verify")(function* (
    projectId,
    deputy,
    result,
  ) {
    const threadId = result.childThreadId;
    const opening = yield* packetOpening(sql, threadId);
    if (opening?.packet !== "verifier") return;
    const model = result.executedModel;
    const answer = verificationResult(result.summary);
    if (!answer || !model || !opening.runId || result.latestTerminalRunId !== opening.runId)
      return "excluded" as const;
    const rows = yield* sql<{
      readonly id: DiscoveryIdeaId;
      readonly model: string;
      readonly checks: number;
    }>`
      SELECT idea_id AS id,model,checks FROM tide_discovery_idea_threads WHERE project_id=${projectId} AND thread_id=${threadId}
    `;
    const row = rows[0];
    if (rows.length !== 1 || !row || row.model !== model) return "excluded" as const;
    if (answer.outcome === "INCONCLUSIVE") return "inconclusive" as const;
    const positive = answer.outcome === "SUPPORTED";
    const verdict = positive ? ("supported" as const) : ("refuted" as const);
    if (row.checks > 0) {
      const idea = Option.getOrUndefined(yield* loadIdea(projectId, row.id));
      return idea?.withdrawn ? ("stale" as const) : verdict;
    }
    if (!(yield* canDispatch(projectId, deputy, false, [row.id], model))) return "stale" as const;
    return yield* writeIdea(
      {
        projectId,
        ideaId: row.id,
        caller: { threadId, model, worker: true },
        check: true,
        finding: answer.finding,
        ...(!positive && {
          status: "blocked" as const,
          headline: clip(answer.finding, DISCOVERY_TILE_LIMITS.headline),
        }),
      },
      { deputy, assigned: opening.at },
    ).pipe(
      Effect.as(verdict),
      Effect.catchIf(
        (e) => e.reason === "not_found",
        () => Effect.succeed("stale" as const),
      ),
    );
  }, storage);

  const tell: DiscoveryBoard["Service"]["tell"] = Effect.fn("DiscoveryBoard.tell")(
    function* (input) {
      yield* requireOn(input.projectId).pipe(storage);
      const goalId = yield* goalOfThread(input.projectId, input.caller.threadId).pipe(storage);
      const goal = (yield* goalRows(input.projectId).pipe(storage)).find(
        (known) => known.id === goalId,
      );
      if (goal === undefined) return yield* new DiscoveryError({ reason: "goal_required" });
      const lead = goal.leadThreadId;
      if (lead === null) return yield* new DiscoveryError({ reason: "no_lead_thread" });
      const body = clip(input.text, TELL_MAX);
      const failed = (cause: unknown) =>
        Effect.logWarning("discovery.board.tell-failed", { cause }).pipe(
          Effect.andThen(Effect.fail(new DiscoveryError({ reason: "send_failed" }))),
        );
      const deputy = yield* liveDeputy(goal).pipe(Effect.catchCause(failed));
      if (
        input.caller.threadId !== lead &&
        (input.caller.threadId === deputy || deputy === undefined) &&
        !input.reason
      ) {
        return {
          sentTo: "nobody" as const,
          note: "Routine updates stay with the deputy. Record results on the board. Escalate only a consequential decision, finding, setback or strategy change.",
        };
      }
      if (input.caller.threadId === deputy) {
        yield* send({
          projectId: input.projectId,
          threadId: lead,
          text: `Discovery board: from the deputy of "${goal.name}" (${input.reason}):\n\n${body}`,
        }).pipe(Effect.catchCause(failed));
        return { sentTo: "lead" as const, threadId: lead };
      }
      const from =
        input.caller.threadId === lead
          ? `the lead of "${goal.name}"`
          : `the thread "${
              (yield* threads
                .getThreadShell(input.caller.threadId)
                .pipe(Effect.orElseSucceed(() => null)))?.title ?? input.caller.threadId
            }" on "${goal.name}"`;
      // Only the lead's word starts a deputy. Another thread's goes to the lead until there is one.
      if (deputy === undefined && input.caller.threadId !== lead) {
        yield* send({
          projectId: input.projectId,
          threadId: lead,
          text: `Discovery board: from ${from}:\n\n${body}`,
        }).pipe(Effect.catchCause(failed));
        return { sentTo: "lead" as const, threadId: lead };
      }
      const reached = yield* toDeputy({
        projectId: input.projectId,
        goalId: goal.id,
        text: `Discovery board: from ${from}:\n\n${body}`,
      }).pipe(Effect.catchCause(failed));
      if (reached === undefined) return yield* new DiscoveryError({ reason: "send_failed" });
      return { sentTo: "deputy" as const, threadId: reached };
    },
  );

  const readForAgent: DiscoveryBoard["Service"]["readForAgent"] = Effect.fn(
    "DiscoveryBoard.readForAgent",
  )(function* (projectId, caller, afterWrite) {
    yield* requireOn(projectId);
    const board = afterWrite ?? (yield* read(projectId));
    const yourGoalId =
      caller === undefined ? undefined : yield* goalOfThread(projectId, caller.threadId);
    const dayAgo = DateTime.formatIso(DateTime.subtract(yield* DateTime.now, { days: 1 }));
    const endedRows = yield* sql<{ readonly id: string; readonly payload: string }>`
      SELECT idea_id AS id, payload_json AS payload FROM tide_discovery_ideas
      WHERE project_id = ${projectId} AND ended_how IS NOT NULL
      ORDER BY updated_at DESC, idea_id LIMIT ${ENDED_LIST_MAX}
    `;
    const answerRows = yield* sql<{ readonly id: string; readonly payload: string }>`
      SELECT item_id AS id, payload_json AS payload FROM tide_discovery_items
      WHERE project_id = ${projectId} AND kind = 'decision' AND closed_at > ${dayAgo}
      ORDER BY closed_at DESC
    `;
    // Both keep the goal's record: the lead its aim and paths, the deputy its plan.
    const led = board.goals.find(
      (goal) =>
        goal.id === yourGoalId &&
        caller !== undefined &&
        (goal.leadThreadId === caller.threadId || goal.deputyThreadId === caller.threadId),
    );
    const role: DiscoveryAgentView["role"] = caller?.worker
      ? "worker"
      : !led
        ? "member"
        : led.leadThreadId === caller?.threadId
          ? "lead"
          : "deputy";
    const worker = role === "worker";
    const joined = yourGoalId !== undefined;
    const inGoal = (id: DiscoveryGoalId | undefined) => !joined || id === yourGoalId;
    const mine =
      worker && caller
        ? new Set(
            (yield* sql<{ readonly id: string }>`
      SELECT idea_id AS id FROM tide_discovery_idea_threads
      WHERE project_id = ${projectId} AND thread_id = ${caller.threadId}
    `).map(({ id }) => id),
          )
        : undefined;
    const ideas = board.ideas.filter((idea) => inGoal(idea.goalId) && (!mine || mine.has(idea.id)));
    const scoped = new Set(ideas.map(({ id }) => id));
    const ended = endedRows.flatMap((row) => {
      const ending = Option.getOrUndefined(decodeIdea(row.payload));
      if (ending?.ending === undefined || !inGoal(ending.goalId) || (mine && !mine.has(row.id)))
        return [];
      scoped.add(row.id);
      return [
        {
          id: row.id,
          name: ending.name,
          how: ending.ending.how,
          reason: ending.ending.reason,
          ...(ending.ending.reopenWhen === undefined
            ? {}
            : { reopenWhen: ending.ending.reopenWhen }),
        },
      ];
    });
    const visible = (item: { readonly ideaId?: string; readonly threadId?: ThreadId }) =>
      item.ideaId
        ? scoped.has(item.ideaId)
        : worker
          ? item.threadId === caller?.threadId
          : !joined ||
            item.threadId === undefined ||
            item.threadId === caller?.threadId ||
            item.threadId === led?.leadThreadId ||
            item.threadId === led?.deputyThreadId;
    const decisions = board.decisions.filter(visible);
    const errands = board.errands.filter(visible);
    const updated = new Map(ideas.map((idea) => [idea.id, idea.updatedAt]));
    const review = decisions.filter(
      (decision) =>
        caller !== undefined &&
        !worker &&
        !decision.heldStop &&
        (decision.threadId === caller.threadId ||
          (led !== undefined &&
            board.ideas.some((idea) => idea.id === decision.ideaId && idea.goalId === led.id))) &&
        (decision.laterChoice || discoveryStartsSinceQuestion(board.ideas, decision).length > 0),
    );
    const reviewErrands = errands.filter(
      (item) =>
        led &&
        !worker &&
        !item.done &&
        item.ideaId &&
        (updated.get(item.ideaId) ?? "") > item.createdAt,
    );
    const pending = [...review, ...reviewErrands];
    const { director: _director, ...sharedBoard } = board;
    return {
      role,
      board: {
        ...sharedBoard,
        goals: board.goals
          .filter((goal) => inGoal(goal.id) && (!worker || joined))
          .map((goal) =>
            worker
              ? {
                  id: goal.id,
                  name: goal.name,
                  goal: goal.goal,
                  rules: goal.rules,
                  leadThreadId: null,
                  ...(goal.bar && { bar: goal.bar }),
                  ...(goal.paused && { paused: true }),
                }
              : goal,
          ),
        ideas,
        decisions,
        errands,
        compute: worker ? [] : board.compute.filter(visible),
        updates: (board.updates ?? []).filter(visible),
        talk: [],
        answered: [],
        decided: board.decided.filter(visible),
      },
      yourGoalId: yourGoalId ?? null,
      notes: [
        ...(led === undefined ? [] : leadNotes(led, board.ideas)),
        ...decisions
          .filter(
            (decision) =>
              caller !== undefined &&
              decision.threadId === caller.threadId &&
              !decision.heldStop &&
              !review.includes(decision) &&
              (decision.leadsTo === undefined || decision.why === undefined),
          )
          .map(
            (decision) =>
              `Your open question "${decision.question}" does not say what each option leads to or why you recommend the first, so the owner has to open your thread to answer it. Ask it again with \`t3_discovery_ask\`: the same \`text\` and \`options\`, plus \`optionNotes\` and \`why\`. It replaces the open one.`,
          ),
        ...(pending.length
          ? [
              `Review the following requests against the latest report and owner replies. Close only answered or obsolete requests with t3_discovery_ask kind "decided", the actual outcome in text and the exact id (${pending.map(({ id }) => `answers: "${id}"`).join(" or ")}). Leave uncertain ones open. Activity grants no approval. Never start the same work twice.`,
            ]
          : []),
      ],
      ended,
      answers: answerRows.flatMap((row) => {
        const decision = Option.getOrUndefined(decodeDecision(row.payload));
        const picked =
          decision?.answer?.option === undefined
            ? undefined
            : decision.options[decision.answer.option];
        // A typed reply is the answer itself.
        const answer = picked ?? decision?.answer?.note;
        if (decision?.answer === undefined || answer === undefined || !visible(decision)) return [];
        return [
          {
            id: row.id,
            question: decision.question,
            answer,
            ...(decision.answer.closedBy && { closedBy: decision.answer.closedBy }),
            ...(picked === undefined || decision.answer.note === undefined
              ? {}
              : { note: decision.answer.note }),
            ...(decision.ideaId === undefined ? {} : { ideaId: decision.ideaId }),
          },
        ];
      }),
    } satisfies DiscoveryAgentView;
  }, storage);

  const feed = makeDiscoveryFeed();
  const agentFeed: DiscoveryBoard["Service"]["agentFeed"] = Effect.fn("DiscoveryBoard.agentFeed")(
    function* (projectId, caller, selection, afterWrite) {
      return feed(
        yield* readForAgent(projectId, caller, afterWrite),
        caller.threadId,
        selection,
        yield* random.uuidV4(),
      );
    },
  );

  const isBusy = (threadId: ThreadId, settled?: RunId) =>
    threads.getThreadShell(threadId).pipe(
      Effect.map(
        (shell) =>
          shell !== null &&
          ((shell.activeRunId !== null && shell.activeRunId !== settled) ||
            (shell.runningSubagentCount ?? 0) > 0 ||
            (shell.pendingBackgroundTasks?.length ?? 0) > 0),
      ),
      Effect.orElseSucceed(() => false),
    );

  const threadStopped: DiscoveryBoard["Service"]["threadStopped"] = Effect.fn(
    "DiscoveryBoard.threadStopped",
  )(
    function* (input) {
      const shell = yield* threads.getThreadShell(input.threadId);
      if (shell === null) return;
      const projectId = shell.projectId;
      const [review] = yield* sql`SELECT 1 FROM tide_discovery_items
        WHERE project_id = ${projectId} AND item_id = 'director' AND kind = 'director'
          AND json_extract(payload_json,'$.active') = ${input.threadId}`;
      if (
        review &&
        (yield* captureReview(
          projectId,
          input.threadId,
          input.runId,
          input.outcome === "completed",
        ))
      )
        return;
      if (input.outcome !== "completed" && input.outcome !== "failed") return;
      if ((yield* boardRow(projectId))?.enabled !== 1) return;
      yield* captureReplies(projectId, input.threadId, input.runId);
      // Delegated results already wake their parent. Avoid rebuilding the whole
      // board for each worker in a batch or starting another chain of wake-ups.
      if (
        shell.lineage.relationshipToParent === "subagent" ||
        shell.lineage.sideChat === true ||
        shell.delegatedFrom != null
      )
        return;
      const goalId = yield* goalOfThread(projectId, input.threadId);
      const goal = (yield* goalRows(projectId)).find((known) => known.id === goalId);
      if (goal === undefined || goal.leadThreadId === null || goal.paused === true) return;
      const lead = goal.leadThreadId;
      const deputy = yield* liveDeputy(goal);
      const ideas = (yield* read(projectId)).ideas.filter((idea) => idea.goalId === goal.id);

      if (input.threadId !== lead && input.threadId !== deputy) {
        const reached = yield* toDeputy({
          projectId,
          goalId: goal.id,
          text: threadReport({
            goal,
            title: shell.title,
            failed: input.outcome === "failed",
            ideas: ideas.filter((idea) => idea.threadId === input.threadId),
          }),
        });
        // Where the owner put a thread themselves is left as it is.
        if (reached !== undefined && (shell.nestedUnder ?? null) === null) {
          yield* nestUnder(input.threadId, reached);
        }
        return;
      }

      // A thread that failed is not sent back into the same failure.
      if (input.outcome !== "completed") return;
      const open = (goal.plan?.next ?? []).filter((move) => {
        if (move.said?.answer === "not_now") return false;
        if (move.ideaId === undefined) return true;
        const idea = ideas.find((known) => known.id === move.ideaId);
        return (
          idea !== undefined &&
          idea.status !== "waiting_on_you" &&
          idea.status !== "waiting_on_other" &&
          idea.status !== "win"
        );
      });
      if (open.length === 0) return;
      // Work still running reports back by itself, and that wakes the goal.
      const joined = yield* sql<{ readonly threadId: string }>`
        SELECT thread_id AS "threadId" FROM tide_discovery_goal_threads
        WHERE project_id = ${projectId} AND goal_id = ${goal.id}
      `;
      const others = new Set<ThreadId>([
        lead,
        ...(deputy === undefined ? [] : [deputy]),
        ...joined.map((row) => ThreadId.make(row.threadId)),
        ...ideas.flatMap((idea) => idea.threadId ?? []),
        ...(yield* threads.listAppOwnedChildThreadIds(lead)),
        ...(deputy === undefined ? [] : yield* threads.listAppOwnedChildThreadIds(deputy)),
      ]);
      others.delete(input.threadId);
      if (yield* isBusy(input.threadId, input.runId)) return;
      for (const other of others) {
        if (yield* isBusy(other)) return;
      }
      // What is recorded under the goal, not when: two writes can share a timestamp.
      const recorded = yield* sql<{ readonly payload: string }>`
        SELECT payload_json AS payload FROM tide_discovery_ideas
        WHERE project_id = ${projectId} AND json_extract(payload_json, '$.goalId') = ${goal.id}
        ORDER BY idea_id
      `;
      const mark = `${goal.plan?.at ?? ""}|${recorded.length}|${fingerprint(recorded.map((row) => row.payload).join("\n"))}`;
      const stalls = goal.drive?.mark === mark ? goal.drive.stalls + 1 : 0;
      const stalled = stalls >= DRIVE_STALLS_MAX;
      // Once stalled, the note stays as first written until something is recorded.
      if (stalled && goal.drive?.state === "stalled") return;
      const drive = encodeDrive({
        state: stalled ? "stalled" : "woke",
        stalls,
        mark,
        at: yield* nowIso,
      });
      // Set in place: the plan may have been written again since the goal was read.
      yield* sql`
        UPDATE tide_discovery_goals
        SET brief_json = json_set(brief_json, '$.drive', json(${drive}))
        WHERE project_id = ${projectId} AND goal_id = ${goal.id}
      `;
      yield* changed(projectId);
      if (stalled) return;
      // The deputy runs the goal once it has one; a goal worked by its lead alone has none.
      yield* send({ projectId, threadId: deputy ?? lead, text: carryOn(goal, open) });
    },
    (effect, input) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("discovery.board.thread-stopped-failed", {
            threadId: input.threadId,
            cause,
          }),
        ),
      ),
  );

  return DiscoveryBoard.of({
    threadStopped,
    recoverReviews,
    boards,
    missions: Effect.fn("DiscoveryBoard.missions")(function* (projectId) {
      yield* requireOn(projectId);
      if (Option.isNone(coordinator)) return { source: "unpaired" as const };
      const goals = yield* goalRows(projectId);
      return yield* coordinator.value.missions(
        projectId,
        goals.flatMap((goal) => (goal.deputyThreadId ? [goal.deputyThreadId] : [])),
      );
    }, storage),
    directory: Effect.fn("DiscoveryBoard.directory")(function* (projectId, linkedOnly = false) {
      yield* requireOn(projectId);
      const { threads, visible } = yield* directoryFor(
        sql,
        projectId,
        yield* goalRows(projectId),
        !linkedOnly,
      );
      if (linkedOnly)
        return {
          threads,
          linked: yield* linkedDirectory(
            sql,
            projectId,
            visible,
            Option.getOrUndefined(peerClient),
            Option.getOrUndefined(peerThreads),
          ),
        };
      return { threads };
    }, storage),
    isPacket: Effect.fn("DiscoveryBoard.isPacket")((threadId) =>
      threadPacket(sql, threadId).pipe(
        Effect.map((role) => role !== undefined),
        Effect.orElseSucceed(() => true),
      ),
    ),
    isEnabled,
    canDispatch,
    dispatchableIdeas,
    dispatched,
    verify,
    read,
    changes,
    listEnded,
    setEnabled,
    answerDecision,
    setErrand,
    setIdea,
    setCompute,
    tellLead,
    tell,
    readForAgent,
    agentFeed,
    writeBrief,
    writeIdea,
    ask,
    writeCompute,
    importIdea,
  });
});

export const layer = Layer.effect(DiscoveryBoard, make);
