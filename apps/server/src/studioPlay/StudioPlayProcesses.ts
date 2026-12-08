import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

export class StudioPlayProcessError extends Schema.TaggedError<StudioPlayProcessError>()(
  "StudioPlayProcessError",
  {
    program: Schema.Literals(["rbx-studio", "helper"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return this.program === "helper"
      ? "Could not run the Studio stream helper."
      : "Could not run rbx-studio.";
  }
}

export interface RbxStudioResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface StudioStreamHelper {
  readonly pid: number;
  /** The helper's stdout, one JSON event per line; ends when the helper exits. */
  readonly lines: Stream.Stream<string>;
  readonly closeStdin: Effect.Effect<void>;
  readonly terminate: Effect.Effect<void>;
  readonly exited: Effect.Effect<void>;
}

/** The processes Studio Play runs: `rbx-studio` commands and the stream helper. */
export class StudioPlayProcesses extends Context.Service<
  StudioPlayProcesses,
  {
    readonly rbxStudio: (input: {
      readonly args: ReadonlyArray<string>;
      readonly cwd: string;
      readonly env: Readonly<Record<string, string>>;
      readonly onStderrLine?: ((line: string) => Effect.Effect<void>) | undefined;
    }) => Effect.Effect<RbxStudioResult, StudioPlayProcessError>;
    /** The helper lives until the scope closes, which kills it if it is still running. */
    readonly spawnHelper: (input: {
      readonly path: string;
      readonly args: ReadonlyArray<string>;
    }) => Effect.Effect<StudioStreamHelper, StudioPlayProcessError, Scope.Scope>;
  }
>()("t3/studioPlay/StudioPlayProcesses") {}

const collectText = (stream: Stream.Stream<Uint8Array, PlatformError.PlatformError>) =>
  stream.pipe(
    Stream.decodeText(),
    Stream.runFold(
      () => "",
      (text, chunk) => text + chunk,
    ),
  );

const make = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  const rbxStudio: StudioPlayProcesses["Service"]["rbxStudio"] = Effect.fn(
    "StudioPlayProcesses.rbxStudio",
  )(
    function* (input) {
      const child = yield* spawner.spawn(
        ChildProcess.make("rbx-studio", [...input.args], {
          cwd: input.cwd,
          env: input.env,
          extendEnv: true,
          shell: false,
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
          forceKillAfter: Duration.seconds(2),
        }),
      );
      const onStderrLine = input.onStderrLine;
      const [stdout, stderr] = yield* Effect.all(
        [
          collectText(child.stdout),
          child.stderr.pipe(
            Stream.decodeText(),
            Stream.splitLines,
            Stream.tap((line) => (onStderrLine ? onStderrLine(line) : Effect.void)),
            Stream.runFold(
              () => "",
              (text, line) => `${text}${line}\n`,
            ),
          ),
        ],
        { concurrency: "unbounded" },
      );
      const code = yield* child.exitCode;
      return { code: Number(code), stdout, stderr };
    },
    Effect.scoped,
    Effect.mapError((cause) => new StudioPlayProcessError({ program: "rbx-studio", cause })),
  );

  const spawnHelper: StudioPlayProcesses["Service"]["spawnHelper"] = Effect.fn(
    "StudioPlayProcesses.spawnHelper",
  )(
    function* (input) {
      // The helper exits when its stdin ends, so it never outlives this server.
      const stdinClosed = yield* Deferred.make<void>();
      const child = yield* spawner.spawn(
        ChildProcess.make(input.path, [...input.args], {
          shell: false,
          stdin: { stream: Stream.fromEffectDrain(Deferred.await(stdinClosed)), endOnDone: true },
          stdout: "pipe",
          stderr: "pipe",
          forceKillAfter: Duration.seconds(2),
        }),
      );
      yield* child.stderr.pipe(
        Stream.decodeText(),
        Stream.splitLines,
        Stream.runForEach((line) =>
          Effect.logDebug("Studio stream helper", { pid: Number(child.pid), line }),
        ),
        Effect.ignore,
        Effect.forkScoped,
      );
      return {
        pid: Number(child.pid),
        lines: child.stdout.pipe(
          Stream.decodeText(),
          Stream.splitLines,
          Stream.catchCause(() => Stream.empty),
        ),
        closeStdin: Deferred.succeed(stdinClosed, undefined).pipe(Effect.asVoid),
        terminate: child.kill({ killSignal: "SIGTERM" }).pipe(Effect.ignore),
        exited: child.exitCode.pipe(Effect.ignore),
      } satisfies StudioStreamHelper;
    },
    Effect.mapError((cause) => new StudioPlayProcessError({ program: "helper", cause })),
  );

  return StudioPlayProcesses.of({ rbxStudio, spawnHelper });
});

export const layer = Layer.effect(StudioPlayProcesses, make);
