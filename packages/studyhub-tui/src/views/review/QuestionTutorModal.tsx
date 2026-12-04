import React, { useEffect, useRef, useState } from 'react';
import { Box, Text } from 'ink';
import { QUESTION_TUTOR_LABEL } from '../../../../../locale/question-tutor-copy.js';
import { Modal, modalChildRows, modalContentWidth } from '../../components/Modal.js';
import { ScrollView } from '../../components/ScrollView.js';
import { TextInput } from '../../components/TextInput.js';
import { useStableWindowSize } from '../../components/resize.js';
import { tryAction } from '../../host/sample-actions.js';
import { truncateDisplay, wrapDisplay } from '../../render/cjk.js';
import { t, useTuiStore } from '../../state/store.js';
import { useTheme } from '../../theme/tokens.js';
import type { HostClient } from '../../types/contracts.js';

interface TutorConversation {
  persisted: boolean;
  state: { turns: Array<{ role: 'learner' | 'tutor'; text: string; uncounted?: boolean }> };
}

interface Props {
  host: HostClient;
  origin: { runId: string; deckId: string; cardId: string };
  prompt: string;
  isActive: boolean;
  onClose: () => void;
}

export default function QuestionTutorModal({ host, origin, prompt, isActive, onClose }: Props) {
  const { runId, deckId, cardId } = origin;
  const lang = useTuiStore(s => s.preferences.language);
  const asciiMode = useTuiStore(s => s.preferences.asciiMode);
  const theme = useTheme();
  const { columns, rows } = useStableWindowSize();
  const width = Math.min(92, columns - 4);
  const height = Math.min(32, rows - 2);
  const inner = modalContentWidth(width);
  const transcriptRows = Math.max(1, modalChildRows(height, rows, true) - 4);
  const [view, setView] = useState<TutorConversation>();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [pendingText, setPendingText] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const flight = useRef(false);
  const active = useRef(false);

  useEffect(() => {
    active.current = true;
    let current = true;
    void tryAction<TutorConversation>(host, 'socratic.get', { runId, deckId, cardId, language: lang }).then(result => {
      if (!current) return;
      if (result.ok) setView(result.value);
      else setError(result.error?.message || t(lang, '无法打开陪学', 'Could not open tutoring'));
      setLoading(false);
    });
    return () => { current = false; active.current = false; };
  }, [host, runId, deckId, cardId, lang, loadAttempt]);

  const send = async (value: string) => {
    const text = value.trim();
    if (!view) {
      if (!loading) {
        setError('');
        setLoading(true);
        setLoadAttempt(attempt => attempt + 1);
      }
      return;
    }
    if (!text || flight.current) return;
    flight.current = true;
    setPendingText(text);
    setSending(true);
    setError('');
    const opening = !view.persisted ? view.state.turns[0]?.text : undefined;
    const result = await tryAction<TutorConversation>(host, 'socratic.step', {
      runId, deckId, cardId, language: lang, action: 'answer', text, ...(opening ? { opening } : {}),
    });
    flight.current = false;
    if (!active.current) return;
    setSending(false);
    setPendingText('');
    if (result.ok) {
      setView(result.value);
      setDraft('');
    } else {
      setError(result.error?.message || t(lang, '发送失败，可以重试', 'Could not send. Try again.'));
    }
  };

  const lines = (view?.state.turns ?? []).flatMap(turn => wrapDisplay(
    t(lang, turn.role === 'learner' ? '我：' : '老师：', turn.role === 'learner' ? 'You: ' : 'Tutor: ') + turn.text, inner - 1));
  if (pendingText) lines.push(...wrapDisplay(t(lang, '我：', 'You: ') + pendingText, inner - 1));
  const status = sending ? t(lang, '正在等老师回复…', 'Waiting for the tutor…')
    : loading ? t(lang, '正在载入这道题的对话…', 'Opening this question’s conversation…')
      : error;
  if (status) lines.push(...wrapDisplay(status, inner - 1));

  return (
    <Modal title={t(lang, QUESTION_TUTOR_LABEL.zh, QUESTION_TUTOR_LABEL.en)} tone="ai" width={width} height={height}
      onClose={onClose} isActive={isActive} hints={[
        { key: 'Enter', label: view ? t(lang, '发送', 'Send') : t(lang, '重试', 'Retry') },
        { key: 'PgUp/PgDn', label: t(lang, '看对话', 'Scroll') },
        { key: 'Esc', label: t(lang, '回题目', 'Back to question') },
      ]}>
      <Box height={1} flexShrink={0}>
        <Text color={theme.muted} wrap="truncate">{truncateDisplay(prompt.replace(/\s+/g, ' ').trim(), inner, '…')}</Text>
      </Box>
      <ScrollView lines={lines} width={inner} height={transcriptRows} follow vimNavKeys={false} isActive={isActive} />
      <Text color={theme.dim} wrap="truncate">{t(lang, '每次发送调用一次模型', 'Each message makes one model call')}</Text>
      <TextInput value={draft} onChange={setDraft} onSubmit={value => void send(value)} onCancel={onClose}
        width={inner - 2} prompt={asciiMode ? '> ' : '› '} maxLength={4000} isActive={isActive && !sending}
        placeholder={t(lang, '说说哪里没懂，或直接提问', 'Say what is unclear or ask a question')} />
    </Modal>
  );
}
