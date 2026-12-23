import { scheduledTaskDefaultModel } from "@t3tools/client-runtime/scheduled-task-model";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import {
  DISCOVERY_AT_MOST,
  type DiscoveryBoard,
  type DiscoveryResearcher,
  type EnvironmentId,
  type ModelSelection,
} from "@t3tools/contracts";
import { createModelSelection, formatModelSlugName } from "@t3tools/shared/model";
import { T, useGT, useMessages } from "gt-react";
import { ArrowUpIcon, PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance, selectsPlanAgent } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { discoveryEnvironment } from "../../state/discovery";
import { useEnvironmentProviders } from "../../state/environments";
import { useManagedPolicy } from "../../state/managedPolicy";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { useDebouncedValue } from "../../state/queries";
import { useEnvironmentQuery } from "../../state/query";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { Button } from "../ui/button";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "../ui/number-field";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { isEffortOption, researcherName } from "./discoveryBoard.logic";
import type { DiscoveryActions } from "./useDiscoveryActions";

const HERE = "";

/** The models of one environment and the one a new thread in the project would use. */
function useLocalModels(project: EnvironmentProject) {
  const settings = useEnvironmentSettings(project.environmentId);
  const providers = useEnvironmentProviders().get(project.environmentId) ?? EMPTY_SERVER_PROVIDERS;
  const managedPolicy = useManagedPolicy(project.environmentId);
  const entries = providerInstanceEntriesFor(providers, settings, project.id);
  return {
    settings,
    providers,
    entries,
    preferred: scheduledTaskDefaultModel({ settings, providers, managedPolicy }, project),
  };
}

function LocalModel({
  project,
  models,
  add,
}: {
  readonly project: EnvironmentProject;
  readonly models: ReturnType<typeof useLocalModels>;
  readonly add: (researcher: DiscoveryResearcher) => void;
}) {
  const gt = useGT();
  const { settings, providers, entries, preferred } = models;
  const [picked, setPicked] = useState<ModelSelection | null>(null);
  const selection = picked ?? preferred;
  if (!selection) {
    return (
      <p className="text-sm text-muted-foreground">
        <T>No model is ready on this machine. Set up a provider in Settings.</T>
      </p>
    );
  }
  const entry = entries.find((one) => one.instanceId === selection.instanceId);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <ProviderModelPicker
        environmentId={project.environmentId}
        activeInstanceId={selection.instanceId}
        model={selection.model}
        lockedProvider={null}
        instanceEntries={entries}
        modelOptionsByInstance={getCustomModelOptionsByInstance(
          settings,
          providers,
          selection.instanceId,
          selection.model,
        )}
        isComposerOwned={false}
        triggerAriaLabel={gt`Model`}
        onInstanceModelChange={(instanceId, model) =>
          setPicked(createModelSelection(instanceId, model))
        }
      />
      {entry ? (
        <TraitsPicker
          provider={entry.driverKind}
          models={entry.models}
          model={selection.model}
          modelOptions={selection.options ?? []}
          allowPromptInjectedEffort={false}
          includePlanAgent={selectsPlanAgent(selection.options)}
          onModelOptionsChange={(options) =>
            setPicked(createModelSelection(selection.instanceId, selection.model, options))
          }
        />
      ) : null}
      <Button size="sm" variant="outline" onClick={() => add({ model: selection })}>
        <PlusIcon />
        <T>Add model</T>
      </Button>
    </div>
  );
}

function LinkedModel({
  project,
  machineId,
  label,
  add,
}: {
  readonly project: EnvironmentProject;
  readonly machineId: EnvironmentId;
  readonly label: string;
  readonly add: (researcher: DiscoveryResearcher) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [text, setText] = useState("");
  const [target, setTarget] = useState<string | null>(null);
  const [modelKey, setModelKey] = useState<string | null>(null);
  const [effort, setEffort] = useState<string | null>(null);
  const search = useDebouncedValue(text.trim(), 300);
  const machine = useEnvironmentQuery(
    discoveryEnvironment.machine({
      environmentId: project.environmentId,
      input: {
        projectId: project.id,
        environmentId: machineId,
        ...(search ? { search } : {}),
      },
    }),
    m,
  );
  if (!machine.data) {
    return (
      <p className="text-sm text-muted-foreground" role="status">
        {machine.error ?? gt`Reading projects and models on ${{ machine: label }}…`}
      </p>
    );
  }
  const { projects, providers } = machine.data;
  const there =
    projects.find((one) => one.id === target) ??
    projects.find((one) => one.title === project.title) ??
    projects[0];
  const models = providers.flatMap((provider) =>
    provider.canRunChildTask
      ? provider.models.map((model) => ({
          key: `${provider.providerInstanceId}\n${model.id}`,
          provider,
          model,
          name: `${model.label ?? formatModelSlugName(model.id)} · ${provider.displayName ?? provider.providerInstanceId}`,
        }))
      : [],
  );
  const chosen =
    models.find((one) => one.key === modelKey) ??
    models.find((one) => one.model.favorite) ??
    models[0];
  const levels = chosen?.model.options?.find(isEffortOption);
  const choices = levels?.values.filter((value) => typeof value === "string") ?? [];
  const level = choices.find((value) => value === effort) ?? levels?.default;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={there?.id ?? null} onValueChange={(value) => setTarget(value)}>
          <SelectTrigger size="sm" className="w-auto max-w-full" aria-label={gt`Project there`}>
            <SelectValue>{there?.title ?? gt`No projects`}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {projects.map((one) => (
              <SelectItem key={one.id} value={one.id}>
                {one.title}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <Select value={chosen?.key ?? null} onValueChange={(value) => setModelKey(value)}>
          <SelectTrigger size="sm" className="w-auto max-w-full" aria-label={gt`Model`}>
            <SelectValue>{chosen?.name ?? gt`No matching model`}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {models.map((one) => (
              <SelectItem key={one.key} value={one.key}>
                {one.name}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        {choices.length ? (
          <Select value={String(level ?? "")} onValueChange={(value) => setEffort(value)}>
            <SelectTrigger size="sm" className="w-auto" aria-label={gt`Effort`}>
              <SelectValue>{level ? String(level) : gt`Default effort`}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {choices.map((value) => (
                <SelectItem key={value} value={value}>
                  {value}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        ) : null}
        <Button
          size="sm"
          variant="outline"
          disabled={!there || !chosen}
          onClick={() => {
            if (!there || !chosen) return;
            add({
              model: createModelSelection(
                chosen.provider.providerInstanceId,
                chosen.model.id,
                levels && level !== undefined ? [{ id: levels.id, value: level }] : undefined,
              ),
              machine: { environmentId: machineId, projectId: there.id, label },
            });
          }}
        >
          <PlusIcon />
          <T>Add model</T>
        </Button>
      </div>
      <Input
        size="sm"
        type="search"
        value={text}
        aria-label={gt`Search models on ${{ machine: label }}`}
        placeholder={gt`Search all models there`}
        onChange={(event) => setText(event.target.value)}
      />
    </div>
  );
}

const sameResearcher = (left: DiscoveryResearcher, right: DiscoveryResearcher) =>
  left.machine?.environmentId === right.machine?.environmentId &&
  left.machine?.projectId === right.machine?.projectId &&
  left.model.instanceId === right.model.instanceId &&
  left.model.model === right.model.model;

/** The goal, who does the research and how many sessions run at once. */
export function DiscoverySettings({
  project,
  board,
  actions,
  close,
  start,
}: {
  readonly project: EnvironmentProject;
  readonly board: DiscoveryBoard;
  readonly actions: DiscoveryActions;
  readonly close: () => void;
  readonly start: boolean;
}) {
  const gt = useGT();
  const linked = useLinkedEnvironments(project.environmentId);
  const models = useLocalModels(project);
  const { engine } = board;
  const [goal, setGoal] = useState(board.goal);
  const [atMost, setAtMost] = useState(engine.atMost ?? DISCOVERY_AT_MOST);
  const [wanted, setAtOnce] = useState(engine.atOnce);
  // Typing 30 passes through 3, so the lower number is not kept until it is saved.
  const atOnce = Math.min(wanted, atMost);
  const [scout, setScout] = useState(engine.scout ?? true);
  const [chosen, setChosen] = useState<ReadonlyArray<DiscoveryResearcher> | null>(null);
  const [machine, setMachine] = useState<string>(HERE);
  const researchers =
    chosen ??
    (start && engine.researchers.length === 0 && models.preferred
      ? [{ model: models.preferred }]
      : engine.researchers);
  const machineId = [...linked.keys()].find((id) => id === machine);
  const add = (researcher: DiscoveryResearcher) =>
    setChosen([...researchers.filter((one) => !sameResearcher(one, researcher)), researcher]);
  const save = async () => {
    const saved = await actions.setBoard({
      goal: goal.trim(),
      atOnce,
      atMost,
      scout,
      researchers,
      ...(start ? { on: true } : {}),
    });
    if (saved) close();
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>{start ? <T>Start research</T> : <T>Discovery settings</T>}</DialogTitle>
        <DialogDescription>
          <T>
            Sessions run for hours on your own subscriptions. Results are followed up, checked and
            written up without asking you.
          </T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="space-y-5">
          <div className="space-y-1.5">
            <Label htmlFor="discovery-goal">
              <T>What are you looking for, and what counts?</T>
            </Label>
            <Textarea
              id="discovery-goal"
              rows={5}
              maxLength={8000}
              value={goal}
              onChange={(event) => setGoal(event.target.value)}
            />
          </div>
          <section className="space-y-2">
            <h3 className="text-sm font-medium">
              <T>Models</T>
            </h3>
            <p className="text-xs text-muted-foreground">
              <T>
                In order of preference. Add at least two, so that a different model checks each
                result.
              </T>
            </p>
            {researchers.length ? (
              <ol className="divide-y divide-border/60 rounded-xl border bg-card text-sm">
                {researchers.map((researcher, index) => {
                  const name = researcherName(researcher);
                  return (
                    <li
                      key={`${researcher.machine?.environmentId ?? HERE}\n${researcher.machine?.projectId ?? HERE}\n${researcher.model.instanceId}\n${researcher.model.model}`}
                      className="flex items-center gap-2 px-4 py-2"
                    >
                      <span className="min-w-0 flex-1 wrap-anywhere">
                        {name}
                        <span className="block text-xs text-muted-foreground">
                          {researcher.machine
                            ? (researcher.machine.label ??
                              linked.get(researcher.machine.environmentId) ??
                              gt`Linked machine`)
                            : gt`This machine`}
                        </span>
                      </span>
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        disabled={index === 0}
                        aria-label={gt`Move ${{ name }} up`}
                        onClick={() =>
                          setChosen(
                            researchers
                              .with(index, researchers[index - 1]!)
                              .with(index - 1, researcher),
                          )
                        }
                      >
                        <ArrowUpIcon />
                      </Button>
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={gt`Remove ${{ name }}`}
                        onClick={() => setChosen(researchers.toSpliced(index, 1))}
                      >
                        <XIcon />
                      </Button>
                    </li>
                  );
                })}
              </ol>
            ) : null}
            {linked.size > 0 ? (
              <Select
                value={machineId ?? HERE}
                onValueChange={(value) => setMachine(value ?? HERE)}
              >
                <SelectTrigger size="sm" className="w-auto max-w-full" aria-label={gt`Machine`}>
                  <SelectValue>{machineId ? linked.get(machineId) : gt`This machine`}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value={HERE}>
                    <T>This machine</T>
                  </SelectItem>
                  {[...linked].map(([id, label]) => (
                    <SelectItem key={id} value={id}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            ) : null}
            {machineId ? (
              <LinkedModel
                key={machineId}
                project={project}
                machineId={machineId}
                label={linked.get(machineId) ?? machineId}
                add={add}
              />
            ) : (
              <LocalModel project={project} models={models} add={add} />
            )}
          </section>
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="discovery-at-once">
              <T>Researchers at once</T>
            </Label>
            <div className="w-32 shrink-0">
              <NumberField
                id="discovery-at-once"
                size="sm"
                min={1}
                max={atMost}
                value={atOnce}
                onValueChange={(value) => setAtOnce(value ?? 1)}
              >
                <NumberFieldGroup>
                  <NumberFieldDecrement />
                  <NumberFieldInput />
                  <NumberFieldIncrement />
                </NumberFieldGroup>
              </NumberField>
            </div>
          </div>
          <div className="flex items-start justify-between gap-4">
            <div>
              <Label htmlFor="discovery-at-most">
                <T>Maximum at once</T>
              </Label>
              <p className="text-xs text-muted-foreground">
                <T>The number above cannot go past this, here or on the board.</T>
              </p>
            </div>
            <div className="w-32 shrink-0">
              <NumberField
                id="discovery-at-most"
                size="sm"
                min={1}
                value={atMost}
                onValueChange={(value) => setAtMost(value ?? 1)}
              >
                <NumberFieldGroup>
                  <NumberFieldDecrement />
                  <NumberFieldInput />
                  <NumberFieldIncrement />
                </NumberFieldGroup>
              </NumberField>
            </div>
          </div>
          <div className="flex items-start justify-between gap-4">
            <div>
              <Label htmlFor="discovery-scout">
                <T>Look for new ideas</T>
              </Label>
              <p className="text-xs text-muted-foreground">
                <T>
                  When the queue runs short, a session searches for more questions. Needs a goal.
                </T>
              </p>
            </div>
            <Switch id="discovery-scout" checked={scout} onCheckedChange={setScout} />
          </div>
        </div>
      </DialogPanel>
      <DialogFooter>
        {start ? null : (
          <div className="sm:mr-auto">
            <Button
              size="sm"
              variant="ghost"
              disabled={actions.busy}
              onClick={() => {
                void actions.setBoard({ enabled: false }).then((off) => {
                  if (off) close();
                });
              }}
            >
              <T>Turn off Discovery here</T>
            </Button>
          </div>
        )}
        <Button size="sm" variant="outline" onClick={close}>
          <T>Cancel</T>
        </Button>
        <Button
          size="sm"
          disabled={actions.busy || ((start || engine.on) && researchers.length === 0)}
          onClick={() => void save()}
        >
          {start ? <T>Start research</T> : <T>Save</T>}
        </Button>
      </DialogFooter>
    </>
  );
}
