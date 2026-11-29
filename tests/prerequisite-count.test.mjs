/* 前置题的数目 (标生词 builds two layers: a check question can need one more below it). The strip's number, its list, the round
   it starts, that round's title and its 「x / N」 are one number. */
import test from "node:test";
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { StudyService } from "../lib/service.js";
import { runTitle } from "../lib/run-title.js";
import { privateRoot } from "./helpers/model-family-baseline.mjs";

const EVIDENCE = "A data link layer frame carries hardware addresses between neighbouring devices on one local network.";
const card = (id, extra = {}) => ({
  id, kind: "flashcard", topic: `topic ${id}`, objective: `objective ${id}`, prompt: `prompt of ${id}?`, answer: `answer of ${id}`,
  hint: "hint", explanation: "explanation", misconception: "misconception", citations: [{ sourceId: "src", quote: EVIDENCE }], ...extra,
});
const needs = (...ids) => ({ requires: ids.map((cardId) => ({ deckId: "d", cardId })) });

/* main ← http ← tcp ← link
        ← json                    (two layers under main, and one more below tcp as a second 标生词 pass can leave) */
const CHAIN = () => [
  card("link"), card("tcp", needs("link")), card("http", needs("tcp")), card("json"), card("main", needs("http", "json")),
];

async function library(t, cards = CHAIN(), seed) {
  const root = await privateRoot(t, "prereq-count-");
  const service = new StudyService(root, {});
  t.after(async () => {
    await service.dispose();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  await service.store.update((state) => {
    state.sources.push({ id: "src", title: "Networks", text: EVIDENCE });
    state.decks.push({ id: "d", title: "Networks", course: "Networks", cards });
    seed?.(state);
  });
  return service;
}
const openMain = (service) => service.call("review.start", { mode: "path", fresh: true, scope: [{ deckId: "d", cardId: "main" }] })
  // The path puts main's unlearned prerequisites in front of it; the question under test is main itself.
  .then(async (run) => {
    const state = await service.store.read();
    const at = state.runs.find((item) => item.id === run.id).entries.findIndex((entry) => entry.card.id === "main");
    return service.call("review.move", { runId: run.id, index: at });
  });
const practise = (service, origin, refs, extra = {}) => service.call("review.start", {
  mode: "path", fresh: true, returnTo: origin.id, scope: refs.map(({ deckId, cardId }) => ({ deckId, cardId })), ...extra,
});
const roundIds = async (service, run) => (await service.store.read()).runs.find((item) => item.id === run.id).entries.map((entry) => entry.card.id);

test("the question lists every prerequisite down its chain, foundations first, and the round they start has exactly those", async (t) => {
  const service = await library(t);
  const view = await openMain(service);
  assert.equal(view.card.id, "main");
  assert.deepEqual(view.prerequisites.map((p) => p.cardId), ["link", "tcp", "http", "json"]);

  const round = await practise(service, view, view.prerequisites);
  assert.equal(round.total, view.prerequisites.length);
  assert.equal(round.title, "前置题 · 4 道");
  assert.deepEqual((await roundIds(service, round)).sort(), ["http", "json", "link", "tcp"]);
});

test("a prerequisite round's title counts the questions in the round, including the ones pulled in below what was picked", async (t) => {
  const service = await library(t);
  const view = await openMain(service);
  // A caller that names only the two direct ones (错题本's 先练前置题, the main conversation): the unlearned ones below come along.
  const round = await practise(service, view, [{ deckId: "d", cardId: "http" }, { deckId: "d", cardId: "json" }]);
  assert.equal(round.total, 4);
  assert.equal(round.title, "前置题 · 4 道");
});

test("「只练这一道」 asks that one question, even with unlearned prerequisites below it", async (t) => {
  const service = await library(t);
  const view = await openMain(service);
  const round = await practise(service, view, [{ deckId: "d", cardId: "http" }], { scopeOnly: true });
  assert.deepEqual(await roundIds(service, round), ["http"]);
  assert.equal(round.title, "前置题 · 1 道");
});

test("a prerequisite no round can ask (suspended, or in an archived deck) is not counted, nor is what only it reaches", async (t) => {
  const service = await library(t, [
    card("link"), card("tcp", { ...needs("link"), suspended: true }), card("json"),
    card("main", { requires: [{ deckId: "d", cardId: "tcp" }, { deckId: "d", cardId: "json" }, { deckId: "old", cardId: "gone" }, { deckId: "d", cardId: "deleted" }] }),
  ], (state) => state.decks.push({ id: "old", title: "Old", course: "Networks", archived: true, cards: [card("gone")] }));
  const view = await openMain(service);
  assert.deepEqual(view.prerequisites.map((p) => p.cardId), ["json"]);
  const round = await practise(service, view, view.prerequisites);
  assert.equal(round.total, 1);
});

test("a prerequisite reached by two routes is counted once, and a looping link never counts the question itself", async (t) => {
  const service = await library(t, [
    card("base", needs("main")), card("left", needs("base")), card("right", needs("base")), card("main", needs("left", "right")),
  ]);
  const view = await openMain(service);
  assert.deepEqual(view.prerequisites.map((p) => p.cardId), ["base", "left", "right"]);
});

test("two decks with the same question ids stay two questions, down the whole chain", async (t) => {
  const service = await library(t, [card("a"), card("main", { requires: [{ deckId: "other", cardId: "a" }, { deckId: "d", cardId: "a" }] })],
    (state) => state.decks.push({ id: "other", title: "Other", course: "Networks", cards: [card("base"), card("a", needs("base"))] }));
  // card "a" of deck "other" needs "base" of deck "d" by its own link, which is not there: the same id in "other" is not taken for it.
  const view = await openMain(service);
  assert.deepEqual(view.prerequisites.map((p) => `${p.deckId}/${p.cardId}`), ["other/a", "d/a"]);
});

test("the card's own link list (card.get) still names only the direct links, which are the ones that can be removed", async (t) => {
  const service = await library(t);
  const got = await service.call("card.get", { deckId: "d", cardId: "main" });
  assert.deepEqual(got.prerequisites.map((p) => p.cardId), ["http", "json"]);
});

test("round titles count questions, not what was picked, and a tail re-ask is not a second question", () => {
  const state = { decks: [{ id: "coach", systemKind: "coach", title: "为你定制" }], workflowSessions: [] };
  const entries = [{}, {}, {}, {}, {}, { retry: true }];
  const refs = (deckId) => ["a", "b", "c"].map((cardId) => ({ deckId, cardId }));
  assert.equal(runTitle(state, { mode: "path", scope: refs("coach"), entries }), "为你定制 · 5 题");
  assert.equal(runTitle(state, { mode: "path", scope: refs("d"), entries }), "所选 5 道题");
  assert.equal(runTitle(state, { mode: "path", scope: refs("d"), entries, purpose: "inbox" }), "信箱 · 5 道");
});
