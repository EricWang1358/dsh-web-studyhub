import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudyService } from '../lib/service.js';
import { courseIdFor } from '../lib/courses.js';
import { relocateReferences } from '../lib/mastery.js';
import { stageCards } from '../lib/course-method-progress.js';
import { resolveCompanionTargets } from '../lib/companion/companion-lesson.js';
import { courseTermsWithState, findLiveTermCard } from '../lib/contexts/courses/terms.js';
import { citeHref, parseCiteHref } from '../lib/contexts/notes/note-links.js';
import { appendQuestionEntries } from '../lib/contexts/notes/question-note.js';

function makeService(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const service = new StudyService(dir);
  t.after(() => service.dispose());
  return service;
}

test('A. deck.merge relocates course method scopes, companions, terms, and note citation links (including URL-encoded IDs)', async (t) => {
  const service = makeService(t, 'study-relocate-merge-');
  const fromId = 'deck/from #1';
  const toId = 'deck/target #2';
  const otherId = 'deck-other';
  const cardMove1 = 'card#1?v=a';
  const cardMove2 = 'card#2?v=b';
  const cardParen = 'LL(1)';
  const cardApos = "it's-1";
  const cardStay = 'card-target';

  await service.store.update((s) => {
    s.sources.push({ id: 'src-1', title: 'TCP Book', text: 'AIMD quote text.' });
    s.courses = [{
      id: 'c-net',
      name: '计网',
      aliases: [],
      guidanceSourceIds: [],
      focusTopics: [],
      method: {
        version: 1,
        name: '计网冲刺',
        targetDate: null,
        stages: [
          { name: '阶段一', activity: 'practice', alternatives: [], level: 'medium', scope: { deckIds: [fromId] } },
          { name: '阶段二', activity: 'review', alternatives: [], level: 'medium', scope: { deckIds: [toId, fromId] } },
          { name: '阶段三（旧格式）', activity: 'check', alternatives: [], level: 'medium', deckIds: [fromId, toId] },
          { name: '阶段四（无关）', activity: 'practice', alternatives: [], level: 'medium', scope: { deckIds: [otherId] } },
        ],
      },
      companions: [
        {
          id: 'comp-1',
          title: 'AIMD 急救实验',
          targetCardIds: [cardMove1, cardStay],
          targetCardRefs: [
            { deckId: fromId, cardId: cardMove1 },
            { deckId: toId, cardId: cardStay },
          ],
        },
        {
          id: 'comp-dedupe',
          title: '去重伴学',
          targetCardIds: [cardMove1],
          targetCardRefs: [
            { deckId: fromId, cardId: cardMove1 },
            { deckId: toId, cardId: cardMove1 },
          ],
        },
      ],
      terms: {
        version: 1,
        items: [
          {
            term: 'AIMD',
            at: '2026-11-01T00:00:00.000Z',
            card: { deckId: fromId, cardId: cardMove1 },
            from: { deckId: fromId, cardId: cardMove2 },
          },
          {
            term: 'CIDR',
            at: '2026-11-01T01:00:00.000Z',
            card: { deckId: toId, cardId: cardStay },
          },
        ],
      },
    }];
    s.decks = [
      {
        id: fromId,
        title: 'TCP 题组',
        course: '计网',
        cards: [
          {
            id: cardMove1,
            kind: 'quiz',
            topic: '拥塞控制',
            prompt: 'AIMD 如何调整窗口？',
            answer: '加性增乘性减',
            citations: [
              { sourceId: 'src-1', quote: 'AIMD quote text.' },
              { sourceId: 'src-1', quote: 'AIMD second quote.' },
            ],
            review: { repetitions: 2, interval_days: 10, ease: 2.5, due_at: '2027-01-01T00:00:00.000Z' },
          },
          {
            id: cardMove2,
            kind: 'quiz',
            topic: '流量控制',
            prompt: '什么是接收窗口通告 rwnd？',
            answer: '接收端可用缓冲区大小',
          },
          {
            id: cardParen,
            kind: 'quiz',
            topic: '语法分析',
            prompt: 'LL(1) 文法特点？',
            answer: '单向前看无冲突',
            citations: [{ sourceId: 'src-1', quote: 'LL(1) quote.' }],
          },
          {
            id: cardApos,
            kind: 'quiz',
            topic: '语法分析',
            prompt: "What is it's-1?",
            answer: 'Apostrophe card',
            citations: [{ sourceId: 'src-1', quote: 'Apos quote.' }],
          },
        ],
      },
      {
        id: toId,
        title: '网络层合集',
        course: '计网',
        cards: [
          {
            id: cardStay,
            kind: 'quiz',
            topic: 'IP',
            prompt: 'CIDR 的作用？',
            answer: '无类域间路由',
            citations: [{ sourceId: 'src-1', quote: 'CIDR quote.' }],
          },
        ],
      },
      {
        id: otherId,
        title: '链路层',
        course: '计网',
        cards: [{ id: 'c-other', kind: 'quiz', topic: 'MAC', prompt: 'CSMA/CD？', answer: '载波监听多点接入' }],
      },
    ];
    s.attempts = [
      { id: 'att-1', deckId: fromId, quiz_id: cardMove1, cardId: cardMove1, grade: 4, at: '2026-11-10T00:00:00.000Z' },
    ];
    s.notes = [
      {
        id: 'note-1',
        title: '计网学习笔记',
        status: 'draft',
        cards: [
          { deckId: fromId, cardId: cardMove1 },
          { deckId: toId, cardId: cardStay },
        ],
        markdown: [
          '# 计网学习笔记',
          '',
          `来源：[第 1 页](${citeHref(fromId, cardMove1, 0)}) 与 [第 2 页](${citeHref(fromId, cardMove1, 1)})`,
          `括号与撇号：[第 3 页](${citeHref(fromId, cardParen, 0)}) 与 [第 4 页](${citeHref(fromId, cardApos, 0)})`,
          `另一来源：[第 2 页](${citeHref(toId, cardStay, 0)})`,
          `非法后缀：[保留1](${citeHref(fromId, cardMove1, 0)}abc) 与 [保留2](${citeHref(fromId, cardMove1, 0)}/extra)`,
          '坏编码文本：[忽略](#studyhub-cite/%E0%A4%A/bad/0)',
        ].join('\n'),
      },
    ];
  });

  await service.call('deck.merge', { sourceIds: [fromId], targetId: toId });
  const after = await service.store.read();
  const course = after.courses.find((c) => c.id === 'c-net');

  // 1) Method stage scopes updated & deduped; stageCards returns all moved cards
  assert.deepEqual(course.method.stages[0].scope.deckIds, [toId]);
  assert.deepEqual(course.method.stages[1].scope.deckIds, [toId]);
  assert.deepEqual(course.method.stages[2].deckIds, [toId]);
  assert.deepEqual(course.method.stages[3].scope.deckIds, [otherId]);

  const stage0Cards = stageCards(after, '计网', course.method.stages[0]).map((x) => x.card.id);
  assert.ok(stage0Cards.includes(cardMove1), 'stageCards includes moved card 1');
  assert.ok(stage0Cards.includes(cardMove2), 'stageCards includes moved card 2');
  assert.ok(stage0Cards.includes(cardStay), 'stageCards includes target deck cards');
  assert.equal(stageCards(after, '计网', course.method.stages[2]).some((x) => x.card.id === cardMove1), true);

  // 2) Companion targetCardRefs updated & deduped; resolveCompanionTargets resolves moved cards
  assert.deepEqual(course.companions[0].targetCardRefs, [
    { deckId: toId, cardId: cardMove1 },
    { deckId: toId, cardId: cardStay },
  ]);
  assert.deepEqual(course.companions[1].targetCardRefs, [{ deckId: toId, cardId: cardMove1 }]);
  const resolved = resolveCompanionTargets(after, {
    course: '计网',
    targetCardIds: course.companions[0].targetCardIds,
    targetCardRefs: course.companions[0].targetCardRefs,
  });
  assert.deepEqual(resolved.map((x) => [x.deck.id, x.card.id]), [
    [toId, cardStay],
    [toId, cardMove1],
  ]);

  // 3) Course terms card & from updated; mastery & fromPrompt preserved
  const aimdRaw = course.terms.items.find((item) => item.term === 'AIMD');
  assert.deepEqual(aimdRaw.card, { deckId: toId, cardId: cardMove1 });
  assert.deepEqual(aimdRaw.from, { deckId: toId, cardId: cardMove2 });
  assert.equal(findLiveTermCard(after.decks, aimdRaw.card)?.deck.id, toId);
  const enriched = courseTermsWithState(after, '计网');
  const aimd = enriched.find((item) => item.term === 'AIMD');
  assert.equal(aimd.state, 'known');
  assert.match(aimd.fromPrompt, /rwnd/);

  // 4) Note markdown #studyhub-cite/... rewritten with URL encoding, matching note.cards & card.get
  const note = after.notes.find((n) => n.id === 'note-1');
  assert.deepEqual(note.cards, [
    { deckId: toId, cardId: cardMove1 },
    { deckId: toId, cardId: cardStay },
  ]);
  const expectedHref = citeHref(toId, cardMove1, 0);
  const expectedHref2 = citeHref(toId, cardMove1, 1);
  const expectedParenHref = citeHref(toId, cardParen, 0);
  const expectedAposHref = citeHref(toId, cardApos, 0);
  assert.ok(note.markdown.includes(expectedHref), `note markdown should include ${expectedHref}`);
  assert.ok(note.markdown.includes(expectedHref2), `note markdown should include ${expectedHref2}`);
  assert.ok(note.markdown.includes(expectedParenHref), `note markdown should include ${expectedParenHref}`);
  assert.ok(note.markdown.includes(expectedAposHref), `note markdown should include ${expectedAposHref}`);
  assert.ok(!note.markdown.includes(`(${citeHref(fromId, cardMove1, 0)})`), 'old citeHref 0 must be replaced');
  assert.ok(!note.markdown.includes(`(${citeHref(fromId, cardMove1, 1)})`), 'old citeHref 1 must be replaced');
  assert.ok(!note.markdown.includes(citeHref(fromId, cardParen, 0)), 'old paren citeHref must be replaced');
  assert.ok(!note.markdown.includes(citeHref(fromId, cardApos, 0)), 'old apos citeHref must be replaced');
  assert.ok(note.markdown.includes(`${citeHref(fromId, cardMove1, 0)}abc`), 'trailing word chars after index must not be rewritten');
  assert.ok(note.markdown.includes(`${citeHref(fromId, cardMove1, 0)}/extra`), 'extra path segment after index must not be rewritten');
  assert.ok(note.markdown.includes(citeHref(toId, cardStay, 0)), 'existing target citeHref preserved');
  assert.ok(note.markdown.includes('#studyhub-cite/%E0%A4%A/bad/0'), 'malformed percent-encoding left intact without throwing');

  const parsed = parseCiteHref(expectedHref);
  assert.deepEqual(parsed, { deckId: toId, cardId: cardMove1, index: 0 });
  const gotCard = await service.call('card.get', { deckId: parsed.deckId, cardId: parsed.cardId });
  assert.equal(gotCard.card.id, cardMove1);
  assert.equal(gotCard.card.citations[parsed.index].quote, 'AIMD quote text.');

  // question-note.js dedupe recognises the rewritten citation even if stem changed
  const dedupeState = structuredClone(after);
  dedupeState.decks.find((d) => d.id === toId).cards.find((c) => c.id === cardMove1).prompt = '已修改的题干？';
  const appended = appendQuestionEntries(dedupeState, note.markdown, [], [{ deckId: toId, cardId: cardMove1 }], 'zh');
  assert.equal(appended.markdown.trim(), note.markdown.trim(), 'appendQuestionEntries dedupes via relocated citeHref');
});

test('B. deck.split relocates only moved topic cards and updates method stage scopes according to topic overlap', async (t) => {
  const service = makeService(t, 'study-relocate-split-');

  await service.store.update((s) => {
    s.sources.push({ id: 'src-1', title: 'Slides', text: 'T1 and T2 text.' });
    s.courses = [{
      id: 'c-os',
      name: '操作系统',
      aliases: [],
      guidanceSourceIds: [],
      focusTopics: [],
      method: {
        version: 1,
        name: '分段复习',
        targetDate: null,
        stages: [
          { name: '全题组阶段', activity: 'practice', alternatives: [], level: 'medium', scope: { deckIds: ['d-from'] } },
          { name: 'T1 阶段', activity: 'practice', alternatives: [], level: 'medium', scope: { deckIds: ['d-from'], topics: ['T1'] } },
          { name: 'T1 旧格式阶段', activity: 'review', alternatives: [], level: 'medium', deckIds: ['d-from'], topics: ['T1'] },
          { name: 'T2 阶段（不相交）', activity: 'check', alternatives: [], level: 'medium', scope: { deckIds: ['d-from'], topics: ['T2'] } },
        ],
      },
      companions: [
        {
          id: 'comp-mixed',
          title: '混合伴学',
          targetCardIds: ['c-t1', 'c-t2'],
          targetCardRefs: [
            { deckId: 'd-from', cardId: 'c-t1' },
            { deckId: 'd-from', cardId: 'c-t2' },
          ],
        },
      ],
      terms: {
        version: 1,
        items: [
          {
            term: '页表',
            at: '2026-11-01T00:00:00.000Z',
            card: { deckId: 'd-from', cardId: 'c-t1' },
            from: { deckId: 'd-from', cardId: 'c-t2' },
          },
          {
            term: '调度器',
            at: '2026-11-01T01:00:00.000Z',
            card: { deckId: 'd-from', cardId: 'c-t2' },
            from: { deckId: 'd-from', cardId: 'c-t1' },
          },
        ],
      },
    }];
    s.decks = [{
      id: 'd-from',
      title: 'OS 综合',
      course: '操作系统',
      cards: [
        { id: 'c-t1', kind: 'quiz', topic: 'T1', prompt: 'T1 页表问题？', answer: '虚拟地址映射', citations: [{ sourceId: 'src-1', quote: 'T1' }] },
        { id: 'c-t2', kind: 'quiz', topic: 'T2', prompt: 'T2 调度器问题？', answer: '时间片轮转', citations: [{ sourceId: 'src-1', quote: 'T2' }] },
      ],
    }];
    s.notes = [{
      id: 'note-split',
      title: 'OS 笔记',
      status: 'draft',
      cards: [
        { deckId: 'd-from', cardId: 'c-t1' },
        { deckId: 'd-from', cardId: 'c-t2' },
      ],
      markdown: [
        `T1：[第 1 页](${citeHref('d-from', 'c-t1', 0)})`,
        `T2：[第 2 页](${citeHref('d-from', 'c-t2', 0)})`,
      ].join('\n'),
    }];
  });

  const { targetId: splitId } = await service.call('deck.split', { id: 'd-from', title: 'OS T1 专题', topics: ['T1'] });
  const after = await service.store.read();
  const course = after.courses.find((c) => c.id === 'c-os');

  // 1) Method stage scopes: unscoped & overlapping T1 stages add splitId; disjoint T2 stage does NOT
  assert.deepEqual(course.method.stages[0].scope.deckIds, ['d-from', splitId]);
  assert.deepEqual(course.method.stages[1].scope.deckIds, ['d-from', splitId]);
  assert.deepEqual(course.method.stages[2].deckIds, ['d-from', splitId]);
  assert.deepEqual(course.method.stages[3].scope.deckIds, ['d-from']);

  assert.deepEqual(stageCards(after, '操作系统', course.method.stages[0]).map((x) => x.card.id).sort(), ['c-t1', 'c-t2']);
  assert.deepEqual(stageCards(after, '操作系统', course.method.stages[1]).map((x) => [x.deck.id, x.card.id]), [[splitId, 'c-t1']]);
  assert.deepEqual(stageCards(after, '操作系统', course.method.stages[2]).map((x) => [x.deck.id, x.card.id]), [[splitId, 'c-t1']]);
  assert.deepEqual(stageCards(after, '操作系统', course.method.stages[3]).map((x) => [x.deck.id, x.card.id]), [['d-from', 'c-t2']]);

  // 2) Companion targetCardRefs: only c-t1 moves to splitId; c-t2 stays on d-from
  assert.deepEqual(course.companions[0].targetCardRefs, [
    { deckId: splitId, cardId: 'c-t1' },
    { deckId: 'd-from', cardId: 'c-t2' },
  ]);
  const resolved = resolveCompanionTargets(after, {
    course: '操作系统',
    targetCardIds: course.companions[0].targetCardIds,
    targetCardRefs: course.companions[0].targetCardRefs,
  });
  assert.deepEqual(resolved.map((x) => [x.deck.id, x.card.id]), [
    ['d-from', 'c-t2'],
    [splitId, 'c-t1'],
  ]);

  // 3) Terms card & from: only c-t1 moves; c-t2 stays on d-from
  const pageTable = course.terms.items.find((item) => item.term === '页表');
  const scheduler = course.terms.items.find((item) => item.term === '调度器');
  assert.deepEqual(pageTable.card, { deckId: splitId, cardId: 'c-t1' });
  assert.deepEqual(pageTable.from, { deckId: 'd-from', cardId: 'c-t2' });
  assert.deepEqual(scheduler.card, { deckId: 'd-from', cardId: 'c-t2' });
  assert.deepEqual(scheduler.from, { deckId: splitId, cardId: 'c-t1' });

  // 4) Note markdown citations: only c-t1 rewritten; c-t2 stays on d-from
  const note = after.notes.find((n) => n.id === 'note-split');
  assert.ok(note.markdown.includes(citeHref(splitId, 'c-t1', 0)));
  assert.ok(!note.markdown.includes(citeHref('d-from', 'c-t1', 0)));
  assert.ok(note.markdown.includes(citeHref('d-from', 'c-t2', 0)));
});

test('C1. relocateReferences with idMap remaps colliding cardIds across course terms, companions (without touching other decks), and note markdown', () => {
  const state = {
    decks: [
      {
        id: 'donor',
        title: 'Donor',
        course: 'Algo',
        cards: [
          {
            id: 'c1',
            topic: 'DP',
            prompt: 'Donor DP prompt',
            answer: 'A1',
            companionRef: { companionId: 'comp-legacy-linked', anchor: '#1', slide: 1 },
            review: { repetitions: 2, interval_days: 10, ease: 2.5, due_at: '2027-01-01T00:00:00.000Z' },
          },
          { id: 'c2', topic: 'DP', prompt: 'Donor source prompt', answer: 'A2' },
        ],
      },
      {
        id: 'primary',
        title: 'Primary',
        course: 'Algo',
        cards: [
          { id: 'c1', topic: 'DP', prompt: 'Primary DP prompt', answer: 'B1' },
        ],
      },
      {
        id: 'other-deck',
        title: 'Other',
        course: 'Algo',
        cards: [
          {
            id: 'c1',
            topic: 'Graph',
            prompt: 'Other Graph prompt',
            answer: 'O1',
            companionRef: { companionId: 'comp-legacy-other', anchor: '#1', slide: 1 },
          },
        ],
      },
    ],
    attempts: [
      { id: 'att-donor', deckId: 'donor', quiz_id: 'c1', cardId: 'c1', grade: 4, at: '2026-11-10T00:00:00.000Z' },
    ],
    courses: [{
      id: 'c-algo',
      name: 'Algo',
      aliases: [],
      guidanceSourceIds: [],
      focusTopics: [],
      method: {
        version: 1,
        name: 'Algo Method',
        targetDate: null,
        stages: [{ name: 'S1', activity: 'practice', alternatives: [], level: 'medium', scope: { deckIds: ['donor', 'primary'] } }],
      },
      terms: {
        version: 1,
        items: [
          {
            term: '最优子结构',
            at: '2026-11-01T00:00:00.000Z',
            card: { deckId: 'donor', cardId: 'c1' },
            from: { deckId: 'donor', cardId: 'c2' },
          },
          {
            term: '状态转移',
            at: '2026-11-01T01:00:00.000Z',
            card: { deckId: 'primary', cardId: 'c1' },
          },
          {
            term: '拓扑排序',
            at: '2026-11-01T02:00:00.000Z',
            card: { deckId: 'other-deck', cardId: 'c1' },
          },
        ],
      },
      companions: [
        {
          id: 'comp-donor',
          title: 'Donor rescue',
          targetCardIds: ['c1', 'c2'],
          targetCardRefs: [
            { deckId: 'donor', cardId: 'c1' },
            { deckId: 'donor', cardId: 'c2' },
          ],
        },
        {
          id: 'comp-other-same-card-id',
          title: 'Other deck rescue',
          targetCardIds: ['c1'],
          targetCardRefs: [
            { deckId: 'other-deck', cardId: 'c1' },
          ],
        },
        {
          id: 'comp-primary-same-card-id',
          title: 'Primary deck rescue',
          targetCardIds: ['c1'],
          targetCardRefs: [
            { deckId: 'primary', cardId: 'c1' },
          ],
        },
        {
          id: 'comp-both-decks',
          title: 'Both donor and other',
          targetCardIds: ['c1'],
          targetCardRefs: [
            { deckId: 'donor', cardId: 'c1' },
            { deckId: 'other-deck', cardId: 'c1' },
          ],
        },
        {
          id: 'comp-legacy-linked',
          title: 'Legacy companion linked via card.companionRef on donor',
          targetCardIds: ['c1'],
        },
        {
          id: 'comp-legacy-other',
          title: 'Legacy companion linked via card.companionRef on other-deck',
          targetCardIds: ['c1'],
        },
        {
          id: 'comp-legacy-deckid',
          title: 'Legacy companion with deckId=donor',
          deckId: 'donor',
          targetCardIds: ['c1'],
        },
      ],
    }],
    notes: [{
      id: 'n1',
      title: 'Algo note',
      cards: [
        { deckId: 'donor', cardId: 'c1' },
        { deckId: 'other-deck', cardId: 'c1' },
        { deckId: 'primary', cardId: 'c1' },
      ],
      markdown: [
        `Donor: [p1](${citeHref('donor', 'c1', 0)})`,
        `Primary: [p2](${citeHref('primary', 'c1', 0)})`,
        `Other: [p3](${citeHref('other-deck', 'c1', 0)})`,
      ].join('\n'),
    }],
  };

  const idMap = new Map([['c1', 'c1-new']]);
  relocateReferences(state, new Set(['c1', 'c2']), 'donor', 'primary', true, new Set(), idMap);
  // Complete card move as caller (course.merge) does
  state.decks[1].cards.push(
    { ...state.decks[0].cards[0], id: 'c1-new' },
    { ...state.decks[0].cards[1] },
  );
  state.decks.shift();

  const course = state.courses[0];
  assert.deepEqual(course.method.stages[0].scope.deckIds, ['primary']);

  // 1) Terms: donor remapped to (primary, c1-new) & (primary, c2); primary & other-deck untouched
  const tDonor = course.terms.items.find((x) => x.term === '最优子结构');
  const tPrimary = course.terms.items.find((x) => x.term === '状态转移');
  const tOther = course.terms.items.find((x) => x.term === '拓扑排序');
  assert.deepEqual(tDonor.card, { deckId: 'primary', cardId: 'c1-new' });
  assert.deepEqual(tDonor.from, { deckId: 'primary', cardId: 'c2' });
  assert.deepEqual(tPrimary.card, { deckId: 'primary', cardId: 'c1' });
  assert.deepEqual(tOther.card, { deckId: 'other-deck', cardId: 'c1' });

  assert.equal(findLiveTermCard(state.decks, tDonor.card)?.card.id, 'c1-new');
  const enriched = courseTermsWithState(state, 'Algo');
  const eDonor = enriched.find((x) => x.term === '最优子结构');
  assert.equal(eDonor.state, 'known');
  assert.equal(eDonor.fromPrompt, 'Donor source prompt');

  // 2) Companions: only (donor, c1) remapped; other-deck & primary companions NOT corrupted; both-decks preserves both IDs
  const compDonor = course.companions.find((c) => c.id === 'comp-donor');
  const compOther = course.companions.find((c) => c.id === 'comp-other-same-card-id');
  const compPrimary = course.companions.find((c) => c.id === 'comp-primary-same-card-id');
  const compBoth = course.companions.find((c) => c.id === 'comp-both-decks');

  assert.deepEqual(compDonor.targetCardRefs, [
    { deckId: 'primary', cardId: 'c1-new' },
    { deckId: 'primary', cardId: 'c2' },
  ]);
  assert.deepEqual(compDonor.targetCardIds, ['c1-new', 'c2']);
  assert.deepEqual(
    resolveCompanionTargets(state, { course: 'Algo', targetCardIds: compDonor.targetCardIds, targetCardRefs: compDonor.targetCardRefs })
      .map((x) => [x.deck.id, x.card.id]),
    [['primary', 'c1-new'], ['primary', 'c2']],
  );

  assert.deepEqual(compOther.targetCardRefs, [{ deckId: 'other-deck', cardId: 'c1' }]);
  assert.deepEqual(compOther.targetCardIds, ['c1']);
  assert.deepEqual(compPrimary.targetCardRefs, [{ deckId: 'primary', cardId: 'c1' }]);
  assert.deepEqual(compPrimary.targetCardIds, ['c1']);

  assert.deepEqual(compBoth.targetCardRefs, [
    { deckId: 'primary', cardId: 'c1-new' },
    { deckId: 'other-deck', cardId: 'c1' },
  ]);
  assert.deepEqual([...compBoth.targetCardIds].sort(), ['c1', 'c1-new']);
  assert.deepEqual(course.companions.find((c) => c.id === 'comp-legacy-linked').targetCardIds, ['c1-new']);
  assert.deepEqual(course.companions.find((c) => c.id === 'comp-legacy-other').targetCardIds, ['c1']);
  const compLegacyDeck = course.companions.find((c) => c.id === 'comp-legacy-deckid');
  assert.equal(compLegacyDeck.deckId, 'primary');
  assert.deepEqual(compLegacyDeck.targetCardIds, ['c1-new']);

  // 3) Note markdown: only donor citation remapped to (primary, c1-new); primary & other-deck citations untouched
  const md = state.notes[0].markdown;
  assert.ok(md.includes(citeHref('primary', 'c1-new', 0)));
  assert.ok(!md.includes(citeHref('donor', 'c1', 0)));
  assert.ok(md.includes(citeHref('primary', 'c1', 0)));
  assert.ok(md.includes(citeHref('other-deck', 'c1', 0)));
});

test('C2. course.merge via StudyService with colliding companion supplement card IDs relocates terms, companions, and note citations end-to-end', async (t) => {
  const service = makeService(t, 'study-relocate-course-merge-');

  await service.store.update((s) => {
    s.sources.push({ id: 'src-donor', title: 'Donor Book', text: 'Donor quote.' });
    s.courses = [
      {
        id: 'c-primary',
        name: '编译原理',
        aliases: [],
        guidanceSourceIds: [],
        focusTopics: [],
        companions: [{
          id: 'comp-primary',
          title: 'Primary lab',
          targetCardIds: ['c1'],
          targetCardRefs: [{ deckId: 'sup-primary', cardId: 'c1' }],
        }],
      },
      {
        id: 'c-donor',
        name: '编译技术',
        aliases: [],
        guidanceSourceIds: [],
        focusTopics: [],
        terms: {
          version: 1,
          items: [{
            term: 'LL(1)',
            at: '2026-11-01T00:00:00.000Z',
            card: { deckId: 'sup-donor', cardId: 'c1' },
            from: { deckId: 'sup-donor', cardId: 'c1' },
          }],
        },
        companions: [{
          id: 'comp-donor',
          title: 'Donor lab',
          targetCardIds: ['c1'],
          targetCardRefs: [{ deckId: 'sup-donor', cardId: 'c1' }],
        }],
      },
    ];
    s.decks = [
      {
        id: 'sup-primary',
        title: '伴学补充 · 编译原理',
        course: '编译原理',
        courseId: 'c-primary',
        companionSupplementFor: 'c-primary',
        cards: [{ id: 'c1', kind: 'quiz', topic: '词法', prompt: 'Primary c1?', answer: 'P1' }],
      },
      {
        id: 'sup-donor',
        title: '伴学补充 · 编译技术',
        course: '编译技术',
        courseId: 'c-donor',
        companionSupplementFor: 'c-donor',
        cards: [{
          id: 'c1',
          kind: 'quiz',
          topic: '语法',
          prompt: 'Donor LL(1) 文法特点？',
          answer: '无左递归且预测分析表无冲突',
          citations: [{ sourceId: 'src-donor', quote: 'Donor quote.' }],
          review: { repetitions: 2, interval_days: 10, ease: 2.5, due_at: '2027-01-01T00:00:00.000Z' },
        }],
      },
    ];
    s.attempts = [
      { id: 'att-donor-c1', deckId: 'sup-donor', quiz_id: 'c1', cardId: 'c1', grade: 4, at: '2026-11-10T00:00:00.000Z' },
    ];
    s.notes = [{
      id: 'note-donor',
      title: '编译笔记',
      status: 'draft',
      cards: [{ deckId: 'sup-donor', cardId: 'c1' }],
      markdown: `来源：[第 1 页](${citeHref('sup-donor', 'c1', 0)})`,
    }];
  });

  await service.call('course.merge', { into: 'c-primary', from: ['c-donor'] });
  const after = await service.store.read();
  const primaryDeck = after.decks.find((d) => d.id === 'sup-primary');
  const remappedCard = primaryDeck.cards.find((c) => c.prompt === 'Donor LL(1) 文法特点？');
  assert.ok(remappedCard, 'donor card moved into primary supplement deck');
  assert.notEqual(remappedCard.id, 'c1', 'colliding donor card received a remapped ID');

  const course = after.courses.find((c) => c.id === 'c-primary');
  const term = course.terms.items.find((x) => x.term === 'LL(1)');
  assert.deepEqual(term.card, { deckId: 'sup-primary', cardId: remappedCard.id });
  assert.deepEqual(term.from, { deckId: 'sup-primary', cardId: remappedCard.id });
  const enrichedTerm = courseTermsWithState(after, '编译原理').find((x) => x.term === 'LL(1)');
  assert.equal(enrichedTerm.state, 'known');
  assert.match(enrichedTerm.fromPrompt, /LL\(1\)/);

  const compDonor = course.companions.find((c) => c.id === 'comp-donor');
  const compPrimary = course.companions.find((c) => c.id === 'comp-primary');
  assert.deepEqual(compDonor.targetCardRefs, [{ deckId: 'sup-primary', cardId: remappedCard.id }]);
  assert.deepEqual(compDonor.targetCardIds, [remappedCard.id]);
  assert.deepEqual(compPrimary.targetCardRefs, [{ deckId: 'sup-primary', cardId: 'c1' }]);
  assert.deepEqual(compPrimary.targetCardIds, ['c1']);
  assert.deepEqual(
    resolveCompanionTargets(after, { course: '编译原理', targetCardIds: compDonor.targetCardIds, targetCardRefs: compDonor.targetCardRefs })
      .map((x) => [x.deck.id, x.card.id]),
    [['sup-primary', remappedCard.id]],
  );

  const note = after.notes.find((n) => n.id === 'note-donor');
  const expectedCite = citeHref('sup-primary', remappedCard.id, 0);
  assert.ok(note.markdown.includes(expectedCite), 'note markdown citation remapped to new deckId and cardId');
  const gotCard = await service.call('card.get', { deckId: 'sup-primary', cardId: remappedCard.id });
  assert.equal(gotCard.card.prompt, 'Donor LL(1) 文法特点？');
});

test('D. question-note.js appendQuestionEntries citeMarker matches URL-encoded citeHref', () => {
  const deckId = 'deck/special #1';
  const cardId = 'card/special?x=1';
  const state = {
    sources: [{
      id: 's1',
      title: 'Doc',
      text: 'Quote text.',
      document: { id: 'a'.repeat(64), format: 'pdf', page: 5, materialId: `document-${'a'.repeat(64)}-pdf` },
    }],
    decks: [{
      id: deckId,
      title: 'Special Deck',
      cards: [{
        id: cardId,
        kind: 'quiz',
        prompt: 'Edited stem that no longer matches existing markdown',
        answer: 'New answer',
        citations: [{ sourceId: 's1', quote: 'Quote text.' }],
      }],
    }],
  };
  const existing = `# Study note\n\n**Question:**\n\nOriginal stem\n\nSource: [page 5](${citeHref(deckId, cardId, 0)})\n`;
  const result = appendQuestionEntries(state, existing, [], [{ deckId, cardId }], 'en');
  assert.equal(result.markdown, existing, 'dedupes encoded #studyhub-cite marker without appending a duplicate section');
});

test('E. draft.publish.quick merging into an existing deck does not write to frozen read-only courses or notes shards', async (t) => {
  const service = makeService(t, 'study-relocate-frozen-');
  const csId = courseIdFor('CS');

  await service.store.update((s) => {
    s.courses = [{
      id: csId,
      name: 'CS',
      aliases: [],
      guidanceSourceIds: [],
      focusTopics: [],
      method: {
        version: 1,
        name: 'CS Method',
        targetDate: null,
        stages: [
          { name: 'S1', activity: 'practice', alternatives: [], level: 'medium', scope: { deckIds: ['deck-unrelated'] } },
          { name: 'S2', activity: 'review', alternatives: [], level: 'medium', deckIds: ['deck-unrelated'] },
        ],
      },
      companions: [{
        id: 'comp-unrelated',
        title: 'Unrelated companion with pre-existing duplicate refs',
        targetCardIds: ['c-unrel'],
        targetCardRefs: [
          { deckId: 'deck-unrelated', cardId: 'c-unrel' },
          { deckId: 'deck-unrelated', cardId: 'c-unrel' },
        ],
      }],
    }];
    s.decks = [
      {
        id: 'deck-target',
        title: 'CS Target',
        course: 'CS',
        courseId: csId,
        cards: [{ id: 'c-existing', kind: 'flashcard', topic: 'Core', prompt: 'Existing Q?', answer: 'Existing A' }],
      },
      {
        id: 'deck-unrelated',
        title: 'CS Other',
        course: 'CS',
        courseId: csId,
        cards: [{ id: 'c-unrel', kind: 'flashcard', topic: 'Other', prompt: 'Other Q?', answer: 'Other A' }],
      },
    ];
    s.drafts = [{
      id: 'draft-new',
      title: 'Incoming Draft',
      course: 'CS',
      courseId: csId,
      mergeTargetId: 'deck-target',
      draftVersion: 0,
      cards: [{ id: 'c-incoming', kind: 'flashcard', topic: 'Core', prompt: 'Incoming Q?', answer: 'Incoming A' }],
    }];
    s.notes = [{
      id: 'note-unrelated',
      title: 'Unrelated note',
      status: 'draft',
      cards: [{ deckId: 'deck-unrelated', cardId: 'c-unrel' }],
      markdown: `来源：[第 1 页](${citeHref('deck-unrelated', 'c-unrel', 0)})`,
    }];
  });

  // Populate the store's deep-frozen read cache before draft.publish.quick runs with read-only courses & notes shards.
  const cached = await service.store.read();
  assert.equal(Object.isFrozen(cached.notes[0]), true);
  assert.equal(Object.isFrozen(cached.courses[0]), true);

  const published = await service.call('draft.publish.quick', { id: 'draft-new' });
  assert.equal(published.deckId, 'deck-target');
  assert.equal(published.merged, true);
  assert.equal(published.total, 2);

  const after = await service.store.read();
  assert.ok(after.decks.find((d) => d.id === 'deck-target').cards.some((c) => c.id === 'c-incoming'));
  assert.equal(after.courses.find((c) => c.id === csId).companions[0].targetCardRefs.length, 2, 'unrelated companion left untouched');
  assert.equal(after.notes.find((n) => n.id === 'note-unrelated').markdown, `来源：[第 1 页](${citeHref('deck-unrelated', 'c-unrel', 0)})`);
});
