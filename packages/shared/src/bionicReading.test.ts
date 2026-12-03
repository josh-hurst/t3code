import { describe, expect, it } from "vite-plus/test";

import { bionicFixations } from "./bionicReading.ts";

// `[Rea]ding` marks a fixation.
const marked = (text: string) => {
  let result = "";
  let offset = 0;
  for (const { start, end } of bionicFixations(text)) {
    result += `${text.slice(offset, start)}[${text.slice(start, end)}]`;
    offset = end;
  }
  return result + text.slice(offset);
};

describe("bionicFixations", () => {
  it("bolds the start of words", () => {
    expect(marked("The quick, “brown” fox's well-known jump.")).toBe(
      "[Th]e [qui]ck, “[bro]wn” [fox]'s [well]-known [ju]mp.",
    );
  });

  it("bolds whole numbers", () => {
    expect(
      marked("About 95% of 940 players, 1,234 hits at 16:46, 5–10 online, -3 and $34.58 in 120ms."),
    ).toBe(
      "[Abo]ut [95%] [o]f [940] [play]ers, [1,234] [hi]ts [a]t [16:46], [5–10] [onli]ne, [-3] [an]d [$34.58] [i]n [120]ms.",
    );
  });

  it("leaves paths, mentions and mixed tokens whole", () => {
    expect(marked("src/app.ts $skill model:codex/gpt v1.2 abc123 95%ile 你好")).toBe(
      "src/app.ts $skill model:codex/gpt v1.2 abc123 95%ile 你好",
    );
  });
});
