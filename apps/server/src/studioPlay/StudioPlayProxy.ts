import { AuthOrchestrationOperateScope, STUDIO_PLAY_ROUTE_PREFIX } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { authenticateMediaRequest } from "../auth/http.ts";
import * as DeviceHubProxy from "../device/DeviceHubProxy.ts";
import * as StudioPlay from "./StudioPlay.ts";

// Viewers send touches into the playtest, so watching takes operate scope.
// The helper's token stays here: the client's own ticket is consumed and the upstream URL is ours.
const handler = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (!DeviceHubProxy.isWebSocketUpgrade(request)) {
    return HttpServerResponse.text("Upgrade Required", { status: 426 });
  }
  const session = yield* authenticateMediaRequest(AuthOrchestrationOperateScope);
  const studioPlay = yield* StudioPlay.StudioPlay;
  const upstream = yield* studioPlay.viewerUpstream;
  if (upstream === undefined) {
    return HttpServerResponse.text("Studio Play is not live", { status: 503 });
  }
  const invalidated = yield* DeviceHubProxy.awaitSessionInvalidation(session.sessionId);
  return yield* Effect.raceFirst(
    DeviceHubProxy.proxyWebSocket(request, upstream),
    invalidated.pipe(Effect.as(HttpServerResponse.empty())),
  );
});

export const layer = HttpRouter.add("GET", `${STUDIO_PLAY_ROUTE_PREFIX}/ws`, handler);
