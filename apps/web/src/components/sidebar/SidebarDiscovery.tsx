import {
  discoveryMembers,
  discoveryRequestRoots,
  discoveryOwnState,
} from "@t3tools/client-runtime/state/discovery";
import {
  type EnvironmentProject,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { isListedThreadLineage, type ScopedThreadRef, type ThreadId } from "@t3tools/contracts";
import { Link, useLocation } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  BanIcon,
  ChevronRightIcon,
  FlaskConicalIcon,
  MessageCircleIcon,
  InboxIcon,
  SearchIcon,
  TrendingUpIcon,
  TrophyIcon,
  ZapIcon,
} from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import {
  useDiscoveryBoardRefs,
  useDiscoveryPlacement,
  useDiscoverySeen,
} from "../../state/discovery";
import { useHiddenThreadKeys } from "../../state/entities";
import { useSidebarMobile } from "../ui/sidebar";

export function useDiscoveryGroups(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  projects: ReadonlyArray<EnvironmentProject>,
) {
  const boards = useDiscoveryBoardRefs();
  const { placement, hasOverrides } = useDiscoveryPlacement();
  const hiddenKeys = useHiddenThreadKeys();
  const hidden = new Set<EnvironmentThreadShell>();
  const groups = boards.flatMap((ref) => {
    const { environmentId, projectId, navigation } = ref;
    const project = projects.find(
      (p) =>
        p.environmentId === environmentId && p.id === projectId && !p.archivedAt && !p.isScratch,
    );
    if (!project) return [];
    const scoped = threads.filter(
      (t) => t.environmentId === environmentId && t.projectId === projectId && !t.archivedAt,
    );
    const roots = navigation?.roots ?? [];
    const automatic = discoveryMembers(roots, scoped, () => undefined);
    const members =
      hasOverrides || hiddenKeys.size
        ? discoveryMembers(roots, scoped, (id) =>
            hiddenKeys.has(threadKey({ environmentId, threadId: id }))
              ? false
              : placement(environmentId, projectId, id),
          )
        : automatic;
    const grouped = scoped.filter((t) => members.has(t.id));
    const history = new Map(
      navigation?.settledRoots?.flatMap(({ id, at }) =>
        members.has(id) ? [[id, at] as const] : [],
      ),
    );
    for (const thread of grouped) {
      hidden.add(thread);
      if (
        thread.settledAt &&
        thread.settledOverride === "settled" &&
        !thread.delegatedFrom &&
        isListedThreadLineage(thread.lineage)
      )
        history.set(thread.id, thread.settledAt);
      else history.delete(thread.id);
    }
    const pending = discoveryRequestRoots(grouped);
    return [
      {
        ref,
        project,
        environmentId,
        key: environmentId + ":" + projectId,
        grouped,
        members,
        history: [...history.values()],
        pending: pending.length,
      },
    ];
  });
  return { groups, ordinary: hidden.size ? threads.filter((t) => !hidden.has(t)) : threads };
}

type Group = ReturnType<typeof useDiscoveryGroups>["groups"][number];
const focus =
  "rounded-md outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

function ProjectEntry({
  group,
  machine,
  close,
  current,
}: {
  readonly group: Group;
  readonly current: ThreadId | undefined;
  readonly machine?: string | undefined;
  readonly close: () => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const { project, ref, grouped, pending } = group;
  const { environmentId, projectId, navigation } = ref;
  const search = { env: environmentId, project: projectId };
  const selected = useLocation({
    select: (location) =>
      location.pathname === "/discovery" &&
      location.search.env === environmentId &&
      location.search.project === projectId,
  });
  const seen = useDiscoverySeen().through(environmentId, projectId);
  const wins = ref.wins.filter((sequence) => sequence > seen).length;
  const highlight =
    ref.win > seen
      ? {
          filter: "won",
          icon: TrophyIcon,
          label: gt`New verified win`,
          tone: "text-success-foreground",
        }
      : ref.breakthrough > seen
        ? {
            filter: "major",
            icon: ZapIcon,
            label: gt`Major advance`,
            tone: "text-warning-foreground",
          }
        : ref.blocked > seen
          ? {
              filter: "blocked",
              icon: BanIcon,
              label: gt`New blocker`,
              tone: "text-destructive-foreground",
            }
          : ref.progress > seen
            ? {
                filter: "progress",
                icon: TrendingUpIcon,
                label: gt`New progress`,
                tone: "text-info-foreground",
              }
            : undefined;
  const title = machine ? project.title + " · " + machine : project.title;
  const roles = (ids: ReadonlyArray<ThreadId> | undefined, role: string) =>
    ids?.map((id) => {
      const t = grouped.find((row) => row.id === id);
      if (!group.members.has(id)) return null;
      return (
        <Link
          key={id}
          to="/$environmentId/$threadId"
          params={{ environmentId, threadId: id }}
          onClick={close}
          title={t?.title ?? role}
          className={cn(
            focus,
            "flex min-w-0 items-center gap-2 px-2 py-1.5 text-xs",
            current === id && "bg-sidebar-row-hover font-medium",
          )}
        >
          <MessageCircleIcon aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="truncate">
            {role}
            {ids.length > 1 ? " · " + (t?.title ?? id) : null}
          </span>
          {t && discoveryOwnState(t) === "running" ? (
            <span
              className="size-1.5 shrink-0 rounded-full bg-success"
              role="img"
              aria-label={gt`Working`}
            />
          ) : null}
        </Link>
      );
    });
  return (
    <div className="min-w-0">
      <div
        className={cn(
          "flex min-h-8 items-center rounded-lg text-row-title",
          (selected || (current && group.members.has(current))) && "bg-sidebar-row-hover",
        )}
      >
        <button
          type="button"
          aria-label={
            expanded ? gt`Collapse ${{ project: title }}` : gt`Expand ${{ project: title }}`
          }
          aria-expanded={expanded}
          className={cn(
            focus,
            "flex h-8 w-6 shrink-0 cursor-pointer items-center justify-center text-muted-foreground",
          )}
          onClick={() => setExpanded(!expanded)}
        >
          <ChevronRightIcon
            aria-hidden="true"
            className={cn("size-3.5", expanded && "rotate-90")}
          />
        </button>
        <Link
          to="/discovery"
          search={search}
          title={title}
          onClick={close}
          aria-current={selected ? "page" : undefined}
          className={cn(focus, "flex min-w-0 flex-1 items-center gap-1.5 py-1.5 pr-1 font-medium")}
        >
          <FlaskConicalIcon
            aria-hidden="true"
            className="size-4 shrink-0 text-success-foreground"
          />
          <span className="truncate">{title}</span>
        </Link>
        {highlight ? (
          <Link
            to="/discovery"
            search={{ ...search, filter: highlight.filter }}
            onClick={close}
            title={highlight.label}
            aria-label={wins ? highlight.label + " · " + wins : highlight.label}
            className={cn(
              focus,
              "flex items-center gap-1 p-1.5 text-xs font-medium tabular-nums",
              highlight.tone,
            )}
          >
            <highlight.icon className="size-3.5" aria-hidden="true" />
            {wins || null}
          </Link>
        ) : null}
        {pending > 0 ? (
          <Link
            to="/discovery"
            search={{ ...search, view: "inbox" }}
            onClick={close}
            title={gt`Needs you`}
            aria-label={gt`Threads needing you · ${{ count: pending }}`}
            className={cn(
              focus,
              "flex shrink-0 items-center gap-1 px-1.5 py-1 text-xs font-medium text-warning-foreground tabular-nums",
            )}
          >
            <InboxIcon className="size-3.5" aria-hidden="true" />
            {pending}
          </Link>
        ) : null}
      </div>
      {expanded ? (
        <div className="mt-0.5 mb-1 ml-3 flex flex-col border-l pl-1.5">
          {roles(navigation?.leads, gt`Lead`)}
          {roles(navigation?.deputies, gt`Deputy`)}
          <Link
            to="/discovery"
            search={{ ...search, view: "threads" }}
            onClick={close}
            className={cn(focus, "flex items-center gap-2 px-2 py-1.5 text-xs")}
          >
            <SearchIcon className="size-3.5" aria-hidden="true" />
            <T>All threads</T>
          </Link>
        </div>
      ) : null}
    </div>
  );
}

export function SidebarDiscovery({
  groups,
  labels,
  active,
}: {
  readonly active: ScopedThreadRef | null;
  readonly groups: ReadonlyArray<Group>;
  readonly labels: ReadonlyMap<string, string>;
}) {
  const { isMobile, setOpenMobile } = useSidebarMobile();
  if (!groups.length) return null;
  const close = () => {
    if (isMobile) setOpenMobile(false);
  };
  return (
    <section className="mb-1 min-w-0">
      <h2 className="mx-2 mt-1 mb-1 text-xs font-medium text-sidebar-muted-foreground">
        <T>Discovery</T>
      </h2>
      {groups.map((group) => (
        <ProjectEntry
          key={group.key}
          group={group}
          current={active?.environmentId === group.environmentId ? active.threadId : undefined}
          close={close}
          machine={
            groups.some(
              (other) => group.key !== other.key && other.project.title === group.project.title,
            )
              ? labels.get(group.project.environmentId)
              : undefined
          }
        />
      ))}
    </section>
  );
}
