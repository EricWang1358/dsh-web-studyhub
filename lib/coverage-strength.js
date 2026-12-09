/* 覆盖强度 (coverage strength): how many questions a material deserves and where they go. Phase 3 of docs/plans/coverage-generation. Pure, no I/O and no Node modules:
   the creation form shows what a level means for the chosen sources, and the backend plans a run from the same function, so the number the learner read before pressing
   the button is the number the run is planned with.

   THE ONE TABLE (STRENGTH). Everything a level means is in it, nowhere else:
     lean 精简      the sections that hold ~60% of the weighted content (never fewer than one per material)       3 questions per 10 000 characters, 1-4 per section
     standard 标准  every leaf section of at least 600 characters (a smaller stub shares its neighbour's question)  6 per 10 000, 1-6 per section      (the default)
     full 完整      every leaf section, however small                                                               10 per 10 000, 1-8 per section
   ONE PASS (出题方式 one-pass, lib/one-pass/) has its own density in the same table (`onePassPerTenK`), chosen by the strategy that will write the run (`{ onePass }`): about one question per
   700 characters at 标准 (14 per 10 000, measured by the prototype of docs/plans/2026-11-21-feat-one-pass-generation-plan.md; owner, 2026-11-21); 精简 7 and 完整 23 are scaled by the
   staged proportions 3 : 6 : 10 and were not measured. Its quota range is per a shorter slot (`onePassSlotChars`, below), so a section can hold the density: 1-4 / 1-6 / 1-8 per slot as
   staged, a slot of about 3 400 / 4 250 / 3 450 characters (lean's is short enough that the ~60% of the material it covers holds the density of all of it). In one pass a section asks
   at most one round's questions (`roundLimit`, 30): coverage is counted per section (lib/coverage-run.js), so the slots of a section that spilled into a later round were never asked
   (that round owed nothing any more and was skipped). A section longer than about 21 000 / 13 000 characters (标准 / 完整; 精简 about 26 000, its density being spread over the ~60% it covers) is therefore below the density; see the plan's decision log.
   Everything else a level means (which sections, the bounds) is the same for both strategies.
   The densities are questions per 10 000 characters of EVIDENCE of the material's leaf sections (lib/sections.js evidenceChars: a bilingual transcript counts the original language only,
   never its translation; transcript furniture and headings belong to the non-leaf recording section and are never counted). 6 per 10 000 is one question per page and a half of a dense textbook (about 1 700 characters); 3 is one per three pages, a review pass; 10 is one per
   page, a thorough one. Nothing here is a limit on cost: LIMITS holds the sanity bounds only (500 questions in all, 400 from one source), and a plan that reaches them says so
   (`capped`, `dropped`) instead of quietly covering less. The quota range is per SLOT of 10 000 characters (SLOT_CHARS): a longer section may hold that many times the range, so length
   keeps counting beyond one slot, and `assignmentsOf` cuts a quota above the range into slots a planning call can answer.

   WEIGHTS. A section's weight is its length times how much it matters: weight = chars x IMPORTANCE[importance 1..5] x KIND[kind] (lib/section-weights.js asks a light model;
   without it every section is importance 3, kind other, so weight is its length). The weights decide (a) which sections lean must cover, (b) how the goal is shared
   (longer and more important sections get more questions, within the quota range) and (c) the order of the rounds (round 1 gives every material its heaviest section first, then the heaviest, ties in reading order).
   MATERIALS (lib/coverage-materials.js: a document, a recording of a transcript): every material the learner chose gets at least one question. A custom count below the number of
   materials is raised to it (`raised`), the heaviest section of each material is kept before any other, lean keeps one section of each, standard covers a material of stubs by its largest.

   `strengthPlan(sections, weights, level, { goalCount, onePass })` -> { level, goal, leaves, mustCover, quotas, dropped, capped, perTenK, materials, raised? }
   `quotasFor(...)` -> the quotas alone: [{ sectionId, quota, reason }] in reading order, quota >= 1, the quotas add up to `goal`. `sectionId` is the section KEY of lib/coverage.js
   (`sourceId#id`), unique across sources. `reason`: 'floor' (the least a covered section gets), 'important' (importance 4-5), 'long' (a long section), 'share' (its share of the goal).
   The result is deterministic: the same input gives the same quotas, whatever the order of `weights`; ties are broken by reading order. `goalCount` (a custom total) rescales
   within the same rules: more than the density gives raises every share, fewer than the must-cover sections keeps the heaviest section of each material and then the heaviest of the rest, more than the quota ranges hold is cut to
   what they hold. */
import { sectionKey } from './coverage.js';
import { evidenceOf } from './sections.js';
import { ROUND_LIMIT } from './coverage-round.js';

/** The most questions of one round, for the words of the form (ui/coverage/copy.js cappedLine) that may not read lib/coverage-round.js. */
export { ROUND_LIMIT };
import { GOAL_QUESTIONS_MAX } from './limits.js';

export const LEVELS = Object.freeze(/** @type {const} */ (['lean', 'standard', 'full']));
export const DEFAULT_LEVEL = 'standard';

/** The one table. `auto`: whether a run of this level goes on to its next round by itself (「自动补到完整」 is ticked for it): 精简 is the quick look, whose first round already holds the heaviest sections, so it waits for the learner; 标准 and 完整 asked for completeness, so they go on to the end (lib/coverage-run.js). `minChars`: a leaf shorter than this is a stub (shares its neighbour's question) unless the level covers every leaf. `share`: lean's fraction of the weighted content. */
export const STRENGTH = Object.freeze({
  lean: Object.freeze({ perTenK: 3, onePassPerTenK: 7, onePassSlotChars: 3400, minQuota: 1, maxQuota: 4, minChars: 600, share: 0.6, auto: false }),
  standard: Object.freeze({ perTenK: 6, onePassPerTenK: 14, onePassSlotChars: 4250, minQuota: 1, maxQuota: 6, minChars: 600, auto: true }),
  full: Object.freeze({ perTenK: 10, onePassPerTenK: 23, onePassSlotChars: 3450, minQuota: 1, maxQuota: 8, minChars: 0, auto: true }),
});

/** Questions per 10 000 characters of a level, for the strategy that will write the run (`onePass`: lib/one-pass/route.js writesInOnePass). */
export const densityOf = (level, { onePass = false } = {}) => (onePass ? STRENGTH[levelOf(level)].onePassPerTenK : STRENGTH[levelOf(level)].perTenK);

/** What a level asks of `chars` characters of evidence before any bound: the density of the table over the length, at least one question (the one place; strengthPlan and
    lib/custom-questions.js both read it). */
export const goalOfChars = (chars, level, options) => Math.max(1, Math.round(densityOf(level, options) * Math.max(0, Number(chars) || 0) / 10000));

/** A section holds `maxQuota` questions per this many characters (a section of 25 000 characters may hold three times the quota range): the quota range is per planning call, the density is per length. */
export const SLOT_CHARS = 10000;
/** The slots of a section: per SLOT_CHARS for the staged pipeline, per the level's `onePassSlotChars` in one pass (the table above). */
const slotsOf = (leaf, config, onePass) => Math.max(1, Math.ceil(evidenceOf(leaf) / (onePass ? config.onePassSlotChars : SLOT_CHARS)));

/** The sanity bounds: questions in all (also the most a custom count may ask), and from one source. */
export const LIMITS = Object.freeze({ total: GOAL_QUESTIONS_MAX, perSource: 400 });

/** How much a model-judged importance (1..5) counts, and what kind of passage it is. A chatter section still gets its one question when the level covers every section. */
export const IMPORTANCE = Object.freeze({ 1: 0.4, 2: 0.7, 3: 1, 4: 1.5, 5: 2.2 });
export const KINDS = Object.freeze(['definition', 'method', 'example', 'summary', 'chatter', 'other']);
export const KIND_FACTOR = Object.freeze({ definition: 1.2, method: 1.2, example: 0.9, summary: 0.8, chatter: 0.5, other: 1 });

/**
 * @param {unknown} value
 * @returns {value is (typeof LEVELS)[number]}
 */
export const isLevel = value => (/** @type {readonly unknown[]} */ (LEVELS)).includes(value);
/** @param {unknown} value */
export const levelOf = value => (isLevel(value) ? value : DEFAULT_LEVEL);
/** Whether a run of this level goes on by itself unless the learner says otherwise (the table's `auto`). */
export const autoCompleteOf = value => STRENGTH[levelOf(value)].auto;

const keyOfSection = section => section.key || sectionKey(section.sourceId, section.id);
const tierOf = value => (Number.isInteger(value) ? value : 99);

/** The material a section belongs to (lib/coverage-materials.js stamps `material` on the leaves a run is planned from): a section without it counts by its recording, else by its source. */
export const materialOf = section => (typeof section?.material === 'string' && section.material ? section.material
  : section?.recording != null ? `recording:${section.recording}` : `source:${section?.sourceId}`);

/** The weights as a Map(section key -> { importance, kind, focusTier? }): an array of { sectionId, importance, kind } (what the draft keeps), a Map, or nothing. */
function weightMap(weights) {
  if (weights instanceof Map) return weights;
  const map = new Map();
  for (const item of Array.isArray(weights) ? weights : []) if (item && typeof item.sectionId === 'string') map.set(item.sectionId, item);
  return map;
}

const importanceOf = item => (Number.isInteger(item?.importance) && item.importance >= 1 && item.importance <= 5 ? item.importance : 3);
const kindOf = item => (KINDS.includes(item?.kind) ? item.kind : 'other');

/** The weight of one section: its characters times how much it matters. */
export function weightOf(section, item) {
  return Math.max(1, evidenceOf(section)) * IMPORTANCE[importanceOf(item)] * KIND_FACTOR[kindOf(item)];
}

/** Largest-remainder sharing of `total` units over `entries` ({ index, weight, room }) without going over any `room`; stable by (remainder, weight, reading order). */
function share(entries, total) {
  const given = new Map(entries.map(entry => [entry.index, 0]));
  let left = total;
  for (let pass = 0; left > 0 && pass < 64; pass++) {
    const open = entries.filter(entry => given.get(entry.index) < entry.room);
    if (!open.length) break;
    const sum = open.reduce((acc, entry) => acc + entry.weight, 0) || 1;
    const ideal = open.map(entry => ({ entry, raw: entry.weight / sum * left }));
    let used = 0;
    for (const { entry, raw } of ideal) {
      const add = Math.min(Math.floor(raw), entry.room - given.get(entry.index));
      given.set(entry.index, given.get(entry.index) + add);
      used += add;
    }
    left -= used;
    if (left <= 0) break;
    // The units the floors left over go to the biggest remainders (then the heaviest, then the earliest section).
    const remainders = ideal.map(({ entry, raw }) => ({ entry, rest: raw - Math.floor(raw) })).filter(({ entry }) => given.get(entry.index) < entry.room)
      .sort((a, b) => b.rest - a.rest || b.entry.weight - a.entry.weight || a.entry.index - b.entry.index);
    for (const { entry } of remainders) { if (left <= 0) break; given.set(entry.index, given.get(entry.index) + 1); left -= 1; }
  }
  return given;
}

/** The leaves that must get a question at this level, as indexes into `leaves` (see the table). */
function mustCoverOf(leaves, weight, level, tiers = []) {
  const config = STRENGTH[level], all = leaves.map((_, index) => index);
  const large = all.filter(index => evidenceOf(leaves[index]) >= config.minChars);
  // A source whose leaves are all stubs (a short note) still counts: it is covered by its own largest leaf.
  const stubOnly = [...new Set(leaves.map(leaf => leaf.sourceId))].filter(id => !large.some(index => leaves[index].sourceId === id))
    .map(id => all.filter(index => leaves[index].sourceId === id).reduce((best, index) => (evidenceOf(leaves[index]) > evidenceOf(leaves[best]) ? index : best)));
  // A material whose leaves are all stubs (eight short recordings in one transcript) is covered by its own largest leaf too: every material the learner chose gets a question.
  const materials = membersByMaterial(leaves, all), picked = new Set([...large, ...stubOnly]);
  const stubMaterials = [...materials.values()].filter(members => !members.some(index => picked.has(index)))
    .map(members => members.reduce((best, index) => (evidenceOf(leaves[index]) > evidenceOf(leaves[best]) ? index : best)));
  const base = level === 'full' ? all : [...new Set([...large, ...stubOnly, ...stubMaterials])].sort((a, b) => a - b);
  if (level !== 'lean') return base;
  // Lean: the most urgent focus tiers and heaviest sections until they hold `share` of the weighted content, then at least one section of every material.
  const byPriority = (a, b) => (tiers[a] ?? 99) - (tiers[b] ?? 99) || weight[b] - weight[a] || a - b;
  const ranked = [...base].sort(byPriority), total = base.reduce((sum, index) => sum + weight[index], 0), chosen = new Set();
  let held = 0;
  for (const index of ranked) { if (held >= total * config.share && chosen.size) break; chosen.add(index); held += weight[index]; }
  for (const members of materials.values()) {
    if (members.some(index => chosen.has(index))) continue;
    chosen.add(members.reduce((best, index) => (byPriority(index, best) < 0 ? index : best)));
  }
  return [...chosen].sort((a, b) => a - b);
}

/** Map(material -> indexes of its leaves among `indexes`), materials in reading order. */
function membersByMaterial(leaves, indexes) {
  const map = new Map();
  for (const index of indexes) { const key = materialOf(leaves[index]); if (!map.has(key)) map.set(key, []); map.get(key).push(index); }
  return map;
}

/** The leaves to keep when the goal affords fewer than `covered`: the highest-priority / heaviest leaf of EACH material first, then the rest in priority order. */
function keepFair(leaves, covered, weight, goal, tiers = []) {
  const byWeight = (a, b) => (tiers[a] ?? 99) - (tiers[b] ?? 99) || weight[b] - weight[a] || a - b;
  const seeds = [...membersByMaterial(leaves, covered).values()].map(members => [...members].sort(byWeight)[0]).sort(byWeight).slice(0, goal);
  const keep = new Set(seeds);
  for (const index of [...covered].sort(byWeight)) { if (keep.size >= goal) break; keep.add(index); }
  return keep;
}

/** The stubs of a plan (leaves that are not must-cover) that share a neighbour's question: Map(stub index -> index of the leaf whose question it shares), the previous leaf of its source else the next. */
function stubShares(leaves, covered, minChars) {
  const shares = new Map(), isCovered = new Set(covered);
  leaves.forEach((leaf, index) => {
    // Only a stub shares: a section the level leaves out on purpose (lean) is not folded into the range of its neighbour.
    if (isCovered.has(index) || evidenceOf(leaf) >= minChars) return;
    for (let at = index - 1; at >= 0 && leaves[at].sourceId === leaf.sourceId; at--) if (isCovered.has(at)) { shares.set(index, at); return; }
    for (let at = index + 1; at < leaves.length && leaves[at].sourceId === leaf.sourceId; at++) if (isCovered.has(at)) { shares.set(index, at); return; }
  });
  return shares;
}

/**
 * The plan of a level for the leaf sections `sections` (reading order; non-leaf sections are ignored) with the model's `weights`.
 * -> { level, goal, leaves, mustCover, quotas: [{ sectionId, quota, reason, shares? }], dropped: [section keys that get no question], capped: string[], perTenK }
 * `capped`: 'total' (the bound of a run), 'sections' (must-cover sections left out), 'source:<id>' (the bound of one source), 'section' (one pass: a section held to one round).
 * `mustCover` is how many sections get a question; `dropped` the must-cover sections the goal or the bounds could not afford (the heaviest are kept).
 */
export function strengthPlan(sections, weights, level = DEFAULT_LEVEL, { goalCount, onePass = false, roundLimit = ROUND_LIMIT } = {}) {
  const chosen = levelOf(level), config = STRENGTH[chosen];
  const leaves = (Array.isArray(sections) ? sections : []).filter(section => section && section.leaf !== false && section.sourceId != null && Number(section.chars) > 0);
  const empty = { level: chosen, goal: 0, leaves: 0, mustCover: 0, quotas: [], dropped: [], capped: [], perTenK: densityOf(chosen, { onePass }), materials: 0 };
  if (!leaves.length) return empty;
  const map = weightMap(weights), keys = leaves.map(keyOfSection), items = keys.map(key => map.get(key));
  const weight = leaves.map((leaf, index) => weightOf(leaf, items[index])), tiers = items.map(item => tierOf(item?.focusTier));
  const chars = leaves.reduce((sum, leaf) => sum + evidenceOf(leaf), 0), capped = [];
  let covered = mustCoverOf(leaves, weight, chosen, tiers);
  // The goal: the density of the level over the material's characters, or the custom total; never above the sanity bound, never below one question per must-cover section.
  const custom = Number.isInteger(goalCount) && goalCount >= 1, wanted = custom ? goalCount : goalOfChars(chars, chosen, { onePass });
  let goal = Math.min(LIMITS.total, Math.max(1, wanted));
  if (goal < wanted) capped.push('total');
  // Every material the learner chose gets at least one question: a custom count below the number of materials is raised to it (the owner's decision of 2026-10-11; the form and the draft say so: `raised`).
  const materials = new Set(covered.map(index => materialOf(leaves[index]))).size;
  let raised = null;
  if (custom && goal < materials && goal < LIMITS.total) { raised = { from: goal, to: Math.min(LIMITS.total, materials) }; goal = raised.to; }
  // A level's density can be below one question per material too (forty short notes at 完整): the level asks one per material at least (its goal is said as it is, nothing to notice).
  else if (!custom && goal < materials) goal = Math.min(LIMITS.total, materials);
  // Too few questions for every must-cover section (a custom count, the sanity bound): the heaviest section of each material keeps its question, then the heaviest of the rest.
  const dropped = [];
  if (covered.length > goal) {
    const keep = keepFair(leaves, covered, weight, goal, tiers);
    dropped.push(...covered.filter(index => !keep.has(index)).map(index => keys[index]));
    covered = covered.filter(index => keep.has(index));
    capped.push('sections');
  }
  goal = Math.max(goal, covered.length);
  // The quotas: one each, then the rest shared by weight within the quota range.
  // One pass: a section asks at most one round's questions, so its slots stay in one round (roundsOf) and none is skipped as covered (the header).
  const roundCap = Math.max(config.minQuota, roundLimit), range = (leaf, one) => config.maxQuota * slotsOf(leaf, config, one);
  const most = leaf => (onePass ? Math.min(range(leaf, true), roundCap) : range(leaf, false));
  const extra = share(covered.map(index => ({ index, weight: weight[index], room: most(leaves[index]) - config.minQuota })), Math.max(0, goal - covered.length * config.minQuota));
  const quota = new Map(covered.map(index => [index, config.minQuota + extra.get(index)]));
  // Said like the other caps: the goal did not fit because a section was held to one round (it would have held more by its range).
  const placed = covered.reduce((sum, index) => sum + quota.get(index), 0);
  if (onePass && placed < goal && covered.some(index => quota.get(index) >= roundCap && range(leaves[index], true) > roundCap)) capped.push('section');
  // The bound per source: the lightest sections give up their extra questions first (never below the minimum).
  const bySource = new Map();
  for (const index of covered) { const id = leaves[index].sourceId; if (!bySource.has(id)) bySource.set(id, []); bySource.get(id).push(index); }
  for (const [id, members] of bySource) {
    let sum = members.reduce((acc, index) => acc + quota.get(index), 0);
    if (sum <= LIMITS.perSource) continue;
    capped.push(`source:${id}`);
    const order = [...members].sort((a, b) => (tiers[b] ?? 99) - (tiers[a] ?? 99) || weight[a] - weight[b] || b - a);
    // Pass after pass until the source is within its bound (a section may hold more than `maxQuota`: a long one, or up to a round in one pass), or every section is at its minimum.
    for (let moved = true; sum > LIMITS.perSource && moved;) {
      moved = false;
      for (const index of order) { if (sum <= LIMITS.perSource) break; if (quota.get(index) > config.minQuota) { quota.set(index, quota.get(index) - 1); sum -= 1; moved = true; } }
    }
  }
  const median = (() => { const sorted = covered.map(index => evidenceOf(leaves[index])).sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)] || 0; })();
  const sharing = stubShares(leaves, covered, config.minChars), sharedBy = new Map();
  for (const [stub, host] of sharing) { if (!sharedBy.has(host)) sharedBy.set(host, []); sharedBy.get(host).push(keys[stub]); }
  const quotas = covered.map(index => {
    const value = quota.get(index), importance = importanceOf(items[index]);
    const reason = value <= config.minQuota ? 'floor' : importance >= 4 ? 'important' : evidenceOf(leaves[index]) >= median * 1.5 ? 'long' : 'share';
    return { sectionId: keys[index], quota: value, reason, ...(sharedBy.has(index) ? { shares: sharedBy.get(index) } : {}) };
  });
  const total = quotas.reduce((sum, item) => sum + item.quota, 0);
  return { level: chosen, goal: total, leaves: leaves.length, mustCover: covered.length, quotas, dropped, capped, perTenK: Math.round(total / Math.max(1, chars) * 100000) / 10,
    materials, ...(raised ? { raised } : {}) };
}

/** The quotas of a plan: [{ sectionId, quota, reason }], reading order, adding up to the goal. */
export const quotasFor = (sections, weights, level, options) => strengthPlan(sections, weights, level, options).quotas;

/* ---------- assignments and rounds ---------- */

/**
 * What a planning call is given: one assignment per section that gets questions, { key, sectionId, sourceId, start, end, quota, title?, reason, weight, shares? }. The range is the section's
 * own text, widened over the stubs that share its question. `weights` as strengthPlan reads them; `sections` the same leaves the plan was made from.
 */
export function assignmentsOf(plan, sections, weights) {
  const map = weightMap(weights), byKey = new Map((Array.isArray(sections) ? sections : []).map(section => [keyOfSection(section), section])), per = STRENGTH[plan.level].maxQuota;
  return plan.quotas.flatMap(({ sectionId, quota, reason, shares = [] }) => {
    const section = byKey.get(sectionId);
    if (!section) return [];
    const own = [section, ...shares.map(key => byKey.get(key)).filter(Boolean)];
    const item = map.get(sectionId);
    const start = Math.min(...own.map(part => part.start)), end = Math.max(...own.map(part => part.end)), weight = weightOf(section, item);
    const base = { sectionId, sourceId: section.sourceId, material: materialOf(section), reason, ...(section.title ? { title: section.title } : {}),
      ...(shares.length ? { shares } : {}), ...(Number.isInteger(item?.focusTier) ? { focusTier: item.focusTier } : {}) };
    // A quota above what one planning call answers is cut into slots of the section, each with its own range (the questions of the slots add up to the quota).
    const slots = Math.max(1, Math.ceil(quota / per));
    if (slots === 1) return [{ key: sectionId, ...base, start, end, quota, weight }];
    return Array.from({ length: slots }, (_, index) => ({ key: `${sectionId}~${index + 1}`, ...base, start: start + Math.floor((end - start) * index / slots), end: start + Math.floor((end - start) * (index + 1) / slots),
      quota: Math.floor(quota / slots) + (index < quota % slots ? 1 : 0), weight: weight / slots, slot: index + 1 }));
  });
}

/**
 * The assignments of a plan grouped into rounds of at most `limit` questions (the generation limit of one round). ROUND 1 first gives every material one section, its heaviest (the owner's
 * decision of 2026-10-11: a first round that held 2 of 30 sections, or 2 of 8 recordings, is no first look at what was chosen); a material whose heaviest section does not fit any more is given the
 * heaviest of its sections that does. Then the heaviest sections (ties in reading order) while they fit; a material that found no room in round 1 opens round 2. The slots of one section stay in one
 * round when they fit in one. Within a round the assignments are in reading order. -> [{ round, questions, assignments }]
 */
export function roundsOf(assignments, { limit = ROUND_LIMIT } = {}) {
  const order = new Map(assignments.map((assignment, index) => [assignment.key, index]));
  // The units of packing: a section (its slots together), or each slot of a section larger than a round.
  const bySection = new Map();
  for (const assignment of assignments) { const id = assignment.sectionId ?? assignment.key; if (!bySection.has(id)) bySection.set(id, []); bySection.get(id).push(assignment); }
  const units = [...bySection.values()].flatMap(list => {
    const quota = list.reduce((sum, item) => sum + item.quota, 0);
    const unit = items => ({ items, quota: items.reduce((sum, item) => sum + item.quota, 0), weight: items.reduce((sum, item) => sum + (Number(item.weight) || 0), 0),
      focusTier: Math.min(...items.map(item => tierOf(item.focusTier))), at: order.get(items[0].key), material: items[0].material ?? materialOf(items[0]) });
    return quota <= limit ? [unit(list)] : list.map(item => unit([item]));
  });
  const heavier = (a, b) => a.focusTier - b.focusTier || b.weight - a.weight || a.at - b.at;
  const materials = new Map();
  for (const unit of units) { if (!materials.has(unit.material)) materials.set(unit.material, []); materials.get(unit.material).push(unit); }
  let first = [], taken = new Set(), late = [], room = limit;
  const seeds = [...materials.values()].map(list => [...list].sort(heavier)).sort((a, b) => heavier(a[0], b[0]));
  for (const list of seeds) {
    const pick = list.find(unit => unit.quota <= room);
    if (pick) { first.push(pick); taken.add(pick); room -= pick.quota; } else late.push(list[0]);
  }
  // The seeds do not all fit (eight recordings whose sections hold 4 questions each, in a round of 30): while there are no more materials than questions in a round, each seed is asked for its
  // share of the round (at least one), the heaviest getting their full quota back first. A seed asked for fewer than its quota keeps that number (`trimmed`): the section has its question once the
  // round is done, and what it was not asked for is never asked later (coverage is per section), so the plan is made smaller by it (lib/coverage-plan.js), never quietly bigger than what runs.
  if (late.length && seeds.length <= limit) {
    const share = Math.max(1, Math.floor(limit / seeds.length)), chosen = seeds.map(list => list[0]), quotas = chosen.map(unit => Math.min(unit.quota, share));
    let left = limit - quotas.reduce((sum, value) => sum + value, 0);
    for (let index = 0; index < chosen.length && left > 0; index++) { const add = Math.min(left, chosen[index].quota - quotas[index]); quotas[index] += add; left -= add; }
    first = chosen.map((unit, index) => (quotas[index] === unit.quota ? unit : trimUnit(unit, quotas[index])));
    taken = new Set(chosen); late = []; room = left;
  }
  // A first round with no seed at all (the heaviest section alone is more than a round) still starts with it.
  if (!first.length && late.length) { const unit = late.shift(); first.push(unit); taken.add(unit); room -= unit.quota; }
  // After the seeds, the heaviest first. Next fit: a round is closed once the next does not fit, so the rounds stay in the order of the weights.
  const rest = units.filter(unit => !taken.has(unit) && !late.includes(unit)).sort(heavier);
  let at = 0, current = null;
  // A material that found no room in round 1 closes it and opens round 2.
  if (!late.length) while (at < rest.length && rest[at].quota <= room) { first.push(rest[at]); room -= rest[at].quota; at += 1; }
  const rounds = [{ round: 1, questions: limit - room, assignments: first.flatMap(unit => unit.items) }];
  for (const unit of [...late, ...rest.slice(at)]) {
    if (!current || current.questions + unit.quota > limit) { current = { round: rounds.length + 1, questions: 0, assignments: [] }; rounds.push(current); }
    current.assignments.push(...unit.items);
    current.questions += unit.quota;
  }
  for (const round of rounds) round.assignments.sort((a, b) => order.get(a.key) - order.get(b.key));
  return rounds.filter(round => round.assignments.length);
}

/** A unit asked for fewer questions than its quota: its slots in order, each up to what is left (a slot left with none is not asked: the section is covered by the others). */
function trimUnit(unit, quota) {
  let left = quota;
  const items = unit.items.flatMap(item => { const take = Math.min(item.quota, left); left -= take; return take > 0 ? [{ ...item, quota: take, trimmed: item.quota }] : []; });
  return { ...unit, items, quota };
}

/** The plan with the quotas its rounds really ask (a seed of round 1 asked for fewer than its quota, roundsOf), and the assignments of the rounds: { plan, assignments } as they run. */
export function planOfRounds(plan, assignments, rounds) {
  if (!rounds.some(round => round.assignments.some(item => item.trimmed))) return { plan, assignments };
  const order = new Map(assignments.map((item, index) => [item.key, index])), asked = rounds.flatMap(round => round.assignments).sort((a, b) => order.get(a.key) - order.get(b.key));
  const bySection = new Map();
  for (const item of asked) bySection.set(item.sectionId, (bySection.get(item.sectionId) || 0) + item.quota);
  const quotas = plan.quotas.map(item => (bySection.has(item.sectionId) && bySection.get(item.sectionId) !== item.quota ? { ...item, quota: bySection.get(item.sectionId), ...(bySection.get(item.sectionId) <= 1 ? { reason: 'floor' } : {}) } : item));
  const goal = quotas.reduce((sum, item) => sum + item.quota, 0);
  return { plan: { ...plan, quotas, goal, trimmed: plan.goal - goal }, assignments: asked };
}
