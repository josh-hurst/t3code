import { discoveryEndedTotal } from "@t3tools/client-runtime/state/discovery";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { DiscoveryBoard, EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { part, plural, T, useGT, Var } from "gt-react";
import { useState, type ReactNode } from "react";

import { discoveryEnvironment } from "../../state/discovery";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { discoveryIdeasByGoal } from "./discoveryBoard.logic";
import { DiscoveryDecisionRow, DiscoveryErrandRow } from "./DiscoveryDecisions";
import { DiscoveryTile } from "./DiscoveryTile";

export function DiscoverySectionHeading({
  title,
  note,
}: {
  readonly title: ReactNode;
  readonly note?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-4 pb-1.5">
      <h2 className="m-0 text-xs font-semibold text-foreground">{title}</h2>
      {note === undefined ? null : <span className="text-xs text-muted-foreground">{note}</span>}
    </div>
  );
}

function Chip({ children, tone }: { readonly children: ReactNode; readonly tone?: "you" }) {
  return (
    <span
      className={
        tone === "you"
          ? "rounded-full border border-warning/60 px-2.5 py-0.5 text-xs text-foreground"
          : "rounded-full border px-2.5 py-0.5 text-xs text-muted-foreground"
      }
    >
      {children}
    </span>
  );
}

/** A note from the owner to the thread that leads one of the board's goals. */
function TellLead({
  environmentId,
  board,
  canOperate,
}: {
  readonly environmentId: EnvironmentId;
  readonly board: DiscoveryBoard;
  readonly canOperate: boolean;
}) {
  const gt = useGT();
  const tell = useAtomCommand(discoveryEnvironment.tellLead, { reportFailure: false });
  const [text, setText] = useState("");
  const [state, setState] = useState<
    { kind: "idle" } | { kind: "sending" } | { kind: "sent" } | { kind: "failed"; message: string }
  >({ kind: "idle" });
  const [picked, setPicked] = useState<string | null>(null);
  const goal =
    board.goals.find((candidate) => candidate.id === picked) ??
    board.goals.find((candidate) => candidate.leadThreadId !== null) ??
    board.goals[0];
  const lead = goal?.leadThreadId ?? null;
  const send = async () => {
    const note = text.trim();
    if (note === "" || goal === undefined) return;
    setState({ kind: "sending" });
    const result = await tell({
      environmentId,
      input: { projectId: board.projectId, goalId: goal.id, text: note },
    });
    if (result._tag === "Success") {
      setText("");
      setState({ kind: "sent" });
      return;
    }
    const failure = squashAtomCommandFailure(result);
    setState({
      kind: "failed",
      message: failure instanceof Error ? failure.message : gt`The note could not be sent.`,
    });
  };
  return (
    <section className="rounded-xl border bg-card px-4 py-3">
      {goal === undefined || board.goals.length < 2 ? null : (
        <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-xs text-muted-foreground">
            <T context="label of the picker for which research goal a note is about">Note for</T>
          </span>
          <div className="w-56 max-w-full">
            <Select
              value={goal.id}
              items={Object.fromEntries(
                board.goals.map((candidate) => [candidate.id, candidate.name]),
              )}
              onValueChange={(value) => {
                if (typeof value !== "string") return;
                setPicked(value);
                setState({ kind: "idle" });
              }}
            >
              <SelectTrigger size="xs" aria-label={gt`The goal this note is about`}>
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                {board.goals.map((candidate) => (
                  <SelectItem key={candidate.id} value={candidate.id}>
                    {candidate.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        </div>
      )}
      {goal === undefined ? (
        <p className="m-0 text-xs text-muted-foreground">
          <T>
            No lead thread yet. The first agent that writes a goal on this board leads it, and notes
            you write here go to it.
          </T>
        </p>
      ) : lead === null ? (
        <p className="m-0 text-xs text-muted-foreground">
          <T>
            This goal has no lead thread yet. The first agent that takes it up leads it, and notes
            you write here go to it.
          </T>
        </p>
      ) : (
        <>
          <Textarea
            size="sm"
            rows={2}
            value={text}
            disabled={!canOperate || state.kind === "sending"}
            placeholder={gt`Drop a thought, a rule or a push-back. It goes to the lead thread.`}
            aria-label={gt`A note to the lead thread`}
            onChange={(event) => {
              setText(event.target.value);
              if (state.kind !== "idle") setState({ kind: "idle" });
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void send();
            }}
          />
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <Button
              size="xs"
              disabled={!canOperate || state.kind === "sending" || text.trim() === ""}
              onClick={() => void send()}
            >
              <T>Send to the lead</T>
            </Button>
            <Button
              size="xs"
              variant="ghost"
              render={
                <Link to="/$environmentId/$threadId" params={{ environmentId, threadId: lead }} />
              }
            >
              <T>Open the lead thread</T>
            </Button>
            <span className="text-xs text-muted-foreground" role="status">
              {state.kind === "sent" ? (
                <span className="text-success-foreground">
                  <T>Sent to the lead thread.</T>
                </span>
              ) : state.kind === "failed" ? (
                <span className="text-destructive-foreground">{state.message}</span>
              ) : null}
            </span>
          </div>
        </>
      )}
    </section>
  );
}

export function DiscoveryBoardView({
  environmentId,
  board,
  canOperate,
  onOpenIdea,
  onOpenShelf,
}: {
  readonly environmentId: EnvironmentId;
  readonly board: DiscoveryBoard;
  readonly canOperate: boolean;
  readonly onOpenIdea: (ideaId: string) => void;
  readonly onOpenShelf: () => void;
}) {
  const gt = useGT();
  const ended = discoveryEndedTotal(board.ended);
  const errandsLeft = board.errands.filter((errand) => !errand.done).length;
  const decisions = board.decisions.length;
  const active = board.ideas.length;
  const onlyGoal = board.goals.length === 1 ? board.goals[0] : undefined;
  const tiles = (ideas: DiscoveryBoard["ideas"]) => (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(13.5rem,1fr))] items-stretch gap-2.5">
      {ideas.map((idea) => (
        <DiscoveryTile key={idea.id} idea={idea} onOpen={() => onOpenIdea(idea.id)} />
      ))}
    </div>
  );
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2.5">
        {board.goals.length === 0 ? (
          <p className="m-0 px-4 text-xs text-muted-foreground">
            <T>No goal yet. The lead agent writes it the first time it reads this board.</T>
          </p>
        ) : onlyGoal === undefined ? null : (
          <p className="m-0 px-4 text-xs text-muted-foreground">
            {onlyGoal.bar === undefined ? (
              <T>
                Goal: <Var>{onlyGoal.goal}</Var>
              </T>
            ) : (
              <T>
                Goal: <Var>{onlyGoal.goal}</Var> <Var>{onlyGoal.bar}</Var>
              </T>
            )}
          </p>
        )}
        <div className="flex flex-wrap gap-1.5 px-4">
          <Chip {...(decisions > 0 ? { tone: "you" as const } : {})}>
            {gt`${plural(
              { count: decisions },
              {
                one: part`${{ count: decisions }} needs you`,
                other: part`${{ count: decisions }} need you`,
              },
            )}`}
          </Chip>
          <Chip>{gt`${{ count: errandsLeft }} for you to do`}</Chip>
          <Chip>{gt`${{ count: active }} active`}</Chip>
          <Chip>{gt`${{ count: ended }} on the shelf`}</Chip>
        </div>
      </div>

      {decisions === 0 && board.errands.length === 0 ? null : (
        <div className="grid grid-cols-1 gap-2.5 @2xl/discovery:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
          {decisions === 0 ? null : (
            <section className="rounded-xl border border-warning/50 bg-card pb-1 only:col-span-full">
              <h2 className="m-0 flex items-center gap-1.5 px-4 pt-2.5 text-xs font-semibold text-warning-foreground">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" />
                <T>Needs you · agents are waiting</T>
              </h2>
              <div className="divide-y">
                {board.decisions.map((decision) => (
                  <DiscoveryDecisionRow
                    key={decision.id}
                    environmentId={environmentId}
                    board={board}
                    decision={decision}
                    canOperate={canOperate}
                    onOpenIdea={onOpenIdea}
                  />
                ))}
              </div>
            </section>
          )}
          {board.errands.length === 0 ? null : (
            <section className="rounded-xl border bg-card pb-2 only:col-span-full">
              <h2 className="m-0 px-4 pt-2.5 pb-1 text-xs font-semibold text-muted-foreground">
                <T>For you to do</T>
              </h2>
              {board.errands.map((errand) => (
                <DiscoveryErrandRow
                  key={errand.id}
                  environmentId={environmentId}
                  board={board}
                  errand={errand}
                  canOperate={canOperate}
                />
              ))}
            </section>
          )}
        </div>
      )}

      {board.goals.length < 2 ? (
        <section>
          <DiscoverySectionHeading
            title={<T context="ideas being worked on now">Active</T>}
            note={
              active === 0 ? undefined : (
                <T>
                  <Var>{active}</Var> · the ones that most need attention come first
                </T>
              )
            }
          />
          {active === 0 ? (
            <p className="m-0 rounded-xl border border-dashed px-4 py-3 text-xs text-muted-foreground">
              <T>
                Nothing is being worked on yet. Start a thread in this project and give the agent a
                problem. It opens the idea here and keeps it up to date.
              </T>
            </p>
          ) : (
            tiles(board.ideas)
          )}
        </section>
      ) : (
        discoveryIdeasByGoal(board).map(({ goal, ideas }) => (
          <section key={goal?.id ?? ""}>
            <div className="px-4 pb-1.5">
              <h2 className="m-0 text-sm font-semibold text-foreground">
                {goal === null ? <T>No goal</T> : goal.name}
              </h2>
              <p className="m-0 line-clamp-2 text-xs text-muted-foreground">
                {goal === null ? <T>Ideas that no goal's threads have taken up.</T> : goal.goal}
              </p>
            </div>
            {ideas.length === 0 ? (
              <p className="m-0 rounded-xl border border-dashed px-4 py-3 text-xs text-muted-foreground">
                <T>Nothing is being worked on toward this goal.</T>
              </p>
            ) : (
              tiles(ideas)
            )}
          </section>
        ))
      )}

      <section className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 rounded-xl border border-dashed px-4 py-2.5 text-xs text-muted-foreground">
        <span>
          {ended === 0
            ? gt`Shelf · nothing has ended yet`
            : gt`Shelf · ${{ ended }} ended · ${{ won: board.ended.won }} won · ${{ untested: board.ended.untested }} never tested · ${{ shelved: board.ended.shelved }} shelved · ${{ closed: board.ended.killedByTest + board.ended.ruledOutBySource }} closed by a test or a source`}
        </span>
        {ended === 0 ? null : (
          <Button size="xs" variant="outline" onClick={onOpenShelf}>
            <T context="verb, opens the list of ended ideas">Show</T>
          </Button>
        )}
      </section>

      <p className="m-0 rounded-xl border border-dashed px-4 py-2.5 text-xs text-muted-foreground">
        <T>
          Import old threads · drag them here from the sidebar, and an agent reads what they tried
          onto the board.
        </T>
      </p>

      <TellLead environmentId={environmentId} board={board} canOperate={canOperate} />
    </div>
  );
}
