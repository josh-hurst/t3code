import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Semantic search embeddings, which fork builds first created as `thread_search_embeddings` in
// upstream's ledger at id 109. Renamed so the fork owns only `tide_*` tables.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const legacy = yield* sql`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'thread_search_embeddings'
  `;
  if (legacy.length > 0) {
    yield* sql`DROP INDEX IF EXISTS thread_search_embeddings_model_idx`;
    yield* sql`ALTER TABLE thread_search_embeddings RENAME TO tide_thread_search_embeddings`;
  } else {
    // Derived and rebuildable; keyed by stable chunk keys (message ids, not rowids, which VACUUM renumbers).
    yield* sql`
      CREATE TABLE IF NOT EXISTS tide_thread_search_embeddings (
        thread_id TEXT NOT NULL,
        chunk_key TEXT NOT NULL,
        chunk_kind TEXT NOT NULL,
        message_id TEXT,
        message_created_at TEXT,
        content_hash TEXT NOT NULL,
        model_id TEXT NOT NULL,
        snippet TEXT NOT NULL,
        embedding BLOB NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (thread_id, chunk_key)
      )
    `;
  }
  yield* sql`
    CREATE INDEX IF NOT EXISTS tide_thread_search_embeddings_model_idx
      ON tide_thread_search_embeddings(model_id)
  `;
});
