import { readJSON, writeJSON, removeKey } from './storage.js';
export { ARCHIFY, installCommand } from './archify-meta.js';

/* Archify: an open-source (MIT) agent skill that draws a description, a plan or a repository as one self-contained, interactive HTML
   diagram. StudyHub neither bundles nor rebuilds it: it recommends it, hands a skeleton to the learner's agent with one button, and
   keeps and shows the file the agent makes (docs/companions.md). Everything the interface says about it comes from ui/archify-meta.js, so
   the card, the hand-off prompt and the docs cannot drift apart. */

/* "以后再说": per viewer and per library, in the browser's storage (a convenience: the page works without it, and a blocked storage
   only means the card shows again). */
/** The key prefix of 以后再说, one key per library; 设置 › 学习画像与引导 reads it (ui/guidance/registry.js). */
export const ARCHIFY_CARD_PREFIX = 'study-archify-card:';
const key = (root) => `${ARCHIFY_CARD_PREFIX}${root || 'local'}`;
export const archifyPutOff = (root, storage) => (storage === undefined ? readJSON(key(root)) : readJSON(key(root), null, storage)) === 'later';
export function setArchifyPutOff(root, on, storage) {
  if (on) return storage === undefined ? writeJSON(key(root), 'later') : writeJSON(key(root), 'later', storage);
  return storage === undefined ? removeKey(key(root)) : removeKey(key(root), storage);
}
