/* A live class's pending excerpt: the frozen copy of the sentences the learner selected to generate questions from. It is not a stored source yet:
   the run reads it from here, and it is published (lib/contexts/generation/operations.js publishLiveExcerpt) with the first draft that holds questions,
   so a run that never writes a card leaves no empty material behind. */

/** The excerpt `args.liveExcerptSource` offers, or null: refused unless it is the one source of this run, not already stored differently, and not a
    continuation, a coverage run or a part of a document (those read stored sources). */
export function pendingLiveExcerpt(args, sources) {
  const source = args.liveExcerptSource;
  if (source === undefined) return null;
  if (typeof source?.id !== 'string' || !source.id.startsWith('live-') || typeof source.text !== 'string' || !source.text.trim()
    || typeof source.live?.sessionId !== 'string' || !Array.isArray(args.sourceIds) || args.sourceIds.length !== 1 || args.sourceIds[0] !== source.id)
    throw new Error('Invalid live excerpt for generation');
  const existing = sources.find((item) => item.id === source.id);
  if (existing) {
    if (existing.text !== source.text) throw new Error('Source identity conflict');
    return null;
  }
  if (args.resumeDraftId || args.coverage || args.partOf) throw new Error('Invalid live excerpt for generation');
  return source;
}
