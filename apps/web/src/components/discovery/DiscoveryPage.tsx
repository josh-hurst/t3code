import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import type { DiscoveryBoard, DiscoveryIdea } from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import { TelescopeIcon } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

import { isElectron } from "~/env";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { discoveryEnvironment, useDiscoveryBoardRefs } from "../../state/discovery";
import { readThreadShell, useProjects } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { threadContextDropTargetProps, useThreadContextDrop } from "../chat/threadContextDrag";
import { ThreadDetailsMachineLoad } from "../chat/ThreadDetailsMachineLoad";
import { Button } from "../ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { DiscoveryBoardView } from "./DiscoveryBoardView";
import { DiscoveryCloudSection } from "./DiscoveryCloud";
import { DiscoveryEndedList } from "./DiscoveryEndedList";
import { DiscoveryIdeaView } from "./DiscoveryIdeaView";
import { DiscoveryImportTray, type DiscoveryImportThread } from "./DiscoveryImport";
import { DiscoveryRules } from "./DiscoveryRules";

export interface DiscoverySearch {
  readonly env?: string | undefined;
  readonly project?: string | undefined;
  readonly idea?: string | undefined;
  readonly view?: "shelf" | "rules" | undefined;
}

const projectKey = (project: Pick<EnvironmentProject, "environmentId" | "id">) =>
  `${project.environmentId}\n${project.id}`;

function Message({ children }: { readonly children: ReactNode }) {
  return (
    <p className="m-0 p-6 text-sm text-muted-foreground" role="status">
      {children}
    </p>
  );
}

function CrumbButton({
  onClick,
  children,
}: {
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex max-w-full min-w-0 cursor-pointer items-center rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden focus-visible:ring-inset"
    >
      <WorkspaceBreadcrumbText>{children}</WorkspaceBreadcrumbText>
    </button>
  );
}

/** The idea the address names: one on the board, or one read from the shelf. */
function OpenedIdea({
  project,
  board,
  ideaId,
  canOperate,
}: {
  readonly project: EnvironmentProject;
  readonly board: DiscoveryBoard;
  readonly ideaId: string;
  readonly canOperate: boolean;
}) {
  const m = useMessages();
  const active = board.ideas.find((idea) => idea.id === ideaId);
  const ended = useEnvironmentQuery(
    active === undefined
      ? discoveryEnvironment.ended({
          environmentId: project.environmentId,
          input: { projectId: project.id },
        })
      : null,
    m,
  );
  const idea: DiscoveryIdea | undefined =
    active ?? ended.data?.ideas.find((candidate) => candidate.id === ideaId);
  if (idea === undefined) {
    return (
      <Message>
        {ended.data === null && ended.error === null ? (
          <T>Loading the idea…</T>
        ) : (
          (ended.error ?? <T>This idea is not on the board.</T>)
        )}
      </Message>
    );
  }
  return (
    <DiscoveryIdeaView
      environmentId={project.environmentId}
      board={board}
      idea={idea}
      canOperate={canOperate}
    />
  );
}

function DiscoveryProjectBoard({
  project,
  search,
  go,
}: {
  readonly project: EnvironmentProject;
  readonly search: DiscoverySearch;
  readonly go: (next: Pick<DiscoverySearch, "idea" | "view">) => void;
}) {
  const m = useMessages();
  const { environmentId } = project;
  const board = useEnvironmentQuery(
    discoveryEnvironment.board({ environmentId, input: { projectId: project.id } }),
    m,
  );
  const canOperate = useAtomValue(discoveryEnvironment.setEnabled.permissionAtom(environmentId));
  const setEnabled = useAtomCommand(discoveryEnvironment.setEnabled);
  const refreshBoards = useAtomRefresh(discoveryEnvironment.boards({ environmentId, input: {} }));
  const turn = async (enabled: boolean) => {
    await setEnabled({ environmentId, input: { projectId: project.id, enabled } });
    refreshBoards();
    if (!enabled) go({});
  };

  if (board.data === null) {
    return <Message>{board.error ?? <T>Loading the board…</T>}</Message>;
  }
  if (!board.data.enabled) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center p-6">
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TelescopeIcon />
            </EmptyMedia>
            <EmptyTitle>
              <T>Discovery</T>
            </EmptyTitle>
            <EmptyDescription>
              <T>
                A board for research in <Var>{project.title}</Var>. Agents in this project's threads
                keep it up to date: what each idea is waiting on, what was tried and how hard, and
                what was shelved and why. Other projects stay as they are.
              </T>
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button size="sm" disabled={!canOperate} onClick={() => void turn(true)}>
              <T>Turn on Discovery for this project</T>
            </Button>
          </EmptyContent>
        </Empty>
      </div>
    );
  }
  return (
    <DiscoveryBoardBody
      project={project}
      data={board.data}
      search={search}
      go={go}
      canOperate={canOperate}
      onTurnOff={() => void turn(false)}
    />
  );
}

/** The board once it is on: the scroller is also where threads dragged from the sidebar land. */
function DiscoveryBoardBody({
  project,
  data,
  search,
  go,
  canOperate,
  onTurnOff,
}: {
  readonly project: EnvironmentProject;
  readonly data: DiscoveryBoard;
  readonly search: DiscoverySearch;
  readonly go: (next: Pick<DiscoverySearch, "idea" | "view">) => void;
  readonly canOperate: boolean;
  readonly onTurnOff: () => void;
}) {
  const gt = useGT();
  const { environmentId } = project;
  const dropRef = useRef<HTMLDivElement>(null);
  const [importing, setImporting] = useState<ReadonlyArray<DiscoveryImportThread>>([]);
  useThreadContextDrop(dropRef, environmentId, project.id, (refs) => {
    const here = refs.filter((ref) => ref.environmentId === environmentId);
    if (here.length < refs.length) {
      toastManager.add({
        type: "error",
        title: gt`Only threads on this board's computer can be imported`,
      });
    }
    setImporting((current) => [
      ...current,
      ...here.flatMap((ref) =>
        current.some((thread) => thread.threadId === ref.threadId)
          ? []
          : [
              {
                threadId: ref.threadId,
                title: ref.title ?? readThreadShell(ref)?.title ?? ref.threadId,
              },
            ],
      ),
    ]);
  });
  return (
    <div
      ref={dropRef}
      {...threadContextDropTargetProps()}
      className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain scrollbar-gutter-both data-[thread-context-over]:ring-2 data-[thread-context-over]:ring-primary/70 data-[thread-context-over]:ring-inset"
    >
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 lg:flex-row lg:items-start">
        <div className="@container/discovery flex min-w-0 flex-1 flex-col gap-4 text-row-title">
          {importing.length === 0 ? null : (
            <DiscoveryImportTray
              environmentId={environmentId}
              projectId={project.id}
              threads={importing}
              canOperate={canOperate}
              onChange={setImporting}
            />
          )}
          {search.idea !== undefined ? (
            <OpenedIdea
              key={search.idea}
              project={project}
              board={data}
              ideaId={search.idea}
              canOperate={canOperate}
            />
          ) : search.view === "shelf" ? (
            <DiscoveryEndedList
              environmentId={environmentId}
              board={data}
              onOpenIdea={(idea) => go({ idea })}
            />
          ) : search.view === "rules" ? (
            <DiscoveryRules
              environmentId={environmentId}
              board={data}
              canOperate={canOperate}
              onTurnOff={onTurnOff}
            />
          ) : (
            <DiscoveryBoardView
              environmentId={environmentId}
              board={data}
              canOperate={canOperate}
              onOpenIdea={(idea) => go({ idea })}
              onOpenShelf={() => go({ view: "shelf" })}
            />
          )}
        </div>
        <aside
          aria-label={gt`Computer and cloud machines`}
          className="shrink-0 overflow-hidden rounded-xl border bg-popover shadow-lg lg:sticky lg:top-4 lg:w-72"
        >
          {/* Hidden until the first sample arrives, so the heading never sits over nothing. */}
          <div className="border-b border-border/65 [&:not(:has(section))]:hidden">
            <h2 className="m-0 px-4.5 pt-3 text-xs font-semibold">
              <T context="heading over the CPU, memory and disk of the machine the agents run on">
                Computer
              </T>
            </h2>
            <ThreadDetailsMachineLoad environmentId={environmentId} />
          </div>
          <DiscoveryCloudSection
            environmentId={environmentId}
            board={data}
            canOperate={canOperate}
          />
        </aside>
      </div>
    </div>
  );
}

export function DiscoveryPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const search = useSearch({ from: "/_chat/discovery" });
  const projects = useProjects().filter(
    (project) => project.isScratch !== true && project.archivedAt == null,
  );
  const boards = useDiscoveryBoardRefs();
  const project =
    projects.find(
      (candidate) => candidate.environmentId === search.env && candidate.id === search.project,
    ) ??
    projects.find((candidate) =>
      boards.some(
        (board) =>
          board.environmentId === candidate.environmentId && board.projectId === candidate.id,
      ),
    ) ??
    projects[0] ??
    null;
  const boardOn =
    project !== null &&
    boards.some(
      (board) => board.environmentId === project.environmentId && board.projectId === project.id,
    );
  const at = (target: EnvironmentProject) => ({ env: target.environmentId, project: target.id });
  const go = (next: DiscoverySearch) => void navigate({ to: "/discovery", search: next });
  const here = project === null ? {} : at(project);
  const inner = search.idea !== undefined || search.view === "shelf" || search.view === "rules";

  return (
    <SidebarInset
      {...workspaceAreaProps("discovery", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <WorkspaceBreadcrumb ariaLabel={gt`Discovery breadcrumb`} className="flex-1">
            <WorkspaceBreadcrumbItem current={!inner}>
              {inner ? (
                <CrumbButton onClick={() => go(here)}>
                  <T>Discovery</T>
                </CrumbButton>
              ) : (
                <h1 className="truncate">
                  <T>Discovery</T>
                </h1>
              )}
            </WorkspaceBreadcrumbItem>
            {search.view === "shelf" ? (
              <>
                <WorkspaceBreadcrumbSeparator>
                  <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
                </WorkspaceBreadcrumbSeparator>
                <WorkspaceBreadcrumbItem current={search.idea === undefined}>
                  {search.idea === undefined ? (
                    <h1 className="truncate">
                      <T>Shelved and closed</T>
                    </h1>
                  ) : (
                    <CrumbButton onClick={() => go({ ...here, view: "shelf" })}>
                      <T>Shelved and closed</T>
                    </CrumbButton>
                  )}
                </WorkspaceBreadcrumbItem>
              </>
            ) : null}
            {search.view === "rules" && search.idea === undefined ? (
              <>
                <WorkspaceBreadcrumbSeparator>
                  <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
                </WorkspaceBreadcrumbSeparator>
                <WorkspaceBreadcrumbItem current>
                  <h1 className="truncate">
                    <T context="the goal and standing rules agents are given">Rules</T>
                  </h1>
                </WorkspaceBreadcrumbItem>
              </>
            ) : null}
            {search.idea === undefined ? null : (
              <>
                <WorkspaceBreadcrumbSeparator>
                  <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
                </WorkspaceBreadcrumbSeparator>
                <WorkspaceBreadcrumbItem current className="min-w-10 flex-1">
                  <h1 className="min-w-0">
                    <WorkspaceBreadcrumbText>
                      <T context="one line of research on the board">Idea</T>
                    </WorkspaceBreadcrumbText>
                  </h1>
                </WorkspaceBreadcrumbItem>
              </>
            )}
          </WorkspaceBreadcrumb>
          {project === null || projects.length < 2 ? null : (
            <Select
              value={projectKey(project)}
              onValueChange={(value) => {
                const picked = projects.find((candidate) => projectKey(candidate) === value);
                if (picked !== undefined) go(at(picked));
              }}
            >
              <SelectTrigger size="sm" className="w-auto max-w-72" aria-label={gt`Project`}>
                <SelectValue>{project.title}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {projects.map((candidate) => (
                  <SelectItem key={projectKey(candidate)} value={projectKey(candidate)}>
                    {candidate.title}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          )}
          {!boardOn || search.view === "rules" ? null : (
            <Button size="sm" variant="outline" onClick={() => go({ ...here, view: "rules" })}>
              <T context="the goal and standing rules agents are given">Rules</T>
            </Button>
          )}
        </WorkspacePageHeader>
        {project === null ? (
          <Message>
            <T>Add a project to use Discovery.</T>
          </Message>
        ) : (
          <DiscoveryProjectBoard
            key={projectKey(project)}
            project={project}
            search={search}
            go={(next) =>
              go({
                ...here,
                ...next,
                // An idea opened from the shelf goes back to the shelf.
                ...(next.idea !== undefined && search.view === "shelf" ? { view: "shelf" } : {}),
              })
            }
          />
        )}
      </div>
    </SidebarInset>
  );
}
