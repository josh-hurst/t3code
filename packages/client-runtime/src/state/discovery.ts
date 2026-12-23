import {
  DISCOVERY_LANES,
  discoveryAttention,
  type DiscoveryBoard,
  discoveryHeat,
  type DiscoveryHeat,
  type DiscoveryHelper,
  type DiscoveryIdea,
  type DiscoveryMachineLoad,
  type DiscoveryNews,
  type DiscoveryRunning,
  WS_METHODS,
} from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

export function createDiscoveryEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    boards: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:discovery:boards",
      tag: WS_METHODS.discoverySubscribeBoards,
    }),
    board: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:discovery:board",
      tag: WS_METHODS.discoverySubscribeBoard,
    }),
    running: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:discovery:running",
      tag: WS_METHODS.discoverySubscribeRunning,
    }),
    idea: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:discovery:idea",
      tag: WS_METHODS.discoverySubscribeIdea,
    }),
    archive: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:discovery:archive",
      tag: WS_METHODS.discoveryArchive,
      staleTimeMs: 0,
    }),
    machine: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:discovery:machine",
      tag: WS_METHODS.discoveryMachine,
      staleTimeMs: 60_000,
    }),
    cloud: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:discovery:cloud",
      tag: WS_METHODS.discoveryCloud,
      staleTimeMs: 60_000,
      refreshIntervalMs: 60_000,
    }),
    setBoard: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:discovery:setBoard",
      tag: WS_METHODS.discoverySetBoard,
    }),
    addIdea: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:discovery:addIdea",
      tag: WS_METHODS.discoveryAddIdea,
    }),
    steer: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:discovery:steer",
      tag: WS_METHODS.discoverySteer,
    }),
    answer: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:discovery:answer",
      tag: WS_METHODS.discoveryAnswer,
    }),
  };
}

/** Someone other than its author read the result and it held. */
export const ideaIsChecked = ({ checks, ending }: DiscoveryIdea) =>
  ending?.how === "found" || (checks?.passed ?? 0) > 0;

/** How hot an idea is by its researchers' own account, or nothing before the first word. */
export const ideaHeat = (idea: DiscoveryIdea): DiscoveryHeat | undefined =>
  idea.pulse && discoveryHeat(idea.pulse.momentum, idea.size?.level, ideaIsChecked(idea));

const isOpen = (idea: DiscoveryIdea) => !idea.ending && !idea.carried;
/** Work has gone into it and it has not ended, whether or not someone is at it this minute. */
const isUnderWay = (idea: DiscoveryIdea) =>
  isOpen(idea) &&
  (idea.state === "working" || idea.state === "checking" || idea.sessions > 0 || !!idea.pulse);

/** The ideas under way, the most promising first, then those still to come and those that ended. */
export function discoveryGroups(ideas: ReadonlyArray<DiscoveryIdea>) {
  const heat = (idea: DiscoveryIdea) => ideaHeat(idea) ?? 1.5;
  const underWay = ideas
    .filter(isUnderWay)
    .sort(
      (left, right) =>
        heat(right) - heat(left) || (right.pulse?.at ?? "").localeCompare(left.pulse?.at ?? ""),
    );
  const rest = ideas.filter((idea) => isOpen(idea) && !isUnderWay(idea));
  return {
    underWay,
    next: rest.filter((idea) => idea.state !== "waiting"),
    waiting: rest.filter((idea) => idea.state === "waiting"),
    found: ideas.filter((idea) => idea.state === "found"),
    dead: ideas.filter((idea) => idea.state === "dead"),
    aside: ideas.filter((idea) => idea.state === "set_aside" && !idea.carried),
    carried: ideas.filter((idea) => idea.carried),
  };
}

const DAY_MS = 86_400_000;

export interface DiscoveryMood {
  /** The moment that says most about how it is going. */
  readonly headline: DiscoveryNews | undefined;
  readonly unseen: number;
  readonly hot: number;
  readonly moving: number;
  readonly stuck: number;
}

/**
 * How the whole project is going: its best moment since the owner last looked, or of the last day
 * when nothing is new or they never looked before.
 */
export function discoveryMood(board: DiscoveryBoard, seenThrough: number): DiscoveryMood {
  const { ideas, news } = board;
  const unseen = news.filter((item) => Date.parse(item.at) > seenThrough);
  const newest = Date.parse(news[0]?.at ?? "");
  const recent = news.filter((item) => newest - Date.parse(item.at) < DAY_MS);
  // The news come newest first, and the sort keeps that order between equals.
  const [headline] = [...(seenThrough > 0 && unseen.length > 0 ? unseen : recent)].sort(
    (left, right) => right.heat - left.heat,
  );
  const mood = { hot: 0, moving: 0, stuck: 0 };
  for (const idea of ideas) {
    const heat = ideaHeat(idea);
    if (heat === undefined || !isOpen(idea)) continue;
    mood[heat >= 3 ? "hot" : heat === 0 || idea.pulse?.momentum === "stuck" ? "stuck" : "moving"] +=
      1;
  }
  return { headline, unseen: unseen.length, ...mood };
}

/** More places the board needs before an idea gets all the researchers it may have. */
export function discoveryShortfall(
  idea: DiscoveryIdea,
  board: DiscoveryBoard,
  running: ReadonlyArray<DiscoveryRunning>,
): number {
  if (!board.engine.on || !isOpen(idea) || idea.waiting) return 0;
  const sessions = running.filter(
    (row) => row.kind !== "task" && row.kind !== "chat" && row.kind !== "linked",
  );
  const own = sessions.filter((row) => row.ideaId === idea.id && row.kind === "work").length;
  // A claimed result is read, not worked on by more people.
  const wanted = idea.checks ? 0 : DISCOVERY_LANES[discoveryAttention(idea, board.engine)];
  const free = Math.max(0, board.engine.atOnce - sessions.length);
  return Math.max(0, wanted - own - free);
}

export interface DiscoveryAgent {
  readonly helper: DiscoveryHelper;
  readonly helpers: ReadonlyArray<DiscoveryAgent>;
}

export interface DiscoveryAgents {
  readonly row: DiscoveryRunning;
  readonly helpers: ReadonlyArray<DiscoveryAgent>;
  /** Itself and everyone below it on this branch, of those at work now. */
  readonly count: number;
}

export interface DiscoveryBranch {
  /** An area, or the environment a machine is. Undefined for what belongs to no topic or is here. */
  readonly key: string | undefined;
  readonly agents: ReadonlyArray<DiscoveryAgents>;
  readonly count: number;
  readonly load?: DiscoveryMachineLoad;
}

/** `Map.groupBy`, which the phones' engine does not have. */
const groupBy = <K, T>(items: ReadonlyArray<T>, keyOf: (item: T) => K): ReadonlyMap<K, T[]> => {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
};

const helpersOf = (helpers: ReadonlyArray<DiscoveryHelper>): ReadonlyArray<DiscoveryAgent> => {
  const known = new Set(helpers.map((helper) => helper.id));
  // One whose starter already finished hangs from the thread itself.
  const byParent = groupBy(helpers, ({ parentId }) =>
    parentId !== undefined && known.has(parentId) ? parentId : undefined,
  );
  const under = (parent: string | undefined): ReadonlyArray<DiscoveryAgent> =>
    (byParent.get(parent) ?? []).map((helper) => ({ helper, helpers: under(helper.id) }));
  return under(undefined);
};

const branch = (
  key: string | undefined,
  rows: ReadonlyArray<DiscoveryRunning>,
): DiscoveryBranch => {
  const agents = rows.map((row) => ({
    row,
    helpers: helpersOf(row.helpers ?? []),
    count: (row.idle || row.unreachable ? 0 : 1) + (row.helpers?.length ?? 0),
  }));
  return { key, agents, count: agents.reduce((sum, one) => sum + one.count, 0) };
};

const largestFirst = (branches: ReadonlyArray<DiscoveryBranch>) =>
  [...branches].sort((left, right) => right.count - left.count);

/** Who is at work for each area of the research. */
export function discoveryAgentsByTopic(
  running: ReadonlyArray<DiscoveryRunning>,
  ideas: ReadonlyArray<DiscoveryIdea>,
): ReadonlyArray<DiscoveryBranch> {
  const areas = new Map(ideas.map((idea) => [idea.id, idea.area]));
  const byArea = groupBy(running, (row) =>
    row.ideaId === undefined ? undefined : areas.get(row.ideaId),
  );
  return largestFirst([...byArea].map(([area, rows]) => branch(area, rows)));
}

/** Who is at work on each machine. An agent its parent placed elsewhere is listed where it runs. */
export function discoveryAgentsByMachine(
  running: ReadonlyArray<DiscoveryRunning>,
  machines: ReadonlyArray<DiscoveryMachineLoad>,
): ReadonlyArray<DiscoveryBranch> {
  const rows: DiscoveryRunning[] = [];
  for (const { helpers = [], ...row } of running) {
    const away = helpers.filter(
      (helper) => helper.environmentId !== undefined && helper.environmentId !== row.environmentId,
    );
    const here = helpers.filter((helper) => !away.includes(helper));
    rows.push(here.length === 0 ? row : { ...row, helpers: here });
    for (const { parentId: _parentId, ...helper } of away) {
      rows.push({
        ...helper,
        kind: "task",
        startedAt: row.startedAt,
        ...(row.ideaId === undefined ? {} : { ideaId: row.ideaId }),
      });
    }
  }
  return largestFirst(
    [...groupBy(rows, (row) => row.environmentId)].map(([environmentId, own]) => {
      const load = machines.find((machine) => machine.environmentId === environmentId);
      return { ...branch(environmentId, own), ...(load === undefined ? {} : { load }) };
    }),
  );
}
