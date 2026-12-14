import { expect, it } from "@effect/vitest";
import {
  ProjectId,
  ThreadId,
  type StudioPlayState,
  type StudioPlayUnavailableReason,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { CommandAvailability } from "@t3tools/shared/shell";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { StudioPlayLuau } from "./luauSources.ts";
import * as StudioPlay from "./StudioPlay.ts";
import * as StudioPlayProcesses from "./StudioPlayProcesses.ts";

const ROOT = "/games/slap";
const HELPER = "/helpers/t3-studio-stream";
const PROJECT = ProjectId.make("project-1");
const THREAD = ThreadId.make("thread-1");
const EDIT_PEER = { dm: "edit", placeId: 126748773661371, placeName: "realparity" };
const CLIENT_PEER = { dm: "client", placeId: 126748773661371, placeName: "realparity @ 12:23" };
const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
const PLAN = "run --studio 126748773661371";
const STOP = "stop --studio 126748773661371";
const planned = ok(JSON.stringify({ ok: true, results: [{ op: "luau_file" }, { op: "play" }] }));
const refusedPlan = (error: string) => ({
  code: 1,
  stdout: JSON.stringify({ ok: false, failed_at: 1, results: [{ op: "luau_file" }, { error }] }),
  stderr: "",
});

interface Options {
  readonly platform?: NodeJS.Platform;
  readonly files?: ReadonlyArray<string>;
  readonly rbxStudioOnPath?: boolean;
  readonly servePort?: number;
  readonly bridge?: (port: number) => { rootDir: string; connected: boolean };
  readonly play?: (
    onStderrLine: (line: string) => Effect.Effect<void>,
  ) => Effect.Effect<StudioPlayProcesses.RbxStudioResult>;
  readonly onHelperSpawn?: (helper: FakeHelper) => Effect.Effect<void>;
}

interface FakeHelper {
  readonly args: ReadonlyArray<string>;
  readonly lines: Queue.Queue<string, Cause.Done>;
  readonly exited: Deferred.Deferred<void>;
}

// Like the real helper, its stdout ends when it exits.
const exitHelper = (helper: FakeHelper) =>
  Queue.end(helper.lines).pipe(
    Effect.andThen(Deferred.succeed(helper.exited, undefined)),
    Effect.asVoid,
  );

const build = Effect.fn("StudioPlayTest.build")(function* (options: Options = {}) {
  // What the session did, in order: bridge queries, rbx-studio commands and helper lifecycle.
  const log: Array<string> = [];
  const envs: Array<Readonly<Record<string, string>>> = [];
  const scripts = new Map<string, string>();
  const peers = yield* Ref.make([EDIT_PEER, CLIENT_PEER]);
  const ports: number[] = [];
  const project = JSON.stringify({ servePort: options.servePort });
  const http = HttpClient.make((request, url) =>
    Effect.gen(function* () {
      const port = Number(url.port);
      const bridge = options.bridge?.(port) ?? { rootDir: ROOT, connected: true };
      if (url.pathname === "/api/agent/info") {
        return HttpClientResponse.fromWeb(
          request,
          Response.json({ bridge: 1, rootDir: bridge.rootDir }),
        );
      }
      expect(url.pathname).toBe("/api/agent/peers");
      log.push("peers");
      ports.push(port);
      return HttpClientResponse.fromWeb(
        request,
        Response.json({ peers: bridge.connected ? yield* Ref.get(peers) : [] }),
      );
    }),
  );
  const helpers = yield* Queue.unbounded<FakeHelper>();
  let tempDirs = 0;

  const processes = StudioPlayProcesses.StudioPlayProcesses.of({
    rbxStudio: ({ args, cwd, env, onStderrLine }) =>
      Effect.gen(function* () {
        envs.push(env);
        const [command] = args;
        expect(args[args.indexOf("--studio") + 1]).toBe(String(EDIT_PEER.placeId));
        if (command === "eval") {
          ports.push(Number(args[args.indexOf("--port") + 1]));
          const script = scripts.get(args[args.indexOf("--file") + 1]!) ?? "";
          const kind = script.split("\n")[0]!.replace("-- ", "");
          log.push(`eval ${args[args.indexOf("--dm") + 1]} ${kind}`);
          return ok(JSON.stringify({ logs: [], returns: [JSON.stringify({ started: true })] }));
        }
        const config = cwd === ROOT ? project : scripts.get(`${cwd}/default.project.json`)!;
        ports.push(JSON.parse(config).servePort ?? 34872);
        if (command === "run") {
          // The plan sets the simulator, then starts Play and leaves it running.
          const plan = JSON.parse(scripts.get(args[args.indexOf("--plan") + 1]!) ?? "{}");
          expect(plan).toMatchObject({
            keep_play: true,
            steps: [{ op: "luau_file", dm: "Edit" }, { op: "play" }],
          });
          expect(scripts.get(plan.steps[0].path)).toContain("local ASPECT = 2.1641");
          log.push(["run", ...args.slice(args.indexOf("--studio"))].join(" "));
          return options.play ? yield* options.play(onStderrLine ?? (() => Effect.void)) : planned;
        }
        log.push(args.join(" "));
        return ok();
      }),
    spawnHelper: ({ path, args }) =>
      Effect.gen(function* () {
        expect(path).toBe(HELPER);
        log.push("helper spawn");
        const helper: FakeHelper = {
          args,
          lines: yield* Queue.unbounded<string, Cause.Done>(),
          exited: yield* Deferred.make<void>(),
        };
        yield* Queue.offer(helpers, helper);
        yield* options.onHelperSpawn
          ? options.onHelperSpawn(helper)
          : Queue.offer(helper.lines, JSON.stringify({ event: "ready", port: 4321 }));
        const exit = exitHelper(helper);
        return {
          pid: 42,
          lines: Stream.fromQueue(helper.lines),
          closeStdin: Effect.sync(() => log.push("helper stdin closed")).pipe(Effect.andThen(exit)),
          terminate: exit,
          exited: Deferred.await(helper.exited),
        };
      }),
  });

  const files = new Set(options.files ?? [`${ROOT}/default.project.json`, HELPER]);
  const fileSystem = FileSystem.makeNoop({
    exists: (file) => Effect.succeed(files.has(file)),
    realPath: (file) => Effect.succeed(file),
    readFileString: () => Effect.succeed(project),
    makeTempDirectoryScoped: () => Effect.sync(() => `/tmp/studio-play-${++tempDirs}`),
    writeFileString: (file, data) => Effect.sync(() => void scripts.set(file, data)),
  });

  const context = yield* Layer.build(
    StudioPlay.layer.pipe(
      Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
      Layer.provide(Layer.succeed(StudioPlayProcesses.StudioPlayProcesses, processes)),
      Layer.provide(Layer.succeed(FileSystem.FileSystem, fileSystem)),
      Layer.provide(Path.layer),
      Layer.provide(SecureRandom.layerWebCrypto),
      Layer.provide(Layer.succeed(HostProcess.Platform, options.platform ?? "darwin")),
      Layer.provide(Layer.succeed(HostProcess.Architecture, "arm64")),
      Layer.provide(
        Layer.succeed(HostProcess.Environment, { T3CODE_STUDIO_STREAM_HELPER: HELPER }),
      ),
      Layer.provide(
        Layer.succeed(CommandAvailability, (command) =>
          Effect.succeed(command === "rbx-studio" && options.rbxStudioOnPath !== false),
        ),
      ),
      Layer.provide(
        Layer.succeed(StudioPlayLuau, (name) =>
          Effect.succeed(
            {
              "simulator-start": "-- start\nlocal ASPECT = __T3_ASPECT__",
              "simulator-restore": "-- restore",
              payload: '-- payload\nlocal URL = "__T3_STUDIO_PLAY_URL__"',
            }[name],
          ),
        ),
      ),
    ),
  );
  const service = Context.get(context, StudioPlay.StudioPlay);
  const nextState = (predicate: (state: StudioPlayState) => boolean) =>
    service.state.pipe(Stream.filter(predicate), Stream.runHead, Effect.map(Option.getOrThrow));
  const status = (value: string | null) =>
    nextState((state) => (state.session?.status ?? null) === value);
  const start = service.start({
    projectId: PROJECT,
    threadId: THREAD,
    screen: { width: 390, height: 844 },
    workspaceRoot: ROOT,
  });
  return { service, log, envs, scripts, peers, ports, helpers, nextState, status, start };
});

it.effect("starts in order, goes live, and unwinds in reverse on stop", () =>
  Effect.gen(function* () {
    const t = yield* build({ servePort: 34892 });
    const session = yield* t.start;
    expect(session).toMatchObject({ projectId: PROJECT, threadId: THREAD, status: "starting" });
    yield* t.status("live");

    expect(t.log).toEqual(["peers", "helper spawn", PLAN, "eval client payload"]);
    const scripts = [...t.scripts.values()];
    const helper = yield* Queue.take(t.helpers);
    const token = helper.args[helper.args.indexOf("--token") + 1]!;
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(helper.args).toEqual([
      "--token",
      token,
      "--port",
      "0",
      "--window-title",
      "realparity",
      "--activate",
    ]);
    expect(scripts[2]).toContain(`local URL = "ws://127.0.0.1:4321/studio?token=${token}"`);
    expect(yield* t.service.viewerUpstream).toBe(`ws://127.0.0.1:4321/viewer?token=${token}`);

    // Starting again for the same project is the same session; another project must wait.
    expect(yield* t.start).toMatchObject({ status: "live", startedAt: session.startedAt });
    const busy = yield* t.service
      .start({
        projectId: ProjectId.make("project-2"),
        threadId: THREAD,
        screen: { width: 390, height: 844 },
        workspaceRoot: ROOT,
      })
      .pipe(Effect.flip);
    expect(busy._tag).toBe("StudioPlayBusyError");

    yield* t.service.stop;
    // Viewers go first, and the simulator is restored while this session still holds Studio.
    expect(t.log.slice(4)).toEqual(["helper stdin closed", "eval edit restore", STOP]);
    expect(new Set(t.ports)).toEqual(new Set([34892]));
    // One lease holder across processes, so `stop` may end the Play `play` started.
    const sessions = new Set(t.envs.map((env) => env.RBX_STUDIO_SESSION));
    expect(sessions.size).toBe(1);
    expect([...sessions][0]).toMatch(/^t3code-studio-play-/);
    expect(t.envs.at(-1)?.RBX_STUDIO_MAX_WAIT).toBe("60");
    expect((yield* t.nextState(() => true)).session).toBeNull();
    expect(yield* t.service.viewerUpstream).toBeUndefined();
  }),
);

it.effect("reports waiting while another agent holds Studio, and stopping then unwinds", () =>
  Effect.gen(function* () {
    const queued = yield* Deferred.make<void>();
    const t = yield* build({
      play: (onStderrLine) =>
        onStderrLine(
          "Studio 'x' is busy: another agent (rbx-studio:1, play) holds it. Waiting up to 900s for it to free up.",
        ).pipe(Effect.andThen(Deferred.succeed(queued, undefined)), Effect.andThen(Effect.never)),
    });
    yield* t.start;
    yield* t.status("waiting");
    yield* Deferred.await(queued);
    yield* t.service.stop;
    // The plan may have got as far as Play when the wait was cut short, so both are undone.
    expect(t.log).toEqual([
      "peers",
      "helper spawn",
      PLAN,
      "helper stdin closed",
      "eval edit restore",
      STOP,
    ]);
    expect((yield* t.nextState(() => true)).session).toBeNull();
  }),
);

it.effect("returns from waiting to starting and goes live once Play starts", () =>
  Effect.gen(function* () {
    const turn = yield* Deferred.make<void>();
    const t = yield* build({
      play: (onStderrLine) =>
        onStderrLine(
          "Studio is in Play left running by another agent (x); waiting up to 900s",
        ).pipe(Effect.andThen(Deferred.await(turn)), Effect.as(planned)),
    });
    yield* t.start;
    yield* t.status("waiting");
    yield* Deferred.succeed(turn, undefined);
    yield* t.status("live");
    yield* t.service.stop;
  }),
);

it.effect(
  "leaves Studio alone when the helper refuses to start, and keeps the failure visible",
  () =>
    Effect.gen(function* () {
      const t = yield* build({
        onHelperSpawn: (helper) =>
          Queue.offer(
            helper.lines,
            JSON.stringify({ event: "error", message: "The Mac is locked." }),
          ).pipe(Effect.andThen(exitHelper(helper))),
      });
      yield* t.start;
      const failed = yield* t.status("failed");
      expect(failed.session?.detail).toBe(
        "The Studio stream helper did not start. The Mac is locked.",
      );
      expect(t.log).toEqual(["peers", "helper spawn", "helper stdin closed"]);
      expect(yield* t.service.viewerUpstream).toBeUndefined();

      // A failed session clears on stop, or on the next start.
      yield* t.service.stop;
      expect((yield* t.nextState(() => true)).session).toBeNull();
    }),
);

it.effect("leaves a Play it did not start alone when play stays refused", () =>
  Effect.gen(function* () {
    const refused = yield* Queue.unbounded<void>();
    const t = yield* build({
      play: () =>
        Queue.offer(refused, undefined).pipe(
          Effect.as(
            refusedPlan("play_unleased: Studio is in Play and this command did not start it"),
          ),
        ),
    });
    yield* t.start;
    for (const _retry of [1, 2]) {
      yield* Queue.take(refused);
      yield* TestClock.adjust("3 seconds");
    }
    const failed = yield* t.status("failed");
    expect(failed.session?.detail).toBe(
      "Could not start Play in Studio. play_unleased: Studio is in Play and this command did not start it",
    );
    // The simulator is put back after every refused attempt, and Play is never stopped.
    expect(t.log).toEqual([
      "peers",
      "helper spawn",
      PLAN,
      "eval edit restore",
      PLAN,
      "eval edit restore",
      PLAN,
      "eval edit restore",
      "helper stdin closed",
      "eval edit restore",
    ]);
  }),
);

it.effect("retries a Play refused while another agent's Play is still shutting down", () =>
  Effect.gen(function* () {
    const refused = yield* Queue.unbounded<void>();
    let calls = 0;
    const t = yield* build({
      play: () =>
        ++calls === 1
          ? Queue.offer(refused, undefined).pipe(
              Effect.as(refusedPlan("play_unleased: still stopping")),
            )
          : Effect.succeed(planned),
    });
    yield* t.start;
    yield* Queue.take(refused);
    yield* TestClock.adjust("3 seconds");
    yield* t.status("live");
    yield* t.service.stop;
  }),
);

it.effect("fails without touching Studio when no Studio serves the repo", () =>
  Effect.gen(function* () {
    const t = yield* build();
    yield* Ref.set(t.peers, []);
    yield* t.start;
    const failed = yield* t.status("failed");
    expect(failed.session?.detail).toContain("Roblox Studio is not connected to this repo.");
    expect(t.log).toEqual(["peers"]);
  }),
);

it.effect("leaves a connected Studio in a different project alone", () =>
  Effect.gen(function* () {
    const t = yield* build({
      servePort: 34892,
      bridge: (port) => ({
        rootDir: port === 34892 ? ROOT : "/games/other",
        connected: port === 34872,
      }),
    });
    yield* t.start;
    const state = yield* t.status("failed");
    expect(state.session?.detail).toContain("Roblox Studio is not connected to this repo.");
    expect(t.log).toEqual(["peers"]);
  }),
);

it.effect.each([
  [
    "no viewer for 60 seconds",
    (t: Effect.Success<ReturnType<typeof build>>) =>
      Effect.gen(function* () {
        const helper = yield* Queue.take(t.helpers);
        yield* Queue.offer(helper.lines, JSON.stringify({ event: "viewers", count: 1 }));
        yield* TestClock.adjust("2 minutes");
        expect((yield* t.nextState(() => true)).session?.status).toBe("live");
        yield* Queue.offer(helper.lines, JSON.stringify({ event: "viewers", count: 0 }));
        yield* TestClock.adjust("60 seconds");
      }),
  ],
  [
    "the helper exits",
    (t: Effect.Success<ReturnType<typeof build>>) =>
      Queue.take(t.helpers).pipe(Effect.flatMap(exitHelper)),
  ],
  [
    "Play ends by itself",
    (t: Effect.Success<ReturnType<typeof build>>) =>
      Effect.gen(function* () {
        const helper = yield* Queue.take(t.helpers);
        yield* Queue.offer(helper.lines, JSON.stringify({ event: "studio", connected: true }));
        yield* Ref.set(t.peers, [EDIT_PEER]);
        yield* Queue.offer(helper.lines, JSON.stringify({ event: "studio", connected: false }));
        yield* TestClock.adjust("3 seconds");
      }),
  ],
] as const)("stops and restores when %s", ([_name, trigger]) =>
  Effect.gen(function* () {
    const t = yield* build();
    yield* t.start;
    yield* t.status("live");
    yield* trigger(t);
    yield* t.status(null);
    expect(t.log.slice(-2)).toEqual(["eval edit restore", STOP]);
  }),
);

it.effect("keeps Play on the connected fallback bridge through a payload reconnect and stop", () =>
  Effect.gen(function* () {
    const t = yield* build({
      servePort: 34892,
      bridge: (port) => ({ rootDir: ROOT, connected: port === 34872 }),
    });
    yield* t.start;
    yield* t.status("live");
    expect(t.ports[0]).toBe(34892);
    const helper = yield* Queue.take(t.helpers);
    yield* Queue.offer(helper.lines, JSON.stringify({ event: "viewers", count: 1 }));
    yield* Queue.offer(helper.lines, JSON.stringify({ event: "studio", connected: false }));
    yield* TestClock.adjust("3 seconds");
    expect((yield* t.nextState(() => true)).session?.status).toBe("live");
    expect(t.log.filter((entry) => entry.startsWith("stop"))).toEqual([]);
    yield* t.service.stop;
    expect(new Set(t.ports.slice(1))).toEqual(new Set([34872]));
    expect(t.log.slice(-2)).toEqual(["eval edit restore", STOP]);
  }),
);

const unavailable: ReadonlyArray<
  readonly [Options, string | undefined, StudioPlayUnavailableReason]
> = [
  [{ platform: "linux" }, ROOT, "unsupported_platform"],
  [{}, undefined, "project_not_found"],
  [{ files: [HELPER] }, ROOT, "not_roblox_repo"],
  [{ rbxStudioOnPath: false }, ROOT, "rbx_studio_missing"],
  [{ files: [`${ROOT}/default.project.json`] }, ROOT, "helper_missing"],
];

it.effect.each(unavailable)(
  "reports %o at %s as %s and refuses to start",
  ([options, workspaceRoot, reason]) =>
    Effect.gen(function* () {
      const t = yield* build(options);
      expect(yield* t.service.availability({ workspaceRoot })).toEqual({
        available: false,
        reason,
      });
      const error = yield* t.service
        .start({
          projectId: PROJECT,
          threadId: THREAD,
          screen: { width: 1, height: 1 },
          workspaceRoot,
        })
        .pipe(Effect.flip);
      expect(error).toMatchObject({ _tag: "StudioPlayUnavailableError", reason });
      expect(t.log).toEqual([]);
    }),
);

it.effect("is available for a Roblox repo with the tools installed", () =>
  Effect.gen(function* () {
    const t = yield* build();
    expect(yield* t.service.availability({ workspaceRoot: ROOT })).toEqual({ available: true });
    expect((yield* t.nextState(() => true)).helperAvailable).toBe(true);
  }),
);
