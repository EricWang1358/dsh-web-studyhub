import { createHash } from "node:crypto";
import { id } from "./util.js";
import { draftShapeErrors, quoteFound, validateDeck } from "./domain.js";
import { normalizeEditableDraftCard } from "./draft-fields.js";
import { isJsonCardSource, JSON_CARD_SOURCE } from "./source-provenance.js";
import { isLibraryListSource } from "./exam-point-list.js";
import { hasTitle } from "./document-title.js";
import { repairTexEscapes, restoreTexControlChars } from "./tex-text.js";
import { TRUE_FALSE, trueFalseOptions } from "./true-false.js";
import { criteriaMarks, renderRubric } from "./case-study.js";

export const MAX_JSON_IMPORT_CHARS = 500_000;
/** The card keys an import keeps (citations are matched separately, id is always new); every other key is dropped. */
export const IMPORT_CARD_FIELDS = Object.freeze(["kind", "topic", "objective", "prompt", "answer", "hint", "explanation", "misconception", "rubric", "rubricCriteria", "marks", "options", "cloze", "focus", "difficulty"]);

/** Strip UTF-8 BOM, outer whitespace, and a single matching outer Markdown JSON fence (3+ backticks or tildes). */
export function stripJsonFence(text) {
  const trimmed = String(text ?? "").replace(/^\uFEFF/, "").trim();
  const open = /^(`{3,}|~{3,})[ \t]*(?:jsonc?)?[ \t]*\r?\n([\s\S]*)$/i.exec(trimmed);
  if (!open) return trimmed;
  const fence = open[1];
  const fenceChar = fence[0];
  const restLines = open[2].split(/\r?\n/);
  const closeRe = new RegExp(`^[ \\t]*${fenceChar}{${fence.length},}[ \\t]*$`);
  const closeIdx = restLines.findIndex((line) => closeRe.test(line));
  if (closeIdx !== restLines.length - 1) return trimmed;
  return restLines.slice(0, closeIdx).join("\n");
}

const hasRenderableKeyPoint = (point) =>
  (typeof point === "string" && point.trim().length > 0) ||
  (!!point && typeof point === "object" && !Array.isArray(point) && typeof point.text === "string" && point.text.trim().length > 0);

function hasRenderableCriteria(criteria) {
  if (!Array.isArray(criteria) || !criteria.length) return false;
  return criteria.every((criterion) =>
    !!criterion && typeof criterion === "object" && !Array.isArray(criterion) &&
    typeof criterion.label === "string" && criterion.label.trim().length > 0 &&
    typeof criterion.descriptor === "string" && criterion.descriptor.trim().length > 0 &&
    typeof criterion.marks === "number" && Number.isFinite(criterion.marks) && criterion.marks > 0 &&
    (criterion.keyPoints === undefined || (Array.isArray(criterion.keyPoints) && criterion.keyPoints.every(hasRenderableKeyPoint))),
  );
}

/** Prepare everything before the caller writes either the source or the draft. */
export function prepareJsonImport(text, existingSources = []) {
  if (typeof text !== "string" || !text.trim()) throw new Error("请粘贴 JSON 或选择 JSON/TXT 文件");
  if (text.length > MAX_JSON_IMPORT_CHARS) throw new Error("导入内容不能超过 500,000 字符");
  const raw = stripJsonFence(text);
  let input;
  // A valid user-authored JSON file is authoritative, including real tabs and newlines.
  try { input = JSON.parse(raw); }
  catch (error) {
    // LaTeX that was not double-escaped for JSON (\( \alpha) is repaired; any other error stays an error.
    const repaired = repairTexEscapes(raw);
    try { if (repaired === raw) throw error; input = restoreTexControlChars(JSON.parse(repaired)); }
    catch { throw new Error(`JSON 格式错误：${error.message}`); }
  }
  if (!input || Array.isArray(input) || typeof input !== "object") throw new Error("JSON 顶层必须是包含 title 和 cards 的对象");
  if (!Array.isArray(input.cards) || !input.cards.length) throw new Error("cards 必须包含至少一道题");
  if (input.folder !== undefined && typeof input.folder !== "string") throw new Error("folder 必须为字符串");
  if (input.course !== undefined && (typeof input.course !== "string" || input.course.trim().length > 200))
    throw new Error("course 必须是不超过 200 字的字符串");
  const source = { id: id(), title: `JSON 导入：${typeof input.title === "string" ? input.title : "未命名"}`,
    text: raw, provenance: JSON_CARD_SOURCE, createdAt: new Date().toISOString() };
  const evidenceSources = existingSources.filter(candidate => candidate && !candidate.archived && !candidate.historical &&
    !isLibraryListSource(candidate) && !isJsonCardSource(candidate));
  let unmatchedCitations = 0;
  // Identical files imported independently have no shared local ids. Seed once, never rehash an edited card.
  const origin = createHash("sha256").update(JSON.stringify(input.cards)).digest("hex");
  const cards = input.cards.map((q, i) => {
    if (!q || Array.isArray(q) || typeof q !== "object") throw new Error(`第 ${i + 1} 题必须是对象`);
    const inherited = q.syncId ?? q.id;
    const syncId = typeof inherited === "string" && /^(?:[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}|[a-f0-9]{64}:\d{1,6})$/i.test(inherited)
      ? inherited : origin + ":" + i;
    const card = { id: id(), syncId };
    for (const key of IMPORT_CARD_FIELDS) {
      if (q[key] !== undefined) card[key] = structuredClone(q[key]);
    }
    // A 判断题's options are read by their verdict (对/错, true/false in any case, T/F, as id or text) and put in the fixed form; anything else is left for the validator.
    if (card.kind === TRUE_FALSE && Array.isArray(card.options)) card.options = trueFalseOptions(card.options, card.prompt);
    if ((card.kind === "task" || card.kind === "open") && hasRenderableCriteria(card.rubricCriteria)) {
      const renderable = card.rubricCriteria.map((criterion) => (
        Array.isArray(criterion.keyPoints)
          ? { ...criterion, keyPoints: criterion.keyPoints.map((point) => (typeof point === "string" ? point : point.text)) }
          : criterion
      ));
      card.rubricCriteria = renderable;
      if (card.marks === undefined) card.marks = criteriaMarks(renderable);
      if (!card.rubric) card.rubric = renderRubric(renderable);
    }
    const matched = [];
    if (q.citations !== undefined && !Array.isArray(q.citations)) unmatchedCitations++;
    for (const ref of Array.isArray(q.citations) ? q.citations : []) {
      const quote = typeof ref?.quote === "string" ? ref.quote.trim() : "";
      const candidates = quote.length >= 12 ? evidenceSources.filter((candidate) =>
        (!ref?.sourceId || candidate.id === ref.sourceId) &&
        (!ref?.sourceTitle || hasTitle(candidate, ref.sourceTitle)) &&
        quoteFound(candidate.text, quote)) : [];
      if (candidates.length !== 1) { unmatchedCitations++; continue; }
      if (!matched.some((item) => item.sourceId === candidates[0].id && item.quote === quote))
        matched.push({ sourceId: candidates[0].id, quote });
    }
    card.importedFromJson = true;
    card.citations = matched;
    return normalizeEditableDraftCard(card);
  });
  // Keep the original import as provenance, without treating a question as its own evidence.
  source.text = input.cards.map((q) => JSON.stringify(q, null, 2)).join("\n\n");
  const deck = { id: id(), title: input.title, folder: input.folder || "",
    ...(input.course !== undefined ? { course: input.course.trim() } : {}),
    cards, createdAt: source.createdAt, draftVersion: 1 };
  const shapeErrors = draftShapeErrors(deck);
  if (shapeErrors.length) throw new Error(`导入结构错误：\n${shapeErrors.join("\n")}`);
  const report = validateDeck(deck, [source, ...existingSources]);
  deck.quality = { ...report, warnings: [...report.warnings,
    ...(unmatchedCitations ? [`${unmatchedCitations} 条外部引用未能唯一匹配学习库资料，已跳过；原始内容仍保存在导入资料中。`] : [])] };
  return { source, deck };
}
