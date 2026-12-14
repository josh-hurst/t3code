import { assert, describe, it } from "@effect/vitest";
import { DiscoveryIdeaId, ProjectId, RunId, ThreadId } from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as DateTime from "effect/DateTime";

import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as DiscoveryBoard from "./DiscoveryBoard.ts";
import { discoveryPacket } from "./DiscoveryAccess.ts";
import { linkedDirectory } from "./DiscoveryDirectory.ts";

const projectId = ProjectId.make("project:lab");
const ideaId = DiscoveryIdeaId.make("lower-bound");
const climber = { threadId: ThreadId.make("climber"), model: "model-a" };
const sameModel = { threadId: ThreadId.make("second"), model: "model-a" };
const checker = { threadId: ThreadId.make("checker"), model: "model-b" };

const sent = Ref.makeUnsafe<
  ReadonlyArray<{ readonly threadId: string; readonly text: string; readonly messageId: string }>
>([]);
/** What a thread's transcript holds, for the replies the board reads back out of it. */
const transcript = Ref.makeUnsafe<ReadonlyArray<Record<string, unknown>>>([]);

const settled = Ref.makeUnsafe<ReadonlyArray<string>>([]);
/** Side chats the board forked, which the thread store then knows as threads. */
const forks = Ref.makeUnsafe<ReadonlyArray<{ readonly source: string; readonly target: string }>>(
  [],
);
const launched = Ref.makeUnsafe<
  ReadonlyArray<{ readonly id?: string; readonly title: string; readonly text: string }>
>([]);
/** Threads the board put under another in the thread list. */
const nests = Ref.makeUnsafe<ReadonlyArray<{ readonly thread: string; readonly under: string }>>(
  [],
);

const layer = DiscoveryBoard.layer.pipe(
  Layer.provide(
    Layer.mock(ThreadLaunch.ThreadLaunchService)({
      launch: (input) =>
        Ref.update(launched, (all) => [
          ...all,
          {
            ...(input.threadId && { id: input.threadId }),
            title: input.title,
            text: input.initialMessage?.text ?? "",
          },
        ]).pipe(Effect.as({ threadId: input.threadId ?? ThreadId.make("night-deputy") } as never)),
    }),
  ),
  Layer.provide(
    Layer.mock(ThreadManagement.ThreadManagementService)({
      // Old threads by id: the board takes each one's model from here, never from the importer.
      getThreadShell: (threadId) => {
        const shell = (model: string, parentThreadId: string | null) =>
          ({ modelSelection: { model }, lineage: { parentThreadId } }) as never;
        const forked = Ref.getUnsafe(forks).find((fork) => fork.target === threadId);
        if (forked !== undefined) {
          return Effect.succeed({
            id: threadId,
            projectId,
            title: "Side chat",
            modelSelection: { model: "model-a" },
            lineage: {
              parentThreadId: forked.source,
              relationshipToParent: "fork",
              sideChat: true,
            },
            archivedAt: null,
            activeRunId: null,
          } as never);
        }
        return Effect.succeed(
          threadId === "old-climb"
            ? shell("model-a", null)
            : threadId === "old-check"
              ? shell("model-b", null)
              : threadId === "second"
                ? shell("model-a", "checker")
                : threadId.startsWith("night-") ||
                    Ref.getUnsafe(launched).some((row) => row.id === threadId)
                  ? ({
                      projectId,
                      title: threadId,
                      modelSelection: { model: "model-a" },
                      // A delegated task is a sub-thread of the thread that started it.
                      lineage: threadId.startsWith("night-proof-")
                        ? { parentThreadId: "night-deputy", relationshipToParent: "subagent" }
                        : threadId === "night-delegate"
                          ? { parentThreadId: "night-lead", relationshipToParent: "subagent" }
                          : { parentThreadId: null, relationshipToParent: null },
                      archivedAt: null,
                      activeRunId: threadId === "night-busy" ? "run:still-going" : null,
                    } as never)
                  : null,
        );
      },
      listAppOwnedChildThreadIds: () => Effect.succeed([]),
      dispatch: (command) =>
        (command.type === "thread.fork"
          ? Ref.update(forks, (all) => [
              ...all,
              { source: command.sourceThreadId, target: command.targetThreadId },
            ])
          : command.type === "thread.nest"
            ? Ref.update(nests, (all) => [
                ...all,
                { thread: command.threadId, under: command.parentThreadId ?? "" },
              ])
            : Effect.void
        ).pipe(Effect.as({ sequence: 1 } as never)),
      settleThread: (input) =>
        Ref.update(settled, (all) => [...all, input.threadId]).pipe(
          Effect.as({ settlesWhenTurnEnds: true } as const),
        ),
      getProjectThreadRecords: () =>
        Effect.map(Ref.get(transcript), (messages) => ({ messages }) as never),
      sendToThread: (input) =>
        Ref.update(sent, (all) => [
          ...all,
          { threadId: input.threadId, text: input.text, messageId: input.messageId },
        ]).pipe(Effect.as({ threadId: input.threadId } as never)),
    }),
  ),
  Layer.provide(SecureRandom.layerWebCrypto),
  Layer.provideMerge(SqlitePersistence.layerMemory),
);

const boardOn = Effect.gen(function* () {
  const board = yield* DiscoveryBoard.DiscoveryBoard;
  yield* board.setEnabled({ projectId, enabled: true });
  return board;
});

describe("DiscoveryBoard", () => {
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
        yield* board.setEnabled({ projectId, enabled: false });
        assert.isTrue(yield* board.isPacket(checker.threadId));
        assert.equal(discoveryPacket("[T3 Discovery: blind]\nCompute."), "blind");
        assert.equal(discoveryPacket("[T3 Discovery: director]\nReview."), "director");
        assert.equal(discoveryPacket("[T3 Discovery: worker]\nStart."), "worker");
      }).pipe(Effect.provide(layer)),
  );

  it.effect("groups only assigned work, old standalone roots and their research descendants", () =>
    Effect.gen(function* () {
      const board = yield* boardOn;
      const sql = yield* SqlClient.SqlClient;
      const row = (
        id: string,
        parent: string | null = null,
        relation: "fork" | "subagent" | null = null,
        sideChat = false,
      ) => {
        const data = {
          lineage: {
            rootThreadId: parent ?? id,
            parentThreadId: parent,
            relationshipToParent: relation,
            sideChat,
          },
          modelSelection: { model: "reader" },
          settledAt: id === "legacy" ? "2026-05-01T10:02:00Z" : null,
          settledOverride: id === "legacy" ? "settled" : null,
        };
        return sql`INSERT INTO orchestration_v2_projection_threads(
          thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
          created_at, updated_at, payload_json)
          VALUES (${id},${projectId},'Site 17','codex','full-access','default','1','2',${JSON.stringify(data)})`;
      };
      const prompt = (id: string, at: string, text: string) => sql`
        INSERT INTO orchestration_v2_projection_messages(message_id, thread_id, role, streaming, created_at, updated_at, payload_json)
        VALUES (${id + at}, ${id}, 'user', 0, ${at}, ${at}, ${JSON.stringify({ text })})`;
      yield* row("legacy");
      yield* row("other");
      yield* row("worker", "legacy", "subagent");
      yield* row("chat", "legacy", "fork", true);
      yield* row("code", "legacy", "fork");
      const order =
        "You are the coordinator of one hill climb in this project. The climb's slug is site17.";
      yield* prompt("legacy", "1", order);
      yield* prompt("other", "1", "Build the ordinary app.");
      yield* prompt("other", "2", order);
      const nav = (yield* board.boards).navigation?.[0];
      assert.equal(nav?.total, 3);
      assert.deepEqual(nav?.settledRoots, [
        { id: ThreadId.make("legacy"), at: "2026-05-01T10:02:00Z" },
      ]);
      assert.sameMembers([...(nav?.roots ?? [])], ["legacy", "chat"]);
      const { threads } = yield* board.directory(projectId);
      assert.sameMembers(
        threads.map(({ id }) => id),
        ["legacy", "worker", "chat"],
      );
      assert.deepInclude(
        threads.find((t) => t.id === "legacy"),
        { role: "standalone", settled: true, model: "reader" },
      );
      assert.equal(threads.find((t) => t.id === "chat")?.role, "side_chat");
      assert.equal(threads.find((t) => t.id === "worker")?.parentId, "legacy");
      yield* row("historical");
      yield* row("neighbor");
      yield* sql`UPDATE orchestration_v2_projection_threads SET project_id='other' WHERE thread_id IN ('historical','neighbor')`;
      yield* sql`INSERT INTO tide_discovery_goal_threads VALUES (${projectId},'historical','goal')`;
      assert.sameMembers(
        (yield* board.directory(projectId)).threads.map((t) => t.id),
        ["legacy", "worker", "chat", "historical"],
      );
      assert.equal((yield* board.boards).navigation?.[0]?.total, 3);

      const receipt = (
        id: string,
        remote: string,
        at: string,
        parent = "legacy",
        prompt = "",
      ) => sql`
        INSERT INTO orchestration_v2_projection_subagents(
          subagent_id,thread_id,parent_node_id,provider,origin,status,started_at,completed_at,updated_at,
          payload_json,driver,provider_instance_id,completion_delivery_state)
        VALUES (${id},${parent},'root','remote','app_owned','completed',${at},${at},${at},
          ${JSON.stringify({
            remoteChild: { environmentId: "desktop", threadId: remote, label: "Windows" },
            prompt,
            title: id,
            result: "private result",
          })},'remote','codex','acknowledged')`;
      yield* receipt("node:remote-delegate%3Adiscovery-1", "first", "1");
      yield* receipt("node:remote-followup%3Aone", "first", "2");
      yield* receipt("node:second", "second", "2", "worker", "[T3 Discovery: worker] Repeat");
      yield* receipt("node:test", "test", "3");
      yield* receipt("node:remote-delegate%3Adiscovery-2", "outside", "3", "other");
      const offline = (yield* board.directory(projectId, true)).linked ?? [];
      assert.deepEqual(
        offline.map((t) => [t.id, t.status]),
        [
          ["first", "unknown"],
          ["second", "unknown"],
        ],
      );
      const connected = (active: ReadonlyArray<string>) =>
        linkedDirectory(sql, projectId, new Set(threads.map((t) => t.id)), {
          call: ({ tool, arguments: args, success }) => {
            assert.equal(tool, "t3_thread_list");
            const cursor = Number(args.cursor);
            const live = active.slice(cursor, cursor + 1);
            return Effect.succeed(
              Schema.decodeSync(success)({
                threads: live.map((threadId) => ({
                  threadId,
                  title: "Current",
                  model: "reader",
                  status: "running",
                  updatedAt: "2026-12-12T12:00:00Z",
                })),
                nextCursor: cursor + 1 < active.length ? cursor + 1 : null,
              }),
            );
          },
        });
      const live = yield* connected(["first", "unrelated", "second"]);
      assert.deepEqual(
        live.map((t) => [t.id, t.parentId, t.status]),
        [
          ["first", "legacy", "running"],
          ["second", "worker", "running"],
        ],
      );
      assert.notInclude(JSON.stringify(live), "private result");
      assert.deepEqual(
        (yield* connected(["second"])).map((t) => t.status),
        ["finished", "running"],
      );
      assert.equal((yield* connected([]))[0]?.title, "node:remote-delegate%3Adiscovery-1");
      const root = {
        id: ThreadId.make("first"),
        status: "running" as const,
        model: "reader",
        title: "Trial",
        updatedAt: "2026-12-12T12:00:00Z",
        pending: false,
      };
      const tree = yield* linkedDirectory(
        sql,
        projectId,
        new Set(threads.map((t) => t.id)),
        undefined,
        {
          directory: ({ roots }) => {
            assert.sameMembers([...roots], ["first", "second"]);
            return Effect.succeed([
              { ...root, id: ThreadId.make("child"), parentId: root.id },
              root,
              { ...root, id: ThreadId.make("other") },
            ]);
          },
        },
      );
      assert.deepEqual(
        tree.map((t) => [t.id, t.parentEnvironmentId, t.status]),
        [
          ["first", undefined, "running"],
          ["second", undefined, "unknown"],
          ["child", "desktop", "running"],
        ],
      );
      assert.deepEqual(yield* board.missions(projectId), { source: "unpaired" });
      yield* board.setEnabled({ projectId, enabled: false });
      assert.isTrue(yield* Effect.isFailure(board.directory(projectId)));
      assert.isTrue(yield* Effect.isFailure(board.missions(projectId)));
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "scopes agent snapshots, drops unchanged data and reports removals without exposing other work",
    () =>
      Effect.gen(function* () {
        const board = yield* boardOn;
        const worker = { ...sameModel, worker: true };
        yield* board.writeBrief({
          projectId,
          caller: climber,
          name: "Sizing",
          goal: "Measure the loss.",
        });
        yield* board.writeBrief({
          projectId,
          caller: checker,
          name: "Second",
          goal: "Separate goal.",
        });
        yield* board.writeIdea({
          projectId,
          caller: climber,
          ideaId,
          headline: "Earlier result",
          about: "Unredacted history",
        });
        const own = DiscoveryIdeaId.make("own-case");
        yield* board.writeIdea({ projectId, caller: worker, ideaId: own, headline: "Working" });
        yield* board.ask({
          projectId,
          caller: climber,
          ideaId,
          kind: "decision",
          question: "Keep checking?",
          options: ["Use a longer pass", "Pause"],
        });
        const first = yield* board.agentFeed(projectId, climber, {});
        assert.equal(first.role, "lead");
        assert.equal(first.ideas.length, 1);
        assert.notInclude(JSON.stringify(first), "Unredacted history");
        assert.equal(first.decisions[0]?.question, "Keep checking?");
        assert.notInclude(JSON.stringify(first), "Use a longer pass");
        assert.notInclude(JSON.stringify(first), "Separate goal.");
        const delta = yield* board.agentFeed(projectId, climber, { since: first.cursor! });
        assert.isTrue(delta.delta);
        assert.deepEqual(delta.ideas, []);
        assert.deepEqual(delta.goals, []);
        const scoped = yield* board.agentFeed(projectId, worker, {
          detail: "full",
          since: delta.cursor!,
        });
        assert.isFalse(scoped.delta);
        assert.deepEqual(
          scoped.ideas.map((row) => row.id),
          [own],
        );
        assert.notInclude(JSON.stringify(scoped), "Earlier result");
        assert.equal(
          (yield* board
            .writeIdea({ projectId, caller: worker, ideaId, name: "Overwrite" })
            .pipe(Effect.flip)).reason,
          "not_found",
        );
        const details = yield* board.agentFeed(projectId, climber, { ideaId });
        assert.include(JSON.stringify(details), "Unredacted history");
        assert.include(JSON.stringify(details), "Use a longer pass");
        yield* board.writeIdea({
          projectId,
          caller: climber,
          ideaId,
          end: { how: "killed", evidence: "test", reason: "Falsified." },
        });
        const next = yield* board.agentFeed(projectId, climber, { since: delta.cursor! });
        assert.include(next.removed, "ideas/lower-bound");
        assert.equal(next.ended[0]?.reason, "Falsified.");
        const old = yield* board.agentFeed(projectId, climber, { since: first.cursor! });
        assert.isFalse(old.delta);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "updates five independent assessments without certifying, restarting or changing an owner hold",
    () =>
      Effect.gen(function* () {
        const board = yield* boardOn;
        const request = { projectId, ideaId, caller: climber };
        yield* board.writeIdea({
          ...request,
          assessment: {
            validity: { summary: "Repeated. Earlier result visible.", source: "raw/2" },
            magnitude: { summary: "One additional case." },
            applicability: { summary: "Simulation only." },
            commercial: { summary: "Pricing untested." },
            potential: { summary: "Try a larger sample." },
          },
        });
        const changed = yield* board.writeIdea({
          ...request,
          headline: "Two runs",
          assessment: { validity: { summary: "Exposed repeat excluded." } },
          clearAssessment: ["commercial"],
        });
        assert.equal(changed.idea.assessment?.validity?.summary, "Exposed repeat excluded.");
        assert.isUndefined(changed.idea.assessment?.commercial);
        assert.equal(changed.idea.assessment?.magnitude?.summary, "One additional case.");
        assert.isFalse(changed.idea.effort.checkedByOther);
        const sync = {
          ...request,
          evidenceOnly: true,
          assessment: { magnitude: { summary: "One out of 51", source: "raw/score" } },
        };
        yield* board.writeIdea(sync);
        yield* board.writeIdea(sync);
        const latest = yield* board.read(projectId);
        assert.equal(latest.updates?.filter((u) => u.kind === "evidence").length, 1);
        assert.equal(latest.ideas[0]?.effort.attempts, 0);
        assert.equal(latest.ideas[0]?.headline, "Two runs");
        yield* board.writeIdea({
          ...sync,
          evidenceOutcome: "failed_check",
          assessment: {
            validity: { summary: "The repeat failed the control.", source: "repeat/RESULT.md" },
          },
        });
        const reversal = yield* board.read(projectId);
        assert.equal(reversal.updates?.[0]?.kind, "failed_check");
        assert.isTrue(reversal.updates?.find((x) => x.kind === "evidence")?.superseded);
        assert.equal(reversal.ideas[0]?.status, latest.ideas[0]?.status);
        yield* board.writeIdea({
          ...sync,
          assessment: { commercial: { summary: "Market unknown", source: "survey" } },
        });
        const qualified = yield* board.read(projectId);
        assert.isUndefined(qualified.updates?.find((x) => x.kind === "failed_check")?.superseded);
        yield* board.writeIdea({
          ...sync,
          evidenceOutcome: "target",
          assessment: {
            validity: { summary: "Independent recheck passed.", source: "recheck" },
            magnitude: { summary: "Confirmed 15 with a target of 12.", source: "scorer" },
          },
        });
        const recovery = yield* board.read(projectId);
        assert.equal(recovery.updates?.[0]?.kind, "target");
        assert.equal(recovery.updates?.[0]?.after, "Confirmed 15 with a target of 12.");
        assert.isTrue(recovery.updates?.find((x) => x.kind === "failed_check")?.superseded);
        assert.isFalse(recovery.ideas[0]?.effort.checkedByOther);
        assert.notEqual(recovery.ideas[0]?.status, "win");
        yield* board.setIdea({
          projectId,
          ideaId,
          action: "shelve",
          note: "Hold pending more cases.",
        });
        const reviewed = yield* board.writeIdea({
          ...request,
          assessment: { potential: { summary: "New sample found." } },
        });
        assert.equal(reviewed.idea.assessment?.potential?.summary, "New sample found.");
        const late = yield* board.writeIdea({ ...request, attempt: { way: "Delayed result" } });
        assert.equal(late.idea.ending?.reason, "Hold pending more cases.");
        assert.equal(late.idea.effort.attempts, 0);
        assert.deepEqual((yield* board.read(projectId)).ideas, []);
        yield* board.setIdea({ projectId, ideaId, action: "reopen" });
        assert.equal(
          (yield* board.read(projectId)).ideas[0]?.assessment?.potential?.summary,
          "New sample found.",
        );
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "runs one fresh independent review per interval and sends its report only to the owner",
    () =>
      Effect.gen(function* () {
        const board = yield* boardOn;
        const lead = { ...climber, threadId: ThreadId.make("night-advisor") };
        const request = { projectId, caller: lead, ideaId };
        yield* board.writeBrief({
          projectId,
          caller: lead,
          name: "Bounds",
          goal: "Resolve the final gap.",
        });
        yield* board.writeIdea({ ...request, headline: "10%" });
        yield* board.writeIdea({
          ...request,
          ideaId: "archived",
          end: { how: "killed", evidence: "test", reason: "Counterexample on case 4." },
        });
        const before = (yield* Ref.get(launched)).length;
        const messages = (yield* Ref.get(sent)).length;
        yield* board.setEnabled({ projectId, enabled: true, reviewEvery: 10 });
        for (let n = 0; n < 10; n++) {
          yield* board.writeIdea({
            ...request,
            attempt: { way: "Search" },
            finding: "Tighter bound " + n,
          });
        }
        const after = yield* board.read(projectId);
        assert.isUndefined((yield* board.readForAgent(projectId, lead)).board.director);
        const threadId = after.director!.active!;
        assert.isDefined(threadId);
        const review = (yield* Ref.get(launched)).at(-1)!;
        assert.include(review.text, "[T3 Discovery: director]");
        assert.include(review.text, "Counterexample on case 4.");
        assert.include(review.text, "Resolve the final gap.");
        yield* board.setEnabled({ projectId, enabled: true, reviewNow: true });
        assert.equal((yield* Ref.get(launched)).length, before + 1);
        const runId = RunId.make("review:complete");
        yield* Ref.set(transcript, [{ runId, role: "assistant", text: "Check symmetry first." }]);
        yield* board.threadStopped({ threadId, runId, outcome: "completed" });
        const report = (yield* board.read(projectId)).director!;
        assert.equal(report.reports[0]?.text, "Check symmetry first.");
        assert.isUndefined(report.active);
        assert.equal((yield* Ref.get(sent)).length, messages);
        assert.notInclude(
          JSON.stringify(yield* board.agentFeed(projectId, lead, { detail: "full" })),
          "Check symmetry first.",
        );
        yield* board.setEnabled({ projectId, enabled: true, reviewEvery: 0, reviewNow: true });
        const fresh = (yield* board.read(projectId)).director!.active!;
        assert.notEqual(fresh, threadId);
        assert.notInclude((yield* Ref.get(launched)).at(-1)!.text, "Check symmetry first.");
        yield* board.threadStopped({
          threadId: fresh,
          runId: RunId.make("cancelled"),
          outcome: "interrupted",
        });
        const stopped = (yield* board.read(projectId)).director!;
        assert.isUndefined(stopped.active);
        assert.isTrue(stopped.failed);
        assert.equal(stopped.every, 0);
        assert.equal(stopped.reports.length, 1);
        yield* Ref.set(transcript, []);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("holds a stop for the owner while a way is not run dry", () =>
    Effect.gen(function* () {
      const board = yield* boardOn;
      yield* board.writeIdea({
        projectId,
        caller: climber,
        ideaId,
        name: "Lower bound",
        ways: [{ name: "Small case first" }],
        attempt: { way: "Join two halves" },
      });
      const stopped = yield* board.writeIdea({
        projectId,
        caller: climber,
        ideaId,
        end: { how: "killed", evidence: "argument", reason: "The wall looks real." },
      });
      // An argument kills nothing, and one attempt is not a way run dry.
      assert.isUndefined(stopped.idea.ending);
      assert.equal(stopped.idea.status, "waiting_on_you");
      const [decision] = (yield* board.read(projectId)).decisions;
      assert.deepEqual(decision?.options, ["Push harder", "Let it stop"]);
      assert.isTrue(decision?.heldStop);
      const skipped = yield* board
        .answerDecision({ projectId, decisionId: decision!.id, handled: true })
        .pipe(Effect.flip);
      assert.equal(skipped.reason, "not_found");
      const agentClosure = yield* board
        .ask({
          kind: "decided",
          projectId,
          caller: climber,
          text: "Stop here.",
          answers: decision!.id,
        })
        .pipe(Effect.flip);
      assert.equal(agentClosure.reason, "not_found");
      assert.isTrue((yield* board.read(projectId)).decisions[0]?.heldStop);

      yield* board.answerDecision({ projectId, decisionId: decision!.id, option: 0 });
      const pushed = yield* board.read(projectId);
      assert.equal(pushed.ideas[0]?.status, "slow");
      assert.deepEqual(pushed.decisions, []);
      assert.equal((yield* Ref.get(sent)).at(-1)?.threadId, climber.threadId);

      yield* board.writeIdea({
        projectId,
        caller: climber,
        ideaId,
        end: { how: "shelved", reason: "Out of ideas." },
      });
      const [again] = (yield* board.read(projectId)).decisions;
      yield* board.ask({
        projectId,
        caller: climber,
        ideaId,
        kind: "decision",
        question: "Try the next pass?",
        options: ["Try", "Wait"],
      });
      yield* board.answerDecision({ projectId, decisionId: again!.id, option: 1 });
      const shelved = yield* board.read(projectId);
      assert.deepEqual(shelved.ideas, []);
      assert.deepEqual(shelved.decisions, []);
      assert.equal(shelved.ended.shelved, 1);
      const ended = yield* board.listEnded({ projectId });
      assert.equal(ended.ideas[0]?.ending?.reason, "Out of ideas.");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("ends an idea only on the evidence it has", () =>
    Effect.gen(function* () {
      const board = yield* boardOn;
      const how = (id: string, write: Partial<DiscoveryBoard.DiscoveryIdeaWrite>) =>
        board
          .writeIdea({ projectId, caller: climber, ideaId: DiscoveryIdeaId.make(id), ...write })
          .pipe(Effect.map((result) => result.idea.ending?.how));

      // Never tried and argued away: it stays on the shelf as untested, not killed.
      assert.equal(
        yield* how("argued", { end: { how: "killed", evidence: "argument", reason: "Unlikely." } }),
        "untested",
      );
      const tested = DiscoveryIdeaId.make("tested");
      const ask = (question: string) =>
        board.ask({
          projectId,
          caller: climber,
          ideaId: tested,
          kind: "decision",
          question,
          options: ["Go", "Wait"],
        });
      const old = yield* ask("Scale up the search?");
      assert.equal(
        yield* how("tested", {
          attempt: { way: "Full search", closes: "test" },
          end: { how: "killed", evidence: "test", reason: "289 of 289 fail." },
        }),
        "killed_by_test",
      );
      assert.deepEqual((yield* board.read(projectId)).decisions, []);
      const stale = yield* board
        .answerDecision({ projectId, decisionId: old.id, option: 0 })
        .pipe(Effect.flip);
      assert.equal(stale.reason, "not_found");
      yield* TestClock.adjust("1 second");
      const followUp = yield* ask("Keep the counterexamples?");
      yield* TestClock.adjust("1 second");
      yield* how("tested", {
        evidenceOnly: true,
        assessment: { validity: { summary: "Counterexamples confirmed.", source: "data" } },
      });
      assert.deepEqual(
        (yield* board.read(projectId)).decisions.map((item) => item.id),
        [followUp.id],
      );
      yield* board.setIdea({ projectId, ideaId: tested, action: "reopen" });
      assert.deepEqual(
        (yield* board.read(projectId)).decisions.map((item) => item.id),
        [old.id, followUp.id],
      );
      assert.equal(
        yield* how("known", {
          end: { how: "ruled_out", evidence: "source", reason: "Published in 2019." },
        }),
        "ruled_out_by_source",
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("shows a win only after a different model checked it", () =>
    Effect.gen(function* () {
      const board = yield* boardOn;
      const claimed = yield* board.writeIdea({
        projectId,
        caller: climber,
        ideaId,
        status: "win",
        attempt: { way: "Comb construction", closes: "test" },
      });
      assert.equal(claimed.idea.status, "closer");

      // A second thread on the same model is not an independent check.
      const echoed = yield* board.writeIdea({
        projectId,
        caller: sameModel,
        ideaId,
        check: true,
        status: "win",
        end: { how: "won", reason: "Beat the record." },
      });
      assert.equal(echoed.idea.status, "closer");
      assert.isUndefined(echoed.idea.ending);
      assert.deepEqual(
        (yield* board.read(projectId)).updates?.map((update) => update.kind),
        ["opened"],
      );

      const checked = yield* board.writeIdea({
        projectId,
        caller: checker,
        ideaId,
        check: true,
        status: "win",
      });
      assert.equal(checked.idea.status, "win");
      assert.deepEqual(checked.idea.effort, {
        threads: 3,
        models: 2,
        attempts: 1,
        checkedByOther: true,
      });
      yield* board.writeIdea({
        projectId,
        caller: checker,
        ideaId,
        end: { how: "won", reason: "Beat the record." },
      });
      const won = yield* board.read(projectId);
      assert.deepEqual(won.ideas, []);
      const announcement = won.updates?.[0];
      assert.isDefined(announcement);
      const highlight = (yield* board.boards).highlights?.[0];
      assert.equal(highlight?.win, announcement.sequence);
      assert.deepEqual(highlight?.wins, [announcement.sequence]);
      assert.deepEqual(
        won.updates?.map((update) => update.kind),
        ["win", "opened"],
      );
      const followUp = yield* board.writeIdea({
        projectId,
        caller: climber,
        ideaId,
        evidenceOnly: true,
        evidenceOutcome: "failed_check",
        assessment: { validity: { summary: "Follow-up exposed.", source: "repeat/2" } },
      });
      assert.equal(followUp.idea.ending?.how, "won");
      const updated = yield* board.read(projectId);
      assert.deepEqual(updated.ideas, []);
      assert.deepInclude(updated.updates?.[0], {
        kind: "failed_check",
        how: "won",
        after: "Follow-up exposed.",
      });
      assert.isTrue(updated.updates?.[1]?.superseded);
      assert.equal((yield* board.boards).highlights?.[0]?.win, 0);
      assert.equal((yield* board.listEnded({ projectId, ideaId })).ideas[0]?.ending?.how, "won");
      yield* board.setIdea({ projectId, ideaId, action: "reopen" });
      assert.equal((yield* board.read(projectId)).updates?.[0]?.kind, "reopened");
      assert.deepEqual((yield* board.boards).highlights, []);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "keeps a reported gain through a burst of activity without celebrating rewrites or failed checks",
    () =>
      Effect.gen(function* () {
        const board = yield* boardOn;
        const write = (fields: Partial<DiscoveryBoard.DiscoveryIdeaWrite>) =>
          board.writeIdea({ projectId, caller: climber, ideaId, ...fields });
        yield* write({ name: "Lower bound", headline: "Eight" });
        yield* write({ headline: "8 of 10", status: "closer" });
        // A new idea is news once; rewording its headline with no attempt is not.
        assert.deepEqual(
          (yield* board.read(projectId)).updates?.map((update) => update.kind),
          ["opened"],
        );
        const attempt = { way: "Split in two" };
        yield* write({
          attempt,
          status: "closer",
          headline: "9 of 10",
          detail: "One case remains.",
        });
        yield* write({ attempt, status: "closer", headline: "9 of 10" });
        const recent = (yield* board.read(projectId)).updates;
        assert.deepInclude(recent?.[1], {
          kind: "gain",
          before: "8 of 10",
          after: "9 of 10",
          note: "One case remains.",
        });
        assert.equal(recent?.[0]?.kind, "attempt");
        assert.equal((yield* board.boards).highlights?.[0]?.progress, recent?.[1]?.sequence);
        yield* write({
          attempt,
          headline: "First bound holds in all ten cases",
          status: "waiting_on_other",
          finding: "The split closes all ten cases. An independent rerun is pending.",
        });
        for (let i = 0; i < 25; i++) yield* write({ attempt });
        const finding = (yield* board.read(projectId)).updates?.find((u) => u.kind === "finding");
        assert.equal(
          finding?.after,
          "The split closes all ten cases. An independent rerun is pending.",
        );
        assert.equal((yield* board.boards).highlights?.[0]?.progress, finding?.sequence);
        yield* write({
          caller: checker,
          check: true,
          status: "blocked",
          headline: "Counterexample",
        });
        const updates = (yield* board.read(projectId)).updates ?? [];
        assert.deepInclude(updates[0], { kind: "blocked", after: "Counterexample" });
        assert.isBelow(updates.length, 25);
        assert.deepEqual(
          updates.filter((update) => update.kind !== "attempt").map((update) => update.kind),
          ["blocked", "finding", "gain"],
        );
        assert.equal((yield* board.boards).highlights?.[0]?.blocked, updates[0]?.sequence);
        const falseWin = yield* write({ status: "win" });
        assert.isFalse(falseWin.idea.effort.checkedByOther);
        assert.equal(falseWin.idea.status, "closer");
        assert.deepEqual((yield* board.boards).highlights, []);
        yield* write({ breakthrough: true, finding: "Just a rewritten note." });
        assert.equal((yield* board.read(projectId)).updates?.[0]?.kind, "unblocked");
        yield* write({
          attempt,
          status: "closer",
          headline: "10 of 10",
          breakthrough: true,
          finding: "The split now covers the last previously unreachable case.",
        });
        const major = (yield* board.read(projectId)).updates?.[0];
        assert.equal(major?.kind, "breakthrough");
        yield* write({ attempt, breakthrough: true, finding: major?.after });
        assert.equal((yield* board.read(projectId)).updates?.[0]?.kind, "attempt");
        assert.equal((yield* board.boards).highlights?.[0]?.breakthrough, major?.sequence);
        // The target can be confirmed after the score was posted, without a new headline.
        yield* write({ barMet: true });
        const target = (yield* board.read(projectId)).updates?.[0];
        assert.deepInclude(target, { kind: "target", after: "10 of 10" });
        yield* write({ barMet: true, headline: "Meets the full target" });
        assert.equal((yield* board.read(projectId)).updates?.[0]?.sequence, target?.sequence);
        yield* write({ caller: checker, check: true, status: "win" });
        const confirmed = (yield* board.read(projectId)).updates;
        assert.equal(confirmed?.[0]?.kind, "win");
        assert.isTrue(confirmed?.find((item) => item.kind === "target")?.superseded);
        yield* write({ attempt, status: "win" });
        const withdrawn = (yield* board.read(projectId)).updates;
        assert.equal(withdrawn?.[0]?.kind, "setback");
        assert.isTrue(withdrawn?.[1]?.superseded);
        assert.deepEqual((yield* board.boards).highlights, []);
      }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "accepts a blind verifier's first verdict once, only for the unchanged assignment",
    () =>
      Effect.gen(function* () {
        const board = yield* boardOn;
        const sql = yield* SqlClient.SqlClient;
        const lead = { threadId: ThreadId.make("night-lead"), model: "model-a" };
        yield* board.writeBrief({
          projectId,
          caller: lead,
          goal: "Prove the bound.",
          name: "Night",
        });
        yield* board.tell({ projectId, caller: lead, text: "Check it independently." });
        const deputy = ThreadId.make("night-deputy");
        const write = { projectId, caller: lead, ideaId, attempt: { way: "Enumeration" } };
        yield* board.writeIdea(write);
        assert.isFalse(yield* board.canDispatch(projectId, deputy, false, [ideaId], lead.model));
        assert.isTrue(yield* board.canDispatch(projectId, deputy, false, [ideaId], checker.model));
        const bind = Effect.fnUntraced(function* (n: number) {
          yield* TestClock.adjust("1 second");
          const at = DateTime.formatIso(yield* DateTime.now);
          const id = ThreadId.make("night-proof-" + n);
          const run = RunId.make("proof-" + n);
          const body = JSON.stringify({
            text: "Act as the research sub-agent for this task.\n\n[T3 Discovery: verifier]\nCount cases.",
          });
          yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
          VALUES(${id},${id},${run},'user',0,${at},${at},${body})`;
          yield* board.dispatched(projectId, { threadId: id, model: checker.model }, [ideaId]);
          yield* TestClock.adjust("1 second");
          return {
            childThreadId: id,
            latestTerminalRunId: run,
            executedModel: checker.model,
            summary:
              "BLIND: CLEAN\nCHECK: SUPPORTED\nOBSERVATION: All six cases passed.\nSOURCE: raw/log",
          };
        });
        const early = yield* bind(1);
        yield* board.writeIdea({ ...write, headline: "A seventh case" });
        assert.equal(yield* board.verify(projectId, deputy, early), "stale");
        const receipt = yield* bind(2);
        for (const invalid of [
          { executedModel: lead.model },
          { latestTerminalRunId: early.latestTerminalRunId },
          { summary: receipt.summary.replace("CLEAN", "EXPOSED") },
          { summary: "BLIND: CLEAN\nCHECK: SUPPORTED" },
        ]) {
          assert.equal(
            yield* board.verify(projectId, deputy, { ...receipt, ...invalid }),
            "excluded",
          );
        }
        assert.equal(
          yield* board.verify(projectId, deputy, {
            ...receipt,
            summary: receipt.summary.replace("SUPPORTED", "INCONCLUSIVE"),
          }),
          "inconclusive",
        );
        assert.isFalse((yield* board.read(projectId)).ideas[0]?.effort.checkedByOther);
        assert.equal(yield* board.verify(projectId, deputy, receipt), "supported");
        assert.equal(yield* board.verify(projectId, deputy, receipt), "supported");
        const verified = yield* board.read(projectId);
        assert.lengthOf(verified.updates?.filter((x) => x.kind === "finding") ?? [], 1);
        assert.isTrue(verified.ideas[0]?.effort.checkedByOther);
        assert.notEqual(verified.ideas[0]?.status, "win");
        assert.equal(verified.ideas[0]?.threadId, lead.threadId);
        const evidence = {
          projectId,
          ideaId,
          caller: lead,
          evidenceOnly: true,
          assessment: {
            validity: {
              summary: "Evidence missing at raw/log. Restore the original.",
              source: "receipts",
            },
          },
          evidenceOutcome: "withdrawn" as const,
        };
        yield* board.writeIdea(evidence);
        yield* board.writeIdea(evidence);
        const unsupported = yield* board.read(projectId);
        assert.lengthOf(unsupported.updates?.filter((u) => u.kind === "withdrawn") ?? [], 1);
        assert.isTrue(unsupported.updates?.find((u) => u.kind === "finding")?.superseded);
        assert.isFalse(unsupported.ideas[0]?.effort.checkedByOther);
        assert.equal(unsupported.ideas[0]?.status, "blocked");
        assert.equal(yield* board.verify(projectId, deputy, receipt), "stale");
        assert.isFalse(yield* board.canDispatch(projectId, deputy, false, [ideaId]));
        assert.include(
          (yield* board.dispatchableIdeas(projectId, deputy))?.heldIdeas ?? [],
          ideaId,
        );
        yield* board.writeIdea({
          ...evidence,
          evidenceOutcome: undefined,
          assessment: { validity: { summary: "A new assertion", source: "note" } },
        });
        assert.isFalse(yield* board.canDispatch(projectId, deputy, false, [ideaId]));
        yield* board.writeIdea({
          ...evidence,
          managedEvidence: true,
          evidenceOutcome: undefined,
          assessment: {
            validity: { summary: "Original restored and rechecked.", source: "raw/log" },
          },
        });
        const restored = yield* board.read(projectId);
        assert.isUndefined(restored.ideas[0]?.withdrawn);
        assert.isTrue(restored.updates?.find((u) => u.kind === "withdrawn")?.superseded);
        assert.isTrue(yield* board.canDispatch(projectId, deputy, false, [ideaId]));
        const failed = yield* bind(3);
        assert.equal(
          yield* board.verify(projectId, deputy, {
            ...failed,
            summary: failed.summary
              .replace("SUPPORTED", "REFUTED")
              .replace("All six cases passed.", "Case seven failed."),
          }),
          "refuted",
        );
        const blocked = yield* board.read(projectId);
        assert.equal(blocked.ideas[0]?.status, "blocked");
        assert.isFalse(blocked.ideas[0]?.effort.checkedByOther);
        assert.equal(blocked.updates?.[0]?.kind, "blocked");
        const last = yield* bind(4);
        yield* board.setIdea({ projectId, ideaId, action: "shelve" });
        assert.equal(yield* board.verify(projectId, deputy, last), "stale");
        assert.deepEqual((yield* board.read(projectId)).ideas, []);
      }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps a stopped cloud machine for a day so the stop can be undone", () =>
    Effect.gen(function* () {
      const board = yield* boardOn;
      const launched = yield* board.writeCompute({
        projectId,
        caller: climber,
        name: "Sweep",
        where: "AWS us-east-2, c8g.48xlarge Spot",
        costPerHour: 1.9,
        shutsDownInMinutes: 90,
        machineIds: ["i-0aaa"],
      });
      assert.isUndefined(launched.stoppedAt);
      assert.isTrue(Date.parse(launched.shutsDownAt!) > Date.parse(launched.startedAt));

      // Stopping changes nothing else the agent recorded.
      const stopped = yield* board.writeCompute({
        projectId,
        caller: climber,
        computeId: launched.id,
        stopped: true,
      });
      assert.deepEqual(stopped.machineIds, ["i-0aaa"]);
      assert.isDefined(stopped.stoppedAt);
      assert.equal((yield* board.read(projectId)).compute[0]?.stoppedAt, stopped.stoppedAt);

      yield* board.setCompute({ projectId, computeId: launched.id, running: true });
      assert.isUndefined((yield* board.read(projectId)).compute[0]?.stoppedAt);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("imports an old idea with the threads that worked on it, under the same rules", () =>
    Effect.gen(function* () {
      const board = yield* boardOn;
      const imported = yield* board.importIdea({
        projectId,
        caller: checker,
        ideaId: DiscoveryIdeaId.make("old-bound"),
        name: "Old bound",
        ways: [
          { name: "Greedy", attempts: 4, closedBy: "test" },
          { name: "Flip graph", attempts: 1 },
          { name: "Lean proof", attempts: 0 },
        ],
        threads: [
          { threadId: ThreadId.make("old-climb"), attempts: 5 },
          { threadId: ThreadId.make("old-check"), checked: true },
          { threadId: ThreadId.make("deleted") },
        ],
        end: { how: "killed", evidence: "argument", reason: "Looked hopeless." },
      });
      // It stopped long ago, so nothing is held for the owner; it was still never killed.
      assert.equal(imported.idea.ending?.how, "shelved");
      assert.deepEqual((yield* board.read(projectId)).decisions, []);
      assert.deepEqual(
        imported.idea.ways.map((way) => way.state),
        ["closed", "open", "untried"],
      );
      // The importer's own thread and model are not in the count; the unknown thread is dropped.
      assert.deepEqual(imported.idea.effort, {
        threads: 2,
        models: 2,
        attempts: 5,
        checkedByOther: true,
      });
      assert.equal(imported.idea.threadId, "old-climb");
      assert.isTrue(imported.idea.imported);
      assert.equal(imported.notes.length, 2);

      yield* board.writeIdea({
        projectId,
        ideaId: imported.idea.id,
        caller: checker,
        check: true,
        status: "win",
      });
      assert.equal((yield* board.read(projectId)).updates?.[0]?.kind, "win");
      yield* board.importIdea({
        projectId,
        ideaId: imported.idea.id,
        name: imported.idea.name,
        ways: [],
        threads: [],
        end: {
          how: "killed",
          evidence: "test",
          reason: "The full record includes a counterexample.",
        },
      });
      assert.deepEqual((yield* board.boards).highlights, []);
      assert.isTrue((yield* board.read(projectId)).updates?.[0]?.superseded);

      // Work recorded live is never overwritten by a reading of old threads.
      yield* board.writeIdea({ projectId, caller: climber, ideaId, name: "Lower bound" });
      const refused = yield* board.importIdea({
        projectId,
        ideaId,
        name: "Something else",
        ways: [],
        threads: [],
      });
      assert.equal(refused.idea.name, "Lower bound");
      assert.isUndefined(refused.idea.imported);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("holds a tile to a glance and says when no work is listed ahead", () =>
    Effect.gen(function* () {
      const board = yield* boardOn;
      const background =
        "Claim: under classical physics no waveform yields net electricity in a 50 MJ copper coil for 1 ms pulses, while optimal shaping adds 7.28 MJ on 30 T Bitter coils. Both runs passed.";
      const long = yield* board.writeIdea({
        projectId,
        caller: climber,
        ideaId,
        name: "Hill climb: deep brain stimulation from the scalp (tishvlimit)",
        headline:
          "1 ms ceilings reproduce (0.4575 at 50 MJ, 0.5764 at 100 MJ); audit UNRESOLVED on the untested 200 ms and +7.28 MJ claims",
        detail: background,
        about: background,
        steps: [
          { name: "Test", state: "done", note: "PASS" },
          { name: "Repair scorer (owner's call), recheck, then climb again", state: "current" },
        ],
      });
      const limits = DiscoveryBoard.DISCOVERY_TILE_LIMITS;
      assert.isAtMost(long.idea.name.length, limits.name);
      assert.isAtMost(long.idea.headline!.length, limits.headline);
      assert.isAtMost(long.idea.detail!.length, limits.detail);
      assert.isAtMost(long.idea.steps[1]!.name.length, limits.stepName);
      assert.isTrue(long.idea.detail!.endsWith("…"));
      // The background has a home that is not the tile, and keeps its full text there.
      assert.equal(long.idea.about, background);
      // One note names every field that was cut; another says the path stops at the present.
      assert.equal(long.notes.length, 2);
      for (const field of ["`name`", "`headline`", "`detail`", "`steps[].name`"]) {
        assert.include(long.notes[0], field);
      }
      assert.include(long.notes[1], "upcoming");

      const short = yield* board.writeIdea({
        projectId,
        caller: climber,
        ideaId,
        name: "Scalp deep brain stimulation",
        headline: "Deep score -1.652 of 0.05",
        detail: "Scorer ruled unsound; repair is the owner's call.",
        steps: [
          { name: "Test", state: "done", note: "PASS" },
          { name: "Repair scorer", state: "current" },
          { name: "Check by another model", state: "upcoming" },
          { name: "Owner decides", state: "upcoming" },
        ],
      });
      assert.deepEqual(short.notes, []);
      // An attempt alone is not a list of steps, so it is not asked for one again.
      const attempt = yield* board.writeIdea({
        projectId,
        caller: climber,
        ideaId,
        attempt: { way: "Mesh refinement" },
      });
      assert.deepEqual(attempt.notes, []);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("lists the work left from the goal's path and asks its lead for an update", () =>
    Effect.gen(function* () {
      const board = yield* boardOn;
      yield* board.writeBrief({
        projectId,
        caller: climber,
        name: "Climbs",
        goal: "Find a climb worth running.",
      });
      yield* board.writeBrief({ projectId, caller: checker, goalId: "climbs" });
      // Written as a log that stops at the present, by the thread doing the work.
      const old = yield* board.writeIdea({
        projectId,
        caller: checker,
        ideaId,
        name: "Scalp stimulation",
        steps: [
          { name: "Build scorer", state: "done" },
          { name: "Hostile check", state: "current" },
        ],
        attempt: { way: "Spread the neurons" },
      });
      assert.deepEqual(old.idea.rewrite, ["no_steps_ahead"]);
      // Only the goal's lead is told what its record lacks: paths, a finish and a plan.
      assert.equal((yield* board.readForAgent(projectId, climber)).notes.length, 3);
      assert.deepEqual((yield* board.readForAgent(projectId, checker)).notes, []);

      yield* board.tellLead({ projectId, goalId: "climbs", tidy: true });
      const request = (yield* Ref.get(sent)).at(-1);
      assert.equal(request?.threadId, "climber");
      assert.include(request?.text, "`lower-bound`");
      assert.include(request?.text, "no steps listed after the current one");
      assert.include(request?.text, "`brief.paths`");

      yield* board.writeBrief({
        projectId,
        caller: climber,
        paths: [
          {
            name: "climb",
            steps: ["Build scorer", "Hostile check", "Climb"],
            bar: "Beat the record",
          },
        ],
        plan: {
          standing: "One scorer is a repair away from climbing.",
          next: [{ text: "Repair the scorer", ideaId }],
        },
      });
      // The lead rewrites the record only: the stages ahead appear, the work stays the worker's.
      const tidied = yield* board.writeIdea({
        projectId,
        caller: climber,
        ideaId,
        path: "climb",
        stage: "hostile check",
      });
      assert.deepEqual(
        tidied.idea.steps.map((step) => step.state),
        ["done", "current", "upcoming", "upcoming"],
      );
      assert.isUndefined(tidied.idea.rewrite);
      assert.deepEqual(tidied.notes, []);
      assert.equal(tidied.idea.threadId, "checker");
      assert.equal(tidied.idea.effort.threads, 1);

      // A stage the path does not have is said, and the steps stand.
      const wrong = yield* board.writeIdea({
        projectId,
        caller: checker,
        ideaId,
        stage: "Publish",
      });
      assert.include(wrong.notes[0], "`Beat the record`");
      assert.equal(wrong.idea.steps.length, 4);

      const after = yield* board.readForAgent(projectId, climber);
      assert.equal(after.notes.length, 1);
      assert.include(after.notes[0], "`finish`");

      // The owner answers a move of the plan from the board: it reaches the lead and is kept.
      yield* board.tellLead({ projectId, goalId: "climbs", move: { index: 0, answer: "go" } });
      const go = (yield* Ref.get(sent)).at(-1);
      assert.equal(go?.threadId, "climber");
      assert.include(go?.text, "go ahead");
      assert.include(go?.text, "Repair the scorer");
      assert.equal((yield* board.read(projectId)).goals[0]?.plan?.next[0]?.said?.answer, "go");

      // A question about the move's idea, answered from the board, shows on the move as well.
      const asked = yield* board.ask({
        kind: "decision",
        projectId,
        caller: climber,
        ideaId,
        question: "Repair it or park it?",
        options: ["Repair", "Park it"],
      });
      yield* board.answerDecision({ projectId, decisionId: asked.id, option: 1 });
      assert.deepInclude((yield* board.read(projectId)).goals[0]?.plan?.next[0]?.said, {
        answer: "note",
        text: "Park it",
      });
      // The lead writes the plan again: the move it kept keeps the answer, a reworded one does not.
      const rewrite = (text: string) =>
        board.writeBrief({
          projectId,
          caller: climber,
          goalId: "climbs",
          plan: { standing: "Still one repair away.", next: [{ text, ideaId }] },
        });
      yield* rewrite("Repair the scorer");
      assert.equal((yield* board.read(projectId)).goals[0]?.plan?.next[0]?.said?.text, "Park it");
      yield* rewrite("Climb on the repaired scorer");
      assert.isUndefined((yield* board.read(projectId)).goals[0]?.plan?.next[0]?.said);

      // A path written again moves the ideas on it. A decision as a stage, and a path with no
      // stage for the goal's bar, are said to the lead.
      yield* board.writeBrief({
        projectId,
        caller: climber,
        finish: "Patent filed",
        paths: [{ name: "climb", steps: ["Build scorer", "Hostile check", "Owner decides"] }],
      });
      const moved = yield* board.readForAgent(projectId, climber);
      assert.deepEqual(
        moved.board.ideas[0]?.steps.map((step) => `${step.name}: ${step.state}`),
        ["Build scorer: done", "Hostile check: current", "Owner decides: upcoming"],
      );
      assert.equal(moved.notes.length, 2);
      assert.include(moved.notes[0], "`Owner decides`");
      assert.include(moved.notes[1], "`bar`");
      assert.deepEqual(
        moved.board.updates?.map((update) => update.kind),
        ["opened"],
      );
      yield* board.writeIdea({ projectId, caller: checker, ideaId, stage: "Owner decides" });
      assert.deepInclude((yield* board.read(projectId)).updates?.[0], {
        kind: "step",
        before: "Hostile check",
        after: "Owner decides",
      });

      // With the bar met every stage is behind the idea; the check and the finish are the board's.
      const met = yield* board.writeIdea({ projectId, caller: checker, ideaId, barMet: true });
      assert.isTrue(met.idea.steps.every((step) => step.state === "done"));
      assert.isUndefined(met.idea.rewrite);
      assert.deepEqual(met.notes, []);
      assert.equal((yield* board.read(projectId)).updates?.[0]?.kind, "target");
      yield* board.writeIdea({ projectId, caller: checker, ideaId, stage: "Hostile check" });
      assert.equal((yield* board.read(projectId)).updates?.[0]?.kind, "setback");
      assert.deepEqual((yield* board.boards).highlights, []);
      yield* board.writeIdea({ projectId, caller: checker, ideaId, barMet: true });
      assert.equal((yield* board.read(projectId)).updates?.[0]?.kind, "target");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("takes the owner's words from the board to the thread behind the work", () =>
    Effect.gen(function* () {
      const board = yield* boardOn;
      const old = DiscoveryIdeaId.make("old-anomaly");
      yield* board.writeBrief({
        projectId,
        caller: climber,
        goalId: "physics",
        name: "Physics",
        goal: "Explain the anomaly.",
        lead: false,
      });
      // `second` was started by `checker`, so `checker` is the thread the owner would open.
      const imported = yield* board.importIdea({
        projectId,
        caller: climber,
        goalId: "physics",
        ideaId: old,
        name: "Old anomaly",
        status: "waiting_on_you",
        steps: [
          { name: "Repair the scorer", state: "current" },
          { name: "Check by another model", state: "upcoming" },
          { name: "Owner decides", state: "upcoming" },
        ],
        ways: [{ name: "Mesh refinement", attempts: 2 }],
        threads: [{ threadId: sameModel.threadId, attempts: 2 }],
      });
      // Waiting on the owner with nothing to answer is said to the importer.
      assert.equal(imported.notes.length, 1);
      assert.include(imported.notes[0], "t3_discovery_ask");
      const lead = (yield* board.read(projectId)).goals.find((goal) => goal.id === "physics");
      assert.equal(lead?.leadThreadId, checker.threadId);

      yield* board.tellLead({ projectId, ideaId: old, tidy: true });
      const prompt = (yield* Ref.get(sent)).at(-1);
      assert.include(prompt?.text, "t3_discovery_ask");
      assert.include(prompt?.text, "old-anomaly");
      assert.equal((yield* board.read(projectId)).ideas[0]?.status, "waiting_on_you");

      // A typed reply reaches that thread, names the idea, and ends the wait.
      yield* board.tellLead({ projectId, ideaId: old, text: "Repair it, then recheck." });
      const reply = (yield* Ref.get(sent)).at(-1);
      assert.equal(reply?.threadId, checker.threadId);
      assert.include(reply?.text, "Old anomaly");
      assert.include(reply?.text, "Repair it, then recheck.");
      assert.equal((yield* board.read(projectId)).ideas[0]?.status, "slow");

      // A question the importer files is answered to the thread that did the work, in the
      // owner's own words when no option fits.
      yield* board.writeIdea({
        projectId,
        caller: sameModel,
        ideaId: old,
        status: "waiting_on_you",
      });
      const { id } = yield* board.ask({
        kind: "decision",
        projectId,
        caller: climber,
        ideaId: old,
        question: "Repair the scorer or shelve?",
        options: ["Repair", "Shelve"],
      });
      yield* board.answerDecision({
        projectId,
        decisionId: id,
        note: "Repair, but cap it at a day.",
      });
      const answer = (yield* Ref.get(sent)).at(-1);
      // An answered idea stops asking for the owner.
      assert.equal((yield* board.read(projectId)).ideas[0]?.status, "slow");
      assert.equal(answer?.threadId, checker.threadId);
      assert.include(answer?.text, "cap it at a day");
      assert.deepEqual((yield* board.read(projectId)).decisions, []);
      assert.equal(
        (yield* board.readForAgent(projectId)).answers[0]?.answer,
        "Repair, but cap it at a day.",
      );
      // A question too long to read at a glance is refused, not cut: the owner answers it whole.
      assert.isUndefined(
        DiscoveryBoard.discoveryAskTooLong({ text: "Repair?", options: ["Repair", "Shelve"] }),
      );
      assert.include(DiscoveryBoard.discoveryAskTooLong({ text: "x".repeat(161) }), "160");
      assert.include(
        DiscoveryBoard.discoveryAskTooLong({
          text: "Repair?",
          options: ["Check the result against a source, then accept"],
        }),
        "buttons",
      );
      // Neither an option nor words is not an answer.
      const again = yield* board.ask({
        kind: "decision",
        projectId,
        caller: climber,
        question: "Anything else?",
        options: ["Yes", "No"],
      });
      const empty = yield* Effect.flip(board.answerDecision({ projectId, decisionId: again.id }));
      assert.equal(empty.reason, "not_found");
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps each goal's rules, lead and ideas apart", () =>
    Effect.gen(function* () {
      const board = yield* boardOn;
      yield* board.writeBrief({
        projectId,
        caller: climber,
        name: "Math",
        goal: "Beat a known bound.",
        rules: ["Never email anyone."],
      });
      const both = yield* board.writeBrief({
        projectId,
        caller: checker,
        name: "Patents",
        goal: "Find something worth filing.",
      });
      // A thread with no goal starts its own, and leaves the other goal's rules and lead alone.
      assert.deepEqual(
        both.goals.map((goal) => [goal.id, goal.leadThreadId, goal.rules.length]),
        [
          ["math", "climber", 1],
          ["patents", "checker", 0],
        ],
      );

      // A thread started by a goal's thread is on that goal without saying so.
      const filed = yield* board.writeIdea({
        projectId,
        caller: sameModel,
        ideaId,
        name: "Claim chart",
      });
      assert.equal(filed.idea.goalId, "patents");
      assert.equal((yield* board.readForAgent(projectId, sameModel)).yourGoalId, "patents");
      assert.isNull(
        (yield* board.readForAgent(projectId, { ...climber, threadId: ThreadId.make("stray") }))
          .yourGoalId,
      );

      // A goal the board does not have is said, not obeyed.
      const misfiled = yield* board.writeIdea({
        projectId,
        caller: sameModel,
        ideaId,
        goalId: "physics",
      });
      assert.equal(misfiled.idea.goalId, "patents");
      assert.equal(misfiled.notes.length, 1);

      yield* board.tellLead({ projectId, goalId: "math", text: "Try the small case." });
      const small = (yield* Ref.get(sent)).at(-1);
      assert.equal(small?.threadId, "climber");
      assert.equal(small?.text, "Try the small case.");

      // An import writes a goal for the old threads without joining or leading it.
      const afterImport = yield* board.writeBrief({
        projectId,
        caller: climber,
        goalId: "physics",
        name: "Physics",
        goal: "Explain the anomaly.",
        lead: false,
      });
      assert.isNull(afterImport.goals.find((goal) => goal.id === "physics")?.leadThreadId);
      assert.equal((yield* board.readForAgent(projectId, climber)).yourGoalId, "math");
      yield* board.importIdea({
        projectId,
        caller: climber,
        goalId: "physics",
        ideaId: DiscoveryIdeaId.make("old-anomaly"),
        name: "Old anomaly",
        ways: [],
        threads: [{ threadId: ThreadId.make("old-climb") }],
      });
      assert.equal(
        (yield* board.readForAgent(projectId, {
          threadId: ThreadId.make("old-climb"),
          model: "model-a",
        })).yourGoalId,
        "physics",
      );
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps a goal moving while the owner is away", () =>
    Effect.gen(function* () {
      const board = yield* boardOn;
      const thread = (name: string) => ({ threadId: ThreadId.make(name), model: "model-a" });
      const lead = thread("night-lead");
      const initialLaunchCount = (yield* Ref.get(launched)).length;
      const priorNests = (yield* Ref.get(nests)).length;
      const scorer = DiscoveryIdeaId.make("scorer");
      const stopped = (name: string, outcome: "completed" | "failed" = "completed") =>
        board.threadStopped({
          threadId: ThreadId.make(name),
          runId: RunId.make(`run:${name}`),
          outcome,
        });
      const told = Effect.map(Ref.get(sent), (all) => all.length);
      const drive = Effect.map(board.read(projectId), (read) => read.goals[0]?.drive);
      yield* board.writeBrief({ projectId, caller: lead, name: "Night", goal: "Climb overnight." });
      yield* board.writeIdea({ projectId, caller: lead, ideaId: scorer, name: "Scorer", ways: [] });
      yield* board.writeBrief({
        projectId,
        caller: lead,
        plan: { standing: "One scorer to repair.", next: [{ text: "Repair it", ideaId: scorer }] },
      });
      // Worked by its lead alone, a goal has no deputy: the lead itself is sent back to a move.
      const before = yield* told;
      yield* stopped("night-lead", "failed");
      assert.equal(yield* told, before);
      yield* stopped("night-lead");
      const alone = (yield* Ref.get(sent)).at(-1);
      assert.equal(alone?.threadId, "night-lead");
      assert.include(alone?.text, "Repair it");
      assert.equal((yield* drive)?.state, "woke");

      for (const name of ["night-worker", "night-delegate"]) {
        yield* board.writeBrief({ projectId, caller: thread(name), goalId: "night" });
      }

      // A delegate reports by itself. The first other thread to end a run starts the deputy, which
      // gets its report; the lead is only told that it has one.
      yield* stopped("night-delegate");
      assert.equal(yield* told, before + 1);
      yield* stopped("night-worker");
      const start = (yield* Ref.get(launched))[initialLaunchCount];
      assert.equal(start?.title, "Night deputy");
      assert.include(start?.text, "you are the deputy");
      assert.include(start?.text, "night-worker");
      assert.equal((yield* board.read(projectId)).goals[0]?.deputyThreadId, "night-deputy");
      const notice = (yield* Ref.get(sent)).at(-1);
      assert.equal(notice?.threadId, "night-lead");
      assert.include(notice?.text, "now has a deputy");
      assert.equal(yield* told, before + 2);
      // The thread list shows the goal as a tree: the deputy under the lead, the worker under it.
      assert.deepEqual((yield* Ref.get(nests)).slice(priorNests), [
        { thread: "night-deputy", under: "night-lead" },
        { thread: "night-worker", under: "night-deputy" },
      ]);

      // From then on reports go to the deputy, and the lead hears nothing of them.
      yield* stopped("night-worker");
      assert.equal((yield* Ref.get(sent)).at(-1)?.threadId, "night-deputy");
      assert.equal((yield* Ref.get(launched)).length, initialLaunchCount + 1);
      assert.equal(yield* told, before + 3);

      // Lead and deputy pass each other what matters; another thread's word goes to the deputy.
      const deputy = thread("night-deputy");
      assert.isTrue(yield* board.canDispatch(projectId, deputy.threadId));
      assert.isFalse(yield* board.canDispatch(projectId, lead.threadId));
      assert.deepEqual(yield* board.tell({ projectId, caller: lead, text: "Owner wants speed." }), {
        sentTo: "deputy",
        threadId: deputy.threadId,
      });
      assert.equal((yield* Ref.get(sent)).at(-1)?.threadId, "night-deputy");
      assert.equal(
        (yield* board.tell({ projectId, caller: deputy, text: "Jobs launched." })).sentTo,
        "nobody",
      );
      assert.equal(yield* told, before + 4);
      assert.equal(
        (yield* board.tell({
          projectId,
          caller: deputy,
          reason: "finding",
          text: "The scorer holds.",
        })).sentTo,
        "lead",
      );
      assert.equal((yield* Ref.get(sent)).at(-1)?.threadId, "night-lead");
      assert.equal(
        (yield* board.tell({ projectId, caller: thread("night-worker"), text: "Done." })).sentTo,
        "deputy",
      );
      const passed = before + 6;
      assert.equal(yield* told, passed);

      // The plan's buttons go to the deputy, which carries it out; the owner's words to the lead.
      yield* board.tellLead({ projectId, goalId: "night", move: { index: 0, answer: "go" } });
      assert.equal((yield* Ref.get(sent)).at(-1)?.threadId, "night-deputy");
      yield* board.tellLead({ projectId, goalId: "night", text: "Faster, please." });
      assert.equal((yield* Ref.get(sent)).at(-1)?.threadId, "night-lead");

      // When either stops with a move left, it is the deputy that is sent back to it.
      yield* board.writeIdea({ projectId, caller: lead, ideaId: scorer, headline: "1 of 8 fixed" });
      yield* stopped("night-lead");
      const wake = (yield* Ref.get(sent)).at(-1);
      assert.equal(wake?.threadId, "night-deputy");
      assert.include(wake?.text, "Repair it");
      assert.equal(yield* told, passed + 3);

      // Woken twice with nothing new recorded, the goal is left alone and the board says so.
      yield* stopped("night-deputy");
      assert.equal(yield* told, passed + 4);
      yield* stopped("night-deputy");
      yield* stopped("night-deputy");
      assert.equal(yield* told, passed + 4);
      assert.equal((yield* drive)?.state, "stalled");

      // Recorded work starts the count again.
      yield* board.writeIdea({ projectId, caller: lead, ideaId: scorer, headline: "3 of 8 fixed" });
      yield* stopped("night-deputy");
      assert.equal(yield* told, passed + 5);

      // Paused, the board wakes nobody; pausing and resuming tell both lead and deputy.
      yield* board.tellLead({ projectId, goalId: "night", hold: true });
      assert.isFalse(yield* board.canDispatch(projectId, deputy.threadId));
      assert.include((yield* Ref.get(sent)).at(-1)?.text, "paused");
      assert.equal(yield* told, passed + 7);
      yield* stopped("night-worker");
      assert.equal(yield* told, passed + 7);
      yield* board.tellLead({ projectId, goalId: "night", hold: false });
      assert.include((yield* Ref.get(sent)).at(-1)?.text, "resumed");
      assert.equal(yield* told, passed + 9);
      const resumed = (yield* board.read(projectId)).goals[0];
      assert.isUndefined(resumed?.paused);
      assert.equal(resumed?.deputyThreadId, "night-deputy");

      // An idea marked as waiting on the owner is theirs: the goal is not sent back to its move.
      yield* board.writeIdea({ projectId, caller: lead, ideaId: scorer, status: "waiting_on_you" });
      yield* stopped("night-deputy");
      assert.equal(yield* told, passed + 9);
      yield* board.writeIdea({ projectId, caller: lead, ideaId: scorer, status: "slow" });
      yield* stopped("night-deputy");
      assert.equal(yield* told, passed + 10);

      // Shelving an idea settles the threads that worked on it, but never a lead or a deputy, and
      // not a thread that still has a live idea.
      const side = DiscoveryIdeaId.make("side-way");
      const other = DiscoveryIdeaId.make("other-way");
      const worker = thread("night-worker");
      const second = thread("night-second");
      yield* board.writeIdea({ projectId, caller: worker, ideaId: side, name: "Side", ways: [] });
      yield* board.writeIdea({ projectId, caller: second, ideaId: side, headline: "Tried" });
      yield* board.writeIdea({ projectId, caller: second, ideaId: other, name: "Other", ways: [] });
      yield* board.writeIdea({ projectId, caller: deputy, ideaId: side, headline: "Looked" });
      assert.isTrue(yield* board.canDispatch(projectId, deputy.threadId, false, [side]));
      assert.include(
        (yield* board.dispatchableIdeas(projectId, deputy.threadId))?.availableIdeas ?? [],
        side,
      );
      yield* board.dispatched(projectId, thread("packet-worker"), [side]);
      const tidy = (yield* Ref.get(settled)).length;
      yield* board.setIdea({ projectId, ideaId: side, action: "shelve" });
      assert.isFalse(yield* board.canDispatch(projectId, deputy.threadId, false, [side]));
      const allowed = yield* board.dispatchableIdeas(projectId, deputy.threadId);
      assert.isDefined(allowed);
      assert.notInclude(allowed.availableIdeas, side);
      assert.include(allowed.heldIdeas, side);
      assert.include(allowed.availableIdeas, scorer);
      assert.notInclude(allowed.availableIdeas, other);
      assert.isFalse(yield* board.canDispatch(projectId, deputy.threadId, false, [other]));
      assert.sameMembers((yield* Ref.get(settled)).slice(tidy), ["night-worker", "packet-worker"]);

      // Work still running wakes the deputy when it ends, so it is not woken twice.
      const running = yield* told;
      yield* board.writeBrief({ projectId, caller: thread("night-busy"), goalId: "night" });
      yield* board.writeIdea({ projectId, caller: lead, ideaId: scorer, headline: "4 of 8 fixed" });
      yield* stopped("night-deputy");
      assert.equal(yield* told, running);
    }).pipe(Effect.provide(layer)),
  );

  it.effect(
    "links chat and result updates to exact owner requests and rolls back stale batches",
    () =>
      Effect.gen(function* () {
        const board = yield* boardOn;
        const scope = { projectId, caller: climber, ideaId };
        yield* board.writeIdea({ ...scope, name: "Experiment", status: "waiting_on_you" });
        const ask = (question: string) =>
          board.ask({ ...scope, kind: "decision", question, options: ["Yes", "No"] });
        const first = yield* ask("Start the run?");
        const second = yield* ask("Start a second run?");
        const publish = yield* ask("Publish?");
        const task = yield* board.ask({
          ...scope,
          kind: "errand",
          text: "Install the old solver.",
        });
        const before = yield* board.agentFeed(projectId, climber, {});
        const choice = { ...scope, kind: "decided" as const, text: "Owner chose both local runs." };
        assert.equal((yield* Effect.flip(board.ask(choice))).reason, "request_link_required");
        yield* board.ask({ ...choice, answers: [first.id, second.id] });
        const after = yield* board.agentFeed(projectId, climber, { since: before.cursor! });
        assert.includeMembers(after.removed, ["decisions/" + first.id, "decisions/" + second.id]);
        assert.lengthOf(after.answers, 2);
        const write = (ids: string[]) =>
          board.writeIdea({
            ...scope,
            headline: "The alternate solver returned.",
            resolves: { ids, outcome: "Installation is obsolete." },
          });
        yield* Effect.flip(write([task.id, first.id]));
        const rolledBack = yield* board.read(projectId);
        assert.isFalse(rolledBack.errands[0]?.done);
        assert.isUndefined(rolledBack.ideas[0]?.headline);
        const report = yield* write([task.id]);
        assert.include(report.notes.join(" "), publish.id);
        assert.notInclude(report.notes.join(" "), task.id);
        const current = yield* board.read(projectId);
        assert.isTrue(current.errands[0]?.done);
        assert.deepEqual(
          current.decisions.map((q) => q.id),
          [publish.id],
        );
        assert.equal(current.ideas[0]?.status, "waiting_on_you");
        yield* Effect.flip(
          board.ask({ ...choice, ideaId: DiscoveryIdeaId.make("other"), answers: publish.id }),
        );
        yield* Effect.flip(
          board.ask({ ...choice, caller: { ...climber, worker: true }, answers: publish.id }),
        );
        yield* board.ask({ ...choice, answers: publish.id, text: "Publication declined." });
        assert.equal((yield* board.read(projectId)).ideas[0]?.status, "slow");
      }).pipe(Effect.provide(layer)),
  );

  it.effect("lets an agent close a question the owner answered outside the board", () =>
    Effect.gen(function* () {
      const board = yield* boardOn;
      yield* Ref.set(sent, []);
      yield* board.writeIdea({
        projectId,
        caller: climber,
        ideaId,
        name: "Lower bound",
        status: "waiting_on_you",
      });
      const asked = yield* board.ask({
        kind: "decision",
        projectId,
        caller: climber,
        ideaId,
        question: "Run the second search?",
        options: ["Run it", "Wait"],
        leadsTo: ["One more hour of search.", "Nothing new starts."],
        why: "The first search found nothing.",
      });
      const choice = yield* board.ask({
        kind: "decided",
        projectId,
        caller: checker,
        ideaId,
        answers: [],
        text: "The owner said to run it.",
      });
      assert.isUndefined((yield* board.read(projectId)).decisions[0]?.laterChoice);
      // Older boards could record a choice but had no way to name the question it answered.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        UPDATE tide_discovery_items SET payload_json = json_remove(payload_json, '$.answers')
        WHERE project_id = ${projectId} AND item_id = ${choice.id}
      `;
      const stale = yield* board.readForAgent(projectId, climber);
      assert.equal(stale.board.decisions.length, 1);
      assert.equal(stale.board.decisions[0]?.laterChoice, "The owner said to run it.");
      assert.include(stale.notes.join("\n"), `answers: "${asked.id}"`);

      yield* board.ask({
        kind: "decided",
        projectId,
        caller: checker,
        text: "Run the second search, as the owner said in chat.",
        answers: asked.id,
      });
      const closed = yield* board.readForAgent(projectId, climber);
      assert.deepEqual(closed.board.decisions, []);
      assert.equal(closed.board.ideas[0]?.status, "slow");
      assert.equal(closed.board.decided[0]?.ideaId, ideaId);
      assert.equal(closed.answers[0]?.answer, "Run the second search, as the owner said in chat.");
      assert.equal(closed.answers[0]?.closedBy, checker.threadId);
      // The thread that asked is told, so it stops waiting; closing it twice is refused.
      assert.deepEqual(
        (yield* Ref.get(sent)).map((message) => message.threadId),
        [climber.threadId],
      );
      const again = yield* board
        .ask({ kind: "decided", projectId, caller: checker, text: "Again.", answers: asked.id })
        .pipe(Effect.flip);
      assert.equal(again.reason, "not_found");
      const duplicate = yield* board.ask({
        kind: "decision",
        projectId,
        caller: climber,
        ideaId,
        question: "Start the second search now?",
        options: ["Start", "Wait"],
      });
      const changed = yield* board
        .answerDecision({ projectId, decisionId: duplicate.id, option: 0, expectedOption: "Wait" })
        .pipe(Effect.flip);
      assert.equal(changed.reason, "not_found");
      yield* board.answerDecision({ projectId, decisionId: duplicate.id, handled: true });
      const updated = yield* board.read(projectId);
      assert.deepEqual(updated.decisions, []);
      assert.equal(updated.answered?.[0]?.id, duplicate.id);
      assert.lengthOf(yield* Ref.get(sent), 1);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("keeps a separate request current while approved work on the same idea proceeds", () =>
    Effect.gen(function* () {
      const board = yield* boardOn;
      yield* board.writeBrief({
        projectId,
        caller: climber,
        goalId: "search",
        name: "Search",
        goal: "Improve the bound.",
      });
      yield* board.writeIdea({ projectId, caller: climber, ideaId, name: "Lower bound" });
      const ask = () =>
        board.ask({
          projectId,
          caller: climber,
          ideaId,
          kind: "decision",
          question: "Start three additional searches?",
          options: ["Start", "Wait"],
        });
      const question = yield* ask();
      yield* TestClock.adjust("1 second");
      yield* board.writeIdea({
        projectId,
        caller: climber,
        ideaId,
        headline: "4 of 12 approved reviews returned.",
      });
      yield* board.writeBrief({
        projectId,
        caller: climber,
        goalId: "search",
        plan: { standing: "In progress", next: [{ ideaId, text: "Collect eight more reviews." }] },
      });
      yield* board.ask({
        projectId,
        caller: climber,
        ideaId,
        kind: "decided",
        answers: [],
        text: "Use a separate reviewer for the final case.",
      });
      const current = yield* board.readForAgent(projectId, climber);
      assert.equal(current.board.decisions[0]?.id, question.id);
      assert.isUndefined(current.board.decisions[0]?.laterChoice);
      assert.notInclude(current.notes.join("\n"), `answers: "${question.id}"`);
      assert.include(current.notes.join("\n"), "optionNotes");
      assert.deepEqual(current.board.answered, []);
      yield* board.writeIdea({
        projectId,
        caller: climber,
        ideaId: DiscoveryIdeaId.make("next-check"),
        name: "New search",
        attempt: { way: "Check the first example" },
      });
      const started = yield* board.readForAgent(projectId, climber);
      assert.include(started.notes.join("\n"), `answers: "${question.id}"`);
      assert.equal(started.board.decisions[0]?.id, question.id);
      assert.isUndefined(started.board.decisions[0]?.laterChoice);
      yield* TestClock.adjust("1 second");
      assert.equal((yield* ask()).id, question.id);
      assert.isUndefined((yield* board.read(projectId)).decisions[0]?.laterChoice);
      const stale = yield* board
        .answerDecision({
          projectId,
          decisionId: question.id,
          option: 0,
          expectedOption: "Start",
          expectedAskedAt: current.board.decisions[0]!.askedAt,
        })
        .pipe(Effect.flip);
      assert.equal(stale.reason, "not_found");
      const task = {
        kind: "errand" as const,
        projectId,
        caller: climber,
        ideaId,
        text: "Get the tables.",
      };
      const first = yield* board.ask(task);
      const firstVersion = (yield* board.read(projectId)).errands[0]!.createdAt;
      yield* TestClock.adjust("1 second");
      const again = yield* board.ask({ ...task, note: "Table 5" });
      assert.equal(again.id, first.id);
      assert.lengthOf((yield* board.read(projectId)).errands, 1);
      yield* board.setErrand({
        projectId,
        errandId: first.id,
        done: true,
        expectedCreatedAt: firstVersion,
      });
      assert.isFalse((yield* board.read(projectId)).errands[0]?.done);
      yield* board.answerDecision({ projectId, decisionId: question.id, handled: true });
      const waiting = yield* board.writeIdea({
        projectId,
        caller: climber,
        ideaId,
        status: "waiting_on_you",
      });
      assert.notInclude(waiting.notes.join(" "), "no question");
      yield* board.setErrand({ projectId, errandId: first.id, done: true });
      assert.equal(
        (yield* board.read(projectId)).ideas.find((idea) => idea.id === ideaId)?.status,
        "slow",
      );
      yield* board.setErrand({ projectId, errandId: first.id, done: false });
      assert.isFalse((yield* board.read(projectId)).errands[0]?.done);
      yield* board.setIdea({ projectId, ideaId, action: "shelve" });
      assert.deepEqual((yield* board.read(projectId)).errands, []);
      yield* board.setErrand({ projectId, errandId: first.id, done: true });
      yield* board.setIdea({ projectId, ideaId, action: "reopen" });
      assert.equal((yield* board.read(projectId)).errands[0]?.id, first.id);
      assert.isFalse((yield* board.read(projectId)).errands[0]?.done);
      yield* board.setErrand({ projectId, errandId: first.id, done: true });
      assert.notEqual((yield* board.ask(task)).id, first.id);
    }).pipe(Effect.provide(layer)),
  );

  it.effect("shows a thread's reply where the owner asked", () =>
    Effect.gen(function* () {
      const board = yield* boardOn;
      const asker = { threadId: ThreadId.make("night-asker"), model: "model-a" };
      yield* board.writeBrief({
        projectId,
        caller: asker,
        name: "Talk",
        goal: "Answer on the board.",
      });
      yield* board.writeIdea({ projectId, caller: asker, ideaId, name: "Scorer", ways: [] });
      const { id } = yield* board.ask({
        kind: "decision",
        projectId,
        caller: asker,
        ideaId,
        question: "Repair it or shelve it?",
        options: ["Repair", "Shelve"],
        leadsTo: ["Three hours on this computer.", "The climb stops."],
        why: "The fault is narrow.",
      });
      const [asked] = (yield* board.read(projectId)).decisions;
      assert.deepEqual(asked?.leadsTo, ["Three hours on this computer.", "The climb stops."]);
      assert.equal(asked?.why, "The fault is narrow.");

      // A question that does not explain itself is refused before it reaches the owner.
      assert.include(
        DiscoveryBoard.discoveryAskUnclear({ options: ["Repair", "Shelve"] }),
        "optionNotes",
      );
      assert.include(
        DiscoveryBoard.discoveryAskUnclear({
          options: ["Repair", "Shelve"],
          optionNotes: ["Three hours.", "It stops."],
        }),
        "why",
      );
      assert.isUndefined(
        DiscoveryBoard.discoveryAskUnclear({
          options: ["Repair", "Shelve"],
          optionNotes: ["Three hours.", "It stops."],
          why: "The fault is narrow.",
        }),
      );

      // Asking about it opens a side chat off the goal's lead, told the whole question, and
      // leaves the question open.
      yield* board.tellLead({ projectId, decisionId: id, text: "Are you sure about shelving?" });
      const chat = (yield* Ref.get(forks)).at(-1);
      assert.equal(chat?.source, "night-asker");
      const question = (yield* Ref.get(sent)).at(-1);
      assert.equal(question?.threadId, chat?.target);
      assert.include(question?.text, "Are you sure about shelving?");
      assert.include(question?.text, "Three hours on this computer.");
      const waiting = (yield* board.read(projectId)).talk[0];
      assert.equal(waiting?.decisionId, id);
      assert.isUndefined(waiting?.reply);

      const ended = (runId: string) =>
        board.threadStopped({
          threadId: ThreadId.make(chat?.target ?? ""),
          runId: RunId.make(runId),
          outcome: "completed",
        });
      yield* Ref.set(transcript, [
        { id: "before", runId: "run:earlier", role: "assistant", text: "Something older." },
        { id: question?.messageId, runId: "run:answer", role: "user", text: question?.text },
        { id: "working", runId: "run:answer", role: "assistant", text: "Reading the audit." },
        { id: "answer", runId: "run:answer", role: "assistant", text: "No. Repair is cheaper." },
      ]);
      // A run that ended before the owner's words reached the thread does not answer them.
      yield* ended("run:earlier");
      assert.isUndefined((yield* board.read(projectId)).talk[0]?.reply);
      yield* ended("run:answer");
      const answered = yield* board.read(projectId);
      assert.equal(answered.talk[0]?.reply, "No. Repair is cheaper.");
      assert.isDefined(answered.talk[0]?.repliedAt);
      assert.equal(answered.decisions.length, 1);
      // The chat reported to nobody: it is the owner talking, not work on the goal.
      assert.equal((yield* Ref.get(sent)).at(-1)?.messageId, question?.messageId);

      // A second question goes on in the same chat, as the owner's own words.
      yield* board.tellLead({ projectId, decisionId: id, text: "And the cost?" });
      assert.equal(
        (yield* Ref.get(forks)).filter((fork) => fork.source === "night-asker").length,
        1,
      );
      const more = (yield* Ref.get(sent)).at(-1);
      assert.equal(more?.threadId, chat?.target);
      assert.equal(more?.text, "And the cost?");

      // A note about the idea is kept the same way, filed under the idea.
      yield* board.tellLead({ projectId, ideaId, text: "Try the cheap fix first." });
      const noted = (yield* board.read(projectId)).talk.find((line) => line.ideaId === ideaId);
      assert.equal(noted?.text, "Try the cheap fix first.");

      // An unexplained question asked again with its options explained is one question, still
      // answered to the thread that first asked it.
      const worker = { threadId: ThreadId.make("night-worker"), model: "model-a" };
      const other = DiscoveryIdeaId.make("other-idea");
      yield* board.writeIdea({ projectId, caller: worker, ideaId: other, name: "Other", ways: [] });
      const bare = yield* board.ask({
        kind: "decision",
        projectId,
        caller: worker,
        ideaId: other,
        question: "Third repair?",
        options: ["Go", "Stop"],
      });
      const separate = yield* board.ask({
        kind: "decision",
        projectId,
        caller: asker,
        ideaId: other,
        question: "Share the results?",
        options: ["Keep local", "Share"],
        leadsTo: ["Nothing leaves.", "Publish the result."],
        why: "Needs an audit.",
      });
      assert.notEqual(separate.id, bare.id);
      yield* board.answerDecision({ projectId, decisionId: separate.id, handled: true });
      const explained = yield* board.ask({
        kind: "decision",
        projectId,
        caller: asker,
        ideaId: other,
        replaces: bare.id,
        question: "Run a third repair of the scorer or stop here?",
        options: ["Repair", "Stop"],
        leadsTo: ["One more night.", "The idea is shelved."],
        why: "Two faults are left.",
      });
      assert.equal(explained.id, bare.id);
      const about = (yield* board.read(projectId)).decisions.filter(
        (decision) => decision.ideaId === other,
      );
      assert.equal(about.length, 1);
      assert.equal(about[0]?.question, "Run a third repair of the scorer or stop here?");
      assert.equal(about[0]?.threadId, worker.threadId);
    }).pipe(Effect.provide(layer)),
  );
});
