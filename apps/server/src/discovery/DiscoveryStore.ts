import {
  DiscoveryAttention,
  DiscoveryChecks,
  DiscoveryEnding,
  DiscoveryEngine,
  DiscoveryError,
  type DiscoveryIdeaId,
  DiscoveryMomentum,
  DiscoveryNeed,
  DiscoveryNews,
  DiscoveryNextReason,
  DiscoveryNote,
  DiscoveryOutcome,
  DiscoveryPulse,
  DiscoveryResearcher,
  DiscoverySessionKind,
  DiscoverySize,
  DiscoveryState,
  DiscoveryTrouble,
  DiscoveryUpdate,
  DiscoveryWaiting,
  EnvironmentId,
  IsoDateTime,
  NonNegativeInt,
  type ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

export const StoredBoard = Schema.Struct({
  goal: Schema.String,
  engine: DiscoveryEngine,
  leadThreadId: Schema.optionalKey(ThreadId),
  trouble: Schema.optionalKey(DiscoveryTrouble),
});
export type StoredBoard = typeof StoredBoard.Type;

export const StoredIdea = Schema.Struct({
  title: Schema.String,
  area: Schema.String,
  question: Schema.String,
  why: Schema.optionalKey(Schema.String),
  size: Schema.optionalKey(DiscoverySize),
  byOwner: Schema.optionalKey(Schema.Boolean),
  /** When the owner asked for it to be taken first. */
  firstAt: Schema.optionalKey(IsoDateTime),
  /**
   * The machine its files are on, set by its first session. Null is this one. Later sessions stay
   * there, or a reader could not open what the author wrote.
   */
  machine: Schema.optionalKey(Schema.NullOr(EnvironmentId)),
  notes: Schema.Array(DiscoveryNote),
  pulse: Schema.optionalKey(DiscoveryPulse),
  trail: Schema.optionalKey(Schema.Array(DiscoveryMomentum)),
  attention: Schema.optionalKey(DiscoveryAttention),
  attentionAt: Schema.optionalKey(IsoDateTime),
  waiting: Schema.optionalKey(DiscoveryWaiting),
  ending: Schema.optionalKey(DiscoveryEnding),
  /** Effort before this time no longer counts toward giving up. */
  reopenedAt: Schema.optionalKey(IsoDateTime),
  summary: Schema.optionalKey(Schema.String),
  use: Schema.optionalKey(Schema.String),
  doubts: Schema.optionalKey(Schema.String),
  file: Schema.optionalKey(Schema.String),
  sent: Schema.optionalKey(
    Schema.Struct({ at: IsoDateTime, to: Schema.optionalKey(Schema.String) }),
  ),
  /** Carried over from the older board and not sorted yet. */
  carried: Schema.optionalKey(Schema.Boolean),
  createdAt: IsoDateTime,
  // Worked out from its sessions whenever one changes, so a board is read without them.
  state: DiscoveryState,
  stateAt: IsoDateTime,
  line: Schema.optionalKey(Schema.String),
  /** What holds it up by the rules, such as a usage limit, when nobody reported a reason. */
  rest: Schema.optionalKey(DiscoveryWaiting),
  next: Schema.optionalKey(DiscoveryNextReason),
  checks: Schema.optionalKey(DiscoveryChecks),
  sessions: NonNegativeInt,
  minutes: NonNegativeInt,
  models: NonNegativeInt,
});
export type StoredIdea = typeof StoredIdea.Type;
export type IdeaRow = StoredIdea & { readonly id: DiscoveryIdeaId };

export const StoredSession = Schema.Struct({
  kind: DiscoverySessionKind,
  /** Why it was started, which the next decision counts. */
  reason: Schema.optionalKey(DiscoveryNextReason),
  researcher: Schema.optionalKey(DiscoveryResearcher),
  /**
   * Researchers side by side on one idea each have a lane, named after the session that opened it.
   * Absent for the first one, which every idea has.
   */
  lane: Schema.optionalKey(Schema.String),
  /** It was asked to finish up, because its idea gets less attention now. */
  windingDown: Schema.optionalKey(Schema.Boolean),
  model: Schema.optionalKey(Schema.String),
  effort: Schema.optionalKey(Schema.String),
  title: Schema.optionalKey(Schema.String),
  threadId: Schema.optionalKey(ThreadId),
  environmentId: Schema.optionalKey(EnvironmentId),
  turnId: Schema.optionalKey(Schema.String),
  /** The exact claim it checks, searches for or writes up. */
  about: Schema.optionalKey(Schema.String),
  /** Times it was asked for the report its turn ended without. */
  reminded: Schema.optionalKey(NonNegativeInt),
  minutes: Schema.optionalKey(NonNegativeInt),
  outcome: Schema.optionalKey(DiscoveryOutcome),
  headline: Schema.optionalKey(Schema.String),
  report: Schema.optionalKey(Schema.Json),
  failure: Schema.optionalKey(Schema.String),
  /** When the usage limit that ended it resets. */
  limitUntil: Schema.optionalKey(IsoDateTime),
});
export type StoredSession = typeof StoredSession.Type;
export type SessionRow = StoredSession & {
  readonly id: string;
  readonly ideaId: DiscoveryIdeaId | undefined;
  readonly startedAt: string;
  readonly endedAt: string | undefined;
};

export interface BoardRow extends StoredBoard {
  readonly projectId: ProjectId;
  readonly enabled: boolean;
}

export const DEFAULT_BOARD: StoredBoard = {
  goal: "",
  engine: { on: false, atOnce: 3, researchers: [] },
};

const BoardJson = Schema.fromJsonString(StoredBoard);
const decodeBoard = Schema.decodeUnknownOption(BoardJson);
const encodeBoard = Schema.encodeEffect(BoardJson);
const IdeaJson = Schema.fromJsonString(StoredIdea);
const decodeIdea = Schema.decodeUnknownOption(IdeaJson);
const encodeIdea = Schema.encodeEffect(IdeaJson);
const SessionJson = Schema.fromJsonString(StoredSession);
const decodeSession = Schema.decodeUnknownOption(SessionJson);
const encodeSession = Schema.encodeEffect(SessionJson);
const NeedJson = Schema.fromJsonString(DiscoveryNeed);
const decodeNeed = Schema.decodeUnknownOption(NeedJson);
const encodeNeed = Schema.encodeEffect(NeedJson);
const NewsJson = Schema.fromJsonString(DiscoveryNews);
const decodeNews = Schema.decodeUnknownOption(NewsJson);
const encodeNews = Schema.encodeEffect(NewsJson);
const UpdateJson = Schema.fromJsonString(DiscoveryUpdate);
const decodeUpdate = Schema.decodeUnknownOption(UpdateJson);
const encodeUpdate = Schema.encodeEffect(UpdateJson);

const UPDATES_PER_THREAD = 10;

const isDiscoveryError = Schema.is(DiscoveryError);

interface SessionSqlRow {
  readonly id: string;
  readonly ideaId: string | null;
  readonly startedAt: string;
  readonly endedAt: string | null;
  readonly payload: string;
}

/** What the board keeps. Each write tells whoever is watching that project. */
export class DiscoveryStore extends Context.Service<
  DiscoveryStore,
  {
    /** Projects whose board is on. */
    readonly enabled: Effect.Effect<ReadonlyArray<ProjectId>, DiscoveryError>;
    readonly isEnabled: (projectId: ProjectId) => Effect.Effect<boolean>;
    readonly board: (projectId: ProjectId) => Effect.Effect<BoardRow | undefined, DiscoveryError>;
    readonly saveBoard: (board: BoardRow) => Effect.Effect<void, DiscoveryError>;
    readonly ideas: (projectId: ProjectId) => Effect.Effect<ReadonlyArray<IdeaRow>, DiscoveryError>;
    readonly idea: (
      projectId: ProjectId,
      ideaId: string,
    ) => Effect.Effect<IdeaRow | undefined, DiscoveryError>;
    readonly saveIdea: (projectId: ProjectId, idea: IdeaRow) => Effect.Effect<void, DiscoveryError>;
    /** Oldest first: those of one idea, or of every idea that has not ended, or the running ones. */
    readonly sessions: (
      projectId: ProjectId,
      which: { readonly ideaId: string } | "open_ideas" | "running" | "without_idea",
    ) => Effect.Effect<ReadonlyArray<SessionRow>, DiscoveryError>;
    readonly session: (
      projectId: ProjectId,
      sessionId: string,
    ) => Effect.Effect<SessionRow | undefined, DiscoveryError>;
    readonly saveSession: (
      projectId: ProjectId,
      session: SessionRow,
    ) => Effect.Effect<void, DiscoveryError>;
    readonly removeSession: (
      projectId: ProjectId,
      sessionId: string,
    ) => Effect.Effect<void, DiscoveryError>;
    /** Every thread that worked for the board, with its idea when it has one. */
    readonly threads: (
      projectId: ProjectId,
    ) => Effect.Effect<
      ReadonlyArray<{ readonly threadId: ThreadId; readonly ideaId: DiscoveryIdeaId | null }>,
      DiscoveryError
    >;
    readonly needs: (
      projectId: ProjectId,
    ) => Effect.Effect<ReadonlyArray<DiscoveryNeed>, DiscoveryError>;
    readonly saveNeed: (
      projectId: ProjectId,
      need: DiscoveryNeed,
    ) => Effect.Effect<void, DiscoveryError>;
    readonly closeNeed: (
      projectId: ProjectId,
      needId: string,
      at: string,
    ) => Effect.Effect<void, DiscoveryError>;
    /** The latest moments, newest first. */
    readonly news: (
      projectId: ProjectId,
      limit: number,
    ) => Effect.Effect<ReadonlyArray<DiscoveryNews>, DiscoveryError>;
    /** False when the board has it already. */
    readonly saveNews: (
      projectId: ProjectId,
      news: DiscoveryNews,
    ) => Effect.Effect<boolean, DiscoveryError>;
    /** Keeps a moment for the lead to explain once the owner looks. */
    readonly explainLater: (
      projectId: ProjectId,
      newsId: string,
    ) => Effect.Effect<void, DiscoveryError>;
    /** The moments the lead has not explained yet, oldest first. */
    readonly unexplained: (
      projectId: ProjectId,
    ) => Effect.Effect<ReadonlyArray<DiscoveryNews>, DiscoveryError>;
    readonly explained: (
      projectId: ProjectId,
      newsIds: ReadonlyArray<string>,
    ) => Effect.Effect<void, DiscoveryError>;
    /** Keeps what a session said here for the machine whose board it works for. */
    readonly keepUpdate: (
      threadId: ThreadId,
      update: DiscoveryUpdate,
    ) => Effect.Effect<void, DiscoveryError>;
    /** The latest things sessions said here for another machine, oldest first, by thread. */
    readonly updates: (
      threadIds: ReadonlyArray<ThreadId>,
    ) => Effect.Effect<ReadonlyMap<ThreadId, ReadonlyArray<DiscoveryUpdate>>, DiscoveryError>;
    /** Writes all of it or none, so a session cannot end without what its report changes. */
    readonly atomically: <A>(
      projectId: ProjectId,
      writes: Effect.Effect<A, DiscoveryError>,
    ) => Effect.Effect<A, DiscoveryError>;
    /** The project's id each time something on its board was written. */
    readonly changes: Stream.Stream<ProjectId>;
    /** Subscribe before reading to avoid a gap when the board first opens. */
    readonly snapshots: <A>(
      projectId: ProjectId | undefined,
      read: Effect.Effect<A, DiscoveryError>,
    ) => Stream.Stream<A, DiscoveryError>;
  }
>()("t3/discovery/DiscoveryStore") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const hub = yield* PubSub.unbounded<ProjectId>();

  const storage = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.mapError((cause) =>
        isDiscoveryError(cause) ? cause : new DiscoveryError({ reason: "storage", cause }),
      ),
      Effect.tapCause((cause) => Effect.logWarning("discovery.store.failed", { cause })),
    );
  const written = (projectId: ProjectId) => PubSub.publish(hub, projectId).pipe(Effect.asVoid);

  const toSession = (row: SessionSqlRow): ReadonlyArray<SessionRow> => {
    const stored = decodeSession(row.payload);
    return Option.isNone(stored)
      ? []
      : [
          {
            ...stored.value,
            id: row.id,
            ideaId: row.ideaId ?? undefined,
            startedAt: row.startedAt,
            endedAt: row.endedAt ?? undefined,
          },
        ];
  };

  const store: DiscoveryStore["Service"] = {
    enabled: sql<{ readonly projectId: ProjectId }>`
      SELECT project_id AS "projectId" FROM tide_research_boards WHERE enabled = 1
      UNION SELECT project_id FROM tide_research_sessions WHERE ended_at IS NULL
      ORDER BY "projectId"
    `.pipe(
      Effect.map((rows) => rows.map((row) => row.projectId)),
      storage,
    ),
    isEnabled: Effect.fnUntraced(function* (projectId) {
      const rows = yield* sql`
        SELECT 1 FROM tide_research_boards WHERE project_id = ${projectId} AND enabled = 1
      `.pipe(Effect.orElseSucceed(() => []));
      return rows.length > 0;
    }),
    board: Effect.fn("DiscoveryStore.board")(function* (projectId) {
      const [row] = yield* sql<{ readonly enabled: number; readonly payload: string }>`
        SELECT enabled, payload_json AS payload FROM tide_research_boards
        WHERE project_id = ${projectId}
      `;
      if (row === undefined) return undefined;
      return {
        ...Option.getOrElse(decodeBoard(row.payload), () => DEFAULT_BOARD),
        projectId,
        enabled: row.enabled === 1,
      };
    }, storage),
    saveBoard: Effect.fn("DiscoveryStore.saveBoard")(function* ({ projectId, enabled, ...board }) {
      const payload = yield* encodeBoard(board);
      yield* sql`
        INSERT INTO tide_research_boards (project_id, enabled, payload_json)
        VALUES (${projectId}, ${enabled ? 1 : 0}, ${payload})
        ON CONFLICT (project_id) DO UPDATE SET
          enabled = excluded.enabled, payload_json = excluded.payload_json
      `;
      yield* written(projectId);
    }, storage),
    ideas: Effect.fn("DiscoveryStore.ideas")(function* (projectId) {
      const rows = yield* sql<{ readonly id: string; readonly payload: string }>`
        SELECT idea_id AS id, payload_json AS payload FROM tide_research_ideas
        WHERE project_id = ${projectId} ORDER BY idea_id
      `;
      return rows.flatMap((row) => {
        const idea = decodeIdea(row.payload);
        return Option.isNone(idea) ? [] : [{ ...idea.value, id: row.id }];
      });
    }, storage),
    idea: Effect.fn("DiscoveryStore.idea")(function* (projectId, ideaId) {
      const [row] = yield* sql<{ readonly payload: string }>`
        SELECT payload_json AS payload FROM tide_research_ideas
        WHERE project_id = ${projectId} AND idea_id = ${ideaId}
      `;
      const idea = row === undefined ? Option.none() : decodeIdea(row.payload);
      return Option.isNone(idea) ? undefined : { ...idea.value, id: ideaId };
    }, storage),
    saveIdea: Effect.fn("DiscoveryStore.saveIdea")(function* (projectId, { id, ...idea }) {
      const payload = yield* encodeIdea(idea);
      yield* sql`
        INSERT INTO tide_research_ideas (project_id, idea_id, ended, payload_json)
        VALUES (${projectId}, ${id}, ${idea.ending === undefined ? 0 : 1}, ${payload})
        ON CONFLICT (project_id, idea_id) DO UPDATE SET
          ended = excluded.ended, payload_json = excluded.payload_json
      `;
      yield* written(projectId);
    }, storage),
    sessions: Effect.fn("DiscoveryStore.sessions")(function* (projectId, which) {
      const scope =
        which === "running"
          ? sql`s.ended_at IS NULL`
          : which === "without_idea"
            ? sql`s.idea_id IS NULL`
            : which === "open_ideas"
              ? sql`s.idea_id IN (
                  SELECT idea_id FROM tide_research_ideas
                  WHERE project_id = ${projectId} AND ended = 0
                )`
              : sql`s.idea_id = ${which.ideaId}`;
      const rows = yield* sql<SessionSqlRow>`
        SELECT s.session_id AS id, s.idea_id AS "ideaId", s.started_at AS "startedAt",
          s.ended_at AS "endedAt", s.payload_json AS payload
        FROM tide_research_sessions s
        WHERE s.project_id = ${projectId} AND ${scope}
        ORDER BY s.started_at, s.session_id
      `;
      return rows.flatMap(toSession);
    }, storage),
    session: Effect.fn("DiscoveryStore.session")(function* (projectId, sessionId) {
      const rows = yield* sql<SessionSqlRow>`
        SELECT session_id AS id, idea_id AS "ideaId", started_at AS "startedAt",
          ended_at AS "endedAt", payload_json AS payload
        FROM tide_research_sessions
        WHERE project_id = ${projectId} AND session_id = ${sessionId}
      `;
      return rows.flatMap(toSession)[0];
    }, storage),
    saveSession: Effect.fn("DiscoveryStore.saveSession")(function* (
      projectId,
      { id, ideaId, startedAt, endedAt, ...session },
    ) {
      const payload = yield* encodeSession(session);
      yield* sql`
        INSERT INTO tide_research_sessions (
          project_id, session_id, idea_id, thread_id, started_at, ended_at, payload_json
        )
        VALUES (
          ${projectId}, ${id}, ${ideaId ?? null}, ${session.threadId ?? null},
          ${startedAt}, ${endedAt ?? null}, ${payload}
        )
        ON CONFLICT (project_id, session_id) DO UPDATE SET
          idea_id = excluded.idea_id, thread_id = excluded.thread_id,
          started_at = excluded.started_at, ended_at = excluded.ended_at,
          payload_json = excluded.payload_json
      `;
      yield* written(projectId);
    }, storage),
    removeSession: Effect.fn("DiscoveryStore.removeSession")(function* (projectId, sessionId) {
      yield* sql`
        DELETE FROM tide_research_sessions
        WHERE project_id = ${projectId} AND session_id = ${sessionId}
      `;
      yield* written(projectId);
    }, storage),
    threads: Effect.fn("DiscoveryStore.threads")(function* (projectId) {
      return yield* sql<{
        readonly threadId: ThreadId;
        readonly ideaId: DiscoveryIdeaId | null;
      }>`
        SELECT DISTINCT thread_id AS "threadId", idea_id AS "ideaId" FROM tide_research_sessions
        WHERE project_id = ${projectId} AND thread_id IS NOT NULL
      `;
    }, storage),
    needs: Effect.fn("DiscoveryStore.needs")(function* (projectId) {
      const rows = yield* sql<{ readonly payload: string }>`
        SELECT payload_json AS payload FROM tide_research_needs
        WHERE project_id = ${projectId} AND closed_at IS NULL
        ORDER BY json_extract(payload_json, '$.askedAt'), need_id
      `;
      return rows.flatMap((row) => Option.toArray(decodeNeed(row.payload)));
    }, storage),
    saveNeed: Effect.fn("DiscoveryStore.saveNeed")(function* (projectId, need) {
      const payload = yield* encodeNeed(need);
      yield* sql`
        INSERT INTO tide_research_needs (project_id, need_id, closed_at, payload_json)
        VALUES (${projectId}, ${need.id}, NULL, ${payload})
        ON CONFLICT (project_id, need_id) DO UPDATE SET payload_json = excluded.payload_json
      `;
      yield* written(projectId);
    }, storage),
    closeNeed: Effect.fn("DiscoveryStore.closeNeed")(function* (projectId, needId, at) {
      yield* sql`
        UPDATE tide_research_needs SET closed_at = ${at}
        WHERE project_id = ${projectId} AND need_id = ${needId}
      `;
      yield* written(projectId);
    }, storage),
    news: Effect.fn("DiscoveryStore.news")(function* (projectId, limit) {
      const rows = yield* sql<{ readonly payload: string }>`
        SELECT payload_json AS payload FROM tide_research_news
        WHERE project_id = ${projectId} ORDER BY at DESC, rowid DESC LIMIT ${limit}
      `;
      return rows.flatMap((row) => Option.toArray(decodeNews(row.payload)));
    }, storage),
    saveNews: Effect.fn("DiscoveryStore.saveNews")(function* (projectId, news) {
      const payload = yield* encodeNews(news);
      const saved = yield* sql`
        INSERT INTO tide_research_news (project_id, news_id, at, heat, payload_json)
        VALUES (${projectId}, ${news.id}, ${news.at}, ${news.heat}, ${payload})
        ON CONFLICT (project_id, news_id) DO NOTHING RETURNING news_id
      `;
      if (saved.length > 0) yield* written(projectId);
      return saved.length > 0;
    }, storage),
    explainLater: Effect.fn("DiscoveryStore.explainLater")(function* (projectId, newsId) {
      yield* sql`
        INSERT INTO tide_research_unexplained (project_id, news_id)
        VALUES (${projectId}, ${newsId}) ON CONFLICT DO NOTHING
      `;
      yield* written(projectId);
    }, storage),
    unexplained: Effect.fn("DiscoveryStore.unexplained")(function* (projectId) {
      const rows = yield* sql<{ readonly payload: string }>`
        SELECT n.payload_json AS payload FROM tide_research_unexplained u
        JOIN tide_research_news n ON n.project_id = u.project_id AND n.news_id = u.news_id
        WHERE u.project_id = ${projectId} ORDER BY n.at, n.rowid
      `;
      return rows.flatMap((row) => Option.toArray(decodeNews(row.payload)));
    }, storage),
    explained: Effect.fn("DiscoveryStore.explained")(function* (projectId, newsIds) {
      yield* sql`
        DELETE FROM tide_research_unexplained
        WHERE project_id = ${projectId} AND ${sql.in("news_id", newsIds)}
      `;
      yield* written(projectId);
    }, storage),
    keepUpdate: Effect.fn("DiscoveryStore.keepUpdate")(function* (threadId, update) {
      const payload = yield* encodeUpdate(update);
      yield* sql`
        INSERT INTO tide_research_updates (update_id, thread_id, at, payload_json)
        VALUES (${update.id}, ${threadId}, ${update.at}, ${payload})
        ON CONFLICT (update_id) DO NOTHING
      `;
    }, storage),
    updates: Effect.fn("DiscoveryStore.updates")(function* (threadIds) {
      const said = new Map<ThreadId, ReadonlyArray<DiscoveryUpdate>>();
      if (threadIds.length === 0) return said;
      const rows = yield* sql<{ readonly threadId: ThreadId; readonly payload: string }>`
        SELECT thread_id AS "threadId", payload_json AS payload FROM tide_research_updates
        WHERE ${sql.in("thread_id", threadIds)} ORDER BY at
      `;
      for (const [threadId, own] of Map.groupBy(rows, (row) => row.threadId)) {
        said.set(
          threadId,
          own
            .slice(-UPDATES_PER_THREAD)
            .flatMap((row) => Option.toArray(decodeUpdate(row.payload))),
        );
      }
      return said;
    }, storage),
    // Whoever was told during the transaction may have read what was there before it.
    atomically: (projectId, writes) =>
      sql.withTransaction(writes).pipe(
        Effect.tap(() => written(projectId)),
        storage,
      ),
    changes: Stream.fromPubSub(hub),
    snapshots: (projectId, read) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const subscription = yield* PubSub.subscribe(hub);
          return Stream.concat(
            Stream.make(projectId),
            Stream.fromSubscription(subscription).pipe(
              Stream.filter((id) => projectId === undefined || projectId === id),
            ),
          ).pipe(
            Stream.chunks,
            Stream.mapEffect(() => read),
            Stream.changesWith((before, after) => Equal.equals(before, after)),
          );
        }),
      ),
  };
  return DiscoveryStore.of(store);
});

export const layer = Layer.effect(DiscoveryStore, make);
