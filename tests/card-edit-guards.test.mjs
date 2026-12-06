/* #1455 item 3: 修题 (card.update) and 改题型 (card.convert) must not damage what a round already holds.
   A round that finished by itself keeps its grades and its wrong-question detail; a question whose AI grade is running is not changed under it; a rubric
   is part of what a question is; a running exam and a case set's paper are not changed underneath their learner. All cases are synthetic. */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StudyService } from "../lib/service.js";
import { renderRubric } from "../lib/case-study.js";
import { substance, answerKey, applyCardContent } from "../lib/card-content.js";
import { autoRubricOf } from "../lib/rubric-grading.js";
import { createAssistService } from "../lib/assist.js";
import { PROCESS_BOOT } from "../lib/contexts/study/grading-marker.js";

const scenario = ["Orchard Cold Chain stores fresh fruit for supermarkets in three refrigerated warehouses.",
  "In March a warehouse lost power overnight and nobody was alerted until the morning shift arrived."].join("\n\n");
const criteria = (concept) => [
  { id: "c1", label: `Recommendation using ${concept}`, marks: 3, descriptor: `Applies ${concept} to Orchard.`, keyPoints: [`Names ${concept} correctly`] },
  { id: "c2", label: "Case linkage", marks: 2, descriptor: "Ties choices to facts of the case.", keyPoints: ["The power loss calls for alerting"] },
];
const openCard = (id, n, concept) => ({ id, kind: "open", topic: concept, objective: `Q${n}: apply ${concept} at Orchard`,
  prompt: `Question ${n}: Applying ${concept}, what would you recommend for Orchard's monitoring platform? Justify.`,
  answer: `Use ${concept} with alerting on missing readings.`, hint: "Re-read the paragraph about March.",
  explanation: `An excellent answer applies ${concept} and ties it to the power loss.`, misconception: "Listing tools without the case.",
  marks: 5, rubricCriteria: criteria(concept), rubric: renderRubric(criteria(concept), "en"), caseQuestion: n,
  citations: [{ sourceId: "case", quote: "In March a warehouse lost power overnight" }] });
// The same two criteria weighted 2 + 2: marks and criteria change together, the deck check wants them to add up.
const reweighted = { marks: 4, rubricCriteria: criteria("Event-driven architecture").map((item) => ({ ...item, marks: 2 })) };
const flash = (id) => ({ id, kind: "flashcard", topic: "Bridge", objective: `Explain Bridge ${id}`, prompt: `Why does Bridge separate the two hierarchies (${id})?`,
  answer: "So the abstraction and the implementation can vary independently.", hint: "Think of two reasons to change.",
  explanation: "Each side changes on its own.", misconception: "A subclass for every pair.",
  citations: [{ sourceId: "case", quote: "Orchard Cold Chain stores fresh fruit" }] });

async function library(t) {
  const root = await mkdtemp(join(tmpdir(), "study-edit-guards-"));
  const service = new StudyService(root);
  t.after(async () => { service.dispose(); await rm(root, { recursive: true, force: true }); });
  await service.store.update((state) => {
    state.sources.push({ id: "case", title: "Case: Orchard Cold Chain", text: scenario, courses: ["Cloud Native"] });
    state.decks.push({ id: "plain", title: "Bridge", course: "Cloud Native", cards: [flash("f1"), flash("f2"), { ...openCard("o1", 1, "Event-driven architecture"), caseQuestion: undefined }] });
    state.decks.push({ id: "orchard", title: "Orchard case", course: "Cloud Native", format: "case-study",
      case: { sourceId: "case", title: "Orchard Cold Chain", totalMarks: 10, origin: "imported", language: "English", cues: [] },
      cards: [openCard("q1", 1, "Event-driven architecture"), openCard("q2", 2, "Polyglot persistence")] });
  });
  return service;
}
const deckOf = async (service, id) => (await service.store.read()).decks.find((deck) => deck.id === id);
const runOf = async (service, id) => (await service.store.read()).runs.find((run) => run.id === id);

async function finishedRound(service) {
  const run = await service.call("review.start", { deckId: "plain", mode: "path", scope: [{ deckId: "plain", cardId: "f1" }, { deckId: "plain", cardId: "f2" }], fresh: true });
  let shown = run;
  for (let i = 0; i < 2; i++) {
    const cardId = shown.card.id;
    await service.call("review.reveal", { runId: run.id, cardId });
    await service.call("review.answer", { runId: run.id, cardId, grade: 4 });
    shown = await service.call("review.move", { runId: run.id, direction: 1 });
  }
  return run.id;
}

test("改题 does not clear the grades of a round that finished by itself", async (t) => {
  const service = await library(t);
  const runId = await finishedRound(service);
  const before = structuredClone(await runOf(service, runId));
  assert.ok(before.entries.every((entry) => entry.feedback), "both questions were answered");
  assert.equal(before.index, before.entries.length, "the round finished by itself, nobody closed it");
  assert.ok(!before.closedAt);
  await service.call("card.update", { deckId: "plain", cardId: "f1", patch: { prompt: "Why does Bridge split abstraction from implementation (reworded)?" } });
  const after = await runOf(service, runId);
  assert.deepEqual(after.entries.map((entry) => entry.feedback), before.entries.map((entry) => entry.feedback), "the finished round still holds its grades");
  assert.equal(after.entries[0].card.prompt, before.entries[0].card.prompt, "and the question as it was asked");
  assert.equal(after.entries[0].previousVersions, undefined);
  const looked = await service.call("review.get", { runId });
  assert.equal(looked.complete, true);
  assert.deepEqual((await runOf(service, runId)).entries.map((entry) => entry.feedback), before.entries.map((entry) => entry.feedback), "looking at the result page changes nothing either");
  assert.equal((await deckOf(service, "plain")).cards[0].prompt, "Why does Bridge split abstraction from implementation (reworded)?", "the library question itself is changed");
});

test("改题 keeps refreshing the round that is still open", async (t) => {
  const service = await library(t);
  const run = await service.call("review.start", { deckId: "plain", mode: "flashcard", fresh: true });
  const result = await service.call("card.update", { deckId: "plain", cardId: run.card.id, patch: { prompt: "Why does Bridge separate abstraction from implementation (new)?" } });
  assert.equal(result.refreshedInOpenRuns, 1);
  assert.equal((await service.call("review.get", { runId: run.id })).card.prompt, "Why does Bridge separate abstraction from implementation (new)?");
});

test("a question whose AI grade is running is not changed or converted under it", async (t) => {
  const service = await library(t);
  const run = await service.call("review.start", { deckId: "plain", mode: "path", scope: [{ deckId: "plain", cardId: "o1" }], fresh: true });
  await service.store.update((state) => {
    const entry = state.runs.find((item) => item.id === run.id).entries[0];
    entry.grading = { taskId: "grade-1", since: new Date().toISOString(), boot: PROCESS_BOOT };
  });
  const prompt = (await deckOf(service, "plain")).cards[2].prompt;
  await assert.rejects(service.call("card.update", { deckId: "plain", cardId: "o1", patch: { prompt: "A different question altogether about Orchard?" } }), /正在批改/);
  await assert.rejects(service.call("card.update", { deckId: "plain", cardId: "o1", patch: { rubric: "Full marks for naming the alerting service." } }), /正在批改/);
  await assert.rejects(service.call("card.convert", { deckId: "plain", cardId: "o1", kind: "flashcard", reason: "x" }), /正在批改/);
  const card = (await deckOf(service, "plain")).cards[2];
  assert.equal(card.prompt, prompt);
  assert.equal(card.kind, "open");
  assert.equal((await runOf(service, run.id)).entries[0].card.prompt, prompt, "the question being graded is still the one that was sent");
  // A wording fix that changes nothing the grade depends on goes through.
  await service.call("card.update", { deckId: "plain", cardId: "o1", patch: { hint: "Think about the power loss in March." } });
  assert.equal((await deckOf(service, "plain")).cards[2].hint, "Think about the power loss in March.");
});

test("a rubric or marks edit counts as changing the question: it restarts the schedule and is refused during an exam", async (t) => {
  const service = await library(t);
  await service.store.update((state) => { state.decks.find((deck) => deck.id === "plain").cards[2].review = { repetitions: 3, interval_days: 9, ease_factor: 2.5, due_at: "2026-12-30T00:00:00.000Z" }; });
  const marks = await service.call("card.update", { deckId: "plain", cardId: "o1", patch: reweighted });
  assert.equal(marks.scheduleReset, true, "other marks, other question");
  const exam = await service.call("review.start", { mode: "exam", examKinds: "case", deckId: "orchard", fresh: true });
  const held = await runOf(service, exam.id);
  assert.ok(!held.closedAt, "the exam is running");
  const rubric = held.entries[0].card.rubric;
  await assert.rejects(service.call("card.update", { deckId: "orchard", cardId: "q1", patch: { rubric: "Everything earns full marks." } }), /exam/i);
  await assert.rejects(service.call("card.update", { deckId: "orchard", cardId: "q1", patch: reweighted }), /exam/i);
  assert.equal((await runOf(service, exam.id)).entries[0].card.rubric, rubric);
  // A wording fix does not reach into the exam's own paper either.
  await service.call("card.update", { deckId: "orchard", cardId: "q1", patch: { hint: "Read the paragraph about March twice." } });
  assert.equal((await runOf(service, exam.id)).entries[0].card.hint, "Re-read the paragraph about March.");
});

test("a case set's questions cannot be converted, and keep their rubric", async (t) => {
  const service = await library(t);
  await assert.rejects(service.call("card.convert", { deckId: "orchard", cardId: "q1", kind: "flashcard", reason: "x" }), /案例分析题组/);
  await assert.rejects(service.call("card.update", { deckId: "orchard", cardId: "q1", patch: { rubricCriteria: [] } }), /criterion/, "a case question cannot be left without its rubric (the deck check)");
  const card = (await deckOf(service, "orchard")).cards[0];
  assert.equal(card.kind, "open");
  assert.equal(card.rubricCriteria.length, 2);
  const paper = await service.call("review.start", { mode: "exam", examKinds: "case", deckId: "orchard", fresh: true });
  assert.equal(paper.total, 2, "both questions are still on the case paper");
});

test("a slain question is not edited in place", async (t) => {
  const service = await library(t);
  await service.call("card.slay", { deckId: "plain", cardId: "f2" });
  const state = await service.store.read();
  const slain = state.decks.find((deck) => deck.systemKind === "slain");
  assert.ok(slain, "the question went to the slain deck");
  await assert.rejects(service.call("card.update", { deckId: slain.id, cardId: "f2", patch: { prompt: "Rewritten while it is slain, is this allowed?" } }), /恢复/);
  assert.equal((await deckOf(service, slain.id)).cards.find((card) => card.id === "f2").prompt.includes("Rewritten"), false);
});

/* Gate follow-up A: a model that sends null for a field the question does not have is not editing that field. */
test("a patch that sets rubric, criteria or marks to null on a question without them is not a change of the question", async (t) => {
  const service = await library(t);
  await service.store.update((state) => { state.decks.find((deck) => deck.id === "plain").cards[0].review = { repetitions: 3, interval_days: 9, ease_factor: 2.5, due_at: "2026-12-30T00:00:00.000Z" }; });
  const run = await service.call("review.start", { deckId: "plain", mode: "path", scope: [{ deckId: "plain", cardId: "f1" }, { deckId: "plain", cardId: "f2" }], fresh: true });
  const cardId = run.card.id;
  await service.call("review.reveal", { runId: run.id, cardId });
  await service.call("review.answer", { runId: run.id, cardId, grade: 4 });
  const answered = (await runOf(service, run.id)).entries.find((entry) => entry.card.id === cardId).feedback;
  const schedule = (await deckOf(service, "plain")).cards.find((card) => card.id === cardId).review;
  assert.ok(answered, "the learner answered the first question");
  const result = await service.call("card.update", { deckId: "plain", cardId, patch: { hint: "A better hint for the same question.", rubric: null, rubricCriteria: null, marks: null } });
  assert.equal(result.scheduleReset, false, "a null for a field the card does not have changes nothing the schedule depends on");
  assert.deepEqual((await deckOf(service, "plain")).cards.find((card) => card.id === cardId).review, schedule, "the learner's schedule is kept");
  const entry = (await runOf(service, run.id)).entries.find((entry) => entry.card.id === cardId);
  assert.deepEqual(entry.feedback, answered, "and the answer already given in the open round");
  assert.ok(!entry.contentUpdated);
});

test("null and absent mean the same for what a question is and for its answer key", () => {
  const bare = { kind: "quiz", prompt: "p", answer: "a", options: [{ id: "a", text: "x", correct: true }, { id: "b", text: "y", correct: false }] };
  const nulled = { ...bare, rubric: null, rubricCriteria: null, marks: null };
  assert.equal(substance(nulled), substance(bare));
  assert.equal(answerKey(nulled), answerKey(bare));
  assert.notEqual(substance({ ...bare, marks: 3 }), substance(bare), "a real mark still counts");
  assert.notEqual(substance({ ...bare, rubric: "Full marks for X." }), substance(nulled), "and so does a real rubric against a null one");
  assert.notEqual(answerKey({ ...bare, marks: 3 }), answerKey(nulled));
});

test("adding a question to a finished round does not erase a grade for an earlier version", async (t) => {
  const service = await library(t);
  const runId = await finishedRound(service);
  const finished = await runOf(service, runId);
  const before = finished.entries.find((entry) => entry.card.id === "f1");
  await service.call("card.update", { deckId: "plain", cardId: "f1", patch: { prompt: "How can Bridge support independent changes?" } });
  await service.call("review.queue.edit", { runId, add: [{ deckId: "plain", cardId: "o1" }] });
  const result = await service.call("review.get", { runId });
  assert.equal(result.card.id, "o1");
  const earlier = (await runOf(service, runId)).entries.find((entry) => entry.card.id === "f1");
  assert.deepEqual(earlier.feedback, before.feedback);
  assert.equal(earlier.previousVersions, undefined);
});

test("undoing the last answer or acknowledging a correction keeps the earlier grade in a reopened round", async (t) => {
  const service = await library(t);
  const runId = await finishedRound(service);
  const finished = await runOf(service, runId);
  const [first, last] = finished.entries;
  await service.call("card.update", { deckId: "plain", cardId: first.card.id, patch: { prompt: "How does the Bridge pattern allow independent changes?" } });
  await service.call("review.undo", { runId });
  await service.call("review.get", { runId });
  assert.deepEqual((await runOf(service, runId)).entries[0].feedback, first.feedback);

  await service.call("review.answer", { runId, cardId: last.card.id, grade: 4 });
  await service.call("review.move", { runId, direction: 1 });
  await service.store.update((state) => { state.runs.find((run) => run.id === runId).entries[1].feedback.correctionPending = true; });
  await service.call("card.update", { deckId: "plain", cardId: first.card.id, patch: { prompt: "Why should the two parts of Bridge vary independently?" } });
  await service.call("review.correction.ack", { runId, deckId: "plain", cardId: last.card.id, entryIndex: 1 });
  const reopened = await service.call("review.get", { runId });
  assert.equal(reopened.card.id, last.card.id);
  assert.deepEqual((await runOf(service, runId)).entries[0].feedback, first.feedback);
});

test("review polling never replaces an unpinned snapshot while the question is being graded", async (t) => {
  const service = await library(t);
  const run = await service.call("review.start", { deckId: "plain", mode: "path", scope: [{ deckId: "plain", cardId: "o1" }], fresh: true });
  const before = (await runOf(service, run.id)).entries[0].card.prompt;
  await service.call("review.grading", { runId: run.id, deckId: "plain", cardId: "o1", taskId: "grading", entryIndex: 0 });
  await service.store.update((state) => { state.decks.find((deck) => deck.id === "plain").cards.find((card) => card.id === "o1").prompt = "What happened to Orchard's monitoring?"; });
  await service.call("review.get", { runId: run.id });
  assert.equal((await runOf(service, run.id)).entries[0].card.prompt, before);
});

test("a coach rewrite keeps a grading snapshot after the learner moves away", async (t) => {
  const service = await library(t);
  const run = await service.call("review.start", { deckId: "plain", mode: "path", scope: [{ deckId: "plain", cardId: "o1" }, { deckId: "plain", cardId: "f1" }], fresh: true });
  const stored = await runOf(service, run.id);
  const entryIndex = stored.entries.findIndex((entry) => entry.card.id === "o1");
  const before = stored.entries[entryIndex].card.rubric;
  await service.call("review.grading", { runId: run.id, deckId: "plain", cardId: "o1", taskId: "grading", entryIndex });
  if (run.card.id === "o1") await service.call("review.move", { runId: run.id, direction: 1 });
  await service.store.update((state) => applyCardContent(state, { deckId: "plain", cardId: "o1" }, { rubric: "Score how the proposal addresses the monitoring failure." }, "Coach rewrite", { keepAnswered: true }));
  const patched = (await runOf(service, run.id)).entries[entryIndex];
  assert.equal(patched.card.rubric, before);
  assert.equal(patched.keepSnapshot, true);
});

test("the first derived rubric of a legacy open question retains its recorded basis", () => {
  const card = { kind: "open", prompt: "What failed?", answer: "The alerting service failed.", rubric: "Names the failed service.", marks: 5 };
  // Previous releases stored the digest of the five-element substance tuple.
  const basis = createHash("sha256").update(JSON.stringify(JSON.stringify(["open", card.prompt, card.answer, [], null]))).digest("hex");
  const old = { ...card, autoRubric: { basis, criteria: criteria("alerting") } };
  assert.deepEqual(autoRubricOf(old), old.autoRubric.criteria);
  assert.equal(autoRubricOf(old, { ...card, answer: "The deployment failed." }), null);
});

test("AI repair refuses an already-grading question before asking the model", async (t) => {
  const service = await library(t);
  const assist = createAssistService();
  t.after(() => assist.dispose());
  const run = await service.call("review.start", { deckId: "plain", mode: "path", scope: [{ deckId: "plain", cardId: "o1" }], fresh: true });
  const ref = { deckId: "plain", cardId: "o1" };
  await service.call("review.grading", { ...ref, runId: run.id, entryIndex: 0, taskId: "grading" });
  const model = t.mock.fn(async () => JSON.stringify({ patch: { prompt: "Can Orchard recover?" }, reason: "Clearer prompt" }));
  await assert.rejects(assist.startAssist({}, { root: service.store.root, service: {
    store: service.store, complete: model, saveAssistResult: (args) => service.saveAssistResult(args),
  }, mode: "improve", ref, text: "Make it clearer", helpChoices: [], card: (await deckOf(service, "plain")).cards[2], deckTitle: "Bridge" }), /正在批改/);
  assert.equal(model.mock.callCount(), 0);
});

test("AI repair does not ask again if a grade starts during the first model call", async (t) => {
  const service = await library(t);
  const completed = Promise.withResolvers();
  const assist = createAssistService({ setTimer: () => undefined, clearTimer: () => completed.resolve() });
  t.after(() => assist.dispose());
  const run = await service.call("review.start", { deckId: "plain", mode: "path", scope: [{ deckId: "plain", cardId: "o1" }], fresh: true });
  const ref = { deckId: "plain", cardId: "o1" };
  let marked = false;
  const model = t.mock.fn(async () => {
    if (!marked) {
      marked = true;
      await service.call("review.grading", { ...ref, runId: run.id, entryIndex: 0, taskId: "grading" });
    }
    return JSON.stringify({ patch: { prompt: "Can Orchard recover?" }, reason: "Clearer prompt" });
  });
  const root = service.store.root;
  await assist.startAssist({}, { root, service: {
    store: service.store, complete: model, saveAssistResult: (args) => service.saveAssistResult(args),
  }, mode: "improve", ref, text: "Make it clearer", helpChoices: [], card: (await deckOf(service, "plain")).cards[2], deckTitle: "Bridge" });
  await completed.promise;
  assert.equal(model.mock.callCount(), 1);
  assert.equal(assist.assistView(root).tasks.at(-1).status, "failed");
  assert.match(assist.assistView(root).tasks.at(-1).message, /正在批改/);
});

const quizCard = (id, topic = "Bridge") => ({
  id,
  kind: "quiz",
  topic,
  objective: `Choose ${topic} benefit ${id}`,
  prompt: `Which statement describes ${topic} (${id})?`,
  answer: "Decouples abstraction from implementation",
  hint: "Focus on two independent axes.",
  explanation: "Abstraction and implementation evolve independently.",
  misconception: "Inheriting every pair.",
  options: [
    { id: "a", text: "Decouples abstraction from implementation", correct: true, explanation: "Correct." },
    { id: "b", text: "Merges both hierarchies into one class", correct: false, explanation: "Incorrect." },
    { id: "c", text: "Requires a static subclass for each pair", correct: false, explanation: "Incorrect." },
  ],
  citations: [{ sourceId: "case", quote: "Orchard Cold Chain stores fresh fruit" }],
});

async function startExamOnSummary(service, deckId, extraScope = null) {
  const startArgs = extraScope
    ? { mode: "exam", scope: extraScope, fresh: true }
    : { mode: "exam", deckId, fresh: true };
  let view = await service.call("review.start", startArgs);
  const runId = view.id;
  const total = view.total;
  for (let i = 0; i < total; i++) {
    await service.call("review.answer", { runId, cardId: view.card.id, selected: ["a"] });
    view = await service.call("review.move", { runId, direction: 1 });
  }
  const stored = await runOf(service, runId);
  assert.equal(stored.mode, "exam");
  assert.equal(stored.index, stored.entries.length, "exam reached its summary screen");
  assert.ok(!stored.closedAt && !stored.submittedAt, "exam is still unclosed and unsubmitted");
  return runId;
}

test("draft.publish and draft.publish.plan refuse edits and deletions while an exam sits on its summary screen, then succeed after exam.submit", async (t) => {
  const service = await library(t);
  await service.store.update((state) => {
    state.decks.push({ id: "exam-deck", title: "Exam Deck", course: "Cloud Native", cards: [quizCard("qz1"), quizCard("qz2")] });
  });
  const examId = await startExamOnSummary(service, "exam-deck");

  // 1. Card deletion must be blocked by plan, publish, and quick publish while exam is unsubmitted on summary screen.
  const editDelete = await service.call("deck.edit", { id: "exam-deck" });
  const savedDelete = await service.call("draft.save", { deck: { ...editDelete, cards: [editDelete.cards[1]] } });
  await assert.rejects(
    service.call("draft.publish.plan", { id: savedDelete.id, draftVersion: savedDelete.draftVersion }),
    /请先完成或结束练习/,
  );
  await assert.rejects(
    service.call("draft.publish", { id: savedDelete.id, draftVersion: savedDelete.draftVersion }),
    /请先完成或结束练习/,
  );
  await assert.rejects(
    service.call("draft.publish.quick", { id: savedDelete.id, draftVersion: savedDelete.draftVersion }),
    /请先完成或结束练习/,
  );
  assert.deepEqual((await deckOf(service, "exam-deck")).cards.map((c) => c.id), ["qz1", "qz2"], "deleted card was not removed");

  // 2. Direct write path (planned: true) blocks BOTH rejected.length === 0 and rejected.length > 0 branches.
  const editedQz1 = { ...editDelete.cards[0], prompt: "Edited prompt while exam is on summary screen?" };
  const savedNormal = await service.call("draft.save", {
    deck: { ...savedDelete, cards: [editedQz1, editDelete.cards[1]] },
  });
  await assert.rejects(
    service.call("draft.publish", {
      id: savedNormal.id,
      draftVersion: savedNormal.draftVersion,
      planned: true,
      publishDecision: { acceptedIds: ["qz1", "qz2"], rejectedIssues: {}, uncheckedIds: [] },
    }),
    /请先完成或结束练习/,
  );
  await assert.rejects(
    service.call("draft.publish", {
      id: savedNormal.id,
      draftVersion: savedNormal.draftVersion,
      planned: true,
      publishDecision: { acceptedIds: ["qz1"], rejectedIssues: { qz2: ["needs revision"] }, uncheckedIds: [] },
    }),
    /请先完成或结束练习/,
  );
  assert.equal((await deckOf(service, "exam-deck")).cards[0].prompt, quizCard("qz1").prompt, "live card was untouched");

  // 3. Submitting the exam succeeds without crashing and grades the live cards, after which draft.publish succeeds.
  const report = await service.call("exam.submit", { runId: examId });
  assert.equal(report.answered, 2);
  assert.equal(report.correct, 2);
  const closedExam = await runOf(service, examId);
  assert.ok(closedExam.closedAt && closedExam.submittedAt, "exam.submit sets both closedAt and submittedAt");

  const plan = await service.call("draft.publish.plan", { id: savedNormal.id, draftVersion: savedNormal.draftVersion });
  assert.equal(plan.expect.deckId, "exam-deck");
  const published = await service.call("draft.publish", { id: savedNormal.id, draftVersion: savedNormal.draftVersion });
  assert.equal(published.deckId, "exam-deck");
  assert.equal((await deckOf(service, "exam-deck")).cards[0].prompt, editedQz1.prompt);
});

test("multi-deck exam on summary screen blocks editing a touched deck until review.end closes it", async (t) => {
  const service = await library(t);
  await service.store.update((state) => {
    state.decks.push({ id: "deck-a", title: "Deck A", course: "Cloud Native", cards: [quizCard("qa1", "Adapter")] });
    state.decks.push({ id: "deck-b", title: "Deck B", course: "Cloud Native", cards: [quizCard("qb1", "Facade")] });
  });
  const examId = await startExamOnSummary(service, null, [
    { deckId: "deck-a", cardId: "qa1" },
    { deckId: "deck-b", cardId: "qb1" },
  ]);
  assert.equal((await runOf(service, examId)).deckId, null, "multi-deck exam identifies decks via entry.deckId");

  const editB = await service.call("deck.edit", { id: "deck-b" });
  const savedB = await service.call("draft.save", {
    deck: { ...editB, cards: [{ ...editB.cards[0], prompt: "Updated Facade question?" }] },
  });
  await assert.rejects(
    service.call("draft.publish.plan", { id: savedB.id, draftVersion: savedB.draftVersion }),
    /请先完成或结束练习/,
  );
  await service.call("review.end", { runId: examId });
  const published = await service.call("draft.publish", { id: savedB.id, draftVersion: savedB.draftVersion });
  assert.equal(published.deckId, "deck-b");
  assert.equal((await deckOf(service, "deck-b")).cards[0].prompt, "Updated Facade question?");
});

test("draft.publish on a finished-but-unclosed practice round preserves keepSnapshot, feedback, and reviewBefore across review.move(-1) and review.get", async (t) => {
  const service = await library(t);
  await service.store.update((state) => {
    state.decks.push({
      id: "mix",
      title: "Mixed",
      course: "Cloud Native",
      cards: [flash("m1"), quizCard("m2"), flash("m3"), flash("m4")],
    });
  });
  const started = await service.call("review.start", {
    deckId: "mix",
    mode: "path",
    scope: [
      { deckId: "mix", cardId: "m1" },
      { deckId: "mix", cardId: "m2" },
      { deckId: "mix", cardId: "m3" },
      { deckId: "mix", cardId: "m4" },
    ],
    fresh: true,
  });
  let shown = started;
  for (let i = 0; i < 4; i++) {
    const c = shown.card;
    if (c.kind === "quiz") {
      await service.call("review.answer", { runId: started.id, cardId: c.id, selected: ["a"] });
    } else {
      await service.call("review.reveal", { runId: started.id, cardId: c.id });
      await service.call("review.answer", { runId: started.id, cardId: c.id, grade: 4 });
    }
    shown = await service.call("review.move", { runId: started.id, direction: 1 });
  }
  const before = structuredClone(await runOf(service, started.id));
  assert.equal(before.index, 4);
  assert.ok(!before.closedAt);
  assert.ok(before.entries.every((e) => e.feedback && e.reviewBefore !== undefined), "every entry recorded feedback and reviewBefore");

  // Edit m1 (prompt changed), m2 (correct option flipped), delete m3, leave m4 unchanged.
  const edit = await service.call("deck.edit", { id: "mix" });
  const editedM1 = { ...edit.cards.find((c) => c.id === "m1"), prompt: "Why does Bridge split the two hierarchies (edited)?" };
  const origM2 = edit.cards.find((c) => c.id === "m2");
  const editedM2 = {
    ...origM2,
    options: origM2.options.map((o) => ({ ...o, correct: o.id === "b" })),
  };
  const untouchedM4 = edit.cards.find((c) => c.id === "m4");
  const saved = await service.call("draft.save", { deck: { ...edit, cards: [editedM1, editedM2, untouchedM4] } });
  const published = await service.call("draft.publish", { id: saved.id, draftVersion: saved.draftVersion });
  assert.equal(published.deckId, "mix");

  const afterPublish = await runOf(service, started.id);
  const byCard = (run, cardId) => run.entries.find((e) => e.card.id === cardId);
  assert.equal(byCard(afterPublish, "m1").keepSnapshot, true, "substantively edited flashcard is pinned");
  assert.equal(byCard(afterPublish, "m2").keepSnapshot, true, "edited quiz card is pinned");
  assert.equal(byCard(afterPublish, "m3").keepSnapshot, true, "removed card is pinned");
  assert.equal(byCard(afterPublish, "m4").keepSnapshot, undefined, "unchanged card is not pinned");

  // Step back into the round so runOpen(run) becomes true again, then trigger review.get reconciliation.
  await service.call("review.move", { runId: started.id, direction: -1 });
  await service.call("review.get", { runId: started.id });
  const afterStepBack = await runOf(service, started.id);
  for (const cid of ["m1", "m2", "m3", "m4"]) {
    assert.deepEqual(byCard(afterStepBack, cid).feedback, byCard(before, cid).feedback, `${cid} keeps recorded feedback`);
    assert.deepEqual(byCard(afterStepBack, cid).reviewBefore, byCard(before, cid).reviewBefore, `${cid} keeps reviewBefore`);
    assert.equal(byCard(afterStepBack, cid).previousVersions, undefined, `${cid} was not reset`);
  }
  assert.deepEqual(
    byCard(afterStepBack, "m2").card.options,
    byCard(before, "m2").card.options,
    "quiz whose answer key changed keeps its answered options snapshot",
  );
});

test("partial draft.publish (rejected.length > 0) on a finished-but-unclosed practice round pins only changed accepted cards", async (t) => {
  const service = await library(t);
  const runId = await finishedRound(service);
  const before = structuredClone(await runOf(service, runId));

  const edit = await service.call("deck.edit", { id: "plain" });
  const cards = edit.cards.map((c) => {
    if (c.id === "f1") return { ...c, prompt: "Partial-publish updated Bridge question?" };
    if (c.id === "f2") return { ...c, prompt: "" }; // structurally invalid -> rejected
    return c;
  });
  const saved = await service.call("draft.save", { deck: { ...edit, cards } });
  const published = await service.call("draft.publish", { id: saved.id, draftVersion: saved.draftVersion });
  assert.equal(published.rejected, 1);
  assert.equal(published.accepted, 2);

  const afterPublish = await runOf(service, runId);
  const entryF1 = afterPublish.entries.find((e) => e.card.id === "f1");
  const entryF2 = afterPublish.entries.find((e) => e.card.id === "f2");
  assert.equal(entryF1.keepSnapshot, true, "accepted changed card is pinned");
  assert.equal(entryF2.keepSnapshot, undefined, "rejected card kept its old live version so is not pinned");

  await service.call("review.move", { runId, direction: -1 });
  await service.call("review.get", { runId });
  const afterStepBack = await runOf(service, runId);
  assert.deepEqual(
    afterStepBack.entries.map((e) => e.feedback),
    before.entries.map((e) => e.feedback),
    "stepping back keeps every recorded grade",
  );
  assert.deepEqual(
    afterStepBack.entries.map((e) => e.reviewBefore),
    before.entries.map((e) => e.reviewBefore),
    "stepping back keeps reviewBefore intact",
  );
});
