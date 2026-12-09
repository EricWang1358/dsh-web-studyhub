import { randomInt } from "node:crypto";
import { citationCheck, quotePages } from "./quote-match.js";
import { stripCodeMarkup } from "./notation.js";
import { CLOZE_MARK, cardStemText, clozeContext, clozeContextTranslation, codeBlockBlankLangs, stripOuterCodeFence } from "./cloze-text.js";
import { omitInapplicableNullFields } from "./draft-fields.js";
import { currentTranslation } from './translation-source.js';
import { answerCardShapeErrors } from './answer-card.js';
import { CARD_DIFFICULTIES, CARD_KIND_IDS, fixedOptionsOf, hasOptions, isCardDifficulty, isCardKind, kindOf, oneAnswer, publicTaskRubric } from './card-kinds.js';
export { CARD_DIFFICULTIES };

/** @typedef {import("./cloze-text.js").BlankFields} StoredBlank */
/** @typedef {import("./translation-source.js").TranslationCard} TranslationCard */
/** @typedef {import("./translation-source.js").CachedTranslation} CachedTranslation */
/** @typedef {import("./quote-match.js").QuoteSources} QuoteSources */
/** @typedef {{title?: unknown, cards?: unknown, systemKind?: unknown}} DeckInput */
/** @typedef {{kind?: unknown, rubricCriteria?: unknown, marks?: unknown}} RubricInput */
/** @typedef {{id: string}} OptionId */
/** @typedef {OptionId & {text: string}} VisibleOption */
/** @typedef {VisibleOption & {explanation: string, correct: boolean}} AnswerOption */
/** @typedef {{kind?: unknown, options?: readonly OptionId[] | null}} OptionCard */
/** @typedef {{card?: OptionCard | null, order?: readonly string[] | null}} RoundEntry */
/** @typedef {StoredBlank & {id: string, accept?: Iterable<unknown> | null, code?: boolean, caseSensitive?: boolean}} GradeBlank */
/** @typedef {{cloze?: {text?: string | null, answers?: readonly GradeBlank[] | null} | null}} GradeCard */
/** @typedef {{id: string, label: string, marks: number, descriptor?: string}} PublicCriterion */
/** @typedef {Omit<TranslationCard, "options"> & {
 *   id?: string, topic?: string, hint?: string, options?: readonly VisibleOption[] | null,
 *   rubric?: unknown, rubricCriteria?: PublicCriterion[], marks?: number, difficulty?: unknown,
 *   importedFromJson?: unknown, sourceQa?: unknown, focus?: unknown, flag?: string | null,
 *   publicationIssues?: readonly string[] | null, publicationUngrable?: unknown, translation?: CachedTranslation | null
 * }} PublicCardInput */

// The scheduler (FSRS-6) lives in a pure module so the Settings preview and the answer buttons run the same code.
export { defaults, checkSettings, initialReview, schedule, focusScheduleSettings, FOCUS_RETENTION_BOOST, LEGACY_KEYS } from "./sm2.js";
/** @template T @param {Iterable<T>} values */
export const shuffled = (values) => {
  const out = [...values];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};
/** The order a practice round shows a card's options in: shuffled, except the fixed options of a kind (判断题: 对 before 错); undefined without options.
 * @param {OptionCard | null | undefined} card
 */
export const optionOrder = (card) => {
  if (!isList(card?.options)) return undefined;
  const ids = card.options.map((o) => o.id), fixed = fixedOptionsOf(card.kind);
  if (!fixed) return shuffled(ids);
  const ordered = fixed.map((o) => o.id).filter((id) => ids.includes(id));
  // A card whose options are not the fixed ones (the validator refuses it on save, but a stored one may exist) keeps its own order.
  return ordered.length === ids.length ? ordered : ids;
};
/** The option ids of a round's entry in the order the round shows them: the order the round fixed, or, for an entry stored without one (a side
    question opened before those rounds kept an order), the card's own order, the same on every read. undefined when the card has no options.
 * @param {RoundEntry | null | undefined} entry
 */
export const entryOptionOrder = (entry) => {
  if (!isList(entry?.card?.options) || !entry.card.options.length) return undefined;
  return isList(entry.order) && entry.order.length ? entry.order : entry.card.options.map((o) => o.id);
};
// Verbatim-citation matching lives in lib/quote-match.js (one rule for the plan, the author, the repair and publishing).
export { quoteKey, quoteFound } from "./quote-match.js";

/** The comparison key of a text: code markup (backticks, fences) is not meaning, so `#` and # are the same text. @param {unknown} s */
export const norm = (s) =>
  stripCodeMarkup(s)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
/** @param {unknown} v @returns {v is string} */
const text = (v) => typeof v === "string" && v.trim().length > 0;
/** @param {unknown} value @returns {value is number} */
const finiteNumber = (value) => typeof value === "number" && Number.isFinite(value);
/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
/** @param {unknown} value @returns {value is readonly unknown[]} */
const isList = (value) => Array.isArray(value);
/** @param {unknown} value @returns {value is AnswerOption} */
const isAnswerOption = (value) => isRecord(value) && typeof value.id === "string" && typeof value.text === "string" &&
  typeof value.explanation === "string" && typeof value.correct === "boolean";
/** Blank keys never establish a duplicate; a cloze uses the sentence with blanks in place. */
/** @param {{objective?: unknown} | null | undefined} card */
export const cardObjectiveKey = (card) => norm(card?.objective);
/** @param {Parameters<typeof cardStemText>[0]} card */
export const cardPromptKey = (card) => norm(cardStemText(card));
/** The text fields every card has (validateDeck, draftShapeErrors; the main session reads them in library.context area decks). */
export const REQUIRED_CARD_FIELDS = Object.freeze(["id", "kind", "topic", "objective", "prompt", "answer", "hint", "explanation", "misconception"]);
/** The question kinds (lib/card-kinds.js holds what each one is). */
export const CARD_KINDS = CARD_KIND_IDS;
/* Case-study questions (WP12) are open cards with marks and structured rubric
   criteria: [{ id, label, marks, descriptor, keyPoints: string[] }]. The marks
   of the criteria add up to the question's marks, so a grader can award each
   criterion separately. Cards without criteria are unaffected. */
/** @param {RubricInput | null | undefined} card */
export function rubricCriteriaIssues(card) {
  const criteria = card?.rubricCriteria;
  if (criteria === undefined) return [];
  const issues = [];
  if (card?.kind !== "open" && card?.kind !== "task") issues.push("only open or task questions take rubric criteria");
  const marks = card?.marks;
  if (!finiteNumber(marks) || marks <= 0) issues.push("rubric criteria need positive question marks");
  if (!isList(criteria) || !criteria.length) return [...issues, "rubric criteria need at least one criterion"];
  const ids = new Set();
  let sum = 0;
  for (const [index, criterion] of criteria.entries()) {
    if (!isRecord(criterion)) {
      issues.push(`criterion ${index + 1} must be an object`);
      continue;
    }
    if (!text(criterion.id)) { issues.push(`criterion ${index + 1} needs an id`); continue; }
    const name = criterion.id.trim();
    if (ids.has(name)) issues.push(`duplicate criterion id ${name}`);
    ids.add(name);
    if (!text(criterion.label)) issues.push(`criterion ${name} needs a label`);
    if (!text(criterion.descriptor)) issues.push(`criterion ${name} needs a descriptor`);
    if (!finiteNumber(criterion.marks) || criterion.marks <= 0) issues.push(`criterion ${name} needs positive marks`);
    else sum += criterion.marks;
    if (criterion.keyPoints !== undefined && (!isList(criterion.keyPoints) || criterion.keyPoints.some((point) => !text(point))))
      issues.push(`criterion ${name} key points must be non-empty text`);
  }
  if (finiteNumber(marks) && marks > 0 && Math.abs(sum - marks) > 1e-9)
    issues.push(`rubric criteria marks add up to ${Math.round(sum * 100) / 100}, not ${marks}`);
  return issues;
}
/** @param {Record<string, unknown>} card @param {string} label */
function optionalCardShape(card, label) {
  const errors = [];
  if (card.rubric !== undefined && typeof card.rubric !== "string") errors.push(`${label}: rubric must be text`);
  if (card.focus !== undefined && typeof card.focus !== "boolean") errors.push(`${label}: focus must be boolean`);
  if (card.difficulty !== undefined && !isCardDifficulty(card.difficulty)) errors.push(`${label}: invalid difficulty`);
  if (card.marks !== undefined && (typeof card.marks !== "number" || !Number.isFinite(card.marks))) errors.push(`${label}: marks must be a number`);
  if (card.rubricCriteria !== undefined && (!isList(card.rubricCriteria) || card.rubricCriteria.some((criterion) => !isRecord(criterion))))
    errors.push(`${label}: rubricCriteria must be a list of criteria`);
  const options = isList(card.options) && card.options.every(isAnswerOption) ? card.options : undefined;
  if (card.options !== undefined && !options)
    errors.push(`${label}: options have an invalid shape`);
  // The 分析题答案卡 (lib/answer-card.js) of a case question: its own checks made it; here only its shape, so a bad one never breaks the reveal.
  for (const issue of answerCardShapeErrors(card.answerCard)) errors.push(`${label}: ${issue}`);
  if (card.cloze !== undefined && (!isRecord(card.cloze) ||
    typeof card.cloze.text !== "string" || !isList(card.cloze.answers) ||
    card.cloze.answers.some((answer) => !isRecord(answer) ||
      typeof answer.id !== "string" || typeof answer.value !== "string" ||
      (answer.accept !== undefined && (!isList(answer.accept) || answer.accept.some(value => typeof value !== "string"))))))
    errors.push(`${label}: cloze has an invalid shape`);
  if (card.companionRef !== undefined && card.companionRef !== null && (!isRecord(card.companionRef) ||
    typeof card.companionRef.companionId !== "string" || !card.companionRef.companionId.trim()))
    errors.push(`${label}: companionRef needs a companionId`);
  return { errors, options };
}
/** Drafts may contain unfinished content, but must remain safe to edit and render. @param {DeckInput | null | undefined} deck */
export function draftShapeErrors(deck) {
  const errors = [];
  if (!text(deck?.title)) errors.push("Deck title is required");
  if (!isList(deck?.cards) || !deck.cards.length)
    return [...errors, "Deck must contain at least one card"];
  const ids = new Set();
  for (const [index, rawCard] of deck.cards.entries()) {
    const card = omitInapplicableNullFields(rawCard);
    const label = `Card ${index + 1}`;
    if (!isRecord(card)) {
      errors.push(`${label}: expected object`);
      continue;
    }
    for (const key of REQUIRED_CARD_FIELDS)
      if (typeof card[key] !== "string") errors.push(`${label}: ${key} must be text`);
    if (typeof card.id === "string") {
      if (!card.id.trim() || ids.has(card.id)) errors.push(`${label}: id must be unique and non-empty`);
      ids.add(card.id);
    }
    if (!isCardKind(card.kind))
      errors.push(`${label}: unsupported kind`);
    errors.push(...optionalCardShape(card, label).errors);
    if (!isList(card.citations) || card.citations.some((ref) =>
      !isRecord(ref) ||
      typeof ref.sourceId !== "string" || typeof ref.quote !== "string"))
      errors.push(`${label}: citations need sourceId and quote text`);
  }
  return errors;
}
/** The 「为你定制」 deck (systemKind "coach") may hold several questions on one learning point: a variant is meant to test the point of an earlier one.
 * @param {DeckInput | null | undefined} deck
 * @param {QuoteSources} sources
 */
export function validateDeck(deck, sources) {
  /** @type {string[]} */
  const warnings = [];
  const errors = [],
    ids = new Set(),
    targets = new Set(),
    prompts = new Set(),
    allowDuplicateObjectives = deck?.systemKind === "coach";
  // Every slice of a long source is one page for the check, and a quote may run over a page boundary.
  const pages = quotePages(sources);
  if (!text(deck?.title)) errors.push("Deck title is required");
  if (
    !isList(deck?.cards) ||
    !deck.cards.length
  )
    return { errors: [...errors, "Deck must contain at least one card"], warnings };
  for (const [i, rawCard] of deck.cards.entries()) {
    const q = omitInapplicableNullFields(rawCard);
    const label = `Card ${i + 1}`;
    if (!isRecord(q)) {
      errors.push(`${label}: expected object`);
      continue;
    }
    for (const key of REQUIRED_CARD_FIELDS) {
      const hasClozeStem = key === "prompt" && q.kind === "cloze"
        && (q.prompt === undefined || typeof q.prompt === "string") && text(cardStemText(q));
      if (!hasClozeStem && !text(q[key])) errors.push(`${label}: ${key} is required`);
    }
    if (!isCardKind(q.kind))
      errors.push(`${label}: unsupported kind`);
    if (ids.has(q.id)) errors.push(`${label}: duplicate id`);
    ids.add(q.id);
    const objective = cardObjectiveKey(q), prompt = cardPromptKey(q);
    if (!allowDuplicateObjectives && objective) {
      if (targets.has(objective)) errors.push(`${label}: duplicate learning objective`);
      targets.add(objective);
    }
    if (prompt) {
      if (prompts.has(prompt)) errors.push(`${label}: duplicate prompt`);
      prompts.add(prompt);
    }
    const { errors: shapeErrors, options } = optionalCardShape(q, label);
    errors.push(...shapeErrors);
    // An invalid answer structure cannot be inspected safely or published.
    if (shapeErrors.length) continue;
    if (!isList(q.citations) || (!q.citations.length && !q.importedFromJson))
      errors.push(`${label}: source citations required`);
    else
      for (const ref of q.citations) {
        const check = citationCheck(pages, isRecord(ref) ? { sourceId: ref.sourceId, quote: ref.quote } : undefined, { locate: false });
        if (!check.ok && check.reason === "unknown-source") errors.push(`${label}: unknown source`);
        else if (!check.ok)
          errors.push(
            `${label}: quote must match a source passage (at least 12 characters)`,
          );
      }
    if (q.kind === "open" && !text(q.rubric))
      errors.push(`${label}: open response needs a scoring rubric`);
    if (q.kind === "task" && !text(q.rubric))
      errors.push(`${label}: hands-on task needs acceptance criteria (rubric)`);
    for (const issue of rubricCriteriaIssues(q)) errors.push(`${label}: ${issue}`);
    const limits = kindOf(q.kind)?.options;
    if (limits) {
      const { min, max } = limits;
      if (!options || options.length < min || options.length > max) {
        errors.push(`${label}: need ${min === max ? `exactly ${min}` : `${min}–${max}`} options`);
        continue;
      }
      const fixed = fixedOptionsOf(q.kind);
      if (fixed && fixed.some(({ id }) => !options.some((o) => o?.id === id)))
        errors.push(`${label}: a ${q.kind} question has the options ${fixed.map(({ id }) => id).join(" and ")}`);
      const correct = options.filter((o) => o.correct === true).length;
      if (
        oneAnswer(q.kind)
          ? correct !== 1
          : correct < 1 || correct === options.length
      )
        errors.push(`${label}: invalid correct option count`);
      if (new Set(options.map((o) => o.id)).size !== options.length)
        errors.push(`${label}: duplicate option id`);
      if (new Set(options.map((o) => norm(o.text))).size !== options.length)
        errors.push(`${label}: duplicate option text`);
      for (const o of options)
        if (
          !text(o.id) ||
          !text(o.text) ||
          !text(o.explanation) ||
          typeof o.correct !== "boolean"
        )
          errors.push(
            `${label}: each option requires id, text, correct and explanation`,
          );
      const lengths = options.map((o) => stripCodeMarkup(o.text).length);
      if (Math.max(...lengths) > Math.max(1, Math.min(...lengths)) * 3)
        warnings.push(`${label}: option lengths may cue the answer`);
    }
    if (norm(q.hint) === norm(q.answer))
      errors.push(`${label}: hint reveals the answer`);
    if (q.kind === "cloze") validateCloze(q.cloze, label, errors);
  }
  return { errors, warnings };
}
const CASE_INSENSITIVE_CODE_LANGS = new Set(['sql', 'mysql', 'postgres', 'postgresql', 'pgsql', 'sqlite', 'plsql', 'tsql', 'html', 'css']);

/* A code-block answer is compared as the block draws it: one Tab is TAB_WIDTH columns (ui/graph.css .cloze-code-block__pre tab-size), so
   two spaces match a Tab and four do not. Tabs anywhere in the line are whitespace, expanded to the next stop. */
const CODE_TAB_WIDTH = 2;
/** @param {string} line */
function expandCodeTabs(line) {
  if (!line.includes('\t')) return line;
  let out = '', col = 0;
  for (const ch of line) {
    if (ch === '\t') {
      const spaces = CODE_TAB_WIDTH - (col % CODE_TAB_WIDTH);
      out += ' '.repeat(spaces);
      col += spaces;
    } else { out += ch; col += 1; }
  }
  return out;
}

/**
 * Normalize a code-blank answer (#1295): strips outer code markup, normalizes CRLF to LF,
 * trims outer empty lines and trailing spaces per line, expands Tabs to the two columns the
 * block draws, collapses a run of blank lines to one, dedents common leading indentation
 * (preserving relative indentation and newlines), and respects case sensitivity.
 * @param {unknown} value
 * @param {{caseSensitive?: boolean}} [options]
 */
export function normCodeBlank(value, { caseSensitive = true } = {}) {
  const raw = stripOuterCodeFence(String(value ?? '')).normalize('NFKC').replace(/\r\n?/g, '\n');
  const lines = [];
  for (const line of raw.split('\n').map(l => expandCodeTabs(l.replace(/[ \t]+$/g, '')))) {
    if (!line.trim() && !lines.length) continue;
    if (!line.trim() && lines.at(-1) === '') continue;
    lines.push(line);
  }
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  if (!lines.length) return '';
  let result;
  if (lines.length === 1) {
    result = lines[0].trim().replace(/[ \t]+/g, ' ');
  } else {
    const indents = lines.filter(l => l.trim()).map(l => (/^[ \t]*/.exec(l)?.[0] || '').length);
    const minIndent = indents.length ? Math.min(...indents) : 0;
    result = lines
      .map(line => (line.trim() ? line.slice(minIndent) : ''))
      .join('\n');
  }
  return caseSensitive ? result : result.toLowerCase();
}

/** @param {unknown} bl @param {string} label @param {string[]} errors */
function validateCloze(bl, label, errors) {
  if (!isRecord(bl) || !text(bl.text)) {
    errors.push(`${label}: cloze text is required`);
    return;
  }
  const marks = [...bl.text.matchAll(CLOZE_MARK)].map((m) => m[1]);
  if (!marks.length) errors.push(`${label}: cloze text needs {{}} markers`);
  if (!isList(bl.answers) || !bl.answers.length) {
    errors.push(`${label}: cloze answers are required`);
    return;
  }
  const ids = new Set();
  for (const ans of bl.answers) {
    if (!isRecord(ans) || !text(ans.id)) {
      errors.push(`${label}: each cloze answer needs an id`);
      continue;
    }
    if (ids.has(ans.id))
      errors.push(`${label}: duplicate cloze answer id ${ans.id}`);
    ids.add(ans.id);
    if (!text(ans.value))
      errors.push(`${label}: cloze answer ${ans.id} needs a value`);
    if (
      ans.accept !== undefined &&
      (!isList(ans.accept) || ans.accept.some((x) => !text(x)))
    )
      errors.push(
        `${label}: cloze answer ${ans.id} accepts must be non-empty strings`,
      );
  }
  for (const m of marks)
    if (!ids.has(m)) errors.push(`${label}: cloze marker {{${m}}} has no answer`);
  for (const id of ids)
    if (!marks.includes(id))
      errors.push(`${label}: cloze answer ${id} has no marker in the text`);
}
/** Code-graded cloze: normalized comparison per blank; code-block blanks preserve indentation, newlines, and language case rules (#1295).
 * @param {GradeCard} card
 * @param {Record<string, unknown>} [answers]
 */
export function gradeCloze(card, answers = {}) {
  const list = card.cloze?.answers || [];
  const codeLangs = codeBlockBlankLangs(card.cloze?.text || '');
  const details = list.map((entry) => {
    const { id, value, accept } = entry;
    const inCodeBlock = codeLangs.has(id) || entry.code === true;
    const lang = codeLangs.get(id) || '';
    const compare = inCodeBlock || typeof entry.caseSensitive === 'boolean'
      ? (/** @type {unknown} */ v) => normCodeBlank(v, {
          caseSensitive: typeof entry.caseSensitive === 'boolean'
            ? entry.caseSensitive
            : !CASE_INSENSITIVE_CODE_LANGS.has(lang),
        })
      : norm;
    const answer = answers[id];
    const given = typeof answer === "string" ? compare(answer) : "";
    const ok =
      !!given && [value, ...(accept || [])].some((x) => compare(x) === given);
    return { id, correct: ok, ...(ok ? {} : { expected: value }) };
  });
  return {
    correct: details.length > 0 && details.every((d) => d.correct),
    details,
  };
}
/** @param {[card: PublicCardInput, order?: null | undefined] |
 *   [card: PublicCardInput & {options: readonly VisibleOption[]}, order: readonly string[]]} args
 */
export function publicCard(...[card, order]) {
  const { id, kind, topic, prompt, hint } = card;
  const context = clozeContext(card);
  const translation = currentTranslation(card);
  const contextTranslation = context ? clozeContextTranslation(card, translation) : '';
  return {
    id,
    kind,
    topic,
    prompt,
    hint,
    importedFromJson: !!card.importedFromJson,
    sourceQa: !!card.sourceQa,
    ...(card.focus ? { focus: true } : {}),
    ...(card.flag ? { flag: card.flag } : {}),
    ...(isCardDifficulty(card.difficulty) ? { difficulty: card.difficulty } : {}),
    publicationIssues: card.publicationIssues || [],
    publicationUngrable: !!card.publicationUngrable,
    // Case questions (WP12): marks and criterion labels before answering; descriptors and key points stay server-side.
    ...(finiteNumber(card.marks) ? { marks: card.marks } : {}),
    ...(kind === "task" && publicTaskRubric(card) ? { rubric: publicTaskRubric(card) } : {}),
    ...(Array.isArray(card.rubricCriteria) ? { rubricCriteria: card.rubricCriteria.map(({ id, label, marks, descriptor }) => (
      kind === "task" && text(descriptor) ? { id, label, marks, descriptor } : { id, label, marks }
    )) } : {}),
    multiple: hasOptions(kind) && !oneAnswer(kind),
    options: order ? order
      .map((id) => card.options.find((o) => o.id === id))
      .filter(option => option !== undefined)
      .map(({ id, text }) => ({ id, text })) : undefined,
    // Cloze blank IDs and the explicit code-input hint are public; answers stay server-side until answered.
    ...(kind === "cloze"
      ? {
          cloze: {
            text: card.cloze?.text || "",
            blanks: (card.cloze?.answers || []).map(({ id, code }) => code === true ? { id, code } : { id }),
            ...(context ? { context } : {}),
            ...(contextTranslation ? { contextTranslation } : {}),
          },
        }
      : {}),
    // The stem side of an EN translation is safe before answering; the answer
    // side travels with the solution and stays server-side until the reveal.
    ...(translation
      ? {
          translation: {
            prompt: translation.prompt,
            ...(typeof translation.clozeText === "string"
              ? { clozeText: translation.clozeText }
              : {}),
            ...(isList(translation.options)
              ? {
                  options: translation.options.map(({ id, text }) => ({
                    id,
                    text,
                  })),
                }
              : {}),
          },
        }
      : {}),
  };
}
