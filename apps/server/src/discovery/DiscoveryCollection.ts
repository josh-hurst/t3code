import {
  EnvironmentId,
  NodeId,
  OrchestratorMcpFailure,
  ProjectId,
  RunId,
  ThreadId,
  type DiscoveryCollection,
  type DiscoveryTransfer,
  type DiscoveryTransferResult,
  type OrchestrationV2LinkedSender,
} from "@t3tools/contracts";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Config from "effect/Config";
import * as Digest from "effect/crypto/Digest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Base64 from "effect/encoding/Base64";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { ServerConfig } from "../config.ts";
import type { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";

const digest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
const legacy = Schema.Struct({
  kind: Schema.Literal("legacy"),
  packet: Schema.NonEmptyString,
  requestId: Schema.NonEmptyString,
  threadId: ThreadId,
  firstRunId: RunId,
  terminalRunId: RunId,
  continuationTaskId: Schema.optionalKey(NodeId),
  model: Schema.NonEmptyString,
  started: Schema.NonEmptyString,
  orderDigest: digest,
  inputDigest: digest,
  briefDigest: digest,
});
const order = Schema.Union([
  legacy,
  Schema.Struct({
    kind: Schema.Literal("simulator"),
    run: Schema.NonEmptyString,
    boot: Schema.NonEmptyString,
    inputDigest: digest,
  }),
]);
const registration = Schema.fromJsonString(
  Schema.Struct({
    side: Schema.Literals(["source", "desktop"]),
    sourceEnvironmentId: EnvironmentId,
    sourceProjectId: ProjectId,
    deputy: ThreadId,
    environmentId: EnvironmentId,
    projectId: ProjectId,
    sessionId: Schema.optionalKey(Schema.NonEmptyString),
    executable: Schema.NonEmptyString,
    args: Schema.Array(Schema.String),
    orders: Schema.Array(order).check(Schema.isMaxLength(100)),
  }),
);
type Pair = typeof registration.Type;
type Order = typeof order.Type;
type Threads = Pick<ThreadManagementService["Service"], "getThreadShell" | "getThreadRecords">;
type Source<R> = {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  deputy: ThreadId;
  completed: ReadonlyArray<NodeId>;
  collection: DiscoveryCollection;
  threads: Threads;
  recheck: Effect.Effect<boolean, OrchestratorMcpFailure, R>;
};
type Desktop = {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  sender: OrchestrationV2LinkedSender;
  sessionId: string;
  transfer: DiscoveryTransfer;
  threads: Threads;
};
type Forward = (input: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  transfer: DiscoveryTransfer;
}) => Effect.Effect<DiscoveryTransferResult, OrchestratorMcpFailure>;

const chunkBytes = 12000;
const maxBytes = 12_000_000;
const isFailure = Schema.is(OrchestratorMcpFailure);
const denied = new OrchestratorMcpFailure({
  code: "capability_denied",
  message:
    "No matching collection pairing, notified receipt or closed desktop run. Check the frozen registration on both hosts.",
});
const rejected = new OrchestratorMcpFailure({
  code: "orchestration_error",
  message:
    "Collection could not confirm the sealed packet. Preserve the originals and check the assignment, clock and return on both hosts.",
});
const packetOf = (entry: Order | DiscoveryCollection) =>
  entry.kind === "legacy" ? entry.packet : entry.run + "-" + entry.boot;
const identityOf = ({
  sourceEnvironmentId,
  sourceProjectId,
  deputy,
  environmentId,
  projectId,
}: Pair) => ({ sourceEnvironmentId, sourceProjectId, deputy, environmentId, projectId });
const select = (pair: Pair, packet: string) => {
  const matches = pair.orders.filter((entry) => packetOf(entry) === packet);
  return matches.length === 1 ? matches[0] : undefined;
};
const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const text = (s: string) => new TextEncoder().encode(s);
const taskPrefix = "node:delegated-task:";
const plainBrief = (s: string) =>
  s
    .trim()
    .replace(/^Act as the [\w-]+ sub-agent for this task\.\s+/, "")
    .trim();

const verifyRuns = Effect.fn("DiscoveryCollection.verifyRuns")(function* (
  { threads, sender, projectId, environmentId, sessionId }: Desktop,
  entry: typeof legacy.Type,
) {
  const shell = yield* threads.getThreadShell(entry.threadId).pipe(Effect.mapError(() => denied));
  if (
    !shell ||
    shell.projectId !== projectId ||
    shell.linkOrigin?.sessionId !== sessionId ||
    shell.linkOrigin.adopted ||
    shell.delegatedFrom?.threadId !== sender.threadId ||
    shell.delegatedFrom.environmentId !== sender.environmentId
  )
    return yield* denied;
  const { runs } = yield* threads
    .getThreadRecords(entry.threadId, ["runs"])
    .pipe(Effect.mapError(() => denied));
  const first = runs.find((r) => r.id === entry.firstRunId);
  const last = runs.find((r) => r.id === entry.terminalRunId);
  if (
    !first ||
    !last ||
    !last.completedAt ||
    last.status !== "completed" ||
    !first.startedAt ||
    first.ordinal !== 1 ||
    first.modelSelection.model !== entry.model ||
    last.modelSelection.model !== entry.model ||
    runs.length !== last.ordinal ||
    runs.some((r) => r.threadId !== entry.threadId)
  )
    return yield* denied;
  if (entry.continuationTaskId) {
    const command = [
      "command:remote-followup",
      encodeURIComponent(sender.threadId),
      encodeURIComponent(environmentId),
      encodeURIComponent(last.userMessageId),
    ].join(":");
    if (
      entry.continuationTaskId !== taskPrefix + encodeURIComponent(command) ||
      last.restartContinuationOfRunId !== undefined
    )
      return yield* denied;
  } else if (last !== first && last.restartContinuationOfRunId !== first.id) return yield* denied;
  if (
    last !== first &&
    (last.ordinal !== 2 ||
      first.status !== "cancelled" ||
      !first.completedAt ||
      !last.startedAt ||
      last.freshContext ||
      DateTime.isGreaterThan(first.completedAt, last.startedAt))
  )
    return yield* denied;
  return {
    firstStart: DateTime.toEpochMillis(first.startedAt),
    finished: DateTime.toEpochMillis(last.completedAt),
  };
});

export const make = Effect.gen(function* () {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const crypto = yield* Digest.Digest;
  const locks = yield* KeyedLock.make<string>();
  const config = yield* Effect.serviceOption(ServerConfig);
  const location = yield* Config.option(Config.String("T3CODE_DISCOVERY_COLLECTION")).pipe(
    Effect.map(
      Option.getOrElse(() =>
        Option.isSome(config) ? path.join(config.value.baseDir, "discovery-collection.json") : "",
      ),
    ),
    Effect.orElseSucceed(() => ""),
  );
  const readPair = Effect.fn("DiscoveryCollection.readPair")(function* () {
    if (!path.isAbsolute(location)) return yield* denied;
    const pair = yield* fs.readFileString(location).pipe(
      Effect.flatMap(Schema.decodeEffect(registration)),
      Effect.mapError(() => denied),
    );
    if (!path.isAbsolute(pair.executable) || pair.environmentId === pair.sourceEnvironmentId)
      return yield* denied;
    return pair;
  });
  const hash = (value: Uint8Array) =>
    crypto.digest(Digest.sha256, value).pipe(
      Effect.map(Hex.encode),
      Effect.mapError(() => rejected),
    );
  const transferId = (pair: Pair, entry: Order) =>
    encode([identityOf(pair), entry]).pipe(
      Effect.mapError(() => rejected),
      Effect.flatMap((s) => hash(text(s))),
    );

  const invoke = (pair: Pair, request: object, limit: number) =>
    Effect.scoped(
      Effect.gen(function* () {
        const child = yield* spawner.spawn(
          ChildProcess.make(pair.executable, [...pair.args], {
            shell: false,
            stdin: { stream: Stream.make(text(yield* encode(request))), endOnDone: true },
            stdout: "pipe",
            stderr: "ignore",
            forceKillAfter: Duration.seconds(2),
          }),
        );
        const response = yield* child.stdout.pipe(
          Stream.decodeText(),
          Stream.runFoldEffect(
            () => "",
            (body, part) =>
              body.length + part.length > limit
                ? Effect.fail("oversize")
                : Effect.succeed(body + part),
          ),
        );
        if (Number(yield* child.exitCode) !== 0) return yield* rejected;
        return response.trim();
      }),
    ).pipe(
      Effect.timeout(Duration.seconds(45)),
      Effect.mapError(() => rejected),
    );

  // The original request id is embedded in the local delegation key. A manual follow-up
  // owns a new receipt, while an automatic recovery keeps the original receipt.
  const verifyReceipt = Effect.fn("DiscoveryCollection.verifyReceipt")(function* (
    source: Source<unknown>,
    pair: Pair,
    entry: typeof legacy.Type,
  ) {
    const { subagents } = yield* source.threads
      .getThreadRecords(source.deputy, ["subagents"], { subagentRemoteThreadId: entry.threadId })
      .pipe(Effect.mapError(() => denied));
    const tasks = subagents.filter(
      (t) =>
        t.remoteChild?.environmentId === pair.environmentId &&
        t.remoteChild.threadId === entry.threadId,
    );
    const original = tasks.find((t) => t.remoteChild?.runId === entry.firstRunId);
    const final = tasks.find((t) => t.id === source.completed[0]);
    if (
      !original ||
      !final ||
      tasks.length !== (entry.continuationTaskId ? 2 : 1) ||
      tasks.some(
        (t) =>
          t.threadId !== source.deputy ||
          t.origin !== "app_owned" ||
          t.remoteChild?.stoppedThere !== true ||
          t.model !== entry.model ||
          (t.executedModel && t.executedModel !== entry.model),
      ) ||
      !original.id.startsWith(taskPrefix + "command%3Amcp%3A") ||
      !original.id.endsWith(
        encodeURIComponent(":remote-delegate:" + encodeURIComponent(entry.requestId)),
      ) ||
      (yield* hash(text(plainBrief(original.prompt)))) !== entry.briefDigest ||
      final.status !== "completed" ||
      !final.completedAt ||
      (final.completionDelivery?.state !== "delivered" &&
        final.completionDelivery?.state !== "acknowledged") ||
      (entry.continuationTaskId
        ? original.status !== "cancelled" ||
          final.id !== entry.continuationTaskId ||
          final.remoteChild?.runId !== entry.terminalRunId
        : final !== original)
    )
      return yield* denied;
    const statement = final.result?.trimStart().split(/\r?\n/, 1)[0]?.trim();
    return {
      originalTaskId: original.id,
      taskId: final.id,
      attestation:
        statement === "BLIND: EXPOSED"
          ? "exposed"
          : statement === "BLIND: CLEAN"
            ? "clean"
            : "missing",
    };
  });

  const collect = <R>(source: Source<R>, forward: Forward) =>
    locks.withLock(
      "source",
      Effect.gen(function* () {
        const pair = yield* readPair();
        const request = source.collection;
        const entry = select(pair, packetOf(request));
        if (
          pair.side !== "source" ||
          pair.sourceEnvironmentId !== source.environmentId ||
          pair.sourceProjectId !== source.projectId ||
          pair.deputy !== source.deputy ||
          !entry ||
          (entry.kind === "legacy"
            ? request.kind !== "legacy" || source.completed.length !== 1
            : request.kind !== "simulator" ||
              entry.run !== request.run ||
              entry.boot !== request.boot ||
              source.completed.length !== 0)
        )
          return yield* denied;
        const receipt =
          entry.kind === "legacy" ? yield* verifyReceipt(source, pair, entry) : undefined;
        const id = yield* transferId(pair, entry);
        const event = { entry, identity: identityOf(pair), receipt };
        if ((yield* invoke(pair, { ...event, operation: "check" }, 64)) !== "ready")
          return yield* rejected;
        let bytes: Uint8Array | undefined;
        let digest: string | undefined;
        let offset = 0;
        do {
          const part = yield* forward({
            environmentId: pair.environmentId,
            projectId: pair.projectId,
            transfer: { packet: packetOf(entry), transferId: id, operation: "collect", offset },
          }).pipe(Effect.mapError(() => rejected));
          if (
            !part.digest ||
            !part.data ||
            part.size <= 0 ||
            part.size > maxBytes ||
            (bytes && (bytes.length !== part.size || part.digest !== digest))
          )
            return yield* rejected;
          bytes ??= new Uint8Array(part.size);
          digest = part.digest;
          const block = yield* Effect.fromResult(Base64.decode(part.data)).pipe(
            Effect.mapError(() => rejected),
          );
          if (block.length !== Math.min(chunkBytes, bytes.length - offset)) return yield* rejected;
          bytes.set(block, offset);
          offset += block.length;
        } while (offset < bytes.length);
        if (
          (yield* hash(bytes)) !== digest ||
          !(yield* source.recheck) ||
          !Equal.equals(yield* readPair(), pair)
        )
          return yield* denied;
        if (
          entry.kind === "legacy" &&
          !Equal.equals(yield* verifyReceipt(source, pair, entry), receipt)
        )
          return yield* denied;
        const state = yield* invoke(
          pair,
          { ...event, operation: "import", data: Base64.encode(bytes) },
          64,
        );
        if (
          entry.kind === "simulator"
            ? state !== "comparison_required"
            : state !== "imported" && state !== "already_imported"
        )
          return yield* rejected;
        return state as "comparison_required" | "imported" | "already_imported";
      }).pipe(
        Effect.timeout(Duration.minutes(3)),
        Effect.mapError((e) => (isFailure(e) ? e : rejected)),
      ),
    );

  // One immutable in-memory snapshot for the bounded chunk protocol. Never spool an
  // answer into the project or let a caller select a file to serve.
  let snapshot: { id: string; sessionId: string; bytes: Uint8Array; digest: string } | undefined;
  const serve = (input: Desktop) =>
    locks.withLock(
      "desktop",
      Effect.gen(function* () {
        const pair = yield* readPair();
        const { transfer: t } = input;
        const entry = select(pair, t.packet);
        if (
          pair.side !== "desktop" ||
          !pair.sessionId ||
          pair.sessionId !== input.sessionId ||
          input.sender.threadId !== pair.deputy ||
          input.sender.environmentId !== pair.sourceEnvironmentId ||
          input.projectId !== pair.projectId ||
          input.environmentId !== pair.environmentId ||
          !entry ||
          t.operation !== "collect" ||
          t.data !== undefined ||
          t.offset % chunkBytes ||
          t.transferId !== (yield* transferId(pair, entry))
        )
          return yield* denied;
        if (t.offset === 0) {
          snapshot = undefined;
          const timing = entry.kind === "legacy" ? yield* verifyRuns(input, entry) : undefined;
          const body = yield* invoke(
            pair,
            { entry, identity: identityOf(pair), operation: "export", timing },
            16_000_004,
          );
          const bytes = yield* Effect.fromResult(Base64.decode(body)).pipe(
            Effect.mapError(() => rejected),
          );
          if (bytes.length === 0 || bytes.length > maxBytes) return yield* rejected;
          snapshot = {
            id: t.transferId,
            sessionId: input.sessionId,
            bytes,
            digest: yield* hash(bytes),
          };
        }
        if (
          !snapshot ||
          snapshot.sessionId !== input.sessionId ||
          snapshot.id !== t.transferId ||
          t.offset >= snapshot.bytes.length
        )
          return yield* denied;
        const { bytes, digest } = snapshot;
        const data = Base64.encode(bytes.subarray(t.offset, t.offset + chunkBytes));
        if (t.offset + chunkBytes >= bytes.length) {
          snapshot = undefined;
          if (entry.kind === "legacy") yield* verifyRuns(input, entry);
        }
        return { data, digest, size: bytes.length };
      }),
    );
  return { collect, serve };
});
