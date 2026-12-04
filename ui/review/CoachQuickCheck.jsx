import React, { useRef, useState } from 'react';
import Markdown from '../Markdown.jsx';
import { Badge, Button, InlineMessage } from '../components/index.js';
import { ui } from '../i18n.js';
import { useStudyServices } from '../study-context.jsx';

export default function CoachQuickCheck({ runId, index }) {
  const { call } = useStudyServices();
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const flight = useRef(false);

  async function act(action, args) {
    if (flight.current) return;
    flight.current = true;
    setBusy(true);
    setError('');
    try {
      const { thread } = await call(action, args);
      const next = thread?.find(item => item.type === 'nudge' && item.runId === runId && item.entryIndex === index);
      if (!next) throw new Error(ui('这道题的小检查暂不可用'));
      setNote(next);
    } catch (failure) {
      setError(failure?.message || ui('小检查暂不可用，请重试'));
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }

  return <section aria-label={ui('错因小检查')}>
    {note ? <>
      <strong>{note.point}</strong>
      <Markdown text={note.explain || ''} />
      {note.check && <>
        <p>{note.check.q}</p>
        {note.checked ? <>
          <ul className="coach-quick-check__answers" role="list">
            {note.check.options.map((option, choice) => <li key={choice}>
              <span>{option}</span>
              {choice === note.check.answer && <Badge size="sm" tone="success">{ui('正确答案')}</Badge>}
              {choice === note.checked.choice && <Badge size="sm" tone={note.checked.correct ? 'success' : 'warning'}>{ui('你的选择')}</Badge>}
            </li>)}
          </ul>
          <InlineMessage tone={note.checked.correct ? 'success' : 'warning'}>
            {note.checked.correct ? ui('小检查答对了') : ui('小检查答错了')} {note.check.why}
          </InlineMessage>
        </> : <div className="assist-actions">
          {note.check.options.map((option, choice) => <Button key={choice} variant="secondary" busy={busy}
            onClick={() => void act('coach.reply', { noteId: note.id, reply: 'check', choice })}>{option}</Button>)}
        </div>}
      </>}
    </> : <>
      <p className="muted">{ui('首次生成调用一次模型。小检查作答不需要模型。')}</p>
      <Button variant="secondary" busy={busy} onClick={() => void act('coach.nudge', { runId, index })}>{ui('生成错因小检查')}</Button>
    </>}
    {error && <InlineMessage tone="error">{error}</InlineMessage>}
  </section>;
}
