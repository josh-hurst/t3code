import {
  DiscoveryCompute,
  DiscoveryDecision,
  DiscoveryEndingHow,
  DiscoveryErrand,
  DiscoveryGoal,
  DiscoveryGoalId,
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

// One wording for both tools that write an idea, so an import is held to the same tile as live work.
const limits = DiscoveryBoard.DISCOVERY_TILE_LIMITS;
const IdeaName = Text.annotate({
  description: `The subject in a few words, ${limits.name} characters at most.`,
});
const IdeaAbout = Text.annotate({
  description:
    "What the idea claims and how it got here, in a few sentences, 800 characters at most. Shown when the owner opens the idea, not on its tile.",
});
const IdeaHeadline = Text.annotate({
  description: `The current step's measure, ${limits.headline} characters at most, e.g. \`0.912 of 0.95\`.`,
});
const IdeaDetail = Text.annotate({
  description: `One sentence on what is happening now, ${limits.detail} characters at most. Background goes in \`about\`.`,
});
const IdeaSteps = Schema.Array(
  Schema.Struct({
    name: Text.annotate({
      description: `One action in 2 to 5 words, ${limits.stepName} characters at most.`,
    }),
    state: DiscoveryStepState,
    note: Schema.optionalKey(
      Text.annotate({
        description: `The step's result in a few words, ${limits.stepNote} characters at most, e.g. \`PASS\`.`,
      }),
    ),
  }),
).annotate({
  description:
    "The whole path from the first step to done, replacing the list: what is finished, one `current` step, and every step still ahead as `upcoming`, through the check by a different model and what is done with the result. The owner reads the upcoming steps as the work left.",
});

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
    "This thread's project is in Discovery mode: research here is recorded on its Discovery board, which the owner reads instead of your messages. Read the board before you start work, start or drop an idea, or repeat a way; it returns the board's goals with their rules (`yours: true` marks the goal this thread works on), every idea being worked on with the ways tried, what ended and why, the owner's answers, and `guide`, which says how the board is kept. Record the work itself with `t3_discovery_idea`: work that is not on the board does not exist for the owner. A board holds one goal per line of research. With `brief`, set your goal's `name`, `goal`, bar, edge and standing rules from the owner's own words; when this thread has no goal yet, that starts a new one, and `goalId` joins or changes a listed goal instead. `lead: true` makes this thread the one the owner's notes about that goal go to.",
  parameters: Schema.Struct({
    brief: Schema.optionalKey(
      Schema.Struct({
        goalId: Schema.optionalKey(DiscoveryGoalId),
        name: Schema.optionalKey(
          Text.annotate({ description: "Two or three words the owner would call it." }),
        ),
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
    goals: Schema.Array(Schema.Struct({ ...DiscoveryGoal.fields, yours: Schema.Boolean })),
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
    goalId: Schema.optionalKey(
      DiscoveryGoalId.annotate({
        description: "Only to file the idea under a goal other than this thread's own.",
      }),
    ),
    name: Schema.optionalKey(IdeaName),
    about: Schema.optionalKey(IdeaAbout),
    status: Schema.optionalKey(DiscoveryStatus),
    headline: Schema.optionalKey(IdeaHeadline),
    detail: Schema.optionalKey(IdeaDetail),
    steps: Schema.optionalKey(IdeaSteps),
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
    "Put something in front of the owner on the Discovery board, or record a choice made for them. `decision`: a question only the owner can settle, such as a change of goal, anything sent in their name, or a big jump in spend; `text` is the question in one sentence, with 2 to 4 `options` that become buttons (a few words each), the one you recommend first, and `ifNothing`, what you do meanwhile. The owner answers from the board without opening your thread, so the question must stand on its own; background goes in `note`. Keep working: the answer arrives as a message. `errand`: something only the owner can do, such as fetch a paywalled file. `decided`: a choice you made in their place, with the reason in `note`. Decide everything else yourself.",
  parameters: Schema.Struct({
    kind: Schema.Literals(["decision", "errand", "decided"]),
    text: Text.annotate({
      description: `One sentence, ${DiscoveryBoard.DISCOVERY_ASK_LIMITS.text} characters at most. Longer is refused.`,
    }),
    note: Schema.optionalKey(Text),
    options: Schema.optionalKey(
      Schema.Array(Text).annotate({
        description: `Button labels, ${DiscoveryBoard.DISCOVERY_ASK_LIMITS.option} characters at most each. Longer is refused.`,
      }),
    ),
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

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const DiscoveryImportTool = Tool.make("t3_discovery_import", {
  ...shared,
  description:
    'Put one idea from old threads on the Discovery board, when the owner asks you to import threads. Read each named thread from its start with `t3_thread_read` (`afterPosition: -1`, then `nextPosition`) and its sub-threads, which `t3_thread_list` with `includeSubagents: true` shows as the threads whose `parentThreadId` is that thread. One idea is a whole line of research, not one message or one sub-thread; call this once per idea, as soon as you have read enough to record it. `ways` lists every approach with the number of `attempts` it really got (0 for one only named) and `closedBy` only where a test that was run or a cited source ended it. `threads` lists each old thread that worked on the idea with the attempts made in it, and `checked: true` where that thread independently verified the result. `end` says how it stopped, under the rules of `t3_discovery_idea`: `killed` needs `evidence: "test"`, `ruled_out` needs `"source"`, anything else is shelved. Leave `end` out for work still going. The same `ideaId` again replaces the imported record. Read `notes` in the result.',
  parameters: Schema.Struct({
    ideaId: DiscoveryIdeaId,
    goalId: Schema.optionalKey(
      DiscoveryGoalId.annotate({ description: "The listed goal this idea worked toward." }),
    ),
    name: IdeaName,
    about: Schema.optionalKey(IdeaAbout),
    status: Schema.optionalKey(DiscoveryStatus),
    headline: Schema.optionalKey(IdeaHeadline),
    detail: Schema.optionalKey(IdeaDetail),
    steps: Schema.optionalKey(IdeaSteps),
    payoff: Schema.optionalKey(
      Schema.Struct({
        grade: Text,
        gradedBy: Schema.optionalKey(Text),
        disputed: Schema.optionalKey(Schema.Boolean),
      }),
    ),
    ways: Schema.Array(
      Schema.Struct({
        name: Text,
        attempts: Count,
        closedBy: Schema.optionalKey(Schema.Literals(["test", "source"])),
        note: Schema.optionalKey(Text),
        source: Schema.optionalKey(DiscoveryWaySource),
      }),
    ),
    threads: Schema.Array(
      Schema.Struct({
        threadId: ThreadId,
        attempts: Schema.optionalKey(Count),
        checked: Schema.optionalKey(Schema.Boolean),
      }),
    ),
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
  .annotate(Tool.Title, "Discovery import")
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileDiscoveryOff);

export const DiscoveryToolkit = Toolkit.make(
  DiscoveryBoardTool,
  DiscoveryIdeaTool,
  DiscoveryAskTool,
  DiscoveryComputeTool,
  DiscoveryImportTool,
);
