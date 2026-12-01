/* 界面模式 (设置 › 界面): 完整, 简洁 (the lite view) and 极简. 简洁 is an opt-in choice of this browser that changes only what the SIDEBAR and the LIBRARY HOME
   draw; 极简 is 简洁 plus the appearance's flat look (ui/appearance-prefs.js: cards, sound, motion, where the app opens, the Today board, the top bar) and the few
   parts of MINIMAL_HIDDEN. This module is the one rule every consumer reads, plain data and pure functions (no DOM, no React, no ui()): which mode is on, which
   parts it leaves out, how the sidebar is drawn, and the stored value of 简洁. It is a display filter: no page becomes unavailable, no library data, dismissal,
   setting or saved sidebar order is read or written.
   The mode is worked out from the two values older releases saved (this one and the appearance's `minimal`), and a choice writes those two back, so no setting has
   to be converted and the release before this one reads them as it always did.

   Where the rule is read: ui/app/SidebarNav.jsx (rows), ui/app/AppSidebar.jsx (the line under the name), ui/StudyMap.jsx with ui/study-map/DeskIntro.jsx (home blocks, which it hands to
   CatalogHeading.jsx and NotebookDirectory.jsx as props), ui/app/page-views.jsx (the app's own home blocks).
   ui/use-lite-view.js is the React side. */
import { PAGES } from './pages.js';
import { browserStorage, readText, writeText } from './storage.js';

/** Its own key, apart from the appearance's: 恢复默认外观 does not reach it. */
export const LITE_VIEW_KEY = 'study-lite-view';

/** The pages the lite sidebar keeps in the main list, where the learner has them there. Every other page is drawn in its 「更多」 section. */
export const LITE_MAIN = Object.freeze(['library', 'sources', 'generate', 'wrongbook']);

/** The parts left out while 简洁 or 极简 is on. Anything not listed is drawn as always. */
export const LITE_HIDDEN = Object.freeze([
  'nav.coach', //           the 为你定制 row (its round stays under 其他开始方式 on the home)
  'nav.reorder', //         drag, Alt+arrows and 恢复默认顺序: rows that are drawn elsewhere must not rewrite the saved order
  'home.next', //           the 下一步 card, except in the states liteShowsNext keeps
  'home.daily-plan', //     今天先做什么
  'home.weekly-card', //    本周 (期末一周 stays: it draws only inside a course's final weeks, and says so for a course that is not the current one too)
  'home.setup', //          课程准备 (card or chip)
  'home.course-extras', //  the 总纲 button by the course, 课程进度, 学法 and 重点 lines, 掌握度 with 掌握图谱 and pace, 推荐下一步 (the exam countdown stays)
  'home.desk-play', //      今日折纸 and 抽一签
  'home.catalog-maps', //   查看图谱 on the 学习目录 heading
  'home.topic-groups', //   the topic-group reminder
  'home.notebooks-open', // what is under the 全局笔记本 heading: it starts folded (publishing and searching have no other way in, so it stays)
]);

/** What 极简 leaves out on top of LITE_HIDDEN. Only parts whose job is said nowhere else and that nothing needs: a part that a duty rests on (回到题目, 找功能, 帮助,
    其他开始方式, 期末一周, the notebooks, the new-material reminder, the backup warning) is not here, and 简洁 keeps it too. */
export const MINIMAL_HIDDEN = Object.freeze([
  'nav.brand-sub', //       the line under the name in the sidebar: a slogan, not a control
]);

/** The three modes, in the order the control shows them. */
export const INTERFACE_MODES = Object.freeze(['full', 'lite', 'minimal']);

/** The 下一步 card's states (ui/study-map/next-step.js) that stay in the lite view: nothing else on the home offers it unasked, since 创建题组 only ticks new
    materials once the learner is there. The other states are said elsewhere on screen; a coming exam by the 期末一周 card and the countdown. */
export const LITE_NEXT_STATES = Object.freeze(['new-source']);

/** 'full', 'lite' or 'minimal' for what a caller holds: a mode, or the older yes/no of 简洁版 (true is 'lite'). */
const modeOf = (mode) => (mode === 'minimal' ? 'minimal' : mode && mode !== 'full' ? 'lite' : 'full');

/** Is `part` drawn? `mode`: the mode on screen (interfaceMode); a plain true counts as 简洁. */
export const liteShows = (mode, part) => {
  const on = modeOf(mode);
  return on === 'full' || !(LITE_HIDDEN.includes(part) || (on === 'minimal' && MINIMAL_HIDDEN.includes(part)));
};

/** Is the 下一步 card drawn for state `id`? */
export const liteShowsNext = (mode, id) => liteShows(mode, 'home.next') || LITE_NEXT_STATES.includes(id);

/** The mode on screen, from the two saved values: 极简 wins when both are on (a browser that used both switches), and the guided tour shows the full view. */
export const interfaceMode = ({ lite, minimal, touring }) => (touring ? 'full' : minimal ? 'minimal' : lite ? 'lite' : 'full');

/** What choosing a mode writes, as the two saved values it touches: `lite` (the 简洁版 value) and `minimal` (the appearance's). 极简 leaves 简洁 where it was, so
    恢复默认外观, which resets `minimal`, leads back to what the learner had. null for a value that is no mode. */
export const interfaceModeChange = (mode) => (mode === 'full' ? { lite: false, minimal: false } : mode === 'lite' ? { lite: true, minimal: false } : mode === 'minimal' ? { minimal: true } : null);

/** The sidebar order as it is DRAWN ({ group: [page id] }, ui/nav-order.js). Full view: `order` itself. Lite: the main list keeps the LITE_MAIN pages the
    learner has there, in their order; the rest of it is drawn at the end of each page's home section. `order` is never changed and nothing is saved. */
export function liteNavOrder(order, mode) {
  if (modeOf(mode) === 'full') return order;
  const demoted = order.main.filter((id) => !LITE_MAIN.includes(id));
  return Object.fromEntries(Object.entries(order).map(([group, ids]) => [group,
    group === 'main' ? ids.filter((id) => LITE_MAIN.includes(id)) : [...ids, ...demoted.filter((id) => (PAGES[id].group || PAGES[PAGES[id].parent]?.group) === group)]]));
}

/** The one stored value of this browser. `storage` is injectable for tests; only the exact text 'on' turns it on. */
export function createLiteViewStore({ storage } = {}) {
  const target = () => storage ?? browserStorage();
  const load = () => readText(LITE_VIEW_KEY, 'off', target()) === 'on';
  let current = null;
  const listeners = new Set();
  const get = () => (current ??= load());
  const apply = (next) => { if (next === get()) return false; current = next; listeners.forEach((listener) => listener()); return true; };
  return {
    get,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    /** The learner's choice: applied for this session even when the storage refuses it. */
    set(on) { if (apply(!!on)) writeText(LITE_VIEW_KEY, on ? 'on' : 'off', target()); },
    /** Read the stored value again (another tab changed it): nothing is written back. */
    reload() { apply(load()); },
  };
}
