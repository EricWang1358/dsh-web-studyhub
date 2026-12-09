import React, { useCallback } from 'react';
import { Box, Text } from 'ink';
import { t } from '../../state/store.js';
import { Badge, Divider, StatusPill } from '../../components/Badge.js';
import { SectionHeader } from '../../components/Layout.js';
import { glyph } from '../../render/glyphs.js';
import { SelectList, type SelectOption } from '../../components/SelectList.js';
import { TextInput } from '../../components/TextInput.js';
import { VirtualList, type VirtualListRenderContext } from '../../components/VirtualList.js';
import { displayWidth, padDisplay, truncateDisplay } from '../../render/cjk.js';
import { type UiLanguage, type ToastItem } from '../../types/contracts.js';
import { type ThemeTokens } from '../../theme/tokens.js';
import type { CourseMethodStage, CourseMethodData, CourseMethodResponse, CourseDetailResponse, MergeCandidate, SubMode } from './course-settings-model.js';
import { METHOD_PRESETS, activityLabel, levelLabel, isValidIsoDate } from './course-settings-model.js';

interface CourseMethodPanelProps {
  isActive: boolean;
  theme: ThemeTokens;
  lang: UiLanguage;
  asciiMode: boolean;
  notify: (text: string, tone?: ToastItem["tone"], source?: string) => void;
  subMode: SubMode;
  setSubMode: React.Dispatch<React.SetStateAction<SubMode>>;
  busy: boolean;
  methodData: CourseMethodResponse | null;
  courseDetail: CourseDetailResponse | null;
  stageIndex: number;
  setStageIndex: React.Dispatch<React.SetStateAction<number>>;
  noteInput: string;
  setNoteInput: React.Dispatch<React.SetStateAction<string>>;
  dateInput: string;
  setDateInput: React.Dispatch<React.SetStateAction<string>>;
  stages: CourseMethodStage[];
  saveMethod: (nextMethod: CourseMethodData | null, successMsg: string) => Promise<void>;
  handleJumpStage: (idx: number) => Promise<void>;
  innerW: number;
  tabBodyH: number;
  presetOptions: SelectOption<string>[];
}

export function CourseMethodPanel({
  isActive, theme, lang, asciiMode, notify, subMode, setSubMode, busy, methodData, courseDetail, stageIndex,
  setStageIndex, noteInput, setNoteInput, dateInput, setDateInput, stages, saveMethod, handleJumpStage, innerW,
  tabBodyH, presetOptions,
}: CourseMethodPanelProps) {
  const renderStageRow = useCallback(
    (stage: CourseMethodStage, ctx: VirtualListRenderContext) => {
      const idx = ctx.index;
      const isCurrent = methodData?.progress?.index === idx;
      const st = methodData?.gate?.stages?.[idx]?.status;
      const glyph = isCurrent
        ? asciiMode
          ? '>'
          : '▶'
        : st === 'verified'
          ? asciiMode
            ? '+'
            : '✔'
          : asciiMode
            ? 'o'
            : '○';
      const meta = ` [${activityLabel(stage.activity, lang)} · ${levelLabel(stage.level, lang)}]${isCurrent ? t(lang, ' · 当前', ' · Now') : ''}`;
      const num = `${idx + 1}. `;
      const avail = Math.max(6, ctx.width - 2 - displayWidth(num) - displayWidth(meta));
      const name = padDisplay(truncateDisplay(stage.name, avail), avail);
      const fg = ctx.selected ? theme.selectionFg : theme.text;
      return (
        <Text color={fg} bold={ctx.selected}>
          <Text color={ctx.selected ? theme.selectionFg : isCurrent ? theme.accent : st === 'verified' ? theme.success : theme.muted}>
            {glyph}{' '}
          </Text>
          <Text color={ctx.selected ? theme.selectionFg : theme.muted}>{num}</Text>
          {name}
          <Text color={ctx.selected ? theme.selectionFg : isCurrent ? theme.accent : theme.muted}>{meta}</Text>
        </Text>
      );
    },
    [methodData?.progress?.index, methodData?.gate?.stages, asciiMode, lang, theme],
  );

  return (
    subMode === 'presets' ? (
      <Box flexDirection="column" height={tabBodyH} overflow="hidden">
        <Text color={theme.accent} bold>
          {t(lang, '选择预设学习模式:', 'Choose a preset learning mode:')}
        </Text>
        <Box marginTop={1}>
          <SelectList
            options={presetOptions}
            width={innerW}
            maxHeight={Math.max(4, tabBodyH - 2)}
            isActive={isActive && subMode === 'presets' && !busy}
            onSelect={(opt) => {
              const preset = METHOD_PRESETS.find((p) => p.id === opt.value);
              if (!preset) return;
              const payload = preset.build(methodData?.method?.targetDate ?? null);
              void saveMethod(
                payload,
                t(lang, `已切换学法为「${preset.labelZh}」`, `Applied preset: ${preset.labelEn}`),
              );
            }}
          />
        </Box>
      </Box>
    ) : subMode === 'editNote' ? (
      <Box flexDirection="column" height={tabBodyH} overflow="hidden">
        <SectionHeader
          title={t(lang, '编辑学习方式名称 / 策略简注 (1–40 字)', 'Edit method name / strategy note (1–40 chars)')}
          focused
          width={innerW}
          ascii={asciiMode}
        />
        <Box backgroundColor={theme.bg} paddingX={1} marginTop={1} width={innerW}>
          <TextInput
            value={noteInput}
            onChange={setNoteInput}
            maxLength={40}
            width={Math.max(12, innerW - 6)}
            prompt={glyph('chevron', asciiMode)}
            placeholder={t(lang, '例如：考前冲刺 · 周末精练', 'e.g. Exam Sprint')}
            isActive={isActive && subMode === 'editNote' && !busy}
            onCancel={() => setSubMode('none')}
            onSubmit={(val) => {
              const trimmed = val.trim();
              if (!trimmed) {
                notify(t(lang, '名称/简注不能为空', 'Method name cannot be empty'), 'warning');
                return;
              }
              const base = methodData?.method ?? {
                version: 1,
                name: trimmed,
                targetDate: null,
                stages: [{ name: t(lang, '分批练习巩固', 'Practice'), activity: 'practice', alternatives: [], level: 'medium' }],
              };
              void saveMethod(
                { ...base, name: trimmed },
                t(lang, `已保存学习方式「${trimmed}」`, `Saved method "${trimmed}"`),
              );
            }}
          />
        </Box>
      </Box>
    ) : subMode === 'editTargetDate' ? (
      <Box flexDirection="column" height={tabBodyH} overflow="hidden">
        <SectionHeader
          title={t(lang, '设置学法目标日期 (YYYY-MM-DD，留空清除)', 'Set method target date (YYYY-MM-DD, empty to clear)')}
          focused
          width={innerW}
          ascii={asciiMode}
        />
        <Box backgroundColor={theme.bg} paddingX={1} marginTop={1} width={innerW}>
          <TextInput
            value={dateInput}
            onChange={setDateInput}
            maxLength={10}
            width={Math.max(12, innerW - 6)}
            prompt={glyph('chevron', asciiMode)}
            placeholder="2026-06-15"
            isActive={isActive && subMode === 'editTargetDate' && !busy}
            onCancel={() => setSubMode('none')}
            onSubmit={(val) => {
              const trimmed = val.trim();
              if (trimmed && !isValidIsoDate(trimmed)) {
                notify(t(lang, '日期格式需为 YYYY-MM-DD', 'Date must be YYYY-MM-DD'), 'warning');
                return;
              }
              const base = methodData?.method;
              if (!base) return;
              void saveMethod(
                { ...base, targetDate: trimmed || null },
                trimmed
                  ? t(lang, `目标日期已设为 ${trimmed}`, `Target date set to ${trimmed}`)
                  : t(lang, '已清除目标日期', 'Target date cleared'),
              );
            }}
          />
        </Box>
      </Box>
    ) : (
      <Box flexDirection="column" height={tabBodyH} overflow="hidden">
        <Box height={1} flexDirection="row" gap={1} overflow="hidden">
          <Text color={theme.text} bold>
            {methodData?.method?.name || t(lang, '课堂跟学', 'Classroom')}
          </Text>
          <Badge
            label={methodData?.own ? t(lang, '自定义', 'Custom') : t(lang, '默认', 'Default')}
            tone={methodData?.own ? 'ai' : 'neutral'}
            variant="soft"
          />
          {methodData?.method?.targetDate ? (
            <StatusPill label={`${t(lang, '目标', 'Goal')} ${methodData.method.targetDate}`} status="idle" />
          ) : null}
        </Box>
        {courseDetail?.plan?.notes ? (
          <Box height={1} overflow="hidden">
            <Text color={theme.muted} wrap="truncate-end">
              {t(lang, '备注', 'Notes')}: {courseDetail.plan.notes}
            </Text>
          </Box>
        ) : null}
        <VirtualList
          items={stages}
          height={Math.max(3, tabBodyH - (courseDetail?.plan?.notes ? 5 : 4))}
          width={innerW}
          selectedIndex={stageIndex}
          onChange={(idx) => setStageIndex(idx)}
          onSelect={(_stage, idx) => {
            if (methodData?.own) {
              void handleJumpStage(idx);
            } else {
              notify(
                t(lang, '默认学法不支持跳阶段，按 [m] 选自定义预设后可切换', 'Default method cannot jump stages; press [m] for a custom preset'),
                'info',
              );
            }
          }}
          isActive={isActive && subMode === 'none' && !busy}
          keyExtractor={(s, idx) => `${s.name}:${idx}`}
          renderItem={renderStageRow}
          emptyText={t(lang, '暂无阶段', 'No stages')}
        />
        <Divider width={innerW} />
        <Box height={2} flexDirection="column" overflow="hidden">
          <Text color={theme.muted} wrap="truncate-end">
            {methodData?.gate
              ? t(
                  lang,
                  `当前阶段检验：通过 ${methodData.gate.passed}/${methodData.gate.total} 题${methodData.gate.checkPassed ? ' (已过关)' : methodData.gate.toReady > 0 ? ` · 再答对 ${methodData.gate.toReady} 题可进下一阶段` : ''}`,
                  `Stage gate: ${methodData.gate.passed}/${methodData.gate.total} passed${methodData.gate.checkPassed ? ' (Passed)' : methodData.gate.toReady > 0 ? ` · ${methodData.gate.toReady} more to advance` : ''}`,
                )
              : t(lang, '按 [m] 选择学习模式预设，[e] 修改名称/策略简注', 'Press [m] for presets, [e] to edit method note')}
          </Text>
          <Text color={theme.accent} wrap="truncate-end">
            {t(
              lang,
              '[m] 选预设模式  [e] 编辑简注  [t] 目标日期' + (methodData?.own ? '  [Enter] 跳阶段  [r] 恢复默认' : ''),
              '[m] Presets  [e] Edit Note  [t] Target Date' + (methodData?.own ? '  [Enter] Jump  [r] Reset' : ''),
            )}
          </Text>
        </Box>
      </Box>
    )
  );
}

interface CourseInfoPanelProps {
  isActive: boolean;
  theme: ThemeTokens;
  lang: UiLanguage;
  asciiMode: boolean;
  ell: string;
  notify: (text: string, tone?: ToastItem["tone"], source?: string) => void;
  selectedCourse: string | null;
  subMode: SubMode;
  setSubMode: React.Dispatch<React.SetStateAction<SubMode>>;
  busy: boolean;
  methodData: CourseMethodResponse | null;
  courseDetail: CourseDetailResponse | null;
  dateInput: string;
  setDateInput: React.Dispatch<React.SetStateAction<string>>;
  renameInput: string;
  setRenameInput: React.Dispatch<React.SetStateAction<string>>;
  setPendingRename: React.Dispatch<React.SetStateAction<string>>;
  mergeCandidates: MergeCandidate[];
  setPendingMergeCourse: React.Dispatch<React.SetStateAction<MergeCandidate | null>>;
  resolvedCourseId: string | undefined;
  isCourseActive: boolean;
  handleSaveExamDate: (raw: string) => Promise<void>;
  innerW: number;
  tabBodyH: number;
  mergeOptions: SelectOption<string>[];
}

export function CourseInfoPanel({
  isActive, theme, lang, asciiMode, ell, notify, selectedCourse, subMode, setSubMode, busy, methodData,
  courseDetail, dateInput, setDateInput, renameInput, setRenameInput, setPendingRename, mergeCandidates,
  setPendingMergeCourse, resolvedCourseId, isCourseActive, handleSaveExamDate, innerW, tabBodyH, mergeOptions,
}: CourseInfoPanelProps) {
  return (
    subMode === 'rename' ? (
      <Box flexDirection="column" height={tabBodyH} overflow="hidden">
        <SectionHeader
          title={t(lang, `重命名课程「${selectedCourse}」(将同步题组与资料)`, `Rename course "${selectedCourse}" (syncs decks & sources)`)}
          focused
          width={innerW}
          ascii={asciiMode}
        />
        <Box backgroundColor={theme.bg} paddingX={1} marginTop={1} width={innerW}>
          <TextInput
            value={renameInput}
            onChange={setRenameInput}
            maxLength={200}
            width={Math.max(12, innerW - 6)}
            prompt={glyph('chevron', asciiMode)}
            placeholder={t(lang, `输入新的课程名称${ell}`, `New course name${ell}`)}
            isActive={isActive && subMode === 'rename' && !busy}
            onCancel={() => setSubMode('none')}
            onSubmit={(val) => {
              const next = val.trim();
              if (!next || next === selectedCourse) {
                setSubMode('none');
                return;
              }
              if (!resolvedCourseId) {
                notify(t(lang, '未找到课程记录 ID，请刷新后重试', 'Course ID missing; refresh and retry'), 'error');
                setSubMode('none');
                return;
              }
              setPendingRename(next);
              setSubMode('confirmRename');
            }}
          />
        </Box>
      </Box>
    ) : subMode === 'editExamDate' ? (
      <Box flexDirection="column" height={tabBodyH} overflow="hidden">
        <SectionHeader
          title={t(lang, '设置考试日期 (YYYY-MM-DD，留空清除)', 'Set exam date (YYYY-MM-DD, empty to clear)')}
          focused
          width={innerW}
          ascii={asciiMode}
        />
        <Box backgroundColor={theme.bg} paddingX={1} marginTop={1} width={innerW}>
          <TextInput
            value={dateInput}
            onChange={setDateInput}
            maxLength={10}
            width={Math.max(12, innerW - 6)}
            prompt={glyph('chevron', asciiMode)}
            placeholder="2026-06-20"
            isActive={isActive && subMode === 'editExamDate' && !busy}
            onCancel={() => setSubMode('none')}
            onSubmit={(val) => {
              void handleSaveExamDate(val);
            }}
          />
        </Box>
      </Box>
    ) : subMode === 'pickMergeCourse' ? (
      <Box flexDirection="column" height={tabBodyH} overflow="hidden">
        <Text color={theme.accent} bold>
          {t(lang, `选择要并入「${selectedCourse}」的课程:`, `Select a course to merge into "${selectedCourse}":`)}
        </Text>
        <Box marginTop={1}>
          <SelectList
            options={mergeOptions}
            width={innerW}
            maxHeight={Math.max(3, tabBodyH - 2)}
            isActive={isActive && subMode === 'pickMergeCourse' && !busy}
            onSelect={(opt) => {
              const target = mergeCandidates.find((c) => c.id === opt.value);
              if (!target) return;
              setPendingMergeCourse(target);
              setSubMode('confirmMerge');
            }}
          />
        </Box>
      </Box>
    ) : (
      <Box flexDirection="column" height={tabBodyH} gap={0} overflow="hidden">
        <Box height={1} flexDirection="row" gap={1} overflow="hidden">
          <Text color={theme.muted}>{t(lang, '课程名称', 'Course Name')}: </Text>
          <Text color={theme.text} bold>{courseDetail?.name || selectedCourse}</Text>
          <StatusPill
            label={isCourseActive ? t(lang, '已激活', 'Active') : t(lang, '未激活', 'Inactive')}
            status={isCourseActive ? 'ok' : 'idle'}
          />
          {!isCourseActive && courseDetail?.inactiveBy ? (
            <Text color={theme.dim} wrap="truncate-end">
              ({t(lang, `随「${courseDetail.inactiveBy}」停用`, `via "${courseDetail.inactiveBy}"`)})
            </Text>
          ) : null}
        </Box>
        <Box height={1} overflow="hidden">
          <Text color={theme.muted}>{t(lang, '旧称别名', 'Aliases')}: </Text>
          <Text color={theme.text} wrap="truncate-end">
            {courseDetail?.aliases?.length ? courseDetail.aliases.join(' · ') : t(lang, '无', 'None')}
          </Text>
        </Box>
        <Box height={1} overflow="hidden">
          <Text color={theme.muted}>{t(lang, '资源规模', 'Library')}: </Text>
          <Text color={theme.text}>
            {courseDetail?.decks ?? 0} {t(lang, '题组', 'decks')} · {courseDetail?.sources ?? 0} {t(lang, '资料', 'sources')}
          </Text>
        </Box>
        <Box height={1} overflow="hidden">
          <Text color={theme.muted}>{t(lang, '考试日期', 'Exam Date')}: </Text>
          <Text color={courseDetail?.exam?.date ? theme.warning : theme.dim}>
            {courseDetail?.exam?.date || t(lang, '未设置', 'Not set')}
          </Text>
          <Text color={theme.muted}>   {t(lang, '学法目标日', 'Goal')}: </Text>
          <Text color={methodData?.method?.targetDate ? theme.accent : theme.dim}>
            {methodData?.method?.targetDate || t(lang, '未设置', 'Not set')}
          </Text>
        </Box>
        <Box height={1} overflow="hidden">
          <Text color={theme.muted}>{t(lang, '重点知识点', 'Focus Topics')}: </Text>
          <Text color={theme.text} wrap="truncate-end">
            {courseDetail?.focusTopics?.length
              ? `${courseDetail.focusTopics.length} ${t(lang, '项', 'items')} (${courseDetail.focusTopics.slice(0, 3).join(', ')})`
              : t(lang, '未设置', 'None')}
          </Text>
        </Box>
        <Divider width={innerW} />
        <Box flexDirection="column" overflow="hidden">
          <Text color={theme.accent} wrap="truncate-end">
            [n] {t(lang, '重命名课程 (同步题组、资料和练习，旧名保留为别名)', 'Rename course (syncs decks, sources & runs)')}
          </Text>
          <Text color={theme.accent} wrap="truncate-end">
            [d] {t(lang, '设置 / 清除考试日期 (同步考前对齐)', 'Set / clear exam date (triggers alignment)')}
          </Text>
          <Text color={theme.accent} wrap="truncate-end">
            [m] {t(lang, '合并其他课程到此课程 (题组、资料、笔记、重点与计划一并归入)', 'Merge another course into this course (decks, sources, notes, focus & plans)')}
          </Text>
          <Text color={theme.accent} wrap="truncate-end">
            [a]{' '}
            {isCourseActive
              ? t(lang, '停用课程 (暂停计入到期复习与推荐，进度保留)', 'Deactivate course (exclude from due counts & recs; progress kept)')
              : t(lang, '激活课程 (恢复计入到期复习与推荐)', 'Activate course (include in due counts & recs)')}
          </Text>
        </Box>
      </Box>
    )
  );
}
