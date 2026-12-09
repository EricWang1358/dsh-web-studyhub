/* Where the tour popover goes. Boxes are { left, top, width, height } in the
   tour layer's own coordinates. Beside the target when there is room (below,
   above, right, left — or the step's preferred side first), centred when
   there is no target, and docked along the bottom edge on narrow panels (the
   ~420 px DSH sidebar).

   Two things stay uncovered. `avoid` is what introduces the page on screen
   (#1712: its title, and for a step that came from the sidebar its first
   block, most important first): a side that would cover one is slid along the
   target, or the card goes to a free corner. And the card never lies on the
   lit area: a target with no room around it is lit only as far as the card
   (the placement then says what is lit, `spot`). */

import { drawnScale } from "../drawn-scale.js";

export const NARROW_WIDTH = 560;
/** How much of a tall target stays lit at the least (px): less than this is not recognised as the thing the step talks about. */
const MIN_LIT = 96;
/** The docked card's inset from the edges, and the air between it and the lit area. */
const DOCK_EDGE = 12, DOCK_AIR = 8;

const clamp = (value, low, high) => Math.min(Math.max(value, low), Math.max(low, high));
const shared = (a, b) => Math.max(0, Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left)) *
  Math.max(0, Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top));

const floorOver = (target, popover) => target.top - DOCK_AIR - popover.height;

/* The narrow panel's sheet. It stays at the bottom, and a target that reaches under it is lit down to its edge. A bar pinned to the bottom of the view
   (`pinned`) cannot be scrolled above it: the sheet is lifted to sit just above it, which leaves the top of the page in sight. */
function dock(target, popover, bounds, pinned) {
  const bottom = { side: "dock", docked: true, left: DOCK_EDGE, top: Math.max(DOCK_EDGE, bounds.height - popover.height - DOCK_EDGE) };
  const floor = bottom.top - DOCK_AIR;
  if (!target || target.top + target.height <= floor) return bottom;
  if (floor - target.top >= Math.min(MIN_LIT, target.height)) return { ...bottom, spot: { ...target, height: floor - target.top } };
  if (pinned && floorOver(target, popover) >= DOCK_EDGE) return { ...bottom, side: "dock-lifted", top: floorOver(target, popover) };
  return bottom;
}

export function placePopover({ target, popover, bounds, prefer, avoid = [], pinned = false, gap = 14, margin = 16, narrowWidth = NARROW_WIDTH }) {
  const { width, height } = bounds;
  if (width <= narrowWidth) return dock(target, popover, bounds, pinned);
  const centred = { side: "center", docked: false,
    left: clamp((width - popover.width) / 2, margin, width - popover.width - margin),
    top: clamp((height - popover.height) / 2, margin, height - popover.height - margin) };
  // A centred card (a step with nothing to light) moves under the title when it would lie on it and still fits there.
  if (!target) {
    const [title] = avoid;
    const under = title && shared({ ...centred, width: popover.width, height: popover.height }, title) ? title.top + title.height + gap : null;
    return under !== null && under + popover.height + margin <= height ? { ...centred, top: under } : centred;
  }
  const right = target.left + target.width, bottom = target.top + target.height;
  // A target taller than the view: centre on the part that is visible.
  const middleY = (Math.max(target.top, 0) + Math.min(bottom, height)) / 2;
  const middleX = (Math.max(target.left, 0) + Math.min(right, width)) / 2;
  const across = clamp(middleX - popover.width / 2, margin, width - popover.width - margin);
  const along = clamp(middleY - popover.height / 2, margin, height - popover.height - margin);
  const sides = {
    bottom: () => height - bottom >= popover.height + gap + margin && { left: across, top: bottom + gap },
    top: () => target.top >= popover.height + gap + margin && { left: across, top: target.top - gap - popover.height },
    right: () => width - right >= popover.width + gap + margin && { left: right + gap, top: along },
    left: () => target.left >= popover.width + gap + margin && { left: target.left - gap - popover.width, top: along },
  };
  const beside = [...new Set([prefer, "bottom", "top", "right", "left"].filter((name) => sides[name]))]
    .flatMap((side) => { const placed = sides[side](); return placed ? [{ side, docked: false, ...placed }] : []; });
  const card = (placed) => ({ left: placed.left, top: placed.top, width: popover.width, height: popover.height });
  const clear = (placed) => avoid.every((box) => !shared(card(placed), box));
  const open = beside.find(clear);
  if (open) return open;
  // The target fills the view (a whole page area): its lower right corner.
  const within = { side: "inside", docked: false,
    left: clamp(Math.min(right, width) - popover.width - margin, margin, width - popover.width - margin),
    top: clamp(Math.min(bottom, height) - popover.height - margin, margin, height - popover.height - margin) };
  // The same side, moved along the target until it is past what must stay clear; it keeps its caret only while it still faces the target.
  const slid = beside.flatMap((placed) => {
    const vertical = placed.side === "right" || placed.side === "left";
    const spots = avoid.map((box) => vertical
      ? { ...placed, top: clamp(box.top + box.height + gap, margin, height - popover.height - margin) }
      : { ...placed, left: clamp(box.left + box.width + gap, margin, width - popover.width - margin) });
    return spots.map((spot) => {
      const faces = vertical ? Math.min(spot.top + popover.height, bottom) - Math.max(spot.top, target.top)
        : Math.min(spot.left + popover.width, right) - Math.max(spot.left, target.left);
      return faces >= Math.min(44, vertical ? target.height : target.width) ? spot : { ...spot, side: "free" };
    });
  });
  // Free corners of the view, the lower ones first: the top of a page is what introduces it.
  const corners = [[1, 1], [0, 1], [1, 0], [0, 0]].map(([x, y]) => ({ side: "free", docked: false,
    left: x ? width - popover.width - margin : margin, top: y ? height - popover.height - margin : margin }));
  const away = (placed) => !shared(card(placed), target) && clear(placed);
  const free = slid.find(away) || corners.find(away);
  if (free) return free;
  // No room around the target: light its top and put the card under that.
  const floor = height - margin - popover.height - gap;
  const cut = floor - target.top >= MIN_LIT && floor < bottom
    ? { side: "bottom", docked: false, left: across, top: floor + gap, spot: { ...target, height: floor - target.top } } : null;
  if (cut && clear(cut)) return cut;
  // `crowded`: the card would have to lie on the lit area. The tour then scrolls the target to the top, once, and places the card again.
  const told = (placed) => (!placed.spot && shared(card(placed), target) ? { ...placed, crowded: true } : placed);
  if (!avoid.length) return told(cut || within);
  // Something has to give: the lit area stays uncovered first, then the boxes in the order they matter.
  const cost = (placed) => [placed.spot ? 0 : shared(card(placed), target), ...avoid.map((box) => shared(card(placed), box))];
  const worse = (a, b) => { for (let at = 0; at < a.length; at += 1) if (a[at] !== b[at]) return a[at] - b[at]; return 0; };
  return told([...beside, ...slid, ...corners, ...(cut ? [cut] : []), within].map((placed) => ({ placed, cost: cost(placed) }))
    .sort((a, b) => worse(a.cost, b.cost))[0].placed);
}

/** The zoom between screen pixels and the layer's own CSS pixels (ui/drawn-scale.js); 1 while there is no layer or rectangle. */
export const layerScale = (view, layer) => (view ? drawnScale(layer, view) : 1);

/** A screen rectangle in the layer's own coordinates, where the spotlight and the popover are placed. */
export const inLayer = (box, view, scale = 1) => ({ left: (box.left - view.left) / scale, top: (box.top - view.top) / scale,
  width: box.width / scale, height: box.height / scale });

/** Has the page moved the target away since it was scrolled to (lazily drawn content above it)? Out of the view, only a sliver of it left at the bottom, or
    its top cut off although it would fit: the tour then scrolls to it again. A target taller than the view that still fills it is where it should be. */
export function driftedOut(target, bounds) {
  const shown = Math.min(target.top + target.height, bounds.height) - Math.max(target.top, 0);
  if (shown < Math.min(MIN_LIT, target.height) - 1) return true;
  return target.top < -8 && target.height < bounds.height;
}

/** How far to scroll a narrow panel so a docked step's anchor clears the sticky top bar (`ceiling`) and stays above the docked card (`floor`).
    Positive scrolls down, negative scrolls up; a 1 px deadband avoids oscillation from integer scrollTop rounding. */
export function dockedScrollDelta(target, { ceiling, floor, preferTop = 96, minimal = false } = {}) {
  if (!target || !Number.isFinite(target.top) || !Number.isFinite(target.height) || !Number.isFinite(ceiling) || !Number.isFinite(floor)) return 0;
  const top = target.top, bottom = target.top + target.height;
  if (top < ceiling - 1) return top - ceiling;
  if (bottom > floor + 1 && top > ceiling + 1) {
    const prefer = Number.isFinite(preferTop) ? preferTop : 96;
    return minimal ? Math.min(bottom - floor, top - ceiling) : top - Math.max(ceiling, Math.min(prefer, floor - target.height));
  }
  return 0;
}

function overlapBox(a, b) {
  const left = Math.max(a.left, b.left), top = Math.max(a.top, b.top);
  const width = Math.min(a.left + a.width, b.left + b.width) - left;
  const height = Math.min(a.top + a.height, b.top + b.height) - top;
  return width > 0 && height > 0 ? { left, top, width, height } : null;
}

/** The padded spotlight within the visible clip. Padding alone must never light an empty strip. */
export function spotlightBox(target, clip, pad = 6) {
  if (!target || !overlapBox(target, clip)) return null;
  return overlapBox({ left: target.left - pad, top: target.top - pad, width: target.width + 2 * pad, height: target.height + 2 * pad }, clip);
}

/** When none of the card's placements clear the target, keep its largest usable visible section. */
export function clearOfCard(spot, target, card) {
  if (!spot || !overlapBox(spot, card)) return spot;
  const right = spot.left + spot.width, bottom = spot.top + spot.height;
  const cutX = card.left + card.width, cutY = card.top + card.height;
  const sections = [
    { ...spot, height: card.top - spot.top },
    { ...spot, top: cutY, height: bottom - cutY },
    { ...spot, width: card.left - spot.left },
    { ...spot, left: cutX, width: right - cutX },
  ];
  return sections.reduce((largest, section) => {
    const visible = overlapBox(section, target);
    return visible && (!largest || visible.width * visible.height > largest.area)
      ? { section, area: visible.width * visible.height } : largest;
  }, null)?.section ?? null;
}
