import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CARD_KINDS } from "../lib/domain.js";
import { CARD_DIFFICULTIES } from "../lib/focus-points.js";
import { IMPORT_CARD_FIELDS, prepareJsonImport } from "../lib/json-import.js";
import { libraryContracts } from "../lib/study-contracts.js";
import { StudyService } from "../lib/service.js";
import { importExample } from "../lib/deck-format.js";

const DOC_EN_URL = new URL("../docs/json-import.md", import.meta.url);
const DOC_ZH_URL = new URL("../docs/json-import.zh-CN.md", import.meta.url);

function sectionSlice(markdown, startHeading, endHeading) {
  const start = markdown.indexOf(startHeading);
  assert.ok(start >= 0, `missing heading: ${startHeading}`);
  const end = endHeading ? markdown.indexOf(endHeading, start + startHeading.length) : markdown.length;
  assert.ok(end > start, `missing end heading: ${endHeading}`);
  return markdown.slice(start, end);
}

test("prepareJsonImport auto-derives marks and rubric from rubricCriteria for both open and task cards", () => {
  const openBase = JSON.parse(importExample("open", "en")).cards[0];
  const taskBase = JSON.parse(importExample("task", "en")).cards[0];
  delete openBase.rubric;
  delete openBase.marks;
  openBase.rubricCriteria = [
    { id: "c1", label: "Ordering invariant", marks: 2, descriptor: "States why order is required.", keyPoints: [{ text: "sorted order" }] },
    { id: "c2", label: "Halving step", marks: 3, descriptor: "Explains discarding half.", keyPoints: ["midpoint comparison"] },
  ];
  delete taskBase.rubric;
  delete taskBase.marks;
  taskBase.rubricCriteria = [
    { id: "t1", label: "Bounds", marks: 1.5, descriptor: "Initializes closed bounds.", keyPoints: [{ text: "lo=0, hi=n-1" }] },
    { id: "t2", label: "Termination", marks: 2.5, descriptor: "Shrinks interval strictly.", keyPoints: ["excludes mid"] },
  ];

  const { deck } = prepareJsonImport(JSON.stringify({ title: "Criteria import", cards: [openBase, taskBase] }));
  assert.deepEqual(deck.quality.errors, []);

  const [openCard, taskCard] = deck.cards;
  assert.equal(openCard.marks, 5);
  assert.match(openCard.rubric, /Ordering invariant/);
  assert.match(openCard.rubric, /Halving step/);
  assert.deepEqual(openCard.rubricCriteria[0].keyPoints, ["sorted order"]);
  assert.deepEqual(openCard.rubricCriteria[1].keyPoints, ["midpoint comparison"]);

  assert.equal(taskCard.marks, 4);
  assert.match(taskCard.rubric, /Bounds/);
  assert.match(taskCard.rubric, /Termination/);
  assert.deepEqual(taskCard.rubricCriteria[0].keyPoints, ["lo=0, hi=n-1"]);
  assert.deepEqual(taskCard.rubricCriteria[1].keyPoints, ["excludes mid"]);
});

test("prepareJsonImport preserves marks, focus, and all CARD_DIFFICULTIES while dropping unknown or invalid optional fields", () => {
  const base = JSON.parse(importExample("flashcard", "en")).cards[0];
  const cards = CARD_DIFFICULTIES.map((tier, index) => ({
    ...base,
    objective: `Objective ${index} (${tier})`,
    prompt: `Prompt ${index}: explain ${tier} behavior?`,
    marks: index + 2,
    focus: index % 2 === 0,
    difficulty: tier,
    extraUnknownField: "must be stripped",
    knowledgePointId: "kp-123",
  }));
  cards.push({
    ...base,
    objective: "Invalid optionals dropped",
    prompt: "What happens to invalid optional metadata?",
    marks: -5,
    focus: "yes",
    difficulty: "impossible-tier",
  });

  const { deck } = prepareJsonImport(JSON.stringify({ title: "Optional fields", cards }));
  assert.deepEqual(deck.quality.errors, []);

  for (const [index, tier] of CARD_DIFFICULTIES.entries()) {
    const card = deck.cards[index];
    assert.equal(card.marks, index + 2);
    assert.equal(card.focus, index % 2 === 0);
    assert.equal(card.difficulty, tier);
    assert.equal("extraUnknownField" in card, false);
    assert.equal("knowledgePointId" in card, false);
  }
  const invalidCard = deck.cards.at(-1);
  assert.equal(invalidCard.marks, undefined);
  assert.equal(invalidCard.focus, undefined);
  assert.equal(invalidCard.difficulty, undefined);
});

test("prepareJsonImport strips ~~~jsonc fences, repairs single-backslash LaTeX escapes, and normalizes truefalse verdict aliases", () => {
  const enTrueFalse = JSON.parse(importExample("truefalse", "en")).cards[0];
  enTrueFalse.options = [
    { id: "F", text: "F", correct: true, explanation: "Unordered input breaks halving." },
    { id: "T", text: "T", correct: false, explanation: "Order is mandatory." },
  ];
  const zhTrueFalse = JSON.parse(importExample("truefalse", "zh")).cards[0];
  zhTrueFalse.options = [
    { id: "错", text: "错", correct: true, explanation: "无序数组无法确定半区。" },
    { id: "对", text: "对", correct: false, explanation: "必须先有序。" },
  ];

  const jsonBody = JSON.stringify({ title: "Fence and TeX", cards: [enTrueFalse, zhTrueFalse] })
    .replace("Binary search works directly on any unordered sequence.", "For $\\\\alpha + \\\\frac{1}{2}$, binary search works on any sequence.")
    .replace("\\\\alpha", "\\alpha")
    .replace("\\\\frac", "\\frac");

  const fenced = `\uFEFF~~~jsonc\n${jsonBody}\n~~~`;
  const { deck } = prepareJsonImport(fenced);
  assert.deepEqual(deck.quality.errors, []);
  assert.ok(deck.cards[0].prompt.includes("\\alpha"), "invalid \\alpha escape repaired");
  assert.ok(deck.cards[0].prompt.includes("\\frac{1}{2}"), "silent \\f control char restored inside math");
  assert.deepEqual(deck.cards[0].options.map((o) => [o.id, o.text, o.correct]), [
    ["true", "True", false],
    ["false", "False", true],
  ]);
  assert.deepEqual(deck.cards[1].options.map((o) => [o.id, o.text, o.correct]), [
    ["true", "对", false],
    ["false", "错", true],
  ]);
});

test("StudyService draft.import applies title/course and ignores folder; deck.import supports draft: true vs direct publish", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "json-import-docs-drift-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const service = new StudyService(root);
  const raw = importExample("flashcard", "en");
  const originalTitle = JSON.parse(raw).title;
  const originalFolder = JSON.parse(raw).folder;

  const draft = await service.call("draft.import", {
    text: raw,
    title: "Custom Draft Title",
    course: "Algorithms 101",
    folder: "IgnoredFolder",
  });
  assert.equal(draft.title, "Custom Draft Title");
  assert.equal(draft.originalTitle, originalTitle);
  assert.equal(draft.course, "Algorithms 101");
  assert.equal(draft.folder, originalFolder, "draft.import must not overwrite deck.folder from folder arg");

  const quizRaw = importExample("quiz", "en");
  const drafted = await service.call("deck.import", { text: quizRaw, course: "Algorithms 101", draft: true });
  assert.equal(drafted.added, 0);
  assert.equal(drafted.drafted, 1);
  assert.equal(drafted.results[0].draft, true);
  assert.equal(drafted.results[0].created, false);
  assert.ok(drafted.results[0].draftId);
  assert.equal(drafted.results[0].draftVersion, 1);
  assert.equal((await service.call("export")).decks.length, 0);

  const repeatedDraft = await service.call("deck.import", { text: quizRaw, course: "Algorithms 101", draft: true });
  assert.equal(repeatedDraft.drafted, 0);
  assert.equal(repeatedDraft.skipped, 1);

  const direct = await service.call("deck.import", { text: quizRaw, course: "Algorithms 101" });
  assert.equal(direct.added, 1);
  assert.equal(direct.results[0].created, true);
  assert.equal((await service.call("export")).decks.length, 1);
});

test("libraryContracts and bilingual docs stay dynamically aligned with IMPORT_CARD_FIELDS, CARD_DIFFICULTIES, CARD_KINDS, and live import semantics", async () => {
  const [enDoc, zhDoc] = await Promise.all([readFile(DOC_EN_URL, "utf8"), readFile(DOC_ZH_URL, "utf8")]);
  const enTable = sectionSlice(enDoc, "### Question fields", "A single-choice deck looks like this");
  const zhTable = sectionSlice(zhDoc, "### 题目字段", "下面是一个单选题组");
  const enMainChat = sectionSlice(enDoc, "## Import files from the main chat", "## Reference for the main chat and developers");
  const zhMainChat = sectionSlice(zhDoc, "## 在主对话中导入文件", "## 主对话与开发者参考");

  // Dynamic field, difficulty, and kind coverage against live exports (no hardcoded lists).
  for (const field of IMPORT_CARD_FIELDS) {
    assert.ok(libraryContracts.decks.includes(field), `libraryContracts.decks missing field ${field}`);
    assert.ok(enTable.includes(`\`${field}\``), `docs/json-import.md Question fields table missing \`${field}\``);
    assert.ok(zhTable.includes(`\`${field}\``), `docs/json-import.zh-CN.md 题目字段表 missing \`${field}\``);
  }
  for (const tier of CARD_DIFFICULTIES) {
    assert.ok(libraryContracts.decks.includes(tier), `libraryContracts.decks missing difficulty ${tier}`);
    assert.ok(enTable.includes(`\`${tier}\``), `docs/json-import.md missing difficulty \`${tier}\``);
    assert.ok(zhTable.includes(`\`${tier}\``), `docs/json-import.zh-CN.md missing difficulty \`${tier}\``);
  }
  for (const kind of CARD_KINDS) {
    assert.ok(libraryContracts.decks.includes(kind), `libraryContracts.decks missing kind ${kind}`);
    assert.ok(enTable.includes(`\`${kind}\``), `docs/json-import.md missing kind \`${kind}\``);
    assert.ok(zhTable.includes(`\`${kind}\``), `docs/json-import.zh-CN.md missing kind \`${kind}\``);
  }

  // draft.import parameter signature matches live runtime (title?, not folder?).
  assert.match(libraryContracts.imports, /draft\.import \{text,title\?,course\?,mergeTargetId\?\}/);
  assert.doesNotMatch(libraryContracts.imports, /draft\.import \{[^}]*folder\?/);

  // rubricCriteria applies to both open and task, with auto-derived marks and rubric.
  assert.match(libraryContracts.decks, /open: rubric[^;]*rubricCriteria/);
  assert.match(libraryContracts.decks, /rubricCriteria on open or task auto-derives omitted marks and rubric/);
  assert.match(enTable, /\| `rubricCriteria` \|[^|]*`open`[^|]*`task`[^|]*\|/);
  assert.match(zhTable, /\| `rubricCriteria` \|[^|]*`open`[^|]*`task`[^|]*\|/);

  // Fence (~~~, jsonc), LaTeX escape repair, and truefalse alias normalization are documented in both languages.
  for (const [label, doc] of [["en", enDoc], ["zh-CN", zhDoc]]) {
    assert.match(doc, /~~~/, `${label} doc must mention tilde fences`);
    assert.match(doc, /`jsonc`/, `${label} doc must mention jsonc fence tag`);
    assert.match(doc, /LaTeX/, `${label} doc must mention LaTeX escape repair`);
    assert.match(doc, /`T`\/`F`/, `${label} doc must mention truefalse alias normalization`);
  }

  // Main-chat deck.import draft: true consistency (no self-contradiction in intro or main-chat section).
  assert.match(enDoc, /\| Main chat \|[^|\n]*\|[^|\n]*`draft: true`/);
  assert.match(enMainChat, /`draft: true`/);
  assert.doesNotMatch(enMainChat, /not saved as a draft/i);
  assert.match(zhDoc, /\| 主对话 \|[^|\n]*\|[^|\n]*`draft: true`/);
  assert.match(zhMainChat, /`draft: true`/);
  assert.doesNotMatch(zhMainChat, /不经过草稿/);
});
