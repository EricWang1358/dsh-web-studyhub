// Issue #1966 behavioral regression suite:
// 1. Unified <TabStrip> primitive (Unicode/ASCII indicator dots, disabled state, badge, right node, mouse click)
// 2. Shared onSolidColor(theme) helper across all 6 built-in themes
// 3. Unified selection cursor glyph('cursor', asciiMode) in TasksListPanel and NoteEditorModal
// 4. Reduced modal inner border density (BookStructureModal, NoteEditorModal, DeckManagePanels, MinerUModal) at 80x24
// 5. Softened ExamRunner question navigator strip at 80x24
// Run: node --test packages/studyhub-tui/tests/issue-1966-subpages-modals-polish.test.mjs
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { after, describe, test } from 'node:test';
import { Box, Text, render } from 'ink';
import React, { useState } from 'react';
import stripAnsi from 'strip-ansi';
import { register } from 'tsx/esm/api';

const unregisterTsx = register();
after(() => {
  unregisterTsx?.();
});

const [
  { TabStrip },
  mouseMod,
  tokensMod,
  storeMod,
  { TasksListPanel, TasksHeaderBar },
  { NoteEditorModal },
  { BookStructureModal },
  { DeckManageInputBar, DeckManageConvertPanel },
  { MinerUModal },
  { ExamRunner },
] = await Promise.all([
  import('../src/components/Layout.tsx'),
  import('../src/components/mouse.tsx'),
  import('../src/theme/tokens.ts'),
  import('../src/state/store.ts'),
  import('../src/views/tasks/TasksPanels.tsx'),
  import('../src/views/notes/NoteEditorModal.tsx'),
  import('../src/views/book/BookStructureModal.tsx'),
  import('../src/views/library/DeckManagePanels.tsx'),
  import('../src/views/sources/MinerUModal.tsx'),
  import('../src/views/exam/ExamRunner.tsx'),
]);

const { dispatchMouseClick } = mouseMod;
const { THEME_IDS, getTheme, onSolidColor } = tokensMod;
const { useTuiStore } = storeMod;

function createInkHarness(element, { cols = 80, rows = 24 } = {}) {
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

  const plainFrames = [];
  const waiters = new Set();

  const notify = () => {
    const latest = plainFrames.at(-1) ?? '';
    for (const w of [...waiters]) {
      if (w.predicate(latest)) {
        waiters.delete(w);
        clearTimeout(w.timer);
        w.resolve(latest);
      }
    }
  };

  stdout.on('data', (chunk) => {
    const raw = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
    const plain = stripAnsi(raw);
    if (plain.trim().length > 0) {
      plainFrames.push(plain);
      notify();
    }
  });

  const inst = render(element, {
    stdout,
    stdin,
    exitOnCtrlC: false,
    patchConsole: false,
    debug: true,
  });

  return {
    latest: () => plainFrames.at(-1) ?? '',
    waitFor: (predicate, timeoutMs = 2500, label = 'frame') => {
      const cur = plainFrames.at(-1) ?? '';
      if (predicate(cur)) return Promise.resolve(cur);
      return new Promise((resolve, reject) => {
        const entry = {
          predicate,
          resolve,
          timer: setTimeout(() => {
            waiters.delete(entry);
            reject(new Error(`Timed out waiting for ${label}. Last frame:\n${plainFrames.at(-1) ?? '<empty>'}`));
          }, timeoutMs),
        };
        waiters.add(entry);
      });
    },
    cleanup: () => {
      inst.unmount();
      stdin.destroy();
      stdout.destroy();
    },
  };
}

function findTextCoords(frame, needle) {
  const lines = frame.split('\n');
  for (let row = 0; row < lines.length; row += 1) {
    const idx = lines[row].indexOf(needle);
    if (idx >= 0) {
      let col = 0;
      for (const ch of lines[row].slice(0, idx)) {
        const cp = ch.codePointAt(0) ?? 0;
        col += cp >= 0x2e80 ? 2 : 1;
      }
      return { col, row };
    }
  }
  return null;
}

function countFrameBoxCorners(frame, asciiMode = false) {
  const re = asciiMode ? /\+/g : /[╭╮╰╯┌┐└┘]/g;
  return (frame.match(re) ?? []).length;
}

function setPrefs({ language = 'en', asciiMode = false, theme = 'dsh-dark' } = {}) {
  useTuiStore.setState({
    preferences: {
      ...useTuiStore.getState().preferences,
      language,
      asciiMode,
      theme,
    },
  });
}

describe('Issue #1966: TUI secondary pages & modal visual polish', () => {
  test('1. onSolidColor(theme) provides contrasting foreground across all 6 built-in themes', () => {
    for (const id of THEME_IDS) {
      const th = getTheme(id);
      const fg = onSolidColor(th);
      if (th.dark) {
        assert.equal(fg, th.bg, `dark theme ${id} onSolidColor must use theme.bg`);
      } else {
        assert.equal(fg, '#ffffff', `light theme ${id} onSolidColor must use #ffffff`);
      }
    }
  });

  test('2. <TabStrip> renders active/inactive indicators in Unicode and ASCII, supports disabled tabs, and switches on click', async () => {
    setPrefs({ language: 'en', asciiMode: false });

    function TabHost() {
      const [active, setActive] = useState('alpha');
      return React.createElement(
        Box,
        { flexDirection: 'column', width: 72 },
        React.createElement(TabStrip, {
          tabs: [
            { id: 'alpha', label: 'Alpha', badge: 3 },
            { id: 'beta', label: 'Beta' },
            { id: 'gamma', label: 'Locked', disabled: true },
          ],
          activeId: active,
          onSelect: setActive,
          width: 72,
          divider: true,
          right: React.createElement(Text, null, 'Tab'),
        }),
      );
    }

    const h = createInkHarness(React.createElement(TabHost), { cols: 72, rows: 6 });
    try {
      const f1 = await h.waitFor((s) => s.includes('● Alpha (3)') && s.includes('○ Beta'), 2500, 'Unicode TabStrip');
      assert.ok(f1.includes('○ Locked'), 'disabled tab still renders with open dot');
      assert.ok(f1.includes('───'), 'divider renders hairline rule');

      const betaCoords = findTextCoords(f1, 'Beta');
      assert.ok(betaCoords, 'Beta tab coordinates located');
      dispatchMouseClick(betaCoords.col, betaCoords.row);

      const f2 = await h.waitFor((s) => s.includes('● Beta') && s.includes('○ Alpha (3)'), 2500, 'Beta clicked');
      assert.ok(f2.includes('● Beta'), 'clicking enabled tab switches active indicator');

      const lockedCoords = findTextCoords(f2, 'Locked');
      assert.ok(lockedCoords, 'Locked tab coordinates located');
      dispatchMouseClick(lockedCoords.col, lockedCoords.row);
      await new Promise((r) => setTimeout(r, 40));
      assert.ok(h.latest().includes('● Beta'), 'clicking disabled tab must not steal active state');
    } finally {
      h.cleanup();
    }

    // Verify ASCII mode indicator glyphs (* / o) and ASCII hairline (-)
    setPrefs({ language: 'en', asciiMode: true });
    const hAscii = createInkHarness(
      React.createElement(TabStrip, {
        tabs: [
          { id: 'one', label: 'First' },
          { id: 'two', label: 'Second' },
        ],
        activeId: 'one',
        ascii: true,
        width: 50,
        divider: true,
      }),
      { cols: 50, rows: 4 },
    );
    try {
      const fa = await hAscii.waitFor((s) => s.includes('* First') && s.includes('o Second'), 2500, 'ASCII TabStrip');
      assert.ok(fa.includes('---'), 'ASCII TabStrip divider uses hyphens');
      assert.equal(/[●○─]/.test(fa), false, 'ASCII TabStrip emits zero Unicode chrome');
    } finally {
      hAscii.cleanup();
    }
  });

  test('3. TasksHeaderBar & TasksListPanel use unified <TabStrip> and glyph("cursor", asciiMode)', async () => {
    setPrefs({ language: 'en', asciiMode: false });
    const jobs = [
      { id: 'j1', title: 'Generate Quiz Batch', type: 'generate', status: 'running', progress: 0.5, startedAt: '2026-12-01T10:00:00Z' },
      { id: 'j2', title: 'Transcribe Lecture', type: 'audio', status: 'done', progress: 1, startedAt: '2026-12-01T09:00:00Z', finishedAt: '2026-12-01T09:05:00Z' },
    ];

    const h = createInkHarness(
      React.createElement(
        Box,
        { flexDirection: 'column', width: 80, height: 14 },
        React.createElement(TasksHeaderBar, {
          width: 80,
          topBarH: 2,
          lang: 'en',
          asciiMode: false,
          isActive: true,
          filterTab: 'running',
          runningCount: 1,
          allCount: 2,
          archivedCount: 0,
          hasActiveJobs: false,
          controlTarget: jobs[0],
          queuePillLabel: '1 active',
          queuePillStatus: 'busy',
          showFilterBar: false,
          filterEditing: false,
          filterQuery: '',
          filteredCount: 1,
          tabTotalCount: 1,
          onFilterChange: () => {},
          onFilterSubmit: () => {},
          onFilterCancel: () => {},
        }),
        React.createElement(TasksListPanel, {
          width: 80,
          height: 10,
          lang: 'en',
          asciiMode: false,
          pageActive: true,
          filterQuery: '',
          filteredJobs: jobs,
          selectedIndex: 0,
          onSelectIndex: () => {},
          onActivateJob: () => {},
        }),
      ),
      { cols: 80, rows: 14 },
    );
    try {
      const frame = await h.waitFor(
        (s) => s.includes('● 1. Running (1)') && s.includes('❯') && s.includes('Generate Quiz Batch'),
        2500,
        'TasksPanels unified strip & cursor',
      );
      assert.ok(frame.includes('○ 2. All (2)'), 'inactive tab renders open indicator dot');
      assert.equal(frame.includes('▸'), false, 'legacy triangle cursor ▸ must not appear in TasksListPanel');
    } finally {
      h.cleanup();
    }
  });

  test('4. Modals eliminate nested static 4-sided borders and fit 80x24 without overflow', async () => {
    setPrefs({ language: 'en', asciiMode: false });

    // (a) BookStructureModal: only the outer Modal owns a 4-corner frame (4 corners total, not 12)
    const fakeHost = { call: async () => ({ ok: true, value: {} }) };
    const hBook = createInkHarness(
      React.createElement(
        Box,
        { width: 80, height: 24 },
        React.createElement(BookStructureModal, {
          host: fakeHost,
          course: 'Algorithms',
          mode: 'place',
          structureVersion: 2,
          unplacedSections: [{ id: 'sec-1', title: 'Intro Notes', chars: 120 }],
          leafPoints: [{ hid: '1.1', title: 'Asymptotics', number: '1.1' }],
          width: 80,
          height: 24,
          isActive: true,
          onPlaced: async () => {},
          onClose: () => {},
        }),
      ),
      { cols: 80, rows: 24 },
    );
    try {
      const fBook = await hBook.waitFor(
        (s) => s.includes('1. Unplaced Section') && s.includes('2. Target Leaf Point'),
        2500,
        'BookStructureModal 80x24',
      );
      assert.ok(fBook.split('\n').length <= 24, 'BookStructureModal fits within 24 rows');
      assert.equal(countFrameBoxCorners(fBook), 4, 'BookStructureModal must have only 1 outer 4-corner Modal frame');
      assert.ok(fBook.includes('❯ Intro Notes'), 'BookStructureModal uses unified ❯ cursor');
    } finally {
      hBook.cleanup();
    }

    // (b) NoteEditorModal (create): only outer Modal has 4-corner frame; candidate cards & editor are borderless
    const hNote = createInkHarness(
      React.createElement(
        Box,
        { width: 80, height: 24 },
        React.createElement(NoteEditorModal, {
          mode: 'create',
          host: {
            call: async (action) => {
              if (action === 'cards.search') {
                return { ok: true, value: { items: [{ deckId: 'd1', cardId: 'c1', prompt: 'Binary Search Invariant', topic: 'Search' }] } };
              }
              return { ok: true, value: {} };
            },
          },
          lang: 'en',
          terminalCols: 80,
          terminalRows: 24,
          onClose: () => {},
          onSaved: () => {},
        }),
      ),
      { cols: 80, rows: 24 },
    );
    try {
      const fNote = await hNote.waitFor(
        (s) => s.includes('Candidate Cards') && s.includes('Markdown Body'),
        2500,
        'NoteEditorModal 80x24',
      );
      assert.ok(fNote.split('\n').length <= 24, 'NoteEditorModal fits within 24 rows');
      assert.equal(countFrameBoxCorners(fNote), 4, 'NoteEditorModal must have only 1 outer 4-corner Modal frame');
    } finally {
      hNote.cleanup();
    }

    // (c) DeckManageInputBar & DeckManageConvertPanel: zero nested 4-corner boxes
    const theme = getTheme('dsh-dark');
    const hDeck = createInkHarness(
      React.createElement(
        Box,
        { flexDirection: 'column', width: 70 },
        React.createElement(DeckManageInputBar, {
          mode: 'search',
          lang: 'en',
          asciiMode: false,
          ell: '…',
          theme,
          isActive: true,
          busy: false,
          innerW: 70,
          searchQuery: 'cache',
          onSearchChange: () => {},
          renameValue: '',
          onRenameChange: () => {},
          onRenameSubmit: () => {},
          folderValue: '',
          onFolderChange: () => {},
          onFolderSubmit: () => {},
          courseDraft: '',
          onCourseChange: () => {},
          onCourseSubmit: () => {},
          onCourseCancel: () => {},
          courseHints: [],
          topicValue: '',
          onTopicChange: () => {},
          onTopicSubmit: () => {},
          selectedCount: 0,
          onBackToBrowse: () => {},
        }),
        React.createElement(DeckManageConvertPanel, {
          selectedCard: { id: 'c1', kind: 'quiz', prompt: 'What is L1 cache?' },
          availableConvertTargets: ['open'],
          convertKindIdx: 0,
          convertTargetKind: 'open',
          convertDraft: { primaryText: 'Explain locality', secondaryText: '' },
          convertEditActive: true,
          convertError: '',
          lang: 'en',
          asciiMode: false,
          ell: '…',
          theme,
          bodyH: 10,
          innerW: 70,
          isActive: true,
          busy: false,
          onPrimaryTextChange: () => {},
          onCloseEdit: () => {},
        }),
      ),
      { cols: 70, rows: 16 },
    );
    try {
      const fDeck = await hDeck.waitFor(
        (s) => s.includes('Filter cards') && s.includes('Scoring Rubric'),
        2500,
        'DeckManagePanels borderless inputs',
      );
      assert.equal(countFrameBoxCorners(fDeck), 0, 'DeckManagePanels inputs must not draw nested 4-corner boxes');
    } finally {
      hDeck.cleanup();
    }

    // (d) MinerUModal: unified TabStrip + zero inner nested 4-corner borders
    const hMineru = createInkHarness(
      React.createElement(
        Box,
        { width: 80, height: 24 },
        React.createElement(MinerUModal, {
          host: { call: async () => ({ ok: true, value: { items: [], mineru: { ready: true } } }) },
          isActive: true,
          onClose: () => {},
        }),
      ),
      { cols: 80, rows: 24 },
    );
    try {
      const fMineru = await hMineru.waitFor(
        (s) => s.includes('● [1] Plan & Convert') && s.includes('○ [2] History'),
        2500,
        'MinerUModal TabStrip 80x24',
      );
      assert.ok(fMineru.split('\n').length <= 24, 'MinerUModal fits within 24 rows');
      assert.equal(countFrameBoxCorners(fMineru), 4, 'MinerUModal must have only 1 outer 4-corner Modal frame');
    } finally {
      hMineru.cleanup();
    }
  });

  test('5. ExamRunner softens question navigator strip (only current question has pill padding)', async () => {
    setPrefs({ language: 'en', asciiMode: false });
    const picks = Array.from({ length: 12 }, (_, i) => ({
      deckId: 'd1',
      cardId: `q${i + 1}`,
      selected: i === 1 ? ['A'] : [],
      flagged: i === 2,
    }));
    const run = {
      id: 'run-1',
      mode: 'exam',
      examKinds: 'quiz',
      index: 0,
      total: 12,
      card: {
        id: 'q1',
        deckId: 'd1',
        kind: 'single',
        prompt: 'Question 1 stem',
        options: [
          { id: 'A', text: 'Option A' },
          { id: 'B', text: 'Option B' },
        ],
      },
      picks,
      startedAt: Date.now(),
      durationMs: 15 * 60 * 1000,
    };

    const noop = () => {};
    const h = createInkHarness(
      React.createElement(ExamRunner, {
        kind: 'written',
        run,
        oral: null,
        width: 80,
        height: 22,
        lang: 'en',
        isActive: true,
        busy: false,
        error: null,
        onSelectPick: noop,
        onSaveCaseResponse: noop,
        onJumpWritten: noop,
        onSubmitWritten: noop,
        onSaveOralAnswer: noop,
        onOralFollowup: noop,
        onOralNext: noop,
        onSubmitOral: noop,
        onAbortBack: noop,
      }),
      { cols: 80, rows: 22 },
    );
    try {
      const f = await h.waitFor((s) => s.includes('1○') && s.includes('2●') && s.includes('12○'), 2500, 'ExamRunner navigator');
      const navLine = f.split('\n').find((l) => l.includes('1○') && l.includes('2●'));
      assert.ok(navLine, 'all 12 compact question tokens fit cleanly on a single line at 80 cols');
      assert.ok(navLine.includes(' 1○  2● 3○ 4○'), 'only active question 1○ keeps pill padding; inactive tokens use compact spacing');
    } finally {
      h.cleanup();
    }
  });
});
