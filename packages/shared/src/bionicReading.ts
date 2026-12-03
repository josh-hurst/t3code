// Only scripts that space their words; a CJK run is a whole clause, not a word.
const LETTER = String.raw`[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]\p{M}*`;
const OPENING = String.raw`[("'“‘[]*`;
const CLOSING = String.raw`[.,;:!?…)"'”’\]]*`;
// A prose word with the punctuation around it. Paths, URLs, `$skill` and `model:` mentions
// fail it and stay whole, so chip and link matching still see them.
const PROSE_WORD = new RegExp(
  String.raw`^(${OPENING})((?:${LETTER})+(?:['’-](?:${LETTER})+)*)(${CLOSING})$`,
  "u",
);
// A number, range, time or version, with an optional sign, currency, percent or unit.
const DIGITS = String.raw`\d+(?:[.,:]\d+)*`;
const NUMBER = new RegExp(
  String.raw`^(${OPENING})([$€£¥+\-−]?${DIGITS}(?:[–-]${DIGITS})*%?)(\p{L}*)(${CLOSING})$`,
  "u",
);
const MARK = /\p{M}/u;

// Bionic Reading's own word starts by word length: th·e, meth·od, read·ing, fixat·ion.
const FIXATION_BY_LENGTH = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5];

function fixationLength(word: string): number {
  const chars = Array.from(word);
  let length = FIXATION_BY_LENGTH[chars.length] ?? Math.round(chars.length * 0.45);
  while (length < chars.length && MARK.test(chars[length]!)) length++;
  // Ending on a hyphen or apostrophe would leave a Markdown `**` unable to close.
  while (length > 1 && /['’-]/.test(chars[length - 1]!)) length--;
  return chars.slice(0, length).join("").length;
}

export interface BionicFixation {
  readonly start: number;
  readonly end: number;
}

/**
 * Bionic reading: the start of each prose word in `text`, and each number whole, as UTF-16
 * ranges in order.
 */
export function bionicFixations(text: string): BionicFixation[] {
  const fixations: BionicFixation[] = [];
  for (const token of text.matchAll(/\S+/g)) {
    const number = NUMBER.exec(token[0]);
    // `95%ile` would need a `**` to close between `%` and a letter, which Markdown refuses.
    if (number && !(number[2]!.endsWith("%") && number[3])) {
      const start = token.index + number[1]!.length;
      fixations.push({ start, end: start + number[2]!.length });
      continue;
    }
    const word = PROSE_WORD.exec(token[0]);
    if (!word) continue;
    const start = token.index + word[1]!.length;
    fixations.push({ start, end: start + fixationLength(word[2]!) });
  }
  return fixations;
}
