import type { Element, ElementContent, Root, Text } from "hast";
import { bionicFixations } from "@t3tools/shared/bionicReading";

// Headings and emphasis are bold already; code, links and math keep their exact text.
const SKIPPED_TAGS = new Set([
  "a",
  "b",
  "code",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "kbd",
  "math",
  "pre",
  "samp",
  "strong",
  "svg",
]);

function fixation(value: string): Element {
  return {
    type: "element",
    tagName: "span",
    properties: { className: ["font-semibold"], dataBionic: "" },
    children: [{ type: "text", value }],
  };
}

function splitText({ value }: Text): ElementContent[] | null {
  const fixations = bionicFixations(value);
  if (fixations.length === 0) return null;
  const parts: ElementContent[] = [];
  let offset = 0;
  for (const { start, end } of fixations) {
    if (start > offset) parts.push({ type: "text", value: value.slice(offset, start) });
    parts.push(fixation(value.slice(start, end)));
    offset = end;
  }
  if (offset < value.length) parts.push({ type: "text", value: value.slice(offset) });
  return parts;
}

/** Bionic reading: bolds the start of each prose word so the eye can skim between them. */
export function addBionicFixations(node: Root | Element): void {
  const children: ElementContent[] = [];
  let changed = false;
  for (const child of node.children) {
    if (child.type === "text") {
      const parts = splitText(child);
      if (parts) {
        children.push(...parts);
        changed = true;
        continue;
      }
    } else if (child.type === "element" && !SKIPPED_TAGS.has(child.tagName)) {
      addBionicFixations(child);
    }
    children.push(child as ElementContent);
  }
  if (changed) node.children = children;
}
