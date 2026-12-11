import { OrchestratorMcpFailure, type DiscoveryError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as DiscoveryBoard from "../../../discovery/DiscoveryBoard.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { readCaller, type Caller } from "../../threadAccess.ts";
import { DiscoveryToolkit } from "./tools.ts";

/** Returned with the board, so the method reaches every agent that reads it and no other thread. */
const DISCOVERY_GUIDE = [
  "The board is the record of this project's discovery work. The owner reads it instead of your messages, so what is not on it did not happen.",
  "Goals: the board holds one goal per line of research, each with its own bar, rules and lead thread. `yours: true` marks the goal this thread is on, and a thread started by another thread is on that thread's goal. If none is yours, join the listed goal the owner's request belongs to with `brief: { goalId }`, or start a new one with `brief: { name, goal }`. Follow your own goal's rules, not another's. Your ideas are filed under your goal. If your goal has no lead and you are the main thread working on it, take it with `brief: { lead: true }`.",
  "Lead and deputy: the owner talks to a goal's lead. Once a goal has other threads, the board starts its deputy (`deputyThreadId` on the goal), which runs the work under the lead. The board tells the deputy, and not the lead, when a thread on the goal ends a run, and sends it back to work when the goal stops while its plan has a move that does not wait on the owner. The deputy decides what happens next, starts and steers the threads, and keeps the plan. The two talk with `t3_discovery_tell`. A lead with a deputy passes on what the owner said that changes the work and leaves starting and steering threads to it. A deputy tells the lead only what the owner would want to hear or what needs the lead's call: a result at the bar, a check that failed for good, a line of work ending, the goal coming to a stop. A thread finishing a routine step is none of these.",
  "The plan: a goal's deputy, or its lead while it has none, keeps its `plan` current, because it is the first thing the owner reads: where the goal stands, and what to do next in order, naming the idea each move is about. Ideas the plan names are shown as being pursued; the rest are shown as set aside. Write it again whenever what should happen next changes, such as when a check passes or fails or an idea ends.",
  "Before work: read the board, then open your idea with `t3_discovery_idea` (its name, `path` and `stage`) before the first attempt. Do not start an idea that is listed as ended unless its `reopenWhen` is now true, and do not repeat a closed way.",
  "During work: call `t3_discovery_idea` when a stage finishes (send the new `stage`), a score moves or an attempt ends. Keep `headline` to the measure of the hard step: the best score against its target, or how much has been searched.",
  "A tile is read at a glance, so its text is short and the board cuts what is not: a name of a few words, one measure, one sentence on what is happening now, steps of a few words each. The idea's claim and history go in `about`, which the owner sees on opening it.",
  "Paths: a goal's `paths` list the stages its ideas go through, one path per kind of idea. Say where an idea is with `path` and `stage`, and the board shows every stage still ahead, which the owner reads as the work left. A path's `steps` show a claim is true; its `bar` stage is where the result has to be big enough for the goal's bar, and an idea stays there, with its measure against the bar in `headline`, until it is (then send `barMet: true`). After the bar the board itself adds the check by a different model and the goal's `finish` (`brief.finish`, such as `Problem solved`) and ticks them from what it counts. A decision by the owner is never a stage: the idea waits at the stage it is in. If you lead a goal that has no `paths`, write them with `brief.paths` before the next idea. Send `steps` by hand only for an idea no path fits, as the whole path and not a log. An idea listed with `rewrite` reads badly on its tile: `long` means text over the limits, `no_steps_ahead` means nothing is listed after the current step. Fix it the next time you write that idea.",
  'Every try is an `attempt` on a named `way`. Name the ways you can think of up front in `ways`, including the owner\'s own hunches with `source: "user"`, so untried ones stay visible.',
  `A way is run dry after ${DiscoveryBoard.DISCOVERY_RUN_DRY_ATTEMPTS} attempts, not one. Only a test you ran or a source you can cite closes a way or kills an idea. An argument does not.`,
  "A result is a win only after a thread on a different model checked it and recorded `check: true`. Nobody else arranges that check: when a result of yours is ready for it, start a thread on a different model to try to break it, and do not leave the check as a move that waits.",
  "Statuses: `closer` (the measure moved lately), `slow` (working, no recent gain), `blocked` (stopped by something inside the work, such as a scorer that will not build), `waiting_on_other` (an outside person or service), `waiting_on_you` (nothing on the idea can move until the owner answers a question that is on the board; the board also sets it when it holds a stop for the owner). `win` is set by the board.",
  "Decide small things yourself and record them with `t3_discovery_ask` `decided`. Ask the owner only what your goal says is theirs, and ask it on the board with `t3_discovery_ask` `decision` and its `options`, never only in your reply: the owner answers with a click and does not read threads. The owner cannot ask you what you meant, so a question says, in plain words for someone who has not read your thread: what happened (`note`), what each option leads to (`optionNotes`) and why you recommend the first (`why`). When the owner asks about a question from the board, or writes to you from it, the last message of your run is shown to them on the board as your reply: make it answer them plainly, and leave an asked-about question open.",
  "The work runs without the owner. A question does not stop it: after asking, go on with whatever does not depend on the answer, such as another way, another idea or the next move of the plan, and say in `ifNothing` what you are doing meanwhile. The answer is sent to the thread that asked. Stop only when nothing is left that does not wait on the owner, and say that on the board before you stop: mark each idea that waits `waiting_on_you`. The board sends a goal back to work when it stops while its plan has a move whose idea is not marked as waiting, so ask the owner's question on the board as soon as a move depends on it. An idea that is ended has its threads settled by the board.",
  'Importing old threads: when the owner asks, use `t3_discovery_import`, not `t3_discovery_idea`. Go thread by thread and record each idea as soon as you have read it, so the board fills as you go. An import files each idea under the goal it worked toward, with `goalId`. If the board lacks that goal, add it first with `brief: { goalId, name, goal, lead: false }` in the owner\'s words from those threads; `lead: false` keeps this thread from joining or leading it. Where old work stopped on something only the owner can settle, import it with `status: "waiting_on_you"` and ask that question with `t3_discovery_ask`, naming the `ideaId`, so they answer it from the board. Say at the end which threads you could not read in full.',
  "Cloud machines: record them with `t3_discovery_compute` when you launch them and mark them stopped when you terminate them. `compute` lists what is recorded as running; the owner sees it beside what the cloud account itself reports.",
].join("\n");

const refused = (error: DiscoveryError) =>
  new OrchestratorMcpFailure({
    code: error.reason === "storage" ? "orchestration_error" : "invalid_request",
    message:
      error.reason === "board_off"
        ? "Discovery is off for this project. The owner turns it on from the Discovery page."
        : error.reason === "goal_required"
          ? "This thread is on no goal yet. Pass `goalId` to join a goal the board lists, or `goal` to start a new one."
          : error.message,
  });

const callerOf = (context: Caller) =>
  context.caller === undefined
    ? Effect.fail(
        new OrchestratorMcpFailure({
          code: "target_required",
          message: "The Discovery board is written from a thread in its project.",
        }),
      )
    : Effect.succeed({
        projectId: context.caller.projectId,
        caller: { threadId: context.caller.id, model: context.caller.modelSelection.model },
      });

export const layer = McpToolAccess.toLayer(DiscoveryToolkit, {
  t3_discovery_board: McpToolAccess.either(
    (input) => input.brief === undefined && input.plan === undefined,
    McpToolAccess.reads((_input) =>
      Effect.gen(function* () {
        const { projectId, caller } = yield* callerOf(yield* readCaller());
        const boards = yield* DiscoveryBoard.DiscoveryBoard;
        return yield* boards
          .readForAgent(projectId, caller)
          .pipe(Effect.mapError(refused), Effect.map(shown));
      }),
    ),
    McpToolAccess.writes((input) =>
      Effect.gen(function* () {
        const { projectId, caller } = yield* callerOf(yield* readCaller());
        const boards = yield* DiscoveryBoard.DiscoveryBoard;
        yield* boards
          .writeBrief({ projectId, caller, ...input.brief, plan: input.plan })
          .pipe(Effect.mapError(refused));
        return yield* boards
          .readForAgent(projectId, caller)
          .pipe(Effect.mapError(refused), Effect.map(shown));
      }),
    ),
  ),
  t3_discovery_idea: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { projectId, caller } = yield* callerOf(yield* readCaller());
      const boards = yield* DiscoveryBoard.DiscoveryBoard;
      return yield* boards
        .writeIdea({ ...input, projectId, caller })
        .pipe(Effect.mapError(refused));
    }),
  ),
  t3_discovery_ask: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { projectId, caller } = yield* callerOf(yield* readCaller());
      const boards = yield* DiscoveryBoard.DiscoveryBoard;
      const idea = input.ideaId === undefined ? {} : { ideaId: input.ideaId };
      const tooLong = DiscoveryBoard.discoveryAskTooLong(input);
      const unclear =
        tooLong ??
        (input.kind === "decision" ? DiscoveryBoard.discoveryAskUnclear(input) : undefined);
      if (unclear !== undefined) {
        return yield* new OrchestratorMcpFailure({ code: "invalid_request", message: unclear });
      }
      return yield* boards
        .ask(
          input.kind === "decision"
            ? {
                kind: "decision",
                projectId,
                caller,
                ...idea,
                question: input.text,
                detail: input.note,
                options: input.options ?? [],
                leadsTo: input.optionNotes,
                why: input.why,
                ifNothing: input.ifNothing,
              }
            : { kind: input.kind, projectId, caller, ...idea, text: input.text, note: input.note },
        )
        .pipe(Effect.mapError(refused));
    }),
  ),
  t3_discovery_tell: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { projectId, caller } = yield* callerOf(yield* readCaller());
      const boards = yield* DiscoveryBoard.DiscoveryBoard;
      return yield* boards.tell({ projectId, caller, text: input.text }).pipe(
        Effect.mapError((error) =>
          error.reason === "goal_required"
            ? new OrchestratorMcpFailure({
                code: "invalid_request",
                message:
                  "This thread is on no goal, so it has no lead or deputy to tell. Join a goal first with `t3_discovery_board` `brief: { goalId }`.",
              })
            : refused(error),
        ),
      );
    }),
  ),
  t3_discovery_compute: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { projectId, caller } = yield* callerOf(yield* readCaller());
      const boards = yield* DiscoveryBoard.DiscoveryBoard;
      if (
        input.computeId === undefined &&
        (input.name === undefined || input.where === undefined)
      ) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "A new record needs `name` and `where`. To change one, pass its `computeId`.",
        });
      }
      return yield* boards
        .writeCompute({ ...input, projectId, caller })
        .pipe(Effect.mapError(refused));
    }),
  ),
  t3_discovery_import: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { projectId, caller } = yield* callerOf(yield* readCaller());
      const boards = yield* DiscoveryBoard.DiscoveryBoard;
      return yield* boards
        .importIdea({ ...input, projectId, caller })
        .pipe(Effect.mapError(refused));
    }),
  ),
});

function shown(view: DiscoveryBoard.DiscoveryAgentView) {
  return {
    guide: DISCOVERY_GUIDE,
    notes: view.notes,
    goals: view.board.goals.map((goal) => ({ ...goal, yours: goal.id === view.yourGoalId })),
    ideas: view.board.ideas,
    ended: view.ended,
    decisions: view.board.decisions,
    answers: view.answers,
    errands: view.board.errands.filter((errand) => !errand.done),
    compute: view.board.compute.filter((entry) => entry.stoppedAt === undefined),
  };
}
