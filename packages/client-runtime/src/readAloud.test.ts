import { describe, expect, it } from "vite-plus/test";

import { createReadAloud, pickReadAloudVoice, speakableText, speechChunks } from "./readAloud.ts";

const voice = (name: string, voiceURI: string, lang = "en-US", isDefault = false) => ({
  name,
  voiceURI,
  lang,
  default: isDefault,
});

describe("pickReadAloudVoice", () => {
  it("prefers premium voices in the user's language and never picks novelty voices", () => {
    const voices = [
      voice("Albert", "com.apple.speech.synthesis.voice.Albert", "en-US", true),
      voice("Eddy (English (US))", "com.apple.eloquence.en-US.Eddy"),
      voice("Samantha", "com.apple.voice.compact.en-US.Samantha"),
      voice("Ava (Premium)", "com.apple.voice.premium.en-US.Ava"),
      voice("Anna (Premium)", "com.apple.voice.premium.de-DE.Anna", "de-DE"),
    ];
    expect(pickReadAloudVoice(voices, ["en-US"])?.name).toBe("Ava (Premium)");
    expect(pickReadAloudVoice(voices, ["de-DE", "en-US"])?.name).toBe("Anna (Premium)");
    expect(pickReadAloudVoice(voices.slice(0, 3), ["en-GB"])?.name).toBe("Samantha");
  });
});

describe("speakableText", () => {
  it("reads prose and skips markdown syntax, code blocks, and URLs", () => {
    const markdown = [
      "## Summary",
      "",
      "I fixed **the bug** in [`server.ts:42`](/abs/server.ts:42). See https://example.com/x.",
      "",
      "```ts",
      "const x = 1;",
      "```",
      "",
      "- First *item*",
      "1. snake_case_name stays",
      "",
      "| File | Change |",
      "| --- | --- |",
      "| a.ts | added |",
    ].join("\n");
    expect(speakableText(markdown)).toBe(
      [
        "Summary",
        "",
        "I fixed the bug in server.ts:42. See",
        "",
        "First item",
        "snake_case_name stays",
        "",
        "File, Change",
        "a.ts, added",
      ].join("\n"),
    );
  });
});

describe("speechChunks", () => {
  it("splits long paragraphs at sentence boundaries", () => {
    const sentence = "This sentence is about fifty characters long, ok. ";
    const chunks = speechChunks(`${sentence.repeat(10)}\n\nShort tail.`);
    expect(chunks.length).toBe(4);
    expect(chunks.every((chunk) => chunk.length <= 220)).toBe(true);
    expect(chunks.at(-1)).toBe("Short tail.");
  });
});

describe("createReadAloud", () => {
  const setup = () => {
    const spoken: string[][] = [];
    let end: (() => void) | null = null;
    const readAloud = createReadAloud({
      speak: (chunks, onEnd) => {
        spoken.push([...chunks]);
        end = onEnd;
      },
      stop: () => {
        end = null;
      },
    });
    return { readAloud, spoken, finish: () => end?.() };
  };

  it("speaks the summary, then replays it from cache without asking again", async () => {
    const { readAloud, spoken, finish } = setup();
    let calls = 0;
    const summarize = () => {
      calls += 1;
      return Promise.resolve("Fixed the **bug**.");
    };
    readAloud.toggle("m1", "A long reply.", summarize);
    expect(readAloud.state("m1")).toBe("preparing");
    await Promise.resolve();
    await Promise.resolve();
    expect(readAloud.state("m1")).toBe("speaking");
    expect(spoken).toEqual([["Fixed the bug."]]);
    finish();
    expect(readAloud.state("m1")).toBe("idle");

    readAloud.toggle("m1", "A long reply.", summarize);
    expect(spoken.at(-1)).toEqual(["Fixed the bug."]);
    expect(calls).toBe(1);
  });

  it("reads the reply itself when the summary fails, and nothing when stopped while preparing", async () => {
    const { readAloud, spoken } = setup();
    readAloud.toggle("m1", "Full reply.", () => Promise.reject(new Error("offline")));
    await Promise.resolve();
    await Promise.resolve();
    expect(spoken).toEqual([["Full reply."]]);

    let resolve: (summary: string) => void = () => {};
    readAloud.toggle("m2", "Other reply.", () => new Promise((done) => (resolve = done)));
    readAloud.toggle("m2", "Other reply.");
    expect(readAloud.state("m2")).toBe("idle");
    resolve("Late summary.");
    await Promise.resolve();
    await Promise.resolve();
    expect(spoken).toHaveLength(1);
  });
});
