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
import { loadUi } from "./helpers/ui-module.mjs";
import { inApp } from "./helpers/fake-app.mjs";

const m = await loadUi(`
  export { default as Manage } from './ui/Manage.jsx';
  export { deckEntries, deckChoices } from './ui/deck-picker-entries.js';
  export { setUiLanguage } from './ui/i18n.js';
  export { importExample } from './ui/json-prompts.js';
  export { AppContext } from './ui/app/app-context.js';
  export { StudyServicesContext } from './ui/study-context.jsx';
`);

const card = (id, topic, extra = {}) => ({ id, topic, kind: "flashcard", prompt: `Question ${id}?`, answer: id, ...extra });
const openCard = (id, topic) => card(id, topic, { kind: "open", rubric: "Full marks for naming the alerting service.", marks: 4,
  rubricCriteria: [{ id: "c1", label: "Alerting", marks: 4, descriptor: "Names the alerting service.", keyPoints: ["alerting"] }] });
const caseDeck = (id, title, extra = {}) => ({ id, title, course: "Cloud Native", format: "case-study",
  case: { sourceId: `case-${id}`, title, totalMarks: 8, origin: "imported", language: "English", cues: [], ...extra },
  cards: [openCard(`${id}-1`, "monitoring"), openCard(`${id}-2`, "storage")] });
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

test("the pickers do not offer a case deck as a place to merge or add questions", () => {
  const listed = [plainDeck("plain", "Bridge"), caseDeck("orchard", "Orchard case")].map(({ cards, case: _case, ...rest }) => ({ ...rest, count: cards.length }));
  const offered = m.deckEntries(m.deckChoices(listed.map(({ format: _format, ...rest }) => rest), { decks: listed })).flatMap((group) => group.options.map((option) => option.value));
  assert.deepEqual(offered, ["plain"], "the bare listing carries no format: the library snapshot's rows say which deck is a case deck");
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
