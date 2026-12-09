import { ui, uiFormat } from "../i18n.js";
import React, { useId, useRef, useState } from "react";
import { plainPrompt } from "../shared.js";
import Markdown from "../Markdown.jsx";
import StudyInline from "../StudyInline.jsx";
import { Button, Icon, InlineMessage, Spinner, Tooltip } from '../components/index.js';
import { HandOff } from '../hand-off/HandOff.jsx';
import { practiceCappedText, reasonText, rescueExperimentStatusText, rescueGate } from '../wrongbook-model.js';
import { useStudy } from '../study-context.jsx';
import { companionSlideButtonLabel } from "../companions/companion-ref.js";
import { FoldButton, PROMPT_TIP_MIN, rescueTip } from './WrongBookControls.jsx';
import { RECOMMENDATION_LIMIT } from './wrongbook-data.js';

export function RecRow({ rec, shortName, open, onToggle, onPractice, disabled }) {
  const id = useId();
  const fullPrompt = plainPrompt(rec.prompt);
  const toggleBtn = (
    <FoldButton className="wb-rec-toggle" open={open} controls={id} onClick={onToggle}>
      <Icon name="chevron" size={16} className="wb-chevron" />
      <span className="wb-prompt"><StudyInline text={rec.prompt} /></span>
    </FoldButton>
  );
  return (
    <li className={"wb-rec" + (open ? " is-open" : "")}>
      <div className="wb-rec-line">
        {fullPrompt.length > PROMPT_TIP_MIN
          ? <Tooltip layer content={fullPrompt} anchorClassName="wb-toggle-tip">{toggleBtn}</Tooltip>
          : toggleBtn}
        {rec.reasons.length > 1
          ? <Tooltip layer content={rec.reasons.map(reasonText).join(" · ")} anchorClassName="wb-why-tip">
            <span tabIndex={0} className="wb-why">{reasonText(rec.reasons[0])}</span>
          </Tooltip>
          : <span className="wb-why">{reasonText(rec.reasons[0])}</span>}
        <Button variant="quiet" size="sm" iconEnd="arrow-right" disabled={disabled} onClick={onPractice}
          aria-label={uiFormat("练习 {0}：{1}", [rec.topic || ui("未分类"), fullPrompt])}>{ui("练")}</Button>
      </div>
      {open && (
        <div className="wb-detail" id={id}>
          <div className="wb-full-prompt"><Markdown text={fullPrompt} links={false} /></div>
          <ul className="wb-why-list">{rec.reasons.map((reason, index) => <li key={index}>{reasonText(reason)}</li>)}</ul>
          <small className="muted">{uiFormat("来自 {0}", [shortName(rec.deckTitle)])}</small>
        </div>
      )}
    </li>
  );
}

/* 薄弱点分布 (#748): one bar over the groups the list is already grouped by, so where the mass of mistakes is shows before a learner opens groups one
   by one. Hand-drawn with the rules of the dashboard's charts (ui/charts/DashboardCharts.jsx) and nothing of their code: colours from tokens, a tooltip
   drawn over the segment it explains (aria-hidden, because the button's aria-label says the same facts), the count drawn inside the segment as the second,
   non-colour cue, and an empty line when the current filter leaves nothing. Shown from FILTER_MIN mistakes on (#675). */
/** What a segment says: its title, its count, its share and what a press does. The tooltip and the aria-label both read this list, so the drawn words
    and the spoken ones cannot drift apart. */
export function weaknessFacts(group, total) {
  const share = Math.round((group.rows.length / Math.max(1, total)) * 100);
  return [group.title, uiFormat("{0} 题", [group.rows.length]), uiFormat("占 {0}%", [share]),
    group.deckIds.length === 1 ? ui("只看这个题组") : ui("展开这一组")];
}
export function WeaknessBar({ groups = [], onPick }) {
  const [tip, setTip] = useState(null);
  const bar = useRef(null);
  const total = groups.reduce((sum, group) => sum + group.rows.length, 0);
  const facts = (group) => weaknessFacts(group, total);
  const point = (index, event) => {
    const element = event.currentTarget, box = bar.current;
    if (!element || !box) return;
    setTip({ index, x: element.offsetLeft + element.offsetWidth / 2, y: element.offsetTop });
  };
  const shown = tip && groups[tip.index] ? { ...tip, facts: facts(groups[tip.index]) } : null;
  return (
    <section className="wb-dist" aria-label={ui("薄弱点分布")} data-tour="wrongbook-dist">
      <div className="wb-dist-head">
        <h2>{ui("薄弱点分布")}</h2>
        {groups.length > 0 && <small className="muted">{uiFormat("{0} 组 · 共 {1} 题", [groups.length, total])}</small>}
      </div>
      {groups.length === 0 ? <p className="wb-dist-empty">{ui("当前筛选下没有错题")}</p> : (
        <div className="wb-dist-bar" ref={bar} role="group" aria-label={ui("每组错题数占全部的比例")}>
            {groups.map((group, index) => {
              const words = facts(group);
              return (
                <Button key={group.key} variant="quiet" size="sm" className="wb-dist-seg" style={{ flexGrow: group.rows.length }}
                  data-tight={group.rows.length / Math.max(1, total) < 0.08 || undefined} data-narrow={group.rows.length / Math.max(1, total) < 0.2 || undefined}
                  aria-label={words.join(" · ")} onMouseEnter={(event) => point(index, event)} onMouseLeave={() => setTip(null)}
                  onFocus={(event) => point(index, event)} onBlur={() => setTip(null)} onClick={() => onPick?.(group)}>
                  <span className="wb-dist-name" aria-hidden="true">{group.title}</span>
                  <span className="wb-dist-count" aria-hidden="true">{group.rows.length}</span>
                </Button>
              );
            })}
            {shown && <span className="sh-popover sh-tooltip sh-tooltip--point" aria-hidden="true" style={{ left: shown.x, top: shown.y }}>
              <strong>{shown.facts[0]}</strong>
              {shown.facts.slice(1).map((fact, at) => <span key={at}>{fact}</span>)}
            </span>}
          </div>
      )}
    </section>
  );
}

/** The separator belongs to the item after it (#1086): a space the line may break at, then the item, which carries its own dot, so a line never ends in a lone
 *  「·」. Inside one string (the history sentence) the dot is glued to the next word with a no-break space instead. */
const HEAD_DOT = " ·\u00a0";
function HeadItem({ first, children }) {
  return <>{!first && " "}<span className="wb-headline__item">{!first && <><span className="wb-headline__dot" aria-hidden="true">·</span>{" "}</>}{children}</span></>;
}

export function WrongBookClinic({
  lanes, filterLeech, loading, canOpenSource, canPractice, course = '', canChat = true, canOpenModel = false,
  experimentJobs = {}, rescuePrompt = null, onOpenSource, onOpenCompanion, onPracticeScope, onToggleLeech,
  onRescueCluster, onDismissRescue, onOpenModel,
}) {
  const { busy } = useStudy();
  if (!lanes.length) return null;
  const clusterTitle = (lane) => {
    if (lane.kind === "companion") {
      if (lane.companionTitle) {
        return lane.slide ? uiFormat("伴学同页 · 《{0}》第 {1} 页", [lane.companionTitle, lane.slide]) : uiFormat("伴学同课 · 《{0}》", [lane.companionTitle]);
      }
      return lane.slide ? uiFormat("伴学同页 · 第 {0} 页", [lane.slide]) : ui("伴学同课");
    }
    if (lane.kind === "hid") {
      return lane.pointTitle ? uiFormat("同知识点错题 · 「{0}」", [lane.pointTitle]) : ui("同知识点错题");
    }
    const hasPage = lane.page != null && lane.page !== "";
    if (lane.sourceTitle) {
      return hasPage ? uiFormat("同页错题 · 《{0}》第 {1} 页", [lane.sourceTitle, lane.page]) : uiFormat("同源错题 · 《{0}》", [lane.sourceTitle]);
    }
    return hasPage ? uiFormat("同页错题 · 第 {0} 页", [lane.page]) : ui("同源错题");
  };
  const practiceBtn = (lane, label, variant = "secondary") => {
    if (!canPractice) return null;
    const btn = (
      <Button variant={variant} size="sm" wrap iconEnd="arrow-right" lock={busy || loading} onClick={() => onPracticeScope(lane.refs)}>
        {label}
      </Button>
    );
    return lane.scope.capped
      ? <Tooltip layer content={practiceCappedText(lane.scope.total, { group: false })}>{btn}</Tooltip>
      : btn;
  };
  return (
    <section className="wb-clinic" aria-labelledby="wb-clinic-title" data-tour="wrongbook-clinic">
      <div className="wb-clinic-head">
        <h2 id="wb-clinic-title">{ui("靶向清零处方")}<span className="wb-free">{ui("不消耗模型")}</span></h2>
        <span className="muted wb-clinic-lead">{ui("按引用位置与作答记录整理，可回看原文或直接专项重练。")}</span>
      </div>
      <ul className="wb-clinic-list">
        {lanes.map((lane) => {
          if (lane.id === "cluster") {
            const jobKey = lane.clusterKey ? `clinic:${lane.clusterKey}` : 'clinic:cluster';
            const expState = lane.recommendRescue ? (experimentJobs?.[jobKey] || null) : null;
            const expRunning = expState?.status === 'starting' || expState?.status === 'running';
            const readyCompanion = expState?.status === 'ready' && expState?.companionId
              ? { companionId: expState.companionId, course: expState.course || course, slide: 1, anchor: '#1', companionTitle: expState.title || '', lessonMode: 'rescue' }
              : null;
            const showRescue = Boolean(lane.recommendRescue && onRescueCluster);
            const jumpTarget = lane.kind === "companion" ? lane.target : (lane.sourceTarget || (lane.kind === "source" ? lane.target : null));
            const hasJump = Boolean(canOpenSource && jumpTarget && (lane.kind === "companion" || jumpTarget.source));
            const promptForCluster = rescuePrompt?.cardId === jobKey ? rescuePrompt : null;
            return (
              <li key={lane.id} className="wb-clinic-item" data-clinic-lane={lane.id} data-clinic-kind={lane.kind}>
                <div className="wb-clinic-copy">
                  <span className="wb-clinic-name">{clusterTitle(lane)}</span>
                  <span className="muted wb-clinic-meta">
                    {showRescue
                      ? uiFormat("{0} 道错题集中在同一处，推荐做一个 4 页交互实验一次打通", [lane.count])
                      : (hasJump ? uiFormat("{0} 道错题集中在同一处，可先回看再连练", [lane.count]) : uiFormat("{0} 道错题集中在同一处，可集中连练", [lane.count]))}
                  </span>
                </div>
                <div className="wb-clinic-actions">
                  {hasJump && (
                    <Button variant="quiet" size="sm" wrap iconEnd="arrow-right" onClick={() => (lane.kind === "companion" ? onOpenCompanion(jumpTarget) : onOpenSource(jumpTarget))}>
                      {lane.kind === "companion" ? companionSlideButtonLabel(jumpTarget) : ui("先看原文")}
                    </Button>
                  )}
                  {showRescue && (readyCompanion ? (
                    <Button variant="secondary" size="sm" wrap iconEnd="arrow-right" data-clinic-rescue="open"
                      onClick={() => onOpenCompanion?.(readyCompanion)}>{ui("打开 4 页交互实验")}</Button>
                  ) : (
                    <Tooltip layer content={rescueTip('experiment', canChat)}>
                      <Button variant="secondary" size="sm" wrap icon="sparkle" data-clinic-rescue="start"
                        busy={expRunning} disabled={busy || loading || expRunning}
                        onClick={() => onRescueCluster(lane, jobKey)}>
                        {ui("做一个 4 页交互实验")}
                      </Button>
                    </Tooltip>
                  ))}
                  {practiceBtn(lane, uiFormat("练这 {0} 题", [lane.scope.scope.length]), showRescue ? "quiet" : "secondary")}
                </div>
                {(expRunning || expState?.status === 'ready' || expState?.status === 'failed' || promptForCluster) && (
                  <div className="wb-clinic-feedback">
                    {expRunning && (
                      <div className="wb-leech__status" role="status" aria-live="polite" data-clinic-rescue-status={expState.status}>
                        <Spinner size="sm" />
                        <span>{rescueExperimentStatusText(expState.stage || expState.status)}</span>
                      </div>
                    )}
                    {expState?.status === 'ready' && (
                      <div className="wb-leech__status is-ready" role="status" aria-live="polite" data-clinic-rescue-status="ready">
                        <Icon name="success" className="sh-icon--inline" />
                        <span>{ui("4 页交互实验已做好，做完关闭窗口就会回到这道题。")}</span>
                      </div>
                    )}
                    {expState?.status === 'failed' && (
                      <InlineMessage className="wb-leech__notice" tone="error" boxed
                        action={!busy && onRescueCluster ? { label: ui("重试"), onClick: () => onRescueCluster(lane, jobKey) } : undefined}>
                        {expState.message || ui("这次没能生成交互实验，可以重试或展开「其他办法」。")}
                      </InlineMessage>
                    )}
                    {promptForCluster?.type === "rescue-handoff" && (
                      <div className="wb-consent wb-leech__handoff" role="group" aria-label={ui("由主会话生成 4 页交互实验")}>
                        <strong>{ui("未配置生成模型 · 可用主会话零密钥生成")}</strong>
                        <p>{ui("发给主会话后，它会直接编译 3–4 页交互实验并挂回这组错题；挂载好后回到这里刷新就能直接打开，做完关闭窗口仍回到错题本。")}</p>
                        <div className="wb-consent-actions">
                          <HandOff id="companion.rescue" shape="secondary" what="让主会话零密钥编译一个 3–4 页急救交互实验并挂回这道题"
                            input={{
                              course: promptForCluster.course || course,
                              ...(lane.deckIds?.length === 1 ? { deckId: lane.deckIds[0] } : {}),
                              cardId: lane.cardIds?.[0] || '',
                              cardIds: lane.cardIds || [],
                              hid: lane.hid || '',
                              topic: lane.pointTitle || lane.sourceTitle || '',
                            }} />
                          {canOpenModel && <Button iconEnd="arrow-right" variant="link" size="sm" onClick={onOpenModel}>{ui("打开模型设置")}</Button>}
                          <Button variant="quiet" size="sm" onClick={onDismissRescue}>{ui("取消")}</Button>
                        </div>
                      </div>
                    )}
                    {promptForCluster?.type === "no-model" && (
                      <InlineMessage className="wb-leech__notice" tone="warning" boxed actionsBelow
                        action={canOpenModel ? { label: ui("打开模型设置"), iconEnd: "arrow-right", onClick: onOpenModel } : undefined}
                        onDismiss={onDismissRescue}>
                        {promptForCluster.text || rescueGate('experiment', { modelReady: false, canChat }).text}
                      </InlineMessage>
                    )}
                  </div>
                )}
              </li>
            );
          }
          if (lane.id === "leech") {
            return (
              <li key={lane.id} className="wb-clinic-item" data-clinic-lane={lane.id}>
                <div className="wb-clinic-copy">
                  <span className="wb-clinic-name">{ui("顽固题专项")}</span>
                  <span className="muted wb-clinic-meta">{uiFormat("{0} 道题反复答错，先专练或点开排查原因", [lane.count])}</span>
                </div>
                <div className="wb-clinic-actions">
                  {(lane.partial || filterLeech) && (
                    <Button variant="quiet" size="sm" wrap onClick={onToggleLeech}>
                      {filterLeech ? ui("显示全部") : ui("只看顽固题")}
                    </Button>
                  )}
                  {practiceBtn(lane, uiFormat("练顽固题 ({0})", [lane.scope.scope.length]))}
                </div>
              </li>
            );
          }
          return (
            <li key={lane.id} className="wb-clinic-item" data-clinic-lane={lane.id}>
              <div className="wb-clinic-copy">
                <span className="wb-clinic-name">{ui("单次失误速清")}</span>
                <span className="muted wb-clinic-meta">{uiFormat("{0} 道仅错过一次的题，适合几分钟内快速清零", [lane.count])}</span>
              </div>
              <div className="wb-clinic-actions">
                {practiceBtn(lane, uiFormat("速清 {0} 题", [lane.scope.scope.length]))}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The one sentence about the open list (#1086): the counts that are not zero, one separator, one full stop. From 待巩固 the kept history is the last part
 *  of the same sentence; the history view says its own counts the same way and the same words. With more than one mistake (or a filter on)
 *  each count is a toggle that filters the list below. It sits under the view switch, not in the page header: the header and the switch stay put
 *  when the sentence changes length between the views. A plain function, not a component: its toggles are part of the page's tree. */
export function wrongBookHeadline({ isHistory, counts, historyCount = 0, status = "all", onToggle }) {
  const parts = [
    { kind: "graded", count: counts.graded, text: uiFormat("客观答错 {0} 题", [counts.graded]) },
    { kind: "self", count: counts.self, text: uiFormat("未掌握 {0} 题", [counts.self]) },
    { kind: "oral", count: counts.oral, text: uiFormat("口头评估待巩固 {0} 题", [counts.oral]) },
    { kind: "rubric", count: counts.rubric, text: uiFormat("按评分标准批改未达标 {0} 题", [counts.rubric]) },
  ].filter((part) => part.count > 0 || (!isHistory && status === part.kind));
  const kept = !isHistory && historyCount > 0 ? uiFormat("已订正 {0} 题，记录保留", [historyCount]) : "";
  if (isHistory) {
    return parts.length ? uiFormat("已订正的错题：{0}。", [parts.map((part) => part.text).join(HEAD_DOT)])
      : ui("答对一次后，错题会移到这里，作为历史保留，随时可以再练。");
  }
  if (!parts.length) {
    return historyCount > 0 ? uiFormat("客观答错、自评未掌握或口头评估待巩固的题会收在这里。已订正 {0} 题，记录保留。", [historyCount])
      : ui("客观答错、自评未掌握或口头评估待巩固的题会收在这里。");
  }
  const toggles = (counts.total || 0) > 1 || status !== "all";
  return <>
    {parts.map((part, index) => (
      <HeadItem key={part.kind} first={index === 0}>
        {toggles && part.count > 0
          ? <Button variant="quiet" size="sm" className="wb-count-toggle" aria-pressed={status === part.kind} onClick={() => onToggle?.(part.kind)}>{part.text}</Button>
          : part.text}
      </HeadItem>
    ))}
    {kept && <HeadItem first={!parts.length}>{kept}</HeadItem>}
    {ui("。")}
  </>;
}

export function RecommendationStatus({ count, loading, included }) {
  const pending = ui("正在查找同类题…");
  const empty = ui("题库里没有找到合适的同类题");
  const inRound = amount => uiFormat("共 {0} 道，已在这一轮重练里", [amount]);
  const available = amount => uiFormat("共 {0} 道，选「错题 + 同类题」来练", [amount]);
  const text = count ? (included ? inRound(count) : available(count)) : (loading ? pending : empty);
  const reserve = [pending, empty, inRound(RECOMMENDATION_LIMIT), available(RECOMMENDATION_LIMIT)];
  return (
    <div className="wb-recs-status-slot">
      <span className="muted wb-recs-status" role="status">{text}</span>
      {/* Let the longest message at this width size the row; only the current text is visible and announced. */}
      {reserve.map(message => <span key={message} className="wb-recs-status-reserve" aria-hidden="true" data-message={message} />)}
    </div>
  );
}
