/* 课程总纲 step 2: the AI outline (lib/course-outline-book.js) laid over the outline engine's rows (lib/course-outline.js). Pure, no I/O.

   A leaf of the outline names rows of the engine (`anchors`: a document key or a chapter key); its questions are the questions of those rows, computed now,
   so a question added, answered or deleted after the outline was made counts at once. The library may have changed since: an anchor that is no longer a
   row is passed over (the outline then says it is out of date), and every row of the course that no leaf holds is in 其他, never hidden. The questions a
   document has outside its chapters (its `rest` row) go with the leaf that holds its first chapter, else to 其他. */

import { displayTitle } from './document-title.js';
import { canonicalSourceItemKey, parseSpan } from './course-outline-index.js';

export const BOOK_PREFIX = 'bk:';
export const OTHER_KEY = `${BOOK_PREFIX}other`;
export const bookKey = id => `${BOOK_PREFIX}${id}`;

/** The document rows of the layout, and for each chapter row the document it belongs to. */
function documentsOf(layout) {
  const docs = [], parent = new Map();
  for (const row of layout.values()) if (row.kind === 'document') { docs.push(row); for (const chapter of row.chapters) parent.set(chapter.key, row); }
  return { docs, parent };
}

/**
 * The outline as rows of the engine: `rows` (Map key -> { key, kind: 'book', nodes, anchors?, leaf }) for every node and 其他, `tree` ([{ key, node, depth,
 * children }] in reading order), and `other` ({ key, anchors }) with what no leaf holds. `layout` is lib/course-outline.js's map of rows.
 */
export function bookLayout(layout, outline) {
  const { docs, parent } = documentsOf(layout), claimed = new Set(), rows = new Map(), firstLeaf = new Map(), spanned = new Set();
  // A span of a document (an outline built from the 清点: the pages a leaf teaches) is a row of its own: the document's questions whose place is inside it.
  const rowOf = key => layout.get(key) ?? layout.get(canonicalSourceItemKey(key));
  const spanRow = key => {
    const canonical = canonicalSourceItemKey(key);
    const span = parseSpan(canonical), doc = span && rowOf(span.doc);
    if (!doc || doc.kind !== 'document') return null;
    const rowKey = `${doc.key}@${span.unit}${span.from}-${span.to}`;
    if (!layout.has(rowKey)) layout.set(rowKey, { key: rowKey, kind: 'span', doc, unit: span.unit, from: span.from, to: span.to, nodes: [],
      spans: [{ nodes: doc.nodes, unit: span.unit, from: span.from, to: span.to, sources: doc.item.sourceIds.length }] });
    return layout.get(rowKey);
  };
  const unitsOf = key => { const row = rowOf(key); return row?.kind === 'document' ? (row.chapters.length ? row.chapters.map(chapter => chapter.key) : [row.key]) : row?.kind === 'chapter' ? [row.key] : []; };
  const leafAnchors = (node, key) => {
    const kept = [];
    for (const rawAnchor of node.anchors || []) {
      const anchor = canonicalSourceItemKey(rawAnchor);
      if (parseSpan(anchor) && !layout.has(anchor) || layout.get(anchor)?.kind === 'span') { const row = spanRow(anchor); if (row) { kept.push(row.key); spanned.add(row.doc.key); } continue; }
      const units = unitsOf(anchor).filter(unit => !claimed.has(unit));
      if (!units.length) continue;
      const row = rowOf(anchor);
      const whole = row?.kind === 'document' && units.length === unitsOf(anchor).length;
      units.forEach(unit => claimed.add(unit));
      kept.push(...(whole ? [row.key] : units));
      for (const unit of units) { const doc = parent.get(unit); if (doc && !firstLeaf.has(doc.key)) firstLeaf.set(doc.key, key); }
    }
    return kept;
  };
  const build = (node, depth) => {
    const key = bookKey(node.id);
    const children = (node.children || []).map(child => build(child, depth + 1));
    const entry = { key, node, depth, children, leaf: !node.children?.length, anchors: node.children?.length ? [] : leafAnchors(node, key) };
    rows.set(key, entry);
    return entry;
  };
  const tree = (outline.nodes || []).map(node => build(node, 1));
  // A document its leaves hold in spans is held whole: the pages no span covers go to Other as spans of their own, so no question is lost.
  const gaps = [];
  for (const key of spanned) {
    unitsOf(key).forEach(unit => claimed.add(unit));
    const doc = layout.get(key), covered = new Array(doc.item.sourceIds.length).fill(false);
    for (const row of layout.values()) if (row.kind === 'span' && row.doc === doc) { if (row.unit !== 's') covered.fill(true); else for (let at = row.from; at <= row.to; at++) covered[at] = true; }
    for (let at = 0; at < covered.length; at++) {
      if (covered[at]) continue;
      let end = at;
      while (end + 1 < covered.length && !covered[end + 1]) end++;
      const gap = spanRow(`${key}@s${at}-${end}`);
      if (gap) gaps.push(gap.key);
      at = end;
    }
  }
  // A document's questions outside its chapters follow its first claimed chapter.
  for (const doc of docs) for (const chapter of doc.chapters) {
    if (chapter.kind !== 'rest' || claimed.has(chapter.key) || !firstLeaf.has(doc.key)) continue;
    claimed.add(chapter.key);
    rows.get(firstLeaf.get(doc.key)).anchors.push(chapter.key);
  }
  const other = [...gaps];
  for (const anchor of outline.other?.anchors || []) { const units = unitsOf(anchor).filter(unit => !claimed.has(unit)); units.forEach(unit => claimed.add(unit)); other.push(...units); }
  for (const doc of docs) {
    const left = unitsOf(doc.key).filter(unit => !claimed.has(unit));
    left.forEach(unit => claimed.add(unit));
    if (left.length && left.length === unitsOf(doc.key).length) other.push(doc.key); else other.push(...left);
  }
  // Every row's questions: the engine nodes its anchors stand for (a parent: those of its children).
  const nodesOf = entry => entry.leaf ? entry.anchors.flatMap(anchor => layout.get(anchor)?.nodes || []) : entry.children.flatMap(nodesOf);
  const spansOf = entry => entry.leaf ? entry.anchors.flatMap(anchor => layout.get(anchor)?.spans || []) : entry.children.flatMap(spansOf);
  rows.set(OTHER_KEY, { key: OTHER_KEY, node: { id: 'other' }, depth: 1, children: [], leaf: true, anchors: other });
  // Under a leaf, documents without chapters that bear the same name (four notes called 补充笔记 · Reintroduction) are shown as ONE row of copies.
  const sameName = key => { const row = layout.get(key); return row?.kind === 'document' && !row.chapters.length ? displayTitle(row.item?.title).replace(/\s+/g, ' ').trim().toLowerCase() : null; };
  const shownOf = entry => {
    const shown = [];
    for (const anchor of entry.anchors) {
      const name = sameName(anchor), same = name && shown.find(item => item.name === name);
      if (same) same.anchors.push(anchor); else shown.push({ key: anchor, name, anchors: [anchor] });
    }
    return shown.map((item, at) => (item.anchors.length > 1 ? { ...item, key: `${entry.key}~${at}` } : item));
  };
  // A leaf of one row without chapters opens to its questions; any other leaf opens to its rows (a document, a chapter, copies) first.
  const opensRows = shown => shown.length > 1 || (shown.length === 1 && layout.get(shown[0].anchors[0]).kind === 'document' && layout.get(shown[0].anchors[0]).chapters.length > 0);
  for (const entry of [...rows.values()]) {
    Object.assign(entry, { kind: 'book', nodes: [...new Set(nodesOf(entry))], spans: spansOf(entry) });
    if (!entry.leaf) continue;
    entry.shown = shownOf(entry);
    entry.opensRows = opensRows(entry.shown);
    for (const item of entry.shown) if (item.anchors.length > 1) rows.set(item.key, { key: item.key, kind: 'book', leaf: true, copies: item.anchors, children: [], anchors: item.anchors,
      shown: [item], opensRows: false, nodes: [...new Set(item.anchors.flatMap(anchor => layout.get(anchor)?.nodes || []))] });
  }
  return { rows, tree, other: rows.get(OTHER_KEY) };
}
