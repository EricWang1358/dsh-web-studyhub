/* #1449 item 2 on the guided workbench: a fill-in-the-blank question is answered in its blanks like on the practice page, a hands-on task shows its
   criteria and is never graded by a bare 「我掌握了」. Fakes only; the workbench is mounted and its buttons are pressed. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { click, loadInteractiveUi, textOf, withBrowserGlobals } from './helpers/react-harness.mjs';

const m = await loadInteractiveUi(`
  export { default as GuidedStudyWorkbench } from './ui/guided-study/GuidedStudyWorkbench.jsx';
  export { setUiLanguage } from './ui/i18n.js';
`);
const h = m.React.createElement, noop = () => {};
m.exports.setUiLanguage('zh');

const session = (extra = {}) => ({ id: 's1', courseId: 'C', status: 'active', goal: { title: 'Goal' }, focus: { kind: 'card', id: 'q2', deckId: 'd', runId: 'branch' },
  returnPath: [{ kind: 'card', cardId: 'q1', deckId: 'd', runId: 'main' }], ...extra });
const clozeRun = (extra = {}) => ({ id: 'r1', deckId: 'd', mode: 'path', index: 0, revealed: false, feedback: null,
  card: { id: 'c1', kind: 'cloze', prompt: 'Fill in', cloze: { text: 'A stack is {{a}} and a queue is {{b}}.', blanks: [{ id: 'a' }, { id: 'b' }] } }, ...extra });
const taskRun = (extra = {}) => ({ id: 'r2', deckId: 'd', mode: 'path', index: 0, revealed: false, feedback: null,
  card: { id: 't1', kind: 'task', prompt: 'Write a binary search', rubricCriteria: [{ id: 'k1', label: 'Handles the empty array', marks: 1 }, { id: 'k2', label: 'Returns -1 when absent', marks: 1 }] }, ...extra });

const mountWorkbench = (props) => m.mount(() => h(m.exports.GuidedStudyWorkbench, { modelReady: true, ...props }));
const buttons = (mounted) => mounted.findAll((node) => node.type === 'button');
const labelled = (mounted, label) => buttons(mounted).filter((node) => textOf(node).includes(label));
const inputs = (mounted) => mounted.findAll((node) => node.type === 'input' && node.props.type !== 'checkbox' && node.props.type !== 'radio');

test('a fill-in-the-blank question has its blanks and a way to submit; 揭晓答案 is not offered; the filled values are sent as answers', async () => {
  await withBrowserGlobals(async () => {
    const sent = [];
    const mounted = mountWorkbench({ session: session({ focus: { kind: 'card', id: 'c1', runId: 'r1' }, returnPath: [] }), run: clozeRun(), onAnswer: (args) => sent.push(args), onReveal: () => sent.push('reveal') });
    assert.doesNotMatch(mounted.text(), /\{\{/, 'no raw placeholder');
    assert.equal(inputs(mounted).length, 2, 'one input per blank');
    assert.equal(labelled(mounted, '揭晓答案').length, 0, 'the learner is never offered a reveal the library refuses');
    const [first, second] = inputs(mounted);
    await mounted.act(() => { first.props.onChange({ target: { value: 'LIFO' } }); });
    await mounted.act(() => { second.props.onChange({ target: { value: 'FIFO' } }); });
    const submit = labelled(mounted, '提交答案');
    assert.equal(submit.length, 1);
    click(submit[0]);
    assert.deepEqual(sent, [{ answers: { a: 'LIFO', b: 'FIFO' } }]);
  });
});

test('an answered fill-in-the-blank question shows the verdict and moves on', async () => {
  await withBrowserGlobals(async () => {
    const run = clozeRun({ feedback: { correct: false, grade: 1, answers: { a: 'x', b: 'y' }, details: [{ id: 'a', correct: false }, { id: 'b', correct: false }] },
      solution: { explanation: 'LIFO and FIFO.', answers: [{ id: 'a', value: 'LIFO' }, { id: 'b', value: 'FIFO' }] } });
    const calls = [];
    const mounted = mountWorkbench({ session: session({ returnPath: [] }), run, onNext: () => calls.push('next'), onAnswer: noop });
    assert.match(mounted.text(), /这道题还没过关/);
    assert.match(mounted.text(), /LIFO and FIFO/);
    click(labelled(mounted, '下一题')[0]);
    assert.deepEqual(calls, ['next']);
  });
});

test('a hands-on task shows its acceptance criteria and is reported as a self-report, never as a bare grade', async () => {
  await withBrowserGlobals(async () => {
    const sent = [];
    const mounted = mountWorkbench({ session: session({ focus: { kind: 'card', id: 't1', runId: 'r2' }, returnPath: [] }), run: taskRun(), onAnswer: (args) => sent.push(args), onReveal: () => sent.push('reveal') });
    const text = mounted.text();
    assert.match(text, /验收标准/);
    assert.match(text, /Handles the empty array/);
    assert.match(text, /Returns -1 when absent/);
    assert.equal(labelled(mounted, '我掌握了').length, 0, 'no bare self-rating');
    assert.equal(labelled(mounted, '没掌握').length, 0);
    const report = buttons(mounted).find((node) => /自报/.test(textOf(node)));
    assert.ok(report, 'the honest self-report entry of the practice page');
    click(report);
    await mounted.flush();
    assert.ok(sent.length >= 1 && sent.every((args) => args && typeof args === 'object' && args.selfReport === true && args.grade === undefined),
      `only a self-report is ever sent: ${JSON.stringify(sent)}`);
  });
});

test('the fill-in-the-blank and task parts of the workbench read in English without Chinese leftovers', async () => {
  await withBrowserGlobals(async () => {
    m.exports.setUiLanguage('en');
    try {
      const han = /[\u3400-\u9fff]/;
      const cloze = mountWorkbench({ session: session({ returnPath: [] }), run: clozeRun(), onAnswer: noop });
      assert.doesNotMatch(cloze.text().replace(/\u3000/g, ''), han);
      const task = mountWorkbench({ session: session({ returnPath: [] }), run: taskRun(), onAnswer: noop });
      assert.doesNotMatch(task.text().replace(/\u3000/g, ''), han);
    } finally { m.exports.setUiLanguage('zh'); }
  });
});
