/* The pictures, charts, SmartArt and embedded objects a material holds but StudyHub did not read in (#1457), in one place: the converters, the PowerPoint
   reader, the materials store, the library grouping and the reader all say "which pages" and "which kinds" with these. No DOM, no Node. */

/** The kinds of visual a page can hold unread, in the order every list names them. */
export const VISUAL_ORDER = Object.freeze(['image', 'chart', 'smartart', 'object']);

/**
 * A slide's own background picture is unread content only when no other slide has it: one picture behind several slides is the deck's decoration.
 * pictures: per slide, what identifies its own background picture, or null. -> per slide, whether that picture counts.
 */
export const loneBackgrounds = pictures => {
  const uses = new Map();
  for (const picture of pictures) if (picture !== null) uses.set(picture, (uses.get(picture) || 0) + 1);
  return pictures.map(picture => picture !== null && uses.get(picture) === 1);
};

/** Page numbers as a sorted list without repeats; anything that is not a page number (an integer from 1) is dropped. */
export const normalizePages = pages => [...new Set((Array.isArray(pages) ? pages : []).filter(page => Number.isInteger(page) && page >= 1))].sort((a, b) => a - b);

/** Visual kinds without repeats: the known kinds in VISUAL_ORDER, then any other kind a newer reader wrote, alphabetically. */
export const normalizeVisuals = visuals => {
  const set = new Set((Array.isArray(visuals) ? visuals : []).filter(kind => typeof kind === 'string' && kind));
  return [...VISUAL_ORDER.filter(kind => set.has(kind)), ...[...set].filter(kind => !VISUAL_ORDER.includes(kind)).sort()];
};

/** The version of a stored material document the learner reads now: its current revision, else the newest. null when it has none. */
export const activeVersion = doc => {
  if (!doc || !Array.isArray(doc.versions) || !doc.versions.length) return null;
  return doc.versions.find(version => version?.revision === doc.currentRevision) || doc.versions.at(-1) || null;
};

/** A converter's lone figure marker ([Figure], [图], [图片]) or the doc: image block it names: a picture stood there and its text was not read. */
export const FIGURE_PLACEHOLDER = /^(?:\[(?:Figure|图|图片)\]|!\[[^\]]*\]\(doc:[^)\s]*\))$/;

/** Whether a paragraph (or block text) is only a figure marker (FIGURE_PLACEHOLDER), surrounding blanks aside. */
export const isFigurePlaceholder = value => typeof value === 'string' && FIGURE_PLACEHOLDER.test(value.trim());
