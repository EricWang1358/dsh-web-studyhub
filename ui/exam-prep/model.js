import { isExamPointListSource } from '../../lib/exam-point-list.js';
import { sourceMatchesCourse } from '../../lib/source-courses.js';
import { groupSourcesByDocument } from '../../lib/source-groups.js';
import { contractOf, isRunningTask, taskId } from '../tasks/task-model.js';

/* 备考补习: what the page reads from the snapshot, as plain data and predicates (no React, no ui(); the words are in ./words.js).
   A 考点清单 is a source record of the library (lib/exam-blueprint-material.js: `provenance: 'exam-blueprint'` and a `blueprint` field),
   so the course scope, the id and the time are the record's own, and the lists are found by one predicate. */

/** The host's switch (`runtime.pilot.examBlueprint`, default off) as the snapshot publishes it. Only a literal true. */
export const examPrepEnabled = data => data?.features?.examBlueprint === true;

/** Is this record a point list? (The data module's own predicate; the library's lists of materials already leave these records out.) */
export const isPointList = isExamPointListSource;

export const BUILD_KIND = 'exam-blueprint-build';
const SLIDE_ROLES = ['lecture', 'syllabus'];
const isSlideRole = role => SLIDE_ROLES.includes(role);
const placesOfPoint = point => Array.isArray(point?.evidence) ? point.evidence : [];

/* ---------- tiers and the tree ---------- */

/** 样卷考过 (`must`) or 补充 (`extra`). The build writes `tier` next to `backing`; a list without it is read the same way: must = a sample paper is among the places. */
export function tierOf(point) {
  if (point?.tier === 'must' || point?.tier === 'extra') return point.tier;
  const papers = point?.backing ? Number(point.backing.samplePapers) > 0 : placesOfPoint(point).some(place => place.role === 'past-paper');
  return papers ? 'must' : 'extra';
}

/** A point no slide (or syllabus line) teaches: only a sample paper asks for it. The build writes `noSlidePlace`; a record without it is read from its backing, else its places. */
export const lacksSlides = point => typeof point?.noSlidePlace === 'boolean' ? point.noSlidePlace
  : point?.backing && Number.isFinite(point.backing.slides) ? point.backing.slides === 0 : !placesOfPoint(point).some(place => isSlideRole(place.role));

/**
 * The points as a two-level tree by parentId. A parent that is not in the list makes a root; a loop is cut where it closes; a third level is
 * kept under its big point. Every point appears exactly once, in the order the list gave.
 * @returns { roots: [{ id, point, tier, depth, parentId, children: [node] }], byId }
 */
export function buildTree(points) {
  const list = (Array.isArray(points) ? points : []).filter(point => point && typeof point === 'object' && point.id !== undefined);
  const parent = new Map(list.map(point => [point.id, point.parentId !== undefined && point.parentId !== point.id && list.some(other => other.id === point.parentId) ? point.parentId : null]));
  for (const point of list) {
    const seen = new Set([point.id]);
    let at = point.id;
    while (parent.get(at) !== null && parent.get(at) !== undefined) {
      const up = parent.get(at);
      if (seen.has(up)) { parent.set(at, null); break; }
      seen.add(up);
      at = up;
    }
  }
  const topOf = id => { let at = id; while (parent.get(at) !== null) at = parent.get(at); return at; };
  const nodes = new Map(list.map(point => [point.id, { id: point.id, point, tier: tierOf(point), depth: 1, parentId: null, children: [] }]));
  const roots = [];
  for (const point of list) {
    const node = nodes.get(point.id), top = topOf(point.id);
    if (top === point.id) roots.push(node);
    else { node.depth = 2; node.parentId = top; nodes.get(top).children.push(node); }
  }
  return { roots, byId: nodes };
}

const leavesOf = roots => roots.flatMap(node => node.children.length ? node.children : [node]);

/** How many points a learner studies: a big point with small ones is their heading, not one more point. */
export function countPoints(tree) {
  const leaves = leavesOf(tree?.roots || []);
  const must = leaves.filter(node => node.tier === 'must').length;
  return { must, extra: leaves.length - must, total: leaves.length, withoutSlides: leaves.filter(node => lacksSlides(node.point)).length };
}

const textOf = point => [point.title, point.requirement, ...placesOfPoint(point).map(place => place.quote)].filter(Boolean).join('\n').toLowerCase();

/**
 * The tree's roots after the tier filter ('all' | 'must' | 'extra') and the text search (title, requirement, quotes; every word must hit).
 * A big point stays while one of its small points shows; a big point that matches by itself shows its small points of the tier.
 */
export function filterTree(tree, { tier = 'all', query = '' } = {}) {
  const words = String(query).trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tier === 'all' && !words.length) return tree.roots;
  const tierOk = node => tier === 'all' || node.tier === tier;
  const hit = node => !words.length || words.every(word => textOf(node.point).includes(word));
  const shown = [];
  for (const node of tree.roots) {
    if (!node.children.length) { if (tierOk(node) && hit(node)) shown.push(node); continue; }
    const wholeHit = words.length > 0 && hit(node);
    const kids = node.children.filter(child => tierOk(child) && (hit(child) || wholeHit));
    if (kids.length) shown.push(kids.length === node.children.length ? node : { ...node, children: kids });
  }
  return shown;
}

/**
 * The rows of the tree as they are on screen: a big point, then its small points while it is open. `open` holds the ids of the open big points
 * and of the points whose quotes are shown.
 */
export function treeRows(roots, open) {
  const rows = [];
  for (const [index, node] of roots.entries()) {
    const hasChildren = node.children.length > 0;
    rows.push({ id: node.id, node, level: 1, hasChildren, expanded: hasChildren ? open.has(node.id) : undefined, parentId: null, posinset: index + 1, setsize: roots.length });
    if (hasChildren && open.has(node.id)) node.children.forEach((child, at) => rows.push({ id: child.id, node: child, level: 2, hasChildren: false, expanded: undefined, parentId: node.id, posinset: at + 1, setsize: node.children.length }));
  }
  return rows;
}

/**
 * What a key does on the tree (the ARIA tree pattern): { focus: id }, { toggle: id, open: boolean } (a big point opens its small points, a small
 * point its quotes), {} for a key that has nowhere to go, null for a key that is not the tree's.
 */
export function treeKey(rows, current, key, open) {
  if (!rows.length) return null;
  const at = Math.max(0, rows.findIndex(row => row.id === current)), row = rows[at];
  const focus = target => ({ focus: (target || row).id });
  switch (key) {
    case 'ArrowDown': return focus(rows[Math.min(rows.length - 1, at + 1)]);
    case 'ArrowUp': return focus(rows[Math.max(0, at - 1)]);
    case 'Home': return focus(rows[0]);
    case 'End': return focus(rows.at(-1));
    case 'ArrowRight': return !row.hasChildren ? {} : row.expanded ? focus(rows[at + 1]) : { toggle: row.id, open: true };
    case 'ArrowLeft': return row.hasChildren && row.expanded ? { toggle: row.id, open: false } : row.parentId !== null ? { focus: row.parentId } : {};
    case 'Enter': case ' ': return { toggle: row.id, open: !open.has(row.id) };
    default: return null;
  }
}

/* ---------- places, left-overs ---------- */

/** The places a point comes from: slides (and the syllabus) and sample-paper questions; a textbook is never evidence. */
export function placesOf(point) {
  return placesOfPoint(point).flatMap(place => {
    const kind = isSlideRole(place.role) ? 'slide' : place.role === 'past-paper' ? 'paper' : null;
    return kind ? [{ kind, role: place.role, sourceId: place.sourceId, quote: place.quote, page: place.page }] : [];
  });
}

/** Sample-paper questions that matched no point: the ones the build listed, else the questions of the shape that reach no point. */
export function unmatchedQuestions(blueprint) {
  const shape = blueprint?.examShape;
  if (Array.isArray(shape?.unmatched)) return shape.unmatched;
  return Array.isArray(shape?.questions) ? shape.questions.filter(question => !question.pointIds?.length).map(question => question.label) : [];
}

/** Slides with no readable text, by deck: [{ title, pages }]. */
export function skippedPages(blueprint) {
  return (blueprint?.inputs || []).filter(input => isSlideRole(input.role) && input.skippedPages?.length)
    .map(input => ({ title: input.title || input.documentId || input.sourceIds?.[0] || '', pages: [...input.skippedPages] }));
}

/* ---------- builds ---------- */

const isBuildJob = job => job?.type === BUILD_KIND || job?.contract?.kind === BUILD_KIND;

/** The build jobs of the snapshot, running ones first then the newest; `taskId` is the id the 任务 console opens them by. `course` is the course the build was asked for (null when the job does not say). */
export function buildsOf(data) {
  const jobs = (Array.isArray(data?.jobs) ? data.jobs : []).filter(isBuildJob);
  return jobs.map((job, index) => {
    const contract = contractOf(job), progress = contract.progress || {}, live = isRunningTask(job);
    // `targetId`: the list a rebuild replaces while it runs, the list it saved once saved; null for a first build (its list has no id until it is saved).
    return { jobId: contract.jobId || job.id, taskId: taskId(job), title: contract.title || job.title || '', status: contract.status || job.status, live,
      targetId: contract.detail?.targetId ?? null, supersedes: contract.detail?.supersedes ?? null, course: typeof contract.detail?.course === 'string' && contract.detail.course ? contract.detail.course : null,
      failed: contract.status === 'failed' || contract.status === 'interrupted', done: Number(progress.done) || 0, total: Number.isFinite(progress.total) ? progress.total : null,
      stage: contract.stage?.text || '', startedAt: contract.startedAt || job.startedAt || '', finishedAt: contract.finishedAt || job.finishedAt || '',
      resultIds: (contract.result?.refs || []).filter(ref => ref.kind === 'exam-point-list' || ref.kind === 'source').map(ref => ref.id), index };
  }).sort((a, b) => Number(b.live) - Number(a.live) || (Date.parse(b.startedAt) || 0) - (Date.parse(a.startedAt) || 0) || a.index - b.index);
}

/**
 * The builds that belong on the page of a course scope: a build shows where the list it will make is shown (the same rule as the lists, so a learner never loses sight
 * of a build). A named course shows on the scope's course or on a scope that holds it (every named course under '*'); a build that names no course makes a list with no course,
 * so it shows under '*' and under '' (uncategorised), and nowhere else.
 */
export function buildsInScope(builds, scope, known = []) {
  return (builds || []).filter(build => sourceMatchesCourse({ courses: build.course ? [build.course] : [] }, scope, known));
}

/* ---------- the lists ---------- */

const timeOf = value => Date.parse(value) || 0;


/**
 * One row of the list view, from a summary of the snapshot's `examPointLists` ({ id, title, courses, createdAt, archived, scope, basis, supersedes, points }):
 * everything a learner needs to choose a list (`stale`: the snapshot says the materials it was made from have changed). The counts are the basis's own (the points nothing hangs under); the build that is running for the list
 * is the live one whose `targetId` is the list's id (a rebuild).
 */
export function listRow(summary, { jobs = [], builds = buildsOf({ jobs }), older = 0 } = {}) {
  const basis = summary.basis || null;
  const must = Number(basis?.must) || 0, extra = Number(basis?.extra) || 0;
  return { id: summary.id, source: summary, title: summary.title, scope: summary.scope || '', course: summary.courses?.[0] || '', basis,
    papers: Number.isFinite(basis?.samplePapers) ? basis.samplePapers : 0, counts: { must, extra, total: must + extra, withoutSlides: Number(basis?.noCourseText) || 0 },
    updatedAt: summary.createdAt || null, archived: summary.archived === true, stale: summary.stale === true, olderVersions: older, build: builds.find(build => build.live && build.targetId === summary.id) || null };
}

/**
 * The point lists of a course scope ('*' all, '' uncategorised, a course and its sub-courses), newest first. A rebuild archives the list it replaces, so the
 * lists shown are the current ones; `history: true` gives the archived older versions instead (each says how many versions are behind it).
 */
export function pointLists(data, { scope = '*', known = [], history = false } = {}) {
  const all = (Array.isArray(data?.examPointLists) ? data.examPointLists : []).filter(summary => summary && typeof summary === 'object');
  const byId = new Map(all.map(summary => [summary.id, summary]));
  const chain = summary => { let count = 0, at = summary.supersedes; const seen = new Set(); while (at && byId.has(at) && !seen.has(at)) { seen.add(at); count += 1; at = byId.get(at).supersedes; } return count; };
  const builds = buildsOf(data);
  return all.filter(summary => (summary.archived === true) === history && sourceMatchesCourse(summary, scope, known))
    .map(summary => listRow(summary, { builds, older: chain(summary) }))
    .sort((a, b) => timeOf(b.updatedAt) - timeOf(a.updatedAt) || a.title.localeCompare(b.title));
}

/* ---------- the create form ---------- */

export const ROLES = Object.freeze(['lecture', 'past-paper', 'syllabus']);

/** The languages a build can write in (the request names one; anything else is the default). Data for the request, not a choice of interface wording. */
const REQUEST_LANGUAGES = ['en', 'zh'];

const clean = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';

/** What `generation.blueprint.build` takes: the name (the one typed, else `defaultTitle`), the course, the scope and the inputs by role (one input per document). */
export function buildRequest(form, sources, { language = 'zh', defaultTitle = '' } = {}) {
  const items = groupSourcesByDocument(sources);
  const inputs = ROLES.flatMap(role => {
    const chosen = new Set(form.picks?.[role] || []);
    return items.filter(item => item.sourceIds.some(id => chosen.has(id))).map(item => {
      const ids = item.sourceIds.filter(id => chosen.has(id)), whole = ids.length === item.sourceIds.length;
      return { role, sourceIds: ids, title: item.title, ...(whole && item.documentId && !item.documentId.startsWith('legacy-') ? { documentId: item.documentId } : {}) };
    });
  });
  const reading = form.reading || {}, book = { title: clean(reading.title), author: clean(reading.author), url: clean(reading.url), note: clean(reading.note) };
  const scope = clean(form.scope), course = clean(form.course);
  return { title: clean(form.title) || clean(defaultTitle), ...(course ? { course } : {}), ...(scope ? { scope: { label: scope } } : {}), language: REQUEST_LANGUAGES.includes(language) ? language : 'zh', inputs,
    ...(book.title ? { recommendedReading: Object.fromEntries(Object.entries(book).filter(([, value]) => value)) } : {}), ...(form.supersedes ? { supersedes: form.supersedes } : {}) };
}

/** What is still missing from the form: 'lecture' (slides or a syllabus; read from `request` when given, so a pick the library no longer holds does not count)
    and 'reading-url' (an address that is not http or https). The name is never missing: the request carries a default. */
export function formProblems(form, request) {
  const problems = [];
  const primary = request ? request.inputs.some(input => input.role === 'lecture' || input.role === 'syllabus') : !!(form.picks?.lecture?.length || form.picks?.syllabus?.length);
  if (!primary) problems.push('lecture');
  const url = clean(form.reading?.url);
  if (url && !/^https?:\/\//i.test(url)) problems.push('reading-url');
  return problems;
}

/** The form of a new version of a list: the same name, course, scope, inputs and note (from its summary `row` and its whole `blueprint`), to be checked and asked again. */
export function formFromList(row, blueprint = {}) {
  const book = blueprint.recommendedReading || {};
  const inputs = blueprint.inputs || [];
  const idsOf = role => [...new Set(inputs.filter(input => input.role === role).flatMap(input => input.sourceIds || []))];
  return { title: row.title, supersedes: row.id, course: row.course || '', scope: row.scope || '',
    inputs, picks: Object.fromEntries(ROLES.map(role => [role, idsOf(role)])),
    reading: { title: book.title || '', author: book.author || '', url: book.url || '', note: book.note || '' } };
}
