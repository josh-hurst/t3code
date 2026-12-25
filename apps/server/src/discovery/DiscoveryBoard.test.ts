import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, describe, it } from "@effect/vitest";
import {
  type DiscoveryRunningResult,
  EnvironmentId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import * as PeerThreadRelay from "../peer/PeerThreadRelay.ts";
import Research from "../persistence/ForkMigrations/012_TideResearch.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as HostResources from "../resourceTelemetry/HostResources.ts";
import { WorkflowAgents } from "../workflows/WorkflowAgents.ts";
import { discoveryPacket } from "./DiscoveryAccess.ts";
import * as DiscoveryActivity from "./DiscoveryActivity.ts";
import * as DiscoveryBoard from "./DiscoveryBoard.ts";
import { briefFor } from "./DiscoveryBriefs.ts";
import * as DiscoveryEngine from "./DiscoveryEngine.ts";
import * as DiscoveryNotices from "./DiscoveryNotices.ts";
import * as DiscoveryStore from "./DiscoveryStore.ts";

const projectId = ProjectId.make("project:lab");
const climber = { threadId: ThreadId.make("climber") };
const checker = { threadId: ThreadId.make("checker") };

const makeLayer = (sent: Array<Record<string, unknown>>) =>
  DiscoveryBoard.layer.pipe(
    Layer.provide(Layer.merge(DiscoveryEngine.layer, DiscoveryActivity.layer)),
    Layer.provideMerge(DiscoveryStore.layer),
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(WorkflowAgents)({}),
        Layer.mock(DiscoveryNotices.DiscoveryNotices)({
          announce: () => Effect.void,
          ask: () => Effect.succeed(true),
          viewed: () => Stream.make(false),
        }),
        Layer.mock(HostResources.HostResources)({}),
        Layer.mock(ServerEnvironment.ServerEnvironment)({
          getEnvironmentId: Effect.succeed(EnvironmentId.make("here")),
        }),
        Layer.mock(PeerThreadRelay.PeerThreadRelay)({}),
        Layer.mock(PeerLinks.PeerLinks)({}),
        Layer.mock(PeerMcpClient.PeerMcpClient)({
          call: ({ arguments: input }) =>
            Effect.sync(() => {
              sent.push(input);
              return undefined as never;
            }),
        }),
        Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed([]) }),
        Layer.mock(ProjectService.ProjectService)({
          getById: (id) => Effect.succeedSome({ id } as never),
        }),
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadShell: () => Effect.succeed(null),
        }),
        NodeCrypto.layer,
      ),
    ),
    Layer.provideMerge(SqlitePersistence.layerMemory),
  );

const layer = makeLayer([]);
const boardOn = Effect.gen(function* () {
  const board = yield* DiscoveryBoard.DiscoveryBoard;
  yield* board.setBoard({ projectId, enabled: true });
  return board;
});

describe("DiscoveryBoard", () => {
  it.effect(
    "relays an exact lead instruction once and preserves its source across a continuation",
    () => {
      const sent: Array<Record<string, unknown>> = [];
      return Effect.gen(function* () {
        const board = yield* boardOn;
        const store = yield* DiscoveryStore.DiscoveryStore;
        const sql = yield* SqlClient.SqlClient;
        const leadThreadId = ThreadId.make("lead");
        const sender = { leadThreadId };
        const original = yield* store.board(projectId);
        yield* store.saveBoard({ ...original!, leadThreadId });
        const idea = yield* board.addIdea({ projectId, title: "Batch size" });
        const other = yield* board.addIdea({ projectId, title: "Materials" });
        for (const kind of ["work", "check", "prior"] as const) {
          yield* store.saveSession(projectId, {
            id: kind,
            kind,
            ideaId: idea.id,
            environmentId: EnvironmentId.make("desktop"),
            threadId: ThreadId.make(kind),
            startedAt: idea.createdAt,
            endedAt: undefined,
          });
        }
        const note = "For Batch size use only two local workers.";
        const input = { projectId, ideaId: idea.id, action: "note", note } as const;
        const write = (id: string, payload: object, role = "user") => {
          const at = `1970-01-01T00:00:0${id}.000Z`;
          return sql`
            INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,role,streaming,created_at,updated_at,payload_json)
            VALUES (${id},${leadThreadId},${role},0,${at},${at},${JSON.stringify({ text: note, ...payload })})`;
        };
        yield* board.steer(input, "agent");
        for (const [id, payload] of [
          ["1", { createdBy: "agent", creationSource: "mcp" }],
          ["2", { createdBy: "user", creationSource: "server" }],
          ["3", { createdBy: "user", creationSource: "web", scheduledTaskId: "task" }],
        ] as const) {
          yield* write(id, payload);
          yield* Effect.flip(board.steer(input, sender));
        }
        yield* write("4", { createdBy: "user", creationSource: "mobile" });
        yield* Effect.flip(board.steer(input, { leadThreadId: checker.threadId }));
        yield* Effect.flip(board.steer({ ...input, ideaId: other.id }, sender));
        yield* Effect.flip(board.steer({ ...input, note: note + " Spend $20." }, sender));
        yield* Effect.flip(board.steer({ ...input, action: "set_aside" }, sender));
        yield* board.steer(input, sender);
        yield* board.steer(input, sender);
        yield* write("5", { createdBy: "user", creationSource: "web", text: "Stop." });
        yield* Effect.flip(board.steer(input, sender));
        assert.deepEqual(
          sent.map((x) => [x.threadId, x.mode]),
          [["work", "steer"]],
        );
        assert.include(String(sent[0]?.message), note);
        assert.include(String(sent[0]?.message), '"environmentId":"here"');
        const saved = (yield* store.idea(projectId, idea.id))!;
        assert.deepEqual(
          saved.notes.map((n) => [n.by, n.source?.messageId]),
          [
            ["agent", undefined],
            ["owner", "4"],
          ],
        );
        const previous = {
          id: "a",
          ideaId: idea.id,
          kind: "work",
          threadId: climber.threadId,
          startedAt: "1969-12-31T23:59:00.000Z",
          endedAt: "1970-01-01T00:01:00.000Z",
        } as const;
        const brief = {
          idea: saved,
          goal: "Investigate",
          sessions: [previous],
          reason: "continue",
          continues: previous,
          now: 61000,
        } as const;
        assert.include(briefFor("work", brief), '"messageId":"4"');
        assert.notInclude(briefFor("check", brief), note);
        assert.notInclude(briefFor("prior", brief), note);
        const proposal = "For Batch size, lower the cap to one worker?";
        const short = { ...input, note: "Go" };
        const ok = { createdBy: "user", creationSource: "web", text: short.note };
        yield* write(
          "6",
          { createdBy: "agent", creationSource: "provider", text: proposal },
          "assistant",
        );
        yield* write("7", ok);
        yield* Effect.flip(board.steer(short, sender));
        yield* Effect.flip(
          board.steer(short, { ...sender, proposal: proposal + " Also spend $20." }),
        );
        yield* board.steer(short, { ...sender, proposal });
        assert.lengthOf(sent, 2);
        const accepted = (yield* board.idea(input)).notes.at(-1)!;
        assert.strictEqual(accepted.text, "Go");
        assert.deepEqual(accepted.source?.proposal, { messageId: "6", text: proposal });
        yield* write("8", ok);
        yield* Effect.flip(board.steer(short, { ...sender, proposal }));
      }).pipe(Effect.provide(makeLayer(sent)));
    },
  );
  it.effect(
    "keeps packet restrictions from the first assignment across turns and board toggles",
    () =>
      Effect.gen(function* () {
        const board = yield* boardOn;
        const sql = yield* SqlClient.SqlClient;
        const assign = (thread: ThreadId, time: string, text: string) => sql`
        INSERT INTO orchestration_v2_projection_messages(message_id, thread_id, role, streaming, created_at, updated_at, payload_json)
        VALUES (${thread + time}, ${thread}, 'user', 0, ${time}, ${time}, ${JSON.stringify({ text })})
      `;
        yield* assign(
          checker.threadId,
          "1",
          "Act as the research sub-agent for this task.\n\nRun a frozen test. Card id: C-fixture-01.",
        );
        yield* assign(checker.threadId, "2", "Read the previous result.");
        yield* assign(climber.threadId, "1", "Implement [T3 Discovery: blind] for new threads.");
        yield* assign(climber.threadId, "2", "[T3 Discovery: blind]\nquoted sample");
        assert.isTrue(yield* board.isPacket(checker.threadId));
        assert.isFalse(yield* board.isPacket(climber.threadId));
        yield* board.setBoard({ projectId, enabled: false });
        assert.isTrue(yield* board.isPacket(checker.threadId));
        assert.equal(discoveryPacket("[T3 Discovery: blind]\nCompute."), "blind");
        assert.equal(discoveryPacket("[T3 Discovery: director]\nReview."), "director");
        assert.equal(discoveryPacket("[T3 Discovery: worker]\nStart."), "worker");
      }).pipe(Effect.provide(layer)),
  );

  it.effect("preserves evidence without silently restarting old work or losing a manual hold", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const at = "2026-01-01T00:00:00.000Z";
      yield* sql`INSERT INTO tide_discovery_boards(project_id,enabled,updated_at)
        VALUES (${projectId},1,${at})`;
      const old = JSON.stringify({
        name: "Slow export",
        about: "What limits throughput?",
        ways: [{ name: "Streaming", note: "No improvement in a cold run." }],
      });
      yield* sql`INSERT INTO tide_discovery_ideas(project_id,idea_id,payload_json,created_at,updated_at)
        VALUES (${projectId},'exports',${old},${at},${at})`;
      yield* Research;
      const board = yield* DiscoveryBoard.DiscoveryBoard;
      const initial = yield* board.read(projectId);
      assert.isFalse(initial.engine.on);
      assert.strictEqual(initial.unsorted, 1);
      assert.strictEqual(initial.ideas[0]?.state, "set_aside");
      const input = { projectId, ideaId: "exports" };
      const archived = yield* board.archive({ ...input, query: "cold" });
      assert.strictEqual(archived.entries[0]?.title, "Streaming");
      assert.strictEqual(
        (yield* board.setBoard({ projectId, on: true }).pipe(Effect.flip)).reason,
        "no_researcher",
      );
      yield* board.steer({ ...input, action: "push", note: "New samples." });
      yield* TestClock.adjust("1 minute");
      yield* board.steer({ ...input, action: "set_aside", note: "Owner hold." });
      yield* board.setBoard({ projectId, enabled: false });
      yield* board.setBoard({ projectId, enabled: true });
      const detail = yield* board.idea(input);
      assert.strictEqual(detail.idea.ending?.reason, "Owner hold.");
      assert.strictEqual(detail.notes[0]?.text, "New samples.");
      assert.isUndefined(detail.idea.carried);
      assert.strictEqual((yield* board.archive(input)).entries.length, 1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("releases an idea only after all blocking needs have actual answers", () =>
    Effect.gen(function* () {
      const board = yield* boardOn;
      const store = yield* DiscoveryStore.DiscoveryStore;
      const { id } = yield* board.addIdea({ projectId, title: "Check exports" });
      const input = { projectId, ideaId: id };
      const saved = yield* store.idea(projectId, id);
      yield* store.saveIdea(projectId, { ...saved!, waiting: { on: "owner" }, state: "waiting" });
      for (const needId of ["a", "b"]) {
        yield* store.saveNeed(projectId, {
          id: needId,
          ideaId: id,
          blocks: true,
          kind: "access",
          what: needId,
          askedAt: saved!.createdAt,
        });
      }
      assert.strictEqual(
        (yield* board.steer({ ...input, action: "push" }).pipe(Effect.flip)).reason,
        "invalid",
      );
      yield* store.saveNeed(projectId, {
        id: "wish",
        ideaId: id,
        blocks: false,
        kind: "outside",
        what: "Nice to have",
        askedAt: saved!.createdAt,
      });
      const answer = { projectId, needId: "a", answer: "no" } as const;
      yield* board.answer(answer);
      assert.strictEqual((yield* board.idea(input)).idea.state, "waiting");
      assert.strictEqual((yield* board.answer(answer).pipe(Effect.flip)).reason, "not_found");
      const nav = yield* Stream.runHead(board.boards);
      assert.strictEqual(Option.getOrThrow(nav).boards[0]?.needsYou, 1);
      yield* board.answer({ ...answer, needId: "b", answer: "yes" });
      const detail = yield* board.idea(input);
      assert.strictEqual(detail.idea.state, "next");
      assert.deepEqual(
        detail.notes.map((note) => note.text),
        ["a No. Find another way.", "b Yes."],
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "turns a topic, one of its ideas and how many run at once up and down, and keeps words for other boards",
    () =>
      Effect.gen(function* () {
        const board = yield* boardOn;
        const { id } = yield* board.addIdea({
          projectId,
          title: "Factoring",
          area: "Math",
          level: 7,
        });
        const idea = { projectId, ideaId: id };
        yield* board.setBoard({ projectId, attention: { area: "Math", to: "off" } });
        assert.deepEqual((yield* board.read(projectId)).engine.attention, { Math: "off" });
        const up = yield* board.steer({ ...idea, action: "attention", attention: "all_in" });
        assert.strictEqual(up.attention, "all_in");
        const same = yield* board.steer({ ...idea, action: "attention", attention: null });
        assert.isUndefined(same.attention);
        yield* board.setBoard({ projectId, attention: { area: "Math", to: "normal" } });
        assert.isUndefined((yield* board.read(projectId)).engine.attention);

        const limits = Effect.fn(function* (input: { atOnce?: number; atMost?: number }) {
          yield* board.setBoard({ projectId, ...input });
          const { atOnce, atMost } = (yield* board.read(projectId)).engine;
          return [atOnce, atMost];
        });
        assert.deepEqual(yield* limits({ atOnce: 40 }), [24, 24]);
        assert.deepEqual(yield* limits({ atOnce: 40, atMost: 40 }), [40, 40]);
        assert.deepEqual(yield* limits({ atMost: 6 }), [6, 6]);

        const session = { threadId: climber.threadId, title: "Speed", model: "opus", board: idea };
        const said = { momentum: "steady", say: "It moves." } as const;
        const news = yield* board.say(
          { ...session, environmentId: EnvironmentId.make("here") },
          said,
        );
        assert.strictEqual(news?.heat, 3);
        assert.isUndefined(
          yield* board.say({ ...session, environmentId: EnvironmentId.make("away") }, said),
        );
        const kept = yield* board.updates([climber.threadId]);
        assert.deepEqual(
          kept.get(climber.threadId)?.map((update) => update.say),
          ["It moves."],
        );
        assert.strictEqual((yield* board.read(projectId)).news.length, 1);
        const nav = Option.getOrThrow(yield* Stream.runHead(board.boards));
        assert.strictEqual(nav.boards[0]?.latest?.say, "It moves.");
      }).pipe(Effect.provide(layer)),
  );

  it.effect("does not overwrite a concurrent add or start a board that was switched off", () =>
    Effect.gen(function* () {
      const board = yield* boardOn;
      yield* Effect.forEach(
        ["Speed?", "Speed!", "More speed"],
        (title) => board.addIdea({ projectId, title }),
        { concurrency: "unbounded" },
      );
      const ideas = (yield* board.read(projectId)).ideas;
      assert.strictEqual(new Set(ideas.map((idea) => idea.id)).size, 3);
      yield* board.setBoard({ projectId, enabled: false });
      assert.strictEqual(
        (yield* board.addIdea({ projectId, title: "Off" }).pipe(Effect.flip)).reason,
        "board_off",
      );
      yield* board.setBoard({ projectId, enabled: true });
      assert.strictEqual((yield* board.read(projectId)).ideas.length, 3);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("lists who is at work before every linked machine has answered", () => {
    const [awake, asleep] = [EnvironmentId.make("awake"), EnvironmentId.make("asleep")];
    const load = {
      cpuCount: 8,
      cpuUsedPercent: 50,
      memoryAvailableGb: 4,
      memoryTotalGb: 16,
    };
    return Effect.gen(function* () {
      const activity = yield* DiscoveryActivity.DiscoveryActivity;
      const seen = yield* Queue.unbounded<DiscoveryRunningResult>();
      yield* activity.watch(projectId).pipe(
        Stream.runForEach((result) => Queue.offer(seen, result)),
        Effect.forkScoped,
      );
      // Less in all than the sleeping machine is given to answer.
      yield* TestClock.adjust("250 millis").pipe(Effect.repeat({ times: 15 }));
      assert.deepEqual(yield* Queue.take(seen), { running: [], machines: [] });
      yield* TestClock.adjust("5 seconds");
      assert.deepEqual((yield* Queue.take(seen)).machines, [
        { cpuCount: 4, cpuUsedPercent: 25, memoryAvailableGb: 2, memoryTotalGb: 8 },
        { ...load, environmentId: awake },
      ]);
    }).pipe(
      Effect.provide(
        DiscoveryActivity.layer.pipe(
          Layer.provide(DiscoveryStore.layer),
          Layer.provide(
            Layer.mergeAll(
              Layer.mock(HostResources.HostResources)({
                read: Effect.succeed({
                  sampledAt: 0,
                  cpuCount: 4,
                  cpuUtilization: 0.25,
                  availableMemoryBytes: 2e9,
                  totalMemoryBytes: 8e9,
                }),
              }),
              Layer.mock(PeerLinks.PeerLinks)({
                names: Effect.succeed([
                  { environmentId: asleep, label: "Asleep" },
                  { environmentId: awake, label: "Awake" },
                ]),
              }),
              Layer.mock(PeerMcpClient.PeerMcpClient)({
                call: ({ environmentId }) =>
                  environmentId === asleep
                    ? Effect.never
                    : Effect.succeed({ machine: load } as never),
              }),
              Layer.mock(PeerThreadRelay.PeerThreadRelay)({}),
              Layer.mock(ThreadManagement.ThreadManagementService)({
                streamDomainEvents: Stream.never,
              }),
              NodeCrypto.layer,
            ),
          ),
          Layer.provideMerge(SqlitePersistence.layerMemory),
        ),
      ),
      Effect.scoped,
    );
  });
});
