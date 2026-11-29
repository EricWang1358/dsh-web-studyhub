import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StudyService } from "../lib/service.js";
import { notify, inboxView, unavailableQuestion } from "../lib/inbox.js";
import { loadUi } from "./helpers/ui-module.mjs";

const ui = await loadUi(`
  export { openInboxResult } from './ui/app/inbox-open.js';
  export { setUiLanguage, uiMessage } from './ui/i18n.js';`);

/* A letter about a question that can no longer be opened (slain, paused, deck archived) is read when it is clicked, and says why. */

const quote = "Bridge separates an abstraction from its implementation so the two can vary independently.";
const card = (id, prompt) => ({
  id, kind: "flashcard", topic: "Bridge", objective: `Explain ${id}`, prompt, answer: "Two dimensions vary independently.",
  hint: "Two reasons to change.", explanation: "Composition over inheritance.", misconception: "It adapts interfaces.",
  citations: [{ sourceId: "s1", quote }],
});
async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), "study-inbox-gone-"));
  const service = new StudyService(root);
  t.after(() => rm(root, { recursive: true, force: true }));
  await service.call("source.add", { id: "s1", title: "Bridge", text: quote });
  await service.call("draft.save", { deck: { id: "d1", title: "Patterns", cards: [card("c1", "Why use Bridge?"), card("c2", "What does Bridge separate?")] } });
  await service.call("draft.publish", { id: "d1" });
  await service.store.update((s) => { notify(s, { kind: "followup", deckId: "d1", cardId: "c2", detail: "为什么？" }); });
  return service;
}

async function openOnly(service) {
  const letter = (await service.call("inbox")).items[0];
  assert.equal(letter.read, false, "the letter starts unread");
  const result = await service.call("inbox.open", { id: letter.id });
  const after = await service.call("inbox");
  return { result, after };
}

test("a letter about a slain question is read when clicked, and says the question was moved to the retired deck", async (t) => {
  const service = await setup(t);
  await service.call("card.slay", { deckId: "d1", cardId: "c2" });
  const { result, after } = await openOnly(service);
  assert.equal(result.kind, "unavailable");
  assert.equal(result.reason, "slain");
  assert.equal(result.message, "已移入斩题组，不再参与复习，可在斩题组恢复。");
  assert.equal(after.unread, 0, "the red dot goes away");
});

test("a letter about a paused question is read when clicked, and says it is paused", async (t) => {
  const service = await setup(t);
  await service.call("card.suspend", { deckId: "d1", cardId: "c2", suspended: true });
  const { result, after } = await openOnly(service);
  assert.equal(result.kind, "unavailable");
  assert.equal(result.reason, "paused");
  assert.equal(result.message, "已暂停这道题：它不再出现在练习和错题里。在题组的管理页点「恢复学习」可以恢复。");
  assert.equal(after.unread, 0);
});

test("a letter about a question in an archived deck is read when clicked, and says to restore the deck", async (t) => {
  const service = await setup(t);
  await service.call("deck.archive", { id: "d1", archived: true });
  const { result, after } = await openOnly(service);
  assert.equal(result.kind, "unavailable");
  assert.equal(result.reason, "archived");
  assert.equal(result.message, "请先恢复已归档的题组");
  assert.equal(after.unread, 0);
});

test("a question that can be opened still opens, and a deleted one still refuses without reading the letter", async (t) => {
  const service = await setup(t);
  const letter = (await service.call("inbox")).items[0];
  const run = await service.call("inbox.open", { id: letter.id });
  assert.equal(run.card.id, "c2", "an ordinary letter still opens its question");
  await service.store.update((s) => { notify(s, { kind: "coach", deckId: "d1", cardId: "gone", detail: "x" }); });
  const gone = (await service.call("inbox")).items[0];
  await assert.rejects(service.call("inbox.open", { id: gone.id }), /不在题库/);
});

test("the list line shows a cloze card's current sentence, and a card without a prompt does not break the list", () => {
  const state = {
    decks: [{ id: "d", title: "T", cards: [
      { id: "c1", kind: "cloze", prompt: "old stem {{b1}}", cloze: { text: "new stem {{b1}} here", answers: [{ id: "b1", value: "x" }] } },
      { id: "c2", kind: "flashcard" },
    ] }],
    inbox: [
      { id: "m1", kind: "coach", cardId: "c1", deckId: "d", read: false },
      { id: "m2", kind: "coach", cardId: "c2", deckId: "d", read: false },
    ],
  };
  const items = inboxView(state).items;
  const first = items.find((item) => item.id === "m1");
  assert.equal(first.promptFull, "new stem ＿＿ here");
  assert.equal(items.find((item) => item.id === "m2").promptFull, "", "no prompt: an empty line, not a crash");
});

test("same-ID letters retain their own deck, prompt and permission to revert", () => {
  const reason = "陪学按反馈修改：提示";
  const state = {
    decks: [
      { id: "a", title: "First deck", cards: [{ ...card("same", "First prompt"), suspended: true, revisions: [{ reason }] }] },
      { id: "b", title: "Second deck", cards: [{ ...card("same", "Second prompt"), revisions: [{ reason }] }] },
    ],
    coach: [{ deckId: "b", cardId: "same", revertable: true }],
  };
  const first = notify(state, { kind: "rewrite", deckId: "a", cardId: "same" });
  const second = notify(state, { kind: "rewrite", deckId: "b", cardId: "same" });
  const repeated = notify(state, { kind: "rewrite", deckId: "a", cardId: "same", detail: "Updated first letter" });

  assert.notEqual(first.id, second.id);
  assert.equal(first.id, repeated.id);
  assert.deepEqual(inboxView(state).items.map(item => [item.deckId, item.promptFull, item.canRevert]), [
    ["a", "First prompt", false], ["b", "Second prompt", true],
  ]);
});

test("legacy letters follow a uniquely moved question and leave an ambiguous question unresolved", () => {
  const state = {
    decks: [
      { id: "a", title: "First deck", cards: [card("same", "First prompt")] },
      { id: "b", title: "Second deck", cards: [card("same", "Second prompt"), card("moved", "Moved prompt")] },
    ],
    inbox: [
      { id: "m1", kind: "coach", deckId: "old", cardId: "moved" },
      { id: "m2", kind: "coach", cardId: "same" },
    ],
  };
  const items = inboxView(state).items;
  assert.equal(items.find(item => item.id === "m1").deckId, "b");
  assert.equal(items.find(item => item.id === "m1").promptFull, "Moved prompt");
  assert.equal(items.find(item => item.id === "m2").missing, true);
});

test("the page says why an unopenable letter did not open, in the interface language, and opens nothing", () => {
  const said = [], other = [];
  const verbs = { say: (message) => said.push(message), remember: () => other.push("remember"), showPage: () => other.push("page"),
    openAudioSources: () => other.push("sources"), showNote: () => other.push("note"), enterRun: () => other.push("run"), explain: () => other.push("explain"),
    detour: () => other.push("detour") };
  const messages = ["slain", "paused", "archived"].map((reason) => unavailableQuestion({ archived: reason === "archived", systemKind: reason === "slain" ? "slain" : undefined }, { suspended: reason === "paused" }).message);
  for (const message of messages)
    ui.openInboxResult({ item: { kind: "coach" }, result: { kind: "unavailable", reason: "x", message }, from: {}, fromReview: false }, verbs);
  assert.deepEqual(said, messages);
  assert.deepEqual(other, [], "no run, page or note opens");
  try {
    ui.setUiLanguage("en");
    for (const message of messages) assert.doesNotMatch(ui.uiMessage(message), /[㐀-鿿]/, `${message} has an English wording`);
  } finally { ui.setUiLanguage("zh"); }
});
