import { sameScope } from '../study-map/scope.js';

/** If a poll brought an open round for this confirmation while it was on screen, return that run so confirm resumes it instead of starting another. */
export function resumableRunForStart(ask, data) {
  if (!ask || !data) return null;
  if (ask.kind === 'today') return data.lastRun || null;
  if ((ask.kind === 'deck' || ask.kind === 'topic') && Array.isArray(ask.scope) && Array.isArray(data.runs)) {
    return data.runs.find((item) => item?.mode === 'path' && sameScope(item.scope, ask.scope)) || null;
  }
  return null;
}
