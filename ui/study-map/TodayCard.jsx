import React, { useLayoutEffect, useRef } from 'react';
import { ui } from '../i18n.js';
import { Button, LoadingState, Tooltip } from '../components/index.js';
import { TERMS } from '../mastery-terms.js';
import { useStudy } from '../study-context.jsx';
import { forHost } from '../host-copy.js';
import { hasChatHost } from '../hand-off/use-hand-off.js';
import { useMethodAlternativeOpen } from '../method-alternatives.js';
import { HomeDailyProposal } from '../DailyPlan.jsx';
import RoundSetup from '../review/RoundSetup.jsx';
import LetterpressNumber from '../letterpress/LetterpressNumber.jsx';

const practiceStates = new Set(['resume', 'due', 'learn']);

/** The library's one paper card. Guidance and a pending proposal both use the same slot as the day's action. A host with no main chat reads the plan's `desktop` words (ui/host-copy.js). */
export default function TodayCard({ plan: built, todayLabel, guidance, onDismiss, daily, loading, proposal }) {
  const { act, busy, host } = useStudy();
  const plan = forHost(built, hasChatHost(host));
  const openAlt = useMethodAlternativeOpen();
  const card = useRef(null), restore = useRef(null);
  const contextual = guidance && !practiceStates.has(guidance.id) && (guidance.action || guidance.id === 'done');
  const headline = contextual ? guidance.headline : plan.title;
  const detail = contextual ? guidance.detail : plan.detail;
  const action = guidance?.action || plan.action;
  const setup = (!contextual || !guidance.action) && plan.roundSetup;
  const actionProps = action && { variant: 'primary', wrap: true, className: action.icon ? 'today-go today-go--lead' : 'today-go',
    icon: action.icon, iconEnd: action.icon ? undefined : 'arrow-right', disabled: action.disabled, lock: busy,
    'data-next-action': guidance?.action ? '' : undefined, onClick: action.run };
  const showingProposal = !!proposal;
  const planBusy = daily?.plan?.busy;
  const restoreAfter = (run) => (event) => {
    restore.current = event?.currentTarget || null;
    return run();
  };
  useLayoutEffect(() => {
    if (!restore.current || busy || planBusy) return;
    const from = restore.current, owner = card.current?.ownerDocument;
    restore.current = null;
    if (owner?.activeElement !== from && owner?.activeElement !== owner?.body) return;
    (card.current?.querySelector('.sh-btn--primary:not(:disabled)') || card.current)?.focus({ preventScroll: true });
  }, [guidance?.id, showingProposal, busy, planBusy]);
  const advanceStage = () => {
    if (!plan.stageAdvance) return;
    if (plan.stageAdvance.run) { plan.stageAdvance.run(); return; }
    void act('course.method.save', {
      ...(plan.stageAdvance.courseId ? { id: plan.stageAdvance.courseId } : {}),
      ...(plan.stageAdvance.course ? { course: plan.stageAdvance.course } : {}),
      stageIndex: plan.stageAdvance.targetIndex,
    });
  };
  const depth = loading || showingProposal || headline ? 0 : plan.depth;
  return (
    <div className="today-stack" data-depth={depth} data-tour="home-today">
      <section ref={card} tabIndex={-1} aria-label={plan.eyebrow} className="today-card sh-paper-card"
        data-next={loading || showingProposal ? undefined : guidance?.id} data-proposal={showingProposal ? '' : undefined} aria-busy={loading || undefined}>
        <div className="today-card-main">
          <div className="today-card-head">
            <span>{showingProposal ? ui('今日学习安排') : (contextual ? guidance.eyebrow : plan.eyebrow)}</span>
            <time>{todayLabel}</time>
          </div>
          {loading ? <LoadingState label={ui('正在读取学习安排…')} /> : showingProposal ? (
            <HomeDailyProposal {...daily} onAccept={restoreAfter(() => daily.plan.accept(proposal.id))} />
          ) : <>
            {headline && <h2 className="today-headline">{headline}</h2>}
            {!contextual && <div className={headline ? 'today-count today-count--brief' : 'today-count'}>
              <strong>{typeof plan.count === 'number' && Number.isFinite(plan.count) ? <LetterpressNumber value={plan.count} /> : plan.count}</strong>
              <span>{plan.unit}</span>
            </div>}
            {detail && <p className="today-detail">{!contextual && plan.kind === 'path' && !plan.ahead ? <Tooltip layer content={ui(TERMS.due.hint)}><span tabIndex={0}>{detail}</span></Tooltip> : detail}</p>}
            {!contextual && <>
              {plan.stageAdvance && (
                <p className="today-stage-advance">
                  <span>{plan.stageAdvance.note}</span>
                  <Button variant="link" size="sm" wrap className="sh-btn--ink" lock={busy} onClick={advanceStage}>{plan.stageAdvance.label}</Button>
                </p>
              )}
              {plan.methodAlt && (
                <p className="today-method-alt">
                  <span>{ui('也可以：')}</span>
                  <Tooltip layer content={plan.methodAlt.detail}>
                    <Button variant="link" size="sm" className="sh-btn--ink" lock={busy} onClick={() => openAlt(plan.methodAlt)}>{plan.methodAlt.title}</Button>
                  </Tooltip>
                </p>
              )}
              {plan.pickPages && (
                <p className="today-pick-pages">
                  <span>{plan.pickPages.note}</span>
                  <Tooltip layer content={plan.pickPages.detail}>
                    <Button variant="link" size="sm" wrap className="sh-btn--ink" lock={busy} onClick={plan.pickPages.run}>{plan.pickPages.label}</Button>
                  </Tooltip>
                </p>
              )}
            </>}
            {action && <div className="today-go-row">
              {action.usage === 'home.next' ? <Button {...actionProps} data-usage="home.next">{action.label}</Button>
                : <Button {...actionProps} data-usage="home.start">{action.label}</Button>}
              {setup && <RoundSetup data={setup.data} context={setup.context} chapterRefs={setup.chapterRefs} onStart={setup.start} className="today-setup" />}
            </div>}
          </>}
          {!loading && (guidance || showingProposal) && <div className="today-dismiss sh-flush-row">
            <Button variant="quiet" size="sm" className="today-dismiss__button" lock={busy || !!planBusy} data-usage="home.next-later" data-next-dismiss onClick={restoreAfter(onDismiss)}>{ui('今天先不')}</Button>
          </div>}
        </div>
      </section>
    </div>
  );
}
