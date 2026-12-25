import { discoveryAgentsByMachine } from "@t3tools/client-runtime/state/discovery";
import type { DiscoveryMachineLoad, EnvironmentId, ProjectId } from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { T, useGT, useMessages } from "gt-react";
import { MonitorIcon } from "lucide-react";

import { useDocumentVisible } from "../../hooks/useDocumentVisible";
import { useNowMinute } from "../../hooks/useNowMinute";
import { formatBytes } from "../../lib/formatBytes";
import { discoveryEnvironment } from "../../state/discovery";
import { useConnectedEnvironmentIds } from "../../state/environments";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { useEnvironmentQuery } from "../../state/query";
import { ThreadDetailsMachineLoad } from "../chat/ThreadDetailsMachineLoad";
import { UsageRow } from "../chat/ThreadDetailsUsage";
import { DialogHeader, DialogPanel, DialogTitle } from "../ui/dialog";
import { AgentCount, useMachineName } from "./DiscoveryAgents";

/** The load as the server read it, for a machine this app has no connection of its own to. */
function ReportedLoad({ load }: { readonly load: DiscoveryMachineLoad }) {
  const gt = useGT();
  const { cpuUsedPercent: cpu, memoryAvailableGb: free, memoryTotalGb: total } = load;
  const used = total - free;
  return (
    <div className="grid grid-cols-[auto_minmax(1.5rem,1fr)_auto] gap-x-3 px-2 pt-2 pb-2.5 text-xs">
      <UsageRow
        label={gt({ context: "machine load row label" })`CPU`}
        fill={cpu}
        tone={null}
        muted
        value={cpu === null ? gt`Unavailable` : `${Math.round(cpu)}%`}
        tooltip={gt`Read within the last minute`}
      />
      <UsageRow
        label={gt({ context: "machine load row label" })`Memory`}
        fill={total > 0 ? (used / total) * 100 : null}
        tone={null}
        muted
        value={`${formatBytes(used * 1e9)} / ${formatBytes(total * 1e9)}`}
        tooltip={gt`Read within the last minute`}
      />
    </div>
  );
}

export function DiscoveryMachines({
  environmentId,
  projectId,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}) {
  const m = useMessages();
  const visible = useDocumentVisible();
  const cloud = useEnvironmentQuery(
    visible ? discoveryEnvironment.cloud({ environmentId, input: {} }) : null,
    m,
  );
  const connected = useConnectedEnvironmentIds();
  const activity = useEnvironmentQuery(
    connected.includes(environmentId)
      ? discoveryEnvironment.running({ environmentId, input: { projectId } })
      : null,
    m,
  );
  const running = activity.data?.running ?? [];
  const loads = activity.data?.machines ?? [];
  const branches = discoveryAgentsByMachine(running, loads);
  const machineName = useMachineName(environmentId, running);
  // A machine whose link expired is still listed while agents are on it.
  const ids = new Set([
    undefined,
    ...useLinkedEnvironments(environmentId).keys(),
    ...branches.map((branch) => branch.agents[0]?.row.environmentId),
  ]);
  const now = Date.parse(`${useNowMinute()}Z`);
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <T>Machines</T>
        </DialogTitle>
      </DialogHeader>
      <DialogPanel>
        {[...ids].map((id) => {
          const load = loads.find((one) => one.environmentId === id);
          const live = connected.includes(id ?? environmentId);
          const count = branches.find((branch) => branch.key === id)?.count ?? 0;
          return (
            <section key={id ?? ""} className="text-sm">
              <div className="flex items-center gap-2">
                <MonitorIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <h3 className="min-w-0 flex-1 truncate font-semibold">{machineName(id)}</h3>
                {activity.data && (live || load) ? (
                  <span className="text-xs font-medium text-muted-foreground tabular-nums">
                    <AgentCount count={count} />
                  </span>
                ) : null}
              </div>
              {live || load ? (
                // Its rows are padded for the side panel, so this lines them up with the dialog's.
                <div className="-mx-4.5">
                  {live ? (
                    <ThreadDetailsMachineLoad environmentId={id ?? environmentId} />
                  ) : load ? (
                    <ReportedLoad load={load} />
                  ) : null}
                </div>
              ) : (
                <p className="pt-1 pb-3 text-xs text-muted-foreground" role="status">
                  {loads.length > 0 ? (
                    <T>Did not answer. It may be off or asleep.</T>
                  ) : activity.error || !connected.includes(environmentId) ? (
                    <T>Unavailable while the environment is offline.</T>
                  ) : (
                    <T>Checking…</T>
                  )}
                </p>
              )}
            </section>
          );
        })}
        <section className="space-y-2 text-sm">
          <h3 className="font-semibold">AWS {cloud.data?.region}</h3>
          {cloud.error ? (
            <p role="alert">{cloud.error}</p>
          ) : !cloud.data ? (
            <T>Loading…</T>
          ) : !cloud.data.available ? (
            <T>Cloud status unavailable.</T>
          ) : !cloud.data.machines.length ? (
            <T>No running machines in this region.</T>
          ) : (
            cloud.data.machines.map((machine) => (
              <div
                key={machine.id}
                className="flex flex-wrap items-center justify-between gap-2 border-t py-2"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium">{machine.label ?? machine.id}</div>
                  <div className="text-xs text-muted-foreground">
                    {machine.type}
                    {machine.label ? ` · ${machine.id}` : null}
                  </div>
                </div>
                <span className="tabular-nums">
                  {formatDuration(now - Date.parse(machine.launchedAt), m)}
                </span>
              </div>
            ))
          )}
        </section>
      </DialogPanel>
    </>
  );
}
