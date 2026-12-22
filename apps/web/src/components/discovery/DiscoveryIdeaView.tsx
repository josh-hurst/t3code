import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import {
  discoveryAttention,
  type DiscoveryBoard,
  type DiscoveryIdea,
  type DiscoveryIdeaDetail,
  type DiscoveryRunning,
  type DiscoverySteerInput,
} from "@t3tools/contracts";
import { formatModelSlugName } from "@t3tools/shared/model";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { T, useGT, useMessages } from "gt-react";
import { ArrowUpRightIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { discoveryEnvironment } from "../../state/discovery";
import { useEnvironmentQuery } from "../../state/query";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import ChatMarkdown from "../ChatMarkdown";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "../ui/dialog";
import { Textarea } from "../ui/textarea";
import { DiscoveryArchive } from "./DiscoveryArchive";
import { ConversationLink } from "./DiscoveryConversations";
import {
  ideaSummary,
  kindLabel,
  outcomeLabel,
  outcomeTone,
  statusLabel,
  statusTone,
} from "./discoveryBoard.logic";
import { AttentionDial } from "./DiscoveryDial";
import { DirectionMood } from "./DiscoveryDirections";
import { DiscoveryEffort } from "./DiscoveryEffort";
import { DiscoveryLevelSelect } from "./DiscoveryLevelSelect";
import { DiscoveryRequest } from "./DiscoveryNeeds";
import type { DiscoveryActions } from "./useDiscoveryActions";

type Session = DiscoveryIdeaDetail["sessions"][number];

const RELATIVE_FILE = /^(?!.*(?:^|\/)\.\.(?:\/|$))[\w.-]+(?:\/[\w.-]+)+$/;

function Text({
  label,
  text,
  project,
}: {
  readonly label?: ReactNode;
  readonly text: string | undefined;
  readonly project: EnvironmentProject;
}) {
  if (!text) return null;
  return (
    <div className="min-w-0 wrap-anywhere">
      {label ? <h4 className="text-xs font-medium text-muted-foreground">{label}</h4> : null}
      <ChatMarkdown text={text} cwd={project.workspaceRoot} environmentId={project.environmentId} />
    </div>
  );
}

/** A path opens in the files viewer when it is on this machine. Elsewhere it is only named. */
function Files({
  files,
  project,
  elsewhere,
}: {
  readonly files: ReadonlyArray<string>;
  readonly project: EnvironmentProject;
  readonly elsewhere: boolean;
}) {
  return (
    <ul className="space-y-0.5 wrap-anywhere">
      {files.map((file) => (
        <li key={file}>
          {!elsewhere && RELATIVE_FILE.test(file) ? (
            <ChatMarkdown
              inline
              text={`[${file}](./${file})`}
              cwd={project.workspaceRoot}
              environmentId={project.environmentId}
            />
          ) : (
            <code className="text-xs">{file}</code>
          )}
        </li>
      ))}
    </ul>
  );
}

function SessionReport({
  session,
  project,
}: {
  readonly session: Session;
  readonly project: EnvironmentProject;
}) {
  const { report } = session;
  if (!report) return null;
  const { learned, tried, statement, weakest, next, files, sources } = report;
  return (
    <details className="mt-1.5">
      <summary className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground">
        <T>Full report</T>
      </summary>
      <div className="mt-2 space-y-3">
        <Text label={<T>Claim</T>} text={statement} project={project} />
        <Text label={<T>What it learned</T>} text={learned} project={project} />
        {tried?.length ? (
          <div>
            <h4 className="text-xs font-medium text-muted-foreground">
              <T>What it tried</T>
            </h4>
            <ul className="mt-1 space-y-1.5 wrap-anywhere">
              {tried.map(({ approach, result }) => (
                <li key={`${approach}\n${result}`}>
                  <span className="font-medium">{approach}</span>
                  <span className="block text-muted-foreground">{result}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <Text label={<T>Weakest point</T>} text={weakest} project={project} />
        <Text label={<T>What it would do next</T>} text={next} project={project} />
        {files?.length ? (
          <div>
            <h4 className="text-xs font-medium text-muted-foreground">
              <T>Files</T>
            </h4>
            <Files files={files} project={project} elsewhere={!!session.environmentId} />
          </div>
        ) : null}
        {sources?.length ? (
          <Text
            label={<T>Sources</T>}
            text={sources.map((source) => `- ${source}`).join("\n")}
            project={project}
          />
        ) : null}
      </div>
    </details>
  );
}

/** What the thread of an unfinished session is doing, in the words the board lists it under. */
function LiveBadge({ activity }: { readonly activity: DiscoveryRunning | undefined }) {
  if (activity?.unreachable) {
    return (
      <Badge variant="secondary">
        <T>Not confirmed</T>
      </Badge>
    );
  }
  if (activity?.asks) {
    return (
      <Badge variant="warning">
        <T>Asks you something</T>
      </Badge>
    );
  }
  if (activity?.idle) {
    return (
      <Badge variant="secondary">
        <T>Open but not working</T>
      </Badge>
    );
  }
  return (
    <Badge variant="info">
      <T>Running</T>
    </Badge>
  );
}

function SessionRow({
  session,
  activity,
  project,
}: {
  readonly session: Session;
  readonly activity: DiscoveryRunning | undefined;
  readonly project: EnvironmentProject;
}) {
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { kind, outcome, model, effort, threadId, startedAt, endedAt, headline, title } = session;
  const minutes = session.minutes ?? (endedAt ? undefined : (now - Date.parse(startedAt)) / 60_000);
  const { environmentId } = project;
  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium wrap-anywhere">{title ?? m(kindLabel[kind])}</span>
        {outcome ? (
          <Badge variant={outcomeTone[outcome]}>{m(outcomeLabel[outcome])}</Badge>
        ) : endedAt ? null : (
          <LiveBadge activity={activity} />
        )}
        {threadId ? (
          <ConversationLink
            via={environmentId}
            environmentId={session.environmentId ?? environmentId}
            id={threadId}
            title={title ?? m(kindLabel[kind])}
            className="ml-auto flex items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <T>Thread</T>
            <ArrowUpRightIcon className="size-3.5" aria-hidden="true" />
          </ConversationLink>
        ) : null}
      </div>
      {headline ? <p className="mt-0.5 wrap-anywhere">{headline}</p> : null}
      <p className="mt-0.5 text-xs text-muted-foreground">
        {[
          formatDateTimeTimestamp(startedAt, timestampFormat),
          model ? formatModelSlugName(model) : null,
          effort,
          minutes === undefined ? null : formatDuration(minutes * 60_000, m),
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <SessionReport session={session} project={project} />
    </li>
  );
}

/** How it feels to the researchers, how much it matters and how much effort it gets. */
function Direction({
  idea,
  board,
  actions,
}: {
  readonly idea: DiscoveryIdea;
  readonly board: DiscoveryBoard;
  readonly actions: DiscoveryActions;
}) {
  const gt = useGT();
  const { pulse, size, ending, carried } = idea;
  if (ending || carried) return null;
  return (
    <section className="space-y-3 rounded-xl border bg-card px-4 py-3">
      <div className="space-y-1">
        <DirectionMood idea={idea} />
        {pulse ? <p className="font-medium wrap-anywhere">{pulse.say}</p> : null}
        {pulse?.outlook ? (
          <p className="text-muted-foreground wrap-anywhere">
            {gt`Where it is heading: ${{ outlook: pulse.outlook }}`}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-border/60 pt-3">
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">
            <T>Effort</T>
          </span>
          <AttentionDial
            name={idea.title}
            value={discoveryAttention(idea, board.engine)}
            canOperate={actions.canOperate}
            change={(to) => actions.tune.idea(idea.id, to)}
          />
          {idea.attention === undefined ? null : (
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={!actions.canOperate}
              onClick={() => void actions.tune.idea(idea.id, null)}
            >
              {gt`Same as ${{ topic: idea.area }}`}
            </Button>
          )}
        </div>
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 text-xs text-muted-foreground">
            <T>How much it matters</T>
          </span>
          <DiscoveryLevelSelect
            level={size?.level}
            disabled={!actions.canOperate || actions.busy}
            change={(level) => void actions.steer({ ideaId: idea.id, action: "size", level })}
          />
        </div>
      </div>
    </section>
  );
}

function Standing({
  detail,
  project,
}: {
  readonly detail: DiscoveryIdeaDetail;
  readonly project: EnvironmentProject;
}) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { idea, summary, use, doubts, file, sessions } = detail;
  const { ending, waiting, size, sent } = idea;
  const line = ideaSummary(idea);
  const writer = sessions.findLast((session) => session.kind === "write");
  return (
    <section className="space-y-2 rounded-xl border bg-card px-4 py-3">
      {line ? <p className="font-medium wrap-anywhere">{line}</p> : null}
      {ending?.reopen ? (
        <p className="text-muted-foreground wrap-anywhere">
          {gt`Worth another look if: ${{ condition: ending.reopen }}`}
        </p>
      ) : null}
      {waiting?.until ? (
        <p className="text-muted-foreground">
          {gt`The engine looks again ${{ when: formatDateTimeTimestamp(waiting.until, timestampFormat) }}.`}
        </p>
      ) : null}
      <Text label={<T>What it means</T>} text={summary} project={project} />
      <Text label={<T>What to do with it</T>} text={use} project={project} />
      <Text label={<T>Remaining doubts</T>} text={doubts} project={project} />
      {file ? (
        <div>
          <h4 className="text-xs font-medium text-muted-foreground">
            <T>Write-up</T>
          </h4>
          <Files files={[file]} project={project} elsewhere={!!writer?.environmentId} />
        </div>
      ) : null}
      {size ? (
        <p className="text-muted-foreground wrap-anywhere">
          {gt`Why it matters: ${{ reason: size.why }}`}
        </p>
      ) : null}
      {sent ? (
        <p className="text-muted-foreground">
          {sent.to
            ? gt`Sent to ${{ name: sent.to }} on ${{ when: formatDateTimeTimestamp(sent.at, timestampFormat) }}`
            : gt`Sent on ${{ when: formatDateTimeTimestamp(sent.at, timestampFormat) }}`}
        </p>
      ) : null}
    </section>
  );
}

function Steer({
  detail,
  actions,
}: {
  readonly detail: DiscoveryIdeaDetail;
  readonly actions: DiscoveryActions;
}) {
  const gt = useGT();
  const [note, setNote] = useState("");
  const { idea } = detail;
  const disabled = !actions.canOperate || actions.busy;
  const text = note.trim();
  const act = async (action: DiscoverySteerInput["action"], withNote = false) => {
    const input = { ideaId: idea.id, action, ...(withNote && text ? { note: text } : {}) };
    if ((await actions.steer(input)) && withNote) setNote("");
  };
  const canPush = idea.ending || (idea.state === "waiting" && idea.waiting?.on !== "owner");
  return (
    <DialogFooter>
      <div className="w-full">
        <Textarea
          size="sm"
          rows={2}
          maxLength={8000}
          value={note}
          disabled={!actions.canOperate}
          aria-label={gt`Note for the researchers`}
          placeholder={
            canPush
              ? gt`What should the next session know or try? (optional)`
              : gt`Tell the researchers something, or say why you set it aside`
          }
          onChange={(event) => setNote(event.target.value)}
        />
      </div>
      {idea.ending ? null : (
        <Button
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={() => void act("set_aside", true)}
        >
          <T>Set aside</T>
        </Button>
      )}
      {idea.priority ? (
        <Button
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={() => void act("unprioritize")}
        >
          <T>Back to normal order</T>
        </Button>
      ) : idea.state === "next" ? (
        <Button size="sm" variant="outline" disabled={disabled} onClick={() => void act("first")}>
          <T>Do this next</T>
        </Button>
      ) : null}
      <Button
        size="sm"
        variant={canPush ? "outline" : "default"}
        disabled={disabled || !text}
        onClick={() => void act("note", true)}
      >
        <T>Add note</T>
      </Button>
      {canPush ? (
        <Button
          size="sm"
          variant={idea.state === "found" ? "outline" : "default"}
          disabled={disabled}
          onClick={() => void act("push", true)}
        >
          <T>Work on it again</T>
        </Button>
      ) : null}
      {idea.state === "found" ? (
        <Button
          size="sm"
          variant={idea.sent ? "outline" : "default"}
          disabled={disabled}
          onClick={() => void act(idea.sent ? "unsent" : "sent")}
        >
          {idea.sent ? <T>Mark as not sent</T> : <T>Mark as sent</T>}
        </Button>
      ) : null}
    </DialogFooter>
  );
}

/** One idea opened up: where it stands and why, then every session that led there. */
export function DiscoveryIdeaView({
  ideaId,
  actions,
  project,
  board,
}: {
  readonly ideaId: string;
  readonly actions: DiscoveryActions;
  readonly project: EnvironmentProject;
  readonly board: DiscoveryBoard;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { environmentId, projectId } = actions;
  const query = useEnvironmentQuery(
    discoveryEnvironment.idea({ environmentId, input: { projectId, ideaId } }),
    m,
  );
  const running = useEnvironmentQuery(
    discoveryEnvironment.running({ environmentId, input: { projectId } }),
    m,
  );
  const detail = query.data;
  if (!detail) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>
            <T>Idea</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <p className="text-sm text-muted-foreground" role="status">
            {query.error ?? gt`Loading…`}
          </p>
        </DialogPanel>
      </>
    );
  }
  const { idea, question, why, notes, sessions, hasArchive } = detail;
  const asked = board.needs.filter((need) => need.ideaId === idea.id);
  return (
    <>
      <DialogHeader>
        <div className="mr-7 flex flex-wrap items-center gap-2">
          <DialogTitle>{idea.title}</DialogTitle>
          <Badge variant={statusTone(idea)}>{m(statusLabel(idea))}</Badge>
        </div>
        <DialogDescription>
          {idea.area} · <DiscoveryEffort idea={idea} />
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="space-y-5 text-sm">
          {asked.map((need) => (
            <DiscoveryRequest key={need.id} need={need} actions={actions} />
          ))}
          <Direction idea={idea} board={board} actions={actions} />
          <Standing detail={detail} project={project} />
          {question !== idea.title || why ? (
            <section className="space-y-2">
              <h3 className="font-semibold">
                <T>The question</T>
              </h3>
              {question === idea.title ? null : <Text text={question} project={project} />}
              <Text text={why} project={project} />
            </section>
          ) : null}
          <section>
            <h3 className="mb-1.5 font-semibold">
              <T>What happened</T>
            </h3>
            {sessions.length ? (
              <ul className="divide-y divide-border/60 rounded-xl border bg-card">
                {sessions.toReversed().map((session) => (
                  <SessionRow
                    key={session.id}
                    session={session}
                    activity={running.data?.running.find((row) => row.id === session.id)}
                    project={project}
                  />
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">
                <T>No session has worked on this yet.</T>
              </p>
            )}
          </section>
          {notes.length ? (
            <section>
              <h3 className="mb-1.5 font-semibold">
                <T>Notes</T>
              </h3>
              <ul className="divide-y divide-border/60 rounded-xl border bg-card">
                {notes.toReversed().map((entry) => (
                  <li key={`${entry.at}\n${entry.text}`} className="px-4 py-3">
                    <p className="whitespace-pre-line wrap-anywhere">{entry.text}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {entry.by === "owner" ? gt`You` : gt`Agent`} ·{" "}
                      {formatDateTimeTimestamp(entry.at, timestampFormat)}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {hasArchive ? (
            <section>
              <h3 className="mb-1.5 font-semibold">
                <T>From the previous board</T>
              </h3>
              <DiscoveryArchive actions={actions} ideaId={ideaId} />
            </section>
          ) : null}
        </div>
      </DialogPanel>
      <Steer detail={detail} actions={actions} />
    </>
  );
}
