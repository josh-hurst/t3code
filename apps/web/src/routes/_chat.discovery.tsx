import { createFileRoute } from "@tanstack/react-router";

import { DiscoveryPage, type DiscoverySearch } from "../components/discovery/DiscoveryPage";

const param = (value: unknown) =>
  typeof value === "string" && value.trim() !== "" && value.length <= 200 ? value : undefined;

export const Route = createFileRoute("/_chat/discovery")({
  validateSearch: (raw: Record<string, unknown>): DiscoverySearch => ({
    // Always set so a number or blank in the URL cannot fall through from the unvalidated search.
    env: param(raw.env),
    project: param(raw.project),
    idea: param(raw.idea),
    q: param(raw.q),
    filter: param(raw.filter),
    view:
      raw.view === "threads" ||
      raw.view === "missions" ||
      raw.view === "shelf" ||
      raw.view === "rules" ||
      raw.view === "inbox" ||
      raw.view === "ideas"
        ? raw.view
        : undefined,
  }),
  component: DiscoveryPage,
});
