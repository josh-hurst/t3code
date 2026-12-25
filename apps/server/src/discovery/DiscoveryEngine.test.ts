import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  type DiscoveryNews,
  type DiscoveryResearcher,
  type DiscoveryUpdate,
  EnvironmentId,
  OrchestratorMcpFailure,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import type * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as PeerThreadRelay from "../peer/PeerThreadRelay.ts";
import Boards from "../persistence/ForkMigrations/009_TideDiscovery.ts";
import Goals from "../persistence/ForkMigrations/010_TideDiscoveryGoals.ts";
import Research from "../persistence/ForkMigrations/012_TideResearch.ts";
import News from "../persistence/ForkMigrations/013_TideResearchNews.ts";
import Unexplained from "../persistence/ForkMigrations/014_TideResearchUnexplained.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProviderRegistryMock from "../provider/testUtils/providerRegistryMock.ts";
import * as ServerSettings from "../serverSettings.ts";
import { type AgentResult, WorkflowAgents } from "../workflows/WorkflowAgents.ts";
import * as DiscoveryEngine from "./DiscoveryEngine.ts";
import { newIdea } from "./discoveryIdeas.ts";
import * as DiscoveryNotices from "./DiscoveryNotices.ts";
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
  holds: {
    ...told,
    verdict: { outcome: "holds", weakest: "Step 3." },
    corrections: [{ where: "Table 2", problem: "It adds up to 41." }],
    size,
  },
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
  options: {
    readonly researchers?: number | ReadonlyArray<DiscoveryResearcher>;
    readonly ideas?: ReadonlyArray<string>;
    /** What sessions on a linked machine said there, by thread. */
    readonly said?: Map<string, ReadonlyArray<DiscoveryUpdate>>;
  } = {},
) {
  const { researchers = 2 } = options;
  const announced = yield* Queue.unbounded<DiscoveryNews>();
  /** What the lead was asked to explain. */
  const asked = yield* Queue.unbounded<string>();
  /** Whether the owner has the lead's chat in front of them. */
  const viewed = yield* SubscriptionRef.make(true);
  /** Messages sent into threads on a linked machine. */
  const sent = yield* Queue.unbounded<string>();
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
  yield* Effect.all([Boards, Goals, Research, News, Unexplained], { discard: true }).pipe(
    Effect.provide(database),
  );
  const stored = yield* Layer.build(DiscoveryStore.layer).pipe(Effect.provide(database));
  const store = Context.get(stored, DiscoveryStore.DiscoveryStore);
  yield* store.saveBoard({
    projectId,
    enabled: true,
    goal: "Find something true.",
    engine: {
      on: true,
      atOnce: 3,
      researchers:
        typeof researchers === "number"
          ? [{ model: authorModel }, { model: readerModel }].slice(0, researchers)
          : researchers,
    },
    leadThreadId: ThreadId.make("lead"),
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
            call: ({ tool, arguments: input }) =>
              tool === "t3_thread_send"
                ? Queue.offer(sent, String(input?.["message"])).pipe(Effect.andThen(Effect.never))
                : Effect.fail(
                    new OrchestratorMcpFailure({
                      code: "orchestration_error",
                      message: "No remote thread in this test.",
                    }),
                  ),
          }),
          Layer.succeed(PeerThreadRelay.PeerThreadRelay, {
            subscribe: () => Stream.never,
            historyPage: () => Effect.never,
            item: () => Effect.never,
            directory: ({ roots }) =>
              Effect.succeed(
                roots.map((id) => ({
                  id,
                  title: "",
                  model: "",
                  updatedAt: "",
                  status: "running" as const,
                  pending: false,
                  news: options.said?.get(id) ?? [],
                })),
              ),
          }),
          Layer.succeed(DiscoveryNotices.DiscoveryNotices, {
            announce: (_thread, news) => Queue.offer(announced, news).pipe(Effect.asVoid),
            ask: (_thread, { text }) => Queue.offer(asked, text),
            viewed: () => Stream.changes(SubscriptionRef.changes(viewed)),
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
  return { announced, asked, boot, end, idea, next, sent, started, store, turns, until, viewed };
});

const ofKind = (turns: ReadonlyArray<Turn>, kind: string) =>
  turns.find((turn) => turn.input.origin.step === kind) ??
  assert.fail(`No ${kind} among ${turns.map((turn) => turn.input.origin.step).join(", ")}`);

it.effect("sees a claimed result through to found without anyone approving a step", () =>
  Effect.gen(function* () {
    const { announced, boot, end, next, store, until } = yield* setup();
    const { engine } = yield* boot;
    yield* engine.look(projectId);
    const both = [yield* next, yield* next];
    const work = ofKind(both, "work");
    assert.strictEqual(work.input.model?.model, "opus");
    assert.include(work.input.prompt, "Find something true.");

    // Once nobody seems to have published the claim, the other model reads it.
    yield* end(work, reports.result);
    yield* end(ofKind([yield* next], "prior"), reports.isNew);
    const check = ofKind([yield* next], "check");
    assert.strictEqual(check.input.model?.model, "astra");
    assert.include(check.input.prompt, "Every even one works.");
    assert.notInclude(check.input.prompt, "Plain words.");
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
    assert.include(write.input.prompt, "It adds up to 41.");
    yield* end(write, reports.written);
    const found = yield* until((idea) => idea.state === "found");
    assert.strictEqual(found.ending?.how, "found");
    assert.strictEqual(found.use, "Send it to the journal.");
    assert.strictEqual(found.sessions, 6);
    // What it felt like along the way, a setback included, and nothing the owner did not hear of.
    assert.deepStrictEqual(found.trail, [
      "major",
      "major",
      "slight",
      "major",
      "major",
      "breakthrough",
    ]);
    const news = yield* store.news(projectId, 10);
    assert.deepStrictEqual(news.map((one) => one.kind).toReversed(), [
      "claim",
      "new",
      "objection",
      "claim",
      "passed",
      "found",
    ]);
    assert.strictEqual((yield* Queue.takeN(announced, news.length)).at(-1)?.kind, "found");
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

const desktopHub = {
  machine: { environmentId: EnvironmentId.make("desktop"), projectId },
  model: { instanceId: ProviderInstanceId.make("claude-hub"), model: "claude-opus-5-6" },
};
const limited = (turn: Turn) =>
  Deferred.succeed(turn.result, {
    ending: "failed",
    detail: "failed: Claude API rate limit reached. Try again later.",
    reply: "",
  });

it.effect("keeps the normal cooldown on direct Claude outside the Hub", () =>
  Effect.gen(function* () {
    const direct = { ...desktopHub.model, instanceId: ProviderInstanceId.make("claudeAgent") };
    const { boot, next, turns } = yield* setup({
      researchers: [{ ...desktopHub, model: direct }],
      ideas: ["one", "two", "three"],
    });
    const { engine } = yield* boot;
    yield* engine.look(projectId);
    const first = yield* next;
    yield* TestClock.adjust("1 minute");
    yield* limited(first);
    yield* TestClock.adjust("4 minutes");
    assert.strictEqual(turns.size, 3);
    yield* TestClock.adjust("1 minute");
    assert.strictEqual(turns.size, 4);
  }).pipe(Effect.scoped),
);

it.effect(
  "tries one linked Claude Hub thread immediately and backs off once per wave of limits",
  () =>
    Effect.gen(function* () {
      const { boot, next, started, store, turns } = yield* setup({
        researchers: [desktopHub],
        ideas: ["one", "two", "three"],
      });
      const { engine } = yield* boot;
      yield* engine.look(projectId);
      const first = yield* next;
      const second = yield* next;
      const third = yield* next;
      yield* TestClock.adjust("1 minute");
      yield* limited(first);
      yield* TestClock.adjust("1 second");
      assert.strictEqual(yield* Queue.size(started), 1);
      const retry = yield* next;
      assert.strictEqual(retry.input.thread, first.threadId);
      assert.strictEqual(retry.input.environment, "desktop");
      yield* limited(second);
      yield* limited(retry);
      yield* TestClock.adjust("1 second");
      yield* limited(third);
      yield* TestClock.adjust("9 minutes");
      assert.strictEqual(turns.size, 4);
      assert.strictEqual((yield* store.board(projectId))?.trouble?.why, "limits");
      // One goes first again. Once it stays alive, everyone resumes where they were cut off.
      yield* TestClock.adjust("1 minute");
      assert.strictEqual(turns.size, 5);
      yield* TestClock.adjust("2 minutes");
      const resumed = Array.from(yield* Queue.takeAll(started), (turn) => turn.input.thread);
      assert.sameMembers(resumed, [first.threadId, second.threadId, third.threadId]);
    }).pipe(Effect.scoped),
);

it.effect("lets the other interrupted threads resume when the Claude retry succeeds", () =>
  Effect.gen(function* () {
    const { boot, end, next, started } = yield* setup({
      researchers: [desktopHub],
      ideas: ["one", "two", "three"],
    });
    const { engine } = yield* boot;
    yield* engine.look(projectId);
    const first = yield* next;
    const second = yield* next;
    const third = yield* next;
    yield* TestClock.adjust("1 minute");
    yield* limited(first);
    const retry = yield* next;
    yield* limited(second);
    yield* limited(third);
    yield* TestClock.adjust("1 second");
    assert.strictEqual(yield* Queue.size(started), 0);
    yield* end(retry, reports.result);
    yield* TestClock.adjust("1 second");
    // The claim also needs a reader and a literature search. Ordinary priorities still apply.
    const resumed = ofKind(Array.from(yield* Queue.takeAll(started)), "work");
    assert.include([second.threadId, third.threadId], resumed.input.thread);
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

it.effect("takes down what the owner was asked for once a report no longer lists it", () =>
  Effect.gen(function* () {
    const { boot, end, next, store, until } = yield* setup();
    const ask = (what: string, askedAt: string, blocks = false) =>
      store.saveNeed(projectId, {
        id: what,
        ideaId: "even",
        kind: "access",
        what,
        blocks,
        askedAt,
      });
    yield* ask("The old data", "1969-12-31T00:00:00.000Z");
    yield* ask("The archive", "1969-12-31T00:00:00.000Z");
    const { engine } = yield* boot;
    yield* engine.look(projectId);
    const work = ofKind([yield* next, yield* next], "work");
    assert.include(work.input.prompt, "- The old data");
    // Another researcher's request, which this one has not seen.
    yield* ask("The key", "1970-01-01T00:00:30.000Z");
    const why = "It would settle Step 2.";
    yield* end(work, {
      ...reports.result,
      needs: [
        { kind: "access", what: "The archive", why },
        { kind: "outside", what: "A letter to the author", why },
      ],
    });
    yield* until((idea) => idea.line === told.headline);
    const left = yield* store.needs(projectId);
    assert.sameMembers(
      left.map((need) => need.what),
      ["The archive", "The key", "A letter to the author"],
    );
    assert.strictEqual(left.find((need) => need.what === "The archive")?.id, "The archive");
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

it.effect("hears how it goes from another machine and moves effort there and back", () =>
  Effect.gen(function* () {
    const said = new Map<string, ReadonlyArray<DiscoveryUpdate>>();
    const machine = { environmentId: EnvironmentId.make("desktop"), projectId };
    const { announced, boot, idea, next, sent, store, until } = yield* setup({
      said,
      researchers: [{ model: authorModel, machine }],
    });
    const { engine } = yield* boot;
    yield* engine.look(projectId);
    const work = ofKind([yield* next, yield* next], "work");
    yield* until((found) => found.state === "working");
    said.set(work.threadId, [
      {
        id: "first",
        at: "1970-01-01T00:00:30.000Z",
        momentum: "slight",
        say: "The first case holds.",
        size: { level: 8, why: "Nobody has moved it in decades." },
      },
    ]);
    // Asked again a minute later, the same words are no second piece of news.
    yield* TestClock.adjust("3 minutes");
    const moved = yield* until((found) => found.pulse !== undefined);
    assert.deepStrictEqual([moved.size?.level, moved.trail], [8, ["slight"]]);
    const news = yield* store.news(projectId, 10);
    assert.deepStrictEqual(
      news.map((one) => [one.say, one.heat, one.environmentId]),
      [["The first case holds.", 3, "desktop"]],
    );
    // A small step on a giant is worth telling the owner about.
    assert.strictEqual((yield* Queue.take(announced)).id, "first");
    assert.strictEqual(yield* Queue.size(announced), 0);

    const turn = (attention: "off" | "normal") =>
      engine
        .change(projectId, "even", (row) => Effect.succeed({ ...row, attention }))
        .pipe(Effect.andThen(engine.look(projectId)));
    yield* turn("off");
    assert.include(yield* Queue.take(sent), "clean stop");
    const winding = store
      .sessions(projectId, { ideaId: "even" })
      .pipe(Effect.map(([session]) => session?.windingDown));
    assert.isTrue(yield* winding);
    yield* turn("normal");
    assert.include(yield* Queue.take(sent), "go on after all");
    assert.isUndefined(yield* winding);
    assert.strictEqual((yield* idea()).state, "working");
  }).pipe(Effect.scoped),
);

it.effect(
  "has the lead explain big moments, and ordinary steps on a big question once an hour",
  () =>
    Effect.gen(function* () {
      const { asked, boot, store } = yield* setup({ ideas: ["even", "odd"] });
      for (const row of yield* store.ideas(projectId)) {
        yield* store.saveIdea(projectId, { ...row, size: { level: 7, why: "Famous." } });
      }
      const { engine } = yield* boot;
      const say = (ideaId: string, momentum: DiscoveryUpdate["momentum"], words: string) =>
        Effect.gen(function* () {
          const at = DateTime.formatIso(yield* DateTime.now);
          const from = { ideaId, threadId: ThreadId.make(ideaId) };
          yield* engine.hear(projectId, from, { id: words, at, momentum, say: words });
        });

      yield* say("even", "steady", "First step.");
      const first = yield* Queue.take(asked);
      assert.include(first, "First step.");
      assert.include(first, "Level 7 of 8");
      assert.include(first, "Effort now: `normal`");

      yield* say("even", "steady", "One more step.");
      yield* say("even", "major", "A wall fell.");
      yield* say("odd", "steady", "The other one moves.");
      yield* say("odd", "stuck", "It broke.");
      yield* TestClock.adjust("9 minutes");
      assert.strictEqual(yield* Queue.size(asked), 0);
      yield* TestClock.adjust("1 minute");
      const second = yield* Queue.take(asked);
      assert.include(second, "A wall fell.");
      assert.include(second, "The other one moves.");
      assert.notInclude(second, "One more step.");
      assert.notInclude(second, "It broke.");

      yield* TestClock.adjust("1 hour");
      yield* say("even", "steady", "An hour later.");
      assert.include(yield* Queue.take(asked), "An hour later.");
    }).pipe(Effect.scoped),
);

it.effect("keeps news for one explanation until the owner looks, also over a restart", () =>
  Effect.gen(function* () {
    const { announced, asked, boot, store, viewed } = yield* setup({ ideas: ["even", "odd"] });
    yield* SubscriptionRef.set(viewed, false);
    const say = (
      engine: DiscoveryEngine.DiscoveryEngine["Service"],
      ideaId: string,
      words: string,
    ) =>
      Effect.gen(function* () {
        const at = DateTime.formatIso(yield* DateTime.now);
        const from = { ideaId, threadId: ThreadId.make(ideaId) };
        yield* engine.hear(projectId, from, { id: words, at, momentum: "major", say: words });
        // The card is there at once, without a turn of the lead.
        assert.strictEqual((yield* Queue.take(announced)).say, words);
        yield* TestClock.adjust("1 hour");
      });
    for (const row of yield* store.ideas(projectId)) {
      yield* store.saveIdea(projectId, { ...row, size: { level: 7, why: "Famous." } });
    }

    const before = yield* boot;
    yield* say(before.engine, "even", "A wall fell.");
    yield* say(before.engine, "odd", "The other one moves.");
    yield* Scope.close(before.scope, yield* Effect.exit(Effect.void));
    const { engine } = yield* boot;
    yield* say(engine, "even", "The wall is back.");
    assert.strictEqual(yield* Queue.size(asked), 0);

    yield* SubscriptionRef.set(viewed, true);
    const missed = yield* Queue.take(asked);
    for (const words of ["A wall fell.", "The other one moves.", "The wall is back."]) {
      assert.include(missed, words);
    }

    // Looking again brings nothing they were told already, and new news without the usual wait.
    yield* SubscriptionRef.set(viewed, false);
    yield* say(engine, "odd", "It works.");
    yield* SubscriptionRef.set(viewed, true);
    const next = yield* Queue.take(asked);
    assert.include(next, "It works.");
    assert.notInclude(next, "The other one moves.");
    assert.strictEqual(yield* Queue.size(asked), 0);
  }).pipe(Effect.scoped),
);

it.effect("leaves a thread that its provider moved to a model nobody chose", () =>
  Effect.gen(function* () {
    const { boot, next, store } = yield* setup({ researchers: 1 });
    yield* store.saveSession(projectId, {
      id: "flagged",
      ideaId: "even",
      kind: "work",
      reason: "start",
      researcher: { model: authorModel },
      model: "fallback",
      threadId: ThreadId.make("flagged-thread"),
      startedAt: "1970-01-01T00:00:00.000Z",
      endedAt: "1970-01-01T00:00:00.000Z",
      minutes: 30,
      outcome: "failed",
    });
    const { engine } = yield* boot;
    yield* engine.look(projectId);
    const work = ofKind([yield* next, yield* next], "work");
    assert.deepStrictEqual([work.input.thread, work.input.model?.model], [undefined, "opus"]);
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
