import { discoveryEndedTotal } from "@t3tools/client-runtime/state/discovery";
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
import { discoveryIdeasByGoal, discoveryIdeasInPlay } from "./discoveryBoard.logic";
import { DiscoveryDecisionRow, DiscoveryErrandRow } from "./DiscoveryDecisions";
import { DiscoveryReplyBox, DiscoveryTalkList, useDiscoveryTell } from "./DiscoveryReply";
import { DiscoveryStatusPill, DiscoveryTile, DiscoveryWideCard } from "./DiscoveryTile";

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

const TALK_SHOWN = 3;

/**
 * The owner's conversation with a goal's lead, on the board: what they wrote, what the lead said
 * back, in order, and the box to write the next thing.
 */
function GoalTalk({
  environmentId,
  board,
  goal,
  canOperate,
}: {
  readonly environmentId: EnvironmentId;
  readonly board: DiscoveryBoard;
  readonly goal: DiscoveryGoal;
  readonly canOperate: boolean;
}) {
  const gt = useGT();
  const tell = useDiscoveryTell(environmentId, board.projectId);
  const [showingAll, setShowingAll] = useState(false);
  const lines = board.talk.filter((line) => line.goalId === goal.id);
  const earlier = Math.max(0, lines.length - TALK_SHOWN);
  return (
    <section className="rounded-xl border bg-card px-4 py-3">
      <h3 className="m-0 text-xs font-semibold text-foreground">
        <T>Talk to the lead</T>
      </h3>
      {lines.length === 0 ? null : (
        <div className="mt-2">
          {earlier === 0 || showingAll ? null : (
            <div className="mb-2 flex">
              <Button size="xs" variant="ghost" onClick={() => setShowingAll(true)}>
                {gt`Show ${{ count: earlier }} earlier`}
              </Button>
            </div>
          )}
          <DiscoveryTalkList
            environmentId={environmentId}
            lines={showingAll ? lines : lines.slice(-TALK_SHOWN)}
          />
        </div>
      )}
      <div className="mt-2.5">
        {goal.leadThreadId === null ? (
          <p className="m-0 text-xs text-muted-foreground">
            <T>
              No lead thread yet. The first agent that takes this goal up leads it, and what you
              write here goes to it.
            </T>
          </p>
        ) : (
          <DiscoveryReplyBox
            send={(text) => tell({ goalId: goal.id }, text)}
            canOperate={canOperate}
            inline
            placeholder={gt`Ask where things stand, give a rule or push back`}
            label={gt`A message to the lead thread`}
            sendLabel={<T context="verb, sends a typed reply">Send</T>}
            sentLabel={<T>Sent. The reply appears above.</T>}
          >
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
            {goal.deputyThreadId === undefined ? null : (
              <Button
                size="xs"
                variant="ghost"
                render={
                  <Link
                    to="/$environmentId/$threadId"
                    params={{ environmentId, threadId: goal.deputyThreadId }}
                  />
                }
              >
                <T>Open the deputy thread</T>
              </Button>
            )}
          </DiscoveryReplyBox>
        )}
      </div>
    </section>
  );
}

// Sent to an agent, so it is not translated.
const GO_AHEAD = "Go ahead with what you recommend.";

/**
 * An idea that waits on the owner with no question filed, answered inside its own card. The two
 * answers that fit any such idea are buttons; typing is for the rest.
 */
function WaitingIdeaRow({
  environmentId,
  board,
  idea,
  canOperate,
}: {
  readonly environmentId: EnvironmentId;
  readonly board: DiscoveryBoard;
  readonly idea: DiscoveryIdea;
  readonly canOperate: boolean;
}) {
  const gt = useGT();
  const tell = useDiscoveryTell(environmentId, board.projectId);
  const setIdea = useAtomCommand(discoveryEnvironment.setIdea);
  const [typing, setTyping] = useState(false);
  const [state, setState] = useState<
    { kind: "idle" } | { kind: "sending" } | { kind: "failed"; message: string }
  >({ kind: "idle" });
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
    <div>
      <div className="font-semibold">
        <T>This is waiting on you, and the agent filed no question.</T>
      </div>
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
 * One goal: where it stands in a sentence, then its ideas as cards. An idea that needs the owner
 * is a wide card with its question inside, first; the rest are tiles in the plan's order, each
 * saying what happens next. The owner's conversation with the lead closes the section.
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
  const [holding, setHolding] = useState(false);
  const plan = goal?.plan;
  const moveOf = (idea: DiscoveryIdea) => plan?.next.find((move) => move.ideaId === idea.id);
  const questionsOf = (idea: DiscoveryIdea) =>
    board.decisions.filter((decision) => decision.ideaId === idea.id);
  // Whatever needs the owner is shown, in the plan or not.
  const asking = ideas.filter(
    (idea) => idea.status === "waiting_on_you" || questionsOf(idea).length > 0,
  );
  const inPlay = discoveryIdeasInPlay(goal, ideas);
  const pursued = inPlay.pursued.filter((idea) => !asking.includes(idea));
  const setAside = inPlay.setAside.filter((idea) => !asking.includes(idea));
  const loose = (plan?.next ?? []).filter(
    (move) => move.ideaId === undefined || !ideas.some((idea) => idea.id === move.ideaId),
  );
  const unclear = ideas.filter((idea) => idea.rewrite !== undefined).length;
  const saidOf = (idea: DiscoveryIdea) => {
    const said = moveOf(idea)?.said;
    if (said === undefined) return undefined;
    const when = formatRelativeTimeLabel(said.at, now, m);
    return said.answer === "go"
      ? gt`You said go ahead · ${{ when }}`
      : said.answer === "not_now"
        ? gt`You said not now · ${{ when }}`
        : gt`You answered “${{ answer: said.text ?? "" }}” · ${{ when }}`;
  };
  const askForUpdate = async (goalId: string) => {
    setUpdate({ kind: "asking" });
    const failure = await tell({ goalId, tidy: true });
    setUpdate(
      failure === null
        ? { kind: "asked" }
        : { kind: "failed", message: failure === "" ? gt`It could not be sent.` : failure },
    );
  };
  const hold = async (goalId: string, paused: boolean) => {
    setHolding(true);
    const failure = await tell({ goalId, hold: paused });
    setHolding(false);
    setUpdate(
      failure === null
        ? { kind: "idle" }
        : { kind: "failed", message: failure === "" ? gt`It could not be sent.` : failure },
    );
  };
  return (
    <section className="flex flex-col gap-2.5">
      <div className="px-4">
        <h2 className="m-0 text-sm font-semibold text-foreground">
          {goal === null ? <T>No goal</T> : goal.name}
        </h2>
        {goal === null ? (
          <p className="m-0 text-xs text-muted-foreground">
            <T>Ideas that no goal's threads have taken up.</T>
          </p>
        ) : plan === undefined ? (
          <p className="m-0 mt-0.5 text-xs text-muted-foreground">
            <T>
              No summary yet. Ask for an update and the lead writes where this stands and what
              happens next.
            </T>
          </p>
        ) : (
          <p className="m-0 mt-0.5">{plan.standing}</p>
        )}
        {goal === null ? null : goal.paused === true ? (
          <p className="m-0 mt-1 text-xs text-warning-foreground">
            <T>Paused. No agent on this goal is woken until you resume it.</T>
          </p>
        ) : goal.drive?.state === "stalled" ? (
          <p className="m-0 mt-1 text-xs text-warning-foreground">
            <T>
              This goal stopped with moves left and recorded nothing new after being sent back to
              work twice, so it is being left alone. It is sent back again once work is recorded.
            </T>
          </p>
        ) : null}
        {goal === null ? null : (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
            <Button
              size="xs"
              variant="outline"
              disabled={!canOperate || update.kind === "asking"}
              onClick={() => void askForUpdate(goal.id)}
            >
              <T>Ask for an update</T>
            </Button>
            <Button
              size="xs"
              variant="ghost"
              disabled={!canOperate || holding}
              onClick={() => void hold(goal.id, goal.paused !== true)}
            >
              {goal.paused === true ? (
                <T context="button: lets a paused goal's agents work again">Resume</T>
              ) : (
                <T context="button: stops the board from waking a goal's agents">Pause</T>
              )}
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
                    : gt`Updated ${{ when: formatRelativeTimeLabel(plan.at, now, m) }}`,
                  goal.paused === true || goal.drive?.state !== "woke"
                    ? null
                    : gt`Sent back to work ${{ when: formatRelativeTimeLabel(goal.drive.at, now, m) }}`,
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
        )}
      </div>
      {asking.map((idea) => {
        const questions = questionsOf(idea);
        return (
          <DiscoveryWideCard
            key={idea.id}
            idea={idea}
            finish={goal?.finish}
            next={moveOf(idea)?.text}
            onOpen={() => onOpenIdea(idea.id)}
          >
            {questions.length === 0 ? (
              <WaitingIdeaRow
                environmentId={environmentId}
                board={board}
                idea={idea}
                canOperate={canOperate}
              />
            ) : (
              questions.map((decision) => (
                <DiscoveryDecisionRow
                  key={decision.id}
                  environmentId={environmentId}
                  board={board}
                  decision={decision}
                  canOperate={canOperate}
                  inset
                />
              ))
            )}
          </DiscoveryWideCard>
        );
      })}
      {pursued.length === 0 && loose.length === 0 ? (
        asking.length > 0 ? null : (
          <p className="m-0 rounded-xl border border-dashed px-4 py-3 text-xs text-muted-foreground">
            <T>Nothing is being worked on toward this goal.</T>
          </p>
        )
      ) : pursued.length === 1 && loose.length === 0 ? (
        // One tile would leave the rest of its row empty.
        pursued.map((idea) => (
          <DiscoveryWideCard
            key={idea.id}
            idea={idea}
            finish={goal?.finish}
            next={moveOf(idea)?.text}
            said={saidOf(idea)}
            onOpen={() => onOpenIdea(idea.id)}
          />
        ))
      ) : (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(13.5rem,1fr))] items-stretch gap-2.5">
          {pursued.map((idea) => (
            <DiscoveryTile
              key={idea.id}
              idea={idea}
              finish={goal?.finish}
              next={moveOf(idea)?.text}
              said={saidOf(idea)}
              onOpen={() => onOpenIdea(idea.id)}
            />
          ))}
          {loose.map((move, index) => (
            <p
              // oxlint-disable-next-line react/no-array-index-key -- moves have no id and never reorder
              key={index}
              className="m-0 rounded-xl border border-dashed px-4 py-3 text-xs"
            >
              <span className="text-muted-foreground">
                <T context="label before what will be done next on an idea">Next</T>
              </span>{" "}
              {move.text}
            </p>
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
                  one: part`${{ count: setAside.length }} more idea is set aside`,
                  other: part`${{ count: setAside.length }} more ideas are set aside`,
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
      {goal === null ? null : (
        <GoalTalk environmentId={environmentId} board={board} goal={goal} canOperate={canOperate} />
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
  const waiting = board.ideas.filter(
    (idea) =>
      idea.status === "waiting_on_you" &&
      !board.decisions.some((decision) => decision.ideaId === idea.id),
  );
  const decisions = board.decisions.length + waiting.length;
  // A question about an idea is answered inside that idea's card; only the rest are listed here.
  const loose = board.decisions.filter(
    (decision) =>
      decision.ideaId === undefined || !board.ideas.some((idea) => idea.id === decision.ideaId),
  );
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

      {loose.map((decision) => (
        <section key={decision.id} className="rounded-xl border border-warning/50 bg-card">
          <DiscoveryDecisionRow
            environmentId={environmentId}
            board={board}
            decision={decision}
            canOperate={canOperate}
          />
        </section>
      ))}
      {board.errands.length === 0 ? null : (
        <section className="rounded-xl border bg-card pb-2">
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
    </div>
  );
}
