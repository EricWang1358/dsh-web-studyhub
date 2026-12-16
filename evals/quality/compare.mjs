import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { generateDeck, parseJson } from '../../lib/generation.js';
import { stageRequest } from '../../lib/prompt-order.js';
import { citationCheck } from '../../lib/quote-match.js';
import { locateQuote } from '../../lib/quote-locate.js';
import { optionsProblem, sameText } from '../../lib/one-pass/checks.js';
import { writePrompts } from '../../lib/one-pass/prompts.js';
import { pageFor } from '../golden/coordinates.mjs';
import { citationMetrics } from './judge.mjs';

export const ARMS = ['batch', 'one-pass', 'one-pass-hard'];
const smokeIds = [
  'math-limit-001', 'computer-binary-search-001', 'physics-ohms-law-002', 'humanities-industrial-revolution-001',
  'math-limit-005', 'computer-binary-search-005', 'physics-ohms-law-005', 'humanities-industrial-revolution-005',
  'math-pythagorean-theorem-003', 'computer-big-o-notation-009', 'physics-maxwells-equations-005', 'humanities-renaissance-002',
  'math-fourier-transform-005', 'computer-hash-table-005', 'physics-newtons-laws-of-motion-005', 'humanities-silk-road-005',
  'math-limit-010', 'computer-binary-search-010', 'physics-ohms-law-010', 'humanities-industrial-revolution-010',
];
const golden = new URL('../golden/', import.meta.url);

async function readFixture(name) {
  return JSON.parse(await readFile(new URL(name, golden), 'utf8'));
}

export async function loadInputs(subset) {
  const [{ sources }, { targets }] = await Promise.all([readFixture('sources.json'), readFixture('targets.json')]);
  const byId = new Map(targets.map(target => [target.id, target]));
  const chosen = subset === 'full' ? targets : smokeIds.map(id => byId.get(id));
  if (byId.size !== targets.length || chosen.some(target => !target)) throw new Error('Invalid frozen fixture IDs.');
  const documents = await Promise.all(sources.map(async source => {
    const bytes = await readFile(new URL(source.file, golden));
    const text = bytes.toString('utf8');
    if (createHash('sha256').update(bytes).digest('hex') !== source.sha256 || text.length !== source.charCount)
      throw new Error('Golden source differs from its recorded hash or length.');
    return [source.id, { ...source, text }];
  }));
  const sourceById = new Map(documents);
  const samples = chosen.map(target => {
    const source = sourceById.get(target.sourceId);
    const text = source?.text.slice(target.charStart, target.charEnd);
    if (!text || text !== target.text) throw new Error('Invalid golden target span.');
    return { target, source: { id: source.id, title: source.title, text }, manifest: source };
  });
  return { samples, sources };
}

function objectOf(text, strict = false) {
  try { return strict ? JSON.parse(text) : parseJson(text); }
  catch { return null; }
}

const textField = (card, key) => typeof card?.[key] === 'string' && card[key].trim().length > 0;
const optionsShape = option => textField(option, 'text') && typeof option.correct === 'boolean' && textField(option, 'explanation');
const stagedQuizFields = ['id', 'targetId', 'topic', 'prompt', 'hint', 'explanation', 'misconception'];

function authorSchema(value, onePass) {
  const cards = onePass ? value?.cards : value?.deck?.cards;
  if (!Array.isArray(cards)) return false;
  // The staged quiz author supplies the envelope and prose. The answer blueprint supplies kind and options.
  if (!onePass) return Object.keys(value).length === 1 && Object.keys(value.deck).length === 2 && textField(value.deck, 'title')
    && cards.every(card => stagedQuizFields.every(key => textField(card, key)) && Object.keys(card).length === stagedQuizFields.length);
  return cards.every(card => ['prompt', 'hint', 'explanation', 'quote', 'objective', 'section'].every(key => textField(card, key))
    && Array.isArray(card.options) && card.options.length >= 3 && card.options.every(optionsShape));
}

function authorCheck(text, onePass) {
  return {
    schemaOriginalValid: authorSchema(objectOf(text, true), onePass),
    schemaRepairedValid: authorSchema(objectOf(text), onePass),
  };
}

function locatedPrediction(sample, ref) {
  const validRef = ref?.sourceId === sample.source.id && citationCheck([sample.source], ref, { locate: false }).ok;
  const found = validRef ? locateQuote(sample.source.text, ref.quote, { approx: false }) : null;
  const base = { targetId: sample.target.id, sourceId: ref?.sourceId, eligible: true };
  if (!found) return base;
  const { charStart: offset } = sample.target;
  const charStart = found.start + offset, charEnd = found.end + offset;
  return {
    ...base, charStart, charEnd,
    page: pageFor(sample.manifest.pageBreaks, charStart),
    pageEnd: pageFor(sample.manifest.pageBreaks, charEnd - 1),
  };
}

function inspectOnePass(cards, sample, seenObjectives, seenQuotes) {
  const accepted = [], dropped = [];
  for (const card of cards) {
    const ref = { sourceId: sample.source.id, quote: card?.quote };
    const quote = sameText(card?.quote), objective = sameText(card?.objective);
    let reason;
    if (!authorSchema({ cards: [card] }, true)) reason = 'shape';
    else if (optionsProblem(card.options)) reason = 'options';
    else if (locatedPrediction(sample, ref).charStart === undefined) reason = 'quote';
    else if (!objective || seenObjectives.has(objective) || seenQuotes.has(quote)) reason = 'duplicate';
    else if (accepted.length) reason = 'over-quota';
    if (reason) { dropped.push(reason); continue; }
    seenObjectives.add(objective);
    seenQuotes.add(quote);
    accepted.push(card);
  }
  return { accepted, dropped };
}

/** The same references for offline review and aggregate scoring, including a missing citation. */
export function cardEvidence(sample, card, onePass) {
  const refs = onePass ? [{ sourceId: sample.source.id, quote: card?.quote }] : card?.citations;
  return (Array.isArray(refs) && refs.length ? refs : [null]).map(ref => ({
    quote: typeof ref?.quote === 'string' ? ref.quote : '',
    prediction: locatedPrediction(sample, ref),
  }));
}

function scoredAttempt(sample, cards, refused, onePass) {
  return cards.length
    ? cards.flatMap(card => cardEvidence(sample, card, onePass).map(ref => ref.prediction))
    : [{ targetId: sample.target.id, refused }];
}

function row(sample, cards, outcome, wallMs, calls, extra = {}) {
  return { id: sample.target.id, cards, outcome, wallMs, calls, ...extra };
}

async function batchAttempt(sample, request, complete, signal) {
  const started = performance.now();
  const calls = [];
  try {
    const deck = await generateDeck(async (system, prompt) => {
      const prepared = stageRequest(system, prompt);
      const text = await complete(prepared.system, prepared.prompt, { arm: 'batch', id: sample.target.id });
      if (system.startsWith('You author')) calls.push(authorCheck(text, false));
      return text;
    }, { ...request, signal });
    return row(sample, deck.cards, deck.cards.length ? 'generated' : 'unresolved', performance.now() - started, calls);
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    const outcome = error?.planRefused && String(error.message).trim().toLowerCase() === 'insufficient evidence'
      ? 'refused' : 'unresolved';
    return row(sample, [], outcome, performance.now() - started, calls);
  }
}

async function onePassAttempt(sample, request, complete, seenObjectives, seenQuotes) {
  const started = performance.now();
  const label = 'S1';
  const { system, prompt } = writePrompts(request, [{
    label, title: sample.source.title, quota: 1, pieces: [{ ...sample.source, section: label }],
  }]);
  const prepared = stageRequest(system, prompt);
  const text = await complete(prepared.system, prepared.prompt, { arm: 'one-pass', id: sample.target.id });
  const writeMs = performance.now() - started;
  const value = objectOf(text);
  const cards = Array.isArray(value?.cards) ? value.cards : [];
  const calls = [authorCheck(text, true)];
  const refused = Array.isArray(value?.cards) && !cards.length;
  const outcome = cards.length ? 'generated' : refused ? 'refused' : 'unresolved';
  const { accepted, dropped } = inspectOnePass(cards, sample, seenObjectives, seenQuotes);
  return [
    row(sample, cards, outcome, writeMs, calls),
    row(sample, accepted, accepted.length ? 'generated' : refused ? 'refused' : cards.length ? 'filtered' : 'unresolved',
      performance.now() - started, calls, { dropped, authoredCards: cards.length }),
  ];
}

export function startComparison(samples, arms, previous) {
  const runs = Object.fromEntries(arms.map(arm => [arm, [...(previous?.[arm] ?? [])]]));
  const seenObjectives = new Set(), seenQuotes = new Set();
  for (const [index, row] of (runs['one-pass-hard'] ?? []).entries()) {
    const { dropped } = inspectOnePass(row.cards, samples[index], seenObjectives, seenQuotes);
    if (dropped.length) throw new Error('Saved hard-arm cards do not pass the original deterministic checks.');
  }
  return { runs, seenObjectives, seenQuotes };
}

export async function compare({ samples, sources }, { arms, call, signal, initialRuns, onSample = () => {} }) {
  const { runs, seenObjectives, seenQuotes } = startComparison(samples, arms, initialRuns);
  const paired = !!(runs['one-pass'] || runs['one-pass-hard']);
  const start = Math.min(...Object.values(runs).map(rows => rows.length));
  let stopped = null;
  for (const sample of samples.slice(start)) {
    const request = { count: 1, kind: 'quiz', language: 'en', sources: [sample.source] };
    // Alternate which model arm goes first to avoid giving one arm every first request.
    const order = (runs.batch?.length ?? 0) % 2 ? ['batch', 'one-pass'] : ['one-pass', 'batch'];
    try {
      for (const arm of order) {
        signal.throwIfAborted();
        if (arm === 'batch' && runs.batch) runs.batch.push(await batchAttempt(sample, request, call, signal));
        if (arm === 'one-pass' && paired) {
          const [raw, hard] = await onePassAttempt(sample, request, call, seenObjectives, seenQuotes);
          runs['one-pass']?.push(raw);
          runs['one-pass-hard']?.push(hard);
        }
      }
      onSample(sample.target.id);
    } catch (error) {
      if (!signal.aborted) throw error;
      stopped = { code: signal.reason.code ?? 'cancelled', id: sample.target.id };
      break;
    }
  }
  // Score only the common completed prefix if a budget stop interrupted the paired run.
  const size = Math.min(...Object.values(runs).map(rows => rows.length));
  const summary = Object.fromEntries(Object.entries(runs).map(([arm, rows]) => {
    const common = rows.slice(0, size);
    const useOnePass = arm !== 'batch';
    const wallTimes = common.map(item => item.wallMs).sort((a, b) => a - b);
    const predictions = common.flatMap((item, index) => [
      ...scoredAttempt(samples[index], item.cards, item.outcome === 'refused', useOnePass),
      ...item.calls,
    ]);
    return [arm, {
      attempts: rows.length,
      p95WallMs: wallTimes.length ? wallTimes[Math.ceil(wallTimes.length * 0.95) - 1] : null,
      usableCards: common.reduce((count, item, index) => {
        const sample = samples[index];
        if (!sample.target.eligible) return count;
        return count + item.cards.filter(card => !optionsProblem(card?.options)
          && scoredAttempt(sample, [card], false, useOnePass).some(ref => ref.charStart !== undefined)).length;
      }, 0),
      metrics: citationMetrics({ sources, targets: samples.slice(0, size).map(sample => sample.target), predictions }),
      rows,
    }];
  }));
  return { matchedSamples: size, stopped, arms: summary };
}
