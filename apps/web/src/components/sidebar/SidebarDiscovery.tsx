import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Link, useLocation } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { FlaskConicalIcon, InboxIcon, MessageCircleIcon, TrophyIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import { useDiscoveryBoardRefs, useDiscoverySeen } from "../../state/discovery";
import { newsTitle } from "../discovery/discoveryBoard.logic";
import { MomentIcon, momentText } from "../discovery/DiscoveryHeat";
import { useSidebarMobile } from "../ui/sidebar";

export function useDiscoveryGroups(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  projects: ReadonlyArray<EnvironmentProject>,
) {
  const boards = useDiscoveryBoardRefs();
  const leads = new Set<EnvironmentThreadShell>();
  const groups = boards.flatMap((ref) => {
    const { environmentId, projectId } = ref;
    const project = projects.find(
      (p) =>
        p.environmentId === environmentId && p.id === projectId && !p.archivedAt && !p.isScratch,
    );
    if (!project) return [];
    const lead =
      ref.leadThreadId &&
      threads.find(
        (t) =>
          t.environmentId === environmentId &&
          t.projectId === projectId &&
          t.id === ref.leadThreadId &&
          !t.archivedAt,
      );
    if (lead) leads.add(lead);
    return [{ ref, project, key: environmentId + ":" + projectId }];
  });
  return { groups, ordinary: leads.size ? threads.filter((t) => !leads.has(t)) : threads };
}

type Group = ReturnType<typeof useDiscoveryGroups>["groups"][number];

export function SidebarDiscovery({
  groups,
  labels,
  active,
}: {
  readonly active: ScopedThreadRef | null;
  readonly groups: ReadonlyArray<Group>;
  readonly labels: ReadonlyMap<string, string>;
}) {
  const gt = useGT();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const location = useLocation({
    select: (location) => (location.pathname === "/discovery" ? location.search : null),
  });
  const m = useMessages();
  const seen = useDiscoverySeen();
  const heard = useDiscoverySeen("news");
  const close = () => {
    if (isMobile) setOpenMobile(false);
  };
  const focus =
    "rounded-md outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";
  return (
    <section className="mb-1 min-w-0">
      <h2 className="mx-2 mt-1 mb-1 text-xs font-medium text-sidebar-muted-foreground">
        <T>Discovery</T>
      </h2>
      {groups.map(({ ref, key, project }) => {
        const { environmentId, projectId, on, needsYou, leadThreadId, foundAt, latest } = ref;
        const selected = location?.env === environmentId && location.project === projectId;
        const chatSelected =
          active?.environmentId === environmentId && active.threadId === leadThreadId;
        const machine = groups.some(
          (other) => key !== other.key && other.project.title === project.title,
        )
          ? labels.get(environmentId)
          : undefined;
        const title = machine ? project.title + " · " + machine : project.title;
        const news =
          latest && Date.parse(latest.at) > heard.through(environmentId, projectId)
            ? latest
            : undefined;
        const unread = foundAt && Date.parse(foundAt) > seen.through(environmentId, projectId);
        return (
          <div
            key={key}
            className={cn(
              "flex min-h-8 items-center rounded-lg text-row-title",
              (selected || chatSelected) && "bg-sidebar-row-hover",
            )}
          >
            <Link
              to="/discovery"
              search={{ env: environmentId, project: projectId }}
              onClick={close}
              title={
                news
                  ? `${m(newsTitle(news))}: ${news.say}`
                  : on
                    ? gt`Research on`
                    : gt`Research paused`
              }
              aria-current={selected ? "page" : undefined}
              className={cn(
                focus,
                "flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 font-medium",
              )}
            >
              <FlaskConicalIcon
                aria-hidden="true"
                className={cn(
                  "size-4 shrink-0",
                  on ? "text-success-foreground" : "text-muted-foreground",
                )}
              />
              <span className="min-w-0 flex-1 truncate">{title}</span>
              {news && news.kind !== "found" ? (
                <span role="img" aria-label={m(newsTitle(news))} className={momentText(news)}>
                  <MomentIcon kind={news.kind} momentum={news.momentum} className="size-3.5" />
                </span>
              ) : null}
              {unread ? (
                <TrophyIcon
                  className="size-3.5 shrink-0 text-success-foreground"
                  aria-label={gt`New result`}
                />
              ) : null}
              {needsYou > 0 ? (
                <span className="flex items-center gap-1 text-xs font-medium text-warning-foreground tabular-nums">
                  <InboxIcon className="size-3.5" aria-label={gt`Needs you`} />
                  {needsYou}
                </span>
              ) : null}
            </Link>
            {leadThreadId ? (
              <Link
                to="/$environmentId/$threadId"
                params={{ environmentId, threadId: leadThreadId }}
                onClick={close}
                aria-label={gt`Open research chat`}
                title={gt`Open research chat`}
                className={cn(focus, "p-1.5 text-muted-foreground hover:text-foreground")}
              >
                <MessageCircleIcon className="size-3.5" />
              </Link>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}
