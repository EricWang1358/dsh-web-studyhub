/* 复习全书 page (ui/book/): what the page keeps between visits and how it reads course.book.open's tree. Pure, no React, no DOM. */
import { ui, uiFormat } from '../i18n.js';
import { parseBookLink } from '../../lib/contracts/book/link.js';
import { bookIndex, stitchBook } from '../../lib/contracts/book/navigation.js';
import { daysUntilExam } from '../../lib/courses.js';
import { citeKey, DEFINITION } from '../../lib/contracts/markdown-contract.js';

export { keepBook, keptBook, placeKey } from './reading-place.js';

/**
 * The live 目录: every heading of the stitched book (bookIndex), the book's own title left out, each with the chapter (a top heading, level 2) it is in:
 * [{ id, level, title, chapter }]. Built from the files, so a heading the learner writes in their own file is listed too.
 */
export function tocEntries(book) {
  if (book?.status !== 'ok') return [];
  const flat = bookIndex(stitchBook({ title: book.title, nodes: book.nodes, unplaced: book.unplaced })).flat;
  let chapter = null;
  return flat.filter(entry => entry.id && entry.id !== 'book').map(entry => {
    if (entry.level <= 2) chapter = entry.id;
    return { id: entry.id, level: entry.level, title: entry.title, chapter };
  });
}

/** What the 期末一周 needs of the course's exam date, as the book page's quiet line says it: { kind: 'none' } (no date: a link to the course settings), { kind: 'later', window }
    (a date beyond the window: the plan starts `window` days before the exam), or null (inside the window, or past: nothing to say). */
export function crunchDateHint(exam, windowDays, now = new Date()) {
  const left = daysUntilExam(exam, now);
  if (left === null) return { kind: 'none' };
  return left > windowDays ? { kind: 'later', window: windowDays } : null;
}

/** 复制编号: how the main chat is told which point is meant: the lowercase hid its book tools match, the number and title, the course. */
export const pointCode = (row, course) => [String(row.hid).toLowerCase(), [row.number, row.title].filter(Boolean).join(' '), course === '' ? ui('未分类课程') : course || '']
  .filter(Boolean).join(' · ');

/** Every node of the tree in reading order with the index of its top chapter: [{ hid, key, number, title, depth, leaf, chapter, node }]. */
export function bookRows(nodes) {
  const rows = [];
  const walk = (list, chapter) => (list || []).forEach((node, at) => {
    const top = chapter ?? at;
    rows.push({ hid: node.hid, key: node.key, number: node.number, title: node.title, depth: node.depth, leaf: node.leaf, chapter: top, node });
    walk(node.children, top);
  });
  walk(nodes, null);
  return rows;
}

/** The row of a heading id or of a node key (the 总纲's `bk:` key), or null. */
export const rowOf = (rows, id) => rows.find(row => row.hid === id || row.key === id) ?? null;

/** The question links of a file that point to gone questions: `missing` is course.book.open's list of 'deckId|cardId'. */
export const goneSet = missing => new Set(Array.isArray(missing) ? missing : []);

/** The files of the book in reading order: [{ file, kind: 'gen' | 'mine' | 'qa' | 'unplaced', row }] (row: the point's, null for 未归位). */
export function bookFiles(book) {
  if (book?.status !== 'ok') return [];
  const out = bookRows(book.nodes).filter(row => row.leaf).flatMap(row => [{ file: row.node.files.gen, kind: 'gen', row }, { file: row.node.files.mine, kind: 'mine', row },
    ...(row.node.files.qa ? [{ file: row.node.files.qa, kind: 'qa', row }] : [])]);
  return [...out, { file: book.unplaced.file, kind: 'unplaced', row: null }];
}
/** The text of one file of the book as course.book.open gave it ('' when the book has no such file). */
export function fileText(book, file) {
  const found = bookFiles(book).find(item => item.file === file);
  if (!found) return '';
  return found.kind === 'unplaced' ? book.unplaced.text : found.row.node[found.kind];
}
/** The file the editor opens first: the learner's own file of the point being read, else the first point's. */
export function defaultFile(book, here) {
  const files = bookFiles(book), row = files.find(item => item.row?.hid === here);
  return (row ? files.find(item => item.row === row.row && item.kind === 'mine') : files.find(item => item.kind === 'mine'))?.file ?? files[0]?.file ?? null;
}
/** Combobox options for every file of the book in reading order (shared by BookEditor and HistoryDialog). */
export const fileOptionsOf = book => bookFiles(book).map(item => ({
  value: item.file,
  label: item.kind === 'unplaced'
    ? book.unplaced.title
    : uiFormat(item.kind === 'gen' ? '{0} {1} · 讲解（生成）' : item.kind === 'qa' ? '{0} {1} · 问答' : '{0} {1} · 我的笔记', [item.row.number, item.row.title]),
}));

const SOURCE_LINK = /^\[(.+?)\]\((studyhub:\/\/source\/[^)\s]+)\)(?:\s*·\s*(.+))?/;

function *sourceCitations(text) {
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const definition = DEFINITION.exec(line);
    const link = definition && SOURCE_LINK.exec(definition[2]);
    if (!link) continue;
    const target = parseBookLink(link[2]);
    if (target?.kind === 'source') yield [citeKey(definition[1]), { sourceId: target.sourceId, quote: link[1].replace(/^[「“]|[」”]$/g, '') }, link[3]?.trim()];
  }
}

/** The 出处 of a file by footnote label. */
export const citesOf = text => new Map(Array.from(sourceCitations(text), ([label, citation]) => [label, citation]));

/** What 从本节出题 hands to generation for a point: the sources its two files cite, its title and the course (use-book-actions goToPointGeneration, the 更多 menu's 给这个知识点出题). */
export const pointGenerationArgs = (node, course) => ({
  sourceIds: [...new Set([node.gen, node.mine].flatMap(text => [...citesOf(text).values()].map(cite => cite.sourceId)))], title: node.title, course });

/** Optional source titles on the same definitions. */
export const citeTitlesOf = text => new Map(Array.from(sourceCitations(text)).filter(([, , title]) => title).map(([label, , title]) => [label, title]));
