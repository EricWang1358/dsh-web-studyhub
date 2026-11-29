/* What the guided flow studies and where it came from: the course line with an
   in-place course switcher, the readable references, and the shared note for a
   failed model call. Split out of WorkflowPortal so each piece renders (and is
   tested) on its own. */
import React, { useState } from "react";
import { ui, uiFormat } from "./i18n.js";
import Markdown from "./Markdown.jsx";
import { useInjectCss } from "./shared.js";
import { Button, Combobox, ConfirmDialog, Tooltip } from "./components/index.js";
import { courseEntries } from "./course-picker-entries.js";
import css from "./workflow-scope.css";

const PICKED = { route: "课程路线的这一批", none: "学习库里还没有相关的题目", ai: "AI 选的范围", match: "按名称匹配的范围", course: "没找到直接相关的主题，先学当前课程" };
const courseName = (name) => name || ui("未分类课程");
const clip = (text, n) => { const s = String(text || "").trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

/* The scope sentence: which course the topics come from, and how they were chosen. */
function scopeSentence(session, course, total, goal) {
  const name = courseName(course);
  if (session.pickedBy === "course") return uiFormat("「{0}」里没找到与「{1}」直接相关的主题，先学这门课的内容", [name, clip(goal, 24)]);
  if (session.pickedBy === "match") return uiFormat("在「{0}」课程里按名称匹配了 {1} 个主题", [name, total]);
  return uiFormat("在「{0}」课程里为你选了 {1} 个主题", [name, total]);
}

/* What this session covers, so the learner can see what was picked and from where. */
export function ScopeBar({ session, resources, disabled, onRescope, onStartNew }) {
  useInjectCss(css, "study-workflow-scope");
  const [asking, setAsking] = useState(null);
  const topics = resources.scopeTopics || [];
  if (!topics.length && !session.pickedBy) return null;
  const total = resources.scopeTopicCount || topics.length;
  const shown = topics.slice(0, 4).join("、");
  const course = session.course?.name;
  const named = typeof course === "string" && ["ai", "match", "course"].includes(session.pickedBy);
  const fallback = ["course", "none"].includes(session.pickedBy);
  const courses = resources.courses || [];
  const canSwitch = !!session.goal && !!session.course && session.pickedBy !== "route" && courses.some((item) => item.name !== course);
  const hint = canSwitch && !disabled ? resources.hint : null;
  const choose = (next) => {
    if (next === course) return;
    if (resources.rescope?.allowed === false) setAsking(next);
    else onRescope?.(next);
  };
  const topicLine = shown ? (total > 4 ? uiFormat("{0} 等 {1} 个主题", [shown, total]) : shown) : "";
  const decksTip = (resources.scopeDecks || []).join("、");
  return <div className="wf-scope">
    <p className={`wf-scope-line${fallback ? " is-fallback" : ""}`}>
      <Tooltip layer content={topics.join("、")} anchorClassName="wf-scope-tip">
        <span tabIndex={topics.length ? 0 : undefined}>
          {named ? scopeSentence(session, course, total, session.goal)
            : <>{ui(PICKED[session.pickedBy]) || ui("本次范围")}{topicLine ? "：" : ""}{!named && topicLine}</>}
        </span>
      </Tooltip>
      {resources.cardCount > 0 && <span className="wf-scope-count"><span aria-hidden="true"> · </span>{uiFormat("{0} 题", [resources.cardCount])}</span>}
    </p>
    {named && topicLine && <p className="wf-scope-topics">
      <Tooltip layer content={decksTip} anchorClassName="wf-scope-tip">
        <span tabIndex={decksTip ? 0 : undefined}>{session.pickedBy === "course" ? ui("先从这些主题学起：") : ""}{topicLine}</span>
      </Tooltip>
    </p>}
    {session.aiFailed && <p className="wf-scope-note">{ui("这次没能使用模型，已按名称匹配主题")}</p>}
    {canSwitch && !disabled && <div className="wf-scope-actions">
      <div className="wf-course-switch"><span>{ui("换课程")}</span>
        <Combobox label={ui("换课程")} value={course} onChange={choose} options={courseEntries({ courses, current: course })} searchPlaceholder={ui("搜索课程或章节")}
          emptyText={(query) => uiFormat("没有叫「{0}」的课程或章节", [query])} />
      </div>
      {hint && <p className="wf-scope-hint">{uiFormat("「{0}」可能更相关", [courseName(hint.course)])} · <Button variant="link" size="sm" onClick={() => choose(hint.course)}>{ui("切换到这门课")}</Button></p>}
    </div>}
    {asking !== null && <ConfirmDialog tone="primary" title={ui("换课程要开始新的学习")} cancelLabel={ui("先不换")}
      confirmLabel={uiFormat("为「{0}」开始新的学习", [courseName(asking)])} onClose={() => setAsking(null)}
      onConfirm={() => { const next = asking; setAsking(null); onStartNew?.(next); }}>
      <p>{ui("这次学习已经有练习作答，换课程会把记录混在一起。可以为另一门课开始一次新的学习，这次的记录会原样保留。")}</p>
    </ConfirmDialog>}
  </div>;
}

/* One bank-imported card, compactly: what it asks, the answer on request, where it is from. */
function ReadingCard({ card }) {
  return <div className="wf-ref-card">
    <p className="wf-ref-prompt">{card.prompt}</p>
    {card.answer && <details className="wf-ref-answer"><summary>{ui("看答案")}</summary><p>{card.answer}</p></details>}
    {card.deck && <cite>{card.deck}</cite>}
  </div>;
}

export const Readings = React.memo(function Readings({ resources }) {
  useInjectCss(css, "study-workflow-scope");
  const titles = new Map((resources.sources || []).map((source) => [source.id, source.title]));
  if (!resources.readings?.length) return <p className="muted">{ui("本次范围还没有关联资料。可以请主会话围绕这个主题补充讲解，或把自己的资料写在笔记里。")}</p>;
  return <details className="wf-readings"><summary>{ui("参考已有题解与引用材料")} <span className="muted">{uiFormat("{0} 条", [resources.readings.length])}</span></summary>
    <p className="muted small">{ui("这些是所选范围内的现有内容，可请主会话整理成连贯讲解。")}</p>
    {resources.readings.map((reading, index) => <article key={`${reading.deckId}:${reading.cardId}`}>
      <h4>{index + 1}. {reading.topic || ui("参考材料")}</h4>
      {reading.card && <ReadingCard card={reading.card} />}
      <Markdown text={reading.explanation} />
      {reading.citations?.map((citation, ci) => <blockquote key={ci}><Markdown text={citation.quote} /><cite>{`${titles.get(citation.sourceId) || ui("关联资料")}${citation.locator ? ` · ${citation.locator}` : ""}`}</cite></blockquote>)}
    </article>)}
  </details>;
});
