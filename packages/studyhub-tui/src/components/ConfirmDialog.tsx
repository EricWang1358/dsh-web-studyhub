import React, { memo, useState, type ReactNode } from 'react';
import { Box, Text } from 'ink';
import { useTheme } from '../theme/tokens.js';
import { t, useTuiStore } from '../state/store.js';
import {
  KEY_LAYER_MODAL,
  KEY_SCOPE_DEPTH_SHELL_OVERLAY,
  KeyScope,
  useKeyScopeDepth,
  useScopeActive,
  useScopedInput,
} from './key-dispatcher.js';
import { Modal } from './Modal.js';
import { ClickableBox } from './mouse.js';

export interface ConfirmDialogProps {
  title: string;
  message: string | ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  alternative?: { key: string; label: string; onSelect: () => void };
  /** Danger styling (error tone confirm). */
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  isActive?: boolean;
  width?: number;
  overlay?: boolean;
}

const ConfirmDialogContent = memo(function ConfirmDialogContent({
  title,
  message,
  confirmLabel,
  cancelLabel,
  alternative,
  danger = false,
  onConfirm,
  onCancel,
  baseActive,
  width = 56,
  overlay = true,
}: Omit<ConfirmDialogProps, 'isActive'> & { baseActive: boolean }) {
  const theme = useTheme();
  const lang = useTuiStore((s) => s.preferences.language);
  const asciiMode = useTuiStore((s) => Boolean(s.preferences.asciiMode));
  const effectiveActive = useScopeActive(baseActive);
  const resolvedConfirm = confirmLabel ?? t(lang, '确认', 'Confirm');
  const resolvedCancel = cancelLabel ?? t(lang, '取消', 'Cancel');
  const [focusedKey, setFocusedKey] = useState(danger ? 'n' : 'y');
  const buttons = [
    { key: 'n', label: resolvedCancel, color: theme.muted, onSelect: onCancel },
    ...(alternative ? [{ ...alternative, color: theme.primary }] : []),
    { key: 'y', label: resolvedConfirm, color: danger ? theme.error : theme.primary, onSelect: onConfirm },
  ];
  const focusIndex = Math.max(0, buttons.findIndex((button) => button.key === focusedKey));
  const keyDepth = useKeyScopeDepth();
  useScopedInput(
    (input, key) => {
      const button = !key.ctrl && !key.meta && buttons.find((item) => item.key === input.toLowerCase());
      if (button) {
        button.onSelect();
        return true;
      }
      if (key.leftArrow || key.rightArrow || key.tab || input === 'h' || input === 'l') {
        const direction = key.leftArrow || (key.tab && key.shift) || input === 'h' ? -1 : 1;
        setFocusedKey(buttons[(focusIndex + direction + buttons.length) % buttons.length].key);
        return true;
      }
      if (key.return) {
        buttons[focusIndex].onSelect();
        return true;
      }
      return false;
    },
    { isActive: effectiveActive, layer: KEY_LAYER_MODAL, depth: keyDepth, id: 'ConfirmDialog' },
  );
  const dialogHints = alternative
    ? [
        { key: 'Esc', label: resolvedCancel },
        { key: 'Tab', label: t(lang, '切换按钮', 'Switch') },
        { key: 'Enter', label: t(lang, '执行', 'Run') },
      ]
    : [
        { key: 'y/Enter', label: resolvedConfirm },
        { key: 'n/Esc', label: resolvedCancel },
        { key: 'Tab', label: t(lang, '切换按钮', 'Switch') },
      ];
  return (
    <Modal title={title} icon={danger ? (asciiMode ? '!' : '▲') : '?'} tone={danger ? 'error' : 'primary'} width={width} onClose={onCancel} isActive={effectiveActive} overlay={overlay} hints={dialogHints}>
      <Box marginY={1} flexDirection="column">
        {typeof message === 'string' ? <Text color={theme.text}>{message}</Text> : message}
      </Box>
      <Box justifyContent="flex-end" columnGap={2} flexWrap="wrap">
        {buttons.map(({ key, label, color, onSelect }, index) => {
          const focused = index === focusIndex;
          return (
            <ClickableBox key={key} onClick={onSelect} clickActive={effectiveActive}>
              <Text backgroundColor={focused ? color : theme.bg} color={focused ? (theme.dark ? theme.bg : '#ffffff') : color} bold={focused}>
                {` ${label} (${key}) `}
              </Text>
            </ClickableBox>
          );
        })}
      </Box>
    </Modal>
  );
});

/** y / Enter = confirm (when focused), n / Esc = cancel, ←/→/Tab switch buttons. */
export const ConfirmDialog = memo(function ConfirmDialog({
  isActive = true,
  ...rest
}: ConfirmDialogProps) {
  const parentDepth = useKeyScopeDepth();
  const isShellLevel = parentDepth >= KEY_SCOPE_DEPTH_SHELL_OVERLAY;
  const shellOverlay = useTuiStore(
    (s) => s.commandPaletteOpen || s.helpOpen || s.coursePickerOpen || s.inboxOpen || s.notificationHistoryOpen,
  );
  // Page-level ConfirmDialogs defer to shell overlays (both via LIFO depth stack and store flag for standalone tests);
  // Shell-level dialogs (e.g. AppShell Quit ConfirmDialog at KEY_SCOPE_DEPTH_QUIT_CONFIRM) stay active above Help/Palette.
  const baseActive = isActive && (isShellLevel || !shellOverlay);
  return (
    <KeyScope id="ConfirmDialog" opaque active={baseActive}>
      <ConfirmDialogContent {...rest} baseActive={baseActive} />
    </KeyScope>
  );
});
