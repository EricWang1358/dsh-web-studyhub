import React, { useEffect, useRef, useState } from 'react';
import { ui, uiFormat, errorMessage } from '../i18n.js';
import { Button, Field, Hint, IconButton, NumberInput, Popover, SegmentedControl, Select, useToast } from '../components/index.js';
import { cx } from '../components/css.js';
import { useInjectCss } from '../shared.js';
import { useStudy } from '../study-context.jsx';
import { ROUND_SIZE_LIMITS, isRoundSize, resolvePracticeSettings } from '../../lib/contracts/store-contract.js';
import { practiceRoundDefaultWrite } from '../settings/practice-actions.js';
import { chaptersOf, estimateRoundMinutes, estimateSlicePace, rememberRoundRequest, roundArgs, roundChoice, roundDefaults, roundKey, sameRound } from './round-setup.js';
import PaceMeta from '../pace/PaceMeta.jsx';
import css from './round-setup.css';

/* 本轮设置 (#1010): the small popover beside a start button (the home's 开始今日学习, the result page's next round). It is optional: the button beside it
   starts exactly what it always started, and the popover is one more click for the learner who wants this round to be 10 wrong questions or one chapter.
   Nothing here is a second settings system: it opens on the defaults of 设置 › 练习 (or the course's last choice), a change affects this round only, 设为默认 writes the
   size through the same settings.practice.set, and the round is the ordinary review.start whose bounds are the settings' own (ui/review/round-setup.js has the rules).
   The round is started first; the choice is remembered only once it has started, and a refusal (a range with nothing in it) is said here, in the open popover. */

const PRESETS = [10, 20, 30];
const RANGE_HINTS = {
  mixed: '先复习到期的，再练错题，最后补新题，和首页的「今日学习」排法相同。',
  due: '只出已经到了复习时间的题。',
  new: '只出还没学过的新题。',
  wrong: '只练最近一次答错的题。',
};
const rangeOptions = () => [{ value: 'mixed', label: ui('混合') }, { value: 'due', label: ui('到期') }, { value: 'new', label: ui('新题') }, { value: 'wrong', label: ui('错题') }];

function Form({ data, context, chapterRefs, onStart, close }) {
  const { act, call, busy } = useStudy();
  const toast = useToast();
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [starting, setStarting] = useState(false), [error, setError] = useState('');
  const practice = data?.settings?.practice;
  const defaults = roundDefaults(practice, context), saved = resolvePracticeSettings(practice).lastRounds?.[roundKey(context.course)];
  // The result page can open before the snapshot carrying the remembered choice arrives.
  const [draft, setDraft] = useState(null);
  const choice = draft?.choice ?? roundChoice(practice, context, data);
  const text = draft?.text ?? String(choice.size);
  const chapters = chaptersOf(data, chapterRefs);
  // A size inside the bounds; the button's own default is also fine as it stands (the new-question count of 继续下一批新题 can be under the bounds).
  const sizeOk = text.trim() !== '' && Number.isInteger(Number(text)) && (isRoundSize(Number(text)) || Number(text) === defaults.size);
  const picked = sizeOk ? { ...choice, size: Number(text) } : choice;
  const edit = (patch, nextText) => setDraft((current) => ({
    choice: { ...(current?.choice ?? choice), ...patch },
    text: nextText ?? current?.text ?? text,
  }));
  const setSize = (size) => edit({ size }, String(size));
  const typeSize = (value) => {
    const size = Number(value);
    const valid = value.trim() !== '' && (isRoundSize(size) || size === defaults.size);
    edit(valid ? { size } : {}, value);
  };
  // Remembering is a convenience: it runs after the round has started and a failure of it is not the learner's concern.
  const remember = () => {
    const request = rememberRoundRequest(picked, context, defaults);
    if (!request) return;
    const remembered = request[1].patch.lastRounds[roundKey(context.course)] ?? null;
    if (JSON.stringify(remembered) !== JSON.stringify(saved ?? null)) call(...request).catch(() => {});
  };
  const go = async (event) => {
    event.preventDefault();
    if (!sizeOk || starting) return;
    setStarting(true); setError('');
    try {
      const started = await onStart(roundArgs(picked, context, defaults), { rethrow: true });
      // undefined: another action was running and nothing started; the popover stays as it is.
      if (started === undefined) return;
      remember();
      close();
    } catch (cause) { if (mounted.current) setError(errorMessage(cause)); }
    finally { if (mounted.current) setStarting(false); }
  };
  const setDefault = () => act(...practiceRoundDefaultWrite(picked.size), () => toast.success(ui('练习设置已保存')));
  const differs = !sameRound(picked, defaults);
  const [minMinutes, maxMinutes] = estimateRoundMinutes({
    size: picked.size,
    range: picked.range,
    chapter: picked.chapter,
    data,
    course: context.course,
    scope: context.scope || chapterRefs,
  });
  const estimateLabel = minMinutes === maxMinutes
    ? uiFormat('预计约 {0} 分钟', [minMinutes])
    : uiFormat('预计约 {0}–{1} 分钟', [minMinutes, maxMinutes]);
  const slicePace = estimateSlicePace({
    size: picked.size,
    range: picked.range,
    chapter: picked.chapter,
    data,
    course: context.course,
    scope: context.scope || chapterRefs,
  });
  return <form className="round-setup__form" onSubmit={go} data-round-setup noValidate>
    <Field group label={ui('题数')} width="full">
      <SegmentedControl size="sm" fill label={ui('题数')} value={PRESETS.includes(picked.size) && sizeOk ? picked.size : null} onChange={setSize}
        options={PRESETS.map((size) => ({ value: size, label: String(size) }))} />
    </Field>
    <div className="round-setup__custom">
      <Field label={ui('自定义')} width="full" error={sizeOk ? undefined : uiFormat('题数需为 {0}–{1} 的整数', [ROUND_SIZE_LIMITS.min, ROUND_SIZE_LIMITS.max])}>
        <NumberInput inputMode="numeric" name="round-size" className="round-setup__size" min={ROUND_SIZE_LIMITS.min} max={ROUND_SIZE_LIMITS.max} step="1" value={text} suffix={ui('题')}
          onChange={(event) => typeSize(event.target.value)} />
      </Field>
      {/* In the new-question round of the result page the size is that button's own count, not the round size the setting holds: no 设为默认 there. */}
      {context.size === undefined && isRoundSize(picked.size) && sizeOk && picked.size !== defaults.size && (
        <Button size="sm" variant="quiet" className="round-setup__default" lock={busy} onClick={setDefault}>{ui('设为默认')}</Button>
      )}
    </div>
    <Field group label={ui('范围')} width="full" hint={ui(RANGE_HINTS[picked.range])}>
      <SegmentedControl size="sm" fill label={ui('范围')} value={picked.range} onChange={(range) => edit({ range })} options={rangeOptions()} />
    </Field>
    {chapters.length > 0 && (
      <Field label={ui('只练某章')} width="full">
        <Select name="round-chapter" sticky value={picked.chapter ? JSON.stringify([picked.chapter.deckId, picked.chapter.topic]) : ''}
          onChange={(value) => edit({ chapter: chapters.find((item) => item.value === value)?.ref ?? null })}
          options={[{ value: '', label: ui('整个范围') }, ...chapters.map((item) => ({ value: item.value, label: item.label }))]} />
      </Field>
    )}
    <Hint size="xs" className="round-setup__estimate" aria-live="polite">{estimateLabel}</Hint>
    {slicePace && (
      <PaceMeta variant="slice" forecast={slicePace} pace={data?.paceForecast?.pace} asOf={data?.paceForecast?.asOf} />
    )}
    <div className="round-setup__actions">
      {differs && <Button size="sm" variant="quiet" onClick={() => setDraft({ choice: defaults, text: String(defaults.size) })}>{ui('恢复默认')}</Button>}
      <Button iconEnd="arrow-right" type="submit" variant="primary" className="round-setup__start" busy={starting} lock={busy} disabled={!sizeOk} data-usage="round.setup.start">{ui('开始本轮')}</Button>
    </div>
    {error && <Hint tone="error" role="alert" className="round-setup__error">{error}</Hint>}
    <Hint size="xs">{ui('只对这一轮有效；想让题数一直这样，点「设为默认」。')}</Hint>
  </form>;
}

/**
 * The 本轮设置 button and its popover. `context`: { course, scope, range, base } (ui/review/round-setup.js); `chapterRefs`: the decks whose topics are the
 * chapters ({ deckId }[]); `onStart(args, options)`: starts the round (the page's own review.start through act, given { rethrow: true } so a refusal comes back here).
 */
export default function RoundSetup({ data, context, chapterRefs, onStart, className, size = 'md', defaultOpen = false }) {
  useInjectCss(css, 'study-round-setup');
  const [open, setOpen] = useState(defaultOpen);
  return <Popover open={open} onOpenChange={setOpen} label={ui('本轮设置')} className={cx('round-setup', className)} panelClassName="round-setup__panel" placement="bottom-end"
    trigger={({ props, ref }) => <IconButton ref={ref} icon="settings" label={ui('本轮设置')} variant="secondary" size={size} className="round-setup__trigger" data-usage="round.setup" {...props} />}>
    <Form data={data} context={context} chapterRefs={chapterRefs} onStart={onStart} close={() => setOpen(false)} />
  </Popover>;
}
