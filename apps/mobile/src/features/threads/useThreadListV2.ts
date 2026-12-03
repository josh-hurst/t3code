import type { OlderSettledScope } from "@t3tools/client-runtime/state/threads";
import { createOpenThreadPlacementHold } from "@t3tools/client-runtime/state/thread-zones";
import { threadsSettledWhileAway } from "@t3tools/client-runtime/state/settled-while-away";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts";
import type { SnoozePresetSetting } from "@t3tools/contracts/settings";
import { useLocale, useMessages } from "gt-react-native";
import { useMemo, useState } from "react";

import { scopedProjectKey } from "../../lib/scopedEntities";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../../state/olderSettledShelf";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import {
  buildThreadListV2Items,
  buildThreadListV2ListItems,
  getThreadListV2OrderedSection,
  resolveThreadListV2SnoozePresetsByEnvironment,
  threadListInboxReturns,
  threadListV2LayoutTime,
} from "./threadListV2";
import { useSettledAwayStretches } from "./settledWhileAway";
import { computeThreadMoveAvailability } from "./threadOrder";

/**
 * Screens' select handlers read the content-only key set; a fresh one per list rebuild gave
 * every row a new handler whenever any thread shell changed. Keyed by a string, the set keeps
 * its identity until its keys change.
 */
function useKeySet(newlineSeparatedKeys: string): ReadonlySet<string> {
  return useMemo(
    () => new Set(newlineSeparatedKeys.length === 0 ? [] : newlineSeparatedKeys.split("\n")),
    [newlineSeparatedKeys],
  );
}

export function useThreadListV2SnoozePresets(
  settings: ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePresetSetting> | undefined>,
  now: string,
) {
  const resolve = useMessages();
  const locale = useLocale();
  const minute = threadListMinute(now);
  const presetsByEnvironment = useMemo(
    () => resolveThreadListV2SnoozePresetsByEnvironment(settings, minute, resolve, locale),
    [settings, minute, resolve, locale],
  );
  return { locale, presetsByEnvironment };
}

function threadListMinute(now: string) {
  return `${now.slice(0, 16)}:00.000Z`;
}

type LayoutInput = Parameters<typeof buildThreadListV2Items>[0];

/**
 * Shelf callbacks prevent compiler caching across the whole derivation, so each stage keeps
 * its own memo boundary to preserve the list's identity during unrelated navigation renders.
 */
export function useThreadListV2(input: {
  readonly threads: LayoutInput["threads"];
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs: LayoutInput["projectRefs"];
  readonly searchQuery: string;
  /** Threads that match the search by content, keyed like `threadSearchMatchKey`. */
  readonly searchMatches: ReadonlyMap<string, unknown>;
  /** Threads that match the search by meaning, keyed like `threadSearchMatchKey`. */
  readonly semanticMatches?: ReadonlyMap<string, unknown>;
  readonly settlementEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly snoozeEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly laterRecheckLimits: ReadonlyMap<EnvironmentId, number>;
  readonly pinReorderEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly activeReorderEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly queuedThreadKeys: ReadonlySet<string>;
  readonly settledLimit: number;
  readonly now: string;
  readonly pendingOrder: LayoutInput["pendingOrder"];
  readonly shelfPreferencesLoaded: boolean;
  readonly workingShelfEnabled: boolean;
  readonly workingShelfExpanded: boolean;
  readonly snoozedShelfExpanded: boolean;
  readonly settledShelfExpanded: boolean;
  readonly projectFolders: LayoutInput["projectFolders"];
  readonly collapsedFolderKeys: ReadonlySet<string>;
  readonly selectedThreadKey: string | null;
  /** The self-filing list; false restores the classic list. */
  readonly tide: boolean;
  /** For the project names on the self-filing list's slim rows. */
  readonly projects: ReadonlyArray<Pick<EnvironmentProject, "environmentId" | "id" | "title">>;
  readonly trailExpanded: boolean;
  /** Some connected server keeps topics; History's header then links to them. */
  readonly historyAll: boolean;
}) {
  // Rows hold resolved text, so two builds of an unchanged row compare equal; a language switch rebuilds them.
  const messages = useMessages();
  const { threads, workingShelfEnabled } = input;
  // Per list: the home screen and the sidebar can have different threads open.
  const [openNeedsYouHold] = useState(createOpenThreadPlacementHold);
  const tideDay = useMemo(() => {
    const day = new Date(input.now);
    day.setHours(0, 0, 0, 0);
    return day.getTime();
  }, [input.now]);
  // Neighbors in the active order can sit in other folders, so rows do not move there.
  const activeRowsMove = !workingShelfEnabled && input.projectFolders == null;
  const layoutTime = useMemo(
    () => threadListV2LayoutTime({ threads, now: input.now, searchQuery: input.searchQuery }),
    [threads, input.now, input.searchQuery],
  );
  const inboxReturnAt = useMemo(
    () => threadListInboxReturns.observe(workingShelfEnabled ? threads : null),
    [threads, workingShelfEnabled],
  );
  // Compute move availability per section; per-row planning is quadratic.
  const moveAvailability = useMemo(() => {
    const sectionAvailability = (section: "pinned" | "active") =>
      computeThreadMoveAvailability({
        allThreads: threads,
        section,
        pendingOrder: input.pendingOrder,
        reorderableEnvironmentIds:
          section === "pinned" ? input.pinReorderEnvironmentIds : input.activeReorderEnvironmentIds,
        ordered: getThreadListV2OrderedSection({
          threads,
          section,
          pendingOrder: input.pendingOrder,
          now: layoutTime,
          settlementEnvironmentIds: input.settlementEnvironmentIds,
          snoozeEnvironmentIds: input.snoozeEnvironmentIds,
          queuedThreadKeys: input.queuedThreadKeys,
        }),
      });
    return new Map([
      ...sectionAvailability("pinned"),
      ...(activeRowsMove ? sectionAvailability("active") : []),
    ]);
  }, [
    threads,
    input.pendingOrder,
    input.pinReorderEnvironmentIds,
    input.activeReorderEnvironmentIds,
    layoutTime,
    input.settlementEnvironmentIds,
    input.snoozeEnvironmentIds,
    input.queuedThreadKeys,
    activeRowsMove,
  ]);
  // Older settled threads load in pages; the shelf lists them only as far as they are loaded.
  const scopes = useMemo(
    () =>
      olderSettledScopes({
        environmentId: input.environmentId,
        projectRefs: input.projectRefs,
        settlementEnvironmentIds: input.settlementEnvironmentIds,
      }),
    [input.environmentId, input.projectRefs, input.settlementEnvironmentIds],
  );
  const olderSettledShelf = useOlderSettledShelf({
    scopes,
    expanded: input.settledShelfExpanded,
    // A search lists only matches, so the shelf would page forever; loaded pages stay.
    visibleCount: input.searchQuery.trim().length === 0 ? input.settledLimit : 0,
  });
  const { isListed, unloadedCount } = olderSettledShelf;
  const layout = useMemo(() => {
    const selectedThreadKey = input.selectedThreadKey;
    const tide = input.tide
      ? {
          trailExpanded: input.trailExpanded,
          day: tideDay,
          holdNeedsYou: openNeedsYouHold(selectedThreadKey),
        }
      : undefined;
    const projectTitleByKey = new Map(
      input.projects.map((project) => [
        scopedProjectKey(project.environmentId, project.id),
        project.title,
      ]),
    );
    return buildThreadListV2Items({
      projectTitleOf: (thread) =>
        projectTitleByKey.get(scopedProjectKey(thread.environmentId, thread.projectId)) ?? null,
      pendingOrder: input.pendingOrder,
      threads: threads.filter((thread) => thread.archivedAt === null),
      environmentId: input.environmentId,
      projectRefs: input.projectRefs,
      searchQuery: input.searchQuery,
      matchedThreadKeys: new Set(input.searchMatches.keys()),
      ...(input.semanticMatches === undefined
        ? {}
        : { semanticMatchedThreadKeys: new Set(input.semanticMatches.keys()) }),
      settlementEnvironmentIds: input.settlementEnvironmentIds,
      snoozeEnvironmentIds: input.snoozeEnvironmentIds,
      laterRecheckLimits: input.laterRecheckLimits,
      queuedThreadKeys: input.queuedThreadKeys,
      settledLimit: input.settledLimit,
      now: layoutTime,
      workingShelfEnabled,
      workingShelfExpanded: input.workingShelfExpanded,
      inboxReturnAt,
      snoozedShelfExpanded: input.snoozedShelfExpanded,
      settledShelfExpanded: input.settledShelfExpanded,
      projectFolders: input.projectFolders,
      collapsedFolderKeys: input.collapsedFolderKeys,
      selectedThreadKey: input.selectedThreadKey,
      isListedSettled: isListed,
      unloadedSettledCount: unloadedCount(
        threads.filter(
          (thread) =>
            thread.archivedAt === null &&
            scopes.some(
              (scope) =>
                scope.environmentId === thread.environmentId &&
                (scope.projectIds === null || scope.projectIds.includes(thread.projectId)),
            ),
        ),
      ),
      ...(tide === undefined ? {} : { tide }),
    });
  }, [
    input.projects,
    input.pendingOrder,
    threads,
    input.environmentId,
    input.projectRefs,
    input.searchQuery,
    input.searchMatches,
    input.semanticMatches,
    input.settlementEnvironmentIds,
    input.snoozeEnvironmentIds,
    input.laterRecheckLimits,
    input.queuedThreadKeys,
    input.settledLimit,
    layoutTime,
    workingShelfEnabled,
    input.workingShelfExpanded,
    inboxReturnAt,
    input.snoozedShelfExpanded,
    input.settledShelfExpanded,
    input.projectFolders,
    input.collapsedFolderKeys,
    input.selectedThreadKey,
    isListed,
    unloadedCount,
    scopes,
    input.tide,
    input.trailExpanded,
    tideDay,
    openNeedsYouHold,
  ]);
  useOlderSettledShelfGrowth(olderSettledShelf, layout.listedSettledThreads);
  const settledAwayStretches = useSettledAwayStretches();
  const settledAway = useMemo(
    () =>
      input.tide ? threadsSettledWhileAway(layout.listedSettledThreads, settledAwayStretches) : [],
    [input.tide, layout.listedSettledThreads, settledAwayStretches],
  );
  const contentOnlyThreadKeys = useKeySet([...layout.contentOnlyThreadKeys].sort().join("\n"));
  const semanticOnlyThreadKeys = useKeySet([...layout.semanticOnlyThreadKeys].sort().join("\n"));
  const pendingTasks = useMemo(() => {
    const scopedProjectKeys =
      input.projectRefs == null
        ? null
        : new Set(
            input.projectRefs.map((ref) => scopedProjectKey(ref.environmentId, ref.projectId)),
          );
    const searchQuery = input.searchQuery.trim().toLocaleLowerCase();
    return input.pendingTasks.filter(
      (pendingTask) =>
        (input.environmentId === null || pendingTask.environmentId === input.environmentId) &&
        (scopedProjectKeys === null ||
          scopedProjectKeys.has(
            scopedProjectKey(pendingTask.environmentId, pendingTask.projectId),
          )) &&
        (searchQuery.length === 0 || pendingTask.title.toLocaleLowerCase().includes(searchQuery)),
    );
  }, [input.projectRefs, input.searchQuery, input.pendingTasks, input.environmentId]);
  const items = useMemo(
    () =>
      buildThreadListV2ListItems({
        items: layout.items,
        pendingTasks,
        folders: layout.folders,
        workingCount: layout.workingCount,
        workingShelfExpanded: input.workingShelfExpanded,
        workingShelfHeaderIndex: layout.workingShelfHeaderIndex,
        snoozedCount: layout.snoozedCount,
        snoozedShelfExpanded: input.snoozedShelfExpanded,
        snoozedShelfHeaderIndex: layout.snoozedShelfHeaderIndex,
        settledCount: layout.settledCount,
        settledShelfExpanded: input.settledShelfExpanded,
        settledShelfHeaderIndex: layout.settledShelfHeaderIndex,
        semanticCount: layout.semanticCount,
        semanticHeaderIndex: layout.semanticHeaderIndex,
        ...(input.tide ? { tide: { ...layout, trailExpanded: input.trailExpanded } } : {}),
        settledAway,
        snoozeLabelNow: threadListMinute(input.now),
        snoozeEnvironmentIds: input.snoozeEnvironmentIds,
        queuedThreadKeys: input.queuedThreadKeys,
        moveAvailability,
        shelfPreferencesLoading: !input.shelfPreferencesLoaded,
        historyAll: input.historyAll,
        resolve: messages,
      }),
    [
      layout,
      pendingTasks,
      input.workingShelfExpanded,
      input.snoozedShelfExpanded,
      input.settledShelfExpanded,
      input.now,
      input.snoozeEnvironmentIds,
      input.queuedThreadKeys,
      moveAvailability,
      input.shelfPreferencesLoaded,
      input.tide,
      input.trailExpanded,
      input.historyAll,
      settledAway,
      messages,
    ],
  );
  return { layout, items, contentOnlyThreadKeys, semanticOnlyThreadKeys, olderSettledShelf };
}

/** The list's scope per environment: its projects there, or every project. */
function olderSettledScopes(input: {
  readonly environmentId: EnvironmentId | null;
  readonly projectRefs: LayoutInput["projectRefs"];
  readonly settlementEnvironmentIds: ReadonlySet<EnvironmentId>;
}): ReadonlyArray<OlderSettledScope> {
  const environmentIds =
    input.environmentId === null ? [...input.settlementEnvironmentIds] : [input.environmentId];
  return environmentIds.flatMap((environmentId): ReadonlyArray<OlderSettledScope> => {
    if (input.projectRefs == null) return [{ environmentId, projectIds: null }];
    const projectIds = input.projectRefs.flatMap((ref) =>
      ref.environmentId === environmentId ? [ref.projectId] : [],
    );
    return projectIds.length === 0 ? [] : [{ environmentId, projectIds }];
  });
}
