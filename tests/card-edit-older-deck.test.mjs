/* A deck published before cloze questions were compared by their live sentence (#1872) can hold two cloze cards with the same cloze.text and different stale
   prompts: the old duplicate rule compared the prompt, so the deck passed. Editing one of them must not be refused for a duplicate the edit did not make. */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StudyService } from "../lib/service.js";

const cite = [{ sourceId: "s1", quote: "The CPU runs instructions" }];
const cloze = (id, prompt, text = "The {{b1}} runs instructions.") => ({
  id, kind: "cloze", topic: "Hardware", objective: `Goal ${id}`, prompt, answer: "CPU", hint: "The processor.", explanation: `Why ${id}.`, misconception: "Mixing it up.",
  cloze: { text, answers: [{ id: "b1", value: "CPU" }] }, citations: cite,
});

async function library(t, cards) {
  const root = await mkdtemp(join(tmpdir(), "study-older-deck-"));
  const service = new StudyService(root);
  t.after(async () => { service.dispose(); await rm(root, { recursive: true, force: true }); });
  await service.store.update((state) => {
    state.sources.push({ id: "s1", title: "Hardware", text: "The CPU runs instructions. The disk stores files.", courses: ["CS"] });
    state.decks.push({ id: "old", title: "Hardware", course: "CS", cards });
  });
  return service;
}
const cardOf = async (service, id) => (await service.store.read()).decks.find((deck) => deck.id === "old").cards.find((card) => card.id === id);

test("an edit that makes no duplicate is not refused for a duplicate the older deck already held", async (t) => {
  // Same live sentence, different stale prompts: the old rule saw two questions, the new one sees one sentence twice.
  const service = await library(t, [cloze("c1", "Older background one"), cloze("c2", "Older background two")]);
  await service.call("card.update", { deckId: "old", cardId: "c2", patch: { explanation: "The processor fetches and runs instructions." } });
  assert.equal((await cardOf(service, "c2")).explanation, "The processor fetches and runs instructions.");
  assert.equal((await cardOf(service, "c1")).explanation, "Why c1.", "the other card is left as it was");
});

test("an edit that makes a duplicate is still refused", async (t) => {
  const service = await library(t, [cloze("c1", "Older background one", "The {{b1}} runs instructions."), cloze("c2", "Older background two", "The {{b1}} stores them.")]);
  await assert.rejects(
    service.call("card.update", { deckId: "old", cardId: "c2", patch: { cloze: { text: "The {{b1}} runs instructions." } } }),
    /duplicate prompt/,
  );
  assert.equal((await cardOf(service, "c2")).cloze.text, "The {{b1}} stores them.", "the card is unchanged");
});

test("an edit of the earlier card of two that share a sentence is not refused either", async (t) => {
  const service = await library(t, [cloze("c1", "Older background one"), cloze("c2", "Older background two")]);
  await service.call("card.update", { deckId: "old", cardId: "c1", patch: { hint: "Think of the processor." } });
  assert.equal((await cardOf(service, "c1")).hint, "Think of the processor.");
});
