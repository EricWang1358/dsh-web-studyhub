// Offline manual calibration for the frozen citation-quality evaluation. No provider or library access.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cardEvidence, loadInputs } from './compare.mjs';
import { citationMetrics, DEFAULT_OVERLAP, spanOverlap } from './judge.mjs';

const SIZE = 30;
const THRESHOLDS = [0.25, DEFAULT_OVERLAP, 0.75];
const LABELS = ['supported', 'paraphrase', 'unsupported'];
const VERSION = 1;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const text = value => typeof value === 'string' ? value.trim() : '';
const normalized = value => value.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();

function questionAndAnswer(card) {
  const question = text(card?.prompt);
  const options = Array.isArray(card?.options) ? card.options : [];
  const correct = options.filter(option => option?.correct === true).map(option => text(option.text));
  const answer = correct.length === 1 ? correct[0] : options.length ? '' : text(card?.answer);
  return question && answer ? { question, answer, explanation: text(card.explanation) } : null;
}

function checkPlan(report, samples, sources) {
  if (!['measured', 'stopped'].includes(report.status) || !Array.isArray(report.planned)
      || !report.planned.length || report.planned.length > samples.length
      || report.planned.some((id, i) => samples[i].target.id !== id)
      || !Number.isInteger(report.matchedSamples) || report.matchedSamples < 1
      || report.matchedSamples > report.planned.length) throw new Error('Expected a completed, matched prefix of the frozen plan.');
  const involved = new Set(samples.slice(0, report.planned.length).map(sample => sample.source.id));
  if (!Array.isArray(report.sources) || report.sources.length !== involved.size
      || sources.filter(source => involved.has(source.id)).some(source =>
        !report.sources.some(entry => entry.id === source.id && entry.sha256 === source.sha256))) {
    throw new Error('Report source hashes differ from the frozen sources.');
  }
}

export async function calibration(report) {
  if (!['smoke', 'full'].includes(report?.subset)) throw new Error('Expected a full or smoke runner report.');
  const { samples, sources } = await loadInputs(report.subset);
  checkPlan(report, samples, sources);
  const chosen = samples.slice(0, report.matchedSamples);
  const targets = chosen.map(sample => sample.target);
  // The hard filter operates on the one-pass response, so do not resample it as a new generation.
  const arms = ['batch', report.arms?.['one-pass'] ? 'one-pass' : 'one-pass-hard'].filter(name => report.arms?.[name]);
  if (!arms.length) throw new Error('Expected raw card rows. A summary receipt cannot be reviewed.');
  for (const { rows } of Object.values(report.arms)) {
    if (!Array.isArray(rows) || rows.length < chosen.length) throw new Error('Expected raw card rows for the matched prefix.');
    if (chosen.some((sample, i) => rows[i]?.id !== sample.target.id)) throw new Error('Runner rows are out of order.');
  }
  const pool = new Map();
  let skipped = 0, duplicates = 0;
  for (const arm of arms) {
    const rows = report.arms[arm].rows;
    for (const [i, sample] of chosen.entries()) {
      const row = rows[i];
      if (!Array.isArray(row?.cards)) throw new Error('Expected raw cards from runner.json. Counts alone cannot be reviewed.');
      if (row.cards.length && row.outcome !== 'generated') throw new Error('Unexpected cards in a non-generated row.');
      for (const [index, card] of row.cards.entries()) {
        const display = questionAndAnswer(card);
        if (!display) { skipped++; continue; }
        const key = digest([normalized(display.question), normalized(display.answer)]);
        if (pool.has(key)) { duplicates++; continue; }
        const refs = cardEvidence(sample, card, arm !== 'batch');
        pool.set(key, { key, display, sample, refs, arm, index });
      }
    }
  }
  if (pool.size < SIZE) throw new Error('Only ' + pool.size + ' distinct reviewable cards. Need ' + SIZE + ' from one matched report.');

  // Sample independently of the predicted scores. Pin decisions to the exact raw report and coordinates.
  const selected = [...pool.values()].sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0).slice(0, SIZE);
  const reportId = digest(report);
  const decisions = [];
  const cards = selected.map(({ display, sample, refs, arm, index }, cardIndex) => {
    const citations = refs.map(({ quote, prediction }, refIndex) => {
      const id = digest([reportId, arm, sample.target.id, index, refIndex, prediction]);
      const located = Number.isInteger(prediction.charStart);
      const overlap = located ? Math.max(...targets.filter(t => t.eligible).map(t => spanOverlap(t, prediction)), 0) : null;
      const hits = THRESHOLDS.filter(overlapThreshold =>
        citationMetrics({ sources, targets, predictions: [prediction], overlapThreshold }).truePositiveCount === 1);
      decisions.push({ id, card: cardIndex + 1, reference: refIndex + 1, hits, overlap });
      return { id, quote };
    });
    return { ...display, passage: sample.source.text, citations };
  });
  const sheet = { version: VERSION, packetId: digest([VERSION, reportId, cards]), cards };
  return { sheet, decisions, poolSize: pool.size, skipped, duplicates };
}

const rate = (n, total) => total ? n / total : null;

export function scoreReview({ sheet, decisions, poolSize, skipped, duplicates }, votes) {
  if (votes?.version !== VERSION) throw new Error('Wrong review format version.');
  if (votes.packetId !== sheet.packetId) throw new Error('Decisions belong to a different review packet.');
  if (!Array.isArray(votes.labels)) throw new Error('Expected a complete set of decisions.');
  const valid = new Set(decisions.map(d => d.id));
  const labels = new Map();
  for (const vote of votes.labels) {
    if (!valid.has(vote?.id) || !LABELS.includes(vote.label)) throw new Error('Unknown decision or reference.');
    if (labels.has(vote.id)) throw new Error('Duplicate decision.');
    labels.set(vote.id, vote.label);
  }
  if (labels.size !== decisions.length) throw new Error('Review is incomplete.');
  const summary = THRESHOLDS.map(threshold => countsAt(decisions, labels, threshold));
  const primary = summary.find(row => row.threshold === DEFAULT_OVERLAP);
  const disagreements = [];
  for (const { id, card, reference, hits, overlap } of decisions) {
    const label = labels.get(id);
    const hit = hits.includes(DEFAULT_OVERLAP);
    if ((label !== 'unsupported') !== hit) disagreements.push({ card, reference, label, hit, overlap });
  }
  return {
    packetId: sheet.packetId, poolSize, skipped, duplicates, cards: sheet.cards.length, references: decisions.length,
    ...primary, alternatives: summary.filter(row => row !== primary), disagreements,
  };
}

function countsAt(decisions, labels, threshold) {
  let falsePositives = 0, falseNegatives = 0, supported = 0, paraphrases = 0, missedParaphrases = 0;
  for (const { id, hits } of decisions) {
    const label = labels.get(id);
    const hit = hits.includes(threshold);
    if (label === 'unsupported') {
      if (hit) falsePositives++;
      continue;
    }
    supported++;
    if (!hit) falseNegatives++;
    if (label === 'paraphrase') {
      paraphrases++;
      if (!hit) missedParaphrases++;
    }
  }
  return {
    threshold, supported, falsePositives, falsePositiveRate: rate(falsePositives, decisions.length - supported),
    falseNegatives, missRate: rate(falseNegatives, supported),
    paraphrases, missedParaphrases, paraphraseMissRate: rate(missedParaphrases, paraphrases),
  };
}

export async function reviewSheet(sheet) {
  const template = await readFile(new URL('./review-sheet.html', import.meta.url), 'utf8');
  return template.replace('REVIEW_PACKET', () => JSON.stringify(sheet).replaceAll('<', '\\u003c'));
}

const load = async file => JSON.parse(await readFile(file, 'utf8'));

async function main([command, source, path, ...rest]) {
  if (!source || !path || rest.length || !['prepare', 'score'].includes(command)) {
    throw new Error('Use prepare runner.json review.html or score runner.json decisions.json');
  }
  const prepared = await calibration(await load(source));
  if (command === 'prepare') {
    await writeFile(path, await reviewSheet(prepared.sheet), { flag: 'wx' });
    console.log('Prepared ' + SIZE + ' cards. Give only the HTML file to the reviewer.');
  } else {
    console.log(JSON.stringify(scoreReview(prepared, await load(path)), null, 2));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2));
}
