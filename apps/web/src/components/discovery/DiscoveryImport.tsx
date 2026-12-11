import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { part, plural, T, useGT } from "gt-react";
import { XIcon } from "lucide-react";

import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { Button } from "../ui/button";

export interface DiscoveryImportThread {
  readonly threadId: ThreadId;
  readonly title: string;
}

/**
 * Threads dropped on the board, waiting to be imported. Starting opens a new thread in the project
 * with the request written out, so the owner picks the model that does the reading.
 */
export function DiscoveryImportTray({
  environmentId,
  projectId,
  threads,
  canOperate,
  onChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly threads: ReadonlyArray<DiscoveryImportThread>;
  readonly canOperate: boolean;
  readonly onChange: (threads: ReadonlyArray<DiscoveryImportThread>) => void;
}) {
  const gt = useGT();
  const newThread = useNewThreadHandler();
  const start = async () => {
    const prompt = [
      gt`Import these threads into this project's Discovery board. Read the board first: its guide says how to import.`,
      "",
      ...threads.map((thread) => `- ${thread.title} (thread id: ${thread.threadId})`),
    ].join("\n");
    const opened = await newThread(scopeProjectRef(environmentId, projectId), { prompt });
    if (opened !== null) onChange([]);
  };
  return (
    // Stays in view: a thread can be dropped anywhere on a long board.
    <section className="sticky top-4 z-10 rounded-xl border border-primary/50 bg-card px-4 py-3 shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <h2 className="m-0 text-xs font-semibold">
          {gt`${plural(
            { count: threads.length },
            {
              one: part`Import ${{ count: threads.length }} thread`,
              other: part`Import ${{ count: threads.length }} threads`,
            },
          )}`}
        </h2>
        <div className="flex gap-1.5">
          <Button size="xs" variant="outline" onClick={() => onChange([])}>
            <T context="verb, empties the list of threads waiting to be imported">Clear</T>
          </Button>
          <Button size="xs" disabled={!canOperate} onClick={() => void start()}>
            <T>Start import</T>
          </Button>
        </div>
      </div>
      <ul className="m-0 mt-2 flex list-none flex-wrap gap-1.5 p-0">
        {threads.map((thread) => (
          <li
            key={thread.threadId}
            className="flex max-w-full items-center gap-1 rounded-full border py-0.5 ps-2.5 pe-1 text-xs"
          >
            <span className="min-w-0 truncate">{thread.title}</span>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Remove ${{ title: thread.title }}`}
              onClick={() =>
                onChange(threads.filter((other) => other.threadId !== thread.threadId))
              }
            >
              <XIcon />
            </Button>
          </li>
        ))}
      </ul>
      <p className="m-0 mt-2 text-xs text-muted-foreground">
        <T>
          Starting opens a new thread here with the request written out. Pick the model and send. It
          reads each thread and its sub-threads, and ideas appear on the board as it goes. Drag in
          more threads first if you want them in the same run.
        </T>
      </p>
    </section>
  );
}
