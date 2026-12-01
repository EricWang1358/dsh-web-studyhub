import { access } from "node:fs/promises";
import { basename, join } from "node:path";
import { studyHomePath } from "./runtime/dsh-home.js";

const lazy = (loader) => {
  let promise;
  return () => (promise ??= loader().catch((error) => { promise = null; throw error; }));
};
const loadAtomicJson = lazy(() => import("./atomic-json.js"));
const loadStoreLock = lazy(() => import("./store-lock.js"));
const loadDescribeDeps = lazy(async () => {
  const [{ courseActivityRules }, { Store }] = await Promise.all([
    import("./course-active.js"),
    import("./store.js"),
  ]);
  return { courseActivityRules, Store };
});
const loadSearchDeps = lazy(async () => {
  const [{ Store }, { norm }, { cardStemText }] = await Promise.all([
    import("./store.js"),
    import("./domain.js"),
    import("./cloze-text.js"),
  ]);
  return { Store, norm, cardStemText };
});

/**
 * Cross-workspace notebook registry. Published notebooks stay in their own
 * workspace; the registry only records where each library lives so any
 * workspace's study panel can offer one-click jumps to the others.
 */
const registryPath = () => studyHomePath("notebooks.json");
const REGISTRY_VERSION = 1;
const emptyRegistry = () => ({ version: REGISTRY_VERSION, notebooks: [] });
/** A registry holds a notebooks list; a file that does not is damaged. */
const makeParseRegistry = (parseJsonObject) => (text) => {
  const registry = parseJsonObject(text);
  if (!Array.isArray(registry.notebooks)) throw new Error("notebooks.json must contain a notebooks array");
  return registry;
};

async function readRegistry() {
  const { inspectJsonFile, parseJsonObject } = await loadAtomicJson();
  const found = await inspectJsonFile(registryPath(), { parse: makeParseRegistry(parseJsonObject), supported: REGISTRY_VERSION });
  return found.status === "ok" ? found.value : emptyRegistry();
}

/** Serialize the entire read/modify/write transaction across processes. A registry that cannot be read or that a newer release wrote is never
    replaced; a damaged one is backed up, then started afresh (#1354 D11). */
async function updateRegistry(update) {
  const [{ atomicUpdateJson, backupThenRecover, parseJsonObject }, { withStoreLock }] = await Promise.all([
    loadAtomicJson(),
    loadStoreLock(),
  ]);
  const target = registryPath();
  // The board lives in the same folder: one in-process queue for both, the file lock only between processes (lib/store-lock.js).
  return withStoreLock(join(target, ".."), async () => {
    let result;
    await atomicUpdateJson(target, (prev) => {
      const registry = prev ?? emptyRegistry();
      result = update(registry);
      return registry;
    }, { parse: makeParseRegistry(parseJsonObject), supported: REGISTRY_VERSION, space: 2, onCorrupt: backupThenRecover(target, null) });
    return result;
  });
}
const libraryExists = (root) =>
  access(join(root, "study-workspace.json")).then(
    () => true,
    () => false,
  );
/** Live read-only stats for one entry; a missing library reads as absent. */
async function describe(entry, currentRoot) {
  const exists = await libraryExists(entry.root);
  const base = {
    root: entry.root,
    workspace: entry.workspace || "",
    title: entry.title || basename(entry.workspace || entry.root),
    publishedAt: entry.publishedAt || null,
    current: entry.root === currentRoot,
    exists,
    decks: [],
    deckCount: 0,
    dueToday: 0,
  };
  if (!exists) return base;
  try {
    const { courseActivityRules, Store } = await loadDescribeDeps();
    const s = await new Store(entry.root).read();
    const rules = courseActivityRules(s);
    const decks = s.decks.map((d) => {
      const cards = d.cards.filter((q) => !q.suspended);
      return {
        id: d.id,
        title: d.title,
        folder: d.folder || "",
        archived: !!d.archived,
        ...(rules.deckActive(d) ? {} : { inactive: true }),
        count: cards.length,
        due: cards.filter(
          (q) => !q.review?.due_at || Date.parse(q.review.due_at) <= Date.now(),
        ).length,
      };
    });
    return {
      ...base,
      decks: decks.slice(0, 50),
      deckCount: decks.filter((d) => !d.archived).length,
      // Parked courses (lib/course-active.js) are not part of what is due today.
      dueToday: decks.filter((d) => !d.archived && !d.inactive).reduce((n, d) => n + d.due, 0),
    };
  } catch {
    return { ...base, exists: false };
  }
}
const byRecency = (a, b) =>
  a.current === b.current
    ? String(b.publishedAt || "").localeCompare(String(a.publishedAt || ""))
    : a.current
      ? -1
      : 1;
export async function listNotebooks(currentRoot) {
  const registry = await readRegistry();
  const described = await Promise.all(
    registry.notebooks
      .filter((e) => e && typeof e.root === "string")
      .map((e) => describe(e, currentRoot)),
  );
  return {
    registryPath: registryPath(),
    currentRoot,
    notebooks: described.filter(Boolean).sort(byRecency),
  };
}
export async function publishNotebook(cwd, currentRoot) {
  return updateRegistry((registry) => {
    const now = new Date().toISOString();
    const entry = {
      root: currentRoot,
      workspace: cwd,
      title: basename(cwd),
      publishedAt:
        registry.notebooks.find((e) => e?.root === currentRoot)?.publishedAt ||
        now,
    };
    registry.notebooks = [
      ...registry.notebooks.filter((e) => e?.root !== currentRoot),
      entry,
    ];
    return entry;
  });
}
export async function unpublishNotebook(currentRoot) {
  return updateRegistry((registry) => {
    registry.notebooks = registry.notebooks.filter(
      (e) => e?.root !== currentRoot,
    );
  });
}
const SEARCH_LIMIT = 50;
/** Read-only search across published libraries by title, topic, objective or current question stem. */
export async function searchNotebooks(query) {
  const { Store, norm: normSearch, cardStemText } = await loadSearchDeps();
  const q = normSearch(query);
  if (!q || q.length > 100)
    throw new Error("A 1–100 character query is required");
  const registry = await readRegistry();
  const noteTitles = [], deckTitles = [], cards = [];
  for (const entry of registry.notebooks) {
    if (!entry || typeof entry.root !== "string") continue;
    let s;
    try {
      s = await new Store(entry.root).read();
    } catch {
      continue;
    }
    const location = { root: entry.root, workspace: entry.workspace || "", title: entry.title || basename(entry.workspace || entry.root) };
    for (const note of s.notes || []) {
      if (!note?.id || note.archived || note.kind === "daily-recap-history" || !normSearch(note.title).includes(q)) continue;
      noteTitles.push({
        ...location, noteId: note.id, noteTitle: note.title,
        deckId: "", deckTitle: "", topic: "", cardId: "", prompt: "", due: 0,
      });
      if (noteTitles.length === SEARCH_LIMIT) return { items: noteTitles };
    }
    for (const deck of s.decks) {
      if (noteTitles.length + deckTitles.length >= SEARCH_LIMIT) break;
      if (deck.archived) continue;
      if (normSearch(deck.title).includes(q))
        deckTitles.push({
          ...location,
          deckId: deck.id,
          deckTitle: deck.title,
          topic: "",
          cardId: "",
          prompt: "",
          due: 0,
        });
      for (const card of deck.cards) {
        if (noteTitles.length + deckTitles.length + cards.length >= SEARCH_LIMIT) break;
        if (card.suspended) continue;
        const prompt = cardStemText(card);
        const hit =
          normSearch(card.topic).includes(q) ||
          normSearch(prompt).includes(q) ||
          normSearch(card.objective).includes(q);
        if (!hit) continue;
        cards.push({
          ...location,
          deckId: deck.id,
          deckTitle: deck.title,
          topic: card.topic || "",
          cardId: card.id,
          prompt,
          due:
            !card.review?.due_at || Date.parse(card.review.due_at) <= Date.now()
              ? 1
              : 0,
        });
      }
    }
  }
  return { items: [...noteTitles, ...deckTitles, ...cards].slice(0, SEARCH_LIMIT) };
}
