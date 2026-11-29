import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StudyService } from "../lib/service.js";

const makeCard = (id, overrides = {}) => ({
  id,
  kind: "flashcard",
  topic: "Shared Topic",
  objective: "Understand the rule",
  prompt: "What does invariant X require?",
  answer: "It requires both deckId and cardId.",
  hint: "Check the scope key.",
  explanation: "Cards in different decks can share the same cardId.",
  misconception: "Assuming cardId is globally unique.",
  citations: [],
  ...overrides,
});

const makePlan = (label) => ({
  diagnosis: `Diagnosis for ${label}`,
  transfer: `Transfer rule for ${label}`,
  rungs: [
    { lesson: `${label} lesson 1`, check: `${label} check 1?`, answer: `${label} ref 1` },
    { lesson: `${label} lesson 2`, check: `${label} check 2?`, answer: `${label} ref 2` },
  ],
});

async function setupMixedDeckRun(t, { identicalContent = true } = {}) {
  const root = await mkdtemp(join(tmpdir(), "study-teaching-deck-1839-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  let planCalls = 0;
  let customComplete = null;
  const service = new StudyService(root, {
    complete: async (sys, prompt) => {
      if (customComplete) return customComplete(sys, prompt);
      const parsed = JSON.parse(prompt);
      if (parsed.learnerAnswer) {
        return JSON.stringify({ passed: true, feedback: "Good step" });
      }
      planCalls += 1;
      return JSON.stringify(makePlan(`plan-${planCalls}`));
    },
  });

  await service.store.update((s) => {
    s.decks.push(
      {
        id: "deck-a",
        title: "Deck A",
        cards: [makeCard("q1")],
      },
      {
        id: "deck-b",
        title: "Deck B",
        cards: [
          identicalContent
            ? makeCard("q1")
            : makeCard("q1", {
              topic: "Deck B Topic",
              prompt: "What does Deck B require?",
              answer: "Deck B answer.",
            }),
        ],
      },
    );
  });

  const started = await service.call("review.start", {
    mode: "path",
    scope: [
      { deckId: "deck-a", cardId: "q1" },
      { deckId: "deck-b", cardId: "q1" },
    ],
    fresh: true,
  });

  const idxA = started.navigation.findIndex((n) => n.deckId === "deck-a" && n.cardId === "q1");
  const idxB = started.navigation.findIndex((n) => n.deckId === "deck-b" && n.cardId === "q1");
  assert.notEqual(idxA, -1, "deck-a/q1 is in the mixed-deck run");
  assert.notEqual(idxB, -1, "deck-b/q1 is in the mixed-deck run");
  assert.notEqual(idxA, idxB, "deck-a/q1 and deck-b/q1 occupy distinct positions");

  // Answer both cards so guided teaching can be started on either entry.
  await service.call("review.move", { runId: started.id, index: idxA });
  await service.call("review.reveal", { runId: started.id, cardId: "q1" });
  await service.call("review.answer", { runId: started.id, cardId: "q1", grade: 4 });

  await service.call("review.move", { runId: started.id, index: idxB });
  await service.call("review.reveal", { runId: started.id, cardId: "q1" });
  await service.call("review.answer", { runId: started.id, cardId: "q1", grade: 4 });

  await service.call("review.move", { runId: started.id, index: idxA });

  return {
    service,
    runId: started.id,
    idxA,
    idxB,
    getPlanCalls: () => planCalls,
    setComplete: (fn) => { customComplete = fn; },
  };
}

test("#1839: mixed-deck teaching sessions stay isolated by deckId even when cards share id and content", async (t) => {
  const { service, runId, idxA, idxB, getPlanCalls } = await setupMixedDeckRun(t, { identicalContent: true });

  // Start guided teaching on deck-a/q1.
  const teachA = await service.call("teach.start", { runId, mode: "understanding" });
  assert.equal(getPlanCalls(), 1);
  assert.equal(teachA.lesson, "plan-1 lesson 1");

  const storedAfterA = (await service.store.read()).teaching.find((item) => item.id === teachA.id);
  assert.equal(storedAfterA.origin_deck_id, "deck-a", "startTeaching persists origin_deck_id");

  // At deck-a/q1, reviewView shows deck-a's teaching.
  const viewA = await service.call("review.get", { runId });
  assert.equal(viewA.deckId, "deck-a");
  assert.equal(viewA.teaching?.id, teachA.id);

  // Moving to deck-b/q1 MUST NOT leak deck-a's teaching.
  const viewB = await service.call("review.move", { runId, index: idxB });
  assert.equal(viewB.deckId, "deck-b");
  assert.equal(viewB.teaching, null, "deck-b/q1 must not inherit deck-a/q1 teaching");

  // Starting guided teaching on deck-b/q1 creates an independent session with origin_deck_id: 'deck-b'.
  const teachB = await service.call("teach.start", { runId, mode: "understanding" });
  assert.equal(getPlanCalls(), 2, "deck-b/q1 generates its own teaching session");
  assert.notEqual(teachB.id, teachA.id);
  assert.equal(teachB.lesson, "plan-2 lesson 1");

  const storedAfterB = (await service.store.read()).teaching.find((item) => item.id === teachB.id);
  assert.equal(storedAfterB.origin_deck_id, "deck-b");

  // Both sessions coexist and resume independently on navigation and cached teach.start.
  const backToA = await service.call("review.move", { runId, index: idxA });
  assert.equal(backToA.teaching?.id, teachA.id);
  assert.equal((await service.call("teach.start", { runId, mode: "understanding" })).id, teachA.id);
  assert.equal(getPlanCalls(), 2, "cached teach.start on deck-a/q1 avoids model call");

  const backToB = await service.call("review.move", { runId, index: idxB });
  assert.equal(backToB.teaching?.id, teachB.id);
  assert.equal((await service.call("teach.start", { runId, mode: "understanding" })).id, teachB.id);
  assert.equal(getPlanCalls(), 2, "cached teach.start on deck-b/q1 avoids model call");

  // A same-deck tail-retry of deck-a/q1 still matches deck-a's teaching (not deck-b's).
  let retryIdx;
  await service.store.update((s) => {
    const run = s.runs.find((r) => r.id === runId);
    const origA = run.entries[idxA];
    retryIdx = run.entries.length;
    run.entries.push({ ...structuredClone(origA), retry: true });
  });
  const retryView = await service.call("review.move", { runId, index: retryIdx });
  assert.equal(retryView.deckId, "deck-a");
  assert.equal(retryView.retry, true);
  assert.equal(retryView.teaching?.id, teachA.id, "tail-retry of deck-a/q1 resumes deck-a teaching");
});

test("#1839: origin() and checkSnapshot() reject mismatched deckId with teaching-review-changed", async (t) => {
  const { service, runId, idxA, getPlanCalls, setComplete } = await setupMixedDeckRun(t, { identicalContent: true });

  // Passing a mismatched deckId to teach.start fails immediately before calling the model.
  await assert.rejects(
    () => service.call("teach.start", { runId, cardId: "q1", deckId: "deck-b", mode: "understanding" }),
    { code: "teaching-review-changed" },
  );
  assert.equal(getPlanCalls(), 0);

  // Mid-flight deck swap (identical card.id and identical content) is caught before persisting.
  let release;
  const reached = Promise.withResolvers();
  setComplete(async () => {
    reached.resolve();
    await new Promise((resolve) => { release = resolve; });
    return JSON.stringify(makePlan("mid-flight"));
  });
  const pending = service.call("teach.start", { runId, mode: "understanding" });
  await reached.promise;
  await service.store.update((s) => {
    const run = s.runs.find((r) => r.id === runId);
    run.entries[idxA].deckId = "deck-b";
  });
  release();
  await assert.rejects(pending, { code: "teaching-review-changed" });
  assert.equal((await service.store.read()).teaching.length, 0, "mid-flight deck change must not persist");

  // Restore deck-a, start teaching normally, then mutate origin entry's deckId and verify teach.answer rejects.
  setComplete(null);
  await service.store.update((s) => {
    const run = s.runs.find((r) => r.id === runId);
    run.entries[idxA].deckId = "deck-a";
  });
  const teachA = await service.call("teach.start", { runId, mode: "understanding" });
  await service.store.update((s) => {
    const run = s.runs.find((r) => r.id === runId);
    run.entries[idxA].deckId = "deck-b";
  });
  await assert.rejects(
    () => service.call("teach.answer", { id: teachA.id, stepIndex: 0, answer: "My answer" }),
    { code: "teaching-review-changed" },
  );
});

test("#1839: legacy teaching sessions without origin_deck_id stay readable on their own deck without leaking across decks", async (t) => {
  const { service, runId, idxA, idxB } = await setupMixedDeckRun(t, { identicalContent: true });

  // Create a session on deck-a/q1, then strip origin_deck_id to simulate a pre-upgrade stored record.
  const teachA = await service.call("teach.start", { runId, mode: "understanding" });
  await service.store.update((s) => {
    const stored = s.teaching.find((item) => item.id === teachA.id);
    delete stored.origin_deck_id;
  });

  // Legacy session still shows and accepts answers on its own origin deck-a/q1.
  const viewA = await service.call("review.get", { runId });
  assert.equal(viewA.teaching?.id, teachA.id);
  const progressed = await service.call("teach.answer", { id: teachA.id, stepIndex: 0, answer: "Checked" });
  assert.equal(progressed.index, 1);

  // Moving to deck-b/q1 MUST NOT leak the legacy session from deck-a/q1.
  const viewB = await service.call("review.move", { runId, index: idxB });
  assert.equal(viewB.deckId, "deck-b");
  assert.equal(viewB.teaching, null, "legacy session at deck-a index must not leak onto deck-b");

  // Starting teaching on deck-b/q1 creates a new session, while deck-a/q1 keeps its legacy session.
  const teachB = await service.call("teach.start", { runId, mode: "understanding" });
  assert.notEqual(teachB.id, teachA.id);
  assert.equal((await service.call("review.move", { runId, index: idxA })).teaching?.id, teachA.id);
  assert.equal((await service.call("review.move", { runId, index: idxB })).teaching?.id, teachB.id);

  // Legacy session (no origin_deck_id) on a tail retry: the deck of run.entries[origin_index] decides, so a retry of deck-a/q1 gets
  // deck-a's session and a retry of deck-b/q1 does not.
  await service.call("review.move", { runId, index: idxA });
  const retryIdx = {};
  await service.store.update((s) => {
    const run = s.runs.find((r) => r.id === runId);
    for (const [name, i] of [["a", idxA], ["b", idxB]]) {
      retryIdx[name] = run.entries.length;
      run.entries.push({ ...structuredClone(run.entries[i]), retry: true });
    }
  });
  const retryA = await service.call("review.move", { runId, index: retryIdx.a });
  assert.equal(retryA.deckId, "deck-a");
  assert.equal(retryA.teaching?.id, teachA.id, "legacy session: tail retry of the same deck gets the same teaching id");
  const retryB = await service.call("review.move", { runId, index: retryIdx.b });
  assert.equal(retryB.deckId, "deck-b");
  assert.equal(retryB.teaching?.id, teachB.id, "legacy session: deck-a's session does not leak onto a deck-b retry");

  // Single-deck legacy run (entries inherit run.deckId) also continues to work smoothly.
  const singleRun = await service.call("review.start", { deckId: "deck-a", mode: "flashcard", fresh: true });
  await service.call("review.reveal", { runId: singleRun.id, cardId: "q1" });
  await service.call("review.answer", { runId: singleRun.id, cardId: "q1", grade: 4 });
  const singleTeach = await service.call("teach.start", { runId: singleRun.id, mode: "understanding" });
  await service.store.update((s) => {
    const stored = s.teaching.find((item) => item.id === singleTeach.id);
    delete stored.origin_deck_id;
  });
  const singleView = await service.call("review.get", { runId: singleRun.id });
  assert.equal(singleView.teaching?.id, singleTeach.id);
});

test("#1839: reviewView vote isolates s.feedback by deckId while preserving legacy feedback without deckId", async (t) => {
  const { service, runId, idxA, idxB } = await setupMixedDeckRun(t, { identicalContent: false });

  // Thumbs-down on deck-a/q1 must show on deck-a/q1 and NOT bleed onto deck-b/q1.
  await service.call("coach.feedback", {
    deckId: "deck-a",
    cardId: "q1",
    vote: "down",
    rewriteVia: "assist",
    tags: ["stem-vague"],
  });

  const viewA = await service.call("review.move", { runId, index: idxA });
  assert.deepEqual(viewA.vote, { vote: "down", tags: ["stem-vague"] });

  const viewB = await service.call("review.move", { runId, index: idxB });
  assert.equal(viewB.vote, null, "deck-a/q1 vote must not bleed onto deck-b/q1");

  // Thumbs-up on deck-b/q1 shows independently on deck-b/q1 without overwriting deck-a/q1's view.
  await service.call("coach.feedback", {
    deckId: "deck-b",
    cardId: "q1",
    vote: "up",
  });
  assert.deepEqual((await service.call("review.move", { runId, index: idxB })).vote, { vote: "up", tags: [] });
  assert.deepEqual((await service.call("review.move", { runId, index: idxA })).vote, { vote: "down", tags: ["stem-vague"] });

  // Legacy feedback record without deckId still falls back cleanly.
  await service.store.update((s) => {
    s.feedback = [{ id: "legacy-fb-1", cardId: "q1", vote: "down", tags: ["bad-options"], at: new Date().toISOString() }];
  });
  assert.deepEqual(
    (await service.call("review.move", { runId, index: idxA })).vote,
    { vote: "down", tags: ["bad-options"] },
  );
  assert.deepEqual(
    (await service.call("review.move", { runId, index: idxB })).vote,
    { vote: "down", tags: ["bad-options"] },
  );
});

test("#1839: a repeated thumbs-down on the same card id in another deck within ten minutes is not folded into the first deck's record", async (t) => {
  const { service, runId, idxA, idxB } = await setupMixedDeckRun(t, { identicalContent: false });

  await service.call("coach.feedback", { deckId: "deck-a", cardId: "q1", vote: "down", rewriteVia: "assist", tags: ["stem-vague"] });
  await service.call("coach.feedback", { deckId: "deck-b", cardId: "q1", vote: "down", rewriteVia: "assist", tags: ["bad-options"] });

  const { feedback } = await service.store.read();
  assert.equal(feedback.length, 2, "one record per deck, not one folded record");
  assert.deepEqual(feedback.map((f) => [f.deckId, f.tags]), [["deck-a", ["stem-vague"]], ["deck-b", ["bad-options"]]]);

  assert.deepEqual((await service.call("review.move", { runId, index: idxB })).vote, { vote: "down", tags: ["bad-options"] });
  assert.deepEqual((await service.call("review.move", { runId, index: idxA })).vote, { vote: "down", tags: ["stem-vague"] });

  // A further tap in the same deck within ten minutes still refines that deck's own record.
  await service.call("coach.feedback", { deckId: "deck-a", cardId: "q1", vote: "down", rewriteVia: "assist", tags: ["bad-options"] });
  const after = (await service.store.read()).feedback;
  assert.equal(after.length, 2);
  assert.deepEqual(after.find((f) => f.deckId === "deck-a").tags, ["stem-vague", "bad-options"]);
  assert.deepEqual(after.find((f) => f.deckId === "deck-b").tags, ["bad-options"]);
});

test("#1839: a legacy feedback record without deckId is still refined by a same-card tap", async (t) => {
  const { service, runId, idxA } = await setupMixedDeckRun(t, { identicalContent: false });
  await service.store.update((s) => {
    s.feedback = [{ id: "legacy-fb-2", cardId: "q1", vote: "down", tags: ["stem-vague"], at: new Date().toISOString() }];
  });
  await service.call("coach.feedback", { deckId: "deck-a", cardId: "q1", vote: "down", rewriteVia: "assist", tags: ["bad-options"] });
  const { feedback } = await service.store.read();
  assert.equal(feedback.length, 1, "a legacy record without deckId keeps merging as before");
  assert.deepEqual((await service.call("review.move", { runId, index: idxA })).vote, { vote: "down", tags: ["stem-vague", "bad-options"] });
});
