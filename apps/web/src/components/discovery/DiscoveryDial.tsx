import {
  DISCOVERY_AT_MOST,
  type DiscoveryAttention,
  type DiscoveryEngine,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { MinusIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ATTENTION_STEPS, attentionHelp, attentionLabel } from "./discoveryBoard.logic";
import type { DiscoveryActions } from "./useDiscoveryActions";

/** Shows a choice at once, until the board answers with what it is now. */
function useChoice<T>(value: T, change: (to: T) => Promise<boolean>) {
  const [known, setKnown] = useState(value);
  const [chosen, setChosen] = useState<{ readonly to: T } | null>(null);
  if (known !== value) {
    setKnown(value);
    setChosen(null);
  }
  return {
    shown: chosen ? chosen.to : value,
    choose: (to: T) => {
      setChosen({ to });
      void change(to).then((done) => {
        if (!done) setChosen(null);
      });
    },
  };
}

function Stepper({
  label,
  value,
  help,
  less,
  more,
  lessLabel,
  moreLabel,
  disabled,
  wide = false,
}: {
  readonly label: string;
  readonly value: string;
  readonly help?: string;
  /** Absent at that end of the scale. */
  readonly less: (() => void) | undefined;
  readonly more: (() => void) | undefined;
  readonly lessLabel: string;
  readonly moreLabel: string;
  readonly disabled: boolean;
  readonly wide?: boolean;
}) {
  const shown = (
    <span
      aria-live="polite"
      className={cn("text-center text-xs font-medium tabular-nums", wide ? "w-13" : "w-6")}
    >
      {value}
    </span>
  );
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex shrink-0 items-center rounded-lg bg-input/40 p-0.5"
    >
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={lessLabel}
        disabled={disabled || less === undefined}
        onClick={less}
      >
        <MinusIcon />
      </Button>
      {help ? (
        <Tooltip>
          <TooltipTrigger render={shown} />
          <TooltipPopup side="top">{help}</TooltipPopup>
        </Tooltip>
      ) : (
        shown
      )}
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={moreLabel}
        disabled={disabled || more === undefined}
        onClick={more}
      >
        <PlusIcon />
      </Button>
    </div>
  );
}

/** One step more or less of the research for an idea or a whole topic. */
export function AttentionDial({
  name,
  value,
  canOperate,
  change,
}: {
  /** What it turns up or down. */
  readonly name: string;
  readonly value: DiscoveryAttention;
  readonly canOperate: boolean;
  readonly change: (to: DiscoveryAttention) => Promise<boolean>;
}) {
  const gt = useGT();
  const m = useMessages();
  const { shown, choose } = useChoice(value, change);
  const step = ATTENTION_STEPS.indexOf(shown);
  const to = (next: DiscoveryAttention | undefined) =>
    next === undefined ? undefined : () => choose(next);
  return (
    <Stepper
      wide
      label={gt`Effort on ${{ name }}`}
      value={m(attentionLabel[shown])}
      help={m(attentionHelp[shown])}
      less={to(ATTENTION_STEPS[step - 1])}
      more={to(ATTENTION_STEPS[step + 1])}
      lessLabel={gt`Less effort on ${{ name }}`}
      moreLabel={gt`More effort on ${{ name }}`}
      disabled={!canOperate}
    />
  );
}

/** How many sessions of the whole board run side by side. */
export function AtOnceDial({
  engine,
  actions,
}: {
  readonly engine: DiscoveryEngine;
  readonly actions: DiscoveryActions;
}) {
  const gt = useGT();
  const { shown, choose } = useChoice(engine.atOnce, actions.tune.atOnce);
  const { atMost = DISCOVERY_AT_MOST } = engine;
  const to = (next: number) => (next < 1 || next > atMost ? undefined : () => choose(next));
  return (
    <Stepper
      label={gt`Researchers at once`}
      value={String(shown)}
      {...(shown < atMost
        ? {}
        : { help: gt`This is your maximum. You can change it in Settings.` })}
      less={to(shown - 1)}
      more={to(shown + 1)}
      lessLabel={gt`One researcher fewer at once`}
      moreLabel={gt`One researcher more at once`}
      disabled={!actions.canOperate}
    />
  );
}
