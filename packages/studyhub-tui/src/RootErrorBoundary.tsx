/**
 * Top-level React ErrorBoundary wrapping StudyHub TUI root bootstrap (#2014).
 * Tracks `hasError: boolean` so falsy throws (`""`, `0`, `null`, `undefined`, `false`)
 * and null-prototype objects render a clean bilingual recovery screen instead of
 * blanking or crashing out of Ink.
 */
import React, { Component, type ReactNode } from 'react';
import { Box, Text } from 'ink';
import { KEY_LAYER_SYSTEM } from './input/dispatcher.js';
import { useKeyScope } from './input/hooks.js';
import type { UiLanguage } from './types/contracts.js';
import { t, useTuiStore } from './state/store.js';
import { formatRuntimeError, formatStartupFailureMessage } from './runtime-errors.js';

export interface StartupFailureBannerProps {
  reason: unknown;
  lang?: UiLanguage;
  asciiMode?: boolean;
}

export function StartupFailureBanner({ reason, lang, asciiMode }: StartupFailureBannerProps) {
  const storeLang = useTuiStore((s) => s.preferences.language);
  const storeAscii = useTuiStore((s) => Boolean(s.preferences.asciiMode));
  const startupFailure = formatStartupFailureMessage(
    reason,
    lang ?? storeLang,
    asciiMode ?? storeAscii,
  );

  return (
    <Box flexDirection="column" padding={1}>
      <Text color="red" bold>{`${startupFailure.title}: ${startupFailure.detail}`}</Text>
      <Text dimColor>{startupFailure.hint}</Text>
    </Box>
  );
}

export interface RootErrorBoundaryProps {
  lang?: UiLanguage;
  asciiMode?: boolean;
  onExit?: () => void;
  onRetry?: () => void;
  children?: ReactNode;
}

interface RootErrorBoundaryState {
  hasError: boolean;
  error: unknown;
  resetKey: number;
}

export class RootErrorBoundary extends Component<RootErrorBoundaryProps, RootErrorBoundaryState> {
  override state: RootErrorBoundaryState = {
    hasError: false,
    error: null,
    resetKey: 0,
  };

  static getDerivedStateFromError(error: unknown): Partial<RootErrorBoundaryState> {
    return { hasError: true, error };
  }

  private handleRetry = () => {
    this.setState((prev) => ({
      hasError: false,
      error: null,
      resetKey: prev.resetKey + 1,
    }));
    this.props.onRetry?.();
  };

  override render(): ReactNode {
    if (!this.state.hasError) {
      return <React.Fragment key={this.state.resetKey}>{this.props.children}</React.Fragment>;
    }
    return (
      <RootCrashFallback
        error={this.state.error}
        lang={this.props.lang}
        asciiMode={this.props.asciiMode}
        onRetry={this.handleRetry}
        onExit={this.props.onExit}
      />
    );
  }
}

function RootCrashFallback({
  error,
  lang,
  asciiMode,
  onRetry,
  onExit,
}: {
  error: unknown;
  lang?: UiLanguage;
  asciiMode?: boolean;
  onRetry: () => void;
  onExit?: () => void;
}) {
  const storeLang = useTuiStore((s) => s.preferences.language);
  const storeAscii = useTuiStore((s) => Boolean(s.preferences.asciiMode));
  const resolvedLang = lang ?? storeLang;
  const resolvedAscii = asciiMode ?? storeAscii;

  useKeyScope({
    id: 'RootErrorBoundary:crash-fallback',
    layer: KEY_LAYER_SYSTEM,
    active: true,
    onKey: (input, key) => {
      if (key.ctrl && (input === 'c' || input === 'C')) {
        onExit?.();
        return true;
      }
      if (!key.ctrl && !key.meta && (input === 'r' || input === 'R')) {
        onRetry();
        return true;
      }
      return false;
    },
  });

  const summary = formatRuntimeError(error, {
    maxLength: 240,
    ascii: resolvedAscii,
    fallback: t(resolvedLang, '未知应用渲染错误', 'Unknown application rendering error'),
  });

  const marker = resolvedAscii ? '!' : '▲';

  return (
    <Box flexDirection="column" padding={1}>
      <Text color="red" bold>
        {`${marker} ${t(resolvedLang, 'StudyHub TUI 渲染异常', 'StudyHub TUI Crash Recovery')}`}
      </Text>
      <Box marginTop={1}>
        <Text color="red">{summary}</Text>
      </Box>
      <Box marginTop={1}>
        <Text dimColor>
          {t(
            resolvedLang,
            '按 [r] 重试界面，或按 Ctrl+C 安全退出。',
            'Press [r] to retry, or Ctrl+C to exit safely.',
          )}
        </Text>
      </Box>
    </Box>
  );
}
