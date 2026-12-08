import {
  adjacentGroupMembers,
  threadGroupRows,
  groupRowsEqual,
  type ThreadGroupRow,
} from "@t3tools/client-runtime/state/thread-groups";
import { msg, plural, part as gtPart } from "gt-react-native";
import {
  canSnooze,
  effectiveSnoozed,
  hasQueuedTurnStart,
  laterWhenLabel,
  pickSnoozePreset,
  QUEUED_TURN_START_GRACE_MS,
  resolveSnoozePresets,
  snoozeWakeAtMs,
  threadWokeAt,
  type SnoozePreset,
} from "@t3tools/client-runtime/state/thread-settled";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { resolveThreadProviderStack } from "@t3tools/client-runtime/state/models";
import {
  AUTO_SETTLE_SOON_MS,
  sortLaterThreads,
  sortNeedsYouThreads,
  sortTrailThreads,
  splitTrail,
  threadCardRowLine,
  threadLaterLead,
  threadRowLineText,
  threadRowProjectName,
  threadRecentAt,
  threadNeedsYou,
  threadAutoSettleAt,
  threadSettlingStatus,
  trailMoreLabel,
} from "@t3tools/client-runtime/state/thread-zones";
import {
  filterSearchableThreads,
  SEMANTIC_SEARCH_DISPLAY_LIMIT,
  threadSearchMatchKey,
} from "@t3tools/client-runtime/state/thread-search";
import { foldSearchQuery } from "@t3tools/shared/paletteSearch";
import { createInboxReturnTracker } from "@t3tools/client-runtime/state/thread-inbox";
import {
  buildProjectFolderSections,
  createMemoizedSettledThreadSorter,
  deriveThreadListShelves,
  filterVisibleThreadListThreads,
  partitionThreadList,
  projectFolderListItemsAreEqual,
  resolveThreadListSection,
  searchThreadList,
  spliceProjectFolderListItems,
  THREAD_LIST_SETTLED_INITIAL_COUNT,
  THREAD_LIST_SETTLED_PAGE_COUNT,
  type ThreadListV2ProjectFolder,
  type ThreadListV2ProjectFolderListItem,
  type ThreadListV2ProjectFolderMoreListItem,
  type ThreadListV2ProjectFolders,
  type ThreadListV2Variant,
} from "@t3tools/client-runtime/state/thread-list";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
  resolveThreadListStatus,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";
import {
  sortActiveThreadsByOrderKey,
  resolveSettledThreadTimestamp,
  resolveThreadActivityTimestamp,
  sortPinnedThreadsByOrderKey,
} from "@t3tools/client-runtime/state/thread-sort";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import type { SnoozePresetSetting } from "@t3tools/contracts/settings";
import type { MenuAction } from "@react-native-menu/menu";

import type { ThreadListProvider } from "../../state/thread-list-environments";
import type { ThreadMoveAvailability } from "./threadOrder";

import { relativeTime } from "../../lib/time";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import { m, type MessageResolver } from "../../i18n/messages";

import {
  applyPendingThreadOrder,
  reconcilePendingThreadOrder,
  type PendingThreadOrder,
} from "./threadOrder";

export const threadListInboxReturns = createInboxReturnTracker();

export function resolveThreadListV2ProviderStack(
  thread: Pick<EnvironmentThreadShell, "providerInstanceHistory" | "modelSelection" | "runtime">,
  providers: ReadonlyArray<ThreadListProvider> | undefined,
): ReadonlyArray<ThreadListProvider> {
  if (providers === undefined) return [];
  const stack = resolveThreadProviderStack(thread).flatMap((instanceId) => {
    const provider = providers.find((candidate) => candidate.instanceId === instanceId);
    return provider === undefined ? [] : [provider];
  });
  const currentInstanceId = thread.runtime?.providerInstanceId ?? thread.modelSelection.instanceId;
  return stack.at(-1)?.instanceId === currentInstanceId ? stack : [];
}

export type ThreadListV2Status = ThreadListStatus;
export type ThreadListV2SwipeAction = "archive" | "settle" | "unsettle" | "snooze" | "unsnooze";

/**
 * Presets for a row's snooze menu, read at the list's minute instead of the
 * clock: the compiler keys a row's memo on its inputs, so a clock read inside
 * it would keep the times from the row's first render.
 */
export function resolveThreadListV2SnoozePresets(
  input: {
    readonly secondary: "snooze" | null;
    readonly now: string;
    readonly presets: ReadonlyArray<SnoozePresetSetting> | undefined;
  },
  resolve: MessageResolver = m,
): ReadonlyArray<SnoozePreset> {
  return input.secondary === "snooze"
    ? resolveSnoozePresets(new Date(input.now), presetOptions(input.presets), resolve)
    : [];
}

export function resolveThreadListV2SnoozePresetsByEnvironment(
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
        presets = resolveSnoozePresets(date, presetOptions(settings), resolve);
        bySettings.set(settings, presets);
      }
      return [environmentId, presets];
    }),
  );
}

function presetOptions(presets: ReadonlyArray<SnoozePresetSetting> | undefined) {
  return presets ? { presets } : {};
}

export function resolveThreadListV2SnoozeMenuSelection(input: {
  readonly event: string;
  readonly displayedPresets: ReadonlyArray<SnoozePreset>;
  readonly now: Date;
  readonly presets: ReadonlyArray<SnoozePresetSetting> | undefined;
}):
  | { readonly _tag: "selected"; readonly preset: SnoozePreset }
  | { readonly _tag: "expired" }
  | { readonly _tag: "not-snooze" } {
  if (!input.event.startsWith("snooze:")) return { _tag: "not-snooze" };
  const preset = pickSnoozePreset({
    shown: input.displayedPresets,
    id: input.event.slice("snooze:".length),
    now: input.now,
    ...presetOptions(input.presets),
    resolve: m,
  });
  return preset ? { _tag: "selected", preset } : { _tag: "expired" };
}

export function resolveThreadListV2SwipeActions(input: {
  readonly settled: boolean;
  readonly settlementSupported: boolean;
  readonly snoozeSupported: boolean;
  readonly snoozable: boolean;
  readonly snoozed?: boolean;
}): {
  readonly primary: Exclude<ThreadListV2SwipeAction, "snooze">;
  readonly secondary: "snooze" | null;
} {
  if (input.snoozed === true) {
    return { primary: "unsnooze", secondary: null };
  }
  const primary = input.settlementSupported ? (input.settled ? "unsettle" : "settle") : "archive";
  return {
    primary,
    secondary: input.snoozeSupported && input.snoozable ? "snooze" : null,
  };
}

// Nested keeps iOS menus short: UIKit scrolls a taller menu, and that scroll
// cancels press-drag-release selection.
export function layoutThreadListV2RowMenuActions(
  input: {
    readonly nested: boolean;
    readonly direct: readonly MenuAction[];
    readonly reorder: readonly MenuAction[];
    readonly pin: readonly MenuAction[];
    readonly secondary: readonly MenuAction[];
  },
  resolve: MessageResolver = m,
): MenuAction[] {
  if (!input.nested) {
    return [...input.direct, ...input.reorder, ...input.pin, ...input.secondary];
  }
  return [
    ...input.direct,
    ...input.pin,
    {
      id: "more",
      title: resolve(msg({ context: "menu that holds more thread actions" })`More`),
      image: "ellipsis.circle",
      subactions: [
        ...(input.reorder.length > 1
          ? [
              {
                id: "arrange-menu",
                title: resolve(msg({ context: "submenu for reordering threads" })`Arrange`),
                image: "arrow.up.arrow.down",
                subactions: [...input.reorder],
              },
            ]
          : input.reorder),
        ...input.secondary,
      ],
    },
  ];
}

export function resolveThreadListV2SnoozeGateExpiryMs(
  thread: Pick<
    EnvironmentThreadShell,
    | "hasPendingApprovals"
    | "hasPendingUserInput"
    | "pendingSubagentRequest"
    | "latestRun"
    | "latestUserMessageAt"
    | "runtime"
  >,
  options: { readonly now: string },
): number | null {
  if (thread.hasPendingApprovals) return null;
  if (thread.pendingSubagentRequest != null) return null;
  if (!hasQueuedTurnStart(thread, options)) return null;
  const messageAtMs = Date.parse(thread.latestUserMessageAt ?? "");
  if (Number.isNaN(messageAtMs)) return null;
  return messageAtMs + QUEUED_TURN_START_GRACE_MS;
}

/** A held row's ways out of what holds it, beside Wake thread. */
export function threadListV2LaterMenuActions(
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

/** The earliest `snoozedUntil` strictly after `nowMs`, in epoch ms; set aside has none. */
export function nextSnoozeWakeAfter(
  threads: ReadonlyArray<{ readonly snoozedUntil?: string | null }>,
  nowMs: number,
): number | null {
  let next: number | null = null;
  for (const thread of threads) {
    const wakeAtMs = snoozeWakeAtMs(thread.snoozedUntil);
    if (wakeAtMs !== null && wakeAtMs > nowMs && (next === null || wakeAtMs < next)) {
      next = wakeAtMs;
    }
  }
  return next;
}

// Outside search, the clock only changes list membership/order at snooze deadlines.
export function threadListV2LayoutTime(input: {
  readonly threads: ReadonlyArray<{ readonly snoozedUntil?: string | null }>;
  readonly now: string;
  readonly searchQuery: string;
}) {
  if (input.searchQuery !== "") return input.now;
  const nowMs = Date.parse(input.now);
  if (!Number.isFinite(nowMs)) return input.now;
  let previousWakeAt: number | undefined;
  let nextWakeAt: number | undefined;
  for (const thread of input.threads) {
    const wakeAt = snoozeWakeAtMs(thread.snoozedUntil);
    if (wakeAt === null) continue;
    if (wakeAt <= nowMs) previousWakeAt = Math.max(previousWakeAt ?? wakeAt, wakeAt);
    else nextWakeAt = Math.min(nextWakeAt ?? wakeAt, wakeAt);
  }
  return new Date(previousWakeAt ?? (nextWakeAt === undefined ? 0 : nextWakeAt - 1)).toISOString();
}

const EMPTY_TIDE_LAYOUT = {
  needsYouHeaderIndex: null,
  needsYouCount: 0,
  trailHeaderIndex: null,
  trailCount: 0,
  trailMore: null,
  trailClearThreads: [],
} satisfies Partial<ThreadListV2Layout>;

export const THREAD_LIST_V2_SETTLED_INITIAL_COUNT = THREAD_LIST_SETTLED_INITIAL_COUNT;
export const THREAD_LIST_V2_SETTLED_PAGE_COUNT = THREAD_LIST_SETTLED_PAGE_COUNT;

export { hasUnseenCompletion as threadHasUnseenCompletion };

export function resolveThreadListV2WokeAt(
  thread: EnvironmentThreadShell,
  options: { readonly now: string },
): string | null {
  // Older servers cannot persist an acknowledgement.
  if (thread.lastVisitedAt === undefined || thread.settledOverride === "settled") return null;
  const wokeAt = threadWokeAt(thread, options);
  const wokeAtMs = Date.parse(wokeAt ?? "");
  const lastVisitedAtMs = Date.parse(thread.lastVisitedAt ?? "");
  return !Number.isNaN(wokeAtMs) && (Number.isNaN(lastVisitedAtMs) || lastVisitedAtMs < wokeAtMs)
    ? wokeAt
    : null;
}

export const resolveThreadListV2Status = resolveThreadListStatus;

export function threadListV2ShowMoreAccessibilityLabel(
  hiddenCount: number,
  resolve: MessageResolver = m,
): string {
  return resolve(
    msg`${plural(
      { count: Math.min(hiddenCount, THREAD_LIST_V2_SETTLED_PAGE_COUNT) },
      {
        one: gtPart`Show ${{ count: Math.min(hiddenCount, THREAD_LIST_V2_SETTLED_PAGE_COUNT) }} more settled thread`,
        other: gtPart`Show ${{ count: Math.min(hiddenCount, THREAD_LIST_V2_SETTLED_PAGE_COUNT) }} more settled threads`,
      },
    )}`,
  );
}

export function threadListV2RowAccessibilityLabel(
  input: {
    readonly title: string;
    readonly variant: ThreadListV2Variant;
    readonly woke: boolean;
    readonly statusLabel: string | undefined;
    readonly timeLabel: string;
    readonly snoozeWakeLabel: string | undefined;
    readonly providerNameLabel: string | null;
    readonly hasQueuedMessages: boolean;
    readonly regeneratingTitle: boolean;
  },
  resolve: MessageResolver = m,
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

export const resolveThreadListV2RowStatus = resolveThreadListRowStatus;

export function getThreadListV2OrderedSection(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly section: "pinned" | "active";
  readonly pendingOrder?: PendingThreadOrder | null;
  readonly now: string;
  readonly delegatedUnderParent?: ReadonlySet<string>;
  readonly settlementEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly snoozeEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly queuedThreadKeys?: ReadonlySet<string>;
}): EnvironmentThreadShell[] {
  const queuedThreadKeys = input.queuedThreadKeys?.size ? input.queuedThreadKeys : undefined;
  const visible = filterVisibleThreadListThreads(input.threads, {
    delegatedUnderParent: input.delegatedUnderParent,
  });
  const threads = visible.filter((thread) => {
    const snoozed =
      (input.snoozeEnvironmentIds?.has(thread.environmentId) ?? true) &&
      effectiveSnoozed(thread, { now: input.now });
    const settled =
      (input.settlementEnvironmentIds?.has(thread.environmentId) ?? true) &&
      thread.settledOverride === "settled" &&
      queuedThreadKeys?.has(`${thread.environmentId}:${thread.id}`) !== true;
    return (
      resolveThreadListSection({ snoozed, settled, pinned: thread.pinnedAt != null }) ===
      input.section
    );
  });
  const ordered =
    input.section === "pinned"
      ? sortPinnedThreadsByOrderKey(threads)
      : sortActiveThreadsByOrderKey(threads);
  const pending =
    input.pendingOrder?.section === input.section
      ? reconcilePendingThreadOrder(input.pendingOrder, ordered)
      : null;
  return applyPendingThreadOrder(ordered, input.section, pending);
}

export interface ThreadListV2Item {
  readonly outline?: ThreadGroupRow | undefined;
  readonly thread: EnvironmentThreadShell;
  readonly variant: ThreadListV2Variant;
  readonly snoozed: boolean;
  readonly pinned: boolean;
  readonly wokeAt: string | null;
  /** The card's line, or its open question in Needs you; only in the new layout. */
  readonly cardLine: string | null;
  /** The project's name on its own line above a slim row's title; only in the new layout. */
  readonly projectLine: string | null;
  /** A row in the self-filing list's Needs you, which tints its card as on web. */
  readonly needsYou?: boolean;
  readonly isLast: boolean;
}

export interface ThreadListV2Layout {
  readonly items: ThreadListV2Item[];
  readonly projectFolders?: ReadonlyArray<ThreadListV2ProjectFolder> | null;
  readonly hiddenSettledCount: number;
  /** The settled rows the shelf may list, before its visible limit. */
  readonly listedSettledThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly workingCount: number;
  readonly workingShelfHeaderIndex: number | null;
  readonly snoozedCount: number;
  readonly snoozedShelfHeaderIndex: number | null;
  readonly settledCount: number;
  readonly settledShelfHeaderIndex: number | null;
  readonly needsYouHeaderIndex: number | null;
  readonly needsYouCount: number;
  readonly trailHeaderIndex: number | null;
  readonly trailCount: number;
  /** The Trail rows past the first eight; null while there are none. */
  readonly trailMore: { readonly moreToday: number; readonly earlier: number } | null;
  /** Every Trail thread, folded or not, except the open one. */
  readonly trailClearThreads: ReadonlyArray<EnvironmentThreadShell>;
  /** Arm a timeout here to repartition at snooze expiry rather than the next minute tick. */
  readonly nextSnoozeWakeAt: string | null;
  /** Threads listed only because their messages match the search. */
  readonly contentOnlyThreadKeys: ReadonlySet<string>;
  /** Threads listed only because they matched the search by meaning. */
  readonly semanticOnlyThreadKeys: ReadonlySet<string>;
  readonly semanticHeaderIndex: number | null;
  readonly semanticCount: number;
}

export interface ThreadListV2ThreadListItem {
  readonly type: "v2-thread";
  readonly key: string;
  readonly item: ThreadListV2Item;
  readonly snoozeWakeLabelText: string | undefined;
  readonly timeLabel: string;
  /** "Settling in 12 min", from the list's clock, in a quiet row's last hour. */
  readonly settlingLabel: string | undefined;
  readonly snoozePresetMinute: string | undefined;
  readonly showTrailingDivider: boolean;
  /** First and last thread rows of a run, which round a grouped card's corners. */
  readonly groupStart: boolean;
  readonly groupEnd: boolean;
  /** Include queued state in item equality; outbox writes do not update thread shells. */
  readonly hasQueuedMessages: boolean;
  readonly reorderSupported: boolean;
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
}

export interface ThreadListV2PendingListItem {
  readonly type: "v2-pending";
  readonly key: string;
  readonly pendingTask: PendingNewTask;
  readonly showPendingDivider: boolean;
  readonly showTrailingDivider: boolean;
}

export interface ThreadListV2WorkingShelfListItem {
  readonly type: "v2-working-shelf";
  readonly key: "v2-working-shelf";
  readonly count: number;
  readonly expanded: boolean;
  readonly disabled: boolean;
  /** Leads the self-filing Working and Later stack, so extra space sets it apart from the Trail. */
  readonly spacedAbove: boolean;
}

export interface ThreadListV2SnoozedShelfListItem {
  readonly type: "v2-snoozed-shelf";
  readonly key: "v2-snoozed-shelf";
  readonly label: "Snoozed" | "Later";
  readonly count: number;
  readonly expanded: boolean;
  /** Include disabled state in item equality; recycled cells ignore render-closure updates. */
  readonly disabled: boolean;
  /** Leads the self-filing Working and Later stack, so extra space sets it apart from the Trail. */
  readonly spacedAbove: boolean;
}

export interface ThreadListV2SettledShelfListItem {
  readonly type: "v2-settled-shelf";
  readonly key: "v2-settled-shelf";
  readonly label: "Settled" | "History";
  readonly count: number;
  readonly expanded: boolean;
  readonly disabled: boolean;
  /** The header offers "All", which opens every topic; only where a server keeps topics. */
  readonly showsAll: boolean;
}

export interface ThreadListV2SectionHeaderListItem {
  readonly type: "v2-section-header";
  readonly key:
    | "v2-needs-you-header"
    | "v2-trail-header"
    | "v2-settling-header"
    | "v2-semantic-header";
  readonly title: "Needs you" | "Recent" | "By meaning";
  readonly count: number;
  /** What the header's Clear settles; on the item so a recycled cell never settles an old set. */
  readonly clearThreads: ReadonlyArray<EnvironmentThreadShell> | null;
  readonly disabled: boolean;
}

export interface ThreadListV2TrailMoreListItem {
  readonly type: "v2-trail-more";
  readonly key: "v2-trail-more";
  readonly label: string;
  readonly expanded: boolean;
  readonly disabled: boolean;
}

/** Ends Recent after the server settled threads while the app was in the background. */
export interface ThreadListV2SettledAwayListItem {
  readonly type: "v2-settled-away";
  readonly key: "v2-settled-away";
  /** What Undo un-settles; on the item so a recycled cell never undoes an old set. */
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly disabled: boolean;
}

export type ThreadListV2ListItem =
  | ThreadListV2ThreadListItem
  | ThreadListV2PendingListItem
  | ThreadListV2ProjectFolderListItem
  | ThreadListV2ProjectFolderMoreListItem
  | ThreadListV2WorkingShelfListItem
  | ThreadListV2SnoozedShelfListItem
  | ThreadListV2SettledShelfListItem
  | ThreadListV2SectionHeaderListItem
  | ThreadListV2TrailMoreListItem
  | ThreadListV2SettledAwayListItem;

export function isThreadListV2ListItem(value: {
  readonly type: string;
}): value is ThreadListV2ListItem {
  return (
    value.type === "v2-thread" ||
    value.type === "v2-pending" ||
    value.type === "v2-project-folder" ||
    value.type === "v2-project-folder-more" ||
    value.type === "v2-working-shelf" ||
    value.type === "v2-snoozed-shelf" ||
    value.type === "v2-settled-shelf" ||
    value.type === "v2-section-header" ||
    value.type === "v2-trail-more" ||
    value.type === "v2-settled-away"
  );
}

/** Compare rebuilt items by content so minute ticks and partition runs do not re-render every mounted row. */
export function threadListV2ListItemsAreEqual(
  previous: ThreadListV2ListItem,
  item: ThreadListV2ListItem,
): boolean {
  switch (item.type) {
    case "v2-thread":
      return (
        previous.type === "v2-thread" &&
        previous.key === item.key &&
        previous.item.thread === item.item.thread &&
        groupRowsEqual(previous.item.outline, item.item.outline) &&
        previous.item.variant === item.item.variant &&
        previous.item.snoozed === item.item.snoozed &&
        previous.item.pinned === item.item.pinned &&
        previous.item.wokeAt === item.item.wokeAt &&
        previous.item.cardLine === item.item.cardLine &&
        previous.item.projectLine === item.item.projectLine &&
        previous.item.needsYou === item.item.needsYou &&
        previous.snoozeWakeLabelText === item.snoozeWakeLabelText &&
        previous.timeLabel === item.timeLabel &&
        previous.settlingLabel === item.settlingLabel &&
        previous.snoozePresetMinute === item.snoozePresetMinute &&
        previous.showTrailingDivider === item.showTrailingDivider &&
        previous.groupStart === item.groupStart &&
        previous.groupEnd === item.groupEnd &&
        previous.hasQueuedMessages === item.hasQueuedMessages &&
        previous.reorderSupported === item.reorderSupported &&
        previous.canMoveUp === item.canMoveUp &&
        previous.canMoveDown === item.canMoveDown
      );
    case "v2-pending":
      return (
        previous.type === "v2-pending" &&
        previous.key === item.key &&
        previous.pendingTask === item.pendingTask &&
        previous.showPendingDivider === item.showPendingDivider &&
        previous.showTrailingDivider === item.showTrailingDivider
      );
    case "v2-project-folder":
    case "v2-project-folder-more":
      return projectFolderListItemsAreEqual(previous, item);
    case "v2-working-shelf":
      return (
        previous.type === "v2-working-shelf" &&
        previous.count === item.count &&
        previous.expanded === item.expanded &&
        previous.disabled === item.disabled &&
        previous.spacedAbove === item.spacedAbove
      );
    case "v2-snoozed-shelf":
      return (
        previous.type === "v2-snoozed-shelf" &&
        previous.label === item.label &&
        previous.count === item.count &&
        previous.expanded === item.expanded &&
        previous.disabled === item.disabled &&
        previous.spacedAbove === item.spacedAbove
      );
    case "v2-settled-shelf":
      return (
        previous.type === "v2-settled-shelf" &&
        previous.label === item.label &&
        previous.count === item.count &&
        previous.expanded === item.expanded &&
        previous.disabled === item.disabled &&
        previous.showsAll === item.showsAll
      );
    case "v2-section-header":
      return (
        previous.type === "v2-section-header" &&
        previous.key === item.key &&
        previous.count === item.count &&
        previous.disabled === item.disabled &&
        sameThreadKeys(previous.clearThreads, item.clearThreads)
      );
    case "v2-trail-more":
      return (
        previous.type === "v2-trail-more" &&
        previous.label === item.label &&
        previous.expanded === item.expanded &&
        previous.disabled === item.disabled
      );
    case "v2-settled-away":
      return (
        previous.type === "v2-settled-away" &&
        previous.disabled === item.disabled &&
        sameThreadKeys(previous.threads, item.threads) &&
        previous.threads.every((thread, index) => thread.title === item.threads[index]!.title)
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

function resolveThreadListV2ItemTimeLabel(
  item: ThreadListV2Item,
  showSnoozeWakeLabel: boolean,
  inTrail: boolean,
  resolve: MessageResolver,
): string {
  const { thread, variant, snoozed } = item;
  // A held row with no wake label is set aside or a standing check: it has no time to show.
  if (showSnoozeWakeLabel || snoozed) return "";
  // The Trail is ordered by your last message or finish, so its rows show that time in order.
  if (inTrail)
    return relativeTime(new Date(threadRecentAt(thread)).toISOString(), undefined, resolve);
  if (
    variant !== "slim" &&
    (resolveThreadListV2RowStatus(thread) !== "ready" ||
      item.wokeAt !== null ||
      hasUnseenCompletion(thread))
  )
    return "";
  const settledTimestamp =
    variant === "slim" && !snoozed && thread.settledOverride === "settled"
      ? resolveSettledThreadTimestamp(thread)
      : null;
  return relativeTime(
    settledTimestamp ?? resolveThreadActivityTimestamp(thread) ?? thread.createdAt,
    undefined,
    resolve,
  );
}

export function buildThreadListV2ListItems(input: {
  readonly items: ReadonlyArray<ThreadListV2Item>;
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  readonly projectFolders?: ThreadListV2Layout["projectFolders"];
  readonly workingCount?: number;
  readonly workingShelfExpanded?: boolean;
  readonly workingShelfHeaderIndex?: number | null;
  readonly snoozedCount?: number;
  readonly snoozedShelfExpanded?: boolean;
  readonly snoozedShelfHeaderIndex?: number | null;
  readonly settledCount?: number;
  readonly settledShelfExpanded?: boolean;
  readonly settledShelfHeaderIndex?: number | null;
  readonly semanticCount?: number;
  readonly semanticHeaderIndex?: number | null;
  /** The self-filing list's sections, from `buildThreadListV2Items` with `tide` set. */
  readonly tide?: Pick<
    ThreadListV2Layout,
    | "needsYouHeaderIndex"
    | "needsYouCount"
    | "trailHeaderIndex"
    | "trailCount"
    | "trailMore"
    | "trailClearThreads"
  > & { readonly trailExpanded: boolean };
  /** Settled by the server while the app was in the background; the self-filing list only. */
  readonly settledAway?: ReadonlyArray<EnvironmentThreadShell>;
  readonly snoozeLabelNow?: string;
  readonly snoozeEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly pinReorderEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly activeReorderEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly workingShelfEnabled?: boolean;
  readonly queuedThreadKeys?: ReadonlySet<string>;
  readonly moveAvailability?: ReadonlyMap<string, ThreadMoveAvailability>;
  readonly shelfPreferencesLoading?: boolean;
  /** Some connected server keeps topics, so the self-filing History header links to them. */
  readonly historyAll?: boolean;
  readonly resolve?: MessageResolver;
}): ThreadListV2ListItem[] {
  const resolve = input.resolve ?? m;
  const queuedThreadKeys = input.queuedThreadKeys?.size ? input.queuedThreadKeys : undefined;
  const tide = input.tide ?? null;
  const trailStart = tide?.trailHeaderIndex ?? null;
  // The self-filing list draws Working, then Later, after the Trail, so the Trail stops at the first.
  const trailStop =
    input.workingShelfHeaderIndex ??
    input.snoozedShelfHeaderIndex ??
    input.settledShelfHeaderIndex ??
    input.items.length;
  const threadItems = input.items.map((item, index): ThreadListV2ListItem => {
    const snoozeWakeLabelText =
      item.snoozed && input.snoozeLabelNow !== undefined
        ? (laterWhenLabel(item.thread, { now: input.snoozeLabelNow }) ?? undefined)
        : undefined;
    // Put the clock on items so recycler equality limits ticks to rows displaying snooze preset times.
    const snoozePresetMinute =
      !item.snoozed &&
      input.snoozeLabelNow !== undefined &&
      (input.snoozeEnvironmentIds?.has(item.thread.environmentId) ?? true) &&
      canSnooze(item.thread, { now: input.snoozeLabelNow })
        ? input.snoozeLabelNow
        : undefined;
    // Later and History rows are already put away, so only an active row says it is about to go.
    const settlesAtMs = item.snoozed ? null : threadAutoSettleAt(item.thread);
    const move =
      item.variant === "card"
        ? input.moveAvailability?.get(`${item.thread.environmentId}:${item.thread.id}`)
        : undefined;
    const reorderSupported =
      !item.snoozed &&
      (item.pinned
        ? input.pinReorderEnvironmentIds?.has(item.thread.environmentId) === true
        : input.workingShelfEnabled !== true &&
          input.activeReorderEnvironmentIds?.has(item.thread.environmentId) === true);
    return {
      type: "v2-thread",
      key: `v2-thread:${item.thread.environmentId}:${item.thread.id}`,
      item,
      snoozeWakeLabelText,
      timeLabel: resolveThreadListV2ItemTimeLabel(
        item,
        snoozeWakeLabelText !== undefined,
        trailStart !== null && index >= trailStart && index < trailStop,
        resolve,
      ),
      settlingLabel:
        settlesAtMs !== null &&
        input.snoozeLabelNow !== undefined &&
        settlesAtMs - Date.parse(input.snoozeLabelNow) <= AUTO_SETTLE_SOON_MS
          ? threadSettlingStatus(settlesAtMs, { now: input.snoozeLabelNow }, resolve)
          : undefined,
      snoozePresetMinute,
      showTrailingDivider: false,
      groupStart: false,
      groupEnd: false,
      hasQueuedMessages:
        queuedThreadKeys?.has(`${item.thread.environmentId}:${item.thread.id}`) === true,
      reorderSupported,
      canMoveUp: move?.canMoveUp === true,
      canMoveDown: move?.canMoveDown === true,
    };
  });
  const pendingItems = input.pendingTasks.map((pendingTask, index): ThreadListV2ListItem => ({
    type: "v2-pending",
    key: `v2-${pendingTask.key}`,
    pendingTask,
    showPendingDivider: index === 0,
    showTrailingDivider: false,
  }));
  const workingCount = input.workingCount ?? 0;
  const workingShelfHeaderIndex = input.workingShelfHeaderIndex ?? null;
  const snoozedCount = input.snoozedCount ?? 0;
  const snoozedShelfHeaderIndex = input.snoozedShelfHeaderIndex ?? null;
  const settledCount = input.settledCount ?? 0;
  const settledShelfHeaderIndex = input.settledShelfHeaderIndex ?? null;
  const semanticCount = input.semanticCount ?? 0;
  const semanticHeaderIndex = input.semanticHeaderIndex ?? null;
  const trailHeaderIndex = tide?.trailHeaderIndex ?? null;
  const listEnd = settledShelfHeaderIndex ?? semanticHeaderIndex ?? threadItems.length;
  // Classic: active, Working, Snoozed. Self-filing: Needs you, Trail, Working, Later.
  const snoozedEnd = tide === null ? (trailHeaderIndex ?? listEnd) : listEnd;
  const workingEnd = snoozedShelfHeaderIndex ?? snoozedEnd;
  const trailEnd = workingShelfHeaderIndex ?? workingEnd;
  const activeEnd =
    (tide === null ? workingShelfHeaderIndex : trailHeaderIndex) ??
    workingShelfHeaderIndex ??
    workingEnd;
  const shelfDisabled = input.shelfPreferencesLoading === true;
  const result: ThreadListV2ListItem[] = [...pendingItems];
  if (tide !== null) {
    for (let index = 0; index < activeEnd; index += 1) {
      if (index === tide.needsYouHeaderIndex) {
        result.push({
          type: "v2-section-header",
          key: "v2-needs-you-header",
          title: "Needs you",
          count: tide.needsYouCount,
          clearThreads: null,
          disabled: shelfDisabled,
        });
      }
      result.push(threadItems[index]!);
    }
  } else if (input.projectFolders != null) {
    result.push(
      ...spliceProjectFolderListItems(threadItems, activeEnd, input.projectFolders, shelfDisabled),
    );
  } else {
    result.push(...threadItems.slice(0, activeEnd));
  }
  const hasWorkingShelf = workingShelfHeaderIndex !== null && workingCount > 0;
  const pushWorking = () => {
    if (hasWorkingShelf) {
      result.push({
        type: "v2-working-shelf",
        key: "v2-working-shelf",
        count: workingCount,
        expanded: input.workingShelfExpanded === true,
        disabled: shelfDisabled,
        spacedAbove: tide !== null,
      });
      result.push(...threadItems.slice(workingShelfHeaderIndex, workingEnd));
    }
  };
  if (tide === null) pushWorking();
  const pushLater = () => {
    if (snoozedShelfHeaderIndex !== null && snoozedCount > 0) {
      result.push({
        type: "v2-snoozed-shelf",
        key: "v2-snoozed-shelf",
        label: tide === null ? "Snoozed" : "Later",
        count: snoozedCount,
        expanded: input.snoozedShelfExpanded === true,
        disabled: shelfDisabled,
        spacedAbove: tide !== null && !hasWorkingShelf,
      });
      result.push(...threadItems.slice(snoozedShelfHeaderIndex, snoozedEnd));
    }
  };
  if (tide === null) pushLater();
  if (tide !== null && trailHeaderIndex !== null && tide.trailCount > 0) {
    result.push({
      type: "v2-section-header",
      key: "v2-trail-header",
      title: "Recent",
      count: tide.trailCount,
      clearThreads: tide.trailClearThreads.length > 0 ? tide.trailClearThreads : null,
      disabled: shelfDisabled,
    });
    result.push(...threadItems.slice(trailHeaderIndex, trailEnd));
    if (tide.trailMore !== null) {
      result.push({
        type: "v2-trail-more",
        key: "v2-trail-more",
        label: tide.trailExpanded ? "Show less" : trailMoreLabel(tide.trailMore),
        expanded: tide.trailExpanded,
        disabled: shelfDisabled,
      });
    }
  }
  if (tide !== null && input.settledAway !== undefined && input.settledAway.length > 0) {
    result.push({
      type: "v2-settled-away",
      key: "v2-settled-away",
      threads: input.settledAway,
      disabled: shelfDisabled,
    });
  }
  if (tide !== null) {
    pushWorking();
    pushLater();
  }
  if (settledShelfHeaderIndex !== null && settledCount > 0) {
    result.push({
      type: "v2-settled-shelf",
      key: "v2-settled-shelf",
      label: tide === null ? "Settled" : "History",
      count: settledCount,
      expanded: input.settledShelfExpanded !== false,
      disabled: shelfDisabled,
      showsAll: tide !== null && input.historyAll === true,
    });
    result.push(
      ...threadItems.slice(settledShelfHeaderIndex, semanticHeaderIndex ?? threadItems.length),
    );
  }
  if (semanticHeaderIndex !== null && semanticCount > 0) {
    result.push({
      type: "v2-section-header",
      key: "v2-semantic-header",
      title: "By meaning",
      count: semanticCount,
      clearThreads: null,
      disabled: shelfDisabled,
    });
    result.push(...threadItems.slice(semanticHeaderIndex));
  }
  return result.map((entry, index) => {
    if (entry.type !== "v2-thread" && entry.type !== "v2-pending") return entry;
    const next = result[index + 1];
    const showTrailingDivider =
      next?.type === "v2-thread" || (next?.type === "v2-pending" && !next.showPendingDivider);
    if (entry.type === "v2-pending") {
      return showTrailingDivider === entry.showTrailingDivider
        ? entry
        : { ...entry, showTrailingDivider };
    }
    const groupStart = result[index - 1]?.type !== "v2-thread";
    const groupEnd = next?.type !== "v2-thread";
    return showTrailingDivider === entry.showTrailingDivider &&
      groupStart === entry.groupStart &&
      groupEnd === entry.groupEnd
      ? entry
      : { ...entry, showTrailingDivider, groupStart, groupEnd };
  });
}

type ThreadListV2TideInput = {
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
};

/**
 * Splits the active threads into Needs you (longest wait first) and the Trail (latest message
 * you sent first).
 */
function arrangeThreadListV2Tide(
  active: ReadonlyArray<EnvironmentThreadShell>,
  tide: ThreadListV2TideInput,
  selectedThreadKey: string | null,
) {
  const keyOf = (thread: EnvironmentThreadShell) => `${thread.environmentId}:${thread.id}`;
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

/** The project a slim row names above its title, unless the list is scoped to one. */
function slimRowProject(
  thread: EnvironmentThreadShell,
  input: Pick<Parameters<typeof buildThreadListV2Items>[0], "projectTitleOf" | "projectRefs">,
): string | null {
  return threadRowProjectName(input.projectTitleOf?.(thread), {
    singleProject: input.projectRefs != null,
    underProjectLabel: false,
  });
}

const sortSettledThreadsReusingLast = createMemoizedSettledThreadSorter<EnvironmentThreadShell>();

export function buildThreadListV2Items(input: {
  readonly pendingOrder?: PendingThreadOrder | null;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs?: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
  }> | null;
  readonly delegatedUnderParent?: ReadonlySet<string>;
  readonly searchQuery: string;
  readonly matchedThreadKeys?: ReadonlySet<string>;
  readonly semanticMatchedThreadKeys?: ReadonlySet<string>;
  readonly projectTitleByKey?: ReadonlyMap<string, string>;
  readonly environmentLabelById?: ReadonlyMap<EnvironmentId, string>;
  readonly settlementEnvironmentIds?: ReadonlySet<EnvironmentId>;
  readonly snoozeEnvironmentIds?: ReadonlySet<EnvironmentId>;
  /** Each environment's `laterRecheckLimit`, for "Re-check 2 of 3" on Later rows. */
  readonly laterRecheckLimits?: ReadonlyMap<EnvironmentId, number>;
  readonly settledLimit?: number;
  readonly now: string;
  readonly workingShelfEnabled?: boolean;
  readonly workingShelfExpanded?: boolean;
  readonly projectFolders?: ThreadListV2ProjectFolders | null;
  readonly isWorking?: (thread: EnvironmentThreadShell) => boolean;
  readonly inboxReturnAt?: (thread: EnvironmentThreadShell) => number | undefined;
  readonly snoozedShelfExpanded?: boolean;
  readonly settledShelfExpanded?: boolean;
  readonly selectedThreadKey?: string | null;
  readonly queuedThreadKeys?: ReadonlySet<string>;
  /** Whether the shelf may list a settled row yet; older settled rows load in pages. */
  readonly isListedSettled?: (thread: EnvironmentThreadShell) => boolean;
  /** Settled threads in scope that are not local (older settled threads not loaded). */
  readonly unloadedSettledCount?: number;
  /** The self-filing list: Needs you, the Trail, Working, then Later. Ignores project folders. */
  readonly tide?: ThreadListV2TideInput;
  /** Names a slim row's project in the self-filing list. */
  readonly projectTitleOf?: (thread: EnvironmentThreadShell) => string | null;
}): ThreadListV2Layout {
  const now = input.now;
  const pending =
    input.pendingOrder == null
      ? null
      : reconcilePendingThreadOrder(
          input.pendingOrder,
          getThreadListV2OrderedSection({
            ...input,
            section: input.pendingOrder.section,
            pendingOrder: null,
          }),
        );
  const scopedProjectKeys = input.projectRefs
    ? new Set(input.projectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`))
    : null;
  const tide = input.tide ?? null;
  const laterOf = (thread: EnvironmentThreadShell) => ({
    recheckLimit: input.laterRecheckLimits?.get(thread.environmentId) ?? null,
  });
  const projectFolders = tide === null ? (input.projectFolders ?? null) : null;
  const workingShelfEnabled =
    tide !== null || (input.workingShelfEnabled === true && projectFolders === null);
  const partition = partitionThreadList({
    threads: input.threads,
    now,
    environmentId: input.environmentId,
    scopedProjectKeys,
    delegatedUnderParent: input.delegatedUnderParent,
    settlementEnvironmentIds: input.settlementEnvironmentIds,
    snoozeEnvironmentIds: input.snoozeEnvironmentIds,
    queuedThreadKeys: input.queuedThreadKeys?.size ? input.queuedThreadKeys : undefined,
    workingShelfEnabled,
    sortActiveBySend: projectFolders !== null,
    isWorking: input.isWorking,
    inboxReturnAt: input.inboxReturnAt,
    sortSettled: sortSettledThreadsReusingLast,
  });
  const snoozedThreads = adjacentGroupMembers(sortLaterThreads(partition.snoozedThreads));
  // A set-aside hold has no wake to arm a timer for.
  let nextSnoozeWakeAtMs: number | null = null;
  let nextSnoozeWakeAt: string | null = null;
  for (const thread of snoozedThreads) {
    const wakeAtMs = snoozeWakeAtMs(thread.snoozedUntil);
    if (wakeAtMs !== null && (nextSnoozeWakeAtMs === null || wakeAtMs < nextSnoozeWakeAtMs)) {
      nextSnoozeWakeAtMs = wakeAtMs;
      nextSnoozeWakeAt = thread.snoozedUntil ?? null;
    }
  }

  if (foldSearchQuery(input.searchQuery).length > 0) {
    // Searching lists every match by rank across shelves, as the palette and
    // the web sidebar do, then threads listed for their messages in the
    // server's order, then semantic matches not already shown. Each row keeps
    // its shelf's look.
    const searchable = filterSearchableThreads(partition.searchableThreads);
    const { titleMatches, contentMatches } = searchThreadList(
      searchable,
      input.searchQuery,
      input.matchedThreadKeys,
      Date.parse(now),
      {
        ...(input.projectTitleByKey === undefined
          ? {}
          : {
              projectTitleOf: (thread) =>
                input.projectTitleByKey?.get(`${thread.environmentId}:${thread.projectId}`) ?? null,
            }),
        ...(input.environmentLabelById === undefined
          ? {}
          : {
              environmentLabelOf: (thread) =>
                input.environmentLabelById?.get(thread.environmentId) ?? null,
            }),
      },
    );
    const matchKeyOf = (thread: EnvironmentThreadShell) =>
      threadSearchMatchKey({ environmentId: thread.environmentId, threadId: thread.id });
    const contentOnlyThreadKeys = new Set(contentMatches.map(matchKeyOf));
    const exactResults = [...titleMatches, ...contentMatches];
    const shown = new Set(exactResults);
    const threadByKey = new Map(searchable.map((thread) => [matchKeyOf(thread), thread]));
    const semanticOnly = [...(input.semanticMatchedThreadKeys ?? [])]
      .flatMap((key) => {
        const thread = threadByKey.get(key);
        return thread && !shown.has(thread) ? [thread] : [];
      })
      .slice(0, SEMANTIC_SEARCH_DISPLAY_LIMIT);
    const semanticHeaderIndex = semanticOnly.length > 0 ? exactResults.length : null;
    const slim = new Set([...snoozedThreads, ...partition.settledThreads]);
    const snoozedSet = new Set(snoozedThreads);
    const pinnedThreads = new Set(partition.pinnedThreads);
    const results = [...exactResults, ...semanticOnly];
    return {
      items: results.map((thread, index) => ({
        thread,
        variant: slim.has(thread) ? "slim" : "card",
        snoozed: snoozedSet.has(thread),
        pinned: pinnedThreads.has(thread),
        wokeAt: slim.has(thread) ? null : resolveThreadListV2WokeAt(thread, { now }),
        // A search can match the card, so its line says why the row is listed.
        cardLine:
          tide === null
            ? null
            : slim.has(thread)
              ? slimRowLine(thread, snoozedSet.has(thread) ? laterOf(thread) : null)
              : threadCardRowLine(thread.card, { needsYou: false }),
        projectLine: tide !== null ? slimRowProject(thread, input) : null,
        isLast: index === results.length - 1,
      })),
      hiddenSettledCount: 0,
      listedSettledThreads: [],
      workingCount: 0,
      workingShelfHeaderIndex: null,
      snoozedCount: 0,
      snoozedShelfHeaderIndex: null,
      settledCount: 0,
      settledShelfHeaderIndex: null,
      ...EMPTY_TIDE_LAYOUT,
      nextSnoozeWakeAt,
      contentOnlyThreadKeys,
      semanticOnlyThreadKeys: new Set(semanticOnly.map(matchKeyOf)),
      semanticHeaderIndex,
      semanticCount: semanticOnly.length,
    };
  }

  const selectedThreadKey = input.selectedThreadKey ?? null;
  // A pending reorder can split a group, so its members are put back together.
  const orderedPinned = adjacentGroupMembers(
    applyPendingThreadOrder(partition.pinnedThreads, "pinned", pending),
  );
  const tideZones =
    tide === null
      ? null
      : arrangeThreadListV2Tide(partition.activeThreads, tide, selectedThreadKey);
  const orderedActive =
    tideZones !== null
      ? adjacentGroupMembers(tideZones.needsYou)
      : projectFolders !== null || workingShelfEnabled
        ? partition.activeThreads
        : adjacentGroupMembers(applyPendingThreadOrder(partition.activeThreads, "active", pending));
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

  const items: ThreadListV2Item[] = [];
  // In the new layout, active rows are the Needs you section, so they show its open question.
  const cardLineOf = (thread: EnvironmentThreadShell, needsYou: boolean) =>
    tideZones === null
      ? null
      : threadCardRowLine(thread.card, {
          needsYou,
          request: thread.source.pendingRuntimeRequest,
        });
  const slimLineOf = (thread: EnvironmentThreadShell) =>
    tideZones === null ? null : slimRowLine(thread);
  const slimProjectOf = (thread: EnvironmentThreadShell) =>
    tideZones === null ? null : slimRowProject(thread, input);
  const orderedPinnedGroups = threadGroupRows(orderedPinned);
  for (const thread of orderedPinned) {
    items.push({
      thread,
      outline: orderedPinnedGroups.get(thread),
      variant: "card",
      snoozed: false,
      pinned: thread.pinnedAt != null,
      wokeAt: resolveThreadListV2WokeAt(thread, { now }),
      cardLine: cardLineOf(thread, false),
      projectLine: slimProjectOf(thread),
      isLast: false,
    });
  }
  const builtFolders =
    projectFolders === null
      ? null
      : buildProjectFolderSections({
          projectFolders,
          activeThreads: orderedActive,
          startIndex: items.length,
          selectedThreadKey,
        });
  const needsYouHeaderIndex = tideZones !== null && orderedActive.length > 0 ? items.length : null;
  const orderedActiveGroups = builtFolders ? null : threadGroupRows(orderedActive);
  for (const thread of builtFolders ? builtFolders.visibleThreads : orderedActive) {
    items.push({
      thread,
      outline: orderedActiveGroups?.get(thread),
      variant: builtFolders ? "folder" : "card",
      snoozed: false,
      pinned: thread.pinnedAt != null,
      wokeAt: resolveThreadListV2WokeAt(thread, { now }),
      cardLine: cardLineOf(thread, true),
      needsYou: tideZones !== null,
      // A project folder already names the project.
      projectLine: builtFolders ? null : slimProjectOf(thread),
      isLast: false,
    });
  }
  let workingShelfHeaderIndex: number | null = null;
  const pushWorking = () => {
    workingShelfHeaderIndex = shelves.workingCount > 0 ? items.length : null;
    const groups = threadGroupRows(shelves.visibleWorkingThreads);
    for (const thread of shelves.visibleWorkingThreads) {
      items.push({
        thread,
        outline: groups.get(thread),
        variant: "card",
        snoozed: false,
        pinned: thread.pinnedAt != null,
        wokeAt: resolveThreadListV2WokeAt(thread, { now }),
        cardLine: cardLineOf(thread, false),
        projectLine: slimProjectOf(thread),
        isLast: false,
      });
    }
  };
  // The self-filing list draws Working below the Trail, so the Trail sits right under Needs you.
  if (tideZones === null) pushWorking();
  let snoozedShelfHeaderIndex: number | null = null;
  const pushLater = () => {
    snoozedShelfHeaderIndex = shelves.snoozedCount > 0 ? items.length : null;
    const groups = threadGroupRows(shelves.visibleSnoozedThreads);
    for (const thread of shelves.visibleSnoozedThreads) {
      items.push({
        thread,
        outline: groups.get(thread),
        variant: "slim",
        snoozed: true,
        pinned: false,
        wokeAt: null,
        cardLine: tideZones === null ? null : slimRowLine(thread, laterOf(thread)),
        projectLine: slimProjectOf(thread),
        isLast: false,
      });
    }
  };
  // The self-filing list keeps Later at the bottom with History: put away until it wakes.
  if (tideZones === null) pushLater();
  const trailHeaderIndex = tideZones !== null && tideZones.trail.length > 0 ? items.length : null;
  const visibleTrail = adjacentGroupMembers(tideZones?.visibleTrail ?? []);
  const visibleTrailGroups = threadGroupRows(visibleTrail);
  for (const thread of visibleTrail) {
    items.push({
      thread,
      outline: visibleTrailGroups.get(thread),
      variant: "slim",
      snoozed: false,
      pinned: false,
      wokeAt: null,
      cardLine: slimLineOf(thread),
      projectLine: slimProjectOf(thread),
      isLast: false,
    });
  }
  if (tideZones !== null) {
    pushWorking();
    pushLater();
  }
  const settledShelfHeaderIndex = shelves.settledCount > 0 ? items.length : null;
  const renderedSettledThreadsGroups = threadGroupRows(
    shelves.renderedSettledThreads,
    partition.settledThreads,
  );
  for (const thread of shelves.renderedSettledThreads) {
    items.push({
      thread,
      outline: renderedSettledThreadsGroups.get(thread),
      variant: "slim",
      snoozed: false,
      pinned: false,
      wokeAt: null,
      cardLine: slimLineOf(thread),
      projectLine: slimProjectOf(thread),
      isLast: false,
    });
  }
  const last = items.at(-1);
  if (last) {
    items[items.length - 1] = { ...last, isLast: true };
  }
  return {
    items,
    projectFolders: builtFolders?.folders ?? null,
    hiddenSettledCount: shelves.hiddenSettledCount,
    listedSettledThreads: shelves.listedSettledThreads,
    workingCount: shelves.workingCount,
    workingShelfHeaderIndex,
    snoozedCount: shelves.snoozedCount,
    snoozedShelfHeaderIndex,
    settledCount: shelves.settledCount,
    settledShelfHeaderIndex,
    needsYouHeaderIndex,
    needsYouCount: tideZones?.needsYou.length ?? 0,
    trailHeaderIndex,
    trailCount: tideZones?.trail.length ?? 0,
    trailMore: tideZones?.trailMore ?? null,
    trailClearThreads: (tideZones?.trail ?? []).filter(
      (thread) => `${thread.environmentId}:${thread.id}` !== selectedThreadKey,
    ),
    nextSnoozeWakeAt,
    contentOnlyThreadKeys: new Set<string>(),
    semanticOnlyThreadKeys: new Set<string>(),
    semanticHeaderIndex: null,
    semanticCount: 0,
  };
}
