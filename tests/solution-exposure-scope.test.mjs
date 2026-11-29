import test from 'node:test';
import assert from 'node:assert/strict';
import { applyExposureToAssistance, cardExposureStatus, recordSolutionExposure } from '../lib/solution-exposure.js';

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
