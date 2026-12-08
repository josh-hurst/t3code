import { NodeId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { subagentDetailPreview, subagentProgressLine } from "./subagentDisplay.js";

describe("subagentDetailPreview", () => {
  it("prefers progress for live work and results for settled work", () => {
    const details = { progress: "Reading files", result: "Found two\n  problems" };
    expect(subagentDetailPreview({ ...details, status: "running" })).toBe("Reading files");
    expect(subagentDetailPreview({ ...details, status: "completed" })).toBe("Found two problems");
    expect(
      subagentDetailPreview({ status: "failed", progress: "Last progress", result: " " }),
    ).toBe("Last progress");
    expect(subagentDetailPreview({ status: "pending" })).toBeNull();
  });

  it("cuts long previews without splitting a grapheme", () => {
    const preview = (prefix: string, grapheme: string) =>
      subagentDetailPreview({
        status: "running",
        progress: `${prefix}${grapheme}${"x".repeat(9)}`,
      });
    expect(preview("a".repeat(278), "🇺🇸")).toBe(`${"a".repeat(278)}…`);
    expect(preview("a".repeat(276), "👩‍💻")).toBe(`${"a".repeat(276)}…`);
    expect(preview("a".repeat(279), "e\u0301")).toBe(`${"a".repeat(279)}…`);
  });
});

describe("subagentProgressLine", () => {
  const sub1 = NodeId.make("sub-1");
  const sub2 = NodeId.make("sub-2");
  const progress = {
    agents: [
      { subagentId: sub1, line: "Rerunning auth.test.ts after fixing 2 tests" },
      { subagentId: sub2, line: "   " },
    ],
  };

  it.each([
    ["the subagent's line", progress, sub1, "Rerunning auth.test.ts after fixing 2 tests"],
    ["null for a subagent with no line", progress, NodeId.make("other"), null],
    ["null for a blank line", progress, sub2, null],
    ["null without progress", null, sub1, null],
  ])("returns %s", (_name, prog, id, expected) => {
    expect(subagentProgressLine(prog, id)).toBe(expected);
  });
});
