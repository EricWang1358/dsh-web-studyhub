import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { render } from 'ink';
import React from 'react';
import { register } from 'tsx/esm/api';
import { createVirtualTty, disposeTerminalPool } from './helpers/virtual-tty.mjs';

const unregister = register();
const { ExamRunner } = await import('../src/views/exam/ExamRunner.tsx');
const { getModalHintsSnapshot } = await import('../src/components/focus.ts');
after(() => { unregister(); disposeTerminalPool(); });

function openRunner(t, props) {
  const tty = createVirtualTty(67, 20);
  const instance = render(React.createElement(ExamRunner, {
    width: 59, height: 18, lang: 'en', isActive: true, busy: false,
    onSelectPick() {}, onSaveOralAnswer() {}, onSubmitOral() {},
    ...props,
  }), {
    stdin: tty.stdin, stdout: tty.stdout, stderr: tty.stderr,
    interactive: true, exitOnCtrlC: false, patchConsole: false,
  });
  t.after(() => { instance.unmount(); tty.dispose(); });
  return tty;
}

test('a long written question scrolls through intact numbered options on 67×20', async t => {
  const picks = [];
  const optionText = [
    '第一项说明 Latin 1，模拟真实选项的中英文混排，保持边界完整。 END_ONE',
    '第二项说明 Latin 2，模拟真实选项的中英文混排，保持边界完整。 END_TWO',
    '第三项说明 Latin 3，模拟真实选项的中英文混排，保持边界完整。 END_THREE',
    '第四项说明 Latin 4，模拟真实选项的中英文混排，保持边界完整。 END_FOUR',
  ];
  const options = optionText.map((text, index) => ({ id: 'option-' + index, text }));
  const tty = openRunner(t, {
    kind: 'written',
    run: {
      id: 'written', index: 0, total: 1, picks: [{ cardId: 'card', selected: [] }],
      card: { id: 'card', kind: 'multi', topic: 'Long question', prompt: '**QUESTION_START** ' + '考题内容 '.repeat(100), options },
    },
    onSelectPick: (cardId, selected) => picks.push([cardId, selected]),
  });
  await tty.waitFor(/QUESTION_START/);
  tty.send('\x1b[F');
  const frame = await tty.waitFor(/END_FOUR/);
  tty.assertHealthyScreen(frame, 67, 20);
  for (const [index, tail] of ['ONE', 'TWO', 'THREE', 'FOUR'].entries()) {
    assert.ok(frame.includes('[' + (index + 1) + ']'), 'choice ' + (index + 1) + ' should still have its own label');
    assert.ok(frame.includes('END_' + tail), 'choice ' + (index + 1) + ' should reach its own tail');
  }
  tty.send('2');
  await tty.waitFor(() => picks.length === 1);
  assert.deepEqual(picks, [['card', ['option-1']]]);
});

test('a long oral draft wraps before saving and Ctrl+S keeps its logical lines', async t => {
  const draft = 'Java 字节码和 JVM 的协作方式。'.repeat(3) + ' FIRST_TAIL\n第二句 SECOND_TAIL';
  const saves = [];
  let submissions = 0;
  const tty = openRunner(t, {
    kind: 'oral',
    oral: {
      id: 'oral', index: 0, total: 1, submitted: false, answered: 1,
      entry: { cardId: 'card', prompt: 'Short prompt', answer: draft },
    },
    onSaveOralAnswer: (...args) => saves.push(args),
    onSubmitOral: () => { submissions += 1; },
  });
  await tty.waitFor(/Your answer/);
  tty.send('e');
  const frame = await tty.waitFor(/Editing answer/);
  assert.match(frame, /FIRST_TAIL/);
  assert.match(frame, /SECOND_TAIL/);
  assert.doesNotMatch(frame, /Ctrl\+S Submit/);
  await tty.waitFor(() => getModalHintsSnapshot()?.some((hint) => hint.key === 'Ctrl+S' && hint.label === 'Save'));
  tty.send('\x13');
  await tty.waitFor(() => saves.length === 1);
  assert.deepEqual(saves, [['card', draft, 'main']]);
  assert.equal(submissions, 0);
  await tty.waitFor(() => getModalHintsSnapshot() === null);
});
