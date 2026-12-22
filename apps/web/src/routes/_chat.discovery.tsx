import { createFileRoute } from "@tanstack/react-router";

import { DiscoveryPage, type DiscoverySearch } from "../components/discovery/DiscoveryPage";

const param = (value: unknown) =>
  typeof value === "string" && value.trim() !== "" && value.length <= 200 ? value : undefined;

export const Route = createFileRoute("/_chat/discovery")({
  validateSearch: (raw: Record<string, unknown>): DiscoverySearch => ({
    env: param(raw.env),
    project: param(raw.project),
    idea: param(raw.idea),
    q: param(raw.q),
    view:
      raw.view === "threads"
        ? "history"
        : raw.view === "rules"
          ? "settings"
          : raw.view === "history" ||
              raw.view === "settings" ||
              raw.view === "start" ||
              raw.view === "add" ||
              raw.view === "machines"
            ? raw.view
            : undefined,
  }),
  component: DiscoveryPage,
});
