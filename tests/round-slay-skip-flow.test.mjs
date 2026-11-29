import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StudyService } from "../lib/service.js";
import { PROCESS_BOOT } from "../lib/contexts/study/grading-marker.js";

/* Issue #1449 item 12. 先跳过 promises the question comes back before the round ends. Slaying or skipping the last question must keep that promise, and a
   question being graded or sitting in a running exam must not be slain at all. */

async function setup(t, ids = ["a", "b", "c"]) {
  const root = await mkdtemp(join(tmpdir(), "study-slay-flow-"));
  const service = new StudyService(root);
  t.after(async () => {
    await service.dispose?.();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  await service.store.update((s) => {
    s.decks.push({ id: "d1", title: "Deck", cards: ids.map((id) => ({ id, kind: "flashcard", topic: "t", prompt: `${id}?`, answer: id })) });
  });
  return service;
}

/** The order a round asks its questions in is the round's own business: read it, never assume it. */
async function orderOf(service, runId) {
  return (await service.store.read()).runs.find((r) => r.id === runId).entries.map((e) => e.card.id);
}

/** The first question is set aside with 先跳过, the second is answered, and the learner stands on the third, the last question. */
async function setAsideThenReachLast(service) {
  let run = await service.call("review.start", { deckId: "d1", mode: "flashcard" });
  const [first, second, last] = await orderOf(service, run.id);
  run = await service.call("review.move", { runId: run.id, index: 1 });
  await service.call("review.reveal", { runId: run.id, cardId: second });
  await service.call("review.answer", { runId: run.id, cardId: second, grade: 3 });
  run = await service.call("review.move", { runId: run.id, direction: 1 });
  assert.equal(run.card.id, last);
  return { run, first, last };
}

test("slaying the last question goes back to the one set aside with 先跳过", async (t) => {
  const service = await setup(t);
  const { run, first, last } = await setAsideThenReachLast(service);
  const next = await service.call("card.slay", { runId: run.id, deckId: "d1", cardId: last });
  assert.equal(next.complete, false, "the round must not end while a question set aside waits");
  assert.equal(next.card?.id, first);
  assert.equal(next.index, 0);
  assert.equal(next.total, 2);
  const state = await service.store.read();
  assert.equal(state.runs.find((r) => r.id === run.id).entries.length, 2);
});

test("a slay that leaves nothing waiting still ends the round", async (t) => {
  const service = await setup(t, ["a"]);
  const run = await service.call("review.start", { deckId: "d1", mode: "flashcard" });
  const next = await service.call("card.slay", { runId: run.id, deckId: "d1", cardId: "a" });
  assert.equal(next.complete, true);
});

test("skipping the last, unreadable question goes back to the one set aside with 先跳过", async (t) => {
  const service = await setup(t);
  const { run, first, last } = await setAsideThenReachLast(service);
  await service.store.update((s) => { s.runs.find((r) => r.id === run.id).entries[2].card.publicationUngrable = true; });
  const next = await service.call("review.skip", { runId: run.id, cardId: last, queueVersion: run.queueVersion });
  assert.equal(next.complete, false, "skipping the last question must not end the round while one is set aside");
  assert.equal(next.card?.id, first);
});

test("slaying a question does not rewrite a round that already finished", async (t) => {
  const service = await setup(t);
  const run = await service.call("review.start", { deckId: "d1", mode: "flashcard" });
  for (const id of await orderOf(service, run.id)) {
    await service.call("review.reveal", { runId: run.id, cardId: id });
    await service.call("review.answer", { runId: run.id, cardId: id, grade: 3, advanceOnSelfGrade: true });
  }
  const finished = (await service.store.read()).runs.find((r) => r.id === run.id);
  assert.equal(finished.index, finished.entries.length);
  await service.call("card.slay", { deckId: "d1", cardId: "b" });
  const after = (await service.store.read()).runs.find((r) => r.id === run.id);
  assert.equal(after.entries.length, 3, "a finished round keeps every question it asked");
  assert.equal(after.index, 3);
});

test("a question being graded in the background cannot be slain, from the round or from anywhere else", async (t) => {
  const service = await setup(t);
  const run = await service.call("review.start", { deckId: "d1", mode: "flashcard" });
  await service.store.update((s) => {
    s.runs.find((r) => r.id === run.id).entries[0].grading = { taskId: "job-1", since: new Date().toISOString(), boot: PROCESS_BOOT };
  });
  const held = run.card.id;
  await assert.rejects(service.call("card.slay", { runId: run.id, deckId: "d1", cardId: held }), /正在批改/);
  await assert.rejects(service.call("card.slay", { deckId: "d1", cardId: held }), /正在批改/);
  const state = await service.store.read();
  assert.deepEqual(state.decks.find((d) => d.id === "d1").cards.map((c) => c.id), ["a", "b", "c"]);
  assert.equal(state.decks.some((d) => d.systemKind === "slain"), false);
  assert.equal(state.runs.find((r) => r.id === run.id).entries.length, 3);
});

test("a question of a running exam cannot be slain, and the exam can still be handed in", async (t) => {
  const service = await setup(t);
  await service.store.update((s) => {
    s.decks[0].cards = ["q1", "q2"].map((id) => ({ id, kind: "quiz", topic: "t", prompt: `${id}?`, options: ["x", "y"], answer: 0 }));
  });
  const exam = await service.call("review.start", { mode: "exam", count: 2, fresh: true });
  assert.equal(exam.mode, "exam");
  await assert.rejects(service.call("card.slay", { deckId: "d1", cardId: "q1" }), /模拟考试/);
  await assert.rejects(service.call("card.slay", { runId: exam.id, deckId: "d1", cardId: exam.card.id }), /模拟考试/);
  const state = await service.store.read();
  assert.equal(state.decks.find((d) => d.id === "d1").cards.length, 2);
  const report = await service.call("exam.submit", { runId: exam.id });
  assert.ok(report);
  await service.call("card.slay", { deckId: "d1", cardId: "q1" });
});
