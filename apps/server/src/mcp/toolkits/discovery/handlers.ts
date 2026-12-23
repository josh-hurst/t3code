import {
  type DiscoveryError,
  OrchestratorMcpFailure,
  parseDiscoveryOrigin,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as DiscoveryBoard from "../../../discovery/DiscoveryBoard.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { readCaller } from "../../threadAccess.ts";
import { DiscoveryToolkit } from "./tools.ts";

const NEWS_READ = 12;

const refused = (error: DiscoveryError) =>
  new OrchestratorMcpFailure({
    code: error.reason === "storage" ? "orchestration_error" : "invalid_request",
    message: error.message,
  });

const caller = Effect.fn("Discovery.caller")(function* (writing: boolean) {
  const { caller: thread } = yield* readCaller();
  const boards = yield* DiscoveryBoard.DiscoveryBoard;
  if (!thread) {
    return yield* new OrchestratorMcpFailure({
      code: "target_required",
      message: "Use Discovery from a thread in its project.",
    });
  }
  const assigned =
    thread.lineage.relationshipToParent === "subagent" ||
    thread.delegatedFrom != null ||
    parseDiscoveryOrigin(thread.workflowRun) !== undefined;
  if (
    (writing && assigned) ||
    (yield* boards.isPacket(thread.id)) ||
    !(yield* boards.isEnabled(thread.projectId))
  ) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "This thread cannot use that Discovery operation.",
    });
  }
  return { boards, projectId: thread.projectId, threadId: thread.id };
});

export const layer = McpToolAccess.toLayer(DiscoveryToolkit, {
  t3_discovery_board: McpToolAccess.readsHistory((input) =>
    Effect.gen(function* () {
      const { boards, projectId } = yield* caller(false);
      if (input.view === "archive") {
        return yield* boards.archive({ ...input, projectId }).pipe(Effect.mapError(refused));
      }
      if (input.ideaId !== undefined) {
        const detail = yield* boards
          .idea({ projectId, ideaId: input.ideaId })
          .pipe(Effect.mapError(refused));
        const end = Math.max(0, detail.sessions.length - (input.offset ?? 0));
        const sessions = detail.sessions.slice(Math.max(0, end - 6), end);
        return {
          detail: { ...detail, sessions },
          ...(end > sessions.length ? { nextOffset: (input.offset ?? 0) + sessions.length } : {}),
        };
      }
      const { goal, engine, needs, news, ideas, trouble } = yield* boards
        .read(projectId)
        .pipe(Effect.mapError(refused));
      const running = yield* boards.activity(projectId).pipe(Effect.mapError(refused));
      const query = input.query?.trim().toLowerCase();
      const matching = query
        ? ideas.filter((idea) =>
            [idea.title, idea.id, idea.area, idea.line, idea.ending?.reason].some((text) =>
              text?.toLowerCase().includes(query),
            ),
          )
        : ideas;
      const offset = input.offset ?? 0;
      const end = offset + 30;
      return {
        goal,
        engine,
        needs,
        news: news.slice(0, NEWS_READ),
        running,
        ideas: matching.slice(offset, end),
        ...(trouble ? { trouble } : {}),
        ...(end < matching.length ? { nextOffset: end } : {}),
      };
    }),
  ),
  t3_discovery_idea: McpToolAccess.writesOwnerWork("steer Discovery research", (input) =>
    Effect.gen(function* () {
      const { boards, projectId, threadId } = yield* caller(true);
      if (
        (input.proposal !== undefined && !input.fromOwner) ||
        (input.fromOwner && (input.action !== "note" || !input.ideaId || !input.note))
      ) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "An owner instruction requires a note for one idea and the complete original message.",
        });
      }
      if (input.action === "add" && input.title) {
        return yield* boards
          .addIdea({ ...input, projectId, title: input.title }, "agent")
          .pipe(Effect.mapError(refused));
      }
      if (input.action !== "add" && input.ideaId) {
        return yield* boards
          .steer(
            { ...input, projectId, action: input.action, ideaId: input.ideaId },
            input.fromOwner ? { leadThreadId: threadId, proposal: input.proposal } : "agent",
          )
          .pipe(Effect.mapError(refused));
      }
      return yield* new OrchestratorMcpFailure({
        code: "invalid_request",
        message: "An add needs a title. Other actions need the ideaId from t3_discovery_board.",
      });
    }),
  ),
  t3_discovery_engine: McpToolAccess.writesOwnerWork(
    "configure Discovery research",
    ({ lead, ...input }) =>
      Effect.gen(function* () {
        const { boards, projectId, threadId } = yield* caller(true);
        yield* boards
          .setBoard({
            projectId,
            ...input,
            ...(lead === undefined ? {} : { leadThreadId: lead ? threadId : null }),
          })
          .pipe(Effect.mapError(refused));
        return (yield* boards.read(projectId).pipe(Effect.mapError(refused))).engine;
      }),
  ),
  t3_discovery_update: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { caller: thread } = yield* readCaller();
      const boards = yield* DiscoveryBoard.DiscoveryBoard;
      const board = parseDiscoveryOrigin(thread?.workflowRun);
      if (!thread || !board) {
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: "Only a Discovery research session can share how its research is going.",
        });
      }
      const news = yield* boards
        .say(
          {
            threadId: thread.id,
            title: thread.title,
            model: thread.modelSelection.model,
            board,
            environmentId: thread.workflowRun?.environmentId,
          },
          input,
        )
        .pipe(Effect.mapError(refused));
      return {
        momentum: input.momentum,
        say: input.say,
        ...(news === undefined ? {} : { news }),
      };
    }),
  ),
});
