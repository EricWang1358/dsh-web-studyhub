import React, { Suspense, lazy, useState, type ComponentType } from 'react';
import { Box } from 'ink';
import type { CommandPaletteItem, HostClient } from '../types/contracts.js';
import { t, useTuiStore } from '../state/store.js';
import type { CommandPaletteProps } from './CommandPalette.js';
import { CommandPaletteFrame, useCommandPaletteSize } from './CommandPaletteFrame.js';

const DefaultCommandPalette = lazy(() =>
  import('./CommandPalette.js').then((m) => ({ default: m.CommandPalette })),
);

export interface CommandPaletteOverlayProps {
  host: HostClient;
  extraCommands?: readonly CommandPaletteItem[];
  /** Optional lazy/resolved CommandPalette component (passed from AppShell so its split chunk stays reachable from App.mjs). */
  PaletteComponent?: ComponentType<CommandPaletteProps>;
}

/** Lazy-loaded command palette overlay wrapping `CommandPaletteFrame` + `CommandPalette` so cold start never pulls `TextInput`. */
export function CommandPaletteOverlay({
  host,
  extraCommands,
  PaletteComponent = DefaultCommandPalette,
}: CommandPaletteOverlayProps) {
  const [query, setQuery] = useState('');
  const lang = useTuiStore((s) => s.preferences.language);
  const { width, listRows } = useCommandPaletteSize();
  const onClose = () => useTuiStore.getState().setCommandPaletteOpen(false);
  return (
    <Suspense
      fallback={
        <CommandPaletteFrame
          width={width}
          subtitle={t(lang, '正在加载', 'Loading')}
          query={query}
          isActive
          onChange={setQuery}
          onClose={onClose}
        >
          <Box height={listRows + 2} />
        </CommandPaletteFrame>
      }
    >
      <PaletteComponent host={host} isActive onClose={onClose} extraCommands={extraCommands} initialQuery={query} />
    </Suspense>
  );
}
