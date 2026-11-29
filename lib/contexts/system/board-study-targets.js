/** Targets that a learner can newly link from a board task in the open library. */
export function isBoardBindingTarget(kind, item, courseActive = () => true) {
  if (!item?.id || item.archived || item.inactive) return false;
  if (kind === 'deck') return !item.systemKind;
  return kind === 'source' && !item.historical && (!item.courses?.length || item.courses.some(courseActive));
}
