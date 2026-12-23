import {
  DISCOVERY_BIG_NEWS,
  type DiscoveryAddIdeaInput,
  type DiscoveryAnswerInput,
  type DiscoveryArchive,
  type DiscoveryArchiveInput,
  discoveryAttention,
  type DiscoveryBoard as Board,
  type DiscoveryBoardsResult,
  DiscoveryError,
  type DiscoveryIdea,
  type DiscoveryIdeaDetail,
  type DiscoveryIdeaInput,
  DISCOVERY_AT_MOST,
  type DiscoveryMachineInput,
  DiscoveryMachine,
  DiscoveryNews,
  type DiscoveryNote,
  type DiscoveryUpdate,
  type EnvironmentId,
  NonNegativeInt,
  OrchestratorMcpCapabilitiesResult,
  type DiscoveryRunningResult,
  type DiscoverySetBoardInput,
  type DiscoverySteerInput,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { threadPacket } from "./DiscoveryAccess.ts";
import { ownerUpdate } from "./DiscoveryBriefs.ts";
import * as DiscoveryActivity from "./DiscoveryActivity.ts";
import { readArchive } from "./DiscoveryArchive.ts";
import * as DiscoveryEngine from "./DiscoveryEngine.ts";
import { newIdea } from "./discoveryIdeas.ts";
import { DiscoveryNotices } from "./DiscoveryNotices.ts";
import { compareTurns } from "./DiscoveryPlan.ts";
import { newsAbout } from "./discoveryPulse.ts";
import { reportForReader } from "./DiscoveryReports.ts";
import { DEFAULT_BOARD, DiscoveryStore, type IdeaRow, type SessionRow } from "./DiscoveryStore.ts";

export const DISCOVERY_TURN_NOTE =
  "[T3 Code Discovery] Use t3_discovery_board for the current research and its history. The engine runs follow-ups, independent checks and write-ups automatically. When the owner asks how it is going, read the board and lead with the best news in the researchers' own spirit: thrilled when `heat` is 4 or 5, plainly worried where a direction is stuck, and never more excited than the board supports. Then say what is stuck and where the effort goes. Add or steer an idea with t3_discovery_idea. To update active authors with a direct change of project limits from the lead chat, use action note with fromOwner and the exact owner text, excluding this reminder. For a clear short approval include the exact preceding proposal separately. Never substitute your summary. Do not relay assignments, repeat checks manually, or ask permission for routine research. Change the engine only at the owner's request.";

export const discoveryEnabled = (sql: SqlClient.SqlClient, projectId: ProjectId) =>
  sql`SELECT 1 FROM tide_research_boards WHERE project_id = ${projectId} AND enabled = 1`.pipe(
    Effect.map((rows) => rows.length > 0),
    Effect.orElseSucceed(() => false),
  );

const ideaForReader = (row: IdeaRow): DiscoveryIdea => {
  const {
    id,
    title,
    area,
    state,
    stateAt,
    line,
    size,
    next,
    checks,
    ending,
    sessions,
    minutes,
    models,
    byOwner,
    sent,
    createdAt,
    waiting,
    rest,
    pulse,
    trail,
    attention,
  } = row;
  const held = state === "waiting" ? (waiting ?? rest) : undefined;
  return {
    id,
    title,
    area,
    state,
    stateAt,
    sessions,
    minutes,
    models,
    createdAt,
    ...(line === undefined ? {} : { line }),
    ...(size === undefined ? {} : { size }),
    ...(pulse === undefined ? {} : { pulse }),
    ...(trail === undefined ? {} : { trail }),
    ...(attention === undefined ? {} : { attention }),
    ...(next === undefined ? {} : { next }),
    ...(checks === undefined ? {} : { checks }),
    ...(ending === undefined ? {} : { ending }),
    ...(held === undefined ? {} : { waiting: held }),
    ...(byOwner ? { byOwner } : {}),
    ...(sent === undefined ? {} : { sent }),
    ...(row.firstAt ? { priority: true } : {}),
    ...(row.carried ? { carried: true } : {}),
  };
};

const sessionForReader = (row: SessionRow): DiscoveryIdeaDetail["sessions"][number] => {
  const {
    id,
    kind,
    startedAt,
    endedAt,
    title,
    ideaId,
    threadId,
    environmentId,
    model,
    effort,
    minutes,
    outcome,
  } = row;
  const headline = row.headline ?? row.failure;
  const report = reportForReader(row.report);
  return {
    id,
    kind,
    startedAt,
    ...(ideaId === undefined ? {} : { ideaId }),
    ...(title === undefined ? {} : { title }),
    ...(endedAt === undefined ? {} : { endedAt }),
    ...(threadId === undefined ? {} : { threadId }),
    ...(environmentId === undefined ? {} : { environmentId }),
    ...(model === undefined ? {} : { model }),
    ...(effort === undefined ? {} : { effort }),
    ...(minutes === undefined ? {} : { minutes }),
    ...(outcome === undefined ? {} : { outcome }),
    ...(headline === undefined ? {} : { headline }),
    ...(report === undefined ? {} : { report }),
  };
};

const order = (engine: Board["engine"]) => (left: IdeaRow, right: IdeaRow) => {
  if (left.ending || right.ending) {
    if (!left.ending || !right.ending) return left.ending ? 1 : -1;
    return right.ending.at.localeCompare(left.ending.at);
  }
  const turn = (idea: IdeaRow) => ({
    idea,
    attention: discoveryAttention(idea, engine),
    move: { kind: "work", reason: idea.next ?? "start" } as const,
  });
  return compareTurns(turn(left), turn(right));
};

const NEWS_SHOWN = 40;
const decodeNews = Schema.decodeUnknownOption(Schema.fromJsonString(DiscoveryNews));

const sizeFrom = (level: number | undefined, by: Author, why?: string) =>
  level === undefined
    ? undefined
    : { level, why: why || (by === "owner" ? "Set by you." : "Judged when it was added.") };

type Result<A> = Effect.Effect<A, DiscoveryError>;
type Changes<A> = Stream.Stream<A, DiscoveryError>;
type Author = "agent" | "owner";
type NoteSender =
  | Author
  | { readonly leadThreadId: ThreadId; readonly proposal?: string | undefined };

export class DiscoveryBoard extends Context.Service<
  DiscoveryBoard,
  {
    readonly start: DiscoveryEngine.DiscoveryEngine["Service"]["start"];
    readonly isPacket: (threadId: ThreadId) => Effect.Effect<boolean>;
    readonly isEnabled: (projectId: ProjectId) => Effect.Effect<boolean>;
    readonly boards: Changes<DiscoveryBoardsResult>;
    readonly changes: (projectId: ProjectId) => Changes<Board>;
    readonly read: (projectId: ProjectId) => Result<Board>;
    readonly running: (projectId: ProjectId) => Changes<DiscoveryRunningResult>;
    readonly activity: DiscoveryActivity.DiscoveryActivity["Service"]["read"];
    readonly ideaChanges: (input: DiscoveryIdeaInput) => Changes<DiscoveryIdeaDetail>;
    readonly idea: (input: DiscoveryIdeaInput) => Result<DiscoveryIdeaDetail>;
    readonly machine: (input: DiscoveryMachineInput) => Result<DiscoveryMachine>;
    readonly archive: (input: DiscoveryArchiveInput) => Result<DiscoveryArchive>;
    readonly setBoard: (input: DiscoverySetBoardInput) => Result<void>;
    readonly addIdea: (input: DiscoveryAddIdeaInput, by?: Author) => Result<DiscoveryIdea>;
    readonly steer: (input: DiscoverySteerInput, by?: NoteSender) => Result<DiscoveryIdea>;
    readonly answer: (input: DiscoveryAnswerInput) => Result<void>;
    /** What sessions here said for boards on other machines, by thread. */
    readonly updates: DiscoveryStore["Service"]["updates"];
    /** Takes down what a session says about its work, for the board here or the one that asks. */
    readonly say: (
      session: {
        readonly threadId: ThreadId;
        readonly title: string;
        readonly model: string;
        readonly board: { readonly projectId: ProjectId; readonly ideaId?: string };
        /** The machine its board is on. */
        readonly environmentId: EnvironmentId | undefined;
      },
      update: Omit<DiscoveryUpdate, "id" | "at">,
    ) => Result<DiscoveryNews | undefined>;
  }
>()("t3/discovery/DiscoveryBoard") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* DiscoveryStore;
  const engine = yield* DiscoveryEngine.DiscoveryEngine;
  const activity = yield* DiscoveryActivity.DiscoveryActivity;
  const notices = yield* DiscoveryNotices;
  const peers = yield* PeerMcpClient.PeerMcpClient;
  const projects = yield* ProjectService.ProjectService;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const random = yield* SecureRandom.SecureRandom;
  const here = yield* ServerEnvironment.ServerEnvironment;
  const storage = (cause: unknown) => new DiscoveryError({ reason: "storage", cause });

  const enabled = Effect.fn("DiscoveryBoard.enabled")(function* (projectId: ProjectId) {
    if (!(yield* store.isEnabled(projectId)))
      return yield* new DiscoveryError({ reason: "board_off" });
  });

  const page = Schema.Struct({
    projects: DiscoveryMachine.fields.projects,
    nextCursor: Schema.NullOr(NonNegativeInt),
  });
  const machine = Effect.fn("DiscoveryBoard.machine")(function* ({
    projectId,
    environmentId,
    search,
  }: DiscoveryMachineInput) {
    yield* enabled(projectId);
    const limits = { runtimeMode: "approval-required", interactionMode: "default" } as const;
    const available = Effect.gen(function* () {
      let cursor: number | null = 0;
      const entries: Array<DiscoveryMachine["projects"][number]> = [];
      while (cursor !== null) {
        const chunk: typeof page.Type = yield* peers.call({
          environmentId,
          limits,
          tool: "t3_project_list",
          arguments: { cursor, limit: 100 },
          success: page,
        });
        entries.push(...chunk.projects);
        if (chunk.nextCursor !== null && chunk.nextCursor <= cursor) break;
        cursor = chunk.nextCursor;
      }
      return entries;
    });
    const [projects, { providers }] = yield* Effect.all(
      [
        available,
        peers.call({
          environmentId,
          limits,
          tool: "orchestrator_capabilities",
          success: OrchestratorMcpCapabilitiesResult,
          arguments: search?.trim() ? { search: search.trim() } : {},
        }),
      ],
      { concurrency: 2 },
    ).pipe(
      Effect.timeout("15 seconds"),
      Effect.mapError((cause) => new DiscoveryError({ reason: "machine_unavailable", cause })),
    );
    return { projects, providers };
  });

  const navigation = sql<{
    readonly projectId: ProjectId;
    readonly leadThreadId: ThreadId | null;
    readonly active: number;
    readonly needsYou: number;
    readonly foundAt: string | null;
    readonly latest: string | null;
  }>`
    SELECT b.project_id AS projectId, json_extract(b.payload_json,'$.leadThreadId') AS leadThreadId,
      json_extract(b.payload_json,'$.engine.on') AS active,
      (SELECT COUNT(*) FROM tide_research_needs n
        WHERE n.project_id = b.project_id AND closed_at IS NULL
        AND json_extract(n.payload_json,'$.blocks') = 1) AS needsYou,
      (SELECT MAX(json_extract(i.payload_json,'$.ending.at')) FROM tide_research_ideas i
        WHERE i.project_id = b.project_id AND ended = 1
        AND json_extract(i.payload_json,'$.ending.how') = 'found') AS foundAt,
      (SELECT w.payload_json FROM tide_research_news w
        WHERE w.project_id = b.project_id AND w.heat >= ${DISCOVERY_BIG_NEWS}
        AND json_extract(w.payload_json,'$.quiet') IS NULL
        ORDER BY w.at DESC, w.rowid DESC LIMIT 1) AS latest
    FROM tide_research_boards b WHERE b.enabled = 1 ORDER BY b.project_id
  `.pipe(
    Effect.map((rows) => ({
      boards: rows.map(({ projectId, leadThreadId, active, needsYou, foundAt, latest }) => {
        const news = Option.getOrUndefined(decodeNews(latest));
        return {
          projectId,
          on: active === 1,
          needsYou,
          ...(leadThreadId ? { leadThreadId } : {}),
          ...(foundAt ? { foundAt } : {}),
          ...(news ? { latest: news } : {}),
        };
      }),
    })),
    Effect.mapError(storage),
  );

  const read = Effect.fn("DiscoveryBoard.read")(function* (
    projectId: ProjectId,
  ): Effect.fn.Return<Board, DiscoveryError> {
    const board = yield* store.board(projectId);
    if (!board?.enabled)
      return { projectId, enabled: false, ...DEFAULT_BOARD, ideas: [], needs: [], news: [] };
    const ideas = (yield* store.ideas(projectId)).toSorted(order(board.engine)).map(ideaForReader);
    const unsorted = ideas.filter((idea) => idea.carried).length;
    return {
      ...board,
      ideas,
      needs: yield* store.needs(projectId),
      news: yield* store.news(projectId, NEWS_SHOWN),
      ...(unsorted ? { unsorted } : {}),
    };
  });

  const idea = Effect.fn("DiscoveryBoard.idea")(function* ({
    projectId,
    ideaId,
  }: DiscoveryIdeaInput) {
    yield* enabled(projectId);
    const found = yield* store.idea(projectId, ideaId);
    if (!found) return yield* new DiscoveryError({ reason: "not_found" });
    const { question, notes, why, summary, use, doubts, file } = found;
    const sessions = yield* store.sessions(projectId, { ideaId });
    const legacy = yield* sql`SELECT 1 FROM tide_discovery_ideas
      WHERE project_id = ${projectId} AND idea_id = ${ideaId}`.pipe(Effect.mapError(storage));
    return {
      idea: ideaForReader(found),
      question,
      notes,
      sessions: sessions.map(sessionForReader),
      ...(legacy.length ? { hasArchive: true } : {}),
      ...(why ? { why } : {}),
      ...(summary ? { summary } : {}),
      ...(use ? { use } : {}),
      ...(doubts ? { doubts } : {}),
      ...(file ? { file } : {}),
    } satisfies DiscoveryIdeaDetail;
  });

  const setBoard = Effect.fn("DiscoveryBoard.setBoard")(function* (input: DiscoverySetBoardInput) {
    const { projectId, leadThreadId } = input;
    const project = yield* projects.getById(projectId).pipe(Effect.mapError(storage));
    if (Option.isNone(project)) return yield* new DiscoveryError({ reason: "project_not_found" });
    if (leadThreadId) {
      const lead = yield* threads.getThreadShell(leadThreadId).pipe(Effect.mapError(storage));
      if (!lead || lead.projectId !== projectId || lead.deletedAt !== null) {
        return yield* new DiscoveryError({ reason: "not_found" });
      }
    }
    yield* engine.edit(
      projectId,
      Effect.gen(function* () {
        const previous = yield* store.board(projectId);
        const active = input.enabled ?? previous?.enabled ?? false;
        if (!active && input.enabled !== false)
          return yield* new DiscoveryError({ reason: "board_off" });
        const existing = previous?.engine ?? DEFAULT_BOARD.engine;
        const lead = leadThreadId === undefined ? previous?.leadThreadId : leadThreadId;
        const goal = input.goal?.trim() ?? previous?.goal ?? "";
        const attention = { ...existing.attention };
        if (input.attention?.to === "normal") delete attention[input.attention.area];
        else if (input.attention) attention[input.attention.area] = input.attention.to;
        const atMost = input.atMost ?? existing.atMost ?? DISCOVERY_AT_MOST;
        const engine = {
          on: active && (input.on ?? existing.on),
          atOnce: Math.min(input.atOnce ?? existing.atOnce, atMost),
          atMost,
          researchers: input.researchers ?? existing.researchers,
          scout: input.scout ?? existing.scout ?? true,
          ...(Object.keys(attention).length === 0 ? {} : { attention }),
        };
        if ((engine.on || input.sort === "start") && !engine.researchers.length) {
          return yield* new DiscoveryError({ reason: "no_researcher" });
        }
        if (input.sort === "skip") {
          for (const { carried, ...row } of yield* store.ideas(projectId)) {
            if (carried) yield* store.saveIdea(projectId, row);
          }
        }
        yield* store.saveBoard({
          projectId,
          enabled: active,
          engine,
          goal,
          ...(lead ? { leadThreadId: lead } : {}),
        });
      }),
    );
    if (input.sort === "start") yield* engine.sort(projectId);
    yield* engine.look(projectId);
  });

  const addIdea = Effect.fn("DiscoveryBoard.addIdea")(function* (
    input: DiscoveryAddIdeaInput,
    by: Author = "owner",
  ) {
    const { projectId } = input;
    const row = yield* engine.edit(
      projectId,
      Effect.gen(function* () {
        yield* enabled(projectId);
        if (!input.title.trim()) return yield* new DiscoveryError({ reason: "invalid" });
        const now = DateTime.formatIso(yield* DateTime.now);
        const added = newIdea(
          yield* store.ideas(projectId),
          { ...input, size: sizeFrom(input.level, by), byOwner: by === "owner" },
          now,
        );
        if (!added) return yield* new DiscoveryError({ reason: "duplicate" });
        yield* store.saveIdea(projectId, added);
        return added;
      }),
    );
    yield* engine.look(projectId);
    return ideaForReader(row);
  });

  // Check the latest input before filtering its author. An intervening refusal,
  // scheduled run or agent steer must not let a caller reuse an older grant.
  const verifyOwner = Effect.fn("DiscoveryBoard.verifyOwner")(function* (
    projectId: ProjectId,
    threadId: ThreadId,
    text: string,
    proposal: string | undefined,
  ) {
    if ((yield* store.board(projectId))?.leadThreadId !== threadId)
      return yield* new DiscoveryError({ reason: "invalid" });
    const [source] = yield* sql<{ messageId: string; createdAt: string }>`
      SELECT message_id AS messageId, created_at AS createdAt FROM (
        SELECT message_id, payload_json, streaming, created_at FROM orchestration_v2_projection_messages
        WHERE thread_id = ${threadId} AND role = 'user'
        ORDER BY created_at DESC, message_id DESC LIMIT 1
      )
      WHERE streaming = 0
        AND json_extract(payload_json, '$.createdBy') = 'user'
        AND json_extract(payload_json, '$.creationSource') IN ('web','mobile')
        AND json_extract(payload_json, '$.text') = ${text}
        AND json_extract(payload_json, '$.scheduledTaskId') IS NULL
        AND json_extract(payload_json, '$.senderThreadId') IS NULL
        AND json_extract(payload_json, '$.linkedSender') IS NULL
        AND json_extract(payload_json, '$.followUp') IS NULL
        AND json_extract(payload_json, '$.delegatedCompletion') IS NULL
        AND json_extract(payload_json, '$.notification') IS NULL
        AND json_extract(payload_json, '$.workflowScript') IS NULL
        AND json_extract(payload_json, '$.context') IS NULL
        AND coalesce(json_array_length(payload_json, '$.attachments'),0) = 0
    `.pipe(Effect.mapError(storage));
    if (!source) return yield* new DiscoveryError({ reason: "invalid" });
    const origin = {
      environmentId: yield* here.getEnvironmentId,
      threadId,
      messageId: source.messageId,
    };
    const short = /^(?:go|yes|approve(?:d)?|do it|go ahead)[.!]?$/i.test(text.trim());
    if (!short && proposal === undefined) return { origin, at: source.createdAt };
    if (!short || !proposal) return yield* new DiscoveryError({ reason: "invalid" });
    // Never search backwards for a matching proposal. The immediately preceding
    // message must be a complete assistant reply, not a replay or a later summary.
    const [previous] = yield* sql<{ messageId: string; createdAt: string }>`
      SELECT message_id AS messageId, created_at AS createdAt FROM (
        SELECT message_id, created_at, payload_json, role, streaming
        FROM orchestration_v2_projection_messages
        WHERE thread_id = ${threadId} AND created_at <= ${source.createdAt} AND message_id <> ${source.messageId}
        ORDER BY created_at DESC, message_id DESC LIMIT 1
      )
      WHERE role = 'assistant' AND streaming = 0 AND created_at < ${source.createdAt}
        AND json_extract(payload_json, '$.createdBy') = 'agent'
        AND json_extract(payload_json, '$.creationSource') = 'provider'
        AND json_extract(payload_json, '$.text') = ${proposal}
        AND json_extract(payload_json, '$.notification') IS NULL
        AND coalesce(json_array_length(payload_json, '$.attachments'),0) = 0
    `.pipe(Effect.mapError(storage));
    if (!previous) return yield* new DiscoveryError({ reason: "invalid" });
    return {
      origin: { ...origin, proposal: { messageId: previous.messageId, text: proposal } },
      at: previous.createdAt,
    };
  });

  const steer = Effect.fn("DiscoveryBoard.steer")(function* (
    { projectId, ideaId, action, note, attention, level }: DiscoverySteerInput,
    sender: NoteSender = "owner",
  ) {
    const by = typeof sender === "string" ? sender : "owner";
    const text = typeof sender === "string" ? note?.trim() : note;
    let delivery: DiscoveryNote | undefined;
    const changed = yield* engine.change(
      projectId,
      ideaId,
      Effect.fnUntraced(function* (idea, now) {
        yield* enabled(projectId);
        if (typeof sender !== "string") {
          if (action !== "note" || !text?.trim())
            return yield* new DiscoveryError({ reason: "invalid" });
          // Attribution alone cannot bind "yes" to an agent-selected question.
          const words = sender.proposal ?? text;
          const targets = [idea.id, idea.title, "all Discovery researchers"];
          if (
            !targets.some(
              (name) =>
                name.length > 0 &&
                new RegExp(
                  String.raw`(?<![\p{L}\p{N}_-])${RegExp.escape(name)}(?![\p{L}\p{N}_-])`,
                  "iu",
                ).test(words),
            )
          )
            return yield* new DiscoveryError({ reason: "invalid" });
          const { origin: source, at } = yield* verifyOwner(
            projectId,
            sender.leadThreadId,
            text,
            sender.proposal,
          );
          if (idea.notes.some((item) => item.source?.messageId === source.messageId)) return idea;
          const since = idea.notes.findLast((item) => item.by === "owner")?.at ?? idea.createdAt;
          if (at < since) return yield* new DiscoveryError({ reason: "invalid" });
          delivery = { at: now, by, text, source };
          return { ...idea, notes: [...idea.notes, delivery] };
        }
        const entry = text ? { at: now, by, text } : undefined;
        const next = entry ? { ...idea, notes: [...idea.notes, entry] } : idea;
        switch (action) {
          case "attention": {
            if (attention === undefined || idea.ending) break;
            const { attention: _attention, ...rest } = next;
            return { ...rest, attentionAt: now, ...(attention === null ? {} : { attention }) };
          }
          case "size": {
            const size = sizeFrom(level, by, text);
            if (size) return { ...idea, size };
            break;
          }
          case "note":
            if (entry) {
              if (by === "owner") delivery = entry;
              return next;
            }
            break;
          case "first":
            if (next.state === "next") return { ...next, firstAt: now };
            break;
          case "unprioritize": {
            const { firstAt, ...rest } = next;
            if (firstAt) return rest;
            break;
          }
          case "sent":
            if (idea.state === "found")
              return { ...next, sent: { at: now, ...(text ? { to: text } : {}) } };
            break;
          case "unsent": {
            const { sent, ...rest } = next;
            if (sent) return rest;
            break;
          }
          case "set_aside":
            if (!idea.ending) {
              const { firstAt: _first, waiting: _waiting, ...rest } = next;
              return {
                ...rest,
                ending: {
                  at: now,
                  how: "set_aside" as const,
                  reason: text || (by === "owner" ? "Set aside by you." : "Set aside by an agent."),
                },
              };
            }
            break;
          case "push": {
            if (idea.waiting?.on === "owner" || (!idea.ending && idea.state !== "waiting")) break;
            const { ending, waiting: _waiting, carried: _carried, sent: _sent, ...rest } = next;
            return { ...rest, firstAt: now, ...(ending || idea.rest ? { reopenedAt: now } : {}) };
          }
        }
        return yield* new DiscoveryError({ reason: "invalid" });
      }),
    );
    if (!changed) return yield* new DiscoveryError({ reason: "not_found" });
    if (action === "set_aside") yield* engine.stop(projectId, ideaId);
    if (delivery) yield* engine.tell(projectId, ideaId, ownerUpdate(ideaId, delivery));
    yield* engine.look(projectId);
    return ideaForReader(changed);
  });

  const answer = Effect.fn("DiscoveryBoard.answer")(function* ({
    projectId,
    needId,
    answer,
    note,
  }: DiscoveryAnswerInput) {
    const request = (yield* store.needs(projectId)).find((need) => need.id === needId);
    if (!request?.ideaId) return yield* new DiscoveryError({ reason: "not_found" });
    const text = [request.what, answer === "yes" ? "Yes." : "No. Find another way.", note?.trim()]
      .filter(Boolean)
      .join(" ");
    const changed = yield* engine.change(
      projectId,
      request.ideaId,
      Effect.fnUntraced(function* (idea, now) {
        yield* enabled(projectId);
        const needs = yield* store.needs(projectId);
        if (!needs.some((need) => need.id === needId))
          return yield* new DiscoveryError({ reason: "not_found" });
        yield* store.closeNeed(projectId, needId, now);
        const others = needs.some(
          (need) => need.id !== needId && need.ideaId === idea.id && need.blocks,
        );
        const { waiting, ...rest } = idea;
        return {
          ...rest,
          notes: [...idea.notes, { by: "owner" as const, at: now, text }],
          ...(waiting && (waiting.on !== "owner" || others) ? { waiting } : {}),
        };
      }),
    );
    if (!changed) return yield* new DiscoveryError({ reason: "not_found" });
    yield* engine.tell(
      projectId,
      request.ideaId,
      ownerUpdate(request.ideaId, changed.notes.at(-1)!),
    );
    yield* engine.look(projectId);
  });

  const say: DiscoveryBoard["Service"]["say"] = Effect.fn("DiscoveryBoard.say")(function* (
    { threadId, title, model, board, environmentId },
    said,
  ) {
    const { ideaId, projectId } = board;
    const at = DateTime.formatIso(yield* DateTime.now);
    const id = yield* random.uuidV4();
    const update = { ...said, at, id };
    const by = { threadId, model };
    if (environmentId !== undefined && environmentId !== (yield* here.getEnvironmentId)) {
      yield* store.keepUpdate(threadId, update);
      const { size, ...pulse } = update;
      const about = { id: ideaId ?? "", title, ...(size === undefined ? {} : { size }) };
      // The board is elsewhere, but whoever follows the thread is here.
      yield* notices.announce(threadId, newsAbout(about, { kind: "update", pulse }, id, by));
      return undefined;
    }
    const news = yield* engine.hear(projectId, { ideaId, ...by }, update);
    if (news !== undefined) yield* notices.announce(threadId, news);
    return news;
  });

  return DiscoveryBoard.of({
    start: engine.start,
    read,
    idea,
    setBoard,
    addIdea,
    steer,
    answer,
    say,
    updates: store.updates,
    machine,
    activity: activity.read,
    running: activity.watch,
    boards: store.snapshots(undefined, navigation),
    changes: (projectId) => store.snapshots(projectId, read(projectId)),
    ideaChanges: (input) => store.snapshots(input.projectId, idea(input)),
    archive: Effect.fn("DiscoveryBoard.readArchive")(function* (input) {
      yield* enabled(input.projectId);
      return yield* readArchive(input).pipe(Effect.provideService(SqlClient.SqlClient, sql));
    }),
    isPacket: Effect.fn("DiscoveryBoard.isPacket")((threadId) =>
      threadPacket(sql, threadId).pipe(
        Effect.map((role) => role !== undefined),
        Effect.orElseSucceed(() => true),
      ),
    ),
    isEnabled: store.isEnabled,
  });
});

export const layer = Layer.effect(DiscoveryBoard, make);
