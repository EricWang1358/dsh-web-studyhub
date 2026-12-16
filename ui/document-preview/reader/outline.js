/* The reader's outline (目录): where its entries come from, which one is current
   for a scroll position, the neighbours for the previous / next links, and how
   far the reader has read. Entries are { id, level, title, page? }; an element in the
   reading column carries the matching data-outline-id. A page's label ("第 3 页") is
   made when it is drawn, so it follows the interface language. A transcript's entries
   come from the sections of lib/sections.js (the backend's own): recordings at level 1
   with `kind: 'recording'` and `recording`, parts at level 2 (`kind: 'part'`). */
import { isLabelTitle } from '../../../lib/contracts/coverage-resume.js';

/** Entries for the reading sections of text sources; none when there is nothing to navigate. */
export function outlineFromSections(sections) {
  if (sections.length < 2) return [];
  return sections.map(section => ({ id: section.id, level: section.level || 1,
    title: section.kind === 'page' ? section.heading : section.title, ...(section.page ? { page: section.page } : {}),
    ...(section.kind === 'recording' || section.kind === 'part' ? { kind: section.kind } : {}), ...(section.recording != null ? { recording: section.recording } : {}),
    ...(section.continued ? { continued: true } : {}) }))
    .filter(entry => entry.page || entry.title || entry.continued);
}

/** The entries of rendered Markdown without the labels of a bilingual transcript (### 英文原句, ### 中文对照): they are text of their part, not sections. */
export const withoutLabels = items => items.filter(item => !isLabelTitle(item.title));

const hashMark = node => /^#{1,4}(?=[ \t])/.exec(node.querySelector?.('.reader-bracket')?.textContent || '')?.[0] || '';
const levelOf = node => hashMark(node).length || Number(node.tagName[1]);

/**
 * Entries for the headings (h1–h4) of rendered Markdown, HTML or `#`-marked reading sections;
 * tags each heading with data-outline-id. Levels are relative to the shallowest heading, so a
 * document that starts at h2 still lists its top headings at level 1.
 */
/** A heading's stored text: a drawn formula (a data-study-marker) and hidden `# ` bracket are left out, its hidden formula source stays. */
function headingText(node) {
  if (!node.querySelector?.('[data-study-marker]') && !node.querySelector?.('.reader-bracket')) return node.textContent;
  const copy = node.cloneNode(true);
  copy.querySelectorAll('[data-study-marker], .reader-bracket').forEach(marker => marker.remove());
  return copy.textContent;
}

export function collectHeadings(root, { max = 400, markedOnly = false } = {}) {
  if (!root) return [];
  const nodes = [...root.querySelectorAll('h1,h2,h3,h4')].filter(node => !node.closest('[data-study-marker]') && (!markedOnly || hashMark(node)) && node.textContent.trim());
  const base = nodes.length ? Math.min(...nodes.map(levelOf)) : 1;
  return nodes.slice(0, max).map((node, index) => {
    const id = `h-${index}`;
    node.dataset.outlineId = id;
    return { id, level: levelOf(node) - base + 1, title: headingText(node).trim().replace(/\s+/g, ' ') };
  });
}

/**
 * The current entry: the last one whose top edge has reached `threshold` pixels below the
 * top of the reading area; before the first heading, the first entry.
 * entries: [{ id, top }] in document order.
 */
export function pickActive(entries, threshold = 24) {
  let active = entries[0]?.id ?? null;
  for (const entry of entries) {
    if (entry.top <= threshold) active = entry.id;
    else break;
  }
  return active;
}

export function neighbours(items, id) {
  const index = items.findIndex(item => item.id === id);
  return { previous: index > 0 ? items[index - 1] : null, next: index >= 0 && index < items.length - 1 ? items[index + 1] : null };
}

/* ---------- the outline as a tree ---------- */

/* A heading that repeats under many parents is a label, not a section: 英文原句 / 中文对照 under every part of a bilingual
   transcript, Original / Translation, Question / Answer, "Question 1" … It nests under its part, folded, instead of
   crowding the top level. It takes a repeat under at least three different parents, a short title and no sub-headings. */
const LABEL_MIN_PARENTS = 3, LABEL_MAX_CHARS = 24, OPEN_LIMIT = 60;

/** A heading's identity as a label: case, width, a leading number ("2.1 ") and a trailing one ("Question 3") dropped. */
const labelKey = title => String(title || '').normalize('NFKC').toLowerCase().replace(/^\s*(?:\d+(?:\.\d+)*[.)、．]?|[(（]\d+[)）])\s*/, '')
  .replace(/[\s.:：\-–—]*\d+(?:\.\d+)*\s*$/, '').replace(/\s+/g, ' ').trim();

/**
 * The entries with their place in the tree: `parent` (the nearest entry above with a lower heading level, else null),
 * `depth` (how many parents it has; a level that skips still nests), `children` (direct), and `minor`
 * (a repeated generic label) with `minorCount` on its parent. An entry that is a section of lib/sections.js (`kind`: a recording, a part) is never a
 * label, however often its title comes back. Order and ids are untouched. `fold: false` marks no labels
 * (a kept AI outline is the learner's own choice).
 */
export function structureOutline(items, { fold = true } = {}) {
  const stack = [], tree = items.map(entry => {
    while (stack.length && stack.at(-1).level >= entry.level) stack.pop();
    const parent = stack.at(-1) || null, node = { ...entry, parent: parent?.id ?? null, depth: stack.length, children: 0, minorCount: 0, minor: false };
    if (parent) parent.children += 1;
    stack.push(node);
    return node;
  });
  const parents = new Map();
  if (!fold) return tree; // an outline the learner chose has no labels to fold
  for (const node of tree) {
    const key = labelKey(node.title);
    if (!node.parent || !key || node.children || node.kind || node.title.length > LABEL_MAX_CHARS) continue;
    if (!parents.has(key)) parents.set(key, new Set());
    parents.get(key).add(node.parent);
  }
  const byId = new Map(tree.map(node => [node.id, node]));
  for (const node of tree) {
    if (!node.parent || node.children || node.kind || node.title.length > LABEL_MAX_CHARS || !(parents.get(labelKey(node.title))?.size >= LABEL_MIN_PARENTS)) continue;
    node.minor = true;
    byId.get(node.parent).minorCount += 1;
  }
  return tree;
}

const ancestorsOf = (tree, id) => {
  const byId = new Map(tree.map(node => [node.id, node])), path = [];
  for (let node = byId.get(id); node; node = byId.get(node.parent)) path.unshift(node);
  return path;
};

/**
 * Which entries are open: the path down to the current one, and, while the outline is short enough to scan, every
 * entry that has sections below it. A parent whose children are only labels stays folded until the reader is in it,
 * and so does a chapter of the reader (kind 'chapter', reader/chapters.js): its pages show under the current one only.
 */
export function defaultExpanded(tree, activeId, { limit = OPEN_LIMIT } = {}) {
  const open = new Set(ancestorsOf(tree, activeId).map(node => node.id));
  if (tree.filter(node => !node.minor).length <= limit) {
    const chapters = new Set(tree.filter(node => node.kind === 'chapter').map(node => node.id));
    const withSections = new Set(tree.filter(node => node.parent && !node.minor && !chapters.has(node.parent)).map(node => node.parent));
    for (const id of withSections) open.add(id);
  }
  return open;
}

/** The rows to draw: an entry shows when every entry above it is open. */
export function outlineRows(tree, expanded) {
  const rows = [], hidden = new Set();
  for (const node of tree) {
    if (node.parent && (hidden.has(node.parent) || !expanded.has(node.parent))) { hidden.add(node.id); continue; }
    rows.push(node);
  }
  return rows;
}

const normalizeOutlineSearch = (text) => String(text || '').normalize('NFKC').toLowerCase().replace(/[–—−]/g, '-').trim();
const compactOutlineSearch = (text) => normalizeOutlineSearch(text).replace(/\s+/g, '');

/** Entries whose visible label or title holds the query (case, width, dash and space tolerant), each with the non-empty labels/titles above it; a blank query is no filter. */
export function filterOutline(tree, query, labelOf = () => '') {
  const wanted = normalizeOutlineSearch(query);
  if (!wanted) return tree;
  const wantedCompact = wanted.replace(/\s+/g, '');
  const byId = new Map(tree.map(node => [node.id, node]));
  const matches = (node) => {
    const label = typeof labelOf === 'function' ? (labelOf(node) || '') : '';
    const combined = [label, node.title || ''].filter(Boolean).join(' ');
    return normalizeOutlineSearch(combined).includes(wanted) || compactOutlineSearch(combined).includes(wantedCompact);
  };
  return tree.filter(matches).map(node => {
    const trail = [];
    for (let up = byId.get(node.parent); up; up = byId.get(up.parent)) {
      const part = up.title || (typeof labelOf === 'function' ? labelOf(up) : '');
      if (part) trail.unshift(part);
    }
    return { ...node, trail };
  });
}

/** The section an entry belongs to: itself, or the part above it when it is a label. */
export function sectionOf(tree, id) {
  const node = tree.find(entry => entry.id === id);
  if (!node) return null;
  return node.minor ? node.parent : node.id;
}

/** Previous and next section around an entry; labels are skipped, they belong to their part. */
export function sectionNeighbours(tree, id) {
  const sections = tree.filter(node => !node.minor), anchor = sectionOf(tree, id);
  return neighbours(sections, anchor);
}

/**
 * Previous and next chapter around an entry when the learner has applied an outline as the document's chapters: the entries
 * down to `level` are the chapters, and an entry deeper than that belongs to the last chapter above it.
 */
export function chapterNeighbours(tree, id, level) {
  const at = tree.findIndex(node => node.id === id);
  if (at < 0) return { previous: null, next: null };
  const chapters = tree.filter(node => node.level <= level);
  let here = -1;
  for (let index = 0; index <= at; index += 1) if (tree[index].level <= level) here = chapters.indexOf(tree[index]);
  return { previous: here > 0 ? chapters[here - 1] : null, next: here + 1 < chapters.length ? chapters[here + 1] : null };
}

/** Where an entry sits, for the toolbar: its title, a label's part first. */
export function outlinePath(tree, id) {
  const node = tree.find(entry => entry.id === id);
  if (!node) return [];
  // A part of a transcript says which recording it is in: "第一部分" comes once in each.
  if (node.kind === 'part' && node.parent) return [tree.find(entry => entry.id === node.parent)?.title, node.title].filter(Boolean);
  if (!node.minor) return [node.title].filter(Boolean);
  return [tree.find(entry => entry.id === node.parent)?.title, node.title].filter(Boolean);
}

/** 0..1 for how far a scroll area has been scrolled; 0 when it all fits. */
export function readingProgress({ scrollTop = 0, clientHeight = 0, scrollHeight = 0 } = {}) {
  const range = scrollHeight - clientHeight;
  return range > 0 ? Math.min(1, Math.max(0, scrollTop / range)) : 0;
}
