import { discoveryCurrentStep } from "@t3tools/client-runtime/state/discovery";
import type { DiscoveryIdea, DiscoveryPayoff, DiscoveryStatus } from "@t3tools/contracts";
import { T, useMessages, Var } from "gt-react";
import { CheckIcon, FlagIcon } from "lucide-react";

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

/**
 * The end of every idea's steps, which the board adds itself: a check by a different model, then
 * the goal's finish. Both are ticked from what T3 Code counts, never from an agent's say-so, so
 * the steps read as the whole way there and passing the listed ones is not mistaken for the end.
 */
function boardMarks(
  idea: DiscoveryIdea,
): ReadonlyArray<{ readonly kind: "check" | "finish"; readonly done: boolean }> {
  if (idea.ending !== undefined && idea.ending.how !== "won") return [];
  const won = idea.ending?.how === "won" || idea.status === "win";
  return [
    { kind: "check", done: won || idea.effort.checkedByOther },
    { kind: "finish", done: won },
  ];
}

/**
 * Every step of an idea from the first to its goal's finish, with the one being worked on opened
 * up. `glance` is the tile: one line a step, and results of finished steps left for the idea's
 * own page.
 */
export function DiscoverySteps({
  idea,
  status,
  finish,
  glance = false,
}: {
  readonly idea: DiscoveryIdea;
  readonly status: DiscoveryStatus;
  /** What reaching the idea's goal is called. */
  readonly finish: string | undefined;
  readonly glance?: boolean;
}) {
  const style = DISCOVERY_STATUS_STYLE[status];
  const current = idea.ending === undefined ? discoveryCurrentStep(idea) : null;
  const unlisted = idea.rewrite?.includes("no_steps_ahead") === true;
  const marks = boardMarks(idea);
  // With every listed step behind it, an active idea stands at the first mark it has not reached.
  const openMark =
    current === null && idea.ending === undefined ? marks.find((mark) => !mark.done) : undefined;
  const standing = idea.headline ?? current?.note;
  const where = (
    <>
      {standing === undefined ? null : (
        <span className={cn("mt-px block", glance && "line-clamp-2")}>{standing}</span>
      )}
      {idea.detail === undefined ? null : (
        <span className={cn("mt-0.5 block text-muted-foreground", glance && "line-clamp-2")}>
          {idea.detail}
        </span>
      )}
    </>
  );
  const open = cn(STEP_ROW, "-mx-2 my-1 rounded-md px-2 py-1.5 text-foreground", style.tint);
  const dot = (
    <span className="flex h-4.5 items-center justify-center">
      <span aria-hidden="true" className={cn("size-2 rounded-full", style.mark)} />
    </span>
  );
  return (
    <ol className="m-0 flex list-none flex-col p-0 text-xs text-muted-foreground">
      {/* An idea that ended has no step to open up; where it stood is still said. */}
      {current !== null ||
      openMark !== undefined ||
      (standing === undefined && idea.detail === undefined) ? null : (
        <li className={cn("-mx-2 mb-1 rounded-md px-2 py-1.5 text-foreground", style.tint)}>
          {where}
        </li>
      )}
      {idea.steps.map((step, index) =>
        step === current ? (
          // oxlint-disable-next-line react/no-array-index-key -- steps have no id and never reorder
          <li key={index} aria-current="step" className={open}>
            {dot}
            <span className="min-w-0">
              <span className={cn("block font-semibold", glance && "line-clamp-2")}>
                {step.name}
              </span>
              {where}
            </span>
          </li>
        ) : (
          <li
            // oxlint-disable-next-line react/no-array-index-key -- steps have no id and never reorder
            key={index}
            className={cn(STEP_ROW, "py-px", step.state !== "done" && "opacity-70")}
          >
            <StepMark state={step.state === "done" ? "done" : "ahead"} />
            <span className={cn("min-w-0", glance && "truncate")}>
              {glance || step.note === undefined || step.state !== "done"
                ? step.name
                : `${step.name} · ${step.note}`}
            </span>
          </li>
        ),
      )}
      {unlisted ? <UnlistedSteps /> : null}
      {marks.map((mark) => {
        const label =
          mark.kind === "check" ? (
            <T>Checked by another model</T>
          ) : (
            (finish ?? (
              <T context="the last mark on a list of steps: the goal was met">Goal reached</T>
            ))
          );
        return mark === openMark ? (
          <li key={mark.kind} aria-current="step" className={open}>
            {dot}
            <span className="min-w-0">
              <span className="block font-semibold">{label}</span>
              {where}
            </span>
          </li>
        ) : (
          <li
            key={mark.kind}
            className={cn(
              STEP_ROW,
              "py-px",
              !mark.done && "opacity-70",
              mark.done && mark.kind === "finish" && "font-semibold text-success-foreground",
            )}
          >
            {mark.kind === "finish" ? (
              <span className="flex h-4.5 items-center justify-center">
                <FlagIcon aria-hidden="true" className="size-3" />
              </span>
            ) : (
              <StepMark state={mark.done ? "done" : "ahead"} />
            )}
            <span className="min-w-0 truncate">{label}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** One idea on the board: its name first, then what it needs, then how far along it is. */
export function DiscoveryTile({
  idea,
  finish,
  onOpen,
}: {
  readonly idea: DiscoveryIdea;
  /** What reaching the idea's goal is called. */
  readonly finish: string | undefined;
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
      <div className="mt-2.5">
        <DiscoverySteps idea={idea} status={idea.status} finish={finish} glance />
      </div>
      <div className="mt-auto pt-2.5 text-xs text-muted-foreground">
        <DiscoveryPayoffLine payoff={idea.payoff} />
      </div>
    </article>
  );
}
