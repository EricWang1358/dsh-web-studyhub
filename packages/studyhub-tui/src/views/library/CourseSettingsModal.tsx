import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Text } from 'ink';
import { useScopedInput as useInput } from '../../components/key-dispatcher.js';
import { type KeyHint } from '../../types/contracts.js';
import { t, useTuiStore } from '../../state/store.js';
import { useTheme } from '../../theme/tokens.js';
import { EmptyState, Spinner } from '../../components/Badge.js';
import { ConfirmDialog } from '../../components/ConfirmDialog.js';
import { TabStrip } from '../../components/Layout.js';
import { Modal, modalContentWidth } from '../../components/Modal.js';
import { SelectList, type SelectOption } from '../../components/SelectList.js';
import { listCourses } from '../../shell/data.js';
import { useShellActions } from '../../shell/actions.js';
import { tryAction } from '../../host/sample-actions.js';
import type { CourseMethodResponse, CourseDetailResponse, MergeCandidate, CourseTermItem, CourseTermsResponse, DisplayTermItem, AttachCardHit, ExamAlignmentPreviewResponse, FocusProgressResponse, CourseSettingsModalProps, SettingsTab, SubMode } from './course-settings-model.js';
import { TABS, METHOD_PRESETS } from './course-settings-model.js';
import { CourseAlignPanel } from './CourseAlignPanel.js';
import { CourseInfoPanel, CourseMethodPanel } from './CourseMethodInfoPanels.js';
import { CourseTermsPanel } from './CourseTermsPanel.js';
import { useCourseSettingsActions } from './useCourseSettingsActions.js';

export type {
  CourseMethodStage, CourseMethodData, CourseMethodResponse, CourseDetailResponse, CourseTermItem,
  CourseTermsResponse, ExamAlignmentCourseItem, ExamAlignmentPreviewResponse, FocusTopicProgress,
  FocusProgressResponse, CourseSettingsModalProps,
} from './course-settings-model.js';

export const CourseSettingsModal = memo(function CourseSettingsModal({
  host,
  course: initialCourse,
  isActive,
  width,
  height,
  onClose,
  onUpdated,
}: CourseSettingsModalProps) {
  const theme = useTheme();
  const actions = useShellActions();
  const lang = useTuiStore((s) => s.preferences.language);
  const asciiMode = useTuiStore((s) => Boolean(s.preferences.asciiMode));
  const ell = asciiMode ? '...' : '…';
  const snapshot = useTuiStore((s) => s.snapshot);
  const navigate = useTuiStore((s) => s.navigate);
  const notify = useTuiStore((s) => s.notify);

  const availableCourses = useMemo(() => listCourses(snapshot), [snapshot]);
  const [selectedCourse, setSelectedCourse] = useState<string | null>(
    () => initialCourse || availableCourses[0]?.key || null,
  );
  const [tab, setTab] = useState<SettingsTab>('method');
  const [subMode, setSubMode] = useState<SubMode>(() => (initialCourse ? 'none' : availableCourses.length > 0 ? 'pickCourse' : 'none'));

  const [loading, setLoading] = useState(() => Boolean(initialCourse || availableCourses[0]?.key));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [methodData, setMethodData] = useState<CourseMethodResponse | null>(null);
  const [courseDetail, setCourseDetail] = useState<CourseDetailResponse | null>(null);
  const [termsData, setTermsData] = useState<CourseTermsResponse | null>(null);
  const [unmarkedTerms, setUnmarkedTerms] = useState<CourseTermItem[]>([]);
  const [alignLoading, setAlignLoading] = useState(false);
  const [alignError, setAlignError] = useState('');
  const [alignPreview, setAlignPreview] = useState<ExamAlignmentPreviewResponse | null>(null);
  const [focusProgress, setFocusProgress] = useState<FocusProgressResponse | null>(null);

  const [stageIndex, setStageIndex] = useState(0);
  const [termIndex, setTermIndex] = useState(0);
  const [focusIndex, setFocusIndex] = useState(0);
  const [termFilter, setTermFilter] = useState('');

  const [noteInput, setNoteInput] = useState('');
  const [dateInput, setDateInput] = useState('');
  const [renameInput, setRenameInput] = useState('');
  const [pendingRename, setPendingRename] = useState('');
  const [mergeCandidates, setMergeCandidates] = useState<MergeCandidate[]>([]);
  const [pendingMergeCourse, setPendingMergeCourse] = useState<MergeCandidate | null>(null);

  const [attachTargetTerm, setAttachTargetTerm] = useState<DisplayTermItem | null>(null);
  const [attachQuery, setAttachQuery] = useState('');
  const [attachHits, setAttachHits] = useState<AttachCardHit[]>([]);
  const [attachHitIndex, setAttachHitIndex] = useState(0);
  const [attachSearching, setAttachSearching] = useState(false);
  const [attachSearchFocused, setAttachSearchFocused] = useState(false);

  const mountedRef = useRef(true);
  const busyRef = useRef(false);
  const termOrderRef = useRef<string[]>([]);
  const attachSearchSeqRef = useRef(0);
  const lastAttachQueryRef = useRef('');
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const resolvedCourseId = useMemo(() => {
    if (courseDetail?.id) return courseDetail.id;
    if (methodData?.courseId) return methodData.courseId;
    if (!selectedCourse) return undefined;
    const hit = (snapshot?.courses ?? []).find((c) => c.name === selectedCourse || c.title === selectedCourse);
    return typeof hit?.id === 'string' ? hit.id : undefined;
  }, [courseDetail?.id, methodData?.courseId, selectedCourse, snapshot?.courses]);

  const snapshotCourse = useMemo(
    () => (snapshot?.courses ?? []).find((c) => (resolvedCourseId && c.id === resolvedCourseId) || c.name === selectedCourse || c.title === selectedCourse),
    [snapshot?.courses, resolvedCourseId, selectedCourse],
  );

  const isCourseActive = courseDetail?.active ?? (snapshotCourse?.active !== false);

  // Load course method, course detail, and course terms for the active course (cancel-guarded)
  useEffect(() => {
    setUnmarkedTerms([]);
    termOrderRef.current = [];
    setTermFilter('');
    setAttachTargetTerm(null);
    setAttachQuery('');
    setAttachHits([]);
    setAttachHitIndex(0);
    setAttachSearching(false);
    setAttachSearchFocused(false);
    lastAttachQueryRef.current = '';
    if (!selectedCourse) {
      setMethodData(null);
      setCourseDetail(null);
      setTermsData(null);
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    setError('');
    void (async () => {
      const [mRes, cRes, tRes] = await Promise.all([
        tryAction<CourseMethodResponse>(host, 'course.method.get', { course: selectedCourse }),
        tryAction<CourseDetailResponse>(host, 'course.get', { name: selectedCourse }),
        tryAction<CourseTermsResponse>(host, 'course.terms.get', { course: selectedCourse }),
      ]);
      if (!alive) return;
      if (mRes.ok && mRes.value) setMethodData(mRes.value);
      else setMethodData(null);

      if (cRes.ok && cRes.value) {
        setCourseDetail(cRes.value);
        setRenameInput(cRes.value.name || selectedCourse);
      } else {
        setCourseDetail(null);
        setRenameInput(selectedCourse);
      }

      if (tRes.ok && tRes.value) setTermsData(tRes.value);
      else setTermsData({ course: selectedCourse, items: [] });

      if (!mRes.ok && !cRes.ok && !tRes.ok) {
        setError(mRes.error?.message || cRes.error?.message || t(lang, '加载课程设置失败', 'Failed to load course settings'));
      }
      setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, [host, selectedCourse, lang]);

  const stages = useMemo(() => methodData?.method?.stages ?? [], [methodData?.method?.stages]);
  const displayTerms = useMemo<DisplayTermItem[]>(() => {
    const activeItems = termsData?.items ?? [];
    const byKey = new Map<string, DisplayTermItem>();
    for (const item of activeItems) {
      byKey.set(item.term.toLowerCase(), { ...item, unmarked: false });
    }
    for (const item of unmarkedTerms) {
      const k = item.term.toLowerCase();
      if (!byKey.has(k)) {
        byKey.set(k, { ...item, unmarked: true });
      }
    }
    const order = termOrderRef.current;
    const orderIdx = new Map<string, number>();
    for (let i = 0; i < order.length; i += 1) {
      orderIdx.set(order[i], i);
    }
    for (const k of byKey.keys()) {
      if (!orderIdx.has(k)) {
        orderIdx.set(k, order.length);
        order.push(k);
      }
    }
    return [...byKey.entries()]
      .sort((a, b) => (orderIdx.get(a[0]) ?? 0) - (orderIdx.get(b[0]) ?? 0))
      .map(([, item]) => item);
  }, [termsData?.items, unmarkedTerms]);

  const filteredTerms = useMemo<DisplayTermItem[]>(() => {
    const q = termFilter.trim().toLowerCase();
    if (!q) return displayTerms;
    return displayTerms.filter(
      (item) =>
        item.term.toLowerCase().includes(q) ||
        (item.alt ? item.alt.toLowerCase().includes(q) : false) ||
        (item.fromPrompt ? item.fromPrompt.toLowerCase().includes(q) : false),
    );
  }, [displayTerms, termFilter]);

  useEffect(() => {
    if (stageIndex >= stages.length) setStageIndex(Math.max(0, stages.length - 1));
  }, [stages.length, stageIndex]);

  useEffect(() => {
    if (termIndex >= filteredTerms.length) setTermIndex(Math.max(0, filteredTerms.length - 1));
  }, [filteredTerms.length, termIndex]);

  const selectedTerm = filteredTerms[termIndex] ?? null;

  const focusTopics = useMemo(() => focusProgress?.topics ?? [], [focusProgress?.topics]);
  useEffect(() => {
    if (focusIndex >= focusTopics.length) setFocusIndex(Math.max(0, focusTopics.length - 1));
  }, [focusTopics.length, focusIndex]);

  const loadAlignTab = useCallback(async () => {
    if (!selectedCourse) {
      setAlignPreview(null);
      setFocusProgress(null);
      setAlignLoading(false);
      return;
    }
    setAlignLoading(true);
    setAlignError('');
    const [alignRes, focusRes] = await Promise.all([
      tryAction<ExamAlignmentPreviewResponse>(host, 'course.examAlignment.preview', {}),
      tryAction<FocusProgressResponse>(host, 'course.focusProgress', { course: selectedCourse }),
    ]);
    if (!mountedRef.current) return;
    if (alignRes.ok && alignRes.value) setAlignPreview(alignRes.value);
    else setAlignPreview(null);

    if (focusRes.ok && focusRes.value) setFocusProgress(focusRes.value);
    else setFocusProgress(null);

    if (!alignRes.ok && !focusRes.ok) {
      setAlignError(
        alignRes.error?.message ||
          focusRes.error?.message ||
          t(lang, '加载考前对齐与重点进度失败', 'Failed to load exam alignment & focus progress'),
      );
    }
    setAlignLoading(false);
  }, [host, selectedCourse, lang]);

  useEffect(() => {
    if (tab !== 'align' || !selectedCourse) return;
    let alive = true;
    setAlignLoading(true);
    setAlignError('');
    void (async () => {
      const [alignRes, focusRes] = await Promise.all([
        tryAction<ExamAlignmentPreviewResponse>(host, 'course.examAlignment.preview', {}),
        tryAction<FocusProgressResponse>(host, 'course.focusProgress', { course: selectedCourse }),
      ]);
      if (!alive || !mountedRef.current) return;
      if (alignRes.ok && alignRes.value) setAlignPreview(alignRes.value);
      else setAlignPreview(null);

      if (focusRes.ok && focusRes.value) setFocusProgress(focusRes.value);
      else setFocusProgress(null);

      if (!alignRes.ok && !focusRes.ok) {
        setAlignError(
          alignRes.error?.message ||
            focusRes.error?.message ||
            t(lang, '加载考前对齐与重点进度失败', 'Failed to load exam alignment & focus progress'),
        );
      }
      setAlignLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, [tab, host, selectedCourse, lang]);

  const {
    handleToggleAlignment, handleRestoreAlignment, handlePractiseWeakFocus, saveMethod, handleJumpStage,
    handleRenameConfirmed, handleSaveExamDate, handleToggleActive, handleOpenMergePicker, handleMergeConfirmed,
    handleToggleTerm, handleClearTermsConfirmed, performAttachSearch, openAttachCard, handleAttachCard,
  } = useCourseSettingsActions({
    host, onClose, onUpdated, actions, lang, snapshot, navigate, notify, selectedCourse, setSelectedCourse,
    subMode, setSubMode, busy, setBusy, setError, methodData, setMethodData, courseDetail, setCourseDetail,
    setTermsData, setUnmarkedTerms, alignLoading, alignPreview, focusProgress, setTermFilter, setRenameInput,
    pendingRename, setMergeCandidates, pendingMergeCourse, setPendingMergeCourse, attachTargetTerm,
    setAttachTargetTerm, attachQuery, setAttachQuery, setAttachHits, setAttachHitIndex, setAttachSearching,
    attachSearchFocused, setAttachSearchFocused, mountedRef, busyRef, termOrderRef, attachSearchSeqRef,
    lastAttachQueryRef, resolvedCourseId, isCourseActive, stages, loadAlignTab,
  });

  useInput(
    (input, key) => {
      if (loading || busy || subMode !== 'attachCard') return;
      if (attachSearchFocused) {
        if (key.downArrow && attachHits.length > 0) {
          setAttachSearchFocused(false);
        }
        return;
      }
      if (input === '/' || key.tab) {
        setAttachSearchFocused(true);
      }
    },
    { isActive: isActive && !loading && !busy && subMode === 'attachCard' },
  );

  useInput(
    (input, key) => {
      if (loading || busy || subMode !== 'none') return;
      if (key.tab) {
        setTab((prev) => TABS[(TABS.indexOf(prev) + (key.shift ? TABS.length - 1 : 1)) % TABS.length]);
        return;
      }
      if (input === '1') {
        setTab('method');
        return;
      }
      if (input === '2') {
        setTab('info');
        return;
      }
      if (input === '3') {
        setTab('terms');
        return;
      }
      if (input === '4') {
        setTab('align');
        return;
      }
      if (input === 'c' && availableCourses.length > 0) {
        setSubMode('pickCourse');
        return;
      }
      if (!selectedCourse) return;

      if (tab === 'method') {
        if (input === 'm') {
          setSubMode('presets');
        } else if (input === 'e') {
          setNoteInput(methodData?.method?.name || '');
          setSubMode('editNote');
        } else if (input === 't') {
          setDateInput(methodData?.method?.targetDate || '');
          setSubMode('editTargetDate');
        } else if (input === 'r') {
          void saveMethod(null, t(lang, '已恢复默认「课堂跟学」', 'Reset to default method'));
        }
        return;
      }

      if (tab === 'info') {
        if (input === 'n' || key.return) {
          setRenameInput(courseDetail?.name || selectedCourse);
          setSubMode('rename');
        } else if (input === 'd') {
          setDateInput(courseDetail?.exam?.date || '');
          setSubMode('editExamDate');
        } else if (input === 'm') {
          void handleOpenMergePicker();
        } else if (input === 'a') {
          void handleToggleActive();
        }
        return;
      }

      if (tab === 'terms') {
        if (input === '/' || input === 'f') {
          setSubMode('searchTerms');
        } else if (input === 'x' && termFilter) {
          setTermFilter('');
        } else if (input === ' ') {
          if (selectedTerm) {
            void handleToggleTerm(selectedTerm);
          }
        } else if (input === 'a') {
          openAttachCard(selectedTerm);
        } else if (input === 'C') {
          if ((termsData?.items?.length ?? 0) === 0) {
            notify(t(lang, '当前课程暂无已标记术语', 'No marked terms to clear'), 'info');
          } else {
            setSubMode('confirmClearTerms');
          }
        }
        return;
      }

      if (tab === 'align') {
        if (input === 'a') {
          void handleToggleAlignment();
        } else if (input === 'u' && (alignPreview?.restorable ?? 0) > 0) {
          void handleRestoreAlignment();
        } else if (input === 'p') {
          void handlePractiseWeakFocus();
        }
      }
    },
    { isActive: isActive && !loading && !busy && subMode === 'none' },
  );

  const frameW = Math.max(48, Math.min(98, width - 4));
  const frameH = Math.max(16, Math.min(34, height - 2));
  const innerW = modalContentWidth(frameW);
  const bodyH = Math.max(9, frameH - 5);
  const tabBodyH = Math.max(6, bodyH - 2);

  const courseOptions = useMemo<SelectOption<string>[]>(
    () =>
      availableCourses.map((c) => ({
        value: c.key,
        label: c.label,
        hint: c.deckCount ? t(lang, `${c.deckCount} 个题组`, `${c.deckCount} decks`) : undefined,
        badge: c.dueCount > 0 ? c.dueCount : undefined,
        badgeTone: 'warning' as const,
      })),
    [availableCourses, lang],
  );

  const presetOptions = useMemo<SelectOption<string>[]>(
    () =>
      METHOD_PRESETS.map((p) => ({
        value: p.id,
        label: t(lang, p.labelZh, p.labelEn),
        hint: t(lang, p.hintZh, p.hintEn),
      })),
    [lang],
  );

  const mergeOptions = useMemo<SelectOption<string>[]>(
    () =>
      mergeCandidates.map((c) => {
        const parts: string[] = [];
        if (typeof c.decks === 'number') parts.push(`${c.decks} ${t(lang, '题组', 'decks')}`);
        if (typeof c.sources === 'number') parts.push(`${c.sources} ${t(lang, '资料', 'sources')}`);
        if (c.active === false) parts.push(t(lang, '未激活', 'Inactive'));
        return {
          value: c.id,
          label: c.name,
          hint: parts.length > 0 ? parts.join(' · ') : undefined,
        };
      }),
    [mergeCandidates, lang],
  );

  const hints = useMemo<KeyHint[]>(() => {
    if (subMode === 'pickCourse') {
      return [
        { key: 'Enter', label: t(lang, '选择课程', 'Select') },
        { key: 'Esc', label: t(lang, '返回', 'Back') },
      ];
    }
    if (subMode === 'pickMergeCourse') {
      return [
        { key: 'Enter/1-9', label: t(lang, '选择待合并课程', 'Select') },
        { key: 'Esc', label: t(lang, '取消', 'Cancel') },
      ];
    }
    if (subMode === 'presets') {
      return [
        { key: 'Enter/1-4', label: t(lang, '应用预设', 'Apply') },
        { key: 'Esc', label: t(lang, '取消', 'Cancel') },
      ];
    }
    if (subMode === 'editNote' || subMode === 'editTargetDate' || subMode === 'rename' || subMode === 'editExamDate' || subMode === 'searchTerms') {
      return [
        { key: 'Enter', label: t(lang, '确认', 'Confirm') },
        { key: 'Esc', label: t(lang, '取消', 'Cancel') },
      ];
    }
    if (subMode === 'attachCard') {
      if (attachSearchFocused) {
        return [
          { key: 'Enter', label: t(lang, '搜索', 'Search') },
          { key: asciiMode ? 'Tab' : 'Tab/↓', label: t(lang, '选卡片', 'Select') },
          { key: 'Esc', label: t(lang, '取消', 'Cancel') },
        ];
      }
      return [
        { key: asciiMode ? 'j/k' : 'j/k ↑↓', label: t(lang, '选择', 'Select') },
        { key: 'Enter', label: t(lang, '关联', 'Attach') },
        { key: '/ / Tab', label: t(lang, '搜题', 'Search') },
        { key: 'Esc', label: t(lang, '取消', 'Cancel') },
      ];
    }
    const base: KeyHint[] = [{ key: '1-4/Tab', label: t(lang, '标签', 'Tabs') }];
    if (tab === 'method') {
      base.push({ key: 'm', label: t(lang, '预设模式', 'Presets') });
      base.push({ key: 'e', label: t(lang, '改名称/注', 'Edit Note') });
      base.push({ key: 't', label: t(lang, '目标日', 'Target') });
      if (methodData?.own) base.push({ key: 'r', label: t(lang, '默认', 'Reset') });
    } else if (tab === 'info') {
      base.push({ key: 'n', label: t(lang, '重命名', 'Rename') });
      base.push({ key: 'd', label: t(lang, '考试日', 'Exam Date') });
      base.push({ key: 'm', label: t(lang, '合并课程', 'Merge') });
      base.push({ key: 'a', label: isCourseActive ? t(lang, '停用', 'Deactivate') : t(lang, '激活', 'Activate') });
    } else if (tab === 'terms') {
      if (filteredTerms.length > 0) base.push({ key: 'Space', label: t(lang, '标记/移出', 'Toggle Mark') });
      if (selectedTerm && !selectedTerm.unmarked) base.push({ key: 'a', label: t(lang, '关联卡', 'Attach Card') });
      base.push({ key: '/', label: t(lang, '筛选', 'Filter') });
      if (termFilter) base.push({ key: 'x', label: t(lang, '清筛选', 'Clear') });
      if ((termsData?.items?.length ?? 0) > 0) base.push({ key: 'C', label: t(lang, '清空', 'Clear All') });
    } else {
      base.push({ key: 'a', label: alignPreview?.enabled ? t(lang, '关对齐', 'Disable') : t(lang, '开对齐', 'Align') });
      if ((alignPreview?.restorable ?? 0) > 0) base.push({ key: 'u', label: t(lang, '恢复原日', 'Restore') });
      if ((focusProgress?.weakScope?.length ?? 0) > 0) base.push({ key: 'p', label: t(lang, '练薄弱', 'Practise') });
    }
    if (availableCourses.length > 1) base.push({ key: 'c', label: t(lang, '换课', 'Course') });
    base.push({ key: 'Esc', label: t(lang, '关闭', 'Close') });
    return base;
  }, [subMode, attachSearchFocused, asciiMode, tab, lang, methodData?.own, isCourseActive, filteredTerms.length, selectedTerm, termFilter, termsData?.items?.length, alignPreview?.enabled, alignPreview?.restorable, focusProgress?.weakScope?.length, availableCourses.length]);

  const termCounts = useMemo(() => {
    const items = termsData?.items ?? [];
    let known = 0;
    let learned = 0;
    let unknown = 0;
    for (const item of items) {
      if (item.state === 'known') known += 1;
      else if (item.state === 'learned') learned += 1;
      else unknown += 1;
    }
    return { total: items.length, known, learned, unknown };
  }, [termsData?.items]);

  return (
    <>
      <Modal
        title={t(lang, '课程设置与学法', 'Course Settings')}
        icon={asciiMode ? '*' : '⚙'}
        tone="accent"
        subtitle={selectedCourse ?? t(lang, '未选课程', 'No course')}
        width={frameW}
        height={frameH}
        onClose={
          subMode === 'none'
            ? onClose
            : () => {
                setPendingMergeCourse(null);
                setAttachSearchFocused(false);
                setAttachTargetTerm(null);
                setSubMode('none');
              }
        }
        isActive={isActive && subMode !== 'confirmRename' && subMode !== 'confirmMerge' && subMode !== 'confirmClearTerms'}
        hints={hints}
      >
        {/* Tab Bar */}
        <TabStrip
          tabs={[
            { id: 'method' as SettingsTab, label: `1:${t(lang, '学习方式', 'Method')}` },
            { id: 'info' as SettingsTab, label: `2:${t(lang, '重命名与目标', 'Info & Rename')}` },
            { id: 'terms' as SettingsTab, label: `3:${t(lang, '课程术语', 'Terms')}` },
            { id: 'align' as SettingsTab, label: `4:${t(lang, '考前对齐', 'Exam Align')}` },
          ]}
          activeId={tab}
          onSelect={(next) => {
            setSubMode('none');
            setTab(next);
          }}
          isActive={isActive && subMode === 'none' && !busy}
          width={innerW}
          ascii={asciiMode}
          surface="modal"
          divider
          right={busy ? <Spinner label={t(lang, `保存中${ell}`, `Saving${ell}`)} active={isActive} /> : undefined}
        />

        {/* Course Selector Overlay inside Modal */}
        {subMode === 'pickCourse' ? (
          <Box flexDirection="column" height={tabBodyH} overflow="hidden">
            <Text color={theme.accent} bold>
              {t(lang, '选择要配置的课程:', 'Select a course to configure:')}
            </Text>
            <Box marginTop={1}>
              <SelectList
                options={courseOptions}
                width={innerW}
                maxHeight={Math.max(3, tabBodyH - 2)}
                currentValue={selectedCourse ?? undefined}
                isActive={isActive && subMode === 'pickCourse'}
                onSelect={(opt) => {
                  setSelectedCourse(opt.value);
                  setSubMode('none');
                }}
              />
            </Box>
          </Box>
        ) : !selectedCourse ? (
          <EmptyState
            title={t(lang, '当前暂无课程', 'No courses yet')}
            hint={t(lang, '先载入示例课程或导入资料并指定课程', 'Load the sample course or import material with a course')}
            width={innerW}
            height={tabBodyH}
          />
        ) : loading ? (
          <Box height={tabBodyH} alignItems="center" justifyContent="center">
            <Spinner label={t(lang, `正在读取课程配置${ell}`, `Loading course settings${ell}`)} active={isActive} />
          </Box>
        ) : error && !methodData && !courseDetail ? (
          <Box height={tabBodyH} flexDirection="column" paddingY={1}>
            <Text color={theme.error} bold>{error}</Text>
          </Box>
        ) : tab === 'method' ? (
          <CourseMethodPanel
            isActive={isActive} theme={theme} lang={lang} asciiMode={asciiMode} notify={notify} subMode={subMode}
            setSubMode={setSubMode} busy={busy} methodData={methodData} courseDetail={courseDetail}
            stageIndex={stageIndex} setStageIndex={setStageIndex} noteInput={noteInput}
            setNoteInput={setNoteInput} dateInput={dateInput} setDateInput={setDateInput} stages={stages}
            saveMethod={saveMethod} handleJumpStage={handleJumpStage} innerW={innerW} tabBodyH={tabBodyH}
            presetOptions={presetOptions}
          />
        ) : tab === 'info' ? (
          <CourseInfoPanel
            isActive={isActive} theme={theme} lang={lang} asciiMode={asciiMode} ell={ell} notify={notify}
            selectedCourse={selectedCourse} subMode={subMode} setSubMode={setSubMode} busy={busy}
            methodData={methodData} courseDetail={courseDetail} dateInput={dateInput} setDateInput={setDateInput}
            renameInput={renameInput} setRenameInput={setRenameInput} setPendingRename={setPendingRename}
            mergeCandidates={mergeCandidates} setPendingMergeCourse={setPendingMergeCourse}
            resolvedCourseId={resolvedCourseId} isCourseActive={isCourseActive}
            handleSaveExamDate={handleSaveExamDate} innerW={innerW} tabBodyH={tabBodyH}
            mergeOptions={mergeOptions}
          />
        ) : tab === 'terms' ? (
          <CourseTermsPanel
            isActive={isActive} theme={theme} lang={lang} asciiMode={asciiMode} ell={ell} subMode={subMode}
            setSubMode={setSubMode} busy={busy} termCounts={termCounts} termIndex={termIndex}
            setTermIndex={setTermIndex} termFilter={termFilter} setTermFilter={setTermFilter}
            attachTargetTerm={attachTargetTerm} setAttachTargetTerm={setAttachTargetTerm}
            attachQuery={attachQuery} setAttachQuery={setAttachQuery} attachHits={attachHits}
            attachHitIndex={attachHitIndex} setAttachHitIndex={setAttachHitIndex}
            attachSearching={attachSearching} attachSearchFocused={attachSearchFocused}
            setAttachSearchFocused={setAttachSearchFocused} lastAttachQueryRef={lastAttachQueryRef}
            filteredTerms={filteredTerms} selectedTerm={selectedTerm} performAttachSearch={performAttachSearch}
            handleAttachCard={handleAttachCard} innerW={innerW} tabBodyH={tabBodyH}
          />
        ) : (
          <CourseAlignPanel
            isActive={isActive} theme={theme} lang={lang} asciiMode={asciiMode} ell={ell}
            selectedCourse={selectedCourse} subMode={subMode} busy={busy} alignLoading={alignLoading}
            alignError={alignError} alignPreview={alignPreview} focusProgress={focusProgress}
            focusIndex={focusIndex} setFocusIndex={setFocusIndex} focusTopics={focusTopics} innerW={innerW}
            tabBodyH={tabBodyH}
          />
        )}
      </Modal>

      {subMode === 'confirmRename' && pendingRename ? (
        <ConfirmDialog
          title={t(lang, '确认重命名课程', 'Confirm Course Rename')}
          message={t(
            lang,
            `把「${selectedCourse}」改名为「${pendingRename}」？所有题组、资料和练习都会同步更新，旧名称会保留为别名。`,
            `Rename "${selectedCourse}" to "${pendingRename}"? All decks, sources, and runs will update, keeping the old name as an alias.`,
          )}
          confirmLabel={t(lang, '确认改名', 'Rename')}
          cancelLabel={t(lang, '取消', 'Cancel')}
          isActive={isActive && subMode === 'confirmRename'}
          onConfirm={() => {
            void handleRenameConfirmed();
          }}
          onCancel={() => setSubMode('none')}
        />
      ) : null}

      {subMode === 'confirmMerge' && pendingMergeCourse ? (
        <ConfirmDialog
          title={t(lang, '确认合并课程', 'Confirm Course Merge')}
          message={t(
            lang,
            `将「${pendingMergeCourse.name}」合并到「${selectedCourse}」？其题组、资料、笔记、重点知识点和备考计划都会归入「${selectedCourse}」，原课程名称会保留为别名。`,
            `Merge "${pendingMergeCourse.name}" into "${selectedCourse}"? Decks, sources, notes, focus topics, and plans from "${pendingMergeCourse.name}" will merge into "${selectedCourse}", preserving the old name as an alias.`,
          )}
          confirmLabel={t(lang, '确认合并', 'Merge')}
          cancelLabel={t(lang, '取消', 'Cancel')}
          isActive={isActive && subMode === 'confirmMerge' && !busy}
          onConfirm={() => {
            void handleMergeConfirmed();
          }}
          onCancel={() => {
            setPendingMergeCourse(null);
            setSubMode('none');
          }}
        />
      ) : null}

      {subMode === 'confirmClearTerms' && selectedCourse ? (
        <ConfirmDialog
          title={t(lang, '确认清空课程术语', 'Confirm Clear Terms')}
          message={t(
            lang,
            `确定清空「${selectedCourse}」的所有已标记术语（共 ${termCounts.total} 个）？题组里已生成的检查题和作答记录会保留。`,
            `Clear all ${termCounts.total} marked terms for "${selectedCourse}"? Generated check cards and review history will be preserved.`,
          )}
          confirmLabel={t(lang, '确认清空', 'Clear All')}
          cancelLabel={t(lang, '取消', 'Cancel')}
          danger
          isActive={isActive && subMode === 'confirmClearTerms' && !busy}
          onConfirm={() => {
            void handleClearTermsConfirmed();
          }}
          onCancel={() => setSubMode('none')}
        />
      ) : null}
    </>
  );
});
