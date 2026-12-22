import {
  type DiscoveryArchive,
  type DiscoveryArchiveInput,
  DiscoveryError,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

const PAGE_SIZE = 40;

interface Entry {
  readonly id: string;
  readonly title: string;
  readonly text: string | null;
  readonly threadId: ThreadId | null;
  readonly environmentId: EnvironmentId | null;
  readonly model: string | null;
  readonly at: string;
  readonly minutes: number | null;
}

// The old board mixed hundreds of unrelated experiments into one row. Keep their original
// wording searchable, separately from the short summaries that travel with every board update.
export const readArchive = Effect.fn("DiscoveryBoard.archive")(
  function* ({ projectId, ideaId, query, offset = 0 }: DiscoveryArchiveInput) {
    const sql = yield* SqlClient.SqlClient;
    const records = sql`
    SELECT 'way:' || i.idea_id || ':' || w.key AS id,
      json_extract(w.value,'$.name') AS title, json_extract(w.value,'$.note') AS text,
      NULL AS threadId, NULL AS environmentId, NULL AS model, i.updated_at AS at, NULL AS minutes
    FROM tide_discovery_ideas i, json_each(i.payload_json,'$.ways') w
    WHERE i.project_id = ${projectId} AND json_valid(i.payload_json)
      ${ideaId === undefined ? sql`` : sql`AND i.idea_id = ${ideaId}`}
    UNION ALL
    SELECT 'item:' || item_id,
      COALESCE(json_extract(payload_json,'$.question'), json_extract(payload_json,'$.text')),
      COALESCE(
        json_extract(payload_json,'$.options[' || json_extract(payload_json,'$.answer.option') || ']'),
        json_extract(payload_json,'$.answer.text'), json_extract(payload_json,'$.reason'),
        json_extract(payload_json,'$.detail'), json_extract(payload_json,'$.note')
      ), json_extract(payload_json,'$.threadId'), NULL, NULL, created_at, NULL
    FROM tide_discovery_items WHERE project_id = ${projectId} AND json_valid(payload_json)
      AND kind IN ('decision', 'decided', 'errand')
      ${ideaId === undefined ? sql`` : sql`AND json_extract(payload_json,'$.ideaId') = ${ideaId}`}
  `;
    const threads = sql`
    UNION ALL
    SELECT 'thread:' || t.thread_id, t.title,
      substr(json_extract(t.payload_json,'$.card.line'),1,800), t.thread_id, NULL,
      json_extract(t.payload_json,'$.modelSelection.model'), t.updated_at,
      (SELECT CAST(ROUND(SUM(MAX(0, julianday(r.completed_at) - julianday(r.requested_at))) * 1440) AS INTEGER)
       FROM orchestration_v2_projection_runs r WHERE r.thread_id = t.thread_id)
    FROM orchestration_v2_projection_threads t
    WHERE t.project_id = ${projectId} AND t.deleted_at IS NULL
    UNION ALL
    SELECT 'task:' || task.subagent_id,
      COALESCE(json_extract(task.payload_json,'$.title'), json_extract(task.payload_json,'$.remoteChild.title')),
      substr(json_extract(task.payload_json,'$.result'),1,800),
      json_extract(task.payload_json,'$.remoteChild.threadId'),
      json_extract(task.payload_json,'$.remoteChild.environmentId'),
      COALESCE(json_extract(task.payload_json,'$.executedModel'), json_extract(task.payload_json,'$.model')),
      task.updated_at, CAST(ROUND((julianday(task.completed_at) - julianday(task.started_at)) * 1440) AS INTEGER)
    FROM orchestration_v2_projection_subagents task
    JOIN orchestration_v2_projection_threads parent ON parent.thread_id = task.thread_id
    WHERE parent.project_id = ${projectId} AND parent.deleted_at IS NULL
      AND task.origin = 'app_owned' AND json_type(task.payload_json,'$.remoteChild') = 'object'
  `;
    const term = query?.trim() ?? "";
    const rows = yield* sql<Entry>`
    SELECT * FROM (${records} ${ideaId === undefined ? threads : sql``})
    WHERE title IS NOT NULL
      ${term === "" ? sql`` : sql`AND instr(lower(title || ' ' || coalesce(text,'') || ' ' || coalesce(model,'')), lower(${term})) > 0`}
    ORDER BY at DESC, id DESC LIMIT ${PAGE_SIZE + 1} OFFSET ${offset}
  `;
    return {
      entries: rows
        .slice(0, PAGE_SIZE)
        .map(({ id, title, at, text, threadId, environmentId, model, minutes }) => ({
          id,
          title,
          at,
          ...(text ? { text } : {}),
          ...(threadId ? { threadId } : {}),
          ...(environmentId ? { environmentId } : {}),
          ...(model ? { model } : {}),
          ...(minutes === null ? {} : { minutes: Math.max(0, minutes) }),
        })),
      ...(rows.length > PAGE_SIZE ? { nextOffset: offset + PAGE_SIZE } : {}),
    } satisfies DiscoveryArchive;
  },
  Effect.mapError((cause) => new DiscoveryError({ reason: "storage", cause })),
);
