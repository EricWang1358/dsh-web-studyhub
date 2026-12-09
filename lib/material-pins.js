/* 置顶 on the 资料 page: the rows the learner pinned, in the learner's own order.
   A pin is the row's key (lib/source-groups.js: pdf:<hash>, doc:<materialId>, audio:<batch>, source:<id>): it belongs to the material, so
   it survives a rename, a re-import of the same document and a page or part being added. The ordered list lives in the library's settings
   as `materialPins`, a new optional field: no library format version moves, and a release that does not know it keeps it as it keeps every
   other unknown setting (lib/store.js normalizeState). Keys of materials that are gone are never drawn and leave with the next write. */
import { groupSourcesByDocument } from './contexts/materials/document-groups.js';
import { canonicalSourceItemKey } from './contexts/materials/material-item-key.js';
import { MAX_PINS, PINS_FIELD, pinnedKeys } from './contexts/materials/material-organization.js';

export { MAX_PINS, PINS_FIELD, dropRequest, pinnedKeys, splitPinned, stepRequest } from './contexts/materials/material-organization.js';

const liveKeys = state => new Set(groupSourcesByDocument(state.sources, { documents: state.documents }).map(item => item.key));
const keyOf = args => {
  if (typeof args?.key !== 'string' || !args.key.trim()) throw new Error('A material key is required');
  return canonicalSourceItemKey(args.key.trim());
};
const write = (state, pins, live) => {
  // The write is the moment dangling keys leave; a material that is only archived is still there, so its pin waits for it.
  state.settings[PINS_FIELD] = [...new Set(pins.map(canonicalSourceItemKey))].filter(key => live.has(key));
  return { pins: [...state.settings[PINS_FIELD]] };
};

/** source.pin { key, pinned }: pin a material (to the END of the list) or unpin it. Idempotent. */
export function pinMaterial(state, args) {
  const key = keyOf(args);
  if (typeof args.pinned !== 'boolean') throw new Error('pinned must be true or false');
  const live = liveKeys(state), pins = pinnedKeys(state.settings).filter(entry => live.has(entry) || entry === key);
  if (!args.pinned) return write(state, pins.filter(entry => entry !== key), live);
  if (!live.has(key)) throw new Error('Material not found');
  if (pins.includes(key)) return write(state, pins, live);
  if (pins.length >= MAX_PINS) throw new Error(`At most ${MAX_PINS} materials can be pinned; unpin one first`);
  return write(state, [...pins, key], live);
}

/** source.pin.move { key, before? | after? | front? }: put a pinned material next to another pinned one, or first. */
export function moveMaterialPin(state, args) {
  const key = keyOf(args);
  const places = ['before', 'after', 'front'].filter(name => args[name] !== undefined && args[name] !== false);
  if (!places.length) throw new Error('Say where to move it: before, after or front');
  if (places.length > 1) throw new Error('Give exactly one of before, after or front');
  const live = liveKeys(state), pins = pinnedKeys(state.settings).filter(entry => live.has(entry));
  if (!pins.includes(key)) throw new Error('That material is not pinned');
  const [place] = places;
  if (place === 'front') return write(state, [key, ...pins.filter(entry => entry !== key)], live);
  const next = typeof args[place] === 'string' && args[place].trim() ? canonicalSourceItemKey(args[place].trim()) : '';
  if (!pins.includes(next)) throw new Error('The material to move next to is not pinned');
  if (next === key) return write(state, pins, live);
  const others = pins.filter(entry => entry !== key), at = others.indexOf(next) + (place === 'after' ? 1 : 0);
  return write(state, [...others.slice(0, at), key, ...others.slice(at)], live);
}
