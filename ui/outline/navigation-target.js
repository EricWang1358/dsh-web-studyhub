/* One-shot target for opening 总纲 at a specific document or chapter (e.g. from 题目页「出处」), kept in memory only and never written to localStorage. */
const outlineTargets = new Map();
/** Maximum age of an unused one-shot outline target before it expires on read (ms). */
export const OUTLINE_TARGET_TTL_MS = 15000;

export function keepOutline(root, course, { target = null, leafKey = null } = {}, now = Date.now()) {
  const memKey = JSON.stringify([root ?? '', course ?? '']);
  if (!target) {
    outlineTargets.delete(memKey);
    return;
  }
  outlineTargets.set(memKey, { target, ...(leafKey ? { leafKey } : {}), at: now });
  if (outlineTargets.size > 20) outlineTargets.delete(outlineTargets.keys().next().value);
}

export function keptOutlineTarget(root, course, now = Date.now()) {
  const memKey = JSON.stringify([root ?? '', course ?? '']);
  const entry = outlineTargets.get(memKey);
  if (!entry) return null;
  if (!Number.isFinite(entry.at) || now - entry.at > OUTLINE_TARGET_TTL_MS) {
    outlineTargets.delete(memKey);
    return null;
  }
  return { target: entry.target, ...(entry.leafKey ? { leafKey: entry.leafKey } : {}) };
}

export function clearOutlineTarget(root, course) {
  outlineTargets.delete(JSON.stringify([root ?? '', course ?? '']));
}
