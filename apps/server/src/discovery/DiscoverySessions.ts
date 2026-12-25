// One session from its brief to its report, as a thread here or on a linked machine.
import {
  CommandId,
  discoveryOrigin,
  MessageId,
  OrchestratorMcpThreadReadResult,
  type ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import { type AgentResult, type AgentTurn, WorkflowAgents } from "../workflows/WorkflowAgents.ts";
import { type BriefInput, briefFor, REMINDER, scoutBrief, sortBrief } from "./DiscoveryBriefs.ts";
import {
  isReportingKind,
  outcomeOf,
  type ReportingKind,
  reportSchemaOf,
  workReportOf,
} from "./DiscoveryReports.ts";
import { DiscoveryStore, type SessionRow } from "./DiscoveryStore.ts";

/** A turn may end while its agent waits to be woken. This long without a word, it is asked. */
const QUIET = Duration.minutes(5);
const REMINDERS = 2;
const HEADLINE_MAX = 200;
/** A linked machine can sleep or drop off for a while in the middle of a long session. */
const whileUnreachable = (minutes: number) => ({
  schedule: Schedule.spaced(Duration.minutes(1)),
  times: minutes,
});
/** The owner's own engine acts here, so the only ceiling is the access the link was paired with. */
const LIMITS = { runtimeMode: "full-access", interactionMode: "default" } as const;

const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

const TITLES: Record<ReportingKind, (title: string) => string> = {
  work: (title) => title,
  check: (title) => `Check: ${title}`,
  prior: (title) => `Published before? ${title}`,
  write: (title) => `Write-up: ${title}`,
  scout: () => "Looking for new ideas",
  sort: () => "Sorting out the board",
};

/** The opening of a reply, for a thread nobody asked for a report. */
const firstLine = (reply: string) => {
  const line = reply
    .split("\n")
    .map((text) => text.replace(/^[#>*\-\s]+/, "").trim())
    .find((text) => text !== "");
  return line === undefined || line.length <= HEADLINE_MAX
    ? line
    : `${line.slice(0, HEADLINE_MAX - 1)}…`;
};

export interface SessionEnd {
  readonly session: SessionRow;
  /** False when no thread could be made for it, so there is nothing to keep. */
  readonly started: boolean;
}

export const make = Effect.gen(function* () {
  const store = yield* DiscoveryStore;
  const agents = yield* WorkflowAgents;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const peers = yield* PeerMcpClient.PeerMcpClient;
  const random = yield* SecureRandom.SecureRandom;

  const briefOf = Effect.fnUntraced(function* (
    projectId: ProjectId,
    session: SessionRow,
    kind: ReportingKind,
  ) {
    const goal = (yield* store.board(projectId))?.goal ?? "";
    if (kind === "scout" || kind === "sort") {
      const ideas = yield* store.ideas(projectId);
      return { title: "", prompt: (kind === "scout" ? scoutBrief : sortBrief)({ goal, ideas }) };
    }
    const idea = yield* store.idea(projectId, session.ideaId ?? "");
    if (idea === undefined) return undefined;
    const sessions = (yield* store.sessions(projectId, { ideaId: idea.id })).filter(
      (other) => other.id !== session.id && other.startedAt <= session.startedAt,
    );
    const continues =
      session.threadId === undefined
        ? undefined
        : sessions.findLast(
            (other) =>
              other.threadId === session.threadId &&
              // A repair answers a claim, a retry the turn that broke off.
              (session.reason === "retry" || workReportOf(other) !== undefined),
          );
    const lanes = [...new Set([...sessions, session].flatMap((other) => other.lane ?? []))];
    const input: BriefInput = {
      goal,
      idea,
      sessions,
      reason: session.reason ?? "start",
      continues,
      about: session.about,
      lane: session.lane,
      line: session.lane === undefined ? undefined : lanes.indexOf(session.lane) + 2,
      asked: (yield* store.needs(projectId)).filter((need) => need.ideaId === idea.id),
      now: Date.parse(session.startedAt),
    };
    return { title: idea.title, prompt: briefFor(kind, input) };
  });

  const ask = (
    projectId: ProjectId,
    session: SessionRow,
    kind: ReportingKind,
    turn: { readonly key: string; readonly title: string; readonly prompt: string },
  ) =>
    agents
      .start({
        key: `discovery:${session.id}${turn.key}`,
        origin: discoveryOrigin(projectId, session.ideaId, kind),
        title: TITLES[kind](turn.title),
        prompt: turn.prompt,
        outputSchema: reportSchemaOf(kind),
        model: session.threadId === undefined ? session.researcher?.model : undefined,
        project: session.researcher?.machine?.projectId ?? projectId,
        environment: session.environmentId,
        thread: session.threadId,
      })
      .pipe(
        // The key makes a repeated start the same turn, so one that did arrive is found again.
        session.environmentId === undefined ? (start) => start : Effect.retry(whileUnreachable(10)),
      );

  /** The session's turn, started if it has none yet. Nothing when its idea is gone. */
  const turnOf = Effect.fnUntraced(function* (projectId: ProjectId, session: SessionRow) {
    if (session.threadId !== undefined && session.turnId !== undefined) {
      return {
        threadId: session.threadId,
        turnId: session.turnId,
        environment: session.environmentId,
      };
    }
    if (!isReportingKind(session.kind)) return undefined;
    const brief = yield* briefOf(projectId, session, session.kind);
    if (brief === undefined) return undefined;
    const { threadId, turnId } = yield* ask(projectId, session, session.kind, {
      key: "",
      ...brief,
    });
    yield* store.saveSession(projectId, {
      ...session,
      threadId: ThreadId.make(threadId),
      turnId,
    });
    return { threadId, turnId, environment: session.environmentId };
  });

  /** Asks a thread whose turn ended without its report for it. False when it would not take it. */
  const remind = Effect.fnUntraced(function* (projectId: ProjectId, session: SessionRow) {
    if (!isReportingKind(session.kind) || session.threadId === undefined) return false;
    const reminded = (session.reminded ?? 0) + 1;
    const turn = yield* ask(projectId, session, session.kind, {
      key: `:reminder:${reminded}`,
      title: "",
      prompt: REMINDER,
    }).pipe(Effect.option);
    if (turn._tag === "None") return false;
    yield* store.saveSession(projectId, { ...session, turnId: turn.value.turnId, reminded });
    return true;
  });

  const resultOf = ({ environment, threadId, turnId }: AgentTurn) => {
    const result = agents.result(
      { threadId, turnId, ...(environment === undefined ? {} : { environment }) },
      { quiet: QUIET },
    );
    return (
      environment === undefined ? result : result.pipe(Effect.retry(whileUnreachable(3 * 60)))
    ).pipe(
      Effect.catch((error) =>
        Effect.succeed<AgentResult>({ ending: "failed", detail: error.message, reply: "" }),
      ),
    );
  };

  /** When the session's turns ran, the model its thread is on, and what it says went wrong. */
  const lookBack = Effect.fnUntraced(function* (session: SessionRow, threadId: ThreadId) {
    if (session.environmentId === undefined) {
      const { runs } = yield* threads.getThreadRecords(threadId, ["runs"]);
      const shell = yield* threads.getThreadShell(threadId);
      return {
        turns: runs.map((run) => ({
          startedAt: run.startedAt === null ? undefined : DateTime.toEpochMillis(run.startedAt),
          endedAt: run.completedAt === null ? undefined : DateTime.toEpochMillis(run.completedAt),
        })),
        model: shell?.modelSelection.model,
        error: shell?.lastError ?? undefined,
        limitUntil:
          shell?.lastErrorClass === "usage_limit"
            ? (shell.usageLimitResetAt ?? undefined)
            : undefined,
      };
    }
    const read = yield* peers.call({
      environmentId: session.environmentId,
      tool: "t3_thread_read",
      arguments: { threadId, view: "activity", limit: 10, runLimit: 50, maxCharsPerItem: 500 },
      limits: LIMITS,
      success: OrchestratorMcpThreadReadResult,
    });
    return {
      turns: read.recentRuns.map((run) => ({
        startedAt: run.startedAt === null ? undefined : Date.parse(run.startedAt),
        endedAt: run.completedAt === null ? undefined : Date.parse(run.completedAt),
      })),
      model: read.thread.model,
      error:
        read.items.findLast((item) => item.type === "error" && item.runId === session.turnId)
          ?.text ?? undefined,
      limitUntil: undefined,
    };
  });

  const close = Effect.fnUntraced(function* (
    session: SessionRow,
    result: AgentResult,
    followedFrom: number,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const began = Date.parse(session.startedAt);
    const seen =
      session.threadId === undefined
        ? undefined
        : yield* lookBack(session, session.threadId).pipe(Effect.orElseSucceed(() => undefined));
    const turns = (seen?.turns ?? []).filter(
      (turn) => turn.startedAt !== undefined && turn.startedAt >= began - 60_000,
    );
    const worked = turns.reduce(
      (sum, turn) => sum + ((turn.endedAt ?? now) - (turn.startedAt ?? now)),
      0,
    );
    const ended = {
      ...session,
      endedAt: iso(now),
      minutes: Math.max(0, Math.round((turns.length === 0 ? now - began : worked) / 60_000)),
      ...(seen?.model === undefined ? {} : { model: seen.model }),
    };
    const lastEnd = turns.at(-1)?.endedAt;
    // Someone stopping a turn is seen as it happens. One that was over before this looked at it
    // was cut by a restart.
    const cut =
      result.ending === "stopped" &&
      session.environmentId === undefined &&
      lastEnd !== undefined &&
      lastEnd <= followedFrom;
    if (result.ending === "stopped" && !cut) return { ...ended, outcome: "stopped" as const };
    if (result.ending !== "completed") {
      return {
        ...ended,
        outcome: "failed" as const,
        failure: cut ? "T3 Code restarted while it was working." : (seen?.error ?? result.detail),
        ...(seen?.limitUntil === undefined ? {} : { limitUntil: seen.limitUntil }),
      };
    }
    if (!isReportingKind(session.kind)) {
      const headline = session.headline ?? firstLine(result.reply);
      return { ...ended, ...(headline === undefined ? {} : { headline }) };
    }
    return result.output === undefined
      ? { ...ended, outcome: "failed" as const, failure: "It ended without a report." }
      : { ...ended, ...outcomeOf(result.output), report: result.output };
  });

  /** T3 resumes a thread itself once its usage limit lifts. The engine decides that here. */
  const settle = Effect.fnUntraced(function* (session: SessionRow, threadId: ThreadId) {
    if (session.environmentId === undefined) {
      const commandId = CommandId.make(`discovery:settle:${session.id}`);
      yield* threads.settleThread({ threadId, commandId, byOwnAgent: false });
      return;
    }
    yield* peers.call({
      environmentId: session.environmentId,
      tool: "t3_thread_organize",
      arguments: { threadId, action: "settle" },
      limits: LIMITS,
      success: Schema.Unknown,
    });
  });

  return {
    /**
     * Sees a session through: its turn, the reminders it needs and what it reported. The same call
     * after a restart picks it up again. Nothing when it has ended or is no longer there.
     */
    run: Effect.fn("DiscoverySessions.run")(function* (projectId: ProjectId, sessionId: string) {
      const followedFrom = yield* Clock.currentTimeMillis;
      while (true) {
        const session = yield* store.session(projectId, sessionId);
        if (session === undefined || session.endedAt !== undefined) return undefined;
        const failed = (detail: string) =>
          close(session, { ending: "failed", detail, reply: "" }, followedFrom);
        const turn = yield* turnOf(projectId, session).pipe(
          Effect.catchTags({ WorkflowAgentError: (error) => Effect.succeed(error.message) }),
        );
        if (turn === undefined || typeof turn === "string") {
          const end: SessionEnd = {
            session: yield* failed(turn ?? "Its idea is gone."),
            started: session.threadId !== undefined,
          };
          return end;
        }
        const result = yield* resultOf(turn);
        const current = yield* store.session(projectId, sessionId);
        if (current === undefined || current.endedAt !== undefined) return undefined;
        if (
          result.ending === "completed" &&
          result.output === undefined &&
          (current.reminded ?? 0) < REMINDERS &&
          (yield* remind(projectId, current))
        ) {
          continue;
        }
        const closed: SessionRow = yield* close(current, result, followedFrom);
        if (closed.outcome === "failed" && closed.threadId !== undefined) {
          yield* settle(closed, closed.threadId).pipe(
            Effect.catchCause((cause) => Effect.logWarning("discovery.settle-failed", { cause })),
          );
        }
        const end: SessionEnd = { session: closed, started: true };
        return end;
      }
    }),
    stop: (session: SessionRow, threadId: ThreadId) =>
      agents.interrupt({ threadId, environment: session.environmentId, turnId: session.turnId }),
    /** Passes words into a running turn. It fails once the turn is over. */
    tell: Effect.fn("DiscoverySessions.tell")(function* (
      session: SessionRow,
      threadId: ThreadId,
      text: string,
    ) {
      const id = `discovery:${yield* random.uuidV4()}`;
      if (session.environmentId !== undefined) {
        yield* peers.call({
          environmentId: session.environmentId,
          tool: "t3_thread_send",
          arguments: { threadId, message: text, mode: "steer", clientRequestId: id },
          limits: LIMITS,
          success: Schema.Unknown,
        });
        return;
      }
      const shell = yield* threads.getThreadShell(threadId);
      if (shell === null) return;
      yield* threads.sendToThread({
        projectId: shell.projectId,
        threadId,
        commandId: CommandId.make(id),
        messageId: MessageId.make(id),
        text,
        attachments: [],
        mode: "steer",
        createdBy: "user",
        creationSource: "server",
      });
    }),
  };
});
