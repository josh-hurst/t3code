import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { DiscoveryBoard, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { ConversationLink, useDiscoveryConversations } from "./DiscoveryConversations";
import { T, useGT, useMessages } from "gt-react";
import { EllipsisIcon, RefreshCwIcon, SearchIcon } from "lucide-react";
import { useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { useDiscoveryPlacement } from "../../state/discovery";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { discoveryThreadMatch, discoveryMemberKey } from "./discoveryBoard.logic";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";

export function DiscoveryDirectory({
  environmentId,
  board,
  threads,
  members,
  onOpenIdea,
}: {
  readonly environmentId: EnvironmentId;
  readonly board: DiscoveryBoard;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly members: ReadonlySet<ThreadId>;
  readonly onOpenIdea: (id: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const { projectId } = board;
  const directory = useDiscoveryConversations(environmentId, board, threads);
  const { placement, place } = useDiscoveryPlacement();
  const search = useSearch({ from: "/_chat/discovery" });
  const navigate = useNavigate();
  const [limit, setLimit] = useState(40);
  const labels = {
    all: gt`All`,
    running: gt`Running`,
    standalone: gt`Standalone`,
    finished: gt`Finished`,
    other: gt`Other chats`,
  };
  const filters = Object.keys(labels) as Array<keyof typeof labels>;
  const filter = filters.find((key) => key === search.filter) ?? "all";
  const query = search.q ?? "";
  const change = (q: string, filter: string) => {
    setLimit(40);
    void navigate({
      to: "/discovery",
      replace: true,
      resetScroll: false,
      search: { ...search, q: q || undefined, filter: filter === "all" ? undefined : filter },
    });
  };
  const roleNames = {
    lead: gt`Lead`,
    deputy: gt`Deputy`,
    worker: gt`Worker`,
    director: gt`Independent review`,
    side_chat: gt`Side chat`,
    standalone: gt`Standalone`,
  };
  const { local: known, remote } = directory;
  const assigned = new Map(board.ideas.map((idea) => [idea.threadId, idea]));
  const research = new Set([...members, ...directory.assigned]);
  for (const row of known.values())
    if (row.role === "lead" || row.role === "deputy" || assigned.has(row.id)) research.add(row.id);
  const ideaNames = new Map(board.ideas.map((idea) => [idea.id, idea.name]));
  const needle = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  const result = [...known.values(), ...remote.values()]
    .flatMap((row) => {
      const away = row.environmentId !== environmentId;
      const choice = away || row.external ? undefined : placement(environmentId, projectId, row.id);
      const grouped = away || (choice ?? research.has(row.id));
      if ((filter === "other") === grouped) return [];
      const pending = row.pending;
      const active = row.status === "running";
      const finished = !pending && row.status === "finished";
      if (
        (filter === "standalone" && row.role !== "standalone") ||
        (filter === "running" && !active) ||
        (filter === "finished" && !finished)
      )
        return [];
      const ideaId =
        (!away ? assigned.get(row.id)?.id : undefined) ??
        row.ideaIds.find((id) => ideaNames.has(id)) ??
        row.ideaIds[0];
      const parent = row.parentId
        ? row.parentEnvironmentId
          ? remote.get(
              threadKey({ environmentId: row.parentEnvironmentId, threadId: row.parentId }),
            )
          : known.get(row.parentId)
        : undefined;
      const related = ideaId ? ideaNames.get(ideaId) : undefined;
      const match = discoveryThreadMatch(row.id, row.title, needle, () =>
        [
          roleNames[row.role],
          row.model,
          row.machine,
          parent?.title,
          row.parentId,
          ...row.ideaIds,
          ...row.ideaIds.map((id) => ideaNames.get(id)),
          related,
        ].join(" "),
      );
      if (match === undefined) return [];
      const rank = pending
        ? 0
        : row.role === "lead"
          ? 1
          : row.role === "deputy"
            ? 2
            : active
              ? 3
              : 4;
      return [{ row, match, rank, active, pending, choice, finished, ideaId, related, parent }];
    })
    .toSorted(
      (a, b) =>
        a.match - b.match || a.rank - b.rank || b.row.updatedAt.localeCompare(a.row.updatedAt),
    );
  return (
    <section aria-label={gt`Project threads`}>
      <div className="flex items-center gap-1.5">
        <div className="relative min-w-0 flex-1">
          <Input
            type="search"
            size="sm"
            value={query}
            aria-label={gt`Find a thread`}
            placeholder={gt`Search by thread, idea, role or model`}
            onChange={(e) => change(e.target.value, filter)}
          />
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={directory.loading}
          title={gt`Refresh threads`}
          aria-label={gt`Refresh threads`}
          onClick={() => directory.refresh()}
        >
          <RefreshCwIcon />
        </Button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1">
        {filters.map((key) => (
          <Button
            key={key}
            size="xs"
            variant={key === filter ? "secondary" : "ghost"}
            aria-pressed={key === filter}
            onClick={() => change(query, key)}
          >
            {labels[key]}
          </Button>
        ))}
        <span role="status" className="ml-auto px-1 text-xs text-muted-foreground tabular-nums">
          {result.length}
        </span>
      </div>
      {directory.error ? (
        <p role="status" className="text-xs text-warning-foreground">
          <T>Older conversations are unavailable. Showing threads loaded on this device.</T>
        </p>
      ) : null}
      {filter === "other" ? (
        <p className="mt-2 text-xs text-muted-foreground">
          <T>
            These conversations stay in the sidebar. Group a thread here to show it in Discovery on
            this device.
          </T>
        </p>
      ) : null}
      <ul className="mt-2 list-none divide-y p-0">
        {result
          .slice(0, limit)
          .map(({ row, active, pending, choice, finished, ideaId, related, parent }) => (
            <li key={discoveryMemberKey(row)} className="flex min-w-0 items-center gap-2 py-1">
              <ConversationLink
                via={environmentId}
                environmentId={row.environmentId}
                id={row.id}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1.5 hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                title={row.title}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    pending ? "bg-warning" : active ? "bg-success" : "bg-muted-foreground/40",
                  )}
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{row.title}</div>
                  <div className="mt-0.5 truncate text-xs text-muted-foreground">
                    {roleNames[row.role]} · {row.machine}
                    {parent ? " · " + parent.title : ""} ·{" "}
                    {formatRelativeTimeLabel(row.updatedAt, m, now)}
                  </div>
                </div>
                <span
                  className={cn(
                    "shrink-0 text-xs",
                    pending
                      ? "text-warning-foreground"
                      : active
                        ? "text-success-foreground"
                        : "text-muted-foreground",
                  )}
                >
                  {pending ? (
                    <T>Needs you</T>
                  ) : active ? (
                    <T>Running</T>
                  ) : finished ? (
                    <T>Finished</T>
                  ) : row.status === "unknown" ? (
                    <T>Unconfirmed</T>
                  ) : (
                    <T>Idle</T>
                  )}
                </span>
              </ConversationLink>
              {related && ideaId ? (
                <button
                  type="button"
                  className="hidden max-w-40 cursor-pointer truncate rounded px-1 text-xs text-muted-foreground hover:text-foreground hover:underline @xl/discovery:block"
                  onClick={() => onOpenIdea(ideaId)}
                >
                  {related}
                </button>
              ) : null}
              {row.environmentId === environmentId && !row.external ? (
                <Menu>
                  <MenuTrigger
                    render={
                      <Button
                        size="icon-xs"
                        variant="ghost-muted"
                        aria-label={gt`Organize ${{ thread: row.title }}`}
                      />
                    }
                  >
                    <EllipsisIcon />
                  </MenuTrigger>
                  <MenuPopup align="end">
                    {ideaId ? (
                      <MenuItem onClick={() => onOpenIdea(ideaId)}>
                        <T>Open idea</T>
                      </MenuItem>
                    ) : null}
                    {row.role !== "worker" && row.role !== "side_chat" ? (
                      <MenuItem
                        onClick={() => place(environmentId, projectId, row.id, filter === "other")}
                      >
                        {filter === "other" ? (
                          <T>Group in Discovery</T>
                        ) : (
                          <T>Show in main sidebar</T>
                        )}
                      </MenuItem>
                    ) : null}
                    {choice !== undefined ? (
                      <MenuItem onClick={() => place(environmentId, projectId, row.id, undefined)}>
                        <T>Use automatic grouping</T>
                      </MenuItem>
                    ) : null}
                    <MenuItem onClick={() => change(row.id, filter === "other" ? "other" : "all")}>
                      <SearchIcon />
                      <T>Find related threads</T>
                    </MenuItem>
                  </MenuPopup>
                </Menu>
              ) : null}
            </li>
          ))}
      </ul>
      {result.length > limit ? (
        <Button size="sm" variant="outline" onClick={() => setLimit(limit + 40)}>
          <T>Show more threads</T>
        </Button>
      ) : null}
      {!result.length ? (
        <p className="mt-4 text-xs text-muted-foreground">
          {directory.loading ? <T>Loading threads…</T> : <T>No matching threads.</T>}{" "}
          {query ? (
            <Button size="xs" variant="ghost" onClick={() => change("", filter)}>
              <T>Clear search</T>
            </Button>
          ) : null}
        </p>
      ) : null}
    </section>
  );
}
