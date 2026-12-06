import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IMPORT_CARD_FIELDS, prepareJsonImport } from '../lib/json-import.js';
import { CARD_DIFFICULTIES } from '../lib/focus-points.js';
import { libraryContracts } from '../lib/study-contracts.js';
import { importExample } from '../lib/deck-format.js';
import { StudyService } from '../lib/service.js';

const readDoc = (relPath) => readFileSync(new URL(`../${relPath}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

function sectionOf(markdown, heading) {
  const start = markdown.indexOf(heading);
  assert.notEqual(start, -1, `missing heading: ${heading}`);
  const rest = markdown.slice(start + heading.length);
  const nextHeading = rest.search(/\n##+ /);
  return nextHeading === -1 ? rest : rest.slice(0, nextHeading);
}

function tableRow(section, rowPrefix) {
  const line = section.split('\n').find((item) => item.startsWith(rowPrefix));
  assert.ok(line, `missing table row starting with: ${rowPrefix}`);
  return line;
}

test('behavioral: draft.import accepts title/course/mergeTargetId and leaves deck.folder untouched', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'json-import-drift-draft-'));
  const service = new StudyService(root);
  t.after(async () => { await service.dispose(); await rm(root, { recursive: true, force: true }); });

  const input = JSON.parse(importExample('flashcard', 'en'));
  const targetDraft = await service.call('draft.import', {
    text: JSON.stringify(input),
    title: 'Target Deck',
    course: 'Algorithms',
  });
  const target = await service.call('draft.publish.quick', { id: targetDraft.id, draftVersion: targetDraft.draftVersion });

  const secondInput = JSON.parse(importExample('flashcard', 'en'));
  secondInput.cards[0].prompt = 'What is the time complexity of binary search?';
  const draft = await service.call('draft.import', {
    text: JSON.stringify(secondInput),
    title: 'Renamed Draft',
    folder: 'IgnoredFolderArg',
    course: 'OtherCourse',
    mergeTargetId: target.id,
  });

  assert.equal(draft.title, 'Renamed Draft');
  assert.equal(draft.originalTitle, input.title);
  assert.equal(draft.folder, input.folder);
  assert.notEqual(draft.folder, 'IgnoredFolderArg');
  assert.equal(draft.course, 'Algorithms');
  assert.equal(draft.mergeTargetId, target.id);
});

test('behavioral: prepareJsonImport preserves IMPORT_CARD_FIELDS including marks, focus, difficulty and drops invalid/unknown keys', () => {
  for (const difficulty of CARD_DIFFICULTIES) {
    const input = JSON.parse(importExample('flashcard', 'en'));
    input.cards[0].marks = 4;
    input.cards[0].focus = true;
    input.cards[0].difficulty = difficulty;
    input.cards[0].knowledgePointId = 'kp-extra';

    const { deck } = prepareJsonImport(JSON.stringify(input));
    const card = deck.cards[0];
    assert.equal(card.marks, 4);
    assert.equal(card.focus, true);
    assert.equal(card.difficulty, difficulty);
    assert.equal('knowledgePointId' in card, false);
    for (const key of Object.keys(card)) {
      if (key === 'id' || key === 'citations' || key === 'importedFromJson') continue;
      assert.ok(IMPORT_CARD_FIELDS.includes(key), `unexpected preserved key: ${key}`);
    }
  }

  const invalid = JSON.parse(importExample('flashcard', 'en'));
  invalid.cards[0].marks = -2;
  invalid.cards[0].focus = 'yes';
  invalid.cards[0].difficulty = 'expert';
  const { deck: normalized } = prepareJsonImport(JSON.stringify(invalid));
  assert.equal('marks' in normalized.cards[0], false);
  assert.equal('focus' in normalized.cards[0], false);
  assert.equal('difficulty' in normalized.cards[0], false);
});

test('behavioral: rubricCriteria normalizes string/object keyPoints and auto-derives marks & rubric for both open and task', () => {
  for (const kind of ['open', 'task']) {
    const input = JSON.parse(importExample(kind, 'en'));
    delete input.cards[0].marks;
    delete input.cards[0].rubric;
    input.cards[0].rubricCriteria = [
      { id: 'c1', label: 'Invariant', marks: 2, descriptor: 'State search bounds', keyPoints: ['closed interval', { text: 'mid exclusion' }] },
      { id: 'c2', label: 'Termination', marks: 3, descriptor: 'Handle empty input', keyPoints: [{ text: 'lo > hi returns -1' }] },
    ];
    const { deck } = prepareJsonImport(JSON.stringify(input));
    const card = deck.cards[0];
    assert.equal(card.marks, 5);
    assert.match(card.rubric, /Invariant/);
    assert.match(card.rubric, /Termination/);
    assert.deepEqual(card.rubricCriteria[0].keyPoints, ['closed interval', 'mid exclusion']);
    assert.deepEqual(card.rubricCriteria[1].keyPoints, ['lo > hi returns -1']);
    assert.deepEqual(deck.quality.errors, [], `${kind} card with rubricCriteria should validate cleanly`);
  }
});

test('behavioral: prepareJsonImport strips 3+ backtick/tilde fences, repairs single-backslash LaTeX, and normalizes truefalse aliases', () => {
  const tf = JSON.parse(importExample('truefalse', 'en'));
  tf.cards[0].prompt = 'For \\(\\alpha = \\frac{1}{2}\\), binary search works on unsorted arrays.';
  tf.cards[0].options = [
    { id: 'f', text: '错', correct: true, explanation: 'Unsorted arrays cannot discard half.' },
    { id: 'T', text: 'yes', correct: false, explanation: 'Must be sorted.' },
  ];
  const rawWithSingleBackslash = JSON.stringify(tf)
    .replaceAll('\\\\(', '\\(')
    .replaceAll('\\\\)', '\\)')
    .replaceAll('\\\\alpha', '\\alpha')
    .replaceAll('\\\\frac', '\\frac');
  const wrapped = `~~~jsonc\n${rawWithSingleBackslash}\n~~~`;
  const { deck } = prepareJsonImport(wrapped);
  assert.equal(deck.cards[0].prompt, 'For \\(\\alpha = \\frac{1}{2}\\), binary search works on unsorted arrays.');
  assert.deepEqual(deck.cards[0].options.map((o) => [o.id, o.text, o.correct]), [
    ['true', 'True', false],
    ['false', 'False', true],
  ]);
  assert.deepEqual(deck.quality.errors, []);

  const zhTf = JSON.parse(importExample('truefalse', 'zh'));
  zhTf.cards[0].options = [
    { id: '错误', text: 'no', correct: true, explanation: '必须有序。' },
    { id: '正确', text: '对', correct: false, explanation: '无序不能排除半区。' },
  ];
  const fourBackticks = `\`\`\`\`json\n${JSON.stringify(zhTf)}\n\`\`\`\``;
  const { deck: zhDeck } = prepareJsonImport(fourBackticks);
  assert.deepEqual(zhDeck.cards[0].options.map((o) => [o.id, o.text, o.correct]), [
    ['true', '对', false],
    ['false', '错', true],
  ]);
});

test('behavioral: deck.import with draft:true saves draft without publishing and skips cards waiting in draft', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'json-import-drift-deck-'));
  const service = new StudyService(root);
  t.after(async () => { await service.dispose(); await rm(root, { recursive: true, force: true }); });

  const input = importExample('quiz', 'en');
  const first = await service.call('deck.import', { text: input, draft: true });
  assert.equal(first.imported, 1);
  assert.equal(first.added, 0);
  assert.equal(first.drafted, 1);
  assert.equal(first.results[0].draft, true);
  assert.equal(first.results[0].created, false);
  assert.ok(first.results[0].draftId);
  assert.equal(first.results[0].draftVersion, 1);
  assert.equal((await service.call('snapshot')).decks.length, 0);

  const repeat = await service.call('deck.import', { text: input, draft: true });
  assert.equal(repeat.added, 0);
  assert.equal(repeat.skipped, 1);
  assert.equal(repeat.drafted, 0);
  assert.equal(repeat.results[0].draftId, undefined);
  assert.equal((await service.store.read()).drafts.length, 1);

  const directInput = JSON.parse(importExample('flashcard', 'en'));
  const direct = await service.call('deck.import', { text: JSON.stringify(directInput) });
  assert.equal(direct.added, 1);
  assert.equal(direct.results[0].created, true);
  assert.equal((await service.call('snapshot')).decks.length, 1);
});

test('drift guard (1): draft.import contract uses title?, not folder?, matching docs', () => {
  const en = readDoc('docs/json-import.md');
  const zh = readDoc('docs/json-import.zh-CN.md');
  assert.ok(libraryContracts.imports.length < 6000, `imports length ${libraryContracts.imports.length} >= 6000`);
  assert.match(libraryContracts.imports, /draft\.import \{text,title\?,course\?,mergeTargetId\?\}/);
  assert.doesNotMatch(libraryContracts.imports, /draft\.import \{[^}]*folder\?/);
  assert.match(en, /`draft\.import \{text, title\?, course\?, mergeTargetId\?\}`/);
  assert.match(zh, /`draft\.import \{text, title\?, course\?, mergeTargetId\?\}`/);
});

test('drift guard (2): all IMPORT_CARD_FIELDS and CARD_DIFFICULTIES are documented in both bilingual tables and decks contract', () => {
  const en = readDoc('docs/json-import.md');
  const zh = readDoc('docs/json-import.zh-CN.md');
  assert.ok(libraryContracts.decks.length < 6000, `decks length ${libraryContracts.decks.length} >= 6000`);

  const enTable = sectionOf(en, '### Question fields');
  const zhTable = sectionOf(zh, '### 题目字段');
  for (const field of IMPORT_CARD_FIELDS) {
    assert.ok(enTable.includes(`\`${field}\``), `docs/json-import.md Question fields table missing \`${field}\``);
    assert.ok(zhTable.includes(`\`${field}\``), `docs/json-import.zh-CN.md 题目字段表 missing \`${field}\``);
  }
  for (const diff of CARD_DIFFICULTIES) {
    assert.ok(enTable.includes(`\`${diff}\``), `docs/json-import.md Question fields table missing difficulty \`${diff}\``);
    assert.ok(zhTable.includes(`\`${diff}\``), `docs/json-import.zh-CN.md 题目字段表 missing difficulty \`${diff}\``);
    assert.ok(libraryContracts.decks.includes(diff), `libraryContracts.decks missing difficulty ${diff}`);
  }
  assert.ok(libraryContracts.decks.includes(CARD_DIFFICULTIES.join('|')), 'libraryContracts.decks lists CARD_DIFFICULTIES');
});

test('drift guard (3): rubricCriteria applies to both open and task with keyPoints normalization and marks/rubric derivation', () => {
  const en = readDoc('docs/json-import.md');
  const zh = readDoc('docs/json-import.zh-CN.md');
  const enTable = sectionOf(en, '### Question fields');
  const zhTable = sectionOf(zh, '### 题目字段');
  const enCriteriaRow = tableRow(enTable, '| `rubricCriteria` |');
  const zhCriteriaRow = tableRow(zhTable, '| `rubricCriteria` |');

  assert.match(libraryContracts.decks, /(?:open|task).*(?:both|open and task|open\/task).*rubricCriteria|both.*open.*task.*rubricCriteria/i);
  assert.match(libraryContracts.decks, /keyPoints/);
  assert.match(libraryContracts.decks, /auto-derived/i);
  assert.doesNotMatch(libraryContracts.decks, /task: rubric \(acceptance criteria\) and optional rubricCriteria/);
  for (const token of ['`open`', '`task`', '`keyPoints`', '`marks`', '`rubric`']) {
    assert.ok(enCriteriaRow.includes(token), `en rubricCriteria row missing ${token}`);
    assert.ok(zhCriteriaRow.includes(token), `zh rubricCriteria row missing ${token}`);
  }
  assert.match(enCriteriaRow, /auto-derived/i);
  assert.match(zhCriteriaRow, /自动推导/);
  assert.doesNotMatch(en, /\(`task` also accepts optional `rubricCriteria`\)/);
  assert.doesNotMatch(zh, /（`task` 可选 `rubricCriteria`）/);
});

test('drift guard (4): bilingual docs document fence/LaTeX/truefalse normalization and consistent deck.import draft:true default', () => {
  const en = readDoc('docs/json-import.md');
  const zh = readDoc('docs/json-import.zh-CN.md');
  const enTable = sectionOf(en, '### Question fields');
  const zhTable = sectionOf(zh, '### 题目字段');
  const enEntryRow = tableRow(sectionOf(en, '## Choose where to import'), '| Main chat |');
  const zhEntryRow = tableRow(sectionOf(zh, '## 选择导入入口'), '| 主对话 |');
  const enMainChatSection = sectionOf(en, '## Import files from the main chat');
  const zhMainChatSection = sectionOf(zh, '## 在主对话中导入文件');

  assert.match(en, /~~~[\s\S]*jsonc/i);
  assert.match(en, /LaTeX/i);
  assert.match(zh, /~~~[\s\S]*jsonc/i);
  assert.match(zh, /LaTeX/i);

  const enTfRow = tableRow(enTable, '| `options` | `truefalse` |');
  const zhTfRow = tableRow(zhTable, '| `options` | `truefalse` |');
  assert.match(enTfRow, /`T`\/`F`.*`yes`\/`no`.*对\/错/);
  assert.match(zhTfRow, /`T`\/`F`.*`yes`\/`no`.*对\/错/);

  assert.match(enEntryRow, /By default[\s\S]*saved as a draft \(`draft: true`\)/i);
  assert.match(zhEntryRow, /默认[\s\S]*存为草稿（`draft: true`）/);
  assert.match(enMainChatSection, /By default[\s\S]*`draft: true`[\s\S]*saved as a draft/i);
  assert.match(zhMainChatSection, /默认[\s\S]*`draft: true`[\s\S]*存为草稿/);
  assert.doesNotMatch(enMainChatSection, /Questions are \*\*published at once\*\*, not saved as a draft\./);
  assert.doesNotMatch(zhMainChatSection, /题目\*\*直接发布\*\*，不经过草稿。/);
});
