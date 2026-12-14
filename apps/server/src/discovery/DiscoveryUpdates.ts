import type { DiscoveryEvidenceOutcome, DiscoveryIdea, DiscoveryUpdate } from "@t3tools/contracts";

type RecordState = Pick<
  DiscoveryIdea,
  "goalId" | "path" | "steps" | "headline" | "detail" | "status" | "ending"
> & { readonly barMet?: boolean };
type Change = Pick<DiscoveryUpdate, "kind" | "before" | "after" | "note" | "how">;

function stageChange(before: RecordState, after: RecordState): Change | undefined {
  if (
    before.goalId !== after.goalId ||
    before.path !== after.path ||
    before.steps.length !== after.steps.length ||
    !before.steps.every((step, index) => step.name === after.steps[index]?.name)
  )
    return undefined;
  const was = before.steps.find((step) => step.state !== "done");
  const now = after.steps.find((step) => step.state !== "done");
  if (now?.name === was?.name) return undefined;
  if (now && before.steps.some((step) => step.name === now.name && step.state === "done")) {
    return { kind: "setback", ...(was && { before: was.name }), after: now.name };
  }
  if (was && after.steps.some((step) => step.name === was.name && step.state === "done")) {
    return { kind: "step", before: was.name, ...(now && { after: now.name }) };
  }
  return undefined;
}

/** Compare accepted writes, never timestamps, the wording of a headline, or a rewritten plan. */
export function discoveryChange(
  before: RecordState | undefined,
  after: RecordState,
  report?: {
    readonly attempt?:
      | {
          readonly way: string;
          readonly note?: string | undefined;
          readonly closes?: string | undefined;
        }
      | undefined;
    readonly status?: DiscoveryIdea["status"] | undefined;
    readonly evidence?: string | undefined;
    readonly evidenceOutcome?: DiscoveryEvidenceOutcome | undefined;
    readonly validityChanged?: boolean | undefined;
    readonly finding?: string | undefined;
    readonly breakthrough?: boolean | undefined;
    readonly independentCheck?: boolean | undefined;
  },
): Change | undefined {
  const wasWin = before?.ending ? before.ending.how === "won" : before?.status === "win";
  const isWin = after.ending ? after.ending.how === "won" : after.status === "win";
  const headline = after.headline !== before?.headline ? after.headline : undefined;
  const attempt = report?.attempt;
  const detail = after.detail !== before?.detail ? after.detail : undefined;
  const finding = attempt || report?.independentCheck ? report?.finding : undefined;
  const evidence = finding ?? detail ?? attempt?.note?.trim();
  const result = headline ?? evidence ?? attempt?.way;
  const note = evidence && evidence !== result ? { note: evidence } : {};
  if (isWin && !wasWin) {
    const win = after.ending?.reason ?? after.headline ?? result;
    return {
      kind: "win",
      ...(win && { after: win }),
      ...(evidence && evidence !== win && { note: evidence }),
    };
  }
  // A failed follow-up is new evidence even when the narrower claim has
  // already won. Keep the original verdict and surface the contrary result.
  if (report?.evidence && (!after.ending || isWin)) {
    const outcome = report.evidenceOutcome;
    const kind =
      outcome === "withdrawn" ||
      outcome === "failed_check" ||
      (!isWin && after.status !== "blocked" && outcome === "target")
        ? outcome
        : "evidence";
    return { kind, after: report.evidence, ...(after.ending && { how: after.ending.how }) };
  }
  if (after.ending) {
    return !isWin && after.ending.how !== before?.ending?.how
      ? { kind: "ended", after: after.ending.reason, how: after.ending.how }
      : undefined;
  }
  if (before?.ending) return { kind: "reopened", ...(headline && { after: headline }) };
  const stage = before === undefined ? undefined : stageChange(before, after);
  if (after.status === "blocked" && before?.status !== "blocked") {
    return { kind: "blocked", ...(result && { after: result }), ...note };
  }
  if (wasWin && !isWin) {
    return { kind: "setback", ...(result && { after: result }), ...note };
  }
  if (stage?.kind === "setback") return { ...stage, ...(result && { note: result }) };
  if (before?.barMet && !after.barMet) {
    return { kind: "setback", ...(result && { after: result }), ...note };
  }
  if (after.status !== "blocked" && !isWin && !attempt?.closes) {
    if (after.barMet && !before?.barMet) {
      const target = result ?? after.headline ?? after.steps.at(-1)?.name;
      return { kind: "target", ...(target && { after: target }), ...note };
    }
    if (finding && report?.breakthrough) {
      return {
        kind: "breakthrough",
        after: finding,
        ...(headline && headline !== finding && { note: headline }),
      };
    }
    // Only the agent knows the direction of an unstructured measure. A claim without a new
    // attempt and both readings cannot become a gain, even when the status says "closer".
    if (
      report?.status === "closer" &&
      attempt &&
      before?.headline &&
      before.status !== "blocked" &&
      headline &&
      before.goalId === after.goalId &&
      before.path === after.path &&
      before.steps.find((step) => step.state !== "done")?.name ===
        after.steps.find((step) => step.state !== "done")?.name
    ) {
      return { kind: "gain", before: before.headline, after: headline, ...note };
    }
    if (finding)
      return {
        kind: "finding",
        after: finding,
        ...(headline && headline !== finding && { note: headline }),
      };
    if (stage) return { ...stage, ...(result && { note: result }) };
  }
  if (before?.status === "blocked" && after.status !== "blocked") {
    return { kind: "unblocked", ...(result && { after: result }), ...note };
  }
  if (before === undefined) return { kind: "opened", ...(result && { after: result }), ...note };
  if (report?.independentCheck) return { kind: "check", ...(result && { after: result }), ...note };
  if (attempt) return { kind: "attempt", ...(result && { after: result }), ...note };
  return undefined;
}
