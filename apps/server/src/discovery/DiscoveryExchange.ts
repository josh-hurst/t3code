import * as Path from "effect/Path";
import {
  DiscoveryTransferResult,
  OrchestratorMcpFailure,
  DiscoveryTransfer,
  type OrchestrationV2LinkedSender,
  type ProjectId,
} from "@t3tools/contracts";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Collection from "./DiscoveryCollection.ts";

// Chosen by the host operator outside any workspace. A caller cannot specify a
// program, directory, arguments, or the name of a destination file.
const encodePacket = Schema.encodeEffect(Schema.fromJsonString(DiscoveryTransfer));
const decodeResult = Schema.decodeEffect(Schema.fromJsonString(DiscoveryTransferResult));
const registration = Schema.fromJsonString(
  Schema.Struct({
    projectId: Schema.String,
    environmentId: Schema.String,
    deputy: Schema.String,
    sessionId: Schema.String,
    executable: Schema.String,
    args: Schema.Array(Schema.String),
  }),
);

type Request = {
  readonly sender: OrchestrationV2LinkedSender;
  readonly sessionId: string;
  readonly projectId: ProjectId;
  readonly transfer: DiscoveryTransfer;
};

export class DiscoveryExchange extends Context.Service<
  DiscoveryExchange,
  Effect.Success<typeof Collection.make> & {
    readonly transfer: (
      input: Request,
    ) => Effect.Effect<DiscoveryTransferResult, OrchestratorMcpFailure>;
  }
>()("t3/discovery/DiscoveryExchange") {}

const make = Effect.gen(function* () {
  const collection = yield* Collection.make;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const locks = yield* KeyedLock.make<string>();
  const config = yield* Config.option(Config.String("T3CODE_DISCOVERY_EXCHANGE")).pipe(
    Effect.map(Option.flatMap(Schema.decodeUnknownOption(registration))),
    Effect.orElseSucceed(() => Option.none<typeof registration.Type>()),
  );
  const transfer: DiscoveryExchange["Service"]["transfer"] = Effect.fn(
    "DiscoveryExchange.transfer",
  )(function* (input) {
    const binding = Option.getOrUndefined(config);
    if (
      !binding ||
      input.transfer.operation === "collect" ||
      !path.isAbsolute(binding.executable) ||
      !input.sessionId ||
      input.sessionId !== binding.sessionId ||
      input.projectId !== binding.projectId ||
      binding.deputy !== input.sender.threadId ||
      input.sender.environmentId !== binding.environmentId
    ) {
      return yield* new OrchestratorMcpFailure({
        code: "capability_denied",
        message: "No Discovery transfer adapter is paired with this link, deputy and project.",
      });
    }
    return yield* locks.withLock(
      input.transfer.packet,
      Effect.scoped(
        Effect.gen(function* () {
          const chunk = new TextEncoder().encode(yield* encodePacket(input.transfer));
          const child = yield* spawner.spawn(
            ChildProcess.make(binding.executable, [...binding.args], {
              shell: false,
              stdin: { stream: Stream.make(chunk), endOnDone: true },
              stdout: "pipe",
              stderr: "ignore",
              forceKillAfter: Duration.seconds(2),
            }),
          );
          const body = yield* child.stdout.pipe(
            Stream.decodeText(),
            Stream.runFoldEffect(
              () => "",
              (text, part) =>
                text.length + part.length > 17000
                  ? Effect.fail("oversize")
                  : Effect.succeed(text + part),
            ),
          );
          if (Number(yield* child.exitCode) !== 0) return yield* Effect.fail("rejected");
          return yield* decodeResult(body);
        }),
      ).pipe(
        Effect.timeout(Duration.seconds(45)),
        Effect.tapError((cause) =>
          Effect.logWarning("discovery.exchange.transfer-failed", {
            reason: typeof cause === "string" ? cause : cause._tag,
          }),
        ),
        Effect.mapError(
          () =>
            new OrchestratorMcpFailure({
              code: "orchestration_error",
              message:
                "The registered Discovery adapter could not complete this packet. Check the host, its limits and the packet before retrying.",
            }),
        ),
      ),
    );
  });
  return DiscoveryExchange.of({ transfer, ...collection });
});
export const layer = Layer.effect(DiscoveryExchange, make);
