import {
  formatCompactRelativeElapsed,
  relativeTimeElapsedMs,
} from "@t3tools/client-runtime/relative-time";
import {
  adjacentGroupMembers,
  threadGroupIcons,
} from "@t3tools/client-runtime/state/thread-groups";
import {
  buildThreadListItems as buildSharedThreadListItems,
  buildThreadListRowItems as buildSharedThreadListRowItems,
  createMemoizedSectionThreadSorters,
  createMemoizedSettledThreadSorter,
  deriveThreadListShelves,
  layoutThreadGroupSection,
  partitionThreadList,
  resolveThreadListWokeAt,
  THREAD_LIST_SETTLED_PAGE_COUNT,
  threadListRowsAreEqual as sharedThreadListRowsAreEqual,
  type ThreadListGroupHeadingPlacement,
  type ThreadListGroupListItem as SharedThreadListGroupListItem,
  type ThreadListItem as SharedThreadListItem,
  type ThreadListLayout as SharedThreadListLayout,
  type ThreadListPendingListItem,
  type ThreadListProjectFolderListItem,
  type ThreadListProjectFolderMoreListItem,
  type ThreadListSection,
  type ThreadListSettledShelfListItem as SharedThreadListSettledShelfListItem,
  type ThreadListSnoozedShelfListItem as SharedThreadListSnoozedShelfListItem,
  type ThreadListThreadRow as SharedThreadListThreadRow,
  type ThreadListVariant,
  type ThreadListWorkingShelfListItem as SharedThreadListWorkingShelfListItem,
} from "@t3tools/client-runtime/state/thread-list";
import {
  SEMANTIC_SEARCH_DISPLAY_LIMIT,
  threadSearchMatchKey,
} from "@t3tools/client-runtime/state/thread-search";
import {
  laterWhenLabel,
  resolveSnoozePresets,
  snoozeWakeAtMs,
  snoozeWakeLabel,
  threadLaterAt,
  type SnoozePreset,
} from "@t3tools/client-runtime/state/thread-settled";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  AUTO_SETTLE_SOON_MS,
  sortLaterThreads,
  sortNeedsYouThreads,
  sortTrailThreads,
  splitTrail,
  threadAutoSettleAt,
  threadCardRowLine,
  threadLaterLead,
  threadNeedsYou,
  threadRecentAt,
  threadRowLineText,
  threadRowProjectName,
  threadSettlingStatus,
  trailMoreLabel,
} from "@t3tools/client-runtime/state/thread-zones";
import type { EnvironmentId } from "@t3tools/contracts";
import type { SnoozePresetSetting } from "@t3tools/contracts/settings";
import { foldSearchQuery } from "@t3tools/shared/paletteSearch";
import type { MenuAction } from "@react-native-menu/menu";
import { mSource, msg, part as gtPart, plural } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";

export interface ThreadListItem extends SharedThreadListItem {
  /** The card's line, or its open question in Needs you; only in the self-filing list. */
  readonly cardLine: string | null;
  /** The project's name on its own line above a slim row's title; only in the self-filing list. */
  readonly projectLine: string | null;
  /** A row in the self-filing list's Needs you, which tints its card as on web. */
  readonly needsYou?: boolean;
}

export interface ThreadListLayout extends Omit<SharedThreadListLayout, "items"> {
  readonly items: ThreadListItem[];
  readonly needsYouHeaderIndex: number | null;
  readonly needsYouCount: number;
  readonly trailHeaderIndex: number | null;
  readonly trailCount: number;
  /** The Trail rows past the first eight; null while there are none. */
  readonly trailMore: { readonly moreToday: number; readonly earlier: number } | null;
  /** Every Trail thread, folded or not, except the open one. */
  readonly trailClearThreads: ReadonlyArray<EnvironmentThreadShell>;
  /** Apart from `groupHeadings`: a group can have threads in both Needs you and the Trail. */
  readonly trailGroupHeadings: ReadonlyArray<ThreadListGroupHeadingPlacement>;
  /** Threads listed only because they matched the search by meaning. */
  readonly semanticOnlyThreadKeys: ReadonlySet<string>;
  readonly semanticHeaderIndex: number | null;
  readonly semanticCount: number;
}

/** First and last row of a run, which round a section card's corners. */
interface CardEdges {
  readonly cardStart: boolean;
  readonly cardEnd: boolean;
}

export interface ThreadListThreadRow extends Omit<SharedThreadListThreadRow, "item">, CardEdges {
  readonly item: ThreadListItem;
  /** "Settling in 12 min", from the list's clock, in a quiet row's last hour. */
  readonly settlingLabel: string | undefined;
}

export interface ThreadListGroupListItem extends SharedThreadListGroupListItem, CardEdges {
  /** A heading in Needs you, whose card is tinted. */
  readonly needsYou: boolean;
}

export interface ThreadListWorkingShelfListItem extends SharedThreadListWorkingShelfListItem {
  /** Leads the self-filing Working and Later stack, so extra space sets it apart from the Trail. */
  readonly spacedAbove: boolean;
}

export interface ThreadListSnoozedShelfListItem extends SharedThreadListSnoozedShelfListItem {
  readonly label: "Snoozed" | "Later";
  /** Leads the self-filing Working and Later stack, so extra space sets it apart from the Trail. */
  readonly spacedAbove: boolean;
}

export interface ThreadListSettledShelfListItem extends SharedThreadListSettledShelfListItem {
  readonly label: "Settled" | "History";
  /** The header offers "All", which opens every topic; only where a server keeps topics. */
  readonly showsAll: boolean;
}

export interface ThreadListSectionHeaderListItem {
  readonly type: "list-section-header";
  readonly key: "list-needs-you-header" | "list-trail-header" | "list-semantic-header";
  readonly title: "Needs you" | "Recent" | "By meaning";
  readonly count: number;
  /** What the header's Clear settles; on the item so a recycled cell never settles an old set. */
  readonly clearThreads: ReadonlyArray<EnvironmentThreadShell> | null;
  readonly disabled: boolean;
}

export interface ThreadListTrailMoreListItem {
  readonly type: "list-trail-more";
  readonly key: "list-trail-more";
  readonly label: string;
  readonly expanded: boolean;
  readonly disabled: boolean;
}

/** Ends Recent after the server settled threads while the app was in the background. */
export interface ThreadListSettledAwayListItem {
  readonly type: "list-settled-away";
  readonly key: "list-settled-away";
  /** What Undo un-settles; on the item so a recycled cell never undoes an old set. */
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly disabled: boolean;
}

export type ThreadListRowItem =
  | ThreadListThreadRow
  | ThreadListGroupListItem
  | ThreadListPendingListItem<PendingNewTask>
  | ThreadListProjectFolderListItem
  | ThreadListProjectFolderMoreListItem
  | ThreadListWorkingShelfListItem
  | ThreadListSnoozedShelfListItem
  | ThreadListSettledShelfListItem
  | ThreadListSectionHeaderListItem
  | ThreadListTrailMoreListItem
  | ThreadListSettledAwayListItem;

export function isThreadListRowItem(value: { readonly type: string }): value is ThreadListRowItem {
  return (
    value.type === "list-thread" ||
    value.type === "list-group" ||
    value.type === "list-pending" ||
    value.type === "list-project-folder" ||
    value.type === "list-project-folder-more" ||
    value.type === "list-working-shelf" ||
    value.type === "list-snoozed-shelf" ||
    value.type === "list-settled-shelf" ||
    value.type === "list-section-header" ||
    value.type === "list-trail-more" ||
    value.type === "list-settled-away"
  );
}

/** Compare rebuilt items by content so minute ticks and partition runs do not re-render every mounted row. */
export function threadListRowsAreEqual(
  previous: ThreadListRowItem,
  item: ThreadListRowItem,
): boolean {
  switch (item.type) {
    case "list-section-header":
      return (
        previous.type === "list-section-header" &&
        previous.key === item.key &&
        previous.count === item.count &&
        previous.disabled === item.disabled &&
        sameThreadKeys(previous.clearThreads, item.clearThreads)
      );
    case "list-trail-more":
      return (
        previous.type === "list-trail-more" &&
        previous.label === item.label &&
        previous.expanded === item.expanded &&
        previous.disabled === item.disabled
      );
    case "list-settled-away":
      return (
        previous.type === "list-settled-away" &&
        previous.disabled === item.disabled &&
        sameThreadKeys(previous.threads, item.threads) &&
        previous.threads.every((thread, index) => thread.title === item.threads[index]!.title)
      );
    case "list-thread":
      return (
        previous.type === "list-thread" &&
        sharedThreadListRowsAreEqual(previous, item) &&
        previous.item.cardLine === item.item.cardLine &&
        previous.item.projectLine === item.item.projectLine &&
        previous.item.needsYou === item.item.needsYou &&
        previous.settlingLabel === item.settlingLabel &&
        previous.cardStart === item.cardStart &&
        previous.cardEnd === item.cardEnd
      );
    case "list-group":
      return (
        previous.type === "list-group" &&
        sharedThreadListRowsAreEqual(previous, item) &&
        previous.needsYou === item.needsYou &&
        previous.cardStart === item.cardStart &&
        previous.cardEnd === item.cardEnd
      );
    case "list-working-shelf":
      return (
        previous.type === "list-working-shelf" &&
        sharedThreadListRowsAreEqual(previous, item) &&
        previous.spacedAbove === item.spacedAbove
      );
    case "list-snoozed-shelf":
      return (
        previous.type === "list-snoozed-shelf" &&
        sharedThreadListRowsAreEqual(previous, item) &&
        previous.label === item.label &&
        previous.spacedAbove === item.spacedAbove
      );
    case "list-settled-shelf":
      return (
        previous.type === "list-settled-shelf" &&
        sharedThreadListRowsAreEqual(previous, item) &&
        previous.label === item.label &&
        previous.showsAll === item.showsAll
      );
    case "list-pending":
      return previous.type === "list-pending" && sharedThreadListRowsAreEqual(previous, item);
    case "list-project-folder":
      return (
        previous.type === "list-project-folder" && sharedThreadListRowsAreEqual(previous, item)
      );
    case "list-project-folder-more":
      return (
        previous.type === "list-project-folder-more" && sharedThreadListRowsAreEqual(previous, item)
      );
  }
}

function sameThreadKeys(
  left: ReadonlyArray<EnvironmentThreadShell> | null,
  right: ReadonlyArray<EnvironmentThreadShell> | null,
): boolean {
  if (left === null || right === null) return left === right;
  return (
    left.length === right.length &&
    left.every(
      (thread, index) =>
        thread.id === right[index]!.id && thread.environmentId === right[index]!.environmentId,
    )
  );
}

const keyOf = (thread: EnvironmentThreadShell) => `${thread.environmentId}:${thread.id}`;

const NO_THREAD_KEYS: ReadonlySet<string> = new Set();

const EMPTY_TIDE_LAYOUT = {
  needsYouHeaderIndex: null,
  needsYouCount: 0,
  trailHeaderIndex: null,
  trailCount: 0,
  trailMore: null,
  trailClearThreads: [],
  trailGroupHeadings: [],
} satisfies Partial<ThreadListLayout>;

const EMPTY_SEMANTIC_LAYOUT = {
  semanticOnlyThreadKeys: NO_THREAD_KEYS,
  semanticHeaderIndex: null,
  semanticCount: 0,
} satisfies Partial<ThreadListLayout>;

interface ThreadListTideInput {
  readonly trailExpanded: boolean;
  /** Any time on the local day whose threads the Trail's expander counts as today. */
  readonly day: number;
  /** From `createOpenThreadPlacementHold`, called with `selectedThreadKey`. */
  readonly holdNeedsYou?: (
    key: string,
    needsYou: boolean,
    sentAt: string | null,
    card: EnvironmentThreadShell["card"],
  ) => boolean;
}

type BuildThreadListItemsInput = Parameters<typeof buildSharedThreadListItems>[0] & {
  readonly semanticMatchedThreadKeys?: ReadonlySet<string>;
  /** Each environment's `laterRecheckLimit`, for "Re-check 2 of 3" on Later rows. */
  readonly laterRecheckLimits?: ReadonlyMap<EnvironmentId, number>;
  /** The self-filing list: Needs you, the Trail, Working, then Later. Ignores project folders. */
  readonly tide?: ThreadListTideInput;
  /** Names a row's project in the self-filing list. */
  readonly projectTitleOf?: (thread: EnvironmentThreadShell) => string | null;
};

/**
 * Splits the active threads into Needs you (longest wait first) and the Trail (latest message
 * you sent first).
 */
function arrangeThreadListTide(
  active: ReadonlyArray<EnvironmentThreadShell>,
  tide: ThreadListTideInput,
  selectedThreadKey: string | null,
) {
  const needsYou: EnvironmentThreadShell[] = [];
  const rest: EnvironmentThreadShell[] = [];
  for (const thread of active) {
    const needs = threadNeedsYou(thread, { includeCompleted: false });
    const sentAt =
      (thread.latestUserAuthoredMessageAt === undefined
        ? thread.latestRun?.requestedAt
        : thread.latestUserAuthoredMessageAt) ?? null;
    const placed = tide.holdNeedsYou?.(keyOf(thread), needs, sentAt, thread.card) ?? needs;
    (placed ? needsYou : rest).push(thread);
  }
  const trail = sortTrailThreads(rest);
  const split = splitTrail(trail, { now: tide.day });
  const folded = [...split.moreToday, ...split.earlier];
  return {
    needsYou: sortNeedsYouThreads(needsYou),
    trail,
    // The open thread stays listed, as it does in a collapsed shelf.
    visibleTrail:
      tide.trailExpanded || folded.length === 0
        ? trail
        : [...split.head, ...folded.filter((thread) => keyOf(thread) === selectedThreadKey)],
    trailMore:
      folded.length === 0
        ? null
        : { moreToday: split.moreToday.length, earlier: split.earlier.length },
  };
}

/**
 * A slim row in the self-filing list: the outcome (the row draws its own Done or Question lead).
 * A Later row leads with what it waits for instead, such as "Re-check 2 of 3" and its reason.
 */
function slimRowLine(
  thread: EnvironmentThreadShell,
  later: { readonly recheckLimit: number | null } | null = null,
): string | null {
  const lead = later === null ? null : threadLaterLead(thread, later);
  const line = threadCardRowLine(thread.card, { needsYou: false });
  return lead === null ? line : threadRowLineText({ owed: lead.word, line: lead.text ?? line });
}

/** The project a row names, unless the list is scoped to one. */
function rowProjectLine(
  thread: EnvironmentThreadShell,
  input: Pick<BuildThreadListItemsInput, "projectTitleOf" | "projectRefs">,
): string | null {
  return threadRowProjectName(input.projectTitleOf?.(thread), {
    singleProject: input.projectRefs != null,
    underProjectLabel: false,
  });
}

/**
 * A heading shows one wake time for its group only when every member comes back then: a set-aside
 * hold never does, and a re-check can come sooner.
 */
function withLaterWakes(
  placements: ReadonlyArray<ThreadListGroupHeadingPlacement>,
  threads: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<ThreadListGroupHeadingPlacement> {
  if (placements.every(({ heading }) => heading.sharedWakeAt === null)) return placements;
  const threadByKey = new Map(threads.map((thread) => [keyOf(thread), thread]));
  return placements.map((placement) => {
    const { heading } = placement;
    const shared = heading.threadKeys.every((key) => {
      const thread = threadByKey.get(key);
      return thread !== undefined && threadLaterAt(thread) === heading.sharedWakeAt;
    });
    return shared ? placement : { ...placement, heading: { ...heading, sharedWakeAt: null } };
  });
}

function buildSearchItems(input: BuildThreadListItemsInput): ThreadListLayout {
  const exactKeys = input.matchedThreadKeys ?? NO_THREAD_KEYS;
  const semanticKeys = input.semanticMatchedThreadKeys ?? NO_THREAD_KEYS;
  // Semantic matches rank after message matches, so the shared search lists them last.
  const layout = buildSharedThreadListItems({
    ...input,
    matchedThreadKeys: new Set([...exactKeys, ...semanticKeys]),
  });
  const matchKeyOf = (thread: EnvironmentThreadShell) =>
    threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id });
  const isSemanticOnly = (item: SharedThreadListItem) => {
    const key = matchKeyOf(item.thread);
    return layout.contentOnlyThreadKeys.has(key) && !exactKeys.has(key);
  };
  const exact = layout.items.filter((item) => !isSemanticOnly(item));
  const semantic = layout.items.filter(isSemanticOnly).slice(0, SEMANTIC_SEARCH_DISPLAY_LIMIT);
  const results = [...exact, ...semantic];
  const cardLineOf = ({ thread, variant, snoozed }: SharedThreadListItem) =>
    variant === "slim"
      ? slimRowLine(
          thread,
          snoozed
            ? { recheckLimit: input.laterRecheckLimits?.get(thread.environmentId) ?? null }
            : null,
        )
      : threadCardRowLine(thread.card, { needsYou: false });
  const semanticOnlyThreadKeys = new Set(semantic.map((item) => matchKeyOf(item.thread)));
  return {
    ...layout,
    ...EMPTY_TIDE_LAYOUT,
    items: results.map((item, index) => ({
      ...item,
      // A search can match the card, so its line says why the row is listed.
      cardLine: input.tide === undefined ? null : cardLineOf(item),
      projectLine: input.tide === undefined ? null : rowProjectLine(item.thread, input),
      isLast: index === results.length - 1,
    })),
    contentOnlyThreadKeys: new Set(
      [...layout.contentOnlyThreadKeys].filter((key) => exactKeys.has(key)),
    ),
    semanticOnlyThreadKeys,
    semanticHeaderIndex: semantic.length > 0 ? exact.length : null,
    semanticCount: semantic.length,
  };
}

const sortSettledThreadsReusingLast = createMemoizedSettledThreadSorter<EnvironmentThreadShell>();
const sortSectionsReusingLast = createMemoizedSectionThreadSorters<EnvironmentThreadShell>();

function buildTideItems(
  input: BuildThreadListItemsInput,
  tide: ThreadListTideInput,
): ThreadListLayout {
  const { now } = input;
  const selectedThreadKey = input.selectedThreadKey ?? null;
  const partition = partitionThreadList({
    threads: input.threads,
    now,
    environmentId: input.environmentId,
    scopedProjectKeys: input.projectRefs
      ? new Set(input.projectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`))
      : null,
    delegatedUnderParent: input.delegatedUnderParent,
    queuedThreadKeys: input.queuedThreadKeys,
    workingShelfEnabled: true,
    isWorking: input.isWorking,
    inboxReturnAt: input.inboxReturnAt,
    sortSettled: sortSettledThreadsReusingLast,
    sortSections: sortSectionsReusingLast,
  });
  const snoozedThreads = adjacentGroupMembers(sortLaterThreads(partition.snoozedThreads));
  const zones = arrangeThreadListTide(partition.activeThreads, tide, selectedThreadKey);
  const shelves = deriveThreadListShelves({
    workingThreads: partition.workingThreads,
    snoozedThreads,
    settledThreads: partition.settledThreads,
    workingShelfExpanded: input.workingShelfExpanded === true,
    snoozedShelfExpanded: input.snoozedShelfExpanded === true,
    settledShelfExpanded: input.settledShelfExpanded !== false,
    workingRouteThreadKey: selectedThreadKey,
    parkedRouteThreadKey: selectedThreadKey,
    settledLimit: input.settledLimit ?? Number.POSITIVE_INFINITY,
    isListedSettled: input.isListedSettled,
    unloadedSettledCount: input.unloadedSettledCount,
  });

  const items: ThreadListItem[] = [];
  const groupHeadings: ThreadListGroupHeadingPlacement[] = [];
  const groupIcons = threadGroupIcons(input.threads);
  const cardLineOf = (thread: EnvironmentThreadShell, needsYou: boolean) =>
    threadCardRowLine(thread.card, { needsYou, request: thread.source.pendingRuntimeRequest });
  const push = (
    section: ThreadListSection,
    listed: ReadonlyArray<EnvironmentThreadShell>,
    // A closed shelf keeps only the open thread, whose group cannot expand until it opens.
    loaded: ReadonlyArray<EnvironmentThreadShell> | null,
    shape: {
      readonly variant: ThreadListVariant;
      readonly snoozed?: boolean;
      readonly needsYou?: boolean;
      readonly lineOf: (thread: EnvironmentThreadShell) => string | null;
    },
  ): ReadonlyArray<ThreadListGroupHeadingPlacement> => {
    const grouped =
      loaded === null
        ? null
        : layoutThreadGroupSection({
            threads: listed,
            groupIcons,
            loaded,
            section,
            startIndex: items.length,
            toggledGroupKeys: input.toggledGroupKeys,
            selectedThreadKey,
          });
    for (const thread of grouped?.threads ?? listed) {
      items.push({
        thread,
        outline: grouped?.outlines?.get(thread),
        ...(grouped?.ends.has(thread) ? { groupEnd: true } : {}),
        ...(thread.group && grouped?.activeIds.has(thread.group.id) ? { groupActive: true } : {}),
        variant: shape.variant,
        snoozed: shape.snoozed === true,
        // A pinned group brings its unpinned members into Pinned.
        pinned: section === "pinned" && thread.pinnedAt != null,
        wokeAt: shape.variant === "card" ? resolveThreadListWokeAt(thread, { now }) : null,
        cardLine: shape.lineOf(thread),
        projectLine: rowProjectLine(thread, input),
        ...(shape.needsYou === true ? { needsYou: true } : {}),
        isLast: false,
      });
    }
    return grouped?.headings ?? [];
  };

  const outcomeOf = (thread: EnvironmentThreadShell) => cardLineOf(thread, false);
  groupHeadings.push(
    ...push("pinned", partition.pinnedThreads, partition.pinnedThreads, {
      variant: "card",
      lineOf: outcomeOf,
    }),
  );
  const needsYouHeaderIndex = zones.needsYou.length > 0 ? items.length : null;
  groupHeadings.push(
    ...push("active", adjacentGroupMembers(zones.needsYou), zones.needsYou, {
      variant: "card",
      needsYou: true,
      lineOf: (thread) => cardLineOf(thread, true),
    }),
  );
  const trailHeaderIndex = zones.trail.length > 0 ? items.length : null;
  const trailGroupHeadings = push("active", adjacentGroupMembers(zones.visibleTrail), zones.trail, {
    variant: "slim",
    lineOf: (thread) => slimRowLine(thread),
  }).map(({ index, heading }) => ({
    index,
    heading: { ...heading, key: `group:trail:${heading.group.id}` },
  }));
  const workingShelfHeaderIndex = shelves.workingCount > 0 ? items.length : null;
  groupHeadings.push(
    ...push(
      "working",
      shelves.visibleWorkingThreads,
      input.workingShelfExpanded ? partition.workingThreads : null,
      { variant: "card", lineOf: outcomeOf },
    ),
  );
  const snoozedShelfHeaderIndex = shelves.snoozedCount > 0 ? items.length : null;
  groupHeadings.push(
    ...push(
      "snoozed",
      shelves.visibleSnoozedThreads,
      input.snoozedShelfExpanded ? snoozedThreads : null,
      {
        variant: "slim",
        snoozed: true,
        lineOf: (thread) =>
          slimRowLine(thread, {
            recheckLimit: input.laterRecheckLimits?.get(thread.environmentId) ?? null,
          }),
      },
    ),
  );
  const settledShelfHeaderIndex = shelves.settledCount > 0 ? items.length : null;
  groupHeadings.push(
    ...push(
      "settled",
      shelves.renderedSettledThreads,
      input.settledShelfExpanded !== false ? partition.settledThreads : null,
      { variant: "slim", lineOf: (thread) => slimRowLine(thread) },
    ),
  );
  const last = items.at(-1);
  if (last) items[items.length - 1] = { ...last, isLast: true };

  return {
    items,
    projectFolders: null,
    hiddenSettledCount: shelves.hiddenSettledCount,
    listedSettledThreads: shelves.listedSettledThreads,
    workingCount: shelves.workingCount,
    workingShelfHeaderIndex,
    snoozedCount: shelves.snoozedCount,
    snoozedShelfHeaderIndex,
    settledCount: shelves.settledCount,
    settledShelfHeaderIndex,
    needsYouHeaderIndex,
    needsYouCount: zones.needsYou.length,
    trailHeaderIndex,
    trailCount: zones.trail.length,
    trailMore: zones.trailMore,
    trailClearThreads: zones.trail.filter((thread) => keyOf(thread) !== selectedThreadKey),
    groupHeadings: withLaterWakes(groupHeadings, snoozedThreads),
    trailGroupHeadings,
    nextSnoozeWakeAt: partition.nextSnoozeWakeAt,
    contentOnlyThreadKeys: NO_THREAD_KEYS,
    ...EMPTY_SEMANTIC_LAYOUT,
  };
}

function buildClassicItems(input: BuildThreadListItemsInput): ThreadListLayout {
  const layout = buildSharedThreadListItems(input);
  return {
    ...layout,
    ...EMPTY_TIDE_LAYOUT,
    ...EMPTY_SEMANTIC_LAYOUT,
    items: layout.items.map((item) => ({ ...item, cardLine: null, projectLine: null })),
    groupHeadings: withLaterWakes(layout.groupHeadings ?? [], input.threads),
  };
}

export function buildThreadListItems(input: BuildThreadListItemsInput): ThreadListLayout {
  const layout =
    foldSearchQuery(input.searchQuery).length > 0
      ? buildSearchItems(input)
      : input.tide !== undefined
        ? buildTideItems(input, input.tide)
        : buildClassicItems(input);
  // A set-aside hold has no wake to arm a timer for.
  return snoozeWakeAtMs(layout.nextSnoozeWakeAt) === null
    ? { ...layout, nextSnoozeWakeAt: null }
    : layout;
}

type BuildThreadListRowItemsInput = Omit<
  Parameters<typeof buildSharedThreadListRowItems<PendingNewTask>>[0],
  "items"
> & {
  readonly items: ReadonlyArray<ThreadListItem>;
  readonly semanticCount?: number;
  readonly semanticHeaderIndex?: number | null;
  /** The self-filing list's sections, from `buildThreadListItems` with `tide` set. */
  readonly tide?: Pick<
    ThreadListLayout,
    | "needsYouHeaderIndex"
    | "needsYouCount"
    | "trailHeaderIndex"
    | "trailCount"
    | "trailMore"
    | "trailClearThreads"
    | "trailGroupHeadings"
  > & { readonly trailExpanded: boolean };
  /** Settled by the server while the app was in the background; the self-filing list only. */
  readonly settledAway?: ReadonlyArray<EnvironmentThreadShell>;
  /** Some connected server keeps topics, so the self-filing History header links to them. */
  readonly historyAll?: boolean;
};

/** Adds what the mobile rows show on top of the shared row: a settle countdown and Later times. */
function toThreadRow(
  row: SharedThreadListThreadRow,
  item: ThreadListItem,
  recentLabel: string | null,
  now: string | undefined,
  resolve: MessageResolver,
): ThreadListThreadRow {
  // Later and History rows are already put away, so only an active row says it is about to go.
  const settlesAtMs = item.snoozed ? null : threadAutoSettleAt(item.thread);
  return {
    ...row,
    item,
    snoozeWakeLabelText:
      row.snoozeWakeLabelText === undefined || now === undefined
        ? undefined
        : (laterWhenLabel(item.thread, { now }) ?? undefined),
    // A held row with no wake label is set aside or a standing check: it has no time to show.
    timeLabel: item.snoozed ? "" : (recentLabel ?? row.timeLabel),
    settlingLabel:
      settlesAtMs !== null &&
      now !== undefined &&
      settlesAtMs - Date.parse(now) <= AUTO_SETTLE_SOON_MS
        ? threadSettlingStatus(settlesAtMs, { now }, resolve)
        : undefined,
    cardStart: false,
    cardEnd: false,
  };
}

const toGroupItem = (
  item: SharedThreadListGroupListItem,
  needsYou = false,
): ThreadListGroupListItem => ({ ...item, needsYou, cardStart: false, cardEnd: false });

function buildClassicRowItems(
  input: BuildThreadListRowItemsInput,
  resolve: MessageResolver,
): ThreadListRowItem[] {
  let index = 0;
  const rows = buildSharedThreadListRowItems(input).map((row): ThreadListRowItem => {
    switch (row.type) {
      case "list-thread":
        return toThreadRow(row, input.items[index++]!, null, input.snoozeLabelNow, resolve);
      case "list-group":
        return toGroupItem(row);
      case "list-working-shelf":
        return { ...row, spacedAbove: false };
      case "list-snoozed-shelf":
        return { ...row, label: "Snoozed", spacedAbove: false };
      case "list-settled-shelf":
        return { ...row, label: "Settled", showsAll: false };
      default:
        return row;
    }
  });
  return rows;
}

function buildTideRowItems(
  input: BuildThreadListRowItemsInput,
  tide: NonNullable<BuildThreadListRowItemsInput["tide"]>,
  resolve: MessageResolver,
): ThreadListRowItem[] {
  const disabled = input.shelfPreferencesLoading === true;
  const groupHeadings = input.groupHeadings ?? [];
  const workingIndex = input.workingShelfHeaderIndex ?? null;
  const snoozedIndex = input.snoozedShelfHeaderIndex ?? null;
  const settledIndex = input.settledShelfHeaderIndex ?? null;
  const snoozedEnd = settledIndex ?? input.items.length;
  const workingEnd = snoozedIndex ?? snoozedEnd;
  const trailEnd = workingIndex ?? workingEnd;
  const activeEnd = tide.trailHeaderIndex ?? trailEnd;
  // The Trail is ordered by your last message or finish, so its rows show that time in order.
  const recentLabelOf = (thread: EnvironmentThreadShell) => {
    const elapsedMs = relativeTimeElapsedMs(threadRecentAt(thread));
    return elapsedMs === null ? "" : formatCompactRelativeElapsed(elapsedMs, resolve);
  };
  // Without shelf positions the shared builder returns every row in order; the sections below
  // place them.
  const shared = buildSharedThreadListRowItems({
    items: input.items,
    pendingTasks: input.pendingTasks,
    groupHeadings,
    snoozeLabelNow: input.snoozeLabelNow,
    pinReorderEnvironmentIds: input.pinReorderEnvironmentIds,
    activeReorderEnvironmentIds: input.activeReorderEnvironmentIds,
    workingShelfEnabled: input.workingShelfEnabled,
    queuedThreadKeys: input.queuedThreadKeys,
    moveAvailability: input.moveAvailability,
    resolve,
  });
  const rows = shared
    .filter((row) => row.type === "list-thread")
    .map((row, index) => {
      const item = input.items[index]!;
      const inTrail =
        tide.trailHeaderIndex !== null && index >= tide.trailHeaderIndex && index < trailEnd;
      return toThreadRow(
        row,
        item,
        inTrail ? recentLabelOf(item.thread) : null,
        input.snoozeLabelNow,
        resolve,
      );
    });

  const result: ThreadListRowItem[] = shared.filter((row) => row.type === "list-pending");
  const pushRows = (
    start: number,
    end: number,
    headings: ReadonlyArray<ThreadListGroupHeadingPlacement>,
    needsYou = false,
  ) => {
    for (let index = start; index <= end; index += 1) {
      for (const { index: at, heading } of headings) {
        if (at !== index) continue;
        result.push(
          toGroupItem(
            {
              type: "list-group",
              key: `list-${heading.key}`,
              heading,
              sharedWakeLabelText:
                heading.sharedWakeAt !== null && input.snoozeLabelNow !== undefined
                  ? snoozeWakeLabel(heading.sharedWakeAt, { now: input.snoozeLabelNow }, resolve)
                  : undefined,
            },
            needsYou,
          ),
        );
      }
      if (index < end) result.push(rows[index]!);
    }
  };
  const headingsOf = (section: ThreadListSection) =>
    groupHeadings.filter(({ heading }) => heading.section === section);

  pushRows(0, tide.needsYouHeaderIndex ?? activeEnd, headingsOf("pinned"));
  if (tide.needsYouHeaderIndex !== null) {
    result.push({
      type: "list-section-header",
      key: "list-needs-you-header",
      title: "Needs you",
      count: tide.needsYouCount,
      clearThreads: null,
      disabled,
    });
    pushRows(tide.needsYouHeaderIndex, activeEnd, headingsOf("active"), true);
  }
  if (tide.trailHeaderIndex !== null && tide.trailCount > 0) {
    result.push({
      type: "list-section-header",
      key: "list-trail-header",
      title: "Recent",
      count: tide.trailCount,
      clearThreads: tide.trailClearThreads.length > 0 ? tide.trailClearThreads : null,
      disabled,
    });
    pushRows(tide.trailHeaderIndex, trailEnd, tide.trailGroupHeadings);
    if (tide.trailMore !== null) {
      result.push({
        type: "list-trail-more",
        key: "list-trail-more",
        label: tide.trailExpanded ? "Show less" : trailMoreLabel(tide.trailMore),
        expanded: tide.trailExpanded,
        disabled,
      });
    }
  }
  if (input.settledAway !== undefined && input.settledAway.length > 0) {
    result.push({
      type: "list-settled-away",
      key: "list-settled-away",
      threads: input.settledAway,
      disabled,
    });
  }
  const hasWorking = workingIndex !== null && (input.workingCount ?? 0) > 0;
  if (hasWorking) {
    result.push({
      type: "list-working-shelf",
      key: "list-working-shelf",
      count: input.workingCount ?? 0,
      expanded: input.workingShelfExpanded === true,
      disabled,
      spacedAbove: true,
    });
    pushRows(workingIndex, workingEnd, headingsOf("working"));
  }
  if (snoozedIndex !== null && (input.snoozedCount ?? 0) > 0) {
    result.push({
      type: "list-snoozed-shelf",
      key: "list-snoozed-shelf",
      label: "Later",
      count: input.snoozedCount ?? 0,
      expanded: input.snoozedShelfExpanded === true,
      disabled,
      spacedAbove: !hasWorking,
    });
    pushRows(snoozedIndex, snoozedEnd, headingsOf("snoozed"));
  }
  if (settledIndex !== null && (input.settledCount ?? 0) > 0) {
    result.push({
      type: "list-settled-shelf",
      key: "list-settled-shelf",
      label: "History",
      count: input.settledCount ?? 0,
      expanded: input.settledShelfExpanded !== false,
      disabled,
      showsAll: input.historyAll === true,
    });
    pushRows(settledIndex, input.items.length, headingsOf("settled"));
  }
  return result;
}

/** The self-filing list draws headings on the section's card, so a run includes them. */
function withCardEdges(items: ReadonlyArray<ThreadListRowItem>, tide: boolean) {
  const inCard = (item: ThreadListRowItem | undefined) =>
    item?.type === "list-thread" || (tide && item?.type === "list-group");
  return items.map((entry, index): ThreadListRowItem => {
    const next = items[index + 1];
    if (entry.type === "list-group" && !tide) return entry;
    if (
      entry.type !== "list-thread" &&
      entry.type !== "list-group" &&
      entry.type !== "list-pending"
    )
      return entry;
    const showTrailingDivider =
      inCard(next) || (next?.type === "list-pending" && !next.showPendingDivider);
    if (entry.type === "list-pending") return { ...entry, showTrailingDivider };
    const edges = { cardStart: !inCard(items[index - 1]), cardEnd: !inCard(next) };
    return entry.type === "list-group"
      ? { ...entry, ...edges }
      : { ...entry, ...edges, showTrailingDivider };
  });
}

export function buildThreadListRowItems(input: BuildThreadListRowItemsInput): ThreadListRowItem[] {
  const resolve = input.resolve ?? mSource;
  const semanticHeaderIndex = input.semanticHeaderIndex ?? null;
  const searching = semanticHeaderIndex !== null;
  const rows =
    input.tide === undefined || searching
      ? buildClassicRowItems(input, resolve)
      : buildTideRowItems(input, input.tide, resolve);
  if (searching && (input.semanticCount ?? 0) > 0) {
    // Search results have no shelves, so thread rows follow the pending tasks one to one.
    rows.splice(input.pendingTasks.length + semanticHeaderIndex, 0, {
      type: "list-section-header",
      key: "list-semantic-header",
      title: "By meaning",
      count: input.semanticCount ?? 0,
      clearThreads: null,
      disabled: input.shelfPreferencesLoading === true,
    });
  }
  return withCardEdges(rows, input.tide !== undefined);
}

/** A held row's ways out of what holds it, beside Wake thread. */
export function threadListLaterMenuActions(
  thread: Pick<EnvironmentThreadShell, "followUp" | "standingCheck">,
): MenuAction[] {
  return [
    ...(thread.followUp != null && thread.followUp.sentAt === undefined
      ? [{ id: "later:cancel-recheck", title: "Cancel re-check", image: "xmark.circle" }]
      : []),
    ...(thread.standingCheck === true
      ? [{ id: "later:stop-standing-check", title: "Stop standing check", image: "calendar" }]
      : []),
  ];
}

export function resolveThreadListSnoozePresetsByEnvironment(
  presetsByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePresetSetting> | undefined>,
  now: string,
  resolve: MessageResolver,
  // Keep the memo keyed to the catalog even if its resolver retains its identity.
  _locale: string,
): ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePreset>> {
  const bySettings = new Map<
    ReadonlyArray<SnoozePresetSetting> | undefined,
    ReadonlyArray<SnoozePreset>
  >();
  const date = new Date(now);
  return new Map(
    Array.from(presetsByEnvironment, ([environmentId, settings]) => {
      let presets = bySettings.get(settings);
      if (!presets) {
        presets = resolveSnoozePresets(date, settings ? { presets: settings } : {}, resolve);
        bySettings.set(settings, presets);
      }
      return [environmentId, presets];
    }),
  );
}

export function threadListShowMoreAccessibilityLabel(
  hiddenCount: number,
  resolve: MessageResolver = mSource,
): string {
  return resolve(
    msg`${plural(
      { count: Math.min(hiddenCount, THREAD_LIST_SETTLED_PAGE_COUNT) },
      {
        one: gtPart`Show ${{ count: Math.min(hiddenCount, THREAD_LIST_SETTLED_PAGE_COUNT) }} more settled thread`,
        other: gtPart`Show ${{ count: Math.min(hiddenCount, THREAD_LIST_SETTLED_PAGE_COUNT) }} more settled threads`,
      },
    )}`,
  );
}

export function threadListRowAccessibilityLabel(
  input: {
    readonly title: string;
    readonly variant: ThreadListVariant;
    readonly woke: boolean;
    readonly statusLabel: string | undefined;
    readonly timeLabel: string;
    readonly snoozeWakeLabel: string | undefined;
    readonly providerNameLabel: string | null;
    readonly hasQueuedMessages: boolean;
    readonly regeneratingTitle: boolean;
  },
  resolve: MessageResolver = mSource,
): string {
  // Mirrors the row's meta line: a card shows Woke, else its status, else the time.
  const meta =
    input.variant === "slim"
      ? (input.snoozeWakeLabel ?? input.timeLabel)
      : input.woke
        ? resolve(msg({ context: "thread came back from snooze" })`Woke`)
        : (input.statusLabel ?? input.timeLabel);
  // Leaves out empty parts, such as a ready row's time label while its Done is hidden.
  return [
    input.title,
    meta,
    input.providerNameLabel,
    input.hasQueuedMessages ? resolve(msg("messages queued to send")) : null,
    input.regeneratingTitle ? resolve(msg("regenerating title")) : null,
  ]
    .filter(Boolean)
    .join(", ");
}
