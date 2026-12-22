import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type {
  DiscoveryBoard,
  DiscoveryMissionJob,
  DiscoveryMissions as MissionSnapshot,
  EnvironmentId,
  ThreadId,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { ArrowRightIcon, CircleAlertIcon, RefreshCwIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { discoveryEnvironment } from "../../state/discovery";
import { useEnvironmentQuery } from "../../state/query";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { ConversationLink, useDiscoveryConversations } from "./DiscoveryConversations";
import { Button } from "../ui/button";
import {
  DISCOVERY_STATUS_LABEL,
  discoveryMissionRows,
  discoveryMemberKey,
  type DiscoveryMember,
} from "./discoveryBoard.logic";

type Paired = Extract<MissionSnapshot, { source: "paired" }>;
type Assignment = {
  readonly id: ThreadId;
  readonly title: string;
  readonly environmentId: EnvironmentId;
  readonly model: string;
  readonly machine?: string | undefined;
};

function AssignmentLink({
  worker,
  via,
}: {
  readonly worker: Assignment;
  readonly via: EnvironmentId;
}) {
  return (
    <ConversationLink
      via={via}
      environmentId={worker.environmentId}
      id={worker.id}
      className="block max-w-full truncate text-xs underline-offset-2 hover:underline focus-visible:underline"
      title={worker.title}
    >
      {worker.title}{" "}
      <span className="text-muted-foreground">
        · {[worker.machine, worker.model].filter(Boolean).join(" · ")}
      </span>
    </ConversationLink>
  );
}

function Proposals({ snapshot, now }: { readonly snapshot: Paired; readonly now: number }) {
  const gt = useGT();
  const m = useMessages();
  const actual = { reserved: gt`Reserved`, skipped: gt`Skipped`, held: gt`Held` };
  const proposal = {
    diagnose: gt`Change the test`,
    prefer: gt`Check first`,
    hold: gt`Keep on hold`,
    wait: gt`Wait for capacity`,
    continue: gt`Proceed`,
  };
  const [latest] = snapshot.decisions;
  if (!latest) return null;
  const suggested =
    latest.options.find((o) => o.proposal === "prefer") ??
    latest.options.find((o) => o.proposal === "diagnose");
  return (
    <details key={latest.at} className="rounded-lg border">
      <summary className="cursor-pointer px-3 py-2 font-medium">
        <T>Why these experiments?</T>{" "}
        <span
          className={cn(
            "text-xs font-normal [overflow-wrap:anywhere]",
            suggested ? "text-info-foreground" : "text-muted-foreground",
          )}
        >
          {suggested
            ? gt`Proposed · ${{ action: proposal[suggested.proposal] }} · ${{ name: suggested.key }}`
            : gt`Choices and alternatives`}
        </span>
      </summary>
      <div className="space-y-1 px-3 pb-2">
        <p className="mb-2 text-xs text-muted-foreground">
          <T>Proposals are for comparison only. They never launch work or change priorities.</T>
        </p>
        {snapshot.decisions.map((decision, index) => (
          <details key={decision.at} open={index === 0 || undefined}>
            <summary className="cursor-pointer py-1 text-xs text-muted-foreground">
              {index === 0 ? gt`Latest allocation` : gt`Earlier allocation`} ·{" "}
              {formatRelativeTimeLabel(decision.at, m, now)} · {decision.options.length}/
              {decision.total}
            </summary>
            <div className="divide-y">
              {decision.options.map((row) => (
                <div
                  key={row.key}
                  className="grid gap-x-4 gap-y-1 py-2 [overflow-wrap:anywhere] @xl/discovery:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
                >
                  <div>
                    <div className="font-medium">{row.key}</div>
                    <div className="text-xs text-muted-foreground">{actual[row.actual]}</div>
                  </div>
                  <div>
                    <span className="font-medium">{proposal[row.proposal]}</span>
                    <div className="text-xs text-muted-foreground">{row.reason}</div>
                    {row.skipped && row.skipped !== row.reason ? (
                      <div className="text-xs">{row.skipped}</div>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </details>
        ))}
      </div>
    </details>
  );
}

function Queue({
  snapshot,
  environmentId,
  now,
  byId,
}: {
  readonly snapshot: Paired;
  readonly environmentId: EnvironmentId;
  readonly now: number;
  readonly byId: ReadonlyMap<string, DiscoveryMember>;
}) {
  const gt = useGT();
  const m = useMessages();
  const state = {
    offered: gt`Awaiting receipt`,
    draining: gt`Stop unconfirmed`,
    running: gt`Running`,
    uncertain: gt`Unconfirmed`,
    completed: gt`Completed`,
    cancelled: gt`Cancelled`,
    interrupted: gt`Interrupted`,
    excluded: gt`Excluded`,
    failed: gt`Failed`,
  };
  const strategy = {
    exploration: gt`Exploration`,
    invention: gt`Invention`,
    persistence: gt`Persistence`,
  };
  const others = Object.values(snapshot.decisions[0]?.otherCharges ?? {}).reduce(
    (sum, n) => sum + n,
    0,
  );
  const charged = snapshot.jobs.filter((job) => job.charged);
  const held = snapshot.holds.filter(
    (hold) =>
      !charged.some(
        (j) => j.key === hold.key || j.blocker === hold.reason || j.withdrawn === hold.reason,
      ),
  );
  const visible = (job: DiscoveryMissionJob) => {
    const thread = job.threadId
      ? byId.get(
          discoveryMemberKey({
            id: job.threadId,
            environmentId: job.environmentId ?? environmentId,
          }),
        )
      : undefined;
    return (
      <li key={job.key} className="py-2 [overflow-wrap:anywhere]">
        <div className="flex min-w-0 items-center justify-between gap-3">
          <div className="min-w-0">
            {job.threadId ? (
              <AssignmentLink
                via={environmentId}
                worker={{
                  id: job.threadId,
                  title: thread?.title ?? job.key,
                  machine: thread?.machine,
                  model: job.model,
                  environmentId: job.environmentId ?? environmentId,
                }}
              />
            ) : (
              <span>
                {job.key} · {job.model}
              </span>
            )}
          </div>
          <span className="shrink-0 text-xs text-muted-foreground">
            {state[job.state]} · {formatRelativeTimeLabel(job.at, m, now)}
          </span>
        </div>
        {job.taskId || job.runId ? (
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">
              {job.key} · {strategy[job.strategy]}
            </summary>
            {job.taskId ? (
              <div>
                <T>Task ID</T> · <code className="select-all">{job.taskId}</code>
              </div>
            ) : null}
            {job.runId ? (
              <div>
                <T>Run ID</T> · <code className="select-all">{job.runId}</code>
              </div>
            ) : null}
          </details>
        ) : null}
        {job.blocker || job.withdrawn ? (
          <p className="text-xs text-warning-foreground">{job.blocker ?? job.withdrawn}</p>
        ) : null}
        {job.evidence ? (
          <p className="text-xs text-muted-foreground">
            {job.withdrawn ? (
              <>
                <T>Historical result</T> ·{" "}
              </>
            ) : null}
            {job.evidence}
          </p>
        ) : null}
      </li>
    );
  };
  const recent = snapshot.jobs.filter((job) => !job.charged);
  const count = snapshot.capacity.reduce((sum, entry) => sum + entry.charged, 0);
  const unresolved =
    snapshot.unconfirmed ??
    charged.filter(
      (job) => job.state === "uncertain" || job.state === "draining" || job.state === "offered",
    ).length;
  return (
    <div className="space-y-2">
      {others > 0 ? (
        <p className="text-xs text-muted-foreground">
          {gt`Other reservations at last allocation · ${{ count: others }}`}
        </p>
      ) : null}
      {held.length > 0 ? (
        <details className="rounded-lg border border-warning/25 bg-warning/5 px-3 py-2">
          <summary className="cursor-pointer font-medium text-warning-foreground">
            <T>Queue holds</T> · {held.length} · {held[0]?.reason}
          </summary>
          <ul className="divide-y text-xs">
            {held.map(({ key, reason }) => (
              <li key={key} className="py-1.5 [overflow-wrap:anywhere]">
                <strong>{key}</strong> · {reason}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <details className="rounded-lg border px-3 py-2">
        <summary className="cursor-pointer text-xs [overflow-wrap:anywhere]">
          <strong className="mr-4 font-medium">
            <T>Still charged</T> · {count}
          </strong>
          {snapshot.capacity.map(({ strategy: track, charged: reserved, limit }) => (
            <span key={track} className="mr-4 inline-block whitespace-nowrap text-muted-foreground">
              {strategy[track]}{" "}
              <strong className="text-foreground tabular-nums">
                {reserved}/{limit}
              </strong>
            </span>
          ))}
          {snapshot.paused ? (
            <span className="mr-3 font-medium text-warning-foreground">
              <T>Dispatch paused</T>
            </span>
          ) : null}
          {unresolved ? (
            <span className="font-medium text-warning-foreground">
              <T>Unconfirmed</T> · {unresolved}
            </span>
          ) : null}
        </summary>
        {count > charged.length ? (
          <div className="text-xs text-muted-foreground">
            <T>Assignment</T> · {charged.length}/{count}
          </div>
        ) : null}
        <ul className="divide-y">{charged.map(visible)}</ul>
        {recent.length ? (
          <details className="mt-1">
            <summary className="cursor-pointer text-xs text-muted-foreground">
              <T>Recent assignments</T> · {recent.length}/{snapshot.total - count}
            </summary>
            <ul className="divide-y">{recent.map(visible)}</ul>
          </details>
        ) : null}
      </details>
      <Proposals snapshot={snapshot} now={now} />
    </div>
  );
}

export function DiscoveryMissions({
  board,
  threads,
  members,
  environmentId,
  onOpenIdea,
}: {
  readonly environmentId: EnvironmentId;
  readonly board: DiscoveryBoard;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly members: ReadonlySet<ThreadId>;
  readonly onOpenIdea: (ideaId: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const { projectId } = board;
  const source = useEnvironmentQuery(
    discoveryEnvironment.missions({ environmentId, input: { projectId } }),
    m,
  );
  const directory = useDiscoveryConversations(environmentId, board, threads);
  const [limit, setLimit] = useState(18);
  const conversations = [...directory.local.values(), ...directory.remote.values()];
  const working = conversations.filter(
    (thread) =>
      thread.status === "running" &&
      thread.role !== "side_chat" &&
      (thread.environmentId !== environmentId ||
        members.has(thread.id) ||
        directory.assigned.has(thread.id)),
  );
  // A receipt or an assignment can change without producing a scientific update.
  const activeIds = JSON.stringify(working.map(discoveryMemberKey).sort());
  const previous = useRef({ board, activeIds });
  const refresh = source.refresh;
  const refreshDirectory = directory.refreshLocal;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronize both snapshots with server events, including events received during a read.
  useEffect(() => {
    if (
      source.isPending ||
      directory.isPending ||
      (previous.current.board === board && previous.current.activeIds === activeIds)
    )
      return;
    previous.current = { board, activeIds };
    refresh();
    refreshDirectory();
  }, [
    previous,
    board,
    activeIds,
    refresh,
    refreshDirectory,
    source.isPending,
    directory.isPending,
  ]);
  const snapshot = !source.error && source.data?.source === "paired" ? source.data : null;
  const byId = new Map(conversations.map((thread) => [discoveryMemberKey(thread), thread]));
  const assignments = new Map<string, Assignment[]>();
  const unmatched: Assignment[] = [];
  const seen = new Set(
    snapshot?.jobs.flatMap((job) =>
      job.charged && job.threadId
        ? [
            discoveryMemberKey({
              id: job.threadId,
              environmentId: job.environmentId ?? environmentId,
            }),
          ]
        : [],
    ),
  );
  const supervisors = new Set(
    board.goals.flatMap((goal) => [goal.leadThreadId, goal.deputyThreadId]),
  );
  const open = new Set(board.ideas.map((idea) => idea.id));
  for (const thread of working) {
    if (seen.has(discoveryMemberKey(thread))) continue;
    const worker = {
      id: thread.id,
      title: thread.title,
      model: thread.model ?? "",
      machine: thread.machine,
      environmentId: thread.environmentId,
    };
    // Participation is historical. It cannot put a busy supervisor on every card they have touched.
    const related = thread.ideaIds;
    const id = related?.length === 1 ? related[0] : undefined;
    if (!id || supervisors.has(thread.id) || !open.has(id)) {
      unmatched.push(worker);
      continue;
    }
    const current = assignments.get(id) ?? [];
    current.push(worker);
    assignments.set(id, current);
  }
  const rows = discoveryMissionRows(board, snapshot?.jobs ?? [], assignments);
  const unavailable = !!source.error || source.data?.source === "unavailable";
  return (
    <section aria-label={gt`Missions`} className="space-y-3">
      <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
        <span
          className={cn("min-w-0 flex-1", unavailable && "text-warning-foreground")}
          role="status"
        >
          {unavailable
            ? gt`Queue unavailable. Capacity is unknown.`
            : snapshot
              ? gt`Queue snapshot · ${{ when: formatRelativeTimeLabel(snapshot.asOf, m, now) }}`
              : source.isPending
                ? gt`Reading assignments…`
                : gt`Board and threads only. Pair a coordinator to see reservations and proposed choices.`}
        </span>
        <Button
          size="xs"
          variant="ghost"
          disabled={source.isPending || directory.isPending}
          onClick={() => {
            source.refresh();
            directory.refresh();
          }}
        >
          <RefreshCwIcon />
          <T>Refresh</T>
        </Button>
      </div>
      {snapshot ? (
        <Queue snapshot={snapshot} environmentId={environmentId} now={now} byId={byId} />
      ) : null}
      {unmatched.length ? (
        <details>
          <summary className="cursor-pointer text-xs text-muted-foreground">
            <T>Other active threads</T> · {unmatched.length}
          </summary>
          <div className="mt-1 grid min-w-0 gap-1.5 @lg/discovery:grid-cols-2">
            {unmatched.map((worker) => (
              <AssignmentLink
                via={environmentId}
                key={discoveryMemberKey(worker)}
                worker={worker}
              />
            ))}
          </div>
        </details>
      ) : null}
      {rows.length ? (
        <div className="divide-y border-y">
          <div
            aria-hidden="true"
            className="hidden grid-cols-[1fr_1.1fr_1.35fr] gap-x-5 bg-muted/35 px-3 py-2 text-xs font-medium text-muted-foreground @2xl/discovery:grid"
          >
            <span>
              <T>Assignment</T>
            </span>
            <span>
              <T>Latest evidence</T>
            </span>
            <span>
              <T>Blocker or next test</T>
            </span>
          </div>
          {rows.slice(0, limit).map((row) => {
            const { idea, evidence, evidenceAt, withdrawn, blocker, paused, failed, next } = row;
            const unique = new Map<string, Assignment>();
            for (const job of row.active) {
              if (!job.threadId) continue;
              const ref = { id: job.threadId, environmentId: job.environmentId ?? environmentId };
              const key = discoveryMemberKey(ref);
              const thread = byId.get(key);
              unique.set(key, {
                ...ref,
                title: thread?.title ?? job.key,
                model: job.model,
                machine: thread?.machine,
              });
            }
            for (const worker of assignments.get(idea.id) ?? [])
              unique.set(discoveryMemberKey(worker), worker);
            const workers = [...unique.values()];
            return (
              <article
                key={idea.id}
                className="grid min-w-0 items-start gap-x-5 gap-y-2 px-3 py-3 [overflow-wrap:anywhere] @2xl/discovery:grid-cols-[1fr_1.1fr_1.35fr]"
              >
                <div className="min-w-0 space-y-1">
                  {[idea, ...row.relatedIdeas].map((card) => (
                    <button
                      key={card.id}
                      type="button"
                      className="block cursor-pointer text-left font-semibold underline-offset-2 hover:underline focus-visible:underline"
                      onClick={() => onOpenIdea(card.id)}
                    >
                      {card.name}
                    </button>
                  ))}
                  <div
                    className={cn(
                      "text-xs text-muted-foreground",
                      (blocker || paused) && "text-warning-foreground",
                    )}
                  >
                    {withdrawn
                      ? gt`Evidence withdrawn`
                      : paused
                        ? gt`On hold`
                        : m(DISCOVERY_STATUS_LABEL[idea.status])}
                  </div>
                  {workers.slice(0, 2).map((worker) => (
                    <AssignmentLink
                      via={environmentId}
                      key={discoveryMemberKey(worker)}
                      worker={worker}
                    />
                  ))}
                  {workers.length > 2 ? (
                    <details>
                      <summary className="cursor-pointer text-xs text-muted-foreground">
                        <T>More workers</T> · {workers.length - 2}
                      </summary>
                      {workers.slice(2).map((worker) => (
                        <AssignmentLink
                          via={environmentId}
                          key={discoveryMemberKey(worker)}
                          worker={worker}
                        />
                      ))}
                    </details>
                  ) : null}
                  {!workers.length &&
                  !row.relatedIdeas.length &&
                  idea.threadId &&
                  directory.local.has(idea.threadId) ? (
                    <Link
                      className="block truncate text-xs text-muted-foreground hover:underline"
                      to="/$environmentId/$threadId"
                      params={{ environmentId, threadId: idea.threadId }}
                    >
                      <T>Last report</T> · {directory.local.get(idea.threadId)?.title}
                    </Link>
                  ) : null}
                </div>
                <div className="min-w-0 space-y-1">
                  <span className="block text-xs text-muted-foreground @2xl/discovery:sr-only">
                    <T>Latest evidence</T>
                  </span>
                  {evidence ? (
                    <div>
                      {evidence}{" "}
                      {evidenceAt ? (
                        <span className="whitespace-nowrap text-xs text-muted-foreground">
                          {formatRelativeTimeLabel(evidenceAt, m, now)}
                        </span>
                      ) : null}
                    </div>
                  ) : (
                    <span className="text-muted-foreground">
                      <T>No observation yet</T>
                    </span>
                  )}
                  {failed.length ? (
                    <details>
                      <summary className="cursor-pointer text-xs text-muted-foreground">
                        <T>Methods ruled out</T> · {failed.length}
                      </summary>
                      <ul className="mt-1 space-y-1 text-xs">
                        {failed.map((way) => (
                          <li key={way.name}>
                            <span className="font-medium">{way.name}</span>
                            {way.note ? " · " + way.note : null}
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                </div>
                <div className="min-w-0 space-y-1">
                  <span className="mb-1 block text-xs text-muted-foreground @2xl/discovery:sr-only">
                    <T>Blocker or next test</T>
                  </span>
                  {blocker ? (
                    <div className="flex items-start gap-1.5 text-warning-foreground">
                      <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                      <span>{blocker}</span>
                    </div>
                  ) : null}
                  {withdrawn || paused || next ? (
                    <div className="flex items-start gap-1.5">
                      <ArrowRightIcon
                        aria-hidden="true"
                        className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                      />
                      <span>
                        {withdrawn
                          ? gt`Restore and recheck the source files.`
                          : paused
                            ? gt`Wait for the hold to be lifted.`
                            : next}
                      </span>
                    </div>
                  ) : !blocker ? (
                    <span className="text-muted-foreground">
                      <T>No next test recorded</T>
                    </span>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <p className="text-muted-foreground">
          <T>No active ideas</T>
        </p>
      )}
      {rows.length > limit ? (
        <Button size="sm" variant="ghost" onClick={() => setLimit(limit + 18)}>
          <T>Show more</T>
        </Button>
      ) : null}
    </section>
  );
}
