import { STRENGTH, levelOf } from '../coverage-levels.js';

/* Pure deterministic Round-1 knowledge-point quota & span allocation:
   Pass 1 (section-floor): one highest-priority point per represented section so every Round-1 section keeps >= 1 question.
   Pass 2 (point): breadth-first 1 question per remaining uncovered point.
   Pass 3 (large): boost large points (>= POINT_LIMITS.largeItems) up to baseQuota.
   Pass 4 (share): largest-remainder weighted surplus up to each point's verified-evidence capacity (capped by STRENGTH[level].maxQuota). */

/** @typedef {{sectionKey: string, sourceId: string, start: number, end: number, places: number}} PointSpan */
/** @typedef {{id: string, title: string, items: number, dependents: number, baseQuota: number,
 *   spans?: readonly PointSpan[], order?: number, focusTier?: number, sectionWeight?: number, prereqIds?: readonly string[]}} KnowledgePoint */
/** @typedef {KnowledgePoint & {order: number, spans: PointSpan[], sectionKey: string,
 *   chars: number, focusTier: number, sectionWeight: number, capacity: number}} PreparedPoint */
/** @typedef {{focusTier?: number, weight?: number}} SectionWeight */
/** @typedef {{sectionKeys?: ReadonlySet<string> | readonly string[], sectionMeta?: ReadonlyMap<string, SectionWeight>}} AllocationScope */
/** @typedef {'section-floor' | 'point' | 'large' | 'share'} QuotaReason */
/** @typedef {{key: string, sectionId: string, sourceId: string, start: number, end: number,
 *   quota: number, title: string, pointId: string}} PointAssignment */
/**
 * @template Key, Data
 * @typedef {Data & {key: Key, weight: number, room: number, cmp: (other: Data & {key: Key}) => number}} ShareEntry
 */

export const TIER_DEFAULT = 99;
/** @param {string} a @param {string} b */
export const compareText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** Deterministic priority: focus tier, transitive dependents, item count, section weight, verified chars, outline reading order, id.
 * @param {PreparedPoint} a @param {PreparedPoint} b
 */
export function comparePoints(a, b) {
  return (a.focusTier - b.focusTier)
    || (b.dependents - a.dependents)
    || (b.items - a.items)
    || (b.sectionWeight - a.sectionWeight)
    || (b.chars - a.chars)
    || (a.order - b.order)
    || compareText(a.id, b.id);
}

/** Largest-remainder integer sharing of `total` over `entries` without exceeding each entry's room.
 * @template Key, Data
 * @param {readonly ShareEntry<Key, Data>[]} entries @param {number} total
 */
export function shareUnits(entries, total) {
  const given = new Map(entries.map(entry => [entry.key, 0]));
  /** @param {Key} key */
  const givenTo = key => given.get(key) ?? 0;
  let left = total;
  for (let pass = 0; left > 0 && pass < 64; pass++) {
    const open = entries.filter(entry => givenTo(entry.key) < entry.room);
    if (!open.length) break;
    const sum = open.reduce((acc, entry) => acc + entry.weight, 0) || 1;
    const ideal = open.map(entry => ({ entry, raw: entry.weight / sum * left }));
    let used = 0;
    for (const { entry, raw } of ideal) {
      const add = Math.min(Math.floor(raw), entry.room - givenTo(entry.key));
      given.set(entry.key, givenTo(entry.key) + add);
      used += add;
    }
    left -= used;
    if (left <= 0) break;
    const rem = ideal.map(({ entry, raw }) => ({ entry, rest: raw - Math.floor(raw) }))
      .filter(({ entry }) => givenTo(entry.key) < entry.room)
      .sort((a, b) => (b.rest - a.rest) || a.entry.cmp(b.entry));
    for (const { entry } of rem) { if (left <= 0) break; given.set(entry.key, givenTo(entry.key) + 1); left -= 1; }
  }
  return { given, left };
}

/** Normalize points for allocation inside `sectionKeys`, computing primary section, capacity, and priority signals.
 * @param {readonly KnowledgePoint[] | null | undefined} points
 * @param {AllocationScope & {maxPerPoint: number}} scope
 * @returns {PreparedPoint[]}
 */
function preparePoints(points, { maxPerPoint, sectionKeys, sectionMeta }) {
  /** @type {ReadonlySet<string> | null} */
  const allowed = sectionKeys instanceof Set ? sectionKeys : Array.isArray(sectionKeys) ? new Set(sectionKeys) : null;
  /** @type {readonly KnowledgePoint[]} */
  const rows = Array.isArray(points) ? points : [];
  return rows.flatMap((point, index) => {
    const spans = (point?.spans || []).filter(span => (!allowed || allowed.has(span.sectionKey)) && span.end > span.start);
    if (!spans.length) return [];
    const sectionKey = spans[0].sectionKey;
    const places = spans.reduce((sum, span) => sum + Math.max(1, Number(span.places) || 1), 0);
    const chars = spans.reduce((sum, span) => sum + (span.end - span.start), 0);
    const focusTier = Math.min(...spans.map(span => sectionMeta?.get(span.sectionKey)?.focusTier ?? point.focusTier ?? TIER_DEFAULT));
    const sectionWeight = Math.max(...spans.map(span => sectionMeta?.get(span.sectionKey)?.weight ?? point.sectionWeight ?? 0));
    return [{ ...point, order: typeof point.order === 'number' && Number.isInteger(point.order) ? point.order : index, spans, sectionKey, chars, focusTier, sectionWeight,
      capacity: Math.max(1, Math.min(maxPerPoint, places)) }];
  });
}

/** Deterministically allocate `budget` questions across knowledge points: section floor -> breadth-first -> large points -> weighted surplus.
 * @param {readonly KnowledgePoint[] | null | undefined} points @param {unknown} budget
 * @param {AllocationScope & {level?: unknown}} [options]
 */
export function allocatePointQuotas(points, budget, { level = 'standard', sectionKeys, sectionMeta } = {}) {
  const total = Math.max(0, Math.floor(Number(budget) || 0));
  const maxPerPoint = STRENGTH[levelOf(level)].maxQuota;
  const prepared = preparePoints(points, { maxPerPoint, sectionKeys, sectionMeta });
  if (!prepared.length || !total) return { allocations: [], remaining: total };
  const quota = new Map(prepared.map(point => [point.id, 0]));
  /** @type {Map<string, QuotaReason>} */
  const reason = new Map();
  /** @param {string} id */
  const quotaOf = id => quota.get(id) ?? 0;
  let remaining = total;

  // Pass 1: one highest-priority point per represented section.
  /** @type {Map<string, PreparedPoint[]>} */
  const bySection = new Map();
  for (const point of prepared) {
    const group = bySection.get(point.sectionKey);
    if (group) group.push(point);
    else bySection.set(point.sectionKey, [point]);
  }
  const sectionBest = [...bySection.values()].map(list => [...list].sort(comparePoints)[0]).sort(comparePoints);
  for (const point of sectionBest) {
    if (remaining <= 0) break;
    quota.set(point.id, 1); reason.set(point.id, 'section-floor'); remaining -= 1;
  }

  // Pass 2: breadth-first across every still-uncovered knowledge point.
  for (const point of [...prepared].filter(item => !quotaOf(item.id)).sort(comparePoints)) {
    if (remaining <= 0) break;
    quota.set(point.id, 1); reason.set(point.id, 'point'); remaining -= 1;
  }

  // Pass 3: boost large points up to their baseQuota (within capacity).
  if (remaining > 0) {
    for (const point of [...prepared].filter(item => quotaOf(item.id) < Math.min(item.baseQuota, item.capacity)).sort(comparePoints)) {
      if (remaining <= 0) break;
      const add = Math.min(remaining, Math.min(point.baseQuota, point.capacity) - quotaOf(point.id));
      quota.set(point.id, quotaOf(point.id) + add); reason.set(point.id, 'large'); remaining -= add;
    }
  }

  // Pass 4: largest-remainder surplus sharing up to each point's sustainable capacity.
  if (remaining > 0) {
    /** @type {ShareEntry<string, {point: PreparedPoint}>[]} */
    const entries = prepared.filter(point => quotaOf(point.id) < point.capacity).map(point => ({
      key: point.id, point, room: point.capacity - quotaOf(point.id),
      weight: Math.max(1, point.items) * (1 + Math.min(point.dependents, 5) * 0.15),
      cmp: other => comparePoints(point, other.point),
    }));
    const { given, left } = shareUnits(entries, remaining);
    for (const [id, add] of given) if (add > 0) { quota.set(id, quotaOf(id) + add); reason.set(id, 'share'); }
    remaining = left;
  }

  const allocations = prepared.filter(point => quotaOf(point.id) > 0)
    .sort((a, b) => (a.order - b.order) || compareText(a.id, b.id))
    .map(point => ({ point, quota: quotaOf(point.id), reason: reason.get(point.id) || 'point' }));
  return { allocations, remaining };
}

/** Turn one allocated knowledge point into 1+ assignments (splitting across distinct verified spans when quota > 1).
 * @param {Pick<KnowledgePoint, 'id' | 'title' | 'spans'>} point @param {number} quota @param {ReadonlyMap<string, number>} [sectionOrder]
 * @returns {PointAssignment[]}
 */
export function assignmentsForPoint(point, quota, sectionOrder) {
  const spans = point.spans || [];
  if (!spans.length || !(quota > 0)) return [];
  /** @param {PointSpan} span @param {number} q @param {number} slot @returns {PointAssignment} */
  const make = (span, q, slot) => ({ key: slot === 0 ? `point:${point.id}` : `point:${point.id}~${slot + 1}`,
    sectionId: span.sectionKey, sourceId: span.sourceId, start: span.start, end: span.end, quota: q, title: point.title, pointId: point.id });
  if (quota === 1 || spans.length === 1) return [make(spans[0], quota, 0)];
  const counts = new Map(spans.map((_, index) => [index, 0]));
  /** @param {number} index */
  const countAt = index => counts.get(index) ?? 0;
  let left = quota;
  for (let i = 0; i < spans.length && left > 0; i++) { counts.set(i, 1); left -= 1; }
  if (left > 0) {
    /** @type {ShareEntry<number, object>[]} */
    const entries = spans.map((span, index) => ({ key: index, room: Math.max(0, Math.max(1, span.places) - countAt(index)),
      weight: Math.max(1, span.places), cmp: /** @param {{key: number}} other */ other => index - other.key })).filter(entry => entry.room > 0);
    const { given, left: after } = shareUnits(entries, left);
    for (const [index, add] of given) counts.set(index, countAt(index) + add);
    left = after;
    for (let i = 0; left > 0; i = (i + 1) % spans.length) { counts.set(i, countAt(i) + 1); left -= 1; }
  }
  return spans.map((span, index) => ({ span, q: countAt(index) })).filter(item => item.q > 0)
    .sort((a, b) => ((sectionOrder?.get(a.span.sectionKey) ?? 0) - (sectionOrder?.get(b.span.sectionKey) ?? 0)) || (a.span.start - b.span.start))
    .map((item, slot) => make(item.span, item.q, slot));
}
