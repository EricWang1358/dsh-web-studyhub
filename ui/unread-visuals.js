import { ui, uiFormat } from './i18n.js';
import { normalizeVisuals } from '../lib/contracts/materials/document-groups.js';

/* How the screens and the page prompt name what StudyHub did not read in (#1457): the kinds of visual and the page numbers. One table and
   one list format, so the import toast, the conversion card, the reader's notice and the message to the main chat say the same. */

/** The words for each unread visual kind (lib/contexts/materials/unread-visuals.js VISUAL_ORDER), as Chinese i18n keys: ui() or say() turns them into the shown language. */
export const VISUAL_NAMES = Object.freeze({ image: '图片', chart: '图表', smartart: 'SmartArt 图形', object: '嵌入对象' });

/** The kinds of a list that have a name here, without repeats, in VISUAL_ORDER. */
export const namedVisuals = visuals => normalizeVisuals(visuals).filter(kind => Object.hasOwn(VISUAL_NAMES, kind));

/** Page or slide numbers as a notice lists them: up to six all, more as the first five and how many in all. */
export function pageListText(pages) {
  const list = Array.isArray(pages) ? pages.filter(Number.isInteger) : [];
  if (list.length <= 6) return list.join(ui('、'));
  return uiFormat('{0} 等 {1} 处', [list.slice(0, 5).join(ui('、')), list.length]);
}
