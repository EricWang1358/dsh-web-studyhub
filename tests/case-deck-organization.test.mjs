/* #1449 item 10: a case-study deck (案例分析题组) is tied to its case text, hidden cues and rubric. Merging it into another deck, merging another deck into it
   or splitting it by topic loses that tie for good (the source deck is deleted, no undo). Every way to a merge or a split treats it the same: the back end
   refuses with words a learner can read, the AI 整理 never proposes it, the pickers do not offer it, and the deck page says why instead of showing the buttons. */
import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StudyService } from "../lib/service.js";
import { targetOf } from "../lib/contexts/generation/generate/request.js";
import { localizeAppMessage } from "../lib/application-messages.js";
import { documentCandidates } from "../lib/coverage-state.js";
import { loadUi } from "./helpers/ui-module.mjs";
import { inApp } from "./helpers/fake-app.mjs";

const m = await loadUi(`
  export { default as Manage } from './ui/Manage.jsx';
  export { default as Ingest } from './ui/Ingest.jsx';
  export { partTargets } from './ui/DraftPart.jsx';
  export { deckEntries, deckChoices } from './ui/deck-picker-entries.js';
  export { setUiLanguage } from './ui/i18n.js';
  export { importExample } from './ui/json-prompts.js';
  export { AppContext } from './ui/app/app-context.js';
  export { StudyServicesContext } from './ui/study-context.jsx';
`);

const card = (id, topic, extra = {}) => ({ id, topic, kind: "flashcard", prompt: `Question ${id}?`, answer: id, ...extra });
const openCard = (id, topic, sourceId) => card(id, topic, { kind: "open", objective: `Explain ${topic}.`, hint: "Read the context.",
  explanation: "The evidence describes the actors and their setting.", misconception: "This happens in another setting.",
  citations: [{ sourceId, quote: sourceId === "case-harbor" ? "Harbor ships freight." : "Orchard stores fruit." }],
  rubric: "Full marks for naming the alerting service.", marks: 4,
  rubricCriteria: [{ id: "c1", label: "Alerting", marks: 4, descriptor: "Names the alerting service.", keyPoints: ["alerting"] }] });
const caseDeck = (id, title, extra = {}) => ({ id, title, course: "Cloud Native", format: "case-study",
  case: { sourceId: `case-${id}`, title, totalMarks: 8, origin: "imported", language: "English", cues: [], ...extra },
  cards: [openCard(`${id}-1`, "monitoring", `case-${id}`), openCard(`${id}-2`, "storage", `case-${id}`)] });
const plainDeck = (id, title) => ({ id, title, course: "Cloud Native", cards: [card(`${id}-1`, "bridge"), card(`${id}-2`, "adapter")] });

async function library(t, options = {}) {
  const root = await mkdtemp(join(tmpdir(), "study-case-organize-"));
  const service = new StudyService(root, options);
  t.after(async () => { service.dispose(); await rm(root, { recursive: true, force: true }); });
  await service.store.update((state) => {
    state.sources.push({ id: "case-orchard", title: "Case A", text: "Orchard stores fruit.", courses: ["Cloud Native"] });
    state.sources.push({ id: "case-harbor", title: "Case B", text: "Harbor ships freight.", courses: ["Cloud Native"] });
    state.decks.push(plainDeck("plain", "Bridge"), plainDeck("plain2", "Bridge, second set"), caseDeck("orchard", "Orchard case"), caseDeck("harbor", "Harbor case"));
  });
  return service;
}
const decksOf = async (service) => (await service.store.read()).decks;
const ids = (decks) => decks.map((deck) => deck.id);

test("the back end refuses to merge a case deck into another deck, to merge a deck into it, or to split it", async (t) => {
  const service = await library(t);
  const before = structuredClone(await decksOf(service));
  const refusal = /案例分析题组/;
  await assert.rejects(service.call("deck.merge", { sourceIds: ["orchard"], targetId: "harbor" }), refusal, "case A into case B");
  await assert.rejects(service.call("deck.merge", { sourceIds: ["orchard"], targetId: "plain" }), refusal, "a case deck into an ordinary one");
  await assert.rejects(service.call("deck.merge", { sourceIds: ["plain2"], targetId: "orchard" }), refusal, "an ordinary deck into a case deck");
  await assert.rejects(service.call("deck.split", { id: "orchard", title: "Orchard storage", topics: ["storage"] }), refusal, "split by topic");
  assert.deepEqual(await decksOf(service), before, "nothing was moved, deleted or created");
  // The words are the learner's, in both languages.
  const message = await service.call("deck.merge", { sourceIds: ["orchard"], targetId: "plain" }).catch((error) => error.message);
  assert.doesNotMatch(message, /isCaseDeck|case-study|format/);
  assert.match(localizeAppMessage(message, "en"), /^[A-Za-z]/, "an English interface gets an English sentence");
  // Ordinary decks still merge and split, and a case deck can still be reordered.
  await service.call("deck.reorder", { ids: ["harbor", "orchard", "plain2", "plain"] });
  assert.deepEqual(ids(await decksOf(service)), ["harbor", "orchard", "plain2", "plain"]);
  await service.call("deck.merge", { sourceIds: ["plain2"], targetId: "plain" });
  assert.deepEqual(ids(await decksOf(service)), ["harbor", "orchard", "plain"]);
});

test("the AI 整理 suggestion never sees a case deck and drops a proposal that names one", async (t) => {
  let submitted;
  const service = await library(t, { completeLight: async (_system, prompt) => {
    submitted = JSON.parse(prompt);
    return JSON.stringify({ proposals: [
      { targetId: "orchard", sourceIds: ["harbor"], reason: "Both are cases about cold chains." },
      { targetId: "plain", sourceIds: ["orchard"], reason: "Same course." },
      { targetId: "plain", sourceIds: ["plain2"], reason: "Two sets about the same pattern." },
    ] });
  } });
  const result = await service.call("deck.merge.suggest", { course: "Cloud Native" });
  assert.deepEqual(submitted.decks.map((deck) => deck.id).sort(), ["plain", "plain2"], "the model is told about ordinary decks only");
  assert.deepEqual(result.proposals.map((proposal) => [proposal.targetId, ...proposal.sourceIds]), [["plain", "plain2"]]);
});

test("a case deck cannot be the target of an import or of a generation run that merges into a deck", async (t) => {
  const service = await library(t);
  await assert.rejects(service.call("draft.import", { text: m.importExample("quiz"), mergeTargetId: "orchard" }), /案例分析题组/);
  const asked = (target) => ({ a: { mergeTargetId: target }, s: { decks: [plainDeck("plain", "Bridge"), caseDeck("orchard", "Orchard case")] }, request: {}, publishTarget: false });
  assert.equal(targetOf(asked("plain")).id, "plain");
  assert.throws(() => targetOf(asked("orchard")), /案例分析题组/);
});

test("recording neither accepts an explicit case deck nor reuses a case deck of the requested name", async (t) => {
  const service = await library(t);
  await assert.rejects(service.call("ingest.start", { deckId: "orchard" }), /案例分析题组/);
  const result = await service.call("ingest.start", { deckTitle: "Orchard case", course: "Cloud Native" });
  assert.equal(result.deckId, null);
  assert.equal(result.deckTitle, "Orchard case");
});

test("quick capture only files in ordinary decks and can link a prerequisite to a case question", async (t) => {
  const calls = [];
  const service = await library(t, { complete: async (system, prompt) => {
    if (system.startsWith("You file")) {
      const request = JSON.parse(prompt);
      calls.push(request);
      assert.deepEqual(request.catalog.map((deck) => deck.deckId), ["plain", "plain2"]);
      assert.equal(request.prerequisiteFor.deckId, "orchard");
      return JSON.stringify({ deckId: "plain", topic: "Storage" });
    }
    const request = JSON.parse(prompt.split("\nDATA:\n")[1]);
    calls.push(request);
    assert.ok(request.sources.some((source) => source.id === "case-orchard"), "the case still provides prerequisite evidence");
    return JSON.stringify({ grounded: true, card: { prompt: "What goods does Orchard keep in storage?", answer: "Fruit.", objective: "Name the stored goods",
      hint: "Think about what a grower ships.", explanation: "The opening line names the goods.", misconception: "It stores freight of all kinds.",
      citations: [{ sourceId: "case-orchard", quote: "Orchard stores fruit." }] } });
  } });
  const question = "What does Orchard store?";
  await assert.rejects(service.call("capture", { question, deckId: "orchard" }), /案例分析题组/);
  assert.equal(calls.length, 0);
  const added = await service.call("capture", { question, requiredBy: { deckId: "orchard", cardId: "orchard-1" } });
  assert.equal(added.deckId, "plain");
  assert.equal(calls.length, 2);
  const orchard = (await decksOf(service)).find((deck) => deck.id === "orchard");
  assert.equal(orchard.cards.length, 2);
  assert.deepEqual(orchard.cards[0].requires, [{ deckId: "plain", cardId: added.cardId }]);
});

test("JSON import refuses a case target before creating a draft and does not file same-title imports into it", async (t) => {
  const service = await library(t);
  const text = JSON.stringify({ ...JSON.parse(m.importExample("quiz")), title: "Orchard case" });
  const result = await service.call("deck.import", { text, into: "orchard", draft: true });
  assert.equal(result.failed, 1);
  assert.match(result.results[0].error, /案例分析题组/);
  assert.equal((await service.store.read()).drafts.length, 0);
  const fresh = await service.call("deck.import", { text, course: "Cloud Native", draft: true });
  assert.equal(fresh.failed, 0, fresh.results[0].error);
  assert.equal(fresh.results[0].deckId, null);
});

test("legacy case destinations can be left behind, but editing and repairing the original case still publish there", async (t) => {
  const service = await library(t);
  const imported = await service.call("draft.import", { text: m.importExample("quiz") });
  await service.store.update((state) => { state.drafts.find((draft) => draft.id === imported.id).mergeTargetId = "orchard"; });
  const pending = { id: imported.id, draftVersion: imported.draftVersion };
  await assert.rejects(service.call("draft.publish.plan", { ...pending, mergeTargetId: "orchard" }), /案例分析题组/);
  const published = await service.call("draft.publish.quick", pending);
  assert.notEqual(published.id, "orchard");
  assert.equal((await decksOf(service)).find((deck) => deck.id === "orchard").cards.length, 2);

  const edit = await service.call("deck.edit", { id: "orchard" });
  const saved = await service.call("draft.save", { deck: { ...edit, title: "Edited orchard case" } });
  assert.equal((await service.call("draft.publish.quick", { id: saved.id, draftVersion: saved.draftVersion })).id, "orchard");
  await service.store.update((state) => {
    state.drafts.push({ id: "repair-case", title: "Orchard repair", draftVersion: 1,
      editorial: { repairOfDeckId: "orchard" }, cards: [openCard("new-case-question", "A repaired case question", "case-orchard")] });
  });
  assert.equal((await service.call("draft.publish.quick", { id: "repair-case", draftVersion: 1 })).id, "orchard");
  const orchard = (await decksOf(service)).find((deck) => deck.id === "orchard");
  assert.equal(orchard.case.sourceId, "case-orchard");
  assert.equal(orchard.title, "Edited orchard case");
  assert.equal(orchard.cards.length, 3);
});

test("the pickers do not offer a case deck as a place to merge or add questions", () => {
  const listed = [plainDeck("plain", "Bridge"), caseDeck("orchard", "Orchard case")].map(({ cards, case: _case, ...rest }) => ({ ...rest, count: cards.length }));
  const offered = m.deckEntries(m.deckChoices(listed.map(({ format: _format, ...rest }) => rest), { decks: listed })).flatMap((group) => group.options.map((option) => option.value));
  assert.deepEqual(offered, ["plain"], "the bare listing carries no format: the library snapshot's rows say which deck is a case deck");
});

test("recording asks for a new deck when the course only has a case deck, and part destinations omit case decks", () => {
  const decks = [caseDeck("orchard", "Orchard case")];
  const data = { decks, focus: { course: "Cloud Native" } };
  const form = renderToStaticMarkup(inApp(m, React.createElement(m.Ingest, { data, start: noop }), { data }));
  assert.match(form, /题组名称/, "the new deck name is requested");
  const draft = { editorial: { generation: { sourceIds: ["s"] }, part: { deckId: "orchard", n: 2 } } };
  const targets = m.partTargets(draft, { decks: [...decks, plainDeck("plain", "Bridge")], sources: [{ id: "s", usedBy: [{ id: "plain", kind: "deck" }] }] });
  assert.deepEqual(targets.candidates.map((item) => item.id), ["plain"]);
  assert.equal(targets.deck, null);
});

test("a document cannot start a new part in a case deck", async (t) => {
  const service = await library(t);
  const state = await service.store.read();
  assert.deepEqual(documentCandidates(state, ["case-orchard"]), []);
});

const noop = () => {};
const page = (managed, decks) => renderToStaticMarkup(inApp(m, React.createElement(m.Manage, {
  openDraft: noop, setPage: noop, managedDeck: managed, decks, sources: [], setManagedDeck: noop, folderDraft: managed.course, setFolderDraft: noop, onRemoveDeck: noop,
}), { data: {} }));

test("the page of a case deck says why it cannot be merged or split, and shows neither control", () => {
  const rows = [plainDeck("plain", "Bridge"), caseDeck("orchard", "Orchard case"), caseDeck("harbor", "Harbor case")];
  const html = page(rows[1], rows);
  assert.match(html, /案例分析题组绑定了案例原文/, "the reason is on the page");
  assert.doesNotMatch(html, /合并到目标题组/);
  assert.doesNotMatch(html, /拆出所选主题/);
  assert.match(html, /保存课程/, "the course can still be changed");
  const ordinary = page(rows[0], rows);
  assert.match(ordinary, /合并到目标题组/, "an ordinary deck keeps both");
  assert.match(ordinary, /拆出所选主题/);
  assert.doesNotMatch(ordinary, /Orchard case/, "and is not offered a case deck as the target");
});

test("merging an ordinary deck follows the case deck's drill-deck link to the deck that remains", async (t) => {
  const service = await library(t);
  await service.store.update((state) => { state.decks.find((deck) => deck.id === "orchard").case.drillDeckId = "plain2"; });
  await service.call("deck.merge", { sourceIds: ["plain2"], targetId: "plain" });
  const orchard = (await decksOf(service)).find((deck) => deck.id === "orchard");
  assert.equal(orchard.case.drillDeckId, "plain", "the link does not point at a deck that no longer exists");
});
