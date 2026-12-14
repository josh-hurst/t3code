import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS tide_discovery_updates (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT NOT NULL,
      bucket TEXT NOT NULL,
      payload_json TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS tide_discovery_updates_recent
    ON tide_discovery_updates (project_id, bucket, sequence DESC)
  `;
  yield* sql`
    CREATE INDEX IF NOT EXISTS tide_discovery_choices_by_idea
    ON tide_discovery_items (project_id, json_extract(payload_json, '$.ideaId'), created_at)
    WHERE kind = 'decided' AND json_valid(payload_json)
      AND json_type(payload_json, '$.answers') IS NULL
  `;
  // Boards that predate the history start with the one thing their records still date: how each
  // idea ended in the last week, oldest first, so the newest gets the highest sequence.
  yield* sql`
    INSERT INTO tide_discovery_updates (project_id, bucket, payload_json)
    WITH recent AS (
      SELECT project_id, idea_id, ended_how, payload_json,
        ROW_NUMBER() OVER (
          PARTITION BY project_id, ended_how = 'won'
          ORDER BY json_extract(payload_json, '$.ending.at') DESC, idea_id
        ) AS recency
      FROM tide_discovery_ideas
      WHERE ended_how IS NOT NULL
        AND json_valid(payload_json)
        AND json_extract(payload_json, '$.name') IS NOT NULL
        AND json_extract(payload_json, '$.ending.reason') IS NOT NULL
        AND json_extract(payload_json, '$.ending.at') > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-7 days')
    )
    SELECT project_id, CASE WHEN ended_how = 'won' THEN 'wins' ELSE 'turns' END,
      json_object(
        'kind', CASE WHEN ended_how = 'won' THEN 'win' ELSE 'ended' END,
        'ideaId', idea_id,
        'name', substr(json_extract(payload_json, '$.name'), 1, 48),
        'at', json_extract(payload_json, '$.ending.at'),
        'after', substr(json_extract(payload_json, '$.ending.reason'), 1, 200),
        'how', ended_how
      )
    FROM recent
    WHERE recency <= CASE WHEN ended_how = 'won' THEN 8 ELSE 24 END
    ORDER BY json_extract(payload_json, '$.ending.at')
  `;
});
