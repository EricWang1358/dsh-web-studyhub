// The practice heading's source link opens the material the way the old page badge did: on the question's own page, with the guide to choosing
// pages unless the round is a reading one (ui/review/QuestionSourcePage.jsx questionSourceModal).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadInteractiveUi, withBrowserGlobals, click } from './helpers/react-harness.mjs';
import { reviewParts } from './helpers/review-render.mjs';

const mods = await loadInteractiveUi(`
  export { default as Review } from './ui/Review.jsx';
  export { StudyServicesContext } from './ui/study-context.jsx';
  export { setUiLanguage } from './ui/i18n.js';
  export { questionSourceModal, questionSourceOpener } from './ui/review/QuestionSourcePage.jsx';
`);
const { Review, StudyServicesContext, setUiLanguage, questionSourceModal, questionSourceOpener } = mods.exports;

const source = { id: 's1', title: 'Lecture 3', format: 'pdf' };
const card = { id: 'q1', kind: 'quiz', topic: 'Locks', prompt: 'Which lock?', options: [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }] };
const makeRun = (extra = {}) => ({ id: 'r1', deckId: 'd1', mode: 'path', index: 0, total: 2, complete: false, card, cardSource: { sourceId: 's1', page: 12, unit: 'page' }, ...extra });

async function openHeadingSource(run) {
  const opened = [];
  const { services, props } = reviewParts({ run, data: { sources: [source] }, shellTitle: 'Review', setModal: (modal) => opened.push(modal) });
  await withBrowserGlobals(async () => {
    const mounted = mods.mount(() => mods.React.createElement(StudyServicesContext.Provider, { value: services }, mods.React.createElement(Review, props)));
    try {
      const place = mounted.find((node) => node.props?.['data-review-place'] === '' && typeof node.props.onClick === 'function');
      assert.ok(place, 'the heading carries a clickable source');
      click(place);
    } finally {
      mounted.unmount();
    }
  });
  return opened;
}

test('the heading source opens the question\'s material with the page guide, as the page badge did', async () => {
  setUiLanguage('zh');
  const [modal, ...rest] = await openHeadingSource(makeRun());
  assert.equal(rest.length, 0);
  assert.equal(modal.type, 'source');
  assert.equal(modal.source.id, 's1');
  assert.equal(modal.back, true);
  assert.equal(modal.pickPages, true, 'a practice round picks pages, like the old badge');
  const [reading] = await openHeadingSource(makeRun({ reading: { sourceId: 's1' } }));
  assert.equal(reading.pickPages, false, 'a reading round does not');
});

test('the badge and the heading open the same modal', () => {
  const run = makeRun();
  let opened = null;
  questionSourceOpener(run, [source], (modal) => { opened = modal; })();
  assert.deepEqual(opened, questionSourceModal(run, source));
});
