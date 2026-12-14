import {
  OrchestratorMcpFailure,
  type DiscoveryError,
  type OrchestratorMcpDelegateTaskResult,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as PeerForwarding from "../../../peer/PeerForwarding.ts";
import * as Coordinator from "../../../discovery/DiscoveryCoordinator.ts";

import * as DiscoveryExchange from "../../../discovery/DiscoveryExchange.ts";
import * as DiscoveryBoard from "../../../discovery/DiscoveryBoard.ts";
import { discoveryPacket } from "../../../discovery/DiscoveryAccess.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { assertFullAccess, readCaller, type Caller } from "../../threadAccess.ts";
import { OrchestratorToolkit } from "../orchestrator/tools.ts";
import { DiscoveryToolkit } from "./tools.ts";

/** Returned with the board, so the method reaches every agent that reads it and no other thread. */
const DISCOVERY_GUIDE = [
  "The board is the record of this project's discovery work. The owner reads it instead of your messages, so what is not on it did not happen.",
  "Goals: the board holds one goal per line of research, each with its own bar, rules and lead thread. `yours: true` marks the goal this thread is on, and a thread started by another thread is on that thread's goal. If none is yours, join the listed goal the owner's request belongs to with `brief: { goalId }`, or start a new one with `brief: { name, goal }`. Follow your own goal's rules, not another's. Your ideas are filed under your goal. If your goal has no lead and you are the main thread working on it, take it with `brief: { lead: true }`.",
  "The lead synthesizes evidence, advises the owner and passes direction to the deputy. The deputy selects experiments within the owner's limits. A project dispatcher owns launches, receipts, retries and transfers. Without one, the deputy uses delegate_task. Respect owner holds. A plan or a review grants no permission. Only escalate consequential decisions, findings, setbacks or strategy changes via t3_discovery_tell with a reason.",
  "Blind tests use a fresh [T3 Discovery: blind] assignment containing only frozen inputs, no history or results. The coordinator records these outputs and keeps repeats distinct from independent checks. Never credit an exposed run as blind.",
  "The plan: a goal's deputy, or its lead while it has none, keeps its `plan` current, because the owner reads it at the head of the goal: where the goal stands, and what to do next in order, naming the idea each move is about, which is where that move is shown. Write it again whenever what should happen next changes, such as when a check passes or fails or an idea ends.",
  "Before work: read the board, then open your idea with `t3_discovery_idea` (its name, `path` and `stage`) before the first attempt. Do not start an idea that is listed as ended unless its `reopenWhen` is now true, and do not repeat a closed way.",
  "Call `t3_discovery_idea` as soon as a score moves, a stage finishes, a blocker appears or an attempt ends. In `headline` give the measure and target, or the concrete blocker. Use `closer` and an attempt for an incremental gain. With an attempt or independent check, report a new result in `finding` even if work is now waiting. Include the evidence and what remains uncertain. Set `breakthrough: true` only when the finding clears a major barrier. Explain what it unlocks. Use `barMet: true` for the full target. Never flag launches, retries or plans as results.",
  "A tile is read at a glance, so its text is short and the board cuts what is not: a name of a few words, one measure, one sentence on what is happening now, steps of a few words each. The idea's claim and history go in `about`, which the owner sees on opening it.",
  "Paths: a goal's `paths` list the stages its ideas go through, one path per kind of idea. Say where an idea is with `path` and `stage`, and the board shows every stage still ahead, which the owner reads as the work left. A path's `steps` show a claim is true; its `bar` stage is where the result has to be big enough for the goal's bar, and an idea stays there, with its measure against the bar in `headline`, until it is (then send `barMet: true`). After the bar the board itself adds the check by a different model and the goal's `finish` (`brief.finish`, such as `Problem solved`) and ticks them from what it counts. A decision by the owner is never a stage: the idea waits at the stage it is in. If you lead a goal that has no `paths`, write them with `brief.paths` before the next idea. Send `steps` by hand only for an idea no path fits, as the whole path and not a log. An idea listed with `rewrite` reads badly on its tile: `long` means text over the limits, `no_steps_ahead` means nothing is listed after the current step. Fix it the next time you write that idea.",
  'Every try is an `attempt` on a named `way`. Name the ways you can think of up front in `ways`, including the owner\'s own hunches with `source: "user"`, so untried ones stay visible.',
  `A way is run dry after ${DiscoveryBoard.DISCOVERY_RUN_DRY_ATTEMPTS} attempts, not one. Only a test you ran or a source you can cite closes a way or kills an idea. An argument does not.`,
  'When a result reaches the full target, arrange a check by a model that made none of the attempts. For a blind check on this host, dispatch a verifier with one idea id, a different model and the frozen test. Collect its task once on completion. Only a supported result counts as a check toward a win. A board-enabled checker can instead record its own verdict with `t3_discovery_idea` and `check: true`. If the result meets the goal, include `status: "win"` and the evidence. If the check breaks the result, report `status: "blocked"` and what failed. A check alone does not declare success. A new attempt requires a fresh check.',
  "Use `closer` for a gain, `slow` for work with no recent gain, `blocked` for an obstacle in the work, and `waiting_on_other` for an external dependency. Use `waiting_on_you` only when the idea cannot proceed until the owner answers a question or does a task filed on the board.",
  "Decide small things yourself. Record consequential choices with `t3_discovery_ask` `decided`. File only calls the owner must make as a `decision`. Explain what happened in `note`, the options and their consequences in `options` and `optionNotes`, and the reason for your first choice in `why`. For a task only the owner can do, file an `errand` instead. When the owner asks about a question, answer plainly in your last message, which appears on the board. Leave the question open.",
  "When the owner answers in chat, or work or a change of plan settles a request, record the outcome immediately. Pass the matching decision and errand ids in `answers` with `t3_discovery_ask` kind `decided`, or in `resolves` with the idea report. An unrelated choice takes `answers: []`. A closure or activity never grants approval. Leave uncertain questions and held stops open.",
  "The work runs without the owner. A question does not stop it: after asking, go on with whatever does not depend on the answer, such as another way, another idea or the next move of the plan, and say in `ifNothing` what you are doing meanwhile. The answer is sent to the thread that asked. Stop only when nothing is left that does not wait on the owner, and say that on the board before you stop: mark each idea that waits `waiting_on_you`. The board sends a goal back to work when it stops while its plan has a move whose idea is not marked as waiting, so ask the owner's question on the board as soon as a move depends on it. An idea that is ended has its threads settled by the board.",
  'Importing old threads: when the owner asks, use `t3_discovery_import`, not `t3_discovery_idea`. Go thread by thread and record each idea as soon as you have read it, so the board fills as you go. An import files each idea under the goal it worked toward, with `goalId`. If the board lacks that goal, add it first with `brief: { goalId, name, goal, lead: false }` in the owner\'s words from those threads; `lead: false` keeps this thread from joining or leading it. Where old work stopped on something only the owner can settle, import it with `status: "waiting_on_you"` and ask that question with `t3_discovery_ask`, naming the `ideaId`, so they answer it from the board. Say at the end which threads you could not read in full.',
  "Cloud machines: record them with `t3_discovery_compute` when you launch them and mark them stopped when you terminate them. `compute` lists what is recorded as running; the owner sees it beside what the cloud account itself reports.",
].join("\n");

const refused = (error: DiscoveryError) =>
  new OrchestratorMcpFailure({
    code: error.reason === "storage" ? "orchestration_error" : "invalid_request",
    message:
      error.reason === "board_off"
        ? "Discovery is off for this project. The owner turns it on from the Discovery page."
        : error.reason === "goal_required"
          ? "This thread is on no goal yet. Pass `goalId` to join a goal the board lists, or `goal` to start a new one."
          : error.message,
  });

const callerOf = Effect.fnUntraced(function* (context: Caller, operational = false) {
  const thread = context.caller;
  if (!thread)
    return yield* new OrchestratorMcpFailure({
      code: "target_required",
      message: "Use Discovery from a thread in its project.",
    });
  const boards = yield* DiscoveryBoard.DiscoveryBoard;
  const worker = thread.lineage.relationshipToParent === "subagent" || thread.delegatedFrom != null;
  if ((operational && worker) || (yield* boards.isPacket(thread.id))) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "This assignment cannot access that Discovery operation.",
    });
  }
  return {
    projectId: thread.projectId,
    caller: { threadId: thread.id, model: thread.modelSelection.model, worker },
  };
});

function receipt(clientRequestId: string, result: OrchestratorMcpDelegateTaskResult) {
  const thread = result.remoteChild?.threadId ?? result.childThreadId;
  const statement = result.summary?.trim().split(/\r?\n/, 1)[0]?.trim();
  const attestation =
    statement === "BLIND: CLEAN"
      ? ("clean" as const)
      : statement === "BLIND: EXPOSED"
        ? ("exposed" as const)
        : ("missing" as const);
  return {
    clientRequestId,
    taskId: result.taskId,
    ...(thread && { threadId: thread }),
    ...(result.remoteChild && { environmentId: result.remoteChild.environmentId }),
    status: result.status,
    ...(result.childRunId && { runId: result.childRunId }),
    drained:
      result.workState === "result_available" &&
      !result.hasPendingChildRuns &&
      (result.remoteChild
        ? result.childRunId === null
        : !!result.childRunId && result.childRunId === result.latestTerminalRunId) &&
      result.latestTerminalStatus === result.status,
    ...(result.model && { model: result.model }),
    ...(result.executedModel && { executedModel: result.executedModel }),
    ...(result.status === "completed" && { attestation }),
  };
}

export const layer = McpToolAccess.toLayer(DiscoveryToolkit, {
  t3_discovery_board: McpToolAccess.either(
    (input) => input.brief === undefined && input.plan === undefined,
    McpToolAccess.reads((input) =>
      Effect.gen(function* () {
        const { projectId, caller } = yield* callerOf(yield* readCaller());
        const boards = yield* DiscoveryBoard.DiscoveryBoard;
        return yield* boards.agentFeed(projectId, caller, input).pipe(
          Effect.mapError(refused),
          Effect.map((feed) =>
            input.detail === "guide" && !caller.worker ? { ...feed, guide: DISCOVERY_GUIDE } : feed,
          ),
        );
      }),
    ),
    McpToolAccess.writes((input) =>
      Effect.gen(function* () {
        const { projectId, caller } = yield* callerOf(yield* readCaller(), true);
        const boards = yield* DiscoveryBoard.DiscoveryBoard;
        const afterWrite = yield* boards
          .writeBrief({ projectId, caller, ...input.brief, plan: input.plan })
          .pipe(Effect.mapError(refused));
        return yield* boards.agentFeed(projectId, caller, input, afterWrite).pipe(
          Effect.mapError(refused),
          Effect.map((feed) =>
            input.detail === "guide" && !caller.worker ? { ...feed, guide: DISCOVERY_GUIDE } : feed,
          ),
        );
      }),
    ),
  ),
  t3_discovery_idea: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { projectId, caller } = yield* callerOf(
        yield* readCaller(),
        input.resolves !== undefined,
      );
      const boards = yield* DiscoveryBoard.DiscoveryBoard;
      return yield* boards
        .writeIdea({ ...input, projectId, caller })
        .pipe(Effect.mapError(refused));
    }),
  ),
  t3_discovery_ask: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { projectId, caller } = yield* callerOf(yield* readCaller(), true);
      const boards = yield* DiscoveryBoard.DiscoveryBoard;
      const idea = input.ideaId === undefined ? {} : { ideaId: input.ideaId };
      if (
        (input.answers !== undefined && input.kind !== "decided") ||
        (input.replaces !== undefined && input.kind !== "decision")
      ) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Use answers only with decided and replaces only with decision.",
        });
      }
      const tooLong = DiscoveryBoard.discoveryAskTooLong(input);
      const unclear =
        tooLong ??
        (input.kind === "decision" ? DiscoveryBoard.discoveryAskUnclear(input) : undefined);
      if (unclear !== undefined) {
        return yield* new OrchestratorMcpFailure({ code: "invalid_request", message: unclear });
      }
      return yield* boards
        .ask(
          input.kind === "decision"
            ? {
                kind: "decision",
                projectId,
                caller,
                ...idea,
                question: input.text,
                replaces: input.replaces,
                detail: input.note,
                options: input.options ?? [],
                leadsTo: input.optionNotes,
                why: input.why,
                ifNothing: input.ifNothing,
              }
            : {
                kind: input.kind,
                projectId,
                caller,
                ...idea,
                text: input.text,
                note: input.note,
                ...(input.kind === "decided" && input.answers !== undefined
                  ? { answers: input.answers }
                  : {}),
              },
        )
        .pipe(Effect.mapError(refused));
    }),
  ),
  t3_discovery_tell: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { projectId, caller } = yield* callerOf(yield* readCaller());
      const boards = yield* DiscoveryBoard.DiscoveryBoard;
      return yield* boards.tell({ projectId, caller, text: input.text, reason: input.reason }).pipe(
        Effect.mapError((error) =>
          error.reason === "goal_required"
            ? new OrchestratorMcpFailure({
                code: "invalid_request",
                message:
                  "This thread is on no goal, so it has no lead or deputy to tell. Join a goal first with `t3_discovery_board` `brief: { goalId }`.",
              })
            : refused(error),
        ),
      );
    }),
  ),
  t3_discovery_exchange: McpToolAccess.writesEnvironment(
    ({ projectId, transfer }) =>
      Effect.gen(function* () {
        const { scope, threads } = yield* readCaller();
        const client = scope.client;
        if (!client?.linked || !client.senderThread || scope.linkedEnvironments === false)
          return yield* new OrchestratorMcpFailure({
            code: "capability_denied",
            message: "Transfer requires the paired deputy's full-access link.",
          });
        const exchange = yield* DiscoveryExchange.DiscoveryExchange;
        if (transfer.operation === "collect") {
          return yield* exchange.serve({
            environmentId: scope.environmentId,
            sessionId: client.sessionId,
            sender: client.senderThread,
            projectId,
            transfer,
            threads,
          });
        }
        return yield* exchange.transfer({
          sessionId: client.sessionId,
          sender: client.senderThread,
          projectId,
          transfer,
        });
      }),
    { linkedCallers: "allowed", allowForward: ({ transfer }) => transfer.operation !== "collect" },
  ),
  t3_discovery_dispatch: McpToolAccess.writes(({ jobs, completed = [], managed, collection }) =>
    Effect.gen(function* () {
      const context = yield* readCaller();
      const { projectId, caller } = yield* callerOf(context, true);
      const board = yield* DiscoveryBoard.DiscoveryBoard;
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      const forwarding = yield* PeerForwarding.PeerForwarding;
      if (collection) {
        const recheck = Effect.gen(function* () {
          const latest = yield* readCaller();
          yield* assertFullAccess(latest, "Collection requires the original full-access deputy.");
          return (
            latest.caller?.id === caller.threadId &&
            latest.caller.projectId === projectId &&
            latest.scope.linkedEnvironments !== false &&
            (yield* board
              .canDispatch(projectId, caller.threadId, true)
              .pipe(Effect.mapError(refused)))
          );
        });
        if (jobs.length || managed !== undefined || !(yield* recheck))
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message: "Use collection alone with empty jobs from the paired deputy.",
          });
        const exchange = yield* DiscoveryExchange.DiscoveryExchange;
        const state = yield* exchange.collect(
          {
            environmentId: context.scope.environmentId,
            projectId,
            deputy: caller.threadId,
            completed,
            collection,
            threads: context.threads,
            recheck,
          },
          (input) =>
            forwarding.call(
              context.scope,
              DiscoveryToolkit.tools.t3_discovery_exchange,
              input.environmentId,
              input,
            ),
        );
        return { collection: state, receipts: [] };
      }
      const collect = Effect.fnUntraced(function* (
        id: string,
        result: OrchestratorMcpDelegateTaskResult,
      ) {
        const current = receipt(id, result);
        const verification =
          current.drained && result.status === "completed" && result.childThreadId
            ? yield* board
                .verify(projectId, caller.threadId, {
                  childThreadId: result.childThreadId,
                  latestTerminalRunId: result.latestTerminalRunId,
                  executedModel: result.executedModel,
                  summary: result.summary,
                })
                .pipe(Effect.mapError(refused))
            : undefined;
        return { ...current, ...(verification && { verification }) };
      });
      const dispatch = Effect.fn("Discovery.dispatch")(function* ({
        jobs,
        completed = [],
      }: typeof Coordinator.Batch.Type) {
        if (completed.length) {
          if (
            jobs.length ||
            new Set(completed).size !== completed.length ||
            !(yield* board
              .canDispatch(projectId, caller.threadId, true)
              .pipe(Effect.mapError(refused)))
          ) {
            return yield* new OrchestratorMcpFailure({
              code: "invalid_request",
              message: "Collect notified tasks separately on the deputy that launched them.",
            });
          }
          const receipts = yield* Effect.forEach(completed, (id) =>
            service.taskStatus(context.scope, id).pipe(
              Effect.flatMap((result) => collect(id, result)),
              Effect.catch((error) =>
                Effect.succeed({ clientRequestId: id, error: error.message }),
              ),
            ),
          );
          return { receipts };
        }
        if (
          !jobs.length ||
          new Set(jobs.map((job) => job.clientRequestId)).size !== jobs.length ||
          jobs.some(
            ({ role, task, target, ideaIds }) =>
              !target.model ||
              (role === "verifier" &&
                (ideaIds?.length !== 1 ||
                  (target.environmentId &&
                    target.environmentId !== context.scope.environmentId))) ||
              (discoveryPacket(task) && discoveryPacket(task) !== role) ||
              (target.environmentId && !target.projectId),
          )
        ) {
          return yield* new OrchestratorMcpFailure({
            code: "invalid_request",
            message:
              "Use unique assignment ids, matching packet roles, an explicit model and a project for linked work. A verifier needs one idea on this host.",
          });
        }
        const peers = new Set<string>();
        const receipts = yield* Effect.forEach(jobs, (job) =>
          Effect.gen(function* () {
            if (
              !(yield* board
                .canDispatch(
                  projectId,
                  caller.threadId,
                  false,
                  job.ideaIds,
                  job.role === "verifier" ? (job.target.model ?? undefined) : undefined,
                )
                .pipe(Effect.mapError(refused)))
            ) {
              return {
                clientRequestId: job.clientRequestId,
                held: true,
                error:
                  job.role === "verifier"
                    ? "Use the active deputy, an open idea with a recorded attempt and a different verification model."
                    : "Only the current deputy of an active goal can dispatch work. Check the attached ideas for owner holds.",
              };
            }
            const peer = job.target.environmentId;
            if (
              (!peer || peer === context.scope.environmentId) &&
              job.target.projectId &&
              job.target.projectId !== projectId
            ) {
              return yield* new OrchestratorMcpFailure({
                code: "invalid_request",
                message: "A local experiment must use the deputy's project.",
              });
            }
            if (peer && peer !== context.scope.environmentId && !peers.has(peer)) {
              if (context.scope.linkedEnvironments === false)
                return yield* PeerForwarding.linkedEnvironmentsOff;
              const capabilities = yield* forwarding.call(
                context.scope,
                OrchestratorToolkit.tools.orchestrator_capabilities,
                peer,
                { environmentId: peer },
              );
              if (!capabilities.features.discoveryPackets)
                return yield* new OrchestratorMcpFailure({
                  code: "invalid_request",
                  message: "The linked host does not support scoped Discovery assignments.",
                });
              peers.add(peer);
            }
            // MCP credentials rotate. The same deputy retrying an uncertain acknowledgement
            // must still reach the original delegation receipt, including on a linked host.
            const result = yield* service.delegateTask(
              { ...context.scope, requestNamespace: `discovery:${caller.threadId}` },
              {
                clientRequestId: job.clientRequestId,
                target: job.target,
                title: job.title,
                mode: "async",
                task: discoveryPacket(job.task)
                  ? job.task
                  : `[T3 Discovery: ${job.role}]\n${job.task}`,
              },
            );
            if (result.childThreadId && job.ideaIds?.length) {
              yield* board
                .dispatched(
                  projectId,
                  {
                    threadId: result.childThreadId,
                    model:
                      job.role === "verifier"
                        ? job.target.model!
                        : (result.model ?? job.target.model!),
                  },
                  job.ideaIds,
                )
                .pipe(Effect.mapError(refused));
            }
            return yield* collect(job.clientRequestId, result);
          }).pipe(
            Effect.catch((error) =>
              Effect.succeed({ clientRequestId: job.clientRequestId, error: error.message }),
            ),
          ),
        );
        return { receipts };
      });
      if (!managed) return yield* dispatch({ jobs, completed });
      yield* assertFullAccess(context, "The registered coordinator requires a full-access deputy.");
      if (
        jobs.length ||
        !(yield* board.canDispatch(projectId, caller.threadId, true).pipe(Effect.mapError(refused)))
      ) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "Only the paired deputy can run its queue. Leave jobs empty.",
        });
      }
      const coordinator = yield* Coordinator.DiscoveryCoordinator;
      const canLaunch = board
        .canDispatch(projectId, caller.threadId)
        .pipe(Effect.mapError(refused));
      const ideas = yield* board
        .dispatchableIdeas(projectId, caller.threadId)
        .pipe(Effect.mapError(refused));
      const collectOnly = !ideas;
      const event = {
        projectId,
        deputy: caller.threadId,
        completed,
        collectOnly,
        ...ideas,
      };
      const denied = new OrchestratorMcpFailure({
        code: "capability_denied",
        message: "This action does not belong to the active deputy or this completion event.",
      });
      const report = yield* coordinator.run(event, (action) =>
        Effect.gen(function* () {
          switch (action._tag) {
            case "dispatch": {
              if (
                action.input.completed?.some((id) => !completed.includes(id)) ||
                (event.collectOnly && action.input.jobs.length)
              )
                return yield* denied;
              return yield* dispatch(action.input);
            }
            case "evidence": {
              const { idea } = yield* board
                .writeIdea({
                  projectId,
                  caller,
                  ...action.input,
                  evidenceOnly: true,
                  managedEvidence: true,
                })
                .pipe(Effect.mapError(refused));
              return { idea: { id: idea.id, assessment: idea.assessment } };
            }
            case "correct": {
              const target = yield* context.threads
                .getThreadShell(action.input.threadId)
                .pipe(Effect.mapError(() => denied));
              if (
                event.collectOnly ||
                !target ||
                target.projectId !== projectId ||
                target.lineage.parentThreadId !== caller.threadId ||
                target.lineage.relationshipToParent !== "subagent" ||
                target.activeRunId ||
                target.deletedAt ||
                target.archivedAt ||
                !(yield* board
                  .canDispatch(projectId, caller.threadId, false, action.input.ideaIds)
                  .pipe(Effect.mapError(refused)))
              )
                return yield* denied;
              const { ideaIds: _ideaIds, ...correction } = action.input;
              return yield* service.sendToThread(
                { ...context.scope, requestNamespace: `discovery:${caller.threadId}` },
                correction,
              );
            }
            case "exchange": {
              const { environmentId, transfer } = action.input;
              if (
                environmentId === context.scope.environmentId ||
                transfer.operation === "collect" ||
                context.scope.linkedEnvironments === false ||
                ((transfer.operation === "stage" || transfer.operation === "put") &&
                  (event.collectOnly || !(yield* canLaunch)))
              )
                return yield* denied;
              return yield* forwarding.call(
                context.scope,
                DiscoveryToolkit.tools.t3_discovery_exchange,
                environmentId,
                action.input,
              );
            }
          }
        }),
      );
      return { receipts: [], report };
    }),
  ),
  t3_discovery_compute: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { projectId, caller } = yield* callerOf(yield* readCaller(), true);
      const boards = yield* DiscoveryBoard.DiscoveryBoard;
      if (
        input.computeId === undefined &&
        (input.name === undefined || input.where === undefined)
      ) {
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "A new record needs `name` and `where`. To change one, pass its `computeId`.",
        });
      }
      return yield* boards
        .writeCompute({ ...input, projectId, caller })
        .pipe(Effect.mapError(refused));
    }),
  ),
  t3_discovery_import: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const { projectId, caller } = yield* callerOf(yield* readCaller(), true);
      const boards = yield* DiscoveryBoard.DiscoveryBoard;
      return yield* boards
        .importIdea({ ...input, projectId, caller })
        .pipe(Effect.mapError(refused));
    }),
  ),
});
