/**
 * Single source of truth for bilingual copy & formatting in `AssistantPanel` (#2289).
 *
 * Keeps `AssistantPanel.tsx` focused on state/interaction wiring while guaranteeing
 * symmetric EN/ZH phrasing, ASCII punctuation in English, and proper spacing.
 */
import type { KeyHint, PageId, UiLanguage } from '../types/contracts.js';
import { t, type AssistantCardContext } from '../state/store.js';

export interface AssistantPanelCopy {
  panelTitle: string;
  tabAssistant: string;
  tabGuided: string;
  copyPromptBtn: string;
  modelOfflineNotice: string;
  introRetell: string;
  introGuided: string;
  introAssistant: string;
  transcriptLabels: {
    user: string;
    assistant: string;
    system: string;
    stage: string;
  };
  inputHeaderRetell: string;
  inputHeaderCommand: string;
  placeholderRetell: string;
  placeholderTeach: string;
  placeholderAssistant: string;
  reasonModalTitle: string;
  reasonModalHints: KeyHint[];
  confirmLabel: string;
  cancelLabel: string;
  cancelledSummary: string;
  cancelledText: string;
  enteredGuidedSummary: string;
  enteredGuidedText: string;
  noQuestionSummary: string;
  noQuestionReviewText: string;
  modelUnavailableSummary: string;
  noModelReason: string;
  noModelAltLabel: string;
  openSettingsCommand: string;
  showStatsCommand: string;
  actionFailedSummary: string;
  explainReadySummary: string;
  chatReplySummary: string;
  emptyReplyText: string;
  savePlainTitle: string;
  savePlainMessage: string;
  savePlainParams: string;
}

/** Static bilingual copy bundle for `AssistantPanel`. */
export function assistantPanelCopy(lang: UiLanguage): AssistantPanelCopy {
  return {
    panelTitle: t(lang, 'AI 助手 · 带学', 'AI Assistant'),
    tabAssistant: t(lang, '助手', 'Assistant'),
    tabGuided: t(lang, '带学', 'Guided'),
    copyPromptBtn: t(lang, '复制提示词', 'Copy Prompt'),
    modelOfflineNotice: t(
      lang,
      '模型未就绪：本地导航与导出可用，生成类可按 [P] 复制提示词。',
      'Model offline: navigation works; press [P] to copy prompt.',
    ),
    introRetell: t(
      lang,
      '复述阶段：按 [i] 用自己的话复述要点，或按 [S] 跳过并记录。',
      'Retell: [i] explain in your own words, or [S] skip.',
    ),
    introGuided: t(
      lang,
      '带学模式：按 [i] 回答或追问，[p/n] 切阶段，Tab 切助手不丢进度。',
      'Guided Study: [i] answer, [p/n] stages, Tab switches tab.',
    ),
    introAssistant: t(
      lang,
      '按 [1-4] 直达推荐动作，或按 [i] 输入自然语言指令。',
      'Press [1-4] for quick actions, or [i] for natural language.',
    ),
    transcriptLabels: {
      user: t(lang, '我', 'You'),
      assistant: t(lang, '助手', 'AI'),
      system: t(lang, '状态', 'Status'),
      stage: t(lang, '阶段', 'Stage'),
    },
    inputHeaderRetell: t(lang, '复述作答', 'Retell'),
    inputHeaderCommand: t(lang, '指令输入', 'Ask / Command'),
    placeholderRetell: t(lang, '复述要点，或输入 /收题…', 'Retell, or type /save…'),
    placeholderTeach: t(lang, '可以回答、追问或请我讲解…', 'Answer, ask a question, or ask for an explanation…'),
    placeholderAssistant: t(lang, '如：通俗讲解 / 跳到资料第12页 / 导出错题…', 'e.g. plain explain / open source p.12...'),
    reasonModalTitle: t(lang, '选择错因', 'Pick a reason'),
    reasonModalHints: [
      { key: '1-6', label: t(lang, '选择', 'Pick') },
      { key: 'Esc', label: t(lang, '取消', 'Cancel') },
    ],
    confirmLabel: t(lang, '确认执行', 'Confirm'),
    cancelLabel: t(lang, '取消', 'Cancel'),
    cancelledSummary: t(lang, '已取消', 'Cancelled'),
    cancelledText: t(lang, '已取消，数据未改动。', 'Cancelled; unchanged.'),
    enteredGuidedSummary: t(lang, '已切换：带学模式', 'Switched: Guided Study'),
    enteredGuidedText: t(lang, '已进入带学工作台，可按 [i] 回答或 [n]/[p] 切换阶段。', 'Switched to Guided Study.'),
    noQuestionSummary: t(lang, '未定位题目', 'No question open'),
    noQuestionReviewText: t(lang, '请先在刷题页打开一道题再标记错因。', 'Open a question in Review first.'),
    modelUnavailableSummary: t(lang, '模型暂不可用', 'Model unavailable'),
    noModelReason: t(lang, '当前未配置可用模型。', 'No AI model configured.'),
    noModelAltLabel: t(lang, '改为：按 , → 1 配模型，或按 [P] 复制提示词', 'Alternative: Settings (, -> 1) or [P] copy prompt'),
    openSettingsCommand: t(lang, '跳到设置', 'open settings'),
    showStatsCommand: t(lang, '查看统计', 'show stats'),
    actionFailedSummary: t(lang, '执行失败', 'Failed'),
    explainReadySummary: t(lang, '讲解已生成（未改动题目）', 'Explanation ready (card unchanged)'),
    chatReplySummary: t(lang, 'AI 回答（仅对话，未改动数据）', 'AI reply (chat only)'),
    emptyReplyText: t(lang, '未收到有效回复。', 'Empty reply.'),
    savePlainTitle: t(lang, '保存通俗讲解到本题', 'Save Plain Explanation'),
    savePlainMessage: t(
      lang,
      '将执行：将这条通俗讲解保存到当前题目，方便下次直接查看（取消则仅保留在本次对话）。',
      'Will save this plain explanation to the current question for reuse next time (cancel to keep in chat only).',
    ),
    savePlainParams: t(lang, '保存到当前题目', 'save to current question'),
  };
}

/** Live context awareness summary line shown beside the tab strip. */
export function formatAssistantContextLine(opts: {
  lang: UiLanguage;
  page: PageId;
  pageName: string;
  cardCtx: AssistantCardContext | null | undefined;
  courseName?: string | null;
}): string {
  const { lang, page, pageName, cardCtx, courseName } = opts;
  const cardPos =
    page === 'review' && cardCtx
      ? t(
          lang,
          ` · 第 ${(cardCtx.cardIndex ?? 0) + 1}${cardCtx.total ? `/${cardCtx.total}` : ''} 题${cardCtx.isWrong ? '(答错)' : ''}`,
          ` · #${(cardCtx.cardIndex ?? 0) + 1}${cardCtx.total ? `/${cardCtx.total}` : ''}${cardCtx.isWrong ? ' (wrong)' : ''}`,
        )
      : '';
  return `${t(lang, '当前：', 'Context: ')}${pageName}${cardPos}${courseName ? ` · ${courseName}` : ''}`;
}

/** `actionSummary` preview line for confirmed write intents. */
export function formatWriteConfirmSummary(
  intent: { humanLabel?: string; actionName: string; paramsSummary: string },
  lang: UiLanguage,
): string {
  return intent.humanLabel
    ? t(lang, `将执行：${intent.humanLabel}`, `Will run: ${intent.humanLabel}`)
    : t(lang, `将执行：${intent.actionName}（${intent.paramsSummary}）`, `Will run: ${intent.actionName} (${intent.paramsSummary})`);
}

/** Combine an offline reason and alternative label without losing English inter-sentence space. */
export function formatModelUnavailableText(reason: string, altLabel: string, lang: UiLanguage): string {
  return t(lang, `${reason}${altLabel}`, `${reason} ${altLabel}`);
}

/** Attach a bracketed hint onto an error message using locale-appropriate parentheses. */
export function formatErrorWithHint(error: string, hint: string, lang: UiLanguage): string {
  return t(lang, `${error}（${hint}）`, `${error} (${hint})`);
}

/** Attach the `[P]` copy-prompt fallback hint to an AI execution error message. */
export function formatAiErrorFallbackText(error: string, lang: UiLanguage): string {
  return formatErrorWithHint(error, t(lang, '按 [P] 可复制提示词兜底', 'press [P] to copy prompt'), lang);
}

/** Busy status label passed to `beginExecution(...)` for streaming AI requests. */
export function formatStreamBusyLabel(
  opts: { isPlainExplain: boolean; isExplainRequest: boolean },
  lang: UiLanguage,
): string {
  if (opts.isPlainExplain) return t(lang, '生成通俗讲解', 'Generating plain explanation');
  if (opts.isExplainRequest) return t(lang, '生成讲解', 'Generating explanation');
  return t(lang, '生成回答', 'Generating reply');
}

/** Multi-step workflow step confirmation body text. */
export function formatWorkflowStepConfirmText(
  checklist: string,
  previewTitle: string,
  previewMessage: string,
  lang: UiLanguage,
): string {
  return `${checklist}\n${previewTitle}${t(lang, '：', ': ')}${previewMessage}`;
}

/** Panel frame subtitle showing current focus/dock state and Esc behavior. */
export function formatPanelSubtitle(opts: {
  lang: UiLanguage;
  fullscreen: boolean;
  isActive: boolean;
  escKeepsDock: boolean;
}): string {
  const { lang, fullscreen, isActive, escKeepsDock } = opts;
  if (fullscreen) return t(lang, '全屏 (Esc分栏)', 'Full (Esc split)');
  if (isActive) {
    return escKeepsDock ? t(lang, '已聚焦 (Esc回页面)', 'Focused (Esc to page)') : t(lang, '已聚焦 (Esc收起)', 'Focused (Esc hide)');
  }
  return escKeepsDock
    ? t(lang, '停靠不抢焦点 (Ctrl+G聚焦 · Esc收起)', 'Docked (Ctrl+G focus · Esc hide)')
    : t(lang, '停靠不抢焦点 (Ctrl+G聚焦)', 'Docked (Ctrl+G focus)');
}

/** Footer key hints when AssistantPanel owns keyboard focus. */
export function formatDockFooterHints(opts: {
  lang: UiLanguage;
  fullscreen: boolean;
  escKeepsDock: boolean;
  inputFocused: boolean;
}): KeyHint[] {
  const { lang, fullscreen, escKeepsDock, inputFocused } = opts;
  if (inputFocused) {
    return [
      { key: 'Enter', label: t(lang, '发送', 'Send') },
      { key: 'Esc', label: t(lang, '退出输入', 'Stop editing') },
    ];
  }
  return [
    { key: 'Esc', label: fullscreen ? t(lang, '退出全屏', 'Exit full') : escKeepsDock ? t(lang, '回页面', 'Back to page') : t(lang, '收起', 'Hide') },
    { key: 'i', label: t(lang, '输入', 'Type') },
    { key: '1-4', label: t(lang, '推荐动作', 'Quick actions') },
    { key: 'Tab', label: t(lang, '助手/带学', 'Tabs') },
    { key: 'Ctrl+G', label: t(lang, '收起', 'Hide') },
  ];
}

/** Guided Study section header title. */
export function formatGuidedHeaderTitle(opts: {
  lang: UiLanguage;
  stage: string;
  teachSession: { complete: boolean; total: number; index?: number } | null;
  teachMode: 'understanding' | 'calculation';
  stageStrip: string;
}): string {
  const { lang, stage, teachSession, teachMode, stageStrip } = opts;
  if (stage === 'retell' || !teachSession) return stageStrip;
  if (teachSession.complete) {
    return t(lang, `苏格拉底带学 · 已完成 (${teachSession.total}/${teachSession.total} 步)`, `Socratic Teach · Complete (${teachSession.total}/${teachSession.total})`);
  }
  const cur = Math.min(teachSession.total || 1, (teachSession.index ?? 0) + 1);
  const total = Math.max(1, teachSession.total || 1);
  return t(lang, `苏格拉底带学 · 第 ${cur}/${total} 步 (${teachMode === 'calculation' ? '计算推导' : '概念理解'})`, `Socratic Teach · Step ${cur}/${total} (${teachMode})`);
}

/** Guided Study section header right-aligned shortcut hints. */
export function formatGuidedHeaderMeta(opts: {
  lang: UiLanguage;
  stage: string;
  inputFocused: boolean;
  hasActiveTeach: boolean;
}): string {
  const { lang, stage, inputFocused, hasActiveTeach } = opts;
  if (stage === 'retell') {
    return inputFocused ? t(lang, 'Esc后[S]跳过', 'Esc then [S]Skip') : t(lang, '[S]跳过', '[S]Skip');
  }
  if (hasActiveTeach) {
    return inputFocused
      ? t(lang, 'Ctrl+N跳过 · Esc后[X]全跳 [M]模式', 'Ctrl+N Skip · Esc then [X]All [M]Mode')
      : t(lang, '[S/Ctrl+N]跳过 [X]全跳 [M]模式', '[S/Ctrl+N]Skip [X]All [M]Mode');
  }
  return t(lang, '[p/n]阶段', '[p/n]Stage');
}

/** Input box section header right-aligned shortcut hints, tiered by `innerW` to avoid `SectionHeader` truncation. */
export function formatInputHeaderMeta(opts: {
  lang: UiLanguage;
  inputFocused: boolean;
  hasUndo: boolean;
  width?: number;
}): string {
  const { lang, inputFocused, hasUndo, width } = opts;
  if (inputFocused) {
    if (width !== undefined && width < 47) {
      return t(lang, 'Enter发送 · Esc退出输入', 'Enter sends · Esc done');
    }
    return t(lang, 'Enter发送 · Esc退出输入', 'Enter sends · Esc stops editing');
  }
  if (width !== undefined && width < 48) {
    return hasUndo
      ? t(lang, '[i]输入 [z]撤销 [F]全屏', '[i]Type [z]Undo [F]Full')
      : t(lang, '[i]输入 [Tab]切页 [F]全屏', '[i]Type [Tab]Tab [F]Full');
  }
  if (width !== undefined && width < 52) {
    return hasUndo
      ? t(lang, '[i]输入 [z]撤销 [c/C/y]复制 [F]全屏', '[i]Type [z]Undo [c/C/y]Copy [F]Full')
      : t(lang, '[i]输入 [Tab]切页 [c/C/y]复制 [F]全屏', '[i]Type [Tab] [c/C/y]Copy [F]Full');
  }
  return hasUndo
    ? t(lang, '[i]输入 [z]撤销 [c/C/y]复制 [F]全屏', '[i]Type [z]Undo [c/C/y]Copy [F]Full')
    : t(lang, '[i]输入 [Tab]切页 [c/C/y]复制 [F]全屏', '[i]Type [Tab]Tab [c/C/y]Copy [F]Full');
}

/** Localize clipboard/file-fallback errors returned by `copyTextWithFallback` for EN mode. */
export function formatCopyFailureToast(error: string | undefined, lang: UiLanguage): string {
  const raw = (error ?? '').trim();
  if (lang !== 'en') return raw || '复制失败';
  if (!raw) return 'Copy failed';
  if (raw === '没有可复制的内容') return 'Nothing to copy';
  if (raw === '当前终端不支持剪贴板且未绑定学习库目录，无法落盘保存') {
    return 'Clipboard unavailable and no study library bound to save file';
  }
  if (raw.startsWith('复制落盘失败：')) {
    return `Failed to save copy: ${raw.slice('复制落盘失败：'.length)}`;
  }
  return raw;
}

/** Fold/expand notice line for turns from other cards. */
export function formatEarlierTurnsFold(lang: UiLanguage, count: number, expanded: boolean): string {
  return expanded
    ? t(lang, `已展开之前的对话 ${count} 条 · 按 [o] 收起`, `Showing ${count} earlier turn(s) · [o] to fold`)
    : t(lang, `之前的对话 ${count} 条已收起 · 按 [o] 展开`, `${count} earlier turn(s) folded · [o] to show`);
}

/** Latency notice appended after `>2s` (`slowNoticeMs`). */
export function formatSlowExecutionStatus(execStatus: string, lang: UiLanguage): string {
  return t(lang, `${execStatus}（耗时较长，请稍候，Esc 可中止）`, `${execStatus} (taking >2s, Esc to abort)`);
}
