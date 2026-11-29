import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boardAction } from "../lib/board.js";
import { Store } from "../lib/store.js";
import { boardStudySuggestions } from "../ui/board/study-suggestions.js";

async function isolated(run) {
  const home = await mkdtemp(join(tmpdir(), "study-board-"));
  const previous = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  try { await run(home); }
  finally {
    if (previous === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previous;
    await rm(home, { recursive: true, force: true });
  }
}

test("board is global across workspaces and isolated by DSH_HOME", () => isolated(async (home) => {
  const initial = await boardAction("board.get");
  assert.equal(initial.revision, 0);
  assert.deepEqual(initial.columns.map((column) => column.title), ["待办", "进行中", "已完成"]);
  const board = await boardAction("board.card.add", { revision: 0, title: "Read", labels: ["study", "study"], due: "2028-02-29" }, "C:\\courses\\module");
  const id = board.columns[0].cardIds[0];
  assert.deepEqual(board.cards[id].origin, { workspace: "C:\\courses\\module", workspaceTitle: "module" });
  assert.deepEqual(board.cards[id].labels, ["study"]);
  assert.deepEqual(await boardAction("board.get", {}, "/another/workspace"), board);
  assert.deepEqual(await boardAction("board.get", { since: 1 }), { unchanged: true, revision: 1 });
  assert.equal(JSON.parse(await readFile(join(home, "study", "board.json"), "utf8")).revision, 1);
  board.cards[id].title = "Outside mutation";
  assert.equal((await boardAction("board.get")).cards[id].title, "Read");
  process.env.DSH_HOME = join(home, "other-home");
  assert.equal((await boardAction("board.get")).revision, 0);
}));

test("a manually captured study reference keeps exact IDs across the global board", () => isolated(async () => {
  const ref = { root: "C:\\study\\library-a", kind: "card", deckId: "deck-a", cardId: "card-a" };
  let board = await boardAction("board.card.add", { revision: 0, title: "Review this", studyRef: ref }, "C:\\courses\\module");
  const id = board.columns[0].cardIds[0];
  assert.deepEqual(board.cards[id].studyRef, ref);
  board = await boardAction("board.card.edit", { revision: board.revision, id, title: "Later" });
  assert.deepEqual(board.cards[id].studyRef, ref, "editing ordinary fields preserves the exact reference");
  for (const studyRef of [
    { root: "C:\\study\\library-a", kind: "card", deckId: "deck-a", cardId: "" },
    { root: "C:\\study\\library-a", kind: "external", url: "https://example.com" },
    { root: "https://example.com", kind: "source", id: "s1" },
  ]) await assert.rejects(boardAction("board.card.add", { revision: board.revision, title: "Invalid", studyRef }));
  assert.equal((await boardAction("board.get")).revision, board.revision);
}));

test("suggesting a link uses names in the loaded snapshot and caps the visible choices", () => {
  const library = { root: "/open", decks: [
    { id: "small", title: "Stat" },
    { id: "c3", title: "Chapter 3" },
    { id: "c30", title: "Chapter 30" },
    { id: "gone", title: "梯度下降", archived: true },
    { id: "parked", title: "梯度下降", inactive: true },
    { id: "system", title: "梯度下降", systemKind: "mistakes" },
    { id: "topic", title: "微积分", topics: ["梯度下降"] },
  ], sources: [{ id: "s", title: "梯度下降" }, { id: "old", title: "梯度下降", historical: true }] };
  const results = boardStudySuggestions(library, "Review station at Chapter 30，过一遍梯度下降易错点");
  assert.deepEqual(results.map(x => x.ref), [
    { root: "/open", kind: "deck", id: "c30" },
    { root: "/open", kind: "source", id: "s" },
    { root: "/open", kind: "deck", id: "topic" },
  ]);
  assert.deepEqual(boardStudySuggestions(null, "梯度下降"), []);
  assert.deepEqual(boardStudySuggestions(library, "Water plants"), []);
  assert.deepEqual(boardStudySuggestions(library, "Water plants", "ＣＨＡＰＴＥＲ").map(x => x.ref.id), ["c3", "c30"]);
  const decks = Array.from({ length: 20 }, (_, i) => ({ id: String(i), title: "A matching title" }));
  assert.equal(boardStudySuggestions({ root: "/open", decks }, "A matching title").length, 5);
});

test("binding edits only the chosen task in the currently loaded library and preserves manual links", () => isolated(async (home) => {
  const root = join(home, "bound-library"), workspace = join(home, "other-workspace");
  const store = new Store(root);
  await store.update(state => {
    state.sources.push({ id: "s", title: "Read this", text: "Practice text", courses: [] });
    state.sources.push({ id: "other", title: "Another live source", text: "Other text", courses: [] });
    state.sources.push({ id: "archived", title: "Old", text: "Old text", archived: true });
  });
  let board = await boardAction("board.card.add", { revision: 0, title: "Read this", note: "keep me" }, workspace);
  const [id] = board.columns[0].cardIds;
  const ref = { root, kind: "source", id: "s" };
  const save = (studyRef, activeRoot = root) => boardAction("board.card.edit", { id, revision: board.revision, studyRef }, workspace, () => activeRoot);
  await assert.rejects(save({ ...ref, root: workspace }), /学习库已切换/);
  await assert.rejects(save(ref, workspace), /学习库已切换/);
  await assert.rejects(save({ ...ref, id: "missing" }), /已不可用/);
  await assert.rejects(save({ ...ref, id: "archived" }), /已不可用/);
  assert.deepEqual(await boardAction("board.get"), board);
  board = await save(ref);
  assert.deepEqual(Object.keys(board.cards), [id]);
  assert.deepEqual(board.cards[id].studyRef, ref);
  assert.equal(board.cards[id].origin.workspace, workspace);
  assert.equal(board.cards[id].note, "keep me");
  await assert.rejects(save({ ...ref, id: "other" }), /尚未关联的待办/);
  assert.deepEqual(await boardAction("board.get"), board);
}));

test("board supports ordering, edits, archive, restore, deletion and stable completion", () => isolated(async () => {
  let board = await boardAction("board.get");
  const mutate = async (action, args) => board = await boardAction(action, { ...args, revision: board.revision });
  for (const title of ["A", "B", "C"]) await mutate("board.card.add", { title });
  const [a, b, c] = board.columns[0].cardIds;
  await mutate("board.card.move", { id: a, column: "todo", index: 2 });
  assert.deepEqual(board.columns[0].cardIds, [b, c, a]);
  await mutate("board.card.move", { id: a, column: "doing", index: 0 });
  await mutate("board.card.move", { id: c, column: "doing", index: 0 });
  assert.deepEqual(board.columns[1].cardIds, [c, a]);
  await mutate("board.card.edit", { id: a, title: "Changed", note: "**Note**", due: "2030-01-02", labels: ["urgent"] });
  assert.equal(board.cards[a].note, "**Note**");
  await mutate("board.card.archive", { id: a });
  assert.equal(board.cards[a], undefined);
  assert.equal(board.archived[0].id, a);
  await mutate("board.card.restore", { id: a, column: "done" });
  assert.equal(board.archived.length, 0);
  assert.deepEqual(board.columns[2].cardIds, [a]);
  await mutate("board.column.rename", { id: "done", title: "Shipped" });
  assert.equal(board.columns[2].done, true);
  await mutate("board.card.remove", { id: a });
  await mutate("board.card.archive", { id: b });
  await mutate("board.card.remove", { id: b });
  assert.equal(board.archived.length, 0);
  await mutate("board.column.add", { title: "Later" });
  assert.equal(board.columns.at(-1).done, false);
  await mutate("board.column.remove", { id: board.columns.at(-1).id });
  assert.equal(board.columns.length, 3);
}));

test("revision lock lets only one concurrent mutation commit", () => isolated(async () => {
  const results = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => boardAction("board.card.add", { revision: 0, title: `Card ${i}` })));
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  for (const result of results.filter((result) => result.status === "rejected")) assert.match(result.reason.message, /revision conflict.*board.get/);
  const board = await boardAction("board.get");
  assert.equal(board.revision, 1);
  assert.equal(Object.keys(board.cards).length, 1);
  await assert.rejects(boardAction("board.card.add", { title: "Missing revision" }), /revision is required/);
}));

test("invalid mutation never changes committed bytes", () => isolated(async (home) => {
  const board = await boardAction("board.card.add", { revision: 0, title: "First" });
  const id = board.columns[0].cardIds[0];
  const path = join(home, "study", "board.json"), before = await readFile(path, "utf8");
  const invalid = [
    ["board.card.add", { title: "Bad date", due: "2026-02-29" }],
    ["board.card.add", { title: "Bad month", due: "2026-13-01" }],
    ["board.card.add", { title: " " }],
    ["board.card.edit", { id, labels: "tag" }],
    ["board.card.move", { id, column: "todo", index: 1 }],
    ["board.column.remove", { id: "todo" }],
    ["board.card.edit", { id: "__proto__", title: "Unsafe" }],
    ["board.card.add", JSON.parse('{"title":"Unsafe","__proto__":{}}')],
    ["board.unknown", {}],
  ];
  for (const [action, args] of invalid) {
    await assert.rejects(boardAction(action, { ...args, revision: 1 }));
    assert.equal(await readFile(path, "utf8"), before);
  }
}));

test("corrupt, unsupported and structurally invalid boards stay read-only and intact", () => isolated(async (home) => {
  await mkdir(join(home, "study"), { recursive: true });
  const path = join(home, "study", "board.json");
  const normal = await boardAction("board.get");
  const duplicate = structuredClone(normal);
  duplicate.columns.push(structuredClone(duplicate.columns[0]));
  for (const bytes of ["{bad json", JSON.stringify({ ...normal, version: 2 }), JSON.stringify(duplicate), JSON.stringify({ ...normal, cards: { missing: {} } }), '{"__proto__":{}}']) {
    await writeFile(path, bytes);
    const result = await boardAction("board.get", { since: 0 });
    assert.equal(result.readOnly, true);
    assert.match(result.error, /preserved/);
    assert.equal(result.unchanged, undefined);
    await assert.rejects(boardAction("board.card.add", { revision: 0, title: "Must not overwrite" }), /preserved/);
    assert.equal(await readFile(path, "utf8"), bytes);
  }
}));
