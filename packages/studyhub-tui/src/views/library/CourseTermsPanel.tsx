import React, { useCallback } from 'react';
import { Box, Text } from 'ink';
import { t } from '../../state/store.js';
import { Badge, Divider, EmptyState, Spinner } from '../../components/Badge.js';
import { SectionHeader } from '../../components/Layout.js';
import { glyph } from '../../render/glyphs.js';
import { TextInput } from '../../components/TextInput.js';
import { VirtualList, type VirtualListRenderContext } from '../../components/VirtualList.js';
import { displayWidth, padDisplay, truncateDisplay } from '../../render/cjk.js';
import { type UiLanguage } from '../../types/contracts.js';
import { type ThemeTokens } from '../../theme/tokens.js';
import type { DisplayTermItem, AttachCardHit, SubMode } from './course-settings-model.js';
import { termStateBadge } from './course-settings-model.js';

interface CourseTermsPanelProps {
  isActive: boolean;
  theme: ThemeTokens;
  lang: UiLanguage;
  asciiMode: boolean;
  ell: string;
  subMode: SubMode;
  setSubMode: React.Dispatch<React.SetStateAction<SubMode>>;
  busy: boolean;
  termCounts: { total: number; known: number; learned: number; unknown: number };
  termIndex: number;
  setTermIndex: React.Dispatch<React.SetStateAction<number>>;
  termFilter: string;
  setTermFilter: React.Dispatch<React.SetStateAction<string>>;
  attachTargetTerm: DisplayTermItem | null;
  setAttachTargetTerm: React.Dispatch<React.SetStateAction<DisplayTermItem | null>>;
  attachQuery: string;
  setAttachQuery: React.Dispatch<React.SetStateAction<string>>;
  attachHits: AttachCardHit[];
  attachHitIndex: number;
  setAttachHitIndex: React.Dispatch<React.SetStateAction<number>>;
  attachSearching: boolean;
  attachSearchFocused: boolean;
  setAttachSearchFocused: React.Dispatch<React.SetStateAction<boolean>>;
  lastAttachQueryRef: React.RefObject<string>;
  filteredTerms: DisplayTermItem[];
  selectedTerm: DisplayTermItem | null;
  performAttachSearch: (rawQuery: string, opts?: { focusResultsOnDone?: boolean; }) => Promise<void>;
  handleAttachCard: (hit: AttachCardHit | undefined) => Promise<void>;
  innerW: number;
  tabBodyH: number;
}

export function CourseTermsPanel({
  isActive, theme, lang, asciiMode, ell, subMode, setSubMode, busy, termCounts, termIndex, setTermIndex,
  termFilter, setTermFilter, attachTargetTerm, setAttachTargetTerm, attachQuery, setAttachQuery, attachHits,
  attachHitIndex, setAttachHitIndex, attachSearching, attachSearchFocused, setAttachSearchFocused,
  lastAttachQueryRef, filteredTerms, selectedTerm, performAttachSearch, handleAttachCard, innerW, tabBodyH,
}: CourseTermsPanelProps) {
  const renderAttachHitRow = useCallback(
    (hit: AttachCardHit, ctx: VirtualListRenderContext) => {
      const marker = ctx.selected ? `${glyph('cursor', asciiMode)} ` : '  ';
      const isCurrent = attachTargetTerm?.card?.cardId === hit.cardId && attachTargetTerm?.card?.deckId === hit.deckId;
      const metaRaw = isCurrent
        ? t(lang, '[已关联]', '[linked]')
        : hit.topic
          ? `[${truncateDisplay(hit.topic, 14, ell)}]`
          : hit.deckTitle
            ? `[${truncateDisplay(hit.deckTitle, 14, ell)}]`
            : '';
      const meta = metaRaw ? ` ${metaRaw}` : '';
      const promptAvail = Math.max(8, ctx.width - displayWidth(marker) - displayWidth(meta));
      const cleanPrompt = String(hit.prompt || '').replace(/\s+/g, ' ').trim();
      const promptText = padDisplay(truncateDisplay(cleanPrompt, promptAvail, ell), promptAvail);
      const fg = ctx.selected ? theme.selectionFg : theme.text;
      return (
        <Text color={fg} bold={ctx.selected}>
          <Text color={ctx.selected ? theme.selectionFg : theme.accent}>{marker}</Text>
          {promptText}
          {meta ? <Text color={ctx.selected ? theme.selectionFg : isCurrent ? theme.success : theme.muted}>{meta}</Text> : null}
        </Text>
      );
    },
    [asciiMode, attachTargetTerm?.card?.cardId, attachTargetTerm?.card?.deckId, ell, lang, theme],
  );

  const renderTermRow = useCallback(
    (item: DisplayTermItem, ctx: VirtualListRenderContext) => {
      const isUnmarked = Boolean(item.unmarked);
      const markGlyph = isUnmarked ? (asciiMode ? '[ ]' : '☐') : asciiMode ? '[x]' : '☑';
      const badge = isUnmarked
        ? { label: t(lang, '已移出', 'Unmarked'), tone: 'neutral' as const }
        : termStateBadge(item.state, lang);
      const stateTag = `[${badge.label}]`;
      const altText = item.alt ? ` (${item.alt})` : '';
      const occ = (item as { occurrences?: number; count?: number }).occurrences ?? (item as { count?: number }).count;
      const occTag = typeof occ === 'number' && occ > 0 ? ` ×${occ}` : '';
      const cardTag = item.card
        ? asciiMode
          ? lang === 'en'
            ? ' [card]'
            : ' [卡]'
          : t(lang, ' ✓已建卡', ' ✓Card')
        : '';
      const markPrefix = `${markGlyph} `;
      const prefixW = displayWidth(markPrefix) + displayWidth(stateTag) + 1;
      const avail = Math.max(6, ctx.width - prefixW - displayWidth(occTag) - displayWidth(cardTag));
      const body = padDisplay(truncateDisplay(`${item.term}${altText}`, avail), avail);
      const fg = ctx.selected ? theme.selectionFg : isUnmarked ? theme.dim : theme.text;
      const markColor = ctx.selected ? theme.selectionFg : isUnmarked ? theme.dim : theme.success;
      const tagColor = ctx.selected
        ? theme.selectionFg
        : isUnmarked
          ? theme.muted
          : badge.tone === 'success'
            ? theme.success
            : badge.tone === 'info'
              ? theme.info
              : theme.warning;
      return (
        <Text color={fg} bold={ctx.selected}>
          <Text color={markColor}>{markPrefix}</Text>
          <Text color={tagColor}>{stateTag} </Text>
          {body}
          {occTag ? <Text color={ctx.selected ? theme.selectionFg : theme.dim}>{occTag}</Text> : null}
          <Text color={ctx.selected ? theme.selectionFg : theme.muted}>{cardTag}</Text>
        </Text>
      );
    },
    [lang, asciiMode, theme],
  );


  return (
    /* Tab 3: Course Terms */
    subMode === 'attachCard' && attachTargetTerm ? (
      <Box flexDirection="column" height={tabBodyH} overflow="hidden">
        <Box height={1} flexDirection="row" justifyContent="space-between" overflow="hidden" flexShrink={0}>
          <Text color={theme.accent} bold wrap="truncate-end">
            {truncateDisplay(
              t(lang, `为术语「${attachTargetTerm.term}」关联检查卡:`, `Attach check card for "${attachTargetTerm.term}":`),
              Math.max(16, innerW - 20),
              ell,
            )}
          </Text>
          <Text color={theme.dim}>
            {attachSearchFocused ? t(lang, '[Tab] 选列表', '[Tab] List') : t(lang, '[/] 改搜索', '[/] Search')}
          </Text>
        </Box>
        <Box
          backgroundColor={theme.bg}
          paddingX={1}
          width={innerW}
        >
          <TextInput
            value={attachQuery}
            onChange={setAttachQuery}
            onSubmit={(val) => {
              const trimmed = val.trim();
              if (!trimmed) return;
              if (lastAttachQueryRef.current === trimmed && !attachSearching) {
                setAttachSearchFocused(false);
              } else {
                void performAttachSearch(trimmed, { focusResultsOnDone: true });
              }
            }}
            onTab={() => {
              setAttachSearchFocused(false);
              return undefined;
            }}
            onCancel={() => {
              setAttachSearchFocused(false);
              setAttachTargetTerm(null);
              setSubMode('none');
            }}
            isActive={isActive && subMode === 'attachCard' && attachSearchFocused && !busy}
            width={Math.max(12, innerW - 6)}
            prompt={glyph('chevron', asciiMode)}
            placeholder={t(lang, `输入关键词搜索题目${ell}`, `Search cards${ell}`)}
          />
        </Box>
        <Box height={1} flexDirection="row" gap={1} overflow="hidden" flexShrink={0}>
          {attachSearching ? (
            <Spinner label={t(lang, `正在搜索题库${ell}`, `Searching cards${ell}`)} active={isActive} />
          ) : (
            <Text color={theme.muted} wrap="truncate-end">
              {t(lang, `匹配 ${attachHits.length} 张卡片 (Enter 关联)`, `${attachHits.length} matching cards (Enter to attach)`)}
            </Text>
          )}
        </Box>
        {attachSearching && attachHits.length === 0 ? (
          <Box height={Math.max(3, tabBodyH - 5)} alignItems="center" justifyContent="center">
            <Spinner label={t(lang, `正在搜索「${attachQuery.trim()}」${ell}`, `Searching "${attachQuery.trim()}"${ell}`)} active={isActive} />
          </Box>
        ) : attachHits.length === 0 ? (
          <EmptyState
            title={t(lang, '未找到匹配题目', 'No matching cards found')}
            hint={t(lang, '按 [/] 或 Tab 修改搜索关键词，或按 Esc 返回', 'Press [/] or Tab to edit query, or Esc to go back')}
            width={innerW}
            height={Math.max(3, tabBodyH - 5)}
          />
        ) : (
          <VirtualList
            items={attachHits}
            height={Math.max(3, tabBodyH - 5)}
            width={innerW}
            selectedIndex={attachHitIndex}
            onChange={setAttachHitIndex}
            onSelect={(hit) => {
              void handleAttachCard(hit);
            }}
            isActive={isActive && subMode === 'attachCard' && !attachSearchFocused && !busy}
            keyExtractor={(hit) => `${hit.deckId}:${hit.cardId}`}
            renderItem={renderAttachHitRow}
            ascii={asciiMode}
          />
        )}
      </Box>
    ) : (
    <Box flexDirection="column" height={tabBodyH} overflow="hidden">
      {subMode === 'searchTerms' ? (
        <Box flexDirection="column" flexShrink={0}>
          <SectionHeader title={t(lang, '筛选课程术语', 'Filter course terms')} focused width={innerW} ascii={asciiMode} />
          <Box backgroundColor={theme.bg} paddingX={1} width={innerW}>
            <TextInput
              value={termFilter}
              onChange={setTermFilter}
              onSubmit={() => setSubMode('none')}
              onCancel={() => setSubMode('none')}
              isActive={isActive && subMode === 'searchTerms'}
              width={Math.max(12, innerW - 6)}
              prompt={glyph('chevron', asciiMode)}
              placeholder={t(lang, `输入术语关键字${ell}`, `Type term keyword${ell}`)}
            />
          </Box>
        </Box>
      ) : null}

      <Box height={1} flexDirection="row" gap={1} overflow="hidden" flexShrink={0}>
        <Text color={theme.muted} wrap="truncate-end">
          {t(lang, '共', 'Total')} <Text color={theme.text} bold>{termCounts.total}</Text>
          {' · '}
          <Text color={theme.success}>{t(lang, '已掌握', 'Known')} {termCounts.known}</Text>
          {' · '}
          <Text color={theme.info}>{t(lang, '学习中', 'Learning')} {termCounts.learned}</Text>
          {' · '}
          <Text color={theme.warning}>{t(lang, '待巩固', 'Unknown')} {termCounts.unknown}</Text>
        </Text>
        {termFilter ? <Badge label={`${t(lang, '筛选', 'Filter')}: ${termFilter}`} tone="info" variant="soft" /> : null}
      </Box>

      {filteredTerms.length === 0 ? (
        <EmptyState
          title={termFilter ? t(lang, '没有匹配的术语', 'No matching terms') : t(lang, '该课程暂无提取术语', 'No terms recorded for this course')}
          hint={
            termFilter
              ? t(lang, '按 [x] 清除筛选', 'Press [x] to clear filter')
              : t(lang, '练习时标记的生词与关键术语会汇总在这里', 'Key terms marked during practice appear here')
          }
          width={innerW}
          height={Math.max(3, tabBodyH - (subMode === 'searchTerms' ? 4 : 1))}
        />
      ) : (
        <>
          <VirtualList
            items={filteredTerms}
            height={Math.max(3, tabBodyH - (subMode === 'searchTerms' ? 7 : 4))}
            width={innerW}
            selectedIndex={termIndex}
            onChange={(idx) => setTermIndex(idx)}
            isActive={isActive && subMode === 'none' && !busy}
            keyExtractor={(item, idx) => `${item.term}:${idx}`}
            renderItem={renderTermRow}
            ascii={asciiMode}
          />
          <Divider width={innerW} />
          <Box height={2} flexDirection="column" overflow="hidden">
            {selectedTerm ? (
              <>
                <Text color={theme.text} wrap="truncate-end">
                  <Text bold>{selectedTerm.term}</Text>
                  {selectedTerm.alt ? ` (${selectedTerm.alt})` : ''}
                  {' · '}
                  <Text color={selectedTerm.unmarked ? theme.warning : theme.muted}>
                    {selectedTerm.unmarked
                      ? t(lang, '已移出 (按 Space 重新标记)', 'Unmarked (Space to re-mark)')
                      : `${t(lang, '已标记', 'Marked')} · ${termStateBadge(selectedTerm.state, lang).label}`}
                  </Text>
                  {selectedTerm.card ? (
                    <Text color={theme.success}>
                      {asciiMode
                        ? t(lang, ' · [已关联检查卡]', ' · [Card linked]')
                        : t(lang, ' · ✓已关联检查卡', ' · ✓Card linked')}
                    </Text>
                  ) : null}
                </Text>
                <Text color={theme.muted} wrap="truncate-end">
                  {selectedTerm.fromPrompt
                    ? `${t(lang, '出处题干', 'From')}: ${selectedTerm.fromPrompt}`
                    : selectedTerm.at
                      ? `${t(lang, '记录时间', 'Recorded')}: ${selectedTerm.at.slice(0, 10)}`
                      : t(lang, '[Space] 标记/移出  [a] 关联卡  [/] 搜索  [C] 清空', '[Space] Toggle  [a] Attach  [/] Filter  [C] Clear')}
                </Text>
              </>
            ) : null}
          </Box>
        </>
      )}
    </Box>
    )
  );
}
