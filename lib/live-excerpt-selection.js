export const LIVE_EXCERPT_MIN_CHARS = 120;
export const LIVE_EXCERPT_MAX_SEGMENTS = 400;

/** Surround each marked segment with nearby finalized text, then merge overlapping windows. */
export function liveExcerptSelection(segments, markedIds) {
  const transcript = segments.filter((row) => typeof row?.en === 'string' && row.en.trim());
  const included = new Set();
  for (const [index, row] of transcript.entries()) {
    if (!markedIds.has(row.id)) continue;
    let left = index, right = index, length = row.en.length;
    while (length < LIVE_EXCERPT_MIN_CHARS && (left > 0 || right < transcript.length - 1)) {
      if (left > 0) length += transcript[--left].en.length;
      if (length < LIVE_EXCERPT_MIN_CHARS && right < transcript.length - 1) length += transcript[++right].en.length;
    }
    for (let at = left; at <= right; at += 1) included.add(transcript[at].id);
  }
  return transcript.filter((row) => included.has(row.id)).map((row) => row.id);
}
