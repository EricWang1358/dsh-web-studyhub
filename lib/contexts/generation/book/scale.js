import { createTextMeasure } from '../../../token-estimate.js';
import { EXEMPLAR_CHARS, REPAIR_ROUNDS, SAMPLE_FROM } from './constants.js';
import { planConfusables } from './confusables/plan.js';
import { planKit } from './kit/plan.js';
import { bookSteps } from './plan-parts.js';
import { CHARS_PER_ITEM, addTokens, pointsOfChars, writeTokensOf } from '../outline/estimate.js';
import { CLUSTER_ITEMS, INTRO_ASK_LONG } from '../outline/constants.js';

/* The scale of a review book build before it starts (#708, #773): the points it would write (of the picked chapters, else the whole book; a point kept as it is
   costs nothing), its calls, the material those calls read, and what they write (thinking included at the high end: outline/constants.js OUTPUT_PER_CALL), from
   the same plan of the points the build makes (book/work.js). Every unit of a point is written once and reviewed; one that fails is repaired and reviewed again,
   at most REPAIR_ROUNDS times: the low end is a write and a review a unit, the high end every repair. The inventory still to read, the exam notes, the answer kit's
   calls (kit/plan.js) and the comparisons of the confusable pairs the cards the book holds now still lack (confusables/plan.js; a point still to be written brings
   its cards, and pairs, only once written) are counted as planned. Prompts are extra; a big build measures real runs with its sample (book/estimate.js). Tokens as
   the repo measures text (lib/token-estimate.js); no prices anywhere. Pure. */

/** The calls of one unit's chain: a write and a review at the low end, every repair round (a repair and a review again) at the high end. */
export const CHAIN_LOW = 2;
const CHAIN_HIGH = CHAIN_LOW + 2 * REPAIR_ROUNDS;
const unitText = unit => unit.segments.map(segment => segment.text).join('\n');
const callText = call => call.ranges.flatMap(range => range.pieces.map(piece => piece.text)).join('\n');
const sum = (list, side, times = 1) => list.reduce((total, one) => total + one[side] * times, 0);

/**
 * @param plan the build's plan (book/plan.js planBook); `work` its points as bookWork plans them on the outline as it is.
 * @returns { points, chapters, sample, calls: { low, high }, readTokens: { low, high }, writeTokens: { low, high }, totalTokens: { low, high } }
 */
export function bookScale(plan, work) {
  const measure = createTextMeasure(), steps = bookSteps(plan.parts), items = steps.write ? work.items.filter(item => item.mode !== 'keep') : [];
  const units = items.flatMap(item => item.units);
  const preview = plan.sample?.preview;
  const pairs = steps.confusables && !preview
    ? planConfusables(work.items, { language: plan.language, previous: plan.previous?.courseNotes.confusables }).batches.length : 0;
  const kit = steps.kit && !preview ? planKit(work, plan)?.batches.length ?? 0 : 0;
  const fixed = plan.inventory.calls.length + (steps.exam ? work.examBatches.length : 0) + kit + pairs;
  const read = plan.inventory.calls.map(call => measure.body(callText(call))), each = units.map(unit => measure.body(unitText(unit)));
  const calls = { low: fixed + CHAIN_LOW * units.length, high: fixed + CHAIN_HIGH * units.length };
  const readTokens = { low: sum(read, 'low') + sum(each, 'low', CHAIN_LOW), high: sum(read, 'high') + sum(each, 'high', CHAIN_HIGH) };
  const writeTokens = writeTokensOf(units.length * EXEMPLAR_CHARS + fixed * INTRO_ASK_LONG, plan.language, calls.high);
  const sample = preview ? !!plan.sample.pick : !!plan.sample && items.length >= SAMPLE_FROM;
  return { points: items.length, chapters: plan.chapters?.length ?? null, sample, inventory: plan.inventory.calls.length,
    calls, readTokens, writeTokens, totalTokens: addTokens(readTokens, writeTokens) };
}

/**
 * The scale of a build BY CHAPTERS that adds chapters (custom plan S2, mode 'part') before it starts: their points are not known until their outline is made, so they
 * are counted from the chapters' characters (outline/estimate.js pointsOfChars, `rough`); the inventory of their pages exactly (the calls the plan makes), and the
 * grouping (a cluster call per CLUSTER_ITEMS items, one order call). A point is a write and a review at the low end, every repair at the high end.
 */
export function partScale(plan) {
  const measure = createTextMeasure(), steps = bookSteps(plan.parts), byId = new Map((plan.state.sources || []).map(source => [source.id, source]));
  const docs = new Map(plan.documents.map(doc => [doc.key, doc])), adds = plan.part.adds;
  const chars = adds.reduce((total, row) => total + (row.chars || 0), 0), points = steps.write ? adds.reduce((total, row) => total + pointsOfChars(row.chars || 0), 0) : 0;
  const text = adds.flatMap(row => row.sourceIds ?? docs.get(row.doc)?.sourceIds ?? []).map(id => byId.get(id)?.text ?? '').join('\n');
  const outline = adds.length ? Math.ceil(chars / CHARS_PER_ITEM / CLUSTER_ITEMS) + 1 : 0, fixed = plan.inventory.calls.length + outline, own = measure.body(text);
  const read = plan.inventory.calls.map(call => measure.body(callText(call)));
  const calls = { low: fixed + CHAIN_LOW * points, high: fixed + CHAIN_HIGH * points };
  const readTokens = { low: sum(read, 'low') + (points ? own.low * CHAIN_LOW : 0), high: sum(read, 'high') + (points ? own.high * CHAIN_HIGH : 0) };
  const writeTokens = writeTokensOf(points * EXEMPLAR_CHARS + fixed * INTRO_ASK_LONG, plan.language, calls.high);
  return { points, chapters: plan.chapters?.length ?? adds.length, sample: !!plan.sample && points >= SAMPLE_FROM, inventory: plan.inventory.calls.length, rough: true,
    calls, readTokens, writeTokens, totalTokens: addTokens(readTokens, writeTokens) };
}
