import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { StudyService } from "../lib/service.js";
import { oralAction } from "../lib/oral-exam-service.js";
import { initialReview, schedule } from "../lib/domain.js";
import { cardScheduleSettings } from "../lib/card-schedule.js";

const COURSE = "笔试 / 面试 · Platform Engineer";
const card = (id, topic) => ({ id, kind: "flashcard", topic, prompt: `${topic} 是什么？`,
  answer: `${topic} 的参考要点`, citations: [] });
async function fixture(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), "study-oral-"));
  const service = new StudyService(root, options);
  t.after(async () => {
    await service.dispose();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });
  await service.store.update((state) => {
    state.decks.push({ id: "d", title: "岗位基础", course: COURSE, cards: [card("a", "架构"), card("b", "性能"), card("c", "安全")] });
  });
  await service.call("course.save", {
    name: COURSE,
    interview: { role: "Platform Engineer", jd: "分布式系统与容量规划" },
    focusTopics: ["架构", "性能"],
  });
  await service.call("focus.set", { course: COURSE });
  return service;
}

test("oral mock covers target topics, saves answers and follow-ups without mid-run grading", async (t) => {
  const service = await fixture(t);
  await service.store.update((state) => {
    state.decks[0].cards[0].kind = "quiz";
    state.decks[0].cards[0].options = [
      { id: "yes", text: "正确选项", correct: true },
      { id: "no", text: "干扰选项", correct: false },
    ];
  });
  const run = await service.call("oral.start", { count: 2 });
  assert.equal(run.total, 2);
  assert.equal(run.role, "Platform Engineer");
  assert.equal(run.entry.topic, "架构");
  assert.equal(run.entry.answer, "");
  assert.equal(run.entry.expected, undefined);
  assert.deepEqual(run.entry.options, [{ id: "yes", text: "正确选项" }, { id: "no", text: "干扰选项" }]);
  await service.call("oral.answer", { runId: run.id, cardId: run.entry.cardId, answer: "我先说概念和例子" });
  const followup = await service.call("oral.followup", { runId: run.id, cardId: run.entry.cardId });
  assert.match(followup.entry.followup, /边界|反例/);
  await service.call("oral.answer", { runId: run.id, cardId: run.entry.cardId,
    field: "followup", answer: "边界是资源限制" });
  const next = await service.call("oral.next", { runId: run.id });
  assert.equal(next.entry.topic, "性能");
  assert.equal((await service.call("export")).attempts.length, 0);
  const report = await service.call("oral.submit", { runId: run.id });
  assert.equal(report.feedbackStatus, "unassessed");
  assert.equal(report.assessed, 0);
  assert.equal(report.answered, 1);
  assert.equal((await service.call("export")).attempts.length, 0);
  assert.equal((await service.call("oral.active")), null);
  const reopened = new StudyService(service.store.root);
  try {
    assert.equal((await reopened.call("oral.report", { runId: run.id })).entries[0].followupAnswer, "边界是资源限制");
  } finally { await reopened.dispose(); }
});

test("oral feedback is recorded separately after submission and updates shared review progress once", async (t) => {
  const service = await fixture(t, {
    complete: async () => JSON.stringify({ results: [
      { cardId: "a", band: "strong", reason: "解释了边界" },
      { cardId: "b", band: "weak", reason: "缺少性能指标" },
    ] }),
  });
  const start = await service.call("oral.start", { count: 2 });
  await service.call("oral.answer", { runId: start.id, cardId: "a", answer: "架构回答" });
  await service.call("oral.next", { runId: start.id });
  await service.call("oral.answer", { runId: start.id, cardId: "b", answer: "性能回答" });
  const before = await service.call("export");
  assert.equal(before.attempts.length, 0);
  const report = await service.call("oral.submit", { runId: start.id });
  assert.equal(report.feedbackStatus, "assessed");
  assert.equal(report.strong, 1);
  assert.equal(report.weak, 1);
  assert.deepEqual(report.weakTopics.map((row) => row.topic), ["性能"]);
  assert.deepEqual(report.weakScope, [{ deckId: "d", cardId: "b" }]);
  const persisted = await service.call("export");
  assert.deepEqual(persisted.attempts.map((item) => item.assessment), ["oral", "oral"]);
  assert.ok(persisted.decks[0].cards[0].review);
  assert.equal(persisted.runs.length, 0, "oral performance remains separate from written runs");
  assert.equal((await service.call("snapshot")).oralExams[0].strong, 1);
  await service.call("oral.submit", { runId: start.id });
  assert.equal((await service.call("export")).attempts.length, 2);
});

test("written mock in an interview course covers course target topics and reserves a small weak-card share", async (t) => {
  const service = await fixture(t);
  await service.store.update((state) => {
    state.decks[0].cards = [
      ...[1, 2, 3].map((n) => card(`architecture-${n}`, "架构")),
      ...[1, 2, 3].map((n) => card(`performance-${n}`, "性能")),
      card("safety-1", "安全"),
    ].map((item) => ({ ...item, kind: "quiz", options: [
      { id: "a", text: "A", correct: true }, { id: "b", text: "B", correct: false },
      { id: "c", text: "C", correct: false },
    ] }));
    state.attempts.push({ id: "old-weak", deckId: "d", quiz_id: "architecture-1", grade: 1 });
  });
  const run = await service.call("review.start", { mode: "exam", count: 4, fresh: true });
  const stored = (await service.call("export")).runs.find((item) => item.id === run.id);
  assert.equal(stored.entries.length, 4);
  assert.ok(stored.entries.every((entry) => ["架构", "性能"].includes(entry.card.topic)));
  assert.ok(new Set(stored.entries.map((entry) => entry.card.topic)).size >= 2);
  assert.ok(stored.entries.some((entry) => entry.card.id === "architecture-1"));
  assert.deepEqual(stored.examTargetTopics, ["架构", "性能"]);
  const explicit = await service.call('review.start', { mode: 'exam', scope: [{ deckId: 'd', cardId: 'safety-1' }], count: 4, fresh: true });
  assert.equal(explicit.total, 1, 'an explicit written question wins over course focus topics');
  assert.equal(explicit.card.id, 'safety-1');
  assert.deepEqual((await service.call('export')).runs.find(item => item.id === explicit.id).examTargetTopics, []);
});

test('another course ignores interview course role while explicit card and topic scopes override course targets', async (t) => {
  const service = await fixture(t);
  await service.store.update(state => {
    state.decks.push({ id: 'cls', title: '课堂基础', course: '操作系统', cards: [card('x', '进程'), card('y', '内存'), card('z', '文件')] });
  });
  await service.call('focus.set', { course: '操作系统' });
  const classRun = await service.call('oral.start', { count: 3 });
  assert.equal(classRun.total, 3);
  assert.equal(classRun.role, '');
  await service.call('focus.set', { course: COURSE });
  const exact = await service.call('oral.start', { scope: [{ deckId: 'd', cardId: 'c' }], count: 3 });
  assert.equal(exact.total, 1);
  assert.equal(exact.entry.cardId, 'c');
  const topic = await service.call('oral.start', { scope: [{ deckId: 'd', topic: '安全' }], count: 3 });
  assert.equal(topic.total, 1);
  assert.equal(topic.entry.topic, '安全');
  const all = await service.call('oral.start', { scope: [], count: 3 });
  assert.equal(all.total, 3);
  assert.deepEqual((await service.call('export')).oralRuns.at(-1).scope, []);
});

test('oral mock passes the course JD to the follow-up and the assessment, and reads the shared correction with the fragments cap', async (t) => {
  const seenFollowup = [], seenAssess = [];
  const service = await fixture(t, {
    light: async (_system, prompt) => { seenFollowup.push(JSON.parse(prompt)); return '那你在容灾切换时会怎么控制写入不一致？'; },
    complete: async (_system, prompt) => {
      seenAssess.push(JSON.parse(prompt));
      return JSON.stringify({ results: [{ cardId: JSON.parse(prompt).questions[0].cardId, band: 'strong', grade: 4, fragmentsOnly: true, reason: '只提到关键词',
        correction: { keywordExpansion: '把分片键和租约串成一条因果链。', phrasingUpgrade: { informal: '只记得分片', professional: '按分片键路由，并用租约与 fencing token 防止双写。' } } }] });
    },
  });
  const start = await service.call('oral.start', { count: 1 });
  assert.equal(start.jd, undefined, 'the JD is not echoed into every view');
  await service.call('oral.answer', { runId: start.id, cardId: start.entry.cardId, answer: '只记得分片关键词' });
  await service.call('oral.followup', { runId: start.id, cardId: start.entry.cardId });
  assert.equal(seenFollowup[0].jd, '分布式系统与容量规划');
  const report = await service.call('oral.submit', { runId: start.id });
  assert.equal(seenAssess[0].jd, '分布式系统与容量规划');
  const [entry] = report.entries;
  assert.equal(entry.assessment.grade, 2, 'fragments only stay at 2 or below');
  assert.equal(entry.assessment.band, 'weak', 'the band follows the capped grade');
  assert.match(entry.assessment.correction.phrasingUpgrade.professional, /fencing token/);
  const attempt = (await service.call('export')).attempts.find((item) => item.assessment === 'oral');
  assert.equal(attempt.grade, 2);
});

test("oral answers accept 8000 characters and keep the last saved text on invalid edits", async (t) => {
  const service = await fixture(t);
  const run = await oralAction(service, "oral.start", { count: 1 });
  const target = { runId: run.id, cardId: run.entry.cardId };
  for (const field of ["main", "followup"]) {
    if (field === "followup") {
      const asked = await oralAction(service, "oral.followup", target);
      assert.match(asked.entry.followup, /边界或反例/);
    }
    const answer = (field === "main" ? "主" : "追").repeat(8000);
    await oralAction(service, "oral.answer", { ...target, field, answer });
    for (const invalid of [answer + "字", 42]) {
      await assert.rejects(oralAction(service, "oral.answer", { ...target, field, answer: invalid }), /8000/);
    }
    const saved = await oralAction(service, "oral.get", target);
    assert.equal(saved.entry[field === "main" ? "answer" : "followupAnswer"], answer);
  }
});

test("a failed follow-up saves a localized fallback and reopening it does not ask again", async (t) => {
  const service = await fixture(t, { language: "en" });
  const run = await oralAction(service, "oral.start", { count: 1 });
  const target = { runId: run.id, cardId: run.entry.cardId };
  const requests = [];
  const worker = { store: service.store, language: service.language, light: async (_system, prompt) => {
    requests.push(JSON.parse(prompt).candidateAnswer);
    throw new Error("offline");
  } };
  await oralAction(worker, "oral.answer", { ...target, answer: "  Add a replica  " });
  const asked = await oralAction(worker, "oral.followup", target);
  assert.match(asked.entry.followup, /boundary or counterexample/);
  assert.equal((await oralAction(worker, "oral.followup", target)).entry.followup, asked.entry.followup);
  assert.deepEqual(requests, ["Add a replica"]);
});

test("oral next and submit accumulate per-card time and schedule normalized grades exactly once", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-29T08:00:00Z") });
  const service = await fixture(t, {
    complete: async () => JSON.stringify({ results: [
      { cardId: "b", band: "developing", grade: 9 },
      { cardId: "a", band: "strong", grade: 0 },
    ] }),
  });
  const { id: runId } = await oralAction(service, "oral.start", { count: 2 });
  // Simulate a restored question with time already banked from a previous stay.
  await service.store.update(state => { state.oralRuns[0].entries[0].elapsedMs = 750; });
  await oralAction(service, "oral.answer", { runId, cardId: "a", answer: "架构回答" });
  t.mock.timers.tick(1250);
  await oralAction(service, "oral.next", { runId });
  const before = await service.store.read();
  assert.equal(before.oralRuns[0].entries[0].startedAt, null);
  assert.equal(before.oralRuns[0].entries[0].elapsedMs, 2000);
  assert.equal(before.attempts.length, 0);
  assert.equal((await oralAction(service, "oral.active")).entry.cardId, "b");
  await oralAction(service, "oral.answer", { runId, cardId: "b", answer: "性能回答" });
  t.mock.timers.tick(3500);
  const report = await oralAction(service, "oral.submit", { runId });
  assert.deepEqual(report.entries.map(({ assessment }) => [assessment.grade, assessment.band]), [[0, "weak"], [3, "developing"]]);
  t.mock.timers.tick(10000);
  await oralAction(service, "oral.submit", { runId });
  const saved = await service.store.read();
  assert.equal(saved.oralRuns[0].entries[1].startedAt, null);
  assert.deepEqual(saved.attempts.map(a => [a.quiz_id, a.grade, a.elapsed_ms]), [["a", 0, 2000], ["b", 3, 3500]]);
  const deck = before.decks[0];
  for (const attempt of saved.attempts) {
    const question = deck.cards.find(c => c.id === attempt.quiz_id);
    const prior = question.review ?? initialReview(before.settings);
    const expected = schedule(prior, attempt.grade, report.submittedAt, cardScheduleSettings(before, deck, question).settings);
    assert.deepEqual(attempt.before, prior);
    assert.deepEqual(attempt.after, expected);
    assert.deepEqual(saved.decks[0].cards.find(c => c.id === attempt.quiz_id).review, expected);
  }
});
