import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStudyRuntime } from '../lib/runtime/builtins.js';
import { Store } from '../lib/store.js';

test('bank appends once, rejects conflicts and preserves the existing card schedule', async t => {
  const root = await mkdtemp(join(tmpdir(), 'study-bank-v2-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const evidence = 'Bridge separates an abstraction from its implementation so both can vary independently.';
  const old = { id: 'old', kind: 'flashcard', topic: 'Bridge', objective: 'Old target', prompt: 'Old question?',
    answer: 'Two dimensions.', hint: 'Dimensions.', explanation: 'The two dimensions vary independently.', misconception: 'Only one dimension changes.',
    citations: [{ sourceId: 's', quote: evidence }], review: { due: '2030-01-01', interval: 20, repetitions: 8, easeFactor: 2.8 }, custom: 'kept' };
  await new Store(root).update(state => {
    state.sources.push({ id: 's', title: 'Evidence', text: evidence });
    state.decks.push({ id: 'd', title: 'Bank', cards: [old] });
  });
  const runtime = createStudyRuntime(root, { contexts: ['bank', 'materials'] });
  const candidate = { ...old, id: 'new', objective: 'New target', prompt: 'New question?' };
  delete candidate.review;
  const args = { deckId: 'd', operationId: 'op', expectedVersion: 0, cards: [candidate] };
  const receipt = await runtime.call('bank.append', args);
  assert.equal(receipt.added, 1);
  assert.deepEqual(receipt.cardIds, ['new']);
  assert.equal((await runtime.call('bank.append', args)).replayed, true);
  const stored = (await runtime.call('bank.get', { deckId: 'd' })).deck;
  assert.deepEqual(stored.cards[0], old);
  assert.equal(stored.cards.length, 2);
  await assert.rejects(runtime.call('bank.append', { ...args, cards: [{ ...candidate, prompt: 'Changed' }] }), /operation.*conflict/i);
  await assert.rejects(runtime.call('bank.append', { ...args, operationId: 'op2' }), /version/i);
});

test('bank.append deduplicates cloze cards by normalized cloze.text rather than stale or generic prompt (#1855)', async t => {
  const root = await mkdtemp(join(tmpdir(), 'study-bank-cloze-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const evidence = 'TCP establishes a reliable stream via a three-way handshake, whereas UDP is connectionless.';
  const existingCloze = {
    id: 'cloze-1',
    kind: 'cloze',
    topic: 'Transport',
    objective: 'Compare TCP and UDP setup',
    prompt: 'Fill in the blank:',
    answer: 'three-way',
    hint: 'Count the packets exchanged during connection setup.',
    explanation: 'SYN, SYN-ACK, ACK.',
    misconception: 'Two packets are enough.',
    cloze: {
      text: 'TCP establishes a reliable stream via a {{c1}} handshake.',
      answers: [{ id: 'c1', value: 'three-way' }],
    },
    citations: [{ sourceId: 's', quote: evidence }],
  };
  await new Store(root).update(state => {
    state.sources.push({ id: 's', title: 'Transport Notes', text: evidence });
    state.decks.push({ id: 'd', title: 'Transport Bank', cards: [existingCloze] });
  });
  const runtime = createStudyRuntime(root, { contexts: ['bank', 'materials'] });

  // 1) Same cloze.text (even with a different prompt) must be rejected as a duplicate
  await assert.rejects(
    runtime.call('bank.append', {
      deckId: 'd',
      operationId: 'op-dup-existing',
      expectedVersion: 0,
      cards: [{
        ...existingCloze,
        id: 'cloze-dup',
        objective: 'Identify handshake steps',
        prompt: 'Complete the TCP statement:',
        cloze: {
          text: '  tcp establishes a reliable stream via a {{c1}} handshake. ',
          answers: [{ id: 'c1', value: 'three-way' }],
        },
      }],
    }),
    /duplicates an existing question/i,
  );

  // 2) Different cloze.text sharing the same generic/stale prompt must be accepted
  const distinctCloze = {
    ...existingCloze,
    id: 'cloze-2',
    objective: 'Describe UDP connection model',
    prompt: 'Fill in the blank:',
    answer: 'connectionless',
    cloze: {
      text: 'Unlike TCP, UDP is {{c1}}.',
      answers: [{ id: 'c1', value: 'connectionless' }],
    },
  };
  const added = await runtime.call('bank.append', {
    deckId: 'd',
    operationId: 'op-distinct-cloze',
    expectedVersion: 0,
    cards: [distinctCloze],
  });
  assert.equal(added.added, 1);
  assert.deepEqual(added.cardIds, ['cloze-2']);

  // 3) Two cloze cards in the same batch with identical normalized cloze.text (but different prompts) must be rejected
  await assert.rejects(
    runtime.call('bank.append', {
      deckId: 'd',
      operationId: 'op-dup-batch',
      expectedVersion: 1,
      cards: [
        {
          ...existingCloze,
          id: 'cloze-b1',
          objective: 'Batch target 1',
          prompt: 'Prompt variant A',
          cloze: { text: 'Flow control uses a {{c1}} window.', answers: [{ id: 'c1', value: 'sliding' }] },
        },
        {
          ...existingCloze,
          id: 'cloze-b2',
          objective: 'Batch target 2',
          prompt: 'Prompt variant B',
          cloze: { text: 'flow control uses a {{c1}} window.', answers: [{ id: 'c1', value: 'sliding' }] },
        },
      ],
    }),
    /duplicates an existing question/i,
  );
});
