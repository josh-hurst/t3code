import { OrchestratorMcpFailure, type DiscoveryError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as DiscoveryBoard from "../../../discovery/DiscoveryBoard.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { readCaller, type Caller } from "../../threadAccess.ts";
import { DiscoveryToolkit } from "./tools.ts";

/** Returned with the board, so the method reaches every agent that reads it and no other thread. */
const DISCOVERY_GUIDE = [
  "The board is the record of this project's discovery work. The owner reads it instead of your messages, so what is not on it did not happen.",
  "Before work: read the board, then open your idea with `t3_discovery_idea` (its name and steps) before the first attempt. Do not start an idea that is listed as ended unless its `reopenWhen` is now true, and do not repeat a closed way.",
  "During work: call `t3_discovery_idea` when a step finishes, a score moves or an attempt ends. Keep `headline` to the measure of the hard step: the best score against its target, or how much has been searched.",
  'Every try is an `attempt` on a named `way`. Name the ways you can think of up front in `ways`, including the owner\'s own hunches with `source: "user"`, so untried ones stay visible.',
  `A way is run dry after ${DiscoveryBoard.DISCOVERY_RUN_DRY_ATTEMPTS} attempts, not one. Only a test you ran or a source you can cite closes a way or kills an idea. An argument does not.`,
  "A result is a win only after a thread on a different model checked it and recorded `check: true`.",
  "Statuses: `closer` (the measure moved lately), `slow` (working, no recent gain), `blocked` (stopped by something inside the work, such as a scorer that will not build), `waiting_on_other` (an outside person or service), `waiting_on_you` and `win` are set by the board.",
  "Decide small things yourself and record them with `t3_discovery_ask` `decided`. Ask the owner only what the brief says is theirs.",
  "Cloud machines: record them with `t3_discovery_compute` when you launch them and mark them stopped when you terminate them. `compute` lists what is recorded as running; the owner sees it beside what the cloud account itself reports.",
].join("\n");

const refused = (error: DiscoveryError) =>
  new OrchestratorMcpFailure({
    code: error.reason === "storage" ? "orchestration_error" : "invalid_request",
    message:
      error.reason === "board_off"
        ? "Discovery is off for this project. The owner turns it on from the Discovery page."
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
    (input) => input.brief === undefined,
    McpToolAccess.reads((_input) =>
      Effect.gen(function* () {
        const { projectId } = yield* callerOf(yield* readCaller());
        const boards = yield* DiscoveryBoard.DiscoveryBoard;
        return yield* boards
          .readForAgent(projectId)
          .pipe(Effect.mapError(refused), Effect.map(shown));
      }),
    ),
    McpToolAccess.writes((input) =>
      Effect.gen(function* () {
        const { projectId, caller } = yield* callerOf(yield* readCaller());
        const boards = yield* DiscoveryBoard.DiscoveryBoard;
        yield* boards
          .writeBrief({ projectId, caller, ...input.brief })
          .pipe(Effect.mapError(refused));
        return yield* boards
          .readForAgent(projectId)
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
                ifNothing: input.ifNothing,
              }
            : { kind: input.kind, projectId, caller, ...idea, text: input.text, note: input.note },
        )
        .pipe(Effect.mapError(refused));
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
});

function shown(view: DiscoveryBoard.DiscoveryAgentView) {
  return {
    guide: DISCOVERY_GUIDE,
    brief: view.board.brief,
    leadThreadId: view.board.leadThreadId,
    ideas: view.board.ideas,
    ended: view.ended,
    decisions: view.board.decisions,
    answers: view.answers,
    errands: view.board.errands.filter((errand) => !errand.done),
    compute: view.board.compute.filter((entry) => entry.stoppedAt === undefined),
  };
}
