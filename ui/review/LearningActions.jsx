import React, { useEffect, useState } from "react";
import { ui, uiFormat, uiLocale } from "../i18n.js";
import { Chip } from "../components/index.js";
import ModelSetupGate from "../ModelSetupGate.jsx";
import { reviewEntryKey } from "../async.js";
import TeachingStatus from "./TeachingStatus.jsx";
import TeachingPanel from "./TeachingPanel.jsx";
import CoachQuickCheck from "./CoachQuickCheck.jsx";
import { LazyRetellPanel as RetellPanel, LazySimilarTry as SimilarTry } from "./LazyLearningLoop.jsx";
import { companionSlideButtonLabel, openCompanionTarget, resolveCompanionTarget } from "../companions/companion-ref.js";

/* The ways to learn from an answered question, in one row under its explanation and Q&A (ui/review/QuestionRun.jsx): 逐步理解 and 计算题引导练习 (guided
   teaching, teach.start), 用自己的话讲一遍 (#1016, its panel opens under the row) and, after a wrong answer, 试一道同类题 (#1015; on the finished 逐步理解
   panel instead, where it is the next step). Each needs the model except 试一道同类题's finder: without one the model gate shows in place of a call. */

/** session: useReviewSession(); data: the snapshot; model: modelReadiness(data); onModelSettings; openModal: the app's modal opener (sources). */
export default function LearningActions({ session, data, model, onModelSettings, openModal, hideReturn }) {
  const { run, entry, teachingBusy, teachingError, actions } = session;
  const teaching = entry.teaching;
  const key = reviewEntryKey(run);
  const [gate, setGate] = useState(false);
  const [activity, setActivity] = useState(null);
  const active = activity ?? (teaching ? "teaching" : "");
  useEffect(() => { if (model.ready) setGate(false); }, [model.ready]);
  if (!run.feedback || run.mode === "exam") return null;
  const language = uiLocale().startsWith("en") ? "en" : "zh";
  const checkEligible = !run.feedback.selfReported && (run.feedback.correct === false || (Number.isInteger(run.feedback.grade) && run.feedback.grade < 3));
  const teach = (mode) => {
    setActivity("teaching");
    if (teaching?.mode === mode) return;
    if (!model.ready) setGate(true);
    else if (!teachingBusy) actions.teachingAct("teach.start", { mode, language });
  };
  const citations = run.solution?.citations || [];
  const hasCitedSource = citations.some((cite) => cite?.sourceId && (!Array.isArray(data?.sources) || data.sources.some((item) => item.id === cite.sourceId)));
  const calculationAvailable = hasCitedSource || teaching?.mode === "calculation";
  // 去原文看这段: the citation the AI pointed at (else the first), through the explanation's own way to a source.
  const openCite = (index) => {
    const cite = citations[index ?? 0] || citations[0], source = data?.sources?.find((item) => item.id === cite?.sourceId);
    if (source) openModal({ type: "source", source, quote: cite.quote, back: true });
  };
  const deck = data?.decks?.find((item) => item.id === run.deckId);
  const companionTarget = resolveCompanionTarget({
    card: run.card,
    solution: run.solution,
    courses: data?.courses,
    sources: data?.sources,
    fallbackCourse: deck?.course ?? deck?.folder ?? "",
  });
  const openCompanion = companionTarget && openModal
    ? () => openCompanionTarget(openModal, companionTarget)
    : null;
  return (
    <div className="learning-actions">
      <div className="assist-actions" aria-label={ui("引导学习方式")}>
        {checkEligible && <Chip selected={active === "check"} onClick={() => { setGate(false); setActivity(active === "check" ? "" : "check"); }}>{ui("错因小检查")}</Chip>}
        <Chip selected={active === "teaching" && teaching?.mode === "understanding"} onClick={() => teach("understanding")}>{ui("逐步理解")}</Chip>
        <Chip selected={active === "retell"} data-usage="review.retell" onClick={() => { setGate(false); setActivity(active === "retell" ? "" : "retell"); }}>
          {ui("用自己的话讲一遍")}
        </Chip>
        {!(active === "teaching" && teaching?.complete) && <SimilarTry session={session} data={data} model={model} onModelSettings={onModelSettings} hideReturn={hideReturn}
          showDetails={active === "similar" || active === ""}
          onActivate={() => { setGate(false); setActivity("similar"); }} />}
      </div>
      {active === "check" && checkEligible && <CoachQuickCheck key={key} runId={run.id} index={run.index} />}
      {active === "teaching" && <>
        {gate && !model.ready && <ModelSetupGate variant="inline" feature="welcome" model={model} onOpenSettings={onModelSettings} />}
        {!teaching && <TeachingStatus busy={teachingBusy} failure={teachingError} onCancel={actions.cancelTeaching} onRetry={actions.retryTeaching} />}
        <TeachingPanel session={session} data={data} model={model} onModelSettings={onModelSettings} hideReturn={hideReturn} />
      </>}
      {active === "retell" && <RetellPanel key={key} op="teach.retell" args={{ deckId: run.deckId, cardId: run.card.id }} draftKey={`card:${run.deckId}:${run.card.id}`}
        model={model} onModelSettings={onModelSettings} onSource={citations.length ? openCite : undefined} onClose={() => setActivity("")} />}
      {(openCompanion || calculationAvailable) && <details className="post-answer-more">
        <summary className="post-answer-more__summary">{ui("其他巩固方式")}</summary>
        <div className="assist-actions">
          {calculationAvailable && <Chip selected={active === "teaching" && teaching?.mode === "calculation"} onClick={() => teach("calculation")}>{ui("计算题引导练习")}</Chip>}
          {openCompanion && <Chip onClick={openCompanion}>
            {companionTarget.label ? uiFormat("打开伴学页 · {0}", [companionTarget.label]) : companionSlideButtonLabel(companionTarget)}
          </Chip>}
        </div>
      </details>}
    </div>
  );
}
