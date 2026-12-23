import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // News shown in the lead chat that its agent explains the next time the owner looks there.
  yield* sql`
    CREATE TABLE IF NOT EXISTS tide_research_unexplained (
      project_id TEXT NOT NULL,
      news_id TEXT NOT NULL,
      PRIMARY KEY (project_id, news_id)
    )
  `;
});
