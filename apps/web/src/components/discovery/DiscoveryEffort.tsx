import { DISCOVERY_MAX_LEVEL, type DiscoveryIdea } from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { part, plural, useGT, useMessages } from "gt-react";

/** What an idea could be worth and what has gone into it, both kept by the server. */
export function DiscoveryEffort({ idea }: { readonly idea: DiscoveryIdea }) {
  const gt = useGT();
  const m = useMessages();
  const { size, sessions, minutes, models, checks } = idea;
  return [
    size ? gt`Impact ${{ level: size.level }} of ${{ max: DISCOVERY_MAX_LEVEL }}` : null,
    sessions
      ? gt`${plural(
          { count: sessions },
          {
            one: part`${{ count: sessions }} session`,
            other: part`${{ count: sessions }} sessions`,
          },
        )}`
      : idea.ending
        ? gt`No recorded work`
        : gt`Not started`,
    minutes ? gt`${{ time: formatDuration(minutes * 60_000, m) }} of work` : null,
    models > 1 ? gt`${{ count: models }} models` : null,
    checks && checks.needed > 0 && !idea.ending
      ? gt`${{ passed: checks.passed }} of ${{ needed: checks.needed }} checks passed`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
