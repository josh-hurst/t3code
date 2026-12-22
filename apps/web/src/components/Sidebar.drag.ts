import { closestCenter, type CollisionDetection, type Modifier } from "@dnd-kit/core";
import { verticalListSortingStrategy, type SortingStrategy } from "@dnd-kit/sortable";
import {
  resolveSidebarDropTarget,
  sidebarListItemId,
  sidebarMarkerId,
  type SidebarListItem,
  type SidebarListMarker,
  type SidebarSection,
} from "./Sidebar.logic";

const stationary = { x: 0, y: 0, scaleX: 1, scaleY: 1 };
const hidden = { ...stationary, scaleY: 0 };
// A row re-renders when its transform is a new object. Most rows keep their offset when the drop
// slot changes, so each offset has one object.
const offsets = new Map<number, typeof stationary>([[0, stationary]]);
function offsetBy(y: number) {
  let offset = offsets.get(y);
  if (!offset) {
    if (offsets.size > 2000) offsets.clear();
    offsets.set(y, (offset = { ...stationary, y }));
  }
  return offset;
}
type Row = Exclude<SidebarListItem, { kind: "marker" }>;
type ThreadItem = Extract<SidebarListItem, { kind: "thread" }>;
type Layout = Parameters<SortingStrategy>[0];
const isShelfHeader = (item: SidebarListItem | undefined) =>
  item?.kind === "marker" &&
  (item.marker === "working-header" ||
    item.marker === "snoozed-header" ||
    item.marker === "settled-header");
// A day or project label, or the Needs you panel's label, drawn inside a row's own node.
const ROW_LABEL_HEIGHT = 24;
const isMarker = (item: SidebarListItem | undefined, marker: SidebarListMarker) =>
  item?.kind === "marker" && item.marker === marker;

const endsSection = (item: SidebarListItem) =>
  item.kind === "marker" && (item.marker === "pinned-divider" || isShelfHeader(item));

/**
 * The row a dragged group is over. A heading and its member rows move as one block, which can be
 * taller than the room it has to travel. So its leading edge picks the slot: the top edge on the
 * way up, the bottom edge on the way down. Crossing the middle of a row moves the block past it.
 * The block stays in its section, and its own members are not targets.
 */
function groupDragOver(
  items: readonly SidebarListItem[],
  heading: Extract<Row, { kind: "group" }>,
  { droppableRects: rects, collisionRect }: Parameters<CollisionDetection>[0],
  valid: (id: string) => boolean,
) {
  const home = rects.get(heading.key);
  if (!home) return heading.key;
  const start = items.indexOf(heading);
  let end = start + 1;
  let height = home.height;
  for (let item = items[end]; item?.kind === "thread" && item.group === heading.group;) {
    height = Math.max(height, (rects.get(item.key)?.bottom ?? home.bottom) - home.top);
    item = items[++end];
  }
  const up = collisionRect.top < home.top;
  const edge = collisionRect.top + (up ? 0 : height);
  // The rows whose middle the edge crossed, nearest first.
  const crossed: string[] = [];
  for (let index = up ? start - 1 : end; index >= 0 && index < items.length; index += up ? -1 : 1) {
    const item = items[index]!;
    if (endsSection(item)) break;
    const id = sidebarListItemId(item);
    const rect = rects.get(id);
    if (!rect) continue;
    const middle = rect.top + rect.height / 2;
    if (up ? middle < edge : middle > edge) break;
    crossed.push(id);
  }
  return crossed.findLast(valid) ?? heading.key;
}

export function restrictBelowSidebarLabel(
  { transform, containerNodeRect, draggingNodeRect }: Parameters<Modifier>[0],
  offset: number,
) {
  if (!containerNodeRect || !draggingNodeRect) return transform;
  const minimumY = containerNodeRect.top + offset - draggingNodeRect.top;
  return transform.y < minimumY ? { ...transform, y: minimumY } : transform;
}

/**
 * Keeps the rows a lifted group heading carries above the end of the scroll content, measured at
 * pickup. Carried rows past it grow the scroll range, and autoscroll then chases them without end.
 */
export function restrictCarriedRowsToScrollContent(
  {
    transform,
    draggingNodeRect,
    scrollableAncestors,
    scrollableAncestorRects,
  }: Parameters<Modifier>[0],
  carried: { height: number; contentHeight: number } | null,
) {
  const scroller = scrollableAncestors[0];
  const bounds = scrollableAncestorRects[0];
  if (!carried || !scroller || !bounds || !draggingNodeRect) return transform;
  // Modifiers see the on-screen offset; dnd-kit adds the scroll delta afterwards.
  const contentBottom = bounds.top + carried.contentHeight - scroller.scrollTop;
  const maximumY = contentBottom - carried.height - draggingNodeRect.bottom;
  return transform.y > maximumY ? { ...transform, y: maximumY } : transform;
}

export function createSidebarCollisionDetection(
  isValidTarget: (id: string) => boolean,
  options: {
    items?: readonly SidebarListItem[];
    activationY?: number | null;
  } = {},
): CollisionDetection {
  const validity = new Map<string, boolean>();
  const { items, activationY } = options;
  const dividerId = sidebarMarkerId("pinned-divider");
  const divider = items?.findIndex((item) => sidebarListItemId(item) === dividerId) ?? -1;
  const shelf = items?.findIndex(isShelfHeader) ?? -1;
  const shelfId = items && shelf >= 0 ? sidebarListItemId(items[shelf]!) : null;
  let previousY = activationY;
  let previousTop: number | undefined;
  let section: "pinned" | "active" | undefined;
  return (args) => {
    const { active, pointerCoordinates: pointer, droppableRects: rects, collisionRect } = args;
    const source = items?.find(
      (item): item is Row => item.kind !== "marker" && item.key === active.id,
    );
    const boundary = args.droppableContainers
      .find((container) => container.id === dividerId)
      ?.node.current?.querySelector(".sidebar-drag-boundary-label")
      ?.getBoundingClientRect();
    let nearest: string | number | undefined;
    const valid = (id: string) => {
      const known = validity.get(id) ?? isValidTarget(id);
      validity.set(id, known);
      return known;
    };
    if (items && source?.kind === "group")
      return [{ id: groupDragOver(items, source, args, valid) }];
    if (items && pointer && boundary && source && divider >= 0) {
      section ??= source.section === "pinned" ? "pinned" : "active";
      // Scroll moves the pointer through the list too. Opening a gap moves only the label.
      const top = rects.get(sidebarMarkerId("pinned-header"))?.top ?? 0;
      const delta = pointer.y - (previousY ?? pointer.y) - (top - (previousTop ?? top));
      previousY = pointer.y;
      previousTop = top;
      if (delta < 0 && pointer.y <= boundary.bottom) section = "pinned";
      else if (delta > 0 && pointer.y >= boundary.top) section = "active";

      const shelfTop =
        shelfId === null
          ? undefined
          : args.droppableContainers
              .find((container) => container.id === shelfId)
              ?.node.current?.getBoundingClientRect().top;
      // The divider itself is a slot on the far side of the source.
      const firstActive = divider + (source.section === "pinned" ? 0 : 1);
      const from = section === "pinned" ? 0 : firstActive;
      const fromShelf = source.section === "settled" || source.section === "snoozed";
      const to = section === "pinned" ? firstActive : shelf + (fromShelf ? 1 : 0);
      if (section === "pinned" || (shelfTop !== undefined && pointer.y < shelfTop)) {
        const y = collisionRect.top + collisionRect.height / 2;
        let distance = Infinity;
        for (let i = from; i < to; i++) {
          const id = sidebarListItemId(items[i]!);
          const rect = rects.get(id);
          if (!rect) continue;
          const next = Math.abs(rect.top + rect.height / 2 - y);
          if (next > distance) break;
          nearest = id;
          distance = next;
        }
      }
    }
    nearest ??= closestCenter(args)[0]?.id;
    if (nearest === undefined) return [];
    if (nearest === active.id) return [{ id: nearest }];
    return [{ id: valid(String(nearest)) ? nearest : active.id }];
  };
}

/** A project folder in the boring sidebar: its header's sortable id and its rendered rows'. */
export type SidebarFolderBlock = {
  readonly id: string;
  readonly rowIds: readonly string[];
  // Pinned folders always come first, so a folder moves only among its own kind.
  readonly pinned?: boolean;
};

function sidebarFolderBlockSpans(
  blocks: readonly SidebarFolderBlock[],
  rectOf: (id: string) => { top: number; height: number } | null | undefined,
) {
  const spans = blocks.map((block) => {
    const header = rectOf(block.id);
    const last = block.rowIds.length > 0 ? rectOf(block.rowIds.at(-1)!) : header;
    if (!header || !last) return null;
    return {
      top: header.top,
      headerHeight: header.height,
      height: last.top + last.height - header.top,
    };
  });
  if (spans.some((span) => span === null)) return null;
  const measured = spans as Array<NonNullable<(typeof spans)[number]>>;
  const gap = measured.length > 1 ? measured[1]!.top - (measured[0]!.top + measured[0]!.height) : 0;
  return { spans: measured, gap };
}

/**
 * Rows land among their own folder's rows. A dragged folder header shrinks to its
 * own height and moves through the other folders, which travel whole; it lands
 * before the first folder whose center lies below its center. Anything else in
 * the list has no target.
 */
export function createSidebarFolderCollisionDetection(
  blocks: readonly SidebarFolderBlock[],
): CollisionDetection {
  return (args) => {
    const { active, collisionRect, droppableRects } = args;
    const activeIndex = blocks.findIndex((block) => block.id === active.id);
    if (activeIndex === -1) {
      const block = blocks.find((candidate) => candidate.rowIds.includes(String(active.id)));
      if (block === undefined) return [];
      const rows = new Set(block.rowIds);
      return closestCenter({
        ...args,
        droppableContainers: args.droppableContainers.filter((container) =>
          rows.has(String(container.id)),
        ),
      });
    }
    const layout = sidebarFolderBlockSpans(blocks, (id) => droppableRects.get(id));
    if (layout === null) return [];
    const center = collisionRect.top + collisionRect.height / 2;
    let top = layout.spans[0]!.top;
    let insertAt = 0;
    for (const [index, span] of layout.spans.entries()) {
      if (index === activeIndex) continue;
      if (center > top + span.height / 2) insertAt += 1;
      top += span.height + layout.gap;
    }
    const pinned = blocks[activeIndex]!.pinned === true;
    const first = blocks.findIndex((block) => (block.pinned === true) === pinned);
    const last = blocks.findLastIndex((block) => (block.pinned === true) === pinned);
    return [{ id: blocks[Math.min(Math.max(insertAt, first), last)]!.id }];
  };
}

/**
 * Sorts the boring sidebar's folders and the rows inside them, which share one
 * flat list. Rows move within their folder; a dragged folder's rows hide while
 * the other folders shift around its header.
 */
export function createSidebarFolderSortingStrategy(
  blocks: readonly SidebarFolderBlock[],
): SortingStrategy {
  const blockIndexById = new Map<string, number>();
  for (const [index, block] of blocks.entries()) {
    blockIndexById.set(block.id, index);
    for (const rowId of block.rowIds) blockIndexById.set(rowId, index);
  }
  const ids = blocks.flatMap((block) => [block.id, ...block.rowIds]);
  const indexById = new Map(ids.map((id, index) => [id, index]));
  let previous: Pick<Layout, "rects" | "activeIndex" | "overIndex"> | undefined;
  let transforms: ReturnType<SortingStrategy>[] = [];

  function project({ rects, activeIndex, overIndex }: Layout) {
    const activeBlock = blockIndexById.get(ids[activeIndex] ?? "");
    const overBlock = blockIndexById.get(ids[overIndex] ?? "");
    const layout = sidebarFolderBlockSpans(blocks, (id) => rects[indexById.get(id) ?? -1]);
    if (activeBlock === undefined || overBlock === undefined || layout === null) return [];
    const order = blocks.map((_, index) => index).filter((index) => index !== activeBlock);
    order.splice(overBlock, 0, activeBlock);
    const result = ids.map(() => stationary);
    let top = layout.spans[0]!.top;
    for (const blockIndex of order) {
      const span = layout.spans[blockIndex]!;
      const block = blocks[blockIndex]!;
      const moved = blockIndex === activeBlock;
      const y = top - span.top;
      for (const id of [block.id, ...block.rowIds]) {
        result[indexById.get(id)!] = moved ? hidden : { ...stationary, y };
      }
      top += (moved ? span.headerHeight : span.height) + layout.gap;
    }
    result[activeIndex] = stationary;
    return result;
  }

  return (args) => {
    if (!blocks.some((block) => block.id === ids[args.activeIndex])) {
      return verticalListSortingStrategy(args);
    }
    if (
      previous?.rects !== args.rects ||
      previous.activeIndex !== args.activeIndex ||
      previous.overIndex !== args.overIndex
    ) {
      previous = args;
      transforms = project(args);
    }
    return transforms[args.index] ?? stationary;
  };
}

export function createSidebarSortingStrategy(input: {
  items: readonly SidebarListItem[];
  enabled?: boolean;
  settledOrder: readonly string[];
  activeOrder?: readonly string[];
  // With a Trail header: the active rows drawn above the shelves and below it once the
  // dragged row lands in the active section. Left out, the rows keep their current sides.
  activeZones?: { readonly needsYou: readonly string[]; readonly trail: readonly string[] };
  // The rows the settled shelf would draw, in drawn order.
  arrangeSettled?: (keys: readonly string[]) => readonly string[];
  settledExpanded: boolean;
  settledVisibleCount?: number;
  routeThreadKey?: string | null;
  snoozedThreadCount?: number;
  cardHeight?: number;
  slimHeight?: number;
  // Rows whose measured height includes a label drawn above them.
  rowHasLabel?: (key: string) => boolean;
}): SortingStrategy {
  if (input.enabled === false) return () => stationary;
  const { items } = input;
  const indices = new Map(items.map((item, index) => [sidebarListItemId(item), index]));
  const trailHeaderIndex = items.findIndex((item) => isMarker(item, "trail-header"));
  const hasTrail = trailHeaderIndex !== -1;
  let previous: Pick<Layout, "rects" | "activeIndex" | "overIndex"> | undefined;
  let transforms: ReturnType<SortingStrategy>[] = [];

  function project({ rects, activeIndex, overIndex }: Layout) {
    const active = items[activeIndex];
    const over = items[overIndex] ?? active;
    if (!active || active.kind === "marker" || !over || !rects[0]) return [];
    const target = resolveSidebarDropTarget(items, active.key, sidebarListItemId(over));
    if (!target) return [];
    // A heading drags its members with it.
    const block: Row[] = [active];
    if (active.kind === "group") {
      for (const item of items.slice(activeIndex + 1)) {
        if (item.kind !== "thread" || item.group !== active.group) break;
        block.push(item);
      }
    }
    const groups: Record<SidebarSection, Row[]> = {
      pinned: [],
      active: [],
      working: [],
      snoozed: [],
      settled: [],
    };
    let cardHeight = input.cardHeight;
    let slimHeight = input.slimHeight;
    let headerScale: number | undefined;
    // Extra lines only make a slim row taller, so the shortest one is a plain row.
    const shortest = (current: number | undefined, height: number | undefined) =>
      !height ? current : current === undefined ? height : Math.min(current, height);
    const zones = (hasTrail ? input.activeZones : { needsYou: [], trail: [] }) ?? {
      needsYou: items.flatMap((item, index) =>
        item.kind === "thread" && item.section === "active" && index < trailHeaderIndex
          ? [item.key]
          : [],
      ),
      trail: items.flatMap((item, index) =>
        item.kind === "thread" &&
        (item.key === active.key || (item.section === "active" && index > trailHeaderIndex))
          ? [item.key]
          : [],
      ),
    };
    const trailKeys = new Set(zones.trail);
    const needsYouKeys = new Set(zones.needsYou);
    // Trail rows are slim; every other pinned, active and working row is a card.
    const isCardRow = (item: ThreadItem) =>
      item.section === "pinned" ||
      item.section === "working" ||
      (item.section === "active" && (!trailKeys.has(item.key) || needsYouKeys.has(item.key)));
    for (const [index, item] of items.entries()) {
      if (item.kind === "marker") {
        // Below a Trail, the bottom stack's first header is taller by the space that sets it apart.
        if (hasTrail ? isMarker(item, "settled-header") : isShelfHeader(item)) {
          const height = rects[index]?.height;
          if (height) headerScale ??= height / 32;
        }
        continue;
      }
      if (item.kind === "thread" && item.hidden) continue;
      // Rows under a group heading have their own height.
      if (item.kind === "thread" && item.group === undefined) {
        if (
          item.section === "pinned" ||
          item.section === "working" ||
          (item.section === "active" && (!hasTrail || index < trailHeaderIndex))
        )
          cardHeight ??= rects[index]?.height;
        // Below a Trail no row is a plain one-line row to sample, so placeholders use the default.
        else if (!hasTrail && input.slimHeight === undefined) {
          slimHeight = shortest(slimHeight, rects[index]?.height);
        }
      }
      // A heading whose last listed member is leaving has no row after the drop.
      const emptied =
        item.kind === "group" &&
        active.kind === "thread" &&
        active.group === item.group &&
        active.section === item.section &&
        (target.section !== item.section || target.group !== item.group) &&
        !items.some(
          (other) =>
            other.kind === "thread" &&
            other !== active &&
            other.group === item.group &&
            other.section === item.section,
        );
      if (!block.includes(item) && !emptied) groups[item.section].push(item);
    }
    // Rows below a Trail differ in height by content, so only the shelf headers give the scale there.
    const scale = hasTrail
      ? (headerScale ?? 1)
      : slimHeight !== undefined
        ? slimHeight / 36
        : (headerScale ?? (cardHeight ?? 82) / 82);
    cardHeight ??= 82 * scale;
    slimHeight ??= 36 * scale;
    const startsAsCard =
      active.section === "pinned" ||
      active.section === "working" ||
      (active.section === "active" && (!hasTrail || activeIndex < trailHeaderIndex));
    const group = groups[target.section];
    const order =
      target.section === "settled"
        ? input.settledOrder
        : target.section === "active" && input.activeOrder !== undefined
          ? input.activeOrder
          : target.rows;
    const ranks = new Map(order.map((key, index) => [key, index]));
    const rank = ranks.get(active.key) ?? Number.POSITIVE_INFINITY;
    // The settled order has no headings. There, a thread that sorts first in a group goes above it.
    let index = group.findIndex(
      (item) =>
        (ranks.get(item.key) ?? (item.kind === "group" ? -1 : Number.POSITIVE_INFINITY)) > rank,
    );
    const heading = group[index - 1];
    if (target.section === "settled" && heading?.kind === "group" && heading.group !== target.group)
      index -= 1;
    group.splice(
      index < 0 ? group.length : index,
      0,
      ...block.flatMap((item) =>
        item.kind === "thread" && item.hidden ? [] : [{ ...item, section: target.section }],
      ),
    );
    const settledOrder = (
      input.settledOrder.length > 0 ? input.settledOrder : groups.settled.map((item) => item.key)
    ).filter((key) => key !== active.key || target.section === "settled");
    const visible = input.settledExpanded
      ? settledOrder.slice(0, input.settledVisibleCount ?? settledOrder.length)
      : [];
    const routeKey = input.routeThreadKey;
    if (routeKey && settledOrder.includes(routeKey) && !visible.includes(routeKey)) {
      visible.push(routeKey);
    }
    // The settled order names threads only, so a shelf with group headings keeps its rows as listed.
    if (!groups.settled.some((item) => item.kind === "group")) {
      groups.settled = (input.arrangeSettled?.(visible) ?? visible).map((key) => ({
        kind: "thread",
        key,
        section: "settled",
      }));
    }
    const projected: SidebarListItem[] = [];
    const marker = (name: SidebarListMarker) => projected.push({ kind: "marker", marker: name });
    const section = (name: "active" | "settled") => {
      if (groups[name].length > 0) projected.push(...groups[name]);
      else marker(`${name}-placeholder`);
    };
    marker("pinned-header");
    projected.push(...groups.pinned);
    marker("pinned-divider");
    if (hasTrail) {
      projected.push(...groups.active.filter((item) => needsYouKeys.has(item.key)));
    } else section("active");
    const shelves = () => {
      if (items.some((item) => isMarker(item, "working-header"))) {
        marker("working-header");
        projected.push(...groups.working);
      }
      if (items.some((item) => isMarker(item, "settled-away"))) marker("settled-away");
      if (
        groups.snoozed.length > 0 ||
        ((active.section !== "snoozed" || (input.snoozedThreadCount ?? 0) > 1) &&
          items.some((item) => isMarker(item, "snoozed-header")))
      ) {
        marker("snoozed-header");
        projected.push(...groups.snoozed);
      }
    };
    // Below Needs you, a Trail comes before the Working and Later shelves.
    if (!hasTrail) shelves();
    if (hasTrail) {
      marker("trail-header");
      // A row past the Trail's cap lands under its expander, so it leaves the list.
      const trail = groups.active.filter(
        (item) => trailKeys.has(item.key) && !needsYouKeys.has(item.key),
      );
      if (trail.length > 0) projected.push(...trail);
      else marker("active-placeholder");
      if (items.some((item) => isMarker(item, "trail-more"))) marker("trail-more");
      shelves();
    }
    marker("settled-header");
    section("settled");
    const heights = projected.map((item) => {
      const index = indices.get(sidebarListItemId(item));
      const rect = index === undefined ? undefined : rects[index];
      const fallback =
        item.kind === "thread" && item.group === undefined && isCardRow(item)
          ? cardHeight
          : slimHeight;
      const dragged = item.kind === "thread" && item.key === active.key;
      const moved = dragged && active.section !== item.section;
      // Below a Trail every row shares one anatomy, so the dragged row keeps its own height
      // wherever it lands; so does a slim row that stays slim.
      if (dragged && rect && (hasTrail || (!isCardRow(item) && !startsAsCard))) {
        return rect.height - (input.rowHasLabel?.(item.key) ? ROW_LABEL_HEIGHT * scale : 0);
      }
      if (
        item.kind === "marker" &&
        (item.marker === "pinned-header" || item.marker === "pinned-divider")
      ) {
        // Each boundary cancels the list's 1px gap with a negative margin.
        return (rect?.height ?? 0) - 1;
      }
      // A group drag shows no drop hints, so its placeholders keep their empty height.
      return item.kind === "marker" && item.marker.endsWith("placeholder")
        ? active.kind === "group"
          ? (rect?.height ?? 0)
          : slimHeight
        : moved
          ? fallback
          : (rect?.height ?? fallback);
    });
    // The first shelf leads the stack pushed to the bottom.
    const isBottomAnchor = isShelfHeader;
    const firstShelf = items.findIndex(isBottomAnchor);
    const shelfRect = rects[firstShelf];
    // Collapsed group members mount no row, so their rects are holes.
    const beforeShelf = rects.slice(0, firstShelf).findLast(Boolean);
    const lastRect = rects.findLast(Boolean);
    let shelfSpace =
      shelfRect && beforeShelf && lastRect && shelfRect.top > beforeShelf.bottom + 1
        ? Math.max(
            0,
            lastRect.bottom - rects[0].top - heights.reduce((sum, height) => sum + height + 1, -1),
          )
        : 0;
    const result = items.map(() => hidden);
    let top = rects[0].top;
    for (const [projectedIndex, item] of projected.entries()) {
      if (isBottomAnchor(item)) {
        top += shelfSpace;
        shelfSpace = 0;
      }
      const index = indices.get(sidebarListItemId(item));
      const rect = index === undefined ? undefined : rects[index];
      if (index !== undefined && rect) result[index] = offsetBy(top - rect.top);
      top += heights[projectedIndex]! + 1;
    }
    result[activeIndex] = stationary;
    return result;
  }

  return (args) => {
    if (
      previous?.rects !== args.rects ||
      previous.activeIndex !== args.activeIndex ||
      previous.overIndex !== args.overIndex
    ) {
      previous = args;
      transforms = project(args);
    }
    return transforms[args.index] ?? stationary;
  };
}
