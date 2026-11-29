/* The controls StudyHub knows by a stable key (Settings › Advanced › Usage frequency record; docs/usage-frequency.md).

   One list, in one place: the key a control is recorded under, its plain name in both languages, when it is used (tier: once | daily
   | periodic, as in docs/feature-tiers.md), the group it belongs to and, for the sidebar pages, the sidebar group it sits in today.
   The page's controls carry the key in a `data-usage` attribute; everything else is keyed from its own stable hook or its
   language-independent name (ui/usage/keys.js). The same list is what "available but never used" is measured against, what names the
   rows of the personal report, and what the export carries as the key → name table.

   It lives in lib/ because the report and the export are built by the backend; ui/usage/registry.js re-exports it for the page. */

/** When a control is used (docs/feature-tiers.md): once = a course's or a feature's set-up, daily = every session, periodic = now and then. */
export const USAGE_TIERS = Object.freeze(['daily', 'periodic', 'once']);
export const USAGE_TIER_NAMES = Object.freeze({
  daily: { zh: '每天', en: 'Every day' },
  periodic: { zh: '阶段性', en: 'Now and then' },
  once: { zh: '一次性', en: 'Once per course' },
  other: { zh: '其他', en: 'Other' },
});

/** The pages (areas) a use is filed under. `other` takes whatever the page cannot name. */
export const USAGE_AREAS = Object.freeze([
  { id: 'library', zh: '学习库', en: 'Study library' },
  { id: 'review', zh: '做题', en: 'Practice' },
  { id: 'wrongbook', zh: '错题与待巩固', en: 'Mistakes & weak points' },
  { id: 'workflows', zh: '学习流', en: 'Learning flow' },
  { id: 'notes', zh: '学习笔记', en: 'Study notes' },
  { id: 'board', zh: '待办', en: 'Tasks' },
  { id: 'examhub', zh: '考试', en: 'Exam' },
  { id: 'outline', zh: '总纲', en: 'Course outline' },
  { id: 'exam', zh: '模拟考试', en: 'Mock exam' },
  { id: 'examprep', zh: '备考补习', en: 'Exam prep' },
  { id: 'examcoach', zh: '考试教练', en: 'Exam coach' },
  { id: 'dashboard', zh: '统计', en: 'Statistics' },
  { id: 'sources', zh: '资料', en: 'Sources' },
  { id: 'reader', zh: '阅读', en: 'Reading' },
  { id: 'generate', zh: '创建题组', en: 'Create deck' },
  { id: 'draft', zh: '草稿', en: 'Draft' },
  { id: 'manage', zh: '题组管理', en: 'Deck management' },
  { id: 'graph', zh: '知识图谱', en: 'Knowledge graph' },
  { id: 'skeleton', zh: '知识骨架', en: 'Knowledge outline' },
  { id: 'audio', zh: '音频转写', en: 'Audio transcription' },
  { id: 'live', zh: '课堂实录', en: 'Live class' },
  { id: 'settings', zh: '设置', en: 'Settings' },
  { id: 'other', zh: '其他', en: 'Other' },
]);
export const USAGE_AREA_IDS = Object.freeze(USAGE_AREAS.map(area => area.id));

/** The sidebar groups (ui/nav-order.js, #654): the main list, then the sections of 「更多」 by content (ui/pages.js NAV_SECTIONS, the same words, checked
 *  by tests/usage-registry.test.mjs). The registry records which one a page sits in by default, for the report's suggestions. */
export const USAGE_NAV_GROUPS = Object.freeze({
  main: { zh: '主导航', en: 'Main list' },
  material: { zh: '更多 › 资料与出题', en: 'More › Materials and questions' },
  practice: { zh: '更多 › 练习与复习', en: 'More › Practice and review' },
  exam: { zh: '更多 › 考试与统计', en: 'More › Exams and statistics' },
  notes: { zh: '更多 › 任务、笔记与待办', en: 'More › Tasks, notes and to-dos' },
});

export const USAGE_GROUPS = Object.freeze({
  nav: { zh: '侧栏', en: 'Sidebar' },
  home: { zh: '学习库首页', en: 'Home' },
  review: { zh: '做题', en: 'Practice' },
  reader: { zh: '阅读', en: 'Reading' },
  generate: { zh: '出题', en: 'Creating questions' },
  import: { zh: '加资料', en: 'Adding sources' },
  examprep: { zh: '备考补习', en: 'Exam prep' },
  settings: { zh: '设置', en: 'Settings' },
  shortcut: { zh: '快捷键', en: 'Keyboard shortcuts' },
  general: { zh: '通用', en: 'General' },
});

/** The key a click into a text box, text area or editor is recorded under: never anything about what is in it. */
export const TEXT_FIELD_KEY = 'control.text-field';

const nav = (id, zh, en, tier, navGroup, extra = {}) => ({ key: `nav.${id}`, zh, en, tier, group: 'nav', navGroup, ...extra });
const entry = (key, zh, en, tier, group, extra = {}) => ({ key, zh, en, tier, group, ...extra });
// A documented keyboard shortcut: `keys` is what the learner presses, and what the report says when it points at one.
const shortcut = (id, keys, zh, en, tier) => entry(`shortcut.${id}`, `快捷键 ${keys}：${zh}`, `${/[–/]/.test(keys) ? 'Keys' : 'Key'} ${keys}: ${en}`, tier, 'shortcut', { keys });

/** key → { key, zh, en, tier, group, navGroup?, shortcut? }. Keys are unique; every control a page marks with data-usage is listed here. */
export const USAGE_REGISTRY = Object.freeze([
  nav('library', '学习库', 'Study library', 'daily', 'main'),
  nav('wrongbook', '错题与待巩固', 'Mistakes & weak points', 'daily', 'practice'),
  nav('workflows', '学习流', 'Learning flow', 'daily', 'practice'),
  nav('notes', '学习笔记', 'Study notes', 'daily', 'notes'),
  nav('board', '待办', 'Tasks', 'daily', 'notes'),
  nav('examhub', '考试', 'Exam', 'periodic', 'exam'),
  nav('outline', '总纲', 'Course outline', 'periodic', 'practice'),
  // Older pins and past usage exports keep their own keys.
  nav('graph', '知识图谱', 'Knowledge graph', 'periodic', null),
  nav('exam', '模拟考试', 'Mock exam', 'periodic', null),
  nav('examprep', '备考补习', 'Exam prep', 'periodic', null),
  nav('examcoach', '教练', 'Exam coach', 'periodic', null),
  nav('book', '复习全书', 'Review book', 'periodic', null),
  nav('dashboard', '统计', 'Statistics', 'periodic', 'exam'),
  nav('sources', '资料', 'Sources', 'daily', 'main'),
  nav('generate', '创建题组', 'Create deck', 'daily', 'main'),
  nav('tasks', '任务', 'Tasks console', 'daily', 'notes'),
  nav('skeleton', '知识骨架', 'Knowledge outline', 'once', null),
  nav('audio', '音频转写', 'Audio transcription', 'once', 'material'),
  nav('live', '课堂实录', 'Live class', 'once', 'material'),
  nav('settings', '设置', 'Settings', 'periodic', null),
  nav('resume', '回到题目', 'Return to question', 'daily', 'main', { shortcut: 'shortcut.resume' }),
  nav('coach', '为你定制', 'Personalised', 'daily', 'main'),
  nav('tour', '功能导览', 'Feature tour', 'once', null),
  nav('finder', '找功能', 'Find a feature', 'daily', null),
  nav('shortcut', '快捷键', 'Keyboard shortcuts', 'periodic', null),
  nav('collapse', '收起/展开侧栏', 'Collapse or expand the sidebar', 'periodic', null),
  nav('more', '侧栏的「更多」', 'More in the sidebar', 'daily', null),
  nav('help', '侧栏的「帮助」', 'Help in the sidebar', 'once', null),
  nav('menu', '打开导航的菜单按钮', 'Menu button that opens the navigation', 'daily', null),
  nav('reset', '恢复默认顺序', 'Reset the sidebar order', 'periodic', null, { hook: 'nav-reset' }),

  entry('home.start', '首页主按钮：开始或接着学习', 'Home main button: start or continue studying', 'daily', 'home', { shortcut: 'shortcut.resume' }),
  entry('round.setup', '本轮设置：开始前改这一轮的题数、范围、章节', 'This round: change the size, range and chapter before starting', 'periodic', 'home'),
  entry('round.setup.start', '本轮设置里的「开始本轮」', 'This round: start the round', 'periodic', 'home'),
  entry('home.next', '首页「下一步」卡的主按钮', 'Home next-step card: main button', 'periodic', 'home'),
  entry('home.next-later', '首页「下一步」卡：今天先不', 'Home next-step card: not today', 'periodic', 'home'),
  entry('home.crunch', '首页「期末一周」：打开复习全书', 'Home final-week plan: open the review book', 'periodic', 'home'),
  entry('home.reread', '首页「重读 N 段」：打开阅读器重读划过的段落', 'Home re-read line: open the reader at a marked passage', 'daily', 'home'),
  entry('home.weekly', '首页「本周」：打开复习全书', 'Home this-week plan: open the review book', 'periodic', 'home'),
  entry('book.mock', '用这几节出一套模拟卷', 'Make a mock paper from these points', 'periodic', 'review'),

  entry('review.option', '选择答案选项', 'Choose an answer option', 'daily', 'review', { shortcut: 'shortcut.digit' }),
  entry('review.submit', '提交答案', 'Submit answer', 'daily', 'review', { shortcut: 'shortcut.next' }),
  entry('review.grade', '自评打分（0–5）', 'Grade yourself (0–5)', 'daily', 'review', { shortcut: 'shortcut.digit' }),
  entry('review.undo', '撤销上一题评分', 'Undo last grade', 'periodic', 'review'),
  entry('review.voice-fix', '把「资料怎么说」的题改成概念或情景题', 'Rewrite a "what the source says" question', 'periodic', 'review'),
  entry('generate.path-refine', '让 AI 优化分步路径', 'Let the AI refine the step path', 'periodic', 'generate'),
  entry('generate.path-chat', '和 AI 聊聊怎么学（分步路径）', 'Talk the step path over with the AI', 'periodic', 'generate'),
  entry('generate.path-use', '只用路径里的这一步', 'Use only this step of the path', 'periodic', 'generate'),
  entry('generate.path-queue', '按路径逐步出题', 'Generate step by step along the path', 'periodic', 'generate'),
  entry('review.derive', '出前置题…（更多菜单）', 'Generate a prerequisite question… (More menu)', 'periodic', 'review'),
  entry('review.derive-prereq', '把问答出成前置题', 'Turn a Q&A into a prerequisite question', 'periodic', 'review'),
  entry('review.derive-standalone', '把问答出成独立题', 'Turn a Q&A into a separate question', 'periodic', 'review'),
  entry('review.flip', '翻面看答案', 'Flip the card', 'daily', 'review', { shortcut: 'shortcut.flip' }),
  entry('review.next', '下一题', 'Next question', 'daily', 'review', { shortcut: 'shortcut.next' }),
  entry('review.prev', '上一题', 'Previous question', 'daily', 'review', { shortcut: 'shortcut.prev' }),
  entry('review.return', '返回学习库', 'Back to the library', 'daily', 'review', { hook: 'review-return' }),
  entry('review.help', '帮我弄懂', 'Help me understand', 'daily', 'review', { shortcut: 'shortcut.explain' }),
  entry('review.improve', '修题', 'Improve question', 'periodic', 'review'),
  entry('review.terms', '标生词', 'Mark unknown words', 'daily', 'review'),
  entry('review.socratic', '苏格拉底带学', 'Socratic tutor', 'daily', 'review'),
  entry('review.socratic-retell', '带学里：用自己的话讲一遍', 'Socratic tutor: explain it in your own words', 'periodic', 'review'),
  entry('review.terms-auto', '答错后列出生词', 'List unfamiliar words after wrong answers', 'daily', 'review'),
  entry('review.term-list', '生词表', 'Word list', 'daily', 'review'),
  entry('review.fix-phrase', '存为我的修题语句', 'Save as my fix phrase', 'periodic', 'review'),
  entry('review.course-rule', '设为本课守则', 'Make it a rule of this course', 'periodic', 'review'),
  entry('review.similar', '答错后试一道同类题', 'Try a similar question after a wrong answer', 'periodic', 'review'),
  entry('review.similar-list', '查看同类题列表', 'View similar questions list', 'periodic', 'review'),
  entry('review.similar-variant', '没有同类题时生成一道变式', 'Write a variant when no similar question exists', 'periodic', 'review'),
  entry('review.similar-variant-go', '做生成的变式题', 'Practise the written variant', 'periodic', 'review'),
  entry('review.practice-return', '顶栏回到原题', 'Top-bar return to question', 'daily', 'review'),
  entry('review.practice-retry', '原轮次已结束时重新练这道题', 'Practice this question again after run ended', 'periodic', 'review'),
  entry('review.retell', '用自己的话讲一遍', 'Explain it in your own words', 'periodic', 'review'),
  entry('examhub.coach', '考试：校准考法', 'Exams: calibrate exam style', 'periodic', 'general'),
  entry('examhub.prep', '考试：补缺口', 'Exams: fill gaps', 'periodic', 'general'),
  entry('examhub.mock', '考试：整套模拟', 'Exams: take a mock', 'periodic', 'general'),
  entry('outline.open-book', '总纲：打开复习全书', 'Outline: open review book', 'periodic', 'general'),
  entry('outline.open-skeleton', '总纲：打开知识骨架', 'Outline: open knowledge outline', 'periodic', 'general'),
  entry('outline.open-graph', '总纲：打开知识图谱', 'Outline: open knowledge graph', 'periodic', 'general'),
  entry('skeleton.open-outline', '知识骨架：回到总纲', 'Knowledge outline: return to course outline', 'periodic', 'general'),
  entry('graph.open-outline', '知识图谱：回到总纲', 'Knowledge graph: return to course outline', 'periodic', 'general'),
  entry('review.place', '这道题的出处（打开总纲）', 'Question source (open in outline)', 'periodic', 'review'),
  entry('review.book-section', '读全书这一节', 'Read this section in the book', 'periodic', 'review'),
  entry('book.retell', '复习全书知识点：用自己的话讲一遍', 'Review book point: explain it in your own words', 'periodic', 'review'),

  entry('reader.translate', '翻译（译）', 'Translate', 'daily', 'reader'),
  entry('reader.practice', '做这几页的题', 'Practise these pages', 'daily', 'reader', { shortcut: 'shortcut.practice' }),
  entry('reader.peek', '看原页', 'Original page', 'periodic', 'reader', { hook: 'reader-peek' }),
  entry('reader.display', '阅读显示设置（Aa）', 'Reading display (Aa)', 'periodic', 'reader'),
  entry('reader.section-practice', '在阅读器里做本节题', 'Answer this section\'s questions in the reader', 'daily', 'reader'),
  entry('reader.practice-here', '做这几页的题 › 在这里做', 'Practise these pages › Here', 'periodic', 'reader'),

  entry('examprep.create', '新建考点清单', 'New exam-point list', 'periodic', 'examprep'),
  entry('examprep.start', '开始生成考点清单', 'Start building an exam-point list', 'periodic', 'examprep'),
  entry('examprep.open', '打开一份考点清单', 'Open an exam-point list', 'periodic', 'examprep'),
  entry('examprep.peek', '考点的看原页', 'Open the original page of an exam point', 'periodic', 'examprep'),
  entry('examprep.regenerate', '重新生成考点清单', 'Rebuild an exam-point list', 'periodic', 'examprep'),
  entry('examprep.delete', '删除考点清单', 'Delete an exam-point list', 'periodic', 'examprep'),
  entry('examprep.restore', '恢复考点清单的旧版本', 'Restore an older exam-point list', 'periodic', 'examprep'),
  entry('examprep.filter', '考点筛选（样卷考过/补充）', 'Filter exam points (tested in sample papers / extra)', 'periodic', 'examprep'),
  entry('import.add', '添加资料', 'Add source', 'once', 'import'),
  entry('generate.submit', '生成并检查题组', 'Generate and check a deck', 'once', 'generate'),
  entry('first-run.generate', '学习库首页第一组题：出第一组题', 'Home first-run line: make my first deck', 'once', 'generate'),

  entry('home.lite-off', '首页底部：切回完整版（关闭简洁或极简模式）', 'Home footer line: switch back to the full view', 'once', 'home'),
  entry('settings.interface-mode', '界面模式（完整 / 简洁 / 极简）', 'Interface mode (Full / Lite / Minimal)', 'once', 'settings'),
  entry('settings.experimental', '显示实验性功能', 'Show experimental features', 'once', 'settings'),
  entry('settings.jev', 'Jev 总开关', 'Jev master switch', 'once', 'settings'),
  entry('settings.export', '导出学习库', 'Export library', 'periodic', 'settings'),

  shortcut('resume', 'S', '回到题目或开始今日学习', 'return to question or start today’s study', 'daily'),
  shortcut('autopilot', 'A', '自动驾驶', 'autopilot', 'periodic'),
  shortcut('help', '?', '快捷键速查', 'shortcut sheet', 'periodic'),
  shortcut('finder', 'Ctrl K / ⌘K / /', '找功能', 'find a feature', 'daily'),
  shortcut('practice', 'P', '做这几页的题', 'practise these pages', 'daily'),
  shortcut('digit', '0–6', '按数字作答：自评 0–5 分，或选第 1–6 个选项', 'answer with a number: grade 0–5, or choose option 1–6', 'daily'),
  shortcut('next', 'Enter / →', '下一题或提交', 'next question or submit', 'daily'),
  shortcut('prev', '←', '上一题', 'previous question', 'daily'),
  shortcut('flip', 'Space', '翻卡', 'flip the card', 'daily'),
  shortcut('hint', 'H', '提示或讲解', 'hint or explanation', 'daily'),
  shortcut('explain', 'T', '通俗详解', 'plain explanation', 'daily'),

  entry(TEXT_FIELD_KEY, '文本输入框（只记点击，不记内容）', 'Text field (clicks only, never the content)', 'daily', 'general'),
].map(item => Object.freeze(item)));

export const USAGE_REGISTRY_BY_KEY = Object.freeze(Object.fromEntries(USAGE_REGISTRY.map(item => [item.key, item])));
export const usageEntry = key => USAGE_REGISTRY_BY_KEY[key] || null;
export const usageArea = id => USAGE_AREAS.find(area => area.id === id) || USAGE_AREAS.at(-1);

/** Existing class names that are unique to one control: class → key (ui/usage/keys.js tries these after data-usage). */
export const USAGE_CLASS_HOOKS = Object.freeze(Object.fromEntries(USAGE_REGISTRY.filter(item => item.hook).map(item => [item.hook, item.key])));

/** The shortcut keys, for the capture listener: a pressed key on a page → the registry key of the documented shortcut. */
export const USAGE_SHORTCUT_KEYS = Object.freeze(USAGE_REGISTRY.filter(item => item.group === 'shortcut').map(item => item.key));
