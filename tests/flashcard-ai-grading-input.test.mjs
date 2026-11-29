import test from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadUi } from './helpers/ui-module.mjs';
import { reviewElement } from './helpers/review-render.mjs';

/* Issue #1449 item 5. 课程设置 › 练习 › 「闪卡也可以用 AI 批改」 promises that a flashcard can be answered in writing or by voice and graded by the
   assistant. A plain flashcard must have the box to write in; the grade button must follow what is in the box (so a failed grade can be sent again after
   the learner went away and came back); and in 闪卡翻看 the button belongs only to the cards the grader accepts. */

const ui = await loadUi(`
  export { default as Review } from './ui/Review.jsx';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { setUiLanguage } from './ui/i18n.js';
`);

const card = (kind, extra = {}) => ({ id: 'c1', kind, topic: 'Retries', prompt: 'Why a delay?', ...extra });
const library = (aiGradeFlashcards, extra = {}) => ({
  decks: [{ id: 'd', title: 'Deck', course: 'Systems' }],
  courses: [{ id: 'course-1', name: 'Systems', ...(aiGradeFlashcards === null ? {} : { practice: { aiGradeFlashcards } }) }],
  model: { ready: true }, sources: [], settings: {}, ...extra,
});
const render = ({ cardKind = 'flashcard', mode = 'path', response = '', setting = true, cardExtra = {}, data = {}, run = {} } = {}) => {
  ui.setUiLanguage('zh');
  return renderToStaticMarkup(reviewElement(ui.Review, ui.StudyServicesContext, {
    run: { id: 'r', mode, deckId: 'd', index: 0, total: 1, card: card(cardKind, cardExtra), revealed: false, feedback: null, ...run },
    data: library(setting, data), host: {}, response, shellTitle: 'Practice' }));
};
const button = (html, label) => html.match(new RegExp(`<button[^>]*>(?:(?!</button>).)*${label}(?:(?!</button>).)*</button>`))?.[0] || '';

test('a plain flashcard has a box to write the answer in when its course lets the assistant grade flashcards, and not otherwise', () => {
  assert.match(render({ setting: true }), /<textarea/, 'the setting promises a written answer: the box must be there');
  assert.doesNotMatch(render({ setting: false }), /<textarea/, 'a plain quick flip stays free of inputs');
  assert.doesNotMatch(render({ setting: null }), /<textarea/);
});

test('the AI grading button follows what is written in the box, in the quiet style of a second choice', () => {
  assert.equal(button(render({ response: '' }), 'AI 批改'), '', 'nothing written: no grade to send');
  const written = button(render({ response: 'to avoid hammering the server' }), 'AI 批改');
  assert.ok(written, 'what is in the box can be sent');
  assert.doesNotMatch(written, /primary/, 'the default way is still turning the card over: this is the secondary button');
});

test('a grade that failed can be sent again from what the box holds, also after the learner left the question and came back', () => {
  const failed = { assist: [{ id: 't1', cardId: 'c1', mode: 'grade', status: 'failed', message: 'The model did not answer' }] };
  const html = render({ response: 'to avoid hammering the server', data: failed });
  assert.match(html, /批改没有完成/);
  assert.ok(button(html, '重新提交'), 'the box was restored from the saved draft: the retry button is there');
  assert.equal(button(render({ response: '', data: failed }), '重新提交'), '', 'an empty box has nothing to send again');
});

test('in 闪卡翻看 the AI grading button is offered only for the cards the grader accepts', () => {
  for (const [kind, extra] of [['quiz', { options: [{ id: 'a', text: 'x', correct: true }, { id: 'b', text: 'y' }] }], ['multi', { options: [{ id: 'a', text: 'x', correct: true }, { id: 'b', text: 'y' }] }], ['truefalse', {}], ['task', {}]]) {
    const html = render({ cardKind: kind, mode: 'flashcard', response: 'some words', cardExtra: extra });
    assert.equal(button(html, 'AI 批改'), '', `${kind}: the grader would refuse it (no rubric), so no button`);
  }
  assert.ok(button(render({ cardKind: 'flashcard', mode: 'flashcard', response: 'some words' }), 'AI 批改'), 'a flashcard is graded');
});

test('an open question with a rubric shows one submit button, never a second AI grading button or a flip beside it', () => {
  const rubric = { rubricCriteria: [{ id: 'k1', label: 'Reason', marks: 2, descriptor: 'says why' }] };
  for (const mode of ['path', 'flashcard']) {
    const html = render({ cardKind: 'open', mode, response: 'because', cardExtra: rubric });
    assert.equal(button(html, 'AI 批改'), '', `${mode}: the rubric box has its own submit button`);
    assert.equal(button(html, '翻面自评'), '', `${mode}: nor a flip that spoils the answer`);
  }
});

test('only a flashcard, with a model and the course setting on, is graded by the assistant: a choice, a cloze or a task shown as a card never is', async () => {
  const { aiGradesFlashcard } = await loadUi("export { aiGradesFlashcard } from './ui/review/VoiceAnswer.jsx';");
  const on = { run: { mode: 'flashcard', card: { kind: 'flashcard' } }, kind: 'flash', modelReady: true, enabled: true };
  assert.equal(aiGradesFlashcard(on), true);
  for (const kind of ['quiz', 'multi', 'truefalse', 'cloze', 'task']) assert.equal(aiGradesFlashcard({ ...on, run: { mode: 'flashcard', card: { kind } } }), false, kind);
  assert.equal(aiGradesFlashcard({ ...on, modelReady: false }), false, 'no model, no grading');
  assert.equal(aiGradesFlashcard({ ...on, enabled: false }), false, 'the course did not ask for it');
  assert.equal(aiGradesFlashcard({ ...on, kind: 'open' }), false);
});
