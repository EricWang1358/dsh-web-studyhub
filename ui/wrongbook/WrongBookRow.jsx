import { ui, uiFormat } from "../i18n.js";
import React, { memo, useId, useMemo, useState } from "react";
import CardTriageAction from "../review/CardTriageAction.jsx";
import { plainPrompt } from "../shared.js";
import Markdown from "../Markdown.jsx";
import Cloze from "../Cloze.jsx";
import StudyInline from "../StudyInline.jsx";
import StudyMath from "../StudyMath.jsx";
import { splitStudyMath } from "../study-media.js";
import { RubricResult } from "../CaseResult.jsx";
import CorrectionCard from "../review/CorrectionCard.jsx";
import { Badge, Button, Icon, InlineMessage, LoadingState, Spinner, Tooltip, highlightParts } from '../components/index.js';
import { HandOff } from '../hand-off/HandOff.jsx';
import { hasChatHost } from '../hand-off/use-hand-off.js';
import { isJsonCardSource } from '../../lib/contracts/materials/document-groups.js';
import { firstCitation, usableCitations } from '../document-preview/practice/citations.js';
import { similarWinLine } from '../review/similar-words.js';
import { leechRetellNote, leechTriageView, leechWords, reasonText, sameVariantState, rescueExperimentStatusText, rescueGate, statusLabel, statusOf, variantFailureText } from '../wrongbook-model.js';
import { useStudy } from '../study-context.jsx';
import { formatDateTime, joinMeta } from "../format.js";
import { companionSlideButtonLabel } from "../companions/companion-ref.js";
import { FoldButton, generateTip, PROMPT_TIP_MIN, rescueTip, statusTip, tip } from './WrongBookControls.jsx';

/** The same mark in 已订正: it says how the question was last missed, not how it stands now. */
const historyTip = () => tip(ui('这是这道题最近一次答错时的类型；现在已答对，记录保留。'));

/** Recommendations that fit one mistake, with the reasons that apply to that mistake. */
const relatedTo = (recs, cardId) => recs
  .map((rec) => ({ rec, match: rec.matches?.find((entry) => entry.cardId === cardId) }))
  .filter(({ rec, match }) => match || rec.forCardIds?.includes(cardId))
  .sort((a, b) => (b.match?.score ?? 0) - (a.match?.score ?? 0))
  .slice(0, 3)
  .map(({ rec, match }) => ({ ...rec, reasons: match?.reasons?.length ? match.reasons : rec.reasons }));

const META_TIP_MIN = 20;

function StatusMark({ kind, history = false }) {
  return <Tooltip layer content={history ? historyTip() : statusTip(kind)}><span tabIndex={0} className={"wb-grade" + (kind === "graded" ? "" : " self")}><Icon name={kind === "graded" ? "close" : "circle"} className="sh-icon--inline wb-grade__icon" />{statusLabel(kind)}</span></Tooltip>;
}

/** 顽固: the question keeps being failed (lib/leech.js). A state mark like the one beside it, not a control; the thresholds are the learner's own. */
function LeechMark({ limits }) {
  const words = leechWords(limits);
  return <Tooltip layer content={tip(words.sentence, words.consequence)}><span tabIndex={0} className="wb-grade leech"><Icon name="diamond" className="sh-icon--inline wb-grade__icon" />{ui("顽固")}</span></Tooltip>;
}

/** Highlighted single recommendation + collapsed "Other ways" disclosure for a question that keeps being failed (5.0.0 §2.1 & §3.5.3 #2). */
function LeechRescue({ item, course, detail, companionTarget, experimentState, disabled, rescuePrompt, rescuing, canOpenModel, canOpenSettings, initialOtherOpen = false, onRescue, onStartExperiment, onOpenExperiment, onOpenConfusable, onOpenBook, onPracticePrereq, onDismissRescue, onOpenModel, onOpenProfileSettings }) {
  const { host } = useStudy();
  const canChat = hasChatHost(host);
  const [otherOpen, setOtherOpen] = useState(Boolean(initialOtherOpen));
  const [confusableBusy, setConfusableBusy] = useState(false);
  const otherId = useId();
  const retellNote = leechRetellNote(item?.retell);
  const rec = leechTriageView(item);
  const experimentRunning = experimentState?.status === 'starting' || experimentState?.status === 'running';
  const readyCompanion = experimentState?.status === 'ready' && experimentState?.companionId
    ? { companionId: experimentState.companionId, course: experimentState.course || course, slide: 1, anchor: '#1', companionTitle: experimentState.title || '', lessonMode: 'rescue' }
    : (companionTarget?.lessonMode === 'rescue' ? companionTarget : null);
  const hasDetail = detail && detail !== 'loading' && !detail?.error;
  const runConfusable = async () => {
    if (!onOpenConfusable || confusableBusy) return;
    setConfusableBusy(true);
    try { await onOpenConfusable(rec.triage, item, rec.triage.course || course); } finally { setConfusableBusy(false); }
  };
  const experimentBtn = (variant) => (readyCompanion && onOpenExperiment ? (
    <CardTriageAction route="rescue_companion" surface="wrongbook" variant={variant} ready disabled={disabled}
      onClick={() => onOpenExperiment(readyCompanion)} />
  ) : (
    <Tooltip layer content={rescueTip('experiment', canChat)}>
      <CardTriageAction route="rescue_companion" surface="wrongbook" variant={variant} busy={experimentRunning}
        disabled={disabled || experimentRunning} lock={rescuing}
        onClick={() => onStartExperiment?.(item, hasDetail ? detail : null)} />
    </Tooltip>
  ));
  const prereqRefs = rec.triage.prereqRefs?.length ? rec.triage.prereqRefs : (rec.triage.prereq ? [rec.triage.prereq] : []);
  return (
    <div className="wb-sub wb-leech" data-triage-route={rec.route}>
      <h4>{ui("这道题总是答错")}</h4>
      <p className="muted" data-rescue-lead={rec.route}>{rec.lead}</p>
      {retellNote && <p className="muted wb-leech__retell" data-retell-signal={retellNote.signal}>{retellNote.text}</p>}
      <div className="wb-leech__primary">
        {rec.route === 'confusable_contrast' && (
          <CardTriageAction route={rec.route} surface="wrongbook" variant="secondary" label={rec.actionLabel} busy={confusableBusy}
            disabled={disabled || !onOpenConfusable}
            onClick={runConfusable} />
        )}
        {rec.route === 'book_retell' && (
          <CardTriageAction route={rec.route} surface="wrongbook" variant="secondary" label={rec.actionLabel} disabled={disabled || !onOpenBook}
            onClick={() => onOpenBook?.({ course: rec.triage.course || course, hid: rec.triage.hid || item.hid || '' })} />
        )}
        {rec.route === 'prereq_branch' && (
          <CardTriageAction route={rec.route} surface="wrongbook" variant="secondary" label={rec.actionLabel} disabled={disabled || !prereqRefs.length || !onPracticePrereq}
            onClick={() => onPracticePrereq?.(prereqRefs, item)} />
        )}
        {rec.route === 'fix_question' && (
          <Tooltip layer content={rescueTip('fix')}>
            <CardTriageAction route={rec.route} surface="wrongbook" variant="secondary" label={rec.actionLabel} disabled={disabled} lock={rescuing}
              onClick={() => onRescue('fix', item)} />
          </Tooltip>
        )}
        {rec.route === 'rescue_companion' && experimentBtn('secondary')}
        <Button variant="quiet" size="sm" className="wb-leech__more-toggle" data-rescue-other-toggle=""
          aria-expanded={otherOpen} aria-controls={otherId} onClick={() => setOtherOpen((open) => !open)}>
          {otherOpen ? ui("收起其他办法") : ui("其他办法")}
        </Button>
      </div>
      {experimentRunning && (
        <div className="wb-leech__status" role="status" aria-live="polite" data-rescue-status={experimentState.status}>
          <Spinner size="sm" />
          <span>{rescueExperimentStatusText(experimentState.stage || experimentState.status)}</span>
        </div>
      )}
      {experimentState?.status === 'ready' && (
        <div className="wb-leech__status is-ready" role="status" aria-live="polite" data-rescue-status="ready">
          <Icon name="success" className="sh-icon--inline" />
          <span>{ui("4 页交互实验已做好，做完关闭窗口就会回到这道题。")}</span>
        </div>
      )}
      {experimentState?.status === 'failed' && (
        <InlineMessage className="wb-leech__notice" tone="error" boxed
          action={!disabled && onStartExperiment ? { label: ui("重试"), onClick: () => onStartExperiment(item, hasDetail ? detail : null) } : undefined}>
          {experimentState.message || ui("这次没能生成交互实验，可以重试或展开「其他办法」。")}
        </InlineMessage>
      )}
      {rescuePrompt?.type === "rescue-handoff" && (
        <div className="wb-consent wb-leech__handoff" role="group" aria-label={ui("由主会话生成 4 页交互实验")}>
          <strong>{ui("未配置生成模型 · 可用主会话零密钥生成")}</strong>
          <p>{ui("发给主会话后，它会直接编译 3–4 页交互实验并挂回这道题；挂载好后回到这里刷新就能直接打开，做完关闭窗口仍回到这道题。")}</p>
          <div className="wb-consent-actions">
            <HandOff id="companion.rescue" shape="secondary" what="让主会话零密钥编译一个 3–4 页急救交互实验并挂回这道题"
              input={{
                course,
                deckId: item.deckId,
                cardId: item.cardId,
                topic: item.topic || '',
                prompt: plainPrompt(item.prompt),
                yourAnswer: hasDetail ? (detail.yourAnswer || '') : '',
                correctAnswer: hasDetail ? (detail.correctAnswer || '') : '',
              }} />
            {canOpenModel && <Button iconEnd="arrow-right" variant="link" size="sm" onClick={onOpenModel}>{ui("打开模型设置")}</Button>}
            <Button variant="quiet" size="sm" onClick={onDismissRescue}>{ui("取消")}</Button>
          </div>
        </div>
      )}
      {rescuePrompt?.type === "consent" && (
        <div className="wb-consent" role="group" aria-label={ui("确认补一张前置小卡")}>
          <strong>{ui("要开启后台准备并补一张前置小卡吗？")}</strong>
          <p>{ui("这会在后台写一张更基础的前置小卡（约 1 次轻量调用），写好后放进「为你定制」；同时会在设置里开启后台准备，随时可以去那里关掉。")}
            {canOpenSettings && <>{" "}<Button iconEnd="arrow-right" variant="link" size="sm" onClick={onOpenProfileSettings}>{ui("前往设置")}</Button></>}</p>
          <div className="wb-consent-actions">
            <Button variant="secondary" size="sm" icon="sparkle" busy={rescuing} lock={disabled}
              onClick={() => onRescue('easier', item, { consent: true })}>{ui("同意并生成")}</Button>
            <Button variant="quiet" size="sm" lock={rescuing} onClick={onDismissRescue}>{ui("取消")}</Button>
          </div>
        </div>
      )}
      {rescuePrompt?.type === "no-model" && (
        <InlineMessage className="wb-leech__notice" tone="warning" boxed actionsBelow
          action={canOpenModel ? { label: ui("打开模型设置"), iconEnd: "arrow-right", onClick: onOpenModel } : undefined}
          onDismiss={onDismissRescue}>
          {rescuePrompt.text || rescueGate(rescuePrompt.kind, { modelReady: false, canChat }).text}
        </InlineMessage>
      )}
      {otherOpen && (
        <div id={otherId} className="wb-leech__actions wb-leech__other" data-rescue-other="">
          {rec.route !== 'rescue_companion' && experimentBtn('quiet')}
          {rec.route !== 'fix_question' && (
            <Tooltip layer content={rescueTip('fix')}><Button variant="quiet" size="sm" data-rescue="fix" disabled={disabled} lock={rescuing} onClick={() => onRescue('fix', item)}>{ui("这题有问题，交给后台修")}</Button></Tooltip>
          )}
          <Tooltip layer content={rescueTip('easier')}><Button variant="quiet" size="sm" data-rescue="easier" disabled={disabled} lock={rescuing} onClick={() => onRescue('easier', item)}>{ui("太难了，补一张前置小卡")}</Button></Tooltip>
          <HandOff id="question.stubborn" shape="quiet" what="让主会话和你一起看这道题：是你还没弄懂，还是题目本身有问题" disabled={disabled || rescuing}
            input={{ course, deckId: item.deckId, cardId: item.cardId, topic: item.topic || '', prompt: plainPrompt(item.prompt) }} />
          <Tooltip layer content={rescueTip('pause')}><Button variant="quiet" size="sm" data-rescue="pause" disabled={disabled} lock={rescuing} onClick={() => onRescue('pause', item)}>{ui("暂停此题")}</Button></Tooltip>
        </div>
      )}
    </div>
  );
}

function VariantControl({ state, onGenerate, onPractice, disabled }) {
  if (state.kind === "preparing")
    return <span className="wb-var is-busy" role="status"><span className="sh-spinner wb-var__spinner" aria-hidden="true" />{ui("生成中…")}</span>;
  if (state.kind === "ready")
    return (
      <span className="wb-var is-ready">
        <Icon className="sh-icon--inline wb-var__icon" name="success" />{uiFormat("已备好 {0} 道", [state.count])}
        {onPractice && <Button iconEnd="arrow-right" variant="link" size="sm" disabled={disabled} onClick={onPractice}>{ui("去练")}</Button>}
      </span>
    );
  if (state.kind === "failed")
    return (
      <span className="wb-var is-failed">
        <span>{variantFailureText(state.message)}</span>
        {onGenerate && <Button variant="quiet" size="sm" disabled={disabled} onClick={onGenerate}>{ui("重试")}</Button>}
      </span>
    );
  return onGenerate
    ? <Tooltip layer content={generateTip()}><Button variant="quiet" size="sm" icon="sparkle" disabled={disabled} onClick={onGenerate}>{ui("生成变式")}</Button></Tooltip>
    : null;
}

const LONG_DETAIL_CHARS = 420;
const LONG_MISCONCEPTION_CHARS = 240;

/** Renders study text or plain learner text, collapsing long blocks with an accessible expand/collapse toggle instead of silently slicing them. */
function ExpandableText({ text, plain = false, threshold = LONG_DETAIL_CHARS }) {
  const [open, setOpen] = useState(false);
  const raw = String(text ?? "");
  const isLong = raw.length > threshold;
  const content = plain ? <StudyInline text={raw} /> : <Markdown text={raw} links={false} />;
  if (!isLong) return content;
  return (
    <div className={"wb-expandable" + (open ? " is-open" : "")} data-expandable={open ? "open" : "collapsed"}>
      <div className="wb-expandable__body">{content}</div>
      <Button variant="link" size="sm" className="wb-expandable__toggle" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        {open ? ui("收起") : ui("展开全文")}
      </Button>
    </div>
  );
}

/** One fact of an opened mistake. The correct answer, the explanation and the pitfall are study text: drawn as Markdown, so formulas are formulas. What the
 * learner typed (`plain`) is theirs: only its formulas are drawn, no Markdown marks change it. */
function DetailLine({ label, children, plain = false, collapseAt = LONG_DETAIL_CHARS }) {
  const shown = typeof children !== "string"
    ? children
    : <ExpandableText text={children} plain={plain} threshold={collapseAt} />;
  return children ? <div className="wb-fact"><dt>{label}</dt><dd>{shown}</dd></div> : null;
}

function renderHighlightedText(text, query) {
  const value = String(text ?? "");
  const trimmed = String(query ?? "").trim();
  if (!trimmed || !value) return value;
  return highlightParts(value, trimmed).map((part, index) => (
    part.match ? <span key={index} className="wb-hit">{part.text}</span> : <React.Fragment key={index}>{part.text}</React.Fragment>
  ));
}

const PromptPreview = memo(function PromptPreview({ text, query }) {
  const trimmed = String(query ?? "").trim();
  const parsed = useMemo(() => {
    if (!trimmed) return null;
    const plain = plainPrompt(text);
    const pieces = splitStudyMath(plain).map((piece) => (typeof piece === "string" || piece.raw.startsWith("\\begin{")
      ? piece
      : { ...piece, display: false }));
    return { plain, pieces, hasMath: pieces.some((piece) => typeof piece !== "string") };
  }, [text, trimmed]);
  if (!trimmed || !parsed) return <StudyInline text={text} />;
  if (!parsed.hasMath) return renderHighlightedText(parsed.plain, trimmed);
  return parsed.pieces.map((piece, at) => {
    if (typeof piece === "string") return <React.Fragment key={at}>{renderHighlightedText(piece, trimmed)}</React.Fragment>;
    if (piece.raw.startsWith("\\begin{")) return <React.Fragment key={at}>{piece.raw.replace(/\s+/g, " ")}</React.Fragment>;
    return <StudyMath key={at} formula={piece} />;
  });
});

export function resolveCardSourceTarget(item, { deckById, cardByRef, sourceById, sources = [] } = {}) {
  if (!item || !Array.isArray(sources) || !sources.length) return null;
  const deck = deckById?.get(item.deckId) || null;
  const card = cardByRef?.get(`${item.deckId}\0${item.cardId}`) || null;
  if (card) {
    const usable = usableCitations(card, sources);
    const pick = usable.find((citation) => citation.selection) || usable[0];
    if (pick) {
      return {
        source: pick.selection ? { ...pick.source, selection: pick.selection } : pick.source,
        quote: pick.quote || pick.selection?.quote || "",
        peekPage: pick.selection?.page ?? pick.page ?? card.page ?? undefined,
      };
    }
    if (card.sourceId) {
      const src = sourceById?.get(card.sourceId);
      if (src && !isJsonCardSource(src)) return { source: src, quote: card.quote || "", peekPage: card.page ?? undefined };
    }
    return null;
  }
  const itemCited = firstCitation(item, sources);
  if (itemCited) return { ...itemCited, peekPage: itemCited.source?.selection?.page ?? itemCited.source?.document?.page ?? item.page ?? undefined };
  const fallbackId = item.sourceId || (!deck?.cards ? (deck?.sourceId || deck?.case?.sourceId) : null);
  if (fallbackId) {
    const src = sourceById?.get(fallbackId);
    if (src && !isJsonCardSource(src)) return { source: src, quote: item.quote || "", peekPage: item.page ?? undefined };
  }
  return null;
}

function RowDetail({ id, item, course, detail, variants, recs, shortName, rescuePrompt, rescuing, experimentState, initialOtherOpen, canOpenModel, canOpenSettings, onPractice, onRescue, onStartExperiment, onOpenConfusable, onOpenBook, onPracticePrereq, onDismissRescue, onOpenModel, onOpenProfileSettings, onOpenSource, companionTarget, onOpenCompanion, disabled }) {
  const ready = detail && detail !== "loading" && !detail?.error;
  const yourAnswerText = ready
    ? (detail.selfGrade !== null && detail.selfGrade !== undefined ? uiFormat("自评 {0} 分", [detail.selfGrade]) : detail.yourAnswer)
    : "";
  const hasClozeContext = Boolean(ready && detail.cloze?.text);
  const distractors = ready && Array.isArray(detail.distractorExplanations) ? detail.distractorExplanations : [];
  const joinedDistractors = distractors.length ? distractors.map((d) => d.explanation).join(" ") : "";
  const showExplanation = Boolean(ready && detail.explanation && (!joinedDistractors || detail.explanation !== joinedDistractors));
  const oralCorrection = ready ? detail.oralFeedback?.correction || null : null;
  const standaloneCorrection = ready && detail.correction && detail.correction !== oralCorrection ? detail.correction : null;
  const hasCompare = Boolean(!hasClozeContext && yourAnswerText && detail?.correctAnswer);
  return (
    <div className="wb-detail" id={id}>
      {item.similarWin && <p className="muted" data-similar-win="">{similarWinLine()}</p>}
      {(detail?.socratic || item.socratic) && (() => {
        const soc = detail?.socratic || item.socratic;
        const helped = (soc.hintLevel ?? 0) > 0;
        return (
          <p className="muted" data-socratic-meta="">
            {soc.retellPassed
              ? (helped ? ui("苏格拉底带学：自己讲清楚了，期间用过提示") : ui("苏格拉底带学：没用提示就讲清楚了"))
              : (helped ? ui("苏格拉底带学：用过提示，还没讲清楚") : ui("苏格拉底带学：聊过，还没讲清楚"))}
          </p>
        );
      })()}
      {detail === "loading" || detail === undefined ? <LoadingState label={ui("正在读取详情…")} />
        : detail?.error ? <InlineMessage tone="error">{ui("没能读取这道题的详情。收起这道题再点开，就会重新读取。")}</InlineMessage>
          : (
            <>
              <dl className="wb-facts">
                <DetailLine label={ui("上次答错")}>{detail.missedAt ? formatDateTime(detail.missedAt, "stamp") : ""}</DetailLine>
                {hasClozeContext ? (
                  <>
                    {yourAnswerText && !Object.keys(detail.clozeAnswers || {}).length && <DetailLine label={ui("你的答案")} plain>{yourAnswerText}</DetailLine>}
                    <DetailLine label={ui("填空上下文")}>
                      <Cloze card={{ kind: "cloze", cloze: detail.cloze }} values={detail.clozeAnswers || {}} onChange={() => {}} disabled
                        details={detail.clozeDetails || null} solution={{ cloze: detail.cloze }} />
                    </DetailLine>
                  </>
                ) : hasCompare ? (
                  <div className="wb-compare">
                    <DetailLine label={ui("你的答案")} plain>{yourAnswerText}</DetailLine>
                    <DetailLine label={ui("正确答案")}>{detail.correctAnswer}</DetailLine>
                  </div>
                ) : (
                  <>
                    <DetailLine label={ui("你的答案")} plain>{yourAnswerText}</DetailLine>
                    <DetailLine label={ui("正确答案")}>{detail.correctAnswer}</DetailLine>
                  </>
                )}
                {distractors.length > 0 && (
                  <DetailLine label={ui("所选错项辨析")}>
                    <ul className="wb-distractors">
                      {distractors.map((entry, idx) => (
                        <li key={entry.id || idx}>
                          {entry.text && <strong className="wb-distractors__choice"><StudyInline text={entry.text} /></strong>}
                          <ExpandableText text={entry.explanation} threshold={LONG_DETAIL_CHARS} />
                        </li>
                      ))}
                    </ul>
                  </DetailLine>
                )}
                {detail.oralFollowup?.question && (
                  <DetailLine label={ui("追问与补充")}>
                    <div className="wb-oral-followup">
                      <p>{detail.oralFollowup.question}</p>
                      <p className="muted"><StudyInline text={detail.oralFollowup.answer || ui("未答")} /></p>
                    </div>
                  </DetailLine>
                )}
                {detail.oralFeedback?.reason && (
                  <DetailLine label={ui("口头评估反馈")}>{detail.oralFeedback.reason}</DetailLine>
                )}
                <DetailLine label={ui("带学反馈")} plain>{detail.reason}</DetailLine>
                {showExplanation && <DetailLine label={ui("解析")}>{detail.explanation}</DetailLine>}
                <DetailLine label={ui("易错点")} collapseAt={LONG_MISCONCEPTION_CHARS}>{detail.misconception}</DetailLine>
              </dl>
              {detail.rubric && <RubricResult rubric={detail.rubric} compact />}
              {oralCorrection && <CorrectionCard feedback={{ correction: oralCorrection }} />}
              {standaloneCorrection && <CorrectionCard feedback={{ correction: standaloneCorrection }} />}
            </>
          )}
      {item.leech && onRescue && (
        <LeechRescue item={item} course={course} detail={detail} companionTarget={companionTarget} experimentState={experimentState}
          disabled={disabled} rescuePrompt={rescuePrompt} rescuing={rescuing} initialOtherOpen={initialOtherOpen}
          canOpenModel={canOpenModel} canOpenSettings={canOpenSettings}
          onRescue={onRescue} onStartExperiment={onStartExperiment} onOpenExperiment={onOpenCompanion}
          onOpenConfusable={onOpenConfusable} onOpenBook={onOpenBook} onPracticePrereq={onPracticePrereq}
          onDismissRescue={onDismissRescue} onOpenModel={onOpenModel} onOpenProfileSettings={onOpenProfileSettings} />
      )}
      {variants.length > 0 && (
        <div className="wb-sub">
          <h4>{ui("这道题的变式")}</h4>
          <ul>{variants.map((prompt, index) => <li key={index}><StudyInline text={prompt} /></li>)}</ul>
        </div>
      )}
      {recs.length > 0 && (
        <div className="wb-sub">
          <h4>{ui("同类题")}</h4>
          <ul>
            {recs.map((rec) => {
              const fullPrompt = plainPrompt(rec.prompt);
              return (
                <li key={rec.cardId} className="wb-sub-rec">
                  {fullPrompt.length > PROMPT_TIP_MIN
                    ? <Tooltip layer content={fullPrompt} anchorClassName="wb-prompt-tip">
                      <span tabIndex={0} className="wb-prompt"><StudyInline text={rec.prompt} /></span>
                    </Tooltip>
                    : <span className="wb-prompt"><StudyInline text={rec.prompt} /></span>}
                  <span className="wb-why">{reasonText(rec.reasons[0])}</span>
                  <Button variant="quiet" size="sm" iconEnd="arrow-right" disabled={disabled} onClick={() => onPractice(rec)}>{ui("练")}</Button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <div className="wb-detail__foot">
        <small className="muted">{shortName(item.deckTitle)}</small>
        {companionTarget && onOpenCompanion && !(item.leech && onRescue && companionTarget.lessonMode === 'rescue') && (
          <Button variant="quiet" size="sm" iconEnd="arrow-right" onClick={() => onOpenCompanion(companionTarget)}>
            {companionSlideButtonLabel(companionTarget)}
          </Button>
        )}
        {onOpenSource && <Button iconEnd="arrow-right" variant="link" size="sm" onClick={onOpenSource}>{ui("打开出处")}</Button>}
      </div>
    </div>
  );
}

/** Two prop sets for a row that mean the same: everything is compared by identity but the variant state, which a poll rebuilds. */
const sameRow = (a, b) => Object.keys(a).every((key) => (key === 'state' ? sameVariantState(a.state, b.state) : a[key] === b[key]));

/* One question. Memoised, so opening a group, typing in the search box or a status poll redraws only the rows whose own props changed (the
   `handlers` are stable). */
export const Row = memo(function Row({ it, metaText, query = "", isOpen, state, detail, sourceTarget = null, companionTarget = null, experimentState = null, initialOtherOpen = false, recItems, shortName, canGenerate, canPracticePrepared, disabled, variantDisabled, handlers, limits, course, rescuePrompt = null, rescuing = false, canOpenModel = false, canOpenSettings = false, canOpenBook = false, canOpenConfusable = false, canPracticePrereq = false, history = false, mistake = "", showPractice = true }) {
  const detailId = `wb-detail-${it.cardId}`;
  const recs = useMemo(() => (isOpen ? relatedTo(recItems, it.cardId) : []), [isOpen, recItems, it.cardId]);
  const fullPrompt = plainPrompt(it.prompt);
  const overflowTip = fullPrompt.length > PROMPT_TIP_MIN || (metaText && metaText.length > META_TIP_MIN)
    ? joinMeta([metaText, fullPrompt])
    : "";
  const toggleBtn = (
    <FoldButton className="wb-row-toggle" open={isOpen} controls={detailId} data-card-id={it.cardId} onClick={() => handlers.open(it)}>
      <Icon name="chevron" size={16} className="wb-chevron" />
      <span className="wb-meta">{renderHighlightedText(metaText, query)}</span>
      <span className="wb-prompt"><PromptPreview text={it.prompt} query={query} /></span>
    </FoldButton>
  );
  return (
    <li className={"wb-row" + (isOpen ? " is-open" : "")}>
      <div className="wb-row-line">
        {overflowTip
          ? <Tooltip layer content={overflowTip} anchorClassName="wb-toggle-tip">{toggleBtn}</Tooltip>
          : toggleBtn}
        <StatusMark kind={statusOf(it)} history={history} />
        {it.leech && <LeechMark limits={limits} />}
        {history && (
          <span className="wb-fixed">
            {it.fragileFix
              ? <Badge tone="warning" size="sm" className="wb-fixed-mark">{it.recheck === "ready" ? ui("可以复验") : ui("隔日后可复验")}</Badge>
              : <Badge tone="success" size="sm" icon="success" className="wb-fixed-mark">{ui("已订正")}</Badge>}
            <span className="wb-fixed-meta">{mistake}</span>
          </span>
        )}
        {(canGenerate || state.kind === "ready") && (
          <VariantControl state={state} disabled={variantDisabled}
            onGenerate={canGenerate ? () => handlers.generate(it) : undefined}
            onPractice={canPracticePrepared ? () => handlers.practicePrepared(it) : undefined} />
        )}
        {showPractice && (
          <Button variant="quiet" size="sm" iconEnd="arrow-right" disabled={disabled}
            aria-label={uiFormat("练习 {0}：{1}", [it.topic || ui("未分类"), it.prompt])}
            onClick={() => handlers.practice(it)}>{ui("练")}</Button>
        )}
      </div>
      {isOpen && (
        <RowDetail id={detailId} item={it} course={course} detail={detail} shortName={shortName} disabled={disabled}
          rescuePrompt={rescuePrompt} rescuing={rescuing} experimentState={experimentState} initialOtherOpen={initialOtherOpen}
          canOpenModel={canOpenModel} canOpenSettings={canOpenSettings}
          variants={state.kind === "ready" ? state.prompts : []}
          recs={recs}
          onPractice={handlers.practiceRec} onRescue={handlers.rescue} onStartExperiment={handlers.startExperiment}
          onOpenConfusable={canOpenConfusable ? handlers.openConfusable : undefined}
          onOpenBook={canOpenBook ? handlers.openBook : undefined}
          onPracticePrereq={canPracticePrereq ? handlers.practicePrereq : undefined}
          onDismissRescue={handlers.dismissRescue} onOpenModel={handlers.openModel} onOpenProfileSettings={handlers.openProfileSettings}
          onOpenSource={sourceTarget ? () => handlers.openSource(sourceTarget) : undefined}
          companionTarget={companionTarget}
          onOpenCompanion={handlers.openCompanion} />
      )}
    </li>
  );
}, sameRow);
