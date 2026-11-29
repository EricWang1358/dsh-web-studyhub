import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StudyService } from "../lib/service.js";
import { csdnMatches } from "../lib/adapters/csdn-public.js";
import { followupDigest } from "../lib/followup.js";
import { noteBadges, openQuestionDraftForCard, reconcileQuestionNotes } from "../lib/blog-notes.js";
import { blogGenerationInput } from "../lib/blog-generation.js";
import { cardRef } from "../lib/mastery.js";
import { SWITCH_MODE, switchOptions } from "./helpers/runtime-switch.mjs";

test("AI note input keeps the current cloze sentence and legacy blank values in both languages", () => {
  const sentence = "Print the value.\r\n```sh\r\necho {{name}} {{path}}\r\n```";
  const card = { id: "c", kind: "cloze", prompt: "Old sentence", answer: "Old answer", cloze: {
    text: sentence, answers: [{ id: "name", text: "$HOME", accept: ["${HOME}"] }, { id: "path", value: "`pwd`" }],
  } };
  const state = { decks: [{ id: "d", cards: [card] }], attempts: [] };
  const note = { cards: [{ deckId: "d", cardId: "c" }] };
  for (const [language, answer] of [["en", "$HOME (${HOME}); `pwd`"], ["zh", "$HOME (${HOME})；`pwd`"]]) {
    const [input] = blogGenerationInput(state, note, language);
    assert.equal(input.question, sentence);
    assert.equal(input.answer, answer);
  }
});

test("notes keep card links through draft, save, and published status", async () => {
  const root = await mkdtemp(join(tmpdir(), "study-notes-"));
  const service = new StudyService(root);
  await service.store.update((state) => {
    state.decks.push({ id: "deck", title: "Deck", cards: [{ id: "card", prompt: "Sensitive prompt" }] });
  });
  const note = await service.call("note.create", { title: "Capacity planning", cards: [{ deckId: "deck", cardId: "card" }] });
  assert.ok(!note.markdown.includes("Sensitive prompt"));
  await service.call("note.save", { id: note.id, markdown: "# Capacity planning\n\n$x^2$" });
  await service.call("note.home", { home: "https://blog.csdn.net/example" });
  const url = "https://blog.csdn.net/example/article/details/12345";
  await service.call("note.link", { id: note.id, url });
  const restored = new StudyService(root);
  const snapshot = await restored.call("snapshot");
  assert.equal(snapshot.noteBadges[cardRef("deck", "card")][0].status, "published");
  assert.equal(snapshot.noteBadges[cardRef("deck", "card")][0].url, url);
  assert.equal((await restored.call("note.get", { id: note.id })).markdown, undefined,
    "published longform text stays on CSDN, while StudyHub keeps links and learning data");
  await assert.rejects(service.call("note.link", { id: note.id,
    url: "https://blog.csdn.net/other/article/details/12345" }), /已设置的 CSDN/);
});

test("homepage matching only accepts same author and exact normalized title", () => {
  const html = `<a href="https://blog.csdn.net/example/article/details/123"><div class="blog-list-box-top"><h4>Capacity&nbsp;planning</h4></div><div>Long excerpt</div></a>
    <a href="https://blog.csdn.net/other/article/details/456">Capacity planning</a>
    <a href="https://blog.csdn.net/example/article/details/789">Capacity planning tips</a>`;
  assert.deepEqual(csdnMatches(html, "Capacity planning", "https://blog.csdn.net/example"),
    ["https://blog.csdn.net/example/article/details/123"]);
});

test("unique matching article links automatically only when newer than prepublish homepage", async () => {
  const root = await mkdtemp(join(tmpdir(), "study-note-lookup-"));
  const service = new StudyService(root);
  await service.store.update((state) => {
    state.decks.push({ id: "deck", title: "Deck", cards: [{ id: "card", prompt: "Prompt" }] });
  });
  const note = await service.call("note.create", { title: "Capacity planning", cards: [{ cardId: "card" }] });
  await service.call("note.save", { id: note.id, markdown: "# Latest saved version" });
  await service.call("note.home", { home: "https://blog.csdn.net/example" });
  const oldFetch = globalThis.fetch;
  let html = '<a href="https://blog.csdn.net/example/article/details/123"><h4>Old note</h4></a>';
  globalThis.fetch = async () => ({ ok: true, text: async () => html });
  try {
    assert.equal((await service.call("note.preparePublish", { id: note.id })).autoLookupReady, true);
    html = '<a href="https://blog.csdn.net/example/article/details/122"><h4>Capacity planning</h4></a>';
    const oldMatch = await service.call("note.lookup", { id: note.id });
    assert.equal(oldMatch.linked, undefined);
    assert.match(oldMatch.reason, /无法确认/);
    assert.equal((await service.call("note.get", { id: note.id })).markdown, "# Latest saved version");
    html = '<a href="https://blog.csdn.net/example/article/details/124"><div><h4>Capacity planning</h4></div><p>Excerpt</p></a>';
    const fresh = await service.call("note.lookup", { id: note.id });
    assert.equal(fresh.linked.publicUrl, "https://blog.csdn.net/example/article/details/124");
    assert.equal((await service.call("note.get", { id: note.id })).markdown, undefined);
  } finally { globalThis.fetch = oldFetch; }
});

test("AI note draft is generated in the background and keeps review links", async () => {
  const root = await mkdtemp(join(tmpdir(), "study-note-generate-"));
  const complete = async () =>
    "# Capacity planning\n\n## 核心概念\n\n容量规划要先定义负载，再估算系统在不同流量下的资源需求。\n\n" +
    "## 常见误区\n\n不能只用一次峰值测量推断所有场景，需要考虑请求组合变化。\n\n" +
    "## 例子\n\n假设请求速率逐步提高，先测响应时间，再观察瓶颈。";
  const service = new StudyService(root, { complete, ...switchOptions(SWITCH_MODE, { complete, paths: ["noteGenerate"] }) });
  await service.store.update((state) => {
    state.decks.push({ id: "deck", title: "Private course", cards: [{ id: "card", topic: "Capacity planning",
      prompt: "Private course question", answer: "Answer", explanation: "Explanation", misconception: "Misconception" }] });
  });
  const note = await service.call("note.create", { title: "Capacity planning", cards: [{ cardId: "card" }] });
  assert.equal((await service.call("note.generate", { id: note.id })).status, "running");
  // Wait for the background job by a deadline, not a count of polls: 30 polls of 10 ms ran out on a busy CI machine before the job finished.
  let ready;
  const deadline = Date.now() + 10_000;
  do {
    ready = await service.call("note.get", { id: note.id });
    if (ready.generation.status !== "running") break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  } while (Date.now() < deadline);
  assert.equal(ready.generation.status, "done");
  assert.match(ready.markdown, /容量规划/);
  assert.ok(!ready.markdown.includes("Private course"));
  assert.equal(ready.cards[0].cardId, "card");
});

test("note revisions reject stale saves and reading resolves exact card labels and raw courses", async () => {
  const service = new StudyService(await mkdtemp(join(tmpdir(), "study-note-revision-")));
  await service.store.update(state => {
    state.decks.push({ id: "d", title: "Readable deck", course: "", folder: "Old folder", cards: [{ id: "q", prompt: "Readable question" }] });
  });
  const note = await service.call("note.create", { title: "A note", cards: [{ deckId: "d", cardId: "q" }] });
  const saved = await service.call("note.save", { id: note.id, expectedRevision: note.revision, markdown: "Newer writing" });
  assert.ok(saved.revision > note.revision);
  await assert.rejects(service.call("note.save", { id: note.id, expectedRevision: note.revision, markdown: "Old tab" }), /更新|修订/);
  const read = await service.call("note.get", { id: note.id });
  assert.equal(read.markdown, "Newer writing");
  assert.equal(read.cards[0].prompt, "Readable question");
  assert.equal(read.cards[0].deckTitle, "Readable deck");
  assert.deepEqual(read.courses, [], "explicit unassigned never inherits the old folder");
  await service.store.update(state => { state.decks[0].cards = []; });
  assert.equal((await service.call("note.get", { id: note.id })).cards[0].missing, true);
});

test("late AI drafting cannot overwrite a subsequently saved note", async () => {
  let finish;
  const complete = () => new Promise(resolve => { finish = resolve; });
  const service = new StudyService(await mkdtemp(join(tmpdir(), "study-note-late-")), { complete, ...switchOptions(SWITCH_MODE, { complete, paths: ["noteGenerate"] }) });
  await service.store.update(state => { state.decks.push({ id: "d", title: "D", cards: [{ id: "q", prompt: "Q", answer: "A" }] }); });
  const note = await service.call("note.create", { title: "Writing", cards: [{ deckId: "d", cardId: "q" }] });
  await service.call("note.generate", { id: note.id });
  while (!finish) await new Promise(resolve => setTimeout(resolve, 5));
  await service.call("note.save", { id: note.id, markdown: "My writing after generation started" });
  finish("# Writing\n\n" + "A clear explanation with examples and supporting reasoning. ".repeat(8));
  await new Promise(resolve => setTimeout(resolve, 60));
  let ready;
  // by a deadline, not 40 polls of 5 ms, which a busy CI machine can outrun
  const readyDeadline = Date.now() + 10_000;
  do {
    ready = await service.call("note.get", { id: note.id });
    if (ready.generation?.status !== "running") break;
    await new Promise(resolve => setTimeout(resolve, 5));
  } while (Date.now() < readyDeadline);
  assert.equal(ready.markdown, "My writing after generation started");
  assert.equal(ready.generation.status, "superseded");
});

async function collidingDecksService(t, { courseCh2 = "Databases" } = {}) {
  const root = await mkdtemp(join(tmpdir(), "study-note-cross-deck-"));
  const service = new StudyService(root);
  t.after(async () => {
    service.dispose();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  await service.store.update((state) => {
    const ch1Card = { id: "q1", prompt: "What is ACID?", answer: "Atomicity, Consistency, Isolation, Durability.", explanation: "Transaction properties." };
    ch1Card.followups = [{ id: "f-ch1", digest: followupDigest(ch1Card), question: "Why isolation?", answer: "Prevents dirty reads." }];
    const ch2Card = { id: "q1", prompt: "What is B-Tree?", answer: "Balanced multi-way search tree.", explanation: "Minimizes disk I/O." };
    ch2Card.followups = [{ id: "f-ch2", digest: followupDigest(ch2Card), question: "Why balanced?", answer: "Keeps lookup height O(log n)." }];
    state.decks.push(
      { id: "deck-ch1", title: "Ch1 Transactions", course: "Databases", cards: [ch1Card] },
      { id: "deck-ch2", title: "Ch2 Indexing", course: courseCh2, cards: [ch2Card] },
    );
  });
  return service;
}

test("note.create(reuse, prefill) appends a colliding cardId from another deck in the same course and day", async (t) => {
  const service = await collidingDecksService(t);
  const first = await service.call("note.create", {
    title: "2026-11-28 · Databases · Study notes",
    day: "2026-11-28",
    cards: [{ deckId: "deck-ch1", cardId: "q1" }],
    reuse: true,
    prefill: true,
    language: "en",
  });
  assert.equal(first.reused, undefined);

  const second = await service.call("note.create", {
    title: "2026-11-28 · Databases · Study notes",
    day: "2026-11-28",
    cards: [{ deckId: "deck-ch2", cardId: "q1" }],
    reuse: true,
    prefill: true,
    language: "en",
  });
  assert.equal(second.id, first.id, "same course and day appends into the daily note");
  assert.equal(second.reused, undefined, "must not falsely report reused when deck-ch2/q1 was not yet in the note");
  assert.deepEqual(
    second.cards.map((c) => `${c.deckId}/${c.cardId}`),
    ["deck-ch1/q1", "deck-ch2/q1"],
  );
  assert.match(second.markdown, /What is ACID\?/);
  assert.match(second.markdown, /What is B-Tree\?/);
});

test("note.qa.add and note.qa.save isolate colliding cardIds across decks in same-course and cross-course drafts", async (t) => {
  // 1) Cross-course: deck-ch1/q1 draft must never absorb deck-ch2/q1 Q&A
  const crossCourse = await collidingDecksService(t, { courseCh2: "Algorithms" });
  const ch1Draft = await crossCourse.call("note.create", {
    title: "2026-11-28 · Databases · Study notes",
    day: "2026-11-28",
    cards: [{ deckId: "deck-ch1", cardId: "q1" }],
    reuse: true,
    prefill: true,
    language: "en",
  });
  const ch2Qa = await crossCourse.call("note.qa.add", {
    deckId: "deck-ch2",
    cardId: "q1",
    followupId: "f-ch2",
    day: "2026-11-28",
    language: "en",
  });
  assert.equal(ch2Qa.status, "created");
  assert.notEqual(ch2Qa.note.id, ch1Draft.id);
  assert.deepEqual(ch2Qa.note.cards.map((c) => `${c.deckId}/${c.cardId}`), ["deck-ch2/q1"]);
  assert.doesNotMatch((await crossCourse.call("note.get", { id: ch1Draft.id })).markdown, /Why balanced\?/);

  // 2) Same-course: note.qa.save on deck-ch2/q1 appends deck-ch2/q1 cleanly with both cards retained
  const sameCourse = await collidingDecksService(t);
  const daily = await sameCourse.call("note.create", {
    title: "2026-11-28 · Databases · Study notes",
    day: "2026-11-28",
    cards: [{ deckId: "deck-ch1", cardId: "q1" }],
    reuse: true,
    prefill: true,
    language: "en",
  });
  const savedQa = await sameCourse.call("note.qa.save", {
    deckId: "deck-ch2",
    cardId: "q1",
    question: "What is fan-out?",
    answer: "Max number of children per internal node.",
    day: "2026-11-28",
    language: "en",
  });
  assert.equal(savedQa.status, "added");
  assert.equal(savedQa.note.id, daily.id);
  assert.deepEqual(
    savedQa.note.cards.map((c) => `${c.deckId}/${c.cardId}`),
    ["deck-ch1/q1", "deck-ch2/q1"],
  );
  assert.match(savedQa.note.markdown, /What is B-Tree\?/);
  assert.match(savedQa.note.markdown, /What is fan-out\?/);
});

test("multi-card note.create and note.save retain colliding cardIds from distinct decks and reject cross-deck dangling refs", async (t) => {
  const service = await collidingDecksService(t);
  const created = await service.call("note.create", {
    title: "Compare ch1 and ch2",
    cards: [{ deckId: "deck-ch1", cardId: "q1" }, { deckId: "deck-ch2", cardId: "q1" }],
  });
  assert.deepEqual(
    created.cards.map((c) => `${c.deckId}/${c.cardId}`),
    ["deck-ch1/q1", "deck-ch2/q1"],
  );

  const single = await service.call("note.create", {
    title: "Editable multi-card note",
    cards: [{ deckId: "deck-ch1", cardId: "q1" }],
  });
  const updated = await service.call("note.save", {
    id: single.id,
    expectedRevision: single.revision,
    cards: [{ deckId: "deck-ch1", cardId: "q1" }, { deckId: "deck-ch2", cardId: "q1" }],
  });
  assert.deepEqual(
    updated.cards.map((c) => `${c.deckId}/${c.cardId}`),
    ["deck-ch1/q1", "deck-ch2/q1"],
  );
  await assert.rejects(service.call("note.save", { id: updated.id, cards: [{ cardId: "q1" }] }), /ambiguous/);

  // When q1 is deleted ONLY from deck-ch1 while deck-ch2/q1 remains live:
  // - note.save preserves deck-ch1/q1 (missing: true) alongside deck-ch2/q1 (missing: false) without hijacking it to deck-ch2/q1
  // - introducing a nonexistent deck-ch3/q1 is rejected even while deck-ch2/q1 is live
  await service.store.update((state) => {
    state.decks.find((d) => d.id === "deck-ch1").cards = [];
  });
  const partialPreserved = await service.call("note.save", {
    id: updated.id,
    expectedRevision: updated.revision,
    markdown: "# Still editable with one missing card",
    cards: [{ deckId: "deck-ch1", cardId: "q1" }, { deckId: "deck-ch2", cardId: "q1" }],
  });
  assert.deepEqual(
    partialPreserved.cards.map((c) => ({ key: `${c.deckId}/${c.cardId}`, missing: c.missing })),
    [
      { key: "deck-ch1/q1", missing: true },
      { key: "deck-ch2/q1", missing: false },
    ],
  );
  await assert.rejects(
    () => service.call("note.save", {
      id: partialPreserved.id,
      expectedRevision: partialPreserved.revision,
      cards: [{ deckId: "deck-ch1", cardId: "q1" }, { deckId: "deck-ch3", cardId: "q1" }],
    }),
    /Question not found/,
  );
  await assert.rejects(
    () => service.call("note.create", {
      title: "Bogus deck ref",
      cards: [{ deckId: "deck-ch3", cardId: "q1" }],
    }),
    /Question not found/,
  );

  // When all copies of q1 are deleted, saving deck-ch1/q1 (already on note) stays allowed,
  // while introducing a previously unlinked deck-ch3/q1 must NOT be falsely preserved.
  await service.store.update((state) => {
    for (const deck of state.decks) deck.cards = [];
  });
  const preserved = await service.call("note.save", {
    id: partialPreserved.id,
    expectedRevision: partialPreserved.revision,
    markdown: "# Still editable",
    cards: [{ deckId: "deck-ch1", cardId: "q1" }],
  });
  assert.deepEqual(preserved.cards.map((c) => `${c.deckId}/${c.cardId}`), ["deck-ch1/q1"]);
  await assert.rejects(
    () => service.call("note.save", {
      id: preserved.id,
      expectedRevision: preserved.revision,
      cards: [{ deckId: "deck-ch1", cardId: "q1" }, { deckId: "deck-ch3", cardId: "q1" }],
    }),
    /Question not found/,
  );
});

test("reconcileQuestionNotes retains colliding cardIds from distinct decks when coalescing", () => {
  const state = {
    decks: [
      { id: "deck-ch1", title: "Ch1", course: "Databases", cards: [{ id: "q1", prompt: "ACID?" }] },
      { id: "deck-ch2", title: "Ch2", course: "Databases", cards: [{ id: "q1", prompt: "B-Tree?" }] },
    ],
    notes: [
      {
        id: "n1",
        title: "2026-11-28 · Databases · Study notes",
        status: "draft",
        origin: "question",
        cards: [{ deckId: "deck-ch1", cardId: "q1" }],
        markdown: "# 2026-11-28 · Databases · Study notes\n\nBody 1",
        revision: 0,
      },
      {
        id: "n2",
        title: "2026-11-28 · Databases · Study notes",
        status: "draft",
        origin: "question",
        cards: [{ deckId: "deck-ch2", cardId: "q1" }],
        markdown: "# 2026-11-28 · Databases · Study notes\n\nBody 2",
        revision: 0,
      },
    ],
  };
  assert.equal(reconcileQuestionNotes(state), true);
  assert.equal(state.notes.length, 1);
  assert.deepEqual(
    state.notes[0].cards.map((c) => `${c.deckId}/${c.cardId}`),
    ["deck-ch1/q1", "deck-ch2/q1"],
  );
});

test("noteBadges scopes drafts and saved Q&A to the exact card of each deck", async (t) => {
  const service = await collidingDecksService(t, { courseCh2: "Algorithms" });
  const n1 = await service.call("note.qa.add", {
    deckId: "deck-ch1",
    cardId: "q1",
    followupId: "f-ch1",
    day: "2026-11-28",
    language: "en",
  });
  const n2 = await service.call("note.qa.add", {
    deckId: "deck-ch2",
    cardId: "q1",
    followupId: "f-ch2",
    day: "2026-11-28",
    language: "en",
  });
  const snap = await service.call("snapshot");
  const ch1 = cardRef("deck-ch1", "q1"), ch2 = cardRef("deck-ch2", "q1");
  assert.deepEqual(snap.noteBadges[ch1].map(b => [b.noteId, b.qa, b.followupIds]), [[n1.note.id, true, ["f-ch1"]]]);
  assert.deepEqual(snap.noteBadges[ch2].map(b => [b.noteId, b.qa, b.followupIds]), [[n2.note.id, true, ["f-ch2"]]]);

  // The shared note appears once per card with just that card's saved Q&A.
  const sameCourse = await collidingDecksService(t);
  await sameCourse.call("note.qa.add", {
    deckId: "deck-ch1",
    cardId: "q1",
    followupId: "f-ch1",
    day: "2026-11-28",
    language: "en",
  });
  const combined = await sameCourse.call("note.qa.add", {
    deckId: "deck-ch2",
    cardId: "q1",
    followupId: "f-ch2",
    day: "2026-11-28",
    language: "en",
  });
  const combinedBadges = (await sameCourse.call("snapshot")).noteBadges;
  assert.deepEqual(combinedBadges[ch1].map(b => [b.noteId, b.qa, b.followupIds]), [[combined.note.id, true, ["f-ch1"]]]);
  assert.deepEqual(combinedBadges[ch2].map(b => [b.noteId, b.qa, b.followupIds]), [[combined.note.id, true, ["f-ch2"]]]);
});

test("note badges resolve unique legacy refs and keep ambiguous, stale, and special IDs from crossing decks", () => {
  const state = {
    decks: [
      { id: "d", cards: ["q1", "__proto__", "x:y"].map(id => ({ id })) },
      { id: "d:x", cards: ["q1", "y"].map(id => ({ id })) },
    ],
    notes: [
      { id: "legacy", status: "draft", cards: [{ cardId: "__proto__" }, { cardId: "q1" }] },
      { id: "stale", status: "published", cards: [{ deckId: "deleted", cardId: "__proto__" }] },
      { id: "first", status: "draft", cards: [{ deckId: "d", cardId: "x:y" }, { cardId: "x:y" }] },
      { id: "second", status: "published", cards: [{ deckId: "d:x", cardId: "y" }] },
    ],
  };
  const badges = noteBadges(state);
  assert.deepEqual(badges[cardRef("d", "__proto__")].map(b => [b.noteId, b.qa]), [["legacy", true]]);
  assert.equal(badges[cardRef("d", "q1")], undefined);
  assert.equal(badges[cardRef("d:x", "q1")], undefined);
  assert.deepEqual(badges[cardRef("d", "x:y")].map(b => b.noteId), ["first"]);
  assert.deepEqual(badges[cardRef("d:x", "y")].map(b => b.noteId), ["second"]);
});

test("legacy card refs without deckId remain backward-compatible, upgrade on reconcile, and never shadow explicit deckId drafts", () => {
  const state = {
    decks: [{ id: "deck-ch2", cards: [{ id: "q1" }, { id: "unique" }] }, { id: "deck-ch1", cards: [{ id: "q1" }] }],
    notes: [
      { id: "n-legacy", status: "draft", origin: "question", cards: [{ cardId: "q1" }, { cardId: "unique" }] },
      { id: "n-explicit", status: "draft", origin: "question", cards: [{ deckId: "deck-ch2", cardId: "q1" }] },
    ],
  };
  assert.equal(openQuestionDraftForCard(state, "unique")?.id, "n-legacy");
  assert.equal(openQuestionDraftForCard(state, "q1"), undefined);
  assert.equal(openQuestionDraftForCard(state, "q1", "deck-ch2")?.id, "n-explicit");
  assert.equal(openQuestionDraftForCard(state, "q1", "deck-ch1"), undefined);

  const coalesceState = {
    decks: [
      { id: "deck-ch1", title: "Ch1", course: "Databases", cards: [{ id: "q1", prompt: "ACID?" }] },
    ],
    notes: [
      {
        id: "n1",
        title: "2026-11-28 · Databases · Study notes",
        status: "draft",
        origin: "question",
        cards: [{ cardId: "q1" }],
        markdown: "# 2026-11-28 · Databases · Study notes\n\nBody 1",
        revision: 0,
      },
      {
        id: "n2",
        title: "2026-11-28 · Databases · Study notes",
        status: "draft",
        origin: "question",
        cards: [{ deckId: "deck-ch1", cardId: "q1" }],
        markdown: "# 2026-11-28 · Databases · Study notes\n\nBody 2",
        revision: 0,
      },
    ],
  };
  assert.equal(reconcileQuestionNotes(coalesceState), true);
  assert.deepEqual(
    coalesceState.notes[0].cards.map((c) => `${c.deckId || ""}/${c.cardId}`),
    ["deck-ch1/q1"],
  );

  const ambiguous = {
    decks: state.decks.map(d => ({ ...d, course: d.id, cards: [{ id: "q1" }] })),
    notes: [
      { ...state.notes[0], title: "2026-11-28 · Study notes", cards: [{ cardId: "q1" }] },
      { ...state.notes[1], title: "2026-11-28 · deck-ch2 · Study notes" },
    ],
  };
  assert.equal(reconcileQuestionNotes(ambiguous), false);
  assert.deepEqual(ambiguous.notes.map(note => note.cards[0].deckId), [undefined, "deck-ch2"]);
});
