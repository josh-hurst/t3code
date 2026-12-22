import {
  OrchestrationV2GetTurnItemResult,
  OrchestrationV2ThreadHistoryPage,
  OrchestrationV2ThreadStreamItem,
  PEER_LINK_THREAD_HISTORY_ROUTE,
  PEER_LINK_THREAD_DIRECTORY_ROUTE,
  PeerLinkDirectoryRoots,
  type PeerLinkThreadDirectory,
  PEER_LINK_THREAD_ITEM_ROUTE,
  PEER_LINK_THREAD_STREAM_ROUTE,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as DiscoveryBoard from "../discovery/DiscoveryBoard.ts";
import { eventStreamResponse } from "../eventStreamResponse.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { subscribeOrchestrationV2Thread } from "../ws.ts";
import { linkedSnapshotHash } from "./linkedSnapshotHash.ts";

/** How soon an open stream ends after its link is revoked here. */
const ACCESS_RECHECK_INTERVAL = Duration.seconds(30);
const NO_STORE = { "cache-control": "no-store" };

// The owner's thread types hold DateTime values; the JSON codec writes them as strings.
const encodeStreamItem = Schema.encodeEffect(
  Schema.fromJsonString(Schema.toCodecJson(OrchestrationV2ThreadStreamItem)),
);
const encodeHistoryPage = Schema.encodeEffect(Schema.toCodecJson(OrchestrationV2ThreadHistoryPage));
const encodeItem = Schema.encodeEffect(Schema.toCodecJson(OrchestrationV2GetTurnItemResult));

const refusal = (status: number, error: string) =>
  HttpServerResponse.jsonUnsafe({ error }, { status, headers: NO_STORE });

/**
 * Admits a peer link's session, as `/mcp` does: no browser origin, the link's own bearer, and no
 * managed policy turning links off here. Every access level may read, as each reads through `/mcp`.
 */
const admitPeer = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (request.headers.origin !== undefined) return refusal(403, "origin_not_allowed");
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const settings = yield* ServerSettings.ServerSettingsService;
  // Verifying renews the link's session, as each `/mcp` call does.
  const verify = auth.authenticateMcpClient(request).pipe(Effect.option);
  const client = yield* verify;
  if (client._tag === "None") return refusal(401, "unauthorized");
  if (!client.value.peerLink) return refusal(403, "not_a_link_session");
  if (settings.managedPolicy?.limits?.linkedEnvironments === false) {
    return refusal(403, "linked_environments_off");
  }
  return {
    request,
    linkExpiresAt: client.value.linkExpiresAt,
    /** Completes once the link's session no longer admits it. */
    revoked: verify.pipe(
      Effect.repeat({
        schedule: Schedule.spaced(ACCESS_RECHECK_INTERVAL),
        until: (current) => current._tag === "None",
      }),
    ),
  };
});

const admitLink = Effect.gen(function* () {
  const peer = yield* admitPeer;
  if (HttpServerResponse.isHttpServerResponse(peer)) return peer;
  const params = new URLSearchParams(peer.request.url.split("?", 2)[1] ?? "");
  const threadId = params.get("thread");
  if (!threadId) return refusal(400, "invalid_request");
  const threads = yield* ThreadManagement.ThreadManagementService;
  const shell = yield* threads.getThreadShell(ThreadId.make(threadId)).pipe(Effect.option);
  if (shell._tag === "None") return refusal(500, "thread_read_failed");
  if (shell.value === null || shell.value.deletedAt !== null)
    return refusal(404, "thread_not_found");
  return { ...peer, threadId: shell.value.id, params };
});

const withLinkExpiry = (
  response: HttpServerResponse.HttpServerResponse,
  linkExpiresAt: DateTime.Utc | undefined,
) =>
  linkExpiresAt === undefined
    ? response
    : HttpServerResponse.setHeader(
        response,
        McpInvocationContext.LINK_EXPIRES_AT_HEADER,
        DateTime.formatIso(linkExpiresAt),
      );

// Read only identities, lineage and activity. Opening a transcript can itself
// acknowledge delivery of a worker's result.
const directoryRoute = HttpRouter.add(
  "POST",
  PEER_LINK_THREAD_DIRECTORY_ROUTE,
  Effect.gen(function* () {
    const peer = yield* admitPeer;
    if (HttpServerResponse.isHttpServerResponse(peer)) return peer;
    const ids = yield* peer.request.json.pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(PeerLinkDirectoryRoots)),
      Effect.option,
    );
    if (ids._tag === "None") return refusal(400, "invalid_request");
    const threads = yield* ThreadManagement.ThreadManagementService;
    const roster = yield* threads
      .listProjectThreads({ includeSubagents: true })
      .pipe(Effect.option);
    if (roster._tag === "None") return refusal(500, "thread_read_failed");
    const children = new Map<ThreadId, ThreadId[]>();
    for (const t of roster.value) {
      const p = t.lineage.parentThreadId;
      if (!p || t.lineage.relationshipToParent !== "subagent" || t.lineage.sideChat) continue;
      const list = children.get(p) ?? [];
      list.push(t.id);
      children.set(p, list);
    }
    const members = new Set(ids.value);
    for (const parent of members) for (const id of children.get(parent) ?? []) members.add(id);
    const snapshot = yield* threads
      .getShellSnapshot({ location: "active", threadIds: [...members] })
      .pipe(Effect.option);
    if (snapshot._tag === "None") return refusal(500, "thread_read_failed");
    const boards = yield* Effect.serviceOption(DiscoveryBoard.DiscoveryBoard);
    const said = yield* Option.match(boards, {
      onNone: () => Effect.undefined,
      onSome: (board) => board.updates(ids.value).pipe(Effect.orElseSucceed(() => undefined)),
    });
    const directory: PeerLinkThreadDirectory = snapshot.value.threads
      .filter((t) => members.has(t.id) && !t.lineage.sideChat)
      .map((t) => {
        const parent = t.lineage.parentThreadId;
        const status = t.activityRunStatus ?? t.status;
        const waiting =
          t.blockedOnThreadWait || backgroundWorkHoldsCompletion(t.pendingBackgroundTasks ?? []);
        const active = ["preparing", "queued", "starting", "running", "waiting"].includes(status);
        const doing = t.activityDescription ?? t.progress?.line;
        const news = said?.get(t.id);
        return {
          id: t.id,
          title: t.title,
          updatedAt: DateTime.formatIso(t.updatedAt),
          model: t.modelSelection.model,
          ...(parent &&
            t.lineage.relationshipToParent === "subagent" &&
            members.has(parent) && { parentId: parent }),
          status: waiting
            ? "idle"
            : active
              ? "running"
              : t.latestRunId || t.settledAt
                ? "finished"
                : "idle",
          pending: t.pendingRuntimeRequest != null,
          ...(doing && { doing }),
          ...(news && { news }),
        };
      });
    return withLinkExpiry(
      HttpServerResponse.jsonUnsafe(directory, { headers: NO_STORE }),
      peer.linkExpiresAt,
    );
  }),
);

// The owner's thread subscription with a bounded snapshot: the same items, in the same order.
const streamRoute = HttpRouter.add(
  "GET",
  PEER_LINK_THREAD_STREAM_ROUTE,
  Effect.gen(function* () {
    const admitted = yield* admitLink;
    if (HttpServerResponse.isHttpServerResponse(admitted)) return admitted;
    const ifSnapshotMatches = admitted.params.get("ifSnapshotMatches");
    const items = yield* subscribeOrchestrationV2Thread({
      threadId: admitted.threadId,
      acceptBoundedSnapshot: true,
      ...(admitted.params.get("compactTurnItems") === "1" ? { acceptCompactTurnItems: true } : {}),
      ...(admitted.params.get("dedupeBodies") === "1" ? { acceptDedupedBodies: true } : {}),
      ...(admitted.params.get("compactIds") === "1" ? { acceptCompactIds: true } : {}),
      ...(admitted.params.get("textDeltas") === "1" ? { acceptTextDeltas: true } : {}),
      ...(admitted.params.get("compactItemBodies") === "1"
        ? { acceptCompactItemBodies: true }
        : {}),
    }).pipe(Effect.option);
    if (items._tag === "None") return refusal(500, "thread_read_failed");
    return withLinkExpiry(
      eventStreamResponse(
        items.value.pipe(
          // A failed read closes the response; the linking environment reports it and reconnects.
          Stream.catchCause(() => Stream.empty),
          Stream.interruptWhen(admitted.revoked),
        ),
        (item) => {
          if (!ifSnapshotMatches || item.kind !== "snapshot") return encodeStreamItem(item);
          // Compare after the owner's normal projection, compaction and delta seeding.
          return encodeStreamItem(item).pipe(
            Effect.filterOrElse(
              (json) => linkedSnapshotHash(json) !== ifSnapshotMatches,
              () => encodeStreamItem({ kind: "synchronized" }),
            ),
          );
        },
      ),
      admitted.linkExpiresAt,
    );
  }),
);

const historyRoute = HttpRouter.add(
  "GET",
  PEER_LINK_THREAD_HISTORY_ROUTE,
  Effect.gen(function* () {
    const admitted = yield* admitLink;
    if (HttpServerResponse.isHttpServerResponse(admitted)) return admitted;
    const cursor = admitted.params.get("cursor");
    if (!cursor) return refusal(400, "invalid_request");
    const threads = yield* ThreadManagement.ThreadManagementService;
    const compactIds = admitted.params.get("compactIds") === "1";
    const body = yield* threads.getThreadHistoryPage(admitted.threadId, cursor).pipe(
      Effect.map((page) => (compactIds ? { ...page, idTable: true as const } : page)),
      Effect.flatMap(encodeHistoryPage),
      Effect.option,
    );
    if (body._tag === "None") return refusal(500, "thread_read_failed");
    return withLinkExpiry(
      HttpServerResponse.jsonUnsafe(body.value, { headers: NO_STORE }),
      admitted.linkExpiresAt,
    );
  }),
);

const itemRoute = HttpRouter.add(
  "GET",
  PEER_LINK_THREAD_ITEM_ROUTE,
  Effect.gen(function* () {
    const admitted = yield* admitLink;
    if (HttpServerResponse.isHttpServerResponse(admitted)) return admitted;
    const itemId = admitted.params.get("item");
    if (!itemId) return refusal(400, "invalid_request");
    const threads = yield* ThreadManagement.ThreadManagementService;
    const body = yield* threads
      .getTurnItem({ threadId: admitted.threadId, itemId: TurnItemId.make(itemId) })
      .pipe(Effect.flatMap(encodeItem), Effect.option);
    if (body._tag === "None") return refusal(500, "thread_read_failed");
    return withLinkExpiry(
      HttpServerResponse.jsonUnsafe(body.value, { headers: NO_STORE }),
      admitted.linkExpiresAt,
    );
  }),
);

/** What an environment serves of its threads to the environments linked to it. */
export const layer = Layer.mergeAll(streamRoute, historyRoute, itemRoute, directoryRoute);
