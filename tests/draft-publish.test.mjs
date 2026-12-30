import test from 'node:test';
import assert from 'node:assert/strict';
import { settleJob } from './helpers/wait.mjs';
import { qualityReview } from './helpers/assessment.mjs';
import { card } from './helpers/supplement-fixtures.mjs';
import { openLibrary, stagedModel } from './helpers/generation-baseline.mjs';
import { requestData } from './helpers/request-data.mjs';

/* The behaviour of the publication of a draft (`draft.publish.start`) that must be the same on both sides of its migration switch: this suite runs as it is on the legacy
   path and, through draft-publish.runtime.test.mjs, on the runtime (`generationPublish`). */

const source = { id: 's', title: 'Notes', text: 'Architecture sets principles that guide how a system is designed and changed.' };
const base = (id, n) => ({ ...card(id, 's', source.text), objective: `Explain principle ${n}`, prompt: `What guides design question ${n}?` });

/** A model for the reviews of a publication; `failing` names the cards whose review does not pass. */
function reviewer(failing = []) {
  const staged = stagedModel();
  return { staged, complete: async (system, prompt, context) => {
    if (!system.startsWith('Act as a strict')) return staged.complete(system, prompt, context);
    const review = qualityReview(requestData(prompt).candidate);
    for (const check of review.checks) if (failing.includes(check.cardId)) check.sourceSupport = 'fail';
    return JSON.stringify(review);
  } };
}
async function library(t, model) {
  const opened = await openLibrary(t, { prefix: 'study-s36-', model: model.complete });
  await opened.service.call('source.add', source);
  await opened.service.store.update(state => { state.decks.push({ id: 't', title: 'Target', course: 'A', cards: [base('old', 0)], createdAt: '2026-09-29T00:00:00.000Z' }); });
  const saved = await opened.service.call('draft.save', { deck: { id: 'd', title: 'Architecture', cards: [base('a', 1), base('b', 2)], course: 'A' } });
  const notices = []; opened.service.notify = notice => notices.push(notice);
  return { ...opened, notices, args: { id: 'd', draftVersion: saved.draftVersion, mergeTargetId: 't' } };
}
const stateOf = async service => service.call('export');
const noticesOf = notices => notices.filter(notice => /发布任务|publication task/.test(notice.text));

async function planBeforeWrite(service, args) {
  const invoke = service.runtime.invoke.bind(service.runtime);
  let decision;
  service.runtime.invoke = async (api, action, payload, services) => {
    if (api === 'authoring.v1' && action === 'draft.publish') {
      // Stop at the real write boundary on both implementations. The older job runs its preflight inside this call.
      decision = payload.planned ? payload.publishDecision : (await invoke(api, 'draft.publish.plan', payload, services)).decision;
      throw new Error('Stopped before writing');
    }
    return invoke(api, action, payload, services);
  };
  const started = await service.call('draft.publish.start', { ...args, requireReviewed: true });
  const done = await settleJob(service, started.jobId);
  assert.equal(done.status, 'failed');
  assert.match(done.stage, /Stopped before writing/);
  return decision;
}

test('review-only publication keeps unchecked cards at the write boundary when the reviewer is offline', async t => {
  const { service, args } = await library(t, { complete: async () => { throw new Error('Offline'); } });
  await assert.rejects(service.call('draft.publish.start', { ...args, requireReviewed: 'true' }), /requireReviewed/);
  const decision = await planBeforeWrite(service, args);
  assert.deepEqual(decision.acceptedIds, []);
  assert.deepEqual(decision.uncheckedIds, ['a', 'b']);
  assert.deepEqual(Object.keys(decision.rejectedIssues), ['a', 'b']);
  assert.equal((await service.call('draft.get', { id: args.id })).draftVersion, args.draftVersion);
});

test('both cards pass their review and go into the target deck once; the draft is gone; the job reports what went in; the session is told once', async t => {
  const { service, args, notices } = await library(t, reviewer());
  const started = await service.call('draft.publish.start', args);
  assert.equal(started.draftId, 'd');
  const done = await settleJob(service, started.jobId);
  assert.equal(done.status, 'complete', done.stage);
  const state = await stateOf(service);
  assert.deepEqual(state.decks.find(deck => deck.id === 't').cards.map(item => item.id), ['old', 'a', 'b']);
  assert.ok(!state.drafts.some(draft => draft.id === 'd'));
  assert.deepEqual([done.added, done.total, done.accepted, done.rejected, done.deckId], [2, 3, 2, 0, 't']);
  assert.equal(noticesOf(notices).length, 1);
});

test('a card that does not pass its review stays in a draft of its own, and the job says how many went in', async t => {
  const { service, args } = await library(t, reviewer(['b']));
  const done = await settleJob(service, (await service.call('draft.publish.start', args)).jobId);
  assert.equal(done.status, 'complete', done.stage);
  const state = await stateOf(service);
  assert.deepEqual(state.decks.find(deck => deck.id === 't').cards.map(item => item.id), ['old', 'a']);
  assert.deepEqual([done.accepted, done.rejected], [1, 1]);
  assert.ok(done.rejectedDraftId && state.drafts.some(draft => draft.id === done.rejectedDraftId));
});

test('a draft that changed since it was opened is refused before anything is queued, and one publication per draft at a time', async t => {
  const { service, args } = await library(t, reviewer());
  await assert.rejects(service.call('draft.publish.start', { ...args, draftVersion: args.draftVersion + 1 }), /草稿已更新/);
  const first = await service.call('draft.publish.start', args);
  await assert.rejects(service.call('draft.publish.start', args), /这份草稿已有后台任务|草稿已更新|not found|Draft/);
  assert.equal((await settleJob(service, first.jobId)).status, 'complete');
});

test('structured publication follows IDs, verifies punctuation locally and isolates factual blockers', async t => {
  let calls = 0;
  const { service, args } = await library(t, { complete: async (_system, prompt) => {
    calls++;
    const { checks } = qualityReview(requestData(prompt).candidate);
    for (const check of checks) check.sourceSupport = 'fail';
    return JSON.stringify({
      schemaVersion: 2, checks: checks.reverse(), summary: 'Reviewed',
      findings: [
        { cardId: 'a', code: 'QUOTE_FORMAT', dimension: 'sourceSupport', severity: 'blocker', text: 'Check final punctuation.' },
        { cardId: 'b', code: 'FACT_ERROR', dimension: 'sourceSupport', severity: 'blocker', text: 'Compare with a. Consider rewriting.' },
      ],
    });
  } });
  const done = await settleJob(service, (await service.call('draft.publish.start', { ...args, requireReviewed: true })).jobId);
  assert.equal(done.status, 'complete', done.stage);
  assert.equal(calls, 1);
  assert.deepEqual([done.accepted, done.rejected], [1, 1]);
  assert.deepEqual((await stateOf(service)).decks.find(d => d.id === 't').cards.map(c => c.id), ['old', 'a']);
});

test('an invalid structured batch stays unchecked and does not fan out into paid per-card re-asks', async t => {
  let calls = 0;
  const { service, args } = await library(t, { complete: async (_system, prompt) => {
    calls++;
    const { checks } = qualityReview(requestData(prompt).candidate);
    return JSON.stringify({ schemaVersion: 2, checks, findings: [{ severity: 'maybe' }], summary: 'Malformed' });
  } });
  const decision = await planBeforeWrite(service, args);
  assert.deepEqual(decision.uncheckedIds, ['a', 'b']);
  assert.deepEqual(decision.acceptedIds, []);
  assert.equal(calls, 2);
});

test('a hint copied from the Chinese answer is held back before the model can approve it', async t => {
  let calls = 0;
  const { service } = await openLibrary(t, { prefix: 'study-leak-', model: async (_system, prompt) => {
    calls++;
    const { checks } = qualityReview(requestData(prompt).candidate);
    return JSON.stringify({ schemaVersion: 2, checks, findings: [], summary: 'All pass' });
  } });
  const fact = '先进先出队列按照元素进入的顺序依次取出元素。';
  await service.call('source.add', { id: 's', title: '数据结构', text: fact });
  const leaked = {
    ...card('q1', 's', fact), kind: 'open', topic: '队列', objective: '应用先进先出的规则',
    prompt: '空队列先放入红球再放入蓝球，先取出什么颜色的球？为什么？',
    hint: '先取出红球。', answer: '先取出红球。', rubric: '指出颜色并说明入队顺序的作用。',
    explanation: '红球比蓝球先进入队列，按先进先出的规则先离开。', misconception: '把队列当成栈。',
  };
  const saved = await service.call('draft.save', { deck: { id: 'd', title: '队列', cards: [leaked] } });
  const decision = await planBeforeWrite(service, { id: 'd', draftVersion: saved.draftVersion });
  assert.deepEqual(decision.acceptedIds, []);
  assert.deepEqual(decision.rejectedIssues.q1, ['Card 1: hint reveals the answer']);
  assert.equal(calls, 0);
});
