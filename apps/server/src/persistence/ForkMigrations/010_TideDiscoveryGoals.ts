import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// A board held one goal and one lead thread, which only fits a project about one thing. Goals get
// their own rows, threads join one, and what a board already had becomes its first goal.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS tide_discovery_goals (
      project_id TEXT NOT NULL,
      goal_id TEXT NOT NULL,
      name TEXT NOT NULL,
      brief_json TEXT NOT NULL,
      lead_thread_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (project_id, goal_id)
    )
  `;
  yield* sql`
    CREATE TABLE IF NOT EXISTS tide_discovery_goal_threads (
      project_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      goal_id TEXT NOT NULL,
      PRIMARY KEY (project_id, thread_id)
    )
  `;
  yield* sql`
    INSERT OR IGNORE INTO tide_discovery_goals (
      project_id, goal_id, name, brief_json, lead_thread_id, created_at, updated_at
    )
    SELECT project_id, 'main', 'Main', brief_json, lead_thread_id, updated_at, updated_at
    FROM tide_discovery_boards WHERE brief_json IS NOT NULL
  `;
  yield* sql`
    INSERT OR IGNORE INTO tide_discovery_goal_threads (project_id, thread_id, goal_id)
    SELECT project_id, lead_thread_id, 'main'
    FROM tide_discovery_boards WHERE brief_json IS NOT NULL AND lead_thread_id IS NOT NULL
  `;
  yield* sql`
    UPDATE tide_discovery_ideas SET payload_json = json_set(payload_json, '$.goalId', 'main')
    WHERE json_extract(payload_json, '$.goalId') IS NULL AND project_id IN (
      SELECT project_id FROM tide_discovery_goals WHERE goal_id = 'main'
    )
  `;
});
