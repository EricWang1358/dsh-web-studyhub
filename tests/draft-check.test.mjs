import test from 'node:test';
import assert from 'node:assert/strict';
import { StudyService } from '../lib/service.js';
import { importExample } from '../lib/deck-format.js';
import { privateRoot } from './helpers/model-family-baseline.mjs';

test('checking the saved draft uses publication rules without a model, publication or a change to the draft', async t => {
  let modelCalls = 0;
  const service = new StudyService(await privateRoot(t, 'bank-check-', () => service.dispose()), {
    complete: async () => { modelCalls++; throw new Error('No model call expected'); },
  });
  const guide = await service.call('library.context', { area: 'bankMaintenance' });
  assert.match(guide.contract, /draft\.check \{id,draftVersion/);
  const imported = await service.call('deck.import', { text: importExample('flashcard', 'en'), draft: true });
  const { draftId: id, draftVersion } = imported.results[0];
  const draft = await service.call('draft.get', { id });
  const card = draft.cards[0];
  assert.equal(imported.added, 0);
  assert.deepEqual(await service.call('draft.check', { id, draftVersion }), {
    id, draftVersion, destination: null, passedIds: [card.id], uncheckedIds: [card.id], rejectedIssues: {},
  });
  assert.deepEqual(await service.call('draft.get', { id }), draft);

  const badQuote = { ...card, id: 'bad-quote', objective: 'Trace the interval', prompt: 'Which interval remains?',
    citations: [{ sourceId: 'absent', quote: 'A quote that cannot be found in these materials.' }] };
  const updated = await service.call('draft.save', { deck: { ...draft, cards: [card, { ...card, id: 'repeat' }, badQuote] } });
  const ref = { id, draftVersion: updated.draftVersion };
  const beforeCheck = await service.call('draft.get', { id });
  await assert.rejects(service.call('draft.check', { id }), /draftVersion/);
  await assert.rejects(service.call('draft.check', { id, draftVersion }), /Draft changed/);
  await assert.rejects(service.call('draft.check', { ...ref, mergeTargetId: 'absent' }), /目标题组不存在/);
  await assert.rejects(service.call('draft.check', { ...ref, mergeTargetId: 'one', deck: { id: 'another' } }), /目标题组冲突/);

  const report = await service.call('draft.check', ref);
  assert.deepEqual(report.passedIds, [card.id]);
  assert.deepEqual(report.uncheckedIds, [card.id]);
  assert.match(report.rejectedIssues.repeat.join(' '), /重复/);
  assert.match(report.rejectedIssues['bad-quote'].join(' '), /citation|quote|source/i);
  assert.deepEqual(await service.call('draft.get', { id }), beforeCheck);

  await service.call('source.add', { id: 'absent', title: 'Evidence', text: badQuote.citations[0].quote });
  const rechecked = await service.call('draft.check', ref);
  assert.ok(rechecked.passedIds.includes('bad-quote'), 'the same saved version is checked against the new material');
  assert.deepEqual(Object.keys(rechecked.rejectedIssues), ['repeat']);
  assert.equal((await service.call('export')).decks.length, 0);
  assert.equal(modelCalls, 0);
});

test('the draft check identifies a matched or explicitly selected destination and all-skipped imports keep the pending draft', async t => {
  const service = new StudyService(await privateRoot(t, 'bank-check-target-', () => service.dispose()));
  const input = JSON.parse(importExample('flashcard', 'en'));
  const course = 'Algorithms 101';
  await service.store.update(state => {
    state.decks.push(
      { id: 'other-folder', title: input.title, folder: 'Other', course, cards: [] },
      { id: 'matched', title: input.title, folder: input.folder, course, cards: [] },
    );
  });
  const makeDraft = title => service.call('deck.import', { draft: true, course, text: JSON.stringify({ ...input, title }) });
  const imported = await makeDraft(input.title);
  const [{ draftId: id, draftVersion, deckId }] = imported.results;
  assert.equal(deckId, 'matched');
  assert.deepEqual((await service.call('draft.check', { id, draftVersion })).destination, { id: deckId, title: input.title });

  const repeated = await makeDraft(input.title);
  assert.equal(repeated.skipped, 1);
  assert.equal(repeated.results[0].draftId, undefined);
  assert.equal((await service.call('draft.get', { id })).draftVersion, draftVersion);

  const fresh = await makeDraft('A separate bank');
  const ref = { id: fresh.results[0].draftId, draftVersion: fresh.results[0].draftVersion };
  assert.equal((await service.call('draft.check', ref)).destination, null);
  assert.deepEqual((await service.call('draft.check', { ...ref, mergeTargetId: 'other-folder' })).destination,
    { id: 'other-folder', title: input.title });
  assert.ok((await service.call('export')).decks.every(deck => deck.cards.length === 0));
});
