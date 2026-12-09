import { normalizeBoardRoot } from '../../lib/board-model.js';
import { isBoardBindingTarget } from '../../lib/contexts/system/board-study-targets.js';
import { ROUND_SIZE_LIMITS } from '../../lib/contracts/store-contract.js';
import { countsLine } from '../document-preview/practice/mastery-copy.js';
import { ui, uiFormat } from '../i18n.js';
import { practiseRound } from './practise-round.js';

/** Read only the confirmed target's counts from the snapshot. The service resolves the playable questions again at launch. */
function practiceTarget(ref, library) {
  if (ref.kind === 'source') {
    const source = library.sources?.find((row) => row.id === ref.id);
    const courseActive = (name) => library.focus?.courses?.find((row) => row.name === name)?.active !== false;
    if (!isBoardBindingTarget('source', source, courseActive)) return null;
    for (const material of Object.values(library.materialMastery || {})) {
      const page = material.pages?.[ref.id];
      if (page) return { available: page.total - page.inactive, summary: page.inactive ? '' : countsLine(page) };
    }
    return null;
  }
  if (ref.kind !== 'deck' && ref.kind !== 'card') return null;
  const deckId = ref.kind === 'card' ? ref.deckId : ref.id;
  const deck = library.decks?.find((row) => row.id === deckId);
  if (!isBoardBindingTarget('deck', deck) || !deck.available) return null;
  if (ref.kind === 'card') return ref.cardId ? { available: 1 } : null;
  const progress = library.progress?.[deck.id];
  return { available: deck.available, summary: progress && countsLine({ ...progress, weak: progress.counts?.weak }) };
}

export function boardPracticeAction(app, card, { selfCheck = false } = {}) {
  const { data, dailyPlan } = app;
  const ref = card?.studyRef;
  if (!ref?.root || normalizeBoardRoot(ref.root) !== normalizeBoardRoot(data?.root)) return null;
  if (card.learningTask) {
    if (card.learningTask.kind !== 'practice') return null;
    const task = dailyPlan.state?.tasks?.find((row) => row.id === card.id);
    if (task?.kind !== 'practice' || !task.available || task.status === 'done') return null;
    return {
      label: task.status === 'doing' ? ui('继续计划练习') : ui('开始计划练习'),
      iconEnd: 'arrow-right',
      error: dailyPlan.error,
      onClick: () => dailyPlan.start(task.id),
    };
  }
  const target = practiceTarget(ref, data);
  if (!(target?.available > 0)) return null;
  const size = ROUND_SIZE_LIMITS.min;
  return {
    label: selfCheck ? uiFormat('收官自检（最多 {0} 题）', [Math.min(size, target.available)]) : ui('练习关联题目'),
    iconEnd: 'arrow-right',
    summary: target.summary,
    error: app.core?.error,
    onClick: () => practiseRound(app, undefined, { extra: { boardStudyRef: ref, ...(selfCheck ? { size } : {}) } }),
  };
}
