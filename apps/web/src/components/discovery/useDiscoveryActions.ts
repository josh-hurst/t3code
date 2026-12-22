import { useAtomValue } from "@effect/atom-react";
import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import type {
  DiscoveryAddIdeaInput,
  DiscoveryAnswerInput,
  DiscoverySetBoardInput,
  DiscoverySteerInput,
  EnvironmentId,
  ProjectId,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { discoveryEnvironment } from "../../state/discovery";
import { formatEnvironmentQueryError } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";

export function useDiscoveryActions(
  environmentId: EnvironmentId,
  projectId: ProjectId,
  connected: boolean,
) {
  const gt = useGT();
  const m = useMessages();
  const [busy, setBusy] = useState(false);
  const allowed = useAtomValue(discoveryEnvironment.setBoard.permissionAtom(environmentId));
  const setBoard = useAtomCommand(discoveryEnvironment.setBoard);
  const add = useAtomCommand(discoveryEnvironment.addIdea);
  const steer = useAtomCommand(discoveryEnvironment.steer);
  const answer = useAtomCommand(discoveryEnvironment.answer);
  const canOperate = allowed && connected;

  const run = async (operation: () => Promise<AtomCommandResult<unknown, unknown>>) => {
    if (!canOperate || busy) return false;
    setBusy(true);
    const result = await operation();
    setBusy(false);
    if (result._tag === "Success") return true;
    toastManager.add({
      type: "error",
      title: gt`Could not update Discovery`,
      description: formatEnvironmentQueryError(result.cause, m),
    });
    return false;
  };

  return {
    canOperate,
    busy,
    environmentId,
    projectId,
    setBoard: (input: Omit<DiscoverySetBoardInput, "projectId">) =>
      run(() => setBoard({ environmentId, input: { ...input, projectId } })),
    add: (input: Omit<DiscoveryAddIdeaInput, "projectId">) =>
      run(() => add({ environmentId, input: { ...input, projectId } })),
    steer: (input: Omit<DiscoverySteerInput, "projectId">) =>
      run(() => steer({ environmentId, input: { ...input, projectId } })),
    answer: (input: Omit<DiscoveryAnswerInput, "projectId">) =>
      run(() => answer({ environmentId, input: { ...input, projectId } })),
  };
}

export type DiscoveryActions = ReturnType<typeof useDiscoveryActions>;
