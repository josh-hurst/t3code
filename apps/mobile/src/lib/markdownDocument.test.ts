import { unified } from "unified";
import { describe, expect, it, vi } from "vite-plus/test";

import { ENRICHED_INLINE_FILE_LINK_REGEX } from "./enrichedLinkPresentation";
import {
  markdownForNativeParsing,
  markdownForNativeRendering,
  markdownWithBionicReading,
  markdownWithInlineFileLinks,
  parseMarkdownDocument,
  withoutBionicMarkers,
  type MarkdownNode,
} from "./markdownDocument";
const render = (markdown: string) =>
  markdownForNativeRendering(markdown, ENRICHED_INLINE_FILE_LINK_REGEX);

describe("bare URLs", () => {
  it.each([
    [
      "参考链接：https://github.com/pingdotgg/t3code",
      "参考链接：<https://github.com/pingdotgg/t3code>",
    ],
    [
      "详见 https://github.com/pingdotgg/t3code，这里有说明",
      "详见 <https://github.com/pingdotgg/t3code>，这里有说明",
    ],
    [
      "Preview: https://demo--app.example.xyz/path.",
      "Preview: <https://demo--app.example.xyz/path>.",
    ],
    [
      "| Link | Status |\n| --- | --- |\n| https://demo--app.example.xyz|live|",
      "| Link | Status |\n| --- | --- |\n| <https://demo--app.example.xyz>|live|",
    ],
    ["Siehe https://de.example.org/wiki/Straße.", "Siehe <https://de.example.org/wiki/Straße>."],
    [
      "Log in at https://example.xyz/login?next=/repos/3 now",
      "Log in at <https://example.xyz/login?next=/repos/3> now",
    ],
    ["See **https://example.xyz/glob/*.ts**", "See **<https://example.xyz/glob/*.ts>**"],
    ["See https://example.xyz/price/$5 now", "See <https://example.xyz/price/$5> now"],
    ["参考链接：https://example.xyz/price/$5 。", "参考链接：<https://example.xyz/price/$5> 。"],
    [
      "Costs $5 to $10, see https://example.xyz/price/$5 now",
      "Costs $5 to $10, see <https://example.xyz/price/$5> now",
    ],
    [
      'Use URL="https://demo--app.example.xyz/path"',
      'Use URL="<https://demo--app.example.xyz/path>"',
    ],
  ])("are wrapped for the native renderer: %s", (markdown, expected) => {
    expect(render(markdown)).toBe(expected);
  });

  it.each([
    "参考：<https://example.com>",
    "[demo](https://demo--app.example.xyz) and `https://demo--app.example.xyz`",
    '<img src="https://example.xyz/a.png?a=',
    "Between $a$ and https://example.xyz/$b$",
  ])("are left alone in links, code, HTML attributes and math: %s", (markdown) => {
    expect(render(markdown)).toBe(markdown);
  });
});

it.each([
  ["finished paragraphs", "", (n: number) => `See https://a.dev/${n}\n\n`, 2],
  // A preprocessing pass already parses the growing paragraph; reuse its tree.
  [
    "one growing paragraph",
    "See <https://example.com> and https://a.dev",
    () => " for details",
    10,
  ],
])("parses each streamed snapshot at most once: %s", (_, head, chunk, budget) => {
  const reply = [head, ...Array.from({ length: 12 }, (_, n) => chunk(n))];
  using parse = vi.spyOn(Object.getPrototypeOf(unified()) as ReturnType<typeof unified>, "parse");
  for (let end = 1; end <= reply.length; end++) {
    const text = reply.slice(0, end).join("");
    render(text);
    markdownWithInlineFileLinks(markdownForNativeParsing(text), ENRICHED_INLINE_FILE_LINK_REGEX);
  }
  const parsed = parse.mock.calls.reduce((sum, [file]) => sum + String(file).length, 0);
  expect(parsed, "characters reparsed while streaming").toBeLessThan(
    reply.join("").length * budget,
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

describe("ruby annotations", () => {
  it("keep readings apart from their base text when the markup has no rp", () => {
    expect(render("お<ruby>茶<rt>ちゃ</rt></ruby>を<ruby>飲<rt>の</rt></ruby>みます")).toBe(
      "お茶 (ちゃ) を飲 (の) みます",
    );
  });
});

describe("ruby annotations inside emphasis", () => {
  it.each([
    ["**<ruby>茶<rt>ちゃ</rt></ruby>**を", "**茶 (ちゃ)​**を"],
    ["~~<ruby>茶<rt>ちゃ</rt></ruby>~~", "~~茶 (ちゃ)​~~"],
  ])("keep the closing delimiter able to close: %s", (markdown, expected) => {
    expect(render(markdown)).toBe(expected);
  });
});
