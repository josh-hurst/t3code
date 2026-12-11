import { discoveryCurrentStep } from "@t3tools/client-runtime/state/discovery";
import type { DiscoveryIdea, DiscoveryPayoff, DiscoveryStatus } from "@t3tools/contracts";
import { part, plural, T, useGT, useMessages, Var } from "gt-react";
import { CheckIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import {
  DISCOVERY_STATUS_LABEL,
  DISCOVERY_STATUS_STYLE,
  discoveryTileSteps,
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

function StepMark({ state }: { readonly state: "done" | "ahead" | "unlisted" }) {
  return (
    <span className="flex h-4.5 items-center justify-center">
      {state === "done" ? (
        <CheckIcon aria-hidden="true" className="size-3" />
      ) : (
        <span
          aria-hidden="true"
          className={cn(
            "size-2 rounded-full border border-muted-foreground/70",
            state === "unlisted" && "border-dashed",
          )}
        />
      )}
    </span>
  );
}

const STEP_ROW = "grid grid-cols-[0.875rem_minmax(0,1fr)] gap-1.5";

/** Said in place of the steps a record leaves out, so a tile never reads as nearly finished. */
function UnlistedSteps() {
  return (
    <li className={cn(STEP_ROW, "py-px opacity-70")}>
      <StepMark state="unlisted" />
      <span className="min-w-0 italic">
        <T>Later steps not listed</T>
      </span>
    </li>
  );
}

/** Every step of an idea top to bottom, with the one being worked on opened up. */
export function DiscoverySteps({
  idea,
  status,
}: {
  readonly idea: DiscoveryIdea;
  readonly status: DiscoveryStatus;
}) {
  const style = DISCOVERY_STATUS_STYLE[status];
  const current = idea.ending === undefined ? discoveryCurrentStep(idea) : null;
  const unlisted = idea.rewrite?.includes("no_steps_ahead") === true;
  if (idea.steps.length === 0 && !unlisted) {
    return idea.headline === undefined && idea.detail === undefined ? null : (
      <div className={cn("-mx-2 rounded-md px-2 py-1.5 text-xs", style.tint)}>
        {idea.headline === undefined ? null : <div>{idea.headline}</div>}
        {idea.detail === undefined ? null : (
          <div className="mt-0.5 text-muted-foreground">{idea.detail}</div>
        )}
      </div>
    );
  }
  return (
    <ol className="m-0 flex list-none flex-col p-0 text-xs text-muted-foreground">
      {idea.steps.map((step, index) =>
        step === current ? (
          <li
            // oxlint-disable-next-line react/no-array-index-key -- steps have no id and never reorder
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
              <span className="block font-semibold">{step.name}</span>
              {(idea.headline ?? step.note) === undefined ? null : (
                <span className="mt-px block">{idea.headline ?? step.note}</span>
              )}
              {idea.detail === undefined ? null : (
                <span className="mt-0.5 block text-muted-foreground">{idea.detail}</span>
              )}
            </span>
          </li>
        ) : (
          <li
            // oxlint-disable-next-line react/no-array-index-key -- steps have no id and never reorder
            key={index}
            className={cn(STEP_ROW, "py-px", step.state !== "done" && "opacity-70")}
          >
            <StepMark state={step.state === "done" ? "done" : "ahead"} />
            <span className="min-w-0">
              {step.note === undefined || step.state !== "done"
                ? step.name
                : `${step.name} · ${step.note}`}
            </span>
          </li>
        ),
      )}
      {unlisted ? <UnlistedSteps /> : null}
    </ol>
  );
}

/**
 * An idea's steps as a tile shows them: how many are done, the one being worked on, and the next
 * few by name. Results of finished steps are read by opening the idea.
 */
function TileSteps({ idea }: { readonly idea: DiscoveryIdea }) {
  const gt = useGT();
  const style = DISCOVERY_STATUS_STYLE[idea.status];
  const current = discoveryCurrentStep(idea);
  const steps = discoveryTileSteps(idea, current);
  const standing = idea.headline ?? current?.note;
  return (
    <ol className="m-0 flex list-none flex-col p-0 text-xs text-muted-foreground">
      {steps.done === 0 ? null : (
        <li className={cn(STEP_ROW, "py-px")}>
          <StepMark state="done" />
          <span className="min-w-0">
            {gt`${plural(
              { count: steps.done },
              {
                one: part`${{ count: steps.done }} step done`,
                other: part`${{ count: steps.done }} steps done`,
              },
            )}`}
          </span>
        </li>
      )}
      {current === null && standing === undefined && idea.detail === undefined ? null : (
        <li
          aria-current="step"
          className={cn(STEP_ROW, "-mx-2 my-1 rounded-md px-2 py-1.5 text-foreground", style.tint)}
        >
          <span className="flex h-4.5 items-center justify-center">
            <span aria-hidden="true" className={cn("size-2 rounded-full", style.mark)} />
          </span>
          <span className="min-w-0">
            {current === null ? null : (
              <span className="line-clamp-2 font-semibold">{current.name}</span>
            )}
            {standing === undefined ? null : <span className="mt-px line-clamp-2">{standing}</span>}
            {idea.detail === undefined ? null : (
              <span className="mt-0.5 line-clamp-2 text-muted-foreground">{idea.detail}</span>
            )}
          </span>
        </li>
      )}
      {steps.ahead.map((step, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- steps have no id and never reorder
        <li key={index} className={cn(STEP_ROW, "py-px opacity-70")}>
          <StepMark state="ahead" />
          <span className="min-w-0 truncate">{step.name}</span>
        </li>
      ))}
      {steps.more === 0 ? null : (
        <li className={cn(STEP_ROW, "py-px opacity-70")}>
          <span />
          <span className="min-w-0">{gt`and ${{ count: steps.more }} more`}</span>
        </li>
      )}
      {steps.unlisted ? <UnlistedSteps /> : null}
    </ol>
  );
}

export function DiscoveryStepBar({
  idea,
  status,
}: {
  readonly idea: DiscoveryIdea;
  readonly status: DiscoveryStatus;
}) {
  const current = idea.ending === undefined ? discoveryCurrentStep(idea) : null;
  const unlisted = idea.rewrite?.includes("no_steps_ahead") === true;
  if (idea.steps.length === 0) return null;
  return (
    <div aria-hidden="true" className="flex gap-0.75">
      {idea.steps.map((step, index) => (
        <span
          // oxlint-disable-next-line react/no-array-index-key -- steps have no id and never reorder
          key={index}
          className={cn(
            "h-1 flex-1 rounded-full",
            step === current
              ? DISCOVERY_STATUS_STYLE[status].mark
              : step.state === "done"
                ? "bg-foreground/50"
                : "bg-muted-foreground/20",
          )}
        />
      ))}
      {/* The work the record leaves out: the bar must not look full when it is not. */}
      {unlisted ? (
        <span className="h-1 flex-[2] rounded-full bg-linear-to-r from-muted-foreground/25 to-transparent" />
      ) : null}
    </div>
  );
}

/** One idea on the board: its name first, then what it needs, then how far along it is. */
export function DiscoveryTile({
  idea,
  onOpen,
}: {
  readonly idea: DiscoveryIdea;
  readonly onOpen: () => void;
}) {
  return (
    <article
      className={cn(
        "relative flex min-w-0 flex-col rounded-xl border bg-card px-4 py-3 transition-colors hover:bg-accent/40",
        DISCOVERY_STATUS_STYLE[idea.status].edge,
      )}
    >
      <h3 className="m-0 line-clamp-2 text-base leading-tight font-semibold text-foreground">
        {/* The name is the control; its hit area is stretched over the whole tile. */}
        <button
          type="button"
          onClick={onOpen}
          className="cursor-pointer text-left outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
        >
          {idea.name}
        </button>
      </h3>
      <div className="mt-1.5 flex">
        <DiscoveryStatusPill status={idea.status} />
      </div>
      <div className="mt-2.5 mb-1.5 empty:hidden">
        <DiscoveryStepBar idea={idea} status={idea.status} />
      </div>
      <TileSteps idea={idea} />
      <div className="mt-auto pt-2.5 text-xs text-muted-foreground">
        <DiscoveryPayoffLine payoff={idea.payoff} />
      </div>
    </article>
  );
}
