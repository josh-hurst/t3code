import type {
  DiscoveryBoard,
  DiscoveryIdea,
  DiscoveryUpdate,
  EnvironmentId,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowRightIcon,
  BanIcon,
  UnlockIcon,
  ZapIcon,
  CheckCheckIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleStopIcon,
  FlagIcon,
  FlaskConicalIcon,
  GavelIcon,
  LightbulbIcon,
  MousePointerClickIcon,
  PlusCircleIcon,
  RotateCcwIcon,
  ScanSearchIcon,
  TrendingUpIcon,
  TrophyIcon,
  Undo2Icon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { formatFullTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  DISCOVERY_ENDING_LABEL,
  discoveryOutcome,
  discoveryPreview,
  discoveryTimeline,
  type DiscoveryTimelineEntry,
} from "./discoveryBoard.logic";
import { DiscoveryStatusPill } from "./DiscoveryTile";
import { DiscoveryTalkList } from "./DiscoveryReply";

const KIND_ICON = {
  win: TrophyIcon,
  target: FlagIcon,
  breakthrough: ZapIcon,
  blocked: BanIcon,
  unblocked: UnlockIcon,
  finding: LightbulbIcon,
  evidence: ScanSearchIcon,
  failed_check: Undo2Icon,
  withdrawn: BanIcon,
  gain: TrendingUpIcon,
  step: CheckCircle2Icon,
  check: ScanSearchIcon,
  attempt: FlaskConicalIcon,
  setback: Undo2Icon,
  ended: CircleStopIcon,
  reopened: RotateCcwIcon,
  opened: PlusCircleIcon,
} as const satisfies Record<DiscoveryUpdate["kind"], unknown>;

function UpdateKind({ update }: { readonly update: DiscoveryUpdate }) {
  const m = useMessages();
  switch (update.kind) {
    case "win":
      return update.superseded ? <T>Previous win</T> : <T>Verified win</T>;
    case "target":
      return update.superseded ? (
        <T>Target reported</T>
      ) : (
        <T>Target reached · awaiting verification</T>
      );
    case "breakthrough":
      return update.superseded ? <T>Previous breakthrough</T> : <T>Breakthrough</T>;
    case "blocked":
      return update.superseded ? <T>Previous blocker</T> : <T>Blocked</T>;
    case "unblocked":
      return <T>Unblocked</T>;
    case "evidence":
      return <T>New evidence</T>;
    case "finding":
      return <T>Reported finding</T>;
    case "gain":
      return update.sequence ? <T>Small gain</T> : <T>Progress reported</T>;
    case "step":
      return (
        <>
          <T>Step completed</T>
          {!update.sequence && update.before ? ` · ${update.before}` : null}
        </>
      );
    case "check":
      return <T>Independent check recorded</T>;
    case "attempt":
      return <T>Attempt</T>;
    case "withdrawn":
      return <T>Evidence unavailable</T>;
    case "failed_check":
    case "setback":
      return <T>Setback</T>;
    case "reopened":
      return <T>Reopened</T>;
    case "opened":
      return <T>New idea</T>;
    case "ended":
      return update.how ? m(DISCOVERY_ENDING_LABEL[update.how]) : <T>Work ended</T>;
  }
}

const tone = {
  won: "text-success-foreground",
  major: "text-warning-foreground",
  blocked: "text-destructive-foreground",
  progress: "text-info-foreground",
  other: "text-muted-foreground",
};

export function DiscoveryResultMark({
  update,
  compact = false,
}: {
  readonly update: DiscoveryUpdate;
  readonly compact?: boolean;
}) {
  const Icon = KIND_ICON[update.kind];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 text-xs font-medium",
        tone[discoveryOutcome(update.kind)],
      )}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      <span className={compact ? "sr-only" : undefined}>
        <UpdateKind update={update} />
      </span>
    </span>
  );
}

function Time({ at, snapshot = false }: { readonly at: string; readonly snapshot?: boolean }) {
  const gt = useGT();
  const m = useMessages();
  const format = useClientSettings((settings) => settings.timestampFormat);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <time
            dateTime={at}
            className="relative shrink-0 text-xs font-normal text-muted-foreground tabular-nums"
          />
        }
      >
        {snapshot
          ? gt`Updated ${{ when: formatRelativeTimeLabel(at, m, now) }}`
          : formatRelativeTimeLabel(at, m, now)}
      </TooltipTrigger>
      <TooltipPopup>{formatFullTimestamp(at, format)}</TooltipPopup>
    </Tooltip>
  );
}

function OpenName({ name, open }: { readonly name: string; readonly open: () => void }) {
  return (
    <button
      type="button"
      onClick={open}
      className="cursor-pointer text-left font-semibold text-foreground outline-none after:absolute after:inset-0 after:rounded-lg hover:underline focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
    >
      {name}
    </button>
  );
}

function Evidence({ update }: { readonly update: DiscoveryUpdate }) {
  const { after, note } = update;
  const before = update.sequence ? update.before : undefined;
  return (
    <>
      {before || after ? (
        <div>
          {before && after ? (
            <>
              <span className="text-muted-foreground">{before}</span>
              <ArrowRightIcon
                aria-hidden="true"
                className="mx-1.5 inline size-3.5 text-muted-foreground"
              />
            </>
          ) : (
            before
          )}
          {after}
        </div>
      ) : null}
      {note && note !== after ? (
        <p className="m-0 mt-0.5 text-xs leading-normal text-muted-foreground">{note}</p>
      ) : null}
    </>
  );
}

function Highlight({
  update,
  fresh,
  onOpenIdea,
}: {
  readonly update: DiscoveryUpdate;
  readonly fresh: boolean;
  readonly onOpenIdea: (ideaId: string) => void;
}) {
  const Icon = KIND_ICON[update.kind];
  const group = discoveryOutcome(update.kind);
  const win = group === "won";
  return (
    <li
      className={cn(
        "relative flex items-start gap-2.5 rounded-xl border bg-card px-3 py-2.5 hover:bg-accent/40 @md/discovery:gap-3 @md/discovery:px-4",
        win && "border-success/40 bg-success/6 hover:bg-success/10",
        group === "major" && "border-warning/35 bg-warning/5 hover:bg-warning/10",
      )}
    >
      <div
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-lg",
          "bg-current/10",
          tone[group],
        )}
      >
        <Icon className="size-4.5" aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
          <span className={cn("font-semibold", tone[group])}>
            <UpdateKind update={update} />
          </span>
          {fresh ? (
            <span className="font-medium text-info-foreground">
              <T context="marks something the owner has not seen yet">New</T>
            </span>
          ) : null}
          <span className="ml-auto flex items-center gap-1">
            <Time at={update.at} snapshot={update.sequence === 0} />
            <ChevronRightIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
          </span>
        </div>
        <h3 className={cn("m-0 mt-0.5 leading-snug", win ? "text-lg" : "text-base")}>
          <OpenName name={update.name} open={() => onOpenIdea(update.ideaId)} />
        </h3>
        <div className="mt-0.5 text-sm leading-snug [&>p]:line-clamp-2">
          <Evidence update={update} />
        </div>
      </div>
    </li>
  );
}

function Report({
  ideas,
  onOpenIdea,
}: {
  readonly ideas: ReadonlyArray<DiscoveryIdea>;
  readonly onOpenIdea: (id: string) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const first = ideas[0];
  if (!first) return null;
  if (ideas.length === 1) {
    return (
      <div className="relative px-4 py-3 hover:bg-accent/40">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <DiscoveryStatusPill status={first.status} />
          <span className="min-w-0 flex-1 text-xs text-muted-foreground">{first.name}</span>
          <Time at={first.updatedAt} />
        </div>
        <h3 className="m-0 mt-1.5 text-sm leading-snug">
          <OpenName
            name={first.headline ?? first.detail ?? first.name}
            open={() => onOpenIdea(first.id)}
          />
        </h3>
        {first.headline && first.detail ? (
          <p className="m-0 mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
            {first.detail}
          </p>
        ) : null}
      </div>
    );
  }
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full cursor-pointer items-center gap-2 px-4 py-3 text-left outline-none hover:bg-accent/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <DiscoveryStatusPill status={first.status} />
            {gt`${{ count: ideas.length }} ideas with the same report`}
          </span>
          <span className="mt-1.5 block text-sm font-semibold">
            {first.headline ?? first.detail}
          </span>
        </span>
        <Time at={first.updatedAt} />
        <Chevron className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
      {open ? (
        <ul className="m-0 list-none px-4 pb-2">
          {ideas.map((idea) => (
            <li
              key={idea.id}
              className="relative flex items-baseline justify-between gap-3 rounded-lg px-2 py-1.5 text-xs hover:bg-accent/40"
            >
              <OpenName name={idea.name} open={() => onOpenIdea(idea.id)} />
              <Time at={idea.updatedAt} />
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

function UpdateRow({
  update,
  attempts = 1,
  onOpenIdea,
}: {
  readonly update: DiscoveryUpdate;
  readonly attempts?: number;
  readonly onOpenIdea?: (ideaId: string) => void;
}) {
  const gt = useGT();
  const Icon = KIND_ICON[update.kind];
  const color = update.superseded
    ? tone.other
    : update.kind === "setback"
      ? tone.blocked
      : tone[discoveryOutcome(update.kind)];
  return (
    <div className={cn("relative flex gap-2.5", onOpenIdea && "px-4 py-2.5 hover:bg-accent/40")}>
      <Icon aria-hidden="true" className={cn("mt-0.5 size-4 shrink-0", color)} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className={cn("text-xs font-semibold", color)}>
            {attempts > 1 ? gt`${{ count: attempts }} attempts` : <UpdateKind update={update} />}
          </span>
          {onOpenIdea ? (
            <OpenName name={update.name} open={() => onOpenIdea(update.ideaId)} />
          ) : null}
          <span className="ml-auto">
            <Time at={update.at} />
          </span>
        </div>
        <div className="mt-0.5 leading-relaxed">
          <Evidence update={update} />
        </div>
      </div>
    </div>
  );
}

function TimelineRow({
  environmentId,
  entry,
  board,
  onOpenIdea,
}: {
  readonly environmentId: EnvironmentId;
  readonly entry: DiscoveryTimelineEntry;
  readonly board: DiscoveryBoard;
  readonly onOpenIdea: (ideaId: string) => void;
}) {
  if (entry.type === "update")
    return <UpdateRow update={entry.update} attempts={entry.attempts} onOpenIdea={onOpenIdea} />;
  if (entry.type === "report") return <Report ideas={entry.ideas} onOpenIdea={onOpenIdea} />;
  if (entry.type === "talk") {
    const topic = entry.talk.ideaId
      ? board.ideas.find((idea) => idea.id === entry.talk.ideaId)?.name
      : board.goals.find((goal) => goal.id === entry.talk.goalId)?.name;
    return (
      <div className="px-4 py-3">
        {topic ? <h3 className="m-0 mb-1 font-semibold">{topic}</h3> : null}
        <DiscoveryTalkList environmentId={environmentId} lines={[entry.talk]} />
      </div>
    );
  }
  const answered = entry.type === "answered";
  const ideaId = answered ? entry.answered.ideaId : entry.decided.ideaId;
  const name = board.ideas.find((idea) => idea.id === ideaId)?.name;
  const Icon = answered ? MousePointerClickIcon : GavelIcon;
  const note = answered ? entry.answered.question : entry.decided.reason;
  return (
    <div className={cn("relative flex gap-2.5 px-4 py-2.5", name && "hover:bg-accent/40")}>
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          {name && ideaId ? <OpenName name={name} open={() => onOpenIdea(ideaId)} /> : null}
          <span className="text-xs text-muted-foreground">
            {answered ? <T>You answered</T> : <T>Agent decision</T>}
          </span>
          <span className="ml-auto">
            <Time at={entry.at} />
          </span>
        </div>
        <p className="m-0 mt-0.5">{answered ? entry.answered.answer : entry.decided.text}</p>
        {note ? <p className="m-0 mt-0.5 text-xs text-muted-foreground">{note}</p> : null}
      </div>
    </div>
  );
}

const INITIAL_ROWS = 10;

export function DiscoveryTimeline({
  picked,
  setPicked,
  environmentId,
  board,
  news,
  through,
  onSeen,
  onOpenIdea,
}: {
  readonly environmentId: EnvironmentId;
  readonly board: DiscoveryBoard;
  readonly news: ReadonlyArray<DiscoveryUpdate>;
  readonly picked: string | undefined;
  readonly setPicked: (outcome: string | undefined) => void;
  readonly through: number;
  readonly onSeen: () => void;
  readonly onOpenIdea: (ideaId: string) => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useState("all");
  const [limit, setLimit] = useState(INITIAL_ROWS);
  const groups = [
    { key: "won", label: gt`Verified wins`, Icon: TrophyIcon },
    { key: "major", label: gt`Major advances`, Icon: ZapIcon },
    { key: "progress", label: gt`Progress`, Icon: TrendingUpIcon },
    { key: "blocked", label: gt`Blocked`, Icon: BanIcon },
  ] as const;
  const options = groups.map((group) => ({
    ...group,
    items: news.filter((update) => discoveryOutcome(update.kind) === group.key),
  }));
  const selected = options.find((group) => group.key === picked && group.items.length);
  const entries = discoveryTimeline(board);
  const fresh = news.filter((change) => change.sequence > through);
  const highlights = selected ? selected.items : fresh;
  const preview = discoveryPreview(fresh);
  const shown = expanded || selected ? highlights : preview;
  const featured = new Set(shown.map((change) => change.sequence));
  const activity = entries.filter((entry) => {
    if (filter === "choices") return entry.type === "decided" || entry.type === "answered";
    if (filter === "messages") return entry.type === "talk";
    if (entry.type === "update" && featured.has(entry.update.sequence)) return false;
    if (filter === "work") return entry.type === "update" || entry.type === "report";
    return true;
  });
  const choice = {
    all: gt`Everything`,
    work: gt`Research`,
    choices: gt`Decisions`,
    messages: gt`Messages`,
  };
  return (
    <div className="flex min-w-0 flex-col gap-5 wrap-anywhere">
      {news.length > 0 ? (
        <div
          role="group"
          aria-label={gt`Filter highlights by outcome`}
          className="grid grid-cols-2 gap-1.5 @lg/discovery:grid-cols-4"
        >
          {options.map(({ key, label, Icon, items }) => {
            const active = selected?.key === key;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                disabled={!items.length}
                onClick={() => setPicked(active ? undefined : key)}
                className={cn(
                  "flex min-w-0 items-center gap-1.5 rounded-lg border bg-card px-2.5 py-2 text-left outline-none enabled:cursor-pointer enabled:hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-ring @lg/discovery:flex-col @lg/discovery:items-start @lg/discovery:gap-1 @lg/discovery:px-3 @lg/discovery:py-2.5",
                  active && "border-current bg-current/5",
                  items.length ? tone[key] : tone.other,
                )}
              >
                <span className="flex shrink-0 items-center gap-1.5 @lg/discovery:w-full @lg/discovery:gap-2">
                  <Icon className="size-4" aria-hidden="true" />
                  <span className="text-lg leading-5 font-semibold tabular-nums">
                    {items.length}
                  </span>
                  {items.some((item) => item.sequence > through) ? (
                    <span
                      className="ml-auto hidden size-1.5 rounded-full bg-current @lg/discovery:block"
                      aria-hidden="true"
                    />
                  ) : null}
                </span>
                <span className="text-xs font-medium">{label}</span>
              </button>
            );
          })}
        </div>
      ) : null}
      {highlights.length > 0 ? (
        <section>
          <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className="m-0 text-sm font-semibold" role="status">
              {selected ? selected.label : gt`New since you checked · ${{ count: fresh.length }}`}
            </h2>
            <div className="ml-auto">
              {selected ? (
                <Button size="xs" variant="ghost" onClick={() => setPicked(undefined)}>
                  <T>Show all updates</T>
                </Button>
              ) : (
                <Button size="xs" variant="ghost" onClick={onSeen}>
                  <CheckCheckIcon />
                  <T>Mark all as seen</T>
                </Button>
              )}
            </div>
          </div>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {shown.map((update) => (
              <Highlight
                key={update.ideaId}
                update={update}
                fresh={!!selected && update.sequence > through}
                onOpenIdea={onOpenIdea}
              />
            ))}
          </ul>
          {!selected && highlights.length > preview.length ? (
            <div className="mt-2">
              <Button variant="ghost" size="xs" onClick={() => setExpanded(!expanded)}>
                {expanded ? (
                  <T>Show less</T>
                ) : (
                  gt`Show all ${{ count: highlights.length }} highlights`
                )}
              </Button>
            </div>
          ) : null}
        </section>
      ) : null}

      {selected || entries.length === 0 || (activity.length === 0 && filter === "all") ? null : (
        <section>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
              <h2 className="m-0 text-sm font-semibold">
                <T>Latest activity</T>
              </h2>
              {fresh.length === 0 && news.length > 0 ? (
                <span
                  role="status"
                  className="inline-flex items-center gap-1 text-xs text-muted-foreground"
                >
                  <CheckCheckIcon aria-hidden="true" className="size-3.5" />
                  <T>No new highlights</T>
                </span>
              ) : null}
            </div>
            <Select
              value={filter}
              onValueChange={(value) => {
                setFilter(value ?? "all");
                setLimit(INITIAL_ROWS);
              }}
            >
              <SelectTrigger size="sm" className="w-auto" aria-label={gt`Filter activity`}>
                <SelectValue>{choice[filter as keyof typeof choice]}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {Object.entries(choice).map(([key, value]) => (
                  <SelectItem key={key} value={key}>
                    {value}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
          {activity.length === 0 ? (
            <p className="m-0 text-xs text-muted-foreground">
              <T>No recent activity matches this filter.</T>
            </p>
          ) : (
            <ol className="m-0 list-none divide-y overflow-hidden rounded-xl border bg-card p-0">
              {activity.slice(0, limit).map((entry) => (
                <li key={entry.key}>
                  <TimelineRow
                    environmentId={environmentId}
                    board={board}
                    entry={entry}
                    onOpenIdea={onOpenIdea}
                  />
                </li>
              ))}
            </ol>
          )}
          {activity.length > limit ? (
            <div className="mt-2">
              <Button variant="ghost" size="sm" onClick={() => setLimit(limit + INITIAL_ROWS)}>
                <ChevronDownIcon />
                <T>Show earlier activity</T>
              </Button>
            </div>
          ) : null}
        </section>
      )}

      {entries.length === 0 && news.length === 0 ? (
        <p className="m-0 rounded-xl border border-dashed px-4 py-4 text-sm text-muted-foreground">
          {board.ideas.length === 0 ? (
            <T>
              Start a thread in this project and give the agent a problem. Its ideas and results
              will appear here.
            </T>
          ) : (
            <T>Nothing has been recorded yet. Results show here as agents record them.</T>
          )}
        </p>
      ) : null}
    </div>
  );
}

export function DiscoveryIdeaHistory({
  updates,
}: {
  readonly updates: ReadonlyArray<DiscoveryUpdate>;
}): ReactNode {
  return (
    <ol className="m-0 flex list-none flex-col gap-3 p-0">
      {updates.map((update) => (
        <li key={update.sequence}>
          <UpdateRow update={update} />
        </li>
      ))}
    </ol>
  );
}
