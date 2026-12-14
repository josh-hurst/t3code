import type {
  OrchestrationV2ThreadProjection,
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
  ThreadId,
  RunId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

export type DiscoveryPacket = "blind" | "worker" | "verifier" | "director";

// Only the opening assignment sets the role. A later message, a renamed thread, or
// a disabled board must never give an independent experiment the earlier answers.
export function discoveryPacket(opening: string): DiscoveryPacket | undefined {
  const task = opening.trimStart().replace(/^Act as the [\w-]+ sub-agent for this task\.\s+/, "");
  const marker = /^\[T3 Discovery: (blind|worker|verifier|director)\](?:\s|$)/.exec(task)?.[1];
  if (marker === "blind" || marker === "worker" || marker === "verifier" || marker === "director")
    return marker;
  // Already dispatched frozen experiments predate the explicit packet header.
  if (/^Run a frozen test\. Card id: \S+/.test(task)) return "blind";
  if (/^Read trials\/[\w-]+\/TASK\.md in full and execute it as your only assignment\./.test(task))
    return "worker";
  return undefined;
}

export const packetOpening = (sql: SqlClient.SqlClient, threadId: ThreadId) =>
  sql<{ readonly opening: string | null; readonly at: string; readonly runId: RunId | null }>`
    SELECT created_at AS 'at', run_id AS runId, substr(json_extract(payload_json, '$.text'), 1, 384) AS opening
    FROM orchestration_v2_projection_messages
    WHERE thread_id = ${threadId} AND role = 'user'
    ORDER BY created_at, message_id LIMIT 1
  `.pipe(
    Effect.map(
      ([row]) =>
        row && { packet: discoveryPacket(row.opening ?? ""), at: row.at, runId: row.runId },
    ),
  );

export const threadPacket = (sql: SqlClient.SqlClient, threadId: ThreadId) =>
  packetOpening(sql, threadId).pipe(Effect.map((row) => row?.packet));

// Local delegation records a node for ownership even when no conversation was copied.
// Prove the original assignment against its receipt without loading the parent's history.
export const isFreshPacketDelegation = Effect.fn("Discovery.isFreshPacketDelegation")(function* (
  sql: SqlClient.SqlClient,
  projection: Pick<
    OrchestrationV2ThreadProjection,
    "thread" | "runs" | "attempts" | "providerThreads" | "providerTurns"
  >,
  message: OrchestrationV2ConversationMessage,
  run: OrchestrationV2Run,
) {
  const { thread, runs, attempts, providerThreads, providerTurns } = projection;
  const provider = providerThreads[0];
  const parent = thread.lineage.parentThreadId;
  if (
    thread.forkedFrom?.type !== "node" ||
    thread.lineage.relationshipToParent !== "subagent" ||
    parent === null ||
    thread.creationSource !== "mcp" ||
    message.creationSource !== "mcp" ||
    message.createdBy !== "agent" ||
    message.senderThreadId !== parent ||
    message.runId !== run.id ||
    message.role !== "user" ||
    run.ordinal !== 1 ||
    runs.length !== 1 ||
    attempts.length !== 1 ||
    attempts[0]?.reason !== "initial" ||
    providerTurns.length !== 0 ||
    providerThreads.length !== 1 ||
    provider?.nativeThreadRef !== null ||
    provider.nativeConversationHeadRef !== null
  )
    return false;
  const [row] = yield* sql<{ valid: number }>`
    SELECT EXISTS (
      SELECT 1 FROM orchestration_v2_projection_subagents AS task
      JOIN orchestration_v2_projection_context_transfers AS spawn
        ON spawn.source_thread_id = task.thread_id AND spawn.target_thread_id = task.child_thread_id
      WHERE task.subagent_id = ${thread.forkedFrom.nodeId}
        AND task.thread_id = ${parent} AND task.child_thread_id = ${thread.id}
        AND task.origin = 'app_owned' AND task.status = 'running'
        AND json_extract(task.payload_json, '$.prompt') = ${message.text}
        AND spawn.type = 'subagent_spawn' AND spawn.status = 'consumed'
        AND spawn.target_run_id = ${run.id} AND json_extract(spawn.payload_json, '$.resolution') IS NULL
        AND json_extract(spawn.payload_json, '$.sourcePoint.runId') = task.run_id
    ) AND NOT EXISTS (
      SELECT 1 FROM orchestration_v2_projection_messages
      WHERE thread_id = ${thread.id} AND message_id <> ${message.id}
    ) AND (
      SELECT count(*) FROM orchestration_v2_projection_context_transfers
      WHERE target_thread_id = ${thread.id}
    ) = 1 AS valid
  `;
  return row?.valid === 1;
});

export const packetNote = (packet: DiscoveryPacket) =>
  packet === "director"
    ? "[T3 Code: independent review. Use only the supplied evidence. Return recommendations directly to the owner in your final reply. No tools, operational work, or edits.]"
    : packet === "verifier"
      ? "[T3 Code: independent blind verification. Use only the frozen question, supplied inputs and your own fresh work. Never read prior conclusions, the board or project history. If exposed or uncertain, stop and reply BLIND: EXPOSED. Otherwise give exactly four lines. First BLIND: CLEAN. Second CHECK: SUPPORTED, CHECK: REFUTED or CHECK: INCONCLUSIVE for this specific test. Third OBSERVATION: followed by a precise result in at most 120 characters. Fourth SOURCE: followed by the path to your new evidence or a primary reference in at most 75 characters. A failed search is inconclusive. Do not decide the overall goal.]"
      : packet === "blind"
        ? "[T3 Code: blind measurement. Use only the frozen instructions, allowed inputs, and your own fresh output directory. Ignore project context. Do not seek earlier results, the board, or thread history. If exposed, stop. Begin your final reply with exactly one line BLIND: CLEAN if you stayed within the packet and never saw an earlier answer, or BLIND: EXPOSED if exposed or uncertain.]"
        : "[T3 Code: scoped research. Follow only the assignment and its declared files. Report the result in your assigned output. The coordinator records it on the board.]";

export function verificationResult(summary: string | null) {
  const match =
    /^BLIND: CLEAN\r?\nCHECK: (SUPPORTED|REFUTED|INCONCLUSIVE)\r?\nOBSERVATION: ([^\r\n]{1,120})\r?\nSOURCE: ([^\r\n]{1,75})$/.exec(
      summary?.trim() ?? "",
    );
  if (!match || !match[2]?.trim() || !match[3]?.trim()) return;
  return {
    outcome: match[1],
    finding: match[2].trim() + " (" + match[3].trim() + ")",
  };
}
