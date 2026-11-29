import test from 'node:test';
import assert from 'node:assert/strict';
import { applyExposureToAssistance, cardExposureStatus, recordSolutionExposure, relocateSolutionExposures } from '../lib/solution-exposure.js';
import { relocateReferences } from '../lib/mastery.js';

const at = '2026-11-20T09:00:00Z';

test('request trace exposure follows its originating deck, draft, or job', () => {
  const exposure = { at, deckId: 'deck-a', draftId: 'draft-a', jobId: 'job-a', cardIds: ['shared'] };
  const other = { cardId: 'shared', deckId: 'deck-b', draftId: 'draft-b', jobId: 'job-b' };

  assert.equal(cardExposureStatus([exposure], other).unseenStatus, 'unseen');
  assert.equal(cardExposureStatus([exposure], { ...other, jobId: 'job-a' }).unseenStatus, 'unseen', 'a shared job cannot override an explicit different deck');
  assert.deepEqual(applyExposureToAssistance({ hintUsed: true }, [exposure], other), { hintUsed: true });
  for (const scope of [{ deckId: 'deck-a' }, { deckId: 'draft-a' }, { draftId: 'deck-a' }, { jobId: 'job-a' }]) {
    assert.equal(cardExposureStatus([exposure], { ...scope, cardId: 'shared' }).unseenStatus, 'exposed');
  }
});

test('legacy unscoped samples retain card matches and unmapped traces only downgrade their own batches', () => {
  const sample = { at, source: 'sample-calibration', cardIds: ['shared'] };
  const unmapped = { at, deckId: 'deck-a', unmapped: true };

  assert.equal(applyExposureToAssistance({}, [sample], { deckId: 'deck-a', cardId: 'shared' }).sampleExposed, true);
  assert.equal(cardExposureStatus([unmapped], { draftId: 'deck-a', cardId: 'shared' }).unseenStatus, 'unknown');
  assert.equal(cardExposureStatus([unmapped], { draftId: 'deck-b', cardId: 'shared' }).unseenStatus, 'unseen');
});

test('exposures after the Unix epoch are excluded by either representation of a zero cutoff', () => {
  const exposure = { at, cardIds: ['shared'] };
  for (const beforeAt of [0, '1970-01-01T00:00:00Z']) {
    assert.equal(cardExposureStatus([exposure], { cardId: 'shared', beforeAt }).unseenStatus, 'unseen');
  }
});

test('receipt deduplication distinguishes separators inside job, draft and card IDs', () => {
  const { learner } = recordSolutionExposure({}, { at, jobId: 'x|y', draftId: 'z', cardIds: ['a,b', 'c'] });
  const changedScope = recordSolutionExposure(learner, { at, jobId: 'x', draftId: 'y|z', cardIds: ['a,b', 'c'] });
  const changedCards = recordSolutionExposure(changedScope.learner, { at, jobId: 'x|y', draftId: 'z', cardIds: ['a', 'b,c'] });

  assert.equal(changedScope.added, true);
  assert.equal(changedCards.added, true);
  assert.equal(recordSolutionExposure(changedCards.learner, { at, jobId: 'x|y', draftId: 'z', cardIds: ['b,c', 'a'] }).added, false);
});

test('a receipt follows its questions to another deck, renamed when they are, and leaves other decks and older samples alone', () => {
  const own = { id: 'own', at, jobId: 'job-a', draftId: 'deck-a', deckId: 'deck-a', cardIds: ['q1', 'q2'] };
  const other = { id: 'other', at, deckId: 'deck-x', cardIds: ['q1'] };
  const sample = { id: 'sample', at, source: 'sample-calibration', cardIds: ['q1'] };
  const batch = { id: 'batch', at, jobId: 'job-a', unmapped: true };
  const from = { deckId: 'deck-a', draftId: 'deck-a', jobId: 'job-a' };
  const { learner, added } = relocateSolutionExposures({ solutionExposures: [own, other, sample, batch] },
    { cardIds: ['q1'], from, toDeckId: 'deck-b', idMap: new Map([['q1', 'q1-b']]) });

  assert.equal(added, 2);
  const status = (cardId, deckId) => cardExposureStatus(learner.solutionExposures, { cardId, deckId, draftId: deckId }).unseenStatus;
  assert.equal(status('q1-b', 'deck-b'), 'exposed');
  assert.equal(status('q2', 'deck-a'), 'exposed', 'the question that stayed keeps the original receipt');
  assert.equal(status('q2', 'deck-b'), 'unseen', 'a question that did not move is not marked in the new deck');
  assert.equal(status('b1', 'deck-b'), 'unseen', 'the batch receipt marks only the moved question in the new deck');
  assert.equal(status('q1', 'deck-x'), 'exposed', 'deck X keeps its own receipt');
  assert.equal(status('q1', 'deck-y'), 'exposed', 'an older unscoped sample still marks by card ID');
  const followed = learner.solutionExposures.filter((item) => item.relocatedFrom);
  assert.deepEqual(followed.map((item) => [item.relocatedFrom, item.deckId, item.cardIds, item.unmapped, item.at]),
    [['own', 'deck-b', ['q1-b'], false, at], ['batch', 'deck-b', ['q1-b'], true, at]]);
  assert.equal(relocateSolutionExposures(learner, { cardIds: ['q1'], from, toDeckId: 'deck-b', idMap: new Map([['q1', 'q1-b']]) }).added, 0, 'following twice adds nothing');
  assert.equal(recordSolutionExposure(learner, { at, cardIds: ['z'], deckId: 'deck-z' }).learner.solutionExposures.filter((item) => item.relocatedFrom).length, 2,
    'recording another receipt keeps the followed ones');
});

test('a batch receipt narrowed to moved questions downgrades only them to unknown', () => {
  const narrowed = { at, deckId: 'deck-b', unmapped: true, cardIds: ['moved'] };
  assert.equal(cardExposureStatus([narrowed], { cardId: 'moved', deckId: 'deck-b' }).unseenStatus, 'unknown');
  assert.equal(cardExposureStatus([narrowed], { cardId: 'native', deckId: 'deck-b' }).unseenStatus, 'unseen');
});

test('relocateReferences carries the receipts of a merged deck, renamed questions included', () => {
  const state = {
    decks: [{ id: 'donor', cards: [{ id: 'q1' }], editorial: { generation: { runId: 'job-d' } } }, { id: 'primary', cards: [{ id: 'q1' }] }],
    drafts: [], attempts: [],
    learner: { solutionExposures: [{ id: 'r', at, jobId: 'job-d', draftId: 'donor', cardIds: ['q1'] }] },
  };
  relocateReferences(state, new Set(['q1']), 'donor', 'primary', true, new Set(), new Map([['q1', 'q1-new']]));
  const status = (cardId) => cardExposureStatus(state.learner.solutionExposures, { cardId, deckId: 'primary', draftId: 'primary' }).unseenStatus;
  assert.equal(status('q1-new'), 'exposed');
  assert.equal(status('q1'), 'unseen', "the primary deck's own q1 was never seen");
});

test('a library without receipts gets no learner record when questions move', () => {
  const state = { decks: [{ id: 'a', cards: [{ id: 'q1' }] }, { id: 'b', cards: [] }], drafts: [], attempts: [] };
  relocateReferences(state, new Set(['q1']), 'a', 'b', true);
  assert.equal('learner' in state, false);
});

test('stored receipts: what the rule returns for each generation of data', () => {
  // Written by a top-up job (job.mergeTargetId): the receipt already names the destination deck, before and after #1849.
  const topUp = { at, jobId: 'job-2', draftId: 'draft-2', deckId: 'deck-t', cardIds: ['q5'] };
  assert.equal(cardExposureStatus([topUp], { cardId: 'q5', deckId: 'deck-t', draftId: 'deck-t', jobId: 'job-1' }).unseenStatus, 'exposed');
  // A draft published as a deck of its own keeps the draft's ID and run.
  const ownDeck = { at, jobId: 'job-3', draftId: 'deck-3', cardIds: ['q6'] };
  assert.equal(cardExposureStatus([ownDeck], { cardId: 'q6', deckId: 'deck-3', draftId: 'deck-3', jobId: 'job-3' }).unseenStatus, 'exposed');
  // A merge, split or publish into a deck done before receipts followed their questions left the receipt naming the old deck.
  // Nothing in the library says where the question went (a deleted deck looks the same), so the rule does not guess by card ID:
  // the moved question reads unseen. This is the one stored case the rule gets wrong, in the direction of a false "unseen".
  const beforeFollow = { at, jobId: 'job-a', draftId: 'deck-a', deckId: 'deck-a', cardIds: ['q1'] };
  assert.equal(cardExposureStatus([beforeFollow], { cardId: 'q1', deckId: 'deck-b', draftId: 'deck-b', jobId: 'job-b' }).unseenStatus, 'unseen');
});
