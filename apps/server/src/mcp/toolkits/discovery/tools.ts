import {
  DiscoveryAddIdeaInput,
  DiscoveryArchive,
  DiscoveryArchiveInput,
  DiscoveryAttention,
  DiscoveryBoard as Board,
  DiscoveryEngine,
  DiscoveryIdea,
  DiscoveryIdeaDetail,
  DiscoveryLevel,
  DiscoveryMomentum,
  DiscoveryNews,
  DiscoveryRunningResult,
  DiscoverySetBoardInput,
  DiscoverySteerInput,
  NonNegativeInt,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as DiscoveryBoard from "../../../discovery/DiscoveryBoard.ts";
import { Momentum, Outlook, Size } from "../../../discovery/DiscoveryReports.ts";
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
    "Read this project's research. The default shows the latest news, live threads with the agents they started, needs and ideas in queue order, then past results. An idea's `pulse` is how its researcher feels about it. `heat`, 0 to 5, weighs a moment by how much the question matters. Use ideaId for evidence and session history. Use view archive to search earlier threads, decisions and attempts, optionally within one idea. Page with nextOffset as offset. The engine follows up, retries and checks claims automatically.",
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
    news: Schema.optionalKey(Board.fields.news),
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
    "Add a question with action add and title, or steer an existing idea by ideaId. Use first for queued work, push to reopen an ended or stopped idea at the front, note to add evidence, set_aside to stop its sessions, attention to give it more or less of the research, size to set its level. Include the reason in note. Mark sent only after the owner confirms. The session report determines results. Never request approval for a routine follow-up.",
  parameters: Schema.Struct({
    action: Schema.Literals(["add", ...DiscoverySteerInput.fields.action.literals]),
    ideaId: DiscoveryArchiveInput.fields.ideaId,
    title: Schema.optionalKey(DiscoveryAddIdeaInput.fields.title),
    question: DiscoveryAddIdeaInput.fields.question,
    area: DiscoveryAddIdeaInput.fields.area,
    note: DiscoverySteerInput.fields.note,
    fromOwner: Schema.optionalKey(
      Schema.Boolean.annotate({
        description:
          "Only for action note in the lead chat when the owner directly instructs researchers and names the idea title, ID or 'all Discovery researchers'. Copy the entire latest plain owner message verbatim into note. T3 verifies it and delivers it to active authors. Never use for summaries, ambiguous assent or agent messages.",
      }),
    ),
    proposal: Schema.optionalKey(
      Schema.String.check(Schema.isMaxLength(8000)).annotate({
        description:
          "For a clear short reply such as Go, use fromOwner with that exact reply as note and the entire immediately preceding assistant proposal verbatim here. The proposal must name the idea title, ID or all Discovery researchers. Omit for self-contained instructions. Never include unrelated or sensitive material.",
      }),
    ),
    attention: Schema.optionalKey(
      Schema.NullOr(DiscoveryAttention).annotate({
        description:
          "off pauses it, less runs it last, more puts two researchers on it at once, all_in four. null follows its area again.",
      }),
    ),
    level: Schema.optionalKey(
      DiscoveryLevel.annotate({
        description:
          "How much it matters if it works out: 1 a small observation, 3 publishable, 5 a major open problem, 7 famous far beyond its field, 8 one of the great open problems.",
      }),
    ),
  }),
  success: DiscoveryIdea,
})
  .annotate(Tool.Title, "Steer Discovery research")
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileDiscoveryOff);

const engine = Tool.make("t3_discovery_engine", {
  ...shared,
  description:
    "Only when the owner asks, configure this project's research or set on to start or pause it. Pausing lets current sessions finish. atOnce limits concurrent sessions and cannot go above atMost. researchers replaces the list of models and their machines. Use scout with a goal for continuous research. No changes are needed to continue routine work.",
  parameters: Schema.Struct({
    goal: DiscoverySetBoardInput.fields.goal,
    on: DiscoverySetBoardInput.fields.on,
    atOnce: DiscoverySetBoardInput.fields.atOnce,
    atMost: DiscoverySetBoardInput.fields.atMost,
    scout: DiscoverySetBoardInput.fields.scout,
    researchers: DiscoverySetBoardInput.fields.researchers,
    attention: DiscoverySetBoardInput.fields.attention.annotate({
      description: "Give every idea of an area more or less of the research.",
    }),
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

const update = Tool.make("t3_discovery_update", {
  ...shared,
  description:
    "Tell the owner how your research is going, the moment something really changes: a foothold, an obstacle that fell, a route that collapsed, a surprise. It shows live on their board, and big moments reach them wherever they are. Not for routine steps, and not instead of your report.",
  parameters: Schema.Struct({
    momentum: Momentum,
    say: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(240)).annotate({
      description:
        "What just happened, in one or two short plain sentences, as you would burst out with it to a friend. Name the thing itself. Let real excitement show, and never fake it.",
    }),
    outlook: Schema.optionalKey(Outlook),
    size: Schema.optionalKey(
      Size.annotate({
        description:
          "Only when the brief gives the question no level yet: how much it would matter to have the whole question answered, on the scale in the brief. Not how much this step matters.",
      }),
    ),
  }),
  success: Schema.Struct({
    momentum: DiscoveryMomentum,
    say: Schema.String,
    /** Absent when the board is on another machine, which weighs it there. */
    news: Schema.optionalKey(DiscoveryNews),
  }),
})
  .annotate(Tool.Title, "Share how the research is going")
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true })
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenOutsideDiscoverySessions);

export const DiscoveryToolkit = Toolkit.make(board, idea, engine, update);
