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
      // Old threads by id: the board takes each one's model from here, never from the importer.
      getThreadShell: (threadId) => {
        const shell = (model: string, parentThreadId: string | null) =>
          ({ modelSelection: { model }, lineage: { parentThreadId } }) as never;
        return Effect.succeed(
          threadId === "old-climb"
            ? shell("model-a", null)
            : threadId === "old-check"
              ? shell("model-b", null)
              : threadId === "second"
                ? shell("model-a", "checker")
                : null,
        );
      },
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

  it.effect(
    "lists the work left from the goal's path and has the lead bring a goal up to date",
    () =>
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
        // Only the goal's lead is told what its record lacks: paths and a plan.
        assert.equal((yield* board.readForAgent(projectId, climber)).notes.length, 2);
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
              steps: [
                "Build scorer",
                "Hostile check",
                "Climb",
                "Check by another model",
                "Write up",
              ],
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
          ["done", "current", "upcoming", "upcoming", "upcoming"],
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
        assert.include(wrong.notes[0], "`Climb`");
        assert.equal(wrong.idea.steps.length, 5);

        const after = yield* board.readForAgent(projectId, climber);
        assert.deepEqual(after.notes, []);
        assert.equal(after.board.goals[0]?.plan?.next[0]?.ideaId, ideaId);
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
      assert.deepEqual((yield* Ref.get(sent)).at(-1), {
        threadId: "climber",
        text: "Try the small case.",
      });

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
});
