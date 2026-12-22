import {
  DiscoveryAddIdeaInput,
  DiscoveryArchive,
  DiscoveryArchiveInput,
  DiscoveryBoard as Board,
  DiscoveryEngine,
  DiscoveryIdea,
  DiscoveryIdeaDetail,
  DiscoveryRunningResult,
  DiscoverySetBoardInput,
  DiscoverySteerInput,
  NonNegativeInt,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as DiscoveryBoard from "../../../discovery/DiscoveryBoard.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    DiscoveryBoard.DiscoveryBoard,
  ],
};

const board = Tool.make("t3_discovery_board", {
  ...shared,
  description:
    "Read this project's research. The default shows live threads, needs and ideas in queue order, then past results. Use ideaId for evidence and session history. Use view archive to search earlier threads, decisions and attempts, optionally within one idea. Page with nextOffset as offset. The engine follows up, retries and checks claims automatically.",
  parameters: Schema.Struct({
    view: Schema.optionalKey(Schema.Literals(["board", "archive"])),
    ideaId: DiscoveryArchiveInput.fields.ideaId,
    offset: DiscoveryArchiveInput.fields.offset,
    query: DiscoveryArchiveInput.fields.query,
  }),
  success: Schema.Struct({
    goal: Schema.optionalKey(Schema.String),
    engine: Schema.optionalKey(DiscoveryEngine),
    trouble: Board.fields.trouble,
    needs: Schema.optionalKey(Board.fields.needs),
    running: Schema.optionalKey(DiscoveryRunningResult.fields.running),
    ideas: Schema.optionalKey(Board.fields.ideas),
    detail: Schema.optionalKey(DiscoveryIdeaDetail),
    entries: Schema.optionalKey(DiscoveryArchive.fields.entries),
    nextOffset: Schema.optionalKey(NonNegativeInt),
  }),
})
  .annotate(Tool.Title, "Read Discovery")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true })
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileDiscoveryOff);

const idea = Tool.make("t3_discovery_idea", {
  ...shared,
  description:
    "Add a question with action add and title, or steer an existing idea by ideaId. Use first for queued work, push to reopen an ended or stopped idea at the front, note to add evidence, set_aside to stop its sessions. Include the reason in note. Mark sent only after the owner confirms. The session report determines results. Never request approval for a routine follow-up.",
  parameters: Schema.Struct({
    action: Schema.Literals(["add", ...DiscoverySteerInput.fields.action.literals]),
    ideaId: DiscoveryArchiveInput.fields.ideaId,
    title: Schema.optionalKey(DiscoveryAddIdeaInput.fields.title),
    question: DiscoveryAddIdeaInput.fields.question,
    area: DiscoveryAddIdeaInput.fields.area,
    note: DiscoverySteerInput.fields.note,
  }),
  success: DiscoveryIdea,
})
  .annotate(Tool.Title, "Steer Discovery research")
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileDiscoveryOff);

const engine = Tool.make("t3_discovery_engine", {
  ...shared,
  description:
    "Only when the owner asks, configure this project's research or set on to start or pause it. Pausing lets current sessions finish. atOnce limits concurrent sessions. researchers replaces the list of models and their machines. Use scout with a goal for continuous research. No changes are needed to continue routine work.",
  parameters: Schema.Struct({
    goal: DiscoverySetBoardInput.fields.goal,
    on: DiscoverySetBoardInput.fields.on,
    atOnce: DiscoverySetBoardInput.fields.atOnce,
    scout: DiscoverySetBoardInput.fields.scout,
    researchers: DiscoverySetBoardInput.fields.researchers,
    lead: Schema.optionalKey(
      Schema.Boolean.annotate({
        description: "Make this chat the board's main conversation, or false to clear it.",
      }),
    ),
  }),
  success: DiscoveryEngine,
})
  .annotate(Tool.Title, "Configure Discovery research")
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileDiscoveryOff);

export const DiscoveryToolkit = Toolkit.make(board, idea, engine);
