import React, { useState } from 'react';
import { isImeComposing, Button, TextArea } from '../components/index.js';
import Markdown from '../Markdown.jsx';
import ModelSetupGate from '../ModelSetupGate.jsx';
import { HandOffButton } from '../hand-off/HandOff.jsx';
import { ui } from '../i18n.js';

export default function BookExplanation({ target, model, explanation, onSend, onClose, onWrite }) {
  const [question, setQuestion] = useState(''), [sending, setSending] = useState(false);
  const { state, start, retry, save } = explanation;
  const createExplanation = () => {
    if (model?.ready) void start(target, question.trim() || (target.words ? '' : ui('讲细点')));
  };
  const addExample = () => {
    if (model?.ready) void start(target, ui('加个例子'), true);
  };
  const send = async () => {
    if (sending) return;
    setSending(true);
    try { await onSend({ words: target.words, instruction: question.trim() }); } finally { setSending(false); }
  };

  if (state?.phase === 'running') return <div className="book-ask__form">
    <p className="book-explanation__status" role="status">{ui('正在根据本节资料讲解…')}</p>
    <div className="book-ask__send"><Button size="sm" variant="quiet" onClick={onClose}>{ui('取消')}</Button></div>
  </div>;

  if (state?.phase === 'failed') return <div className="book-ask__form">
    <p className="book-explanation__status" role="alert">{state.error}</p>
    <div className="book-ask__send"><Button size="sm" variant="secondary" disabled={!model?.ready && !state.readFailed} onClick={retry}>{ui('重试')}</Button></div>
  </div>;

  if (state?.body) return <div className="book-ask__form">
    <div className="book-explanation__answer" role="region" aria-label={ui('讲解')} tabIndex={0}>
      <Markdown text={state.body} />
    </div>
    {state.saveError && <p className="book-explanation__status" role="alert">{state.saveError}</p>}
    <div className="book-ask__send">
      {!state.example && model?.ready && <Button size="sm" variant="quiet" disabled={state.phase === 'saving'} onClick={addExample}>{ui('加个例子')}</Button>}
      <Button size="sm" variant="secondary" busy={state.phase === 'saving'} onClick={save}>{ui('存进本节')}</Button>
    </div>
  </div>;

  return <form className="book-ask__form" onSubmit={event => { event.preventDefault(); createExplanation(); }}>
    <TextArea className="book-ask__input" rows={2} maxLength={600} value={question} onChange={event => setQuestion(event.target.value)}
      aria-label={ui('你想问什么？')} placeholder={ui('你想问什么？')}
      onKeyDown={event => {
        if (!isImeComposing(event) && event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); createExplanation(); }
      }} />
    <div className="book-ask__send">
      <Button size="sm" variant="secondary" type="submit" icon="sparkle" disabled={!model?.ready}>{ui('弄懂')}</Button>
      <Button size="sm" variant="quiet" type="button" disabled={!model?.ready} onClick={addExample}>{ui('加个例子')}</Button>
    </div>
    <div className="book-ask__send">
      {onWrite && <Button size="sm" variant="quiet" type="button" data-book-ask="compose" onClick={() => onWrite(question)}>{ui('写一段…')}</Button>}
      <HandOffButton shape="quiet" busy={sending} data-book-ask="chat" onClick={send} />
    </div>
    {!model?.ready && <ModelSetupGate variant="compact" feature="bookAi" model={model} />}
  </form>;
}
