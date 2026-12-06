import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StudyService } from '../lib/service.js';
import { foldText } from '../lib/query-input.js';
import { markdownToPlainText, plainExcerpt, searchLibraryContent } from '../lib/contexts/library/content-search.js';
import { seedBookFixture, BOOK_COURSE } from './helpers/book-fixtures.mjs';
import { loadUi } from './helpers/ui-module.mjs';

const uiMod = await loadUi(`
  export { default as FinderSheet } from './ui/finder/FinderSheet.jsx';
  export { useFinder } from './ui/finder/use-finder.js';
  export { searchLibraryHits } from './ui/finder/library-hits.js';
  export { shouldSearchContent, toFinderContentEntries, highlightSnippetParts } from './ui/finder/content-hits.js';
  export { keptBook } from './ui/book/model.js';
  export { setUiLanguage } from './ui/i18n.js';
`);

const HAN = /[\u3400-\u9fff]/;
const noop = () => {};
const stripHtml = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('markdownToPlainText and plainExcerpt strip Markdown syntax cleanly and populate snapshot.notes[].excerpt', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-note-excerpt-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const service = new StudyService(root);
  t.after(() => service.dispose());

  assert.equal(
    markdownToPlainText('# 热力学笔记\n\n> **核心定律**：孤立系统的**熵**永不减少（`ΔS >= 0`），详见[第二定律](https://example.com)。[^1]\n\n[^1]: 讲义 p.3'),
    '热力学笔记\n\n核心定律：孤立系统的熵永不减少（ΔS >= 0），详见第二定律。',
  );
  assert.ok(plainExcerpt('# 标题\n\n' + '内容片段 '.repeat(60), 160).length <= 161);

  await service.store.update((state) => {
    state.decks.push({
      id: 'd-thermo',
      title: '热力学基础',
      course: 'Physics',
      cards: [{ id: 'c1', kind: 'flashcard', topic: '热力学第二定律', prompt: '什么是熵？', answer: '状态函数。' }],
    });
    state.notes.push({
      id: 'note-entropy',
      title: '第二章课堂整理',
      cards: [{ deckId: 'd-thermo', cardId: 'c1' }],
      markdown: '# 第二章课堂整理\n\n## 核心概念\n\n克劳修斯不等式表明可逆卡诺循环的热温商之和为零，不可逆过程产生**熵增**。',
      status: 'draft',
      revision: 1,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    });
  });

  const snap = await service.call('snapshot');
  const projectedNote = snap.notes.find((n) => n.id === 'note-entropy');
  assert.ok(projectedNote, 'note is present in snapshot');
  assert.equal(Object.hasOwn(projectedNote, 'markdown'), false, 'full markdown stays out of snapshot');
  assert.equal(typeof projectedNote.excerpt, 'string');
  assert.ok(projectedNote.excerpt.includes('可逆卡诺循环'), projectedNote.excerpt);
  assert.doesNotMatch(projectedNote.excerpt, /#|\*\*|`/, 'markdown markers stripped from note.excerpt');

  // Local Finder note matching works immediately via note.excerpt!
  const localHits = uiMod.searchLibraryHits(snap, '可逆卡诺循环');
  assert.equal(localHits.length, 1);
  assert.deepEqual(localHits[0].target, { kind: 'note', id: 'note-entropy' });
});

test('search.content supports single-Han CJK queries ("熵", "锁"), multi-term queries, andall 4 domains while excluding archived/sample items', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-content-search-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));

  // Seed review book fixture first (gives a real StudyHub review book in `ArchSS`)
  await seedBookFixture(root, 'archss');

  // Also seed a disk `course-books/Thermodynamics/ch2-entropy.md` chapter file to verify disk `course-books/` support!
  const diskBookDir = join(root, 'course-books', 'Thermodynamics');
  await mkdir(diskBookDir, { recursive: true });
  await writeFile(
    join(diskBookDir, 'ch2-entropy.md'),
    [
      '# 第二章 熵与统计解释',
      '',
      '第一段介绍宏观热机效率与卡诺定理的基本背景。',
      '',
      '第二段重点指出：玻尔兹曼公式 S = k ln Ω 将宏观**熵**与微观状态数联系起来，单字检索也能命中。',
      '',
      '第三段补充分布式系统中互斥**锁**与两阶段加锁的对比类比。',
    ].join('\n'),
    'utf8',
  );

  const service = new StudyService(root);
  t.after(() => service.dispose());

  const pageText = '前导段落说明状态参量。\n在这一页中，孤立系统的熵（Entropy）用于度量微观无序度，且两阶段锁保证可串行化。';
  await service.store.update((state) => {
    state.courses.push(
      { id: 'course-thermo', name: 'Thermodynamics', active: true },
      { id: 'course-db', name: 'Database Systems', active: true },
      { id: 'course-sample', name: 'Sample Course', active: true, sample: true },
    );
    state.sources.push(
      {
        id: 'thermo-p3',
        title: '热力学讲义.pdf · p. 3',
        courses: ['Thermodynamics'],
        text: pageText,
        document: { materialId: 'doc-thermo', page: 3, totalPages: 10, format: 'pdf', filename: '热力学讲义.pdf' },
      },
      {
        id: 'archived-src',
        title: '旧版讲义',
        courses: ['Thermodynamics'],
        archived: true,
        text: '这份已归档资料也提到了熵与锁，但不应出现在默认搜索中。',
      },
      {
        id: 'sample-src',
        title: '示例资料',
        courses: ['Sample Course'],
        sample: true,
        text: '这份示例资料提到了熵与锁，默认不混入学习者结果。',
      },
    );
    state.decks.push(
      {
        id: 'deck-thermo',
        title: '热力学核心题组',
        course: 'Thermodynamics',
        cards: [
          {
            id: 'card-entropy',
            kind: 'quiz',
            topic: '热力学第二定律',
            prompt: '在绝热自由膨胀过程中，理想气体的哪个状态函数必定增加？',
            options: ['内能 U', '焓 H', '熵 S', '温度 T'],
            answer: '熵 S',
            explanation: '绝热自由膨胀不可逆，孤立系统熵增加，而理想气体内能与温度不变。',
          },
          {
            id: 'card-suspended',
            kind: 'flashcard',
            suspended: true,
            topic: '暂停题',
            prompt: '暂停的熵题',
            answer: '不应命中',
          },
        ],
      },
      {
        id: 'deck-db',
        title: '并发控制题组',
        course: 'Database Systems',
        cards: [
          {
            id: 'card-lock',
            kind: 'flashcard',
            topic: '两阶段封锁',
            prompt: '为什么严格两阶段锁（Strict 2PL）能避免级联回滚？',
            answer: '事务持有的排他锁直到事务提交或中止后才释放。',
          },
        ],
      },
      {
        id: 'deck-archived',
        title: '已归档题组',
        course: 'Thermodynamics',
        archived: true,
        cards: [{ id: 'card-arch', kind: 'flashcard', topic: '熵', prompt: '归档的熵题', answer: '不应出现' }],
      },
      {
        id: 'deck-sample',
        title: '示例题组',
        course: 'Sample Course',
        sample: true,
        cards: [{ id: 'card-samp', kind: 'flashcard', topic: '熵', prompt: '示例熵题', answer: '默认排除' }],
      },
    );
    state.notes.push(
      {
        id: 'note-thermo',
        title: '统计物理复习札记',
        cards: [{ deckId: 'deck-thermo', cardId: 'card-entropy' }],
        markdown: '# 统计物理复习札记\n\n微观态数目越多，系统的**熵**越大；而在数据库笔记中我们记录了行级锁与意向锁。',
        status: 'draft',
        revision: 1,
      },
      {
        id: 'note-archived',
        title: '已归档笔记',
        archived: true,
        cards: [],
        markdown: '归档的熵与锁笔记',
        status: 'draft',
      },
      {
        id: 'note-sample',
        title: '示例笔记',
        sample: true,
        cards: [{ deckId: 'deck-sample', cardId: 'card-samp' }],
        markdown: '示例中的熵笔记',
        status: 'draft',
      },
    );
  });

  // 1) Short/empty queries never throw length errors
  for (const shortQuery of ['', '   ', 'a', '7']) {
    const empty = await service.call('search.content', { query: shortQuery });
    assert.equal(empty.total, 0);
    assert.deepEqual(empty.results, []);
  }

  // 2) Single-Han query `'熵'` hits all 4 content domains!
  const entropyRes = await service.call('search.content', { query: '熵' });
  assert.deepEqual(entropyRes.terms, ['熵']);
  assert.ok(entropyRes.total >= 4, `expected >= 4 hits across 4 domains, got ${entropyRes.total}`);

  const srcHit = entropyRes.groups.sources.find((h) => h.sourceId === 'thermo-p3');
  assert.ok(srcHit, 'found material page hit');
  assert.equal(srcHit.kind, 'source');
  assert.equal(srcHit.page, 3);
  assert.equal(srcHit.course, 'Thermodynamics');
  assert.ok(srcHit.documentKey.includes('doc-thermo'), srcHit.documentKey);
  assert.equal(pageText.indexOf('熵'), srcHit.matchOffset, 'matchOffset points to exact character in source text');
  assert.ok(srcHit.snippet.includes('熵'));

  const cardHit = entropyRes.groups.cards.find((h) => h.cardId === 'card-entropy');
  assert.ok(cardHit, 'found question bank hit via answer/options/explanation');
  assert.equal(cardHit.deckId, 'deck-thermo');
  assert.equal(cardHit.deckTitle, '热力学核心题组');
  assert.equal(cardHit.course, 'Thermodynamics');
  assert.equal(cardHit.topic, '热力学第二定律');
  assert.ok(cardHit.snippet.includes('熵'));

  const noteHit = entropyRes.groups.notes.find((h) => h.noteId === 'note-thermo');
  assert.ok(noteHit, 'found note markdown body hit');
  assert.equal(noteHit.course, 'Thermodynamics');
  assert.ok(noteHit.snippet.includes('熵'));
  assert.doesNotMatch(noteHit.snippet, /\*\*/, 'markdown stripped in note snippet');

  const bookHit = entropyRes.groups.books.find((h) => h.chapterId === 'ch2-entropy');
  assert.ok(bookHit, 'found disk course-books/ chapter hit');
  assert.equal(bookHit.course, 'Thermodynamics');
  assert.equal(bookHit.chapterTitle, '第二章 熵与统计解释');
  assert.equal(bookHit.paragraphIndex, 1, '0: intro paragraph, 1: Boltzmann entropy paragraph');
  assert.ok(bookHit.snippet.includes('玻尔兹曼公式'), 'snippet comes from the matching body paragraph rather than repeating the chapter heading');

  // Excluded archived and sample items by default
  const allIds = JSON.stringify(entropyRes.results);
  for (const excluded of ['archived-src', 'sample-src', 'card-suspended', 'card-arch', 'card-samp', 'note-archived', 'note-sample']) {
    assert.equal(allIds.includes(excluded), false, `${excluded} is excluded from active content search`);
  }

  // 3) Single-Han query `'锁'` hits database card, source, note, and book!
  const lockRes = await service.call('search.content', { query: '锁' });
  assert.deepEqual(lockRes.terms, ['锁']);
  assert.ok(lockRes.groups.cards.some((h) => h.cardId === 'card-lock'));
  assert.ok(lockRes.groups.sources.some((h) => h.sourceId === 'thermo-p3'));
  assert.ok(lockRes.groups.notes.some((h) => h.noteId === 'note-thermo'));
  assert.ok(lockRes.groups.books.some((h) => h.chapterId === 'ch2-entropy' && h.paragraphIndex === 2));

  // 4) StudyHub built-in review book (`seedBookFixture` in `ArchSS`) is also searched cleanly!
  const archBookRes = await service.call('search.content', { query: '这段在讲什么', course: BOOK_COURSE });
  assert.ok(archBookRes.groups.books.length > 0, 'searches StudyHub review book points in BOOK_COURSE');
  assert.equal(archBookRes.groups.books[0].course, BOOK_COURSE);

  // 5) Course filter scopes results, and explicitly scoping into Sample Course allows its items
  const dbOnly = await service.call('search.content', { query: '锁', course: 'Database Systems' });
  assert.ok(dbOnly.results.every((h) => h.course === 'Database Systems'));
  assert.equal(dbOnly.groups.cards[0]?.cardId, 'card-lock');

  const sampleScoped = await service.call('search.content', { query: '熵', course: 'Sample Course' });
  assert.ok(sampleScoped.groups.sources.some((h) => h.sourceId === 'sample-src'), 'explicitly scoping to sample course matches sample items');
});

test('ranking orders exact phrase > title/topic match > body match', async () => {
  const state = {
    courses: [{ name: 'OS', active: true }],
    sources: [
      { id: 'body-split', title: 'General Notes', courses: ['OS'], text: 'First we discuss 死锁, and much later we discuss 检测 algorithms in detail.' },
      { id: 'body-phrase', title: 'Chapter Summary', courses: ['OS'], text: 'This section explains 死锁 检测 with wait-for graphs.' },
      { id: 'title-match', title: '死锁 检测', courses: ['OS'], text: 'Overview of operating system resource allocation.' },
    ],
    decks: [],
    notes: [],
  };
  const res = await searchLibraryContent(state, { query: '死锁 检测' });
  assert.deepEqual(
    res.results.map((r) => r.sourceId),
    ['title-match', 'body-phrase', 'body-split'],
    'exact title phrase > exact body phrase > split body terms',
  );
});

test('FinderSheet renders 全文内容 (Content matches) with zero Han in English UI, and content-hits routes all 4 jump targets', async () => {
  assert.equal(uiMod.shouldSearchContent(''), false);
  assert.equal(uiMod.shouldSearchContent('a'), false);
  assert.equal(uiMod.shouldSearchContent('熵'), true);
  assert.equal(uiMod.shouldSearchContent('锁'), true);
  assert.equal(uiMod.shouldSearchContent('os'), true);

  const sampleHits = [
    { kind: 'source', sourceId: 's1', documentKey: 'source:s1', title: 'Thermodynamics Notes', course: 'Physics', page: 4, snippet: 'Boltzmann entropy formula S = k ln W', matchOffset: 42, quote: 'Boltzmann entropy formula S = k ln W' },
    { kind: 'card', deckId: 'd1', deckTitle: 'Thermo Deck', cardId: 'c1', course: 'Physics', topic: 'Second Law', prompt: 'What happens to entropy in an isolated system?', snippet: 'Entropy never decreases in an isolated system.' },
    { kind: 'note', noteId: 'n1', title: 'Lecture 4 Summary', course: 'Physics', snippet: 'Reversible heat engines conserve total entropy.' },
    { kind: 'book', course: 'Physics', chapterId: 'p2', chapterTitle: 'Statistical Mechanics', paragraphIndex: 1, snippet: 'Microstates determine macroscopic entropy.' },
  ];

  // Chinese UI check
  uiMod.setUiLanguage('zh');
  const zhHtml = renderToStaticMarkup(React.createElement(uiMod.FinderSheet, {
    data: { features: { examBlueprint: true } },
    initialQuery: 'entropy',
    initialContentHits: sampleHits,
    onGo: noop,
    onClose: noop,
    onTour: noop,
  }));
  assert.match(zhHtml, /class="finder-content"/);
  assert.match(zhHtml, /全文内容/);
  assert.match(zhHtml, /<mark class="finder-hit-mark">entropy<\/mark>/i);
  assert.match(zhHtml, /第 4 页/);

  // 1-char Latin query hides 全文内容 even if stale hits existed
  const shortHtml = renderToStaticMarkup(React.createElement(uiMod.FinderSheet, {
    data: { features: { examBlueprint: true } },
    initialQuery: 'e',
    initialContentHits: sampleHits,
    onGo: noop,
    onClose: noop,
    onTour: noop,
  }));
  assert.doesNotMatch(shortHtml, /class="finder-content"/);

  // English UI zero-Han check across all 4 content domains!
  uiMod.setUiLanguage('en');
  try {
    const enHtml = renderToStaticMarkup(React.createElement(uiMod.FinderSheet, {
      data: { features: { examBlueprint: true } },
      initialQuery: 'entropy',
      initialContentHits: sampleHits,
      onGo: noop,
      onClose: noop,
      onTour: noop,
    }));
    assert.match(enHtml, /Content matches/);
    assert.match(enHtml, /Page 4/);
    assert.match(enHtml, /Review book/);
    assert.doesNotMatch(stripHtml(enHtml), HAN, 'English FinderSheet with all 4 content hit types has zero Chinese characters');
  } finally {
    uiMod.setUiLanguage('zh');
  }

  // Verify target mapping and useFinder jump dispatch for all 4 domains
  const entries = uiMod.toFinderContentEntries(sampleHits);
  assert.equal(entries.length, 4);
  assert.deepEqual(entries[0].target, { kind: 'source', id: 's1', matchOffset: 42, quote: 'Boltzmann entropy formula S = k ln W' });
  assert.deepEqual(entries[1].target, { kind: 'card', deckId: 'd1', cardId: 'c1' });
  assert.deepEqual(entries[2].target, { kind: 'note', id: 'n1' });
  assert.deepEqual(entries[3].target, { kind: 'book', course: 'Physics', chapterId: 'p2' });

  const openedTargets = [];
  const sourceOffsets = [];
  const navigatedPages = [];
  const switchedCourses = [];
  let finderApi = null;
  function Harness() {
    finderApi = uiMod.useFinder({
      nav: { page: 'library', navigate: (page, opts) => navigatedPages.push([page, opts]) },
      settingsEntry: { openSettings: noop },
      core: {
        notify: noop,
        refs: { dataRef: { current: { root: '/lib-finder', focus: { course: 'OS' } } } },
        act: async (action, payload) => { switchedCourses.push([action, payload]); return true; },
      },
      tour: { tourStep: null, startTour: noop },
      rootRef: { current: null },
      learn: {
        openLearningTarget: async (target) => { openedTargets.push(target); },
        openSourceAt: (id, offset) => { sourceOffsets.push([id, offset]); },
      },
    });
    return null;
  }
  renderToStaticMarkup(React.createElement(Harness));
  for (const entry of entries) await finderApi.go(entry);

  assert.deepEqual(openedTargets, [
    { kind: 'source', id: 's1', quote: 'Boltzmann entropy formula S = k ln W' },
    { kind: 'card', deckId: 'd1', cardId: 'c1' },
    { kind: 'note', id: 'n1' },
  ]);
  assert.deepEqual(switchedCourses, [['focus.set', { course: 'Physics' }]]);
  assert.equal(navigatedPages[0]?.[0], 'book');
  assert.equal(uiMod.keptBook('/lib-finder', 'Physics')?.target, 'p2');

  // Source hit without quote falls back to openSourceAt(sourceId, matchOffset)
  const offsetOnlyEntry = uiMod.toFinderContentEntries([
    { kind: 'source', sourceId: 's2', documentKey: 'source:s2', title: 'Doc 2', course: 'OS', page: 1, snippet: 'snippet', matchOffset: 128 },
  ])[0];
  await finderApi.go(offsetOnlyEntry);
  assert.deepEqual(sourceOffsets, [['s2', 128]]);
});

test('search.content indexes cloze.text and cloze.answers (value + accept), updates cleanly on card.update, and preserves non-cloze cards', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-cloze-search-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const service = new StudyService(root);
  t.after(() => service.dispose());

  const sourceQuote = 'A Semaphore controls access to a shared resource, and Peterson mutual exclusion protects critical sections.';
  await service.store.update((state) => {
    state.courses.push({ id: 'course-os', name: 'OS', active: true });
    state.sources.push({
      id: 'src-os',
      title: 'OS Synchronization',
      courses: ['OS'],
      text: sourceQuote,
    });
    state.decks.push({
      id: 'deck-os',
      title: 'OS Sync Deck',
      course: 'OS',
      cards: [
        {
          id: 'c-cloze-valid',
          kind: 'cloze',
          topic: 'Synchronization',
          objective: 'Understand synchronization primitives',
          prompt: 'A {{b1}} controls access to a shared resource.',
          answer: 'Semaphore',
          hint: 'Think of Dijkstra counting primitive',
          explanation: 'Waiting threads block until another thread signals.',
          misconception: 'Assuming busy waiting is identical to blocking sleep.',
          cloze: {
            text: 'A {{b1}} controls access to a shared resource.',
            answers: [{ id: 'b1', value: 'Semaphore', accept: ['信号量', 'binary semaphore'] }],
          },
          citations: [{ sourceId: 'src-os', quote: 'A Semaphore controls access to a shared resource' }],
        },
        {
          id: 'c-cloze-minimal',
          kind: 'cloze',
          topic: 'Memento',
          cloze: {
            text: '备忘录模式中的{{b1}}负责保存状态，{{b2}}负责保管快照。',
            answers: [
              { id: 'b1', value: 'Originator', accept: ['原发器'] },
              { id: 'b2', value: 'Caretaker', accept: ['管理者', 'Caretaker'] },
            ],
          },
        },
        {
          id: 'c-flash',
          kind: 'flashcard',
          topic: 'Virtual Memory',
          prompt: 'What is a TLB?',
          answer: 'Translation Lookaside Buffer',
        },
        {
          id: 'c-quiz',
          kind: 'quiz',
          topic: 'Scheduling',
          prompt: 'Which scheduler picks the next runnable thread?',
          options: [
            { id: 'a', text: 'Short-term dispatcher', correct: true, explanation: 'Selects from ready queue.' },
            { id: 'b', text: 'Long-term spooler', correct: false, explanation: 'Not CPU dispatch.' },
          ],
          answer: 'Short-term dispatcher',
        },
        {
          id: 'c-open',
          kind: 'open',
          topic: 'Deadlock',
          prompt: 'List the four Coffman conditions.',
          answer: 'Mutual exclusion, hold and wait, no preemption, circular wait.',
          rubric: 'Must state all four necessary conditions.',
        },
        {
          id: 'c-legacy-cloze',
          kind: 'cloze',
          prompt: 'Obsolete observatory {{telescope}}.',
          answer: 'Obsolete instrument',
          cloze: {
            text: 'The lens of the {{ telescope }} magnifies distant objects.',
            answers: [' Refractor ', { id: 'other', text: 'Catadioptric', accept: ['Schmidt-Cassegrain', 'Catadioptric'] }],
          },
        },
        {
          id: 'c-legacy-choice',
          kind: 'quiz',
          front: 'Which planet is farthest from the Sun?',
          back: 'Neptune',
          options: [{ label: 'Mars' }],
        },
      ],
    });
  });

  // 1) Matches cloze.answers[].accept (Chinese & English)
  const zhAcceptHits = await service.call('search.content', { query: '信号量' });
  assert.ok(zhAcceptHits.groups.cards.some((h) => h.cardId === 'c-cloze-valid'), 'matches Chinese accept synonym');

  const enAcceptHits = await service.call('search.content', { query: 'binary semaphore' });
  assert.ok(enAcceptHits.groups.cards.some((h) => h.cardId === 'c-cloze-valid'), 'matches English accept synonym');

  // 2) Matches cloze card that has ONLY cloze.text + cloze.answers (no card.prompt / card.answer)
  const minimalStemHits = await service.call('search.content', { query: '保管快照' });
  const minimalHit = minimalStemHits.groups.cards.find((h) => h.cardId === 'c-cloze-minimal');
  assert.ok(minimalHit, 'matches cloze.text when card.prompt is absent');
  assert.equal(minimalHit.prompt, '备忘录模式中的＿＿负责保存状态，＿＿负责保管快照。');
  assert.doesNotMatch(minimalHit.snippet, /\{\{/);

  const minimalAcceptHits = await service.call('search.content', { query: '原发器' });
  const minimalAnsHit = minimalAcceptHits.groups.cards.find((h) => h.cardId === 'c-cloze-minimal');
  assert.ok(minimalAnsHit, 'matches cloze.answers[].accept when card.answer is absent');
  assert.ok(minimalAnsHit.snippet.includes('Originator') && minimalAnsHit.snippet.includes('原发器'));
  // Duplicate 'Caretaker' in value & accept should be deduplicated in snippet
  assert.equal(minimalAnsHit.snippet.split('Caretaker').length - 1, 1, 'deduplicates repeated cloze answer value/accept');

  // 3) Update the current sentence and answers through card.update.
  await service.call('card.update', {
    deckId: 'deck-os',
    cardId: 'c-cloze-valid',
    patch: {
      cloze: {
        text: '使用{{b1}}实现临界区互斥，即 Use {{b1}} mutual exclusion for critical sections.',
        answers: [{ id: 'b1', value: 'Peterson', accept: ['彼得森算法'] }],
      },
    },
    reason: 'Clarify cloze wording',
  });

  // New cloze.text (including words adjacent to {{b1}} in Chinese and English) matches & updates hit.prompt
  for (const stemQuery of ['临界区互斥', '使用', 'critical', 'mutual exclusion']) {
    const res = await service.call('search.content', { query: stemQuery });
    const hit = res.groups.cards.find((h) => h.cardId === 'c-cloze-valid');
    assert.ok(hit, `updated cloze.text should match query "${stemQuery}"`);
    assert.equal(hit.prompt, '使用＿＿实现临界区互斥，即 Use ＿＿ mutual exclusion for critical sections.');
  }

  // New cloze.answers[].value & accept match & hit.snippet reflects updated cloze.answers (not stale 'Semaphore')
  for (const ansQuery of ['Peterson', '彼得森算法']) {
    const res = await service.call('search.content', { query: ansQuery });
    const hit = res.groups.cards.find((h) => h.cardId === 'c-cloze-valid');
    assert.ok(hit, `updated cloze.answers should match query "${ansQuery}"`);
    assert.equal(hit.prompt, '使用＿＿实现临界区互斥，即 Use ＿＿ mutual exclusion for critical sections.');
    assert.equal(hit.snippet, 'Peterson · 彼得森算法');
  }

  // Replaced old card.prompt and old card.answer NO LONGER match c-cloze-valid
  for (const staleQuery of ['shared resource', 'Semaphore', '信号量', 'b1']) {
    const res = await service.call('search.content', { query: staleQuery });
    assert.equal(
      res.groups.cards.some((h) => h.cardId === 'c-cloze-valid'),
      false,
      `stale "${staleQuery}" must not match updated cloze card`,
    );
  }

  // 4) Non-cloze cards (flashcard, quiz, open) remain unaffected
  const flashRes = await service.call('search.content', { query: 'Translation Lookaside' });
  assert.ok(flashRes.groups.cards.some((h) => h.cardId === 'c-flash'));
  const quizOptRes = await service.call('search.content', { query: 'Long-term spooler' });
  assert.ok(quizOptRes.groups.cards.some((h) => h.cardId === 'c-quiz'));
  const openRes = await service.call('search.content', { query: 'Coffman' });
  assert.ok(openRes.groups.cards.some((h) => h.cardId === 'c-open'));

  for (const query of ['Refractor', 'Catadioptric', 'Schmidt-Cassegrain']) {
    const res = await service.call('search.content', { query });
    const hit = res.groups.cards.find((h) => h.cardId === 'c-legacy-cloze');
    assert.equal(hit.prompt, 'The lens of the ＿＿ magnifies distant objects.');
    assert.equal(hit.snippet, 'Refractor · Catadioptric · Schmidt-Cassegrain');
  }
  for (const query of ['obsolete', 'telescope']) {
    const res = await service.call('search.content', { query });
    assert.ok(!res.groups.cards.some((h) => h.cardId === 'c-legacy-cloze'));
  }
  for (const query of ['farthest', 'Neptune', 'Mars']) {
    const res = await service.call('search.content', { query });
    assert.equal(res.groups.cards.find((h) => h.cardId === 'c-legacy-choice')?.prompt, 'Which planet is farthest from the Sun?');
  }
});

test('notes with missing or non-array cards (and states without decks) do not crash searchLibraryContent and remain searchable', async () => {
  const state = {
    courses: [{ id: 'c-phys', name: 'Physics', active: true }],
    notes: [
      {
        id: 'note-no-cards',
        title: 'Daily Recap Without Cards',
        markdown: 'Detailed summary covering Helmholtz free energy and partition sums.',
        daily: { course: 'Physics' },
        status: 'draft',
      },
      {
        id: 'note-null-cards',
        title: 'Imported Note Null Cards',
        cards: null,
        body: 'Gibbs free energy determines spontaneity at constant pressure.',
        status: 'draft',
      },
      {
        id: 'note-bad-cards',
        title: 'Corrupt Cards Field',
        cards: 'not-an-array',
        text: 'Fugacity coefficient adjusts ideal chemical potential.',
        status: 'draft',
      },
    ],
  };

  const res1 = await searchLibraryContent(state, { query: 'Helmholtz', course: 'Physics' });
  assert.equal(res1.groups.notes.length, 1);
  assert.equal(res1.groups.notes[0].noteId, 'note-no-cards');
  assert.equal(res1.groups.notes[0].course, 'Physics');
  assert.ok(res1.groups.notes[0].snippet.includes('Helmholtz'));

  const res2 = await searchLibraryContent(state, { query: 'Gibbs' });
  assert.equal(res2.groups.notes.length, 1);
  assert.equal(res2.groups.notes[0].noteId, 'note-null-cards');

  const res3 = await searchLibraryContent(state, { query: 'Fugacity' });
  assert.equal(res3.groups.notes.length, 1);
  assert.equal(res3.groups.notes[0].noteId, 'note-bad-cards');
});

test('scoreCandidate picks earliest (bodyIndex, offset) across card fields and book paragraphs without jumping to later segments', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-earliest-body-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const bookDir = join(root, 'course-books', 'Physics');
  await mkdir(bookDir, { recursive: true });
  await writeFile(
    join(bookDir, 'ch1-fields.md'),
    [
      '# Chapter One Overview',
      '',
      'Opening paragraph introduces classical mechanics and mentions alphaWave at a late offset.',
      '',
      'Middle filler paragraph without target terms.',
      '',
      'Here betaWave appears near the start of paragraph two.',
    ].join('\n'),
    'utf8',
  );

  const state = {
    courses: [{ id: 'c-phys', name: 'Physics', active: true }],
    sources: [],
    decks: [
      {
        id: 'deck-phys',
        title: 'Physics Multi-Field',
        course: 'Physics',
        cards: [
          {
            id: 'card-multi',
            kind: 'flashcard',
            topic: 'Waves',
            prompt: 'In an extended discussion of wave mechanics, alphaWave appears after forty chars.',
            answer: 'General wave equation.',
            explanation: 'Note alphaWave and betaWave appear right at the start of explanation.',
          },
        ],
      },
    ],
    notes: [],
  };

  // Multi-token query where token 1 hits paragraph 0 / prompt and token 2 hits paragraph 2 / explanation
  const multiToken = await searchLibraryContent(state, { query: 'alphaWave betaWave' }, { root });
  const cardHit = multiToken.groups.cards.find((h) => h.cardId === 'card-multi');
  assert.ok(cardHit, 'multi-token card should match across prompt and explanation');
  assert.ok(cardHit.snippet.includes('alphaWave'), `expected snippet from prompt (alphaWave), got: ${cardHit.snippet}`);
  assert.equal(cardHit.snippet.includes('betaWave'), false, 'should not jump to later explanation field');

  const bookHit = multiToken.groups.books.find((h) => h.chapterId === 'ch1-fields');
  assert.ok(bookHit, 'multi-token book should match across paragraph 0 and paragraph 2');
  assert.equal(bookHit.paragraphIndex, 0, 'earliest hit is in paragraph 0, not paragraph 2');
  assert.ok(bookHit.snippet.includes('alphaWave'), `expected paragraph 0 snippet, got: ${bookHit.snippet}`);

  // Boolean OR query (phrase === '') where alphaWave hits at offset > 40 in prompt/para 0 and offset ~5 in explanation/para 2
  const orQuery = await searchLibraryContent(state, { query: 'alphaWave | betaWave' }, { root });
  const orCardHit = orQuery.groups.cards.find((h) => h.cardId === 'card-multi');
  assert.ok(orCardHit);
  assert.ok(orCardHit.snippet.includes('forty chars'), `OR query must pick prompt (bodyIndex 0), got: ${orCardHit.snippet}`);

  const orBookHit = orQuery.groups.books.find((h) => h.chapterId === 'ch1-fields');
  assert.ok(orBookHit);
  assert.equal(orBookHit.paragraphIndex, 0, 'OR query must keep paragraphIndex 0 even when paragraph 2 has smaller offset');
});

test('foldText preserves exact character-for-character output and length across ASCII, fullwidth, CJK, accented Latin, and Turkish İ', () => {
  const cases = [
    ['', ''],
    [null, ''],
    [undefined, ''],
    ['Plain ASCII 123 XYZ', 'plain ascii 123 xyz'],
    ['ＡＢＣ１２３', 'abc123'],
    ['热力学第二定律与熵增', '热力学第二定律与熵增'],
    ['Café Résumé NAÏVE ÀÁÂÃÄÅ', 'café résumé naïve àáâãäå'],
    ['İstanbul İstatistik \u0130', 'İstanbul İstatistik \u0130'],
    ['İstanbul ＡＢＣ１２３ Café 熵', 'İstanbul abc123 café 熵'],
    ['ﬁ ㈱ 𝐀 \u{10400}', 'ﬁ ㈱ 𝐀 \u{10428}'],
  ];
  for (const [input, expected] of cases) {
    const out = foldText(input);
    assert.equal(out, expected, `foldText(${JSON.stringify(input)})`);
    assert.equal(out.length, String(input ?? '').length, `length preserved for ${JSON.stringify(input)}`);
  }
});

test('disk course-books/ respects course scoping (exact, trimmed, NFKC, uncategorised, sample) and reads nested chapters', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-disk-books-scope-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  await mkdir(join(root, 'course-books', 'Thermodynamics', 'chapters'), { recursive: true });
  await mkdir(join(root, 'course-books', 'Database Systems'), { recursive: true });
  await mkdir(join(root, 'course-books', 'Sample Course'), { recursive: true });

  await writeFile(join(root, 'course-books', 'loose.md'), '# Uncategorised Notes\n\nTopic quantumMarker in root.', 'utf8');
  await writeFile(join(root, 'course-books', 'Thermodynamics', 'ch1.md'), '# Thermo Ch1\n\nTopic quantumMarker in thermo root.', 'utf8');
  await writeFile(join(root, 'course-books', 'Thermodynamics', 'chapters', 'ch2.md'), '# Thermo Ch2\n\nTopic quantumMarker in chapters dir.', 'utf8');
  await writeFile(join(root, 'course-books', 'Database Systems', 'db1.md'), '# DB Ch1\n\nTopic quantumMarker in database.', 'utf8');
  await writeFile(join(root, 'course-books', 'Sample Course', 'samp.md'), '# Sample Ch1\n\nTopic quantumMarker in sample.', 'utf8');

  const state = {
    courses: [
      { id: 'c-thermo', name: 'Thermodynamics', active: true },
      { id: 'c-db', name: 'Database Systems', active: true },
      { id: 'c-sample', name: 'Sample Course', active: true, sample: true },
    ],
    sources: [],
    decks: [],
    notes: [],
  };

  for (const course of ['Thermodynamics', '  Thermodynamics  ', 'Ｔｈｅｒｍｏｄｙｎａｍｉｃｓ']) {
    const scoped = await searchLibraryContent(state, { query: 'quantumMarker', course }, { root });
    assert.deepEqual(
      scoped.groups.books.map((b) => b.chapterId).sort(),
      ['ch1', 'ch2'],
      `course=${JSON.stringify(course)} returns only Thermodynamics chapters`,
    );
  }

  const uncat = await searchLibraryContent(state, { query: 'quantumMarker', course: '' }, { root });
  assert.deepEqual(uncat.groups.books.map((b) => b.chapterId), ['loose']);

  const all = await searchLibraryContent(state, { query: 'quantumMarker' }, { root });
  assert.deepEqual(all.groups.books.map((b) => b.chapterId).sort(), ['ch1', 'ch2', 'db1', 'loose']);
});

test('per-domain budget prevents huge sources from starving cards, notes, and books', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-budget-sources-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'course-books', 'Physics'), { recursive: true });
  await writeFile(
    join(root, 'course-books', 'Physics', 'ch1-boltzmann.md'),
    '# BoltzmannEntropy\n\nExact review book match for BoltzmannEntropy.',
    'utf8',
  );

  const state = {
    courses: [{ id: 'c-phys', name: 'Physics', active: true }],
    sources: [
      { id: 'src-early', title: 'Early Page', courses: ['Physics'], text: 'Early source hit for BoltzmannEntropy.' },
      ...Array.from({ length: 40 }, (_, i) => ({
        id: `src-filler-${i}`,
        title: `Material Page ${i}`,
        courses: ['Physics'],
        text: `Unrelated large corpus page ${i} without the query term.`,
      })),
    ],
    decks: [
      {
        id: 'deck-phys',
        title: 'Physics Core',
        course: 'Physics',
        cards: [
          {
            id: 'card-exact',
            kind: 'flashcard',
            topic: 'BoltzmannEntropy',
            prompt: 'State BoltzmannEntropy formula.',
            answer: 'S = k ln W',
          },
        ],
      },
    ],
    notes: [
      {
        id: 'note-exact',
        title: 'BoltzmannEntropy Lecture Note',
        cards: [{ deckId: 'deck-phys', cardId: 'card-exact' }],
        markdown: 'Summary note covering BoltzmannEntropy in statistical mechanics.',
        status: 'draft',
      },
    ],
  };

  let clock = 0;
  const now = () => (clock += 10);
  // With budgetMs: 240, sources gets ~95ms (remainingTotal / 2) and truncates well before scanning all 41 sources,
  // leaving ~90ms for books so cards, notes, books, and early sources all return matches.
  const res = await searchLibraryContent(state, { query: 'BoltzmannEntropy', budgetMs: 240 }, { root, now });

  assert.equal(res.truncated, true, 'truncated is true when sources exhausts its remaining budget');
  assert.equal(res.groups.cards.length, 1, 'cards must not be starved by huge sources');
  assert.equal(res.groups.cards[0].cardId, 'card-exact');
  assert.equal(res.groups.notes.length, 1, 'notes must not be starved by huge sources');
  assert.equal(res.groups.notes[0].noteId, 'note-exact');
  assert.equal(res.groups.books.length, 1, 'books must not be starved by huge sources');
  assert.equal(res.groups.books[0].chapterId, 'ch1-boltzmann');
  assert.ok(res.groups.sources.some((h) => h.sourceId === 'src-early'), 'sources still returns matches scanned within its budget');
});

test('per-domain budget isolates slow cards or slow books so remaining domains still return matches', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-budget-isolate-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'course-books', 'Physics'), { recursive: true });
  await writeFile(
    join(root, 'course-books', 'Physics', 'ch0-match.md'),
    '# CarnotCycle\n\nExact book match for CarnotCycle.',
    'utf8',
  );

  // 1) Slow cards domain blows through its slice; notes, books, and sources must still return exact matches.
  const slowCardsState = {
    courses: [{ id: 'c-phys', name: 'Physics', active: true }],
    decks: [
      {
        id: 'deck-huge',
        title: 'Huge Deck',
        course: 'Physics',
        cards: [
          { id: 'card-first', kind: 'flashcard', topic: 'CarnotCycle', prompt: 'Define CarnotCycle.', answer: 'Reversible cycle.' },
          ...Array.from({ length: 40 }, (_, i) => ({
            id: `card-filler-${i}`,
            kind: 'flashcard',
            topic: `Topic ${i}`,
            prompt: `Unrelated card ${i}`,
            answer: 'No match',
          })),
        ],
      },
    ],
    notes: [
      { id: 'note-match', title: 'CarnotCycle Note', cards: [], markdown: 'Detailed CarnotCycle derivation.', status: 'draft' },
    ],
    sources: [
      { id: 'src-match', title: 'CarnotCycle Slides', courses: ['Physics'], text: 'Slides explaining CarnotCycle efficiency.' },
    ],
  };

  let clock1 = 0;
  const resSlowCards = await searchLibraryContent(
    slowCardsState,
    { query: 'CarnotCycle', budgetMs: 240 },
    { root, now: () => (clock1 += 10) },
  );
  assert.equal(resSlowCards.truncated, true, 'slow cards slice triggers truncation');
  assert.equal(resSlowCards.groups.cards[0]?.cardId, 'card-first');
  assert.equal(resSlowCards.groups.notes[0]?.noteId, 'note-match', 'notes still searched after cards times out');
  assert.equal(resSlowCards.groups.books[0]?.chapterId, 'ch0-match', 'books still searched after cards times out');
  assert.equal(resSlowCards.groups.sources[0]?.sourceId, 'src-match', 'sources still searched after cards times out');

  // 2) Slow books domain blows through its slice; cards, notes, and sources already completed cleanly.
  for (let i = 1; i <= 25; i += 1) {
    await writeFile(
      join(root, 'course-books', 'Physics', `ch${String(i).padStart(2, '0')}-filler.md`),
      `# Chapter ${i}\n\nUnrelated chapter ${i} text.`,
      'utf8',
    );
  }
  const slowBooksState = {
    courses: [{ id: 'c-phys', name: 'Physics', active: true }],
    decks: [
      {
        id: 'deck-small',
        title: 'Small Deck',
        course: 'Physics',
        cards: [{ id: 'card-small', kind: 'flashcard', topic: 'CarnotCycle', prompt: 'CarnotCycle?', answer: 'Yes' }],
      },
    ],
    notes: [
      { id: 'note-small', title: 'CarnotCycle', cards: [], markdown: 'CarnotCycle summary.', status: 'draft' },
    ],
    sources: [
      { id: 'src-after-books', title: 'CarnotCycle Paper', courses: ['Physics'], text: 'Source scanned after slow books.' },
    ],
  };

  let clock2 = 0;
  const resSlowBooks = await searchLibraryContent(
    slowBooksState,
    { query: 'CarnotCycle', budgetMs: 320 },
    { root, now: () => (clock2 += 10) },
  );
  assert.equal(resSlowBooks.truncated, true, 'slow books slice triggers truncation');
  assert.equal(resSlowBooks.groups.cards[0]?.cardId, 'card-small');
  assert.equal(resSlowBooks.groups.notes[0]?.noteId, 'note-small');
  assert.equal(resSlowBooks.groups.sources[0]?.sourceId, 'src-after-books', 'sources completes cleanly and is never starved by slow books');
});

test('unused budget from fast domains rolls over to sources without premature 25% truncation', async () => {
  const makeState = (padCount) => ({
    courses: [{ id: 'c-phys', name: 'Physics', active: true }],
    decks: [
      {
        id: 'deck-fast',
        title: 'Fast Deck',
        course: 'Physics',
        cards: [{ id: 'card-fast', kind: 'flashcard', topic: 'Unrelated', prompt: 'No match', answer: 'None' }],
      },
    ],
    notes: [
      { id: 'note-fast', title: 'Fast Note', cards: [], markdown: 'No match here.', status: 'draft' },
    ],
    sources: [
      ...Array.from({ length: padCount }, (_, i) => ({
        id: `src-pad-${i}`,
        title: `Page ${i}`,
        courses: ['Physics'],
        text: `Filler page ${i}`,
      })),
      {
        id: 'src-tail-match',
        title: 'Tail Page',
        courses: ['Physics'],
        text: 'Exact match for RolloverToken located well past 25% of total budget.',
      },
    ],
  });

  // 1) All 4 domains: fast cards + notes roll unused time forward so sources gets ~remainingTotal/2 (~175ms > 25% = 100ms)
  //    while still reserving fair ~50% remaining budget for books. 14 sources * 10ms + overhead = ~160ms (> 25%).
  let clockAll = 0;
  const resAll = await searchLibraryContent(
    makeState(13),
    { query: 'RolloverToken', budgetMs: 400 },
    { now: () => (clockAll += 10) },
  );
  assert.equal(resAll.truncated, false, 'unused budget rollover lets sources scan past 25% across all 4 domains');
  assert.deepEqual(resAll.groups.sources.map((h) => h.sourceId), ['src-tail-match']);

  // 2) Without books in scope, sources receives ~100% of remaining budget (~350ms) and scans 25 sources (~270ms > 50%).
  let clockSyncOnly = 0;
  const resSyncOnly = await searchLibraryContent(
    makeState(24),
    { query: 'RolloverToken', scope: ['cards', 'notes', 'sources'], budgetMs: 400 },
    { now: () => (clockSyncOnly += 10) },
  );
  assert.equal(resSyncOnly.truncated, false, 'without books in scope, unused budget rolls over ~100% into sources');
  assert.deepEqual(resSyncOnly.groups.sources.map((h) => h.sourceId), ['src-tail-match']);
});

test('scope restricts searched domains and gives single-domain scope 100% of budgetMs', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-budget-scope-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'course-books', 'Physics'), { recursive: true });
  await writeFile(join(root, 'course-books', 'Physics', 'ch1.md'), '# ScopeToken\n\nBook ScopeToken.', 'utf8');

  const state = {
    courses: [{ id: 'c-phys', name: 'Physics', active: true }],
    decks: [
      {
        id: 'd1',
        title: 'Deck',
        course: 'Physics',
        cards: [{ id: 'c1', kind: 'flashcard', topic: 'ScopeToken', prompt: 'ScopeToken', answer: 'Yes' }],
      },
    ],
    notes: [
      { id: 'n1', title: 'ScopeToken', cards: [], markdown: 'Note ScopeToken.', status: 'draft' },
    ],
    sources: [
      ...Array.from({ length: 20 }, (_, i) => ({
        id: `s-${i}`,
        title: `Page ${i}`,
        courses: ['Physics'],
        text: `Filler ${i}`,
      })),
      { id: 's-last', title: 'Last Page', courses: ['Physics'], text: 'Final ScopeToken match.' },
    ],
  };

  // With budgetMs: 300 and 10ms/check, scanning all 21 sources needs ~230ms (> 25% = 75ms).
  let clock = 0;
  const sourcesOnly = await searchLibraryContent(
    state,
    { query: 'ScopeToken', scope: 'sources', budgetMs: 300 },
    { root, now: () => (clock += 10) },
  );
  assert.equal(sourcesOnly.truncated, false, 'single-domain scope uses full 100% budget without artificial slicing');
  assert.deepEqual(sourcesOnly.groups.sources.map((h) => h.sourceId), ['s-last']);
  assert.deepEqual(sourcesOnly.groups.cards, []);
  assert.deepEqual(sourcesOnly.groups.notes, []);
  assert.deepEqual(sourcesOnly.groups.books, []);

  const subset = await searchLibraryContent(
    state,
    { query: 'ScopeToken', scope: ['notes', 'books'], budgetMs: 300 },
    { root },
  );
  assert.equal(subset.groups.notes.length, 1);
  assert.equal(subset.groups.books.length, 1);
  assert.equal(subset.groups.cards.length, 0);
  assert.equal(subset.groups.sources.length, 0);

  // Empty, unknown, or Object.prototype property names fail closed (never broaden or crash).
  const emptyScope = await searchLibraryContent(state, { query: 'ScopeToken', scope: [] }, { root });
  assert.equal(emptyScope.total, 0);
  assert.equal(emptyScope.truncated, false);
  for (const invalidScope of ['invalid-domain', 'constructor', '__proto__', ['constructor', 'toString']]) {
    const res = await searchLibraryContent(state, { query: 'ScopeToken', scope: invalidScope }, { root });
    assert.equal(res.total, 0, `scope=${JSON.stringify(invalidScope)} must fail closed`);
    assert.equal(res.truncated, false);
    assert.deepEqual(res.results, []);
  }
});

test('total search elapsed time stays bounded by budgetMs across all 4 slow domains', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-budget-bound-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'course-books', 'Physics'), { recursive: true });
  for (let i = 0; i < 40; i += 1) {
    await writeFile(
      join(root, 'course-books', 'Physics', `ch${String(i).padStart(2, '0')}.md`),
      `# Chapter ${i}\n\n${i === 0 ? 'BoundToken book hit.' : 'Unrelated book text.'}`,
      'utf8',
    );
  }

  const state = {
    courses: [{ id: 'c-phys', name: 'Physics', active: true }],
    decks: [
      {
        id: 'd-slow',
        title: 'Slow Deck',
        course: 'Physics',
        cards: Array.from({ length: 60 }, (_, i) => ({
          id: `c-${i}`,
          kind: 'flashcard',
          topic: i === 0 ? 'BoundToken' : `Other ${i}`,
          prompt: i === 0 ? 'BoundToken card hit.' : `Filler ${i}`,
          answer: 'ok',
        })),
      },
    ],
    notes: Array.from({ length: 60 }, (_, i) => ({
      id: `n-${i}`,
      title: i === 0 ? 'BoundToken' : `Note ${i}`,
      cards: [],
      markdown: i === 0 ? 'BoundToken note hit.' : `Filler note ${i}`,
      status: 'draft',
    })),
    sources: Array.from({ length: 60 }, (_, i) => ({
      id: `s-${i}`,
      title: i === 0 ? 'BoundToken' : `Source ${i}`,
      courses: ['Physics'],
      text: i === 0 ? 'BoundToken source hit.' : `Filler source ${i}`,
    })),
  };

  let startedAt = null;
  let clock = 0;
  const step = 2;
  const now = () => {
    clock += step;
    if (startedAt === null) startedAt = clock;
    return clock;
  };
  const budgetMs = 400;
  const res = await searchLibraryContent(state, { query: 'BoundToken', budgetMs }, { root, now });
  const elapsed = clock - startedAt;

  assert.equal(res.truncated, true);
  assert.ok(elapsed <= budgetMs + step, `total elapsed (${elapsed}ms) must stay bounded by budgetMs (${budgetMs}ms), never 4x`);
  assert.equal(res.groups.cards.length, 1, 'cards got a fair slice');
  assert.equal(res.groups.notes.length, 1, 'notes got a fair slice');
  assert.equal(res.groups.books.length, 1, 'books got a fair slice');
  assert.equal(res.groups.sources.length, 1, 'sources got a fair slice');
});

test('readDiskCourseBooks enforces post-readFile budget within a <= 16 chapter batch without starving sources', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-budget-postread-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'course-books', 'Physics'), { recursive: true });
  // 8 chapters (<= DISK_BOOK_CONCURRENCY = 16): all 8 pass pre-readFile checks, so only the post-readFile check can stop the batch mid-way.
  for (let i = 0; i < 8; i += 1) {
    await writeFile(
      join(root, 'course-books', 'Physics', `ch${String(i).padStart(2, '0')}.md`),
      `# Chapter ${i}\n\nPostReadToken chapter ${i} match.`,
      'utf8',
    );
  }

  const state = {
    courses: [{ id: 'c-phys', name: 'Physics', active: true }],
    decks: [{ id: 'd1', title: 'D1', course: 'Physics', cards: [{ id: 'c1', kind: 'flashcard', topic: 'PostReadToken', prompt: 'PostReadToken', answer: 'A' }] }],
    notes: [{ id: 'n1', title: 'PostReadToken', cards: [], markdown: 'PostReadToken note.', status: 'draft' }],
    sources: [{ id: 's1', title: 'PostReadToken', courses: ['Physics'], text: 'PostReadToken source.' }],
  };

  let startedAt = null;
  let clock = 0;
  const step = 8;
  const now = () => {
    clock += step;
    if (startedAt === null) startedAt = clock;
    return clock;
  };
  // cards + notes + sources finish synchronously (~80ms), leaving ~110ms for books:
  // dir checks (~32ms) + 8 pre-readFile checks (64ms) fit inside ~110ms, so only post-readFile stops the batch mid-way.
  const budgetMs = 190;
  const res = await searchLibraryContent(state, { query: 'PostReadToken', budgetMs }, { root, now });
  const elapsed = clock - startedAt;

  assert.equal(res.truncated, true, 'post-readFile budget check must truncate the <= 16 in-flight chapter batch');
  assert.ok(
    res.groups.books.length > 0 && res.groups.books.length < 8,
    `books must stop mid-batch after partial chapters (got ${res.groups.books.length}/8)`,
  );
  assert.equal(res.groups.sources.length, 1, 'sources already completed before async disk books');
  assert.equal(res.groups.cards.length, 1);
  assert.equal(res.groups.notes.length, 1);
  assert.ok(elapsed <= budgetMs + step, `elapsed (${elapsed}ms) stays bounded by budgetMs (${budgetMs}ms)`);
});

test('async disk books stall exceeding budgetMs never starves cards, notes, or sources', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-budget-async-stall-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'course-books', 'Physics'), { recursive: true });
  for (let i = 0; i < 6; i += 1) {
    await writeFile(
      join(root, 'course-books', 'Physics', `ch${String(i).padStart(2, '0')}.md`),
      `# Chapter ${i}\n\nStallToken chapter ${i} match.`,
      'utf8',
    );
  }

  const state = {
    courses: [{ id: 'c-phys', name: 'Physics', active: true }],
    decks: [{ id: 'd1', title: 'D1', course: 'Physics', cards: [{ id: 'c1', kind: 'flashcard', topic: 'StallToken', prompt: 'StallToken', answer: 'A' }] }],
    notes: [{ id: 'n1', title: 'StallToken', cards: [], markdown: 'StallToken note.', status: 'draft' }],
    sources: [{ id: 's1', title: 'StallToken', courses: ['Physics'], text: 'StallToken source passage.' }],
  };

  // Simulate an OS/filesystem stall (e.g. Windows concurrent subprocess contention during async `readdir(course-books)`):
  // the first ~10 synchronous clock reads for cards/notes/sources take 1ms each, then as soon as `books` enters
  // `readDiskCourseBooks` the clock jumps +600ms past `budgetMs: 200`.
  let calls = 0;
  let fakeNow = 0;
  const now = () => {
    calls += 1;
    // Domain start + sync checks for cards (3 calls), notes (2 calls), sources (4 calls) = 9 calls;
    // books startDomain (call 10) + pre-readDiskCourseBooks (call 11) + post-readdir (call 12 -> OS stall +600ms).
    fakeNow = calls >= 12 ? 650 : calls;
    return fakeNow;
  };

  const res = await searchLibraryContent(state, { query: 'StallToken', budgetMs: 200 }, { root, now });

  assert.equal(res.truncated, true, 'stalled async books marks search as truncated');
  assert.equal(res.groups.cards.length, 1, 'cards completed synchronously before async books stall');
  assert.equal(res.groups.notes.length, 1, 'notes completed synchronously before async books stall');
  assert.equal(res.groups.sources.length, 1, 'sources completed synchronously before async books stall');
  assert.equal(res.groups.sources[0].sourceId, 's1');
  assert.equal(res.groups.books.length, 0, 'books aborts promptly right after stalled readdir');
});

test('out-of-scope work in earlier domains refreshes domainStart accurately so subsequent domains are not starved', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-budget-filtered-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'course-books', 'Physics'), { recursive: true });
  await writeFile(
    join(root, 'course-books', 'Physics', 'ch1.md'),
    '# FilteredDomainToken\n\nBook FilteredDomainToken.',
    'utf8',
  );

  let fakeNow = 0;
  const outOfScopeBioNote = {
    id: 'n-bio',
    title: 'Biology Recap',
    cards: [],
    markdown: 'Unrelated biology note.',
    status: 'draft',
    get daily() {
      // Simulates 110ms spent inside dailyNoteView before the note is skipped as out-of-scope for Physics.
      fakeNow = 110;
      return { course: 'Biology' };
    },
  };
  const state = {
    courses: [
      { id: 'c-phys', name: 'Physics', active: true },
      { id: 'c-bio', name: 'Biology', active: true },
    ],
    decks: [],
    notes: [outOfScopeBioNote],
    sources: [
      { id: 's-phys', title: 'FilteredDomainToken', courses: ['Physics'], text: 'Source FilteredDomainToken.' },
    ],
  };

  // With budgetMs: 200 and 110ms spent on out-of-scope notes, 90ms remains: sources gets 45ms (deadline 155) and books gets 45ms+.
  const res = await searchLibraryContent(
    state,
    { query: 'FilteredDomainToken', course: 'Physics', budgetMs: 200 },
    { root, now: () => fakeNow },
  );

  assert.equal(fakeNow, 110);
  assert.equal(res.truncated, false, 'remaining 90ms budget is sufficient for sources and books');
  assert.deepEqual(res.groups.sources.map((h) => h.sourceId), ['s-phys'], 'sources must not get a stale expired deadline');
  assert.deepEqual(res.groups.books.map((h) => h.chapterId), ['ch1'], 'books must not get a stale expired deadline');
});

test('budgetMs <= 0 and already-expired clock edge cases stay fail-safe without crashing', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-budget-zero-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'course-books', 'Physics'), { recursive: true });
  await writeFile(join(root, 'course-books', 'Physics', 'ch1.md'), '# ZeroToken\n\nBook ZeroToken.', 'utf8');

  const state = {
    courses: [{ id: 'c-phys', name: 'Physics', active: true }],
    decks: [{ id: 'd1', title: 'D1', course: 'Physics', cards: [{ id: 'c1', kind: 'flashcard', topic: 'ZeroToken', prompt: 'ZeroToken', answer: 'A' }] }],
    notes: [{ id: 'n1', title: 'ZeroToken', cards: [], markdown: 'ZeroToken', status: 'draft' }],
    sources: [{ id: 's1', title: 'ZeroToken', courses: ['Physics'], text: 'ZeroToken' }],
  };

  for (const budgetMs of [0, -25]) {
    const res = await searchLibraryContent(state, { query: 'ZeroToken', budgetMs }, { root, now: () => 1000 });
    assert.equal(res.truncated, true, `budgetMs=${budgetMs} marks truncated`);
    assert.equal(res.total, 0);
    assert.deepEqual(res.results, []);
    assert.deepEqual(res.groups, { sources: [], cards: [], notes: [], books: [] });
  }

  let calls = 0;
  const expiredRes = await searchLibraryContent(
    state,
    { query: 'ZeroToken', budgetMs: 400 },
    { root, now: () => (calls++ === 0 ? 0 : 9999) },
  );
  assert.equal(expiredRes.truncated, true);
  assert.equal(expiredRes.total, 0);
  assert.deepEqual(expiredRes.results, []);

  // Empty library with budgetMs: 0 also stays fail-safe.
  const emptyRes = await searchLibraryContent({ sources: [], decks: [], notes: [] }, { query: 'ZeroToken', budgetMs: 0 }, { now: () => 500 });
  assert.equal(emptyRes.truncated, false);
  assert.equal(emptyRes.total, 0);
  assert.deepEqual(emptyRes.results, []);
});

test('cross-domain exact-score tie-breaking preserves canonical sources > cards > notes > books order', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-budget-tiebreak-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'course-books', 'Physics'), { recursive: true });
  await writeFile(join(root, 'course-books', 'Physics', 'tie.md'), '# TieToken\n\nBody text.', 'utf8');

  const state = {
    courses: [{ id: 'c-phys', name: 'Physics', active: true }],
    decks: [
      {
        id: 'd-tie',
        title: 'Deck',
        course: 'Physics',
        cards: [{ id: 'c-tie', kind: 'flashcard', topic: 'TieToken', prompt: 'Body text.', answer: 'A' }],
      },
    ],
    notes: [{ id: 'n-tie', title: 'TieToken', cards: [], markdown: 'Body text.', status: 'draft' }],
    sources: [{ id: 's-tie', title: 'TieToken', courses: ['Physics'], text: 'Body text.' }],
  };

  const res = await searchLibraryContent(state, { query: 'TieToken' }, { root });
  assert.deepEqual(
    res.results.map((r) => r.kind),
    ['source', 'card', 'note', 'book'],
    'canonical cross-domain tie-breaking order preserved',
  );
});

test('cold-process ASCII query warms Unicode fold table before budgetMs so cards, notes, sources, and books are not starved', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'study-budget-cold-worker-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'course-books', 'DesignPatterns'), { recursive: true });
  await writeFile(
    join(root, 'course-books', 'DesignPatterns', 'ch1-memento.md'),
    '# Memento Pattern\n\nOriginator creates a Memento snapshot.',
    'utf8',
  );

  const state = {
    courses: [{ id: 'c-dp', name: 'DesignPatterns', active: true }],
    decks: [
      {
        id: 'd-dp',
        title: 'Design Patterns',
        course: 'DesignPatterns',
        cards: [
          {
            id: 'card-memento-1',
            kind: 'flashcard',
            topic: 'Memento',
            prompt: 'Who owns the snapshot in Memento?',
            answer: 'Originator · Caretaker',
          },
          {
            id: 'card-memento-2',
            kind: 'flashcard',
            topic: 'Memento',
            prompt: 'How does Caretaker manage Memento history?',
            answer: 'Stores snapshots · Never inspects internals',
          },
        ],
      },
    ],
    notes: [
      {
        id: 'note-memento',
        title: 'Memento Notes',
        cards: [],
        markdown: 'Memento preserves encapsulation during undo.',
        status: 'draft',
      },
    ],
    sources: [
      {
        id: 'src-memento',
        title: 'Memento Reading',
        courses: ['DesignPatterns'],
        text: 'The Memento pattern captures and externalizes internal state without violating encapsulation.',
      },
    ],
  };

  const moduleUrl = new URL('../lib/contexts/library/content-search.js', import.meta.url).href;
  const workerCode = `
    import { parentPort, workerData } from 'node:worker_threads';
    const { searchLibraryContent } = await import(workerData.moduleUrl);
    const res = await searchLibraryContent(workerData.state, { query: 'Memento' }, { root: workerData.root });
    parentPort.postMessage(res);
  `;

  const worker = new Worker(workerCode, {
    eval: true,
    workerData: { moduleUrl, state, root },
  });
  t.after(() => worker.terminate());

  const res = await new Promise((resolve, reject) => {
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', (code) => {
      if (code !== 0) reject(new Error(`Cold worker exited with code ${code}`));
    });
  });

  assert.equal(res.truncated, false, 'one-time foldTable warm-up must not exhaust default 400ms budget');
  assert.deepEqual(res.groups.cards.map((h) => h.cardId).sort(), ['card-memento-1', 'card-memento-2']);
  assert.deepEqual(res.groups.notes.map((h) => h.noteId), ['note-memento']);
  assert.deepEqual(res.groups.sources.map((h) => h.sourceId), ['src-memento']);
  assert.deepEqual(res.groups.books.map((h) => h.chapterId), ['ch1-memento']);
});
