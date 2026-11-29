import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { StudyService } from "../lib/service.js";
import { cognitiveLevel, threadView, debriefRules, evidenceWindows, runMetrics, learnerAnswer, writeNudge, writeDebrief } from "../lib/coach.js";
import { emptyLearner, normalizeLearner, LEARNER_PREFERENCES_MAX, LEARNER_PREFERENCE_MAX_CHARS } from "../lib/learner.js";
import { writesFor } from "../lib/runtime/domain-contracts.js";
import { assistantRefusal } from "../lib/assistant-boundary.js";
import { libraryContracts } from "../lib/study-contracts.js";
import { createFakeModel } from "../scripts/fake-model.mjs";
import { SWITCH_MODE, switchOptions } from "./helpers/runtime-switch.mjs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadUi } from "./helpers/ui-module.mjs";
import { inApp } from "./helpers/fake-app.mjs";
import { until } from "./helpers/wait.mjs";

const source = {
  id: "src",
  title: "Memento notes",
  text: "The Caretaker manages snapshot history without inspecting snapshot contents. A Memento stores an opaque snapshot of internal state. The Originator creates and restores its own snapshots.",
};
const quiz = (n, prompt, topic = "Memento") => ({
  id: `q${n}`,
  kind: "quiz",
  topic,
  objective: `objective ${n}`,
  prompt,
  answer: "Caretaker",
  hint: "Who keeps the history?",
  explanation: "The Caretaker keeps history; the Originator restores state.",
  misconception: "Treating the Memento as the history manager.",
  citations: [{ sourceId: "src", quote: "The Caretaker manages snapshot history without inspecting snapshot contents." }],
  options: [
    { id: "a", text: "Caretaker", correct: true, explanation: "It manages history without reading snapshots." },
    { id: "b", text: "Memento", correct: false, explanation: "It is the snapshot, not its manager." },
    { id: "c", text: "Originator", correct: false, explanation: "It creates and restores snapshots." },
  ],
});
const publishFixture = (service, id) => new StudyService(service.store.root).call("draft.publish", { id });

const prompts = [
  "Memento 模式中哪个角色管理历史？",
  "Caretaker 和 Memento 的区别是什么？",
  "为什么 Caretaker 不读取快照内容？",
  "Originator 负责哪一步？",
  "谁创建快照？",
];

async function setup(t, { coach = true, latencyMs = 0 } = {}) {
  const root = await mkdtemp(join(tmpdir(), "study-coach-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const log = [];
  const light = createFakeModel({ latencyMs, log });
  const service = new StudyService(root, { complete: light, completeLight: light, coach, ...switchOptions(SWITCH_MODE, { complete: light, paths: ['coach'] }) });
  await service.call("source.add", source);
  await service.call("draft.save", { deck: { id: "d", title: "Patterns", cards: prompts.map((p, i) => quiz(i + 1, p)) } });
  await publishFixture(service, "d");
  return { root, service, log, light };
}
const tasks = (log, word) => log.filter((x) => x.prompt.includes(word)).length;
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));

test("forget discards an older debrief summary even after restoring the same goal", async (t) => {
  const { service, light } = await setup(t);
  await service.call("coach.goal", { goal: "work" });
  let run = await service.call("review.start", { deckId: "d", mode: "quiz" });
  while (!run.complete) {
    run = await service.call("review.answer", { runId: run.id, cardId: run.card.id, selected: [run.card.options.find((o) => o.text === "Caretaker").id] });
    run = await service.call("review.move", { runId: run.id, direction: 1 });
  }
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  service.light = async (...args) => { started.resolve(); await release.promise; return light(...args); };
  const pending = service.call("coach.debrief", { runId: run.id });
  await started.promise;
  try {
    await service.call("coach.forget");
    await service.call("coach.goal", { goal: "work" });
    await service.store.update((s) => { s.learner.summary = "New learner profile"; });
  } finally { release.resolve(); }
  const result = await pending;
  assert.equal(result.version, 2, "the round's debrief remains available");
  assert.equal((await service.call("coach.profile")).summary, "New learner profile", "old completion neither restores forgotten memory nor clears new memory");
});

for (const change of ["forget", "revoke", "revoke-and-reenable"]) {
  test(`preparation discards old results after ${change}, and a new service can still prepare`, async (t) => {
    const { service, light, root } = await setup(t);
    await service.call("coach.consent", { prep: true });
    const started = Promise.withResolvers(), release = Promise.withResolvers();
    service.light = async (...args) => { started.resolve(); await release.promise; return light(...args); };
    service.queuePrep({ deckId: "d", cardId: "q1", reason: "wrong" });
    const pending = service.call("coach.prepare");
    await started.promise;
    try {
      if (change === "forget") {
        await service.call("coach.forget");
        await service.call("coach.consent", { prep: true });
      } else {
        await service.call("coach.consent", { prep: false });
        if (change === "revoke-and-reenable") await service.call("coach.consent", { prep: true });
      }
      await service.call("coach.goal", { goal: "interview" });
    } finally { release.resolve(); }
    await pending;
    assert.equal((await service.call("coach.profile")).ready, 0, "a stale response cannot repopulate the ready pool");
    assert.equal((await service.call("coach.profile")).goal, "interview", "new learner state survives discarding old work");
    const reopened = new StudyService(root, { complete: light, completeLight: light, coach: true, ...switchOptions(SWITCH_MODE, { complete: light, paths: ['coach'] }) });
    await reopened.call("coach.consent", { prep: true });
    reopened.queuePrep({ deckId: "d", cardId: "q1", reason: "wrong" });
    assert.equal((await reopened.call("coach.prepare")).ready, 1, "current authorized work still succeeds after reopening");
  });
}

test("concurrent confused replies share one explanation without consuming both followup slots", async (t) => {
  const { service, log } = await setup(t, { latencyMs: 20 });
  const run = await service.call("review.start", { deckId: "d", mode: "quiz" });
  await service.call("review.answer", { runId: run.id, cardId: run.card.id, selected: ["b"] });
  const nudge = await service.call("coach.nudge", { runId: run.id, index: run.index });
  const note = nudge.thread.find((item) => item.type === "nudge");
  const args = { noteId: note.id, reply: "confused" };
  const results = await Promise.all([service.call("coach.reply", args), service.call("coach.reply", args)]);
  assert.equal(tasks(log, "仍然不懂"), 1);
  assert.deepEqual(results[0], results[1]);
  const state = await service.store.read();
  assert.equal(state.coach.find((item) => item.id === note.id).followups.length, 1);
  assert.equal(state.learner.signals.confused, 1);
  await service.call("coach.reply", args);
  assert.equal(tasks(log, "仍然不懂"), 2, "a later intentional followup still asks for a new angle");
});

test("self-assessment is confidence metadata, never a fabricated learner answer", async () => {
  for (const kind of ["flashcard", "open", "quiz"]) {
    const card = { ...quiz(1, "列出三类迁移约束"), kind };
    const answer = learnerAnswer(card, { grade: 2, selected: [] }, { selfGraded: true });
    assert.equal(answer.kind, "self-assessment");
    assert.equal(answer.grade, 2);
    let sent;
    await writeNudge(async (_system, prompt) => {
      sent = JSON.parse(prompt);
      return JSON.stringify({ point: "理解迁移约束", explain: "数据驻留会约束数据存储的地域。" });
    }, { card, answer });
    assert.equal(sent.learnerAnswer, undefined);
    assert.deepEqual(sent.selfAssessment, { grade: 2, maxGrade: 5 });
    assert.match(sent.task, /没有提交.*答案/);
    assert.match(sent.task, /不要.*自评.*作答/);
    assert.equal(sent.referenceAnswer, card.answer);
  }
});

test("flashcard self-ratings generate knowledge help and replace legacy answer-based nudges once", async (t) => {
  const { service, log } = await setup(t);
  let run = await service.call("review.start", { deckId: "d", mode: "flashcard" });
  await service.call("review.reveal", { runId: run.id, cardId: run.card.id });
  run = await service.call("review.answer", { runId: run.id, cardId: run.card.id, grade: 2 });
  const first = (await service.call("coach.nudge", { runId: run.id })).thread[0];
  assert.equal(first.answerKind, "self-assessment");
  assert.equal(first.selfGrade, 2);
  assert.equal(first.expected, undefined, "a confidence rating is not compared with the reference answer");
  const sent = JSON.parse(log.find((x) => x.prompt.includes("掌握程度自评")).prompt);
  assert.equal(sent.learnerAnswer, undefined);
  assert.equal(sent.selfAssessment.grade, 2);
  await service.store.update((s) => {
    const old = s.coach.find((n) => n.id === first.id);
    delete old.answerKind;
    delete old.selfGrade;
    old.explain = "你写自评2分是答非所问";
    old.expected = "Caretaker";
  });
  assert.equal((await service.call("review.get", { runId: run.id })).coach.length, 0, "bad cached coaching is hidden before regeneration");
  const [a, b] = await Promise.all([
    service.call("coach.nudge", { runId: run.id }), service.call("coach.nudge", { runId: run.id }),
  ]);
  assert.equal(a.thread.length, 1);
  assert.equal(a.thread[0].answerKind, "self-assessment");
  assert.notEqual(a.thread[0].id, first.id);
  assert.deepEqual(a.thread, b.thread);
  await service.call("coach.nudge", { runId: run.id });
  assert.equal(tasks(log, "掌握程度自评"), 2, "one original nudge and one shared cache repair");
});

test("cognitive level is decided by wording without a model", () => {
  assert.equal(cognitiveLevel({ prompt: "Memento 是什么？" }), "recall");
  assert.equal(cognitiveLevel({ prompt: "Caretaker 和 Memento 的区别？" }), "concept");
  assert.equal(cognitiveLevel({ prompt: "Caretaker 和 Memento 的区别是什么？" }), "concept", "contrast beats 是什么");
  assert.equal(cognitiveLevel({ prompt: "某团队在设计撤销功能时应该怎么划分职责？" }), "apply");
  assert.equal(cognitiveLevel({ prompt: "Given a payment service, which would you choose?" }), "apply");
  assert.equal(cognitiveLevel({ prompt: "区别？" }, "apply"), "apply", "a stored level overrides the heuristic");
});

test("evidence windows are exact source slices around cited quotes within budget", () => {
  const long = { id: "L", title: "Long", text: "x".repeat(5000) + source.text + "y".repeat(5000) };
  const windows = evidenceWindows([long], [quiz(1, "p")].map((c) => ({ ...c, citations: [{ sourceId: "L", quote: c.citations[0].quote }] })), { radius: 100 });
  assert.equal(windows.length, 1);
  assert.ok(long.text.includes(windows[0].text));
  assert.ok(windows[0].text.includes(source.text.slice(0, 60)));
  assert.ok(windows[0].text.length < 500);
});

test("a wrong answer stays silent until help is requested; repeat requests share one nudge", async (t) => {
  const { service, log } = await setup(t, { latencyMs: 20 });
  let run = await service.call("review.start", { deckId: "d", mode: "quiz" });
  const wrongId = run.card.options.find((o) => o.text !== "Caretaker").id;
  run = await service.call("review.answer", { runId: run.id, cardId: run.card.id, selected: [wrongId] });
  assert.equal(log.length, 0, "answering alone must not call the model");
  const [a, b] = await Promise.all([service.call("coach.nudge", { runId: run.id }), service.call("coach.nudge", { runId: run.id })]);
  assert.equal(tasks(log, "刚答错"), 1, "two help requests share one model call");
  assert.equal(a.thread.length, 1);
  assert.deepEqual(a.thread, b.thread);
  const note = a.thread[0];
  assert.ok(note.point && note.explain);
  assert.equal(note.check.answer, undefined, "the check key stays hidden until tapped");
  const view = await service.call("review.get", { runId: run.id });
  assert.equal(view.coach[0].id, note.id, "the review projection carries the thread");
  assert.equal(view.level, cognitiveLevel(run.card));

  const checked = await service.call("coach.reply", { noteId: note.id, reply: "check", choice: 1 });
  assert.deepEqual(checked.thread[0].checked, { choice: 1, correct: true });
  assert.equal(checked.thread[0].check.answer, 1);
  const confused = await service.call("coach.reply", { noteId: note.id, reply: "confused" });
  assert.equal(confused.thread[0].followups.length, 1);
  await service.call("coach.reply", { noteId: note.id, reply: "confused" });
  await service.call("coach.reply", { noteId: note.id, reply: "confused" });
  assert.equal(tasks(log, "仍然不懂"), 2, "at most two extra explanations per point");

  run = await service.call("review.move", { runId: run.id, direction: 1 });
  const before = log.length;
  await service.call("review.answer", { runId: run.id, cardId: run.card.id, selected: [run.card.options.find((o) => o.text === "Caretaker").id] });
  await settle();
  assert.equal(log.length, before, "a correct answer makes no model call");
  const learner = (await service.call("export")).learner;
  assert.equal(learner.signals.got, 1);
  assert.equal(learner.signals.confused, 3);
});

test("without the coach flag answering never calls the model", async (t) => {
  const { service, log } = await setup(t, { coach: false });
  const run = await service.call("review.start", { deckId: "d", mode: "quiz" });
  await service.call("review.answer", { runId: run.id, cardId: run.card.id, selected: [run.card.options.find((o) => o.text !== "Caretaker").id] });
  await settle();
  assert.equal(log.length, 0);
});

test("thumbs-down tags rewrite the card in the background without wiping the answered question", async (t) => {
  const { service, log } = await setup(t);
  let run = await service.call("review.start", { deckId: "d", mode: "quiz" });
  run = await service.call("review.answer", { runId: run.id, cardId: run.card.id, selected: [run.card.options[0].id] });
  const ref = { deckId: "d", cardId: run.card.id };
  const result = await service.call("coach.feedback", { ...ref, vote: "down", tags: ["bad-options", "nonsense"] });
  assert.deepEqual(result.tags, ["bad-options"]);
  assert.deepEqual(result.scheduled, ["rewrite"]);
  const again = await service.call("coach.feedback", { ...ref, vote: "down", tags: ["bad-options"] });
  assert.deepEqual(again.scheduled, [], "repeating a tag does not rewrite twice");
  await service.call("coach.prepare"); // drains the background coach queue
  const state = await service.call("export");
  const card = state.decks[0].cards.find((c) => c.id === ref.cardId);
  assert.match(card.options[0].explanation, /已按反馈/);
  assert.equal(state.feedback.length, 1);
  assert.equal(tasks(log, "反馈标签"), 1);
  const view = await service.call("review.get", { runId: run.id });
  assert.ok(view.feedback, "the answered question keeps its feedback after the rewrite");
  assert.ok(view.solution.options.some((o) => /已按反馈/.test(o.explanation)),
    "same answer key: the improved explanations show in place on the answered question");
  assert.equal(view.vote.vote, "down");
  const update = view.coach.find((n) => n.type === "update");
  assert.ok(update?.revertable);
  await service.call("coach.revert", ref);
  const reverted = (await service.call("export")).decks[0].cards.find((c) => c.id === ref.cardId);
  assert.doesNotMatch(reverted.options[0].explanation, /已按反馈/);
  assert.ok((await service.call("review.get", { runId: run.id })).feedback);
});

test("with consent, misses become validated variants that one tap turns into a practice run", async (t) => {
  const { service, log } = await setup(t);
  let run = await service.call("review.start", { deckId: "d", mode: "quiz" });
  run = await service.call("review.answer", { runId: run.id, cardId: run.card.id, selected: [run.card.options.find((o) => o.text !== "Caretaker").id] });
  await service.call("coach.prepare");
  assert.equal(tasks(log, "为每个 target"), 0, "no variants without consent");
  const status = await service.call("coach.consent", { prep: true });
  assert.equal(status.consent, true);
  const prepared = await service.call("coach.prepare");
  assert.equal(prepared.ready, 1);
  assert.equal(tasks(log, "为每个 target"), 1, "the recent miss is prepared in one batch");
  const practice = await service.call("coach.practice");
  assert.equal(practice.mode, "path");
  assert.equal(practice.total, 1);
  const state = await service.call("export");
  const deck = state.decks.find((d) => d.systemKind === "coach");
  assert.equal(deck.title, "为你定制");
  assert.equal(deck.cards[0].origin.cardId, run.card.id);
  assert.equal(state.learner.levels[deck.cards[0].id], "apply");
  assert.equal((await service.call("coach.status")).ready, 0);
  await assert.rejects(service.call("coach.practice"), /还没有备好/);
});

test("explicit help and variant generation do not block navigation", async (t) => {
  const { service, light } = await setup(t);
  await service.call("coach.consent", { prep: true });
  const started = [Promise.withResolvers(), Promise.withResolvers()];
  const release = Promise.withResolvers();
  let calls = 0;
  service.light = async (...args) => {
    started[calls++]?.resolve();
    await release.promise;
    return light(...args);
  };
  let run = await service.call("review.start", { deckId: "d", mode: "quiz" });
  run = await service.call("review.answer", { runId: run.id, cardId: run.card.id, selected: [run.card.options.find((o) => o.text !== "Caretaker").id] });
  service.queuePrep({ deckId: "d", cardId: run.card.id, reason: "wrong" });
  const nudge = service.call("coach.nudge", { runId: run.id });
  const prep = service.call("coach.prepare");
  await Promise.all(started.map((p) => p.promise));
  try {
    const moved = await service.call("review.move", { runId: run.id, direction: 1 });
    assert.equal(moved.index, 1);
    assert.notEqual(moved.card.id, run.card.id);
  } finally {
    release.resolve();
    await Promise.all([nudge, prep]);
  }
  const current = await service.call("review.get", { runId: run.id });
  assert.equal(current.index, 1);
  assert.equal(current.coach.length, 0);
  assert.equal((await service.call("coach.status")).ready, 1);
});

test("debrief turns a concept-only session into an application offer and updates the profile once", async (t) => {
  const { service, log } = await setup(t);
  await service.call("coach.consent", { prep: true });
  await service.call("coach.goal", { goal: "work" });
  let run = await service.call("review.start", { deckId: "d", mode: "quiz" });
  while (!run.complete) {
    run = await service.call("review.answer", { runId: run.id, cardId: run.card.id, selected: [run.card.options.find((o) => o.text === "Caretaker").id] });
    run = await service.call("review.move", { runId: run.id, direction: 1 });
  }
  const [debrief, twin] = await Promise.all([service.call("coach.debrief", { runId: run.id }), service.call("coach.debrief", { runId: run.id })]);
  assert.equal(twin.at, debrief.at, "prefetch and summary requests share one debrief");
  assert.equal(debrief.insights[0].code, "concept-only");
  assert.equal(debrief.headline, "概念会了，别停在纸上谈兵");
  assert.equal(debrief.preparing, true);
  await service.call("coach.prepare");
  assert.ok((await service.call("coach.status")).ready >= 1);
  const again = await service.call("coach.debrief", { runId: run.id });
  assert.equal(again.at, debrief.at, "a finished run's debrief is cached");
  assert.equal(tasks(log, "本轮指标"), 1);
  const learner = (await service.call("export")).learner;
  assert.match(learner.summary, /工作中落地/);
});

test("a yes given on a concept-only round's result page prepares its application variants", async (t) => {
  const { service, log } = await setup(t);
  let run = await service.call("review.start", { deckId: "d", mode: "quiz" });
  while (!run.complete) {
    run = await service.call("review.answer", { runId: run.id, cardId: run.card.id, selected: [run.card.options.find((o) => o.text === "Caretaker").id] });
    run = await service.call("review.move", { runId: run.id, direction: 1 });
  }
  const debrief = await service.call("coach.debrief", { runId: run.id });
  assert.equal(debrief.status.consent, null, "the result page still has to ask");
  assert.equal(debrief.preparing, false);
  const status = await service.call("coach.consent", { prep: true, runId: run.id });
  assert.equal(status.consent, true);
  assert.equal(status.preparing, true, "nothing was missed, yet the round's application gap is queued");
  await service.call("coach.prepare");
  assert.equal(tasks(log, "为每个 target"), 1);
  assert.ok((await service.call("coach.status")).ready >= 1);
});

test("debrief rules need no model", () => {
  const metrics = { answered: 6, met: 6, metRate: 100, gradedAnswered: 6, gradedCorrect: 6,
    accuracy: 100, selfAnswered: 0, selfMet: 0, selfRate: null, lowShare: 100,
    levels: { recall: { n: 2, met: 2 }, concept: { n: 4, met: 4 },
      apply: { n: 0, met: 0, gradedN: 0, gradedCorrect: 0, selfN: 0, selfMet: 0 } },
    weakTopics: [], tags: {} };
  const rules = debriefRules(metrics, { consent: true, modelReady: true });
  assert.equal(rules.insights[0].code, "concept-only");
  assert.equal(rules.wantsPrep, true);
  assert.equal(debriefRules(metrics, { ready: 3 }).next, "practice_prepared");
  assert.equal(runMetrics({ feedback: [], learner: null }, { entries: [] }).answered, 0);
});

test("coach debrief separates objective correctness from self-rated recall", () => {
  const graded = quiz(1, "Who manages snapshot history?");
  const self = { ...quiz(2, "Recall the history manager"), kind: "flashcard" };
  delete self.options;
  const state = { learner: null, feedback: [] };
  const run = { mode: "path", entries: [
    { card: graded, feedback: { grade: 4, correct: true } },
    { card: self, feedback: { grade: 1, correct: false } },
  ] };
  const metrics = runMetrics(state, run);
  assert.deepEqual({ accuracy: metrics.accuracy, gradedAnswered: metrics.gradedAnswered,
    selfRate: metrics.selfRate, selfAnswered: metrics.selfAnswered, metRate: metrics.metRate },
  { accuracy: 100, gradedAnswered: 1, selfRate: 0, selfAnswered: 1, metRate: 50 });
  const rules = debriefRules(metrics);
  assert.ok(rules.insights.some((item) => item.code === "self-low"));
  assert.ok(!rules.why.includes("正确率 50%"));
  const selfOnly = runMetrics(state, { mode: "flashcard", entries: [{ card: graded,
    feedback: { grade: 1, correct: false } }] });
  assert.equal(selfOnly.accuracy, null);
  assert.equal(selfOnly.selfRate, 0);
  assert.ok(!debriefRules(selfOnly).why.includes("正确率"));
  const mixed = runMetrics(state, { mode: "path", entries: [
    ...[1, 2, 3].map((n) => ({ card: quiz(n, `Who manages history ${n}?`), feedback: { grade: 4 } })),
    { card: self, feedback: { grade: 1 } },
  ] });
  const mixedRules = debriefRules(mixed, { consent: true, modelReady: true });
  assert.equal(mixed.metRate, 75);
  assert.equal(mixedRules.insights[0].code, "concept-only");
  assert.match(mixedRules.insights[0].text, /概念还没稳/);
  assert.equal(mixedRules.wantsPrep, false, "a low self-rating should not be hidden by three correct choice answers");
});

test("the debrief never prints a rate that does not exist: no 正确率 null% from the fake model, and a model line with a placeholder is dropped", async () => {
  const metrics = (extra) => ({ answered: 4, lowShare: 100, accuracy: null, gradedAnswered: 0, selfAnswered: 4, ...extra });
  const input = (m) => ({ task: "根据本轮指标和规则洞察，给学习者一句具体、真诚的建议", metrics: m, defaultNext: "continue_path", learner: {} });
  const fake = createFakeModel();
  const nothingGraded = JSON.parse(await fake("sys", JSON.stringify(input(metrics()))));
  assert.doesNotMatch(nothingGraded.why, /null|NaN|undefined|正确率/, "no rate: the clause is left out");
  assert.match(nothingGraded.why, /本轮 4 题里 100% 是概念题。/);
  const graded = JSON.parse(await fake("sys", JSON.stringify(input(metrics({ accuracy: 50, gradedAnswered: 2 })))));
  assert.match(graded.why, /，正确率 50%。/, "a real rate is still said");
  const written = await writeDebrief(async () => JSON.stringify({ headline: "正确率 NaN%", why: "本轮 4 题，正确率 null%。", next: "continue_path", summary: "x" }),
    { metrics: metrics(), rules: { insights: [], next: "continue_path" }, learner: {} });
  assert.equal(written.why, "", "the line with null% is dropped (the rules' own line is used then)");
  assert.equal(written.headline, "");
  const fine = await writeDebrief(async () => JSON.stringify({ headline: "接着练", why: "nullable 的写法也算数，正确率 80%。", next: "continue_path", summary: "x" }),
    { metrics: metrics(), rules: { insights: [], next: "continue_path" }, learner: {} });
  assert.equal(fine.why, "nullable 的写法也算数，正确率 80%。", "only a placeholder used as a number is dropped");
  const words = await writeDebrief(async () => JSON.stringify({ headline: "NULL 的三值逻辑", why: "NaN 处理要留意 undefined 的情形。", next: "continue_path", summary: "x" }),
    { metrics: metrics(), rules: { insights: [], next: "continue_path" }, learner: {} });
  assert.equal(words.headline, "NULL 的三值逻辑", "a topic that is called NULL is not a placeholder");
  assert.equal(words.why, "NaN 处理要留意 undefined 的情形。", "neither are NaN or undefined as words");
  const spaced = await writeDebrief(async () => JSON.stringify({ headline: "接着练", why: "正确率 undefined %。", next: "continue_path", summary: "x" }),
    { metrics: metrics(), rules: { insights: [], next: "continue_path" }, learner: {} });
  assert.equal(spaced.why, "", "a placeholder before a percent sign is dropped even with a space between");
});

test("the model is not handed a rate that does not exist: nothing graded leaves accuracy (and selfRate, metRate) out of the prompt; real rates stay", async () => {
  let seen = null;
  const spy = async (system, input) => { seen = JSON.parse(input).metrics; return JSON.stringify({ headline: "a", why: "b", next: "continue_path", summary: "x" }); };
  const rules = { insights: [], next: "continue_path" };
  await writeDebrief(spy, { metrics: { answered: 4, accuracy: null, gradedAnswered: 0, selfAnswered: 4, selfRate: 50, metRate: 50, lowShare: 100 }, rules, learner: {} });
  assert.equal("accuracy" in seen, false, "no graded answers: no accuracy at all");
  assert.equal(seen.selfRate, 50);
  assert.equal(seen.gradedAnswered, 0, "the counts stay");
  await writeDebrief(spy, { metrics: { answered: 4, accuracy: 75, gradedAnswered: 4, selfAnswered: 0, selfRate: null, metRate: 75, lowShare: 0 }, rules, learner: {} });
  assert.equal(seen.accuracy, 75);
  assert.equal("selfRate" in seen, false, "no self-graded answers: no selfRate");
});

test("a conflicting model suggestion cannot send a weak session to rest", async (t) => {
  const { service } = await setup(t, { coach: false });
  let run = await service.call("review.start", { deckId: "d", mode: "quiz" });
  for (let index = 0; index < 3; index++) {
    const option = run.card.options.find((item) => item.text === (index ? "Caretaker" : "Memento"));
    run = await service.call("review.answer", { runId: run.id, cardId: run.card.id, selected: [option.id] });
    if (index < 2) run = await service.call("review.move", { runId: run.id, direction: 1 });
  }
  service.coach = true;
  service.light = async () => JSON.stringify({ headline: "今天休息吧", why: "不必再练", next: "rest", summary: "不用复习" });
  const debrief = await service.call("coach.debrief", { runId: run.id });
  assert.equal(debrief.next, "review_weak");
  assert.match(debrief.headline, /先把/);
  assert.notEqual(debrief.why, "不必再练");
  assert.notEqual((await service.call("export")).learner.summary, "不用复习");
});

test("reviewing weak results starts only low-scored cards from that round", async (t) => {
  const { service } = await setup(t, { coach: false });
  let run = await service.call("review.start", { deckId: "d", mode: "quiz" });
  const wrongId = run.card.id;
  await service.call("review.answer", { runId: run.id, cardId: wrongId,
    selected: [run.card.options.find((item) => item.text === "Memento").id] });
  run = await service.call("review.move", { runId: run.id, direction: 1 });
  await service.call("review.answer", { runId: run.id, cardId: run.card.id,
    selected: [run.card.options.find((item) => item.text === "Caretaker").id] });
  const weak = await service.call("review.weak.start", { runId: run.id });
  assert.equal(weak.total, 1);
  assert.equal(weak.card.id, wrongId);
  assert.deepEqual(weak.scope, [{ deckId: "d", cardId: wrongId }]);
  const self = await service.call("review.start", { deckId: "d", mode: "flashcard", fresh: true });
  await service.call("review.reveal", { runId: self.id, cardId: self.card.id });
  await service.call("review.answer", { runId: self.id, cardId: self.card.id, grade: 1 });
  const selfWeak = await service.call("review.weak.start", { runId: self.id });
  assert.deepEqual(selfWeak.scope, [{ deckId: "d", cardId: self.card.id }]);
});

test("snapshot polling returns unchanged when nothing visible moved", async (t) => {
  const { service } = await setup(t, { coach: false });
  // The fingerprint names the minute (lib/snapshot-time.js), so the clock holds still: a slow run that crossed a minute would see a new one.
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const first = await service.call("snapshot");
  assert.ok(first.fingerprint);
  assert.deepEqual(await service.call("snapshot", { since: first.fingerprint }), { unchanged: true, fingerprint: first.fingerprint });
  const read = service.store.read;
  service.store.read = () => assert.fail("an unchanged poll must not read the library");
  assert.equal((await service.call("snapshot", { since: first.fingerprint })).unchanged, true);
  service.store.read = read;
  await service.call("coach.goal", { goal: "exam" });
  const next = await service.call("snapshot", { since: first.fingerprint });
  assert.equal(next.unchanged, undefined);
  assert.equal(next.coach.goal, "exam");
});

test("the learner can inspect and clear what the coach remembers", async (t) => {
  const { service } = await setup(t, { coach: false });
  await service.call("coach.consent", { prep: true });
  await service.call("coach.goal", { goal: "interview" });
  assert.deepEqual((({ consent, goal }) => ({ consent, goal }))(await service.call("coach.profile")), { consent: true, goal: "interview" });
  await assert.rejects(service.call("coach.goal", { goal: "hack" }), /Unknown goal/);
  const cleared = await service.call("coach.forget");
  assert.equal(cleared.goal, "");
  assert.equal(cleared.consent, null);
  const state = await service.call("export");
  assert.equal(state.learner.summary, "");
  assert.ok(state.decks[0].cards.length, "practice data is untouched");
});

test("a rewrite that changes the answer key keeps the answered snapshot until the next attempt", async (t) => {
  const { root } = await setup(t, { coach: false });
  const flip = async (system, prompt) => JSON.parse(prompt).task.includes("反馈标签")
    ? JSON.stringify({ patch: { options: [{ id: "a", correct: false }, { id: "b", correct: true }], answer: "Memento" }, summary: "更正答案" })
    : "{}";
  const service = new StudyService(root, { complete: flip, completeLight: flip, coach: true, ...switchOptions(SWITCH_MODE, { complete: flip, paths: ['coach'] }) });
  let run = await service.call("review.start", { deckId: "d", mode: "quiz" });
  run = await service.call("review.answer", { runId: run.id, cardId: run.card.id, selected: [run.card.options[0].id] });
  await service.call("coach.feedback", { deckId: "d", cardId: run.card.id, vote: "down", tags: ["wrong-answer"] });
  await service.call("coach.prepare");
  const live = (await service.call("export")).decks[0].cards.find((c) => c.id === run.card.id);
  assert.equal(live.options.find((o) => o.correct).id, "b", "the library card has the corrected key");
  const view = await service.call("review.get", { runId: run.id });
  assert.equal(view.solution.options.find((o) => o.correct).id, "a", "the answered entry still grades against what was answered");
  assert.ok(view.feedback);
});

test("a background rewrite leaves the current unanswered question stable", async (t) => {
  const { root } = await setup(t, { coach: false });
  const flip = async (system, prompt) => JSON.parse(prompt).task.includes("反馈标签")
    ? JSON.stringify({ patch: { options: [{ id: "a", correct: false }, { id: "b", correct: true }], answer: "Memento" }, summary: "更正答案" })
    : "{}";
  const service = new StudyService(root, { complete: flip, completeLight: flip, coach: true, ...switchOptions(SWITCH_MODE, { complete: flip, paths: ['coach'] }) });
  const run = await service.call("review.start", { deckId: "d", mode: "quiz" });
  const oldPrompt = run.card.prompt;
  const oldAnswer = (await service.call("export")).decks[0].cards
    .find((card) => card.id === run.card.id).options.find((option) => option.correct).id;
  await service.call("coach.feedback", { deckId: "d", cardId: run.card.id, vote: "down", tags: ["wrong-answer"] });
  await service.call("coach.prepare");
  const stillOpen = await service.call("review.get", { runId: run.id });
  assert.equal(stillOpen.card.prompt, oldPrompt);
  const rewritten = await service.call("export");
  const snapshot = rewritten.runs.find((item) => item.id === run.id).entries[run.index].card;
  assert.equal(snapshot.options.find((option) => option.correct).id, oldAnswer);
  const liveBefore = rewritten.decks[0].cards.find((card) => card.id === run.card.id);
  assert.notEqual(liveBefore.options.find((option) => option.correct).id, oldAnswer);
  const answered = await service.call("review.answer", {
    runId: run.id, cardId: run.card.id, selected: [oldAnswer], queueVersion: stillOpen.queueVersion,
  });
  assert.equal(answered.feedback.correct, true, "the visible version is graded");
  assert.equal(answered.feedback.updatedAfterOpening, true);
  const state = await service.call("export");
  assert.deepEqual(state.decks[0].cards.find((card) => card.id === run.card.id).review, liveBefore.review,
    "an answer to the old version does not advance the rewritten card");
  assert.equal(state.attempts.at(-1).updatedAfterOpening, true);
  assert.equal(answered.navigation.find((item) => item.cardId === run.card.id).level, "new",
    "answering an old snapshot does not establish mastery of the corrected question");
  const next = await service.call("review.start", { mode: "new", scope: [{ deckId: "d", cardId: run.card.id }], fresh: true });
  assert.equal(next.card.id, run.card.id, "the corrected question remains available as a new question");
});

test("a 太难 scaffold becomes a prerequisite of its original and variants show where they came from", async (t) => {
  const { service } = await setup(t);
  await service.call("coach.consent", { prep: true });
  const run = await service.call("review.start", { deckId: "d", mode: "quiz" });
  const origin = run.card.id;
  await service.call("coach.feedback", { deckId: "d", cardId: origin, vote: "down", tags: ["too-hard"] });
  await service.call("coach.prepare");
  const practice = await service.call("coach.practice");
  assert.equal(practice.origin.reason, "too-hard");
  assert.equal(practice.origin.cardId, origin);
  const state = await service.call("export");
  const scaffold = state.decks.find((d) => d.systemKind === "coach").cards[0];
  assert.equal(scaffold.kind, "flashcard");
  assert.deepEqual(state.decks[0].cards.find((c) => c.id === origin).requires, [{ deckId: practice.deckId, cardId: scaffold.id }]);
});

test("an answered entry frozen by an older coach fix heals to the new wording when the key is unchanged", async (t) => {
  const { service } = await setup(t, { coach: false });
  let run = await service.call("review.start", { deckId: "d", mode: "quiz" });
  run = await service.call("review.answer", { runId: run.id, cardId: run.card.id, selected: [run.card.options[0].id] });
  // Simulate the old behaviour: library card reworded, open entry pinned to its snapshot.
  const { Store } = await import("../lib/store.js");
  await new Store(service.store.root).update((s) => {
    const card = s.decks[0].cards.find((c) => c.id === run.card.id);
    card.prompt = `${card.prompt}（按反馈补足了条件）`;
    s.runs.find((r) => r.id === run.id).entries[run.index].keepSnapshot = true;
  });
  const view = await service.call("review.get", { runId: run.id });
  assert.match(view.card.prompt, /补足了条件/);
  assert.ok(view.feedback, "the learner's result stays");
  assert.equal(view.contentUpdated, false);
});

test("source.search finds terms across every source in one call and returns only snippets", async (t) => {
  const { service } = await setup(t, { coach: false });
  const filler = "Architecture views describe a system from the viewpoint of its stakeholders. ".repeat(40);
  await service.call("source.add", { id: "scrum", title: "Agile notes", text: `${filler}The Scrum Master facilitates the team, while the Product Owner owns the backlog. ${filler}` });
  await service.call("source.add", { id: "ops", title: "Ops", text: `${filler}The system owner funds and accepts the system.` });
  const found = await service.call("source.search", { query: "Scrum Master | Product Owner | system owner" });
  assert.deepEqual(found.terms, ["scrum master", "product owner", "system owner"]);
  assert.equal(found.searchedSources, 3);
  assert.deepEqual(found.results.map((r) => r.sourceId), ["scrum", "ops"], "sources matching more terms rank first");
  const snippet = found.results[0].snippets[0];
  assert.ok(snippet.text.length < 400, "a snippet, not the document");
  assert.ok(snippet.text.includes("Scrum Master"));
  const page = await service.call("source.get", { id: "scrum", offset: snippet.offset, limit: 300 });
  assert.ok(page.text.startsWith(snippet.text.slice(0, 50)), "offsets point back into source.get");
  assert.equal((await service.call("source.search", { query: "Kubernetes" })).matchedSources, 0);
  assert.deepEqual((await service.call("source.search", { query: "agile  scrum" })).terms, ["agile", "scrum"]);
  await assert.rejects(service.call("source.search", { query: " " }), /at least one term/);
  const list = await service.call("source.list", { query: "ops" });
  assert.deepEqual(list.sources.map((x) => x.id), ["ops"]);
  assert.equal(list.sources[0].text, undefined);
  const cards = await service.call("card.search", { query: "Caretaker 区别" });
  assert.ok(cards.results.length >= 1);
  assert.ok(cards.results.every((c) => c.cardId && c.deckId && c.prompt.length <= 160));
});

test("a stem rewrite on a cloze card waits until the learner leaves the current question", async (t) => {
  const { root } = await setup(t, { coach: false });
  const quote = "The Caretaker manages snapshot history without inspecting snapshot contents.";
  const rewrite = async (system, prompt) => {
    const data = JSON.parse(prompt);
    if (!data.task.includes("反馈标签")) return "{}";
    assert.equal(data.card.cloze.text, "谁管理快照历史？{{who}}", "the model sees the displayed cloze text");
    return JSON.stringify({ patch: { prompt: "在 Memento 模式里，不读取快照内容却负责管理历史的角色是{{who}}。" }, summary: "补足条件" });
  };
  const service = new StudyService(root, { complete: rewrite, completeLight: rewrite, coach: true, ...switchOptions(SWITCH_MODE, { complete: rewrite, paths: ['coach'] }) });
  await service.call("draft.save", { deck: { id: "c", title: "Cloze", cards: [{
    id: "z1", kind: "cloze", topic: "Memento", objective: "cloze objective", prompt: "谁管理快照历史？{{who}}", answer: "Caretaker",
    hint: "不是快照本身", explanation: "Caretaker 管理历史。", misconception: "以为是 Memento。", citations: [{ sourceId: "src", quote }],
    cloze: { text: "谁管理快照历史？{{who}}", answers: [{ id: "who", value: "Caretaker" }] },
  }] } });
  await publishFixture(service, "c");
  const run = await service.call("review.start", { deckId: "c", mode: "quiz" });
  await service.call("coach.feedback", { deckId: "c", cardId: "z1", vote: "down", tags: ["stem-vague"] });
  await service.call("coach.prepare");
  const view = await service.call("review.get", { runId: run.id });
  assert.equal(view.card.cloze.text, "谁管理快照历史？{{who}}", "the current visible question stays stable");
  assert.equal(view.card.cloze.blanks.length, 1);
  assert.equal(view.contentUpdated, false, "an unanswered question is not told to answer again");
  assert.match((await service.call("export")).decks.find((d) => d.id === "c").cards[0].cloze.text,
    /不读取快照内容/, "the library receives the revised wording");
  // Agents can also patch the displayed text directly.
  await service.call("card.update", { deckId: "c", cardId: "z1", patch: { cloze: { text: "管理历史而不读取快照的是{{who}}。" } }, reason: "wording" });
  assert.equal((await service.call("export")).decks.find((d) => d.id === "c").cards[0].cloze.answers[0].value, "Caretaker", "answers stay when only the text is patched");
});

test("a nudge is written about the learner's actual wrong answer, for cloze and choice cards alike", async (t) => {
  const { service, log } = await setup(t);
  const quote = "The Caretaker manages snapshot history without inspecting snapshot contents.";
  await service.call("draft.save", { deck: { id: "z", title: "Cloze", cards: [{
    id: "z1", kind: "cloze", topic: "Styles", objective: "cloze objective", prompt: "请求方和服务方组成的结构风格称为{{style}}。", answer: "Client–Server",
    hint: "两个角色", explanation: "Client–Server 是结构风格。", misconception: "与 Peer-to-Peer 混淆。", citations: [{ sourceId: "src", quote }],
    cloze: { text: "请求方和服务方组成的结构风格称为{{style}}。", answers: [{ id: "style", value: "Client–Server" }] },
  }] } });
  await publishFixture(service, "z");
  let run = await service.call("review.start", { deckId: "z", mode: "quiz" });
  run = await service.call("review.answer", { runId: run.id, cardId: "z1", answers: { style: "Point-to-Point" } });
  const { thread } = await service.call("coach.nudge", { runId: run.id });
  const sent = JSON.parse(log.find((x) => x.prompt.includes("刚答错")).prompt);
  assert.equal(sent.learnerAnswer, "Point-to-Point", "the model sees what was typed, not an empty selection");
  assert.equal(sent.correctAnswer, "Client–Server");
  assert.equal(thread[0].yourAnswer, "Point-to-Point");
  assert.equal(thread[0].expected, "Client–Server");

  let quiz = await service.call("review.start", { deckId: "d", mode: "quiz", fresh: true });
  const wrong = quiz.card.options.find((o) => o.text !== "Caretaker");
  quiz = await service.call("review.answer", { runId: quiz.id, cardId: quiz.card.id, selected: [wrong.id] });
  const choice = (await service.call("coach.nudge", { runId: quiz.id })).thread.at(-1);
  assert.equal(choice.yourAnswer, wrong.text);
  assert.equal(choice.expected, "Caretaker");
});

async function flakySetup(t, wrap) {
  const root = await mkdtemp(join(tmpdir(), "study-coach-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const log = [];
  const base = createFakeModel({ log });
  const light = wrap(base);
  const service = new StudyService(root, { complete: light, completeLight: light, coach: true, ...switchOptions(SWITCH_MODE, { complete: light, paths: ['coach'] }) });
  await service.call("source.add", source);
  await service.call("draft.save", { deck: { id: "d", title: "Patterns", cards: prompts.map((p, i) => quiz(i + 1, p)) } });
  await publishFixture(service, "d");
  return { service, log };
}
const isRewrite = (prompt) => prompt.includes("反馈标签");

test("a coach rewrite is not re-asked if its question is slain during the model call", async (t) => {
  let calls = 0;
  const { service } = await flakySetup(t, (base) => async (system, prompt, options) => {
    if (!isRewrite(prompt)) return base(system, prompt, options);
    if (++calls === 1) await service.call("card.slay", { deckId: "d", cardId: "q2" });
    return JSON.stringify({ patch: { hint: "Think about what manages the history." }, summary: "Refined the hint" });
  });
  await service.call("coach.feedback", { deckId: "d", cardId: "q2", vote: "down", tags: ["stem-vague"] });
  const status = await service.call("coach.prepare");
  assert.equal(calls, 1);
  const task = status.tasks.findLast((entry) => entry.kind === "rewrite");
  assert.equal(task.status, "failed");
  assert.match(task.message, /恢复/);
});

test("a delayed rewrite cannot follow a card after its deck is merged", async (t) => {
  const held = Promise.withResolvers();
  const newHint = "Use the distinction between storage and restoration.";
  let calls = 0;
  const { service } = await flakySetup(t, base => async (system, prompt, options) => {
    if (!isRewrite(prompt)) return base(system, prompt, options);
    const first = ++calls === 1;
    if (first) await held.promise;
    const hint = first ? "The answer from the old deck." : newHint;
    return JSON.stringify({ patch: { hint }, summary: hint });
  });
  const ref = (deckId) => ({ deckId, cardId: "q1" });
  const feedback = (deckId, tag) => service.call("coach.feedback", { ...ref(deckId), vote: "down", tags: [tag] });
  try {
    await service.call("draft.save", { deck: { id: "d2", title: "Patterns 2", cards: [quiz(6, "Destination starter question")] } });
    await publishFixture(service, "d2");
    await feedback("d", "stem-vague");
    await until(() => calls === 1, "the rewrite on the original deck");
    await service.call("deck.merge", { sourceIds: ["d"], targetId: "d2" });
    await feedback("d2", "bad-options");
    await until(async () => (await service.call("card.get", ref("d2"))).card.hint === newHint, "the rewrite in the merged deck");
  } finally {
    held.resolve();
    await service.coachIdle();
  }
  const state = await service.store.read();
  assert.equal(calls, 2, "a stale result does not send another request");
  assert.equal(state.decks[0].cards.find(card => card.id === "q1").hint, newHint);
  assert.deepEqual(state.coach.filter(note => note.type === "update").map(note => note.deckId), ["d2"]);
  assert.deepEqual(state.inbox.filter(note => note.kind === "rewrite").map(note => note.deckId), ["d2"]);
});

test("a coach rewrite keeps a learner edit made during its model call", async (t) => {
  const ref = { deckId: "d", cardId: "q1" };
  const learnerHint = "Think of the caretaker’s responsibility.";
  let calls = 0;
  const { service } = await flakySetup(t, base => async (system, prompt, options) => {
    if (!isRewrite(prompt)) return base(system, prompt, options);
    if (++calls === 1) await service.call("card.update", { ...ref, patch: { hint: learnerHint }, reason: "learner edit" });
    return JSON.stringify({ patch: { hint: "An outdated hint from the model." }, summary: "Refined the hint" });
  });
  await service.call("coach.feedback", { ...ref, vote: "down", tags: ["stem-vague"] });
  const status = await service.call("coach.prepare");
  assert.equal(calls, 1);
  assert.match(status.tasks.findLast(task => task.kind === "rewrite").message, /改写已丢弃/);
  assert.equal((await service.call("card.get", ref)).card.hint, learnerHint);
});

test("an unreadable rewrite response does not retry after the card has changed", async (t) => {
  const ref = { deckId: "d", cardId: "q1" };
  let calls = 0;
  const { service } = await flakySetup(t, base => async (system, prompt, options) => {
    if (!isRewrite(prompt)) return base(system, prompt, options);
    if (++calls === 1) await service.call("card.update", { ...ref, patch: { hint: "Use the learner’s own reminder." }, reason: "learner edit" });
    return "This is not the requested JSON.";
  });
  await service.call("coach.feedback", { ...ref, vote: "down", tags: ["stem-vague"] });
  const status = await service.call("coach.prepare");
  assert.equal(calls, 1);
  assert.match(status.tasks.findLast(task => task.kind === "rewrite").message, /改写已丢弃/);
});

test("an empty model reply during a feedback rewrite is retried instead of failing the task", async (t) => {
  let empties = 1;
  const { service } = await flakySetup(t, (base) => async (system, prompt, options) => {
    if (isRewrite(prompt) && empties-- > 0) throw new Error("Model returned no text");
    return base(system, prompt, options);
  });
  await service.call("coach.feedback", { deckId: "d", cardId: "q1", vote: "down", tags: ["bad-options"] });
  const status = await service.call("coach.prepare");
  const task = status.tasks.findLast((x) => x.kind === "rewrite");
  assert.equal(task.status, "done");
  assert.match((await service.call("export")).decks[0].cards[0].options[0].explanation, /已按反馈/);
});

test("a rewrite that keeps failing explains why in plain words and can be retried with the same tags", async (t) => {
  let broken = true;
  const { service } = await flakySetup(t, (base) => async (system, prompt, options) => {
    if (isRewrite(prompt) && broken) throw new Error("Model returned no text");
    return base(system, prompt, options);
  });
  await service.call("coach.feedback", { deckId: "d", cardId: "q2", vote: "down", tags: ["bad-options"] });
  let status = await service.call("coach.prepare");
  const failed = status.tasks.findLast((x) => x.kind === "rewrite");
  assert.equal(failed.status, "failed");
  assert.match(failed.message, /模型这次没有返回内容，已自动重试 2 次/);

  broken = false;
  await service.call("coach.rewrite.retry", { deckId: "d", cardId: "q2" });
  status = await service.call("coach.prepare");
  assert.equal(status.tasks.findLast((x) => x.kind === "rewrite").status, "done");
  const card = (await service.call("export")).decks[0].cards.find((c) => c.id === "q2");
  assert.match(card.options[0].explanation, /已按反馈/);
});

test("feedback rewrites for different cards run in parallel, capped at three", async (t) => {
  let active = 0, peak = 0;
  let release, thirdStarted;
  const gate = new Promise((resolve) => { release = resolve; });
  const threeRunning = new Promise((resolve) => { thirdStarted = resolve; });
  const { service } = await flakySetup(t, (base) => async (system, prompt, options) => {
    if (!isRewrite(prompt)) return base(system, prompt, options);
    peak = Math.max(peak, ++active);
    if (peak === 3) thirdStarted();
    await gate;
    active--;
    return base(system, prompt, options);
  });
  for (const cardId of ["q1", "q2", "q3", "q4", "q5"])
    await service.call("coach.feedback", { deckId: "d", cardId, vote: "down", tags: ["bad-options"] });
  try {
    await Promise.race([threeRunning, settle(2000).then(() => { throw new Error("Three parallel rewrites did not start"); })]);
  } finally { release(); }
  const status = await service.call("coach.prepare");
  assert.equal(peak, 3);
  const cards = (await service.call("export")).decks[0].cards;
  assert.ok(cards.every((c) => /已按反馈/.test(c.options[0].explanation)));
  assert.ok(status.tasks.filter((x) => x.kind === "rewrite").every((x) => x.status === "done"));
});


test("learner.preferences stores deduplicated free-form preferences, clears on coach.forget, and documents the explicit consent rule", async (t) => {
  assert.deepEqual(emptyLearner().preferences, []);
  const normalized = normalizeLearner({
    preferences: ["  先给直觉例子再推导  ", "", "先给直觉例子再推导", 42, "a".repeat(200), ...Array.from({ length: 20 }, (_, i) => `pref-${i}`)],
  });
  assert.equal(normalized.preferences.length, LEARNER_PREFERENCES_MAX);
  assert.equal(normalized.preferences[0], "先给直觉例子再推导");
  assert.equal(normalized.preferences[1].length, LEARNER_PREFERENCE_MAX_CHARS);

  assert.deepEqual(writesFor("coach", "coach.preferences"), ["learner"]);
  assert.equal(assistantRefusal("coach.preferences"), null);
  assert.match(libraryContracts.learning, /coach\.preferences/);
  assert.match(libraryContracts.learning, /never write silently/);
  assert.ok(libraryContracts.learning.length < 6000, `libraryContracts.learning is ${libraryContracts.learning.length} chars`);

  const { service } = await setup(t, { coach: false });
  assert.equal((await service.store.read()).version, 5);
  assert.deepEqual((await service.call("coach.profile")).preferences, []);

  const saved = await service.call("coach.preferences", {
    preferences: ["  先给直觉例子再推导 ", "结合真题与评分标准", "先给直觉例子再推导", "   "],
  });
  assert.deepEqual(saved.preferences, ["先给直觉例子再推导", "结合真题与评分标准"]);
  assert.deepEqual((await service.call("coach.profile")).preferences, ["先给直觉例子再推导", "结合真题与评分标准"]);

  const patched = await service.call("coach.preferences", {
    add: ["苏格拉底式提问引导", "先给直觉例子再推导"],
    remove: "结合真题与评分标准",
  });
  assert.deepEqual(patched.preferences, ["先给直觉例子再推导", "苏格拉底式提问引导"]);

  await assert.rejects(
    service.call("coach.preferences", { preferences: ["x".repeat(LEARNER_PREFERENCE_MAX_CHARS + 1)] }),
    new RegExp(`${LEARNER_PREFERENCE_MAX_CHARS}`),
  );
  await assert.rejects(
    service.call("coach.preferences", { preferences: Array.from({ length: LEARNER_PREFERENCES_MAX + 1 }, (_, i) => `item-${i}`) }),
    new RegExp(`${LEARNER_PREFERENCES_MAX}`),
  );

  const cleared = await service.call("coach.forget");
  assert.deepEqual(cleared.preferences, []);
  assert.deepEqual((await service.call("coach.profile")).preferences, []);
  assert.deepEqual((await service.call("export")).learner.preferences, []);

  // English UI renders translated remove chip labels with zero CJK characters and filters out already-saved zh ideas
  const uiMod = await loadUi(`
    export { CoachSection } from './ui/settings/CoachSection.jsx';
    export { AppContext } from './ui/app/app-context.js';
    export { StudyServicesContext } from './ui/study-context.jsx';
    export { setUiLanguage } from './ui/i18n.js';
  `);
  uiMod.setUiLanguage("en");
  let enHtml = "";
  let crossLangHtml = "";
  try {
    enHtml = renderToStaticMarkup(inApp(uiMod, React.createElement(uiMod.CoachSection, {
      profile: { consent: false, goal: "exam", preferences: ["Socratic guiding questions"], summary: "", signals: {}, ready: 0 },
      setProfile: () => {},
    }), { data: {} }));
    crossLangHtml = renderToStaticMarkup(inApp(uiMod, React.createElement(uiMod.CoachSection, {
      profile: { consent: false, goal: "exam", preferences: ["先给直觉例子再推导"], summary: "", signals: {}, ready: 0 },
      setProfile: () => {},
    }), { data: {} }));
  } finally {
    uiMod.setUiLanguage("zh");
  }
  assert.match(enHtml, /aria-label="Remove &quot;Socratic guiding questions&quot;"/);
  assert.doesNotMatch(enHtml, /[\u3400-\u9fff]/, "English CoachSection contains zero CJK characters");
  const chipsBlock = crossLangHtml.match(/<div class="coach-prefs__chips">[\s\S]*?<\/div>/)?.[0] || "";
  assert.doesNotMatch(chipsBlock, /Intuition and examples before derivation/, "raw zh preference suppresses duplicate translated idea chip");
});

test("nudgeFor does not emit duplicate inbox notification when another nudge landed while model call was in flight", async (t) => {
  const { service, light } = await setup(t);
  const run = await service.call("review.start", { deckId: "d", mode: "quiz" });
  await service.call("review.answer", { runId: run.id, cardId: run.card.id, selected: ["b"] });

  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  service.light = async (...args) => {
    started.resolve();
    await release.promise;
    return light(...args);
  };

  const pending = service.call("coach.nudge", { runId: run.id, index: run.index });
  await started.promise;
  try {
    // Simulate a concurrent/pre-existing nudge arriving in store before `nudgeFor` commits.
    await service.store.update((st) => {
      st.coach.push({
        id: "existing-nudge",
        type: "nudge",
        runId: run.id,
        entryIndex: run.index,
        deckId: "d",
        cardId: run.card.id,
        point: "Existing nudge point",
        explain: "Already recorded",
        createdAt: new Date().toISOString(),
      });
    });
  } finally {
    release.resolve();
  }

  await pending;
  const st = await service.store.read();
  assert.equal(st.coach.filter((n) => n.type === "nudge" && n.runId === run.id && n.entryIndex === run.index).length, 1);
  assert.equal(st.inbox.filter((item) => item.kind === "coach" && item.cardId === run.card.id).length, 0, "skipped duplicate nudge must not push a duplicate coach inbox notification");
});

test("coach.consent deduplicates recent misses by (deckId, cardId) and skips voided attempts", async (t) => {
  const { service } = await setup(t);
  await service.call("draft.save", { deck: { id: "d2", title: "Patterns 2", cards: [quiz(1, "Deck 2 q1 prompt")] } });
  await publishFixture(service, "d2");
  await service.store.update((s) => {
    s.attempts.push(
      { id: "voided-miss", deckId: "d", quiz_id: "q2", grade: 1, voidedAt: "2026-10-01T12:00:00.000Z", timestamp: "2026-10-01T11:59:00.000Z" },
      { id: "miss-d-q1", deckId: "d", quiz_id: "q1", grade: 1, timestamp: "2026-10-01T12:01:00.000Z" },
      { id: "miss-d2-q1", deckId: "d2", quiz_id: "q1", grade: 1, timestamp: "2026-10-01T12:02:00.000Z" },
    );
  });

  await service.call("coach.consent", { prep: true });
  await service.call("coach.prepare");
  const prepared = (await service.call("export")).prepared;
  const origins = prepared.map((p) => `${p.originDeckId}/${p.originCardId}`).sort();
  assert.deepEqual(origins, ["d/q1", "d2/q1"], "both d/q1 and d2/q1 must be prepared, while voided d/q2 is skipped");
});

test("coach.revert clears the selected deck's update and preserves same-ID and ambiguous legacy updates", async (t) => {
  const { service } = await setup(t);
  const a = { deckId: "d", cardId: "q1" }, b = { deckId: "d2", cardId: "q1" };
  await service.call("draft.save", { deck: { id: "d2", title: "Patterns 2", cards: [quiz(1, "Deck 2 q1 prompt")] } });
  await publishFixture(service, "d2");
  await service.call("coach.feedback", { ...a, vote: "down", tags: ["bad-options"] });
  await service.call("coach.feedback", { ...b, vote: "down", tags: ["bad-options"] });
  await service.call("coach.prepare");
  await service.store.update(s => {
    s.coach.push({ id: "ambiguous", type: "update", cardId: "q1", revertable: true });
    s.coach.push({ id: "unique", type: "update", cardId: "q2", revertable: true });
  });
  await service.call("coach.revert", a);
  let state = await service.store.read();
  assert.equal(state.coach.find(n => n.deckId === "d" && n.cardId === "q1").revertable, false);
  assert.equal(state.coach.find(n => n.deckId === "d2" && n.cardId === "q1").revertable, true);
  assert.equal(state.coach.find(n => n.id === "ambiguous").revertable, true);
  assert.deepEqual(state.decks.map(d => d.cards[0].revisions?.length || 0), [0, 1]);

  await service.call("coach.feedback", { deckId: "d", cardId: "q2", vote: "down", tags: ["bad-options"] });
  await service.call("coach.prepare");
  await service.call("coach.revert", { deckId: "d", cardId: "q2" });
  state = await service.store.read();
  assert.equal(state.coach.find(n => n.id === "unique").revertable, false);
});

test("same-ID rewrites in different decks run independently; prep waits and successive rewrites of one card stay ordered", async (t) => {
  const calls = [], first = Promise.withResolvers(), other = Promise.withResolvers(), prep = Promise.withResolvers();
  const waitFor = (condition, label) => until(condition, label, { timeoutMs: 5000 });
  let prepStarted = false, drained = false, draining;
  const { service } = await flakySetup(t, base => async (system, prompt, options) => {
    if (prompt.includes("为每个 target")) { prepStarted = true; await prep.promise; }
    if (!isRewrite(prompt)) return base(system, prompt, options);
    const { card } = JSON.parse(prompt);
    calls.push(card.prompt);
    if (card.prompt === prompts[0]) await first.promise;
    if (card.prompt === "Deck 2 q1 prompt") await other.promise;
    return JSON.stringify({ patch: { prompt: `${card.prompt}（已改写）` }, summary: "改写完成" });
  });
  try {
    await service.call("draft.save", { deck: { id: "d2", title: "Patterns 2", cards: [quiz(1, "Deck 2 q1 prompt")] } });
    await publishFixture(service, "d2");
    await service.call("coach.consent", { prep: true });
    const feedback = (deckId, tag) => service.call("coach.feedback", { deckId, cardId: "q1", vote: "down", tags: [tag] });
    await feedback("d", "stem-vague");
    await waitFor(() => calls.includes(prompts[0]), "the first rewrite");
    await feedback("d", "bad-options");
    await feedback("d2", "stem-vague");
    service.queuePrep({ deckId: "d", cardId: "q2", reason: "wrong" });
    draining = service.call("coach.prepare");
    draining.then(() => { drained = true; }, () => { drained = true; });
    await waitFor(() => prepStarted, "the prep batch to start while rewrites are held");
    await waitFor(() => calls.includes("Deck 2 q1 prompt"), "the other deck's rewrite before releasing the first");
    assert.deepEqual(calls, [prompts[0], "Deck 2 q1 prompt"]);
    assert.equal(drained, false);
    first.resolve();
    other.resolve();
    await waitFor(() => calls.includes(`${prompts[0]}（已改写）`), "the second rewrite to see the first rewrite's saved prompt");
    assert.equal(drained, false, "coach.prepare still waits for the held prep batch");
  } finally {
    first.resolve();
    other.resolve();
    prep.resolve();
    if (draining) await waitFor(() => drained, "coach.prepare to drain after all model calls are released");
    else await service.coachIdle();
  }
  const status = await draining;
  assert.equal(status.ready, 1);
  assert.deepEqual(status.tasks.filter(task => task.kind === "rewrite").map(task => task.status), ["done", "done", "done"]);
  assert.equal((await service.store.read()).decks[0].cards[0].prompt, `${prompts[0]}（已改写）（已改写）`);
  await service.coachIdle();
});

test("prep worker skips an already ready origin in its own deck and still writes a same-ID origin from another deck", async (t) => {
  const { service, log } = await setup(t);
  await service.call("draft.save", { deck: { id: "d2", title: "Patterns 2", cards: [quiz(1, "Deck 2 q1 prompt")] } });
  await publishFixture(service, "d2");
  await service.call("coach.consent", { prep: true });
  const queue = deckId => service.queuePrep({ deckId, cardId: "q1", reason: "wrong" });
  queue("d");
  assert.equal((await service.call("coach.prepare")).ready, 1);
  queue("d");
  queue("d2");
  assert.equal((await service.call("coach.prepare")).ready, 2);
  const prepared = (await service.store.read()).prepared.filter(p => p.status === "ready");
  assert.deepEqual(prepared.map(p => [p.originDeckId, p.originCardId]), [["d", "q1"], ["d2", "q1"]]);
  assert.equal(tasks(log, "为每个 target"), 2);
  queue("d2");
  assert.equal((await service.call("coach.prepare")).ready, 2);
  assert.equal(tasks(log, "为每个 target"), 2, "repeating an already ready origin does not ask the model");
});

test("prep worker uses only unambiguous ready variants from before origin decks were recorded", async (t) => {
  const { service, log } = await setup(t);
  await service.call("draft.save", { deck: { id: "d2", title: "Patterns 2", cards: [quiz(1, "Deck 2 q1 prompt")] } });
  await publishFixture(service, "d2");
  await service.call("coach.consent", { prep: true });
  const queue = (deckId, cardId) => service.queuePrep({ deckId, cardId, reason: "wrong" });
  queue("d", "q1");
  queue("d", "q2");
  assert.equal((await service.call("coach.prepare")).ready, 2);
  await service.store.update(s => { for (const p of s.prepared) delete p.originDeckId; });
  queue("d2", "q1");
  queue("d", "q2");
  assert.equal((await service.call("coach.prepare")).ready, 3);
  const added = (await service.store.read()).prepared.filter(p => p.originDeckId);
  assert.deepEqual(added.map(p => [p.originDeckId, p.originCardId]), [["d2", "q1"]]);
  assert.equal(tasks(log, "为每个 target"), 2);
});

test("coach.rewrite.retry matches failed rewrite tasks by (deckId, cardId) without hijacking another deck", async (t) => {
  const { root } = await setup(t, { coach: false });
  let shouldFail = true;
  const rewriteCalls = [];
  const model = async (_system, prompt) => {
    const data = JSON.parse(prompt);
    if (!data.task?.includes("反馈标签")) return "{}";
    rewriteCalls.push(data);
    if (shouldFail) throw new Error("temporary rewrite outage");
    return JSON.stringify({ patch: { prompt: `${data.card.prompt}（已改写）` }, summary: "改写完成" });
  };
  const service = new StudyService(root, { complete: model, completeLight: model, coach: true, ...switchOptions(SWITCH_MODE, { complete: model, paths: ["coach"] }) });
  t.after(() => service.dispose());
  await service.call("draft.save", { deck: { id: "d2", title: "Patterns 2", cards: [quiz(1, "Deck 2 q1 prompt")] } });
  await publishFixture(service, "d2");

  // Only d2/q1 has a failed rewrite: retrying d/q1 must refuse instead of stealing d2/q1's task.
  await service.call("coach.feedback", { deckId: "d2", cardId: "q1", vote: "down", tags: ["wrong-answer"] });
  await service.call("coach.prepare");
  await assert.rejects(service.call("coach.rewrite.retry", { deckId: "d", cardId: "q1" }), /没有待重试的改题/);

  // Now fail d/q1 with stem-vague, then fail d2/q1 again (latest overall is d2/q1): retrying d/q1 must use d/q1's stem-vague tag.
  await service.call("coach.feedback", { deckId: "d", cardId: "q1", vote: "down", tags: ["stem-vague"] });
  await service.call("coach.prepare");
  await service.call("coach.rewrite.retry", { deckId: "d2", cardId: "q1" });
  await service.call("coach.prepare");

  shouldFail = false;
  rewriteCalls.length = 0;
  await service.call("coach.rewrite.retry", { deckId: "d", cardId: "q1" });
  await service.call("coach.prepare");
  assert.equal(rewriteCalls.length, 1);
  assert.equal(rewriteCalls[0].card.prompt, prompts[0]);
  assert.deepEqual(rewriteCalls[0].tags, ["题干太空"]);
});

test("the coach thread and the nudge's earlier points follow the question's deck when two decks share a question ID", async (t) => {
  const { service, log } = await setup(t);
  await service.call("draft.save", { deck: { id: "d2", title: "Patterns 2", cards: [quiz(1, "Deck 2 q1 prompt")] } });
  await publishFixture(service, "d2");
  const startQ1 = deckId => service.call("review.start", { mode: "path", scope: [{ deckId, cardId: "q1" }], scopeOnly: true });
  const wrongAndNudge = async (deckId) => {
    const run = await startQ1(deckId);
    await service.call("review.answer", { runId: run.id, cardId: run.card.id, selected: ["b"] });
    return { run, nudge: await service.call("coach.nudge", { runId: run.id, index: run.index }) };
  };
  const first = await wrongAndNudge("d");
  const mark = log.length;
  const second = await wrongAndNudge("d2");
  assert.deepEqual(second.nudge.thread.map(n => n.deckId), ["d2"], "the thread the nudge returns holds only this deck's note");
  assert.ok(!log.slice(mark).some(call => call.prompt.includes('"earlier"')), "the model is not shown the other deck's earlier point");
  const state = await service.store.read();
  assert.equal(state.coach.filter(n => n.type === "nudge").length, 2);
  const again = await startQ1("d");
  assert.equal(again.card.id, "q1");
  assert.deepEqual(again.coach.map(n => n.deckId), ["d"], "the practice screen of deck d lists deck d's note only");
  assert.equal(first.nudge.thread.length, 1);
});

test("a coach note from before notes recorded their deck follows its question only while the ID belongs to one deck", async (t) => {
  const { service } = await setup(t);
  await service.call("draft.save", { deck: { id: "d2", title: "Patterns 2", cards: [quiz(1, "Deck 2 q1 prompt")] } });
  await publishFixture(service, "d2");
  await service.store.update(s => {
    s.coach.push({ id: "old-q1", type: "nudge", cardId: "q1", point: "old shared", createdAt: "2026-11-01" });
    s.coach.push({ id: "old-q2", type: "nudge", cardId: "q2", point: "old unique", createdAt: "2026-11-01" });
  });
  const state = await service.store.read();
  assert.deepEqual(threadView(state, "d", "q1").map(n => n.id), [], "an old note of a shared ID is shown for neither deck");
  assert.deepEqual(threadView(state, "d2", "q1").map(n => n.id), []);
  assert.deepEqual(threadView(state, "d", "q2").map(n => n.id), ["old-q2"], "an old note of an ID only one deck holds is still shown there");
  assert.deepEqual(threadView(state, "d2", "q2").map(n => n.id), [], "and not for a deck that does not hold the ID");
  // A reply to an old note of a shared ID cannot name its deck (uniqueCardDecks answers null): it gets no thread, not both decks' old notes.
  for (const unnamed of [null, undefined]) assert.deepEqual(threadView(state, unnamed, "q1").map(n => n.id), [], `no deck named (${unnamed}): nothing is shown`);
  const practise = cardId => service.call("review.start", { mode: "path", scope: [{ deckId: "d", cardId }], scopeOnly: true });
  assert.deepEqual((await practise("q1")).coach.map(n => n.id), [], "the practice screen follows the same rule");
  assert.deepEqual((await practise("q2")).coach.map(n => n.id), ["old-q2"]);
});

for (const [what, mark] of [
  ["a companion lesson attaching its link", (card) => { card.companionRef = { companionId: "comp-1", anchor: "#2", slide: 2, label: "Slide 2" }; }],
  ["a publication check marking the question", (card) => { card.publicationIssues = ["Citation 1 no longer matches its source"]; card.publicationUngrable = false; }],
]) {
  test(`a coach rewrite is kept when ${what} lands during its model call, since the question is the same`, async (t) => {
    const ref = { deckId: "d", cardId: "q1" };
    const newHint = "Think about who keeps the history, not who restores it.";
    let calls = 0;
    const { service } = await flakySetup(t, base => async (system, prompt, options) => {
      if (!isRewrite(prompt)) return base(system, prompt, options);
      if (++calls === 1) await service.store.update((s) => mark(s.decks.find((d) => d.id === "d").cards.find((c) => c.id === "q1")));
      return JSON.stringify({ patch: { hint: newHint }, summary: "Refined the hint" });
    });
    await service.call("coach.feedback", { ...ref, vote: "down", tags: ["stem-vague"] });
    const status = await service.call("coach.prepare");
    assert.equal(calls, 1);
    assert.equal(status.tasks.findLast(task => task.kind === "rewrite").status, "done", "the paid rewrite is applied, not thrown away");
    assert.equal((await service.call("card.get", ref)).card.hint, newHint);
    if (what.includes("companion")) assert.ok((await service.store.read()).decks[0].cards[0].companionRef, "the link that landed during the call is still on the card");
  });
}
