import { assert, describe, it } from "@effect/vitest";
import { DiscoveryIdeaId, ProjectId, RunId, ThreadId } from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as DiscoveryBoard from "./DiscoveryBoard.ts";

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
const launched = Ref.makeUnsafe<ReadonlyArray<{ readonly title: string; readonly text: string }>>(
  [],
);

const layer = DiscoveryBoard.layer.pipe(
  Layer.provide(
    Layer.mock(ThreadLaunch.ThreadLaunchService)({
      launch: (input) =>
        Ref.update(launched, (all) => [
          ...all,
          { title: input.title, text: input.initialMessage?.text ?? "" },
        ]).pipe(Effect.as({ threadId: ThreadId.make("night-deputy") } as never)),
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
                : threadId.startsWith("night-")
                  ? ({
                      projectId,
                      title: threadId,
                      modelSelection: { model: "model-a" },
                      // A delegated task is a sub-thread of the thread that started it.
                      lineage:
                        threadId === "night-delegate"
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

      // With the bar met every stage is behind the idea; the check and the finish are the board's.
      const met = yield* board.writeIdea({ projectId, caller: checker, ideaId, barMet: true });
      assert.isTrue(met.idea.steps.every((step) => step.state === "done"));
      assert.isUndefined(met.idea.rewrite);
      assert.deepEqual(met.notes, []);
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
      const [start] = yield* Ref.get(launched);
      assert.equal(start?.title, "Night deputy");
      assert.include(start?.text, "you are the deputy");
      assert.include(start?.text, "night-worker");
      assert.equal((yield* board.read(projectId)).goals[0]?.deputyThreadId, "night-deputy");
      const notice = (yield* Ref.get(sent)).at(-1);
      assert.equal(notice?.threadId, "night-lead");
      assert.include(notice?.text, "now has a deputy");
      assert.equal(yield* told, before + 2);

      // From then on reports go to the deputy, and the lead hears nothing of them.
      yield* stopped("night-worker");
      assert.equal((yield* Ref.get(sent)).at(-1)?.threadId, "night-deputy");
      assert.equal((yield* Ref.get(launched)).length, 1);
      assert.equal(yield* told, before + 3);

      // Lead and deputy pass each other what matters; another thread's word goes to the deputy.
      const deputy = thread("night-deputy");
      assert.deepEqual(yield* board.tell({ projectId, caller: lead, text: "Owner wants speed." }), {
        sentTo: "deputy",
        threadId: deputy.threadId,
      });
      assert.equal((yield* Ref.get(sent)).at(-1)?.threadId, "night-deputy");
      assert.equal(
        (yield* board.tell({ projectId, caller: deputy, text: "The scorer holds." })).sentTo,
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
      const tidy = (yield* Ref.get(settled)).length;
      yield* board.setIdea({ projectId, ideaId: side, action: "shelve" });
      assert.deepEqual((yield* Ref.get(settled)).slice(tidy), ["night-worker"]);

      // Work still running wakes the deputy when it ends, so it is not woken twice.
      const running = yield* told;
      yield* board.writeBrief({ projectId, caller: thread("night-busy"), goalId: "night" });
      yield* board.writeIdea({ projectId, caller: lead, ideaId: scorer, headline: "4 of 8 fixed" });
      yield* stopped("night-deputy");
      assert.equal(yield* told, running);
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
      const explained = yield* board.ask({
        kind: "decision",
        projectId,
        caller: asker,
        ideaId: other,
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
