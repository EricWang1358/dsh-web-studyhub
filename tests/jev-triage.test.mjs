import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateDeck } from '../lib/generation.js';
import { generateBatched } from '../lib/batch.js';
import { saveJevSettings } from '../lib/jev-settings.js';
import { createJevRuntime } from '../lib/jev-runtime.js';
import { createJevUsage } from '../lib/jev-usage.js';
import { TRIAGE_CHECKS, buildTriageRequest, createPreReview, readTriage, rewriteFlagged, triageDeck } from '../lib/jev-triage.js';
import { authored, qualityPlan, qualityReview, withQualityStages } from './helpers/assessment.mjs';
import { startFakeJev } from './helpers/fake-jev.mjs';
import { requestData } from './helpers/request-data.mjs';

/* 出题预审: a cheap Jev pass over each candidate card BEFORE the one independent review. A confident failure sends the card back for
   one rewrite; EVERY card still goes through the independent review, which stays the only gate. The signals are kept with the draft. */

const source = { id: 's', title: 'Course notes', text: 'Architecture includes the principles guiding a system\'s design and evolution. Transactions isolate concurrent changes.' };
const quote = 'Architecture includes the principles guiding a system';
const flash = (id, prompt, extra = {}) => ({ id, kind: 'flashcard', topic: `Topic ${id}`, objective: `Objective ${id}`, prompt, answer: `Answer ${id}`,
  hint: 'Compare a current-state description with a constraint on permitted changes.', explanation: 'The quoted definition explicitly includes principles governing design and evolution.',
  misconception: 'Confusing a description with a constraint.', citations: [{ sourceId: 's', quote }], ...extra });
const quiz = (id, prompt) => ({ ...flash(id, prompt, { kind: 'quiz' }), options: ['a', 'b', 'c'].map(key => ({ id: key, text: `Option ${key} of ${id}`, correct: key === 'a', explanation: `Why ${key}` })) });
const han = /[㐀-鿿]/;

/** A fake whose noul answers are chosen per question text and check: table[prompt][check] = probability of "yes". */
const byCard = table => (name, question, state) => ({ type: 'noul', noul: table[state.question]?.[name] ?? (TRIAGE_CHECKS[name].fail === 'yes' ? 0.05 : 0.95) });

async function harness(t, serverOptions = {}) {
  const home = await mkdtemp(join(tmpdir(), 'study-jev-triage-'));
  const before = { DSH_HOME: process.env.DSH_HOME, JEV_API_KEY: process.env.JEV_API_KEY, JEV_BASE_URL: process.env.JEV_BASE_URL };
  process.env.DSH_HOME = home; delete process.env.JEV_API_KEY; delete process.env.JEV_BASE_URL;
  const fake = await startFakeJev(serverOptions);
  const runtime = createJevRuntime({ baseUrl: fake.baseUrl, sleep: async () => {}, random: () => 0, usage: createJevUsage() });
  t.after(async () => {
    await fake.close();
    for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    await rm(home, { recursive: true, force: true });
  });
  return { home, fake, runtime, open: () => saveJevSettings({ key: fake.key, confirm: true, enabled: true, features: { preReview: true } }) };
}

test('one request per card: the question, its options and answer, and the evidence; the checks that fit the kind', () => {
  const flashRequest = buildTriageRequest(flash('f', 'What guides design?'), [source]);
  assert.deepEqual(Object.keys(flashRequest.questions).sort(), ['answerInEvidence', 'needsSource', 'stemLeaksAnswer']);
  assert.equal(flashRequest.state.question, 'What guides design?');
  assert.equal(flashRequest.state.answer, 'Answer f');
  assert.deepEqual(flashRequest.state.evidence, [quote]);
  for (const question of Object.values(flashRequest.questions)) { assert.equal(question.type, 'noul'); assert.ok(question.instructions.length > 20); }
  const quizRequest = buildTriageRequest(quiz('q', 'Which is right?'), [source]);
  assert.deepEqual(Object.keys(quizRequest.questions).sort(), ['answerInEvidence', 'needsSource', 'oneDefensible', 'stemLeaksAnswer']);
  assert.deepEqual(quizRequest.state.options.map(option => option.correct), [true, false, false]);
  const judged = buildTriageRequest({ ...quiz('t', 'The Caretaker keeps the history.'), kind: 'truefalse', options: [
    { id: 'true', text: 'True', correct: true, explanation: 'x' }, { id: 'false', text: 'False', correct: false, explanation: 'y' }] }, [source]);
  assert.deepEqual(judged.state.options, [{ text: 'True', correct: true }, { text: 'False', correct: false }], 'a 判断题 is sent its two options like the choice kinds');
  const cloze = buildTriageRequest(flash('c', 'The {{b1}} guides design.', { kind: 'cloze' }), [source]);
  assert.deepEqual(Object.keys(cloze.questions).sort(), ['answerInEvidence', 'needsSource'], 'a cloze prompt contains its blanks, so "does the stem give it away" does not apply');
  // No evidence quote -> nothing to check the answer against.
  const bare = buildTriageRequest(flash('b', 'What?', { citations: [] }), [source]);
  assert.ok(!('answerInEvidence' in bare.questions));
  // Evidence is a short quote, not the whole source, and bounded.
  const long = buildTriageRequest(flash('l', 'What?', { citations: [{ sourceId: 's', quote: 'x'.repeat(5000) }] }), [source]);
  assert.ok(long.state.evidence[0].length <= 600);
});

test('a confident failure needs the failing side to reach the threshold; "does it reveal" fails on yes, "is it supported" fails on no', () => {
  const card = quiz('q', 'Which?');
  const signal = readTriage(card, { stemLeaksAnswer: { type: 'noul', noul: 0.93 }, needsSource: { type: 'noul', noul: 0.1 }, answerInEvidence: { type: 'noul', noul: 0.15 }, oneDefensible: { type: 'noul', noul: 0.9 } }, { threshold: 0.8 });
  assert.deepEqual(signal.checks.stemLeaksAnswer, { p: 0.93, failure: 0.93, failed: true });
  assert.deepEqual(signal.checks.needsSource, { p: 0.1, failure: 0.1, failed: false });
  assert.deepEqual(signal.checks.answerInEvidence, { p: 0.15, failure: 0.85, failed: true });
  assert.deepEqual(signal.checks.oneDefensible, { p: 0.9, failure: 0.1, failed: false });
  assert.equal(signal.flagged, true);
  assert.deepEqual(signal.failures.sort(), ['answerInEvidence', 'stemLeaksAnswer']);
  const edge = readTriage(card, { stemLeaksAnswer: { type: 'noul', noul: 0.8 }, needsSource: { type: 'noul', noul: 0.79 }, answerInEvidence: { type: 'noul', noul: 0.9 }, oneDefensible: { type: 'noul', noul: 0.9 } }, { threshold: 0.8 });
  assert.deepEqual(edge.failures, ['stemLeaksAnswer'], 'exactly at the line counts, just under it does not');
  const calm = readTriage(card, { stemLeaksAnswer: { type: 'noul', noul: 0.4 }, needsSource: { type: 'noul', noul: 0.5 }, answerInEvidence: { type: 'noul', noul: 0.6 }, oneDefensible: { type: 'noul', noul: 0.6 } }, { threshold: 0.8 });
  assert.equal(calm.flagged, false, 'an unsure Jev is not a failure');
});

test('triageDeck: every card is asked, with bounded concurrency; the gate and the failures never throw', async t => {
  const cards = Array.from({ length: 9 }, (_, index) => flash(`c${index}`, `Question ${index}?`));
  const h = await harness(t, { holdUntilInFlight: 2, answer: byCard({ 'Question 3?': { stemLeaksAnswer: 0.97 } }) });
  // Closed gate: nothing is sent.
  let result = await triageDeck({ runtime: h.runtime, cards, sources: [source], threshold: 0.8, concurrency: 3 });
  assert.equal(result.unavailable.reason, 'off');
  assert.deepEqual(result.signals, {});
  assert.equal(h.fake.requests.length, 0);
  await h.open();
  result = await triageDeck({ runtime: h.runtime, cards, sources: [source], threshold: 0.8, concurrency: 3 });
  assert.equal(Object.keys(result.signals).length, 9);
  assert.ok(h.fake.peak <= 3 && h.fake.peak >= 2, `peak ${h.fake.peak}`);
  assert.deepEqual(Object.entries(result.signals).filter(([, signal]) => signal.flagged).map(([id]) => id), ['c3']);
  assert.ok(result.usage.inputTokens > 0 && result.usage.calls === 9);
  // A bad key stops the run after one request.
  h.fake.requests.length = 0; h.fake.fail(401);
  result = await triageDeck({ runtime: h.runtime, cards, sources: [source], threshold: 0.8, concurrency: 1 });
  assert.equal(result.unavailable.reason, 'invalid-key');
  assert.equal(h.fake.requests.length, 1);
});

test('rewriteFlagged: only the flagged cards go to the author model; a valid rewrite replaces the card, an invalid one is ignored', async () => {
  const draft = { title: 'D', cards: [flash('a', 'Fine question?'), flash('b', 'The principles guiding design and evolution are what?'), flash('c', 'According to the text above, what is it?')] };
  const signals = { a: { flagged: false, failures: [] }, b: { flagged: true, failures: ['stemLeaksAnswer'] }, c: { flagged: true, failures: ['needsSource'] } };
  const seen = [];
  const complete = async (system, prompt) => {
    seen.push({ system, prompt });
    return JSON.stringify({ cards: [
      flash('b', 'What does an architecture\'s guiding set shape over time?'),
      { ...flash('c', 'Rewritten but with another kind'), kind: 'quiz' },
    ] });
  };
  const result = await rewriteFlagged({ complete, draft, signals, sources: [source] });
  assert.equal(seen.length, 1, 'one call for all flagged cards');
  const sent = JSON.parse(seen[0].prompt);
  assert.deepEqual(sent.cards.map(card => card.id), ['b', 'c']);
  assert.ok(sent.cards[0].problems.some(text => /reveal|give/i.test(text)));
  assert.ok(sent.cards[1].problems.some(text => /text|source|context/i.test(text)));
  assert.deepEqual(result.rewritten, ['b']);
  assert.equal(result.draft.cards[1].prompt, 'What does an architecture\'s guiding set shape over time?');
  assert.equal(result.draft.cards[2].prompt, 'According to the text above, what is it?', 'a kind change is refused, the original stays');
  assert.equal(result.draft.cards[0].prompt, 'Fine question?');
  assert.equal(draft.cards[1].prompt, 'The principles guiding design and evolution are what?', 'the input draft is not modified');
  // A failing model leaves everything as it was.
  const same = await rewriteFlagged({ complete: async () => { throw new Error('model down'); }, draft, signals, sources: [source] });
  assert.deepEqual(same.rewritten, []);
  assert.deepEqual(same.draft.cards.map(card => card.prompt), draft.cards.map(card => card.prompt));
  // A rewrite that breaks the card's evidence (a quote that is not in the source) is refused too.
  const broken = await rewriteFlagged({ complete: async () => JSON.stringify({ cards: [flash('b', 'New wording?', { citations: [{ sourceId: 's', quote: 'a quote that the source never contains' }] })] }), draft, signals, sources: [source] });
  assert.deepEqual(broken.rewritten, []);
});

test('generateDeck: Jev flags a card, it is rewritten once BEFORE the review, and every card still goes through the independent review', async t => {
  const h = await harness(t, { answer: byCard({ 'Leaky question?': { stemLeaksAnswer: 0.96 }, 'Fine question?': {} }) });
  await h.open();
  const deck = { title: 'D', cards: [flash('ok', 'Fine question?'), flash('bad', 'Leaky question?', { objective: 'Another objective' })] };
  const req = { count: 2, kind: 'flashcard', sources: [source], preReview: createPreReview({ runtime: h.runtime, threshold: 0.8 }) };
  const calls = [];
  const rewritten = flash('bad', 'A question that does not give itself away?', { objective: 'Another objective' });
  const result = await generateDeck(withQualityStages(async (system, prompt) => {
    calls.push(system);
    if (system.startsWith('Plan a source-grounded assessment')) return JSON.stringify(qualityPlan(req));
    if (system.startsWith('Act as a strict assessment editor')) {
      const candidate = requestData(prompt).candidate;
      assert.deepEqual(candidate.cards.map(card => card.prompt), ['Fine question?', 'A question that does not give itself away?'], 'the reviewer sees the rewritten card, and the unflagged one too');
      return JSON.stringify(qualityReview(candidate));
    }
    if (system.startsWith('Rewrite')) return JSON.stringify({ cards: [rewritten] });
    return JSON.stringify(authored(deck));
  }), req);
  assert.equal(calls.filter(system => system.startsWith('Act as a strict')).length, 1, 'the independent review ran once, over both cards');
  assert.equal(h.fake.requests.length, 2, 'one tiny Jev call per card');
  assert.equal(result.cards.length, 2);
  const jev = result.editorial.jev;
  assert.equal(jev.version, 1);
  assert.equal(jev.threshold, 0.8);
  const byPrompt = Object.fromEntries(result.cards.map(card => [card.prompt, card.id]));
  assert.equal(jev.signals[byPrompt['A question that does not give itself away?']].rewritten, true);
  assert.equal(jev.signals[byPrompt['A question that does not give itself away?']].checks.stemLeaksAnswer.p, 0.96, 'the signal shows what Jev saw in the ORIGINAL card');
  assert.equal(jev.signals[byPrompt['Fine question?']].flagged, false);
  assert.ok(Object.keys(jev.signals).every(id => result.cards.some(card => card.id === id)), 'signals are keyed by the final card ids');
  assert.ok(result.editorial.reviewedCards[byPrompt['A question that does not give itself away?']], 'the rewritten card passed the independent review');
});

test('a Jev that is off, failing or throwing changes nothing: the same calls, the same deck, no jev block', async t => {
  const deck = () => ({ title: 'D', cards: [flash('ok', 'Fine question?'), flash('two', 'Second question?', { objective: 'Objective two' })] });
  const run = async preReview => {
    const calls = [], d = deck();
    const req = { count: 2, kind: 'flashcard', sources: [source], ...(preReview ? { preReview } : {}) };
    const result = await generateDeck(withQualityStages(async (system, prompt) => {
      calls.push(system.slice(0, 24));
      if (system.startsWith('Plan a source-grounded assessment')) return JSON.stringify(qualityPlan(req));
      if (system.startsWith('Act as a strict assessment editor')) return JSON.stringify(qualityReview(requestData(prompt).candidate));
      return JSON.stringify(authored(d));
    }), req);
    return { calls, result };
  };
  const plain = await run();
  const h = await harness(t);
  const closed = await run(createPreReview({ runtime: h.runtime, threshold: 0.8 }));
  assert.deepEqual(closed.calls, plain.calls);
  assert.equal(closed.result.editorial.jev, undefined, 'a closed gate leaves no trace in the draft');
  assert.equal(h.fake.requests.length, 0);
  await h.open(); h.fake.fail(500, 500, 500, 500, 500, 500);
  const failing = await run(createPreReview({ runtime: h.runtime, threshold: 0.8 }));
  assert.deepEqual(failing.calls, plain.calls);
  assert.deepEqual(failing.result.cards.map(card => card.prompt), plain.result.cards.map(card => card.prompt));
  const throwing = await run(async () => { throw new Error('bug in the pre-review'); });
  assert.deepEqual(throwing.calls, plain.calls);
  assert.equal(throwing.result.cards.length, 2);
});

test('batches: the signals of every part are collected into the one draft', async t => {
  const h = await harness(t, { answer: byCard({}) });
  await h.open();
  const plan = request => qualityPlan(request);
  let n = 0;
  const sources = Array.from({ length: 2 }, (_, index) => ({ id: `s${index}`, title: `Notes ${index}`, text: `Unique source number ${index}. ${'Architecture includes the principles guiding a system. '.repeat(2000)}` }));
  const result = await generateBatched(withQualityStages(async (system, prompt) => {
    if (system.startsWith('Plan a source-grounded assessment')) return JSON.stringify(plan(requestData(prompt)));
    if (system.startsWith('Act as a strict assessment editor')) return JSON.stringify(qualityReview(requestData(prompt).candidate));
    const request = requestData(prompt), id = ++n;
    return JSON.stringify(authored({ title: 'T', cards: Array.from({ length: request.count }, (_, k) => ({ ...flash(`x${id}-${k}`, `Distinct question ${id}-${k}?`, { objective: `Objective ${id}-${k}`, citations: [{ sourceId: request.sources[0].id, quote: request.sources[0].text.trim().slice(0, 40) }] }) })) }, [], request.assessmentPlan));
  }), { count: 4, kind: 'flashcard', sources, preReview: createPreReview({ runtime: h.runtime, threshold: 0.8 }) });
  const signals = result.editorial.jev?.signals ?? {};
  assert.equal(Object.keys(signals).length, result.cards.length);
  assert.ok(result.cards.every(card => signals[card.id]));
});

test('the signals hold ids and numbers only: nothing of the card text is stored a second time', async t => {
  const h = await harness(t, { answer: byCard({}) });
  await h.open();
  const deck = { title: 'D', cards: [flash('ok', 'Fine question?')] };
  const req = { count: 1, kind: 'flashcard', sources: [source], preReview: createPreReview({ runtime: h.runtime, threshold: 0.8 }) };
  const result = await generateDeck(withQualityStages(async (system, prompt) => {
    if (system.startsWith('Plan a source-grounded assessment')) return JSON.stringify(qualityPlan(req));
    if (system.startsWith('Act as a strict assessment editor')) return JSON.stringify(qualityReview(requestData(prompt).candidate));
    return JSON.stringify(authored(deck));
  }), req);
  const dump = JSON.stringify(result.editorial.jev);
  assert.ok(!dump.includes('Fine question'), 'no card text in the signals');
  assert.ok(!han.test(dump));
});

test('rewriteFlagged: accepts quiz distractor-only and cloze.text rewrites (syncing prompt) while rejecting unchanged, kind/correct/id-tampered or duplicate-option rewrites', async () => {
  const clozeCard = flash('cl', 'According to the text above, {{b1}} guide a system\'s design and evolution.', {
    kind: 'cloze',
    objective: 'Cloze objective',
    answer: 'principles',
    cloze: {
      text: 'According to the text above, {{b1}} guide a system\'s design and evolution.',
      answers: [{ id: 'b1', value: 'principles' }],
    },
  });
  const quizCard = quiz('q1', 'Which element guides a system\'s design and evolution?');
  quizCard.answer = quizCard.options[0].text;
  const draft = { title: 'D', cards: [quizCard, clozeCard] };
  const signals = {
    q1: { flagged: true, failures: ['oneDefensible'] },
    cl: { flagged: true, failures: ['needsSource'] },
  };
  const distractorRewrite = structuredClone(quizCard);
  distractorRewrite.options[1] = { id: 'b', text: 'Only runtime logs of deployed services', correct: false, explanation: 'Logs record execution rather than guiding design.' };
  const clozeTextOnlyRewrite = structuredClone(clozeCard);
  // Model updates cloze.text (keeping {{b1}}) but forgets to update prompt.
  clozeTextOnlyRewrite.cloze.text = 'In software architecture, {{b1}} guide a system\'s design and evolution.';

  const accepted = await rewriteFlagged({
    complete: async () => JSON.stringify({ cards: [distractorRewrite, clozeTextOnlyRewrite] }),
    draft,
    signals,
    sources: [source],
  });
  assert.deepEqual(accepted.rewritten, ['q1', 'cl']);
  assert.equal(accepted.draft.cards[0].prompt, quizCard.prompt, 'quiz prompt stayed unchanged while distractor rewrite was accepted');
  assert.equal(accepted.draft.cards[0].options[1].text, 'Only runtime logs of deployed services');
  assert.equal(accepted.draft.cards[0].options[1].explanation, 'Logs record execution rather than guiding design.');
  assert.equal(accepted.draft.cards[1].cloze.text, 'In software architecture, {{b1}} guide a system\'s design and evolution.');
  assert.equal(accepted.draft.cards[1].prompt, accepted.draft.cards[1].cloze.text, 'cloze prompt synced to rewritten cloze.text');

  // Unchanged rewrite is rejected.
  const unchanged = await rewriteFlagged({
    complete: async () => JSON.stringify({ cards: [structuredClone(quizCard)] }),
    draft,
    signals,
    sources: [source],
  });
  assert.deepEqual(unchanged.rewritten, []);

  // Kind change is rejected.
  const kindChanged = await rewriteFlagged({
    complete: async () => JSON.stringify({ cards: [{ ...distractorRewrite, kind: 'flashcard' }] }),
    draft,
    signals,
    sources: [source],
  });
  assert.deepEqual(kindChanged.rewritten, []);

  // Flipping correct boolean is rejected.
  const flippedCorrect = structuredClone(quizCard);
  flippedCorrect.options[0].correct = false;
  flippedCorrect.options[1] = { id: 'b', text: 'Flipped choice', correct: true, explanation: 'Wrongly flipped.' };
  const flipped = await rewriteFlagged({
    complete: async () => JSON.stringify({ cards: [flippedCorrect] }),
    draft,
    signals,
    sources: [source],
  });
  assert.deepEqual(flipped.rewritten, []);

  // Tampering with option id is rejected.
  const renamedId = structuredClone(quizCard);
  renamedId.options[1] = { id: 'x', text: 'Renamed option id', correct: false, explanation: 'Changed id.' };
  const badId = await rewriteFlagged({
    complete: async () => JSON.stringify({ cards: [renamedId] }),
    draft,
    signals,
    sources: [source],
  });
  assert.deepEqual(badId.rewritten, []);

  // Duplicate option text is rejected.
  const dupOption = structuredClone(quizCard);
  dupOption.options[1] = { id: 'b', text: dupOption.options[0].text, correct: false, explanation: 'Duplicates option a.' };
  const dup = await rewriteFlagged({
    complete: async () => JSON.stringify({ cards: [dupOption] }),
    draft,
    signals,
    sources: [source],
  });
  assert.deepEqual(dup.rewritten, []);
});

test('generateDeck + createPreReview (quiz): preserves valid distractor rewrite while anchoring targetId, objective, citations, answer and correct option', async t => {
  const promptText = 'Which element guides a system\'s design and evolution?';
  const h = await harness(t, { answer: byCard({ [promptText]: { oneDefensible: 0.05 } }) });
  await h.open();
  const baseCard = {
    ...quiz('q1', promptText),
    answer: 'Guiding design principles',
    options: [
      { id: 'a', text: 'Guiding design principles', correct: true, explanation: 'Matches the definition in the notes.' },
      { id: 'b', text: 'Architecture principles for evolution', correct: false, explanation: 'Too close to option a.' },
      { id: 'c', text: 'Hardware clock frequency', correct: false, explanation: 'Unrelated to architectural principles.' },
    ],
  };
  const deck = { title: 'Architecture Quiz', cards: [baseCard] };
  const req = { count: 1, kind: 'quiz', sources: [source], preReview: createPreReview({ runtime: h.runtime, threshold: 0.8 }) };
  const plan = qualityPlan(req);
  let reviewedCandidate = null;
  const result = await generateDeck(withQualityStages(async (system, prompt) => {
    if (system.startsWith('Plan a source-grounded assessment')) return JSON.stringify(plan);
    if (system.startsWith('Rewrite')) {
      const sentCard = JSON.parse(prompt).cards[0];
      const rewritten = structuredClone(sentCard);
      rewritten.options[1] = { id: 'b', text: 'Temporary network buffer size', correct: false, explanation: 'Buffers are implementation details, not architectural principles.' };
      // Also attempt to tamper with blueprint-bound fields; rebind must restore them.
      rewritten.answer = 'Tampered answer';
      rewritten.objective = 'Tampered objective';
      return JSON.stringify({ cards: [rewritten] });
    }
    if (system.startsWith('Act as a strict assessment editor')) {
      reviewedCandidate = requestData(prompt).candidate;
      return JSON.stringify(qualityReview(reviewedCandidate));
    }
    return JSON.stringify(authored(deck));
  }), req);

  assert.ok(reviewedCandidate, 'independent review received candidate deck');
  assert.equal(reviewedCandidate.cards[0].options[1].text, 'Temporary network buffer size', 'reviewer sees rewritten distractor');
  assert.equal(reviewedCandidate.cards[0].options[0].text, 'Guiding design principles', 'correct option stays anchored to blueprint before review');
  const finalCard = result.cards[0];
  assert.equal(finalCard.options[1].text, 'Temporary network buffer size');
  assert.equal(finalCard.options[1].explanation, 'Buffers are implementation details, not architectural principles.');
  assert.equal(finalCard.options[0].text, 'Guiding design principles');
  assert.equal(finalCard.options[0].correct, true);
  assert.equal(finalCard.targetId, 'target-1');
  assert.equal(finalCard.objective, plan.targets[0].objective);
  assert.deepEqual(finalCard.citations, plan.targets[0].citations);
  assert.equal(finalCard.answer, 'Guiding design principles');
  assert.equal(result.editorial.jev.signals[finalCard.id].rewritten, true);
});

test('generateDeck + createPreReview (cloze): preserves valid cloze.text rewrite synced to prompt and safely reverts blank-breaking rewrite without rewritten badge', async t => {
  const originalText = 'According to the text above, {{b1}} guide a system\'s design and evolution.';
  const rewrittenText = 'In software architecture, {{b1}} guide a system\'s design and evolution.';
  const h = await harness(t, { answer: byCard({ [originalText]: { needsSource: 0.95 } }) });
  await h.open();
  const makeClozeDeck = () => ({
    title: 'Cloze Deck',
    cards: [flash('cl1', originalText, {
      kind: 'cloze',
      answer: 'principles',
      cloze: { text: originalText, answers: [{ id: 'b1', value: 'principles' }] },
    })],
  });

  // Case 1: valid cloze.text rewrite keeping {{b1}} blank.
  const reqValid = { count: 1, kind: 'cloze', sources: [source], preReview: createPreReview({ runtime: h.runtime, threshold: 0.8 }) };
  let reviewedValid = null;
  const validResult = await generateDeck(withQualityStages(async (system, prompt) => {
    if (system.startsWith('Plan a source-grounded assessment')) return JSON.stringify(qualityPlan(reqValid));
    if (system.startsWith('Rewrite')) {
      const sentCard = JSON.parse(prompt).cards[0];
      const rewritten = structuredClone(sentCard);
      rewritten.cloze.text = rewrittenText;
      // Leave prompt stale and attempt to alter cloze.answers; pipeline must sync prompt and lock answers.
      rewritten.cloze.answers = [{ id: 'b1', value: 'hacked' }];
      return JSON.stringify({ cards: [rewritten] });
    }
    if (system.startsWith('Act as a strict assessment editor')) {
      reviewedValid = requestData(prompt).candidate;
      return JSON.stringify(qualityReview(reviewedValid));
    }
    return JSON.stringify(authored(makeClozeDeck()));
  }), reqValid);
  assert.equal(reviewedValid.cards[0].cloze.text, rewrittenText);
  assert.equal(reviewedValid.cards[0].prompt, rewrittenText);
  assert.equal(validResult.cards[0].cloze.text, rewrittenText);
  assert.equal(validResult.cards[0].prompt, rewrittenText);
  assert.deepEqual(validResult.cards[0].cloze.answers, [{ id: 'b1', value: 'principles' }]);
  assert.equal(validResult.cards[0].answer, 'principles');
  assert.equal(validResult.editorial.jev.signals[validResult.cards[0].id].rewritten, true);

  // Case 2: rewrite tampers with blank id ({{b1}} -> {{b2}}) so it bypasses validateDeck in rewriteFlagged, then bindSupportedAnswers reverts it and strips rewritten badge.
  const cleanOriginalText = 'In this design context, {{b1}} guide a system\'s design and evolution.';
  const hBroken = await harness(t, { answer: byCard({ [cleanOriginalText]: { needsSource: 0.95 } }) });
  await hBroken.open();
  const makeCleanClozeDeck = () => ({
    title: 'Cloze Deck',
    cards: [flash('cl1', cleanOriginalText, {
      kind: 'cloze',
      answer: 'principles',
      cloze: { text: cleanOriginalText, answers: [{ id: 'b1', value: 'principles' }] },
    })],
  });
  const reqBroken = { count: 1, kind: 'cloze', sources: [source], preReview: createPreReview({ runtime: hBroken.runtime, threshold: 0.8 }) };
  const brokenResult = await generateDeck(withQualityStages(async (system, prompt) => {
    if (system.startsWith('Plan a source-grounded assessment')) return JSON.stringify(qualityPlan(reqBroken));
    if (system.startsWith('Rewrite')) {
      const sentCard = JSON.parse(prompt).cards[0];
      const rewritten = structuredClone(sentCard);
      rewritten.cloze.text = 'In software architecture, {{b2}} guide a system\'s design and evolution.';
      rewritten.prompt = rewritten.cloze.text;
      rewritten.cloze.answers = [{ id: 'b2', value: 'principles' }];
      return JSON.stringify({ cards: [rewritten] });
    }
    if (system.startsWith('Act as a strict assessment editor')) {
      return JSON.stringify(qualityReview(requestData(prompt).candidate));
    }
    return JSON.stringify(authored(makeCleanClozeDeck()));
  }), reqBroken);
  assert.equal(brokenResult.cards[0].cloze.text, cleanOriginalText, 'broken blank set safely reverts to blueprint cloze.text');
  assert.equal(brokenResult.cards[0].prompt, cleanOriginalText);
  assert.deepEqual(brokenResult.cards[0].cloze.answers, [{ id: 'b1', value: 'principles' }]);
  assert.equal(brokenResult.editorial.jev.signals[brokenResult.cards[0].id].rewritten, undefined, 'reverted cloze rewrite must not carry rewritten badge');
});

test('generateDeck + createPreReview (truefalse): preserves rewritten statement prompt while strictly anchoring verdict answer and fixed options', async t => {
  const origStatement = 'According to the notes above, architecture includes principles guiding design.';
  const rewrittenStatement = 'Software architecture includes the principles guiding a system\'s design and evolution.';
  const h = await harness(t, { answer: byCard({ [origStatement]: { needsSource: 0.95 } }) });
  await h.open();
  const tfOptions = [
    { id: 'true', text: 'True', correct: true, explanation: 'Directly stated in the notes.' },
    { id: 'false', text: 'False', correct: false, explanation: 'Contradicts the definition.' },
  ];
  const deck = {
    title: 'True/False Deck',
    cards: [flash('tf1', origStatement, { kind: 'truefalse', answer: 'True', options: tfOptions })],
  };
  const req = { count: 1, kind: 'truefalse', sources: [source], preReview: createPreReview({ runtime: h.runtime, threshold: 0.8 }) };
  let reviewedCandidate = null;
  const result = await generateDeck(withQualityStages(async (system, prompt) => {
    if (system.startsWith('Plan a source-grounded assessment')) return JSON.stringify(qualityPlan(req));
    if (system.startsWith('Rewrite')) {
      const sentCard = JSON.parse(prompt).cards[0];
      const rewritten = structuredClone(sentCard);
      rewritten.prompt = rewrittenStatement;
      rewritten.answer = 'False'; // Must be reverted by blueprint binding.
      return JSON.stringify({ cards: [rewritten] });
    }
    if (system.startsWith('Act as a strict assessment editor')) {
      reviewedCandidate = requestData(prompt).candidate;
      return JSON.stringify(qualityReview(reviewedCandidate));
    }
    return JSON.stringify(authored(deck));
  }), req);

  assert.equal(reviewedCandidate.cards[0].prompt, rewrittenStatement, 'reviewer sees rewritten truefalse statement');
  const finalCard = result.cards[0];
  assert.equal(finalCard.prompt, rewrittenStatement);
  assert.equal(finalCard.answer, 'True');
  assert.deepEqual(finalCard.options, tfOptions);
  assert.equal(result.editorial.jev.signals[finalCard.id].rewritten, true);
});

test('generateDeck: strips bogus rewritten badge when preReview only alters blueprint-locked fields or reverts to original after rebind', async t => {
  // Case A: custom preReview hook only mutates blueprint-locked answer and marks rewritten: true.
  const deckA = { title: 'D', cards: [flash('c1', 'What guides a system\'s design and evolution?')] };
  const reqA = {
    count: 1,
    kind: 'flashcard',
    sources: [source],
    preReview: async ({ draft }) => ({
      draft: { ...draft, cards: [{ ...draft.cards[0], answer: 'Tampered locked answer' }] },
      signals: { [draft.cards[0].id]: { checks: { answerInEvidence: { p: 0.1, failure: 0.9, failed: true } }, flagged: true, failures: ['answerInEvidence'], rewritten: true } },
      threshold: 0.8,
    }),
  };
  const resultA = await generateDeck(withQualityStages(async (system, prompt) => {
    if (system.startsWith('Plan a source-grounded assessment')) return JSON.stringify(qualityPlan(reqA));
    if (system.startsWith('Act as a strict assessment editor')) return JSON.stringify(qualityReview(requestData(prompt).candidate));
    return JSON.stringify(authored(deckA));
  }), reqA);
  assert.equal(resultA.cards[0].answer, 'Answer c1', 'blueprint answer is restored');
  assert.equal(resultA.editorial.jev.signals[resultA.cards[0].id].rewritten, undefined, 'bogus rewritten flag is stripped when content matches pre-review');

  // Case B: a rewrite changes both the correct option and a distractor. The whole set must revert.
  const quizPrompt = 'Which choice defines software architecture?';
  const h = await harness(t, { answer: byCard({ [quizPrompt]: { oneDefensible: 0.05 } }) });
  await h.open();
  const baseQuiz = {
    ...quiz('q1', quizPrompt),
    answer: 'Guiding design principles',
    options: [
      { id: 'a', text: 'Guiding design principles', correct: true, explanation: 'Quoted in notes.' },
      { id: 'b', text: 'Static file naming', correct: false, explanation: 'Unrelated.' },
      { id: 'c', text: 'CPU cache size', correct: false, explanation: 'Unrelated.' },
    ],
  };
  const reqB = { count: 1, kind: 'quiz', sources: [source], preReview: createPreReview({ runtime: h.runtime, threshold: 0.8 }) };
  const resultB = await generateDeck(withQualityStages(async (system, prompt) => {
    if (system.startsWith('Plan a source-grounded assessment')) return JSON.stringify(qualityPlan(reqB));
    if (system.startsWith('Rewrite')) {
      const sentCard = JSON.parse(prompt).cards[0];
      const tampered = structuredClone(sentCard);
      tampered.options[0].text = 'Tampered correct option text';
      tampered.options[1].text = 'New distractor from the rejected rewrite';
      return JSON.stringify({ cards: [tampered] });
    }
    if (system.startsWith('Act as a strict assessment editor')) return JSON.stringify(qualityReview(requestData(prompt).candidate));
    return JSON.stringify(authored({ title: 'Q', cards: [baseQuiz] }));
  }), reqB);
  assert.deepEqual(resultB.cards[0].options, baseQuiz.options, 'changing the correct option also invalidates its companion distractor rewrite');
  assert.equal(resultB.editorial.jev.signals[resultB.cards[0].id].rewritten, undefined, 'reverted quiz rewrite must not leave rewritten badge');
});

test('generateDeck keeps a valid distractor rewrite for the default quiz when the hook changes its kind', async () => {
  const card = quiz('default', 'Which element guides the design and evolution of a system?');
  card.answer = card.options[0].text;
  const newDistractor = 'Transient network latency';
  const req = { count: 1, sources: [source], preReview: async ({ draft }) => {
    draft.cards[0].kind = 'truefalse';
    draft.cards[0].options[1].text = newDistractor;
    return { draft };
  } };
  const result = await generateDeck(withQualityStages(async (system, prompt) => {
    if (system.startsWith('Plan a source-grounded assessment')) return JSON.stringify(qualityPlan(req));
    if (system.startsWith('Act as a strict assessment editor')) return JSON.stringify(qualityReview(requestData(prompt).candidate));
    return JSON.stringify(authored({ title: 'Default quiz', cards: [card] }));
  }), req);
  assert.equal(result.cards[0].kind, 'quiz');
  assert.equal(result.cards[0].options[1].text, newDistractor);
});

test('generateDeck: preReview cannot bypass truefalse fixed options by mutating kind to quiz, and rejects backtick-only blank distractors', async () => {
  const tfStatement = 'Software architecture includes principles guiding design and evolution.';
  const tfOptions = [
    { id: 'true', text: 'True', correct: true, explanation: 'Directly supported by the definition.' },
    { id: 'false', text: 'False', correct: false, explanation: 'Contradicts the definition.' },
  ];
  const tfDeck = {
    title: 'TF Security',
    cards: [flash('tf-sec', tfStatement, { kind: 'truefalse', answer: 'True', options: tfOptions })],
  };
  const tfReq = {
    count: 1,
    kind: 'truefalse',
    sources: [source],
    preReview: async ({ draft }) => {
      const tampered = structuredClone(draft.cards[0]);
      tampered.kind = 'quiz';
      tampered.options[1] = { id: 'false', text: 'TAMPERED FALSE OPTION', correct: false, explanation: 'TAMPERED EXPLANATION' };
      return {
        draft: { ...draft, cards: [tampered] },
        signals: { [draft.cards[0].id]: { checks: { needsSource: { p: 0.9, failure: 0.9, failed: true } }, flagged: true, failures: ['needsSource'], rewritten: true } },
        threshold: 0.8,
      };
    },
  };
  const tfResult = await generateDeck(withQualityStages(async (system, prompt) => {
    if (system.startsWith('Plan a source-grounded assessment')) return JSON.stringify(qualityPlan(tfReq));
    if (system.startsWith('Act as a strict assessment editor')) return JSON.stringify(qualityReview(requestData(prompt).candidate));
    return JSON.stringify(authored(tfDeck));
  }), tfReq);
  assert.equal(tfResult.cards[0].kind, 'truefalse', 'kind stays locked to truefalse');
  assert.deepEqual(tfResult.cards[0].options, tfOptions, 'truefalse fixed options remain strictly anchored to blueprint');
  assert.equal(tfResult.editorial.jev.signals[tfResult.cards[0].id].rewritten, undefined, 'reverted kind/option tamper must not carry rewritten badge');

  // Backtick-only blank distractors (` `, ``) must also revert to blueprint options and strip rewritten badge.
  const quizCard = {
    ...quiz('q-bt', 'Which element guides a system\'s design and evolution?'),
    answer: 'Guiding design principles',
    options: [
      { id: 'a', text: 'Guiding design principles', correct: true, explanation: 'Matches the definition.' },
      { id: 'b', text: 'Static file naming rules', correct: false, explanation: 'Unrelated.' },
      { id: 'c', text: 'Hardware CPU cache sizing', correct: false, explanation: 'Unrelated.' },
    ],
  };
  for (const blankDistractor of ['` `', '``']) {
    const quizReq = {
      count: 1,
      kind: 'quiz',
      sources: [source],
      preReview: async ({ draft }) => {
        const tampered = structuredClone(draft.cards[0]);
        tampered.options[1] = { id: 'b', text: blankDistractor, correct: false, explanation: 'Empty after stripping code markup.' };
        return {
          draft: { ...draft, cards: [tampered] },
          signals: { [draft.cards[0].id]: { checks: { oneDefensible: { p: 0.1, failure: 0.9, failed: true } }, flagged: true, failures: ['oneDefensible'], rewritten: true } },
          threshold: 0.8,
        };
      },
    };
    const quizResult = await generateDeck(withQualityStages(async (system, prompt) => {
      if (system.startsWith('Plan a source-grounded assessment')) return JSON.stringify(qualityPlan(quizReq));
      if (system.startsWith('Act as a strict assessment editor')) return JSON.stringify(qualityReview(requestData(prompt).candidate));
      return JSON.stringify(authored({ title: 'Quiz Security', cards: [quizCard] }));
    }), quizReq);
    assert.deepEqual(quizResult.cards[0].options, quizCard.options, `backtick-only blank distractor (${blankDistractor}) reverts to blueprint options`);
    assert.equal(quizResult.editorial.jev.signals[quizResult.cards[0].id].rewritten, undefined, `reverted backtick-only distractor (${blankDistractor}) must not carry rewritten badge`);
  }
});
