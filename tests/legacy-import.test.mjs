import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importLegacy } from "../lib/legacy.js";

async function createLib(t, manifest = "{}", { nodes = {}, quizzes = {} } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "study-legacy-"));
  t.after(() =>
    rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }),
  );
  await writeFile(join(dir, "study-lib.json"), manifest, "utf8");
  if (Object.keys(nodes).length) {
    await mkdir(join(dir, "nodes"), { recursive: true });
    for (const [name, content] of Object.entries(nodes))
      await writeFile(join(dir, "nodes", name), content, "utf8");
  }
  await mkdir(join(dir, "quizzes"), { recursive: true });
  for (const [name, content] of Object.entries(quizzes))
    await writeFile(join(dir, "quizzes", name), content, "utf8");
  return dir;
}

const validQuiz = (id = "q1", extraMeta = "") =>
  `---\nid: ${id}\ntitle: Sample ${id}\n${extraMeta}---\n\n## Prompt\nWhat is ${id}?\n\n## Answer\nAnswer for ${id}.\n`;

test("rejects corrupt or non-object study-lib.json and accepts BOM-prefixed object manifest", async (t) => {
  for (const badManifest of ["{broken", "[]", "null", '"text"']) {
    const dir = await createLib(t, badManifest, {
      quizzes: { "q1.md": validQuiz() },
    });
    await assert.rejects(
      importLegacy(dir),
      /Invalid study-lib\.json manifest/,
      `should reject manifest: ${badManifest}`,
    );
  }

  const bomDir = await createLib(t, "\uFEFF{}", {
    quizzes: { "q1.md": validQuiz() },
  });
  const result = await importLegacy(bomDir);
  assert.equal(result.deck.cards.length, 1);
  assert.deepEqual(result.warnings, []);
});

test("imports UTF-8 BOM-prefixed, CRLF, and numeric-id node and quiz markdown files cleanly", async (t) => {
  const crlfQuiz = validQuiz(101).replace(/\n/g, "\r\n");
  const dir = await createLib(t, "{}", {
    nodes: {
      "n1.md": "\uFEFF---\nid: n1\ntitle: Cell\n---\n\nCell structure notes.\n",
      "n101.md": "\uFEFF---\r\nid: 101\r\ntitle: Numeric Node\r\n---\r\n\r\nCRLF body.\r\n",
    },
    quizzes: {
      "q1.md": `\uFEFF${validQuiz("q1")}`,
      "q101.md": `\uFEFF${crlfQuiz}`,
    },
  });
  const result = await importLegacy(dir);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.deck.cards.length, 2);
  assert.equal(result.sources.length, 4);
  assert.ok(result.sources.some((s) => s.id.endsWith("-node-n1")));
  assert.ok(result.sources.some((s) => s.id.endsWith("-node-101")));
  assert.ok(result.sources.some((s) => s.id.endsWith("-quiz-q1")));
  assert.ok(result.sources.some((s) => s.id.endsWith("-quiz-101")));
  assert.ok(result.deck.cards.some((c) => c.id.endsWith("-101")));
});

test("rejects empty, scalar, and array YAML frontmatter with Invalid YAML frontmatter warning", async (t) => {
  const quizBody = "\n## Prompt\nQ?\n\n## Answer\nA.\n";
  const dir = await createLib(t, "{}", {
    quizzes: {
      "empty.md": `---\n---\n${quizBody}`,
      "null.md": `---\nnull\n---\n${quizBody}`,
      "scalar.md": `---\nhello\n---\n${quizBody}`,
      "array.md": `---\n- a\n---\n${quizBody}`,
      "good.md": validQuiz("good"),
    },
  });
  const result = await importLegacy(dir);
  assert.equal(result.deck.cards.length, 1);
  assert.ok(result.deck.cards[0].id.endsWith("-good"));
  assert.equal(result.warnings.length, 4);
  for (const name of ["empty.md", "null.md", "scalar.md", "array.md"]) {
    assert.ok(
      result.warnings.some(
        (w) => w.includes(name) && w.includes("Invalid YAML frontmatter"),
      ),
      `expected Invalid YAML frontmatter warning for ${name}: ${result.warnings.join("; ")}`,
    );
  }
});

test("warns and skips malformed node files without crashing sibling nodes or quizzes", async (t) => {
  const dir = await createLib(t, "{}", {
    nodes: {
      "no-fm.md": "Plain markdown without frontmatter.\n",
      "array-fm.md": "---\n- item\n---\n\nBody.\n",
      "no-id.md": "---\ntitle: Missing Id Node\n---\n\nBody.\n",
      "good.md": "---\nid: node-ok\ntitle: Valid Node\n---\n\nValid body.\n",
    },
    quizzes: {
      "q1.md": validQuiz("q-ok"),
    },
  });
  const result = await importLegacy(dir);
  assert.equal(result.deck.cards.length, 1);
  assert.equal(result.sources.length, 2);
  assert.ok(result.sources.some((s) => s.id.endsWith("-node-node-ok")));
  assert.ok(!result.sources.some((s) => s.id.includes("undefined")));
  assert.equal(result.warnings.length, 3);
  assert.ok(
    result.warnings.some(
      (w) => w.includes("no-fm.md") && w.includes("Missing YAML frontmatter"),
    ),
  );
  assert.ok(
    result.warnings.some(
      (w) => w.includes("array-fm.md") && w.includes("Invalid YAML frontmatter"),
    ),
  );
  assert.ok(
    result.warnings.some(
      (w) => w.includes("no-id.md") && w.includes("Missing node id"),
    ),
  );
});

test("warns and skips quizzes with missing id or non-object review state", async (t) => {
  const dir = await createLib(t, "{}", {
    quizzes: {
      "no-id.md": "---\ntitle: No Id\n---\n\n## Prompt\nP\n\n## Answer\nA\n",
      "blank-id.md": validQuiz('"   "'),
      "review-str.md": validQuiz("r-str", "review: bad\n"),
      "review-arr.md": validQuiz("r-arr", "review:\n  - 1\n"),
      "review-num.md": validQuiz("r-num", "review: 42\n"),
      "valid.md": validQuiz("q-valid"),
    },
  });
  const result = await importLegacy(dir);
  assert.equal(result.deck.cards.length, 1);
  assert.ok(result.deck.cards[0].id.endsWith("-q-valid"));
  assert.equal(result.sources.length, 1);
  assert.ok(!result.sources[0].id.includes("undefined"));
  assert.equal(result.warnings.length, 5);
  assert.ok(
    result.warnings.some(
      (w) => w.includes("no-id.md") && w.includes("Missing quiz id"),
    ),
  );
  assert.ok(
    result.warnings.some(
      (w) => w.includes("blank-id.md") && w.includes("Missing quiz id"),
    ),
  );
  for (const name of ["review-str.md", "review-arr.md", "review-num.md"]) {
    assert.ok(
      result.warnings.some(
        (w) => w.includes(name) && w.includes("Invalid review state"),
      ),
      `expected Invalid review state warning for ${name}`,
    );
  }
});

test("normalizes quiz string/array tags into topic and non-array linked_nodes into empty array", async (t) => {
  const dir = await createLib(t, "{}", {
    quizzes: {
      "str-tags.md": validQuiz(
        "q-str",
        "tags: biology\nlinked_nodes: node-1\n",
      ),
      "arr-tags.md": validQuiz(
        "q-arr",
        'tags:\n  - "  physics  "\nlinked_nodes:\n  - node-2\n',
      ),
      "area-wins.md": validQuiz(
        "q-area",
        'area: "  Chemistry  "\ntags: biology\n',
      ),
    },
  });
  const result = await importLegacy(dir);
  assert.deepEqual(result.warnings, []);
  const byId = Object.fromEntries(
    result.deck.cards.map((c) => [c.id.split("-").slice(-2).join("-"), c]),
  );
  assert.equal(byId["q-str"].topic, "biology");
  assert.deepEqual(byId["q-str"].linkedNodes, []);
  assert.equal(byId["q-arr"].topic, "physics");
  assert.deepEqual(byId["q-arr"].linkedNodes, ["node-2"]);
  assert.equal(byId["q-area"].topic, "Chemistry");
  assert.deepEqual(byId["q-area"].linkedNodes, []);
});
