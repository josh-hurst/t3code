import type { DiscoveryNeed, DiscoveryRunning } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { ArrowUpRightIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { kindLabel } from "./discoveryBoard.logic";
import { ConversationLink } from "./DiscoveryConversations";
import type { DiscoveryActions } from "./useDiscoveryActions";

export function DiscoveryRequest({
  need,
  actions,
  title,
  open,
}: {
  readonly need: DiscoveryNeed;
  readonly actions: DiscoveryActions;
  readonly title?: string | undefined;
  readonly open?: (id: string) => void;
}) {
  const gt = useGT();
  const [note, setNote] = useState("");
  const reply = (answer: "yes" | "no") =>
    void actions.answer({ needId: need.id, answer, note: note.trim() });
  const id = need.ideaId;
  return (
    <article
      className={cn(
        "space-y-2 rounded-xl border px-4 py-3 text-sm",
        need.blocks ? "border-warning/30 bg-warning/5" : "bg-card",
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={need.blocks ? "warning" : "outline"}>
          {need.kind === "access"
            ? gt`Access`
            : need.kind === "spend"
              ? gt`Spending`
              : gt`External contact`}
        </Badge>
        <span className="text-xs text-muted-foreground">
          {need.blocks ? gt`Work is blocked` : gt`Work continues`}
        </span>
        {id && title && open ? (
          <button
            type="button"
            className="min-w-0 cursor-pointer text-left text-xs text-muted-foreground wrap-anywhere hover:text-foreground hover:underline"
            onClick={() => open(id)}
          >
            {title}
          </button>
        ) : null}
      </div>
      <p className="font-medium wrap-anywhere">{need.what}</p>
      {need.why ? <p className="wrap-anywhere text-muted-foreground">{need.why}</p> : null}
      {actions.canOperate ? (
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-32 flex-1">
            <Input
              size="sm"
              value={note}
              maxLength={8000}
              aria-label={gt`Note for the researcher`}
              placeholder={gt`Add a note (optional)`}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <Button size="sm" variant="outline" disabled={actions.busy} onClick={() => reply("no")}>
            <T>No</T>
          </Button>
          <Button size="sm" disabled={actions.busy} onClick={() => reply("yes")}>
            <T>Yes</T>
          </Button>
        </div>
      ) : null}
    </article>
  );
}

/** A question an agent asked in its own thread, which is where it is answered. */
export function DiscoveryQuestion({
  row,
  actions,
}: {
  readonly row: DiscoveryRunning;
  readonly actions: DiscoveryActions;
}) {
  const m = useMessages();
  const { environmentId } = actions;
  const title = row.title || m(kindLabel[row.kind]);
  return (
    <article className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-warning/30 bg-warning/5 px-4 py-3 text-sm">
      <Badge variant="warning">
        <T>Asks you something</T>
      </Badge>
      <span className="min-w-0 flex-1 basis-48 font-medium wrap-anywhere">{title}</span>
      {row.threadId ? (
        <ConversationLink
          via={environmentId}
          environmentId={row.environmentId ?? environmentId}
          id={row.threadId}
          title={title}
          className="inline-flex items-center gap-0.5 text-xs font-medium hover:underline"
        >
          <T>Answer in its thread</T>
          <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
        </ConversationLink>
      ) : null}
    </article>
  );
}
