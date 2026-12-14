import type { ThreadId } from "@t3tools/contracts";
import type { DiscoveryAgentView } from "./DiscoveryBoard.ts";

type Selection = {
  readonly since?: string;
  readonly detail?: "guide" | "full";
  readonly ideaId?: string;
};

type Snapshot = { readonly cursor: string; readonly rows: ReadonlyMap<string, string> };

// Keep only the last compact result for each reader. A missed, evicted or foreign
// cursor returns a fresh snapshot. No cursor can recover data outside today's scope.
export function makeDiscoveryFeed() {
  const snapshots = new Map<string, Snapshot>();
  return (view: DiscoveryAgentView, reader: ThreadId, query: Selection, cursor: string) => {
    const { board, role, yourGoalId } = view;
    const scope = JSON.stringify([board.projectId, reader, role, yourGoalId]);
    const compact = !query.ideaId && query.detail !== "full";
    const recent = snapshots.get(scope);
    const previous = compact && recent && recent.cursor === query.since ? recent.rows : undefined;
    const rows = new Map<string, string>();
    const changed = (collection: string, id: string | number, row: unknown) => {
      if (!compact) return true;
      const key = collection + "/" + id;
      const value = JSON.stringify(row);
      rows.set(key, value);
      return previous?.get(key) !== value;
    };
    const matching = (item: { readonly ideaId?: string }) =>
      !query.ideaId || item.ideaId === query.ideaId;
    const goals = board.goals
      .map(({ drive, paths, ...goal }) => ({
        ...goal,
        ...(!compact && drive && { drive }),
        ...(!compact && paths && { paths }),
        yours: goal.id === yourGoalId,
      }))
      .filter((goal) => changed("goals", goal.id, goal));
    const ideas = board.ideas
      .filter((idea) => !query.ideaId || query.ideaId === idea.id)
      .map((idea) =>
        compact
          ? {
              id: idea.id,
              name: idea.name,
              status: idea.status,
              ...(idea.withdrawn && { withdrawn: idea.withdrawn }),
              updatedAt: idea.updatedAt,
              ...(idea.goalId && { goalId: idea.goalId }),
              ...(idea.headline && { headline: idea.headline }),
              ...(idea.status === "blocked" && idea.detail && { detail: idea.detail }),
              ...(idea.effort.checkedByOther && { checkedByOther: true }),
            }
          : idea,
      )
      .filter((idea) => changed("ideas", idea.id, idea));
    const ended = view.ended
      .filter((item) => !query.ideaId || item.id === query.ideaId)
      .slice(0, compact ? 6 : undefined)
      .filter((item) => changed("ended", item.id, item));
    const decisions = board.decisions
      .filter(matching)
      .filter((item) => changed("decisions", item.id, item))
      .map((item) =>
        compact
          ? {
              id: item.id,
              question: item.question,
              askedAt: item.askedAt,
              ...(item.ideaId && { ideaId: item.ideaId }),
              ...(item.heldStop && { heldStop: true }),
              ...(item.laterChoice && { hasLaterChoice: true }),
            }
          : item,
      );
    const answers = view.answers
      .filter(matching)
      .filter((item) => changed("answers", item.id, item));
    const errands = board.errands.filter(
      (item) => !item.done && matching(item) && changed("errands", item.id, item),
    );
    const compute =
      role === "lead" && compact
        ? []
        : board.compute.filter(
            (item) =>
              item.stoppedAt === undefined && matching(item) && changed("compute", item.id, item),
          );
    const updates = (board.updates ?? [])
      .filter(
        (item) =>
          matching(item) &&
          !item.superseded &&
          (!compact || !["attempt", "opened"].includes(item.kind)),
      )
      .slice(0, compact ? 12 : undefined)
      .filter((item) => changed("updates", item.sequence, item));
    const notes = changed("board", "notes", view.notes) ? view.notes : [];
    if (compact) {
      snapshots.delete(scope);
      if (snapshots.size >= 64) {
        const oldest = snapshots.keys().next().value;
        if (oldest !== undefined) snapshots.delete(oldest);
      }
      snapshots.set(scope, { cursor, rows });
    }
    return {
      role,
      ...(compact && { cursor }),
      delta: !!previous,
      removed: previous ? Array.from(previous.keys()).filter((key) => !rows.has(key)) : [],
      notes,
      goals,
      ideas,
      ended,
      decisions,
      answers,
      errands,
      compute,
      updates,
    };
  };
}
