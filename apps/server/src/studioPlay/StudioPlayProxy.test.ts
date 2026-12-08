import { expect, it } from "@effect/vitest";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeWS from "@effect/platform-node/NodeWS";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
  type AuthEnvironmentScope,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter, HttpServer } from "effect/http";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import * as StudioPlay from "./StudioPlay.ts";
import * as StudioPlayProxy from "./StudioPlayProxy.ts";

const services = (options: {
  readonly scopes?: ReadonlyArray<AuthEnvironmentScope>;
  readonly authError?: EnvironmentAuth.ServerAuthCredentialError;
  readonly upstream?: string;
  readonly invalidated?: Effect.Effect<void>;
}) =>
  Layer.mergeAll(
    Layer.mock(EnvironmentAuth.EnvironmentAuth)({
      authenticateWebSocketUpgrade: () =>
        options.authError
          ? Effect.fail(options.authError)
          : Effect.succeed({
              sessionId: AuthSessionId.make("test"),
              subject: "test",
              method: "bearer-access-token",
              scopes: options.scopes ?? [AuthOrchestrationOperateScope],
            }),
    }),
    Layer.mock(StudioPlay.StudioPlay)({ viewerUpstream: Effect.succeed(options.upstream) }),
    Layer.mock(SessionStore.SessionStore, {
      cookieName: "test",
      legacyCookieName: undefined,
      awaitInvalidation: () => options.invalidated ?? Effect.never,
    }),
  );

const respond = (
  options: Parameters<typeof services>[0],
  headers: Record<string, string> = { upgrade: "websocket" },
) =>
  Effect.gen(function* () {
    const { handler, dispose } = HttpRouter.toWebHandler(
      StudioPlayProxy.layer.pipe(Layer.provideMerge(services(options))),
      {
        disableLogger: true,
      },
    );
    yield* Effect.addFinalizer(() => Effect.promise(dispose));
    return yield* Effect.promise(() =>
      handler(new Request("http://t3.test/api/studio-play/ws?wsTicket=secret", { headers })),
    );
  });

it.effect.each([
  ["an operate session while Play is not live", {}, 503],
  [
    "a read-only session",
    { scopes: [AuthOrchestrationReadScope], upstream: "ws://127.0.0.1:1/viewer?token=t" },
    403,
  ],
  [
    "a missing credential",
    { authError: new EnvironmentAuth.ServerAuthMissingCredentialError({}) },
    401,
  ],
] as const)("answers %s with %s", ([_name, options, status]) =>
  Effect.gen(function* () {
    const response = yield* respond(options);
    expect(response.status).toBe(status);
  }),
);

it.effect("requires a WebSocket upgrade", () =>
  Effect.gen(function* () {
    const response = yield* respond({ upstream: "ws://127.0.0.1:1/viewer?token=t" }, {});
    expect(response.status).toBe(426);
  }),
);

it.effect(
  "pipes frames to the helper's viewer socket with its token, not the client's ticket",
  () =>
    Effect.gen(function* () {
      const helper = yield* Effect.acquireRelease(
        Effect.sync(() => new NodeWS.WebSocketServer({ port: 0 })),
        (server) =>
          Effect.promise(
            () =>
              new Promise<void>((resolve) => {
                for (const client of server.clients) client.terminate();
                server.close(() => resolve());
              }),
          ),
      );
      if (!helper.address())
        yield* Effect.promise(
          () => new Promise<void>((resolve) => helper.once("listening", resolve)),
        );
      const address = helper.address();
      if (typeof address !== "object" || !address) throw new Error("Missing helper port");
      const upstreamUrls: Array<string | undefined> = [];
      const upstreamClosed = Promise.withResolvers<void>();
      helper.on("connection", (socket, request) => {
        upstreamUrls.push(request.url);
        socket.once("close", upstreamClosed.resolve);
        socket.send(Uint8Array.of(1, 2));
        socket.on("message", (data, binary) => socket.send(data, { binary }));
      });

      const invalidated = yield* Deferred.make<void>();
      const server = yield* Layer.build(
        HttpRouter.serve(StudioPlayProxy.layer, { disableListenLog: true }).pipe(
          Layer.provideMerge(NodeHttpServer.layerTest),
          Layer.provide(
            services({
              upstream: `ws://127.0.0.1:${address.port}/viewer?token=helper-token`,
              invalidated: Deferred.await(invalidated),
            }),
          ),
        ),
      );
      const origin = HttpServer.formatAddress(
        Context.get(server, HttpServer.HttpServer).address,
      ).replace(/^http/, "ws");
      const client = yield* Effect.acquireRelease(
        Effect.sync(() => new WebSocket(`${origin}/api/studio-play/ws?wsTicket=client-ticket`)),
        (socket) => Effect.sync(() => socket.close()),
      );
      client.binaryType = "arraybuffer";
      const frames: number[][] = [];
      const received = Promise.withResolvers<void>();
      client.addEventListener("error", () => received.reject(new Error("Proxy failed")));
      client.addEventListener("message", ({ data }) => {
        frames.push(Array.from(new Uint8Array(data as ArrayBuffer)));
        if (frames.length === 1) client.send(Uint8Array.of(3));
        else received.resolve();
      });
      yield* Effect.promise(() => received.promise);
      expect(frames).toEqual([[1, 2], [3]]);
      expect(upstreamUrls).toEqual(["/viewer?token=helper-token"]);

      const closed = new Promise<void>((resolve) =>
        client.addEventListener("close", () => resolve(), { once: true }),
      );
      yield* Deferred.succeed(invalidated, undefined);
      yield* Effect.promise(() => Promise.all([closed, upstreamClosed.promise]));
    }),
);
