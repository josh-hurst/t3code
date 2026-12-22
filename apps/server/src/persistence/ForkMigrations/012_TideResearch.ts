import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

type Json = Record<string, unknown>;
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const parse = (json: string | null): Json => {
  try {
    const value: unknown = JSON.parse(json ?? "{}");
    return typeof value === "object" && value !== null ? (value as Json) : {};
  } catch {
    return {};
  }
};
const text = (value: unknown) =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
const record = (value: unknown): Json =>
  typeof value === "object" && value !== null ? (value as Json) : {};

const HOW: Record<string, string> = {
  won: "found",
  killed_by_test: "disproved",
  shelved: "set_aside",
};
const STATE: Record<string, string> = { found: "found", set_aside: "set_aside" };

// Only what the old board won, killed by a test or shelved keeps its ending. The rest arrives set aside
// and undecided: nothing recorded which open ideas were still worked on, and those "ruled out by a
// source" were nearly all dropped after minutes of reading, never tested. The old tables stay as they are.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS tide_research_boards (
      project_id TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL,
      payload_json TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS tide_research_ideas (
      project_id TEXT NOT NULL,
      idea_id TEXT NOT NULL,
      ended INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      PRIMARY KEY (project_id, idea_id)
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS tide_research_sessions (
      project_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      idea_id TEXT,
      thread_id TEXT,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      payload_json TEXT NOT NULL,
      PRIMARY KEY (project_id, session_id)
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS tide_research_sessions_by_idea
    ON tide_research_sessions (project_id, idea_id, started_at)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS tide_research_sessions_running
    ON tide_research_sessions (project_id) WHERE ended_at IS NULL
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS tide_research_needs (
      project_id TEXT NOT NULL,
      need_id TEXT NOT NULL,
      closed_at TEXT,
      payload_json TEXT NOT NULL,
      PRIMARY KEY (project_id, need_id)
    )
  `;

  const boards = yield* sql<{
    readonly projectId: string;
    readonly enabled: number;
    readonly lead: string | null;
  }>`
    SELECT project_id AS "projectId", enabled, lead_thread_id AS lead FROM tide_discovery_boards
  `;
  for (const board of boards) {
    const goals = (yield* sql<{ readonly brief: string; readonly lead: string | null }>`
      SELECT brief_json AS brief, lead_thread_id AS lead FROM tide_discovery_goals
      WHERE project_id = ${board.projectId} ORDER BY created_at
    `).map((goal) => ({ lead: goal.lead, brief: parse(goal.brief) }));
    const led = goals.filter((goal) => goal.lead !== null);
    const goal = (led.length > 0 ? led : goals)
      .map(({ brief }) => {
        const [bar, edge] = [text(brief["bar"]), text(brief["edge"])];
        return [
          text(brief["goal"]),
          bar === undefined ? undefined : `What counts: ${bar}`,
          edge === undefined ? undefined : `Where we are strong: ${edge}`,
        ]
          .filter((part) => part !== undefined)
          .join("\n\n");
      })
      .join("\n\n")
      .trim()
      .slice(0, 8_000);
    const lead = board.lead ?? led[0]?.lead ?? undefined;
    yield* sql`
      INSERT OR IGNORE INTO tide_research_boards (project_id, enabled, payload_json)
      VALUES (${board.projectId}, ${board.enabled}, ${encodeJson({
        goal,
        engine: { on: false, atOnce: 3, researchers: [] },
        ...(lead === undefined ? {} : { leadThreadId: lead }),
      })})
    `;

    // Leads and deputies talked about every idea, so their time is no idea's effort.
    const coordinators = new Set(
      goals.flatMap(({ brief, lead: id }) => [id, text(brief["deputyThreadId"]) ?? null]),
    );
    const worked = Map.groupBy(
      (yield* sql<{
        readonly ideaId: string;
        readonly threadId: string;
        readonly model: string;
        readonly title: string;
        readonly startedAt: string;
        readonly endedAt: string;
        readonly minutes: number;
      }>`
        SELECT link.idea_id AS "ideaId", link.thread_id AS "threadId", link.model AS model,
          thread.title AS title, MIN(run.requested_at) AS "startedAt",
          MAX(COALESCE(run.completed_at, run.requested_at)) AS "endedAt",
          CAST(ROUND(SUM(
            COALESCE(julianday(run.completed_at) - julianday(run.requested_at), 0) * 1440
          )) AS INTEGER) AS minutes
        FROM tide_discovery_idea_threads link
        JOIN orchestration_v2_projection_threads thread ON thread.thread_id = link.thread_id
        JOIN orchestration_v2_projection_runs run ON run.thread_id = link.thread_id
        WHERE link.project_id = ${board.projectId}
        GROUP BY link.idea_id, link.thread_id
        ORDER BY "startedAt"
      `).filter((row) => !coordinators.has(row.threadId)),
      (row) => row.ideaId,
    );
    const ideas = yield* sql<{
      readonly id: string;
      readonly endedHow: string | null;
      readonly payload: string;
      readonly createdAt: string;
      readonly updatedAt: string;
    }>`
      SELECT idea_id AS id, ended_how AS "endedHow", payload_json AS payload,
        created_at AS "createdAt", updated_at AS "updatedAt"
      FROM tide_discovery_ideas WHERE project_id = ${board.projectId}
    `;
    for (const idea of ideas) {
      const old = parse(idea.payload);
      const ended = record(old["ending"]);
      const headline = text(old["headline"])?.replace(/^CLOSED · /, "");
      const title = text(old["name"]) ?? idea.id;
      const decided = idea.endedHow === null ? undefined : HOW[idea.endedHow];
      const how = decided ?? "set_aside";
      const at = text(ended["at"]) ?? idea.updatedAt;
      const reopen = text(ended["reopenWhen"]);
      const sessions = worked.get(idea.id) ?? [];
      yield* sql`
        INSERT OR IGNORE INTO tide_research_ideas (project_id, idea_id, ended, payload_json)
        VALUES (${board.projectId}, ${idea.id}, 1, ${encodeJson({
          title,
          area: "Other",
          question: text(old["about"]) ?? title,
          notes: [text(old["detail"]), text(ended["leftBehind"])]
            .filter((note) => note !== undefined)
            .map((note) => ({ at, by: "agent", text: note })),
          ending: {
            how,
            reason: text(ended["reason"]) ?? headline ?? "It was left open on the older board.",
            ...(reopen === undefined ? {} : { reopen }),
            at,
          },
          ...(decided === undefined ? { carried: true } : {}),
          createdAt: idea.createdAt,
          state: STATE[how] ?? "dead",
          stateAt: at,
          ...(headline === undefined ? {} : { line: headline }),
          sessions: sessions.length,
          minutes: sessions.reduce((sum, session) => sum + session.minutes, 0),
          models: new Set(sessions.map((session) => session.model)).size,
        })})
      `;
      for (const { threadId, startedAt, endedAt, model, minutes, title: thread } of sessions) {
        yield* sql`
          INSERT OR IGNORE INTO tide_research_sessions (
            project_id, session_id, idea_id, thread_id, started_at, ended_at, payload_json
          )
          VALUES (
            ${board.projectId}, ${`linked:${idea.id}:${threadId}`}, ${idea.id}, ${threadId},
            ${startedAt}, ${endedAt},
            ${encodeJson({ kind: "linked", title: thread, threadId, model, minutes })}
          )
        `;
      }
    }
  }
});
