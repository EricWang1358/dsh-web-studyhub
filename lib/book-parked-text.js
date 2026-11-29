/* Text that leaves its place in the 复习全书 and waits elsewhere (未归位, or another point's file): ONE implementation for course.book.delete
   (lib/course-book-structure.js), the outline rebuild's fold and park (lib/course-book-files.js) and book.write's section delete to 未归位
   (lib/book-agent-write.js). It keeps the learner's text as written: only footnote labels are renamed (so lists never collide where the text lands) and
   only the gone point's own 练 N 道 / 本节问答 links are taken out. Pure. */
import { parseBookLink } from './course-book-links.js';
import { fenceMask } from './contexts/notes/markdown-fences.js';
export { relabelFootnotes } from './footnote-syntax.js';

const LINK = /\[([^\]\n]+)\]\((studyhub:\/\/[^)\s]+)\)/g;
const linesOf = text => String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
const CODE = /(`+[^`]*`+)/;

/** A 练 / 问答 link of exactly that heading (h2's, not h20's). */
const ownLink = (href, hid) => { const link = parseBookLink(href); return (link?.kind === 'practice' || link?.kind === 'qa') && link.heading === hid; };

/** The links to `hid`'s 练 N 道 / 本节问答 taken out (that heading is gone): a line of nothing but such links goes; on a line with the learner's words only
    the link goes and its words stay. Any other link (another point's, a question's, a source's) and code are left as they are. */
export function cutOwnLinks(text, hid) {
  const lines = linesOf(text), fenced = fenceMask(lines), out = [];
  for (const [at, line] of lines.entries()) {
    if (fenced[at] || !line.includes('studyhub://')) { out.push(line); continue; }
    const pieces = line.split(CODE), cut = pieces.map((piece, at) => (at % 2 ? piece : piece.replace(LINK, (whole, words, href) => (ownLink(href, hid) ? `\u0000${words}\u0000` : whole))));
    const joined = cut.join('');
    if (!joined.includes('\u0000')) { out.push(line); continue; }
    // Nothing but the gone point's links (and the · between them): the generated line, left out.
    if (!joined.replace(/\u0000[^\u0000]*\u0000/g, '').replace(/[\s·]/g, '')) continue;
    out.push(joined.replace(/\u0000([^\u0000]*)\u0000/g, '$1'));
  }
  return out.join('\n');
}
