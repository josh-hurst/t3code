import {
  DiscoveryBrief,
  DiscoveryCompute,
  DiscoveryDecision,
  DiscoveryEndingHow,
  DiscoveryErrand,
  DiscoveryIdea,
  DiscoveryIdeaId,
  DiscoveryStatus,
  DiscoveryStepState,
  DiscoveryWaySource,
  OrchestratorMcpFailure,
  ThreadId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as DiscoveryBoard from "../../../discovery/DiscoveryBoard.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

// Longer text is cut to fit the board, so a long note costs no failed call.
const Text = Schema.String.check(Schema.isMaxLength(2_000));

// `Schema.Number` also lists "NaN" and "Infinity" as strings, and an agent shown that choice sent
// every number as a string, which then failed.
const Amount = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    DiscoveryBoard.DiscoveryBoard,
  ],
};

const DiscoveryBoardTool = Tool.make("t3_discovery_board", {
  ...shared,
  description:
    "This thread's project is in Discovery mode: research here is recorded on its Discovery board, which the owner reads instead of your messages. Read the board before you start work, start or drop an idea, or repeat a way; it returns the goal and rules, every idea being worked on with the ways tried, what ended and why, the owner's answers, and `guide`, which says how the board is kept. Record the work itself with `t3_discovery_idea`: work that is not on the board does not exist for the owner. With `brief`, set the goal, bar, edge and standing rules from the owner's own words; `lead: true` makes this thread the one the owner's notes from the board go to.",
  parameters: Schema.Struct({
    brief: Schema.optionalKey(
      Schema.Struct({
        goal: Schema.optionalKey(Text),
        bar: Schema.optionalKey(Text),
        edge: Schema.optionalKey(Text),
        rules: Schema.optionalKey(Schema.Array(Text)),
        lead: Schema.optionalKey(Schema.Boolean),
      }),
    ),
  }),
  success: Schema.Struct({
    guide: Schema.String,
    brief: Schema.NullOr(DiscoveryBrief),
    leadThreadId: Schema.NullOr(ThreadId),
    ideas: Schema.Array(DiscoveryIdea),
    ended: Schema.Array(
      Schema.Struct({
        id: DiscoveryIdeaId,
        name: Schema.String,
        how: DiscoveryEndingHow,
        reason: Schema.String,
        reopenWhen: Schema.optionalKey(Schema.String),
      }),
    ),
    decisions: Schema.Array(DiscoveryDecision),
    answers: Schema.Array(
      Schema.Struct({
        question: Schema.String,
        answer: Schema.String,
        note: Schema.optionalKey(Schema.String),
        ideaId: Schema.optionalKey(DiscoveryIdeaId),
      }),
    ),
    errands: Schema.Array(DiscoveryErrand),
    compute: Schema.Array(DiscoveryCompute),
  }),
})
  .annotate(Tool.Title, "Discovery board")
  .annotate(Tool.Destructive, false)
  // Claude Code shows a deferred tool by name only, and nothing else tells an agent in a
  // Discovery project that the board exists. Listed only in those projects.
  .annotate(Tool.Meta, { "anthropic/alwaysLoad": true })
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileDiscoveryOff);

const DiscoveryIdeaTool = Tool.make("t3_discovery_idea", {
  ...shared,
  description:
    'Record work on one Discovery idea each time something happens: a new idea, a finished step, a moved score, an attempt. `ideaId` is a short slug every thread reuses for the same idea. `attempt` is one try at a named `way`; set `closes` only when a test you ran or a source you can cite ended that way, never an argument. `ways` names approaches nobody tried yet. `check: true` says you independently checked the current result; a win needs one from a different model than the attempts. `end` asks to end the idea: `killed` needs `evidence: "test"`, `ruled_out` needs `"source"`, anything else is a request to shelve, and that goes to the owner while a way is open or untried. Read `notes` in the result: they say what the board did instead of what you asked.',
  parameters: Schema.Struct({
    ideaId: DiscoveryIdeaId,
    name: Schema.optionalKey(Text),
    status: Schema.optionalKey(DiscoveryStatus),
    headline: Schema.optionalKey(
      Text.annotate({
        description: "The current step's measure in a few words, e.g. `0.912 of 0.95`.",
      }),
    ),
    detail: Schema.optionalKey(Text),
    steps: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          name: Text,
          state: DiscoveryStepState,
          note: Schema.optionalKey(Text),
        }),
      ).annotate({ description: "The whole path, done and upcoming. Replaces the list." }),
    ),
    payoff: Schema.optionalKey(
      Schema.Struct({
        grade: Text,
        gradedBy: Schema.optionalKey(Text),
        disputed: Schema.optionalKey(Schema.Boolean),
      }),
    ),
    ways: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({
          name: Text,
          note: Schema.optionalKey(Text),
          source: Schema.optionalKey(DiscoveryWaySource),
        }),
      ),
    ),
    attempt: Schema.optionalKey(
      Schema.Struct({
        way: Text,
        closes: Schema.optionalKey(Schema.Literals(["test", "source"])),
        note: Schema.optionalKey(Text),
      }),
    ),
    check: Schema.optionalKey(Schema.Boolean),
    end: Schema.optionalKey(
      Schema.Struct({
        how: Schema.Literals(["won", "killed", "ruled_out", "shelved"]),
        evidence: Schema.optionalKey(Schema.Literals(["test", "source", "argument"])),
        reason: Text,
        reopenWhen: Schema.optionalKey(Text),
        leftBehind: Schema.optionalKey(Text),
      }),
    ),
  }),
  success: Schema.Struct({ idea: DiscoveryIdea, notes: Schema.Array(Schema.String) }),
})
  .annotate(Tool.Title, "Discovery idea")
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileDiscoveryOff);

const DiscoveryAskTool = Tool.make("t3_discovery_ask", {
  ...shared,
  description:
    "Put something in front of the owner on the Discovery board, or record a choice made for them. `decision`: a question only the owner can settle, such as a change of goal, anything sent in their name, or a big jump in spend; `text` is the question, with 2 to 4 short `options`, the one you recommend first, and `ifNothing`, what you do meanwhile. Keep working: the answer arrives as a message. `errand`: something only the owner can do, such as fetch a paywalled file. `decided`: a choice you made in their place, with the reason in `note`. Decide everything else yourself.",
  parameters: Schema.Struct({
    kind: Schema.Literals(["decision", "errand", "decided"]),
    text: Text,
    note: Schema.optionalKey(Text),
    options: Schema.optionalKey(Schema.Array(Text)),
    ifNothing: Schema.optionalKey(Text),
    ideaId: Schema.optionalKey(DiscoveryIdeaId),
  }),
  success: Schema.Struct({ id: Schema.String }),
})
  .annotate(Tool.Title, "Discovery board item")
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileDiscoveryOff);

const DiscoveryComputeTool = Tool.make("t3_discovery_compute", {
  ...shared,
  description:
    "Record cloud machines you rent for Discovery work, so the owner sees what is running and what it costs. Call it when you launch them, with `name` (what they are for), `where` (provider, region, type and count), `costPerHour` in US dollars for all of them, `shutsDownInMinutes` from the shutdown timer you set at launch, and `machineIds` (the provider's instance ids). It returns `id`: pass it back as `computeId` to change the record, and with `stopped: true` as soon as the machines are terminated. Not for work on this computer.",
  parameters: Schema.Struct({
    computeId: Schema.optionalKey(Schema.String),
    name: Schema.optionalKey(Text),
    where: Schema.optionalKey(Text),
    ideaId: Schema.optionalKey(DiscoveryIdeaId),
    costPerHour: Schema.optionalKey(Amount),
    shutsDownInMinutes: Schema.optionalKey(Amount),
    machineIds: Schema.optionalKey(Schema.Array(Text)),
    stopped: Schema.optionalKey(Schema.Boolean),
  }),
  success: DiscoveryCompute,
})
  .annotate(Tool.Title, "Discovery cloud machines")
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileDiscoveryOff);

export const DiscoveryToolkit = Toolkit.make(
  DiscoveryBoardTool,
  DiscoveryIdeaTool,
  DiscoveryAskTool,
  DiscoveryComputeTool,
);
