import type { DiscoverySize } from "@t3tools/contracts";

import type { IdeaRow } from "./DiscoveryStore.ts";

const ID_MAX = 48;

const slugOf = (title: string) =>
  title
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, ID_MAX)
    .replace(/-+$/, "") || "idea";

const same = (left: string, right: string) =>
  left.trim().toLowerCase() === right.trim().toLowerCase();

/** An area already on the board under another spelling, so the page groups them together. */
const knownArea = (ideas: ReadonlyArray<IdeaRow>, area: string) =>
  ideas.find((idea) => same(idea.area, area))?.area ?? area.trim();

export interface NewIdeaInput {
  readonly id?: string | undefined;
  readonly title: string;
  readonly area?: string | undefined;
  readonly question?: string | undefined;
  readonly why?: string | undefined;
  readonly size?: DiscoverySize | undefined;
  readonly byOwner?: boolean;
}

/** A new idea in the queue, or nothing when the board has one with that title. */
export function newIdea(
  ideas: ReadonlyArray<IdeaRow>,
  input: NewIdeaInput,
  now: string,
): IdeaRow | undefined {
  const title = input.title.trim();
  if (ideas.some((idea) => same(idea.title, title))) return undefined;
  const taken = new Set(ideas.map((idea) => idea.id));
  const base = input.id ?? slugOf(title);
  let id = base;
  for (let n = 2; taken.has(id); n += 1) id = `${base.slice(0, ID_MAX - 3)}-${n}`;
  return {
    id,
    title,
    area: knownArea(ideas, input.area?.trim() || "Other"),
    question: input.question?.trim() || title,
    ...(input.why === undefined ? {} : { why: input.why }),
    ...(input.size === undefined ? {} : { size: input.size }),
    ...(input.byOwner === true ? { byOwner: true } : {}),
    notes: [],
    createdAt: now,
    state: "next",
    stateAt: now,
    next: "start",
    sessions: 0,
    minutes: 0,
    models: 0,
  };
}
