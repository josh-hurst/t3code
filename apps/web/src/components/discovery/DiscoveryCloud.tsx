import type { DiscoveryBoard, EnvironmentId } from "@t3tools/contracts";
import { formatUsd } from "@t3tools/shared/usageFormat";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { part, plural, T, useGT, useMessages, Var } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { useState } from "react";

import { useDocumentVisible } from "../../hooks/useDocumentVisible";
import { useNowMinute } from "../../hooks/useNowMinute";
import { discoveryEnvironment } from "../../state/discovery";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { ThreadDetailsMachineLoad } from "../chat/ThreadDetailsMachineLoad";
import { Button } from "../ui/button";
import { discoveryCloudRows, type DiscoveryComputeRow } from "./discoveryBoard.logic";

/**
 * The computer the agents run on and the machines they rent, closed to one line that says what
 * is running and what it costs. It opens to the load and each machine, so a board with a day of
 * stopped machines does not carry them down its side.
 */
export function DiscoveryMachines({
  environmentId,
  board,
  canOperate,
}: {
  readonly environmentId: EnvironmentId;
  readonly board: DiscoveryBoard;
  readonly canOperate: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const visible = useDocumentVisible();
  const cloud = useEnvironmentQuery(
    visible ? discoveryEnvironment.cloud({ environmentId, input: {} }) : null,
    m,
  ).data;
  const now = Date.parse(`${useNowMinute()}Z`);
  const { running, unrecorded, ratePerHour } = discoveryCloudRows(board.compute, cloud, now);
  const Chevron = open ? ChevronUpIcon : ChevronDownIcon;
  return (
    <section
      aria-label={gt`Computer and cloud machines`}
      className="flex min-h-0 shrink-0 flex-col overflow-hidden rounded-xl border bg-card"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full cursor-pointer items-center gap-2 px-4 py-2.5 text-left text-xs outline-none hover:bg-accent/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <span className="font-semibold text-foreground">
          <T context="heading over the computer agents run on and the cloud machines they rent">
            Machines
          </T>
        </span>
        <span className="min-w-0 flex-1 text-muted-foreground">
          {running.length === 0
            ? unrecorded.length > 0
              ? null
              : gt`No active rentals recorded`
            : ratePerHour > 0
              ? gt`${{ count: running.length }} running · ${{ rate: formatUsd(ratePerHour) }} an hour`
              : gt`${{ count: running.length }} running`}
          {unrecorded.length === 0 ? null : (
            <span className="text-warning-foreground">
              {running.length > 0 ? " · " : null}
              {gt`${plural(
                { count: unrecorded.length },
                {
                  one: part`${{ count: unrecorded.length }} running outside this board`,
                  other: part`${{ count: unrecorded.length }} running outside this board`,
                },
              )}`}
            </span>
          )}
        </span>
        <Chevron aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </button>
      {open ? (
        <div className="max-h-[50dvh] min-h-0 overflow-y-auto overscroll-y-contain border-t">
          {/* Hidden until the first sample arrives, so the heading never sits over nothing. */}
          <div className="border-b border-border/65 [&:not(:has(section))]:hidden">
            <h3 className="m-0 px-4.5 pt-3 text-xs font-semibold">
              <T context="heading over the CPU, memory and disk of the machine the agents run on">
                Computer
              </T>
            </h3>
            <ThreadDetailsMachineLoad environmentId={environmentId} />
          </div>
          <DiscoveryCloudSection
            environmentId={environmentId}
            board={board}
            canOperate={canOperate}
          />
        </div>
      ) : null}
    </section>
  );
}

/**
 * Rented machines: what agents recorded, with spend and shutdown timer, set against what the
 * cloud account lists. The two disagreeing is how a machine left running gets noticed.
 */
function DiscoveryCloudSection({
  environmentId,
  board,
  canOperate,
}: {
  readonly environmentId: EnvironmentId;
  readonly board: DiscoveryBoard;
  readonly canOperate: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const visible = useDocumentVisible();
  // Each read starts a process on the server, so a tab nobody is looking at stops asking.
  const cloud = useEnvironmentQuery(
    visible ? discoveryEnvironment.cloud({ environmentId, input: {} }) : null,
    m,
  ).data;
  const now = Date.parse(`${useNowMinute()}Z`);
  const setCompute = useAtomCommand(discoveryEnvironment.setCompute);
  const [showingStopped, setShowingStopped] = useState(false);
  const { running, stopped, unrecorded, ratePerHour } = discoveryCloudRows(
    board.compute,
    cloud,
    now,
  );
  const account = cloud?.region === undefined ? "AWS" : `AWS ${cloud.region}`;
  const mark = (row: DiscoveryComputeRow, stillRunning: boolean) =>
    void setCompute({
      environmentId,
      input: { projectId: board.projectId, computeId: row.record.id, running: stillRunning },
    });
  const ran = (row: DiscoveryComputeRow) => formatDuration(row.ranMs, m);

  return (
    <section aria-labelledby="discovery-cloud-heading" className="px-4.5 pt-2.5 pb-3 text-xs">
      <div className="flex items-baseline justify-between gap-2">
        <h3 id="discovery-cloud-heading" className="m-0 text-xs font-semibold">
          <T context="heading over the rented cloud machines agents are running">Cloud</T>
        </h3>
        {ratePerHour > 0 ? (
          <span className="text-muted-foreground tabular-nums">
            <T>
              <Var>{formatUsd(ratePerHour)}</Var> an hour
            </T>
          </span>
        ) : null}
      </div>

      {running.length === 0 ? (
        <p className="m-0 mt-1 text-muted-foreground">
          {cloud?.available === true && cloud.machines.length === 0
            ? gt`Nothing running. ${{ account }} lists no machines.`
            : gt`No cloud machines recorded as running.`}
        </p>
      ) : (
        <ul className="m-0 mt-1.5 flex list-none flex-col gap-2.5 p-0">
          {running.map((row) => {
            const total = row.record.machineIds.length;
            return (
              <li key={row.record.id}>
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 truncate font-medium text-foreground">
                    {row.record.name}
                  </div>
                  <Button
                    size="xs"
                    variant="outline"
                    className="shrink-0"
                    disabled={!canOperate}
                    onClick={() => mark(row, false)}
                  >
                    <T>Mark stopped</T>
                  </Button>
                </div>
                <div className="mt-0.5 text-muted-foreground">{row.record.where}</div>
                <div className="text-muted-foreground tabular-nums">
                  {row.spend === null
                    ? gt`Running ${{ time: ran(row) }}`
                    : gt`Running ${{ time: ran(row) }} · ${{ spend: formatUsd(row.spend) }} so far`}
                </div>
                {row.shutsDownInMs === null ? (
                  <div className="text-warning-foreground">
                    <T>No shutdown timer recorded.</T>
                  </div>
                ) : row.shutsDownInMs < 0 ? (
                  <div className="text-warning-foreground tabular-nums">
                    {gt`Was due to shut itself down ${{ time: formatDuration(-row.shutsDownInMs, m) }} ago.`}
                  </div>
                ) : (
                  <div className="text-muted-foreground tabular-nums">
                    {gt`Shuts itself down in ${{ time: formatDuration(row.shutsDownInMs, m) }}.`}
                  </div>
                )}
                {row.listed === null ? (
                  cloud?.available === true ? (
                    <div className="text-muted-foreground">
                      {gt`Not checked against ${{ account }}: no machine ids recorded.`}
                    </div>
                  ) : null
                ) : row.listed === 0 ? (
                  <div className="text-warning-foreground">
                    {gt`${{ account }} does not list it as running.`}
                  </div>
                ) : row.listed < total ? (
                  <div className="text-warning-foreground tabular-nums">
                    {gt`${{ account }} lists ${{ listed: row.listed }} of ${{ total }} as running.`}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {cloud?.available === false && running.length > 0 ? (
        <p className="m-0 mt-2 text-muted-foreground">
          <T>
            Not checked against AWS: its command line is missing or signed out on this computer.
          </T>
        </p>
      ) : null}

      {unrecorded.length === 0 ? null : (
        <div className="mt-2.5 border-t border-border/65 pt-2">
          <div className="font-medium text-foreground">
            {gt`Running on ${{ account }}, not recorded on this board`}
          </div>
          <ul className="m-0 mt-1 flex list-none flex-col gap-1.5 p-0">
            {unrecorded.map((machine) => {
              const up = formatDuration(Math.max(0, now - Date.parse(machine.launchedAt)), m);
              return (
                <li key={machine.id}>
                  <div className="truncate text-foreground">{machine.label ?? machine.id}</div>
                  <div className="text-muted-foreground tabular-nums">
                    {machine.spot
                      ? gt`${{ type: machine.type }} · Spot · up ${{ time: up }}`
                      : gt`${{ type: machine.type }} · up ${{ time: up }}`}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {stopped.length === 0 ? null : (
        <div className="mt-2.5 border-t border-border/65 pt-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-muted-foreground">
              {gt`${{ count: stopped.length }} stopped in the last day`}
            </span>
            <Button
              size="xs"
              variant="ghost"
              aria-expanded={showingStopped}
              onClick={() => setShowingStopped(!showingStopped)}
            >
              {showingStopped ? (
                <T context="verb, hides a list">Hide</T>
              ) : (
                <T context="verb, opens a list">Show</T>
              )}
            </Button>
          </div>
          <ul
            className={showingStopped ? "m-0 mt-1 flex list-none flex-col gap-1.5 p-0" : "hidden"}
          >
            {stopped.map((row) => (
              <li key={row.record.id}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 text-muted-foreground">
                    <div className="truncate">{row.record.name}</div>
                    <div className="tabular-nums">
                      {row.spend === null
                        ? gt`Ran ${{ time: ran(row) }}`
                        : gt`Ran ${{ time: ran(row) }} · ${{ spend: formatUsd(row.spend) }}`}
                    </div>
                  </div>
                  <Button
                    size="xs"
                    variant="outline"
                    className="shrink-0"
                    disabled={!canOperate}
                    onClick={() => mark(row, true)}
                  >
                    <T context="marks a cloud machine recorded as stopped as running again">
                      Still running
                    </T>
                  </Button>
                </div>
                {row.listed !== null && row.listed > 0 ? (
                  <div className="text-warning-foreground">
                    {gt`${{ account }} still lists it as running.`}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      )}

      {cloud?.available === true && (running.length > 0 || stopped.length > 0) ? (
        <p className="m-0 mt-2.5 text-muted-foreground">
          {gt`Checked against ${{ account }}. Machines elsewhere are not seen.`}
        </p>
      ) : null}
    </section>
  );
}
