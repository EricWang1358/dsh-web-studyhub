import { readFile, readdir, realpath } from "node:fs/promises";
import { join, isAbsolute, relative, basename } from "node:path";
import { createHash } from "node:crypto";
import { initialReview } from "./domain.js";

async function markdownFiles(root) {
  const files = [];
  async function visit(dir) {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      if (e.isSymbolicLink()) continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) await visit(p);
      else if (e.name.endsWith(".md")) files.push(p);
      if (files.length > 1000)
        throw new Error("Import limited to 1,000 Markdown files");
    }
  }
  try {
    await visit(root);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  return files;
}
function stripBom(raw) {
  return raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
}
function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function validId(value) {
  if (typeof value === "number")
    return Number.isFinite(value) ? String(value) : "";
  return typeof value === "string" ? value.trim() : "";
}
function topicFromMeta(meta) {
  const area = typeof meta.area === "string" ? meta.area.trim() : "";
  if (area) return area;
  if (Array.isArray(meta.tags)) {
    for (const tag of meta.tags) {
      const trimmed = typeof tag === "string" ? tag.trim() : "";
      if (trimmed) return trimmed;
    }
  } else if (typeof meta.tags === "string") {
    const trimmed = meta.tags.trim();
    if (trimmed) return trimmed;
  }
  return "General";
}
async function document(raw) {
  const match = stripBom(raw).match(
    /^---\r?\n(?:([\s\S]*?)\r?\n)?---(?:\r?\n([\s\S]*)|$)/,
  );
  if (!match) throw new Error("Missing YAML frontmatter");
  // Only a legacy import needs a YAML parser: loading it at start-up cost every host start ~140 ms.
  const { parse } = await import("yaml");
  const meta = parse(match[1] ?? "");
  if (!isPlainObject(meta)) throw new Error("Invalid YAML frontmatter");
  return { meta, body: match[2] ?? "" };
}
function section(body, title) {
  return (
    body
      .match(
        new RegExp(
          "^## " + title + "\\s*\\r?\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))",
          "mi",
        ),
      )?.[1]
      ?.trim() || ""
  );
}
export async function importLegacy(path) {
  if (!isAbsolute(path))
    throw new Error("Legacy library path must be absolute");
  const root = await realpath(path);
  let manifest;
  try {
    manifest = JSON.parse(
      stripBom(await readFile(join(root, "study-lib.json"), "utf8")),
    );
  } catch (e) {
    if (e?.code === "ENOENT") throw e;
    throw new Error("Invalid study-lib.json manifest", { cause: e });
  }
  if (!isPlainObject(manifest))
    throw new Error("Invalid study-lib.json manifest");
  const prefix =
    "legacy-" +
    createHash("sha256").update(root.toLowerCase()).digest("hex").slice(0, 12);
  const sources = [],
    cards = [],
    warnings = [],
    nodes = new Map();
  for (const file of await markdownFiles(join(root, "nodes"))) {
    try {
      const raw = await readFile(file, "utf8"),
        doc = await document(raw),
        nodeId = validId(doc.meta.id);
      if (!nodeId) throw new Error("Missing node id");
      const source = {
        id: `${prefix}-node-${nodeId}`,
        title: doc.meta.title || basename(file),
        text: doc.body,
        origin: relative(root, file),
      };
      sources.push(source);
      nodes.set(nodeId, source);
    } catch (e) {
      warnings.push(`${relative(root, file)}: ${e.message}`);
    }
  }
  for (const file of await markdownFiles(join(root, "quizzes"))) {
    try {
      const raw = await readFile(file, "utf8"),
        { meta, body } = await document(raw),
        quizId = validId(meta.id);
      if (!quizId) throw new Error("Missing quiz id");
      const prompt = section(body, "Prompt"),
        answer = section(body, "Answer");
      if (!prompt || !answer) {
        warnings.push(
          `${relative(root, file)}: missing Prompt or Answer, skipped`,
        );
        continue;
      }
      if (meta.review !== undefined && !isPlainObject(meta.review))
        throw new Error("Invalid review state");
      // Preserve legacy questions as self-assessed recall: never guess option keys from free prose.
      const review = { ...initialReview(), ...meta.review };
      if (
        !Number.isInteger(review.repetitions) ||
        review.repetitions < 0 ||
        !Number.isFinite(review.ease_factor) ||
        review.ease_factor <= 0 ||
        !Number.isFinite(review.interval_days) ||
        review.interval_days < 0 ||
        (review.due_at && !Number.isFinite(Date.parse(review.due_at)))
      )
        throw new Error("Invalid review state");
      const evidence = {
        id: `${prefix}-quiz-${quizId}`,
        title: meta.title || basename(file),
        text: body,
        origin: relative(root, file),
      };
      sources.push(evidence);
      cards.push({
        id: `${prefix}-${quizId}`,
        kind: "flashcard",
        topic: topicFromMeta(meta),
        objective: meta.summary || meta.title,
        prompt,
        answer,
        hint: section(body, "Hint"),
        explanation: section(body, "Explanation"),
        misconception: section(body, "Common Mistake"),
        rubric: section(body, "Scoring Rubric"),
        citations: [{ sourceId: evidence.id, quote: answer.slice(0, 1000) }],
        linkedNodes: Array.isArray(meta.linked_nodes) ? meta.linked_nodes : [],
        provenance: meta.provenance,
        review,
        legacy: true,
      });
    } catch (e) {
      warnings.push(`${relative(root, file)}: ${e.message}`);
    }
  }
  if (!cards.length)
    throw new Error("No importable quizzes found in this study library");
  if (new Set(cards.map((q) => q.id)).size !== cards.length)
    throw new Error("Legacy quiz IDs are not unique");
  return {
    sources,
    deck: {
      id: prefix,
      title: basename(root) + " · Imported",
      cards,
      importedAt: new Date().toISOString(),
    },
    warnings,
  };
}
