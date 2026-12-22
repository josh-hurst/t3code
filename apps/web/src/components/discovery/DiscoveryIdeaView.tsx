import { discoveryWayCounts } from "@t3tools/client-runtime/state/discovery";
import type {
  DiscoveryBoard,
  DiscoveryIdea,
  DiscoveryWay,
  EnvironmentId,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { part, plural, T, useGT, useMessages, Var } from "gt-react";
import type { ReactNode } from "react";

import { cn } from "../../lib/utils";
import { discoveryEnvironment } from "../../state/discovery";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { useNowMinute } from "../../hooks/useNowMinute";
import ChatMarkdown from "../ChatMarkdown";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { DialogFooter, DialogHeader, DialogPanel, DialogTitle } from "../ui/dialog";
import { DiscoveryInbox } from "./DiscoveryInbox";
import {
  DISCOVERY_ENDING_BADGE,
  DISCOVERY_ENDING_LABEL,
  discoveryActions,
  discoveryNext,
  type discoveryRequests,
} from "./discoveryBoard.logic";
import { DiscoveryReplyBox, DiscoveryTalkList, useDiscoveryTell } from "./DiscoveryReply";
import { DiscoveryPayoffLine, DiscoveryStatusPill, DiscoverySteps } from "./DiscoveryTile";
import { DiscoveryIdeaHistory } from "./DiscoveryTimeline";

function Stamp({
  value,
  label,
  warn = false,
}: {
  readonly value: ReactNode;
  readonly label: ReactNode;
  readonly warn?: boolean;
}) {
  return (
    <div className="rounded-md border bg-secondary px-2.5 py-2">
      <div className={cn("text-base font-semibold", warn && "text-warning-foreground")}>
        {value}
      </div>
      <div className="text-2xs text-muted-foreground">{label}</div>
    </div>
  );
}

function WayChip({ way }: { readonly way: DiscoveryWay }) {
  const gt = useGT();
  const attempts = gt`${plural(
    { count: way.attempts },
    {
      one: part`${{ count: way.attempts }} attempt`,
      other: part`${{ count: way.attempts }} attempts`,
    },
  )}`;
  const note =
    way.state === "untried"
      ? way.source === "user"
        ? gt`your hunch · never run`
        : way.source === "rescuer"
          ? gt`found by a rescue round · never run`
          : gt`never run`
      : way.note === undefined
        ? attempts
        : `${attempts} · ${way.note}`;
  return (
    <span
      className={cn(
        "rounded-md border px-2 py-0.5 text-xs",
        way.state === "closed" && "border-transparent bg-secondary",
        way.state === "open" && "border-info/70",
        way.state === "untried" &&
          (way.source === "user"
            ? "border-dashed border-warning/70"
            : "border-dashed text-muted-foreground"),
      )}
    >
      {way.name}
      <span
        className={cn(
          "ml-1.5",
          way.state === "closed" && "text-destructive-foreground",
          way.state === "open" && "text-info-foreground",
          way.state === "untried" && way.source === "user" && "text-warning-foreground",
        )}
      >
        {note}
      </span>
    </span>
  );
}

function EvidenceSource({
  source,
  cwd,
  environmentId,
}: {
  readonly source: string;
  readonly cwd: string;
  readonly environmentId: EnvironmentId;
}) {
  const links = source.split(", ");
  const toLink = (target: string) => {
    if (/^t3-thread:\/\/v2\/[\w:./%-]+$/.test(target)) return `[](${target})`;
    if (
      /^(?:[\w.-]+\/)+[\w.-]+\.[\w-]+(?::\d+)?$/.test(target) &&
      !target.split("/").includes("..")
    )
      return `[${target}](./${target})`;
    return undefined;
  };
  const markdown = links.map(toLink);
  return (
    <div className="mt-0.5 text-2xs text-muted-foreground [overflow-wrap:anywhere]">
      {markdown.every(Boolean) ? (
        <ChatMarkdown inline environmentId={environmentId} text={markdown.join(" · ")} cwd={cwd} />
      ) : (
        source
      )}
    </div>
  );
}

function Evidence({
  idea,
  cwd,
  environmentId,
}: {
  readonly idea: DiscoveryIdea;
  readonly cwd: string;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const dimensions = [
    ["validity", gt`Scientific validity`],
    ["magnitude", gt`Size of the effect`],
    ["applicability", gt`Real-world applicability`],
    ["commercial", gt`Commercial potential`],
    ["potential", gt`Room to improve`],
  ] as const;
  return (
    <details open={!!idea.assessment} className="group text-xs">
      <summary className="cursor-pointer text-sm font-semibold">
        <T>Evidence and potential</T>
        {!idea.assessment ? (
          <span className="ml-2 text-xs font-normal text-muted-foreground">
            <T>Not assessed</T>
          </span>
        ) : null}
      </summary>
      <dl className="mt-1 mb-0 divide-y divide-border">
        {dimensions.map(([key, label]) => {
          const entry = idea.assessment?.[key];
          return (
            <div
              key={key}
              className="grid gap-0.5 py-1.5 @sm/discovery:grid-cols-[minmax(7rem,30%)_1fr] @sm/discovery:gap-3"
            >
              <dt className="font-medium text-muted-foreground">{label}</dt>
              <dd className="m-0 min-w-0 [overflow-wrap:anywhere]">
                {entry ? (
                  entry.summary
                ) : (
                  <span className="text-muted-foreground">
                    <T>Unknown</T>
                  </span>
                )}
                {entry?.source ? (
                  <EvidenceSource environmentId={environmentId} source={entry.source} cwd={cwd} />
                ) : null}
              </dd>
            </div>
          );
        })}
      </dl>
    </details>
  );
}

/** One idea opened up: the effort the server counted, every way named for it, and how it ended. */
export function DiscoveryIdeaView({
  cwd,
  environmentId,
  board,
  requests,
  idea,
  canOperate,
}: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly board: DiscoveryBoard;
  readonly requests: ReturnType<typeof discoveryRequests>;
  readonly idea: DiscoveryIdea;
  readonly canOperate: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const setIdea = useAtomCommand(discoveryEnvironment.setIdea);
  const tell = useDiscoveryTell(environmentId, board.projectId);
  const ways = discoveryWayCounts(idea);
  const decisions = board.decisions.filter((decision) => decision.ideaId === idea.id);
  const talk = board.talk.filter(
    (line) => line.ideaId === idea.id && line.decisionId === undefined,
  );
  const updates = (board.updates ?? []).filter((update) => update.ideaId === idea.id);
  const ending = idea.ending;
  const actions = discoveryActions(
    {
      ideas: ending ? [] : [idea],
      decisions,
      errands: board.errands.filter((item) => item.ideaId === idea.id),
    },
    requests.filter(
      (request) =>
        !ending &&
        idea.threadId &&
        (request.id === idea.threadId || request.workers?.has(idea.threadId)),
    ),
  );
  const latest = updates[0];
  const sameReport = !ending && latest?.after !== undefined && latest.after === idea.headline;
  const sameEnd =
    ending &&
    latest &&
    (latest.kind === "ended" || latest.kind === "win") &&
    latest.after &&
    ending.reason.startsWith(latest.after);
  const history = sameReport || sameEnd ? updates.slice(1) : updates;
  const background = [
    ending && idea.detail !== ending.reason ? idea.detail : undefined,
    idea.about !== ending?.reason && idea.about !== idea.detail ? idea.about : undefined,
  ].filter((text): text is string => !!text);
  const goal = board.goals.find((candidate) => candidate.id === idea.goalId);
  const next = discoveryNext(idea, goal);
  const act = (action: "shelve" | "reopen") =>
    void setIdea({
      environmentId,
      input: { projectId: board.projectId, ideaId: idea.id, action },
    });
  return (
    <>
      <DialogHeader>
        <div className="mr-7 flex flex-wrap items-center gap-2">
          <DialogTitle>{idea.name}</DialogTitle>
          {idea.withdrawn ? (
            <Badge variant="destructive">
              <T>Evidence unavailable</T>
            </Badge>
          ) : ending === undefined ? (
            <DiscoveryStatusPill status={idea.status} />
          ) : (
            <Badge variant={DISCOVERY_ENDING_BADGE[ending.how]}>
              {m(DISCOVERY_ENDING_LABEL[ending.how])}
            </Badge>
          )}
        </div>
        {idea.withdrawn ? (
          <p className="m-0 text-sm text-destructive-foreground">{idea.withdrawn}</p>
        ) : null}
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          {goal && board.goals.length > 1 ? <span>{goal.name}</span> : null}
          {idea.payoff ? (
            <span>
              <DiscoveryPayoffLine payoff={idea.payoff} />
            </span>
          ) : null}
          <span>
            {" "}
            {gt`started ${{ when: formatRelativeTimeLabel(idea.createdAt, m, now) }} · last written ${{ updated: formatRelativeTimeLabel(idea.updatedAt, m, now) }}`}
          </span>
        </div>
      </DialogHeader>
      <DialogPanel>
        <div className="@container/discovery flex min-w-0 flex-col gap-4 text-row-title wrap-anywhere">
          {ending === undefined ? null : (
            <section>
              <h3 className="m-0 mb-1 text-sm font-semibold">
                <T>How it ended</T>
              </h3>
              <div className="rounded-xl border bg-card px-4 py-3">
                {idea.headline && idea.headline !== ending.reason ? (
                  <p className="m-0 mb-1 text-base font-semibold">{idea.headline}</p>
                ) : null}
                <p className="m-0">{ending.reason}</p>
                {ending.reopenWhen === undefined ? null : (
                  <p className="m-0 mt-1 text-xs text-muted-foreground">
                    <T>
                      Pick it up again when: <Var>{ending.reopenWhen}</Var>
                    </T>
                  </p>
                )}
                {ending.leftBehind === undefined ? null : (
                  <p className="m-0 mt-1 text-xs text-muted-foreground">
                    <T>
                      Left behind: <Var>{ending.leftBehind}</Var>
                    </T>
                  </p>
                )}
              </div>
            </section>
          )}
          {!ending && (idea.headline || idea.detail || next) ? (
            <section className="rounded-xl border bg-card px-4 py-3">
              {sameReport ? (
                <DiscoveryIdeaHistory updates={[latest]} />
              ) : idea.headline ? (
                <p className="m-0 text-base font-semibold">{idea.headline}</p>
              ) : null}
              {idea.detail && (!sameReport || latest.note !== idea.detail) ? (
                <p className="m-0 mt-1 leading-relaxed">{idea.detail}</p>
              ) : null}
              {next ? (
                <p className="m-0 mt-2 text-muted-foreground">
                  <span className="font-medium text-foreground">
                    <T context="label before what will be done next on an idea">Next</T>
                  </span>{" "}
                  {next.text}
                </p>
              ) : null}
            </section>
          ) : null}
          {actions.count > 0 || actions.done.length > 0 ? (
            <DiscoveryInbox
              environmentId={environmentId}
              board={board}
              canOperate={canOperate}
              actions={actions}
            />
          ) : null}
          <Evidence idea={idea} cwd={cwd} environmentId={environmentId} />
          {history.length > 0 ? (
            <section>
              <h3 className="m-0 mb-2 text-sm font-semibold">
                <T>What happened</T>
              </h3>
              <DiscoveryIdeaHistory updates={history.slice(0, 3)} />
              {history.length > 3 ? (
                <details className="mt-2 text-xs">
                  <summary className="mb-2 cursor-pointer font-medium text-muted-foreground">
                    <T>Show earlier activity</T>
                  </summary>
                  <DiscoveryIdeaHistory updates={history.slice(3)} />
                </details>
              ) : null}
            </section>
          ) : null}
          {idea.ending !== undefined ||
          (idea.status === "waiting_on_you" && !decisions.length) ? null : (
            <section className="rounded-xl border bg-card px-4 py-3">
              <DiscoveryReplyBox
                send={(text) => tell({ ideaId: idea.id }, text)}
                canOperate={canOperate}
                placeholder={gt`Say what to do next, push back or add a hunch. It goes to the thread working on this.`}
                label={gt`A note about this idea`}
                sendLabel={<T context="verb, sends a typed reply">Send</T>}
                sentLabel={<T>Sent. The reply appears below.</T>}
              />
              {talk.length === 0 ? null : (
                <div className="mt-3 border-t pt-3">
                  <DiscoveryTalkList environmentId={environmentId} lines={talk} />
                </div>
              )}
            </section>
          )}
          {idea.steps.length > 0 ? (
            <section>
              <h3 className="m-0 mb-2 text-sm font-semibold">
                <T context="the steps of a piece of work">Steps</T>
              </h3>
              <div className="px-2">
                <DiscoverySteps idea={idea} finish={goal?.finish} />
              </div>
            </section>
          ) : null}
          {background.length ? (
            <details>
              <summary className="mb-1 cursor-pointer text-sm font-semibold">
                <T>Background</T>
              </summary>
              {background.map((text) => (
                <p key={text} className="m-0 mt-1 leading-relaxed">
                  {text}
                </p>
              ))}
            </details>
          ) : null}
          <section className="rounded-xl border bg-card pb-3">
            <div className="grid grid-cols-2 gap-2 px-4 pt-3 @xl/discovery:grid-cols-4">
              <Stamp
                value={`${ways.tried} / ${ways.total}`}
                label={<T context="ways of attacking a problem">ways tried</T>}
              />
              <Stamp value={idea.effort.attempts} label={<T>attempts recorded</T>} />
              <Stamp
                value={`${idea.effort.threads} / ${idea.effort.models}`}
                label={<T>threads / models that worked on it</T>}
              />
              <Stamp
                value={
                  idea.effort.checkedByOther ? (
                    <T context="a second model checked the result">Yes</T>
                  ) : (
                    <T context="no second model checked the result">No</T>
                  )
                }
                label={<T>checked by another model</T>}
                warn={!idea.effort.checkedByOther}
              />
            </div>
            <p className="m-0 px-4 pt-2 pb-3 text-xs text-muted-foreground">
              {idea.imported === true ? (
                <T>
                  Imported from old threads. The ways and attempts are what an agent read there. T3
                  Code checked which threads and models they were.
                </T>
              ) : (
                <T>
                  T3 Code counts these from the threads that wrote to the idea. An agent cannot set
                  them.
                </T>
              )}
            </p>
            <details className="border-t px-4 pt-2">
              <summary className="cursor-pointer text-sm font-medium">
                <T>What was tried</T>
              </summary>
              <p className="m-0 mt-1 text-xs text-muted-foreground">
                <T>
                  A way counts as run dry after three attempts. Only a test or a source closes one.
                </T>
              </p>
              <div className="mt-3">
                {idea.ways.length === 0 ? (
                  <p className="m-0 text-xs text-muted-foreground">
                    <T>No way has been named for this idea yet.</T>
                  </p>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-1.5">
                      {idea.ways.map((way) => (
                        <WayChip key={way.name} way={way} />
                      ))}
                    </div>
                    <p className="m-0 mt-2.5 text-xs text-muted-foreground">
                      <T>
                        Filled: closed by a test or a source. Outlined: tried and still open.
                        Dashed: named and never tried.
                      </T>
                    </p>
                  </>
                )}
              </div>
            </details>
          </section>
        </div>
      </DialogPanel>
      <DialogFooter variant="bare">
        {ending === undefined ? (
          <Button size="sm" variant="outline" disabled={!canOperate} onClick={() => act("shelve")}>
            <T context="verb, puts an idea on the shelf">Shelve</T>
          </Button>
        ) : (
          <Button size="sm" disabled={!canOperate} onClick={() => act("reopen")}>
            <T context="verb, puts a shelved idea back on the board">Reopen</T>
          </Button>
        )}
        {idea.threadId === undefined ? null : (
          <Button
            size="sm"
            variant="ghost"
            render={
              <Link
                to="/$environmentId/$threadId"
                params={{ environmentId, threadId: idea.threadId }}
              />
            }
          >
            <T>Open thread</T>
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
