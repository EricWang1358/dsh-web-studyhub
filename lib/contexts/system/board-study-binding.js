import { isBoardBindingTarget } from './board-study-targets.js';
import { courseActivityRules } from '../../course-active.js';
import { activeMaterialSources } from '../../source-courses.js';
import { canonicalPathKey } from '../../store-lock.js';

/** Called inside the locked board edit, after the learner saved a selection. */
export async function confirmedBoardReference(ref, getLibraryRoot, readState) {
  if (!['deck', 'source'].includes(ref.kind)) throw new Error('请选择当前学习库的题组或资料。');
  const root = await getLibraryRoot?.();
  if (!root || canonicalPathKey(root) !== canonicalPathKey(ref.root)) {
    throw new Error('学习库已切换。请重新打开待办并选择关联内容。');
  }
  if (typeof readState !== "function") throw new Error("读取学习库的服务未就绪。");
  const state = await readState(root);
  const rules = courseActivityRules(state);
  const items = ref.kind === 'deck' ? state.decks : activeMaterialSources(state);
  const item = items.find(entry => entry.id === ref.id);
  if (!isBoardBindingTarget(ref.kind, item, name => rules.status(name).active)
      || (ref.kind === 'deck' && !rules.deckActive(item))) {
    throw new Error('所选内容在当前学习库已不可用，请重新选择。');
  }
  return { ...ref, root };
}
