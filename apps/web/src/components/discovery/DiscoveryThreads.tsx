import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { DiscoveryBoard, DiscoveryGoal, EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, GitForkIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { ConversationLink, useDiscoveryConversations } from "./DiscoveryConversations";
import {
  discoveryGoalTree,
  discoveryTreeView,
  type DiscoveryTreeRow,
} from "./discoveryBoard.logic";

function Branches({ rows, via }: { rows: ReadonlyArray<DiscoveryTreeRow>; via: EnvironmentId }) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const [showAll, setAll] = useState<boolean>();
  const all =
    showAll ??
    !rows.some(
      ({ thread }) =>
        thread.role === "lead" ||
        thread.role === "deputy" ||
        thread.status === "running" ||
        thread.pending,
    );
  const [toggles, setToggles] = useState(new Map<string, boolean>());
  const [limit, setLimit] = useState(50);
  const visible = discoveryTreeView(rows, query, all, toggles);
  const change = (mode: boolean, value: string) => {
    setAll(mode);
    setQuery(value);
    setLimit(50);
    setToggles(new Map());
  };
  const roles = {
    lead: gt`Lead`,
    deputy: gt`Deputy`,
    director: gt`Independent review`,
    worker: gt`Worker`,
    standalone: gt`Standalone`,
    side_chat: gt`Side chat`,
  };
  return (
    <div className="pb-1 pt-2">
      <div className="flex items-center gap-1">
        <Input
          type="search"
          size="sm"
          aria-label={gt`Search this tree`}
          placeholder={gt`Find a thread, idea or machine`}
          value={query}
          onChange={(e) => change(all, e.target.value)}
        />
      </div>
      <div className="my-1.5 flex items-center gap-1">
        <Button
          size="xs"
          variant={!query && !all ? "secondary" : "ghost"}
          aria-pressed={!query && !all}
          onClick={() => change(false, "")}
        >
          <T>Active</T>
        </Button>
        <Button
          size="xs"
          variant={!query && all ? "secondary" : "ghost"}
          aria-pressed={!query && all}
          onClick={() => change(true, "")}
        >{gt`All ${{ count: rows.length }}`}</Button>
        <div className="ml-auto">
          {query ? (
            <Button variant="ghost" size="xs" onClick={() => change(all, "")}>
              <T>Clear search</T>
            </Button>
          ) : (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                setToggles(new Map(rows.map((r) => [r.key, false])));
                setLimit(50);
              }}
            >
              <T>Collapse all</T>
            </Button>
          )}
        </div>
      </div>
      {visible.length === 0 ? (
        <p className="my-2 text-xs text-muted-foreground">
          <T>No matching threads.</T>
        </p>
      ) : null}
      <ul
        aria-label={gt`Research threads`}
        className="m-0 max-h-[min(46dvh,28rem)] list-none overflow-y-auto overscroll-contain p-0"
      >
        {visible
          .slice(0, limit)
          .map(
            ({
              thread: t,
              key,
              depth,
              ideaName,
              below,
              belowWorking,
              belowUnknown,
              open,
              branch,
            }) => {
              const running = t.status === "running";
              const state = t.pending
                ? gt`Needs you`
                : running
                  ? gt`Running`
                  : t.status === "unknown"
                    ? gt`Unconfirmed`
                    : t.status === "finished"
                      ? gt`Finished`
                      : gt`Idle`;
              const detail = [
                t.role === "worker" ? null : roles[t.role],
                t.machine,
                t.model,
                ideaName,
              ]
                .filter(Boolean)
                .join(" · ");
              const label = [t.title, detail, state].join(" · ");
              return (
                <li
                  key={key}
                  className="flex min-w-0 items-center rounded-md hover:bg-accent/70 focus-within:bg-accent/70"
                  style={{ paddingInlineStart: Math.min(depth, 6) * 9 }}
                >
                  {branch ? (
                    <Button
                      variant="ghost-muted"
                      size="icon-xs"
                      title={
                        open
                          ? gt`Collapse ${{ thread: t.title }}`
                          : gt`Expand ${{ thread: t.title }}`
                      }
                      aria-label={
                        open
                          ? gt`Collapse ${{ thread: t.title }}`
                          : gt`Expand ${{ thread: t.title }}`
                      }
                      aria-expanded={open}
                      onClick={() => setToggles((prev) => new Map(prev).set(key, !open))}
                    >
                      {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
                    </Button>
                  ) : (
                    <div className="flex w-6 shrink-0 justify-center">
                      <span
                        aria-hidden="true"
                        className={cn(
                          "size-1.5 rounded-full",
                          t.pending || t.status === "unknown"
                            ? "bg-warning"
                            : running
                              ? "bg-success"
                              : "bg-muted-foreground/40",
                        )}
                      />
                    </div>
                  )}
                  <ConversationLink
                    via={via}
                    environmentId={t.environmentId}
                    id={t.id}
                    title={label}
                    className="min-w-0 flex-1 rounded px-1 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="line-clamp-2 min-w-0 flex-1 text-xs font-medium wrap-anywhere">
                        {t.title}
                      </span>
                      <span
                        className={cn(
                          "shrink-0 text-2xs tabular-nums",
                          t.pending || t.status === "unknown"
                            ? "text-warning-foreground"
                            : running
                              ? "text-success-foreground"
                              : "text-muted-foreground",
                        )}
                      >
                        {open || !branch || running || t.pending || !below || t.status === "unknown"
                          ? state
                          : belowWorking
                            ? gt`${{ count: belowWorking }} active`
                            : belowUnknown
                              ? gt`${{ count: belowUnknown }} unconfirmed`
                              : gt`${{ count: below }} below`}
                      </span>
                    </span>
                    <span
                      className={cn(
                        "block text-2xs text-muted-foreground",
                        running || t.pending ? "line-clamp-2 wrap-anywhere" : "truncate",
                      )}
                    >
                      {detail}
                    </span>
                  </ConversationLink>
                </li>
              );
            },
          )}
      </ul>
      {visible.length > limit ? (
        <Button size="xs" variant="ghost" onClick={() => setLimit(limit + 50)}>
          <T>Show more threads</T>
        </Button>
      ) : null}
    </div>
  );
}

export function DiscoveryGoalThreads({
  environmentId,
  board,
  goal,
  threads,
}: {
  readonly environmentId: EnvironmentId;
  readonly board: DiscoveryBoard;
  readonly goal: DiscoveryGoal;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const data = useDiscoveryConversations(environmentId, board, threads);
  const tree = discoveryGoalTree({
    environmentId,
    goal,
    ideas: board.ideas,
    threads: [...data.local.values(), ...data.remote.values()],
  });
  if (!tree.rows.length && !data.loading && !data.error) return null;
  const unknown = [
    ...new Set(tree.rows.filter((r) => r.thread.status === "unknown").map((r) => r.thread.machine)),
  ].join(", ");
  return (
    <div className="mt-2 border-y border-border/60 py-1">
      <div className="flex items-center justify-between gap-1">
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded py-1 text-xs font-medium tabular-nums outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
        >
          <GitForkIcon className="size-3.5 shrink-0 text-muted-foreground" />
          {data.loading ? (
            <T>Loading threads…</T>
          ) : (
            <>
              <span
                className={tree.running ? "text-success-foreground" : "text-muted-foreground"}
              >{gt`${{ count: tree.running }} running`}</span>
              <span className="text-muted-foreground">
                · {gt`${{ count: tree.finished }} finished`}
              </span>
            </>
          )}
          {open ? (
            <ChevronDownIcon className="ml-auto size-3.5" />
          ) : (
            <ChevronRightIcon className="ml-auto size-3.5" />
          )}
        </button>
        {open || data.error || tree.unknown ? (
          <Button
            variant="ghost-muted"
            size="icon-xs"
            title={gt`Refresh threads`}
            aria-label={gt`Refresh threads`}
            onClick={data.refresh}
          >
            <RefreshCwIcon />
          </Button>
        ) : null}
      </div>
      {tree.unknown > 0 ? (
        <p
          role="status"
          className="m-0 py-0.5 text-xs text-warning-foreground"
        >{gt`Status unavailable for ${{ count: tree.unknown }} on ${{ machine: unknown }}`}</p>
      ) : null}
      {data.error ? (
        <p role="status" className="m-0 text-xs text-warning-foreground">
          <T>Thread status may be out of date.</T>
        </p>
      ) : null}
      {open ? <Branches key={goal.id} rows={tree.rows} via={environmentId} /> : null}
    </div>
  );
}
