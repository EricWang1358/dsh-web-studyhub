import test from 'node:test';
import assert from 'node:assert/strict';
import { createOperations } from '../lib/contexts/recording/operations.js';

const QUOTE = 'TCP uses three-way handshake and UDP is connectionless.';

function makePorts(state, complete, deps) {
  const ports = {
    state: {
      root: '/lib',
      read: async () => structuredClone(state),
      update: async (fn) => fn(state),
    },
    work: { captureQueues: new Map() },
    complete,
  };
  return createOperations(ports, deps);
}

function baseState(cards = []) {
  return {
    decks: [
      {
        id: 'd1',
        title: 'Networking',
        folder: 'CS',
        course: 'CS',
        cards,
      },
    ],
    sources: [{ id: 's1', title: 'Notes', text: QUOTE, courses: ['CS'] }],
    drafts: [],
    attempts: [],
    inbox: [],
    settings: {},
    courses: ['CS'],
    focus: {},
    ingest: null,
  };
}

function makeClozeCard(id, { clozeText, stalePrompt = 'Stale deleted prompt?', value = 'three-way', topic = 'Transport' } = {}) {
  return {
    id,
    kind: 'cloze',
    topic,
    objective: `Objective ${id}`,
    prompt: stalePrompt,
    answer: '',
    hint: 'Consider the protocol mechanism.',
    explanation: 'Grounded in the networking notes.',
    misconception: 'Confusing connection setup with teardown.',
    citations: [{ sourceId: 's1', quote: QUOTE }],
    cloze: { text: clozeText, answers: [{ id: 'b1', value }] },
  };
}

test('capture reads masked cloze.text for requiredBy related.prompt and prerequisiteFor.prompt (#1876)', async () => {
  const dependent = makeClozeCard('c-dep', {
    clozeText: 'TCP uses {{b1}} handshake.',
    stalePrompt: 'Stale deleted dependent prompt',
  });
  const state = baseState([dependent]);
  const seenPrompts = [];
  const complete = async (system, prompt) => {
    seenPrompts.push({ system, prompt });
    if (system.startsWith('You file')) {
      return JSON.stringify({ duplicateOf: null, deckId: 'd1', newDeck: null, topic: 'Transport', reason: 'prereq' });
    }
    return JSON.stringify({
      grounded: true,
      note: '',
      card: {
        kind: 'flashcard',
        topic: 'Transport',
        objective: 'Define SYN-ACK',
        prompt: 'What does SYN-ACK signify?',
        answer: 'Acknowledgment of SYN.',
        hint: 'Second step of handshake.',
        explanation: 'Server replies with SYN-ACK.',
        misconception: 'Thinking ACK precedes SYN.',
        citations: [{ sourceId: 's1', quote: QUOTE }],
      },
    });
  };
  const { handlers } = makePorts(state, complete);
  const res = await handlers.capture({
    input: 'What does SYN-ACK signify?',
    requiredBy: { deckId: 'd1', cardId: 'c-dep' },
  });

  const placementPayload = JSON.parse(seenPrompts[0].prompt);
  assert.equal(placementPayload.prerequisiteFor.prompt, 'TCP uses ＿＿ handshake.');
  assert.equal(res.prerequisiteFor.prompt, 'TCP uses ＿＿ handshake.');
  assert.equal(res.answer, 'Acknowledgment of SYN.');
  assert.equal(res.status, 'added');
});

test('capture deduplicates against updated cloze.text, returns masked prompt, and ignores stale card.prompt (#1876)', async () => {
  const existing = makeClozeCard('c-existing', {
    clozeText: 'HTTP is {{b1}}.',
    stalePrompt: 'Old deleted HTTP prompt?',
    value: 'stateless',
  });

  const runWithAuthorPrompt = async (authorPrompt, question = 'Check HTTP property') => {
    const state = baseState([existing]);
    const prompts = [];
    const complete = async (_system, prompt) => {
      prompts.push(prompt);
      return JSON.stringify({
        grounded: true,
        note: '',
        card: {
          kind: 'flashcard',
          topic: 'Transport',
          objective: 'Fresh objective',
          prompt: authorPrompt,
          answer: 'stateless',
          hint: 'Think about request state.',
          explanation: 'HTTP carries no session state by itself.',
          misconception: 'Thinking HTTP is stateful.',
          citations: [{ sourceId: 's1', quote: QUOTE }],
        },
      });
    };
    const { handlers } = makePorts(state, complete);
    const result = await handlers.capture({ question, deckId: 'd1' });
    return { ...result, prompts };
  };

  const dup = await runWithAuthorPrompt('HTTP is ＿＿.');
  assert.equal(dup.status, 'duplicate');
  assert.equal(dup.cardId, 'c-existing');
  assert.equal(dup.prompt, 'HTTP is ＿＿.');
  assert.equal(dup.prompts.length, 1, 'a known duplicate needs no second model call');
  assert.equal(JSON.parse(dup.prompts[0].split('\nDATA:\n')[1]).existingQuestions[0].topics[0].cards[0].prompt, 'HTTP is ＿＿.');

  const typedDuplicate = await runWithAuthorPrompt('The model should not be called', 'HTTP is ＿＿.');
  assert.equal(typedDuplicate.cardId, 'c-existing');
  assert.deepEqual(typedDuplicate.prompts, []);

  const added = await runWithAuthorPrompt('Old deleted HTTP prompt?', 'Old deleted HTTP prompt?');
  assert.equal(added.status, 'added');
  assert.equal(added.prompt, 'Old deleted HTTP prompt?');

  const differentBlank = await runWithAuthorPrompt('HTTP ＿＿ is.', 'HTTP ＿＿ is.');
  assert.equal(differentBlank.status, 'added');
});

test('capture formats cloze.answers when answer is missing on added cloze card and updates inbox detail (#1876)', async () => {
  const dependent = makeClozeCard('c-dep', { clozeText: 'Base {{b1}} card.' });
  const state = baseState([dependent]);
  const fakeCaptureQuestion = async () => ({
    deckId: 'd1',
    newDeck: null,
    topic: 'Transport',
    note: null,
    card: {
      id: 'c-new-cloze',
      kind: 'cloze',
      topic: 'Transport',
      objective: 'Identify two flags',
      answer: '',
      cloze: {
        text: 'TCP uses {{b1}} and {{b2}} flags.',
        answers: [{ id: 'b1', value: 'SYN' }, { id: 'b2', value: 'ACK' }],
      },
    },
  });
  const { handlers } = makePorts(state, async () => '{}', { captureQuestion: fakeCaptureQuestion });
  const res = await handlers.capture({
    question: 'Which flags establish TCP?',
    requiredBy: { deckId: 'd1', cardId: 'c-dep' },
  });
  assert.equal(res.status, 'added');
  assert.equal(res.prompt, 'TCP uses ＿＿ and ＿＿ flags.');
  assert.equal(res.answer, 'SYN / ACK');
  assert.equal(state.inbox.length, 1);
  assert.equal(state.inbox[0].detail, '新增前置题：TCP uses ＿＿ and ＿＿ flags.');
});

test('ingest deduplicates against updated cloze.text and does not falsely match stale card.prompt (#1876)', async () => {
  const existing = makeClozeCard('c-udp', {
    clozeText: 'UDP is {{b1}}.',
    stalePrompt: 'Old deleted UDP prompt?',
    value: 'connectionless',
  });
  const state = baseState([existing]);
  const complete = async () => JSON.stringify({
    items: [
      {
        kind: 'flashcard',
        topic: 'Transport',
        objective: 'UDP delivery model',
        prompt: 'UDP is ＿＿.',
        answer: 'connectionless',
        answerFrom: 'material',
        hint: 'Think about handshakes.',
        explanation: 'UDP sends datagrams directly.',
        misconception: 'Thinking UDP establishes connections.',
        quotes: ['TCP uses three-way handshake and UDP is connectionless.'],
        learner: { selected: [], wrong: false },
      },
      {
        kind: 'flashcard',
        topic: 'Transport',
        objective: 'Stale prompt check',
        prompt: 'Old deleted UDP prompt?',
        answer: 'new answer',
        answerFrom: 'material',
        hint: 'Another hint.',
        explanation: 'Another explanation.',
        misconception: 'Another misconception.',
        quotes: ['TCP uses three-way handshake and UDP is connectionless.'],
        learner: { selected: [], wrong: false },
      },
    ],
    ignored: [],
  });
  const { handlers } = makePorts(state, complete);
  const report = await handlers.ingest({
    deckId: 'd1',
    text: 'TCP uses three-way handshake and UDP is connectionless.',
  });
  assert.equal(report.duplicates.length, 1);
  assert.equal(report.duplicates[0].prompt, 'UDP is ＿＿.');
  assert.equal(report.added.length, 1);
  assert.equal(report.added[0].prompt, 'Old deleted UDP prompt?');
});

test('ingest handles pure cloze card with missing card.prompt without TypeError and deduplicates batch by masked stem (#1876)', async () => {
  const state = baseState([]);
  const fakeParseIngest = async () => ({
    results: [
      {
        card: {
          id: 'cloze-1',
          kind: 'cloze',
          topic: 'Transport',
          objective: 'Pure cloze 1',
          cloze: { text: 'Pure {{b1}} stem.', answers: [{ id: 'b1', value: 'cloze' }] },
        },
        errors: [],
        inferred: false,
        wrong: false,
      },
      {
        card: {
          id: 'cloze-2',
          kind: 'cloze',
          topic: 'Transport',
          objective: 'Pure cloze 2',
          cloze: { text: 'Pure {{x}} stem.', answers: [{ id: 'x', value: 'cloze' }] },
        },
        errors: [],
        inferred: false,
        wrong: false,
      },
    ],
    ignored: [],
  });
  const { handlers } = makePorts(state, async () => '{}', { parseIngest: fakeParseIngest });
  const report = await handlers.ingest({
    deckId: 'd1',
    text: 'Pure cloze stem in pasted material.',
  });
  assert.equal(report.added.length, 1);
  assert.equal(report.added[0].prompt, 'Pure ＿＿ stem.');
  assert.equal(report.duplicates.length, 1);
  assert.equal(report.duplicates[0].prompt, 'Pure ＿＿ stem.');
});
