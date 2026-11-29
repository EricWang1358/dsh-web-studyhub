import { randomInt } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { performanceOfDepth } from '../lib/contexts/generation/presets.js';
import { WRITE_SYSTEM } from '../lib/one-pass/prompts.js';
import { DISTRACTOR_MISCONCEPTIONS } from '../lib/option-cues.js';
import { stageRequest, stageSystem } from '../lib/prompt-order.js';
import { StudyService } from '../lib/service.js';
import { createFakeModel } from '../scripts/fake-model.mjs';
import { settleJob } from '../tests/helpers/wait.mjs';

const { values: args } = parseArgs({ options: { out: { type: 'string' }, fake: { type: 'boolean' }, 'model-module': { type: 'string' } } });
if (!args.out || Boolean(args.fake) === Boolean(args['model-module'])) {
  throw new Error('Use --out <new directory> and exactly one of --fake or --model-module <approved adapter .mjs>');
}

const count = 8, callLimit = 80;
const arms = [
  { id: 'scenario', depth: 'scenario' },
  { id: 'blueprint', depth: 'blueprint' },
  { id: 'scenario-misconceptions', depth: 'scenario', extra: true },
];
const sources = JSON.parse(await readFile(new URL('./cases/distractor-quality.json', import.meta.url), 'utf8'));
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
    return complete(rendered.system, rendered.prompt, execution);
  } });
  try {
    const sourceIds = [];
    for (const [index, source] of sources.entries()) {
      const id = `notes-${index + 1}`;
      await service.call('source.add', { ...source, id });
      sourceIds.push(id);
    }
    const request = { sourceIds, kind: 'quiz', language: 'English', coverageLevel: 'standard', count,
      performance: performanceOfDepth(arm.depth) };
    const { jobId } = await service.call('generate', request);
    const job = await settleJob(service, jobId);
    const calls = (await service.call('snapshot')).jobs.find(item => item.id === jobId)?.contract?.calls ?? [];
    const deck = (await service.call('export')).drafts.find(draft => draft.editorial?.generation?.performance?.strategy);
    const cards = (deck?.cards ?? []).filter(card => card.kind === 'quiz');
    const usage = calls.filter(call => call.tokenUsage).map(call => call.tokenUsage);
    const tokens = usage.length ? Object.fromEntries(Object.keys(usage[0]).map(key =>
      [key, usage.reduce((sum, value) => sum + value[key], 0)])) : null;
    const written = calls.reduce((sum, call) => sum + (call.counts?.written ?? 0), 0);
    if ((arm.depth === 'scenario') !== (onePassWrites > 0) || changedWrites !== (arm.extra ? onePassWrites : 0)) {
      throw new Error(`Unexpected write path for ${arm.id}`);
    }
    return { cards, metrics: { status: job.status, planned: count, retained: cards.length, written,
      retainedPerPlanned: cards.length / count, requests, onePassWrites, changedWrites, callsWithUsage: usage.length, tokens } };
  } finally {
    await service.dispose();
  }
}

try {
  const { complete, model } = args.fake ? { complete: createFakeModel({ usage: true }), model: 'synthetic' }
    : await import(pathToFileURL(resolve(args['model-module'])).href);
  if (typeof complete !== 'function') throw new Error('The model module must export complete(system, prompt, execution)');
  const results = [];
  for (const arm of arms) results.push({ arm: arm.id, ...await generate(arm, complete) });
  const mixed = shuffle(results.flatMap(({ arm, cards }) => shuffle(cards).slice(0, count).map(card => ({ arm, card }))));
  const reviewer = mixed.map(({ card }, index) => ({ id: `Q${index + 1}`, prompt: card.prompt,
    options: shuffle(card.options.map(option => ({ text: option.text, keyed: option.correct, plausibleWrongAnswer: null }))) }));
  await writeFile(join(out, 'reviewer.json'), JSON.stringify({ synthetic: Boolean(args.fake), questions: reviewer }, null, 2));
  await writeFile(join(out, 'organizer.json'), JSON.stringify({ synthetic: Boolean(args.fake), model: model ?? null,
    arms: results.map(({ arm, metrics }) => ({ arm, ...metrics })),
    key: mixed.map(({ arm, card }, index) => ({ id: reviewer[index].id, arm, citations: card.citations })) }, null, 2));
  console.log(`${reviewer.length} questions in ${out}`);
} finally {
  await rm(work, { recursive: true, force: true, maxRetries: 3 });
}
