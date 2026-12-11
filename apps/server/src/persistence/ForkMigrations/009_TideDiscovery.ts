import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A project's Discovery board: its ideas, what the owner is asked or owed, and which threads
// worked on each idea, counted so an idea's effort is the server's record and not an agent's claim.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS tide_discovery_boards (
      project_id TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL,
      brief_json TEXT,
      lead_thread_id TEXT,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS tide_discovery_ideas (
      project_id TEXT NOT NULL,
      idea_id TEXT NOT NULL,
      ended_how TEXT,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (project_id, idea_id)
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS tide_discovery_ideas_ended_idx
    ON tide_discovery_ideas (project_id, ended_how, updated_at)
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS tide_discovery_items (
      project_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      closed_at TEXT,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (project_id, item_id)
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS tide_discovery_idea_threads (
      project_id TEXT NOT NULL,
      idea_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      model TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      checks INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (project_id, idea_id, thread_id)
    )
  `;
});
