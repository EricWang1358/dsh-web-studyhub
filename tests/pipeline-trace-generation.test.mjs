import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { lstat, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readPipelineTraces } from '../lib/runtime/pipeline-tracer-store.js';
import { SPAN_FIELDS } from '../lib/runtime/pipeline-tracer.js';
import { reportUsage } from '../lib/usage-scope.js';
import { stageSystem } from '../lib/prompt-order.js';
import { gate, openLibrary, soon, stagedModel } from './helpers/generation-baseline.mjs';
import { managedRuntimeOptions } from './helpers/runtime-switch.mjs';
import { requestData } from './helpers/request-data.mjs';
import { settleJob } from './helpers/wait.mjs';
import { qualityReview } from './helpers/assessment.mjs';
import { telemetryReport } from '../scripts/telemetry-report.mjs';

const PATHS = ['generation', 'generationPublish', 'generationRestart'];
const USAGE = { uncachedInputTokens: 80, cacheReadTokens: 20, cacheWriteTokens: 7, outputTokens: 10 };
const PRICES = { 'fixture/fixture': { uncachedInputTokens: 1, cacheReadTokens: 1, cacheWriteTokens: 1, outputTokens: 1 } };
const SOURCE = { id: 's', title: 'PRIVATE_SOURCE_TITLE', course: 'PRIVATE_COURSE', text: 'Architecture sets principles that guide how a system is designed and changed. PRIVATE_SOURCE_BODY.' };

async function library(t, { complete, trace, hold, paths = PATHS }) {
  const { starts: _starts, ...options } = managedRuntimeOptions({ complete, paths: [...paths, ...(trace ? ['generationTrace'] : [])] });
  const opened = await openLibrary(t, { model: complete, options, hold });
  await opened.service.call('source.add', SOURCE);
  return opened;
}

test('one managed supplement writes related typed spans for exactly what went through the fake gateway', async t => {
  const base = stagedModel();
  let firstReview = true, calls = 0, promptSeen = false;
  const complete = async (system, prompt, options) => {
    calls++;
    promptSeen ||= String(prompt).includes('PRIVATE_SOURCE_BODY');
    reportUsage(USAGE);
    const instructions = stageSystem(system, prompt);
    const data = requestData(prompt);
    if (instructions.startsWith('Rewrite only the wording')) {
      return JSON.stringify({ cards: data.cards.map(card => ({ id: card.id, explanation: 'The rule constrains which design changes remain consistent with the architecture.' })) });
    }
    if (firstReview && instructions.startsWith('Act as a strict assessment editor')) {
      firstReview = false;
      const review = qualityReview(data.candidate);
      review.checks[0].explanationQuality = 'fail';
      review.checks[0].explanation = 'The explanation should explain the constraint on a later design change.';
      return JSON.stringify(review);
    }
    const reply = JSON.parse(await base.complete(system, prompt, options));
    reply.unusedFixtureText = 'PRIVATE_MODEL_REPLY Bearer synthetic-fixture-secret C:/fixtures/private-source';
    const json = JSON.stringify(reply);
    return instructions.startsWith('Plan a source-grounded') ? ['```json', json, '```'].join('\n') : json;
  };
  const { root, service } = await library(t, { complete, trace: true });
  await service.store.update(state => {
    state.decks.push({ id: 'target', title: 'PRIVATE_DECK_TITLE', course: SOURCE.course, cards: [] });
  });

  const requestedAt = Date.now();
  const started = await service.call('supplement', { sourceIds: ['s'], deckId: 'target', count: 1, kind: 'flashcard', focus: 'PRIVATE_FOCUS', language: 'en' });
  const finished = await settleJob(service, started.jobId);
  assert.equal(finished.status, 'complete', finished.stage);
  assert.equal(finished.publication.added, 1);
  assert.ok(promptSeen, 'the fake model saw the source');
  let read;
  await soon(async () => {
    read = await readPipelineTraces(root);
    return read.spans.length >= calls + 1;
  }, 'the live job trace to finish writing');
  const { spans } = read;
  assert.equal(spans.length, calls + 1);
  assert.deepEqual(new Set(spans.map(span => span.stage)), new Set(['plan', 'blueprint', 'author', 'review', 'patch', 'publish_gate']));
  const publish = spans.find(span => span.stage === 'publish_gate');
  assert.equal(publish.approvedCards, 1);
  assert.equal(publish.blockerCount, 0);
  assert.equal(publish.usage, undefined);
  assert.equal(publish.costCoverageIncomplete, undefined);
  assert.ok(telemetryReport(read, PRICES).cost.usdPerApprovedCard > 0);
  assert.equal(publish.parentId, publish.attemptId);
  const key = Buffer.from(await readFile(join(root, 'telemetry', 'course-key'), 'utf8'), 'hex');
  assert.equal(key.length, 32);
  assert.equal(publish.courseKey, createHmac('sha256', key).update(SOURCE.course).digest('hex').slice(0, 32));
  assert.equal(spans.find(span => span.stage === 'plan').jsonRepairTier, 1);
  assert.equal(spans.find(span => span.stage === 'blueprint').jsonRepairTier, 0);
  assert.ok(spans.some(span => span.stage === 'review' && span.blockerCount === 1));
  for (const span of spans) {
    assert.ok(Object.keys(span).every(key => SPAN_FIELDS.includes(key)));
    assert.equal(span.jobId, publish.jobId);
    assert.equal(span.traceId, span.jobId);
    assert.equal(span.attemptId, publish.attemptId);
    assert.ok(span.parentId === span.attemptId || span.parentId === publish.spanId);
    assert.ok(span.startMs >= requestedAt && span.endMs <= Date.now() && span.durationMs >= 0);
    assert.equal(span.durationMs, span.endMs - span.startMs);
    assert.equal(span.courseKey, publish.courseKey);
    assert.match(span.courseKey, /^[a-f0-9]{32}$/);
    assert.equal(span.estimatedCostUsd, undefined);
    if (span !== publish) {
      assert.equal(span.model, 'fixture/fixture');
      assert.deepEqual(span.usage, USAGE);
    }
  }
  assert.equal(new Set(spans.map(span => span.spanId)).size, spans.length);
  const archive = join(root, 'telemetry', 'traces-' + new Date(publish.endMs).toISOString().slice(0, 7) + '.jsonl');
  const raw = await readFile(archive, 'utf8');
  assert.doesNotMatch(raw, /PRIVATE_|system|prompt|sourceText|rawReply|apiKey|localPath|synthetic-fixture-secret|C:\/fixtures/);
  assert.ok(!raw.includes(root));
  assert.ok(!raw.includes(JSON.stringify(root).slice(1, -1)));
});

test('a managed supplement with restart disabled identifies publication review outside the gateway', async t => {
  const base = stagedModel();
  let fallbackReviews = 0;
  const complete = (system, prompt, options) => {
    if (options?.stage === 'Publication review') fallbackReviews++;
    reportUsage(USAGE);
    return base.complete(system, prompt, options);
  };
  const { root, service } = await library(t, { complete, trace: true, paths: ['generation', 'generationPublish'] });
  await service.store.update(state => { state.decks.push({ id: 'target', title: 'Target', course: SOURCE.course, cards: [] }); });
  const invoke = service.runtime.invoke.bind(service.runtime);
  service.runtime.invoke = async (api, action, args, services) => {
    if (api === 'authoring.v1' && action === 'draft.publish' && !args.planned) {
      // A missing review receipt makes the real publication path ask for another review.
      await service.store.update(state => { delete state.drafts.find(draft => draft.id === args.id).editorial.reviewedCards; });
    }
    return invoke(api, action, args, services);
  };
  const started = await service.call('supplement', { sourceIds: ['s'], deckId: 'target', count: 1, kind: 'flashcard', language: 'en' });
  const done = await settleJob(service, started.jobId);
  assert.equal(done.status, 'complete', done.stage);
  assert.equal(done.publication.added, 1);
  assert.equal(fallbackReviews, 1);
  let read, publish;
  await soon(async () => {
    read = await readPipelineTraces(root);
    publish = read.spans.find(span => span.stage === 'publish_gate');
    return Boolean(publish);
  }, 'the fallback publication trace');
  assert.equal(publish.costCoverageIncomplete, true);
  const report = telemetryReport(read, PRICES);
  assert.equal(report.cost.approvedCards, 1);
  assert.ok(report.cost.knownCostUsd > 0);
  assert.equal(report.cost.unknownCostCalls, 0);
  assert.equal(report.cost.jobsWithIncompleteCostCoverage, 1);
  assert.equal(report.cost.usdPerApprovedCard, null);
  assert.ok(report.groups.every(group => group.cost.usdPerApprovedCard === null));
});

test('an unreadable first review is observed and counted in the first-pass denominator', async t => {
  const base = stagedModel();
  let firstReview = true, calls = 0;
  const complete = (system, prompt, options) => {
    calls++;
    if (firstReview && stageSystem(system, prompt).startsWith('Act as a strict assessment editor')) {
      firstReview = false;
      return 'PRIVATE_UNPARSEABLE_REVIEW';
    }
    return base.complete(system, prompt, options);
  };
  const { root, service } = await library(t, { complete, trace: true });
  const started = await service.call('generate', { sourceIds: ['s'], count: 1, kind: 'flashcard', language: 'en' });
  const done = await settleJob(service, started.jobId);
  assert.equal(done.status, 'complete', done.stage);
  assert.equal(done.savedCount, 1);
  let read;
  await soon(async () => {
    read = await readPipelineTraces(root);
    return read.spans.length === calls;
  }, 'all traces from the malformed and successful calls');
  const first = read.spans.find(span => span.stage === 'review' && span.retry === 0);
  assert.equal(first.jsonReplyObserved, true);
  assert.equal(first.jsonRepairTier, undefined);
  assert.ok(read.spans.some(span => span.stage === 'review' && span.retry === 1 && span.jsonRepairTier === 0));
  const { json } = telemetryReport(read);
  assert.equal(json.unreadableFirstReplies, 1);
  assert.equal(json.unknown, 0);
  assert.equal(json.firstAttemptsWithReply, json.firstPass + 1);
  assert.equal(json.firstPassRate, json.firstPass / (json.firstPass + 1));
});

test('the managed job leaves no archive by default and still completes when opted-in trace writes fail', async t => {
  for (const trace of [false, true]) {
    const { root, service } = await library(t, { complete: stagedModel().complete, trace });
    const archive = join(root, 'telemetry');
    if (trace) await writeFile(archive, 'existing archive obstruction');
    const started = await service.call('generate', { sourceIds: ['s'], count: 1, kind: 'flashcard' });
    const finished = await settleJob(service, started.jobId);
    assert.equal(finished.status, 'complete', finished.stage);
    assert.equal(finished.savedCount, 1);
    if (trace) assert.equal(await readFile(archive, 'utf8'), 'existing archive obstruction');
    else await assert.rejects(lstat(archive), { code: 'ENOENT' });
  }
});

test('canceling a real managed job records only the call that actually started', async t => {
  const hold = gate(), model = stagedModel({ holdAt: 'plan', hold });
  const { root, service } = await library(t, { trace: true, complete: model.complete, hold });
  const started = await service.call('generate', { sourceIds: ['s'], count: 1, kind: 'flashcard' });
  await soon(() => hold.entered, 'the fake model to start planning');
  await service.call('job.cancel', { jobId: started.jobId });
  hold.open();
  const finished = await settleJob(service, started.jobId);
  assert.equal(finished.status, 'cancelled');
  let spans;
  await soon(async () => {
    ({ spans } = await readPipelineTraces(root));
    return spans.length > 0;
  }, 'the canceled model call to reach the archive');
  assert.deepEqual(spans.map(span => [span.stage, span.status]), [['plan', 'canceled']]);
  assert.equal(spans[0].usage, undefined);
  assert.equal(spans[0].jsonReplyObserved, undefined);
  assert.equal(telemetryReport({ spans }).json.unknown, 1);
  assert.equal(spans[0].parentId, spans[0].attemptId);
  assert.ok(spans[0].durationMs > 0);
});
