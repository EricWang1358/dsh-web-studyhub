import React, { useEffect, useState } from 'react';
import { Box, Text } from 'ink';
import { Spinner } from '../../components/Badge.js';
import { Modal, modalChildRows, modalContentWidth } from '../../components/Modal.js';
import { SelectList } from '../../components/SelectList.js';
import { TextInput } from '../../components/TextInput.js';
import { useKeyScope } from '../../components/key-dispatcher.js';
import { LAYOUT_CHROME } from '../../components/layout-tokens.js';
import { useStableWindowSize } from '../../components/resize.js';
import { tryAction } from '../../host/sample-actions.js';
import { isPlainKey } from '../../input/global-router.js';
import { t, useTuiStore } from '../../state/store.js';
import { useTheme } from '../../theme/tokens.js';
import type { HostCallResult, HostClient, KeyHint } from '../../types/contracts.js';

interface CatalogResult {
  models: Array<{ id: string; name: string }>;
}

interface OpenAiModelPickerProps {
  host: HostClient;
  baseUrl: string;
  apiKey: string;
  currentModel: string;
  availableWidth: number;
  availableHeight: number;
  onSelect: (id: string) => void;
  onClose: () => void;
}

export function OpenAiModelPicker({ host, baseUrl, apiKey, currentModel, availableWidth, availableHeight, onSelect, onClose }: OpenAiModelPickerProps) {
  const lang = useTuiStore((state) => state.preferences.language);
  const theme = useTheme();
  const { columns, rows } = useStableWindowSize();
  const width = Math.min(66, availableWidth, columns - LAYOUT_CHROME.MODAL_MARGIN_X);
  const inner = modalContentWidth(width);
  const [result, setResult] = useState<HostCallResult<CatalogResult> | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const [filtering, setFiltering] = useState(false);
  const [cursor, setCursor] = useState(-1);

  useEffect(() => {
    const controller = new AbortController();
    void tryAction<CatalogResult>(host, 'desktop.openai.models', {
      openai: { baseUrl, ...(apiKey.trim() ? { apiKey } : {}) },
      signal: controller.signal,
    }).then((reply) => {
      if (!controller.signal.aborted) setResult(reply);
    });
    return () => controller.abort();
  }, [apiKey, attempt, baseUrl, host]);

  const models = result?.ok ? result.value?.models ?? [] : [];
  const canFilter = models.length > 0;
  const height = Math.min(availableHeight, canFilter ? Math.min(20, models.length + 6) : 9);
  const canRetry = result !== null && !canFilter;
  const needle = query.trim().toLowerCase();
  const options = models
    .filter(({ id, name }) => id.toLowerCase().includes(needle) || name.toLowerCase().includes(needle))
    .map(({ id, name }) => ({ value: id, label: id, hint: name !== id ? name : undefined }));
  // Single-provider landing adapted from DSH-TUI v0.20.2's useModelPicker (MIT, chimney).
  // Follow the current model once the async list arrives and keep explicit navigation thereafter.
  const selectedIndex = Math.max(0, cursor < 0 ? options.findIndex((option) => option.value === currentModel) : cursor);

  useKeyScope({
    id: 'settings:openai-model-picker',
    active: !filtering,
    keys: ['/', 'r'],
    onKey: (input, key) => {
      if (!isPlainKey(input, key)) return false;
      if (input === '/' && canFilter) {
        setFiltering(true);
        return true;
      }
      if (input === 'r' && canRetry) {
        setResult(null);
        setAttempt((value) => value + 1);
        return true;
      }
      return false;
    },
  });

  const hints: KeyHint[] = filtering
    ? [{ key: 'Enter', label: t(lang, '筛选', 'Apply filter') }, { key: 'Esc', label: t(lang, '清除', 'Clear') }]
    : [
        ...(options.length ? [{ key: 'Enter', label: t(lang, '选用', 'Select') }] : []),
        ...(canFilter ? [{ key: '/', label: t(lang, '筛选', 'Filter') }] : []),
        ...(canRetry ? [{ key: 'r', label: t(lang, '重试', 'Retry') }] : []),
        { key: 'Esc', label: t(lang, '关闭', 'Close') },
      ];

  return (
    <Modal title={t(lang, '拉取模型列表', 'Fetch model list')} width={width} height={height} onClose={onClose} hints={hints}>
      {result === null ? <Spinner label={t(lang, '正在拉取模型列表', 'Fetching model list')} /> : null}
      {result?.ok === false ? <Text color={theme.error}>{result.error?.message ?? t(lang, '拉取模型列表失败。', 'Could not fetch the model list.')}</Text> : null}
      {result?.ok && !canFilter ? (
        <Text color={theme.muted}>{t(lang, '服务未返回模型。关闭后可以手动填写 Model ID。', 'The provider returned no models. Close to enter a Model ID manually.')}</Text>
      ) : null}
      {canFilter ? (
        <>
          <Box height={1} flexShrink={0}>
            {filtering ? (
              <TextInput
                width={inner - 2}
                value={query}
                prompt="/"
                placeholder={t(lang, '模型 ID 或名称', 'Model ID or name')}
                onChange={(value) => { setQuery(value); setCursor(-1); }}
                onSubmit={() => setFiltering(false)}
                onCancel={() => { setQuery(''); setCursor(-1); setFiltering(false); }}
              />
            ) : (
              <Text color={theme.muted} wrap="truncate-end">
                {t(lang, `${options.length} 个模型`, `${options.length} models`)}{query ? `  / ${query}` : ''}
              </Text>
            )}
          </Box>
          <SelectList
            options={options}
            currentValue={currentModel}
            selectedIndex={selectedIndex}
            onChange={(_option, index) => setCursor(index)}
            onSelect={(option) => onSelect(option.value)}
            isActive={!filtering}
            width={inner}
            maxHeight={Math.max(1, modalChildRows(height, rows, true) - 1)}
            numberShortcuts={false}
            emptyText={t(lang, '没有匹配的模型', 'No matching models')}
          />
        </>
      ) : null}
    </Modal>
  );
}
