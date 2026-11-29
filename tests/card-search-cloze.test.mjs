/* card.search / card.find (#1824, #1895): a question is found by what it says now. A cloze by its current sentence, its answers and their accepted wordings, never
   by the wording it had before an edit; a choice question by its options; and a question frozen in the slain deck is not offered unless that deck is asked for.
   Answers are searched for every kind of question, as in search.content (#1873). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { StudyService } from '../lib/service.js';
import { notify } from '../lib/inbox.js';
import { privateRoot } from './helpers/model-family-baseline.mjs';

const OLD = '旧版：二分查找要求序列{{order}}才能折半。';
/* Written outside the app and pasted in: no citations are asked of it. */
const card = (id, extra) => ({ id, topic: '查找', objective: '说出前提', hint: '想想', explanation: '因为。', misconception: '以为无序也行。', importedFromJson: true, citations: [], ...extra });
const cloze = (id, extra) => card(id, { kind: 'cloze', prompt: OLD, answer: '有序', cloze: { text: OLD, answers: [{ id: 'order', value: '有序' }] }, ...extra });

async function setup(t, decks) {
  const service = new StudyService(await privateRoot(t, 'card-search-cloze-'));
  t.after(() => service.dispose());
  await service.store.update((state) => { state.decks.push(...decks); });
  return service;
}
const ids = (found) => found.results.map((result) => result.cardId);

test('editing a cloze refreshes card.search, card.find and existing inbox previews under the same card ID', async (t) => {
  const service = await setup(t, [
    { id: 'd', title: 'Search', cards: [cloze('c1')] },
    { id: 'other', title: 'Other', cards: [card('c1', { kind: 'open', prompt: '单调与递增排列', answer: 'other' })] },
  ]);
  const { id: letterId } = await service.store.update((state) => notify(state, { kind: 'followup', deckId: 'd', cardId: 'c1' }));
  const letter = async () => (await service.call('inbox')).items.find((item) => item.id === letterId);
  assert.equal((await letter()).promptFull, OLD.replace('{{order}}', '＿＿'));
  assert.deepEqual(ids(await service.call('card.search', { query: '折半' })), ['c1'], 'before the edit the old sentence is found');
  await service.call('card.update', { deckId: 'd', cardId: 'c1', reason: 'reword',
    patch: { cloze: { text: '新版：检索前先做排序，使序列{{order}}。', answers: [{ id: 'order', value: '单调', accept: ['递增排列'] }] } } });
  assert.deepEqual(ids(await service.call('card.search', { query: '检索前' })), ['c1'], 'the new sentence');
  for (const action of ['card.search', 'card.find']) {
    for (const query of ['单调', '递增排列']) {
      const found = await service.call(action, { deckId: 'd', query });
      assert.deepEqual(found.results.map(({ deckId, cardId }) => [deckId, cardId]), [['d', 'c1']], `${action} ${query}`);
    }
  }
  assert.equal((await service.call('card.search', { query: '折半' })).total, 0, 'the old wording is gone');
  const [hit] = (await service.call('card.search', { query: '检索前' })).results;
  assert.equal(hit.prompt, '新版：检索前先做排序，使序列＿＿。', 'the result shows the current sentence with a blank, not {{order}}');
  assert.equal((await letter()).promptFull, hit.prompt, 'the same letter previews current question text');
});

test('a cloze card whose stored prompt is stale and whose answer field disagrees is read by its cloze text and answers', async (t) => {
  const service = await setup(t, [{ id: 'd', title: 'Search', cards: [cloze('c1', { prompt: '更早的写法 {{order}}', answer: 'STALE',
    cloze: { text: '现在的句子{{order}}。', answers: [{ id: 'order', value: '最新答案', accept: ['同义说法'] }] } })] }]);
  assert.deepEqual(ids(await service.call('card.search', { query: '现在的句子' })), ['c1']);
  assert.deepEqual(ids(await service.call('card.search', { query: '同义说法' })), ['c1']);
  assert.equal((await service.call('card.search', { query: '更早的写法' })).total, 0);
  assert.equal((await service.call('card.search', { query: 'STALE' })).total, 0, 'a stale card.answer is not searched');
});

test('a cloze without blank answers still falls back to its card.answer and prompt', async (t) => {
  const service = await setup(t, [{ id: 'd', title: 'Search', cards: [cloze('c1', { prompt: '回退的题干', answer: '回退的答案', cloze: { text: '', answers: [] } })] }]);
  assert.deepEqual(ids(await service.call('card.search', { query: '回退的题干' })), ['c1']);
  assert.deepEqual(ids(await service.call('card.search', { query: '回退的答案' })), ['c1']);
});

test('a stored cloze without prompt is safe to preview in the inbox', async (t) => {
  const service = await setup(t, [{ id: 'd', title: 'Search', cards: [cloze('c1', { prompt: undefined })] }]);
  await service.store.update((state) => { notify(state, { kind: 'link', deckId: 'd', cardId: 'c1' }); });
  const [letter] = (await service.call('inbox')).items;
  assert.equal(letter.promptFull, OLD.replace('{{order}}', '＿＿'));
});

test('answers are searched for every kind: an open question by its answer, a choice question by its options', async (t) => {
  const service = await setup(t, [{ id: 'd', title: 'Search', cards: [
    card('q1', { kind: 'open', prompt: '什么是熵增？', answer: '孤立系统的无序度不减' }),
    card('q2', { kind: 'quiz', prompt: '哪个协议可靠？', answer: 'TCP', options: [{ id: 'a', text: 'TCP', correct: true }, { id: 'b', text: 'UDP数据报', correct: false }] }),
  ] }]);
  assert.deepEqual(ids(await service.call('card.search', { query: '无序度' })), ['q1']);
  assert.deepEqual(ids(await service.call('card.search', { query: 'UDP数据报' })), ['q2'], 'a wrong option finds the question too');
});

test('a question frozen in the slain deck is not offered, unless that deck is asked for', async (t) => {
  const service = await setup(t, [
    { id: 'd', title: 'Search', cards: [cloze('c1')] },
    { id: 'slain-open', title: '斩题组', systemKind: 'slain', archived: false, cards: [cloze('s1')] },
    { id: 'slain-archived', title: '斩题组', systemKind: 'slain', archived: true, cards: [cloze('s2')] },
  ]);
  assert.deepEqual(ids(await service.call('card.search', { query: '折半' })), ['c1']);
  assert.deepEqual(ids(await service.call('card.search', { query: '折半', includeArchived: true })), ['c1'], 'includeArchived does not open the slain deck');
  assert.deepEqual(ids(await service.call('card.search', { query: '折半', deckId: 'slain-open' })), ['s1'], 'asked for by id it is searched');
  assert.deepEqual(ids(await service.call('card.search', { query: '折半', deckIds: ['slain-archived'], includeArchived: true })), ['s2']);
});
