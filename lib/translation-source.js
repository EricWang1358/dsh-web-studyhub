import { hasOptions } from './card-kinds.js';
import { cardClozeAnswerText, isClozeStemCopy } from './cloze-text.js';
const text = value => String(value ?? '').trim();

/* What the English is made from is the card as it is now. A choice card's answer is its correct options; a cloze card's are its blanks and its
   stem is its sentence (the prompt, when it is only that sentence once more or nothing, is not a second text: lib/cloze-text.js isClozeStemCopy).
   Each falls back to the card's own prompt and answer when that is all the card has. */
const correctOptionTexts = card => (Array.isArray(card.options) ? card.options : []).filter(option => option?.correct === true).map(option => text(option.text)).filter(Boolean);
function stemAndAnswer(card) {
  if (card.kind === 'cloze' && text(card.cloze?.text))
    return { prompt: isClozeStemCopy(card.prompt, card.cloze) ? text(card.cloze.text) : text(card.prompt), answer: text(cardClozeAnswerText(card)) };
  const right = hasOptions(card.kind) ? correctOptionTexts(card) : [];
  return { prompt: text(card.prompt), answer: right.length ? right.join(' / ') : text(card.answer) };
}

/** The exact fields one card translation covers, shared by caching and public projections. */
export function translateSource(card) {
  const source = { lang: 'en', kind: card.kind, ...stemAndAnswer(card), explanation: text(card.explanation) };
  if (card.kind === 'cloze') {
    source.clozeText = text(card.cloze?.text);
    source.blanks = (card.cloze?.answers || []).map(({ id, value }) => ({ id: text(id), value: text(value) }));
  }
  if (hasOptions(card.kind))
    source.options = (card.options || []).map(({ id, text: value, explanation }) => ({ id: text(id), text: text(value), explanation: text(explanation) }));
  return { source, digest: JSON.stringify(source) };
}

export function currentTranslation(card) {
  if (!card.translation || typeof card.translation !== 'object') return null;
  return card.translation?.digest === translateSource(card).digest ? card.translation : null;
}
