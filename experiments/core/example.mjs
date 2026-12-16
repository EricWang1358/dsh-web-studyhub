import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { StudyService } from '../../lib/service.js';
import { createFakeModel, FAKE_MODEL_ROUTE } from '../../scripts/fake-model.mjs';

const evidence = 'Binary search tests the middle element of a sorted array and rules out one half after each comparison. '
  + 'The ordered array makes the decision about which half to discard possible. '
  + 'If the search interval becomes empty, the target value is absent.';

function noFetch() {
  throw new Error('The offline example does not fetch.');
}

export async function runOfflineExample() {
  const root = await mkdtemp(join(tmpdir(), 'studyhub-core-example-'));
  const fake = createFakeModel();
  let modelCalls = 0, service;
  const complete = (...args) => {
    modelCalls++;
    return fake(...args);
  };
  try {
    service = new StudyService(root, {
      complete, light: complete, fetch: noFetch, model: FAKE_MODEL_ROUTE, language: 'en', coach: false,
    });
    const source = await service.call('source.add', { id: 'offline-source', title: 'Search methods', text: evidence });
    const started = await service.call('generate', { sourceIds: [source.id], kind: 'quiz', count: 1, language: 'en' });
    const waited = await service.call('job.wait', { jobId: started.jobId, timeoutSeconds: 20 });
    assert.equal(waited.status, 'complete');
    const draft = (await service.call('export')).drafts.find(candidate => candidate.id === waited.draftId);
    assert.equal(draft?.cards.length, 1);
    const result = await service.call('draft.publish.quick', { id: draft.id, draftVersion: draft.draftVersion });
    assert.equal(result.accepted, 1);
    const { deck } = await service.call('bank.get', { deckId: result.deckId });
    const [card] = deck.cards;
    const run = await service.call('review.start', { mode: 'path', fresh: true, scope: [{ deckId: deck.id, cardId: card.id }] });
    await service.call('review.answer', { runId: run.id, cardId: card.id,
      selected: [card.options.find(option => option.correct).id] });
    const stored = await service.call('bank.get', { deckId: deck.id });
    const review = stored.deck.cards[0]?.review;
    assert.ok(Number.isFinite(Date.parse(review?.due_at)) && review.repetitions > 0);
    assert.ok(modelCalls > 0);
    await service.dispose();
    service = null;
    const { stdout } = await promisify(execFile)(process.execPath, [
      '--import', new URL('./without-dsh.mjs', import.meta.url).href,
      fileURLToPath(new URL('./reopen.mjs', import.meta.url)), root, deck.id, card.id,
    ], { env: { ...process.env, STUDYHUB_CORE_GRAPH: process.env.STUDYHUB_CORE_REOPEN_GRAPH || '' }, encoding: 'utf8' });
    const reopened = JSON.parse(stdout);
    assert.equal(reopened.id, card.id);
    assert.deepEqual(reopened.review, review, 'the full schedule, including due_at, survives reopening');
    return { importedSources: 1, generatedCards: draft.cards.length, publishedCards: result.accepted,
      reviewedCards: 1, repetitions: reopened.review.repetitions, reopenedCards: 1, fakeModelCalls: modelCalls };
  } finally {
    try { await service?.dispose(); }
    finally { await rm(root, { recursive: true, force: true }); }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  console.log(JSON.stringify(await runOfflineExample(), null, 2));
}
