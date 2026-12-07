import { id } from '../../util.js';
import { noteView } from '../../blog-notes.js';

const liveGenerations = new Set();
const session = id();

export function isRunning(generation) {
  if (generation?.status !== 'running') return false;
  if (generation.session === session) return liveGenerations.has(generation.id);
  if (generation.pid === process.pid) return false;
  try { if (generation.pid) { process.kill(generation.pid, 0); return true; } } catch { return false; }
  return false;
}

export function stampGeneration(fields) {
  return { ...fields, status: 'running', pid: process.pid, session };
}

export function trackGeneration(jobId, signal) {
  liveGenerations.add(jobId);
  const untrack = () => { liveGenerations.delete(jobId); };
  signal?.addEventListener?.('abort', untrack, { once: true });
  return untrack;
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
