import { createFileRoute } from "@tanstack/react-router";

/** `m`: a message to open the thread at, such as where a History topic started. */
export interface ThreadRouteSearch {
  readonly m?: string;
}

// _chat owns ChatView; omitting component avoids fetching an empty code-split chunk on entry.
export const Route = createFileRoute("/_chat/$environmentId/$threadId")({
  validateSearch: (raw: Record<string, unknown>): ThreadRouteSearch =>
    typeof raw.m === "string" && raw.m.length > 0 ? { m: raw.m.slice(0, 128) } : {},
});
