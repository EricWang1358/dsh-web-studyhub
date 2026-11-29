// The terminal draws what a cloze card asks around its sentence, as the web card does (lib/cloze-text.js clozeContext, sent by publicCard).
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { register } from 'tsx/esm/api';
import { publicCard } from '../../../lib/domain.js';

const unregisterTsx = register();
after(() => {
  unregisterTsx?.();
});

const [{ buildReviewStemMarkdown }, { resolveClozeBlanks }] = await Promise.all([
  import('../src/views/review/review-view-model.ts'),
  import('../src/views/review/review-helpers.ts'),
]);

const card = (prompt) => publicCard({ id: 'c', kind: 'cloze', topic: 'TCP', prompt, answer: 'SYN', hint: 'h',
  cloze: { text: '客户端发送 {{a}} 报文。', answers: [{ id: 'a', value: 'SYN' }] } });

const stem = (shown, extra = {}) => buildReviewStemMarkdown({ run: { card: shown }, kind: 'fill_blank', clozeData: resolveClozeBlanks(shown),
  effectiveClozeValues: {}, revealed: false, solution: null, activeTranslation: null, asciiMode: false, ...extra });

test('the background is read before the sentence', () => {
  const text = stem(card('关于 TCP 三次握手，请填空。'));
  assert.ok(text.startsWith('关于 TCP 三次握手，请填空。\n\n'), text);
  assert.match(text, /客户端发送/);
});

test('a generated card, and a background that gives the answer away, draw the sentence alone', () => {
  for (const prompt of ['客户端发送 {{a}} 报文。', '客户端先发送 SYN 报文。']) {
    const text = stem(card(prompt));
    assert.ok(text.startsWith('客户端发送'), text);
    assert.doesNotMatch(text, /SYN|\{\{/);
  }
});

test('with the translation on, the background is translated with the sentence', () => {
  const shown = card('关于 TCP 三次握手，请填空。');
  shown.cloze.contextTranslation = 'About the handshake.';
  const text = stem(shown, { activeTranslation: { prompt: 'About the handshake.', clozeText: 'The client sends {{a}}.' } });
  assert.match(text, /\*\*EN\*\*: About the handshake\. The client sends/);
});
