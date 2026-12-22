import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import type * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import Boards from "../persistence/ForkMigrations/009_TideDiscovery.ts";
import Goals from "../persistence/ForkMigrations/010_TideDiscoveryGoals.ts";
import Research from "../persistence/ForkMigrations/012_TideResearch.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProviderRegistryMock from "../provider/testUtils/providerRegistryMock.ts";
import * as ServerSettings from "../serverSettings.ts";
import { type AgentResult, WorkflowAgents } from "../workflows/WorkflowAgents.ts";
import * as DiscoveryEngine from "./DiscoveryEngine.ts";
import { newIdea } from "./discoveryIdeas.ts";
import * as DiscoveryStore from "./DiscoveryStore.ts";

const projectId = ProjectId.make("project");
const authorModel = { instanceId: ProviderInstanceId.make("claude"), model: "opus" };
const readerModel = { instanceId: ProviderInstanceId.make("codex"), model: "astra" };

const provider = (id: string): ServerProvider => ({
  instanceId: ProviderInstanceId.make(id),
  driver: ProviderDriverKind.make(id),
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "1970-01-01T00:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
});

type Start = Parameters<WorkflowAgents["Service"]["start"]>[0];
interface Turn {
  readonly input: Start;
  readonly threadId: string;
  readonly turnId: string;
  readonly result: Deferred.Deferred<AgentResult>;
}

const size = { level: 3, why: "Publishable." };
const told = { headline: "It stands.", learned: "Plain words.", files: [] };
const reports = {
  result: {
    ...told,
    verdict: { outcome: "result", statement: "Every even one works.", size, weakest: "Step 2." },
    tried: [],
  },
  gaps: {
    ...told,
    verdict: { outcome: "gaps", objections: [{ where: "Step 2", problem: "It skips zero." }] },
    size,
  },
  holds: { ...told, verdict: { outcome: "holds", weakest: "Step 3." }, size },
  isNew: { ...told, verdict: { outcome: "new" }, closest: "Nothing close.", sources: [] },
  written: {
    headline: "Every even one works.",
    summary: "What it means.",
    size,
    use: "Send it to the journal.",
    doubts: "None that matter.",
    file: "studies/even/PAPER.md",
  },
} satisfies Record<string, Schema.Json>;

// The turns are stand-ins, so this has no thread. The engine must cope with one that is gone.
const layerThreads = ThreadManagement.layer.pipe(
  Layer.provide(CommandReceiptStore.layer),
  Layer.provide(
    ProviderReplayHarness.layerWithRegistry(
      { name: "discovery-engine" },
      ProviderAdapterRegistry.layerFromAdapters([]),
      { databaseLayer: SqlitePersistence.layerMemory, runEffectWorker: false },
    ),
  ),
  Layer.provide(ServerSettings.layerTest()),
  Layer.provide(SqlitePersistence.layerMemory),
);

/** A board with one idea and stand-ins for the agents, whose turns end when the test says so. */
const setup = Effect.fn("setup")(function* (
  options: { readonly researchers?: number; readonly ideas?: ReadonlyArray<string> } = {},
) {
  const started = yield* Queue.unbounded<Turn>();
  const turns = new Map<string, Turn>();
  const byTurn = new Map<string, Turn>();
  const agents = WorkflowAgents.of({
    start: (input) =>
      Effect.gen(function* () {
        const known = turns.get(input.key);
        if (known !== undefined) return { threadId: known.threadId, turnId: known.turnId };
        const n = turns.size + 1;
        const turn: Turn = {
          input,
          threadId: input.thread ?? `thread-${n}`,
          turnId: `turn-${n}`,
          result: yield* Deferred.make<AgentResult>(),
        };
        turns.set(input.key, turn);
        byTurn.set(turn.turnId, turn);
        yield* Queue.offer(started, turn);
        return { threadId: turn.threadId, turnId: turn.turnId };
      }),
    result: ({ turnId }) => Deferred.await(byTurn.get(turnId)!.result),
    interrupt: ({ turnId }) =>
      Deferred.succeed(byTurn.get(turnId ?? "")!.result, {
        ending: "stopped",
        detail: "",
        reply: "",
      }).pipe(Effect.as("stopped" as const)),
  });

  const database = yield* Layer.build(NodeSqliteClient.layer({ filename: ":memory:" }));
  yield* Effect.all([Boards, Goals, Research], { discard: true }).pipe(Effect.provide(database));
  const stored = yield* Layer.build(DiscoveryStore.layer).pipe(Effect.provide(database));
  const store = Context.get(stored, DiscoveryStore.DiscoveryStore);
  yield* store.saveBoard({
    projectId,
    enabled: true,
    goal: "Find something true.",
    engine: {
      on: true,
      atOnce: 3,
      researchers: [{ model: authorModel }, { model: readerModel }].slice(
        0,
        options.researchers ?? 2,
      ),
    },
  });
  for (const id of options.ideas ?? ["even"]) {
    const idea = newIdea([], { id, title: `Does ${id} work?` }, "1970-01-01T00:00:00.000Z");
    yield* store.saveIdea(projectId, idea!);
  }

  /** The engine as one server process runs it. Closing the scope is that process ending. */
  const boot = Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope, "sequential");
    const built = yield* Layer.build(DiscoveryEngine.layer).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.succeedContext(stored),
          Layer.succeed(WorkflowAgents, agents),
          layerThreads,
          ProviderRegistryMock.layer([provider("claude"), provider("codex")]),
          Layer.succeed(PeerMcpClient.PeerMcpClient, {
            call: () => Effect.die("Nothing here runs on a linked machine."),
          }),
          NodeCrypto.layer,
        ),
      ),
      Scope.provide(scope),
    );
    return { engine: Context.get(built, DiscoveryEngine.DiscoveryEngine), scope };
  });

  const next = Queue.take(started);
  /** Lets time pass, so what follows a turn is later than the turn, and ends it. */
  const end = Effect.fnUntraced(function* (turn: Turn, output?: Schema.Json) {
    yield* TestClock.adjust("1 minute");
    yield* Deferred.succeed(turn.result, {
      ending: "completed",
      detail: "",
      reply: "",
      ...(output === undefined ? {} : { output }),
    });
  });
  const idea = (id = "even") =>
    store.idea(projectId, id).pipe(Effect.map((found) => found ?? assert.fail(`No idea ${id}`)));
  const until = (holds: (found: DiscoveryStore.IdeaRow) => boolean, id = "even") =>
    Stream.concat(Stream.make(projectId), store.changes).pipe(
      Stream.mapEffect(() => idea(id)),
      Stream.filter(holds),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
    );
  return { boot, end, idea, next, started, store, turns, until };
});

const ofKind = (turns: ReadonlyArray<Turn>, kind: string) =>
  turns.find((turn) => turn.input.origin.step === kind) ??
  assert.fail(`No ${kind} among ${turns.map((turn) => turn.input.origin.step).join(", ")}`);

it.effect("sees a claimed result through to found without anyone approving a step", () =>
  Effect.gen(function* () {
    const { boot, end, next, until } = yield* setup();
    const { engine } = yield* boot;
    yield* engine.look(projectId);
    const both = [yield* next, yield* next];
    const work = ofKind(both, "work");
    assert.strictEqual(work.input.model?.model, "opus");
    assert.include(work.input.prompt, "Find something true.");

    // The claim is read by the other model and searched for at the same time.
    yield* end(work, reports.result);
    const checks = [yield* next, yield* next];
    const check = ofKind(checks, "check");
    assert.strictEqual(check.input.model?.model, "astra");
    assert.include(check.input.prompt, "Every even one works.");
    assert.notInclude(check.input.prompt, "Plain words.");
    yield* end(ofKind(checks, "prior"), reports.isNew);
    yield* end(check, reports.gaps);

    // Its own author repairs it, in the thread that knows the argument.
    const repair = yield* next;
    assert.strictEqual(repair.threadId, work.threadId);
    assert.include(repair.input.prompt, "It skips zero.");
    yield* end(repair, reports.result);
    const again = yield* next;
    assert.strictEqual(again.input.origin.step, "check");
    assert.notStrictEqual(again.threadId, check.threadId);
    yield* end(again, reports.holds);

    const write = yield* next;
    assert.strictEqual(write.input.origin.step, "write");
    yield* end(write, reports.written);
    const found = yield* until((idea) => idea.state === "found");
    assert.strictEqual(found.ending?.how, "found");
    assert.strictEqual(found.use, "Send it to the journal.");
    assert.strictEqual(found.sessions, 6);
  }).pipe(Effect.scoped),
);

it.effect("picks a running session up after a restart instead of starting it again", () =>
  Effect.gen(function* () {
    const { boot, end, next, turns, until } = yield* setup({ researchers: 1 });
    const before = yield* boot;
    yield* before.engine.look(projectId);
    const work = ofKind([yield* next, yield* next], "work");
    yield* until((idea) => idea.state === "working");
    yield* Scope.close(before.scope, yield* Effect.exit(Effect.void));

    const after = yield* boot;
    yield* after.engine.look(projectId);
    assert.strictEqual(turns.size, 2);
    yield* end(work, reports.result);
    const claimed = yield* until((idea) => idea.checks !== undefined);
    assert.strictEqual(claimed.line, "It stands.");
  }).pipe(Effect.scoped),
);

it.effect("asks twice for a missing report, then goes on in the same thread", () =>
  Effect.gen(function* () {
    const { boot, end, next, started, store, until } = yield* setup({ researchers: 1 });
    const { engine } = yield* boot;
    yield* engine.look(projectId);
    const work = ofKind([yield* next, yield* next], "work");
    yield* end(work);
    const first = yield* next;
    assert.include(first.input.prompt, "without the report");
    yield* end(first);
    const second = yield* next;
    yield* end(second);
    yield* until((idea) => idea.next === "retry");
    assert.strictEqual(yield* Queue.size(started), 0);
    yield* TestClock.adjust("5 minutes");
    const retry = yield* next;
    assert.deepStrictEqual(
      [first.threadId, second.threadId, retry.threadId],
      [work.threadId, work.threadId, work.threadId],
    );
    const [session] = yield* store.sessions(projectId, { ideaId: "even" });
    assert.strictEqual(session?.failure, "It ended without a report.");
  }).pipe(Effect.scoped),
);

it.effect("leaves a model that keeps failing alone, whatever is still in the queue", () =>
  Effect.gen(function* () {
    const ideas = ["one", "two", "three", "four", "five", "six", "seven", "eight"];
    const { boot, next, started, store, turns } = yield* setup({ researchers: 1, ideas });
    const { engine } = yield* boot;
    // Every turn dies the moment it starts, as with a revoked login.
    yield* next.pipe(
      Effect.flatMap((turn) =>
        Deferred.succeed(turn.result, { ending: "failed", detail: "Signed out", reply: "" }),
      ),
      Effect.forever,
      Effect.forkScoped,
    );
    yield* engine.look(projectId);
    yield* TestClock.adjust("6 hours");
    assert.isBelow(turns.size, 30);
    assert.strictEqual(yield* Queue.size(started), 0);
    const board = yield* store.board(projectId);
    assert.strictEqual(board?.trouble?.why, "errors");
    assert.strictEqual(board?.trouble?.text, "Signed out");
  }).pipe(Effect.scoped),
);

it.effect("keeps an idea stopped by hand where it is until it is pushed again", () =>
  Effect.gen(function* () {
    const { boot, next, turns, until } = yield* setup({ researchers: 1 });
    const { engine } = yield* boot;
    yield* engine.look(projectId);
    const work = ofKind([yield* next, yield* next], "work");
    yield* until((idea) => idea.state === "working");
    yield* engine.stop(projectId, "even");
    const stopped = yield* until((idea) => idea.state === "waiting");
    assert.deepStrictEqual(stopped.waiting, { on: "stopped" });
    yield* TestClock.adjust("2 days");
    assert.isFalse(
      [...turns.values()].some((turn) => turn !== work && turn.input.origin.step === "work"),
    );
  }).pipe(Effect.scoped),
);

it.effect("starts nothing while the engine is off", () =>
  Effect.gen(function* () {
    const { boot, store, turns } = yield* setup();
    const board = yield* store.board(projectId);
    yield* store.saveBoard({ ...board!, engine: { ...board!.engine, on: false } });
    const { engine } = yield* boot;
    yield* engine.look(projectId);
    yield* TestClock.adjust("1 day");
    assert.strictEqual(turns.size, 0);
  }).pipe(Effect.scoped),
);

it.effect("decides what the older board left open before looking for anything new", () =>
  Effect.gen(function* () {
    const { boot, end, idea, next, store, turns } = yield* setup({ researchers: 1, ideas: [] });
    const at = "1970-01-01T00:00:00.000Z";
    const left = newIdea([], { id: "odd", title: "Does odd work?" }, at)!;
    yield* store.saveIdea(projectId, {
      ...left,
      state: "set_aside",
      carried: true,
      ending: { at, how: "set_aside", reason: "Nobody had tested it." },
    });
    const { engine } = yield* boot;
    yield* engine.look(projectId);
    const sort = yield* next;
    assert.strictEqual(sort.input.origin.step, "sort");
    assert.include(sort.input.prompt, "Nobody had tested it.");
    assert.strictEqual(turns.size, 1);

    yield* end(sort, {
      headline: "One question deserves a test.",
      ideas: [
        {
          existingId: "odd",
          title: "Does odd work?",
          question: "Does odd work?",
          area: "Numbers",
          why: "It was never tested.",
          size,
          decision: "resume",
          reason: "It was dropped without a test.",
        },
      ],
    });
    const work = ofKind([yield* next, yield* next], "work");
    assert.include(work.input.prompt, "Does odd work?");
    assert.isUndefined((yield* idea("odd")).carried);
  }).pipe(Effect.scoped),
);
