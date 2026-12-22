import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS tide_research_news (
      project_id TEXT NOT NULL,
      news_id TEXT NOT NULL,
      at TEXT NOT NULL,
      heat INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      PRIMARY KEY (project_id, news_id)
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS tide_research_news_by_time ON tide_research_news (project_id, at)
  `;
  // What sessions said here for a board on another machine, until that machine asks.
  yield* sql`
    CREATE TABLE IF NOT EXISTS tide_research_updates (
      update_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS tide_research_updates_by_thread
    ON tide_research_updates (thread_id, at)
  `;
});
