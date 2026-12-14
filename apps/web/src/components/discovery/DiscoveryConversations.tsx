import { discoveryOwnState } from "@t3tools/client-runtime/state/discovery";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { DiscoveryBoard, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import type { ReactNode } from "react";
import { useNowMinute } from "../../hooks/useNowMinute";
import { linkedThreadRouteParams } from "../../linkedThreadSurface";
import { discoveryEnvironment } from "../../state/discovery";
import { useQuietThreadShells, useHiddenThreadKeys } from "../../state/entities";
import { useEnvironmentIdentities, useConnectedEnvironmentIds } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { discoveryMemberKey, type DiscoveryMember } from "./discoveryBoard.logic";

export function ConversationLink({
  via,
  environmentId,
  id,
  title,
  children,
  className,
}: {
  readonly via: EnvironmentId;
  readonly environmentId: EnvironmentId;
  readonly id: ThreadId;
  readonly title: string;
  readonly children: ReactNode;
  readonly className: string;
}) {
  const connected = useConnectedEnvironmentIds();
  if (via !== environmentId && !connected.includes(environmentId))
    return (
      <Link
        to="/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId"
        params={linkedThreadRouteParams({ viaEnvironmentId: via, environmentId, threadId: id })}
        className={className}
        title={title}
      >
        {children}
      </Link>
    );
  return (
    <Link
      to="/$environmentId/$threadId"
      params={{ environmentId, threadId: id }}
      className={className}
      title={title}
    >
      {children}
    </Link>
  );
}

function pending(t: EnvironmentThreadShell) {
  return t.hasPendingApprovals || t.hasPendingUserInput || !!t.pendingSubagentRequest;
}

export function useDiscoveryConversations(
  environmentId: EnvironmentId,
  board: DiscoveryBoard,
  threads: ReadonlyArray<EnvironmentThreadShell>,
) {
  const gt = useGT();
  const m = useMessages();
  const { projectId } = board;
  const directory = useEnvironmentQuery(
    discoveryEnvironment.directory({ environmentId, input: { projectId } }),
    m,
  );
  const linked = useEnvironmentQuery(
    discoveryEnvironment.linked({ environmentId, input: { projectId, linkedOnly: true } }),
    m,
  );
  const hidden = useHiddenThreadKeys();
  const connected = useConnectedEnvironmentIds();
  const machine =
    useEnvironmentIdentities().find((e) => e.environmentId === environmentId)?.label ??
    gt`This computer`;
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const stale =
    !connected.includes(environmentId) ||
    linked.error !== null ||
    now - linked.dataUpdatedAt > 60_000;
  const local = new Map<ThreadId, DiscoveryMember>();
  for (const t of directory.data?.threads ?? []) {
    if (hidden.has(threadKey({ environmentId, threadId: t.id }))) continue;
    local.set(t.id, {
      ...t,
      environmentId,
      machine,
      ...((directory.error || !connected.includes(environmentId)) && { status: "unknown" }),
    });
  }
  const assigned = new Set(local.keys());
  const leads = new Set(board.goals.map((g) => g.leadThreadId));
  const deputies = new Set(board.goals.map((g) => g.deputyThreadId));
  for (const t of threads) {
    if (hidden.has(discoveryMemberKey(t))) continue;
    const known = local.get(t.id);
    const role = leads.has(t.id)
      ? "lead"
      : deputies.has(t.id)
        ? "deputy"
        : t.lineage.sideChat
          ? "side_chat"
          : t.lineage.relationshipToParent === "subagent"
            ? "worker"
            : (known?.role ?? "standalone");
    const parentId =
      t.lineage.relationshipToParent === "subagent" || t.lineage.sideChat
        ? t.lineage.parentThreadId
        : t.nestedUnder;
    local.set(t.id, {
      ...(known?.goalId && { goalId: known.goalId }),
      id: t.id,
      environmentId,
      machine,
      title: t.title,
      updatedAt: t.updatedAt,
      model: t.modelSelection.model,
      role,
      ideaIds: known?.ideaIds ?? [],
      status: discoveryOwnState(t),
      pending: pending(t),
      ...(parentId && { parentId }),
    });
  }
  const remote = new Map<string, DiscoveryMember>();
  for (const t of linked.data?.linked ?? []) {
    if ((!t.parentEnvironmentId && !local.has(t.parentId)) || hidden.has(discoveryMemberKey(t)))
      continue;
    remote.set(discoveryMemberKey(t), {
      ...t,
      ...(stale && { status: "unknown", pending: false }),
    });
  }
  // A directly connected machine also streams local descendants of the linked worker.
  const shells = useQuietThreadShells();
  const children = new Map<string, EnvironmentThreadShell[]>();
  for (const t of shells) {
    if (
      t.environmentId === environmentId ||
      t.archivedAt ||
      t.connectionPhase !== "connected" ||
      hidden.has(discoveryMemberKey(t))
    )
      continue;
    const key = discoveryMemberKey(t);
    const old = remote.get(key);
    if (old)
      remote.set(key, {
        ...old,
        updatedAt: t.updatedAt,
        title: t.title,
        status: discoveryOwnState(t),
        pending: pending(t),
      });
    if (
      t.lineage.relationshipToParent === "subagent" &&
      t.lineage.parentThreadId &&
      !t.lineage.sideChat
    ) {
      const p = threadKey({ environmentId: t.environmentId, threadId: t.lineage.parentThreadId });
      const list = children.get(p) ?? [];
      list.push(t);
      children.set(p, list);
    }
  }
  for (const [key, parent] of remote)
    for (const child of children.get(key) ?? []) {
      const k = discoveryMemberKey(child);
      if (!remote.has(k))
        remote.set(k, {
          id: child.id,
          environmentId: child.environmentId,
          machine: parent.machine,
          title: child.title,
          model: child.modelSelection.model,
          role: "worker",
          ideaIds: [],
          updatedAt: child.updatedAt,
          status: discoveryOwnState(child),
          pending: pending(child),
          parentId: parent.id,
          parentEnvironmentId: parent.environmentId,
        });
    }
  return {
    local,
    remote,
    assigned,
    isPending: directory.isPending || linked.isPending,
    refreshLocal: directory.refresh,
    loading: (!directory.data && directory.isPending) || (!linked.data && linked.isPending),
    error: directory.error || linked.error,
    refresh: () => {
      directory.refresh();
      linked.refresh();
    },
  };
}
