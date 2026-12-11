import { discoveryCurrentStep, discoveryEndedTotal } from "@t3tools/client-runtime/state/discovery";
import type {
  DiscoveryBoard,
  DiscoveryGoal,
  DiscoveryIdea,
  EnvironmentId,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { useState, type ReactNode } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { discoveryEnvironment } from "../../state/discovery";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import {
  discoveryIdeasByGoal,
  discoveryIdeasInPlay,
  discoveryWaitingIdeas,
} from "./discoveryBoard.logic";
import { DiscoveryDecisionRow, DiscoveryErrandRow } from "./DiscoveryDecisions";
import { DiscoveryReplyBox, useDiscoveryTell } from "./DiscoveryReply";
import { DiscoveryStatusPill, DiscoveryTile } from "./DiscoveryTile";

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
  const tell = useDiscoveryTell(environmentId, board.projectId);
  const [picked, setPicked] = useState<string | null>(null);
  const goal = board.goals.find((candidate) => candidate.id === picked) ?? board.goals[0];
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
                if (typeof value === "string") setPicked(value);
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
      ) : (
        <DiscoveryReplyBox
          key={goal.id}
          send={(text) => tell({ goalId: goal.id }, text)}
          canOperate={canOperate}
          placeholder={gt`Drop a thought, a rule or a push-back. It goes to the lead thread.`}
          label={gt`A note to the lead thread`}
          sendLabel={<T>Send to the lead</T>}
          sentLabel={<T>Sent to the lead thread.</T>}
        >
          {goal.leadThreadId === null ? null : (
            <Button
              size="xs"
              variant="ghost"
              render={
                <Link
                  to="/$environmentId/$threadId"
                  params={{ environmentId, threadId: goal.leadThreadId }}
                />
              }
            >
              <T>Open the lead thread</T>
            </Button>
          )}
        </DiscoveryReplyBox>
      )}
    </section>
  );
}

// Sent to an agent, so it is not translated.
const GO_AHEAD = "Go ahead with what you recommend.";

/**
 * An idea that waits on the owner with no question filed. The two answers that fit any such idea
 * are buttons; typing is for the rest.
 */
function WaitingIdeaRow({
  environmentId,
  board,
  idea,
  canOperate,
  onOpenIdea,
}: {
  readonly environmentId: EnvironmentId;
  readonly board: DiscoveryBoard;
  readonly idea: DiscoveryIdea;
  readonly canOperate: boolean;
  readonly onOpenIdea: (ideaId: string) => void;
}) {
  const gt = useGT();
  const tell = useDiscoveryTell(environmentId, board.projectId);
  const setIdea = useAtomCommand(discoveryEnvironment.setIdea);
  const [typing, setTyping] = useState(false);
  const [state, setState] = useState<
    { kind: "idle" } | { kind: "sending" } | { kind: "failed"; message: string }
  >({ kind: "idle" });
  const step = discoveryCurrentStep(idea);
  const waitingFor = [step?.name, idea.headline ?? step?.note].filter((part) => part !== undefined);
  const blocked = !canOperate || state.kind === "sending";
  const goAhead = async () => {
    setState({ kind: "sending" });
    const failure = await tell({ ideaId: idea.id }, GO_AHEAD);
    setState(
      failure === null
        ? { kind: "idle" }
        : { kind: "failed", message: failure === "" ? gt`It could not be sent.` : failure },
    );
  };
  const shelve = async () => {
    setState({ kind: "sending" });
    await setIdea({
      environmentId,
      input: { projectId: board.projectId, ideaId: idea.id, action: "shelve" },
    });
    setState({ kind: "idle" });
  };
  return (
    <div className="px-4 py-2.5">
      <div className="font-semibold">{idea.name}</div>
      {waitingFor.length === 0 ? null : (
        <p className="m-0 mt-0.5 line-clamp-2 text-xs text-muted-foreground">
          {waitingFor.join(" · ")}
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-1.5">
        <Button size="xs" disabled={blocked} onClick={() => void goAhead()}>
          <T context="button: tells the agent to proceed with what it recommended">Go ahead</T>
        </Button>
        <Button size="xs" variant="outline" disabled={blocked} onClick={() => void shelve()}>
          <T context="button: stops work on an idea and puts it on the shelf">Shelve it</T>
        </Button>
        {typing ? null : (
          <Button size="xs" variant="outline" disabled={blocked} onClick={() => setTyping(true)}>
            <T context="button that opens a box to type an answer none of the choices cover">
              Something else
            </T>
          </Button>
        )}
        <Button size="xs" variant="ghost" onClick={() => onOpenIdea(idea.id)}>
          <T context="verb, opens the idea a question is about">Open</T>
        </Button>
      </div>
      {state.kind !== "failed" ? null : (
        <p className="m-0 mt-1 text-xs text-destructive-foreground" role="status">
          {state.message}
        </p>
      )}
      {typing ? (
        <div className="mt-2">
          <DiscoveryReplyBox
            autoFocus
            send={(text) => tell({ ideaId: idea.id }, text)}
            canOperate={canOperate}
            inline
            placeholder={gt`Type your answer`}
            label={gt`Your answer about this idea`}
            sendLabel={<T context="verb, sends a typed reply">Send</T>}
            sentLabel={<T context="a typed reply was sent">Sent.</T>}
          />
        </div>
      ) : null}
    </div>
  );
}

/**
 * One goal: where it stands and what comes next, in its lead's words, then the ideas that plan
 * names. The rest stay a click away, so the page shows what is being pursued and not everything
 * that ever was.
 */
function GoalSection({
  environmentId,
  board,
  goal,
  ideas,
  canOperate,
  onOpenIdea,
}: {
  readonly environmentId: EnvironmentId;
  readonly board: DiscoveryBoard;
  readonly goal: DiscoveryGoal | null;
  readonly ideas: ReadonlyArray<DiscoveryIdea>;
  readonly canOperate: boolean;
  readonly onOpenIdea: (ideaId: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const tell = useDiscoveryTell(environmentId, board.projectId);
  const [update, setUpdate] = useState<
    { kind: "idle" } | { kind: "asking" } | { kind: "asked" } | { kind: "failed"; message: string }
  >({ kind: "idle" });
  const [showingSetAside, setShowingSetAside] = useState(false);
  const { pursued, setAside } = discoveryIdeasInPlay(goal, ideas);
  const unclear = ideas.filter((idea) => idea.rewrite !== undefined).length;
  const plan = goal?.plan;
  const askForUpdate = async (goalId: string) => {
    setUpdate({ kind: "asking" });
    const failure = await tell({ goalId, tidy: true });
    setUpdate(
      failure === null
        ? { kind: "asked" }
        : { kind: "failed", message: failure === "" ? gt`It could not be sent.` : failure },
    );
  };
  return (
    <section className="flex flex-col gap-2.5">
      <div className="px-4">
        <h2 className="m-0 text-sm font-semibold text-foreground">
          {goal === null ? <T>No goal</T> : goal.name}
        </h2>
        <p className="m-0 line-clamp-2 text-xs text-muted-foreground">
          {goal === null ? <T>Ideas that no goal's threads have taken up.</T> : goal.goal}
        </p>
      </div>
      {goal === null ? null : (
        <div className="rounded-xl border bg-card px-4 py-3">
          {plan === undefined ? (
            <p className="m-0 text-xs text-muted-foreground">
              <T>
                No plan yet. Ask the lead for an update and it writes where this stands and what to
                pursue next.
              </T>
            </p>
          ) : (
            <>
              <p className="m-0">{plan.standing}</p>
              {plan.next.length === 0 ? null : (
                <>
                  <h3 className="m-0 mt-2.5 text-xs font-normal text-muted-foreground">
                    <T context="heading over the ordered list of what to do next">Next</T>
                  </h3>
                  <ol className="m-0 mt-1 flex list-none flex-col gap-0.5 p-0">
                    {plan.next.map((move, index) => {
                      const about = ideas.find((idea) => idea.id === move.ideaId);
                      return (
                        <li
                          // oxlint-disable-next-line react/no-array-index-key -- moves have no id and never reorder
                          key={index}
                          className="grid grid-cols-[1rem_minmax(0,1fr)] gap-x-1.5"
                        >
                          <span className="text-muted-foreground tabular-nums">{index + 1}.</span>
                          {about === undefined ? (
                            <span className="min-w-0">{move.text}</span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onOpenIdea(about.id)}
                              className="min-w-0 cursor-pointer rounded-sm text-left underline-offset-2 outline-none hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                            >
                              {move.text}
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                </>
              )}
            </>
          )}
          <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
            <Button
              size="xs"
              variant="outline"
              disabled={!canOperate || update.kind === "asking"}
              onClick={() => void askForUpdate(goal.id)}
            >
              <T>Ask the lead for an update</T>
            </Button>
            <span role="status" className="min-w-0">
              {update.kind === "asked" ? (
                <span className="text-success-foreground">
                  <T>Asked. The board changes as the lead writes.</T>
                </span>
              ) : update.kind === "failed" ? (
                <span className="text-destructive-foreground">{update.message}</span>
              ) : (
                [
                  plan === undefined
                    ? null
                    : gt`Plan written ${{ when: formatRelativeTimeLabel(plan.at, now, m) }}`,
                  unclear === 0
                    ? null
                    : gt`${plural(
                        { count: unclear },
                        {
                          one: part`${{ count: unclear }} idea is wordy or missing its later steps`,
                          other: part`${{ count: unclear }} ideas are wordy or missing their later steps`,
                        },
                      )}`,
                ]
                  .filter((part) => part !== null)
                  .join(" · ")
              )}
            </span>
          </div>
        </div>
      )}
      {pursued.length === 0 ? (
        <p className="m-0 rounded-xl border border-dashed px-4 py-3 text-xs text-muted-foreground">
          <T>Nothing is being worked on toward this goal.</T>
        </p>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(13.5rem,1fr))] items-stretch gap-2.5">
          {pursued.map((idea) => (
            <DiscoveryTile key={idea.id} idea={idea} onOpen={() => onOpenIdea(idea.id)} />
          ))}
        </div>
      )}
      {setAside.length === 0 ? null : (
        <div className="rounded-xl border border-dashed">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-4 py-2 text-xs text-muted-foreground">
            <span>
              {gt`${plural(
                { count: setAside.length },
                {
                  one: part`${{ count: setAside.length }} more idea is not in the plan`,
                  other: part`${{ count: setAside.length }} more ideas are not in the plan`,
                },
              )}`}
            </span>
            <Button
              size="xs"
              variant="outline"
              aria-expanded={showingSetAside}
              onClick={() => setShowingSetAside(!showingSetAside)}
            >
              {showingSetAside ? (
                <T context="verb, hides a list">Hide</T>
              ) : (
                <T context="verb, opens the list of ended ideas">Show</T>
              )}
            </Button>
          </div>
          {showingSetAside ? (
            <ul className="m-0 list-none divide-y border-t p-0">
              {setAside.map((idea) => (
                <li key={idea.id} className="relative flex items-center gap-x-3 px-4 py-1.5">
                  <button
                    type="button"
                    onClick={() => onOpenIdea(idea.id)}
                    className="min-w-0 flex-1 cursor-pointer truncate text-left outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
                  >
                    {idea.name}
                  </button>
                  <DiscoveryStatusPill status={idea.status} />
                </li>
              ))}
            </ul>
          ) : null}
        </div>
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
  const waiting = discoveryWaitingIdeas(board);
  const decisions = board.decisions.length + waiting.length;
  const active = board.ideas.length;
  const groups = discoveryIdeasByGoal(board);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2.5">
        {board.goals.length === 0 ? (
          <p className="m-0 px-4 text-xs text-muted-foreground">
            <T>No goal yet. The lead agent writes it the first time it reads this board.</T>
          </p>
        ) : null}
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
                {waiting.map((idea) => (
                  <WaitingIdeaRow
                    key={idea.id}
                    environmentId={environmentId}
                    board={board}
                    idea={idea}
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

      {active === 0 && board.goals.length === 0 ? (
        <p className="m-0 rounded-xl border border-dashed px-4 py-3 text-xs text-muted-foreground">
          <T>
            Nothing is being worked on yet. Start a thread in this project and give the agent a
            problem. It opens the idea here and keeps it up to date.
          </T>
        </p>
      ) : (
        groups.map(({ goal, ideas }) => (
          <GoalSection
            key={goal?.id ?? ""}
            environmentId={environmentId}
            board={board}
            goal={goal}
            ideas={ideas}
            canOperate={canOperate}
            onOpenIdea={onOpenIdea}
          />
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
