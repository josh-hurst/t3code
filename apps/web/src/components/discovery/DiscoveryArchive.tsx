import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { T, useGT, useMessages } from "gt-react";
import { ArrowUpRightIcon } from "lucide-react";
import { useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { discoveryEnvironment } from "../../state/discovery";
import { useDebouncedValue } from "../../state/queries";
import { useEnvironmentQuery } from "../../state/query";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { ConversationLink } from "./DiscoveryConversations";
import type { DiscoveryActions } from "./useDiscoveryActions";

export function DiscoveryArchive({
  actions,
  ideaId,
  initialQuery,
}: {
  readonly actions: DiscoveryActions;
  readonly ideaId?: string;
  readonly initialQuery?: string | undefined;
}) {
  const m = useMessages();
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { environmentId, projectId } = actions;
  const [text, setText] = useState(initialQuery ?? "");
  const [offset, setOffset] = useState(0);
  const query = useDebouncedValue(text.trim(), 250);
  const archive = useEnvironmentQuery(
    discoveryEnvironment.archive({
      environmentId,
      input: { projectId, query, offset, ...(ideaId ? { ideaId } : {}) },
    }),
    m,
  );
  const next = archive.data?.nextOffset;
  return (
    <div className="space-y-3">
      <Input
        type="search"
        value={text}
        maxLength={200}
        aria-label={gt`Search research history`}
        placeholder={
          ideaId
            ? gt`Search earlier attempts and decisions`
            : gt`Search threads, attempts and decisions`
        }
        onChange={(event) => {
          setText(event.target.value);
          setOffset(0);
        }}
      />
      {archive.error ? <p role="alert">{archive.error}</p> : null}
      {!archive.data && !archive.error ? (
        <p className="text-sm text-muted-foreground">
          <T>Loading…</T>
        </p>
      ) : null}
      {archive.data && !archive.data.entries.length ? (
        <p className="text-sm text-muted-foreground">
          <T>No matching records.</T>
        </p>
      ) : null}
      <div className="divide-y divide-border/65">
        {archive.data?.entries.map((entry) => (
          <article key={entry.id} className="space-y-1 py-3 text-sm wrap-anywhere">
            <div className="text-xs text-muted-foreground">
              {[
                formatDateTimeTimestamp(entry.at, timestampFormat),
                entry.model,
                entry.minutes ? formatDuration(entry.minutes * 60000, m) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </div>
            {entry.threadId ? (
              <ConversationLink
                via={environmentId}
                environmentId={entry.environmentId ?? environmentId}
                id={entry.threadId}
                title={entry.title}
                className="font-medium underline-offset-2 hover:underline"
              >
                {entry.title} <ArrowUpRightIcon className="inline size-3.5" aria-hidden="true" />
              </ConversationLink>
            ) : (
              <div className="font-medium">{entry.title}</div>
            )}
            {entry.text ? (
              <p className="whitespace-pre-wrap text-muted-foreground">{entry.text}</p>
            ) : null}
          </article>
        ))}
      </div>
      {offset || next ? (
        <div className="flex justify-between gap-3">
          <Button
            variant="outline"
            size="sm"
            disabled={!offset}
            onClick={() => setOffset(Math.max(0, offset - 40))}
          >
            <T>Previous</T>
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!next}
            onClick={() => next && setOffset(next)}
          >
            <T>Next</T>
          </Button>
        </div>
      ) : null}
    </div>
  );
}
