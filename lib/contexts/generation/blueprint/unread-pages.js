import { dropRepeatedLines } from '../../../repeated-lines.js';
import { isFigurePlaceholder } from '../../materials/contracts.js';
import { isSlideFormat } from '../../../office/limits.js';
import { ownPageLines } from '../../../office/slide-text.js';
import { UNREAD_PAGES } from './constants.js';

/* The pages of one input that the build can read next to nothing from: a page with no text at all, and a page whose only words are a slide's heading with its
   title, lines the document repeats on many pages (the course name, a page number) and figure marks. What such a page teaches is usually in a picture, an
   embedded object or a scan. Judged from the stored text, so it also holds for materials imported before the readers said what they left out
   (omittedVisuals). Pure. */

// A formula or a table row is content however short it is.
const STRUCTURE = /\$|\\\(|\\\[|^\|/;

/** Whether a page's text, its repeated lines already taken out, has next to nothing of its own. */
function saysNothing(text) {
  const own = ownPageLines(text).filter(line => !isFigurePlaceholder(line));
  return !own.some(line => STRUCTURE.test(line)) && own.join('').replace(/\s/g, '').length < UNREAD_PAGES.chars;
}

/**
 * members: the sources of one input; skipped: the numbers of its pages with no text. -> null when there is nothing worth saying, else
 * { slides, pages, total }: `pages` of the `total` the input covers read as next to nothing. A few such pages in a long deck are its cover and
 * dividers; a material that is not in pages is never judged.
 */
export function unreadOf(members, skipped) {
  if (!members.length || !members.every(source => Number.isInteger(source.document?.page))) return null;
  const readable = members.filter(source => String(source.text ?? '').trim());
  const { pages } = dropRepeatedLines(readable.map(source => ({ page: source.document.page, text: source.text })), { mayEmpty: true });
  const unread = [...new Set([...skipped, ...pages.filter(one => saysNothing(one.text)).map(one => one.page)])].sort((a, b) => a - b);
  const total = new Set([...members.map(source => source.document.page), ...skipped]).size;
  const worthSaying = unread.length > 0 && (unread.length === total || (unread.length >= UNREAD_PAGES.pages && unread.length >= UNREAD_PAGES.share * total));
  return worthSaying ? { slides: isSlideFormat(members[0].document.format), pages: unread, total } : null;
}
