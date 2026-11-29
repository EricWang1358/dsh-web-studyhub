import { createHash, randomInt } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { performanceOfDepth } from '../lib/contexts/generation/presets.js';
import { classifyFailure } from '../lib/generation-failure.js';
import { WRITE_SYSTEM } from '../lib/one-pass/prompts.js';
import { DISTRACTOR_MISCONCEPTIONS } from '../lib/option-cues.js';
import { stageRequest, stageSystem } from '../lib/prompt-order.js';
import { cardMatchesReview } from '../lib/review-integrity.js';
import { StudyService } from '../lib/service.js';
import { addUsage } from '../lib/token-usage.js';
import { createFakeModel } from '../scripts/fake-model.mjs';
import { settleJob, writeJsonFile } from '../tests/helpers/wait.mjs';

const { values: args } = parseArgs({ options: { out: { type: 'string' }, fake: { type: 'boolean' }, 'model-module': { type: 'string' },
  sources: { type: 'string' }, count: { type: 'string', default: '8' } } });
if (!args.out || Boolean(args.fake) === Boolean(args['model-module'])) {
  throw new Error('Use --out <new directory> and exactly one of --fake or --model-module <approved adapter .mjs>');
}

const count = Number(args.count), callLimit = 80;
if (!Number.isSafeInteger(count) || count < 1) throw new Error('--count must be a positive integer');
const arms = [
  { id: 'scenario', depth: 'scenario' },
  { id: 'blueprint', depth: 'blueprint' },
  { id: 'scenario-misconceptions', depth: 'scenario', extra: true },
];
const sourceBytes = await readFile(args.sources || new URL('./fixtures/distractor-quality.json', import.meta.url));
const sourcesSha256 = createHash('sha256').update(sourceBytes).digest('hex');
const sources = JSON.parse(sourceBytes.toString('utf8').replace(/^\uFEFF/, ''));
if (!Array.isArray(sources) || !sources.length || !sources.every(source =>
  typeof source?.title === 'string' && source.title.trim() && typeof source.text === 'string' && source.text.trim())) {
  throw new Error('--sources must contain a nonempty array of notes with title and text');
}
const out = resolve(args.out);
await mkdir(dirname(out), { recursive: true });
await mkdir(out);
const work = await mkdtemp(join(out, 'scratch-'));
process.env.DSH_HOME = join(work, 'home');
process.env.STUDY_NO_CALIBRATION = '1';

function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const other = randomInt(i + 1);
    [items[i], items[other]] = [items[other], items[i]];
  }
  return items;
}

async function generate(arm, complete) {
  const start = performance.now();
  let requests = 0, onePassWrites = 0, changedWrites = 0;
  const service = new StudyService(join(work, arm.id), { coach: false, language: 'en', complete: (system, prompt, execution) => {
    if (requests >= callLimit) throw Object.assign(new Error('Evaluation call limit reached'), { code: 'MODEL_BUDGET_EXCEEDED' });
    requests++;
    if (stageSystem(system, prompt).startsWith(WRITE_SYSTEM)) {
      onePassWrites++;
      // Add only the misconception instruction at the end of the write prompt, preserving its wrong-options-first ordering.
      if (arm.extra) {
        prompt = `${prompt}\n\nWrite ${DISTRACTOR_MISCONCEPTIONS}`;
        changedWrites++;
      }
    }
    const rendered = stageRequest(system, prompt);
    return complete(rendered.system, rendered.prompt, { ...execution, evalArm: arm.id });
  } });
  try {
    const sourceIds = [];
    for (const [index, source] of sources.entries()) {
      const id = `notes-${index + 1}`;
      await service.call('source.add', { title: source.title, text: source.text, id });
      sourceIds.push(id);
    }
    const request = { sourceIds, kind: 'quiz', language: 'English', coverageLevel: 'standard', count,
      performance: performanceOfDepth(arm.depth) };
    const { jobId } = await service.call('generate', request);
    // The service enforces its normal per-call and job time limits. A live run can outlast the four-minute test helper deadline.
    const job = await settleJob(service, jobId, { timeoutMs: Infinity });
    const calls = (await service.call('snapshot')).jobs.find(item => item.id === jobId)?.contract?.calls ?? [];
    const deck = (await service.call('export')).drafts.find(draft => draft.editorial?.generation?.performance?.strategy);
    const cards = (deck?.cards ?? []).filter(card => card.kind === 'quiz');
    const usage = calls.filter(call => call.tokenUsage);
    const tokens = usage.reduce((sum, call) => addUsage(sum, { ...call.tokenUsage, calls: call.usageCalls ?? 1 }), null);
    const reviews = calls.filter(call => call.kind === 'review');
    const checked = reviews.filter(call => Number.isInteger(call.counts?.reviewed));
    const sumKnown = (rows, field) => {
      const counts = rows.map(row => row.counts?.[field]).filter(Number.isInteger);
      return counts.length ? counts.reduce((a, b) => a + b, 0) : null;
    };
    const gate = { reviewCalls: reviews.length, reviewCallsWithoutCounts: reviews.length - checked.length,
      reviewed: sumKnown(checked, 'reviewed'), passed: sumKnown(checked, 'passed'), failed: sumKnown(checked, 'flagged'),
      retainedWithReview: cards.filter(card => cardMatchesReview(deck.editorial?.reviewedCards?.[card.id], card)).length,
      recordedOmissions: deck?.editorial.omitted?.length ?? null,
      failures: deck?.editorial.failures ?? null,
      auditOmittedIssues: deck?.editorial.audits?.map(({ part, omittedIssues }) => ({ part, omittedIssues: omittedIssues ?? null })) ?? null };
    const routeVerified = deck?.editorial.generation.performance.strategy === request.performance.strategy &&
      (arm.depth === 'scenario') === (onePassWrites > 0) && changedWrites === (arm.extra ? onePassWrites : 0);
    const failedCall = calls.findLast(call => call.status === 'failed');
    const errorCode = job.status === 'failed' ? job.errorCode || classifyFailure(failedCall?.error || failedCall?.reason || job.error).code : null;
    return { cards, metrics: { status: job.status, errorCode, routeVerified, planned: count,
      retained: cards.length, written: sumKnown(calls, 'written'), gate, wallMs: Math.round(performance.now() - start),
      retainedPerPlanned: cards.length / count, requests, onePassWrites, changedWrites, callsWithUsage: tokens?.calls ?? 0,
      callsWithoutUsage: requests - (tokens?.calls ?? 0), tokens } };
  } finally {
    await service.dispose();
  }
}

try {
  const { complete, model } = args.fake ? { complete: createFakeModel({ usage: true }), model: 'synthetic' }
    : await import(pathToFileURL(resolve(args['model-module'])).href);
  if (typeof complete !== 'function') throw new Error('The model module must export complete(system, prompt, execution)');
  const results = [];
  const checkpoints = join(out, 'organizer-checkpoints');
  await mkdir(checkpoints);
  for (const arm of arms) {
    const result = { arm: arm.id, ...await generate(arm, complete) };
    // Each finished job remains recoverable if a later arm fails or the process stops.
    await writeJsonFile(join(checkpoints, arm.id + '.json'), { model, sourcesSha256, ...result });
    results.push(result);
  }
  const mixed = shuffle(results.flatMap(({ arm, cards, metrics }) => metrics.routeVerified ? shuffle(cards.filter(card =>
    card.prompt?.trim() && card.options?.length === 4 && card.options.every(option => option.text?.trim()) &&
    card.options.filter(option => option.correct === true).length === 1)).slice(0, count).map(card =>
    ({ arm, card, options: shuffle([...card.options]) })) : []));
  const reviewer = mixed.map(({ card, options }, index) => ({ id: `Q${index + 1}`, prompt: card.prompt,
    options: options.map(option => ({ text: option.text, plausibleWrongAnswer: null })) }));
  await writeFile(join(out, 'reviewer.json'), JSON.stringify({ synthetic: Boolean(args.fake), questions: reviewer }, null, 2));
  await writeFile(join(out, 'organizer.json'), JSON.stringify({ synthetic: Boolean(args.fake), model: model ?? null, sourcesSha256,
    arms: results.map(({ arm, metrics }) => ({ arm, ...metrics })),
    key: mixed.map(({ arm, card, options }, index) => ({ id: reviewer[index].id, arm, correctOptionIndex: options.findIndex(option => option.correct === true),
      citations: card.citations })) }, null, 2));
  console.log(`${reviewer.length} questions in ${out}`);
  if (results.some(({ metrics }) => !metrics.routeVerified || metrics.status !== 'complete')) process.exitCode = 1;
} finally {
  await rm(work, { recursive: true, force: true, maxRetries: 3 });
}
