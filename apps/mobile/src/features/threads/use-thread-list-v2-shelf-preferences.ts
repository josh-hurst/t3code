import { useAtomValue } from "@effect/atom-react";
import { toggleThreadGroupCollapse } from "@t3tools/client-runtime/state/thread-groups";
import type { ThreadListV2GroupHeading } from "@t3tools/client-runtime/state/thread-list";
import { AsyncResult } from "effect/reactivity";
import { useMemo } from "react";

import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";

/** The shelf flags as the list uses them: the self-filing list forces Working on and folders off. */
export function useThreadListV2ShelfPreferences() {
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const loaded = AsyncResult.isSuccess(preferencesResult);
  // Unset means the self-filing list, so it is also what shows before preferences load.
  const tide = !(loaded && preferencesResult.value.classicThreadList === true);
  // Each layout keeps its own Later/Snoozed state, so switching back restores the classic shelf.
  // Later starts collapsed in both layouts: what lands there should not need a look.
  const snoozedShelfExpanded = tide
    ? loaded && preferencesResult.value.threadListLaterExpanded === true
    : loaded && preferencesResult.value.threadListSnoozedShelfExpanded === true;
  const settledShelfExpanded =
    loaded && preferencesResult.value.threadListSettledShelfExpanded === true;
  const workingShelfEnabled =
    tide || (loaded && preferencesResult.value.workingShelfEnabled !== false);
  // The self-filing list shows Working open until it is collapsed, as the web sidebar does.
  const workingShelfExpanded = tide
    ? !loaded || preferencesResult.value.threadListWorkingShelfExpanded !== false
    : loaded && preferencesResult.value.threadListWorkingShelfExpanded === true;
  const trailExpanded = loaded && preferencesResult.value.threadListTrailExpanded === true;
  const boringSidebarEnabled =
    !tide && loaded && preferencesResult.value.boringSidebarEnabled === true;
  const collapsedFolders = loaded
    ? preferencesResult.value.threadListCollapsedProjectFolders
    : null;
  const collapsedProjectFolderKeys = useMemo(
    () => new Set(collapsedFolders ?? []),
    [collapsedFolders],
  );
  const toggledGroups = loaded ? preferencesResult.value.threadListToggledGroups : null;
  const toggledGroupKeys = useMemo(() => new Set(toggledGroups ?? []), [toggledGroups]);

  // Transforms read optimistic state so same-frame presses toggle twice.
  const toggleSnoozedShelf = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) =>
        current.classicThreadList === true
          ? { threadListSnoozedShelfExpanded: current.threadListSnoozedShelfExpanded !== true }
          : { threadListLaterExpanded: current.threadListLaterExpanded !== true },
    });
  };
  const toggleSettledShelf = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListSettledShelfExpanded: current.threadListSettledShelfExpanded !== true,
      }),
    });
  };
  const toggleWorkingShelf = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListWorkingShelfExpanded:
          current.classicThreadList === true
            ? current.threadListWorkingShelfExpanded !== true
            : current.threadListWorkingShelfExpanded === false,
      }),
    });
  };
  const toggleTrail = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListTrailExpanded: current.threadListTrailExpanded !== true,
      }),
    });
  };
  const toggleProjectFolder = (folderKey: string) => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => {
        const next = new Set(current.threadListCollapsedProjectFolders ?? []);
        if (!next.delete(folderKey)) next.add(folderKey);
        return { threadListCollapsedProjectFolders: [...next] };
      },
    });
  };

  const toggleThreadGroup = ({ section, group }: ThreadListV2GroupHeading) => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListToggledGroups: toggleThreadGroupCollapse(
          current.threadListToggledGroups ?? [],
          section,
          group.id,
        ),
      }),
    });
  };

  return {
    loaded,
    tide,
    settledShelfExpanded,
    snoozedShelfExpanded,
    trailExpanded,
    workingShelfEnabled,
    workingShelfExpanded,
    boringSidebarEnabled,
    collapsedProjectFolderKeys,
    toggledGroupKeys,
    toggleThreadGroup,
    toggleSettledShelf,
    toggleSnoozedShelf,
    toggleTrail,
    toggleWorkingShelf,
    toggleProjectFolder,
  } as const;
}
