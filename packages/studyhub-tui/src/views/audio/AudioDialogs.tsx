import React, { memo } from 'react';
import { Box, Text, type Key } from 'ink';
import { KEY_LAYER_MODAL } from '../../input/dispatcher.js';
import { KeyScope, useKeyScope } from '../../input/hooks.js';
import type { UiLanguage } from '../../types/contracts.js';
import { t } from '../../state/store.js';
import { Badge, Spinner } from '../../components/Badge.js';
import { ConfirmDialog } from '../../components/ConfirmDialog.js';
import { Modal, modalContentWidth } from '../../components/Modal.js';
import { TextInput } from '../../components/TextInput.js';
import { truncateDisplay } from '../../render/cjk.js';
import type { ThemeTokens } from '../../theme/tokens.js';
import { PROVIDERS } from './audio-model.js';
import type { AudioKeyState, AudioOverlay, AudioSettingsInfo, ImportField, SubtitleField } from './audio-model.js';

const AudioOverlayHotkeys = memo(function AudioOverlayHotkeys({
  id,
  isActive,
  onKey,
}: {
  id: string;
  isActive: boolean;
  onKey: (input: string, key: Key) => boolean;
}) {
  useKeyScope({ id, active: isActive, layer: KEY_LAYER_MODAL, onKey });
  return null;
});

interface AudioDialogsProps {
  isActive: boolean;
  theme: ThemeTokens;
  lang: UiLanguage;
  asciiMode: boolean;
  audioSettings: AudioSettingsInfo | null;
  overlay: AudioOverlay;
  setOverlay: (next: AudioOverlay) => void;
  confirmReview: { sourceId: string; title: string; pending: number } | null;
  setConfirmReview: (next: null) => void;
  busy: boolean;
  importField: ImportField;
  setImportField: (next: ImportField) => void;
  audioPath: string;
  setAudioPath: (next: string) => void;
  audioTitle: string;
  setAudioTitle: (next: string) => void;
  audioCourse: string;
  setAudioCourse: (next: string) => void;
  pathMatches: string[];
  subtitleField: SubtitleField;
  setSubtitleField: (next: SubtitleField) => void;
  subtitlePath: string;
  setSubtitlePath: (next: string) => void;
  subtitleCourse: string;
  setSubtitleCourse: (next: string) => void;
  subtitleMatches: string[];
  setProviderIdx: React.Dispatch<React.SetStateAction<number>>;
  providerIdx: number;
  apiKeyInput: string;
  setApiKeyInput: (next: string) => void;
  testReport: Record<string, { ok?: boolean; message?: string }> | null;
  handleTabComplete: (val: string) => string | undefined;
  handleSubtitleTabComplete: (val: string) => string | undefined;
  handleImportSubmit: () => Promise<void>;
  handleSubtitleSubmit: () => Promise<void>;
  handleSaveKey: () => Promise<void>;
  handleTestProviders: () => Promise<void>;
  handleStartReview: (sourceId: string) => Promise<void>;
}

export function AudioDialogs({
  isActive, theme, lang, asciiMode, audioSettings, overlay, setOverlay, confirmReview, setConfirmReview,
  busy, importField, setImportField, audioPath, setAudioPath, audioTitle, setAudioTitle, audioCourse,
  setAudioCourse, pathMatches, subtitleField, setSubtitleField, subtitlePath, setSubtitlePath,
  subtitleCourse, setSubtitleCourse, subtitleMatches, setProviderIdx, providerIdx, apiKeyInput,
  setApiKeyInput, testReport, handleTabComplete, handleSubtitleTabComplete, handleImportSubmit,
  handleSubtitleSubmit, handleSaveKey, handleTestProviders, handleStartReview,
}: AudioDialogsProps) {
  const ell = asciiMode ? '...' : '…';
  return (
    <>
      {/* Import Audio Modal */}
      {overlay === 'import' ? (
        <KeyScope id="audio:import" opaque>
          <AudioOverlayHotkeys
            id="AudioView:import"
            isActive={isActive}
            onKey={(input, key) => {
              const order: ImportField[] = ['path', 'title', 'course'];
              const idx = order.indexOf(importField);
              if (key.downArrow || (key.ctrl && input === 'n')) {
                setImportField(order[(idx + 1) % order.length]);
                return true;
              }
              if (key.upArrow || (key.ctrl && input === 'p')) {
                setImportField(order[(idx - 1 + order.length) % order.length]);
                return true;
              }
              if (key.ctrl && input === 's') {
                void handleImportSubmit();
                return true;
              }
              return false;
            }}
          />
          <Modal
            title={t(lang, '导入本地音频转写', 'Import Local Audio')}
            subtitle={asciiMode ? '.mp3 / .wav / .m4a / .ogg / .flac' : '.mp3 · .wav · .m4a · .ogg · .flac'}
            icon={asciiMode ? '>' : '♪'}
            width={72}
            isActive={isActive}
            onClose={() => setOverlay('none')}
            hints={[
              { key: 'Tab', label: t(lang, '路径补全', 'Complete') },
              { key: asciiMode ? 'Up/Down' : '↑/↓', label: t(lang, '切换字段', 'Field') },
              { key: 'Ctrl+S', label: t(lang, '开始转写', 'Transcribe') },
              { key: 'Esc', label: t(lang, '取消', 'Cancel') },
            ]}
          >
            <Text color={importField === 'path' ? theme.primary : theme.muted} bold={importField === 'path'}>
              {t(lang, '音频文件路径 (支持 ~, /, \\, C:\\...):', 'Audio file path (supports ~, /, \\, C:\\...):')}
            </Text>
            <TextInput
              value={audioPath}
              onChange={setAudioPath}
              onTab={handleTabComplete}
              onSubmit={() => void handleImportSubmit()}
              onCancel={() => setOverlay('none')}
              placeholder={process.platform === 'win32' ? 'C:\\Users\\...\\lecture.mp3' : '~/Downloads/lecture.mp3'}
              width={modalContentWidth(72) - 4}
              isActive={isActive && !busy && importField === 'path'}
              prompt={asciiMode ? '>' : '›'}
            />
            {pathMatches.length > 0 && importField === 'path' ? (
              <Text color={theme.dim}>{`${t(lang, '候选:', 'Matches:')} ${pathMatches.join('  ')}`}</Text>
            ) : null}

            <Box marginTop={1}>
              <Text color={importField === 'title' ? theme.primary : theme.muted} bold={importField === 'title'}>
                {t(lang, '标题 (可选):', 'Title (optional):')}
              </Text>
            </Box>
            <TextInput
              value={audioTitle}
              onChange={setAudioTitle}
              onSubmit={() => void handleImportSubmit()}
              onCancel={() => setOverlay('none')}
              width={modalContentWidth(72) - 4}
              isActive={isActive && !busy && importField === 'title'}
              prompt={asciiMode ? '>' : '›'}
            />

            <Box marginTop={1}>
              <Text color={importField === 'course' ? theme.primary : theme.muted} bold={importField === 'course'}>
                {t(lang, '课程归属 (可选):', 'Course (optional):')}
              </Text>
            </Box>
            <TextInput
              value={audioCourse}
              onChange={setAudioCourse}
              onSubmit={() => void handleImportSubmit()}
              onCancel={() => setOverlay('none')}
              width={modalContentWidth(72) - 4}
              isActive={isActive && !busy && importField === 'course'}
              prompt={asciiMode ? '>' : '›'}
            />

            {busy ? (
              <Box marginTop={1}>
                <Spinner label={asciiMode ? t(lang, '正在提交转写任务...', 'Submitting transcription...') : t(lang, '正在提交转写任务…', 'Submitting transcription…')} />
              </Box>
            ) : null}
          </Modal>
        </KeyScope>
      ) : null}

      {/* Import Subtitle Modal */}
      {overlay === 'subtitle' ? (
        <KeyScope id="audio:subtitle" opaque>
          <AudioOverlayHotkeys
            id="AudioView:subtitle"
            isActive={isActive}
            onKey={(input, key) => {
              const order: SubtitleField[] = ['path', 'course'];
              const idx = order.indexOf(subtitleField);
              if (key.downArrow || (key.ctrl && input === 'n')) {
                setSubtitleField(order[(idx + 1) % order.length]);
                return true;
              }
              if (key.upArrow || (key.ctrl && input === 'p')) {
                setSubtitleField(order[(idx - 1 + order.length) % order.length]);
                return true;
              }
              if (key.ctrl && input === 's') {
                void handleSubtitleSubmit();
                return true;
              }
              return false;
            }}
          />
          <Modal
            title={t(lang, '导入字幕文件校对', 'Import Subtitle File')}
            subtitle={asciiMode ? '.srt / .vtt / .txt / .json' : '.srt · .vtt · .txt · .json'}
            icon={asciiMode ? '>' : '♪'}
            width={72}
            isActive={isActive}
            onClose={() => setOverlay('none')}
            hints={[
              { key: 'Tab', label: t(lang, '路径补全', 'Complete') },
              { key: asciiMode ? 'Up/Down' : '↑/↓', label: t(lang, '切换字段', 'Field') },
              { key: 'Ctrl+S', label: t(lang, '导入字幕', 'Import') },
              { key: 'Esc', label: t(lang, '取消', 'Cancel') },
            ]}
          >
            <Text color={subtitleField === 'path' ? theme.primary : theme.muted} bold={subtitleField === 'path'}>
              {t(lang, '字幕文件路径 (.srt / .vtt / .txt):', 'Subtitle file path (.srt / .vtt / .txt):')}
            </Text>
            <TextInput
              value={subtitlePath}
              onChange={setSubtitlePath}
              onTab={handleSubtitleTabComplete}
              onSubmit={() => void handleSubtitleSubmit()}
              onCancel={() => setOverlay('none')}
              placeholder={process.platform === 'win32' ? 'C:\\Users\\...\\lecture.srt' : '~/Downloads/lecture.srt'}
              width={modalContentWidth(72) - 4}
              isActive={isActive && !busy && subtitleField === 'path'}
              prompt={asciiMode ? '>' : '›'}
            />
            {subtitleMatches.length > 0 && subtitleField === 'path' ? (
              <Text color={theme.dim}>{`${t(lang, '候选:', 'Matches:')} ${subtitleMatches.join('  ')}`}</Text>
            ) : null}

            <Box marginTop={1}>
              <Text color={subtitleField === 'course' ? theme.primary : theme.muted} bold={subtitleField === 'course'}>
                {t(lang, '课程归属 (可选):', 'Course (optional):')}
              </Text>
            </Box>
            <TextInput
              value={subtitleCourse}
              onChange={setSubtitleCourse}
              onSubmit={() => void handleSubtitleSubmit()}
              onCancel={() => setOverlay('none')}
              width={modalContentWidth(72) - 4}
              isActive={isActive && !busy && subtitleField === 'course'}
              prompt={asciiMode ? '>' : '›'}
            />

            {busy ? (
              <Box marginTop={1}>
                <Spinner label={asciiMode ? t(lang, '正在导入字幕...', 'Importing subtitles...') : t(lang, '正在导入字幕…', 'Importing subtitles…')} />
              </Box>
            ) : null}
          </Modal>
        </KeyScope>
      ) : null}

      {/* Audio Provider Settings Modal */}
      {overlay === 'settings' ? (
        <KeyScope id="audio:settings" opaque>
          <AudioOverlayHotkeys
            id="AudioView:settings"
            isActive={isActive}
            onKey={(input, key) => {
              if (key.upArrow) {
                setProviderIdx((i) => (i - 1 + PROVIDERS.length) % PROVIDERS.length);
                return true;
              }
              if (key.downArrow) {
                setProviderIdx((i) => (i + 1) % PROVIDERS.length);
                return true;
              }
              if (key.ctrl && input === 't') {
                void handleTestProviders();
                return true;
              }
              return false;
            }}
          />
          <Modal
            title={t(lang, '音频转写服务配置', 'Audio Transcription Providers')}
            width={72}
            isActive={isActive}
            onClose={() => setOverlay('none')}
            hints={[
              { key: asciiMode ? 'Up/Down' : '↑/↓', label: t(lang, '选择服务商', 'Provider') },
              { key: 'Enter', label: t(lang, '保存密钥', 'Save Key') },
              { key: 'Ctrl+T', label: t(lang, '测试连通', 'Test') },
              { key: 'Esc', label: t(lang, '关闭', 'Close') },
            ]}
          >
            <Box flexDirection="column" marginBottom={1}>
              {PROVIDERS.map((p, idx) => {
                const active = idx === providerIdx;
                const info = audioSettings?.[p.field] as AudioKeyState | undefined;
                const testRes = testReport?.[p.tier];
                return (
                  <Box key={p.field} flexDirection="row" alignItems="center">
                    <Text color={active ? theme.primary : theme.muted}>{active ? (asciiMode ? '> ' : '▸ ') : '  '}</Text>
                    <Text color={theme.text} bold={active}>{p.label}</Text>
                    <Text> </Text>
                    <Badge
                      label={info?.set ? `${t(lang, '已配置', 'Set')}${info.hint ? ` ${info.hint}` : ''}` : t(lang, '未配置', 'Unset')}
                      tone={info?.set ? 'success' : 'muted'}
                      variant="soft"
                    />
                    {testRes ? (
                      <Text color={testRes.ok ? theme.success : theme.error}>
                        {`${asciiMode ? ' | ' : ' · '}${testRes.ok ? 'OK' : testRes.message || 'Failed'}`}
                      </Text>
                    ) : null}
                  </Box>
                );
              })}
            </Box>

            <Text color={theme.primary} bold>
              {`${t(lang, '设置密钥', 'Set API Key')} (${PROVIDERS[providerIdx]?.label}):`}
            </Text>
            <TextInput
              value={apiKeyInput}
              onChange={setApiKeyInput}
              onSubmit={() => void handleSaveKey()}
              onCancel={() => setOverlay('none')}
              mask
              placeholder={t(lang, '输入 API Key (留空回车可清除)', 'Enter API key (blank + Enter to clear)')}
              width={modalContentWidth(72) - 4}
              isActive={isActive && !busy}
              prompt={asciiMode ? '>' : '›'}
            />
          </Modal>
        </KeyScope>
      ) : null}

      {/* P2 Quota Guard ConfirmDialog for AI Transcript Corrections Review ([c]) */}
      {confirmReview ? (
        <KeyScope id="audio:confirm-review" opaque>
          <ConfirmDialog
            title={t(lang, 'AI 复核转写存疑处', 'AI Review Uncertain Corrections')}
            message={t(
              lang,
              `将为「${truncateDisplay(confirmReview.title, 36, ell)}」调用已配置的文本模型，在后台任务中复核 ${confirmReview.pending} 处存疑项。确认继续吗？`,
              `Will invoke the configured text model in a background job to review ${confirmReview.pending} uncertain item(s) for "${truncateDisplay(confirmReview.title, 36, ell)}". Continue?`,
            )}
            confirmLabel={t(lang, '开始复核', 'Start Review')}
            cancelLabel={t(lang, '取消', 'Cancel')}
            width={60}
            isActive={isActive && overlay === 'none'}
            onConfirm={() => {
              const target = confirmReview;
              setConfirmReview(null);
              void handleStartReview(target.sourceId);
            }}
            onCancel={() => setConfirmReview(null)}
          />
        </KeyScope>
      ) : null}
    </>
  );
}
