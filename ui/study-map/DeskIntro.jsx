import React from 'react';
import { ui, uiFormat } from '../i18n.js';
import { AddSourceButton, Button, Icon, Tooltip } from '../components/index.js';
import { ParkedChip, isParked } from '../CourseActive.jsx';
import CourseRoute from '../CourseRoute.jsx';
import FocusProgressLine from './FocusProgressLine.jsx';
import MethodLine from './MethodLine.jsx';
import { TERMS } from '../mastery-terms.js';
import MasteryBar from './MasteryBar.jsx';
import { HandOff } from '../hand-off/HandOff.jsx';
import FrontDoor from './FrontDoor.jsx';
import { useStudy } from '../study-context.jsx';
import LetterpressNumber from '../letterpress/LetterpressNumber.jsx';
import PaceMeta from '../pace/PaceMeta.jsx';
import { liteShows } from '../lite-view.js';

/** The mastery of the current course (and the whole library when it differs), with what the words mean on hover. */
function DeskMastery({ mastery, onOpenMasteryMap }) {
  const { primary, course, whole, name, others } = mastery;
  const title = `${course ? uiFormat('「{0}」的掌握度 {1}%（{2} 题）', [name || ui('未分类课程'), course.value, course.cards]) : uiFormat('所有课程的掌握度 {0}%', [primary.value])}\n${ui(TERMS.mastery.hint)}\n${ui(TERMS.mastered.hint)}`;
  return (
    <div className="desk-mastery" data-tour="home-mastery">
      <span className="desk-mastery-value">{typeof primary.value === 'number' && Number.isFinite(primary.value) ? <LetterpressNumber value={primary.value} /> : primary.value}<small>%</small></span>
      <Tooltip layer content={title}><span className="desk-mastery-label" tabIndex={0}>{ui(TERMS.mastery.label)}</span></Tooltip>
      <MasteryBar node={primary.node} />
      {onOpenMasteryMap && <Button variant="link" size="sm" iconEnd="arrow-right" className="sh-btn--ink" data-tour="home-graph" onClick={onOpenMasteryMap}>{ui('图谱')}</Button>}
      {others && whole && <span className="desk-mastery-all"><Tooltip layer content={uiFormat('全部课程合计 {0} 题', [whole.cards])}><span tabIndex={0}>{ui('所有课程')}{' '}<strong>{whole.value}%</strong></span></Tooltip></span>}
    </div>
  );
}

/** Runs left half done, other than the one the card offers: resume or end each. */
function OtherRuns({ runs, otherCourse, resume, endRun }) {
  const { busy } = useStudy();
  return (
    <details className="resume-list">
      <summary>{uiFormat('另有 {0} 组练习未完成', [runs.length])}</summary>
      {runs.map((r) => (
        <div className="resume-row" key={r.id}>
          <Button variant="surface" className="resume" lock={busy} onClick={() => resume(r.id)}>
            <span>
              <span className="eyebrow resume__eyebrow">{[otherCourse(r) || ui('继续上次学习'), r.inactive ? ui('未激活') : ''].filter(Boolean).join(' · ')}</span>
              <strong>{r.title}</strong>
            </span>
            <span className="row-end">{r.index + 1} / {r.total}<Icon name="arrow-right" className="sh-icon--inline" /></span>
          </Button>
          <Button variant="quiet" size="sm" lock={busy} onClick={() => endRun(r.id)} title={ui('结束此轮，保留已答记录')}>{ui('结束')}</Button>
        </div>
      ))}
    </details>
  );
}

/** Course progress and optional starts, after the desk's primary action in DOM order. */
export default function DeskIntro({ data, home, mastery, start, resume, endRun, onCourseSettings, onGenerateFocus, onOpenMasteryMap, lite = false, alternateAction, reread }) {
  const { busy } = useStudy();
  const { route, plan, alternatives, otherRuns, otherCourse } = home;
  const currentEntry = (data.focus?.courses || []).find((course) => course.name === data.focus?.course);
  const paceForecast = data?.paceForecast;
  const focusedCourse = data.focus?.course;
  const extras = liteShows(lite, 'home.course-extras');
  const folded = plan.kind === 'empty' ? plan.more || [] : [];
  const topic = extras && data.next;
  const topicHint = topic && uiFormat('课程里下一个没掌握的主题 · 掌握 {0}%', [topic.mastery]);
  const offers = plan.kind !== 'empty';
  const coursePace = paceForecast
    ? (focusedCourse != null && focusedCourse !== '*'
      ? (paceForecast.courses?.[focusedCourse] || null)
      : (paceForecast.library || null))
    : null;
  return (
    <div className="desk-intro">
      {isParked(currentEntry) && <p className="course-parked-line desk-parked-line"><ParkedChip course={currentEntry} />
        <small>{ui('未激活的课程不进入到期复习和推荐；随时可以再激活')}</small></p>}
      {extras && <>
        {route && <CourseRoute route={route} />}
        <MethodLine method={data.focus?.method} courseId={data.focus?.courseId} onCourseSettings={onCourseSettings} />
        <FocusProgressLine progress={data.focus?.progress} courseId={data.focus?.courseId} lock={busy} start={start} onCourseSettings={onCourseSettings} onGenerateFocus={onGenerateFocus} />
        {mastery.primary && <DeskMastery mastery={mastery} onOpenMasteryMap={onOpenMasteryMap} />}
        {coursePace && <PaceMeta className="desk-pace" variant="course" forecast={coursePace} pace={paceForecast?.pace} asOf={paceForecast?.asOf} />}
      </>}
      {plan.kind === 'empty' && plan.also.length > 0 && (
        <p className="desk-also">
          {/* The other ways in beside 再添加资料 are text actions like it, so they are ink too (sh-btn--ink; the hand-off link by .desk-also in desk.css) and one size: one row, one system (#1074). */}
          {plan.also.map((entry) => (Array.isArray(entry) ? <Button key={entry[0]} variant="link" className="sh-btn--ink" icon={entry[2]} lock={busy} onClick={entry[1]}>{entry[0]}</Button>
            : <AddSourceButton key={entry.label} more variant="link" lock={busy} onClick={entry.onClick} />))}
        </p>
      )}
      {plan.kind === 'empty' && <p className="desk-also"><FrontDoor /></p>}
      {(offers || folded.length > 0) && (
        <details className="desk-more">
          <summary>{ui('其他开始方式')}</summary>
          {folded.length > 0 && <p className="desk-also">
            {folded.map(({ handOff }) => <HandOff key={handOff.id} id={handOff.id} input={handOff.input} lead={handOff.lead} copyLead={handOff.copyLead} what={handOff.what} copyWhat={handOff.copyWhat} copyLabel={handOff.copyLabel} size="md" disabled={busy} />)}
          </p>}
          {offers && topic && <p className="desk-also desk-topic">
            <span>{topic.deckTitle} › <strong>{topic.topic}</strong></span>
            <Tooltip layer content={`${topicHint}
${ui('按课程里题组和主题的顺序，这是第一个还没掌握的主题。')}`}>
              <Button variant="link" iconEnd="arrow-right" lock={busy} onClick={() => start({ mode: 'path', scope: [{ deckId: topic.deckId, topic: topic.topic }] })}>{ui('只学这个主题')}</Button>
            </Tooltip>
          </p>}
          {offers && <p className="desk-also">
            {/* The day's own start, moved here while the card says something else first (a missing model, a saved day plan): the same action, so it keeps the
                card button's usage id, and telemetry, the feature finder and the browser checks still find it (#1201, #1752). */}
            {alternateAction && <Button variant="link" wrap icon={alternateAction.icon} iconEnd={alternateAction.icon ? undefined : 'arrow-right'} lock={busy} data-usage="home.start" onClick={alternateAction.run}>{alternateAction.label}</Button>}
            {alternatives.map(([label, run, hint]) => {
              const btn = <Button key={label} variant="link" lock={busy} onClick={run}>{label}</Button>;
              return hint ? <Tooltip key={label} layer content={hint}>{btn}</Tooltip> : btn;
            })}
          </p>}
          {offers && <p className="desk-also"><FrontDoor /></p>}
          {reread}
        </details>
      )}
      {otherRuns.length > 0 && <OtherRuns runs={otherRuns} otherCourse={otherCourse} resume={resume} endRun={endRun} />}
    </div>
  );
}
