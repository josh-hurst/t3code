import { discoveryCurrentStep } from "@t3tools/client-runtime/state/discovery";
import type { DiscoveryIdea, DiscoveryPayoff, DiscoveryStatus } from "@t3tools/contracts";
import { T, useMessages, Var } from "gt-react";
import { CheckIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import { DISCOVERY_STATUS_LABEL, DISCOVERY_STATUS_STYLE } from "./discoveryBoard.logic";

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

/**
 * The steps of an idea top to bottom, with the one being worked on opened up. `glance` is the
 * tile: each line is held to a fixed height so a long write cannot crowd out the steps ahead.
 */
export function DiscoverySteps({
  idea,
  status,
  glance = false,
}: {
  readonly idea: DiscoveryIdea;
  readonly status: DiscoveryStatus;
  readonly glance?: boolean;
}) {
  const style = DISCOVERY_STATUS_STYLE[status];
  const current = idea.ending === undefined ? discoveryCurrentStep(idea) : null;
  if (idea.steps.length === 0) {
    return idea.headline === undefined && idea.detail === undefined ? null : (
      <div className={cn("-mx-2 rounded-md px-2 py-1.5 text-xs", style.tint)}>
        {idea.headline === undefined ? null : (
          <div className={cn(glance && "line-clamp-2")}>{idea.headline}</div>
        )}
        {idea.detail === undefined ? null : (
          <div className={cn("mt-0.5 text-muted-foreground", glance && "line-clamp-3")}>
            {idea.detail}
          </div>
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
              "-mx-2 my-1 grid grid-cols-[0.875rem_minmax(0,1fr)] gap-1.5 rounded-md px-2 py-1.5 text-foreground",
              style.tint,
            )}
          >
            <span className="flex h-4.5 items-center justify-center">
              <span aria-hidden="true" className={cn("size-2 rounded-full", style.mark)} />
            </span>
            <span className="min-w-0">
              <span className={cn("block font-semibold", glance && "line-clamp-2")}>
                {step.name}
              </span>
              {(idea.headline ?? step.note) === undefined ? null : (
                <span className={cn("mt-px block", glance && "line-clamp-2")}>
                  {idea.headline ?? step.note}
                </span>
              )}
              {idea.detail === undefined ? null : (
                <span
                  className={cn("mt-0.5 block text-muted-foreground", glance && "line-clamp-3")}
                >
                  {idea.detail}
                </span>
              )}
            </span>
          </li>
        ) : (
          <li
            // oxlint-disable-next-line react/no-array-index-key -- steps have no id and never reorder
            key={index}
            className={cn(
              "grid grid-cols-[0.875rem_minmax(0,1fr)] gap-1.5 py-px",
              step.state !== "done" && "opacity-70",
            )}
          >
            <span className="flex h-4.5 items-center justify-center">
              {step.state === "done" ? (
                <CheckIcon aria-hidden="true" className="size-3" />
              ) : (
                <span
                  aria-hidden="true"
                  className="size-2 rounded-full border border-muted-foreground/70"
                />
              )}
            </span>
            <span className={cn("min-w-0", glance && "line-clamp-2")}>
              {step.note === undefined || step.state !== "done"
                ? step.name
                : `${step.name} · ${step.note}`}
            </span>
          </li>
        ),
      )}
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
      <DiscoverySteps idea={idea} status={idea.status} glance />
      <div className="mt-auto pt-2.5 text-xs text-muted-foreground">
        <DiscoveryPayoffLine payoff={idea.payoff} />
      </div>
    </article>
  );
}
