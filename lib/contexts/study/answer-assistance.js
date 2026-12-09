/**
 * The one definition of "helped": the help recorded on an answer, whole, added up over any number of records (an entry's assistance, what an attempt keeps of it, what a save
 * brings). Evidence is never taken back; nothing recorded means answered alone.
 * Flipping a self-graded card is not in here: it is how that card is answered (review.answer refuses a grade before it), and no other card can be flipped before its answer.
 */
export function assistanceEvidence(...records) {
  const any = (flag) => records.some((recorded) => !!recorded?.[flag]);
  const hintUsed = any('hintUsed'), revealedBeforeAnswer = any('revealedBeforeAnswer'), askedTutorBeforeAnswer = any('askedTutorBeforeAnswer');
  const blueprintExposed = any('blueprintExposed'), sampleExposed = any('sampleExposed');
  const statuses = records.map((recorded) => recorded?.unseenStatus).filter(Boolean);
  const unseenStatus = statuses.includes('exposed') ? 'exposed' : statuses.includes('unknown') ? 'unknown' : statuses[0];
  return {
    used: any('used') || hintUsed || revealedBeforeAnswer || askedTutorBeforeAnswer || blueprintExposed || sampleExposed || unseenStatus === 'exposed',
    hintUsed,
    revealedBeforeAnswer,
    askedTutorBeforeAnswer,
    ...(blueprintExposed ? { blueprintExposed: true } : {}),
    ...(sampleExposed ? { sampleExposed: true } : {}),
    ...(unseenStatus ? { unseenStatus } : {}),
  };
}

/** The words for an `assisted` item: true of a hint, of asking for help, and of a retry after a wrong answer showed the right one. Panel and display line both use them. */
export const NOT_ALONE_LABEL = '非独立完成';
