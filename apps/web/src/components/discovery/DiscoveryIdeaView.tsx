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
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { useNowMinute } from "../../hooks/useNowMinute";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { DiscoverySectionHeading } from "./DiscoveryBoardView";
import { DISCOVERY_ENDING_BADGE, DISCOVERY_ENDING_LABEL } from "./discoveryBoard.logic";
import { DiscoveryDecisionRow } from "./DiscoveryDecisions";
import { DiscoveryReplyBox, DiscoveryTalkList, useDiscoveryTell } from "./DiscoveryReply";
import { DiscoveryPayoffLine, DiscoveryStatusPill, DiscoverySteps } from "./DiscoveryTile";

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

/** One idea opened up: the effort the server counted, every way named for it, and how it ended. */
export function DiscoveryIdeaView({
  environmentId,
  board,
  idea,
  canOperate,
}: {
  readonly environmentId: EnvironmentId;
  readonly board: DiscoveryBoard;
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
  const talk = board.talk.filter((line) => line.ideaId === idea.id);
  const ending = idea.ending;
  // Named only where the board has more than one goal to tell apart.
  const goal =
    board.goals.length < 2
      ? undefined
      : board.goals.find((candidate) => candidate.id === idea.goalId);
  const act = (action: "shelve" | "reopen") =>
    void setIdea({
      environmentId,
      input: { projectId: board.projectId, ideaId: idea.id, action },
    });
  return (
    <div className="flex flex-col gap-4">
      <section className="rounded-xl border bg-card">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1.5 px-4 pt-3">
          <h2 className="m-0 min-w-0 text-base font-semibold">{idea.name}</h2>
          {ending === undefined ? (
            <DiscoveryStatusPill status={idea.status} />
          ) : (
            <Badge variant={DISCOVERY_ENDING_BADGE[ending.how]}>
              {m(DISCOVERY_ENDING_LABEL[ending.how])}
            </Badge>
          )}
        </div>
        <p className="m-0 px-4 pt-1 text-xs text-muted-foreground">
          {goal === undefined ? null : `${goal.name} · `}
          <DiscoveryPayoffLine payoff={idea.payoff} />
          {" · "}
          {gt`started ${{ when: formatRelativeTimeLabel(idea.createdAt, now, m) }} · last written ${{ updated: formatRelativeTimeLabel(idea.updatedAt, now, m) }}`}
        </p>
        {idea.about === undefined ? null : <p className="m-0 px-4 pt-2">{idea.about}</p>}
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
              Imported from old threads. The ways and attempts are what an agent read there. T3 Code
              checked which threads and models they were.
            </T>
          ) : (
            <T>
              T3 Code counts these from the threads that wrote to the idea. An agent cannot set
              them.
            </T>
          )}
        </p>
      </section>

      {idea.ending !== undefined ? null : (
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

      {decisions.length === 0 ? null : (
        <section className="rounded-xl border border-warning/50 bg-card pb-1">
          <h2 className="m-0 flex items-center gap-1.5 px-4 pt-2.5 text-xs font-semibold text-warning-foreground">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" />
            <T>Needs you · agents are waiting</T>
          </h2>
          <div className="divide-y">
            {decisions.map((decision) => (
              <DiscoveryDecisionRow
                key={decision.id}
                environmentId={environmentId}
                board={board}
                decision={decision}
                canOperate={canOperate}
              />
            ))}
          </div>
        </section>
      )}

      {ending === undefined ? null : (
        <section>
          <DiscoverySectionHeading
            title={<T>How it ended</T>}
            note={formatRelativeTimeLabel(ending.at, now, m)}
          />
          <div className="rounded-xl border bg-card px-4 py-3">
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

      <section>
        <DiscoverySectionHeading
          title={<T>What was tried</T>}
          note={
            <T>A way counts as run dry after three attempts. Only a test or a source closes one.</T>
          }
        />
        <div className="rounded-xl border bg-card px-4 py-3">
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
                  Filled: closed by a test or a source. Outlined: tried and still open. Dashed:
                  named and never tried.
                </T>
              </p>
            </>
          )}
        </div>
      </section>

      {idea.steps.length === 0 &&
      idea.headline === undefined &&
      idea.detail === undefined ? null : (
        <section>
          <DiscoverySectionHeading title={<T context="the steps of a piece of work">Steps</T>} />
          <div className="rounded-xl border bg-card px-4 py-3">
            <DiscoverySteps
              idea={idea}
              status={idea.status}
              finish={board.goals.find((candidate) => candidate.id === idea.goalId)?.finish}
            />
          </div>
        </section>
      )}

      <div className="flex flex-wrap gap-1.5 px-4">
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
            <T>Open the thread that last worked on it</T>
          </Button>
        )}
      </div>
    </div>
  );
}
