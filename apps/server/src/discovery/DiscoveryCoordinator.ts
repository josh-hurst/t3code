import {
  DiscoveryAssessment,
  DiscoveryEvidenceOutcome,
  DiscoveryIdeaId,
  DiscoveryMissions,
  DiscoveryTransfer,
  EnvironmentId,
  NodeId,
  OrchestratorMcpClientRequestId,
  OrchestratorMcpDelegateTaskInput,
  OrchestratorMcpFailure,
  OrchestratorMcpTarget,
  OrchestratorMcpThreadSendInput,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

export const Verification = Schema.Literals([
  "supported",
  "refuted",
  "inconclusive",
  "excluded",
  "stale",
]);

export const Batch = Schema.Struct({
  jobs: Schema.Array(
    Schema.Struct({
      clientRequestId: OrchestratorMcpClientRequestId,
      role: Schema.Literals(["blind", "worker", "verifier"]),
      ideaIds: Schema.optionalKey(Schema.Array(DiscoveryIdeaId).check(Schema.isMaxLength(32))),
      task: OrchestratorMcpDelegateTaskInput.fields.task,
      title: OrchestratorMcpDelegateTaskInput.fields.title,
      target: OrchestratorMcpTarget,
    }),
  ).check(Schema.isMaxLength(20)),
  completed: Schema.optionalKey(Schema.Array(NodeId).check(Schema.isMaxLength(20))),
});

export const Report = Schema.Struct({
  active: Schema.Record(Schema.String, Schema.Finite),
  paused: Schema.Boolean,
  accepted: Schema.Finite,
  corrections: Schema.Finite,
  synchronized: Schema.Finite,
  blocked: Schema.Record(Schema.String, Schema.String),
  decisions: Schema.Array(Schema.String),
  study: Schema.optionalKey(Schema.Json),
});

const message = Schema.fromJsonString(
  Schema.Union([
    Schema.TaggedStruct("dispatch", { input: Batch }),
    Schema.TaggedStruct("evidence", {
      input: Schema.Struct({
        ideaId: DiscoveryIdeaId,
        assessment: DiscoveryAssessment,
        evidenceOutcome: Schema.optionalKey(DiscoveryEvidenceOutcome),
      }),
    }),
    Schema.TaggedStruct("correct", {
      input: Schema.Struct({
        threadId: ThreadId,
        ideaIds: Schema.optionalKey(Schema.Array(DiscoveryIdeaId)),
        message: OrchestratorMcpThreadSendInput.fields.message,
        clientRequestId: OrchestratorMcpClientRequestId,
      }),
    }),
    Schema.TaggedStruct("exchange", {
      input: Schema.Struct({
        environmentId: EnvironmentId,
        projectId: ProjectId,
        transfer: DiscoveryTransfer,
      }),
    }),
    Schema.TaggedStruct("done", { report: Report }),
    Schema.TaggedStruct("held", { reason: Schema.String.check(Schema.isMaxLength(500)) }),
  ]),
);

const isFailure = Schema.is(OrchestratorMcpFailure);
const decodeMessage = Schema.decodeEffect(message);
const decodeMissions = Schema.decodeEffect(Schema.fromJsonString(DiscoveryMissions));
const encodeRead = Schema.encodeEffect(Schema.fromJsonString(Schema.Json));
const decodeReview = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      evidence: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(22000)),
    }),
  ),
);

type Action = Exclude<typeof message.Type, { readonly _tag: "done" | "held" }>;
type Event = {
  readonly projectId: ProjectId;
  readonly deputy: ThreadId;
  readonly completed: ReadonlyArray<NodeId>;
  readonly collectOnly: boolean;
  readonly availableIdeas?: ReadonlyArray<DiscoveryIdeaId>;
  readonly heldIdeas?: ReadonlyArray<DiscoveryIdeaId>;
};
export class DiscoveryCoordinator extends Context.Service<
  DiscoveryCoordinator,
  {
    readonly missions: (
      projectId: ProjectId,
      deputies: ReadonlyArray<ThreadId>,
    ) => Effect.Effect<DiscoveryMissions>;
    readonly review: (
      projectId: ProjectId,
      deputies: ReadonlyArray<ThreadId>,
    ) => Effect.Effect<string | undefined>;
    readonly run: <R>(
      event: Event,
      act: (action: Action) => Effect.Effect<unknown, OrchestratorMcpFailure, R>,
    ) => Effect.Effect<typeof Report.Type, OrchestratorMcpFailure, R>;
  }
>()("t3/discovery/DiscoveryCoordinator") {}

const registration = Schema.fromJsonString(
  Schema.Struct({
    projectId: ProjectId,
    deputy: ThreadId,
    executable: Schema.String,
    args: Schema.Array(Schema.String),
  }),
);

// The operator binds a trusted coordinator to a single deputy, outside the workspace.
// Its stdio protocol carries only approved operations. It never receives an MCP credential.
const make = Effect.gen(function* () {
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const locks = yield* KeyedLock.make<ThreadId>();
  const config = yield* Config.option(Config.String("T3CODE_DISCOVERY_COORDINATOR")).pipe(
    Effect.map(Option.flatMap(Schema.decodeUnknownOption(registration))),
    Effect.orElseSucceed(() => Option.none<typeof registration.Type>()),
  );
  const run: DiscoveryCoordinator["Service"]["run"] = (event, act) =>
    locks.withLock(
      event.deputy,
      Effect.scoped(
        Effect.gen(function* () {
          const binding = Option.getOrUndefined(config);
          if (
            !binding ||
            !path.isAbsolute(binding.executable) ||
            event.projectId !== binding.projectId ||
            event.deputy !== binding.deputy
          ) {
            return yield* new OrchestratorMcpFailure({
              code: "capability_denied",
              message: "No research coordinator is paired with this project and deputy.",
            });
          }
          const child = yield* spawner.spawn(
            ChildProcess.make(binding.executable, [...binding.args], {
              shell: false,
              stdin: { stream: "pipe", endOnDone: false },
              stdout: "pipe",
              stderr: "ignore",
              forceKillAfter: Duration.seconds(2),
            }),
          );
          const send = (value: unknown) =>
            Stream.run(Stream.encodeText(Stream.make(JSON.stringify(value) + "\n")), child.stdin);
          yield* send(event);
          let report: typeof Report.Type | undefined;
          yield* child.stdout.pipe(
            Stream.decodeText(),
            Stream.splitLines,
            Stream.runForEach((line) =>
              Effect.gen(function* () {
                if (report || line.length > 3000000)
                  return yield* Effect.fail("unexpected coordinator message");
                const next = yield* decodeMessage(line);
                if (next._tag === "done") {
                  report = next.report;
                  return;
                }
                if (next._tag === "held")
                  return yield* new OrchestratorMcpFailure({
                    code: "orchestration_error",
                    message: next.reason,
                  });
                const reply = yield* act(next).pipe(
                  Effect.match({
                    onSuccess: (structuredContent) => ({ structuredContent }),
                    onFailure: (error) => ({ error: error.message }),
                  }),
                );
                yield* send(reply);
              }),
            ),
          );
          if ((yield* child.exitCode) !== 0 || !report)
            return yield* Effect.fail("no coordinator receipt");
          return report;
        }),
      ).pipe(
        Effect.timeout(Duration.minutes(3)),
        Effect.mapError((error) =>
          isFailure(error)
            ? error
            : new OrchestratorMcpFailure({
                code: "orchestration_error",
                message:
                  "The coordinator stopped before confirming this event. Recover the reserved jobs before dispatching again.",
              }),
        ),
      ),
    );
  // A board write can trigger review in the middle of a dispatch. Read the
  // registered source separately, without the dispatch lock or an action channel.
  const readSnapshot = Effect.fn("DiscoveryCoordinator.readSnapshot")(function* (
    projectId: ProjectId,
    deputies: ReadonlyArray<ThreadId>,
    missionsOnly: boolean,
  ) {
    const binding = Option.getOrUndefined(config);
    if (
      !binding ||
      binding.projectId !== projectId ||
      !deputies.includes(binding.deputy) ||
      !path.isAbsolute(binding.executable)
    )
      return;
    return yield* Effect.scoped(
      Effect.gen(function* () {
        const request =
          (yield* encodeRead({
            projectId,
            deputy: binding.deputy,
            reviewOnly: true,
            missionsOnly,
            collectOnly: true,
            completed: [],
          })) + "\n";
        const child = yield* spawner.spawn(
          ChildProcess.make(binding.executable, [...binding.args], {
            shell: false,
            stdin: { stream: Stream.make(new TextEncoder().encode(request)), endOnDone: true },
            stdout: "pipe",
            stderr: "ignore",
            forceKillAfter: Duration.seconds(2),
          }),
        );
        const response = yield* child.stdout.pipe(
          Stream.decodeText(),
          Stream.runFoldEffect(
            () => "",
            (text, part) =>
              text.length + part.length > (missionsOnly ? 512000 : 65000)
                ? Effect.fail("oversize")
                : Effect.succeed(text + part),
          ),
        );
        if ((yield* child.exitCode) !== 0) return yield* Effect.fail("snapshot unavailable");
        return response;
      }),
    ).pipe(Effect.timeout(Duration.seconds(15)));
  });

  const review: DiscoveryCoordinator["Service"]["review"] = (projectId, deputies) =>
    readSnapshot(projectId, deputies, false).pipe(
      Effect.flatMap((response) =>
        response === undefined
          ? Effect.undefined
          : decodeReview(response).pipe(Effect.map(({ evidence }) => evidence)),
      ),
      Effect.orElseSucceed(
        () =>
          "The registered campaign summary was unavailable. Review only the board and flag that limit.",
      ),
    );
  const missions: DiscoveryCoordinator["Service"]["missions"] = (projectId, deputies) =>
    readSnapshot(projectId, deputies, true).pipe(
      Effect.flatMap((response) =>
        response === undefined
          ? Effect.succeed({ source: "unpaired" as const })
          : decodeMissions(response),
      ),
      Effect.orElseSucceed(() => ({ source: "unavailable" as const })),
    );
  return DiscoveryCoordinator.of({ run, review, missions });
});
export const layer = Layer.effect(DiscoveryCoordinator, make);
