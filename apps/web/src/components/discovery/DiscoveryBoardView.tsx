import { useAtomValue } from "@effect/atom-react";
import { AuthAdministrativeClientScopes } from "@t3tools/contracts";
import { discoveryEndedTotal } from "@t3tools/client-runtime/state/discovery";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { DiscoveryBoard, DiscoveryGoal, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import {
  ArchiveIcon,
  TelescopeIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  InboxIcon,
  LayoutGridIcon,
  MessagesSquareIcon,
  NewspaperIcon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { useDiscoverySeen } from "../../state/discovery";
import { environmentSession, sessionHasScope } from "../../state/session";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import {
  DISCOVERY_STATUS_LABEL,
  discoveryByProgress,
  discoveryIdeasByGoal,
  discoveryNews,
  discoveryNext,
  type discoveryActions,
} from "./discoveryBoard.logic";
import { DiscoveryReview } from "./DiscoveryReview";
import { DiscoveryInbox } from "./DiscoveryInbox";
import { DiscoveryReplyBox, DiscoveryTalkList, useDiscoveryTell } from "./DiscoveryReply";
import { DiscoveryMissions } from "./DiscoveryMissions";
import { DiscoveryDirectory } from "./DiscoveryDirectory";
import { DiscoveryGoalThreads } from "./DiscoveryThreads";
import { DiscoveryTile } from "./DiscoveryTile";
import { DiscoveryResultMark, DiscoveryTimeline } from "./DiscoveryTimeline";
import { DiscoveryMachines } from "./DiscoveryCloud";
import { DiscoveryEndedList } from "./DiscoveryEndedList";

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

interface BoardProps {
  readonly environmentId: EnvironmentId;
  readonly board: DiscoveryBoard;
  readonly canOperate: boolean;
  readonly onOpenIdea: (ideaId: string) => void;
}

type PanelProps = BoardProps & { readonly threads: ReadonlyArray<EnvironmentThreadShell> };

function GoalPanel({
  environmentId,
  board,
  threads,
  goal,
  canOperate,
  onOpenIdea,
}: PanelProps & { readonly goal: DiscoveryGoal }) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const tell = useDiscoveryTell(environmentId, board.projectId);
  const [state, setState] = useState<
    { kind: "idle" | "asking" | "asked" | "holding" } | { kind: "failed"; message: string }
  >({ kind: "idle" });
  const plan = goal.plan;
  const moves = goal.paused
    ? []
    : (plan?.next.filter((move) => {
        if (!move.ideaId) return move.said?.answer !== "not_now";
        const idea = board.ideas.find((row) => row.id === move.ideaId);
        return idea && discoveryNext(idea, goal) === move;
      }) ?? []);
  const talk = board.talk.filter(
    (line) => line.goalId === goal.id && line.ideaId === undefined && line.decisionId === undefined,
  );
  const [showChat, setShowChat] = useState(false);
  const [allMoves, setAllMoves] = useState(false);
  const action = async (kind: "asking" | "holding") => {
    setState({ kind });
    const failure = await tell(
      kind === "asking"
        ? { goalId: goal.id, tidy: true }
        : { goalId: goal.id, hold: goal.paused !== true },
    );
    setState(
      failure === null
        ? { kind: kind === "asking" ? "asked" : "idle" }
        : { kind: "failed", message: failure || gt`It could not be sent.` },
    );
  };
  const busy = !canOperate || state.kind === "asking" || state.kind === "holding";
  return (
    <>
      <div className="px-4 pt-2.5 pb-3">
        {plan ? (
          <>
            <p className="m-0 leading-relaxed">{plan.standing}</p>
            <p className="m-0 mt-1 text-xs text-muted-foreground">{gt`Updated ${{ when: formatRelativeTimeLabel(plan.at, m, now) }}`}</p>
          </>
        ) : (
          <p className="m-0 leading-relaxed">{goal.goal}</p>
        )}
        {goal.paused ? (
          <p className="m-0 mt-2 text-xs text-warning-foreground">
            <T>Paused. No agent on this goal is woken until you resume it.</T>
          </p>
        ) : goal.drive?.state === "stalled" ? (
          <p className="m-0 mt-2 text-xs text-warning-foreground">
            <T>
              Work stalled after two retries. The board will try again when the next result comes
              in.
            </T>
          </p>
        ) : null}
        <DiscoveryGoalThreads
          environmentId={environmentId}
          board={board}
          goal={goal}
          threads={threads}
        />
        <div className="-ml-2 mt-2 flex flex-wrap items-center gap-1">
          <Button size="xs" variant="ghost" disabled={busy} onClick={() => void action("holding")}>
            {goal.paused ? (
              <>
                <PlayIcon />
                <T context="button: lets a paused goal's agents work again">Resume</T>
              </>
            ) : (
              <>
                <PauseIcon />
                <T context="button: stops the board from waking a goal's agents">Pause</T>
              </>
            )}
          </Button>
          <Button size="xs" variant="ghost" disabled={busy} onClick={() => void action("asking")}>
            <RefreshCwIcon />
            <T>Ask for an update</T>
          </Button>
        </div>
        {state.kind === "asked" ? (
          <p className="m-0 mt-1 text-xs text-success-foreground" role="status">
            <T>Asked. The board changes as the lead writes.</T>
          </p>
        ) : state.kind === "failed" ? (
          <p className="m-0 mt-1 text-xs text-destructive-foreground" role="status">
            {state.message}
          </p>
        ) : null}
      </div>
      <section className="border-t px-4 py-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-1">
          <h3 className="m-0 text-xs font-semibold">
            <T>Talk to the lead</T>
          </h3>
          {talk.length > 0 ? (
            <Button
              size="xs"
              variant="ghost"
              aria-expanded={showChat}
              onClick={() => setShowChat(!showChat)}
            >
              <MessagesSquareIcon />
              {showChat ? <T>Hide replies</T> : gt`Messages · ${{ count: talk.length }}`}
            </Button>
          ) : null}
        </div>
        <DiscoveryReplyBox
          send={async (text) => {
            const error = await tell({ goalId: goal.id }, text);
            if (error === null) setShowChat(true);
            return error;
          }}
          canOperate={canOperate}
          inline
          placeholder={gt`Ask the lead or tell it something`}
          label={gt`A message to the lead thread`}
          sendLabel={<T context="verb, sends a typed reply">Send</T>}
          sentLabel={<T>Sent. The reply appears below.</T>}
        />
        {showChat && talk.length > 0 ? (
          <div className="mt-3">
            <DiscoveryTalkList environmentId={environmentId} lines={talk.toReversed()} />
          </div>
        ) : null}
      </section>
      {moves.length > 0 ? (
        <section className="border-t px-4 py-3">
          <h3 className="m-0 mb-1.5 text-xs font-semibold">
            <T>Up next</T>
          </h3>
          <ol className="m-0 list-none divide-y divide-border/65 p-0">
            {(allMoves ? moves : moves.slice(0, 3)).map((move) => {
              const idea = board.ideas.find((item) => item.id === move.ideaId);
              const description = (
                <>
                  {idea ? (
                    <span className="block font-medium text-foreground">{idea.name}</span>
                  ) : null}
                  <span>{move.text}</span>
                </>
              );
              return (
                <li
                  key={`${move.ideaId ?? ""}\n${move.text}`}
                  className="py-2 text-xs leading-relaxed text-muted-foreground first:pt-0 last:pb-0"
                >
                  {idea ? (
                    <button
                      type="button"
                      className="cursor-pointer rounded text-left outline-none hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                      onClick={() => onOpenIdea(idea.id)}
                    >
                      {description}
                    </button>
                  ) : (
                    description
                  )}
                </li>
              );
            })}
          </ol>
          {moves.length > 3 ? (
            <div className="-ml-2 mt-1.5">
              <Button
                size="xs"
                variant="ghost"
                aria-expanded={allMoves}
                onClick={() => setAllMoves(!allMoves)}
              >
                {allMoves ? <T>Show less</T> : gt`Show all ${{ count: moves.length }} next steps`}
              </Button>
            </div>
          ) : null}
        </section>
      ) : null}
    </>
  );
}

function DiscoverySidePanel(props: PanelProps) {
  const gt = useGT();
  const [selected, setSelected] = useState<string>();
  const [open, setOpen] = useState(false);
  const goals = props.board.goals;
  const goal = goals.find((g) => g.id === selected) ?? goals[0];
  const Chevron = open ? ChevronUpIcon : ChevronDownIcon;
  return (
    <aside className="flex min-w-0 flex-col gap-3 @4xl/page:sticky @4xl/page:top-4 @4xl/page:max-h-[calc(100dvh-5.5rem)] @4xl/page:w-80 @4xl/page:shrink-0 @6xl/page:w-92">
      <div className="@4xl/page:hidden">
        <Button size="sm" variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>
          <MessagesSquareIcon />
          <T>Goal and lead</T>
          <Chevron />
        </Button>
      </div>
      <div className={cn("min-h-0 flex-col gap-3 @4xl/page:flex", open ? "flex" : "hidden")}>
        {goal ? (
          <section className="min-h-0 overflow-y-auto overscroll-y-contain rounded-xl border bg-card wrap-anywhere">
            <div className="flex min-w-0 items-center justify-between gap-2 px-4 pt-3">
              {goals.length > 1 ? (
                <Select value={goal.id} onValueChange={(value) => setSelected(value ?? undefined)}>
                  <SelectTrigger size="sm" className="w-auto max-w-full" aria-label={gt`Goal`}>
                    <SelectValue>{goal.name}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {goals.map((g) => (
                      <SelectItem key={g.id} value={g.id}>
                        {g.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              ) : (
                <h2 className="m-0 text-sm font-semibold">{goal.name}</h2>
              )}
            </div>
            <GoalPanel key={goal.id} {...props} goal={goal} />
          </section>
        ) : null}
        <DiscoveryMachines
          environmentId={props.environmentId}
          board={props.board}
          canOperate={props.canOperate}
        />
      </div>
    </aside>
  );
}

function Ideas({
  board,
  fresh,
  actions,
  onOpenIdea,
}: Pick<BoardProps, "board" | "onOpenIdea"> & {
  readonly fresh: ReadonlyMap<string, ReactNode>;
  readonly actions: ReturnType<typeof discoveryActions>;
}) {
  const gt = useGT();
  const m = useMessages();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const needle = query.trim().toLocaleLowerCase();
  const choices = [...new Set(board.ideas.map((idea) => idea.status))];
  const groups = discoveryIdeasByGoal(board);
  const current = choices.find((value) => value === filter);
  const shown = groups.flatMap(({ goal, ideas }) => {
    const matches = ideas.filter(
      (idea) =>
        (!current || idea.status === current) &&
        (needle === "" ||
          [idea.name, idea.headline, idea.detail, goal?.name].some((text) =>
            text?.toLocaleLowerCase().includes(needle),
          )),
    );
    if (matches.length === 0) return [];
    return (
      <section key={goal?.id ?? ""} className="flex flex-col gap-2">
        {groups.length > 1 ? (
          <h2 className="m-0 text-sm font-semibold">
            {goal?.name ?? <T>No goal</T>}
            <span className="ml-2 text-xs font-normal text-muted-foreground">{matches.length}</span>
          </h2>
        ) : null}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-2.5">
          {discoveryByProgress(
            matches,
            (idea) => fresh.has(idea.id) || !!discoveryNext(idea, goal),
          ).map((idea) => (
            <DiscoveryTile
              key={idea.id}
              idea={idea}
              finish={goal?.finish}
              next={discoveryNext(idea, goal)?.text}
              questions={actions.decisions.filter((decision) => decision.ideaId === idea.id).length}
              fresh={fresh.get(idea.id)}
              onOpen={() => onOpenIdea(idea.id)}
            />
          ))}
        </div>
      </section>
    );
  });
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 basis-40">
          <Input
            type="search"
            size="sm"
            aria-label={gt`Search ideas`}
            placeholder={gt`Search ideas`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <Select value={current ?? "all"} onValueChange={(value) => setFilter(value ?? "all")}>
          <SelectTrigger size="sm" className="w-auto max-w-full" aria-label={gt`Filter by status`}>
            <SelectValue>
              {current ? m(DISCOVERY_STATUS_LABEL[current]) : gt`All statuses`}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value="all">
              <T>All statuses</T>
            </SelectItem>
            {choices.map((status) => (
              <SelectItem key={status} value={status}>
                {m(DISCOVERY_STATUS_LABEL[status])}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>
      {shown.length > 0 ? (
        shown
      ) : (
        <p className="m-0 text-sm text-muted-foreground">
          <T>No matching ideas.</T>
        </p>
      )}
      <p className="m-0 text-xs text-muted-foreground">
        <T>Drop threads here from the sidebar to import past research.</T>
      </p>
    </div>
  );
}

export type DiscoveryView = "updates" | "ideas" | "inbox" | "shelf" | "threads" | "missions";

export function DiscoveryBoardView({
  view: requested,
  outcome,
  onOutcome,
  onView,
  actions,
  threads,
  members,
  ...props
}: PanelProps & {
  readonly members: ReadonlySet<ThreadId>;
  readonly actions: ReturnType<typeof discoveryActions>;
  readonly view: DiscoveryView;
  readonly outcome: string | undefined;
  readonly onOutcome: (filter: string | undefined) => void;
  readonly onView: (view: DiscoveryView) => void;
}) {
  const gt = useGT();
  const { environmentId, board, onOpenIdea } = props;
  const owner = useAtomValue(environmentSession.sessionStateAtom(environmentId), (session) =>
    AuthAdministrativeClientScopes.every((scope) => sessionHasScope(session, scope)),
  );
  const view = requested === "missions" && !owner ? "updates" : requested;
  const seen = useDiscoverySeen();
  const through = seen.through(environmentId, board.projectId);
  const news = discoveryNews(board, through);
  const fresh = news.filter((item) => item.sequence > through);
  const sections = [
    {
      id: "updates",
      label: gt`Updates`,
      Icon: NewspaperIcon,
      count: fresh.length || undefined,
      tone: "bg-info/10 text-info-foreground",
    },
    {
      id: "ideas",
      label: gt`Ideas`,
      Icon: LayoutGridIcon,
      count: board.ideas.length,
      tone: "text-muted-foreground",
    },
    {
      id: "inbox",
      label: gt`Needs you`,
      Icon: InboxIcon,
      count: actions.count || undefined,
      tone: "bg-warning/12 text-warning-foreground",
    },
    {
      id: "missions",
      label: gt`Missions`,
      Icon: TelescopeIcon,
      count: undefined,
      tone: "",
    },
    {
      id: "threads",
      label: gt`Threads`,
      Icon: MessagesSquareIcon,
      count: undefined,
      tone: "",
    },
    {
      id: "shelf",
      label: gt`Shelf`,
      Icon: ArchiveIcon,
      count: discoveryEndedTotal(board.ended),
      tone: "text-muted-foreground",
    },
  ] as const;
  return (
    <div className="flex min-w-0 flex-col-reverse gap-3 @4xl/page:flex-row @4xl/page:items-start @4xl/page:gap-5">
      <div className="@container/discovery min-w-0 flex-1">
        <nav
          aria-label={gt`Discovery`}
          className={cn(
            "sticky top-0 z-10 mb-3 gap-x-1 border-b bg-background @2xl/discovery:mb-4 @2xl/discovery:flex @2xl/discovery:flex-wrap @2xl/discovery:justify-start @2xl/discovery:gap-x-5",
            owner ? "grid grid-cols-3" : "flex flex-wrap justify-between",
          )}
        >
          {sections
            .filter(({ id }) => id !== "missions" || owner)
            .map(({ id, label, Icon, count, tone }) => (
              <button
                key={id}
                type="button"
                onClick={() => onView(id)}
                aria-current={view === id ? "page" : undefined}
                className={cn(
                  "inline-flex min-w-0 cursor-pointer items-center justify-center gap-1 border-b-2 py-2 font-medium outline-none hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring @sm/discovery:gap-1.5 @2xl/discovery:py-2.5",
                  owner && "@max-sm/discovery:text-xs",
                  view === id
                    ? "border-foreground text-foreground"
                    : "border-transparent text-muted-foreground",
                )}
              >
                {id === "updates" && fresh[0] ? (
                  <DiscoveryResultMark update={fresh[0]} compact />
                ) : (
                  <Icon
                    aria-hidden="true"
                    className="hidden size-3.5 shrink-0 @md/discovery:block"
                  />
                )}
                <span className="[overflow-wrap:anywhere]">{label}</span>
                {count !== undefined ? (
                  <span
                    className={cn(
                      "rounded-md px-1 text-xs font-medium tabular-nums",
                      (id === "shelf" || id === "ideas") && "hidden @sm/discovery:inline",
                      tone,
                    )}
                  >
                    {count}
                  </span>
                ) : null}
              </button>
            ))}
        </nav>
        {view === "missions" ? (
          <DiscoveryMissions {...props} threads={threads} members={members} />
        ) : view === "threads" ? (
          <DiscoveryDirectory
            environmentId={environmentId}
            board={board}
            threads={threads}
            members={members}
            onOpenIdea={onOpenIdea}
          />
        ) : view === "ideas" ? (
          <Ideas
            board={board}
            fresh={
              new Map(
                fresh.map((item) => [
                  item.ideaId,
                  <DiscoveryResultMark key={item.ideaId} update={item} />,
                ]),
              )
            }
            actions={actions}
            onOpenIdea={onOpenIdea}
          />
        ) : view === "inbox" ? (
          <DiscoveryInbox {...props} actions={actions} />
        ) : view === "shelf" ? (
          <DiscoveryEndedList environmentId={environmentId} board={board} onOpenIdea={onOpenIdea} />
        ) : (
          <>
            <DiscoveryReview environmentId={environmentId} board={board} />
            <DiscoveryTimeline
              picked={outcome}
              setPicked={onOutcome}
              environmentId={environmentId}
              board={board}
              news={news}
              through={through}
              onSeen={() =>
                seen.mark(environmentId, board.projectId, board.updates?.[0]?.sequence ?? 0)
              }
              onOpenIdea={onOpenIdea}
            />
          </>
        )}
      </div>
      {view !== "threads" && view !== "missions" ? (
        <DiscoverySidePanel {...props} threads={threads} />
      ) : null}
    </div>
  );
}
