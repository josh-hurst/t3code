import type {
  DiscoveryAgent,
  DiscoveryAgents as Agents,
  DiscoveryBranch,
} from "@t3tools/client-runtime/state/discovery";
import {
  discoveryAgentsByMachine,
  discoveryAgentsByTopic,
} from "@t3tools/client-runtime/state/discovery";
import type {
  DiscoveryBoard,
  DiscoveryMachineLoad,
  DiscoveryRunning,
  EnvironmentId,
} from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { ArrowUpRightIcon, MonitorIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { useEnvironmentIdentities } from "../../state/environments";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { Button } from "../ui/button";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { kindLabel } from "./discoveryBoard.logic";
import { ConversationLink } from "./DiscoveryConversations";
import { AttentionDial } from "./DiscoveryDial";
import type { DiscoveryActions } from "./useDiscoveryActions";

/** What a row links to and where its thread is. */
interface Place {
  readonly actions: DiscoveryActions;
  readonly open: (ideaId: string) => void;
  /** The name of a machine, for a list that does not already sort by it. */
  readonly machine: ((id: EnvironmentId | undefined) => string) | undefined;
}

const HELPERS_SHOWN = 4;
const BUSY_PERCENT = 85;

function ThreadLink({
  actions,
  threadId,
  environmentId,
  title,
}: {
  readonly actions: DiscoveryActions;
  readonly threadId: DiscoveryRunning["threadId"];
  readonly environmentId: EnvironmentId | undefined;
  readonly title: string;
}) {
  if (threadId === undefined) return null;
  return (
    <ConversationLink
      via={actions.environmentId}
      environmentId={environmentId ?? actions.environmentId}
      id={threadId}
      title={title}
      className="flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground"
    >
      <T>Thread</T>
      <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
    </ConversationLink>
  );
}

function Helpers({
  helpers,
  place,
}: {
  readonly helpers: ReadonlyArray<DiscoveryAgent>;
  readonly place: Place;
}) {
  const gt = useGT();
  const [all, setAll] = useState(false);
  if (helpers.length === 0) return null;
  return (
    <ul className="mt-1.5 ml-[3px] space-y-1.5 border-l border-border pl-3.5">
      {helpers.slice(0, all ? undefined : HELPERS_SHOWN).map(({ helper, helpers: below }) => {
        const { id, title, model, doing, threadId, environmentId } = helper;
        const details = [
          model ? formatModelSlugName(model) : null,
          environmentId === undefined ? null : place.machine?.(environmentId),
        ].filter(Boolean);
        return (
          <li
            key={id}
            className="relative before:absolute before:top-2 before:-left-3.5 before:h-px before:w-2.5 before:bg-border"
          >
            <div className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 wrap-anywhere">
                {title}
                {details.length > 0 ? (
                  <span className="text-xs text-muted-foreground"> · {details.join(" · ")}</span>
                ) : null}
              </span>
              <ThreadLink
                actions={place.actions}
                threadId={threadId}
                environmentId={environmentId}
                title={title}
              />
            </div>
            {doing ? (
              <p className="line-clamp-1 text-xs text-muted-foreground wrap-anywhere">{doing}</p>
            ) : null}
            <Helpers helpers={below} place={place} />
          </li>
        );
      })}
      {helpers.length > HELPERS_SHOWN && !all ? (
        <li className="-ml-2">
          <Button size="xs" variant="ghost-muted" onClick={() => setAll(true)}>
            {gt`Show ${{ count: helpers.length - HELPERS_SHOWN }} more`}
          </Button>
        </li>
      ) : null}
    </ul>
  );
}

function AgentRow({ agent, place }: { readonly agent: Agents; readonly place: Place }) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const { row, helpers } = agent;
  const { ideaId, asks, idle, unreachable, windingDown } = row;
  const kind = m(kindLabel[row.kind]);
  const title = row.title || kind;
  const state = asks
    ? gt`Asks you something`
    : unreachable
      ? gt`Machine did not answer, may still be running`
      : windingDown
        ? gt`Finishing up`
        : idle
          ? gt`Open but not working`
          : null;
  const details = [
    state,
    row.title ? kind : null,
    row.model ? formatModelSlugName(row.model) : null,
    row.effort,
    place.machine?.(row.environmentId),
  ];
  return (
    <li className="px-4 py-2.5 text-sm">
      <div className="flex items-baseline gap-2">
        <span
          aria-hidden="true"
          className={cn(
            "size-[7px] shrink-0 -translate-y-px rounded-full",
            asks
              ? "bg-warning"
              : idle || unreachable
                ? "border border-muted-foreground/60"
                : "bg-success",
          )}
        />
        <span className="min-w-0 flex-1 font-medium wrap-anywhere">
          {ideaId ? (
            <button
              type="button"
              onClick={() => place.open(ideaId)}
              className="cursor-pointer text-left underline-offset-2 hover:underline"
            >
              {title}
            </button>
          ) : (
            title
          )}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {formatDuration(now - Date.parse(row.startedAt), m)}
        </span>
        <ThreadLink
          actions={place.actions}
          threadId={row.threadId}
          environmentId={row.environmentId}
          title={title}
        />
      </div>
      <div className="pl-3.75">
        {row.doing ? (
          <p className="line-clamp-2 text-foreground/80 wrap-anywhere">{row.doing}</p>
        ) : null}
        <p className="text-xs text-muted-foreground wrap-anywhere">
          {details.filter(Boolean).join(" · ")}
        </p>
      </div>
      <Helpers helpers={helpers} place={place} />
    </li>
  );
}

/** How much of everyone at work is on this branch. */
function Share({ count, total }: { readonly count: number; readonly total: number }) {
  return (
    <span
      aria-hidden="true"
      className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-muted-foreground/15"
    >
      <span
        className="block h-full rounded-full bg-primary"
        style={{ width: `${total === 0 ? 0 : Math.round((count / total) * 100)}%` }}
      />
    </span>
  );
}

export function AgentCount({ count }: { readonly count: number }) {
  const gt = useGT();
  return count === 0
    ? gt`Nobody at work`
    : gt`${plural({ count }, { one: part`1 agent`, other: part`${{ count }} agents` })}`;
}

/** What to call a machine that agents of `here` work on. Undefined is `here` itself. */
export function useMachineName(here: EnvironmentId, running: ReadonlyArray<DiscoveryRunning>) {
  const gt = useGT();
  const linked = useLinkedEnvironments(here);
  const identities = useEnvironmentIdentities();
  return (id: EnvironmentId | undefined) =>
    identities.find((one) => one.environmentId === (id ?? here))?.label ??
    (id === undefined ? gt`This machine` : linked.get(id)) ??
    running.find((row) => row.environmentId === id)?.machine ??
    gt`Linked machine`;
}

function MachineLoad({ load }: { readonly load: DiscoveryMachineLoad }) {
  const gt = useGT();
  const cpu = load.cpuUsedPercent === null ? null : Math.round(load.cpuUsedPercent);
  const free = Math.round(load.memoryAvailableGb);
  const total = Math.round(load.memoryTotalGb);
  return (
    <span className="text-xs text-muted-foreground tabular-nums">
      {cpu === null ? null : (
        <>
          <span className={cn(cpu >= BUSY_PERCENT && "font-medium text-warning-foreground")}>
            {gt`Processor ${{ percent: cpu }}%`}
          </span>
          {" · "}
        </>
      )}
      <span className={cn(free < total * 0.1 && "font-medium text-warning-foreground")}>
        {gt`${{ free }} of ${{ total }} GB memory free`}
      </span>
    </span>
  );
}

function Branch({
  branch,
  total,
  name,
  icon,
  extra,
  place,
}: {
  readonly branch: DiscoveryBranch;
  readonly total: number;
  readonly name: string;
  readonly icon?: ReactNode;
  readonly extra?: ReactNode;
  readonly place: Place;
}) {
  const { agents, count } = branch;
  return (
    <section className="overflow-hidden rounded-xl border bg-card">
      <h3 className="flex flex-wrap items-center gap-x-3 gap-y-1.5 bg-muted/40 px-4 py-2 text-sm">
        <span className="flex min-w-0 flex-1 basis-40 items-center gap-2 font-semibold wrap-anywhere">
          {icon}
          {name}
        </span>
        {extra}
        <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground tabular-nums">
          <Share count={count} total={total} />
          <AgentCount count={count} />
        </span>
      </h3>
      {agents.length > 0 ? (
        <ul className="divide-y divide-border/60 border-t">
          {agents.map((agent) => (
            <AgentRow key={agent.row.id} agent={agent} place={place} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** Who is at work, who started them and where, by machine or by what they work on. */
export function DiscoveryAgents({
  board,
  running,
  machines,
  actions,
  open,
}: {
  readonly board: DiscoveryBoard;
  readonly running: ReadonlyArray<DiscoveryRunning>;
  readonly machines: ReadonlyArray<DiscoveryMachineLoad>;
  readonly actions: DiscoveryActions;
  readonly open: (ideaId: string) => void;
}) {
  const gt = useGT();
  const [by, setBy] = useState<"machine" | "topic">("machine");
  const machineName = useMachineName(actions.environmentId, running);
  const occupied =
    by === "machine"
      ? discoveryAgentsByMachine(running, machines)
      : discoveryAgentsByTopic(running, board.ideas);
  // A topic nobody works on is listed too, or it could not be turned up from here.
  const quiet =
    by === "machine"
      ? []
      : [...new Set(board.ideas.flatMap((idea) => (idea.ending || idea.carried ? [] : idea.area)))]
          .filter((area) => !occupied.some((branch) => branch.key === area))
          .toSorted()
          .map((area): DiscoveryBranch => ({ key: area, agents: [], count: 0 }));
  const total = occupied.reduce((sum, branch) => sum + branch.count, 0);
  const place: Place = { actions, open, machine: by === "machine" ? undefined : machineName };
  return (
    <div className="space-y-2">
      <div className="px-4">
        <ToggleGroup
          aria-label={gt`Group agents by`}
          value={[by]}
          onValueChange={([next]) => {
            if (next === "machine" || next === "topic") setBy(next);
          }}
        >
          <Toggle value="machine">
            <T>By machine</T>
          </Toggle>
          <Toggle value="topic">
            <T>By topic</T>
          </Toggle>
        </ToggleGroup>
      </div>
      {[...occupied, ...quiet].map((branch) => {
        const { key, load } = branch;
        const shared = { branch, total, place };
        if (by === "machine") {
          return (
            <Branch
              key={key ?? ""}
              {...shared}
              name={machineName(branch.agents[0]?.row.environmentId)}
              icon={
                <MonitorIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              }
              extra={load ? <MachineLoad load={load} /> : null}
            />
          );
        }
        return (
          <Branch
            key={key ?? ""}
            {...shared}
            name={key ?? gt`Not tied to an idea`}
            extra={
              key === undefined ? null : (
                <AttentionDial
                  name={key}
                  value={board.engine.attention?.[key] ?? "normal"}
                  canOperate={actions.canOperate}
                  change={(to) => actions.tune.area(key, to)}
                />
              )
            }
          />
        );
      })}
    </div>
  );
}
