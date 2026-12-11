import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState, type ReactNode } from "react";

import { discoveryEnvironment } from "../../state/discovery";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Textarea } from "../ui/textarea";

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
 * Sends the owner's words about one idea, or about a goal, to the thread behind it. `tidy` sends
 * the goal's lead the board's own request to bring the goal up to date, `move` answers one move
 * of its plan, and `hold` pauses or resumes the goal.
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
      | { readonly ideaId: string },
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
