import React, { memo } from 'react';
import { Text } from 'ink';
import { useTheme } from '../theme/tokens.js';
import { displayWidth } from '../render/cjk.js';
import { renderProgressBar } from '../render/charts.js';
import { useTuiStore } from '../state/store.js';

export * from './shell-chrome.js';

/* ------------------------------------------------------------ ProgressBar */

export interface ProgressBarProps {
  /** 0..1 */
  ratio: number;
  width: number;
  style?: 'block' | 'line';
  showPercent?: boolean;
  label?: string;
}

export const ProgressBar = memo(function ProgressBar({ ratio, width, style = 'line', showPercent = true, label }: ProgressBarProps) {
  const theme = useTheme();
  const asciiMode = useTuiStore((s) => Boolean(s.preferences.asciiMode));
  const labelText = label ? `${label} ` : '';
  const barWidth = Math.max(4, width - displayWidth(labelText));
  return (
    <Text>
      {labelText ? <Text color={theme.muted}>{labelText}</Text> : null}
      {renderProgressBar(ratio, barWidth, theme, { style, showPercent, ascii: asciiMode })}
    </Text>
  );
});
