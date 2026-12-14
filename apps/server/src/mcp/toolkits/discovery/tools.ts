import {
  DiscoveryAssessment,
  DiscoveryCollection,
  DiscoveryTransfer,
  DiscoveryTransferResult,
  OrchestratorMcpEnvironmentTarget,
  ProjectId,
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
  DiscoveryUpdate,
  OrchestratorMcpFailure,
  OrchestratorMcpDelegatedTaskStatus,
  NodeId,
  EnvironmentId,
  ThreadId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as Coordinator from "../../../discovery/DiscoveryCoordinator.ts";
import * as DiscoveryExchange from "../../../discovery/DiscoveryExchange.ts";
import * as DiscoveryBoard from "../../../discovery/DiscoveryBoard.ts";
import * as PeerForwarding from "../../../peer/PeerForwarding.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

// Longer text is cut to fit the board, so a long note costs no failed call.
const Text = Schema.String.check(Schema.isMaxLength(2_000));

// `Schema.Number` also lists "NaN" and "Infinity" as strings, and an agent shown that choice sent
// every number as a string, which then failed.
const Amount = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0));

// One wording for both tools that write an idea, so an import is held to the same tile as live work.
const limits = DiscoveryBoard.DISCOVERY_TILE_LIMITS;
const IdeaName = Text.annotate({
  description: `What the idea is, in plain words the owner would use, ${limits.name} characters at most. No code names, ids or prefixes such as \`Hill climb:\`.`,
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
const assessmentFields = {
  assessment: Schema.optionalKey(
    DiscoveryAssessment.annotate({
      description:
        "Update only changed dimensions. Give a short summary and evidence source per field. Separate validity (including exposure and independent verification), measured magnitude, real-world applicability, commercial value and remaining potential. Unknowns stay empty. This never marks a check or a win.",
    }),
  ),
  clearAssessment: Schema.optionalKey(
    Schema.Array(
      Schema.Literals(["validity", "magnitude", "applicability", "commercial", "potential"]),
    ),
  ),
};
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
    "Only for an idea that fits none of its goal's `paths`; otherwise send `path` and `stage`. The whole way, replacing the list: what is finished, one `current` step, and every step still ahead as `upcoming`, up to the result meeting the goal's bar. The board adds the check by a different model and the goal's finish after them. The owner reads the upcoming steps as the work left.",
});
const IdeaPath = Text.annotate({
  description: "The name of the path this idea follows, from its goal's `paths`.",
});
const IdeaStage = Text.annotate({
  description:
    "The stage of that path the idea is at now, by name. The board marks the stages before it done and lists the ones after it as the work left. A result that passed its checks but is smaller than the goal's bar is at the path's `bar` stage.",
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
    "Read your Discovery goal before starting. Defaults to current ideas, recent results, questions and the last six endings. Use the last cursor as since for changes only. If delta is false replace your snapshot. Removed keys leave the view. Use ideaId for one complete idea and its questions, detail full for all options, paths, attempts and older endings, detail guide for instructions. Read the full question before acting on hasLaterChoice. With brief, set the owner's goal, rules and paths or join by goalId. The deputy keeps plan current. Record results via t3_discovery_idea.",
  parameters: Schema.Struct({
    since: Schema.optionalKey(Schema.String),
    ideaId: Schema.optionalKey(DiscoveryIdeaId),
    detail: Schema.optionalKey(Schema.Literals(["full", "guide"])),
    plan: Schema.optionalKey(
      Schema.Struct({
        standing: Text.annotate({
          description: `Where the goal stands now, in one or two plain sentences, ${DiscoveryBoard.DISCOVERY_PLAN_LIMITS.standing} characters at most.`,
        }),
        next: Schema.Array(
          Schema.Struct({
            text: Text.annotate({
              description: `One move, starting with a verb, ${DiscoveryBoard.DISCOVERY_PLAN_LIMITS.next} characters at most.`,
            }),
            ideaId: Schema.optionalKey(DiscoveryIdeaId),
          }),
        ).annotate({
          description:
            "What you would do next, most important first, 5 at most, each naming the idea it is about.",
        }),
      }).annotate({
        description:
          "The plan of the goal this thread is on (or of `brief.goalId`), replacing the last one. The owner reads `standing` at the head of the goal and each move on the tile of the idea it names.",
      }),
    ),
    brief: Schema.optionalKey(
      Schema.Struct({
        goalId: Schema.optionalKey(DiscoveryGoalId),
        name: Schema.optionalKey(
          Text.annotate({ description: "Two or three words the owner would call it." }),
        ),
        goal: Schema.optionalKey(Text),
        bar: Schema.optionalKey(Text),
        edge: Schema.optionalKey(Text),
        finish: Schema.optionalKey(
          Text.annotate({
            description: `What reaching the end of this goal is called, in two or three words, e.g. \`Problem solved\` or \`Patent filed\` (${limits.stepName} characters at most). The owner sees it as the last mark on every idea, after the path's stages.`,
          }),
        ),
        rules: Schema.optionalKey(Schema.Array(Text)),
        paths: Schema.optionalKey(
          Schema.Array(
            Schema.Struct({
              name: Text.annotate({
                description: "The kind of idea, one or two words, e.g. `proof` or `patent`.",
              }),
              steps: Schema.Array(Text).annotate({
                description: `The stages that show a claim is true, in order from the first look, 2 or 3 plain words each (${limits.stepName} characters at most). Leave out the check by a different model and the finish: the board adds both after the bar. A decision by the owner is not a stage: an idea waiting on one stays at the stage it is in.`,
              }),
              bar: Schema.optionalKey(
                Text.annotate({
                  description: `The stage after \`steps\`: the result is big enough for the goal's bar. Name it for the bar, e.g. \`Beat 285.50\` (${limits.stepName} characters at most). An idea that passed every step with a small result is here, not near the end.`,
                }),
              ),
            }),
          ).annotate({
            description:
              "One path per kind of idea this goal produces, replacing the goal's paths. Take them from the owner's own pipeline where the rules describe one. Ideas already on a path keep their stage and show its new stages.",
          }),
        ),
        lead: Schema.optionalKey(Schema.Boolean),
      }),
    ),
  }),
  success: Schema.Struct({
    role: Schema.Literals(["lead", "deputy", "member", "worker"]),
    cursor: Schema.optionalKey(Schema.String),
    delta: Schema.Boolean,
    removed: Schema.Array(Schema.String),
    guide: Schema.optionalKey(Schema.String),
    updates: Schema.Array(DiscoveryUpdate),
    notes: Schema.Array(Schema.String),
    goals: Schema.Array(Schema.Struct({ ...DiscoveryGoal.fields, yours: Schema.Boolean })),
    ideas: Schema.Array(
      Schema.Union([
        DiscoveryIdea,
        Schema.Struct({
          id: DiscoveryIdeaId,
          name: Schema.String,
          status: DiscoveryStatus,
          updatedAt: DiscoveryIdea.fields.updatedAt,
          goalId: DiscoveryIdea.fields.goalId,
          headline: DiscoveryIdea.fields.headline,
          detail: DiscoveryIdea.fields.detail,
          checkedByOther: Schema.optionalKey(Schema.Boolean),
        }),
      ]),
    ),
    ended: Schema.Array(
      Schema.Struct({
        id: DiscoveryIdeaId,
        name: Schema.String,
        how: DiscoveryEndingHow,
        reason: Schema.String,
        reopenWhen: Schema.optionalKey(Schema.String),
      }),
    ),
    decisions: Schema.Array(
      Schema.Union([
        DiscoveryDecision,
        Schema.Struct({
          id: Schema.String,
          question: Schema.String,
          askedAt: DiscoveryDecision.fields.askedAt,
          ideaId: DiscoveryDecision.fields.ideaId,
          heldStop: DiscoveryDecision.fields.heldStop,
          hasLaterChoice: Schema.optionalKey(Schema.Boolean),
        }),
      ]),
    ),
    answers: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        question: Schema.String,
        answer: Schema.String,
        closedBy: Schema.optionalKey(ThreadId),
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
    'Record work on one Discovery idea each time something happens: a new idea, a finished stage, a moved score, an attempt. `ideaId` is a short slug every thread reuses for the same idea. `path` and `stage` say where the idea is on the path its goal lists. `attempt` is one try at a named `way`; set `closes` only when a test you ran or a source you can cite ended that way, never an argument. `ways` names approaches nobody tried yet. `check: true` says you independently checked the current result; a win needs one from a different model than the attempts. `end` asks to end the idea: `killed` needs `evidence: "test"`, `ruled_out` needs `"source"`, anything else is a request to shelve, and that goes to the owner while a way is open or untried. Read `notes` in the result: they say what the board did instead of what you asked.',
  parameters: Schema.Struct({
    ideaId: DiscoveryIdeaId,
    resolves: Schema.optionalKey(
      Schema.Struct({
        ids: Schema.Array(Text).check(Schema.isMinLength(1)),
        outcome: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
      }).annotate({
        description:
          "With a report that settles requests on this idea, include their exact decision or errand ids and the actual outcome. The report and closures save together. Never infer approval from activity. Excludes workers, evidence-only writes and held stops.",
      }),
    ),
    goalId: Schema.optionalKey(
      DiscoveryGoalId.annotate({
        description: "Only to file the idea under a goal other than this thread's own.",
      }),
    ),
    name: Schema.optionalKey(IdeaName),
    about: Schema.optionalKey(IdeaAbout),
    ...assessmentFields,
    evidenceOutcome: Schema.optionalKey(
      Schema.Literals(["failed_check", "target"]).annotate({
        description:
          "With evidenceOnly, use failed_check for a failed or excluded measurement with a sourced validity change. Use target for a reproduced score reaching the threshold with a sourced magnitude change. This never certifies a win.",
      }),
    ),
    evidenceOnly: Schema.optionalKey(
      Schema.Boolean.annotate({
        description:
          "Synchronize a sourced assessment to an existing idea in your goal. Keeps ownership, status, checks and any ending unchanged. Omit other edits.",
      }),
    ),
    status: Schema.optionalKey(DiscoveryStatus),
    headline: Schema.optionalKey(IdeaHeadline),
    finding: Schema.optionalKey(
      Text.annotate({
        description:
          "With an attempt or independent check only. State the new result, evidence and limits in one sentence (200 characters), even if work is now waiting. Omit launches, plans, retries and unchanged results.",
      }),
    ),
    breakthrough: Schema.optionalKey(
      Schema.Boolean.annotate({
        description:
          "True only with a finding that removes a major obstacle. Name that obstacle and what is now possible in finding. For an incremental improvement use closer. For the whole target use barMet. A win requires a check by a different model.",
      }),
    ),
    detail: Schema.optionalKey(IdeaDetail),
    path: Schema.optionalKey(IdeaPath),
    stage: Schema.optionalKey(IdeaStage),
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
    check: Schema.optionalKey(
      Schema.Boolean.annotate({
        description:
          'The checker records this itself. Include status "win" only if an independent check confirms the full goal. If the check disproves the result use "blocked" and describe the failure.',
      }),
    ),
    barMet: Schema.optionalKey(
      Schema.Boolean.annotate({
        description:
          "True once the idea's measure reaches its goal's bar: every stage shows done and the check by a different model is next. Send `stage` again to take it back.",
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
  .annotate(Tool.Title, "Discovery idea")
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileDiscoveryOff);

const DiscoveryAskTool = Tool.make("t3_discovery_ask", {
  ...shared,
  description:
    "Put something in front of the owner on the Discovery board, or record a choice made for them. `decision`: a question only the owner can settle, such as a change of goal, anything sent in their name, or a big jump in spend; `text` is the question in one sentence, with 2 to 4 `options` that become buttons (a few words each), the one you recommend first, `optionNotes` (what each option leads to), `why` (why you recommend the first) and `ifNothing`, what you do meanwhile. The owner answers from the board without opening your thread and has not read it, so the question must explain itself in plain words, with no code names: what happened goes in `note`. If the owner asks about the question from the board, your reply in the thread is shown to them under it. Keep working: the answer arrives as a message. `errand`: something only the owner can do, such as fetch a paywalled file. `decided`: record an actual choice or superseded request with the reason in `note`. Link settled questions and errands in `answers`. Decide everything else yourself.",
  parameters: Schema.Struct({
    kind: Schema.Literals(["decision", "errand", "decided"]),
    text: Text.annotate({
      description: `One sentence, ${DiscoveryBoard.DISCOVERY_ASK_LIMITS.text} characters at most. Longer is refused.`,
    }),
    note: Schema.optionalKey(Text),
    options: Schema.optionalKey(
      Schema.Array(Text).annotate({
        description: `Button labels, ${DiscoveryBoard.DISCOVERY_ASK_LIMITS.option} characters at most each. Longer is refused. The first is shown as your recommendation, so do not write "recommended" in it.`,
      }),
    ),
    optionNotes: Schema.optionalKey(
      Schema.Array(Text).annotate({
        description: `Required for a \`decision\`. One line for each option, in the same order, ${DiscoveryBoard.DISCOVERY_ASK_LIMITS.optionNote} characters at most each: what happens next if the owner picks it, what it costs in time and money, and what is given up. Shown beside the button.`,
      }),
    ),
    why: Schema.optionalKey(
      Text.annotate({
        description: `Required for a \`decision\`. Why you recommend the first option over the others, in one or two plain sentences, ${DiscoveryBoard.DISCOVERY_ASK_LIMITS.why} characters at most.`,
      }),
    ),
    ifNothing: Schema.optionalKey(Text),
    ideaId: Schema.optionalKey(DiscoveryIdeaId),
    replaces: Schema.optionalKey(
      Text.annotate({
        description:
          "Only with decision. To rephrase an open question on this idea, supply its id. A different question stays separate.",
      }),
    ),
    answers: Schema.optionalKey(
      Schema.Union([Text, Schema.Array(Text)]).annotate({
        description:
          "Only with decided. Supply the exact id or ids of open decisions or errands settled together on one idea. Record the outcome in text. Use [] for a separate choice. Leave held stops and uncertain requests open.",
      }),
    ),
  }),
  success: Schema.Struct({ id: Schema.String }),
})
  .annotate(Tool.Title, "Discovery board item")
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileDiscoveryOff);

const DiscoveryTellTool = Tool.make("t3_discovery_tell", {
  ...shared,
  description:
    "The lead sends direction to its deputy, starting it when needed. Workers report to the deputy. To interrupt the lead specify reason only for a consequential decision, finding, decisive setback or strategy change and include evidence and your recommendation. Routine work, progress reports, receipts and resource checks stay with the deputy. Ask the owner via t3_discovery_ask.",
  parameters: Schema.Struct({
    reason: Schema.optionalKey(Schema.Literals(["decision", "finding", "setback", "strategy"])),
    text: Schema.String.check(Schema.isMaxLength(8_000)).annotate({
      description: "The message, in full. 8,000 characters at most.",
    }),
  }),
  success: Schema.Union([
    Schema.Struct({ sentTo: Schema.Literals(["lead", "deputy"]), threadId: ThreadId }),
    Schema.Struct({ sentTo: Schema.Literal("nobody"), note: Schema.String }),
  ]),
})
  .annotate(Tool.Title, "Discovery message")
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
    ...assessmentFields,
    status: Schema.optionalKey(DiscoveryStatus),
    headline: Schema.optionalKey(IdeaHeadline),
    detail: Schema.optionalKey(IdeaDetail),
    path: Schema.optionalKey(IdeaPath),
    stage: Schema.optionalKey(IdeaStage),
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

const DispatchTool = Tool.make("t3_discovery_dispatch", {
  ...shared,
  dependencies: [
    ...shared.dependencies,
    OrchestratorMcpService.OrchestratorMcpService,
    Coordinator.DiscoveryCoordinator,
    DiscoveryExchange.DiscoveryExchange,
    PeerForwarding.PeerForwarding,
  ],
  description:
    "Deputy only. For a paired project use managed true, jobs empty and only the notified task ids in completed. The coordinator runs one approved event and returns a short report. For a registered collection-only return, omit managed, leave jobs empty and specify collection with one notified legacy completion or a simulator run and boot with no completions. Otherwise supply fresh scoped jobs with explicit models, reuse request ids after transport loss, or collect notified completions separately with jobs empty. For an independent check on this host, use verifier with one idea id, a different model and only the frozen test. Collection records a supported or refuted result, never a win. Do not poll.",
  parameters: Schema.Struct({
    ...Coordinator.Batch.fields,
    managed: Schema.optionalKey(Schema.Boolean),
    collection: Schema.optionalKey(DiscoveryCollection),
  }),
  success: Schema.Struct({
    report: Schema.optionalKey(Coordinator.Report),
    collection: Schema.optionalKey(
      Schema.Literals(["imported", "already_imported", "comparison_required"]),
    ),
    receipts: Schema.Array(
      Schema.Struct({
        clientRequestId: Schema.String,
        taskId: Schema.optionalKey(NodeId),
        threadId: Schema.optionalKey(ThreadId),
        environmentId: Schema.optionalKey(EnvironmentId),
        status: Schema.optionalKey(OrchestratorMcpDelegatedTaskStatus),
        model: Schema.optionalKey(Schema.String),
        executedModel: Schema.optionalKey(Schema.String),
        attestation: Schema.optionalKey(Schema.Literals(["clean", "exposed", "missing"])),
        verification: Schema.optionalKey(Coordinator.Verification),
        held: Schema.optionalKey(Schema.Boolean),
        error: Schema.optionalKey(Schema.String),
      }),
    ),
  }),
})
  .annotate(Tool.Title, "Dispatch Discovery work")
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileDiscoveryOff);

const ExchangeTool = Tool.make("t3_discovery_exchange", {
  ...shared,
  dependencies: [...shared.dependencies, DiscoveryExchange.DiscoveryExchange],
  description:
    "Move one approved research packet using the paired linked host's transfer adapter. Use only through the project dispatcher. Never change project scripts to transport files.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    projectId: ProjectId,
    transfer: DiscoveryTransfer,
  }),
  success: DiscoveryTransferResult,
})
  .annotate(Tool.Title, "Transfer Discovery work")
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.discoveryOrLinked);

export const DiscoveryToolkit = Toolkit.make(
  DiscoveryBoardTool,
  DiscoveryIdeaTool,
  DiscoveryAskTool,
  DiscoveryTellTool,
  DiscoveryComputeTool,
  DiscoveryImportTool,
  DispatchTool,
  ExchangeTool,
);
