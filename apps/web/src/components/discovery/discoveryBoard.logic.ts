import type {
  DiscoveryBoard,
  DiscoveryCloud,
  DiscoveryCompute,
  DiscoveryEndingHow,
  DiscoveryGoal,
  DiscoveryIdea,
  DiscoveryStatus,
} from "@t3tools/contracts";
import { msg } from "gt-react";

export const DISCOVERY_STATUS_LABEL: Record<DiscoveryStatus, string> = {
  waiting_on_you: msg("Waiting on you"),
  win: msg("Verified win"),
  blocked: msg("Blocked"),
  waiting_on_other: msg("Waiting on someone else"),
  slow: msg("Slow"),
  closer: msg("Getting closer"),
};

export const DISCOVERY_ENDING_LABEL: Record<DiscoveryEndingHow, string> = {
  won: msg("Won"),
  killed_by_test: msg("Killed by a test"),
  ruled_out_by_source: msg("Ruled out by a source"),
  shelved: msg("Shelved"),
  untested: msg("Never tested"),
};

export const DISCOVERY_ENDING_BADGE = {
  won: "success",
  killed_by_test: "error",
  ruled_out_by_source: "outline",
  shelved: "secondary",
  untested: "warning",
} as const satisfies Record<DiscoveryEndingHow, string>;

/** One colour per status, used by the pill, the current step and the progress bar alike. */
export const DISCOVERY_STATUS_STYLE: Record<
  DiscoveryStatus,
  {
    readonly pill: string;
    readonly dot: string;
    readonly tint: string;
    readonly mark: string;
    readonly edge: string;
  }
> = {
  waiting_on_you: {
    pill: "bg-warning/8 text-warning-foreground dark:bg-warning/16",
    dot: "bg-warning",
    tint: "bg-warning/8 dark:bg-warning/10",
    mark: "bg-warning",
    edge: "border-warning/50",
  },
  win: {
    pill: "bg-success text-background",
    dot: "bg-background",
    tint: "bg-success/8 dark:bg-success/10",
    mark: "bg-success",
    edge: "border-success/50",
  },
  blocked: {
    pill: "bg-destructive/8 text-destructive-foreground dark:bg-destructive/16",
    dot: "bg-destructive",
    tint: "bg-destructive/8 dark:bg-destructive/10",
    mark: "bg-destructive",
    edge: "border-border",
  },
  waiting_on_other: {
    pill: "bg-muted-foreground/12 text-muted-foreground",
    dot: "bg-muted-foreground",
    tint: "bg-muted-foreground/8",
    mark: "bg-muted-foreground",
    edge: "border-border",
  },
  slow: {
    pill: "bg-info/8 text-info-foreground dark:bg-info/16",
    dot: "bg-info",
    tint: "bg-info/8 dark:bg-info/10",
    mark: "bg-info",
    edge: "border-border",
  },
  closer: {
    pill: "bg-success/8 text-success-foreground dark:bg-success/16",
    dot: "bg-success",
    tint: "bg-success/8 dark:bg-success/10",
    mark: "bg-success",
    edge: "border-border",
  },
};

export interface DiscoveryComputeRow {
  readonly record: DiscoveryCompute;
  readonly ranMs: number;
  /** US dollars so far, or null when the agent gave no hourly cost. */
  readonly spend: number | null;
  /** Until it turns itself off: negative once that time has passed, null with no timer set. */
  readonly shutsDownInMs: number | null;
  /** How many of its machines the cloud account lists as running; null when it cannot be told. */
  readonly listed: number | null;
}

const HOUR_MS = 3_600_000;

/** What agents recorded, set against what the cloud account itself lists. */
export function discoveryCloudRows(
  compute: ReadonlyArray<DiscoveryCompute>,
  cloud: DiscoveryCloud | null,
  now: number,
) {
  const listedIds =
    cloud?.available === true ? new Set(cloud.machines.map((machine) => machine.id)) : null;
  const rows = compute.map((record): DiscoveryComputeRow => {
    const ranMs = Math.max(
      0,
      (record.stoppedAt === undefined ? now : Date.parse(record.stoppedAt)) -
        Date.parse(record.startedAt),
    );
    return {
      record,
      ranMs,
      spend: record.costPerHour === undefined ? null : (record.costPerHour * ranMs) / HOUR_MS,
      shutsDownInMs: record.shutsDownAt === undefined ? null : Date.parse(record.shutsDownAt) - now,
      listed:
        listedIds === null || record.machineIds.length === 0
          ? null
          : record.machineIds.filter((id) => listedIds.has(id)).length,
    };
  });
  const running = rows.filter((row) => row.record.stoppedAt === undefined);
  const recordedIds = new Set(compute.flatMap((record) => record.machineIds));
  return {
    running,
    stopped: rows.filter((row) => row.record.stoppedAt !== undefined),
    /** Running in the account with no record on this board, running or lately stopped. */
    unrecorded:
      cloud?.available === true
        ? cloud.machines.filter((machine) => !recordedIds.has(machine.id))
        : [],
    ratePerHour: running.reduce((total, row) => total + (row.record.costPerHour ?? 0), 0),
  };
}

const TILE_STEPS_AHEAD = 3;

/**
 * What a tile says about an idea's steps. Finished steps are a count and only the next few ahead
 * are named, so the step being worked on is what the eye lands on. `unlisted` is set when the
 * record stops at the present though the idea cannot be at its end.
 */
export function discoveryTileSteps(
  idea: Pick<DiscoveryIdea, "steps" | "rewrite">,
  current: DiscoveryIdea["steps"][number] | null,
) {
  const ahead = idea.steps.filter((step) => step !== current && step.state !== "done");
  return {
    done: idea.steps.filter((step) => step !== current && step.state === "done").length,
    ahead: ahead.slice(0, TILE_STEPS_AHEAD),
    more: Math.max(0, ahead.length - TILE_STEPS_AHEAD),
    unlisted: idea.rewrite?.includes("no_steps_ahead") === true,
  };
}

/** The active ideas under the goal each works toward, goals in board order, unfiled ideas last. */
export function discoveryIdeasByGoal(
  board: Pick<DiscoveryBoard, "goals" | "ideas">,
): ReadonlyArray<{
  readonly goal: DiscoveryGoal | null;
  readonly ideas: ReadonlyArray<DiscoveryIdea>;
}> {
  const filed = new Set(board.goals.map((goal) => goal.id));
  const unfiled = board.ideas.filter(
    (idea) => idea.goalId === undefined || !filed.has(idea.goalId),
  );
  return [
    ...board.goals.map((goal) => ({
      goal,
      ideas: board.ideas.filter((idea) => idea.goalId === goal.id),
    })),
    ...(unfiled.length === 0 ? [] : [{ goal: null, ideas: unfiled }]),
  ];
}

/**
 * The ideas a goal's plan names, in the plan's order, and the rest. With no plan, or one that
 * names nothing on the board, every idea is shown: nothing says which are set aside. A verified
 * win is always shown.
 */
export function discoveryIdeasInPlay(
  goal: Pick<DiscoveryGoal, "plan"> | null,
  ideas: ReadonlyArray<DiscoveryIdea>,
): {
  readonly pursued: ReadonlyArray<DiscoveryIdea>;
  readonly setAside: ReadonlyArray<DiscoveryIdea>;
} {
  const named = new Set((goal?.plan?.next ?? []).flatMap((move) => move.ideaId ?? []));
  const planned = Array.from(named).flatMap((id) => ideas.filter((idea) => idea.id === id));
  if (planned.length === 0) return { pursued: ideas, setAside: [] };
  const pursued = [
    ...planned,
    ...ideas.filter((idea) => idea.status === "win" && !named.has(idea.id)),
  ];
  return { pursued, setAside: ideas.filter((idea) => !pursued.includes(idea)) };
}

/**
 * Ideas that wait on the owner with no question filed for them, as an import of old threads leaves
 * them. They are listed with the questions so the owner can still answer from the board.
 */
export function discoveryWaitingIdeas(
  board: Pick<DiscoveryBoard, "ideas" | "decisions">,
): ReadonlyArray<DiscoveryIdea> {
  const asked = new Set(board.decisions.map((decision) => decision.ideaId));
  return board.ideas.filter((idea) => idea.status === "waiting_on_you" && !asked.has(idea.id));
}
