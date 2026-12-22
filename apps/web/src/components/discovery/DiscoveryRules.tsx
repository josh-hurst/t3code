import { discoveryPathStages, type DiscoveryBoard, type EnvironmentId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { Fragment } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { Button } from "../ui/button";
import { DiscoveryReviewSettings } from "./DiscoveryReview";
import { DiscoverySectionHeading } from "./DiscoveryBoardView";

/** What every agent in the project is told, and what agents decided without asking. */
export function DiscoveryRules({
  environmentId,
  board,
  canOperate,
  onTurnOff,
}: {
  readonly environmentId: EnvironmentId;
  readonly board: DiscoveryBoard;
  readonly canOperate: boolean;
  readonly onTurnOff: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  return (
    <div className="flex flex-col gap-4">
      <DiscoveryReviewSettings
        environmentId={environmentId}
        board={board}
        canOperate={canOperate}
      />
      {board.goals.length === 0 ? (
        <section>
          <DiscoverySectionHeading title={<T>Given to every agent that reads the board</T>} />
          <p className="m-0 rounded-xl border border-dashed px-4 py-3 text-xs text-muted-foreground">
            <T>
              No goal yet. Tell an agent in this project what you are after and what counts as worth
              the effort. It writes them here.
            </T>
          </p>
        </section>
      ) : (
        board.goals.map((goal) => (
          <section key={goal.id}>
            <DiscoverySectionHeading
              title={goal.name}
              note={<T>written by its lead thread from what you tell it</T>}
            />
            <div className="divide-y rounded-xl border bg-card">
              <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 px-4 py-3">
                <dt className="text-xs text-muted-foreground">
                  <T context="what the research is after">Goal</T>
                </dt>
                <dd className="m-0">{goal.goal}</dd>
                {goal.bar === undefined ? null : (
                  <>
                    <dt className="text-xs text-muted-foreground">
                      <T context="how good a result must be to be worth the work">Bar</T>
                    </dt>
                    <dd className="m-0">{goal.bar}</dd>
                  </>
                )}
                {goal.edge === undefined ? null : (
                  <>
                    <dt className="text-xs text-muted-foreground">
                      <T context="the advantage the work relies on">Edge</T>
                    </dt>
                    <dd className="m-0">{goal.edge}</dd>
                  </>
                )}
              </dl>
              {goal.rules.length === 0 ? null : (
                <div className="px-4 py-3">
                  <h3 className="m-0 text-xs font-normal text-muted-foreground">
                    <T>Standing rules</T>
                  </h3>
                  <ul className="m-0 mt-1 flex list-none flex-col gap-1 p-0">
                    {goal.rules.map((rule) => (
                      <li key={rule}>{rule}</li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="px-4 py-3">
                <h3 className="m-0 text-xs font-normal text-muted-foreground">
                  <T context="heading over the stages each kind of idea goes through">
                    Stages an idea goes through
                  </T>
                </h3>
                {(goal.paths ?? []).length === 0 ? (
                  <p className="m-0 mt-1 text-xs text-muted-foreground">
                    <T>
                      None written yet. Once the lead writes them, every idea shows the stages it
                      has left.
                    </T>
                  </p>
                ) : (
                  <dl className="m-0 mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
                    {(goal.paths ?? []).map((path) => (
                      <Fragment key={path.name}>
                        <dt className="text-xs text-muted-foreground">{path.name}</dt>
                        <dd className="m-0">
                          {[
                            ...discoveryPathStages(path),
                            gt`Checked by another model`,
                            goal.finish ?? gt`Goal reached`,
                          ].join(" → ")}
                        </dd>
                      </Fragment>
                    ))}
                  </dl>
                )}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-4 py-2.5 text-xs text-muted-foreground">
                {goal.leadThreadId === null ? (
                  <T>No lead thread yet. The first agent that takes this goal up leads it.</T>
                ) : (
                  <>
                    {goal.deputyThreadId === undefined ? (
                      <T>Notes you write about this goal go to its lead thread.</T>
                    ) : (
                      <T>
                        Notes you write about this goal go to its lead thread. Its deputy thread
                        hears from the goal's other threads and runs the work.
                      </T>
                    )}
                    <span className="flex flex-wrap gap-3">
                      <Button
                        size="xs"
                        variant="outline"
                        render={
                          <Link
                            to="/$environmentId/$threadId"
                            params={{ environmentId, threadId: goal.leadThreadId }}
                          />
                        }
                      >
                        <T>Open the lead thread</T>
                      </Button>
                      {goal.deputyThreadId === undefined ? null : (
                        <Button
                          size="xs"
                          variant="outline"
                          render={
                            <Link
                              to="/$environmentId/$threadId"
                              params={{ environmentId, threadId: goal.deputyThreadId }}
                            />
                          }
                        >
                          <T>Open the deputy thread</T>
                        </Button>
                      )}
                    </span>
                  </>
                )}
              </div>
            </div>
          </section>
        ))
      )}

      <section>
        <DiscoverySectionHeading
          title={<T>Decided for you</T>}
          note={<T>small choices agents made without asking, in the last day</T>}
        />
        {board.decided.length === 0 ? (
          <p className="m-0 rounded-xl border border-dashed px-4 py-3 text-xs text-muted-foreground">
            <T>Nothing was decided for you in the last day.</T>
          </p>
        ) : (
          <ul className="m-0 list-none divide-y rounded-xl border bg-card p-0">
            {board.decided.map((decided) => (
              <li key={decided.id} className="px-4 py-2">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0">{decided.text}</span>
                  <span className="text-xs whitespace-nowrap text-muted-foreground">
                    {formatRelativeTimeLabel(decided.at, m, now)}
                  </span>
                </div>
                {decided.reason === undefined ? null : (
                  <p className="m-0 mt-0.5 text-xs text-muted-foreground">{decided.reason}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border bg-card px-4 py-3">
        <p className="m-0 min-w-0 flex-1 basis-64 text-xs text-muted-foreground">
          <T>
            Discovery is on for this project. Agents in its threads get the board tools. Turning it
            off hides them and keeps everything on the board.
          </T>
        </p>
        <Button size="sm" variant="outline" disabled={!canOperate} onClick={onTurnOff}>
          <T>Turn off Discovery</T>
        </Button>
      </section>
    </div>
  );
}
