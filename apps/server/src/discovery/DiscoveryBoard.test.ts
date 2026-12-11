import { assert, describe, it } from "@effect/vitest";
import { DiscoveryIdeaId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as DiscoveryBoard from "./DiscoveryBoard.ts";

const projectId = ProjectId.make("project:lab");
const ideaId = DiscoveryIdeaId.make("lower-bound");
const climber = { threadId: ThreadId.make("climber"), model: "model-a" };
const sameModel = { threadId: ThreadId.make("second"), model: "model-a" };
const checker = { threadId: ThreadId.make("checker"), model: "model-b" };

const sent = Ref.makeUnsafe<ReadonlyArray<{ readonly threadId: string; readonly text: string }>>(
  [],
);

const layer = DiscoveryBoard.layer.pipe(
  Layer.provide(
    Layer.mock(ThreadManagement.ThreadManagementService)({
      sendToThread: (input) =>
        Ref.update(sent, (all) => [...all, { threadId: input.threadId, text: input.text }]).pipe(
          Effect.as({ threadId: input.threadId } as never),
        ),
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
      yield* board.answerDecision({ projectId, decisionId: again!.id, option: 1 });
      const shelved = yield* board.read(projectId);
      assert.deepEqual(shelved.ideas, []);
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
      assert.equal(
        yield* how("tested", {
          attempt: { way: "Full search", closes: "test" },
          end: { how: "killed", evidence: "test", reason: "289 of 289 fail." },
        }),
        "killed_by_test",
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
});
