import { describe, expect, it } from "vite-plus/test";
import { type CollisionDetection } from "@dnd-kit/core";
import type { SortingStrategy } from "@dnd-kit/sortable";
import {
  createSidebarCollisionDetection,
  createSidebarFolderCollisionDetection,
  createSidebarFolderSortingStrategy,
  createSidebarSortingStrategy,
  restrictBelowSidebarLabel,
  restrictCarriedRowsToScrollContent,
} from "./Sidebar.drag";
import {
  resolveSidebarDropTarget,
  sidebarListItemId,
  sidebarMarkerId,
  type SidebarListItem,
  type SidebarListMarker,
  type SidebarSection,
} from "./Sidebar.logic";

const thread = (key: string, section: SidebarSection): SidebarListItem => ({
  kind: "thread",
  key,
  section,
});
const marker = (marker: SidebarListMarker): SidebarListItem => ({ kind: "marker", marker });
const pinnedHeader = marker("pinned-header");
const divider = marker("pinned-divider");
const settledHeader = marker("settled-header");
const stationary = { x: 0, y: 0, scaleX: 1, scaleY: 1 };

function layout(
  items: readonly SidebarListItem[],
  active: string,
  over: string,
  scale = 1,
  cardHeight = 82,
  // Measured heights by thread key, for rows that differ from their section's default.
  heights: Readonly<Record<string, number>> = {},
) {
  let top = 100;
  const rects = items.map((item) => {
    const boundary =
      item.kind === "marker" &&
      (item.marker === "pinned-header" || item.marker === "pinned-divider");
    const height =
      item.kind === "group" || (item.kind === "thread" && item.group !== undefined)
        ? 36 * scale
        : item.kind === "thread"
          ? (heights[item.key] ??
              (item.section === "pinned" || item.section === "active" ? cardHeight : 36)) * scale
          : boundary
            ? 24 * scale
            : (item.marker.endsWith("placeholder") ? 0 : 32) * scale;
    const rect = { top, height, bottom: top + height, left: 0, right: 260, width: 260 };
    top += height + (boundary || height === 0 ? 0 : 1);
    return rect;
  });
  const activeIndex = items.findIndex((item) => sidebarListItemId(item) === active);
  return {
    activeIndex,
    overIndex: items.findIndex((item) => sidebarListItemId(item) === over),
    activeNodeRect: rects[activeIndex]!,
    rects,
    index: 0,
  } satisfies Parameters<SortingStrategy>[0];
}

function preview(
  input: Parameters<typeof createSidebarSortingStrategy>[0],
  active: string,
  over: string,
  scale = 1,
  heights: Readonly<Record<string, number>> = {},
) {
  const strategy = createSidebarSortingStrategy(input);
  const args = layout(input.items, active, over, scale, 82, heights);
  return new Map(
    input.items.map((item, index) => [sidebarListItemId(item), strategy({ ...args, index })]),
  );
}

describe("sidebar collision detection", () => {
  function collisionArgs(blockedAboveSource = false) {
    const rows = [thread("source", "active"), thread("blocked", "active")];
    const items = [
      pinnedHeader,
      divider,
      ...(blockedAboveSource ? rows.toReversed() : rows),
      settledHeader,
      marker("settled-placeholder"),
    ];
    const { rects, activeIndex, overIndex } = layout(items, "source", "blocked");
    const collisionRect = rects[overIndex]!;
    return {
      active: {
        id: "source",
        data: { current: {} },
        rect: { current: { initial: rects[activeIndex]!, translated: collisionRect } },
      },
      collisionRect,
      droppableRects: new Map(items.map((item, index) => [sidebarListItemId(item), rects[index]!])),
      droppableContainers: items.map((item, index) => ({
        id: sidebarListItemId(item),
        key: sidebarListItemId(item),
        disabled: false,
        data: { current: {} },
        node: { current: null },
        rect: { current: rects[index]! },
      })),
      pointerCoordinates: null,
    } satisfies Parameters<CollisionDetection>[0];
  }

  // regression: a group taller than the rows above it could not reach the first slot, because
  // the label clamp stops its heading before the middle of the block gets near the first row.
  it("moves a group by its leading edge and skips its own members", () => {
    const items: SidebarListItem[] = [
      pinnedHeader,
      divider,
      marker("active-placeholder"),
      thread("a", "active"),
      thread("b", "active"),
      { kind: "group", key: "heading", section: "active", group: "G" },
      ...["g1", "g2", "g3", "g4"].map((key): SidebarListItem => ({
        kind: "thread",
        key,
        section: "active",
        group: "G",
      })),
      thread("c", "active"),
      settledHeader,
    ];
    const { rects, activeIndex } = layout(items, "heading", "heading");
    const home = rects[activeIndex]!;
    const rectOf = (id: string) =>
      rects[items.findIndex((item) => sidebarListItemId(item) === id)]!;
    const checked: string[] = [];
    const detect = createSidebarCollisionDetection(
      (id) => {
        checked.push(id);
        return true;
      },
      { items },
    );
    const over = (top: number) => {
      const collisionRect = { ...home, top, bottom: top + home.height };
      return detect({
        active: {
          id: "heading",
          data: { current: {} },
          rect: { current: { initial: home, translated: collisionRect } },
        },
        collisionRect,
        droppableRects: new Map(
          items.map((item, index) => [sidebarListItemId(item), rects[index]!]),
        ),
        droppableContainers: [],
        pointerCoordinates: null,
      })[0]?.id;
    };
    expect(over(home.top + 20)).toBe("heading");
    expect(checked).toEqual([]);
    // The top edge passes the middle of the row above: one row up.
    expect(over(rectOf("b").top + 40)).toBe("b");
    // The heading rests on the first row while the middle of the block is still far below it.
    expect(over(rectOf("a").top)).toBe(sidebarMarkerId("active-placeholder"));
    // The bottom edge passes the middle of the row below the last member.
    expect(over(home.top + 42)).toBe("c");
    expect(checked).not.toContain("g1");
  });

  it.each([
    { sourceSection: "active", pins: 0 },
    { sourceSection: "active", pins: 1 },
    { sourceSection: "pinned", pins: 1 },
    { sourceSection: "settled", pins: 1 },
  ] as const)(
    "switches on crossing the divider row from $sourceSection with $pins pins",
    ({ sourceSection, pins }) => {
      const items = [
        pinnedHeader,
        ...(pins ? [thread("p", "pinned")] : []),
        ...(sourceSection === "pinned" ? [thread("source", "pinned")] : []),
        divider,
        thread("a", "active"),
        ...(sourceSection === "active" ? [thread("source", "active")] : []),
        settledHeader,
        ...(sourceSection === "settled" ? [thread("source", "settled")] : []),
      ];
      const { rects, activeIndex } = layout(items, "source", "a");
      const sourceRect = rects[activeIndex]!;
      let boundaryTop = 300;
      const boundaryNode = {
        querySelector: () => ({
          getBoundingClientRect: () => ({
            top: boundaryTop,
            bottom: boundaryTop + 16,
            left: 0,
            right: 260,
          }),
        }),
      } as unknown as HTMLElement;
      const detector = createSidebarCollisionDetection(() => true, {
        items,
        activationY: sourceSection === "pinned" ? 200 : 600,
      });
      const at = (center: number) => {
        const collisionRect = {
          ...sourceRect,
          top: center - sourceRect.height / 2,
          bottom: center + sourceRect.height / 2,
        };
        const args = {
          ...collisionArgs(),
          active: {
            id: "source",
            data: { current: {} },
            rect: { current: { initial: sourceRect, translated: collisionRect } },
          },
          collisionRect,
          pointerCoordinates: { x: 130, y: center },
          droppableRects: new Map(
            items.map((item, index) => [sidebarListItemId(item), rects[index]!]),
          ),
          droppableContainers: items.map((item, index) => ({
            id: sidebarListItemId(item),
            key: sidebarListItemId(item),
            disabled: false,
            data: { current: {} },
            node: {
              current:
                item === divider
                  ? boundaryNode
                  : item === settledHeader
                    ? ({ getBoundingClientRect: () => ({ top: 600 }) } as unknown as HTMLElement)
                    : null,
            },
            rect: { current: rects[index]! },
          })),
        };
        const over = detector(args)[0];
        return over ? resolveSidebarDropTarget(items, "source", String(over.id))?.section : null;
      };
      expect(at(330)).toBe("active");
      expect(at(317)).toBe("active");
      expect(at(316)).toBe("pinned");
      boundaryTop = 400;
      expect(at(316)).toBe("pinned");
      expect(at(399)).toBe("pinned");
      expect(at(400)).toBe("active");
      boundaryTop = 300;
      expect(at(400)).toBe("active");
      expect(at(317)).toBe("active");
      // Autoscroll carries the divider past a stationary pointer.
      for (const rect of rects) rect.top += 10;
      boundaryTop += 10;
      expect(at(317)).toBe("pinned");
    },
  );
});

describe("sidebar drag projection", () => {
  it.each([["a2", "a1"]])(
    "restores every row and marker when dragging %s out after hovering %s",
    (active, over) => {
      const items = [
        pinnedHeader,
        thread("p", "pinned"),
        divider,
        marker("active-placeholder"),
        thread("a1", "active"),
        thread("a2", "active"),
        marker("snoozed-header"),
        thread("z", "snoozed"),
        settledHeader,
        marker("settled-placeholder"),
        thread("s", "settled"),
      ];
      const input = {
        items,
        settledOrder: ["z", "s"],
        settledExpanded: true,
        snoozedThreadCount: 1,
      };
      const reordered = preview(input, active, over);
      expect([...reordered.values()].some((transform) => transform?.y !== 0)).toBe(true);

      const restored = preview({ ...input, enabled: false }, active, over);
      for (const transform of restored.values()) expect(transform).toEqual(stationary);

      expect(preview({ ...input, enabled: true }, active, over)).toEqual(reordered);
    },
  );

  const pinned = [
    pinnedHeader,
    thread("p1", "pinned"),
    thread("p2", "pinned"),
    divider,
    thread("a1", "active"),
    settledHeader,
    thread("s1", "settled"),
  ];

  it("keeps the pinned header above the gap when a lower pin moves to the top", () => {
    const result = preview(
      { items: pinned, settledOrder: [], settledExpanded: true },
      "p2",
      sidebarMarkerId("pinned-header"),
    );
    expect(result.get(sidebarMarkerId("pinned-header"))).toEqual(stationary);
    expect(result.get("p1")).toEqual({ ...stationary, y: 83 });
    expect(result.get(sidebarMarkerId("pinned-divider"))).toEqual(stationary);
    expect(result.get("a1")).toEqual(stationary);
  });

  it.each([["a1", -83, 0]] as const)(
    "opens the active pointer slot over %s without adding an empty pinned row",
    (over, a1Offset, a2Offset) => {
      const items = [
        pinnedHeader,
        thread("p", "pinned"),
        divider,
        thread("a1", "active"),
        thread("a2", "active"),
        settledHeader,
        thread("s", "settled"),
      ];
      const result = preview({ items, settledOrder: [], settledExpanded: true }, "p", over);
      expect(result.get(sidebarMarkerId("pinned-header"))).toEqual(stationary);
      expect(result.get(sidebarMarkerId("pinned-divider"))?.y).toBe(-83);
      expect(result.get("a1")?.y).toBe(a1Offset);
      expect(result.get("a2")?.y).toBe(a2Offset);
      expect(result.get(sidebarMarkerId("settled-header"))?.y).toBe(0);
    },
  );

  it("uses the canonical settled rank and the destination's slim height", () => {
    const items = [
      pinnedHeader,
      thread("p", "pinned"),
      divider,
      thread("a", "active"),
      settledHeader,
      thread("s1", "settled"),
      thread("s2", "settled"),
    ];
    const result = preview(
      { items, settledOrder: ["s1", "a", "s2"], settledExpanded: true },
      "a",
      "s2",
    );
    expect(result.get(sidebarMarkerId("settled-header"))?.y).toBe(-46);
    expect(result.get("s1")?.y).toBe(-46);
    expect(result.get("s2")?.y).toBe(-9);
  });

  it.each([["a1", 83]] as const)(
    "reserves a full card at the pointer slot over %s when a slim row enters Active",
    (over, firstOffset) => {
      const items = [
        pinnedHeader,
        thread("p", "pinned"),
        divider,
        thread("a1", "active"),
        thread("a2", "active"),
        settledHeader,
        thread("s", "settled"),
      ];
      const result = preview({ items, settledOrder: [], settledExpanded: true }, "s", over);
      expect(result.get("a1")?.y).toBe(firstOffset);
      expect(result.get("a2")?.y).toBe(83);
      expect(result.get(sidebarMarkerId("settled-header"))?.y).toBe(83);
    },
  );

  it.each(["active", "settled"] as const)(
    "keeps bottom-pinned shelves in place when %s lists a collapsed group",
    (section) => {
      const collapsed: SidebarListItem[] = [
        { kind: "group", key: "heading", section, group: "G" },
        { kind: "thread", key: "g1", section, group: "G", hidden: true },
      ];
      const items = [
        pinnedHeader,
        divider,
        // Groups list above ungrouped threads in Active.
        ...(section === "active" ? collapsed : []),
        thread("a1", "active"),
        thread("a2", "active"),
        settledHeader,
        marker("settled-placeholder"),
        thread("s1", "settled"),
        ...(section === "settled" ? collapsed : []),
      ];
      const isHidden = (item: SidebarListItem) => item.kind === "thread" && item.hidden === true;
      const mounted = layout(
        items.filter((item) => !isHidden(item)),
        "a1",
        "a2",
      );
      // Collapsed members mount no row, so dnd-kit leaves holes; the shelf sits 200px lower.
      const rects: typeof mounted.rects = Array(items.length);
      let next = 0;
      for (const [index, item] of items.entries()) {
        if (isHidden(item)) continue;
        const rect = mounted.rects[next++]!;
        rects[index] =
          index >= items.indexOf(settledHeader)
            ? { ...rect, top: rect.top + 200, bottom: rect.bottom + 200 }
            : rect;
      }
      const strategy = createSidebarSortingStrategy({
        items,
        settledOrder: [],
        settledExpanded: true,
      });
      const a2 = items.findIndex((item) => sidebarListItemId(item) === "a2");
      const args = { ...mounted, rects, activeIndex: a2 - 1, overIndex: a2 };
      expect(strategy({ ...args, index: a2 })?.y).toBe(-83);
      for (const id of [sidebarMarkerId("settled-header"), "s1", "heading"]) {
        expect(
          strategy({ ...args, index: items.findIndex((item) => sidebarListItemId(item) === id) }),
        ).toEqual(stationary);
      }
    },
  );

  it("updates the projection when the target or measured geometry changes", () => {
    const strategy = createSidebarSortingStrategy({
      items: pinned,
      settledOrder: [],
      settledExpanded: true,
    });
    const args = layout(pinned, "p1", "p1");
    expect(strategy({ ...args, index: 2 })?.y).toBe(0);
    const moved = strategy({ ...args, index: 2, overIndex: 4 });
    expect(moved?.y).toBe(-83);
    // A row that keeps its offset keeps its transform object, so the row does not render again.
    expect(strategy({ ...args, index: 2, overIndex: 2 })).toBe(moved);
    const smaller = layout(pinned, "p1", "a1", 0.75);
    expect(strategy({ ...smaller, index: 2 })?.y).toBe(-62.5);
  });

  it("keeps a group heading with its members while a thread or the group moves", () => {
    const items: SidebarListItem[] = [
      pinnedHeader,
      divider,
      thread("a", "active"),
      { kind: "group", key: "heading", section: "active", group: "G" },
      { kind: "thread", key: "g1", section: "active", group: "G" },
      { kind: "thread", key: "g2", section: "active", group: "G" },
      settledHeader,
      marker("settled-placeholder"),
    ];
    const input = { items, settledOrder: [], settledExpanded: true };
    // The card drops between the members: the heading and the first member close its gap.
    const joined = preview(input, "a", "g1");
    expect(["heading", "g1", "g2"].map((id) => joined.get(id)?.y)).toEqual([-83, -83, 0]);
    // The heading drags both members above the card.
    const lifted = preview(input, "heading", "a");
    expect(["a", "g1", "g2"].map((id) => lifted.get(id)?.y)).toEqual([111, -83, -83]);
  });

  // regression: #52953 a group drag counted an empty shelf's hint and lifted the bottom shelves
  it("keeps bottom-pinned shelves in place while a group moves", () => {
    const items: SidebarListItem[] = [
      pinnedHeader,
      divider,
      thread("a", "active"),
      { kind: "group", key: "heading", section: "active", group: "G" },
      { kind: "thread", key: "g1", section: "active", group: "G" },
      settledHeader,
      marker("settled-placeholder"),
    ];
    const strategy = createSidebarSortingStrategy({
      items,
      settledOrder: [],
      settledExpanded: true,
    });
    const args = layout(items, "heading", "a");
    // The shelf sits at the bottom of a taller list, below empty space.
    const rects = args.rects.map((rect, index) =>
      index < 5 ? rect : { ...rect, top: rect.top + 300, bottom: rect.bottom + 300 },
    );
    expect(strategy({ ...args, rects, index: 5 })?.y).toBe(0);
  });
});

describe("sidebar drag projection with a Trail", () => {
  const items = [
    pinnedHeader,
    divider,
    thread("n1", "active"),
    marker("trail-header"),
    marker("active-placeholder"),
    thread("t1", "active"),
    thread("t2", "active"),
    marker("trail-more"),
    marker("working-header"),
    thread("w1", "working"),
    settledHeader,
    thread("s1", "settled"),
  ];
  const base = { items, settledOrder: [], settledExpanded: true };
  const y = (result: ReturnType<typeof preview>, id: string) => result.get(id)?.y;

  it("lands a settled row in the Trail, above the shelves", () => {
    const result = preview(
      {
        ...base,
        activeOrder: ["n1", "t1", "s1", "t2"],
        activeZones: { needsYou: ["n1"], trail: ["t1", "s1", "t2"] },
      },
      "s1",
      "t2",
    );
    expect(y(result, "n1")).toBe(0);
    expect(y(result, sidebarMarkerId("trail-header"))).toBe(0);
    // The zero-height placeholder takes no room, so the Trail's first row stays put.
    expect(y(result, "t1")).toBe(0);
    const slot = y(result, "t2")!;
    expect(slot).toBeGreaterThan(0);
    expect(y(result, sidebarMarkerId("trail-more"))).toBe(slot);
    expect(y(result, sidebarMarkerId("working-header"))).toBe(slot);
    expect(y(result, sidebarMarkerId("settled-header"))).toBe(slot);
  });

  it("lands a row that needs you above the Trail", () => {
    const result = preview(
      {
        ...base,
        activeOrder: ["n1", "s1", "t1", "t2"],
        activeZones: { needsYou: ["n1", "s1"], trail: ["t1", "t2"] },
      },
      "s1",
      "t2",
    );
    expect(y(result, "n1")).toBe(0);
    // Every row shares one anatomy, so the settled row keeps its own height above the Trail.
    expect(y(result, sidebarMarkerId("trail-header"))).toBe(37);
    expect(y(result, "t1")).toBe(37);
    expect(y(result, "t2")).toBe(37);
    expect(y(result, sidebarMarkerId("working-header"))).toBe(37);
  });

  it("opens no slot for a row that lands past the Trail's cap, and drops the row it pushes out", () => {
    const hidden = preview(
      {
        ...base,
        activeOrder: ["n1", "t1", "t2", "s1"],
        activeZones: { needsYou: ["n1"], trail: ["t1", "t2"] },
      },
      "s1",
      "t2",
    );
    expect(y(hidden, "t2")).toBe(0);
    expect(y(hidden, sidebarMarkerId("settled-header"))).toBe(0);

    const pushed = preview(
      {
        ...base,
        activeOrder: ["n1", "s1", "t1", "t2"],
        activeZones: { needsYou: ["n1"], trail: ["s1", "t1"] },
      },
      "s1",
      "t1",
    );
    expect(pushed.get("t2")?.scaleY).toBe(0);
  });

  it.each([
    ["a two-line row", { s1: 50 }, false, 51],
    ["a four-line row", { s1: 82 }, false, 83],
    ["a row under a day label", { s1: 74 }, true, 51],
  ] as const)("sizes %s landing in the Trail by its own height", (_name, own, labelled, slot) => {
    const result = preview(
      {
        ...base,
        activeOrder: ["n1", "t1", "s1", "t2"],
        activeZones: { needsYou: ["n1"], trail: ["t1", "s1", "t2"] },
        rowHasLabel: (key) => labelled && key === "s1",
      },
      "s1",
      "t2",
      1,
      { t1: 66, t2: 66, ...own },
    );
    expect(y(result, "t1")).toBe(0);
    expect(y(result, "t2")).toBe(slot);
    expect(y(result, sidebarMarkerId("settled-header"))).toBe(slot);
  });

  it("keeps the pinned label at the shelves' scale whatever the rows' heights", () => {
    const pinnedLabelOffset = (rowHeight: number) =>
      y(
        preview(
          {
            ...base,
            activeOrder: ["n1", "t1", "s1", "t2"],
            activeZones: { needsYou: ["n1"], trail: ["t1", "s1", "t2"] },
          },
          "s1",
          "t2",
          1,
          { s1: rowHeight, t1: rowHeight, t2: rowHeight },
        ),
        "n1",
      );
    expect(pinnedLabelOffset(82)).toBe(pinnedLabelOffset(50));
  });

  it("leaves the Needs you label behind when the first Needs you row moves to the Trail", () => {
    const result = preview(
      {
        ...base,
        activeOrder: ["t1", "n1", "t2"],
        activeZones: { needsYou: [], trail: ["t1", "n1", "t2"] },
        rowHasLabel: (key) => key === "n1",
      },
      "n1",
      "t2",
      1,
      { n1: 106 },
    );
    // The row's own 82 px and the gap, not its 24 px label.
    expect(y(result, "t2")! - y(result, "t1")!).toBe(83);
  });

  it("keeps the rows on their sides of the Trail header when no order is given", () => {
    const result = preview(base, "t2", sidebarMarkerId("settled-header"));
    expect(y(result, "n1")).toBe(0);
    expect(y(result, sidebarMarkerId("trail-header"))).toBe(0);
    expect(y(result, "t1")).toBe(0);
  });

  it("gives the gap above the bottom stack to Working, its first shelf", () => {
    const strategy = createSidebarSortingStrategy({
      ...base,
      activeOrder: ["n1", "t1", "t2"],
      activeZones: { needsYou: ["n1"], trail: ["t1", "t2"] },
    });
    const args = layout(items, "t1", "t2");
    const workingIndex = items.findIndex(
      (item) => sidebarListItemId(item) === sidebarMarkerId("working-header"),
    );
    const rects = args.rects.map((rect, index) =>
      index < workingIndex ? rect : { ...rect, top: rect.top + 200, bottom: rect.bottom + 200 },
    );
    const at = (id: string) =>
      strategy({
        ...args,
        rects,
        index: items.findIndex((item) => sidebarListItemId(item) === id),
      })?.y;
    expect(at(sidebarMarkerId("trail-header"))).toBe(0);
    expect(at("t1")).toBe(0);
    expect(at(sidebarMarkerId("working-header"))).toBe(0);
    expect(at("w1")).toBe(0);
    expect(at(sidebarMarkerId("settled-header"))).toBe(0);
  });
});

describe("lifted card clearance", () => {
  const rect = (top: number, height: number) => ({
    top,
    bottom: top + height,
    height,
    left: 0,
    right: 260,
    width: 260,
  });
  const apply = (cardTop: number, cardHeight: number, y: number, listTop = 136, offset = 32) =>
    restrictBelowSidebarLabel(
      {
        transform: { ...stationary, y },
        containerNodeRect: rect(listTop, 500),
        draggingNodeRect: rect(cardTop, cardHeight),
        activatorEvent: null,
        active: null,
        activeNodeRect: null,
        over: null,
        overlayNodeRect: null,
        scrollableAncestors: [],
        scrollableAncestorRects: [],
        windowRect: null,
      },
      offset,
    );

  // regression: #10453 the label clamp must not swallow drags that are already below it
  it("preserves pointer movement below the label", () => {
    expect(apply(511, 36, -200).y).toBe(-200);
  });
});

describe("project folder drag", () => {
  // Folder a has two rows, b none, c one; headers are 32px, rows 36px, 1px apart, folders 9px.
  const blocks = [
    { id: "folder:a", rowIds: ["a1", "a2"] },
    { id: "folder:b", rowIds: [] },
    { id: "folder:c", rowIds: ["c1"] },
  ];
  const ids = blocks.flatMap((block) => [block.id, ...block.rowIds]);
  const rects = (() => {
    let top = 100;
    return ids.map((id) => {
      if (id.startsWith("folder:") && id !== "folder:a") top += 8;
      const height = id.startsWith("folder:") ? 32 : 36;
      const rect = { top, height, bottom: top + height, left: 0, right: 260, width: 260 };
      top += height + 1;
      return rect;
    });
  })();
  const shifts = (active: string, over: string) => {
    const strategy = createSidebarFolderSortingStrategy(blocks);
    const args = {
      rects,
      activeIndex: ids.indexOf(active),
      overIndex: ids.indexOf(over),
      activeNodeRect: rects[ids.indexOf(active)]!,
    };
    return Object.fromEntries(ids.map((id, index) => [id, strategy({ ...args, index })]));
  };

  it("moves whole folders around a dragged header and hides its rows", () => {
    const result = shifts("folder:a", "folder:c");
    // b and c rise by all of a and its gap (106 + 9px); a's header slots in below them.
    expect(result["folder:b"]).toEqual({ ...stationary, y: -115 });
    expect(result["c1"]).toEqual({ ...stationary, y: -115 });
    expect(result["a1"]?.scaleY).toBe(0);
    expect(result["a2"]?.scaleY).toBe(0);
    expect(result["folder:a"]).toEqual(stationary);
  });

  it("moves rows within their folder like a plain list", () => {
    const result = shifts("a1", "a2");
    expect(result["a2"]).toEqual({ ...stationary, y: -37 });
    expect(result["folder:b"]).toEqual(stationary);
  });

  const collide = (active: string, centerY: number) => {
    const droppableRects = new Map(ids.map((id, index) => [id, rects[index]!]));
    return createSidebarFolderCollisionDetection(blocks)({
      active: {
        id: active,
        data: { current: undefined },
        rect: { current: { initial: null, translated: null } },
      },
      collisionRect: {
        top: centerY - 16,
        height: 32,
        bottom: centerY + 16,
        left: 0,
        right: 260,
        width: 260,
      },
      droppableRects,
      droppableContainers: ids.map((id, index) => ({
        id,
        key: id,
        data: { current: undefined },
        disabled: false,
        node: { current: null },
        rect: { current: rects[index]! },
      })),
      pointerCoordinates: { x: 10, y: centerY },
    });
  };

  it("places a dragged folder once it passes the middle of the next folder", () => {
    // Without a, b spans 100–132 and c spans 141–214 (middle 177.5).
    expect(collide("folder:a", 110)).toEqual([{ id: "folder:a" }]);
    expect(collide("folder:a", 120)).toEqual([{ id: "folder:b" }]);
    expect(collide("folder:a", 180)).toEqual([{ id: "folder:c" }]);
  });

  it("keeps an unpinned folder below the pinned ones", () => {
    const pinnedFirst = [{ ...blocks[0]!, pinned: true }, blocks[1]!, blocks[2]!];
    const droppableRects = new Map(ids.map((id, index) => [id, rects[index]!]));
    const detect = createSidebarFolderCollisionDetection(pinnedFirst);
    const [collision] = detect({
      active: {
        id: "folder:c",
        data: { current: undefined },
        rect: { current: { initial: null, translated: null } },
      },
      collisionRect: { top: 84, height: 32, bottom: 116, left: 0, right: 260, width: 260 },
      droppableRects,
      droppableContainers: [],
      pointerCoordinates: { x: 10, y: 100 },
    });
    expect(collision?.id).toBe("folder:b");
  });

  it("keeps a row among its own folder's rows", () => {
    expect(collide("a1", 400).map((collision) => collision.id)).toEqual(["a2", "a1"]);
    expect(collide("c1", 100).map((collision) => collision.id)).toEqual(["c1"]);
  });
});
describe("carried group rows", () => {
  const rect = (top: number, height: number) => ({
    top,
    bottom: top + height,
    height,
    left: 0,
    right: 260,
    width: 260,
  });
  // A 416px viewport at y=100 over 520px of content; the heading starts at y=442.
  const apply = (y: number, scrollTop: number, carriedHeight = 74) =>
    restrictCarriedRowsToScrollContent(
      {
        transform: { ...stationary, y },
        containerNodeRect: null,
        draggingNodeRect: rect(442, 36),
        activatorEvent: null,
        active: null,
        activeNodeRect: null,
        over: null,
        overlayNodeRect: null,
        scrollableAncestors: [{ scrollTop } as Element],
        scrollableAncestorRects: [rect(100, 416)],
        windowRect: null,
      },
      { height: carriedHeight, contentHeight: 520 },
    );

  // regression: #52953 members carried past the content end grew the scroll range without limit
  it("stops the heading where its members reach the end of the scroll content", () => {
    expect(apply(200, 0).y).toBe(620 - 74 - 478);
    expect(apply(200, 104).y).toBe(516 - 74 - 478);
  });

  it("lets a group whose members already run past the fold follow the pointer", () => {
    expect(apply(40, 0).y).toBe(40);
    expect(apply(-40, 0).y).toBe(-40);
  });
});
