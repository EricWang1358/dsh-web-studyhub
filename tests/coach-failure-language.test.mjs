/* #1943: the coach's background-task summaries of a rate limit, a timeout or a provider outage follow the interface language. The sentences are stored in
   Chinese (lib/model-retry.js modelFailureMessage) and put into English with the rest of the application's prose when a response goes out in English
   (lib/application-messages.js localizeAppResponse, as lib/host.js calls it for the DSH panel and the desktop). The 错题本 and a call of the 任务 console
   read the cause out of that sentence, so both must find the same one in either language. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { StudyService } from '../lib/service.js';
import { createFakeModel } from '../scripts/fake-model.mjs';
import { modelFailureMessage } from '../lib/model-retry.js';
import { localizeAppMessage, localizeAppResponse } from '../lib/application-messages.js';
import { loadUi } from './helpers/ui-module.mjs';

const m = await loadUi(`
  export { variantFailureText } from './ui/wrongbook-model.js';
  export { callErrorText } from './ui/generation-status.js';
  export { setUiLanguage } from './ui/i18n.js';
`);
const han = /[㐀-鿿]/;
const inLanguage = (language, work) => { m.setUiLanguage(language); try { return work(); } finally { m.setUiLanguage('zh'); } };
const failure = (message, extra = {}) => Object.assign(new Error(message), extra);

/** Every kind of model failure modelFailureMessage words itself, each with what its English must still say. */
const KINDS = {
  'rate limit': [failure('Too many', { code: 'RATE_LIMIT', status: 429 }), /rate.?limit/i],
  'rate limit after retries': [failure('Too many', { status: 429, attempts: 3 }), /rate.?limit.*retried automatically 2 times/i],
  'rate limit after one retry': [failure('Too many', { status: 429, attempts: 2 }), /retried automatically 1 time$/i],
  timeout: [failure('Model timed out after 90s', { name: 'TimeoutError' }), /timed out/i],
  outage: [failure('503 service unavailable', { status: 503 }), /temporarily unavailable/i],
  'outage after retries': [failure('overloaded', { attempts: 3 }), /temporarily unavailable.*retried automatically 2 times/i],
  'empty reply': [failure('Model returned no text'), /returned no text/i],
  'empty reply after retries': [failure('Model returned no text', { attempts: 3 }), /returned no text.*retried automatically 2 times/i],
  'output limit': [failure('cut', { code: 'MAX_TOKENS' }), /output limit.*reasoning level/i],
};

test('every sentence of a failed model call has English, and Chinese stays as it is', () => {
  for (const [kind, [error, says]] of Object.entries(KINDS)) {
    const chinese = modelFailureMessage(error), english = localizeAppMessage(chinese);
    assert.match(chinese, han, kind);
    assert.doesNotMatch(english, han, `${kind}: ${english}`);
    assert.match(english, says, kind);
    assert.equal(localizeAppMessage(chinese, 'zh'), chinese, kind);
  }
  assert.equal(localizeAppMessage(modelFailureMessage(failure('provider said: nope'))), 'provider said: nope', 'provider prose is left alone');
});

/* Every other sentence a failed or skipped batch of 为你定制 hands the 错题本 (lib/contexts/coach/worker.js variantStates and writePreparedBatch). */
const BATCH_SENTENCES = ['这批变式没有通过校验，已跳过', '定制题已经备满', '没有写出通过校验的变式', '这道题没有写出通过校验的变式，已跳过',
  '后台执行器暂时不可用，请稍后再试', '这批备题已取消', '未开启备题', '没有需要准备的题', '学习档案或备题授权已变更，已丢弃旧结果',
  '今天已暂停备题；继续后才会开始新的一批。', '今天的备题次数已用完；明天会继续，也可以在任务里调高。'];

test('the 错题本 names the same cause for the English sentence as for the Chinese one', () => {
  const sentences = [...Object.values(KINDS).map(([error]) => modelFailureMessage(error)), ...BATCH_SENTENCES];
  const generic = inLanguage('en', () => m.variantFailureText(''));
  const named = new Set();
  for (const chinese of sentences) {
    const english = localizeAppMessage(chinese);
    assert.doesNotMatch(english, han, chinese);
    const expected = inLanguage('en', () => m.variantFailureText(chinese));
    assert.equal(inLanguage('en', () => m.variantFailureText(english)), expected, `${chinese} -> ${english}`);
    if (expected !== generic) named.add(expected);
  }
  assert.equal(named.size, 6, 'quality check, full pool, no answer, rate limit, background service and service unavailable are each still named');
});

test('a provider message that only resembles one of those sentences is not given its cause', () => {
  const generic = inLanguage('en', () => m.variantFailureText(''));
  for (const prose of ['400 Bad Request: request failed validation: unknown parameter "reasoning"', 'Your accurate limit setting is wrong'])
    assert.equal(inLanguage('en', () => m.variantFailureText(prose)), generic, prose);
});

test('a call of the 任务 console reads the same from the English sentence as from the Chinese one', () => {
  for (const [kind, [error]] of Object.entries(KINDS)) {
    const chinese = modelFailureMessage(error);
    const expected = inLanguage('en', () => m.callErrorText(chinese));
    const got = inLanguage('en', () => m.callErrorText(localizeAppMessage(chinese)));
    assert.equal(got, expected, kind);
  }
});

const source = { id: 'src', title: 'Memento notes', text: 'The Caretaker manages snapshot history without inspecting snapshot contents.' };
const card = { id: 'q1', kind: 'quiz', topic: 'Memento', objective: 'who keeps history', prompt: 'Who keeps the history of a Memento?', answer: 'Caretaker',
  hint: 'Who keeps it?', explanation: 'The Caretaker keeps history.', misconception: 'Treating the Memento as the manager.',
  citations: [{ sourceId: 'src', quote: 'The Caretaker manages snapshot history without inspecting snapshot contents.' }],
  options: [{ id: 'a', text: 'Caretaker', correct: true, explanation: 'It manages history.' }, { id: 'b', text: 'Memento', correct: false, explanation: 'It is the snapshot.' },
    { id: 'c', text: 'Originator', correct: false, explanation: 'It creates snapshots.' }] };

test('a batch the provider rate limits is told in English in the coach status, the snapshot and the day row, as the host sends them', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-coach-language-'));
  const model = createFakeModel({});
  const service = new StudyService(root, { complete: model, completeLight: model, coach: true });
  t.after(async () => { await service.dispose(); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  await service.call('source.add', source);
  await service.call('draft.save', { deck: { id: 'd', title: 'Patterns', cards: [card] } });
  await service.call('draft.publish', { id: 'd' });
  service.light = async () => { throw failure('Too many requests', { status: 429, attempts: 3 }); };
  await service.call('coach.variants', { cards: [{ deckId: 'd', cardId: 'q1' }], consent: true });
  await service.call('coach.prepare');

  const status = await service.call('coach.status');
  assert.equal(status.failedCards.length, 1, JSON.stringify(status));
  assert.match(status.failedCards[0].message, /被限流了，已自动重试 2 次/);
  const english = localizeAppResponse(status, 'coach.status', 'en');
  assert.match(english.failedCards[0].message, /rate.?limit/i);
  for (const task of english.tasks) assert.doesNotMatch(`${task.label} ${task.message}`, han);

  const snapshot = localizeAppResponse(await service.call('snapshot', {}), 'snapshot', 'en');
  assert.doesNotMatch(snapshot.coach.failedCards[0].message, han);
  const day = snapshot.jobs.find((job) => job.type === 'coach-daily');
  const written = day.contract.events.map((event) => event.text).filter(Boolean);
  assert.equal(written.length, 1, JSON.stringify(day.contract.events));
  assert.match(written[0], /rate.?limit/i);
  assert.doesNotMatch(written.join(' '), han);
  assert.equal(localizeAppResponse(status, 'coach.status', 'zh'), status);
});
