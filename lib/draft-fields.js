import { hasOptions } from './card-kinds.js';

/** @typedef {{id?: unknown, text?: unknown, explanation?: unknown, correct?: unknown}} DraftOptionInput */
/** @typedef {{id?: unknown, value?: unknown, aliases?: unknown, accept?: unknown}} DraftBlankInput */
/** @typedef {{text?: unknown, answers?: readonly (DraftBlankInput | null | undefined)[] | null}} DraftClozeInput */
/** @typedef {'options' | 'rubric' | 'rubricCriteria' | 'marks' | 'cloze'} OptionalDraftField */
/** @template T @typedef {Omit<T, OptionalDraftField> & Partial<Pick<T, Extract<keyof T, OptionalDraftField>>>} DraftWithoutInapplicableFields */
// Keep missing authored text visible as an empty draft field. Publication still
// rejects an empty field, while other sound cards can proceed independently.
export const DRAFT_TEXT_FIELDS = [
  "topic", "objective", "prompt", "answer", "hint", "explanation", "misconception",
];

// Models may use null for absent optional fields. Only omit those fields when
// they do not apply to this kind; never replace an invalid active answer key.
/** @template T @param {T} card */
export function omitInapplicableNullFields(card) {
  if (!card || typeof card !== "object" || Array.isArray(card)) return card;
  const next = /** @type {DraftWithoutInapplicableFields<T> & {kind?: unknown} & Partial<Record<OptionalDraftField, unknown>>} */ ({ ...card });
  if (!hasOptions(next.kind) && next.options === null) delete next.options;
  if (next.kind !== "open" && next.kind !== "task" && next.rubric === null) delete next.rubric;
  if (next.rubricCriteria === null) delete next.rubricCriteria;
  if (next.marks === null) delete next.marks;
  if (next.kind !== "cloze" && next.cloze === null) delete next.cloze;
  return next;
}

/** @param {Record<string, unknown>} card */
export function fillMissingDraftText(card) {
  const next = { ...card };
  for (const field of DRAFT_TEXT_FIELDS)
    if (next[field] === undefined || next[field] === null) next[field] = "";
  return next;
}

/** Retain the draft and library text-field shape when the cloze sentence is the entire prompt. */
/** @param {(Record<string, unknown> & {cloze?: {text?: unknown} | null}) | null | undefined} card */
export function fillMissingClozePrompt(card) {
  if (card?.kind === "cloze" && card.prompt === undefined && typeof card.cloze?.text === "string" && card.cloze.text.trim())
    return { ...card, prompt: "" };
  return card;
}

/** @param {unknown} value */
function sanitizeClozeStringList(value) {
  if (!Array.isArray(value)) return undefined;
  const cleaned = value.filter((item) => typeof item === "string" && item.trim().length > 0);
  return cleaned.length ? cleaned : undefined;
}

/** @param {Record<string, unknown>} card */
export function normalizeEditableDraftCard(card) {
  const next = /** @type {Record<string, unknown> & {cloze?: DraftClozeInput | null}} */ (fillMissingDraftText(card));
  // A partially shaped answer cannot be graded safely. Leave this card
  // visibly incomplete for repair instead of guessing an answer key.
  if (next.options !== undefined && (!Array.isArray(next.options) || next.options.some(/** @param {DraftOptionInput | null | undefined} option */ (option) =>
    !option || typeof option !== "object" || Array.isArray(option) ||
    typeof option.id !== "string" || typeof option.text !== "string" ||
    typeof option.explanation !== "string" || typeof option.correct !== "boolean")))
    next.options = [];
  if (next.cloze !== undefined) {
    if (!next.cloze || typeof next.cloze !== "object" || Array.isArray(next.cloze) ||
      typeof next.cloze.text !== "string" || !Array.isArray(next.cloze.answers) ||
      next.cloze.answers.some(/** @param {DraftBlankInput | null | undefined} answer */ (answer) => !answer || typeof answer !== "object" || Array.isArray(answer) ||
        typeof answer.id !== "string" || typeof answer.value !== "string")) {
      next.cloze = {
        text: !Array.isArray(next.cloze) && typeof next.cloze?.text === "string" ? next.cloze.text : "",
        answers: [],
      };
    } else if (next.cloze.answers.some(/** @param {DraftBlankInput} answer */ (answer) => answer.aliases !== undefined || answer.accept !== undefined)) {
      next.cloze = {
        ...next.cloze,
        answers: next.cloze.answers.map(/** @param {DraftBlankInput} answer */ (answer) => {
          if (answer.aliases === undefined && answer.accept === undefined) return answer;
          const cleaned = { ...answer };
          if (cleaned.aliases !== undefined) {
            const aliases = sanitizeClozeStringList(cleaned.aliases);
            if (aliases) cleaned.aliases = aliases;
            else delete cleaned.aliases;
          }
          if (cleaned.accept !== undefined) {
            const accept = sanitizeClozeStringList(cleaned.accept);
            if (accept) cleaned.accept = accept;
            else delete cleaned.accept;
          }
          return cleaned;
        }),
      };
    }
  }
  if (next.rubric !== undefined && typeof next.rubric !== "string") next.rubric = "";
  if (next.marks !== undefined && (typeof next.marks !== "number" || !Number.isFinite(next.marks) || next.marks <= 0)) delete next.marks;
  if (next.rubricCriteria !== undefined && (!Array.isArray(next.rubricCriteria) || next.rubricCriteria.some(/** @param {{keyPoints?: unknown} | null | undefined} c */ (c) =>
    !c || typeof c !== "object" || Array.isArray(c) || (c.keyPoints !== undefined && !Array.isArray(c.keyPoints)))))
    delete next.rubricCriteria;
  if (next.focus !== undefined && typeof next.focus !== "boolean") delete next.focus;
  if (next.difficulty !== undefined && !(/** @type {readonly unknown[]} */ (["foundation", "application", "advanced"])).includes(next.difficulty)) delete next.difficulty;
  return next;
}
