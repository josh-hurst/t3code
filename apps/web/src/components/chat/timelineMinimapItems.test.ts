import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, MessageId, RunId, ThreadEntryId, ThreadId } from "@t3tools/contracts";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import {
  formatComposerContextReference,
  toComposerContextId,
} from "@t3tools/shared/composerContextReferences";

import { deriveTimelineMinimapItems, resolveTimelineMinimapPreview } from "./timelineMinimapItems";

describe("deriveTimelineMinimapItems topic marks", () => {
  const at = "2026-10-01T00:00:00Z";
  const userRow = (id: string, runId: string | null) => ({
    kind: "message" as const,
    id,
    createdAt: at,
    showAssistantMeta: false,
    showAssistantCopyButton: false,
    assistantCopyStreaming: false,
    message: {
      id: MessageId.make(id),
      role: "user" as const,
      text: id,
      runId: runId === null ? null : RunId.make(runId),
      streaming: false,
      createdAt: at,
      updatedAt: at,
    },
  });

  it("marks where each topic starts, and a return to one after another", () => {
    const lobby = { id: ThreadEntryId.make("e1"), title: "Lobby test" };
    const locker = { id: ThreadEntryId.make("e2"), title: "Locker" };
    const byRun = new Map([
      [RunId.make("a"), lobby],
      [RunId.make("b"), locker],
      [RunId.make("c"), lobby],
      [RunId.make("d"), lobby],
    ]);
    const items = deriveTimelineMinimapItems(
      [
        userRow("a", "a"),
        userRow("b", "b"),
        userRow("c", "c"),
        userRow("running", "e"),
        userRow("d", "d"),
      ],
      byRun,
    );
    expect(items.map((item) => [item.entryTitle, item.startsEntry])).toEqual([
      ["Lobby test", true],
      ["Locker", true],
      ["Lobby test", true],
      [undefined, undefined],
      ["Lobby test", false],
    ]);
  });
});

describe("resolveTimelineMinimapPreview", () => {
  it("previews a quote, a context chip and a file link in the user's message as their text", () => {
    const quote = serializeAssistantCitation({
      version: 1,
      environmentId: EnvironmentId.make("env-1"),
      threadId: ThreadId.make("thread-1"),
      messageId: MessageId.make("assistant-1"),
      text: "The cache misses on a cold start.",
      start: 0,
      end: 33,
      prefix: "",
      suffix: "",
    });
    const file = formatComposerContextReference({
      kind: "file",
      contextId: toComposerContextId("readme"),
      label: "README.md",
    });
    const preview = resolveTimelineMinimapPreview({
      id: "turn-1",
      rowIndex: 0,
      userText: `${quote}\nWhere do ${file} and [math.ts](src/math.ts) cover this?`,
      assistantText: null,
    });
    expect(preview?.userText).toBe(
      "The cache misses on a cold start. Where do README.md and math.ts cover this?",
    );
  });
  it("keeps single tildes as the user message bubble shows them", () => {
    const preview = resolveTimelineMinimapPreview({
      id: "turn-1",
      rowIndex: 0,
      userText: "Deploy takes 2~3 days, review 4~5 days",
      assistantText: null,
    });
    expect(preview?.userText).toBe("Deploy takes 2~3 days, review 4~5 days");
  });
});
