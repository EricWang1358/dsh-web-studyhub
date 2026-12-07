import React, { memo } from 'react';
import { Box, Text } from 'ink';
import { KEY_LAYER_MODAL } from '../../input/dispatcher.js';
import { KeyScope, useKeyScope } from '../../input/hooks.js';
import { t, useTuiStore } from '../../state/store.js';
import { useTheme } from '../../theme/tokens.js';
import { Badge } from '../../components/Badge.js';
import { Modal, modalContentWidth } from '../../components/Modal.js';
import { truncateDisplay } from '../../render/cjk.js';
import {
  type GenerateSuggestResult,
  QUESTION_KINDS,
  formatCoverageLabel,
  formatDifficultyLabel,
  formatUnavailableReason,
} from './generate-helpers.js';

const SuggestResultHotkeys = memo(function SuggestResultHotkeys({
  isActive,
  onApply,
}: {
  isActive: boolean;
  onApply: () => void;
}) {
  useKeyScope({
    id: 'GenerateView:suggest-result',
    active: isActive,
    layer: KEY_LAYER_MODAL,
    onKey: (input, key) => {
      if (input === 'a' || input === 'A' || key.return) {
        onApply();
        return true;
      }
      return false;
    },
  });
  return null;
});

export interface GenerateSuggestModalProps {
  suggestResult: GenerateSuggestResult;
  columns: number;
  isActive: boolean;
  hotkeysActive: boolean;
  onApply: () => void;
  onClose: () => void;
}

export const GenerateSuggestModal = memo(function GenerateSuggestModal({
  suggestResult,
  columns,
  isActive,
  hotkeysActive,
  onApply,
  onClose,
}: GenerateSuggestModalProps) {
  const theme = useTheme();
  const lang = useTuiStore((s) => s.preferences.language);
  const asciiMode = useTuiStore((s) => Boolean(s.preferences.asciiMode));
  const ell = asciiMode ? '...' : '…';

  const modalW = Math.min(70, Math.max(44, columns - 4));
  const innerW = modalContentWidth(modalW);
  const focusItems = Array.isArray(suggestResult.focus)
    ? suggestResult.focus.filter((item) => typeof item === 'string' && item.trim())
    : [];
  const kindMatch = suggestResult.kind ? QUESTION_KINDS.find((k) => k.id === suggestResult.kind) : undefined;
  const kindText = kindMatch ? (lang === 'en' ? kindMatch.en : kindMatch.zh) : suggestResult.kind || '';
  const recParts = [
    suggestResult.coverage
      ? `${t(lang, '覆盖', 'Coverage')}: ${formatCoverageLabel(suggestResult.coverage, lang)}`
      : '',
    suggestResult.difficulty
      ? `${t(lang, '难度', 'Difficulty')}: ${formatDifficultyLabel(suggestResult.difficulty, lang)}`
      : '',
    kindText ? `${t(lang, '题型', 'Kind')}: ${kindText}` : '',
  ].filter(Boolean);
  const sepDot = asciiMode ? ' | ' : ' · ';
  const unavailableMsg = formatUnavailableReason(suggestResult.unavailable, lang);
  const isModel = suggestResult.source === 'model';
  const canApply = focusItems.length > 0 || Boolean(kindMatch);
  const bullet = asciiMode ? '- ' : '• ';

  return (
    <KeyScope id="generate:suggest-result" opaque>
      <SuggestResultHotkeys isActive={hotkeysActive} onApply={onApply} />
      <Modal
        title={t(lang, 'AI 出题重点建议', 'AI Focus Suggestion')}
        subtitle={isModel ? t(lang, 'AI 推荐', 'AI') : t(lang, '本地回退', 'Local')}
        icon={asciiMode ? '*' : '✦'}
        tone={isModel ? 'primary' : 'warning'}
        width={modalW}
        isActive={isActive}
        onClose={onClose}
        hints={
          canApply
            ? [
                { key: 'a', label: t(lang, '应用到出题设置', 'Apply to Form') },
                { key: 'Esc', label: t(lang, '关闭', 'Close') },
              ]
            : [{ key: 'Esc', label: t(lang, '关闭', 'Close') }]
        }
      >
        <Box flexDirection="column" width={innerW}>
          <Box flexDirection="row" alignItems="center">
            <Badge
              label={
                isModel
                  ? t(lang, 'AI 推荐重点', 'AI Suggested Focus')
                  : t(lang, '本地目录与错题建议', 'Local Outline & Weak-Topic Suggestion')
              }
              tone={isModel ? 'success' : 'warning'}
              variant="soft"
            />
            {suggestResult.basis ? (
              <Text color={theme.dim}>
                {`  ${suggestResult.basis.sources ?? 0} ${t(lang, '资料', 'src')}${sepDot}${suggestResult.basis.weakTopics ?? 0} ${t(lang, '薄弱点', 'weak')}`}
              </Text>
            ) : null}
          </Box>

          {unavailableMsg ? (
            <Box marginTop={1}>
              <Text color={theme.warning} wrap="wrap">
                {truncateDisplay(unavailableMsg, Math.max(24, innerW * 2 - 4), ell)}
              </Text>
            </Box>
          ) : null}

          <Box marginTop={1} flexDirection="column">
            <Text color={theme.primary} bold>
              {t(lang, '推荐练习重点:', 'Recommended Focus:')}
            </Text>
            {focusItems.length === 0 ? (
              <Text color={theme.dim}>
                {t(lang, '（暂无可推荐重点，可先检查资料目录或补充练习记录）', '(No focus items available yet)')}
              </Text>
            ) : (
              focusItems.map((item, idx) => (
                <Text key={`${idx}-${item}`} color={theme.text}>
                  {`${bullet}${truncateDisplay(item, Math.max(12, innerW - 4), ell)}`}
                </Text>
              ))
            )}
          </Box>

          {recParts.length > 0 ? (
            <Box marginTop={1}>
              <Text color={theme.accent} wrap="wrap">
                {truncateDisplay(`${t(lang, '建议参数: ', 'Settings: ')}${recParts.join(sepDot)}`, Math.max(20, innerW * 2 - 4), ell)}
              </Text>
            </Box>
          ) : null}

          {suggestResult.why ? (
            <Box marginTop={1}>
              <Text color={theme.muted} wrap="wrap">
                {truncateDisplay(`${t(lang, '建议依据: ', 'Reason: ')}${suggestResult.why}`, Math.max(24, innerW * 2 - 4), ell)}
              </Text>
            </Box>
          ) : null}
        </Box>
      </Modal>
    </KeyScope>
  );
});
