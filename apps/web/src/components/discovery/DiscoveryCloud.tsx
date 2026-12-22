import type { EnvironmentId } from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { T, useMessages } from "gt-react";

import { useDocumentVisible } from "../../hooks/useDocumentVisible";
import { useNowMinute } from "../../hooks/useNowMinute";
import { discoveryEnvironment } from "../../state/discovery";
import { useEnvironmentQuery } from "../../state/query";
import { ThreadDetailsMachineLoad } from "../chat/ThreadDetailsMachineLoad";
import { DialogHeader, DialogPanel, DialogTitle } from "../ui/dialog";

export function DiscoveryMachines({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const m = useMessages();
  const visible = useDocumentVisible();
  const cloud = useEnvironmentQuery(
    visible ? discoveryEnvironment.cloud({ environmentId, input: {} }) : null,
    m,
  );
  const now = Date.parse(`${useNowMinute()}Z`);
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <T>Machines</T>
        </DialogTitle>
      </DialogHeader>
      <DialogPanel>
        {/* Its rows are padded for the side panel, so this lines them up with the dialog's own. */}
        <div className="-mx-4.5">
          <ThreadDetailsMachineLoad environmentId={environmentId} />
        </div>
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
