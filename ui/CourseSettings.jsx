import React, { useMemo, useRef, useState } from 'react';
import { ui, uiFormat, errorMessage } from './i18n.js';
import { useInjectCss } from './shared.js';
import { Button, Checkbox, ConfirmDialog, Dialog, Disclosure, EmptyState, Field, Hint, Icon, IconButton, InlineConfirm, InlineMessage, NumberInput, ScrollWindow, SegmentedControl, SettingsSection, TextArea, TextInput, Tooltip, useToast } from './components/index.js';
import SourcePicker from './SourcePicker.jsx';
import TopicChips from './TopicChips.jsx';
import FocusProgressList from './FocusProgressList.jsx';
import CustomPlanCard from './CustomPlanCard.jsx';
import CourseMethodCard from './CourseMethodCard.jsx';
import CourseRulesEditor from './course-rules/CourseRulesEditor.jsx';
import CoursePaperRules from './course-rules/CoursePaperRules.jsx';
import CourseNotationEditor from './course-rules/CourseNotationEditor.jsx';
import GuidanceSuggestions, { guidanceSuggestions } from './GuidanceSuggestions.jsx';
import { splitTopics } from './course-topics.js';
import { useStudy } from './study-context.jsx';
import { HandOff } from './hand-off/HandOff.jsx';
import { useLiveEffect } from './use-async.js';
import { joinMeta } from './format.js';
import { callsText } from './token-usage.js';
import { ActiveSwitch, isParked } from './CourseActive.jsx';
import { ExamAlignmentPointer, examPointerShown } from './ExamAlignmentPointer.jsx';
import { alignmentReceipt } from './exam-alignment-words.js';
import { daysUntilExam, examProfile, EXAM_SETTING_LIMITS } from '../lib/courses.js';
import { normalizeGenerationRules } from '../lib/course-rules.js';
import { courseRelative } from '../lib/course-tree.js';
import { courseNameKey, findDuplicateCourses, groupCourseNames, rankCourses, similarCourses } from './course-names.js';
import css from './course-settings.css';
import focusIntakeCss from './focus-intake.css';

/* Course settings (WP13): one panel per course record — name and aliases,
   the exam profile, focus topics and examiner-guidance materials, plus rename
   and merge. Reached from the library's course switcher and from Settings.
   Every action is one store transaction on the server (course.save,
   course.rename, course.merge). 有效课程: a switch per course (course.setActive). */

const FORMAT_LABELS = { 'open-book-case': '开卷案例', 'closed-book': '闭卷', mixed: '混合', other: '其他' };
export const examFormatLabel = format => ui(FORMAT_LABELS[format] || FORMAT_LABELS.other);

/** 批量整理前置依赖与生词 (#1293). 开始整理 first asks the dry run of course.organize.start (counts only: no model call, nothing written); the run starts only
 *  from the confirmation, which says how many questions and about how many model calls. Nothing to do is said instead of starting a job. */
export function CourseOrganizeSection({ courseName, disabled }) {
  const { call, navigate } = useStudy();
  const toast = useToast();
  const trigger = useRef(null);
  const undoTrigger = useRef(null);
  const [step, setStep] = useState(null); // null | 'checking' | 'starting'
  const [offer, setOffer] = useState(null); // the dry run's answer, while it is shown
  const [receipt, setReceipt] = useState(null);
  const [undoAsk, setUndoAsk] = useState(false);
  const [undoing, setUndoing] = useState(false);
  const preview = offer?.preview || {};
  const calls = preview.modelCalls || { low: 0, high: 0 };
  const nothing = !!offer && !(preview.candidateLinks > 0) && !(calls.high > 0);

  const check = async () => {
    if (!courseName || step) return;
    setStep('checking'); setOffer(null);
    try { setOffer(await call('course.organize.start', { course: courseName, mode: 'all', dryRun: true })); }
    catch (error) { toast.error(errorMessage(error)); }
    finally { setStep(null); }
  };
  const start = async () => {
    if (!courseName || step) return;
    setStep('starting');
    try {
      const res = await call('course.organize.start', { course: courseName, mode: 'all' });
      setOffer(null); setReceipt(res);
      if (res?.alreadyRunning) {
        toast.info(ui('这门课的批量整理任务已在后台运行，可在任务台查看进度。'));
      } else if (res?.hasModel === false) {
        toast.info(ui('已启动离线前置依赖整理；当前未配置可用模型，生词预提取会自动跳过并在任务台提示。'));
      } else {
        toast.success(ui('已启动前置依赖与生词整理任务，可在任务台查看进度或随时取消。'));
      }
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setStep(null);
    }
  };
  // Undo is a batch removal of what this job made: hand-made links carry no origin and stay.
  const undo = async () => {
    if (!courseName || undoing) return;
    setUndoing(true);
    try {
      const res = await call('course.organize.undo', { course: courseName });
      setUndoAsk(false);
      toast.success(uiFormat('已移除 {0} 条自动建立的前置链接；手动添加的链接与生词缓存都保留。', [res?.removed ?? 0]));
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setUndoing(false);
    }
  };

  return (
    <Disclosure className="course-settings__disclosure" bodyClassName="course-settings__disclosure-body" summary={ui('批量整理前置依赖与生词')}
      meta={receipt?.jobId ? ui('已加入任务台') : ui('后台任务')}>
      <Hint>{ui('按课程词表与章节先后批量建立无环前置依赖（每题最多 12 条，不覆盖已有链接）；若已配置模型，同时为缺少生词缓存的题目预提取生词。任务不支持暂停：可随时取消，已写入的链接与生词会保留，重跑会跳过已缓存的部分。')}</Hint>
      <div className="course-settings__organize-actions">
        <Tooltip content={ui('新增前置链接后，未掌握的前置题会在学习路径中提前出现；已有前置与生词缓存不会被覆盖。')} placement="top-start">
          <Button ref={trigger} size="sm" variant="secondary" icon="sparkle" busy={step === 'checking'} disabled={disabled || !courseName || !!step || (!!offer && !nothing)} onClick={check}>
            {ui('开始整理前置依赖与生词')}
          </Button>
        </Tooltip>
        <Button ref={undoTrigger} size="sm" variant="quiet" lock={undoing} disabled={disabled || !courseName} onClick={() => setUndoAsk(true)}>
          {ui('撤销自动整理的前置链接')}
        </Button>
        {receipt?.jobId && typeof navigate === 'function' && (
          <Button size="sm" variant="link" iconEnd="arrow-right" onClick={() => navigate('jobs')}>
            {ui('去任务台查看进度')}
          </Button>
        )}
      </div>
      {nothing && <InlineMessage tone="info">{preview.uncachedTermCards > 0
        ? ui('这门课没有可新增的前置链接；预提取生词需要先配置模型。')
        : ui('这门课没有需要整理的：能建的前置链接都已建好，题目的生词也都已提取。')}</InlineMessage>}
      {offer && !nothing && <InlineConfirm tone="warning" title={uiFormat('整理「{0}」的前置依赖与生词？', [courseName])} confirmLabel={ui('确认整理')}
        busy={step === 'starting'} returnFocusRef={trigger} onConfirm={start} onCancel={() => setOffer(null)}>
        <p>{offer.hasModel === false
          ? uiFormat('范围：{0} 题，待尝试建立 {1} 条前置链接；未配置模型，不会预提取生词。', [preview.totalCards ?? 0, preview.candidateLinks ?? 0])
          : uiFormat('范围：{0} 题，待尝试建立 {1} 条前置链接，待预提取生词 {2} 题。', [preview.totalCards ?? 0, preview.candidateLinks ?? 0, preview.uncachedTermCards ?? 0])}</p>
        {calls.high > 0 && <p>
          <Tooltip content={ui('每道题问一次模型；回复格式不对时再问一次，所以是一个范围。建立前置链接不调用模型。')} placement="top-start">
            <span tabIndex={0}>{uiFormat('预提取生词约需 {0}。', [callsText(calls)])}</span>
          </Tooltip>
        </p>}
      </InlineConfirm>}
      {undoAsk && <InlineConfirm tone="warning" title={ui('撤销批量整理建立的前置链接？')} confirmLabel={ui('撤销自动链接')} busy={undoing} returnFocusRef={undoTrigger}
        onConfirm={undo} onCancel={() => setUndoAsk(false)}>
        <p>{ui('只会移除批量整理自己建立的链接；手动添加的前置和已缓存的生词都会保留。')}</p>
      </InlineConfirm>}
    </Disclosure>
  );
}
const text = value => value === undefined || value === null ? '' : String(value);
const number = value => { const trimmed = String(value ?? '').trim(); return trimmed === '' ? undefined : Number(trimmed); };
export { splitTopics };

/** The form state for a course record (strings for inputs; empty means "use the default"). */
export function draftFromCourse(course = {}) {
  const exam = course.exam || {};
  return {
    format: exam.format || 'other', totalMarks: text(exam.totalMarks), writingMinutes: text(exam.writingMinutes),
    readingMinutes: text(exam.readingMinutes), minutesPerMark: text(exam.minutesPerMark), date: exam.date || '',
    sections: (exam.sections || []).map(section => ({ title: section.title || '', lecturer: section.lecturer || '',
      marks: text(section.marks), topics: (section.topics || []).join('; ') })),
    focusTopics: (course.focusTopics || []).join('; '), guidanceSourceIds: [...(course.guidanceSourceIds || [])],
    interviewRole: course.interview?.role || '', interviewJd: course.interview?.jd || '',
    generationRules: [...(course.generationRules || [])],
    notationOverrides: (course.notationOverrides || []).map(entry => ({
      canonical: entry?.canonical || '',
      symbol: entry?.symbol || '',
      aliases: Array.isArray(entry?.aliases) ? entry.aliases.join('; ') : '',
      meaning: entry?.meaning || '',
    })),
    aiGradeFlashcards: course.practice?.aiGradeFlashcards === true,
  };
}

/** What course.save receives. An untouched empty profile does not invent an exam. */
export function payloadFromDraft(course, draft) {
  const numbers = Object.fromEntries(['totalMarks', 'writingMinutes', 'readingMinutes', 'minutesPerMark']
    .map(key => [key, number(draft[key])]).filter(([, value]) => value !== undefined));
  const sections = draft.sections.filter(section => section.title.trim()).map(section => ({
    title: section.title.trim(), ...(section.lecturer.trim() ? { lecturer: section.lecturer.trim() } : {}),
    ...(number(section.marks) !== undefined ? { marks: number(section.marks) } : {}), topics: splitTopics(section.topics) }));
  const stated = course.exam || draft.format !== 'other' || Object.keys(numbers).length || draft.date || sections.length;
  const role = String(draft.interviewRole ?? '').trim(), jd = String(draft.interviewJd ?? '').trim();
  const migratedFromFocus = course?.interview?.migratedFromFocus === true;
  const hasInterview = Boolean(course?.interview || role || jd);
  const interviewPayload = role || jd
    ? { ...(role ? { role } : {}), ...(jd ? { jd } : {}), ...(migratedFromFocus ? { migratedFromFocus: true } : {}) }
    : (migratedFromFocus ? { migratedFromFocus: true } : null);
  const notationOverrides = (draft.notationOverrides || [])
    .filter(entry => String(entry?.canonical ?? '').trim())
    .map(entry => ({
      canonical: String(entry.canonical).trim(),
      ...(String(entry.symbol ?? '').trim() ? { symbol: String(entry.symbol).trim() } : {}),
      aliases: splitTopics(entry.aliases),
      meaning: String(entry.meaning ?? '').trim(),
    }));
  return { id: course.id, name: course.name,
    ...(stated ? { exam: { format: draft.format, ...numbers, ...(draft.date ? { date: draft.date } : {}), sections } } : {}),
    ...(hasInterview ? { interview: interviewPayload } : {}),
    guidanceSourceIds: draft.guidanceSourceIds, focusTopics: splitTopics(draft.focusTopics),
    // 出题守则 (#889): sent when the course has some or the form added some; [] removes them.
    ...(course.generationRules?.length || draft.generationRules?.length ? { generationRules: draft.generationRules || [] } : {}),
    // 符号与术语口径 (5.0.0 Evolution 2 #6): sent when the course has some or the form added some; [] clears them.
    ...(course.notationOverrides?.length || notationOverrides.length ? { notationOverrides } : {}),
    // AI grading of flashcards (#1031): sent when the course has it or the form turned it on; false removes it.
    ...(course.practice || draft.aiGradeFlashcards ? { practice: { aiGradeFlashcards: draft.aiGradeFlashcards === true } } : {}) };
}

/** Does the course already carry anything the fold holds (everything but the exam date)? Then the fold is open when the panel opens. */
const hasMoreValues = draft => draft.format !== 'other' || ['totalMarks', 'writingMinutes', 'readingMinutes', 'minutesPerMark'].some(key => draft[key] !== '')
  || draft.sections.length > 0 || splitTopics(draft.focusTopics).length > 0 || draft.guidanceSourceIds.length > 0
  || Boolean(String(draft.interviewRole ?? '').trim() || String(draft.interviewJd ?? '').trim()) || draft.generationRules.length > 0
  || (draft.notationOverrides || []).length > 0;

/** The learner's weakest topics of a course, from their own answers (local, no model): offered as suggestions for the focus topics, never added by themselves. */
function useWeakTopics(course) {
  const { call } = useStudy();
  const [topics, setTopics] = useState([]);
  useLiveEffect(live => {
    if (!course) return;
    Promise.resolve().then(() => call('generate.weakTopics', { course })).then(value => { if (live()) setTopics(Array.isArray(value?.topics) ? value.topics : []); }).catch(() => {});
  }, [call, course]);
  return topics;
}

/** Bring merged profile fields into the open form without replacing edits made before the merge. */
function draftAfterMerge(course, draft, mergedCourse) {
  const before = draftFromCourse(course), after = draftFromCourse(mergedCourse), next = { ...draft };
  for (const key of Object.keys(after))
    if (JSON.stringify(draft[key]) === JSON.stringify(before[key])) next[key] = after[key];
  const topicsBefore = new Set(splitTopics(before.focusTopics));
  next.focusTopics = [...new Set([...splitTopics(draft.focusTopics), ...splitTopics(after.focusTopics).filter(topic => !topicsBefore.has(topic))])].join('; ');
  const guidanceBefore = new Set(before.guidanceSourceIds);
  next.guidanceSourceIds = [...new Set([...draft.guidanceSourceIds, ...after.guidanceSourceIds.filter(id => !guidanceBefore.has(id))])];
  const rulesBefore = new Set(before.generationRules || []);
  next.generationRules = normalizeGenerationRules([...(draft.generationRules || []), ...(after.generationRules || []).filter(rule => !rulesBefore.has(rule))]);
  return next;
}

/** "距考试 N 天" for the library heading; null without a date or once the exam is past. */
export function examCountdown(exam, now = new Date()) {
  const days = daysUntilExam(exam, now);
  if (days === null || days < 0) return null;
  const label = days === 0 ? ui('今天考试') : days === 1 ? ui('距考试 1 天') : uiFormat('距考试 {0} 天', [days]);
  return { days, text: label, format: exam.format && exam.format !== 'other' ? examFormatLabel(exam.format) : '' };
}

export function ExamCountdown({ course, now }) {
  useInjectCss(css, 'study-course-settings');
  const countdown = course?.exam ? examCountdown(course.exam, now) : null;
  if (!countdown) return null;
  return <Tooltip layer content={course.exam.date}>
    <small className="course-heading-exam" tabIndex={0}>
      {countdown.text}{countdown.format ? ` · ${countdown.format}` : ''}
    </small>
  </Tooltip>;
}

const counted = (count, one, many) => count === 1 ? ui(one) : uiFormat(many, [count]);
/** Counts of a course; a parent that holds sub-courses shows what the whole subtree holds and says so (含子课程). */
const countLine = course => {
  const whole = (course.decksTotal ?? 0) > (course.decks ?? 0) || (course.sourcesTotal ?? 0) > (course.sources ?? 0);
  const decks = whole ? course.decksTotal : course.decks, sources = whole ? course.sourcesTotal : course.sources;
  const line = [decks ? counted(decks, '1 个题组', '{0} 个题组') : '', sources ? counted(sources, '1 份资料', '{0} 份资料') : ''].filter(Boolean).join(' · ');
  return whole && line ? `${line} · ${ui('含子课程')}` : line;
};

const courseMeta = course => {
  const countdown = course.exam ? examCountdown(course.exam) : null;
  return [countLine(course), course.aliases?.length ? uiFormat('也叫 {0}', [course.aliases.join(' · ')]) : '', countdown ? countdown.text : ''].filter(Boolean).join(' · ');
};

/** One compact course row: name, counts, a duplicate hint with its merge action, and 设置. */
function CourseRow({ course, label = course.name, duplicates = [], onOpen, onMerge, current, all = [] }) {
  const { busy } = useStudy();
  const meta = courseMeta(course);
  return <div className={`course-list__item${current ? ' is-current' : ''}${isParked(course) ? ' is-parked-row' : ''}`}>
    <span className="course-list__text">
      <Tooltip layer content={course.name !== label ? course.name : ''}><strong tabIndex={course.name !== label ? 0 : undefined}>{label}</strong></Tooltip>
      {(meta || current) && <small>{[current ? ui('当前课程') : '', meta].filter(Boolean).join(' · ')}</small>}
      {duplicates.length > 0 && <span className="course-list__duplicate">
        <Icon className="sh-icon--inline" name="warning" />
        <span>{uiFormat('可能与「{0}」重复', [duplicates.map(item => item.name).join('」「')])}</span>
        {onMerge && <Button className="course-list__dup-link" size="sm" variant="link" lock={busy} onClick={() => onMerge(course.id, duplicates.map(item => item.id))}>{ui('合并到这里')}</Button>}
      </span>}
    </span>
    {course.id && <ActiveSwitch course={course} courses={all} compact disabled={busy} />}
    {course.id && <Button className="course-list__action" size="sm" variant="secondary" lock={busy} onClick={() => onOpen?.(course.id)}>{ui('设置')}</Button>}
  </div>;
}

/**
 * 新建课程: the control above the list. A name is typed and created with one press; a name that is nearly an existing course is asked about first (similarCourses), with that
 * course one click away. onCreate(name) makes the course; onOpen(id) opens a course's panel. `initial` ({ open, name }) is for previews and tests.
 */
export function NewCourse({ courses = [], disabled = false, onCreate, onOpen, initial = {} }) {
  const { host } = useStudy();
  const canChat = host?.capabilities?.chat !== false;
  const [open, setOpen] = useState(!!initial.open), [name, setName] = useState(initial.name || '');
  const typed = name.trim().replace(/\s+/g, ' '), similar = similarCourses(typed, courses);
  const same = courses.find(course => course.name === typed);
  const close = () => { setOpen(false); setName(''); };
  const create = () => { if (typed) Promise.resolve(onCreate(typed)).then(close, () => {}); };
  const openOf = course => { onOpen?.(course.id); close(); };
  if (!open) return <Button size="sm" variant="secondary" icon="plus" disabled={disabled} className="course-list__new" onClick={() => setOpen(true)}>{ui('新建课程')}</Button>;
  const waiting = !!same || similar.length > 0;
  return <div className="course-list__new-form">
    <div className="course-list__new-row">
      <TextInput className="course-list__new-input" aria-label={ui('课程名称')} value={name} maxLength={200} disabled={disabled} placeholder={ui('课程名称，例如 数据结构')} onChange={event => setName(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent?.isComposing && typed && !waiting) { event.preventDefault(); create(); } else if (event.key === 'Escape') close(); }} />
      {!waiting && <Button variant="primary" disabled={disabled || !typed} onClick={create}>{ui('创建')}</Button>}
      <Button variant="quiet" disabled={disabled} onClick={close}>{ui('取消')}</Button>
    </div>
    {/* 自学目标 (#776 S2b): no material yet is no reason not to have a course — the main chat asks at most five questions, writes a 学法 to confirm, then
        helps with material and the first batch (skills/study-self). The name typed above is the goal it starts from. */}
    <div className="course-list__new-self">
      <HandOff id="self.start" shape="quiet" label="自学目标（求职 / 考证 / 自学技能）" input={{ goal: typed }} lead="手上还没有资料？" disabled={disabled}
        what={canChat
          ? '让主会话最多问五个问题，写出一份学法给你确认；确认之前什么都不生成、也不存'
          : '复制自学目标规划提示词到外部 AI，按你的目标先梳理学法，确认后再手动建课'} />
    </div>
    {same && <InlineMessage tone="info" action={same.id ? { label: uiFormat('打开「{0}」', [same.name]), onClick: () => openOf(same) } : undefined}>{ui('已经有这门课了。')}</InlineMessage>}
    {!same && similar.length > 0 && <InlineMessage tone="warning">
      <p>{uiFormat('和已有的课程「{0}」很像，是同一门吗？', [similar[0].name ?? similar[0]])}</p>
      <span className="course-list__new-actions">
        {similar[0].id && <Button variant="link" size="sm" onClick={() => openOf(similar[0])}>{uiFormat('打开「{0}」', [similar[0].name])}</Button>}
        <Button variant="link" size="sm" onClick={create}>{uiFormat('仍然新建「{0}」', [typed])}</Button>
      </span>
    </InlineMessage>}
  </div>;
}

const entryKey = entry => entry.type === 'group' ? `group:${entry.key}` : entry.course.id || entry.course.name;
const entryText = entry => entry.type === 'group'
  ? [entry.name, ...entry.chapters.map(item => item.course.name), ...entry.chapters.flatMap(item => item.course.aliases || [])].join(' ')
  : [entry.course.name, ...(entry.course.aliases || [])].join(' ');

/**
 * Settings: every course with its panel one click away (WP13), in a bounded,
 * filterable window of compact rows (WP14). "Course / Chapter" names are
 * grouped under the course, collapsed; near-duplicate names get a hint and
 * 合并到这里, which opens the merge confirmation. Props: courses, onOpen(id),
 * onMerge(intoId, fromIds), busy, currentId, recent (name → last used, for the
 * shared ranking: current, recently used, busiest), defaultOpenGroups, defaultQuery.
 */
export function CourseList({ courses = [], onOpen, onMerge, onCreate, currentId, recent, defaultOpenGroups = [], defaultQuery = '' }) {
  const { busy } = useStudy();
  useInjectCss(css, 'study-course-settings');
  const currentName = courses.find(course => course.id === currentId)?.name;
  const entries = useMemo(() => groupCourseNames(rankCourses({ courses, current: currentName, recent })), [courses, currentName, recent]);
  const duplicates = useMemo(() => findDuplicateCourses(courses), [courses]);
  const [open, setOpen] = useState(() => new Set(defaultOpenGroups));
  const [query, setQuery] = useState(defaultQuery);
  const filtering = !!query.trim();
  const dupesOf = course => duplicates.get(course.id || course.name) || [];
  const toggle = name => setOpen(current => { const next = new Set(current); next.has(name) ? next.delete(name) : next.add(name); return next; });
  const activeKey = entries.map(entry => entry.type === 'group'
    ? (entry.chapters.some(item => item.course.id === currentId) || (entry.parent.id && entry.parent.id === currentId)) && entryKey(entry)
    : entry.course.id === currentId && entryKey(entry)).find(Boolean) || undefined;
  const renderEntry = entry => {
    if (entry.type === 'course') return <CourseRow course={entry.course} duplicates={dupesOf(entry.course)} onOpen={onOpen} onMerge={onMerge}
      current={entry.course.id === currentId} all={courses} />;
    const words = query.trim().normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean);
    const hit = item => words.every(word => item.course.name.normalize('NFKC').toLowerCase().includes(word));
    const chapters = filtering && !words.every(word => entry.name.normalize('NFKC').toLowerCase().includes(word)) ? entry.chapters.filter(hit) : entry.chapters;
    const expanded = open.has(entry.name) || (filtering && chapters.length > 0);
    const flagged = new Set(entry.chapters.filter(item => dupesOf(item.course).length).map(item => courseNameKey(item.course))).size;
    const sources = entry.parent.sourcesTotal ?? entry.chapters.reduce((sum, item) => sum + (item.course.sources || 0), entry.parent.sources || 0);
    const meta = [uiFormat('{0} 个章节', [entry.chapters.length]), sources ? uiFormat('含子课程共 {0} 份资料', [sources]) : ''].filter(Boolean).join(' · ');
    return <div className="course-list__group">
      <div className="course-list__group-head">
        <Button variant="surface" className="course-list__toggle" aria-expanded={expanded} onClick={() => toggle(entry.name)}>
          <Icon className="course-list__toggle-icon" name="chevron" size={16} />
          <span className="course-list__text">
            <Tooltip layer content={entry.name}><strong>{entry.name}</strong></Tooltip>
            <small>{meta}{flagged ? <span className="course-list__flag">{' · '}{uiFormat('{0} 处可能重复', [flagged])}</span> : null}</small>
          </span>
        </Button>
        {/* A parent nobody filed a deck under has no record yet: it is active until parked, and parking it creates its record. */}
        <ActiveSwitch course={entry.parent.id ? entry.parent : { ...entry.parent, active: true }} courses={courses} compact disabled={busy} />
        {entry.parent.id && <Button size="sm" variant="secondary" lock={busy} onClick={() => onOpen?.(entry.parent.id)}>{ui('设置')}</Button>}
      </div>
      {expanded && <ul className="course-list__chapters" aria-label={uiFormat('「{0}」的章节', [entry.name])}>
        {chapters.map(item => <li key={item.course.id || item.course.name} className={item.depth > 1 ? 'course-list__chapter--nested' : undefined} style={item.depth > 1 ? { '--depth': item.depth - 1 } : undefined}>
          <CourseRow course={item.course} label={item.chapter} duplicates={dupesOf(item.course)} onOpen={onOpen} onMerge={onMerge}
            current={item.course.id === currentId} all={courses} />
        </li>)}
      </ul>}
    </div>;
  };
  return <SettingsSection className="course-list" title={ui('课程')} lead={ui('每门课可以记下考试形式、日期、分值和考官指引；改名或合并会同步更新所有题组和资料。')}>
    <Hint>{ui('未激活的课程不进入到期复习和推荐；随时可以再激活')}</Hint>
    {onCreate && <NewCourse courses={courses} disabled={busy} onCreate={onCreate} onOpen={onOpen} />}
    {courses.length ? <ScrollWindow className="course-list__window" label={ui('课程列表')} items={entries} itemKey={entryKey} match={entryText}
      renderItem={renderEntry} filterable={entries.length > 6 || filtering} filterPlaceholder={ui('筛选课程…')} query={query} onQueryChange={setQuery}
      activeKey={activeKey} maxHeight={400} listClassName="course-list__items" itemClassName="course-list__entry" />
      : <EmptyState size="sm" icon="folder" title={ui('还没有课程')} description={ui('导入资料或发布题组时填写课程，这里就会出现。')} />}
  </SettingsSection>;
}

function NumberField({ label, value, placeholder, onChange, min = 0, max, step = 1, disabled, suffix }) {
  return <Field label={label} width="full">
    <NumberInput min={min} max={max} step={step} value={value} placeholder={String(placeholder)} disabled={disabled} suffix={suffix}
      onChange={event => onChange(event.target.value)} />
  </Field>;
}

function SectionRow({ section, index, onChange, onRemove, disabled }) {
  const set = key => event => onChange({ ...section, [key]: event.target.value });
  return <li className="course-settings__section-row">
    <div className="course-settings__section-head">
      <strong>{uiFormat('第 {0} 部分', [index + 1])}</strong>
      <IconButton icon="close" size="sm" label={uiFormat('删除第 {0} 部分', [index + 1])} disabled={disabled} onClick={onRemove} />
    </div>
    <div className="course-settings__grid">
      <Field className="course-settings__wide" label={ui('标题')} width="full"><TextInput value={section.title} maxLength={200} disabled={disabled} onChange={set('title')} /></Field>
      <Field label={ui('讲师')} width="full"><TextInput value={section.lecturer} maxLength={200} disabled={disabled} onChange={set('lecturer')} /></Field>
      <Field label={ui('分值')} width="full"><NumberInput min={0} step={1} value={section.marks} disabled={disabled} onChange={set('marks')} /></Field>
      <Field className="course-settings__wide" label={ui('考查知识点')} width="full">
        <TextInput value={section.topics} disabled={disabled} placeholder={ui('用分号分隔')} onChange={set('topics')} /></Field>
    </div>
  </li>;
}

/**
 * Props: data (snapshot: courses, sources, focus), courseId, onClose; act (called with rethrow so errors stay in the panel) and busy come from useStudy().
 */
export default function CourseSettings({ data, courseId, onClose: closePanel, mergeFrom = [], onGenerateTopic }) {
  const { act, busy, openModal } = useStudy();
  const toast = useToast();
  useInjectCss(css, 'study-course-settings');
  useInjectCss(focusIntakeCss, 'study-focus-intake');
  const courses = useMemo(() => data?.courses || [], [data?.courses]);
  const course = courses.find(item => item.id === courseId);
  const [draft, setDraft] = useState(() => draftFromCourse(course));
  const [name, setName] = useState(course?.name || '');
  // 合并到这里 (WP14) opens the panel with the duplicate chosen and the merge confirmation showing.
  const [confirm, setConfirm] = useState(() => mergeFrom.length ? 'merge' : null); // 'rename' | 'merge'
  const [mergeIds, setMergeIds] = useState(() => mergeFrom.filter(id => id !== courseId && courses.some(item => item.id === id)));
  const renameTrigger = useRef(null), mergeTrigger = useRef(null);
  const ruleDraftRef = useRef(null), notationDraftRef = useRef(null);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const [methodEditing, setMethodEditing] = useState(false);
  const [nestedWarn, setNestedWarn] = useState(false);
  const [leavePrompt, setLeavePrompt] = useState(null); // null | { kind: 'focus-intake' } | { kind: 'close', reason: string } | { kind: 'leave', onConfirm: () => void }
  const weakTopics = useWeakTopics(course?.name);
  // Only the exam date is out in the open; the rest is one fold, open from the start when the course already has something in it (or a merge was asked for).
  const [startOpen] = useState(() => mergeFrom.length > 0 || (!!course && hasMoreValues(draftFromCourse(course))));
  if (!course) return null;
  const disabled = busy || working;
  const defaults = examProfile(payloadFromDraft(course, draft).exam);
  const others = courses.filter(item => item.id !== course.id);
  const likely = new Set([...(findDuplicateCourses(courses).get(course.id) || []).map(item => item.id), ...mergeFrom]);
  const mergeCandidates = [...others.filter(item => likely.has(item.id)), ...others.filter(item => !likely.has(item.id))];
  const change = patch => setDraft(current => ({ ...current, ...patch }));
  // Evaluated live at interaction time (not cached at render) so child ref drafts (rules / notation) are always observed (#1367-8).
  const draftDirty = JSON.stringify(payloadFromDraft(course, draft)) !== JSON.stringify(payloadFromDraft(course, draftFromCourse(course)));
  const run = async (action, args, done) => {
    setWorking(true); setError('');
    try { await act(action, args, done, { rethrow: true }); return true; }
    catch (caught) { setError(errorMessage(caught)); return false; }
    finally { setWorking(false); }
  };
  const resolvePendingEditors = () => {
    let nextDraft = draft;
    const ruleResult = ruleDraftRef.current?.resolve(nextDraft.generationRules);
    if (ruleResult?.status === 'invalid') { setError(ruleResult.reason); return null; }
    if (ruleResult?.status === 'merged') {
      nextDraft = { ...nextDraft, generationRules: ruleResult.next };
    }
    const notationResult = notationDraftRef.current?.resolve(nextDraft.notationOverrides || []);
    if (notationResult?.status === 'invalid') { setError(notationResult.reason); return null; }
    if (notationResult?.status === 'merged') {
      nextDraft = { ...nextDraft, notationOverrides: notationResult.next };
    }
    return { nextDraft, mergedRule: ruleResult?.status === 'merged', mergedNotation: notationResult?.status === 'merged' };
  };
  const save = async ({ afterSave } = {}) => {
    const resolved = resolvePendingEditors();
    if (!resolved) return false;
    const { nextDraft, mergedRule, mergedNotation } = resolved;
    return run('course.save', payloadFromDraft(course, nextDraft), result => {
      if (mergedRule) ruleDraftRef.current?.clear();
      if (mergedNotation) notationDraftRef.current?.clear();
      if (nextDraft !== draft) setDraft(nextDraft);
      // 考前对齐 (#882): a changed exam date may have moved this course's questions; the receipt says how many.
      const moved = alignmentReceipt(result?.alignment);
      toast.success([uiFormat('已保存「{0}」的课程信息', [course.name]), moved].filter(Boolean).join(ui('；')));
      if (afterSave) afterSave(result);
      else closePanel?.('saved');
    });
  };
  const courseNames = (courses || []).map(item => item?.name).filter(Boolean);
  const subCourseCount = (courses || []).filter(item => item && item.id !== course.id && courseRelative(item.name, course.name, courseNames) !== null).length;
  const rename = () => run('course.rename', { id: course.id, name: name.trim() }, result => {
    setConfirm(null); setNestedWarn(false); setName(result?.course?.name || name.trim());
    const childCount = result?.subCourses?.length || 0;
    const msg = childCount > 0
      ? uiFormat('已改名为「{0}」，含 {1} 门子课程的题组、资料、全书和练习都已同步', [result?.course?.name || name.trim(), childCount])
      : uiFormat('已改名为「{0}」，题组、资料和练习都已同步', [result?.course?.name || name.trim()]);
    toast.success([msg, alignmentReceipt(result?.alignment)].filter(Boolean).join(ui('；')));
  });
  const merge = () => run('course.merge', { from: mergeIds, into: course.id }, result => {
    if (result?.course) setDraft(current => draftAfterMerge(course, current, result.course));
    setConfirm(null); setMergeIds([]); setNestedWarn(false);
    toast.success([uiFormat('已把 {0} 门课程并入「{1}」', [result?.merged?.length || mergeIds.length, course.name]), alignmentReceipt(result?.alignment)].filter(Boolean).join(ui('；')));
  });
  const renamed = Boolean(name.trim() && name.trim() !== course.name);
  const hasPendingMerge = mergeIds.length > 0;
  const hasPendingNested = methodEditing || renamed || hasPendingMerge;
  const onSaveClick = () => {
    if (hasPendingNested && !nestedWarn) {
      setNestedWarn(true);
      return;
    }
    setNestedWarn(false);
    return save();
  };
  const pendingNestedParts = [
    methodEditing ? ui('学法编辑') : '',
    renamed ? ui('课程改名') : '',
    hasPendingMerge ? ui('待合并课程') : '',
  ].filter(Boolean);
  const nestedWarningText = pendingNestedParts.length > 1
    ? uiFormat('{0}尚未确认提交，「保存课程信息」不会保存这些独立操作。请先分别确认，或再点一次直接保存其余课程信息。', [pendingNestedParts.join(ui('、'))])
    : hasPendingMerge
      ? ui('已勾选待合并课程但尚未点「确认合并」，「保存课程信息」不会执行合并。请先点「合并所选课程」确认，或再点一次直接保存其余课程信息。')
      : methodEditing
        ? ui('学法仍在编辑中，「保存课程信息」不会保存学法改动；请先在上方点「保存学法」或「取消」，或再点一次直接保存其余课程信息。')
        : ui('课程名称尚未点「改名」确认，「保存课程信息」不会改名；请先点「改名」，或再点一次直接保存其余课程信息。');
  const requestClose = (reason) => {
    if (draftDirty || ruleDraftRef.current?.hasDraft || notationDraftRef.current?.hasDraft) { setLeavePrompt({ kind: 'close', reason }); return; }
    closePanel?.(reason);
  };
  const guardLeave = (onConfirm) => {
    if (draftDirty || ruleDraftRef.current?.hasDraft || notationDraftRef.current?.hasDraft) { setLeavePrompt({ kind: 'leave', onConfirm }); return; }
    onConfirm?.();
  };
  const onClose = reason => guardLeave(() => closePanel?.(reason));
  const requestOpenFocusIntake = () => {
    if (draftDirty || ruleDraftRef.current?.hasDraft || notationDraftRef.current?.hasDraft) { setLeavePrompt({ kind: 'focus-intake' }); return; }
    closePanel?.('focus-intake');
    openModal({ type: 'focusIntake', course: course.name });
  };
  const mergeNames = others.filter(item => mergeIds.includes(item.id)).map(item => item.name);
  const formats = Object.keys(FORMAT_LABELS).map(value => ({ value, label: examFormatLabel(value) }));
  // Materials whose name says syllabus, unticked, with their reason (never chosen for the learner: guidance feeds the case questions and the grading).
  const guidance = guidanceSuggestions(data, course.name, draft.guidanceSourceIds);
  return (
    <Dialog size="lg" className="course-settings" bodyClassName="course-settings__body" title={course.name}
      description={[ui('课程设置'), countLine(course)].filter(Boolean).join(' · ')} busy={working} onClose={() => requestClose('dismiss')}
      footer={<>
        {error && <InlineMessage className="course-settings__error">{error}</InlineMessage>}
        {nestedWarn && hasPendingNested && <InlineMessage tone="warning" className="course-settings__error">{nestedWarningText}</InlineMessage>}
        <Button variant="quiet" lock={working} onClick={() => requestClose('cancel')}>{ui('关闭')}</Button>
        <Button variant={confirm ? 'secondary' : 'primary'} icon="check" busy={working && !confirm} disabled={disabled} onClick={onSaveClick}>{ui(nestedWarn && hasPendingNested ? '仍保存课程信息' : '保存课程信息')}</Button>
      </>}>
      {/* The one thing most learners come here for, in the open; saving it is the button below. Everything else is in the fold. */}
      <section className="course-settings__block course-settings__first" aria-label={ui('考试日期')}>
        <Field label={ui('考试日期')} width="full" hint={ui('填了就会在首页倒数；其余都可以不填。')}>
          <TextInput type="date" value={draft.date} disabled={disabled} onChange={event => change({ date: event.target.value })} /></Field>
        {examPointerShown(course.exam) && <ExamAlignmentPointer course={course.name} examDate={course.exam.date} onLeave={(proceed) => guardLeave(() => { closePanel?.('dismiss'); proceed?.(); })} />}
      </section>

      {/* 学法 (#775): every course has one, the default package until it is changed. */}
      <CourseMethodCard key={course.id} course={course} data={data} readout={data?.focus?.courseId === course.id ? data.focus.method : null}
        onClose={onClose} onEditingChange={editing => { setMethodEditing(editing); if (!editing) setNestedWarn(false); }} />

      {/* Only a course the main chat made a custom plan for has the card. */}
      <CustomPlanCard course={course} data={data} onClose={onClose} />

      <Disclosure className="course-settings__more" bodyClassName="course-settings__more-body" summary={ui('更多设置')} defaultOpen={startOpen}
        meta={joinMeta([draft.format !== 'other' ? examFormatLabel(draft.format) : '', String(draft.interviewRole ?? '').trim(), splitTopics(draft.focusTopics).length ? uiFormat('{0} 个重点知识点', [splitTopics(draft.focusTopics).length]) : '',
          draft.guidanceSourceIds.length ? uiFormat('考官指引 {0} 份', [draft.guidanceSourceIds.length]) : '', draft.generationRules.length ? uiFormat('出题守则 {0} 条', [draft.generationRules.length]) : ''])}>
        <section className="course-settings__block" aria-labelledby="course-settings-name">
          <h3 id="course-settings-name">{ui('名称')}</h3>
          <div className="course-settings__rename">
            <Field className="course-settings__wide course-settings__rename-field" label={ui('课程名称')} width="full">
              <TextInput value={name} maxLength={200} disabled={disabled} onChange={event => { setName(event.target.value); setConfirm(null); setNestedWarn(false); }} /></Field>
            <Button ref={renameTrigger} variant="secondary" disabled={disabled || !renamed} onClick={() => setConfirm('rename')}>{ui('改名')}</Button>
          </div>
          <Hint>{ui('改名需点右侧「改名」并确认，立即生效；不会随底部「保存课程信息」提交。')}</Hint>
          {confirm === 'rename' && renamed && <InlineConfirm tone="warning" title={uiFormat('把「{0}」改名为「{1}」？', [course.name, name.trim()])}
            confirmLabel={ui('确认改名')} busy={working || busy} returnFocusRef={renameTrigger} onConfirm={rename} onCancel={() => setConfirm(null)}>
            <p>{subCourseCount > 0
              ? uiFormat('将连同 {0} 门子课程一并改名，所有题组、资料、全书、练习和学习流会一起同步；旧名称保留为别名。', [subCourseCount])
              : ui('所有题组、资料、练习和学习流会一起改名；旧名称保留为别名，旧资料仍能找到这门课。')}</p>
          </InlineConfirm>}
          <p className="course-settings__aliases">
            <span>{ui('别名（旧名称，只读）')}</span>
            {course.aliases?.length ? course.aliases.map(alias => <span key={alias} className="course-settings__alias">{alias}</span>)
              : <small>{ui('还没有别名')}</small>}
          </p>
        </section>

        <section className="course-settings__block" aria-label={ui('有效课程')}>
          <ActiveSwitch course={course} courses={courses} disabled={disabled} />
          <Hint>{ui('切换立即生效，不用点底部保存。')}</Hint>
        </section>

        <section className="course-settings__block" aria-labelledby="course-settings-exam">
          <h3 id="course-settings-exam">{ui('考试信息')}</h3>
          <Hint>{ui('用于模拟考计时、案例题配分与按部分出题；不填则按默认推算。')}</Hint>
          <Field group label={ui('考试形式')} width="full">
            <SegmentedControl size="sm" label={ui('考试形式')} value={draft.format} options={formats} disabled={disabled}
              onChange={format => change({ format })} />
          </Field>
          <div className="course-settings__grid">
            <NumberField label={ui('总分')} value={draft.totalMarks} placeholder={defaults.totalMarks} {...EXAM_SETTING_LIMITS.totalMarks} disabled={disabled} onChange={totalMarks => change({ totalMarks })} />
            <NumberField label={ui('作答时间')} suffix={ui('分钟')} value={draft.writingMinutes} placeholder={defaults.writingMinutes} {...EXAM_SETTING_LIMITS.writingMinutes} disabled={disabled} onChange={writingMinutes => change({ writingMinutes })} />
            <NumberField label={ui('阅读时间')} suffix={ui('分钟')} value={draft.readingMinutes} placeholder={defaults.readingMinutes} {...EXAM_SETTING_LIMITS.readingMinutes} disabled={disabled} onChange={readingMinutes => change({ readingMinutes })} />
            <NumberField label={ui('每分用时')} suffix={ui('分钟')} value={draft.minutesPerMark} placeholder={defaults.minutesPerMark} {...EXAM_SETTING_LIMITS.minutesPerMark} step="any" disabled={disabled} onChange={minutesPerMark => change({ minutesPerMark })} />
          </div>
          <Hint>{ui('留空的项按默认推算：每分 3 分钟，阅读时间约为作答时间的 1/5（5–30 分钟）。')}</Hint>
          <div className="course-settings__subhead"><strong>{ui('考试部分')}</strong>
            <Button size="sm" variant="quiet" icon="plus" disabled={disabled || draft.sections.length >= 20}
              onClick={() => change({ sections: [...draft.sections, { title: '', lecturer: '', marks: '', topics: '' }] })}>{ui('添加考试部分')}</Button></div>
          {draft.sections.length ? <ol className="course-settings__sections">
            {draft.sections.map((section, index) => <SectionRow key={index} index={index} section={section} disabled={disabled}
              onChange={next => change({ sections: draft.sections.map((item, at) => at === index ? next : item) })}
              onRemove={() => change({ sections: draft.sections.filter((_, at) => at !== index) })} />)}
          </ol> : <Hint>{ui('按讲师或题型分几部分时，在这里写下每部分的分值和考查知识点。')}</Hint>}
        </section>

        <section className="course-settings__block" aria-labelledby="course-settings-focus">
          <div className="course-settings__focus-head">
            <h3 id="course-settings-focus">{ui('重点知识点')}</h3>
            <Button size="sm" variant="secondary" icon="upload" lock={disabled}
              onClick={requestOpenFocusIntake}>
              {ui('从图片 / 文字录入重点…')}
            </Button>
          </div>
          <Hint>{ui('复习、出题和案例分析会优先照顾这些知识点：重点题间隔更短，出题时自动提高配额并加深难度。')}</Hint>
          <TopicChips value={draft.focusTopics} disabled={disabled} suggestions={weakTopics} onChange={focusTopics => change({ focusTopics })} />
          {/* Read only, and of the saved topics: a chip not yet saved has nothing to read against. */}
          <FocusProgressList course={course.name} saved={course.focusTopics} lock={disabled}
            onGenerateTopic={onGenerateTopic ? (...args) => guardLeave(() => onGenerateTopic(...args)) : undefined} />
        </section>

        <Disclosure className="course-settings__disclosure" bodyClassName="course-settings__disclosure-body" summary={ui('出题守则')}
          meta={draft.generationRules.length ? uiFormat('{0} 条守则', [draft.generationRules.length]) : ui('未设置')} defaultOpen={draft.generationRules.length > 0}>
          <CourseRulesEditor value={draft.generationRules} disabled={disabled} draftRef={ruleDraftRef} onChange={generationRules => change({ generationRules })} />
          <CoursePaperRules data={data} course={course.name} value={draft.generationRules} disabled={disabled} onChange={generationRules => change({ generationRules })} />
        </Disclosure>

        <Disclosure className="course-settings__disclosure" bodyClassName="course-settings__disclosure-body" summary={ui('符号与术语口径')}
          meta={(draft.notationOverrides || []).length ? uiFormat('{0} 条覆写', [draft.notationOverrides.length]) : ui('未设置')}
          defaultOpen={(draft.notationOverrides || []).length > 0}>
          <CourseNotationEditor value={draft.notationOverrides || []} disabled={disabled} draftRef={notationDraftRef} onChange={notationOverrides => change({ notationOverrides })} />
        </Disclosure>

        <section className="course-settings__block" aria-labelledby="course-settings-interview">
          <h3 id="course-settings-interview">{ui('岗位与面试（可选）')}</h3>
          <Hint>{ui('准备笔试或面试时，可保存目标岗位方向和岗位说明（JD）；口头模拟与选择题笔试会按这门课的范围和重点出题。')}</Hint>
          <Field label={ui('岗位方向')} width="full">
            <TextInput value={draft.interviewRole ?? ''} maxLength={200} placeholder={ui('输入岗位方向')} disabled={disabled}
              onChange={event => change({ interviewRole: event.target.value })} />
          </Field>
          <Field label={ui('岗位说明 / JD')} width="full">
            <TextArea rows={3} value={draft.interviewJd ?? ''} maxLength={20000} placeholder={ui('粘贴岗位要求或 JD 要点（可选）')} disabled={disabled}
              onChange={event => change({ interviewJd: event.target.value })} />
          </Field>
        </section>

        <section className="course-settings__block" aria-labelledby="course-settings-practice">
          <h3 id="course-settings-practice">{ui('练习')}</h3>
          <Checkbox label={ui('闪卡也可以用 AI 批改')} checked={draft.aiGradeFlashcards === true} disabled={disabled} onChange={checked => change({ aiGradeFlashcards: checked })}
            hint={ui('说出或写下答案后，可以让 AI 按参考答案批改并给出订正；默认还是翻面自评。要用 AI 模型。')} />
        </section>

        <CourseOrganizeSection courseName={course.name} disabled={disabled} />

        <Disclosure className="course-settings__disclosure" bodyClassName="course-settings__disclosure-body" summary={ui('考官指引')}
          meta={draft.guidanceSourceIds.length ? uiFormat('已选 {0} 份', [draft.guidanceSourceIds.length]) : guidance.length ? uiFormat('有 {0} 份建议', [guidance.length]) : ui('未选择')}
          defaultOpen={draft.guidanceSourceIds.length > 0}>
          <Hint>{ui('选入考官讲解或考试说明（例如导入的说明会逐字稿），出案例题和批改时会参考。')}</Hint>
          <GuidanceSuggestions items={guidance} disabled={disabled} onAdd={ids => change({ guidanceSourceIds: [...new Set([...draft.guidanceSourceIds, ...ids])] })} />
          <SourcePicker sources={data?.sources || []} selected={draft.guidanceSourceIds} disabled={disabled}
            onChange={guidanceSourceIds => change({ guidanceSourceIds })} />
        </Disclosure>

        {others.length > 0 && <Disclosure className="course-settings__disclosure" bodyClassName="course-settings__disclosure-body" summary={ui('把其他课程合并到这里')}
          meta={mergeIds.length ? uiFormat('已选 {0} 门', [mergeIds.length]) : ''} defaultOpen={mergeFrom.length > 0}>
          <Hint>{ui('合并需点「合并所选课程」并确认，立即生效；不会随底部「保存课程信息」提交。')}</Hint>
          {/* A long course list scrolls in a window; likely duplicates of this course come first (WP14). */}
          <ScrollWindow className="course-settings__merge-window" label={ui('可以合并的课程')} items={mergeCandidates} itemKey={item => item.id}
            match={item => [item.name, ...(item.aliases || [])].join(' ')} filterable={mergeCandidates.length > 6} filterPlaceholder={ui('筛选课程…')}
            maxHeight={260} listClassName="course-settings__merge" renderItem={item => <Checkbox className="course-settings__merge-check" label={item.name} checked={mergeIds.includes(item.id)} disabled={disabled}
              hint={(countLine(item) || likely.has(item.id)) ? [likely.has(item.id) ? ui('名称几乎相同') : '', countLine(item)].filter(Boolean).join(' · ') : undefined}
              onChange={checked => { setConfirm(null); setNestedWarn(false); setMergeIds(current => checked ? [...current, item.id] : current.filter(id => id !== item.id)); }} />} />
          <Button className="course-settings__merge-btn" ref={mergeTrigger} variant="secondary" disabled={disabled || !mergeIds.length} onClick={() => setConfirm('merge')}>{ui('合并所选课程')}</Button>
          {confirm === 'merge' && mergeIds.length > 0 && <InlineConfirm tone="warning" title={uiFormat('把 {0} 门课程并入「{1}」？', [mergeNames.length, course.name])}
            confirmLabel={ui('确认合并')} busy={working || busy} returnFocusRef={mergeTrigger} onConfirm={merge} onCancel={() => setConfirm(null)}>
            <p><strong>{mergeNames.join(' · ')}</strong></p>
            <p>{ui('它们的题组、资料和练习会归入这门课；题目、答题记录、复习进度和前置关系都保留，原名称保留为别名。')}</p>
          </InlineConfirm>}
        </Disclosure>}
      </Disclosure>
      {leavePrompt?.kind === 'focus-intake' && (
        <ConfirmDialog
          tone="warning"
          title={ui('先保存当前课程设置再录入重点？')}
          description={ui('课程设置里还有未保存的改动；保存后再打开重点录入不会丢失刚才的修改。')}
          confirmLabel={ui('保存并录入重点')}
          cancelLabel={ui('继续编辑')}
          onConfirm={async () => {
            const ok = await save({ afterSave: () => { setLeavePrompt(null); closePanel?.('focus-intake'); openModal({ type: 'focusIntake', course: course.name }); } });
            if (!ok) setLeavePrompt(null);
          }}
          onClose={() => setLeavePrompt(null)}
        />
      )}
      {leavePrompt?.kind === 'close' && (
        <ConfirmDialog
          tone="warning"
          title={ui('放弃未保存的改动？')}
          description={ui('离开后会丢失刚才在课程设置里尚未保存的修改。')}
          confirmLabel={ui('放弃改动')}
          cancelLabel={ui('继续编辑')}
          onConfirm={() => { const reason = leavePrompt.reason; setLeavePrompt(null); closePanel?.(reason); }}
          onClose={() => setLeavePrompt(null)}
        />
      )}
      {leavePrompt?.kind === 'leave' && (
        <ConfirmDialog
          tone="warning"
          title={ui('放弃未保存的改动？')}
          description={ui('离开后会丢失刚才在课程设置里尚未保存的修改。')}
          confirmLabel={ui('放弃改动')}
          cancelLabel={ui('继续编辑')}
          onConfirm={() => { const cb = leavePrompt.onConfirm; setLeavePrompt(null); cb?.(); }}
          onClose={() => setLeavePrompt(null)}
        />
      )}
    </Dialog>
  );
}
