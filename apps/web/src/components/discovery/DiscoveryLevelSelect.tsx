import { DiscoveryLevel } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import * as Schema from "effect/Schema";

import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { LEVELS } from "./discoveryBoard.logic";

const isLevel = Schema.is(DiscoveryLevel);

/** How much an idea matters if it works out, which decides what counts as good progress on it. */
export function DiscoveryLevelSelect({
  id,
  level,
  disabled = false,
  change,
}: {
  readonly id?: string;
  readonly level: number | undefined;
  readonly disabled?: boolean;
  readonly change: (level: number) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const name = level === undefined ? undefined : LEVELS[level - 1];
  return (
    <Select
      value={level ?? null}
      disabled={disabled}
      onValueChange={(value) => {
        if (isLevel(value)) change(value);
      }}
    >
      <SelectTrigger
        id={id}
        size="sm"
        className="w-auto max-w-full"
        aria-label={gt`How much it matters`}
      >
        <SelectValue>{name ? m(name) : gt`The researchers decide`}</SelectValue>
      </SelectTrigger>
      <SelectPopup>
        {LEVELS.map((label, index) => (
          <SelectItem key={label} value={index + 1}>
            {m(label)}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}
