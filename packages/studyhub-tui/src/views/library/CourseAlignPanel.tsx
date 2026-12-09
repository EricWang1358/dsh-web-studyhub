import React, { useCallback } from 'react';
import { Box, Text } from 'ink';
import { t } from '../../state/store.js';
import { Divider, EmptyState, ProgressBar, Spinner, StatusPill } from '../../components/Badge.js';
import { VirtualList, type VirtualListRenderContext } from '../../components/VirtualList.js';
import { displayWidth, padDisplay, truncateDisplay } from '../../render/cjk.js';
import { renderProgressBar } from '../../render/charts.js';
import { type UiLanguage } from '../../types/contracts.js';
import { type ThemeTokens } from '../../theme/tokens.js';
import type { ExamAlignmentPreviewResponse, FocusTopicProgress, FocusProgressResponse, SubMode } from './course-settings-model.js';

interface CourseAlignPanelProps {
  isActive: boolean;
  theme: ThemeTokens;
  lang: UiLanguage;
  asciiMode: boolean;
  ell: string;
  selectedCourse: string | null;
  subMode: SubMode;
  busy: boolean;
  alignLoading: boolean;
  alignError: string;
  alignPreview: ExamAlignmentPreviewResponse | null;
  focusProgress: FocusProgressResponse | null;
  focusIndex: number;
  setFocusIndex: React.Dispatch<React.SetStateAction<number>>;
  focusTopics: FocusTopicProgress[];
  innerW: number;
  tabBodyH: number;
}

export function CourseAlignPanel({
  isActive, theme, lang, asciiMode, ell, selectedCourse, subMode, busy, alignLoading, alignError, alignPreview,
  focusProgress, focusIndex, setFocusIndex, focusTopics, innerW, tabBodyH,
}: CourseAlignPanelProps) {
  const renderFocusRow = useCallback(
    (tp: FocusTopicProgress, ctx: VirtualListRenderContext) => {
      const statusLabel =
        tp.status === 'done'
          ? t(lang, '掌握', 'Done')
          : tp.status === 'weak'
            ? t(lang, '薄弱', 'Weak')
            : tp.status === 'none'
              ? t(lang, '缺题', 'None')
              : t(lang, '在学', 'Todo');
      const statusTag = `[${statusLabel}]`;
      const barW = Math.min(18, Math.max(10, Math.floor(ctx.width * 0.24)));
      const barStr =
        tp.cards > 0
          ? renderProgressBar(tp.mastery || 0, barW, theme, {
              style: 'line',
              showPercent: true,
              ascii: asciiMode,
              color: tp.status === 'done' ? theme.success : tp.status === 'weak' ? theme.error : theme.primary,
            })
          : padDisplay(t(lang, '暂无题目', 'No cards'), barW);
      const countStr = `${tp.cards}${t(lang, '题', 'Q')}`;
      const rightMeta = `${barStr} ${countStr}`;
      const rightW = barW + 1 + displayWidth(countStr);
      const prefixW = displayWidth(statusTag) + 1;
      const nameAvail = Math.max(6, ctx.width - prefixW - rightW - 1);
      const topicName = padDisplay(truncateDisplay(tp.topic, nameAvail), nameAvail);
      const fg = ctx.selected ? theme.selectionFg : theme.text;
      const tagColor = ctx.selected
        ? theme.selectionFg
        : tp.status === 'done'
          ? theme.success
          : tp.status === 'weak'
            ? theme.error
            : tp.status === 'none'
              ? theme.muted
              : theme.warning;
      return (
        <Text color={fg} bold={ctx.selected}>
          <Text color={tagColor}>{statusTag} </Text>
          {topicName} <Text color={ctx.selected ? theme.selectionFg : theme.muted}>{rightMeta}</Text>
        </Text>
      );
    },
    [lang, asciiMode, theme],
  );

  return (
    /* Tab 4: Exam Alignment & Focus Mastery */
    <Box flexDirection="column" height={tabBodyH} overflow="hidden">
      {(alignLoading || (!alignError && Boolean(selectedCourse))) && !alignPreview && !focusProgress ? (
        <Box height={tabBodyH} alignItems="center" justifyContent="center">
          <Spinner label={t(lang, `正在读取考前对齐与重点进度${ell}`, `Loading exam alignment & focus progress${ell}`)} active={isActive} />
        </Box>
      ) : alignError && !alignPreview && !focusProgress ? (
        <Box height={tabBodyH} flexDirection="column" paddingY={1}>
          <Text color={theme.error} bold>{alignError}</Text>
        </Box>
      ) : (
        <>
          {/* Alignment status (3 rows) */}
          <Box height={1} flexDirection="row" gap={1} overflow="hidden" flexShrink={0}>
            <StatusPill
              label={alignPreview?.enabled ? t(lang, '考前对齐: 已开启', 'Exam Align: ON') : t(lang, '考前对齐: 已关闭', 'Exam Align: OFF')}
              status={alignPreview?.enabled ? 'ok' : 'idle'}
            />
            <Text color={theme.muted} wrap="truncate-end">
              {t(lang, '待提前', 'Pending')}: <Text color={theme.warning} bold>{alignPreview?.pending ?? 0}</Text>
              {' · '}
              {t(lang, '可恢复', 'Restorable')}: <Text color={theme.accent} bold>{alignPreview?.restorable ?? 0}</Text>
            </Text>
          </Box>
          <Box height={1} overflow="hidden" flexShrink={0}>
            <Text color={theme.muted} wrap="truncate-end">
              {t(lang, '近期考试', 'Upcoming')}:{' '}
              {alignPreview?.courses?.length ? (
                alignPreview.courses
                  .slice(0, 3)
                  .map((c) => `${c.name} (${c.date}${c.pending > 0 ? ` · ${c.pending}` : ''})`)
                  .join('  |  ')
              ) : (
                <Text color={theme.dim}>
                  {t(lang, '暂无未来考试（可在标签 2 按 [d] 设置考试日期）', 'No upcoming exams (press [2] then [d] to set date)')}
                </Text>
              )}
            </Text>
          </Box>
          <Box height={1} overflow="hidden" flexShrink={0}>
            <Text color={theme.accent} wrap="truncate-end">
              {`[a] ${alignPreview?.enabled ? t(lang, '关闭并恢复对齐', 'Disable & Restore') : t(lang, '开启 / 立即对齐', 'Enable / Align Now')}`}
              {(alignPreview?.restorable ?? 0) > 0 ? `  [u] ${t(lang, `恢复到期日(${alignPreview?.restorable})`, `Restore(${alignPreview?.restorable})`)}` : ''}
              {(focusProgress?.weakScope?.length ?? 0) > 0 ? `  [p] ${t(lang, `练薄弱重点(${focusProgress?.weakScope?.length})`, `Practise Weak(${focusProgress?.weakScope?.length})`)}` : ''}
            </Text>
          </Box>

          <Divider width={innerW} />

          {/* Focus Topics mastery summary (1 row) */}
          <Box height={1} flexDirection="row" justifyContent="space-between" overflow="hidden" flexShrink={0}>
            <Box gap={1} overflow="hidden">
              <Text color={theme.heading} bold>
                {t(lang, '重点掌握度', 'Focus Mastery')}
              </Text>
              <Text color={theme.muted} wrap="truncate-end">
                {t(lang, '共', 'Total')} <Text color={theme.text} bold>{focusProgress?.total ?? 0}</Text>
                {' · '}
                <Text color={theme.success}>{t(lang, '掌握', 'Done')} {focusProgress?.done ?? 0}</Text>
                {' · '}
                <Text color={theme.error}>{t(lang, '薄弱', 'Weak')} {focusProgress?.weak ?? 0}</Text>
                {' · '}
                <Text color={theme.dim}>{t(lang, '缺题', 'None')} {focusProgress?.none ?? 0}</Text>
              </Text>
            </Box>
            {(focusProgress?.total ?? 0) > 0 && innerW >= 58 ? (
              <ProgressBar
                ratio={(focusProgress?.done ?? 0) / Math.max(1, focusProgress?.total ?? 1)}
                width={16}
                style="line"
                showPercent
              />
            ) : null}
          </Box>

          {/* Focus Topics list */}
          {focusTopics.length === 0 ? (
            <EmptyState
              title={t(lang, '本课程暂无考纲重点', 'No focus topics for this course')}
              hint={t(lang, '前往 [0] 备考补习按 [a] 添加重点后，可在此追踪掌握度与刷薄弱重点。', 'Add syllabus focus topics in [0] Exam Prep to track mastery here.')}
              width={innerW}
              height={Math.max(3, tabBodyH - 5)}
            />
          ) : (
            <VirtualList
              items={focusTopics}
              height={Math.max(3, tabBodyH - 5)}
              width={innerW}
              selectedIndex={focusIndex}
              onChange={setFocusIndex}
              isActive={isActive && subMode === 'none' && !busy}
              keyExtractor={(tp, idx) => `${tp.topic}:${idx}`}
              renderItem={renderFocusRow}
            />
          )}
        </>
      )}
    </Box>
  );
}
