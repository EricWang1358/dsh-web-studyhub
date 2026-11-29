import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StudyService } from "../lib/service.js";
import { importExample } from "../ui/json-prompts.js";

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), "study-slay-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const service = new StudyService(root);
  const draft = await service.call("draft.import", { text: importExample("mixed") });
  await service.call("draft.publish", { id: draft.id });
  return { service, deck: await service.call("deck.get", { id: draft.id }) };
}

test("slay skips current card and retries without grading, restores original state and links", async (t) => {
  const { service, deck } = await setup(t);
  const run = await service.call("review.start", { deckId: deck.id, mode: "flashcard" });
  const card = deck.cards.find((c) => c.id === run.card.id);
  const dependent = deck.cards.find((c) => c.id !== card.id);
  await service.call("card.link", { deckId: deck.id, cardId: dependent.id, requires: { deckId: deck.id, cardId: card.id } });
  const before = await service.store.read();
  const next = await service.call("card.slay", { runId: run.id, deckId: deck.id, cardId: card.id });
  assert.equal(next.total, run.total - 1);
  assert.notEqual(next.card?.id, card.id);
  let state = await service.store.read();
  const slain = state.decks.find((d) => d.systemKind === "slain");
  assert.equal(slain.archived, true);
  assert.equal(slain.cards[0].suspended, true);
  assert.deepEqual(state.attempts, before.attempts);
  assert.deepEqual(slain.cards[0].review, card.review);
  assert.equal(state.decks.find((d) => d.id === deck.id).cards.find((c) => c.id === dependent.id).requires[0].deckId, slain.id);
  await assert.rejects(service.call("review.start", { deckId: slain.id, mode: "due" }));
  await assert.rejects(service.call("deck.archive", { id: slain.id, archived: false }));
  await assert.rejects(service.call("deck.edit", { id: slain.id }));
  await assert.rejects(service.call("card.suspend", { deckId: slain.id, cardId: card.id, suspended: false }));
  await service.call("card.restore", { deckId: slain.id, cardId: card.id });
  state = await service.store.read();
  const restored = state.decks.find((d) => d.id === deck.id);
  assert.deepEqual(restored.cards.find((c) => c.id === card.id).review, card.review);
  assert.equal(restored.cards.find((c) => c.id === card.id).suspended, false);
  assert.equal(restored.cards.find((c) => c.id === dependent.id).requires[0].deckId, deck.id);
});

test("concurrent slays across decks use one workspace collection and repeat requests do not duplicate", async (t) => {
  const { service, deck } = await setup(t);
  const other = await service.call("draft.import", { text: importExample("flashcard") });
  await service.call("draft.publish", { id: other.id });
  await Promise.all([
    service.call("card.slay", { deckId: deck.id, cardId: deck.cards[0].id }),
    service.call("card.slay", { deckId: other.id, cardId: other.cards[0].id }),
  ]);
  await service.call("card.slay", { deckId: deck.id, cardId: deck.cards[0].id });
  const state = await service.store.read();
  assert.equal(state.decks.filter((d) => d.systemKind === "slain").length, 1);
  assert.equal(state.decks.find((d) => d.systemKind === "slain").cards.length, 2);
  const snapshot = await service.call("snapshot");
  assert.equal(snapshot.decks.find((d) => d.systemKind === "slain").count, 2);
});

test("slay synchronizes editing drafts and blocks stale saves from resurrecting cards", async (t) => {
  const { service, deck } = await setup(t);
  const stale = await service.call("deck.edit", { id: deck.id });
  const result = await service.call("card.slay", { deckId: deck.id, cardId: deck.cards[0].id });
  await assert.rejects(service.call("draft.save", { deck: stale }), /changed/);
  let state = await service.store.read();
  const draft = state.drafts.find((d) => d.id === stale.id);
  assert.equal(draft.cards.length, deck.cards.length - 1);
  await service.call("draft.publish", { id: draft.id, draftVersion: draft.draftVersion });
  await service.call("card.restore", { deckId: result.deckId, cardId: deck.cards[0].id });
  state = await service.store.read();
  assert.equal(state.decks.find((d) => d.id === deck.id).cards.length, deck.cards.length);
});

test("slaying final card completes review, preserves attempts and restores previous suspension", async (t) => {
  const { service } = await setup(t);
  const d = await service.call("draft.import", { text: importExample("flashcard") });
  await service.call("draft.publish", { id: d.id });
  const run = await service.call("review.start", { deckId: d.id, mode: "flashcard" });
  await service.call("review.reveal", { runId: run.id, cardId: run.card.id });
  await service.call("review.answer", { runId: run.id, cardId: run.card.id, grade: 1 });
  await service.call("card.suspend", { deckId: d.id, cardId: run.card.id, suspended: true });
  const before = await service.store.read();
  const next = await service.call("card.slay", { runId: run.id, deckId: d.id, cardId: run.card.id });
  assert.equal(next.complete, true);
  assert.equal(next.total, 0);
  let state = await service.store.read();
  assert.deepEqual(state.attempts, before.attempts);
  const slain = state.decks.find((d) => d.systemKind === "slain");
  await service.call("card.restore", { deckId: slain.id, cardId: run.card.id });
  state = await service.store.read();
  assert.equal(state.decks.find((x) => x.id === d.id).cards[0].suspended, true);
});

/** Two decks that each hold a question `q1` (card ids repeat across decks), both slain: two cards with one id in the one slay deck. */
async function twoSlainWithOneId(t, { dependent = false } = {}) {
  const { service, deck: a } = await setup(t);
  const b = await service.call("draft.import", { text: importExample("flashcard") });
  await service.call("draft.publish", { id: b.id });
  const bDeck = await service.call("deck.get", { id: b.id });
  const link = await service.call("draft.import", { text: importExample("flashcard") });
  await service.call("draft.publish", { id: link.id });
  await service.store.update((s) => {
    const [da, db, dc] = [a.id, b.id, link.id].map((id) => s.decks.find((d) => d.id === id));
    da.cards = [da.cards[0]];
    da.cards[0].id = "q1"; da.cards[0].prompt = "from deck A";
    db.cards[0].id = "q1"; db.cards[0].prompt = "from deck B";
    if (dependent) dc.cards[0].requires = [{ deckId: b.id, cardId: "q1" }];
  });
  await service.call("card.slay", { deckId: a.id, cardId: "q1" });
  await service.call("card.slay", { deckId: b.id, cardId: "q1" });
  const state = await service.store.read();
  const slay = state.decks.find((d) => d.systemKind === "slain");
  assert.deepEqual(slay.cards.map((c) => c.id + ":" + c.slain.deckId), ["q1:" + a.id, "q1:" + b.id], "set-up: two slain cards with one id");
  return { service, slay, aId: a.id, bId: b.id, cId: link.id, bDeck };
}
const promptsIn = (state, deckId) => state.decks.find((d) => d.id === deckId).cards.map((c) => c.prompt);

test("restoring one of two slain questions with the same id restores the one that came from the named deck", async (t) => {
  const { service, slay, aId, bId } = await twoSlainWithOneId(t);
  // The slay screen names the slay deck and the deck the question came from (the deck's own listing carries it); the undo of a slay names only the original deck.
  const listed = await service.call("deck.get", { id: slay.id });
  assert.deepEqual(listed.cards.map((c) => c.slain.deckId), [aId, bId]);
  const back = await service.call("card.restore", { deckId: slay.id, cardId: "q1", originDeckId: bId });
  assert.equal(back.deckId, bId);
  let state = await service.store.read();
  assert.deepEqual(promptsIn(state, bId), ["from deck B"], "deck B got its own question back");
  assert.deepEqual(promptsIn(state, slay.id), ["from deck A"], "deck A's question is still slain");
  await service.call("card.restore", { deckId: aId, cardId: "q1" });
  state = await service.store.read();
  assert.deepEqual(promptsIn(state, aId), ["from deck A"], "naming the original deck alone also picks that deck's question");
  assert.deepEqual(promptsIn(state, slay.id), []);
});

test("restoring a slain question by id alone refuses when two slain questions share the id, and works when one does", async (t) => {
  const { service, slay, aId, bId } = await twoSlainWithOneId(t);
  for (const args of [{ deckId: slay.id, cardId: "q1" }, { cardId: "q1" }])
    await assert.rejects(service.call("card.restore", args), /斩题组里有不止一道/, "no origin and a shared id: refuse instead of restoring the first");
  const state = await service.store.read();
  assert.deepEqual(promptsIn(state, slay.id), ["from deck A", "from deck B"], "nothing moved");
  assert.deepEqual(promptsIn(state, aId), []);
  assert.deepEqual(promptsIn(state, bId), []);
  await service.call("card.restore", { deckId: slay.id, cardId: "q1", originDeckId: aId });
  const alone = await service.call("card.restore", { cardId: "q1" });
  assert.equal(alone.deckId, bId, "with one slain question left the id alone names it, as before");
});

const linkOf = (state, deckId) => state.decks.find((d) => d.id === deckId).cards[0].requires[0];

test("two slain questions with the same id: each restore takes back its own prerequisite links, in either order", async (t) => {
  for (const first of ["a", "b"]) {
    const { service, slay, aId, bId, cId } = await twoSlainWithOneId(t, { dependent: true });
    // Deck C's question needs deck B's q1 (a link across decks), so nothing but the note the slay wrote says whose link it is.
    assert.deepEqual(linkOf(await service.store.read(), cId), { deckId: slay.id, cardId: "q1", slainFrom: bId }, "set-up: the slay noted the deck the question left");
    const [one, other] = first === "a" ? [aId, bId] : [bId, aId];
    await service.call("card.restore", { deckId: slay.id, cardId: "q1", originDeckId: one });
    let ref = linkOf(await service.store.read(), cId);
    if (one === aId) assert.deepEqual(ref, { deckId: slay.id, cardId: "q1", slainFrom: bId }, "restoring deck A's question leaves the link to deck B's alone");
    else assert.deepEqual(ref, { deckId: bId, cardId: "q1" }, "restoring deck B's question takes its link back at once, with deck A's still slain");
    await service.call("card.restore", { deckId: slay.id, cardId: "q1", originDeckId: other });
    ref = linkOf(await service.store.read(), cId);
    assert.deepEqual(ref, { deckId: bId, cardId: "q1" }, `restored ${first} first: the link ends on deck B's question, never on deck A's`);
  }
});

test("links moved by a slay made before the origin was noted: a deck's own link follows its question, another deck's waits for the last restore", async (t) => {
  const { service, slay, aId, bId, cId } = await twoSlainWithOneId(t, { dependent: true });
  await service.store.update((s) => {
    // As the older code left them: no note on the link. Deck B also holds a question of its own that needs its q1.
    delete s.decks.find((d) => d.id === cId).cards[0].requires[0].slainFrom;
    s.decks.find((d) => d.id === bId).cards.push({ ...structuredClone(s.decks.find((d) => d.id === cId).cards[0]), id: "b-own", requires: [{ deckId: slay.id, cardId: "q1" }] });
  });
  await service.call("card.restore", { deckId: slay.id, cardId: "q1", originDeckId: bId });
  let state = await service.store.read();
  assert.deepEqual(state.decks.find((d) => d.id === bId).cards.find((c) => c.id === "b-own").requires, [{ deckId: bId, cardId: "q1" }], "the link held by deck B's own question follows deck B's q1");
  assert.deepEqual(linkOf(state, cId), { deckId: slay.id, cardId: "q1" }, "a third deck's link cannot be told apart while deck A's q1 is still slain: it is not guessed");
  await service.call("card.restore", { deckId: slay.id, cardId: "q1", originDeckId: aId });
  state = await service.store.read();
  assert.equal(linkOf(state, cId).deckId, aId, "with one slain question left, the remaining link goes with it, as it did before");
});
