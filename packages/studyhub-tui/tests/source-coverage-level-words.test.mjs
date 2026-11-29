// SourceCoverageModal's linked-card summary and its rows must name the same card level the same way
// (ui/mastery-terms.js via cardLevelLabel): 未学 / 薄弱 / 已掌握 in Chinese, New / Needs practice / Mastered in English.
// Before, the summary line said 新题 / 掌握 / "mast" while each row badge said 未学 / 已掌握.
//
// Run: node --test tests/source-coverage-level-words.test.mjs
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { after, describe, test } from 'node:test';
import { Box, render } from 'ink';
import React from 'react';
import stripAnsi from 'strip-ansi';
import { register } from 'tsx/esm/api';

const unregisterTsx = register();
after(() => {
  unregisterTsx?.();
});

const [{ SourceCoverageModal }, storeMod] = await Promise.all([
  import('../src/views/sources/SourceCoverageModal.tsx'),
  import('../src/state/store.ts'),
]);
const { useTuiStore, DEFAULT_PREFERENCES } = storeMod;

const ITEM = { documentId: 'doc-1', sourceIds: ['src-1'], title: 'Raft Lecture' };

function card(cardId, prompt, level) {
  return { deckId: 'deck-1', deckTitle: 'Raft Deck', cardId, prompt, level, due: false, links: [{ sourceId: 'src-1' }] };
}

// One unanswered, one weak and one mastered card linked to the source.
const PAGES_CARDS = {
  status: 'ok',
  cards: [card('c-new', 'Fresh question', 'new'), card('c-weak', 'Weak question', 'weak'), card('c-done', 'Mastered question', 'mastered')],
  summary: { total: 3, due: 0, weak: 1, fresh: 1, counts: { new: 1, weak: 1, mastered: 1 }, percent: 33, state: 'learning' },
};

const stubHost = {
  mode: 'embedded',
  call: async (action) => {
    if (action === 'materials.pages.cards') return { ok: true, value: PAGES_CARDS };
    return { ok: true, value: { status: 'ok', links: [], sections: [] } };
  },
  snapshot: async () => ({}),
  getConfig: () => ({ effective: { ready: false } }),
  close: async () => {},
};

function mountInk(element, { cols = 120, rows = 36 } = {}) {
  const stdin = new PassThrough();
  stdin.isTTY = true;
  stdin.setRawMode = () => stdin;
  stdin.ref = () => stdin;
  stdin.unref = () => stdin;
  const stdout = new PassThrough();
  stdout.isTTY = true;
  stdout.columns = cols;
  stdout.rows = rows;
  stdout.getColorDepth = () => 1;
  let latest = '';
  stdout.on('data', (chunk) => {
    const plain = stripAnsi(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk));
    if (plain.trim()) latest = plain;
  });
  const inst = render(element, { stdout, stdin, interactive: true, exitOnCtrlC: false, patchConsole: false });
  return {
    write: (text) => stdin.write(text),
    async waitFor(pred, timeoutMs = 5000, label = 'frame') {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        if (pred(latest)) return latest;
        await new Promise((r) => setTimeout(r, 25));
      }
      throw new Error(`Timed out waiting for ${label}; last frame:\n${latest}`);
    },
    cleanup: () => inst.unmount(),
  };
}

async function linkedFrame(t, language) {
  const prevState = useTuiStore.getState();
  useTuiStore.setState({
    page: 'sources',
    snapshot: null,
    activeRunId: null,
    preferences: { ...DEFAULT_PREFERENCES, language, asciiMode: false },
    toasts: [],
  });
  t.after(() => useTuiStore.setState(prevState));
  const h = mountInk(
    React.createElement(
      Box,
      { width: 120, height: 36 },
      React.createElement(SourceCoverageModal, {
        host: stubHost,
        item: ITEM,
        defaultCourse: null,
        isActive: true,
        onGenerate: () => {},
        onClose: () => {},
      }),
    ),
  );
  t.after(() => h.cleanup());
  await h.waitFor((s) => s.includes('1:'), 5000, 'modal tabs');
  h.write('2');
  return h.waitFor((s) => s.includes('Mastered question'), 5000, 'linked cards tab');
}

describe('SourceCoverageModal linked summary names card levels like the rows', () => {
  test('zh: 未学 1 / 薄弱 1 / 已掌握 1, not 新题 or 掌握 N', async (t) => {
    const frame = await linkedFrame(t, 'zh');
    for (const text of ['未学 1', '薄弱 1', '已掌握 1']) assert.ok(frame.includes(text), `summary must say ${text}, frame:\n${frame}`);
    assert.ok(!frame.includes('新题'), `no 新题 left, frame:\n${frame}`);
    assert.ok(!/(^|[^已])掌握 \d/.test(frame), `no bare 掌握 N left, frame:\n${frame}`);
  });

  test('en: New 1 / Needs practice 1 / Mastered 1, not new / weak / mast', async (t) => {
    const frame = await linkedFrame(t, 'en');
    for (const text of ['New 1', 'Needs practice 1', 'Mastered 1']) assert.ok(frame.includes(text), `summary must say ${text}, frame:\n${frame}`);
    assert.ok(!/\bweak 1\b/.test(frame) && !/\bmast 1\b/.test(frame) && !/\bnew 1\b/.test(frame), `no abbreviated level words left, frame:\n${frame}`);
  });
});
