import React, { memo } from 'react';
import { Box, Text } from 'ink';
import type { ConfigProblem, UiLanguage } from '../../types/contracts.js';
import { t } from '../../state/store.js';
import { useTheme } from '../../theme/tokens.js';
import { Spinner } from '../../components/Badge.js';
import { Panel } from '../../components/Panel.js';
import { ClickableBox } from '../../components/mouse.js';
import { displayWidth, truncateDisplay } from '../../render/cjk.js';
import { truncatePathMiddle } from './workspace-model.js';
import { configProblemPath, describeConfigProblem } from './config-problem.js';

export interface ConfigProblemBannerProps {
  problem: ConfigProblem | null;
  fallbackConfigPath?: string;
  width: number;
  lang: UiLanguage;
  asciiMode: boolean;
  isActive: boolean;
  recovering: boolean;
  recoverError: string | null;
  onRequestRecover?: () => void;
}

/** Exact terminal rows occupied by `<ConfigProblemBanner>` (0 when healthy so layout pays nothing). */
export function estimateConfigProblemBannerHeight(
  problem: ConfigProblem | null | undefined,
  recoverError: string | null | undefined,
): number {
  if (!problem) return 0;
  return recoverError ? 5 : 4;
}

export const ConfigProblemBanner: React.FC<ConfigProblemBannerProps> = memo(function ConfigProblemBanner({
  problem,
  fallbackConfigPath,
  width,
  lang,
  asciiMode,
  isActive,
  recovering,
  recoverError,
  onRequestRecover,
}) {
  const theme = useTheme();
  if (!problem) return null;

  const ell = asciiMode ? '...' : '…';
  const innerW = Math.max(16, width - 4);
  const fullPath = configProblemPath(problem, fallbackConfigPath);
  const maxPathW = Math.max(16, Math.floor(innerW * 0.45));
  const shownPath = truncatePathMiddle(fullPath, maxPathW, ell);
  const copy = describeConfigProblem(problem, {
    fallbackPath: fallbackConfigPath,
    lang,
    displayPath: shownPath,
  });

  const bannerHeight = estimateConfigProblemBannerHeight(problem, recoverError);
  const summaryText = truncateDisplay(copy.summary, innerW, ell);
  const actionText = copy.actionHint ?? '';
  const secondaryRaw = copy.canRecover
    ? copy.reason
      ? `${t(lang, '原因: ', 'Reason: ')}${copy.reason}`
      : copy.guidance
    : copy.reason
      ? `${copy.guidance} (${copy.reason})`
      : copy.guidance;
  const secondaryBudget = copy.canRecover && !recovering
    ? Math.max(0, innerW - displayWidth(actionText) - 2)
    : innerW;
  const secondaryText = secondaryBudget >= 8 ? truncateDisplay(secondaryRaw, secondaryBudget, ell) : '';

  return (
    <Panel
      title={copy.title}
      icon={asciiMode ? '!' : '⚠'}
      tone="warning"
      width={width}
      height={bannerHeight}
      flexShrink={0}
    >
      <Box height={1} overflow="hidden">
        <Text color={theme.warning}>{summaryText}</Text>
      </Box>
      <Box flexDirection="row" justifyContent="space-between" height={1} overflow="hidden">
        {recovering ? (
          <Spinner
            label={t(lang, `正在备份并重置配置${ell}`, `Backing up & resetting config${ell}`)}
            tone="warning"
            active={isActive}
          />
        ) : copy.canRecover && actionText ? (
          <Box flexDirection="row" gap={2}>
            <ClickableBox onClick={() => onRequestRecover?.()} clickActive={isActive && Boolean(onRequestRecover)}>
              <Text color={theme.accent} bold>
                {actionText}
              </Text>
            </ClickableBox>
            {secondaryText ? <Text color={theme.muted}>{secondaryText}</Text> : null}
          </Box>
        ) : (
          <Text color={theme.muted}>{secondaryText}</Text>
        )}
      </Box>
      {recoverError ? (
        <Box height={1} overflow="hidden">
          <Text color={theme.error}>
            {truncateDisplay(
              `${asciiMode ? 'x' : '✕'} ${recoverError}`,
              innerW,
              ell,
            )}
          </Text>
        </Box>
      ) : null}
    </Panel>
  );
});
