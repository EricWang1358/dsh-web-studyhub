// @ts-check
/** @typedef {{key: string} & (
 *   {front: true, before?: never, after?: never} |
 *   {before: string, after?: never, front?: never} |
 *   {after: string, before?: never, front?: never}
 * )} PinMoveRequest */

/**
 * The source.pin.move request for one step of 上移 / 下移 / 置顶到最前, among the pinned rows that are SHOWN (`shown`: their keys in order; a pin
 * hidden by the course filter keeps its place and is never a neighbour). null when there is nothing to do.
 * @param {readonly string[]} shown @param {string} key @param {unknown} step @returns {PinMoveRequest | null}
 */
export function stepRequest(shown, key, step) {
  const at = shown.indexOf(key);
  if (at < 0) return null;
  if (step === 'front') return at === 0 ? null : { key, front: true };
  if (step === 'up') return at === 0 ? null : { key, before: shown[at - 1] };
  if (step === 'down') return at === shown.length - 1 ? null : { key, after: shown[at + 1] };
  return null;
}

/** The request for dragging `key` onto `target`: it takes the target's place, so it lands after it when it came from above and before it when from below.
 * @param {readonly string[]} shown @param {string} key @param {string} target @returns {PinMoveRequest | null}
 */
export function dropRequest(shown, key, target) {
  const from = shown.indexOf(key), to = shown.indexOf(target);
  if (from < 0 || to < 0 || from === to) return null;
  return from < to ? { key, after: target } : { key, before: target };
}
