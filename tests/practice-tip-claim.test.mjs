import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadUi } from './helpers/ui-module.mjs';

/* Which questions a first-use tip claims (#1799): while it claims one, the card asks nothing beside it. The claim is worked out while the page renders, so a
   prompt that would show at once already knows. The two tips that stand beside the toolbar claim as soon as they are due; the third points at a link far down
   in the answer and claims only once it is drawn, so a tip that is never scrolled to does not silence the page's own prompt. */

const m = await loadUi(`export { usePracticeTip } from './ui/review/use-practice-tip.js';
export { PRACTICE_TIP, PRACTICE_TIPS_KEY, forgetPracticeTipsVisit, practiceTipFor } from './ui/guidance/practice-tips.js';`);

function claimedWith(moments, seen = [], mode = 'path') {
  const stored = new Map(seen.length ? [[m.PRACTICE_TIPS_KEY, JSON.stringify(seen)]] : []);
  const previous = globalThis.localStorage;
  globalThis.localStorage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, String(value)), removeItem: (key) => stored.delete(key) };
  try {
    m.forgetPracticeTipsVisit();
    let result;
    const card = { id: 'card', kind: 'quiz', options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }] };
    const Probe = () => { result = m.usePracticeTip({ run: { id: 'run', index: 0, card, mode, feedback: moments.wrong ? { correct: false } : null }, ...moments.extra }); return null; };
    renderToStaticMarkup(React.createElement(Probe));
    return result.claimed;
  } finally { globalThis.localStorage = previous; }
}

test('a first wrong answer is claimed at once, before the tip has been drawn', () => {
  assert.equal(claimedWith({ wrong: true }), true);
});

test('once the learner has seen that tip, a wrong answer claims nothing', () => {
  assert.equal(claimedWith({ wrong: true }, ['help-first']), false);
});

test('an unanswered question is never claimed', () => {
  assert.equal(claimedWith({ wrong: false }), false);
});

test('the tip about the link under an explanation claims nothing, though it is the one that is due', () => {
  const allowed = Object.values(m.PRACTICE_TIP);
  assert.equal(m.practiceTipFor({ feedbackWrong: true, answerShown: true, seen: [m.PRACTICE_TIP.help], allowed }), m.PRACTICE_TIP.prereq, 'it is the tip the rule picks');
  assert.equal(claimedWith({ wrong: true, extra: { answerShown: true } }, ['help-first']), false);
});

test('a mock exam and the tour claim nothing', () => {
  assert.equal(claimedWith({ wrong: true, extra: { tourRunning: true } }), false);
  assert.equal(claimedWith({ wrong: true }, [], 'exam'), false);
});
