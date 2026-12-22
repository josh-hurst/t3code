// Tells the board's main chat about the moments that matter as they happen, in the researcher's
// own words. It is a notice and not a message, so it costs no model turn.
import { CommandId, type DiscoveryNews, type ThreadId } from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";

export class DiscoveryNotices extends Context.Service<
  DiscoveryNotices,
  {
    /** Shows a moment in a chat that has begun. Repeating one that is there changes nothing. */
    readonly announce: (threadId: ThreadId, news: DiscoveryNews) => Effect.Effect<void>;
  }
>()("t3/discovery/DiscoveryNotices") {}

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const eventSink = yield* EventSink.EventSinkV2;
  const ids = yield* IdAllocator.IdAllocatorV2;

  return DiscoveryNotices.of({
    announce: Effect.fn("DiscoveryNotices.announce")(
      function* (threadId, news) {
        const { runs } = yield* threads.getThreadRecords(threadId, ["runs"]);
        // A queued run is not on the timeline yet.
        const run = runs.findLast((candidate) => candidate.startedAt !== null);
        if (run === undefined) return;
        const now = yield* DateTime.now;
        const commandId = CommandId.make(`command:discovery:news:${threadId}:${news.id}`);
        yield* eventSink.write({
          events: [
            {
              id: yield* ids.allocate.event({ threadId, commandId }),
              type: "turn-item.updated",
              threadId,
              runId: run.id,
              occurredAt: now,
              payload: {
                id: ids.derive.runSignalTurnItem({ runId: run.id, signal: `discovery:${news.id}` }),
                threadId,
                runId: run.id,
                nodeId: null,
                providerThreadId: run.providerThreadId,
                providerTurnId: null,
                nativeItemRef: null,
                parentItemId: null,
                // EventSink allocates the real position.
                ordinal: 0,
                status: "completed",
                title: news.title,
                startedAt: now,
                completedAt: now,
                updatedAt: now,
                type: "system_notice",
                level: "info",
                message: `${news.title}: ${news.say}`,
                discovery: news,
              },
            },
          ],
        });
      },
      Effect.catchCause((cause) => Effect.logWarning("discovery.notice-failed", { cause })),
    ),
  });
});

export const layer = Layer.effect(DiscoveryNotices, make);
