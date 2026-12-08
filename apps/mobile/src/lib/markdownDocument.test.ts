import { describe, expect, it } from "vite-plus/test";

import { ENRICHED_INLINE_FILE_LINK_REGEX } from "./enrichedLinkPresentation";
import {
  markdownForNativeRendering,
  markdownWithBionicReading,
  parseMarkdownDocument,
  withoutBionicMarkers,
  type MarkdownNode,
} from "./markdownDocument";

const render = (markdown: string) =>
  markdownForNativeRendering(markdown, ENRICHED_INLINE_FILE_LINK_REGEX);

describe("bare URLs next to CJK text", () => {
  it.each([
    [
      "参考链接：https://github.com/pingdotgg/t3code",
      "参考链接：<https://github.com/pingdotgg/t3code>",
    ],
    [
      "详见 https://github.com/pingdotgg/t3code，这里有说明",
      "详见 <https://github.com/pingdotgg/t3code>，这里有说明",
    ],
  ])("are wrapped for the native renderer: %s", (markdown, expected) => {
    expect(render(markdown)).toBe(expected);
  });

  it.each(["Control: see https://github.com/pingdotgg/t3code here", "参考：<https://example.com>"])(
    "are left alone when md4c already decides them: %s",
    (markdown) => {
      expect(render(markdown)).toBe(markdown);
    },
  );
});

describe("bionic reading", () => {
  const plainText = (node: MarkdownNode): string =>
    node.type === "text" || node.type === "inlineCode"
      ? node.value
      : "children" in node
        ? node.children.map(plainText).join("")
        : "";
  const strongCount = (node: MarkdownNode): number =>
    (node.type === "strong" ? 1 : 0) +
    ("children" in node ? node.children.reduce((sum, child) => sum + strongCount(child), 0) : 0);

  it("bolds word starts that parse as bold and keep the text", () => {
    const markdown = "The quick, “brown” fox's well-known jump.";
    const bionic = markdownWithBionicReading(markdown);
    expect(bionic).toBe("**Th**e **qui**ck, “**bro**wn” **fox**'s **well**-known **ju**mp.");
    const tree = parseMarkdownDocument(bionic);
    expect(strongCount(tree)).toBe(6);
    expect(plainText(tree)).toBe(markdown);
  });

  it("bolds whole numbers that parse as bold", () => {
    const markdown = "About 95% of 940 (16:46), 5–10 online, -3 in 120ms.";
    const bionic = markdownWithBionicReading(markdown);
    const tree = parseMarkdownDocument(bionic);
    expect(strongCount(tree)).toBe(bionic.split("**").length / 2 - 0.5);
    expect(plainText(tree)).toBe(markdown);
    expect(bionic).toContain("**95%** ");
    expect(bionic).toContain("(**16:46**)");
    expect(bionic).toContain("**-3** ");
  });

  it("leaves code, links, headings, emphasis, math and non-words alone", () => {
    expect(
      markdownWithBionicReading(
        "# Heading\n\nRun `npm test` on src/app.ts, see [docs](https://x.y), **bold** and *it*.\n\nCosts $5 today.",
      ),
    ).toBe(
      "# Heading\n\n**Ru**n `npm test` **o**n src/app.ts, **se**e [docs](https://x.y), **bold** **an**d *it*.\n\nCosts $5 today.",
    );
  });

  it("keeps lists, quotes and wrapped lines intact", () => {
    const markdown = "- First item\n  wraps here\n\n> Quoted line\n> continues";
    const tree = parseMarkdownDocument(markdownWithBionicReading(markdown));
    expect(plainText(tree)).toBe(plainText(parseMarkdownDocument(markdown)));
    expect(tree.children.map((child) => child.type)).toEqual(["list", "blockquote"]);
  });

  it("skips a word whose wrapper would touch another `*`", () => {
    expect(markdownWithBionicReading("*it*word")).toBe("*it*word");
  });

  it("strips its markers from copied Markdown and keeps real bold", () => {
    const markdown = "I think a **bold claim** reads well.";
    expect(withoutBionicMarkers(markdownWithBionicReading(markdown))).toBe(markdown);
  });
});
