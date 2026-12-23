import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import {
  discoveryAgentsByMachine,
  discoveryGroups,
  discoveryMood,
} from "@t3tools/client-runtime/state/discovery";
import type { DiscoveryBoard, DiscoveryIdea, DiscoveryRunning } from "@t3tools/contracts";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  ChevronRightIcon,
  HistoryIcon,
  MessageCircleIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  ServerIcon,
  Settings2Icon,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { discoveryEnvironment, useDiscoverySeen } from "../../state/discovery";
import { useEnvironmentQuery } from "../../state/query";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { DiscoveryAgents } from "./DiscoveryAgents";
import { ideaSummary, matchesIdea, statusLabel, statusTone } from "./discoveryBoard.logic";
import { ConversationLink } from "./DiscoveryConversations";
import { AtOnceDial } from "./DiscoveryDial";
import { DiscoveryDirections } from "./DiscoveryDirections";
import { DiscoveryEffort } from "./DiscoveryEffort";
import { DiscoveryFeed } from "./DiscoveryFeed";
import { DiscoveryHero } from "./DiscoveryHero";
import { DiscoveryQuestion, DiscoveryRequest } from "./DiscoveryNeeds";
import type { DiscoverySearch } from "./DiscoveryPage";
import type { DiscoveryActions } from "./useDiscoveryActions";

const PAGE = 12;

function Section({
  title,
  note,
  count,
  folded = false,
  forceOpen = false,
  notePinned = false,
  children,
}: {
  readonly title: ReactNode;
  readonly note?: ReactNode;
  readonly count: number;
  readonly folded?: boolean;
  readonly forceOpen?: boolean;
  /** Shows the note while the section is folded too. */
  readonly notePinned?: boolean;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(!folded);
  const shown = open || forceOpen;
  const heading = (
    <>
      <span className="text-sm font-semibold text-foreground">{title}</span>
      <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
    </>
  );
  return (
    <section>
      <h2 className="mb-1.5 px-4">
        {folded ? (
          <button
            type="button"
            aria-expanded={shown}
            onClick={() => setOpen(!open)}
            className="flex cursor-pointer items-center gap-2 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            {heading}
            <ChevronRightIcon
              aria-hidden="true"
              className={cn("size-3.5 text-muted-foreground", shown && "rotate-90")}
            />
          </button>
        ) : (
          <span className="flex items-center gap-2">{heading}</span>
        )}
      </h2>
      {note && (shown || notePinned) ? (
        <div className="mb-2 px-4 text-xs text-muted-foreground">{note}</div>
      ) : null}
      {shown ? children : null}
    </section>
  );
}

function Rows({ children }: { readonly children: ReactNode }) {
  return (
    <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border bg-card">
      {children}
    </ul>
  );
}

function IdeaRow({
  idea,
  fresh,
  open,
}: {
  readonly idea: DiscoveryIdea;
  readonly fresh?: boolean | undefined;
  readonly open: (id: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { ending, waiting, sent } = idea;
  const line = ideaSummary(idea);
  return (
    <li>
      <button
        type="button"
        onClick={() => open(idea.id)}
        className="block w-full cursor-pointer px-4 py-3 text-left text-sm outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span className="flex items-start gap-3">
          <span className="min-w-0 flex-1 font-medium wrap-anywhere">{idea.title}</span>
          {fresh ? (
            <Badge variant="success">
              <T>New</T>
            </Badge>
          ) : null}
          <Badge variant={statusTone(idea)}>{m(statusLabel(idea))}</Badge>
        </span>
        {line ? (
          <span className="mt-0.5 line-clamp-2 text-foreground/80 wrap-anywhere">{line}</span>
        ) : null}
        {ending?.reopen && ending.how !== "found" ? (
          <span className="mt-0.5 line-clamp-1 text-xs text-muted-foreground wrap-anywhere">
            {gt`Worth another look if: ${{ condition: ending.reopen }}`}
          </span>
        ) : null}
        <span className="mt-0.5 block text-xs text-muted-foreground">
          <DiscoveryEffort idea={idea} />
          {" · "}
          {waiting?.until
            ? gt`until ${{ when: formatDateTimeTimestamp(waiting.until, timestampFormat) }}`
            : formatRelativeTimeLabel(idea.stateAt, m, now)}
          {sent ? ` · ${sent.to ? gt`Sent to ${{ name: sent.to }}` : gt`Sent`}` : null}
        </span>
      </button>
    </li>
  );
}

function Ideas({
  ideas,
  through,
  open,
}: {
  readonly ideas: ReadonlyArray<DiscoveryIdea>;
  readonly through?: number;
  readonly open: (id: string) => void;
}) {
  const gt = useGT();
  const [limit, setLimit] = useState(PAGE);
  return (
    <>
      <Rows>
        {ideas.slice(0, limit).map((idea) => (
          <IdeaRow
            key={idea.id}
            idea={idea}
            open={open}
            fresh={through !== undefined && !!idea.ending && Date.parse(idea.ending.at) > through}
          />
        ))}
      </Rows>
      {ideas.length > limit ? (
        <div className="mt-1.5 px-2">
          <Button size="sm" variant="ghost" onClick={() => setLimit(ideas.length)}>
            {gt`Show all ${{ count: ideas.length }}`}
          </Button>
        </div>
      ) : null}
    </>
  );
}

function Overview({
  board,
  actions,
  go,
  running,
}: {
  readonly board: DiscoveryBoard;
  readonly actions: DiscoveryActions;
  readonly go: (next: DiscoverySearch) => void;
  readonly running: number;
}) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { engine, trouble, leadThreadId, goal } = board;
  const { environmentId, canOperate, busy } = actions;
  const until = trouble?.until && formatDateTimeTimestamp(trouble.until, timestampFormat);
  return (
    <header className="space-y-2 px-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-32">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <span
              aria-hidden="true"
              className={cn(
                "size-2 shrink-0 rounded-full",
                engine.on ? "bg-success" : "bg-muted-foreground/50",
              )}
            />
            {engine.on ? <T>Research is on</T> : <T>Research is paused</T>}
          </p>
          {engine.on ? null : (
            <p className="text-xs text-muted-foreground">
              {running > 0
                ? gt`Nothing new starts. What is running now will finish.`
                : gt`Nothing starts until you turn it on.`}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <T>Researchers at once</T>
          <AtOnceDial engine={engine} actions={actions} />
        </div>
        <Button
          size="sm"
          variant={engine.on ? "outline" : "default"}
          disabled={!canOperate || busy}
          onClick={() => {
            if (!engine.on && !engine.researchers.length) go({ view: "start" });
            else void actions.setBoard({ on: !engine.on });
          }}
        >
          {engine.on ? <PauseIcon /> : <PlayIcon />}
          {engine.on ? <T>Pause</T> : <T>Start research</T>}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!canOperate}
          onClick={() => go({ view: "add" })}
        >
          <PlusIcon />
          <T>Add idea</T>
        </Button>
      </div>
      {engine.on && trouble ? (
        <p className="text-sm text-warning-foreground wrap-anywhere" role="status">
          {trouble.why === "limits"
            ? gt`Nothing can start: every model has reached its usage limit.`
            : trouble.why === "errors"
              ? gt`Nothing can start: recent sessions kept failing.`
              : gt`Nothing can start: none of the chosen models is available.`}
          {trouble.text ? ` ${trouble.text}` : null}
          {until ? ` ${gt`Next try: ${{ when: until }}.`}` : null}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {goal ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <p className="min-w-0 flex-1 basis-60 truncate text-xs text-muted-foreground" />
              }
            >
              {goal}
            </TooltipTrigger>
            <TooltipPopup side="bottom">{goal}</TooltipPopup>
          </Tooltip>
        ) : null}
        <div className={cn("-mx-2 flex flex-wrap gap-1", !goal && "flex-1")}>
          {leadThreadId ? (
            <ConversationLink
              via={environmentId}
              environmentId={environmentId}
              id={leadThreadId}
              title={gt`Open research chat`}
              className="inline-flex items-center gap-1.5 rounded-md px-2 text-xs font-medium hover:bg-accent"
            >
              <MessageCircleIcon className="size-3.5" aria-hidden="true" />
              <T>Research chat</T>
            </ConversationLink>
          ) : null}
          <Button size="xs" variant="ghost" onClick={() => go({ view: "history" })}>
            <HistoryIcon />
            <T>History</T>
          </Button>
          <Button size="xs" variant="ghost" onClick={() => go({ view: "machines" })}>
            <ServerIcon />
            <T>Machines</T>
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={!canOperate}
            onClick={() => go({ view: "settings" })}
          >
            <Settings2Icon />
            <T>Settings</T>
          </Button>
        </div>
      </div>
    </header>
  );
}

/** Work that still goes on, for how many agents the page says are at it. */
const headcount = (rows: ReadonlyArray<DiscoveryRunning>) => {
  const machines = discoveryAgentsByMachine(rows, []).filter((branch) => branch.count > 0);
  return {
    agents: machines.reduce((sum, branch) => sum + branch.count, 0),
    machines: machines.length,
  };
};

/**
 * How it is going first, then what needs the owner, every direction by how promising it is, who is
 * at work, what came of it, what follows and what ended, on one page.
 */
export function DiscoveryBoardView({
  board,
  actions,
  connected,
  open,
  go,
}: {
  readonly board: DiscoveryBoard;
  readonly actions: DiscoveryActions;
  readonly connected: boolean;
  readonly open: (ideaId: string) => void;
  readonly go: (next: DiscoverySearch) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const seen = useDiscoverySeen();
  const { through: heardThrough, mark } = useDiscoverySeen("news");
  const [text, setText] = useState("");
  const [area, setArea] = useState<string | null>(null);
  const { environmentId, projectId } = actions;
  // What is new stays marked as new until the owner leaves the page and comes back.
  const [through] = useState(() => heardThrough(environmentId, projectId));
  const newest = Date.parse(board.news[0]?.at ?? "");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- News that arrives while the page is open counts as seen for the sidebar and the next visit, and no handler runs when it does.
  useEffect(() => {
    if (Number.isFinite(newest)) mark(environmentId, projectId, newest);
  }, [newest, environmentId, projectId, mark]);
  const activity = useEnvironmentQuery(
    connected ? discoveryEnvironment.running({ environmentId, input: { projectId } }) : null,
    m,
  );
  const query = text.trim().toLowerCase();
  const areas = [...new Set(board.ideas.map((idea) => idea.area))].toSorted();
  const picked = area !== null && areas.includes(area) ? area : null;
  const filtering = query !== "" || picked !== null;
  const ideas = board.ideas.filter(
    (idea) =>
      (picked === null || idea.area === picked) && (query === "" || matchesIdea(idea, query)),
  );
  const kept = new Set(ideas.map((idea) => idea.id));
  const rows = activity.data?.running ?? [];
  const visible = rows.filter(
    (row) =>
      !filtering ||
      (row.ideaId !== undefined && kept.has(row.ideaId)) ||
      (picked === null &&
        [row.title, row.doing, row.model, row.machine].some((value) =>
          value?.toLowerCase().includes(query),
        )),
  );
  const groups = discoveryGroups(ideas);
  const mood = discoveryMood(board, through);
  const { headline } = mood;
  const asks = visible.filter((row) => row.asks);
  const titles = new Map(board.ideas.map((idea) => [idea.id, idea.title]));
  const requests = board.needs.filter(
    (need) => !filtering || (need.ideaId !== undefined && kept.has(need.ideaId)),
  );
  const needs = requests.filter((need) => need.blocks);
  const wishes = requests.filter((need) => !need.blocks);
  const feed =
    board.news.length > 0 && !filtering ? (
      <Section title={<T>What just happened</T>} count={board.news.length}>
        <DiscoveryFeed news={board.news} through={through || Infinity} open={open} />
      </Section>
    ) : null;
  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto overscroll-y-contain scrollbar-gutter-both">
      <div className="mx-auto w-full max-w-7xl space-y-5 px-2 py-5 sm:px-4">
        <Overview board={board} actions={actions} go={go} running={rows.length} />
        {filtering ? null : (
          <DiscoveryHero
            mood={mood}
            returning={through > 0}
            celebrate={
              headline !== undefined &&
              Date.parse(headline.at) > through &&
              (headline.kind === "found" || headline.heat >= 4)
            }
            {...headcount(rows)}
            actions={actions}
            open={open}
          />
        )}
        <div
          className={cn(
            "grid grid-cols-[minmax(0,1fr)] gap-6",
            feed && "@5xl:grid-cols-[minmax(0,1fr)_21rem] @5xl:grid-rows-[auto_1fr]",
          )}
        >
          <div className="space-y-6">
            {needs.length + asks.length > 0 ? (
              <Section title={<T>Needs you</T>} count={needs.length + asks.length}>
                <div className="space-y-2">
                  {needs.map((need) => (
                    <DiscoveryRequest
                      key={need.id}
                      need={need}
                      actions={actions}
                      title={need.ideaId && titles.get(need.ideaId)}
                      open={open}
                    />
                  ))}
                  {asks.map((row) => (
                    <DiscoveryQuestion key={row.id} row={row} actions={actions} />
                  ))}
                </div>
              </Section>
            ) : null}
            {board.ideas.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                <div className="min-w-0 flex-1 basis-48">
                  <Input
                    type="search"
                    size="sm"
                    value={text}
                    aria-label={gt`Search ideas`}
                    placeholder={gt`Search ideas and reasons`}
                    onChange={(event) => setText(event.target.value)}
                  />
                </div>
                {areas.length > 1 ? (
                  <Select value={picked ?? ""} onValueChange={(value) => setArea(value || null)}>
                    <SelectTrigger size="sm" className="w-auto max-w-full" aria-label={gt`Area`}>
                      <SelectValue>{picked ?? gt`All areas`}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value="">
                        <T>All areas</T>
                      </SelectItem>
                      {areas.map((name) => (
                        <SelectItem key={name} value={name}>
                          {name}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                ) : null}
                {query ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => go({ view: "history", q: text.trim() })}
                  >
                    <HistoryIcon />
                    {gt`Search earlier threads and attempts for “${{ query: text.trim() }}”`}
                  </Button>
                ) : null}
              </div>
            ) : null}
            {groups.underWay.length > 0 ? (
              <Section title={<T>Directions</T>} count={groups.underWay.length}>
                <DiscoveryDirections
                  ideas={groups.underWay}
                  board={board}
                  running={rows}
                  actions={actions}
                  open={open}
                />
              </Section>
            ) : null}
          </div>
          {feed ? <aside className="@5xl:row-span-2">{feed}</aside> : null}
          <div className="space-y-6">
            {visible.length > 0 || !filtering ? (
              <Section title={<T>Agents at work</T>} count={headcount(visible).agents}>
                {visible.length > 0 ? (
                  <DiscoveryAgents
                    board={board}
                    running={visible}
                    machines={activity.data?.machines ?? []}
                    actions={actions}
                    open={open}
                  />
                ) : (
                  <p className="px-4 text-sm text-muted-foreground" role="status">
                    {activity.error ??
                      (activity.data
                        ? gt`Nothing is running.`
                        : connected
                          ? gt`Checking what is running…`
                          : gt`Unavailable while the environment is offline.`)}
                  </p>
                )}
              </Section>
            ) : null}

            {groups.found.length > 0 ? (
              <Section
                title={<T>Verified results</T>}
                count={groups.found.length}
                note={<T>Each passed an independent check, and a search found no earlier match.</T>}
              >
                <Ideas
                  ideas={groups.found}
                  through={seen.through(environmentId, projectId)}
                  open={open}
                />
              </Section>
            ) : null}
            {groups.next.length > 0 ? (
              <Section title={<T>Up next</T>} count={groups.next.length}>
                <Ideas ideas={groups.next} open={open} />
              </Section>
            ) : null}
            {groups.waiting.length > 0 ? (
              <Section title={<T>Waiting</T>} count={groups.waiting.length}>
                <Ideas ideas={groups.waiting} open={open} />
              </Section>
            ) : null}
            {wishes.length > 0 ? (
              <Section
                title={<T>Would help</T>}
                count={wishes.length}
                folded
                forceOpen={filtering}
                note={<T>Research goes on without these. Answer the ones you like.</T>}
              >
                <div className="space-y-2">
                  {wishes.map((need) => (
                    <DiscoveryRequest
                      key={need.id}
                      need={need}
                      actions={actions}
                      title={need.ideaId && titles.get(need.ideaId)}
                      open={open}
                    />
                  ))}
                </div>
              </Section>
            ) : null}
            {groups.carried.length > 0 ? (
              <Section
                title={<T>From the previous board</T>}
                count={groups.carried.length}
                folded
                forceOpen={filtering}
                notePinned
                note={
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1 basis-60">
                      <T>
                        These were still open or were dropped without a test. When research starts,
                        the first session reads the old threads and decides what to resume, what is
                        dead and why.
                      </T>
                    </span>
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={!actions.canOperate || actions.busy}
                      onClick={() => void actions.setBoard({ sort: "skip" })}
                    >
                      <T>Keep them set aside</T>
                    </Button>
                    {board.engine.on ? null : (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={
                          !actions.canOperate ||
                          actions.busy ||
                          rows.some((row) => row.kind === "sort")
                        }
                        onClick={() => {
                          if (board.engine.researchers.length)
                            void actions.setBoard({ sort: "start" });
                          else go({ view: "settings" });
                        }}
                      >
                        <T>Review them now</T>
                      </Button>
                    )}
                  </div>
                }
              >
                <Ideas ideas={groups.carried} open={open} />
              </Section>
            ) : null}
            {groups.dead.length > 0 ? (
              <Section
                title={<T>Dead ends</T>}
                count={groups.dead.length}
                folded
                forceOpen={filtering}
              >
                <Ideas ideas={groups.dead} open={open} />
              </Section>
            ) : null}
            {groups.aside.length > 0 ? (
              <Section
                title={<T>Set aside</T>}
                count={groups.aside.length}
                folded
                forceOpen={filtering}
              >
                <Ideas ideas={groups.aside} open={open} />
              </Section>
            ) : null}
            {board.ideas.length === 0 ? (
              <p className="px-4 text-sm text-muted-foreground">
                <T>
                  No ideas yet. Add one, or start research with a goal and let a model look for
                  them.
                </T>
              </p>
            ) : filtering && ideas.length === 0 && visible.length === 0 ? (
              <p className="px-4 text-sm text-muted-foreground">
                <T>
                  No idea on the board matches. <Var>{query ? gt`Earlier threads may.` : null}</Var>
                </T>
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
