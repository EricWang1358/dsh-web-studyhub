import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';
import { GENERATION_COVERAGE_LEVELS, GENERATION_SETTINGS_DEFAULTS, clampConcurrency, effectiveConcurrencyLimit, normalizeGenerationSettings, normalizeGenerationPerformance,
  registerHostConcurrencyCap, resolveGenerationRequest, validateGenerationPatch, validateGenerationPerformance } from '../lib/generation-settings.js';
import { generationControl } from '../lib/job-control.js';
import { DEFAULT_LEVEL, LEVELS } from '../lib/coverage-strength.js';

// Every performance key that is not a number: the four reasoning levels and whether the review's suggestions are applied (off by default).
const EFFORTS = { effortPlanning: 'follow', effortReview: 'follow', effortWriting: 'low', effortRepair: 'low', applySuggestions: false, strategy: 'one-pass', writeStyle: 'scenario' };
const expected = { concurrency: 4, batchSize: 5, jobTimeoutMinutes: 20, fillRounds: 2, ...EFFORTS,
  kind: 'quiz', kinds: ['quiz'], count: 10, selectionCount: 3, bookCallTimeoutMinutes: 0, language: 'auto', difficulty: 'mixed', learnerLevel: '', focus: '', notation: 'auto', coverageLevel: 'standard', lightModel: '',
  visionMode: 'default', visionScope: 'core', visionModel: '' };
async function library(t) {
  const root = await mkdtemp(join(tmpdir(), 'study-generation-settings-'));
  const service = new StudyService(root);
  t.after(async () => { service.dispose(); await rm(root, { recursive: true, force: true }); });
  return service;
}

test('old libraries expose complete generation defaults through settings and snapshot', async t => {
  const service = await library(t);
  const before = await service.call('export');
  await service.call('restore', { state: { ...before, settings: { first_interval_days: 2, initial_ease_factor: 2.5,
    minimum_ease_factor: 1.3, second_interval_days: 6 } } });
  const snapshot = await service.call('snapshot');
  assert.deepEqual(snapshot.settings.generation, expected);
  // A library from a release with the SM-2 scheduler reads with the FSRS-6 defaults; the old keys are left out.
  assert.equal('first_interval_days' in snapshot.settings, false);
  assert.equal(snapshot.settings.request_retention, 0.9);
  assert.deepEqual((await service.call('export')).settings, snapshot.settings);
});

test('generation settings merge per field and preserve scheduling and sibling preferences', async t => {
  const service = await library(t);
  await service.call('settings', { maximum_interval: 300, generation: { concurrency: 1, language: 'English', focus: '  Explain mechanisms  ' } });
  const saved = await service.call('settings', { generation: { batchSize: 2 } });
  assert.deepEqual(saved.generation, { ...expected, concurrency: 1, language: 'English', focus: 'Explain mechanisms', batchSize: 2 });
  assert.equal(saved.maximum_interval, 300);
  const roundtrip = await service.call('export');
  await service.call('restore', { state: roundtrip });
  assert.deepEqual((await service.call('snapshot')).settings.generation, saved.generation);
});

test('invalid generation setting patches are refused without a partial write', async t => {
  const service = await library(t);
  const before = await service.call('export');
  for (const generation of [null, [], 'fast', { concurrency: 0 }, { concurrency: 9 }, { concurrency: '3' },
    { batchSize: 6 }, { batchSize: 2.5 }, { jobTimeoutMinutes: 4 }, { jobTimeoutMinutes: 181 },
    { count: 0 }, { count: 501 }, { selectionCount: 0 }, { selectionCount: 21 }, { selectionCount: 2.5 }, { selectionCount: '3' },
    { kind: 'case' }, { language: 'Klingon' }, { difficulty: 'hard' },
    { focus: 4 }, { focus: 'x'.repeat(2001) }, { phaseTimeoutMinutes: 30 }]) {
    await assert.rejects(service.call('settings', { maximum_interval: 400, generation }), /generation/i);
    assert.deepEqual(await service.call('export'), before);
  }
});

test('corrupt persisted generation values fall back without replacing valid siblings', async t => {
  const service = await library(t);
  const backup = await service.call('export');
  backup.settings.generation = { concurrency: -4, batchSize: 2, language: 'English', count: '20' };
  await service.call('restore', { state: backup });
  assert.deepEqual((await service.call('snapshot')).settings.generation, { ...expected, batchSize: 2, language: 'English' });
});

test('new requests use defaults and explicit one-off choices without mutating the saved settings', () => {
  const saved = { ...expected, concurrency: 6, batchSize: 2, count: 20, language: 'English', difficulty: 'advanced', focus: 'Explain trade-offs' };
  const before = structuredClone(saved);
  assert.deepEqual(resolveGenerationRequest(saved), { kind: 'quiz', kinds: ['quiz'], count: 20, language: 'English', difficulty: 'advanced', focus: 'Explain trade-offs', notation: 'auto',
    performance: { concurrency: 6, batchSize: 2, jobTimeoutMinutes: 20, fillRounds: 2, ...EFFORTS } });
  assert.deepEqual(resolveGenerationRequest(saved, { kind: 'case', count: 2, language: 'Français', difficulty: 'Expert', focus: '', performance: { concurrency: 1 } }),
    { kind: 'case', count: 2, language: 'Français', difficulty: 'Expert', focus: '', notation: 'auto', performance: { concurrency: 1, batchSize: 2, jobTimeoutMinutes: 20, fillRounds: 2, ...EFFORTS } });
  assert.deepEqual(saved, before);
});

test('auto language resolves once from the request interface language', () => {
  assert.equal(resolveGenerationRequest(undefined, {}, { language: 'en' }).language, 'English');
  assert.equal(resolveGenerationRequest(undefined, {}, { language: 'zh' }).language, '中文');
  assert.equal(resolveGenerationRequest(undefined).language, '中文');
  assert.equal(resolveGenerationRequest({ language: 'English' }, { language: 'auto' }, { language: 'zh' }).language, '中文');
});

test('continued work inherits original choices and performance instead of changed library defaults, except the time limit, which follows the setting', () => {
  const continuation = { kind: 'mixed', count: 29, language: 'English', difficulty: 'application', focus: 'Original scope',
    performance: { concurrency: 1, batchSize: 3, jobTimeoutMinutes: 40 } };
  const before = structuredClone(continuation);
  const actual = resolveGenerationRequest({ ...expected, count: 30, concurrency: 6, batchSize: 1, language: '中文' },
    { count: 4, performance: { concurrency: 2 } }, { language: 'zh', continuation });
  // The time limit is how long the learner will wait, not part of what the draft was written with: raising it in 设置 is how a run that hit its limit is continued (3.0.1).
  assert.deepEqual(actual, { kind: 'mixed', kinds: ['quiz', 'flashcard'], count: 4, language: 'English', difficulty: 'application', focus: 'Original scope', notation: 'auto',
    performance: { concurrency: 2, batchSize: 3, jobTimeoutMinutes: 20, fillRounds: 2, ...EFFORTS, strategy: 'staged' } }); // a draft recorded before 出题方式 existed goes on staged
  assert.deepEqual(continuation, before);
  const raised = resolveGenerationRequest({ ...expected, jobTimeoutMinutes: 90 }, { count: 4 }, { language: 'zh', continuation });
  assert.deepEqual(raised.performance, { concurrency: 1, batchSize: 3, jobTimeoutMinutes: 90, fillRounds: 2, ...EFFORTS, strategy: 'staged' }, 'only the limit follows the setting; the rest stays as the draft was written');
  const oneOff = resolveGenerationRequest({ ...expected, jobTimeoutMinutes: 90 }, { performance: { jobTimeoutMinutes: 7 } }, { language: 'zh', continuation });
  assert.equal(oneOff.performance.jobTimeoutMinutes, 7, 'an explicit one-off limit still wins');
  const legacy = resolveGenerationRequest({ ...expected, concurrency: 6, language: 'English', difficulty: 'advanced', focus: 'New setting' },
    { count: 2 }, { language: 'en', continuation: { kind: 'flashcard' } });
  assert.deepEqual(legacy, { kind: 'flashcard', kinds: ['flashcard'], count: 2, language: '中文', difficulty: 'mixed', focus: '', notation: 'auto',
    performance: { concurrency: 4, batchSize: 5, jobTimeoutMinutes: 20, fillRounds: 2, ...EFFORTS, strategy: 'staged' } });
});

test('explicit performance accepts only the three bounded fields, while persisted reads remain safe', () => {
  assert.deepEqual(normalizeGenerationPerformance({ concurrency: '3', batchSize: 2, jobTimeoutMinutes: 180 }),
    { concurrency: 4, batchSize: 2, jobTimeoutMinutes: 180, fillRounds: 2, ...EFFORTS });
  assert.deepEqual(normalizeGenerationSettings([]), expected);
  assert.deepEqual(validateGenerationPatch({ focus: '  concise examples  ', count: 30 }), { focus: 'concise examples', count: 30 });
  for (const performance of [null, [], { concurrency: 2.5 }, { concurrency: 9 }, { batchSize: 0 },
    { batchSize: 6 }, { jobTimeoutMinutes: '20' }, { jobTimeoutMinutes: 181 }, { kind: 'quiz' }]) {
    assert.throws(() => validateGenerationPerformance(performance), /generation/i);
    assert.throws(() => resolveGenerationRequest(undefined, { performance }), /generation/i);
  }
});

test('覆盖强度 is a saved default of the 创建题组 form: three levels, anything else refused, and a request is never given one', async t => {
  assert.deepEqual([...GENERATION_COVERAGE_LEVELS], [...LEVELS], 'the setting offers exactly the levels of the table');
  assert.equal(GENERATION_SETTINGS_DEFAULTS.coverageLevel, DEFAULT_LEVEL, 'the default is the table default');
  for (const coverageLevel of LEVELS) assert.deepEqual(validateGenerationPatch({ coverageLevel }), { coverageLevel });
  for (const coverageLevel of ['', 'huge', 'Standard', 3, null]) assert.throws(() => validateGenerationPatch({ coverageLevel }), /coverageLevel/);
  assert.equal(normalizeGenerationSettings({ coverageLevel: 'full' }).coverageLevel, 'full');
  assert.equal(normalizeGenerationSettings({ coverageLevel: 'everything', language: 'English' }).coverageLevel, 'standard', 'a corrupt value falls back, siblings survive');
  assert.equal(normalizeGenerationSettings({ coverageLevel: 'everything', language: 'English' }).language, 'English');
  // The form reads it; a request made without one (an assistant in the conversation) is planned by count as before: the setting must not switch coverage planning on there.
  assert.equal('coverageLevel' in resolveGenerationRequest({ ...expected, coverageLevel: 'lean' }), false);
  const service = await library(t);
  assert.equal((await service.call('settings', { generation: { coverageLevel: 'lean' } })).generation.coverageLevel, 'lean');
  assert.equal((await service.call('snapshot')).settings.generation.coverageLevel, 'lean');
  await assert.rejects(service.call('settings', { generation: { coverageLevel: 'huge' } }), /generation/i);
});

test('saved generation preferences stay within their own library', async t => {
  const left = await library(t), right = await library(t);
  await left.call('settings', { generation: { concurrency: 1, language: 'English' } });
  assert.equal((await left.call('snapshot')).settings.generation.concurrency, 1);
  assert.deepEqual((await right.call('snapshot')).settings.generation, expected);
});

test('lightModel accepts follow/empty, provider/model, { provider, model } and modelKey pairs, and refuses malformed values', async t => {
  for (const unset of ['', null, 'follow']) assert.deepEqual(validateGenerationPatch({ lightModel: unset }), { lightModel: '' });
  assert.deepEqual(validateGenerationPatch({ lightModel: 'preview/fast-model' }), { lightModel: JSON.stringify(['preview', 'fast-model']) });
  assert.deepEqual(validateGenerationPatch({ lightModel: 'siliconflow/Qwen/Qwen3-235B-A22B' }), { lightModel: JSON.stringify(['siliconflow', 'Qwen/Qwen3-235B-A22B']) });
  assert.deepEqual(validateGenerationPatch({ lightModel: { provider: 'preview', model: 'fast-model' } }), { lightModel: JSON.stringify(['preview', 'fast-model']) });
  assert.deepEqual(validateGenerationPatch({ lightModel: JSON.stringify(['preview', 'fast-model']) }), { lightModel: JSON.stringify(['preview', 'fast-model']) });
  for (const bad of ['fast-only', '/fast', 'preview/', 'preview /fast', '   ', 42, true, [], { provider: 'preview' }, { provider: 'preview', model: 'fast', extra: 1 }])
    assert.throws(() => validateGenerationPatch({ lightModel: bad }), /lightModel/);
  assert.equal(normalizeGenerationSettings({ lightModel: 'not-a-route', language: 'English' }).lightModel, '');
  assert.equal(normalizeGenerationSettings({ lightModel: 'not-a-route', language: 'English' }).language, 'English');
  const service = await library(t);
  assert.equal((await service.call('settings', { generation: { lightModel: 'preview/fast-model' } })).generation.lightModel, JSON.stringify(['preview', 'fast-model']));
  assert.equal((await service.call('settings', { generation: { lightModel: null } })).generation.lightModel, '');
});

test('selectionCount defaults to 3 even when count: 10 was already persisted, validates 1..20, and stays off deck generation requests', async t => {
  assert.equal(GENERATION_SETTINGS_DEFAULTS.selectionCount, 3);
  assert.equal(normalizeGenerationSettings({ count: 10 }).selectionCount, 3, 'an existing library with count: 10 still gets selectionCount: 3');
  assert.equal(normalizeGenerationSettings({ selectionCount: 5, count: 10 }).selectionCount, 5);
  assert.equal(normalizeGenerationSettings({ selectionCount: 99, language: 'English' }).selectionCount, 3);
  assert.equal('selectionCount' in resolveGenerationRequest({ ...expected, selectionCount: 6 }), false);
  const service = await library(t);
  assert.equal((await service.call('snapshot')).settings.generation.selectionCount, 3);
  assert.equal((await service.call('settings', { generation: { selectionCount: 5 } })).generation.selectionCount, 5);
  assert.equal((await service.call('snapshot')).settings.generation.selectionCount, 5);
});

test('host concurrency cap hook clamps reads and enforces upper bound without affecting DSH defaults when unset', (t) => {
  t.after(() => registerHostConcurrencyCap(null));
  assert.deepEqual(effectiveConcurrencyLimit(), { min: 1, max: 8 });
  assert.equal(clampConcurrency(undefined), 4);

  // Explicit per-call cap
  assert.deepEqual(effectiveConcurrencyLimit({ maxConcurrency: 2 }), { min: 1, max: 2 });
  assert.equal(normalizeGenerationSettings({}, { maxConcurrency: 2, defaultConcurrency: 1 }).concurrency, 1);
  assert.equal(normalizeGenerationSettings({ concurrency: 6 }, { maxConcurrency: 2, defaultConcurrency: 1 }).concurrency, 2);
  assert.throws(() => validateGenerationPatch({ concurrency: 3 }, { maxConcurrency: 2 }), /concurrency/);
  assert.deepEqual(validateGenerationPatch({ concurrency: 2 }, { maxConcurrency: 2 }), { concurrency: 2 });
  assert.equal(resolveGenerationRequest({ concurrency: 6 }, {}, { maxConcurrency: 2 }).performance.concurrency, 2);

  // Dynamic host-registered cap (e.g. CLI backend default 1, max 2)
  registerHostConcurrencyCap(() => ({ max: 2, default: 1 }));
  assert.deepEqual(effectiveConcurrencyLimit(), { min: 1, max: 2 });
  assert.equal(normalizeGenerationSettings({}).concurrency, 1);
  assert.equal(normalizeGenerationSettings({ concurrency: 4 }).concurrency, 2);
  assert.equal(normalizeGenerationPerformance({ concurrency: 4 }).concurrency, 2);
  assert.throws(() => validateGenerationPatch({ concurrency: 3 }), /concurrency/);
  assert.throws(() => validateGenerationPerformance({ concurrency: 3 }), /concurrency/);
  assert.equal(resolveGenerationRequest({ concurrency: 4 }).performance.concurrency, 2);

  const job = {};
  const control = generationControl({ job, request: { performance: { concurrency: 4 } } });
  assert.deepEqual(job.control.limits.concurrency, { type: 'int', min: 1, max: 2 });
  assert.equal(job.control.values.concurrency, 2);
  assert.throws(() => control.patch({ concurrency: 3 }), /concurrency/);
  control.patch({ concurrency: 1 });
  assert.equal(job.control.values.concurrency, 1);
  control.close();

  registerHostConcurrencyCap(null);
  assert.deepEqual(effectiveConcurrencyLimit(), { min: 1, max: 8 });
});
