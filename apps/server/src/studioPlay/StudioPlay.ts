import {
  PortSchema,
  PositiveInt,
  StudioPlayBusyError,
  StudioPlayUnavailableError,
  type StudioPlayAvailability,
  type StudioPlayError,
  type StudioPlaySession,
  type StudioPlayStartInput,
  type StudioPlayState,
  type StudioPlayStatus,
  type StudioPlayUnavailableReason,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { CommandAvailability } from "@t3tools/shared/shell";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Cause from "effect/Cause";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { StudioPlayLuau } from "./luauSources.ts";
import * as StudioPlayProcesses from "./StudioPlayProcesses.ts";

const IDLE_STOP_AFTER = Duration.seconds(60);
const HELPER_READY_TIMEOUT = Duration.seconds(15);
const HELPER_EXIT_GRACE = Duration.seconds(3);
// A playtest's client DataModel connects to the bridge a few seconds after `rbx-studio play` returns.
const PLAY_ATTEMPTS = 3;
const PLAY_RETRY_SPACING = Duration.seconds(3);
const INJECT_ATTEMPTS = 30;
const INJECT_RETRY_SPACING = Duration.seconds(1);
// The payload's socket also drops when a new copy replaces it; only a missing client peer ends Play.
const PLAY_END_CHECK_DELAY = Duration.seconds(3);
// Plenty for another agent's quick `luau` call, short enough not to hang a stop on a long queue.
const STOP_MAX_WAIT_SECONDS = "60";
const DIAGNOSTICS_LIMIT = 500;
const DEFAULT_ROJO_PORT = 34872;

export class StudioPlayStepError extends Schema.TaggedError<StudioPlayStepError>()(
  "StudioPlayStepError",
  {
    step: Schema.Literals(["bridge", "simulator", "play", "helper", "inject"]),
    // rbx-studio's or the helper's last line: the user needs it to fix Studio or Mac setup.
    diagnostics: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    const summary = {
      bridge:
        "Roblox Studio is not connected to this repo. Open the place in Studio and run `rojo-agent serve` in the repo.",
      simulator: "Could not set up Studio's Device Simulator.",
      play: "Could not start Play in Studio.",
      helper: "The Studio stream helper did not start.",
      inject: "Could not connect the playtest to the stream.",
    }[this.step];
    return this.diagnostics ? `${summary} ${this.diagnostics}` : summary;
  }
}

export class StudioPlay extends Context.Service<
  StudioPlay,
  {
    readonly state: Stream.Stream<StudioPlayState>;
    readonly availability: (input: {
      readonly workspaceRoot: string | undefined;
    }) => Effect.Effect<StudioPlayAvailability>;
    /** Returns at once; the session reports `waiting`, `live` or `failed` through `state`. */
    readonly start: (
      input: StudioPlayStartInput & { readonly workspaceRoot: string | undefined },
    ) => Effect.Effect<StudioPlaySession, StudioPlayError>;
    readonly stop: Effect.Effect<void>;
    /** The helper's viewer socket, with its token, while a session is live. Never sent to clients. */
    readonly viewerUpstream: Effect.Effect<string | undefined>;
  }
>()("t3/studioPlay/StudioPlay") {}

const isStudioPlayStepError = Schema.is(StudioPlayStepError);

const HelperEvent = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({ event: Schema.Literal("ready"), port: Schema.Number }),
    Schema.Struct({ event: Schema.Literal("studio"), connected: Schema.Boolean }),
    Schema.Struct({ event: Schema.Literal("viewers"), count: Schema.Number }),
    Schema.Struct({ event: Schema.Literal("error"), message: Schema.String }),
  ]),
);
const decodeHelperEvent = Schema.decodeUnknownOption(HelperEvent);

const RojoProject = Schema.fromJsonString(
  Schema.Struct({ servePort: Schema.optional(PortSchema) }),
);
const decodeRojoProject = Schema.decodeUnknownEffect(RojoProject);
const encodeRojoProject = Schema.encodeSync(RojoProject);
const BridgeInfo = Schema.Struct({ bridge: PositiveInt, rootDir: Schema.String });
const BridgePeers = Schema.Struct({
  peers: Schema.Array(
    Schema.Struct({
      dm: Schema.String,
      placeId: Schema.optional(Schema.Union([Schema.Number, Schema.String])),
      placeName: Schema.optional(Schema.String),
    }),
  ),
});

const EvalOutput = Schema.fromJsonString(Schema.Struct({ returns: Schema.Array(Schema.Unknown) }));
const decodeEvalOutput = Schema.decodeUnknownOption(EvalOutput);

const PlanOutput = Schema.fromJsonString(
  Schema.Struct({
    ok: Schema.Boolean,
    results: Schema.Array(Schema.Struct({ error: Schema.optional(Schema.String) })),
  }),
);
const decodePlanOutput = Schema.decodeUnknownOption(PlanOutput);

const encodePlan = Schema.encodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      keep_play: Schema.Boolean,
      steps: Schema.Array(
        Schema.Union([
          Schema.Struct({
            op: Schema.Literal("luau_file"),
            path: Schema.String,
            dm: Schema.Literal("Edit"),
          }),
          Schema.Struct({ op: Schema.Literal("play") }),
        ]),
      ),
    }),
  ),
);

const lastLine = (text: string) => {
  const line = text
    .split("\n")
    .map((entry) => entry.trim())
    .findLast((entry) => entry.length > 0);
  return line === undefined ? undefined : line.slice(0, DIAGNOSTICS_LIMIT);
};

const isWaitingLine = (line: string) => /is busy:|waiting up to/i.test(line);

const make = Effect.gen(function* () {
  const processes = yield* StudioPlayProcesses.StudioPlayProcesses;
  const fileSystem = yield* FileSystem.FileSystem;
  const http = (yield* HttpClient.HttpClient).pipe(HttpClient.filterStatusOk, HttpClient.withScope);
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const architecture = yield* HostProcess.Architecture;
  const environment = yield* HostProcess.Environment;
  const commandAvailable = yield* CommandAvailability;
  const readLuau = yield* StudioPlayLuau;
  const random = yield* SecureRandom.SecureRandom;
  const layerScope = yield* Effect.scope;
  const fileContext = yield* Effect.context<FileSystem.FileSystem | Path.Path>();

  const exists = (file: string) => fileSystem.exists(file).pipe(Effect.orElseSucceed(() => false));

  const helperCandidates = (() => {
    const override = environment.T3CODE_STUDIO_STREAM_HELPER?.trim();
    if (override) return [override];
    // From src/studioPlay in a checkout, or from apps/server/dist in a built one.
    return ["../../../..", "../../.."].map((up) =>
      path.resolve(
        import.meta.dirname,
        up,
        "native/studio-stream/build",
        architecture,
        "t3-studio-stream",
      ),
    );
  })();

  const findHelper = Effect.gen(function* () {
    if (platform !== "darwin") return undefined;
    for (const candidate of helperCandidates) {
      if (yield* exists(candidate)) return candidate;
    }
    return undefined;
  });

  const stateRef = yield* SubscriptionRef.make<StudioPlayState>({
    helperAvailable: (yield* findHelper) !== undefined,
    session: null,
  });
  const lock = yield* Semaphore.make(1);
  const activeId = yield* Ref.make<string | null>(null);
  const activeFiber = yield* Ref.make<Fiber.Fiber<unknown, unknown> | null>(null);
  const upstream = yield* Ref.make<string | undefined>(undefined);

  const check = Effect.fn("StudioPlay.check")(function* (workspaceRoot: string | undefined) {
    const helperPath = yield* findHelper;
    yield* SubscriptionRef.update(stateRef, (state) =>
      state.helperAvailable === (helperPath !== undefined)
        ? state
        : { ...state, helperAvailable: helperPath !== undefined },
    );
    const reason: StudioPlayUnavailableReason | undefined =
      platform !== "darwin"
        ? "unsupported_platform"
        : workspaceRoot === undefined
          ? "project_not_found"
          : !(yield* exists(path.join(workspaceRoot, "default.project.json")))
            ? "not_roblox_repo"
            : !(yield* commandAvailable("rbx-studio").pipe(Effect.provide(fileContext)))
              ? "rbx_studio_missing"
              : helperPath === undefined
                ? "helper_missing"
                : undefined;
    return { reason, helperPath, workspaceRoot };
  });

  const availability: StudioPlay["Service"]["availability"] = Effect.fn("StudioPlay.availability")(
    function* ({ workspaceRoot }) {
      const { reason } = yield* check(workspaceRoot);
      return reason === undefined ? { available: true } : { available: false, reason };
    },
  );

  const updateSession = Effect.fn("StudioPlay.updateSession")(function* (
    id: string,
    update: (session: StudioPlaySession) => StudioPlaySession,
  ) {
    if ((yield* Ref.get(activeId)) !== id) return;
    yield* SubscriptionRef.update(stateRef, (state) =>
      state.session === null ? state : { ...state, session: update(state.session) },
    );
  });

  const setStatus = (id: string, status: StudioPlayStatus) =>
    updateSession(id, (session) =>
      session.status === status ? session : { ...session, status, detail: undefined },
    );

  const clear = Effect.fn("StudioPlay.clear")(function* (id: string) {
    if ((yield* Ref.get(activeId)) !== id) return;
    yield* Ref.set(activeId, null);
    yield* Ref.set(activeFiber, null);
    yield* Ref.set(upstream, undefined);
    yield* SubscriptionRef.update(stateRef, (state) => ({ ...state, session: null }));
  });

  const findBridge = Effect.fn("StudioPlay.findBridge")(
    function* (workspaceRoot: string) {
      const root = yield* fileSystem.realPath(workspaceRoot);
      const project = yield* fileSystem
        .readFileString(path.join(root, "default.project.json"))
        .pipe(Effect.flatMap(decodeRojoProject));
      const configured = project.servePort ?? DEFAULT_ROJO_PORT;
      // Studio may remember Rojo's default port even after a project sets its own servePort.
      for (const port of new Set([configured, DEFAULT_ROJO_PORT])) {
        const base = `http://127.0.0.1:${port}/api/agent`;
        const readPeers = Effect.gen(function* () {
          const info = yield* http
            .get(`${base}/info`)
            .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(BridgeInfo)));
          if (
            !path.isAbsolute(info.rootDir) ||
            (yield* fileSystem.realPath(info.rootDir)) !== root
          ) {
            return undefined;
          }
          const { peers } = yield* http
            .get(`${base}/peers`)
            .pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(BridgePeers)));
          return peers;
        }).pipe(
          Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
          Effect.scoped,
          Effect.timeout("2 seconds"),
          Effect.orElseSucceed(() => undefined),
        );
        const editPeer = (yield* readPeers)?.find((peer) => peer.dm === "edit");
        if (!editPeer) continue;

        // run and stop take --studio but read their bridge port only from the working directory.
        // Keep their Play checks and cleanup on the same bridge without editing the game.
        let cwd = workspaceRoot;
        if (port !== configured) {
          cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-studio-play-" });
          yield* fileSystem.writeFileString(
            path.join(cwd, "default.project.json"),
            encodeRojoProject({ servePort: port }),
          );
        }
        return { port, cwd, editPeer, readPeers };
      }
      return yield* new StudioPlayStepError({ step: "bridge" });
    },
    Effect.catchTags({
      PlatformError: (cause) => Effect.fail(new StudioPlayStepError({ step: "bridge", cause })),
      SchemaError: (cause) => Effect.fail(new StudioPlayStepError({ step: "bridge", cause })),
    }),
  );

  const runSession = Effect.fn("StudioPlay.runSession")(function* (input: {
    readonly id: string;
    readonly workspaceRoot: string;
    readonly helperPath: string;
    readonly screen: StudioPlayStartInput["screen"];
  }) {
    const { port: bridgePort, cwd, editPeer, readPeers } = yield* findBridge(input.workspaceRoot);
    const placeId =
      editPeer.placeId === undefined || String(editPeer.placeId) === "0"
        ? undefined
        : String(editPeer.placeId);
    const placeName = editPeer.placeName?.trim() || undefined;
    // rbx-studio's own --studio matcher: an exact placeId, else a name substring.
    const studioArgs = placeId ? ["--studio", placeId] : placeName ? ["--studio", placeName] : [];

    // Every rbx-studio call of one session counts as one lease holder, so its `stop` may end the
    // Play its `play` started although each runs in a new process.
    const rbxEnv = { RBX_STUDIO_SESSION: `t3code-studio-play-${input.id}` };
    const rbx = (
      args: ReadonlyArray<string>,
      options?: {
        readonly onStderrLine?: (line: string) => Effect.Effect<void>;
        readonly env?: Readonly<Record<string, string>>;
      },
    ) =>
      processes.rbxStudio({
        args,
        cwd,
        env: { ...rbxEnv, ...options?.env },
        onStderrLine: options?.onStderrLine,
      });

    const evalLuau = Effect.fn("StudioPlay.evalLuau")(
      function* (dm: "edit" | "client", source: string, step: "simulator" | "inject") {
        // A file, not --code: the payload carries the helper token, which argv would show to `ps`.
        const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-studio-play-" });
        const file = path.join(directory, "script.luau");
        yield* fileSystem.writeFileString(file, source, { mode: 0o600 });
        const result = yield* rbx([
          "eval",
          "--port",
          String(bridgePort),
          ...studioArgs,
          "--dm",
          dm,
          "--vm",
          "plugin",
          "--json",
          "--no-logs",
          "--file",
          file,
        ]);
        const output = decodeEvalOutput(result.stdout.trim());
        if (result.code !== 0 || Option.isNone(output)) {
          return yield* new StudioPlayStepError({
            step,
            diagnostics: lastLine(result.stderr) ?? lastLine(result.stdout),
          });
        }
        return output.value.returns[0];
      },
      Effect.scoped,
      (effect, _dm, _source, step) =>
        effect.pipe(
          Effect.catchTags({
            StudioPlayProcessError: (cause) =>
              Effect.fail(new StudioPlayStepError({ step, cause })),
            PlatformError: (cause) => Effect.fail(new StudioPlayStepError({ step, cause })),
          }),
        ),
    );

    const aspect =
      Math.max(input.screen.width, input.screen.height) /
      Math.min(input.screen.width, input.screen.height);
    const startSource = yield* readLuau("simulator-start").pipe(
      Effect.provide(fileContext),
      Effect.mapError((cause) => new StudioPlayStepError({ step: "simulator", cause })),
    );
    const restoreSource = yield* readLuau("simulator-restore").pipe(
      Effect.provide(fileContext),
      Effect.mapError((cause) => new StudioPlayStepError({ step: "simulator", cause })),
    );
    const payloadSource = yield* readLuau("payload").pipe(
      Effect.provide(fileContext),
      Effect.mapError((cause) => new StudioPlayStepError({ step: "inject", cause })),
    );

    // The helper starts first: it refuses a locked Mac or missing Screen Recording permission, and
    // those must surface before Studio is touched.
    const token = Buffer.from(yield* random.randomBytes(32)).toString("hex");
    const helper = yield* processes
      .spawnHelper({
        path: input.helperPath,
        args: [
          "--token",
          token,
          "--port",
          "0",
          ...(placeName ? ["--window-title", placeName] : []),
          "--activate",
        ],
      })
      .pipe(Effect.mapError((cause) => new StudioPlayStepError({ step: "helper", cause })));
    const stopHelper = yield* Effect.cached(
      helper.closeStdin.pipe(
        Effect.andThen(helper.exited.pipe(Effect.timeoutOption(HELPER_EXIT_GRACE))),
        Effect.flatMap((exited) =>
          Option.isSome(exited)
            ? Effect.void
            : helper.terminate.pipe(
                Effect.andThen(helper.exited.pipe(Effect.timeoutOption(HELPER_EXIT_GRACE))),
              ),
        ),
        Effect.asVoid,
      ),
    );
    yield* Effect.addFinalizer(() => stopHelper);

    const ready = yield* Deferred.make<number>();
    const lastHelperError = yield* Ref.make<string | undefined>(undefined);
    const viewers = yield* Ref.make(0);
    const autoStop = yield* Deferred.make<"no viewer" | "play ended">();
    // Each event restarts its check, and a check an event has since superseded does nothing.
    // The check forks immediately so its timer starts before the next event is read.
    const makeCheck = Effect.fnUntraced(function* (
      delay: Duration.Input,
      condition: Effect.Effect<boolean>,
      reason: "no viewer" | "play ended",
    ) {
      const generation = yield* Ref.make(0);
      const cancel = Ref.update(generation, (n) => n + 1);
      const restart = Effect.gen(function* () {
        const mine = yield* Ref.updateAndGet(generation, (n) => n + 1);
        yield* Effect.sleep(delay).pipe(
          Effect.andThen(Ref.get(generation)),
          Effect.flatMap((current) => (current === mine ? condition : Effect.succeed(false))),
          Effect.flatMap((met) => (met ? Deferred.succeed(autoStop, reason) : Effect.void)),
          Effect.forkScoped({ startImmediately: true }),
        );
      });
      return { cancel, restart };
    });
    const clientPeerGone = readPeers.pipe(
      Effect.map(
        (peers) =>
          peers !== undefined &&
          !peers.some(
            (peer) =>
              peer.dm === "client" && (placeId === undefined || String(peer.placeId) === placeId),
          ),
      ),
    );
    const idleCheck = yield* makeCheck(
      IDLE_STOP_AFTER,
      Ref.get(viewers).pipe(Effect.map((count) => count === 0)),
      "no viewer",
    );
    // The payload also drops when it reconnects, so Play has ended only once its client is gone.
    const playEndCheck = yield* makeCheck(PLAY_END_CHECK_DELAY, clientPeerGone, "play ended");

    const events = yield* helper.lines.pipe(
      Stream.runForEach((line) =>
        Option.match(decodeHelperEvent(line), {
          onNone: () => Effect.void,
          onSome: (event) => {
            switch (event.event) {
              case "ready":
                return Deferred.succeed(ready, event.port).pipe(Effect.asVoid);
              case "viewers":
                return Ref.set(viewers, event.count).pipe(
                  Effect.andThen(event.count > 0 ? idleCheck.cancel : idleCheck.restart),
                );
              case "studio":
                return event.connected ? playEndCheck.cancel : playEndCheck.restart;
              case "error":
                return Ref.set(lastHelperError, event.message.slice(0, DIAGNOSTICS_LIMIT)).pipe(
                  Effect.andThen(
                    Effect.logWarning("Studio stream helper error", { message: event.message }),
                  ),
                );
            }
          },
        }),
      ),
      Effect.forkScoped,
    );

    const helperFailed = Effect.gen(function* () {
      return yield* new StudioPlayStepError({
        step: "helper",
        diagnostics: yield* Ref.get(lastHelperError),
      });
    });
    // Its stdout ending, rather than its exit, marks a failed start, so its last error is read.
    const port = yield* Effect.raceFirst(
      Deferred.await(ready),
      Fiber.join(events).pipe(Effect.andThen(helperFailed)),
    ).pipe(Effect.timeoutOrElse({ duration: HELPER_READY_TIMEOUT, orElse: () => helperFailed }));

    const playRequested = yield* Ref.make(false);
    yield* Effect.addFinalizer(() =>
      Ref.get(playRequested).pipe(
        Effect.flatMap((requested) =>
          requested
            ? rbx(["stop", ...studioArgs], { env: { RBX_STUDIO_MAX_WAIT: STOP_MAX_WAIT_SECONDS } })
            : Effect.undefined,
        ),
        Effect.tap((result) =>
          result === undefined || result.code === 0
            ? Effect.void
            : Effect.logWarning("Studio Play could not stop Play", {
                code: result.code,
                output: lastLine(result.stderr) ?? lastLine(result.stdout),
              }),
        ),
        Effect.catchCause((cause) =>
          Effect.logWarning("Studio Play could not stop Play", { cause }),
        ),
      ),
    );
    // The restore undoes only what the start script recorded, so it is safe whether or not that
    // script ran. It runs before Play stops, while this session still holds Studio.
    const restoreSimulator = evalLuau("edit", restoreSource, "simulator").pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Studio Play could not restore the Device Simulator", { cause }),
      ),
    );
    yield* Effect.addFinalizer(() => restoreSimulator);
    // Viewers go first, so they never see the restore resize the game.
    yield* Effect.addFinalizer(() => stopHelper);

    // One plan, so both steps run inside this session's turn at Studio: the simulator is set before
    // Play starts (a game decides at boot whether it is on a phone), and never under another agent.
    const startPlay = Effect.gen(function* () {
      const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-studio-play-" });
      const script = path.join(directory, "simulator-start.luau");
      const plan = path.join(directory, "plan.json");
      yield* fileSystem.writeFileString(
        script,
        startSource.replaceAll("__T3_ASPECT__", aspect.toFixed(4)),
      );
      yield* fileSystem.writeFileString(
        plan,
        encodePlan({
          keep_play: true,
          steps: [{ op: "luau_file", path: script, dm: "Edit" }, { op: "play" }],
        }),
      );
      const result = yield* rbx(["run", "--plan", plan, ...studioArgs], {
        onStderrLine: (line) =>
          isWaitingLine(line) ? setStatus(input.id, "waiting") : Effect.void,
      });
      const output = Option.getOrUndefined(decodePlanOutput(result.stdout.trim()));
      if (result.code === 0 && output?.ok === true) return undefined;
      return (
        output?.results.findLast((entry) => entry.error !== undefined)?.error ??
        lastLine(result.stderr) ??
        lastLine(result.stdout) ??
        ""
      ).slice(0, DIAGNOSTICS_LIMIT);
    }).pipe(
      Effect.scoped,
      Effect.catchTags({
        StudioPlayProcessError: (cause) =>
          Effect.fail(new StudioPlayStepError({ step: "play", cause })),
        PlatformError: (cause) => Effect.fail(new StudioPlayStepError({ step: "play", cause })),
      }),
    );
    yield* Ref.set(playRequested, true);
    let failure = yield* startPlay;
    for (let attempt = 1; failure !== undefined; attempt++) {
      yield* restoreSimulator;
      // Another agent's Play can still be shutting down when its turn ends, which reads as a Play
      // nobody leased. One the user started stays refused after the retries.
      if (attempt >= PLAY_ATTEMPTS || !failure.includes("play_unleased")) {
        // A refused or timed-out plan started nothing, and Play now running is someone else's.
        yield* Ref.set(playRequested, false);
        return yield* new StudioPlayStepError({ step: "play", diagnostics: failure || undefined });
      }
      yield* Effect.sleep(PLAY_RETRY_SPACING);
      failure = yield* startPlay;
    }
    yield* setStatus(input.id, "starting");

    yield* evalLuau(
      "client",
      // The placeholder sits inside a string literal, and the URL needs no escaping.
      payloadSource.replaceAll(
        "__T3_STUDIO_PLAY_URL__",
        `ws://127.0.0.1:${port}/studio?token=${token}`,
      ),
      "inject",
    ).pipe(
      Effect.retry({ times: INJECT_ATTEMPTS, schedule: Schedule.spaced(INJECT_RETRY_SPACING) }),
    );

    yield* Ref.set(upstream, `ws://127.0.0.1:${port}/viewer?token=${token}`);
    yield* setStatus(input.id, "live");
    yield* idleCheck.restart;

    const reason = yield* Effect.raceFirst(
      Deferred.await(autoStop),
      helper.exited.pipe(Effect.as("helper exited" as const)),
    );
    yield* Effect.logInfo("Studio Play stopping", { reason });
    yield* Ref.set(upstream, undefined);
    yield* setStatus(input.id, "stopping");
  });

  const stopActive = Effect.gen(function* () {
    const id = yield* Ref.get(activeId);
    if (id === null) return;
    yield* updateSession(id, (session) =>
      session.status === "failed" ? session : { ...session, status: "stopping", detail: undefined },
    );
    yield* Ref.set(upstream, undefined);
    const fiber = yield* Ref.get(activeFiber);
    if (fiber !== null) yield* Fiber.interrupt(fiber);
    yield* clear(id);
  });

  const start: StudioPlay["Service"]["start"] = Effect.fn("StudioPlay.start")(function* (input) {
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const existing = (yield* SubscriptionRef.get(stateRef)).session;
        if (existing !== null) {
          if (existing.status === "stopping" || existing.status === "failed") {
            const fiber = yield* Ref.get(activeFiber);
            if (fiber !== null) yield* Fiber.await(fiber);
            yield* stopActive;
          } else if (existing.projectId === input.projectId) {
            return existing;
          } else {
            return yield* new StudioPlayBusyError({ projectId: existing.projectId });
          }
        }
        const { reason, helperPath, workspaceRoot } = yield* check(input.workspaceRoot);
        if (reason !== undefined || helperPath === undefined || workspaceRoot === undefined) {
          return yield* new StudioPlayUnavailableError({ reason: reason ?? "helper_missing" });
        }
        const id = yield* random.uuidV4({ format: "string" });
        const session: StudioPlaySession = {
          projectId: input.projectId,
          threadId: input.threadId,
          status: "starting",
          startedAt: DateTime.formatIso(yield* DateTime.now),
        };
        yield* Ref.set(activeId, id);
        yield* SubscriptionRef.update(stateRef, (state) => ({ ...state, session }));
        const fiber = yield* runSession({
          id,
          workspaceRoot,
          helperPath,
          screen: input.screen,
        }).pipe(
          Effect.onError(() => setStatus(id, "stopping")),
          Effect.scoped,
          Effect.onExit((exit) =>
            Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)
              ? Effect.gen(function* () {
                  const error = Cause.squash(exit.cause);
                  yield* Effect.logWarning("Studio Play failed", { cause: exit.cause });
                  yield* Ref.set(upstream, undefined);
                  yield* updateSession(id, (current) => ({
                    ...current,
                    status: "failed",
                    detail: isStudioPlayStepError(error)
                      ? error.message
                      : "Studio Play stopped unexpectedly.",
                  }));
                  yield* Ref.set(activeFiber, null);
                })
              : clear(id),
          ),
          Effect.forkIn(layerScope),
        );
        // The session may already have ended and cleared itself.
        if ((yield* Ref.get(activeId)) === id) yield* Ref.set(activeFiber, fiber);
        return session;
      }),
    );
  });

  yield* Effect.addFinalizer(() => stopActive);

  return StudioPlay.of({
    state: SubscriptionRef.changes(stateRef),
    availability,
    start,
    stop: lock.withPermits(1)(stopActive).pipe(Effect.withSpan("StudioPlay.stop")),
    viewerUpstream: Ref.get(upstream),
  });
});

export const layer = Layer.effect(StudioPlay, make);
