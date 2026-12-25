import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import { TelescopeIcon } from "lucide-react";
import { useState } from "react";

import { isElectron } from "~/env";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import {
  discoveryEnvironment,
  useDiscoveryBoardRefs,
  useDiscoverySeen,
} from "../../state/discovery";
import { useProjects } from "../../state/entities";
import { useConnectedEnvironmentIds, useEnvironmentIdentities } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../ui/empty";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { Textarea } from "../ui/textarea";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { DiscoveryArchive } from "./DiscoveryArchive";
import { DiscoveryBoardView } from "./DiscoveryBoardView";
import { DiscoveryMachines } from "./DiscoveryCloud";
import { DiscoveryIdeaView } from "./DiscoveryIdeaView";
import { DiscoveryLevelSelect } from "./DiscoveryLevelSelect";
import { DiscoverySettings } from "./DiscoverySettings";
import { type DiscoveryActions, useDiscoveryActions } from "./useDiscoveryActions";

export interface DiscoverySearch {
  readonly env?: string | undefined;
  readonly project?: string | undefined;
  readonly idea?: string | undefined;
  readonly q?: string | undefined;
  readonly view?: "history" | "settings" | "add" | "start" | "machines" | undefined;
}

const keyOf = (project: EnvironmentProject) => `${project.environmentId}\n${project.id}`;

function AddIdea({
  actions,
  close,
}: {
  readonly actions: DiscoveryActions;
  readonly close: () => void;
}) {
  const gt = useGT();
  const [title, setTitle] = useState("");
  const [question, setQuestion] = useState("");
  const [area, setArea] = useState("");
  const [level, setLevel] = useState<number>();
  const save = async () => {
    if (
      title.trim() &&
      (await actions.add({
        title: title.trim(),
        question,
        area,
        ...(level === undefined ? {} : { level }),
      }))
    )
      close();
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <T>Add an idea</T>
        </DialogTitle>
        <DialogDescription>
          <T>Give the researcher a question and any evidence you already have.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <form
          id="discovery-add"
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="discovery-title">
              <T>Question</T>
            </Label>
            <Input
              id="discovery-title"
              required
              maxLength={200}
              value={title}
              placeholder={gt`What do you want to find out?`}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="discovery-details">
              <T>Context and evidence</T>
            </Label>
            <Textarea
              id="discovery-details"
              maxLength={8000}
              value={question}
              rows={4}
              onChange={(event) => setQuestion(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="discovery-area">
              <T>Area</T>
            </Label>
            <Input
              id="discovery-area"
              maxLength={60}
              value={area}
              placeholder={gt`Optional`}
              onChange={(event) => setArea(event.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="discovery-level">
              <T>How much it matters</T>
            </Label>
            <DiscoveryLevelSelect id="discovery-level" level={level} change={setLevel} />
          </div>
        </form>
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          <T>Cancel</T>
        </Button>
        <Button type="submit" form="discovery-add" disabled={!title.trim() || actions.busy}>
          <T>Add to queue</T>
        </Button>
      </DialogFooter>
    </>
  );
}

function ProjectBoard({
  project,
  search,
  go,
}: {
  readonly project: EnvironmentProject;
  readonly search: DiscoverySearch;
  readonly go: (next: DiscoverySearch) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const seen = useDiscoverySeen();
  const { environmentId, id: projectId } = project;
  const connected = useConnectedEnvironmentIds().includes(environmentId);
  const query = useEnvironmentQuery(
    discoveryEnvironment.board({ environmentId, input: { projectId } }),
    m,
  );
  const board = query.data;
  const actions = useDiscoveryActions(environmentId, projectId, connected && !query.error);
  if (!board)
    return (
      <p className="p-6 text-sm text-muted-foreground" role="status">
        {query.error ?? (connected ? gt`Loading the board…` : gt`Environment offline`)}
      </p>
    );
  if (!board.enabled)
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
                Follow research in <Var>{project.title}</Var> from the first question to a checked
                result. Research stays paused until you start it.
              </T>
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button
              disabled={!actions.canOperate || actions.busy}
              onClick={() => void actions.setBoard({ enabled: true })}
            >
              <T>Turn on Discovery for this project</T>
            </Button>
          </EmptyContent>
        </Empty>
      </div>
    );
  const close = () => go({});
  const view = search.view;
  const open = (ideaId: string) => {
    const found = board.ideas.find((idea) => idea.id === ideaId)?.ending;
    if (found?.how === "found") seen.mark(environmentId, projectId, Date.parse(found.at));
    go({ idea: ideaId });
  };
  const editable =
    actions.canOperate && (view === "settings" || view === "start" || view === "add");
  return (
    <>
      {!connected || query.error ? (
        <p className="bg-warning/10 px-4 py-2 text-xs text-warning-foreground" role="status">
          {query.error ?? gt`Offline. Showing the last saved board.`}
        </p>
      ) : null}
      <DiscoveryBoardView
        board={board}
        actions={actions}
        open={open}
        go={go}
        connected={connected && !query.error}
      />
      <Dialog
        open={!!search.idea || view === "history" || view === "machines" || editable}
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogPopup className={search.idea || view === "history" ? "max-w-3xl" : "max-w-xl"}>
          {search.idea ? (
            <DiscoveryIdeaView
              key={search.idea}
              ideaId={search.idea}
              actions={actions}
              project={project}
              board={board}
            />
          ) : view === "history" ? (
            <>
              <DialogHeader>
                <DialogTitle>
                  <T>Research history</T>
                </DialogTitle>
              </DialogHeader>
              <DialogPanel>
                <DiscoveryArchive actions={actions} initialQuery={search.q} />
              </DialogPanel>
            </>
          ) : view === "machines" ? (
            <DiscoveryMachines environmentId={environmentId} projectId={projectId} />
          ) : view === "add" ? (
            <AddIdea actions={actions} close={close} />
          ) : editable ? (
            <DiscoverySettings
              project={project}
              board={board}
              actions={actions}
              close={close}
              start={view === "start"}
            />
          ) : null}
        </DialogPopup>
      </Dialog>
    </>
  );
}

export function DiscoveryPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const search = useSearch({ from: "/_chat/discovery" });
  const projects = useProjects().filter((project) => !project.isScratch && !project.archivedAt);
  const boards = useDiscoveryBoardRefs();
  const hosts = useEnvironmentIdentities();
  const project =
    search.env && search.project
      ? projects.find((item) => item.environmentId === search.env && item.id === search.project)
      : (projects.find((item) =>
          boards.some(
            (ref) => ref.environmentId === item.environmentId && ref.projectId === item.id,
          ),
        ) ?? projects[0]);
  const label = (item: EnvironmentProject) => {
    const host = hosts.find((entry) => entry.environmentId === item.environmentId);
    return host && hosts.length > 1 ? `${item.title} · ${host.label}` : item.title;
  };
  const at = (target: EnvironmentProject) => ({ env: target.environmentId, project: target.id });
  const go = (next: DiscoverySearch) =>
    void navigate({
      to: "/discovery",
      search: { ...(project ? at(project) : {}), ...next },
      replace: !!search.idea || !!search.view,
    });
  return (
    <SidebarInset
      {...workspaceAreaProps("discovery", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <WorkspaceBreadcrumb ariaLabel={gt`Discovery breadcrumb`} className="flex-1">
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">
                <T>Discovery</T>
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          {projects.length ? (
            <Select
              value={project ? keyOf(project) : null}
              onValueChange={(value) => {
                const picked = projects.find((item) => keyOf(item) === value);
                if (picked) go(at(picked));
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-auto max-w-[min(24rem,52vw)]"
                aria-label={gt`Project`}
              >
                <SelectValue>{project ? label(project) : gt`Choose a project`}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {projects.map((item) => (
                  <SelectItem key={keyOf(item)} value={keyOf(item)}>
                    {label(item)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : null}
        </WorkspacePageHeader>
        {project ? (
          <ProjectBoard key={keyOf(project)} project={project} search={search} go={go} />
        ) : (
          <p className="p-6 text-sm text-muted-foreground">
            {search.project
              ? gt`This project is unavailable.`
              : gt`Add a project to use Discovery.`}
          </p>
        )}
      </div>
    </SidebarInset>
  );
}
