import { randomInt } from "node:crypto";
import { citationCheck, quotePages } from "./quote-match.js";
import { stripCodeMarkup } from "./notation.js";
import { CLOZE_MARK, cardStemText, clozeContext, clozeContextTranslation, codeBlockBlankLangs, stripOuterCodeFence } from "./cloze-text.js";
import { omitInapplicableNullFields } from "./draft-fields.js";
import { currentTranslation } from './translation-source.js';
import { answerCardShapeErrors } from './answer-card.js';
import { CARD_DIFFICULTIES } from './focus-points.js';
import { CARD_KIND_IDS, fixedOptionsOf, hasOptions, kindOf, oneAnswer, publicTaskRubric } from './card-kinds.js';

// The scheduler (FSRS-6) lives in a pure module so the Settings preview and the answer buttons run the same code.
export { defaults, checkSettings, initialReview, schedule, focusScheduleSettings, FOCUS_RETENTION_BOOST, LEGACY_KEYS } from "./sm2.js";
export const shuffled = (values) => {
  const out = [...values];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
};
/** The order a practice round shows a card's options in: shuffled, except the fixed options of a kind (判断题: 对 before 错); undefined without options. */
export const optionOrder = (card) => {
  if (!Array.isArray(card?.options)) return undefined;
  const ids = card.options.map((o) => o.id), fixed = fixedOptionsOf(card.kind);
  if (!fixed) return shuffled(ids);
  const ordered = fixed.map((o) => o.id).filter((id) => ids.includes(id));
  // A card whose options are not the fixed ones (the validator refuses it on save, but a stored one may exist) keeps its own order.
  return ordered.length === ids.length ? ordered : ids;
};
/** The option ids of a round's entry in the order the round shows them: the order the round fixed, or, for an entry stored without one (a side
    question opened before those rounds kept an order), the card's own order, the same on every read. undefined when the card has no options. */
export const entryOptionOrder = (entry) => {
  if (!Array.isArray(entry?.card?.options) || !entry.card.options.length) return undefined;
  return Array.isArray(entry.order) && entry.order.length ? entry.order : entry.card.options.map((o) => o.id);
};
// Verbatim-citation matching lives in lib/quote-match.js (one rule for the plan, the author, the repair and publishing).
export { quoteKey, quoteFound } from "./quote-match.js";

/** The comparison key of a text: code markup (backticks, fences) is not meaning, so `#` and # are the same text. */
export const norm = (s) =>
  stripCodeMarkup(s)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
const text = (v) => typeof v === "string" && v.trim().length > 0;
/** Blank keys never establish a duplicate; a cloze uses the sentence with blanks in place. */
export const cardObjectiveKey = (card) => norm(card?.objective);
export const cardPromptKey = (card) => norm(cardStemText(card));

/**
 * The one deck a card id belongs to. Card ids repeat across decks (`q1`, `c-<targetId>`), so a record written before it carried its deck can name its question
 * only while exactly one deck holds that id. Returns that deck's id; `undefined` when no deck holds the id; `null` when several do. `moreDeckIds` are decks other
 * records (an attempt, a receipt) put the id in: they count as holders too.
 */
export function soleDeckOfCard(decks, cardId, moreDeckIds = []) {
  const holders = new Set(moreDeckIds);
  for (const deck of decks || []) if (deck.cards?.some((card) => card.id === cardId)) holders.add(deck.id);
  return holders.size === 0 ? undefined : holders.size === 1 ? [...holders][0] : null;
}
/** The text fields every card has (validateDeck, draftShapeErrors; the main session reads them in library.context area decks). */
export const REQUIRED_CARD_FIELDS = Object.freeze(["id", "kind", "topic", "objective", "prompt", "answer", "hint", "explanation", "misconception"]);
/** The question kinds (lib/card-kinds.js holds what each one is). */
export const CARD_KINDS = CARD_KIND_IDS;
/* Case-study questions (WP12) are open cards with marks and structured rubric
   criteria: [{ id, label, marks, descriptor, keyPoints: string[] }]. The marks
   of the criteria add up to the question's marks, so a grader can award each
   criterion separately. Cards without criteria are unaffected. */
export function rubricCriteriaIssues(card) {
  const criteria = card?.rubricCriteria;
  if (criteria === undefined) return [];
  const issues = [];
  if (card.kind !== "open" && card.kind !== "task") issues.push("only open or task questions take rubric criteria");
  const marks = card.marks;
  if (!Number.isFinite(marks) || marks <= 0) issues.push("rubric criteria need positive question marks");
  if (!Array.isArray(criteria) || !criteria.length) return [...issues, "rubric criteria need at least one criterion"];
  const ids = new Set();
  let sum = 0;
  for (const [index, criterion] of criteria.entries()) {
    if (!criterion || typeof criterion !== "object" || Array.isArray(criterion)) {
      issues.push(`criterion ${index + 1} must be an object`);
      continue;
    }
    if (!text(criterion.id)) { issues.push(`criterion ${index + 1} needs an id`); continue; }
    const name = criterion.id.trim();
    if (ids.has(name)) issues.push(`duplicate criterion id ${name}`);
    ids.add(name);
    if (!text(criterion.label)) issues.push(`criterion ${name} needs a label`);
    if (!text(criterion.descriptor)) issues.push(`criterion ${name} needs a descriptor`);
    if (!Number.isFinite(criterion.marks) || criterion.marks <= 0) issues.push(`criterion ${name} needs positive marks`);
    else sum += criterion.marks;
    if (criterion.keyPoints !== undefined && (!Array.isArray(criterion.keyPoints) || criterion.keyPoints.some((point) => !text(point))))
      issues.push(`criterion ${name} key points must be non-empty text`);
  }
  if (Number.isFinite(marks) && marks > 0 && Math.abs(sum - marks) > 1e-9)
    issues.push(`rubric criteria marks add up to ${Math.round(sum * 100) / 100}, not ${marks}`);
  return issues;
}
function optionalCardShapeErrors(card, label) {
  const errors = [];
  if (card.rubric !== undefined && typeof card.rubric !== "string") errors.push(`${label}: rubric must be text`);
  if (card.focus !== undefined && typeof card.focus !== "boolean") errors.push(`${label}: focus must be boolean`);
  if (card.difficulty !== undefined && !CARD_DIFFICULTIES.includes(card.difficulty)) errors.push(`${label}: invalid difficulty`);
  if (card.marks !== undefined && (typeof card.marks !== "number" || !Number.isFinite(card.marks))) errors.push(`${label}: marks must be a number`);
  if (card.rubricCriteria !== undefined && (!Array.isArray(card.rubricCriteria) || card.rubricCriteria.some((criterion) =>
    !criterion || typeof criterion !== "object" || Array.isArray(criterion))))
    errors.push(`${label}: rubricCriteria must be a list of criteria`);
  if (card.options !== undefined && (!Array.isArray(card.options) || card.options.some((option) =>
    !option || typeof option !== "object" || Array.isArray(option) ||
    typeof option.id !== "string" || typeof option.text !== "string" ||
    typeof option.explanation !== "string" || typeof option.correct !== "boolean")))
    errors.push(`${label}: options have an invalid shape`);
  // The 分析题答案卡 (lib/answer-card.js) of a case question: its own checks made it; here only its shape, so a bad one never breaks the reveal.
  for (const issue of answerCardShapeErrors(card.answerCard)) errors.push(`${label}: ${issue}`);
  if (card.cloze !== undefined && (!card.cloze || typeof card.cloze !== "object" || Array.isArray(card.cloze) ||
    typeof card.cloze.text !== "string" || !Array.isArray(card.cloze.answers) ||
    card.cloze.answers.some((answer) => !answer || typeof answer !== "object" || Array.isArray(answer) ||
      typeof answer.id !== "string" || typeof answer.value !== "string" ||
      (answer.accept !== undefined && (!Array.isArray(answer.accept) || answer.accept.some(value => typeof value !== "string"))))))
    errors.push(`${label}: cloze has an invalid shape`);
  if (card.companionRef !== undefined && card.companionRef !== null && (typeof card.companionRef !== "object" || Array.isArray(card.companionRef) ||
    typeof card.companionRef.companionId !== "string" || !card.companionRef.companionId.trim()))
    errors.push(`${label}: companionRef needs a companionId`);
  return errors;
}
/** Drafts may contain unfinished content, but must remain safe to edit and render. */
export function draftShapeErrors(deck) {
  const errors = [];
  if (!text(deck?.title)) errors.push("Deck title is required");
  if (!Array.isArray(deck?.cards) || !deck.cards.length)
    return [...errors, "Deck must contain at least one card"];
  const ids = new Set();
  for (const [index, rawCard] of deck.cards.entries()) {
    const card = omitInapplicableNullFields(rawCard);
    const label = `Card ${index + 1}`;
    if (!card || typeof card !== "object" || Array.isArray(card)) {
      errors.push(`${label}: expected object`);
      continue;
    }
    for (const key of REQUIRED_CARD_FIELDS)
      if (typeof card[key] !== "string") errors.push(`${label}: ${key} must be text`);
    if (typeof card.id === "string") {
      if (!card.id.trim() || ids.has(card.id)) errors.push(`${label}: id must be unique and non-empty`);
      ids.add(card.id);
    }
    if (!CARD_KINDS.includes(card.kind))
      errors.push(`${label}: unsupported kind`);
    errors.push(...optionalCardShapeErrors(card, label));
    if (!Array.isArray(card.citations) || card.citations.some((ref) =>
      !ref || typeof ref !== "object" || Array.isArray(ref) ||
      typeof ref.sourceId !== "string" || typeof ref.quote !== "string"))
      errors.push(`${label}: citations need sourceId and quote text`);
  }
  return errors;
}
/** The 「为你定制」 deck (systemKind "coach") may hold several questions on one learning point: a variant is meant to test the point of an earlier one. */
export function validateDeck(deck, sources) {
  const errors = [],
    warnings = [],
    ids = new Set(),
    targets = new Set(),
    prompts = new Set(),
    allowDuplicateObjectives = deck?.systemKind === "coach";
  // Every slice of a long source is one page for the check, and a quote may run over a page boundary.
  const pages = quotePages(sources);
  if (!text(deck?.title)) errors.push("Deck title is required");
  if (
    !Array.isArray(deck?.cards) ||
    !deck.cards.length
  )
    return { errors: [...errors, "Deck must contain at least one card"], warnings };
  for (const [i, rawCard] of deck.cards.entries()) {
    const q = omitInapplicableNullFields(rawCard);
    const label = `Card ${i + 1}`;
    if (!q || typeof q !== "object" || Array.isArray(q)) {
      errors.push(`${label}: expected object`);
      continue;
    }
    for (const key of REQUIRED_CARD_FIELDS) {
      const hasClozeStem = key === "prompt" && q.kind === "cloze"
        && (q.prompt === undefined || typeof q.prompt === "string") && text(cardStemText(q));
      if (!hasClozeStem && !text(q[key])) errors.push(`${label}: ${key} is required`);
    }
    if (!CARD_KINDS.includes(q.kind))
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
    const shapeErrors = optionalCardShapeErrors(q, label);
    errors.push(...shapeErrors);
    // An invalid answer structure cannot be inspected safely or published.
    if (shapeErrors.length) continue;
    if (!Array.isArray(q.citations) || (!q.citations.length && !q.importedFromJson))
      errors.push(`${label}: source citations required`);
    else
      for (const ref of q.citations) {
        const check = citationCheck(pages, ref, { locate: false });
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
    if (hasOptions(q.kind)) {
      const { min, max } = kindOf(q.kind).options;
      if (
        !Array.isArray(q.options) ||
        q.options.length < min ||
        q.options.length > max
      ) {
        errors.push(`${label}: need ${min === max ? `exactly ${min}` : `${min}–${max}`} options`);
        continue;
      }
      const fixed = fixedOptionsOf(q.kind);
      if (fixed && fixed.some(({ id }) => !q.options.some((o) => o?.id === id)))
        errors.push(`${label}: a ${q.kind} question has the options ${fixed.map(({ id }) => id).join(" and ")}`);
      const correct = q.options.filter((o) => o.correct === true).length;
      if (
        oneAnswer(q.kind)
          ? correct !== 1
          : correct < 1 || correct === q.options.length
      )
        errors.push(`${label}: invalid correct option count`);
      if (new Set(q.options.map((o) => o.id)).size !== q.options.length)
        errors.push(`${label}: duplicate option id`);
      if (new Set(q.options.map((o) => norm(o.text))).size !== q.options.length)
        errors.push(`${label}: duplicate option text`);
      for (const o of q.options)
        if (
          !text(o.id) ||
          !text(o.text) ||
          !text(o.explanation) ||
          typeof o.correct !== "boolean"
        )
          errors.push(
            `${label}: each option requires id, text, correct and explanation`,
          );
      const lengths = q.options.map((o) => stripCodeMarkup(o.text).length);
      if (Math.max(...lengths) > Math.max(1, Math.min(...lengths)) * 3)
        warnings.push(`${label}: option lengths may cue the answer`);
    }
    if (norm(q.hint) === norm(q.answer))
      errors.push(`${label}: hint reveals the answer`);
    if (q.kind === "cloze") validateCloze(q, label, errors);
  }
  return { errors, warnings };
}
const CASE_INSENSITIVE_CODE_LANGS = new Set(['sql', 'mysql', 'postgres', 'postgresql', 'pgsql', 'sqlite', 'plsql', 'tsql', 'html', 'css']);

/* A code-block answer is compared as the block draws it: one Tab is TAB_WIDTH columns (ui/graph.css .cloze-code-block__pre tab-size), so
   two spaces match a Tab and four do not. Tabs anywhere in the line are whitespace, expanded to the next stop. */
const CODE_TAB_WIDTH = 2;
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

function validateCloze(q, label, errors) {
  const bl = q.cloze;
  if (!bl || typeof bl !== "object" || !text(bl.text)) {
    errors.push(`${label}: cloze text is required`);
    return;
  }
  const marks = [...bl.text.matchAll(CLOZE_MARK)].map((m) => m[1]);
  if (!marks.length) errors.push(`${label}: cloze text needs {{}} markers`);
  if (!Array.isArray(bl.answers) || !bl.answers.length) {
    errors.push(`${label}: cloze answers are required`);
    return;
  }
  const ids = new Set();
  for (const ans of bl.answers) {
    if (!ans || typeof ans !== "object" || !text(ans.id)) {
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
      (!Array.isArray(ans.accept) || ans.accept.some((x) => !text(x)))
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
/** Code-graded cloze: normalized comparison per blank; code-block blanks preserve indentation, newlines, and language case rules (#1295). */
export function gradeCloze(card, answers = {}) {
  const list = card.cloze?.answers || [];
  const codeLangs = codeBlockBlankLangs(card.cloze?.text || '');
  const details = list.map((entry) => {
    const { id, value, accept } = entry;
    const inCodeBlock = codeLangs.has(id) || entry.code === true;
    const lang = codeLangs.get(id) || '';
    const compare = inCodeBlock || typeof entry.caseSensitive === 'boolean'
      ? (v) => normCodeBlank(v, {
          caseSensitive: typeof entry.caseSensitive === 'boolean'
            ? entry.caseSensitive
            : !CASE_INSENSITIVE_CODE_LANGS.has(lang),
        })
      : norm;
    const given = typeof answers[id] === "string" ? compare(answers[id]) : "";
    const ok =
      !!given && [value, ...(accept || [])].some((x) => compare(x) === given);
    return { id, correct: ok, ...(ok ? {} : { expected: value }) };
  });
  return {
    correct: details.length > 0 && details.every((d) => d.correct),
    details,
  };
}
export function publicCard(card, order) {
  const { id, kind, topic, prompt, hint } = card;
  const context = clozeContext(card);
  const contextTranslation = context ? clozeContextTranslation(card, currentTranslation(card)) : '';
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
    ...(CARD_DIFFICULTIES.includes(card.difficulty) ? { difficulty: card.difficulty } : {}),
    publicationIssues: card.publicationIssues || [],
    publicationUngrable: !!card.publicationUngrable,
    // Case questions (WP12): marks and criterion labels before answering; descriptors and key points stay server-side.
    ...(Number.isFinite(card.marks) ? { marks: card.marks } : {}),
    ...(kind === "task" && publicTaskRubric(card) ? { rubric: publicTaskRubric(card) } : {}),
    ...(Array.isArray(card.rubricCriteria) ? { rubricCriteria: card.rubricCriteria.map(({ id, label, marks, descriptor }) => (
      kind === "task" && text(descriptor) ? { id, label, marks, descriptor } : { id, label, marks }
    )) } : {}),
    multiple: hasOptions(kind) && !oneAnswer(kind),
    options: order
      ?.map((id) => card.options.find((o) => o.id === id))
      .filter(Boolean)
      .map(({ id, text }) => ({ id, text })),
    // Cloze blanks are public; the values stay server-side until answered.
    ...(kind === "cloze"
      ? {
          cloze: {
            text: card.cloze?.text || "",
            blanks: (card.cloze?.answers || []).map(({ id }) => ({ id })),
            ...(context ? { context } : {}),
            ...(contextTranslation ? { contextTranslation } : {}),
          },
        }
      : {}),
    // The stem side of an EN translation is safe before answering; the answer
    // side travels with the solution and stays server-side until the reveal.
    ...(currentTranslation(card)
      ? {
          translation: {
            prompt: card.translation.prompt,
            ...(typeof card.translation.clozeText === "string"
              ? { clozeText: card.translation.clozeText }
              : {}),
            ...(Array.isArray(card.translation.options)
              ? {
                  options: card.translation.options.map(({ id, text }) => ({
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
