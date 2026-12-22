import {
  discoveryStartsSinceQuestion,
  type DiscoveryBoard,
  type DiscoveryDecision,
  type DiscoveryIdea,
  type EnvironmentId,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon, ChevronUpIcon } from "lucide-react";
import { useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import type { discoveryActions } from "./discoveryBoard.logic";
import { Button } from "../ui/button";
import { DiscoveryDecisionRow, DiscoveryErrandRow } from "./DiscoveryDecisions";
import { DiscoveryReplyBox, useDiscoveryTell } from "./DiscoveryReply";

function WaitingIdea({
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
  const tell = useDiscoveryTell(environmentId, board.projectId);
  const [typing, setTyping] = useState(false);
  const [state, setState] = useState<
    { kind: "idle" } | { kind: "sending" } | { kind: "sent" } | { kind: "failed"; message: string }
  >({ kind: "idle" });
  const blocked = !canOperate || state.kind === "sending";
  const requestOptions = async () => {
    setState({ kind: "sending" });
    const failure = await tell({ ideaId: idea.id, tidy: true });
    setState(
      failure === null
        ? { kind: "sent" }
        : { kind: "failed", message: failure === "" ? gt`It could not be sent.` : failure },
    );
  };
  return (
    <div>
      <div className="font-semibold">
        <T>This is waiting on you, and the agent filed no question.</T>
      </div>
      {idea.detail === undefined ? null : (
        <p className="m-0 mt-1 text-xs text-muted-foreground">{idea.detail}</p>
      )}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {state.kind === "sent" ? (
          <span role="status" className="self-center text-xs text-muted-foreground">
            <T>Options requested</T>
          </span>
        ) : (
          <Button size="xs" disabled={blocked} onClick={() => void requestOptions()}>
            <T>Ask for options</T>
          </Button>
        )}
        {typing ? null : (
          <Button size="xs" variant="outline" disabled={blocked} onClick={() => setTyping(true)}>
            <T context="button that opens a box to type an answer none of the choices cover">
              Something else
            </T>
          </Button>
        )}
      </div>
      {state.kind !== "failed" ? null : (
        <p className="m-0 mt-1 text-xs text-destructive-foreground" role="status">
          {state.message}
        </p>
      )}
      {typing ? (
        <div className="mt-2">
          <DiscoveryReplyBox
            autoFocus
            send={(text) => tell({ ideaId: idea.id }, text)}
            canOperate={canOperate}
            inline
            placeholder={gt`Type your answer`}
            label={gt`Your answer about this idea`}
            sendLabel={<T context="verb, sends a typed reply">Send</T>}
            sentLabel={<T context="a typed reply was sent">Sent.</T>}
          />
        </div>
      ) : null}
    </div>
  );
}

type InboxItem =
  | { readonly key: string; readonly decision: DiscoveryDecision; readonly idea?: DiscoveryIdea }
  | { readonly key: string; readonly decision?: undefined; readonly idea: DiscoveryIdea };

export function DiscoveryInbox({
  environmentId,
  board,
  canOperate,
  onOpenIdea,
  actions,
}: {
  readonly environmentId: EnvironmentId;
  readonly board: DiscoveryBoard;
  readonly canOperate: boolean;
  readonly onOpenIdea?: (ideaId: string) => void;
  readonly actions: ReturnType<typeof discoveryActions>;
}) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const { waiting, errands, done, decisions } = actions;
  const [picked, setSelection] = useState<string | null>();
  const messagesByQuestion = new Map<string, number>();
  for (const line of board.talk) {
    if (line.decisionId)
      messagesByQuestion.set(line.decisionId, (messagesByQuestion.get(line.decisionId) ?? 0) + 1);
  }
  const asItem = (decision: DiscoveryDecision): InboxItem => {
    const idea = board.ideas.find((candidate) => candidate.id === decision.ideaId);
    return { key: decision.id, decision, ...(idea === undefined ? {} : { idea }) };
  };
  const items: ReadonlyArray<InboxItem> = [
    ...decisions.map(asItem),
    ...waiting.map((idea): InboxItem => ({ key: `idea:${idea.id}`, idea })),
  ];
  const openKey =
    picked === null || items.some((item) => item.key === picked) ? picked : items[0]?.key;
  const row = (item: InboxItem) => {
    const about = onOpenIdea ? (item.idea?.name ?? "") : "";
    const choose = () => setSelection(item.key);
    const messages = messagesByQuestion.get(item.key) ?? 0;
    const title = item.decision?.question ?? gt`Waiting on you, with no question filed`;
    const when = formatRelativeTimeLabel(
      item.decision?.askedAt ?? item.idea?.updatedAt ?? "",
      m,
      now,
    );
    const idea = item.idea;
    const stalled = item.decision?.heldStop || idea?.status === "waiting_on_you";
    const started = item.decision ? discoveryStartsSinceQuestion(board.ideas, item.decision) : [];
    return item.key === openKey ? (
      <li key={item.key} onFocusCapture={choose} className="px-4 py-3">
        <div className="mb-1.5 flex items-center gap-2 text-xs text-muted-foreground">
          {stalled ? (
            <span className="shrink-0 font-medium text-warning-foreground">
              <T>Work on hold</T>
            </span>
          ) : null}
          {idea && onOpenIdea ? (
            <button
              type="button"
              onClick={() => onOpenIdea(idea.id)}
              className="min-w-0 cursor-pointer truncate rounded-sm text-left font-medium underline-offset-2 outline-none hover:underline focus-visible:outline-2 focus-visible:outline-ring"
            >
              {about}
            </button>
          ) : null}
          <span className="ml-auto shrink-0">{when}</span>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Collapse this question`}
            onClick={() => setSelection(null)}
          >
            <ChevronUpIcon />
          </Button>
        </div>
        {item.decision === undefined ? (
          <WaitingIdea
            environmentId={environmentId}
            board={board}
            idea={item.idea}
            canOperate={canOperate}
          />
        ) : (
          <DiscoveryDecisionRow
            environmentId={environmentId}
            board={board}
            decision={item.decision}
            started={started}
            reviewing={
              !item.decision.heldStop && (!!item.decision.laterChoice || started.length > 0)
            }
            canOperate={canOperate}
          />
        )}
      </li>
    ) : (
      <li key={item.key}>
        <button
          type="button"
          aria-expanded={false}
          onClick={choose}
          className="flex w-full cursor-pointer items-center gap-3 px-4 py-2.5 text-left outline-none hover:bg-accent/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        >
          <span className="min-w-0 flex-1">
            <span className="line-clamp-2 font-medium">{title}</span>
            <span className="mt-0.5 block truncate text-xs text-muted-foreground">
              {stalled || started.length ? (
                <>
                  <span className="font-medium text-warning-foreground">
                    {stalled ? (
                      <T>Work on hold</T>
                    ) : (
                      <T>Work started on this goal since you were asked</T>
                    )}
                  </span>
                  {" · "}
                </>
              ) : null}
              {[
                started.length ? "" : about,
                when,
                messages ? gt`Messages · ${{ count: messages }}` : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </span>
          <ChevronDownIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </li>
    );
  };
  const task = (errand: DiscoveryBoard["errands"][number]) => (
    <DiscoveryErrandRow
      key={errand.id}
      environmentId={environmentId}
      board={board}
      errand={errand}
      canOperate={canOperate}
    />
  );
  return (
    <section aria-label={gt`Needs you`} className="flex flex-col gap-3 wrap-anywhere">
      {actions.requests.length ? (
        <ul className="m-0 list-none divide-y overflow-hidden rounded-xl border bg-card p-0">
          {actions.requests.map((thread) => (
            <li key={thread.id}>
              <Link
                to="/$environmentId/$threadId"
                params={{ environmentId, threadId: thread.id }}
                className="flex items-center gap-3 px-4 py-3 outline-none hover:bg-accent/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-medium text-warning-foreground">
                    {thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval" ? (
                      <T>Approval needed</T>
                    ) : (
                      <T>Needs you in its thread</T>
                    )}
                  </span>
                  <span className="block truncate font-medium">{thread.title}</span>
                </span>
                <ChevronRightIcon
                  className="size-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      {onOpenIdea && actions.count === 0 ? (
        <p className="m-0 rounded-xl border border-dashed px-4 py-4 text-sm text-muted-foreground">
          <T>Nothing needs your input.</T>
        </p>
      ) : null}
      {items.length ? (
        <ul className="m-0 list-none divide-y overflow-hidden rounded-xl border bg-card p-0">
          {items.map(row)}
        </ul>
      ) : null}
      {errands.length ? (
        <div className="rounded-xl border bg-card py-2">
          <h3 className="m-0 px-4 pt-1 pb-0.5 text-xs font-semibold text-muted-foreground">
            <T>For you to do</T>
          </h3>
          {errands.map(task)}
        </div>
      ) : null}
      {done.length ? (
        <details className="rounded-xl border">
          <summary className="cursor-pointer px-4 py-3 text-xs font-medium text-muted-foreground hover:text-foreground">
            {gt`Recently completed · ${{ count: done.length }}`}
          </summary>
          <div className="border-t py-1.5">{done.map(task)}</div>
        </details>
      ) : null}
    </section>
  );
}
