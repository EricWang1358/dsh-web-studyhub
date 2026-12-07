import { noteView } from '../../blog-notes.js';

let liveSessionChecker = null;

/** Register the process-local live-generation checker owned by `daily.js` once the notes runner loads. */
export function registerLiveGenerationChecker(checker) {
  liveSessionChecker = checker;
}

export function isRunning(generation) {
  if (generation?.status !== 'running') return false;
  if (liveSessionChecker) {
    const matched = liveSessionChecker(generation);
    if (matched !== null) return matched;
  }
  if (generation.pid === process.pid) return false;
  try { if (generation.pid) { process.kill(generation.pid, 0); return true; } } catch { return false; }
  return false;
}

export function generationView(generation) {
  const view = generation?.status === 'running' && !isRunning(generation)
    ? { ...generation, status: 'interrupted', message: '上次生成已中断，可以重新生成' } : generation;
  if (!view || view.status === 'running') return view;
  const { progress: _progress, ...settled } = view;
  return settled;
}

export function dailyNoteView(state, note) {
  const view = noteView(state, note);
  if (note.generation) view.generation = generationView(note.generation);
  return view;
}
