import type { DiscoveryIdea, DiscoveryPayoff, DiscoveryStatus } from "@t3tools/contracts";
import { part, plural, T, useGT, useMessages, Var } from "gt-react";
import { CheckIcon, FlagIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import {
  DISCOVERY_STATUS_LABEL,
  DISCOVERY_STATUS_STYLE,
  discoveryStages,
  type DiscoveryStage,
} from "./discoveryBoard.logic";

export function DiscoveryStatusPill({ status }: { readonly status: DiscoveryStatus }) {
  const m = useMessages();
  const style = DISCOVERY_STATUS_STYLE[status];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full py-0.5 pr-2.5 pl-2 text-xs font-semibold whitespace-nowrap",
        style.pill,
      )}
    >
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", style.dot)} />
      {m(DISCOVERY_STATUS_LABEL[status])}
    </span>
  );
}

export function DiscoveryPayoffLine({ payoff }: { readonly payoff: DiscoveryPayoff | undefined }) {
  if (payoff === undefined) {
    return <T>Payoff not graded yet</T>;
  }
  return payoff.disputed === true ? (
    <T>
      Payoff{" "}
      <b className="font-semibold text-foreground">
        <Var>{payoff.grade}</Var>
      </b>{" "}
      · <span className="text-warning-foreground">grade disputed</span>
    </T>
  ) : payoff.gradedBy === undefined ? (
    <T>
      Payoff{" "}
      <b className="font-semibold text-foreground">
        <Var>{payoff.grade}</Var>
      </b>
    </T>
  ) : (
    <T>
      Payoff{" "}
      <b className="font-semibold text-foreground">
        <Var>{payoff.grade}</Var>
      </b>{" "}
      · graded by <Var>{payoff.gradedBy}</Var>
    </T>
  );
}

/** What a stage is called: a step's own name, or the board's name for the marks it adds. */
function StageName({
  stage,
  finish,
}: {
  readonly stage: DiscoveryStage;
  readonly finish: string | undefined;
}): ReactNode {
  return stage.kind === "step" ? (
    stage.name
  ) : stage.kind === "unlisted" ? (
    <T>Later steps not listed</T>
  ) : stage.kind === "check" ? (
    stage.done ? (
      <T>Checked by another model</T>
    ) : stage.here ? (
      <T>Awaiting verification</T>
    ) : (
      <T>Independent check</T>
    )
  ) : stage.here ? (
    <T>Awaiting final verdict</T>
  ) : (
    (finish ?? <T context="the last mark on a list of steps: the goal was met">Goal reached</T>)
  );
}

const STEP_ROW = "grid grid-cols-[0.875rem_minmax(0,1fr)] gap-1.5";

/**
 * Every stage of an idea from the first to its goal's finish, one a line, with the one being
 * worked on opened up to say where it stands. For the idea's own page.
 */
export function DiscoverySteps({
  idea,
  finish,
}: {
  readonly idea: DiscoveryIdea;
  /** What reaching the idea's goal is called. */
  readonly finish: string | undefined;
}) {
  const style = DISCOVERY_STATUS_STYLE[idea.status];
  const stages = discoveryStages(idea);
  return (
    <ol className="m-0 flex list-none flex-col p-0 text-xs text-muted-foreground">
      {stages.map((stage, index) => {
        // Steps come first in the stages, so a step's index is its own.
        const note = stage.kind === "step" && stage.done ? idea.steps[index]?.note : undefined;
        return stage.here ? (
          <li
            // oxlint-disable-next-line react/no-array-index-key -- stages have no id and never reorder
            key={index}
            aria-current="step"
            className={cn(
              STEP_ROW,
              "-mx-2 my-1 rounded-md px-2 py-1.5 text-foreground",
              style.tint,
            )}
          >
            <span className="flex h-4.5 items-center justify-center">
              <span aria-hidden="true" className={cn("size-2 rounded-full", style.mark)} />
            </span>
            <span className="min-w-0">
              <span className="block font-semibold">
                <StageName stage={stage} finish={finish} />
              </span>
              {stage.kind === "step" &&
              idea.steps[index]?.note &&
              idea.steps[index]?.note !== idea.headline ? (
                <span className="mt-px block">{idea.steps[index]?.note}</span>
              ) : null}
            </span>
          </li>
        ) : (
          <li
            // oxlint-disable-next-line react/no-array-index-key -- stages have no id and never reorder
            key={index}
            className={cn(
              STEP_ROW,
              "py-px",
              !stage.done && "opacity-70",
              stage.kind === "unlisted" && "italic",
              stage.done && stage.kind === "finish" && "font-semibold text-success-foreground",
            )}
          >
            <span className="flex h-4.5 items-center justify-center">
              {stage.kind === "finish" ? (
                <FlagIcon aria-hidden="true" className="size-3" />
              ) : stage.done ? (
                <CheckIcon aria-hidden="true" className="size-3" />
              ) : (
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-2 rounded-full border border-muted-foreground/70",
                    stage.kind === "unlisted" && "border-dashed",
                  )}
                />
              )}
            </span>
            <div className="min-w-0">
              <StageName stage={stage} finish={finish} />
              {note === undefined ? null : (
                <details className="mt-0.5">
                  <summary className="cursor-pointer">
                    <T>Stage notes</T>
                  </summary>
                  {note}
                </details>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * How far along an idea is, in one line: a segment per stage up to its goal's finish, the stage
 * last completed, and how many are behind it.
 */
function DiscoveryStageMeter({
  idea,
  finish,
}: {
  readonly idea: DiscoveryIdea;
  readonly finish: string | undefined;
}) {
  const gt = useGT();
  const stages = discoveryStages(idea);
  if (stages.length === 0) return null;
  const latest = stages.findLast((stage) => stage.done);
  const completedColor = idea.status === "win" ? "bg-success" : "bg-foreground/45";
  const done = stages.filter((stage) => stage.done).length;
  return (
    <div>
      <div aria-hidden="true" className="flex gap-0.5">
        {stages.map((stage, index) => (
          <span
            // oxlint-disable-next-line react/no-array-index-key -- stages have no id and never reorder
            key={index}
            className={cn(
              "h-1.5 flex-1 rounded-full",
              stage.done ? completedColor : "bg-foreground/10",
            )}
          />
        ))}
      </div>
      <div className="mt-1 flex items-baseline justify-between gap-2 text-xs">
        <span className="min-w-0 truncate font-medium text-foreground">
          {latest ? (
            <>
              <CheckIcon
                aria-hidden="true"
                className="mr-1 inline size-3.5 text-muted-foreground"
              />
              <span className="sr-only">
                <T>Last completed</T>{" "}
              </span>
              <StageName stage={latest} finish={finish} />
            </>
          ) : null}
        </span>
        <span className="shrink-0 text-muted-foreground tabular-nums">
          {gt`${{ done }} of ${{ total: stages.length }}`}
        </span>
      </div>
    </div>
  );
}

/**
 * One idea at a glance: what it is, how far along, its latest measure, what happens next and
 * whether it is moving. Everything else about it is on its own page, which the tile opens.
 */
export function DiscoveryTile({
  idea,
  finish,
  next,
  questions = 0,
  fresh,
  onOpen,
}: {
  readonly idea: DiscoveryIdea;
  /** What reaching the idea's goal is called. */
  readonly finish: string | undefined;
  /** What the goal's plan does next on this idea. */
  readonly next?: string | undefined;
  /** Open questions about it, which are answered at the top of the board. */
  readonly questions?: number;
  /** Something was recorded on it that the owner has not seen. */
  readonly fresh?: ReactNode;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const current = idea.steps.find((step) => step.state === "current");
  const summary = idea.withdrawn ?? idea.headline ?? current?.note;
  const standing = summary === current?.name ? undefined : summary;
  return (
    <article
      className={cn(
        "relative flex min-w-0 flex-col rounded-xl border bg-card px-4 py-3 transition-colors hover:bg-accent/40",
        DISCOVERY_STATUS_STYLE[idea.withdrawn ? "blocked" : idea.status].edge,
      )}
    >
      <h3 className="m-0 line-clamp-2 text-sm leading-snug font-semibold text-foreground">
        {/* The name is the control; its hit area is stretched over the whole tile. */}
        <button
          type="button"
          onClick={onOpen}
          className="cursor-pointer text-left outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
        >
          {idea.name}
        </button>
      </h3>
      <div className="mt-2">
        <DiscoveryStageMeter idea={idea} finish={finish} />
      </div>
      {standing === undefined ? null : (
        <p className="m-0 mt-2 line-clamp-2 text-xs text-foreground">{standing}</p>
      )}
      {next !== undefined ? (
        <p className="m-0 mt-1 line-clamp-2 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">
            <T context="label before what will be done next on an idea">Next</T>
          </span>{" "}
          {next}
        </p>
      ) : idea.detail === undefined ? null : (
        <p className="m-0 mt-1 line-clamp-2 text-xs text-muted-foreground">{idea.detail}</p>
      )}
      {idea.payoff === undefined ? null : (
        <p className="m-0 mt-1 text-xs text-muted-foreground">
          <DiscoveryPayoffLine payoff={idea.payoff} />
        </p>
      )}
      <div className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 pt-2.5 text-xs text-muted-foreground">
        {idea.withdrawn ? (
          <span className="text-destructive-foreground">
            <T>Evidence unavailable</T>
          </span>
        ) : fresh &&
          (idea.status === "win" ||
            idea.status === "blocked" ||
            idea.status === "closer") ? null : (
          <DiscoveryStatusPill status={idea.status} />
        )}
        {!idea.withdrawn && fresh}
        {questions === 0 ? null : (
          <span className="text-warning-foreground">
            {gt`${plural(
              { count: questions },
              {
                one: part`${{ count: questions }} question`,
                other: part`${{ count: questions }} questions`,
              },
            )}`}
          </span>
        )}
        <span className="ml-auto flex items-center gap-1.5">
          <time dateTime={idea.updatedAt}>{formatRelativeTimeLabel(idea.updatedAt, m, now)}</time>
        </span>
      </div>
    </article>
  );
}
