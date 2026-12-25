// What each kind of session hands in. An agent reads these descriptions as its instructions for the
// report, and a submission that does not fit is turned down while the agent can still correct it.
import {
  DiscoveryIdeaId,
  DiscoveryLevel,
  DiscoveryMomentum,
  DiscoveryNeedKind,
  type DiscoveryOutcome,
  type DiscoveryReport,
  type DiscoverySessionKind,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { jsonSchemaOf } from "../workflows/workflow.ts";

const text = (max: number, description: string) =>
  Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(max)).annotate({ description });

const Headline = text(
  200,
  "Where this stands now, in one sentence a smart friend outside the field understands. Name the thing itself and the fact or number that matters most. No file names, codes, session names or jargon.",
);

const Learned = text(
  4_000,
  "What this session found out, in plain words, three to eight sentences. Keep apart what is established, what is only believed, and what surprised you.",
);

export const Size = Schema.Struct({
  level: DiscoveryLevel,
  why: text(400, "Why that level and not the one above or below, in one plain sentence."),
}).annotate({ description: "How much it matters if it is right, on the scale in the brief." });

const Files = Schema.Array(Schema.String).annotate({
  description: "The files worth reading, the most important first, as paths from the project root.",
});

const NewIdea = Schema.Struct({
  title: text(120, "The question in a few plain words, as you would say it to a friend."),
  question: text(
    3_000,
    "What to find out, what is known so far and where that is published, and one or two ways in.",
  ),
  why: text(600, "What changes for someone if the answer is found."),
  area: text(60, "The field, in one or two words. Reuse an area from the board when one fits."),
  size: Schema.optionalKey(Size),
});

const Partial = Schema.Struct({
  statement: text(3_000, "The partial result, stated exactly."),
  size: Size,
}).annotate({
  description:
    "The best result so far that would be worth having even if the rest never works out.",
});

const Result = Schema.Struct({
  outcome: Schema.Literal("result"),
  statement: Schema.String,
  size: Size,
  weakest: text(1_000, "The step or number most likely to be wrong, and why you believe it."),
  newAnswer: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "Only after a repair: true when the main answer is now a different one, so that published work is searched again. Leave it out when the same answer was corrected, narrowed or shortened.",
    }),
  ),
});
/** Short, because a reader has to test every sentence of it. Older reports have longer ones. */
const ShortResult = Schema.Struct({
  ...Result.fields,
  statement: text(
    1_500,
    "The main answer first, in one or two sentences. Then only the numbers, conditions and comparisons that answer needs, exact enough to be judged without your notes. A reader tests every sentence, so everything else stays in the files.",
  ),
});

const OtherVerdicts = [
  Schema.Struct({
    outcome: Schema.Literal("progress"),
    next: text(1_500, "The move you would make next."),
    partial: Schema.optionalKey(Partial),
    resumeAt: Schema.optionalKey(
      Schema.String.annotate({
        description:
          "When a computation you left running will be done, as an ISO 8601 time. You are woken then.",
      }),
    ),
  }),
  Schema.Struct({
    outcome: Schema.Literal("nothing"),
    untried: text(1_500, "Approaches you can name but did not work through, and why not."),
    partial: Schema.optionalKey(Partial),
  }),
  Schema.Struct({
    outcome: Schema.Literal("dead"),
    cause: Schema.Literals(["disproved", "known", "too_small"]).annotate({
      description:
        "`disproved`: a test, a proof or a measurement shows it does not work. `known`: a source already has it. `too_small`: it works, and the measured gain is too small to matter.",
    }),
    evidence: text(2_000, "The test, proof, measurement or source that settles it."),
    reopen: text(600, "What would make it worth another try."),
  }),
  Schema.Struct({
    outcome: Schema.Literal("blocked"),
    who: Schema.Literals(["owner", "others"]),
    what: text(400, "What has to happen before anything more can be done, in one plain sentence."),
    until: Schema.optionalKey(
      Schema.String.annotate({
        description: "When to look again, as an ISO 8601 time. Expected for `others`.",
      }),
    ),
  }),
] as const;

export const Momentum = DiscoveryMomentum.annotate({
  description:
    "Where this leaves what the owner hopes to get out of the question, honestly: `setback` what you learned makes that less likely or worth less, such as a route that closed, a gain that turned out small, or others who already have it, `stuck` nothing is moving, `slight` inching forward, `steady` real progress, `major` a serious obstacle fell or a key piece is in place, `breakthrough` the thing that stood in the way is solved. Bad news you proved well is still a `setback`, and so is a clear no to the question, unless no is the answer they hope for. T3 weighs it by how much the question matters, so leave that out.",
});
export const Outlook = text(
  240,
  "How you feel about this direction now, in one frank first-person sentence: whether you believe it will work, and why.",
);

export const WorkReport = Schema.Struct({
  verdict: Schema.Union([Result, ...OtherVerdicts]),
  headline: Headline,
  momentum: Schema.optionalKey(Momentum),
  outlook: Schema.optionalKey(Outlook),
  learned: Learned,
  tried: Schema.Array(
    Schema.Struct({
      approach: text(400, "What was tried."),
      result: text(1_000, "What came of it, and exactly where it broke if it did."),
    }),
  ).annotate({
    description: "Every approach worked on in this session, including the ones that failed.",
  }),
  files: Files,
  needs: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        kind: DiscoveryNeedKind,
        what: text(400, "Exactly what is needed, so that a yes is enough to act on."),
        why: text(600, "What it would make possible."),
      }),
    ).annotate({
      description:
        "At most three things that the owner alone can give and that would change the answer: money, contact with someone outside, or access. This is the whole list for the question and takes the place of the one before. Leave it out when there is nothing, or for anything you can decide or work around.",
    }),
  ),
  ideas: Schema.optionalKey(
    Schema.Array(NewIdea).check(Schema.isMaxLength(3)).annotate({
      description: "New questions you came across that deserve research of their own.",
    }),
  ),
});
export type WorkReport = typeof WorkReport.Type;

const Points = Schema.Array(
  Schema.Struct({
    where: text(400, "The place in the text."),
    problem: text(2_000, "What is wrong or missing there, with the counterexample if any."),
  }),
);

const Answer = text(
  600,
  "The main answer the claim gives to the question, in one or two sentences of your own, with what it is better than. Side numbers, extra comparisons and advice are not part of it.",
);

export const CheckReport = Schema.Struct({
  answer: Schema.optionalKey(Answer),
  verdict: Schema.Union([
    Schema.Struct({
      outcome: Schema.Literal("holds"),
      weakest: text(1_000, "The part you are least sure of, although it passed."),
    }),
    Schema.Struct({
      outcome: Schema.Literals(["gaps", "wrong"]),
      objections: Points.check(Schema.isMinLength(1)).annotate({
        description: "Only what takes the main answer away or leaves it unproven.",
      }),
    }),
  ]),
  corrections: Schema.optionalKey(
    Points.annotate({
      description:
        "Everything else that is wrong, missing or overstated, and leaves the main answer standing. The author corrects it before the result is written up.",
    }),
  ),
  headline: Headline,
  learned: Learned,
  size: Size,
  files: Files,
});
export type CheckReport = typeof CheckReport.Type;

const Left = Size.annotate({
  description:
    "How much what is left of the claim matters beside the closest work, on the scale in the brief: only what it does that nobody else already does, not the question as a whole.",
});

export const PriorReport = Schema.Struct({
  verdict: Schema.Struct({ outcome: Schema.Literals(["new", "close", "known"]) }),
  headline: Headline,
  learned: Learned,
  closest: text(
    2_000,
    "The closest published work, with a link, and exactly how it differs or that it covers this.",
  ),
  sources: Schema.Array(Schema.String).annotate({ description: "Links, the closest first." }),
  left: Schema.optionalKey(Left),
});
export type PriorReport = typeof PriorReport.Type;

export const WriteReport = Schema.Struct({
  headline: Headline,
  summary: text(
    4_000,
    "What was found and why it matters, for the owner, who is smart and not in the field. Five to eight plain sentences.",
  ),
  size: Size,
  use: text(
    2_000,
    "The concrete next step outside this project: who wants it, where it goes, what it could earn, and where the draft of what to send is saved.",
  ),
  doubts: text(1_500, "What is still uncertain."),
  file: text(400, "The write-up, as a path from the project root."),
});
export type WriteReport = typeof WriteReport.Type;

export const ScoutReport = Schema.Struct({
  headline: Headline,
  ideas: Schema.Array(NewIdea).check(Schema.isMaxLength(8)),
});
export type ScoutReport = typeof ScoutReport.Type;

const SortReport = Schema.Struct({
  headline: Headline,
  ideas: Schema.Array(
    Schema.Struct({
      ...NewIdea.fields,
      existingId: Schema.optionalKey(
        DiscoveryIdeaId.annotate({
          description: "The original id if this is the same question as a carried idea.",
        }),
      ),
      decision: Schema.Literals(["resume", "set_aside", "known", "disproved", "too_small"]),
      reason: text(
        600,
        "Why resume or stop, with the specific evidence. Include the source thread or file when known.",
      ),
      reopen: Schema.optionalKey(text(400, "What new evidence would make this worth another try.")),
    }),
  ),
});

const schemas = {
  // Asked for from now on. Reports from before without them are still read.
  work: Schema.Struct({
    ...WorkReport.fields,
    verdict: Schema.Union([ShortResult, ...OtherVerdicts]),
    momentum: Momentum,
    outlook: Outlook,
  }),
  check: Schema.Struct({ ...CheckReport.fields, answer: Answer }),
  prior: Schema.Struct({ ...PriorReport.fields, left: Left }),
  write: WriteReport,
  scout: ScoutReport,
  sort: SortReport,
} as const;

export type ReportingKind = keyof typeof schemas;

export const isReportingKind = (kind: DiscoverySessionKind): kind is ReportingKind =>
  kind !== "linked";

export const reportSchemaOf = (kind: ReportingKind) => jsonSchemaOf(schemas[kind], true);

interface Reported {
  readonly kind: DiscoverySessionKind;
  readonly report?: unknown;
}

const reader =
  <A>(kinds: ReadonlyArray<DiscoverySessionKind>, decode: (report: unknown) => Option.Option<A>) =>
  (session: Reported | undefined): A | undefined =>
    session?.report === undefined || !kinds.includes(session.kind)
      ? undefined
      : Option.getOrUndefined(decode(session.report));

/** A thread linked by hand can carry a work report too, written down for it by an agent. */
export const workReportOf = reader(["work", "linked"], Schema.decodeUnknownOption(WorkReport));
export const checkReportOf = reader(["check"], Schema.decodeUnknownOption(CheckReport));
export const priorReportOf = reader(["prior"], Schema.decodeUnknownOption(PriorReport));
export const writeReportOf = reader(["write"], Schema.decodeUnknownOption(WriteReport));
export const sortReportOf = reader(["sort"], Schema.decodeUnknownOption(SortReport));
export const scoutReportOf = reader(["scout"], Schema.decodeUnknownOption(ScoutReport));

/** How a report reads on the page: its outcome and its headline. */
export const outcomeOf = (report: unknown) => {
  const { verdict, headline } = report as {
    readonly verdict?: { readonly outcome: DiscoveryOutcome };
    readonly headline: string;
  };
  return { outcome: verdict?.outcome ?? ("done" as const), headline };
};

const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const string = (value: unknown) =>
  typeof value === "string" && value.trim() !== "" ? value : undefined;

/** The parts of any report the owner reads, whatever its kind. */
export const reportForReader = (report: unknown): DiscoveryReport | undefined => {
  if (typeof report !== "object" || report === null) return undefined;
  const { verdict, ...rest } = report as Record<string, unknown>;
  const raw = { ...rest, ...(typeof verdict === "object" ? verdict : {}) } as Record<
    string,
    unknown
  >;
  const pairs = (value: unknown, approach: string, result: string) =>
    Array.isArray(value)
      ? value.flatMap((item: Record<string, unknown> | null) => {
          const left = string(item?.[approach]);
          const right = string(item?.[result]);
          return left === undefined || right === undefined
            ? []
            : [{ approach: left, result: right }];
        })
      : [];
  const tried = [
    ...pairs(raw["tried"], "approach", "result"),
    ...pairs(raw["objections"], "where", "problem"),
    ...pairs(raw["corrections"], "where", "problem"),
  ];
  const files = strings(raw["files"]);
  const sources = strings(raw["sources"]);
  const learned = string(raw["learned"]) ?? string(raw["summary"]);
  const statement = string(raw["statement"]);
  const weakest = string(raw["weakest"]) ?? string(raw["evidence"]) ?? string(raw["doubts"]);
  const next = string(raw["next"]) ?? string(raw["untried"]) ?? string(raw["closest"]);
  return {
    ...(learned === undefined ? {} : { learned }),
    ...(tried.length === 0 ? {} : { tried }),
    ...(statement === undefined ? {} : { statement }),
    ...(weakest === undefined ? {} : { weakest }),
    ...(next === undefined ? {} : { next }),
    ...(files.length === 0 ? {} : { files }),
    ...(sources.length === 0 ? {} : { sources }),
  };
};
