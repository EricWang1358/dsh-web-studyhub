import { OUTLINE_LIMITS, clip, nodeId } from '../../../course-outline-book.js';
import { outlineLeaves } from '../../../course-book-inputs.js';
import { canonicalSourceItemKey, parseSpan, spanKey } from '../../../course-outline-index.js';

/* An outline built BY CHAPTERS (custom plan S2, book/part-plan.js): the points the inventory outline made of the chapters a build adds (outline/inventory-tree.js,
   anchored on their pages only) are grouped under ONE top-level node per chapter of the material, titled as the material titles it; the order's chapters become
   its sections (a leaf keeps its id, title, anchors and items). They join the chapters the outline held in the course's order, and those stay exactly as they were
   (the same nodes and ids), so no written point changes. `parts` ([{ key, doc, node }], lib/course-outline-book.js) says which chapter of the materials each
   top-level node is. Pure. */

const idsOf = nodes => nodes.flatMap(node => [node.id, ...(node.children ? idsOf(node.children) : [])]);
const belongsToDoc = (anchor, docKey) => {
  const canonical = canonicalSourceItemKey(anchor), target = canonicalSourceItemKey(docKey);
  return canonical === target || canonical.startsWith(`${target}#`) || parseSpan(canonical)?.doc === target;
};

/** The chapter (an index of `rows`) a leaf belongs to: the one holding most of its items' places, else the first. */
function homeOf(leaf, rows, byItem) {
  const votes = new Map();
  for (const id of leaf.items || []) for (const place of byItem.get(id)?.places || []) {
    const placeDoc = canonicalSourceItemKey(place.doc);
    const at = rows.findIndex(row => canonicalSourceItemKey(row.doc) === placeDoc && (!row.sourceIds || row.sourceIds.includes(place.sourceId)));
    if (at >= 0) votes.set(at, (votes.get(at) || 0) + 1);
  }
  return [...votes].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 0;
}

/**
 * The added chapters as top-level nodes. `nodes`: the inventory outline of their items; `adds`: their rows (book/pick-pages.js materialChapters) in the course's
 * order; `taken`: every node id the outline holds (new ids are told apart from them). -> [{ node, keys, doc, parts }] for the chapters that got a point.
 */
export function partNodes(nodes, adds, inventory, taken) {
  const groups = [];
  // The chapters inside one text are one material read whole: one node.
  for (const row of adds) {
    const same = !row.sourceIds && groups.find(group => !group.row.sourceIds && group.row.doc === row.doc);
    if (same) same.parts.push({ key: row.id, doc: row.doc });
    else groups.push({ row, parts: [{ key: row.id, doc: row.doc }], sections: new Map() });
  }
  const byItem = new Map(inventory.items.map(item => [item.id, item])), rows = groups.map(group => group.row);
  for (const top of nodes) for (const { node } of outlineLeaves([top])) {
    const group = groups[homeOf(node, rows, byItem)];
    if (!group.sections.has(top)) group.sections.set(top, []);
    // A leaf id the outline already holds (the same content twice) gets a new one.
    group.sections.get(top).push(taken.has(node.id) ? { ...node, id: nodeId(taken, ['leaf', node.id]) } : (taken.add(node.id), node));
  }
  return groups.filter(group => group.sections.size).map(group => {
    const sections = [...group.sections];
    const children = sections.length === 1 ? sections[0][1] : sections.map(([top, leaves]) => ({ id: nodeId(taken, ['part-section', group.row.id, top.title]), title: top.title,
      ...(top.intro ? { intro: top.intro } : {}), children: leaves }));
    return { node: { id: nodeId(taken, ['part', group.row.id]), title: clip(group.row.title, OUTLINE_LIMITS.titleChars) || group.row.id, children },
      keys: group.parts.map(part => part.key), doc: group.row.doc, parts: group.parts };
  });
}

/** Every id of `nodes`, as `taken` for partNodes. */
export const takenIds = nodes => new Set(['other', ...idsOf(nodes)]);

function stripDocAnchors(node, lostDocs) {
  const walk = cur => (Array.isArray(cur.children) && cur.children.length
    ? { ...cur, children: cur.children.map(walk) }
    : { ...cur, anchors: (cur.anchors || []).filter(anchor => ![...lostDocs].some(docKey => belongsToDoc(anchor, docKey))) });
  return walk(node);
}

function shiftNodeAnchors(node, { docKey, chStart, chEnd, keyFrom, keyTo, forceShift }) {
  const canonicalDoc = canonicalSourceItemKey(docKey);
  const canonicalFrom = canonicalSourceItemKey(keyFrom), canonicalTo = canonicalSourceItemKey(keyTo);
  const spans = outlineLeaves([node]).flatMap(({ node: leaf }) => (leaf.anchors || []).map(anchor => parseSpan(canonicalSourceItemKey(anchor))))
    .filter(span => span && span.doc === canonicalDoc && span.unit === 's');
  const minFrom = spans.length ? Math.min(...spans.map(span => span.from)) : 0;
  const maxTo = spans.length ? Math.max(...spans.map(span => span.to)) : -1;
  const hasRange = spans.length > 0 && chStart >= 0 && chEnd >= chStart;
  const needShift = hasRange && (minFrom < chStart || maxTo > chEnd || (forceShift && minFrom !== chStart));
  const hasDamaged = outlineLeaves([node]).some(({ node: leaf }) => (leaf.anchors || []).some(anchor => canonicalSourceItemKey(anchor) !== anchor));
  if (!needShift && !hasDamaged && (!keyFrom || keyFrom === keyTo)) return node;
  const delta = needShift ? chStart - minFrom : 0;
  const mapAnchor = rawAnchor => {
    const anchor = canonicalSourceItemKey(rawAnchor);
    if (keyFrom && keyTo && (rawAnchor === keyFrom || anchor === canonicalFrom)) return canonicalTo;
    if (!needShift) return anchor;
    const span = parseSpan(anchor);
    if (!span || span.doc !== canonicalDoc || span.unit !== 's') return anchor;
    const newFrom = Math.max(chStart, span.from + delta), newTo = Math.min(chEnd, span.to + delta);
    return newFrom <= newTo ? spanKey(canonicalDoc, 's', newFrom, newTo) : null;
  };
  let firstLeaf = null;
  const walk = cur => {
    if (Array.isArray(cur.children) && cur.children.length) {
      const children = cur.children.map(walk).filter(Boolean);
      return children.length ? { ...cur, children } : null;
    }
    if (!firstLeaf) firstLeaf = cur;
    const hadAnchors = (cur.anchors || []).length > 0;
    const anchors = [...new Set((cur.anchors || []).map(mapAnchor).filter(Boolean))];
    if (hadAnchors && !anchors.length) return null;
    return { ...cur, anchors };
  };
  const updated = walk(node);
  if (updated) return updated;
  if (!firstLeaf || !hasRange) return node;
  const fallback = { ...firstLeaf, anchors: [spanKey(docKey, 's', chStart, chEnd)] };
  return Array.isArray(node.children) && node.children.length ? { ...node, children: [fallback] } : fallback;
}

/** Sync chapter titles and leaf anchors (`doc#i` and `@s<from>-<to>`) when kept chapters moved, shrank, or became lost in `documents`. */
export function syncPartNodes(nodes, oldParts, settled, documents = []) {
  const docByKey = new Map();
  for (const doc of documents || []) {
    docByKey.set(doc.key, doc);
    const canonical = canonicalSourceItemKey(doc.key);
    if (!docByKey.has(canonical)) docByKey.set(canonical, doc);
  }
  const groupBy = (list, lost) => {
    const map = new Map();
    for (const part of list || []) if (Boolean(part.lost) === lost) map.set(part.node, [...(map.get(part.node) || []), part]);
    return map;
  };
  const oldActive = groupBy(oldParts, false), nextActive = groupBy(settled, false), nextLost = groupBy(settled, true);
  return nodes.map(rawNode => {
    const prevList = oldActive.get(rawNode.id) || [], nextList = nextActive.get(rawNode.id) || [], lostList = nextLost.get(rawNode.id) || [];
    if (!nextList.length && lostList.length) {
      const lostDocs = new Set(lostList.map(part => canonicalSourceItemKey(part.doc)).filter(docKey => docByKey.has(docKey)));
      return lostDocs.size ? stripDocAnchors(rawNode, lostDocs) : rawNode;
    }
    if (prevList.length !== 1 || nextList.length !== 1) return rawNode;
    const prev = prevList[0], next = nextList[0], doc = docByKey.get(next.doc) ?? docByKey.get(canonicalSourceItemKey(next.doc));
    let node = rawNode;
    if (prev.title && next.title && next.title !== prev.title && node.title === prev.title) {
      node = { ...node, title: clip(next.title, OUTLINE_LIMITS.titleChars) || node.title };
    }
    const nextKey = canonicalSourceItemKey(next.key);
    const chapter = (doc?.chapters || []).find(ch => canonicalSourceItemKey(`${doc.key}#${ch.index}`) === nextKey) ?? null;
    const chSources = chapter?.sourceIds?.length ? chapter.sourceIds : nextKey === canonicalSourceItemKey(doc?.key) ? doc?.sourceIds : null;
    const chStart = chSources?.length && doc?.sourceIds?.length ? doc.sourceIds.indexOf(chSources[0]) : -1;
    const chEnd = chStart >= 0 ? chStart + chSources.length - 1 : -1;
    const forceShift = prev.print !== undefined && next.print !== undefined && next.print !== prev.print;
    return shiftNodeAnchors(node, { docKey: next.doc, chStart, chEnd, keyFrom: prev.key, keyTo: next.key, forceShift });
  });
}

/**
 * The outline's chapters with the added ones, in the course's order (`order`: every taught chapter id; a chapter the parts do not name keeps its place at the end).
 * `base`: { nodes, parts } of the outline kept (none when it is made again). -> { nodes, parts }
 */
export function mergeParts(base, built, order) {
  const partsOf = entry => entry.parts || entry.keys.map(key => ({ key, doc: entry.doc }));
  const at = new Map(order.map((id, index) => [canonicalSourceItemKey(id), index])), keyOf = new Map();
  for (const part of base.parts) if (!part.lost && !keyOf.has(part.node)) keyOf.set(part.node, canonicalSourceItemKey(part.key));
  const entries = [...base.nodes.map(node => ({ node, at: at.get(keyOf.get(node.id)) ?? Infinity })),
    ...built.map(entry => ({ node: entry.node, at: at.get(canonicalSourceItemKey(partsOf(entry)[0]?.key)) ?? Infinity }))];
  const nodes = entries.map((entry, index) => ({ ...entry, index })).sort((a, b) => a.at - b.at || a.index - b.index).map(entry => entry.node);
  const rawParts = [...base.parts, ...built.flatMap(entry => partsOf(entry).map(part => ({ key: part.key, doc: part.doc, node: entry.node.id })))];
  const parts = rawParts.map((part, index) => ({ part, index, at: at.get(canonicalSourceItemKey(part.key)) ?? Infinity }))
    .sort((a, b) => a.at - b.at || a.index - b.index).map(entry => entry.part);
  return { nodes, parts };
}
