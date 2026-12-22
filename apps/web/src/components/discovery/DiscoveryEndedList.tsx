import type { DiscoveryBoard, DiscoveryEndingHow, EnvironmentId } from "@t3tools/contracts";
import { discoveryEndedTotal } from "@t3tools/client-runtime/state/discovery";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { discoveryEnvironment } from "../../state/discovery";
import { useEnvironmentQuery } from "../../state/query";
import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { Badge } from "../ui/badge";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { DISCOVERY_ENDING_BADGE, DISCOVERY_ENDING_LABEL } from "./discoveryBoard.logic";

const FILTERS = [
  "won",
  "shelved",
  "untested",
  "killed_by_test",
  "ruled_out_by_source",
] as const satisfies ReadonlyArray<DiscoveryEndingHow>;

const COUNT_KEY = {
  won: "won",
  shelved: "shelved",
  untested: "untested",
  killed_by_test: "killedByTest",
  ruled_out_by_source: "ruledOutBySource",
} as const satisfies Record<DiscoveryEndingHow, keyof DiscoveryBoard["ended"]>;

/** Everything no longer being worked on, with why it stopped and what would bring it back. */
export function DiscoveryEndedList({
  environmentId,
  board,
  onOpenIdea,
}: {
  readonly environmentId: EnvironmentId;
  readonly board: DiscoveryBoard;
  readonly onOpenIdea: (ideaId: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const [how, setHow] = useState<DiscoveryEndingHow | "all">("all");
  const ended = useEnvironmentQuery(
    discoveryEnvironment.ended({
      environmentId,
      input: { projectId: board.projectId, ...(how === "all" ? {} : { how }) },
    }),
    m,
  );
  const total = discoveryEndedTotal(board.ended);
  const counts = Object.values(COUNT_KEY)
    .map((key) => board.ended[key])
    .join(":");
  const readCounts = useRef(counts);
  const { refresh } = ended;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the list is a one-shot read from the server, so it is read again when the live board's counts show an idea ended or reopened
  useEffect(() => {
    if (readCounts.current === counts) return;
    readCounts.current = counts;
    refresh();
  }, [refresh, counts]);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLocaleLowerCase();
  const loaded = ended.data?.ideas ?? [];
  const shown = !needle
    ? loaded
    : loaded.filter((idea) =>
        [
          idea.name,
          idea.headline,
          idea.ending?.reason,
          idea.ending?.reopenWhen,
          idea.ending?.leftBehind,
        ].some((text) => text?.toLocaleLowerCase().includes(needle)),
      );
  const label = (value: typeof how) =>
    value === "all"
      ? gt`Everything ${{ total }}`
      : `${m(DISCOVERY_ENDING_LABEL[value])} ${board.ended[COUNT_KEY[value]]}`;
  return (
    <div className="flex min-w-0 flex-col gap-3 wrap-anywhere">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 basis-40">
          <Input
            type="search"
            size="sm"
            aria-label={gt`Search ideas`}
            placeholder={gt`Search ideas`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <Select
          value={how}
          onValueChange={(value) =>
            setHow(FILTERS.find((candidate) => candidate === value) ?? "all")
          }
        >
          <SelectTrigger
            size="sm"
            className="w-auto max-w-full"
            aria-label={gt`How the ideas ended`}
          >
            <SelectValue>{label(how)}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value="all">{label("all")}</SelectItem>
            {FILTERS.map((filter) => (
              <SelectItem key={filter} value={filter}>
                {label(filter)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>
      {ended.data === null ? (
        <p className="m-0 px-4 text-xs text-muted-foreground" role="status">
          {ended.error ?? gt`Loading the shelf…`}
        </p>
      ) : shown.length === 0 ? (
        <p className="m-0 rounded-xl border border-dashed px-4 py-3 text-xs text-muted-foreground">
          {needle ? <T>No matching ideas.</T> : <T>Nothing ended this way.</T>}
        </p>
      ) : (
        <ul className="m-0 list-none divide-y rounded-xl border bg-card p-0">
          {shown.map((idea) => {
            const ending = idea.ending;
            if (ending === undefined) return null;
            return (
              <li key={idea.id} className="relative px-4 py-2.5 hover:bg-accent/40">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <button
                    type="button"
                    onClick={() => onOpenIdea(idea.id)}
                    className="cursor-pointer text-left font-semibold outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
                  >
                    {idea.name}
                  </button>
                  <Badge variant={idea.withdrawn ? "outline" : DISCOVERY_ENDING_BADGE[ending.how]}>
                    {m(DISCOVERY_ENDING_LABEL[ending.how])}
                  </Badge>
                  {idea.withdrawn ? (
                    <Badge variant="warning">{gt`Evidence withdrawn`}</Badge>
                  ) : null}
                  <span className="ml-auto text-xs whitespace-nowrap text-muted-foreground">
                    {formatRelativeTimeLabel(ending.at, m, now)}
                  </span>
                </div>
                <p className="m-0 mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                  {idea.withdrawn ?? ending.reason}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      {ended.data !== null && ended.data.total > loaded.length ? (
        <p className="m-0 px-4 text-xs text-muted-foreground">
          {gt`Showing the newest ${{ shown: loaded.length }} of ${{ total: ended.data.total }}.`}
        </p>
      ) : null}
    </div>
  );
}
