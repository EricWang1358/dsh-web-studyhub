import { hasOptions } from './card-kinds.js';
import { cardClozeAnswerText, isClozeStemCopy } from './cloze-text.js';

/** @typedef {import("./cloze-text.js").StoredCard} StoredCard */
/** @typedef {import("./cloze-text.js").StoredBlank} StoredBlank */
/** @typedef {import("./cloze-text.js").StoredOption} StoredOption */
/** @typedef {import("./cloze-text.js").StoredCloze} StoredCloze */
/** @typedef {StoredOption | (string & StoredOption)} TranslationOptionInput */
/** @typedef {Omit<StoredCloze, "answers"> & {answers?: readonly NonNullable<StoredBlank>[] | null}} TranslationClozeInput */
/**
 * @typedef {Omit<StoredCard, "options" | "cloze"> & {explanation?: unknown,
 *   options?: readonly TranslationOptionInput[] | null, cloze?: TranslationClozeInput | null}} TranslationCard
 */
/** @typedef {{id: string, value: string}} TranslationBlank */
/** @typedef {{id: string, text: string, explanation: string}} TranslationOption */
/**
 * @typedef {{lang: "en", kind: unknown, prompt: string, answer: string, explanation: string,
 *   clozeText?: string, blanks?: TranslationBlank[], options?: TranslationOption[]}} TranslationSource
 */
/**
 * @typedef {{digest?: unknown, prompt?: unknown, answer?: unknown, explanation?: unknown, clozeText?: unknown,
 *   blanks?: readonly StoredBlank[], options?: readonly TranslationOptionInput[]}} CachedTranslation
 */

/** @param {unknown} value */
const text = value => String(value ?? '').trim();

/* What the English is made from is the card as it is now. A choice card's answer is its correct options; a cloze card's are its blanks and its
   stem is its sentence (the prompt, when it is only that sentence once more or nothing, is not a second text: lib/cloze-text.js isClozeStemCopy).
   Each falls back to the card's own prompt and answer when that is all the card has. */
/** @param {TranslationCard} card */
const correctOptionTexts = card => (Array.isArray(card.options) ? card.options : []).filter(option => option?.correct === true).map(option => text(option.text)).filter(Boolean);
/** @param {TranslationCard} card */
function stemAndAnswer(card) {
  if (card.kind === 'cloze' && card.cloze && text(card.cloze.text))
    return { prompt: isClozeStemCopy(card.prompt, card.cloze) ? text(card.cloze.text) : text(card.prompt), answer: text(cardClozeAnswerText(card)) };
  const right = hasOptions(card.kind) ? correctOptionTexts(card) : [];
  return { prompt: text(card.prompt), answer: right.length ? right.join(' / ') : text(card.answer) };
}

/** The exact fields one card translation covers, shared by caching and public projections.
 * @param {TranslationCard} card
 */
export function translateSource(card) {
  /** @type {TranslationSource} */
  const source = { lang: 'en', kind: card.kind, ...stemAndAnswer(card), explanation: text(card.explanation) };
  if (card.kind === 'cloze') {
    source.clozeText = text(card.cloze?.text);
    source.blanks = (card.cloze?.answers || []).map(({ id, value }) => ({ id: text(id), value: text(value) }));
  }
  if (hasOptions(card.kind))
    source.options = (card.options || []).map(({ id, text: value, explanation }) => ({ id: text(id), text: text(value), explanation: text(explanation) }));
  return { source, digest: JSON.stringify(source) };
}

/** @param {TranslationCard & {translation?: CachedTranslation | null}} card */
export function currentTranslation(card) {
  if (!card.translation || typeof card.translation !== 'object') return null;
  return card.translation?.digest === translateSource(card).digest ? card.translation : null;
}
