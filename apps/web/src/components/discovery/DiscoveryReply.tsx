import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { DiscoveryTalk, EnvironmentId, ProjectId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { useState, type ReactNode } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { discoveryEnvironment } from "../../state/discovery";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";

/**
 * What the owner wrote from the board and what the thread said back, in the order it happened, so
 * a question asked here is answered here.
 */
export function DiscoveryTalkList({
  environmentId,
  lines,
}: {
  readonly environmentId: EnvironmentId;
  readonly lines: ReadonlyArray<DiscoveryTalk>;
}) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  if (lines.length === 0) return null;
  return (
    <ol className="m-0 flex list-none flex-col gap-2.5 p-0">
      {lines.map((line) => (
        <li key={line.id} className="min-w-0">
          <p className="m-0 text-xs text-muted-foreground">
            {gt`You · ${{ when: formatRelativeTimeLabel(line.askedAt, m, now) }}`}
          </p>
          <p className="m-0 whitespace-pre-wrap">{line.text}</p>
          {line.reply !== undefined ? (
            <div className="mt-1.5 rounded-md bg-muted/60 px-3 py-2">
              <p className="m-0 mb-1 text-xs text-muted-foreground">
                {line.repliedAt === undefined
                  ? gt`Reply`
                  : gt`Reply · ${{ when: formatRelativeTimeLabel(line.repliedAt, m, now) }}`}
              </p>
              <ChatMarkdown text={line.reply} cwd={undefined} className="text-row-title" />
            </div>
          ) : (
            <p className="m-0 mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              {line.repliedAt === undefined ? (
                <T>Waiting for the reply. It appears here when the thread has answered.</T>
              ) : (
                <T>The thread stopped without a reply.</T>
              )}
              <Button
                size="xs"
                variant="ghost"
                render={
                  <Link
                    to="/$environmentId/$threadId"
                    params={{ environmentId, threadId: line.threadId }}
                  />
                }
              >
                <T>Open the thread</T>
              </Button>
            </p>
          )}
        </li>
      ))}
    </ol>
  );
}

/**
 * Where the owner types instead of opening a thread. `send` resolves to null once the words are
 * on their way, or to what to show when they are not.
 */
export function DiscoveryReplyBox({
  send,
  canOperate,
  placeholder,
  label,
  sendLabel,
  sentLabel,
  inline = false,
  autoFocus = false,
  children,
}: {
  readonly send: (text: string) => Promise<string | null>;
  readonly canOperate: boolean;
  readonly placeholder: string;
  /** The accessible name of the box. */
  readonly label: string;
  readonly sendLabel: ReactNode;
  readonly sentLabel: ReactNode;
  /** One line with the send button beside it, for a row among other rows. */
  readonly inline?: boolean;
  /** For a box the owner just asked for. */
  readonly autoFocus?: boolean;
  /** More controls beside the send button. */
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const [text, setText] = useState("");
  const [state, setState] = useState<
    { kind: "idle" } | { kind: "sending" } | { kind: "sent" } | { kind: "failed"; message: string }
  >({ kind: "idle" });
  const submit = async () => {
    const words = text.trim();
    if (words === "" || state.kind === "sending") return;
    setState({ kind: "sending" });
    const failure = await send(words);
    if (failure === null) {
      setText("");
      setState({ kind: "sent" });
      return;
    }
    setState({ kind: "failed", message: failure === "" ? gt`It could not be sent.` : failure });
  };
  const box = (
    <Textarea
      size="sm"
      rows={inline ? 1 : 2}
      autoFocus={autoFocus}
      value={text}
      disabled={!canOperate || state.kind === "sending"}
      placeholder={placeholder}
      aria-label={label}
      onChange={(event) => {
        setText(event.target.value);
        if (state.kind !== "idle") setState({ kind: "idle" });
      }}
      onKeyDown={(event) => {
        // A one-line box sends on Enter; the larger one keeps Enter for new lines.
        if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
        if (inline ? !event.shiftKey : event.metaKey || event.ctrlKey) {
          event.preventDefault();
          void submit();
        }
      }}
    />
  );
  const sendButton = (
    <Button
      size="xs"
      disabled={!canOperate || state.kind === "sending" || text.trim() === ""}
      onClick={() => void submit()}
    >
      {sendLabel}
    </Button>
  );
  const status =
    state.kind === "sent" ? (
      <span className="text-success-foreground">{sentLabel}</span>
    ) : state.kind === "failed" ? (
      <span className="text-destructive-foreground">{state.message}</span>
    ) : null;
  return inline ? (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 basis-48">{box}</div>
        {sendButton}
        {children}
      </div>
      <p className="m-0 mt-1 text-xs empty:hidden" role="status">
        {status}
      </p>
    </>
  ) : (
    <>
      {box}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {sendButton}
        {children}
        <span className="text-xs text-muted-foreground" role="status">
          {status}
        </span>
      </div>
    </>
  );
}

/**
 * Sends the owner's words about one idea, about a goal, or about an open question to the thread
 * behind it. `tidy` sends the goal's lead the board's own request to bring the goal up to date,
 * `move` answers one move of its plan, and `hold` pauses or resumes the goal.
 */
export function useDiscoveryTell(environmentId: EnvironmentId, projectId: ProjectId) {
  const tell = useAtomCommand(discoveryEnvironment.tellLead, { reportFailure: false });
  return async (
    target:
      | {
          readonly goalId: string;
          readonly tidy?: true;
          readonly move?: { readonly index: number; readonly answer?: "go" | "not_now" };
          readonly hold?: boolean;
        }
      | { readonly ideaId: string; readonly tidy?: true }
      | { readonly decisionId: string },
    text?: string,
  ): Promise<string | null> => {
    const result = await tell({
      environmentId,
      input: { projectId, ...target, ...(text === undefined ? {} : { text }) },
    });
    if (result._tag === "Success") return null;
    const failure = squashAtomCommandFailure(result);
    return failure instanceof Error ? failure.message : "";
  };
}
