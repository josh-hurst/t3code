import { useAtomValue } from "@effect/atom-react";
import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import type {
  DiscoveryAddIdeaInput,
  DiscoveryAnswerInput,
  DiscoveryAttention,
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

  type Operation = () => Promise<AtomCommandResult<unknown, unknown>>;
  const attempt = async (operation: Operation) => {
    if (!canOperate) return false;
    const result = await operation();
    if (result._tag === "Success") return true;
    toastManager.add({
      type: "error",
      title: gt`Could not update Discovery`,
      description: formatEnvironmentQueryError(result.cause, m),
    });
    return false;
  };
  const run = async (operation: Operation) => {
    if (busy) return false;
    setBusy(true);
    const done = await attempt(operation);
    setBusy(false);
    return done;
  };
  const steerIdea = (input: Omit<DiscoverySteerInput, "projectId">) =>
    steer({ environmentId, input: { ...input, projectId } });

  return {
    canOperate,
    busy,
    environmentId,
    projectId,
    setBoard: (input: Omit<DiscoverySetBoardInput, "projectId">) =>
      run(() => setBoard({ environmentId, input: { ...input, projectId } })),
    add: (input: Omit<DiscoveryAddIdeaInput, "projectId">) =>
      run(() => add({ environmentId, input: { ...input, projectId } })),
    steer: (input: Omit<DiscoverySteerInput, "projectId">) => run(() => steerIdea(input)),
    answer: (input: Omit<DiscoveryAnswerInput, "projectId">) =>
      run(() => answer({ environmentId, input: { ...input, projectId } })),
    // Clicked several steps in a row, so one does not wait for the other.
    tune: {
      idea: (ideaId: string, attention: DiscoveryAttention | null) =>
        attempt(() => steerIdea({ ideaId, action: "attention", attention })),
      area: (area: string, to: DiscoveryAttention) =>
        attempt(() => setBoard({ environmentId, input: { projectId, attention: { area, to } } })),
      atOnce: (atOnce: number) =>
        attempt(() => setBoard({ environmentId, input: { projectId, atOnce } })),
    },
  };
}

export type DiscoveryActions = ReturnType<typeof useDiscoveryActions>;
