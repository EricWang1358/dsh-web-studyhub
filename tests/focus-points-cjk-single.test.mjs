import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeFocusTerm,
  parseFocusText,
  focusMatcher,
  cardFocusSource,
  isFocusCard,
  sectionMatchesFocus,
  stateFocusPredicate,
} from "../lib/focus-points.js";
import { emptyState } from "../lib/store.js";

test("focusMatcher compiles and matches single-character CJK focus topics (#2015)", () => {
  const matcher = focusMatcher(["树"]);
  assert.deepEqual(matcher.topics, ["树"]);
  assert.equal(matcher.empty, false);
  assert.equal(matcher.matchesText("树"), true);
  assert.equal(matcher.matchesText("红黑树遍历"), true);
  assert.equal(matcher.matchesText("链表"), false);
  assert.deepEqual(matcher.matchingTopics("红黑树", "图论"), ["树"]);

  const multi = focusMatcher(["树", "图", "栈", "堆"]);
  assert.deepEqual(multi.topics, ["树", "图", "栈", "堆"]);
  assert.equal(multi.empty, false);
  assert.equal(multi.matchesText("无向图最短路"), true);
  assert.equal(multi.matchesText("函数调用栈"), true);
  assert.equal(multi.matchesText("二叉堆调整"), true);
  assert.equal(multi.matchesText("散列表"), false);
  assert.deepEqual(multi.matchingTopics("用栈和图实现拓扑排序"), ["图", "栈"]);
});

test("cardFocusSource, isFocusCard, sectionMatchesFocus, and stateFocusPredicate work with single-CJK topics", () => {
  const treeCard = {
    id: "c-tree",
    kind: "quiz",
    topic: "红黑树性质",
    objective: "理解平衡条件",
    prompt: "红黑树的黑高定义是什么？",
  };
  const stackCloze = {
    id: "c-stack",
    kind: "cloze",
    topic: "数据结构",
    objective: "理解递归实现",
    cloze: {
      text: "函数调用栈通过 {{b1}} 保存现场",
      answers: [{ id: "b1", value: "栈帧" }],
    },
  };
  const graphCard = {
    id: "c-graph",
    kind: "quiz",
    topic: "基础概念",
    objective: "掌握图的邻接矩阵表示",
    prompt: "空间复杂度是多少？",
  };
  const unrelatedCard = {
    id: "c-other",
    kind: "quiz",
    topic: "散列表",
    objective: "理解冲突解决",
    prompt: "开放定址法有哪些？",
  };

  assert.equal(cardFocusSource(treeCard, { focusTopics: ["树"] }), "course");
  assert.equal(isFocusCard(treeCard, { focusTopics: ["树"] }), true);
  assert.equal(cardFocusSource(stackCloze, { focusTopics: ["栈"] }), "course");
  assert.equal(isFocusCard(stackCloze, { focusTopics: ["栈"] }), true);
  assert.equal(cardFocusSource(graphCard, { focusTopics: ["图"] }), "course");
  assert.equal(isFocusCard(unrelatedCard, { focusTopics: ["树", "图", "栈"] }), false);

  const section = {
    title: "第 5 章 图论基础",
    headingPath: ["数据结构", "第 5 章 图论基础"],
    path: "ch5/graph.md",
  };
  assert.deepEqual(sectionMatchesFocus(section, "介绍邻接表与树形结构", { focusTopics: ["树", "图", "栈"] }), ["树", "图"]);

  const state = emptyState();
  state.courses = [{ id: "c-ds", name: "DS", focusTopics: ["树", "图"] }];
  const predicate = stateFocusPredicate(state);
  const deck = { id: "d1", title: "DS Ch 1", course: "DS", cards: [] };
  assert.equal(predicate(deck, treeCard), true);
  assert.equal(predicate(deck, graphCard), true);
  assert.equal(predicate(deck, unrelatedCard), false);
});

test("parseFocusText splits Chinese enumeration comma lists containing single-CJK topics", () => {
  const parsed = parseFocusText("重点：栈、队列、树、图");
  assert.deepEqual(parsed.topics, ["栈", "队列", "树", "图"]);

  const matcher = focusMatcher(parsed.topics);
  assert.equal(matcher.empty, false);
  assert.equal(matcher.matchesText("顺序栈与链式队列"), true);
  assert.equal(matcher.matchesText("二叉树的遍历"), true);
  assert.equal(matcher.matchesText("有向无环图"), true);
  assert.equal(matcher.matchesText("线性表"), false);

  assert.deepEqual(parseFocusText("重点：一、二分查找、动态规划").topics, ["二分查找", "动态规划"]);
  assert.deepEqual(parseFocusText("- 一、树、图").topics, ["树", "图"]);
  assert.deepEqual(parseFocusText("重点：1、树、图").topics, ["树", "图"]);
});

test("guardrails reject non-CJK 1-char tokens and avoid splitting non-CJK single-letter noise", () => {
  assert.equal(normalizeFocusTerm("x"), "");
  assert.equal(normalizeFocusTerm("a"), "");
  assert.equal(normalizeFocusTerm("!"), "");
  assert.equal(normalizeFocusTerm("1"), "");
  assert.equal(normalizeFocusTerm("Ａ"), "");
  assert.equal(normalizeFocusTerm("！"), "");
  assert.equal(normalizeFocusTerm("。"), "");
  assert.equal(normalizeFocusTerm("…"), "");

  const emptyMatcher = focusMatcher(["a", "!"]);
  assert.deepEqual(emptyMatcher.topics, []);
  assert.equal(emptyMatcher.empty, true);
  assert.equal(emptyMatcher.matchesText("a!"), false);

  const letters = parseFocusText("A、B、C");
  assert.equal(letters.topics.includes("A"), false);
  assert.equal(letters.topics.includes("B"), false);
  assert.equal(letters.topics.includes("C"), false);
  assert.deepEqual(letters.topics, ["A、B、C"]);

  const twoLetters = parseFocusText("A、B");
  assert.deepEqual(twoLetters.topics, ["A、B"]);

  assert.deepEqual(parseFocusText("1、2、3").topics, []);
  assert.deepEqual(parseFocusText("重点：1、2、3").topics, []);
  assert.deepEqual(parseFocusText("选项 1、2、3").topics, ["选项 1、2、3"]);
});

test("supports CJK Extension A, CJK Unified Ideographs, and NFKC compatibility ideographs", () => {
  // CJK Extension A (\u3400)
  assert.equal(normalizeFocusTerm("㐀"), "㐀");
  const extAMatcher = focusMatcher(["㐀"]);
  assert.equal(extAMatcher.empty, false);
  assert.equal(extAMatcher.matchesText("包含㐀的题目"), true);

  // CJK Unified Ideographs (\u4e00-\u9fff)
  assert.equal(normalizeFocusTerm("树"), "树");
  assert.equal(normalizeFocusTerm("重点：堆。"), "堆");

  // CJK Compatibility Ideograph (\uFA10 -> NFKC \u585A '塚')
  assert.equal(normalizeFocusTerm("\uFA10"), "\uFA10");
  const compatMatcher = focusMatcher(["\uFA10"]);
  assert.equal(compatMatcher.empty, false);
  assert.equal(compatMatcher.matchesText("贝\u585A算法"), true);

  // NFKC-stable CJK Compatibility Ideograph (\uFA11 stays \uFA11 after NFKC)
  assert.equal(normalizeFocusTerm("\uFA11"), "\uFA11");
  const stableCompatMatcher = focusMatcher(["\uFA11"]);
  assert.equal(stableCompatMatcher.empty, false);
  assert.equal(stableCompatMatcher.matchesText("包含\uFA11的知识点"), true);
});
