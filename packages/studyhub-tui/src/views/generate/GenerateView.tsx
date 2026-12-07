import React, { Suspense, lazy, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Text } from 'ink';
import { useStableWindowSize } from '../../components/resize.js';
import { KeyScope, useKeyScope } from '../../input/hooks.js';
import type { KeyHint, ViewProps } from '../../types/contracts.js';
import { t, useTuiStore } from '../../state/store.js';
import { useTheme } from '../../theme/tokens.js';
import { Badge, EmptyState, Spinner } from '../../components/Badge.js';
import { ConfirmDialog } from '../../components/ConfirmDialog.js';
import { Modal, modalContentWidth } from '../../components/Modal.js';
import { Panel } from '../../components/Panel.js';
import { SplitPane } from '../../components/SplitPane.js';
import { TextInput } from '../../components/TextInput.js';
import { VirtualList } from '../../components/VirtualList.js';
import { useInputCapture } from '../../components/focus.js';
import { LAYOUT_BP, computeFilterBarLayout } from '../../components/layout-tokens.js';
import { useFooterHints } from '../../components/hooks.js';
import { currentCourse, listCourses, modelInfo } from '../../shell/data.js';
import { useShellActions } from '../../shell/actions.js';
import { displayWidth, truncateDisplay } from '../../render/cjk.js';
import { errorMessage, tryAction } from '../../host/sample-actions.js';
import { groupSourcesFromSnapshot, formatLabel } from '../sources/source-helpers.js';
import type { PathApplyPayload } from './GeneratePathModal.js';
import { GenerateSuggestModal } from './GenerateSuggestModal.js';
import {
  type GenerateSuggestResult,
  QUESTION_KINDS,
  TARGET_COUNTS,
  dedupeSourceIds,
  filterMaterialGroups,
  formatWeakTopicNames,
  mergeFocusText,
  resolveEffectiveSourceIds,
  resolveTargetCountSelection,
} from './generate-helpers.js';

export {
  formatWeakTopicNames,
  filterMaterialGroups,
  resolveEffectiveSourceIds,
  resolveTargetCountSelection,
} from './generate-helpers.js';

const DraftEditor = lazy(() => import('./DraftEditor.js').then((m) => ({ default: m.DraftEditor })));
const IngestModal = lazy(() => import('./IngestModal.js').then((m) => ({ default: m.IngestModal })));
const GeneratePathModal = lazy(() => import('./GeneratePathModal.js').then((m) => ({ default: m.GeneratePathModal })));

type SubTab = 'new' | 'drafts';
type GenOverlay = 'none' | 'scope' | 'focus' | 'ingest' | 'path' | 'suggest-confirm' | 'suggest-loading' | 'suggest-result';

const GENERATE_CLAIMED_KEYS = ['c', 'k', 'n', 'p', 'f', 'S', 'W', 'P', 'a', 'g', 'i', '/'] as const;

export const GenerateView: React.FC<ViewProps> = memo(function GenerateView({
  host,
  width,
  height,
  isActive,
}) {
  const theme = useTheme();
  const lang = useTuiStore((s) => s.preferences.language);
  const asciiMode = useTuiStore((s) => Boolean(s.preferences.asciiMode));
  const ell = asciiMode ? '...' : '…';
  const snapshot = useTuiStore((s) => s.snapshot);
  const binding = useTuiStore((s) => s.binding);
  const desktopConfig = useTuiStore((s) => s.desktopConfig);
  const navContext = useTuiStore((s) => s.navContext);
  const navigate = useTuiStore((s) => s.navigate);
  const notify = useTuiStore((s) => s.notify);
  const inputCaptured = useTuiStore((s) => s.inputCaptured);
  const shellOverlay = useTuiStore(
    (s) => s.commandPaletteOpen || s.helpOpen || s.coursePickerOpen || s.inboxOpen || s.notificationHistoryOpen || s.voicePackOpen,
  );
  const { columns } = useStableWindowSize();
  const { refresh } = useShellActions();

  const [tab, setTab] = useState<SubTab>(navContext.draftId ? 'drafts' : 'new');

  useEffect(() => {
    if (navContext.draftId) setTab('drafts');
  }, [navContext.draftId]);

  const model = useMemo(
    () => modelInfo(desktopConfig, binding, snapshot, asciiMode),
    [desktopConfig, binding, snapshot, asciiMode],
  );

  const courses = useMemo(() => listCourses(snapshot), [snapshot]);
  const allDocs = useMemo(() => groupSourcesFromSnapshot(snapshot, lang), [snapshot, lang]);

  const [courseName, setCourseName] = useState<string>(
    navContext.course || currentCourse(snapshot) || '',
  );
  const [selectedSourceIds, setSelectedSourceIds] = useState<Set<string>>(
    () => new Set(navContext.sourceIds ?? []),
  );
  const [stepSourceIds, setStepSourceIds] = useState<string[] | null>(null);
  const [pageScope, setPageScope] = useState('all');
  const [kindIndex, setKindIndex] = useState(0);
  const [countIndex, setCountIndex] = useState(1); // default 10
  const [customCount, setCustomCount] = useState<number | null>(null);
  const [focusText, setFocusText] = useState('');
  const [sourceCursor, setSourceCursor] = useState(0);
  const [filterQuery, setFilterQuery] = useState('');
  const [filterEditing, setFilterEditing] = useState(false);
  const [overlay, setOverlay] = useState<GenOverlay>('none');
  const [submitting, setSubmitting] = useState(false);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [suggestResult, setSuggestResult] = useState<GenerateSuggestResult | null>(null);
  const [weakTopics, setWeakTopics] = useState<string[]>([]);
  const weakSeqRef = useRef(0);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!isActive || tab !== 'new') return;
    const seq = ++weakSeqRef.current;
    void (async () => {
      const res = await tryAction<{ topics?: unknown }>(
        host,
        'generate.weakTopics',
        courseName ? { course: courseName } : {},
      );
      if (!mountedRef.current || seq !== weakSeqRef.current) return;
      if (res.ok && res.value) {
        setWeakTopics(formatWeakTopicNames(res.value));
      } else {
        setWeakTopics([]);
      }
    })();
  }, [host, isActive, tab, courseName, snapshot]);

  // Sync incoming navContext.sourceIds / navContext.course
  useEffect(() => {
    if (navContext.sourceIds && navContext.sourceIds.length > 0) {
      setSelectedSourceIds(new Set(navContext.sourceIds));
      setStepSourceIds(null);
      setTab('new');
    }
    if (navContext.course !== undefined && navContext.course !== null) {
      setCourseName(navContext.course);
      setStepSourceIds(null);
      setCustomCount(null);
    }
  }, [navContext.sourceIds, navContext.course]);

  // Clear path-step overrides when activeCourse changes globally
  const snapshotCourse = currentCourse(snapshot) || '';
  const prevSnapshotCourseRef = useRef<string | null>(snapshot ? snapshotCourse : null);
  useEffect(() => {
    if (!snapshot) return;
    if (prevSnapshotCourseRef.current === null) {
      prevSnapshotCourseRef.current = snapshotCourse;
      return;
    }
    if (prevSnapshotCourseRef.current !== snapshotCourse) {
      prevSnapshotCourseRef.current = snapshotCourse;
      setCourseName(snapshotCourse);
      setStepSourceIds(null);
      setCustomCount(null);
    }
  }, [snapshot, snapshotCourse]);

  const baseDocs = useMemo(() => {
    if (!courseName) return allDocs;
    const filtered = allDocs.filter((d) => d.courses.includes(courseName));
    return filtered.length > 0 ? filtered : allDocs;
  }, [allDocs, courseName]);

  const normalizedFilter = filterQuery.trim().toLowerCase();
  const filteredDocs = useMemo(
    () => (normalizedFilter ? filterMaterialGroups(baseDocs, normalizedFilter) : baseDocs),
    [baseDocs, normalizedFilter],
  );

  useEffect(() => {
    setSourceCursor((cur) => {
      if (filteredDocs.length === 0) return 0;
      return Math.min(cur, filteredDocs.length - 1);
    });
  }, [filteredDocs.length]);

  // Resolve final sourceIds with step-level isolation or page scope applied
  const effectiveSourceIds = useMemo(
    () => resolveEffectiveSourceIds(allDocs, selectedSourceIds, pageScope, stepSourceIds),
    [allDocs, pageScope, selectedSourceIds, stepSourceIds],
  );

  const selectedKind = QUESTION_KINDS[kindIndex] ?? QUESTION_KINDS[0];
  const targetCount = customCount ?? TARGET_COUNTS[countIndex] ?? 10;

  // Live cost/token estimate (debounced)
  const [estimate, setEstimate] = useState<{
    loading: boolean;
    tokensLow?: number;
    tokensHigh?: number;
    calls?: number;
    note?: string;
  }>({ loading: false });

  useEffect(() => {
    if (!isActive || tab !== 'new' || effectiveSourceIds.length === 0) {
      setEstimate({ loading: false });
      return;
    }
    let cancelled = false;
    setEstimate((prev) => ({ ...prev, loading: true }));
    const timer = setTimeout(() => {
      void (async () => {
        const req = {
          sourceIds: effectiveSourceIds,
          count: targetCount,
          kind: selectedKind.id,
          ...(courseName ? { course: courseName } : {}),
          ...(focusText.trim() ? { focus: focusText.trim() } : {}),
        };
        let res = await tryAction<Record<string, unknown>>(host, 'generate.preview', req);
        if (!res.ok) {
          res = await tryAction<Record<string, unknown>>(host, 'usage.estimate', {
            feature: 'generate',
            ...req,
          });
        }
        if (cancelled) return;
        if (res.ok && res.value) {
          const val = res.value;
          const totalTokens = (val.totalTokens || (val.estimate as Record<string, unknown>)?.totalTokens) as
            | { low?: number; high?: number }
            | undefined;
          const callsObj = (val.calls || (val.estimate as Record<string, unknown>)?.calls) as
            | { low?: number; high?: number }
            | number
            | undefined;
          const callsCount =
            typeof callsObj === 'number'
              ? callsObj
              : typeof callsObj === 'object' && callsObj
                ? callsObj.high ?? callsObj.low
                : undefined;
          setEstimate({
            loading: false,
            tokensLow: totalTokens?.low,
            tokensHigh: totalTokens?.high,
            calls: callsCount,
          });
        } else {
          setEstimate({ loading: false, note: res.error?.message });
        }
      })();
    }, 280);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [host, isActive, tab, effectiveSourceIds, targetCount, selectedKind.id, courseName, focusText]);

  const handleSubmitGeneration = useCallback(async () => {
    if (submitting) return;
    if (!model.ready) {
      notify(t(lang, '模型未就绪，请先按 [S] 配置模型', 'Model not ready — press [S] to open Settings'), 'warning');
      return;
    }
    if (effectiveSourceIds.length === 0) {
      notify(t(lang, '请至少选择一份资料 (空格键勾选)', 'Select at least one material (Space)'), 'warning');
      return;
    }
    setSubmitting(true);
    const res = await tryAction<{ jobId?: string; id?: string }>(host, 'generate', {
      sourceIds: effectiveSourceIds,
      count: targetCount,
      kind: selectedKind.id,
      ...(courseName ? { course: courseName } : {}),
      ...(focusText.trim() ? { focus: focusText.trim() } : {}),
    });
    setSubmitting(false);
    if (!res.ok) {
      notify(res.error?.message || t(lang, '提交出题任务失败', 'Failed to start generation'), 'error');
      return;
    }
    await refresh();
    const jobId = res.value?.jobId || res.value?.id;
    notify(t(lang, `后台出题任务已启动，正在跳转任务监控${ell}`, `Generation job started — opening Tasks${ell}`), 'success');
    navigate('tasks', jobId ? { jobId } : {});
  }, [
    submitting,
    model.ready,
    effectiveSourceIds,
    host,
    targetCount,
    selectedKind.id,
    courseName,
    focusText,
    refresh,
    notify,
    lang,
    ell,
    navigate,
  ]);

  const handleRunSuggest = useCallback(async () => {
    if (busyRef.current || suggestLoading) return;
    if (effectiveSourceIds.length === 0) {
      setOverlay('none');
      notify(
        t(
          lang,
          '请至少选择一份资料后再使用「帮我想想」（按空格键勾选）',
          'Select at least 1 material first before using AI Suggest (Space)',
        ),
        'warning',
      );
      return;
    }
    busyRef.current = true;
    setSuggestLoading(true);
    setOverlay('suggest-loading');
    try {
      let goal: string | undefined;
      const profileRes = await tryAction<{ goal?: unknown }>(host, 'coach.profile', {});
      if (profileRes.ok && typeof profileRes.value?.goal === 'string' && profileRes.value.goal.trim()) {
        goal = profileRes.value.goal.trim();
      }
      const res = await tryAction<GenerateSuggestResult>(host, 'generate.suggest', {
        sourceIds: effectiveSourceIds,
        ...(courseName ? { course: courseName } : {}),
        ...(goal ? { goal } : {}),
      });
      if (!mountedRef.current) return;
      if (!res.ok || !res.value) {
        setOverlay('none');
        notify(
          res.error?.message || t(lang, '获取 AI 出题建议失败', 'Failed to get AI generation suggestion'),
          'error',
        );
        return;
      }
      setSuggestResult(res.value);
      setOverlay('suggest-result');
    } catch (error) {
      if (mountedRef.current) {
        setOverlay('none');
        notify(errorMessage(error, lang), 'error');
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setSuggestLoading(false);
    }
  }, [courseName, effectiveSourceIds, host, lang, notify, suggestLoading]);

  const handleApplySuggest = useCallback(() => {
    if (!suggestResult) {
      setOverlay('none');
      return;
    }
    const items = Array.isArray(suggestResult.focus) ? suggestResult.focus.filter((x) => typeof x === 'string' && x.trim()) : [];
    const kindIdx = suggestResult.kind ? QUESTION_KINDS.findIndex((k) => k.id === suggestResult.kind) : -1;
    if (items.length === 0 && kindIdx < 0) {
      notify(t(lang, '当前暂无可应用的建议重点', 'No suggested focus to apply yet'), 'warning');
      return;
    }
    if (items.length > 0) {
      setFocusText((prev) => mergeFocusText(prev, items, lang));
    }
    if (kindIdx >= 0) {
      setKindIndex(kindIdx);
    }
    setOverlay('none');
    notify(t(lang, '已将建议重点应用到出题设置', 'Applied suggested focus to generation settings'), 'success');
  }, [lang, notify, suggestResult]);

  const handleFillWeakTopics = useCallback(() => {
    if (weakTopics.length === 0) {
      notify(
        t(lang, '当前课程暂无薄弱知识点记录', 'No weak topics recorded for this course yet'),
        'info',
      );
      return;
    }
    const candidates = weakTopics.slice(0, 5);
    const existing = new Set(
      focusText
        .split(/[；;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    );
    const added = candidates.filter((topic) => !existing.has(topic)).length;
    if (added === 0) {
      notify(
        t(lang, '当前薄弱知识点已全部在出题重点中', 'All weak topics are already in focus'),
        'info',
      );
      return;
    }
    setFocusText((prev) => mergeFocusText(prev, candidates, lang));
    notify(
      t(
        lang,
        `已填入 ${added} 个薄弱知识点到出题重点`,
        `Added ${added} weak topic(s) to focus`,
      ),
      'success',
    );
  }, [weakTopics, focusText, lang, notify]);

  const filterInputActive =
    isActive && tab === 'new' && overlay === 'none' && !shellOverlay && !suggestLoading && filterEditing;

  useInputCapture(isActive && tab === 'new' && (overlay === 'scope' || overlay === 'focus'));
  useInputCapture(isActive && tab === 'new' && overlay === 'none' && filterEditing);

  const handleApplyPathStep = useCallback(
    ({ pageScope: nextScope, targetCount: nextCount, sourceIds: nextStepSourceIds, focusNote }: PathApplyPayload) => {
      setPageScope(nextScope);
      const cleanStepIds = dedupeSourceIds(nextStepSourceIds);
      setStepSourceIds(cleanStepIds.length > 0 ? cleanStepIds : null);
      if (cleanStepIds.length > 0) {
        setSelectedSourceIds((prev) => {
          if (cleanStepIds.every((id) => prev.has(id))) return prev;
          const next = new Set(prev);
          for (const id of cleanStepIds) next.add(id);
          return next;
        });
      }
      const resolvedCount = resolveTargetCountSelection(nextCount);
      if (resolvedCount) {
        setCountIndex(resolvedCount.countIndex);
        setCustomCount(resolvedCount.customCount);
      }
      if (focusNote && focusNote.trim()) {
        setFocusText((prev) => mergeFocusText(prev, [focusNote.trim()], lang));
      }
      setOverlay('none');
      const appliedCount = resolvedCount ? resolvedCount.effectiveCount : targetCount;
      notify(
        t(
          lang,
          `已应用分步范围 p.${nextScope}（${appliedCount} 题）`,
          `Applied path step p.${nextScope} (${appliedCount} questions)`,
        ),
        'success',
      );
    },
    [lang, notify, targetCount],
  );

  const wizardHints: KeyHint[] = useMemo(
    () => [
      { key: 'Tab', label: t(lang, '切到草稿箱', 'Drafts') },
      { key: 'Space', label: t(lang, '勾选资料', 'Toggle Src') },
      { key: 'i', label: t(lang, '录题', 'Capture') },
      { key: 'c', label: t(lang, '换课程', 'Course') },
      { key: 'k', label: t(lang, '题型', 'Kind') },
      { key: 'n', label: t(lang, '题数', 'Count') },
      { key: 'p', label: t(lang, '页码范围', 'Pages') },
      { key: 'f', label: t(lang, '出题要求', 'Focus') },
      { key: 'W', label: t(lang, '填薄弱点', 'Weak Topics') },
      { key: 'S', label: model.ready ? t(lang, '帮我想想', 'AI Suggest') : t(lang, '设置模型', 'Settings') },
      { key: 'P', label: t(lang, '分步路径', 'Path') },
      { key: 'Ctrl+S', label: t(lang, '开始出题', 'Generate') },
      { key: '/', label: t(lang, '筛选资料', 'Filter') },
    ],
    [lang, model.ready],
  );
  const pageActive = useKeyScope({
    id: 'GenerateView:main',
    active: isActive && !shellOverlay && !inputCaptured && !suggestLoading,
    keys: tab === 'new' ? GENERATE_CLAIMED_KEYS : undefined,
    onKey: (input, key) => {
      if (busyRef.current) return false;
      if (key.tab) {
        setTab((cur) => (cur === 'new' ? 'drafts' : 'new'));
        return true;
      }
      if (tab !== 'new') return false;

      if (key.escape && filterQuery) {
        setFilterQuery('');
        setSourceCursor(0);
        return true;
      }

      if (input === '/' && !key.ctrl && !key.meta) {
        setFilterEditing(true);
        return true;
      }

      if (input === 'i' && !key.ctrl && !key.meta) {
        setOverlay('ingest');
        return true;
      }

      if (key.ctrl && input === 's') {
        void handleSubmitGeneration();
        return true;
      }
      if (input === 'W' && !key.ctrl && !key.meta) {
        handleFillWeakTopics();
        return true;
      }
      if (input === 'P' && !key.ctrl && !key.meta) {
        if (selectedSourceIds.size === 0) {
          notify(
            t(
              lang,
              '请至少选择一份资料后再规划分步出题路径（按空格键勾选）',
              'Select at least 1 material first to plan generation path (Space)',
            ),
            'warning',
          );
          return true;
        }
        setOverlay('path');
        return true;
      }
      if (input === 'S' && !key.ctrl && !key.meta) {
        if (!model.ready) {
          navigate('settings', { mode: 'model' });
          return true;
        }
        if (busyRef.current || suggestLoading) return true;
        if (effectiveSourceIds.length === 0) {
          notify(
            t(
              lang,
              '请至少选择一份资料后再使用「帮我想想」（按空格键勾选）',
              'Select at least 1 material first before using AI Suggest (Space)',
            ),
            'warning',
          );
          return true;
        }
        setOverlay('suggest-confirm');
        return true;
      }
      if (input === 'c') {
        const names = ['', ...courses.map((c) => c.key)];
        const idx = names.indexOf(courseName);
        setCourseName(names[(idx + 1) % names.length]);
        setStepSourceIds(null);
        setCustomCount(null);
        return true;
      }
      if (input === 'k') {
        setKindIndex((i) => (i + 1) % QUESTION_KINDS.length);
        return true;
      }
      if (input === 'n') {
        setCustomCount(null);
        setCountIndex((i) => (i + 1) % TARGET_COUNTS.length);
        return true;
      }
      if (input === 'p') {
        setOverlay('scope');
        return true;
      }
      if (input === 'f') {
        setOverlay('focus');
        return true;
      }
      if (input === 'a') {
        const visibleIds = filteredDocs.flatMap((d) => d.sourceIds);
        if (visibleIds.length === 0) return true;
        setStepSourceIds(null);
        setSelectedSourceIds((prev) => {
          const allVisibleSelected = visibleIds.every((id) => prev.has(id));
          const next = new Set(prev);
          if (allVisibleSelected) {
            for (const id of visibleIds) next.delete(id);
          } else {
            for (const id of visibleIds) next.add(id);
          }
          return next;
        });
        return true;
      }
      if (input === ' ') {
        const doc = filteredDocs[sourceCursor];
        if (doc) {
          setStepSourceIds(null);
          setSelectedSourceIds((prev) => {
            const next = new Set(prev);
            const allPicked = doc.sourceIds.every((id) => next.has(id));
            for (const id of doc.sourceIds) {
              if (allPicked) next.delete(id);
              else next.add(id);
            }
            return next;
          });
        }
        return true;
      }
      return false;
    },
  });
  const wizardPanelActive = pageActive && tab === 'new';
  useFooterHints(wizardHints, wizardPanelActive);

  const showFilterBar = tab === 'new' && (filterEditing || filterQuery.length > 0);
  const filterBarH = showFilterBar ? 1 : 0;
  const tabBarH = 2;
  const bodyH = Math.max(4, height - tabBarH - filterBarH);
  const draftCount = snapshot?.drafts?.length ?? 0;

  const filterBadge = `[${t(lang, '筛选', filterEditing ? 'Filter' : 'Filtered')} ${filteredDocs.length}/${baseDocs.length}] `;
  const { rightHint: filterRightHint, inputWidth: filterInputW } = computeFilterBarLayout(width, filterBadge, lang, filterEditing);

  return (
    <Box flexDirection="column" width={width} height={height}>
      {/* Sub-tab Header */}
      <Box height={tabBarH} width={width} paddingX={1} flexDirection="column">
        <Box flexDirection="row" alignItems="center">
          <Badge
            label={`${asciiMode ? '+' : '✦'} ${t(lang, '新建出题任务', 'New Generation')}`}
            tone={tab === 'new' ? 'primary' : 'muted'}
            variant={tab === 'new' ? 'solid' : 'outline'}
          />
          <Text> </Text>
          <Badge
            label={`${asciiMode ? '#' : '▤'} ${t(lang, '草稿箱', 'Drafts')} (${draftCount})`}
            tone={tab === 'drafts' ? 'primary' : 'muted'}
            variant={tab === 'drafts' ? 'solid' : 'outline'}
          />
          <Text color={theme.dim}>  [Tab]</Text>
          <Box flexGrow={1} />
          <Badge
            label={`${model.icon} ${model.provider}${model.model ? `${asciiMode ? ' - ' : ' · '}${model.model}` : ''}`}
            tone={model.ready ? 'success' : 'warning'}
            variant="soft"
          />
          {!model.ready ? (
            <Text color={theme.warning}>{t(lang, ' [S] 去设置', ' [S] Settings')}</Text>
          ) : null}
        </Box>
        {!model.ready && tab === 'new' ? (
          <Text color={theme.warning}>
            {`${asciiMode ? '!' : '⚠'} ${t(lang, '模型尚未就绪', 'Model not ready')}${model.reason ? `: ${model.reason}` : ''} ${asciiMode ? '-' : '—'} ${t(lang, '按 [S] 打开模型设置', 'Press [S] to configure')}`}
          </Text>
        ) : (
          <Text color={theme.dim}>
            {truncateDisplay(
              tab === 'new'
                ? t(
                    lang,
                    '勾选资料后 [Enter]/[Ctrl+S] 出题 · [S] 帮我想想 · [i] 录题',
                    'Select sources + [Enter]/[Ctrl+S] to generate · [S] AI Suggest · [i] Capture',
                  )
                : t(lang, '审核、修改或发布生成的题目草稿', 'Review, edit or publish generated drafts'),
              Math.max(12, width - 2),
              ell,
            )}
          </Text>
        )}
      </Box>

      {/* Inline Live Material Filter Bar */}
      {showFilterBar ? (
        <KeyScope id="generate:filter" opaque active={filterInputActive}>
          <Box height={1} width={width} backgroundColor={theme.surface} overflow="hidden" paddingX={1}>
            <Text color={filterEditing ? theme.primary : theme.accent} bold>
              {filterBadge}
            </Text>
            <Box flexGrow={1} overflow="hidden">
              <TextInput
                value={filterQuery}
                onChange={(val) => {
                  setFilterQuery(val);
                  setSourceCursor(0);
                }}
                onSubmit={(val) => {
                  if (!val.trim()) setFilterQuery('');
                  setFilterEditing(false);
                }}
                onCancel={() => {
                  setFilterQuery('');
                  setFilterEditing(false);
                  setSourceCursor(0);
                }}
                isActive={filterInputActive}
                width={filterInputW}
                prompt="/"
                placeholder={t(lang, `关键词${ell}`, `keyword${ell}`)}
                maxLength={120}
              />
            </Box>
            {filterRightHint ? (
              <Text color={theme.dim} wrap="truncate">
                {filterRightHint}
              </Text>
            ) : null}
          </Box>
        </KeyScope>
      ) : null}

      {/* Body */}
      <Box height={bodyH} width={width}>
        {tab === 'drafts' ? (
          <Suspense
            fallback={
              <Box paddingX={1} paddingY={1}>
                <Spinner
                  label={asciiMode ? t(lang, '正在载入草稿编辑器...', 'Loading draft editor...') : t(lang, '正在载入草稿编辑器…', 'Loading draft editor…')}
                  active={isActive}
                />
              </Box>
            }
          >
            <DraftEditor
              host={host}
              initialDraftId={navContext.draftId}
              width={width}
              height={bodyH}
              isActive={isActive && tab === 'drafts' && overlay === 'none'}
            />
          </Suspense>
        ) : (
          <SplitPane
            width={width}
            height={bodyH}
            leftWidth={width < LAYOUT_BP.SPLIT_DEFAULT ? 0.45 : 0.5}
            minLeft={24}
            minRight={38}
            breakpoint={LAYOUT_BP.SPLIT_MODAL}
            leftLabel={t(lang, '选择资料', 'Sources')}
            rightLabel={t(lang, '出题参数 & 费用预估', 'Options & Estimate')}
            left={({ width: lw, height: lh }) => (
              <Panel
                title={t(lang, '1. 选择资料 (Space 勾选)', '1. Select Materials (Space)')}
                badge={`${effectiveSourceIds.length}p`}
                width={lw}
                height={lh}
                focused={wizardPanelActive}
              >
                {baseDocs.length === 0 ? (
                  <EmptyState
                    title={t(lang, '暂无可用资料', 'No materials')}
                    hint={t(lang, '请先前往「资料」页导入讲义或笔记', 'Import materials in Sources view first')}
                    width={Math.max(12, lw - 4)}
                    height={Math.max(4, lh - 2)}
                  />
                ) : filteredDocs.length === 0 ? (
                  <EmptyState
                    title={t(lang, '无匹配资料', 'No matching materials')}
                    hint={t(lang, '按 [Esc] 清除筛选，或 [/] 修改关键词', 'Press [Esc] to clear filter, or [/] to edit')}
                    width={Math.max(12, lw - 4)}
                    height={Math.max(4, lh - 2)}
                  />
                ) : (
                  <VirtualList
                    items={filteredDocs}
                    height={Math.max(1, lh - 2)}
                    width={Math.max(12, lw - 4)}
                    selectedIndex={sourceCursor}
                    onChange={(idx) => setSourceCursor(idx)}
                    onSelect={() => void handleSubmitGeneration()}
                    isActive={wizardPanelActive}
                    vimNavKeys={false}
                    keyExtractor={(d) => d.key}
                    renderItem={(doc, ctx) => {
                      const pickedCount = doc.sourceIds.filter((id) => selectedSourceIds.has(id)).length;
                      const check = asciiMode
                        ? pickedCount === doc.sourceIds.length
                          ? '[x]'
                          : pickedCount > 0
                            ? '[~]'
                            : '[ ]'
                        : pickedCount === doc.sourceIds.length
                          ? '☑'
                          : pickedCount > 0
                            ? '◐'
                            : '☐';
                      const fmt = formatLabel(doc.format);
                      const meta = `${doc.pageCount}p`;
                      const titleMax = Math.max(8, ctx.width - fmt.length - meta.length - (asciiMode ? 10 : 8));
                      return (
                        <Box flexDirection="row" width={ctx.width}>
                          <Text color={pickedCount > 0 ? theme.success : theme.muted}>{`${check} `}</Text>
                          <Text color={theme.accent}>{`[${fmt}] `}</Text>
                          <Text color={theme.text} bold={ctx.selected}>
                            {truncateDisplay(doc.title, titleMax, ell)}
                          </Text>
                          <Box flexGrow={1} />
                          <Text color={theme.dim}>{meta}</Text>
                        </Box>
                      );
                    }}
                  />
                )}
              </Panel>
            )}
            right={({ width: rw, height: rh }) => {
              const panelInnerW = Math.max(14, rw - 4);
              const weakLine = (() => {
                if (weakTopics.length === 0) return '';
                const weakPrefix = `${t(lang, '薄弱点', 'Weak')}: `;
                const weakSuffix = ` [${t(lang, 'W 填入', 'W Fill')}]`;
                const topicMax = Math.max(6, panelInnerW - displayWidth(weakPrefix) - displayWidth(weakSuffix));
                return truncateDisplay(
                  `${weakPrefix}${truncateDisplay(weakTopics.slice(0, 3).join(', '), topicMax, ell)}${weakSuffix}`,
                  panelInnerW,
                  ell,
                );
              })();
              return (
              <Panel
                title={t(lang, '2. 出题设置与预估', '2. Generation Settings')}
                width={rw}
                height={rh}
              >
                <Box flexDirection="column" width={panelInnerW}>
                  <Text color={theme.muted}>
                    {t(lang, '[c] 课程归属: ', '[c] Course: ')}
                    <Text color={theme.text} bold>
                      {courseName || t(lang, '自动 / 全部', 'Auto / All')}
                    </Text>
                  </Text>

                  <Text color={theme.muted}>
                    {t(lang, '[p] 页码范围: ', '[p] Page Scope: ')}
                    <Text color={theme.text} bold>
                      {pageScope}
                    </Text>
                    {stepSourceIds !== null ? (
                      <Text color={theme.accent}>
                        {` (${t(lang, `路径 ${effectiveSourceIds.length}p`, `step ${effectiveSourceIds.length}p`)})`}
                      </Text>
                    ) : null}
                  </Text>

                  <Box flexDirection="row" flexWrap="wrap" marginTop={1}>
                    <Text color={theme.muted}>{t(lang, '[k] 题型: ', '[k] Kind: ')}</Text>
                    <Badge
                      label={lang === 'en' ? selectedKind.en : selectedKind.zh}
                      tone="primary"
                    />
                  </Box>

                  <Box flexDirection="row" flexWrap="wrap" marginTop={1}>
                    <Text color={theme.muted}>{t(lang, '[n] 目标题数: ', '[n] Count: ')}</Text>
                    {TARGET_COUNTS.map((cnt) => (
                      <Box key={cnt} marginRight={1}>
                        <Badge
                          label={cnt}
                          tone={customCount === null && cnt === targetCount ? 'accent' : 'muted'}
                          variant={customCount === null && cnt === targetCount ? 'solid' : 'outline'}
                        />
                      </Box>
                    ))}
                    {customCount !== null ? (
                      <Box marginRight={1}>
                        <Badge
                          label={t(lang, `${customCount} (步骤)`, `${customCount} (step)`)}
                          tone="accent"
                          variant="solid"
                        />
                      </Box>
                    ) : null}
                  </Box>

                  <Box marginTop={1} flexDirection="column">
                    <Text color={theme.muted}>{t(lang, '[f] 重点与额外指令:', '[f] Focus / Instructions:')}</Text>
                    <Text color={focusText ? theme.text : theme.dim}>
                      {focusText
                        ? truncateDisplay(focusText, Math.max(20, panelInnerW * 2 - 4), ell)
                        : t(lang, '（无，按材料自动规划重点）', '(None — auto plan from materials)')}
                    </Text>
                    {weakLine ? <Text color={theme.warning}>{weakLine}</Text> : null}
                  </Box>

                  <Box marginTop={1} flexDirection="column">
                    <Text color={theme.primary} bold>
                      {t(lang, '用量与费用预估:', 'Token Estimate:')}
                    </Text>
                    {effectiveSourceIds.length === 0 ? (
                      <Text color={theme.dim}>{t(lang, '勾选左侧资料后自动估算', 'Select materials to estimate')}</Text>
                    ) : estimate.loading ? (
                      <Spinner label={asciiMode ? t(lang, '正在计算预估用量...', 'Estimating...') : t(lang, '正在计算预估用量…', 'Estimating…')} />
                    ) : estimate.tokensHigh ? (
                      <Text color={theme.info}>
                        {`${asciiMode ? '~' : '≈'} ${(estimate.tokensLow ?? 0).toLocaleString()}-${estimate.tokensHigh.toLocaleString()} tokens` +
                          (estimate.calls ? ` · ${estimate.calls} ${t(lang, '次调用', 'calls')}` : '')}
                      </Text>
                    ) : (
                      <Text color={theme.dim}>{estimate.note || t(lang, '约按所选文本长度动态规划', 'Planned dynamically by selected pages')}</Text>
                    )}
                  </Box>

                  <Box marginTop={1}>
                    {submitting ? (
                      <Spinner label={asciiMode ? t(lang, '正在提交后台出题任务...', 'Submitting generation job...') : t(lang, '正在提交后台出题任务…', 'Submitting generation job…')} />
                    ) : (
                      <Badge
                        label={t(lang, '按 [Enter] 或 [Ctrl+S] 开始出题', 'Press [Enter] or [Ctrl+S] to Generate')}
                        tone={model.ready && effectiveSourceIds.length > 0 ? 'success' : 'muted'}
                      />
                    )}
                  </Box>
                </Box>
              </Panel>
              );
            }}
          />
        )}
      </Box>

      {/* Modals for scope / focus */}
      {overlay === 'scope' ? (
        <KeyScope id="generate:scope" opaque>
          <Modal
            title={t(lang, '设置页码范围', 'Page Scope')}
            width={56}
            isActive={isActive}
            onClose={() => setOverlay('none')}
            hints={[
              { key: 'Enter', label: t(lang, '确定', 'Apply') },
              { key: 'Esc', label: t(lang, '取消', 'Cancel') },
            ]}
          >
            <Text color={theme.muted}>{t(lang, '输入 all 或页码范围（例如 1-5, 8）:', 'Enter "all" or page ranges (e.g. 1-5, 8):')}</Text>
            <Box marginTop={1}>
              <TextInput
                value={pageScope}
                onChange={(val) => {
                  setPageScope(val);
                  setStepSourceIds(null);
                }}
                onSubmit={() => {
                  setStepSourceIds(null);
                  setOverlay('none');
                }}
                onCancel={() => setOverlay('none')}
                width={modalContentWidth(56) - 4}
                isActive={isActive}
                prompt={asciiMode ? '>' : '›'}
              />
            </Box>
          </Modal>
        </KeyScope>
      ) : null}

      {overlay === 'focus' ? (
        <KeyScope id="generate:focus" opaque>
          <Modal
            title={t(lang, '自定义出题重点 / 要求', 'Custom Focus / Instructions')}
            width={68}
            isActive={isActive}
            onClose={() => setOverlay('none')}
            hints={[
              { key: 'Ctrl+S', label: t(lang, '保存', 'Save') },
              { key: 'Esc', label: t(lang, '取消', 'Cancel') },
            ]}
          >
            <TextInput
              value={focusText}
              onChange={setFocusText}
              onSubmit={() => setOverlay('none')}
              onCancel={() => setOverlay('none')}
              placeholder={t(lang, '例如：侧重计算题与易错概念辨析，解析给出推导步骤', 'e.g. Focus on numerical derivations and common misconceptions')}
              multiline
              height={4}
              width={modalContentWidth(68) - 4}
              isActive={isActive}
            />
          </Modal>
        </KeyScope>
      ) : null}

      {overlay === 'ingest' ? (
        <KeyScope id="generate:ingest" opaque>
          <Suspense fallback={null}>
            <IngestModal
              host={host}
              defaultCourse={courseName || currentCourse(snapshot)}
              isActive={isActive && overlay === 'ingest'}
              onClose={() => setOverlay('none')}
              onDone={refresh}
            />
          </Suspense>
        </KeyScope>
      ) : null}
      {overlay === 'path' ? (
        <KeyScope id="generate:path" opaque>
          <Suspense fallback={null}>
            <GeneratePathModal
              host={host}
              groups={allDocs}
              selectedSourceIds={selectedSourceIds}
              course={courseName || undefined}
              isActive={isActive && overlay === 'path'}
              onApplyStep={handleApplyPathStep}
              onClose={() => setOverlay('none')}
            />
          </Suspense>
        </KeyScope>
      ) : null}

      {overlay === 'suggest-confirm' ? (
        <KeyScope id="generate:suggest-confirm" opaque>
          <ConfirmDialog
            title={t(lang, 'AI 帮我想想', 'AI Study Focus Suggestion')}
            message={t(
              lang,
              `将发起 1 次轻量 AI 调用（仅发送已选 ${effectiveSourceIds.length} 份资料的标题/目录与薄弱知识点，不发送正文且不会立即出题），为你推荐出题重点。是否继续？`,
              `This will make 1 lightweight AI call over ${effectiveSourceIds.length} selected source title(s)/headings and weak topics to suggest a study focus (no cards generated yet). Continue?`,
            )}
            confirmLabel={t(lang, '开始分析', 'Suggest')}
            cancelLabel={t(lang, '取消', 'Cancel')}
            width={62}
            isActive={isActive && overlay === 'suggest-confirm' && !suggestLoading}
            onConfirm={() => void handleRunSuggest()}
            onCancel={() => {
              if (!busyRef.current) setOverlay('none');
            }}
          />
        </KeyScope>
      ) : null}

      {overlay === 'suggest-loading' ? (
        <KeyScope id="generate:suggest-loading" opaque>
          <Modal
            title={t(lang, 'AI 帮我想想', 'AI Study Focus Suggestion')}
            icon={asciiMode ? '*' : '✦'}
            width={56}
            isActive={isActive && overlay === 'suggest-loading'}
          >
            <Box paddingY={1}>
              <Spinner
                label={
                  asciiMode
                    ? t(lang, '正在分析资料目录与薄弱知识点...', 'Analyzing source outlines and weak topics...')
                    : t(lang, '正在分析资料目录与薄弱知识点…', 'Analyzing source outlines and weak topics…')
                }
                active={isActive}
              />
            </Box>
          </Modal>
        </KeyScope>
      ) : null}

      {overlay === 'suggest-result' && suggestResult ? (
        <GenerateSuggestModal
          suggestResult={suggestResult}
          columns={columns}
          isActive={isActive && overlay === 'suggest-result'}
          hotkeysActive={isActive && !shellOverlay}
          onApply={handleApplySuggest}
          onClose={() => setOverlay('none')}
        />
      ) : null}
    </Box>
  );
});
