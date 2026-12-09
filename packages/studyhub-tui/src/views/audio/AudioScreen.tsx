import React from 'react';
import { Box, Text } from 'ink';
import { KeyScope } from '../../input/hooks.js';
import type { UiLanguage } from '../../types/contracts.js';
import { t } from '../../state/store.js';
import { Badge, EmptyState, Spinner, StatusPill } from '../../components/Badge.js';
import { Panel } from '../../components/Panel.js';
import { ScrollArea } from '../../components/ScrollArea.js';
import { SplitPane } from '../../components/SplitPane.js';
import { TextInput } from '../../components/TextInput.js';
import { VirtualList } from '../../components/VirtualList.js';
import { LAYOUT_BP, computeFilterBarLayout } from '../../components/layout-tokens.js';
import { truncateDisplay } from '../../render/cjk.js';
import type { ThemeTokens } from '../../theme/tokens.js';
import { formatPreflightLine, formatUsageLine, jobPillStatus } from './audio-model.js';
import type { AudioJobItem, AudioPreflightInfo, AudioResultItem, AudioUsageInfo, LeftListItem, PendingCorrectionsSummary } from './audio-model.js';

interface AudioScreenProps {
  width: number;
  height: number;
  isActive: boolean;
  theme: ThemeTokens;
  lang: UiLanguage;
  asciiMode: boolean;
  preflight: AudioPreflightInfo | null;
  usage: AudioUsageInfo | null;
  results: AudioResultItem[];
  resultsError: string | null;
  filterQuery: string;
  setFilterQuery: (query: string) => void;
  filterEditing: boolean;
  setFilterEditing: (editing: boolean) => void;
  setSelectedIndex: (index: number) => void;
  selectedIndex: number;
  activePane: 'left' | 'right';
  setActivePane: (pane: 'left' | 'right') => void;
  activeTranscript: { id: string; text: string; detail?: AudioResultItem | null };
  detailError: { id: string; message: string } | null;
  loadingDetailId: string | null;
  loadingList: boolean;
  audioJobs: AudioJobItem[];
  normalizedFilter: string;
  filteredResults: AudioResultItem[];
  leftItems: LeftListItem[];
  selectedJob: AudioJobItem | undefined;
  selectedResult: AudioResultItem | undefined;
  correctionsSummary: PendingCorrectionsSummary;
  configuredProviders: string[];
  pageActive: boolean;
  children: React.ReactNode;
}

export function AudioScreen({
  width, height, isActive, theme, lang, asciiMode, preflight, usage, results, resultsError, filterQuery,
  setFilterQuery, filterEditing, setFilterEditing, setSelectedIndex, selectedIndex, activePane,
  setActivePane, activeTranscript, detailError, loadingDetailId, loadingList, audioJobs, normalizedFilter,
  filteredResults, leftItems, selectedJob, selectedResult, correctionsSummary, configuredProviders,
  pageActive, children,
}: AudioScreenProps) {
  const narrowBar = width < LAYOUT_BP.NARROW;
  const bannerH = 2;
  const diagH = 4;
  const showFilterBar = filterEditing || filterQuery.length > 0;
  const filterBarH = showFilterBar ? 1 : 0;
  const splitH = Math.max(4, height - bannerH - diagH - filterBarH);
  const ell = asciiMode ? '...' : '…';
  const diagInnerW = Math.max(10, width - 4);
  const preflightLine = truncateDisplay(formatPreflightLine(preflight, lang, asciiMode), diagInnerW, ell);
  const usageLine = truncateDisplay(formatUsageLine(usage, lang, asciiMode), diagInnerW, ell);
  const filterBadge = `[${filterEditing ? t(lang, '筛选', 'Filter') : t(lang, '已筛选', 'Filtered')} ${filteredResults.length}/${results.length}] `;
  const { rightHint: filterRightHint, inputWidth: filterInputW } = computeFilterBarLayout(width, filterBadge, lang, filterEditing);

  return (
    <Box flexDirection="column" width={width} height={height}>
      {/* Top Status Banner */}
      <Box height={bannerH} width={width} paddingX={1} flexDirection="column">
        <Box flexDirection="row" alignItems="center" width={Math.max(10, width - 2)}>
          <Box flexShrink={0}>
            <Text bold color={theme.primary} wrap={asciiMode ? undefined : 'truncate-end'}>
              {narrowBar
                ? asciiMode
                  ? t(lang, '> 音频转写', '> Audio')
                  : t(lang, '♪ 音频转写', '♪ Audio')
                : asciiMode
                  ? t(lang, '> 音频转写工作台', '> Audio Transcription')
                  : t(lang, '♪ 音频转写工作台', '♪ Audio Transcription')}
            </Text>
          </Box>
          <Text> </Text>
          <Box flexShrink={0}>
            <StatusPill
              label={
                configuredProviders.length > 0
                  ? configuredProviders.join(asciiMode ? ' | ' : ' · ')
                  : t(lang, '未配置密钥', 'No key')
              }
              status={configuredProviders.length > 0 ? 'ok' : 'warn'}
            />
          </Box>
          <Box flexGrow={1} />
          {!narrowBar ? (
            <Box flexShrink={1} overflow="hidden">
              <Text color={theme.dim} wrap={asciiMode ? undefined : 'truncate-end'}>
                {t(
                  lang,
                  '[i] 音频  [u] 字幕  [p] 预检  [c] 复核  [R] 重试  [s] 密钥',
                  '[i] Audio  [u] Sub  [p] Check  [c] Review  [R] Retry  [s] Keys',
                )}
              </Text>
            </Box>
          ) : null}
        </Box>
        <Text color={theme.dim} wrap={asciiMode ? undefined : 'truncate-end'}>
          {truncateDisplay(
            t(
              lang,
              '说明：实时麦克风录音需要桌面/浏览器音频捕获，纯终端模式已禁用；可导入本地录音或字幕文件。',
              'Note: Live mic capture is disabled in terminal mode. Import local audio or subtitle files below.',
            ),
            Math.max(10, width - 2),
            ell,
          )}
        </Text>
      </Box>

      {/* Compact Diagnostics & Quota Section */}
      <Panel
        title={t(lang, '诊断与配额', 'Diagnostics & Quota')}
        subtitle={
          preflight
            ? preflight.transcription
              ? t(lang, '[p] 就绪', '[p] Ready')
              : t(lang, '[p] 待配置', '[p] Setup')
            : t(lang, '[p] 预检', '[p] Check')
        }
        tone={preflight ? (preflight.transcription ? 'success' : 'warning') : undefined}
        width={width}
        height={diagH}
      >
        <Text color={preflight?.transcription ? theme.text : theme.warning}>{preflightLine}</Text>
        <Text color={theme.muted}>{usageLine}</Text>
      </Panel>

      {/* Inline Live Filter Bar ([/]) */}
      {showFilterBar ? (
        <KeyScope id="audio:filter" opaque active={isActive && filterEditing}>
          <Box height={1} width={width} backgroundColor={theme.surface} overflow="hidden" paddingX={1}>
            <Text color={filterEditing ? theme.primary : theme.accent} bold>
              {filterBadge}
            </Text>
            <Box flexGrow={1} overflow="hidden">
              <TextInput
                value={filterQuery}
                onChange={(val) => {
                  setFilterQuery(val);
                  setSelectedIndex(0);
                }}
                onSubmit={(val) => {
                  if (!val.trim()) setFilterQuery('');
                  setFilterEditing(false);
                }}
                onCancel={() => {
                  setFilterQuery('');
                  setFilterEditing(false);
                  setSelectedIndex(0);
                }}
                isActive={isActive && filterEditing}
                width={filterInputW}
                prompt="/"
                placeholder={t(lang, `标题/课程/文件名/正文${ell}`, `title/course/file/text${ell}`)}
                maxLength={120}
              />
            </Box>
            {filterRightHint ? (
              <Text color={theme.dim} wrap="truncate">
                {filterRightHint}
              </Text>
            ) : null}
          </Box>
        </KeyScope>
      ) : null}

      {/* Main SplitPane */}
      <Box height={splitH} width={width}>
        <SplitPane
          width={width}
          height={splitH}
          leftWidth={0.42}
          activePane={activePane}
          leftLabel={t(lang, '转写文稿', 'Transcripts')}
          rightLabel={t(lang, '正文预览', 'Transcript Text')}
          left={({ width: lw, height: lh }) => (
            <Panel
              title={
                audioJobs.length > 0
                  ? t(lang, '音频任务与转写稿', 'Audio Jobs & Transcripts')
                  : t(lang, '已完成转写稿', 'Completed Transcripts')
              }
              badge={normalizedFilter ? `${filteredResults.length}/${results.length}` : leftItems.length}
              width={lw}
              height={lh}
              focused={pageActive && activePane === 'left'}
            >
              {loadingList ? (
                <Spinner label={asciiMode ? t(lang, '加载转写记录...', 'Loading transcripts...') : t(lang, '加载转写记录…', 'Loading transcripts…')} />
              ) : leftItems.length === 0 ? (
                resultsError && !normalizedFilter ? (
                  <EmptyState
                    icon={asciiMode ? '!' : '▲'}
                    title={t(lang, '加载音频转写记录失败', 'Failed to load transcripts')}
                    hint={truncateDisplay(
                      `${resultsError} — ${t(lang, '按 [Ctrl+R] 重试', 'Press [Ctrl+R] to retry')}`,
                      Math.max(20, (lw - 4) * 2),
                      ell,
                    )}
                    actions={[{ key: 'Ctrl+R', label: t(lang, '重试', 'Retry') }]}
                    width={Math.max(12, lw - 4)}
                    height={Math.max(4, lh - 2)}
                  />
                ) : normalizedFilter ? (
                  <EmptyState
                    title={t(lang, '无匹配的音频转写记录', 'No matching transcripts')}
                    hint={t(lang, '按 [Esc] 清除筛选，或按 [/] 修改关键词', 'Press [Esc] to clear filter or [/] to edit')}
                    width={Math.max(12, lw - 4)}
                    height={Math.max(4, lh - 2)}
                  />
                ) : (
                  <EmptyState
                    title={
                      configuredProviders.length > 0 || preflight?.transcription
                        ? t(lang, '暂无音频转写记录', 'No transcripts yet')
                        : t(lang, '暂无记录（未配置转写服务）', 'No transcripts (provider unset)')
                    }
                    hint={
                      configuredProviders.length > 0 || preflight?.transcription
                        ? t(
                            lang,
                            '转写服务已就绪：按 [i] 导入音频或 [u] 导入字幕',
                            'Ready: press [i] for audio or [u] for subtitles',
                          )
                        : t(
                            lang,
                            '按 [s] 配置转写服务，或按 [u] 直接导入字幕',
                            'Press [s] to configure providers or [u] for subtitles',
                          )
                    }
                    actions={
                      configuredProviders.length > 0 || preflight?.transcription
                        ? [
                            { key: 'i', label: t(lang, '导入音频', 'Audio') },
                            { key: 'u', label: t(lang, '导入字幕', 'Subtitles') },
                          ]
                        : [
                            { key: 's', label: t(lang, '配置转写', 'Providers') },
                            { key: 'u', label: t(lang, '导入字幕', 'Subtitles') },
                          ]
                    }
                    width={Math.max(12, lw - 4)}
                    height={Math.max(4, lh - 2)}
                  />
                )
              ) : (
                <Box flexDirection="column" width={Math.max(12, lw - 4)} height={Math.max(1, lh - 2)}>
                  {resultsError ? (
                    <Text color={theme.error} wrap="truncate">
                      {truncateDisplay(
                        `${t(lang, '列表加载失败', 'Load error')}: ${resultsError} (Ctrl+R)`,
                        Math.max(12, lw - 4),
                        ell,
                      )}
                    </Text>
                  ) : null}
                  <VirtualList
                    items={leftItems}
                    height={Math.max(1, lh - 2 - (resultsError ? 1 : 0))}
                    width={Math.max(12, lw - 4)}
                  selectedIndex={selectedIndex}
                  onChange={(idx) => setSelectedIndex(idx)}
                  onSelect={() => setActivePane('right')}
                  isActive={pageActive && activePane === 'left'}
                  keyExtractor={(item) => item.id}
                  renderItem={(item, ctx) => {
                    if (item.kind === 'job') {
                      const statusTag = `[${item.job.status.toUpperCase()}] `;
                      const maxW = Math.max(8, ctx.width - statusTag.length - 4);
                      const tagColor = item.job.retryable ? theme.error : theme.accent;
                      return (
                        <Box flexDirection="row" width={ctx.width}>
                          <Text color={ctx.selected ? theme.primary : theme.muted}>{ctx.selected ? (asciiMode ? '> ' : '▸ ') : '  '}</Text>
                          <Text color={tagColor}>{statusTag}</Text>
                          <Text color={theme.text} bold={ctx.selected}>
                            {truncateDisplay(item.job.title, maxW, ell)}
                          </Text>
                        </Box>
                      );
                    }
                    const r = item.result;
                    const label = String(r.title || r.id);
                    const courseTag = r.courses?.[0] ? `[${r.courses[0]}] ` : '';
                    const maxW = Math.max(8, ctx.width - courseTag.length - 5);
                    return (
                      <Box flexDirection="row" width={ctx.width}>
                        <Text color={ctx.selected ? theme.primary : theme.muted}>{ctx.selected ? (asciiMode ? '> ' : '▸ ') : '  '}</Text>
                        {courseTag ? <Text color={theme.accent}>{courseTag}</Text> : null}
                        <Text color={theme.text} bold={ctx.selected}>
                          {truncateDisplay(label, maxW, ell)}
                        </Text>
                      </Box>
                    );
                  }}
                  />
                </Box>
              )}
            </Panel>
          )}
          right={({ width: rw, height: rh }) => {
            const innerW = Math.max(12, rw - 4);
            const innerH = Math.max(2, rh - 2);
            const hasStatus = correctionsSummary.pending > 0 || correctionsSummary.applied > 0;
            const maxSamples = innerH >= 7 ? 3 : innerH >= 5 ? 1 : 0;
            const sampleItems = correctionsSummary.pending > 0 ? correctionsSummary.items.slice(0, maxSamples) : [];
            const statusMargin = hasStatus && innerH >= 6 ? 1 : 0;
            const headerRows = (hasStatus ? 1 : 0) + sampleItems.length + statusMargin;
            const scrollH = Math.max(2, innerH - headerRows);
            return (
              <Panel
                title={
                  selectedJob
                    ? selectedJob.title
                    : selectedResult?.title || t(lang, '文稿内容', 'Transcript')
                }
                subtitle={
                  selectedJob
                    ? selectedJob.retryable
                      ? t(lang, '[R] 重试任务', '[R] Retry')
                      : selectedJob.status
                    : selectedResult
                      ? correctionsSummary.pending > 0
                        ? t(lang, '[c] 复核存疑  [g] 出题', '[c] Review  [g] Gen')
                        : t(lang, '[g] 据此出题', '[g] Generate')
                      : undefined
                }
                width={rw}
                height={rh}
                focused={pageActive && activePane === 'right'}
              >
                {selectedJob ? (
                  <Box flexDirection="column" width={innerW}>
                    <Box flexDirection="row" alignItems="center">
                      <StatusPill label={selectedJob.status} status={jobPillStatus(selectedJob.status)} />
                      <Text color={theme.dim}>{`  ID: ${selectedJob.id}`}</Text>
                    </Box>
                    {selectedJob.phase ? (
                      <Box marginTop={1}>
                        <Text color={theme.muted}>
                          {truncateDisplay(`${t(lang, '阶段: ', 'Stage: ')}${selectedJob.phase}`, innerW, ell)}
                        </Text>
                      </Box>
                    ) : null}
                    {selectedJob.error ? (
                      <Box marginTop={1}>
                        <Text color={theme.error} wrap="wrap">
                          {`${t(lang, '原因: ', 'Error: ')}${selectedJob.error}`}
                        </Text>
                      </Box>
                    ) : null}
                    <Box marginTop={1}>
                      <Text color={selectedJob.retryable ? theme.primary : theme.dim}>
                        {selectedJob.retryable
                          ? t(lang, '按 [R] 重试此失败或已取消的音频任务。', 'Press [R] to retry this failed or canceled audio job.')
                          : t(lang, '任务进行中，请前往任务页查看进度。', 'Job is active; check Tasks view for progress.')}
                      </Text>
                    </Box>
                  </Box>
                ) : !selectedResult ? (
                  <EmptyState
                    title={t(lang, '选择一条转写记录查看全文', 'Select a transcript')}
                    width={innerW}
                    height={Math.max(4, rh - 2)}
                  />
                ) : (
                  <Box flexDirection="column" width={innerW} height={innerH}>
                    {hasStatus ? (
                      <Box flexDirection="column" marginBottom={statusMargin}>
                        <Box flexDirection="row" alignItems="center" width={innerW} height={1} overflow="hidden">
                          {correctionsSummary.pending > 0 ? (
                            <StatusPill
                              label={t(
                                lang,
                                `${correctionsSummary.pending} 处存疑待复核`,
                                `${correctionsSummary.pending} uncertain`,
                              )}
                              status="warn"
                            />
                          ) : (
                            <StatusPill
                              label={t(
                                lang,
                                `已校对 ${correctionsSummary.applied} 处`,
                                `${correctionsSummary.applied} fixed`,
                              )}
                              status="ok"
                            />
                          )}
                          {correctionsSummary.pending > 0 && correctionsSummary.applied > 0 && innerW >= 34 ? (
                            <>
                              <Text> </Text>
                              <Badge
                                label={t(
                                  lang,
                                  `已校对 ${correctionsSummary.applied} 处`,
                                  `${correctionsSummary.applied} fixed`,
                                )}
                                tone="success"
                                variant="soft"
                              />
                            </>
                          ) : null}
                        </Box>
                        {sampleItems.map((sample, idx) => (
                          <Text key={idx} color={theme.muted} wrap={asciiMode ? undefined : 'truncate-end'}>
                            {truncateDisplay(
                              `${sample.wrong || '?'} -> ${sample.right || '?'}${sample.reason ? ` (${sample.reason})` : ''}`,
                              innerW,
                              ell,
                            )}
                          </Text>
                        ))}
                      </Box>
                    ) : null}
                    {detailError && detailError.id === selectedResult.id ? (
                      <EmptyState
                        icon={asciiMode ? '!' : '▲'}
                        title={t(lang, '加载转写正文失败', 'Failed to load transcript')}
                        hint={truncateDisplay(
                          `${detailError.message} — ${t(lang, '按 [Ctrl+R] 重试', 'Press [Ctrl+R] to retry')}`,
                          Math.max(20, innerW * 2),
                          ell,
                        )}
                        actions={[{ key: 'Ctrl+R', label: t(lang, '重试', 'Retry') }]}
                        width={innerW}
                        height={scrollH}
                      />
                    ) : loadingDetailId === selectedResult.id ? (
                      <Box width={innerW} height={scrollH} alignItems="center" justifyContent="center">
                        <Spinner
                          label={asciiMode ? t(lang, '加载转写正文...', 'Loading transcript...') : t(lang, '加载转写正文…', 'Loading transcript…')}
                        />
                      </Box>
                    ) : (
                      <ScrollArea
                        key={selectedResult.id}
                        prose
                        content={
                          activeTranscript.id === selectedResult.id && activeTranscript.text
                            ? activeTranscript.text
                            : t(lang, '（暂无转写正文）', '(Empty transcript)')
                        }
                        width={innerW}
                        height={scrollH}
                        isActive={pageActive && activePane === 'right'}
                        ascii={asciiMode}
                      />
                    )}
                  </Box>
                )}
              </Panel>
            );
          }}
        />
      </Box>

      {children}
    </Box>
  );
}
