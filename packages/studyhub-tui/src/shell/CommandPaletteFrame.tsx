import React, { type ReactNode } from 'react';
import { Box } from 'ink';
import { Modal } from '../components/Modal.js';
import { TextInput } from '../components/TextInput.js';
import { useStableWindowSize } from '../components/resize.js';
import { t, useTuiStore } from '../state/store.js';

export function useCommandPaletteSize() {
  const { columns, rows } = useStableWindowSize();
  return { width: Math.min(84, Math.max(40, columns - 8)), listRows: Math.max(3, Math.min(13, rows - 11)) };
}

interface CommandPaletteFrameProps {
  width: number;
  subtitle: string;
  query: string;
  isActive: boolean;
  onChange: (query: string) => void;
  onClose: () => void;
  onSubmit?: () => void;
  children: ReactNode;
}

export function CommandPaletteFrame({
  width, subtitle, query, isActive, onChange, onClose, onSubmit, children,
}: CommandPaletteFrameProps) {
  const lang = useTuiStore((state) => state.preferences.language);
  const asciiMode = useTuiStore((state) => Boolean(state.preferences.asciiMode));
  const ell = asciiMode ? '...' : '…';
  return (
    <Modal
      title={t(lang, '命令面板', 'Command Palette')}
      icon={asciiMode ? '>' : '⌘'}
      subtitle={subtitle}
      width={width}
      onClose={onClose}
      isActive={isActive}
      hints={[
        ...(onSubmit ? [
          { key: asciiMode ? 'Up/Dn' : '↑↓', label: t(lang, '选择', 'Select') },
          { key: 'Enter', label: t(lang, '执行', 'Run') },
        ] : []),
        { key: 'Esc', label: t(lang, '关闭', 'Close') },
      ]}
    >
      <Box height={1} flexShrink={0}>
        <TextInput
          value={query}
          onChange={onChange}
          onSubmit={onSubmit}
          onCancel={onClose}
          isActive={isActive}
          prompt={asciiMode ? '>' : '›'}
          width={width - 8}
          placeholder={t(
            lang,
            `搜索页面、课程、题组、资料、笔记，或输入 / 命令${ell}`,
            `Search pages, courses, decks, sources, notes, or / commands${ell}`,
          )}
        />
      </Box>
      {children}
    </Modal>
  );
}
