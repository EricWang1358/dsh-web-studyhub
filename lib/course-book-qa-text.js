/* The Q&A blocks of the 复习全书 (M3, docs/plans/review-book.md): a follow-up kept on a card, put into the book by 「加入复习全书」, as a quoted block in
   the point's `<leaf>.qa.md` (or 未归位), under the card's link. Pure text rules, browser-safe; lib/course-book-qa.js writes them.

     <!-- sh:qa card=<cardId> fid=<followupId> deck=<deckId> -->
     > **追问：** the question
     >
     > **答：** the answer
     <!-- /sh:qa -->

   Once written, the block is the learner's text like any other (editing the card later does not change it). Only book.qa.add / book.qa.remove write
   or remove a whole block; the preview hides the two marker lines.

   The 分析题答案卡 of a case question (M5, lib/answer-card.js) goes in the same way, once per card, as its rendered Markdown (not quoted: it holds a
   table; bold labels, no headings):

     <!-- sh:card card=<cardId> deck=<deckId> -->
     **分析题答案卡**
     …the card…
     <!-- /sh:card --> */

import { parseBookLink } from './contexts/library/book-link-target.js';

const BLOCK = /^<!-- sh:(qa|card) card=(\S+)(?: fid=(\S+))?(?: deck=(\S+))? -->\r?\n(?:(?!^<!-- sh:(?:qa|card) )[\s\S])*?\r?\n<!-- \/sh:\1 -->(?=\r?$)/gm;
const CARD_LINK = /\[(?:\\[^\n]|[^[\]\\\n])*\]\((studyhub:\/\/card\/[^)\s]+)\)/g;
export const QA_MARKER_LINE = /^<!-- \/?sh:(?:qa|card)\b[^>]*-->$/;

const decode = value => { try { return decodeURIComponent(value); } catch { return value; } };
const sameCard = (left, right) => left.deckId === right.deckId && left.cardId === right.cardId;
export const bookQaKey = ref => JSON.stringify([ref.deckId ?? null, ref.cardId, ref.fid ?? ref.followupId ?? null]);

export function *cardBookLinks(text) {
  for (const match of String(text ?? '').matchAll(CARD_LINK)) {
    const link = parseBookLink(match[1]);
    if (link?.kind === 'card') yield { ...link, start: match.index, raw: match[0] };
  }
}

/** An old marker may take its deck from the immediately preceding link to its card. */
export function bookQaBlocks(text) {
  const source = String(text ?? ''), blocks = [];
  let links, cursor = 0;
  for (const match of source.matchAll(BLOCK)) {
    const [raw, kind, card, followup, deck] = match;
    if ((kind === 'qa') !== !!followup) continue;
    const cardId = deck ? decode(card) : card;
    let deckId = deck ? decode(deck) : null;
    if (!deck) {
      links ??= [...cardBookLinks(source)];
      while (cursor < links.length && links[cursor].start < match.index) cursor++;
      const previous = links[cursor - 1];
      if (previous?.cardId === cardId) deckId = previous.deckId;
    }
    blocks.push({ kind, deckId, cardId, ...(followup ? { fid: deck ? decode(followup) : followup } : {}),
      legacy: !deck, start: match.index, end: match.index + raw.length, raw });
  }
  return blocks;
}

export const qaBlocks = text => bookQaBlocks(text).filter(block => block.kind === 'qa');
export const cardBlocks = text => bookQaBlocks(text).filter(block => block.kind === 'card');
const cardLinkOf = (text, ref) => {
  for (const link of cardBookLinks(text)) if (sameCard(link, ref)) return link;
  return null;
};
export const linksCard = (text, ref) => !!cardLinkOf(text, ref);

const WORDS = { zh: { asked: '追问', answer: '答', sep: '：' }, en: { asked: 'Follow-up', answer: 'Answer', sep: ': ' } };
const quoted = text => String(text ?? '').trim().split('\n').map(line => (line.trim() ? `> ${line}` : '>')).join('\n');
/** One follow-up as quoted Markdown (追问 / 答), the words of the book's block and of a learning note's Q&A (lib/contexts/notes/question-note.js). */
export function qaQuote({ question, answer }, language) {
  const words = WORDS[language === 'en' ? 'en' : 'zh'];
  // The colon inside the bold, the space after it: `**Follow-up: **` (a space before the closing **) is no bold in Markdown.
  const label = word => `**${word}${words.sep.trimEnd()}** `;
  return `${quoted(`${label(words.asked)}${question}`)}\n>\n${quoted(`${label(words.answer)}${answer}`)}`;
}
function marker(kind, { deckId, cardId, fid }) {
  const value = id => deckId ? encodeURIComponent(id) : id;
  return `<!-- sh:${kind} card=${value(cardId)}${fid ? ` fid=${value(fid)}` : ''}${deckId ? ` deck=${value(deckId)}` : ''} -->`;
}
/** One follow-up as a block. */
export const qaBlock = ({ deckId, cardId, followupId, question, answer }, language) =>
  `${marker('qa', { deckId, cardId, fid: followupId })}\n${qaQuote({ question, answer }, language)}\n<!-- /sh:qa -->`;

const append = (source, block) => source.trim() ? `${source.replace(/\n*$/, '')}\n\n${block}\n` : `${block}\n`;

/** A block under the exact card link, after its existing blocks, or at the end when the link is elsewhere. */
export function placeBlock(text, ref, block) {
  const source = String(text ?? ''), link = cardLinkOf(source, ref);
  if (!link) return append(source, block);
  const end = source.indexOf('\n', link.start);
  let tail = end < 0 ? source.length : end;
  for (let match; (match = /^\n\n?<!-- sh:(qa|card) card=[^\n]*-->\n[\s\S]*?\n<!-- \/sh:\1 -->/.exec(source.slice(tail)));) tail += match[0].length;
  return `${source.slice(0, tail)}\n\n${block}${tail === source.length ? '\n' : ''}${source.slice(tail)}`;
}

/** Bring the concurrent writer's exact question link along when it is absent from the edited file. */
export function carryBookQaBlock(text, before, block) {
  const link = linksCard(text, block) ? null : cardLinkOf(before, block);
  return placeBlock(link ? append(text, `- ${link.raw}`) : text, block, block.raw);
}

/** Remove blocks selected from this text, without moving the other blocks or their links. */
export function removeBookQaBlocks(text, blocks) {
  let source = text;
  for (const block of [...blocks].reverse()) {
    const from = source.slice(0, block.start).replace(/\n{1,2}$/, '').length;
    source = source.slice(0, from) + source.slice(block.end);
  }
  return source;
}

/** One answer card as a block: its rendered Markdown (lib/answer-card.js renderAnswerCard) under a bold title. */
export function answerCardBlock({ deckId, cardId, markdown }, language) {
  return `${marker('card', { deckId, cardId })}\n**${language === 'en' ? 'Answer card' : '分析题答案卡'}**\n\n${String(markdown ?? '').trim()}\n<!-- /sh:card -->`;
}

/** The stored markers follow the same exact card move as the links. */
export function relocateBookQaBlocks(text, from, to, moved, remap) {
  if (typeof text !== 'string' || !text.includes('<!-- sh:')) return text;
  let source = text;
  for (const block of bookQaBlocks(text).reverse()) {
    if (block.deckId !== from || !moved.has(block.cardId)) continue;
    const markerEnd = text.indexOf('-->', block.start) + 3;
    source = source.slice(0, block.start) + marker(block.kind, { ...block, deckId: to, cardId: remap(block.cardId) }) + source.slice(markerEnd);
  }
  return source;
}

/** The text as the preview shows it: the two marker lines of each block taken out (the quote stays). */
export const withoutQaMarkers = text => String(text ?? '').split('\n').filter(line => !QA_MARKER_LINE.test(line.trim())).join('\n');
