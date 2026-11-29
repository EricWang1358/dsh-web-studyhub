import React, { useState } from 'react';
import { Button, LoadingState, PageHeader } from '../components/index.js';
import { ui, uiFormat } from '../i18n.js';
import { joinMeta } from '../format.js';
import { pageAvailable } from '../capabilities.js';
import { courseMatcher, courseNamesOf, readPageScope } from '../PageScope.jsx';
import { buildsInScope, buildsOf, pointLists } from '../exam-prep/model.js';
import { recentExams } from '../exam-format.js';
import { examSoonText, upcomingExamInFocus } from '../exam-soon.js';
import { useStudy } from '../study-context.jsx';
import { useLiveEffect } from '../use-async.js';
import { useInjectCss } from '../shared.js';
import css from './exam-hub.css';

/** A supported read returns spec:null when no calibration exists. A missing or unknown reply carries no evidence either way. */
export function calibrationCounts(response) {
  if (response?.spec === null) return { confirmed: 0, total: 0 };
  const families = response?.spec?.taskFamilies;
  if (!Array.isArray(families)) return null;
  return { confirmed: families.filter(family => family?.calibrated).length, total: families.length };
}

function useCalibration(data, course, enabled) {
  const { call } = useStudy();
  const [result, setResult] = useState(null);
  const root = data.root;
  useLiveEffect(live => {
    if (!enabled) return;
    call('coach.calibration.get', { course }).then(response => {
      if (live()) setResult({ course, root, counts: calibrationCounts(response) });
    }, () => { if (live()) setResult({ course, root, counts: null }); });
  }, [call, root, course, enabled]);
  if (!enabled || result?.course !== course || result.root !== root) return { status: <LoadingState inline label={ui('正在读取…')} /> };
  if (!result.counts) return { status: ui('没能读取校准记录') };
  const { confirmed, total } = result.counts;
  return { done: total > 0 && confirmed === total, status: total ? uiFormat('已核对 {0}/{1} 项考法', [confirmed, total]) : ui('还没有校准记录') };
}

const scopeName = scope => scope === '*' ? ui('全部课程') : scope || ui('未分类');

function savedScope(root, page, fallback) {
  const value = readPageScope(root, page);
  return typeof value === 'string' ? value : fallback;
}

// Older snapshots name the decks of a submitted paper by title only. An ambiguous title, a
// mixed-course paper or an unscoped oral report cannot establish a score for a specific course.
function recentInScope(data, scope) {
  const within = courseMatcher(data, scope);
  return recentExams(data).find(exam => scope === '*' || (exam.decks.length > 0 && exam.decks.every(title => {
    const matches = (data.decks || []).filter(deck => deck.title === title);
    return matches.length > 0 && matches.every(deck => within(deck.course ?? deck.folder ?? ''));
  })));
}

function Step({ title, when, status, action }) {
  return (
    <li className="exam-hub__step">
      <div className="exam-hub__copy">
        <h2>{title}</h2>
        <p>{when}</p>
        <small>{status}</small>
      </div>
      {action}
    </li>
  );
}

export default function ExamHub({ data, onOpen }) {
  useInjectCss(css, 'study-exam-hub');
  const scope = data.focus?.course ?? '*';
  const canCoach = pageAvailable(data, 'examcoach'), canPrep = pageAvailable(data, 'examprep'), canMock = pageAvailable(data, 'exam');
  const named = scope && scope !== '*';
  const calibration = useCalibration(data, scope, canCoach && named);
  const known = courseNamesOf(data);
  const prepScope = savedScope(data.root, 'examprep', scope);
  const mockScope = savedScope(data.root, 'exam', scope);
  const lists = canPrep ? pointLists(data, { scope: prepScope, known }) : [];
  const building = canPrep && buildsInScope(buildsOf(data), prepScope, known).some(build => build.live);
  const latest = canMock && recentInScope(data, mockScope);
  const exam = named && data.courses?.find(item => item?.name === scope);
  const near = upcomingExamInFocus(data);
  // A matching exam in its final week takes priority. Otherwise offer the first unfinished
  // preparation step, then a mock paper. Every available tool can always be opened directly.
  let next = canMock ? 'exam' : canPrep ? 'examprep' : 'examcoach';
  if (canPrep && !lists.length && !building) next = 'examprep';
  if (canCoach && !calibration.done) next = 'examcoach';
  if (canMock && near && courseMatcher(data, mockScope)(near.course)) next = 'exam';
  const variant = page => page === next ? 'primary' : 'secondary';
  const scoped = (value, status) => joinMeta([value !== scope && scopeName(value), status]);
  const prepStatus = building ? ui('正在生成考点清单') : lists.length ? uiFormat('已有 {0} 份考点清单', [lists.length]) : ui('还没有考点清单');
  const mockStatus = Number.isFinite(latest?.scorePct) ? uiFormat('上次模拟得分 {0}%', [latest.scorePct])
    : latest ? ui('已有模拟记录') : ui('最近没有模拟成绩');
  return (
    <section className="page exam-hub" data-page="examhub">
      <PageHeader data-tour="examhub-head" title={ui('考试')} eyebrow={scopeName(scope)}
        description={near ? examSoonText(near) : exam?.exam?.date ? uiFormat('考试日期：{0}', [exam.exam.date]) : named ? ui('还没有设考试日期，也可以开始备考。') : undefined} />
      <ol className="exam-hub__steps">
        {canCoach && <Step title={ui('校准考法')} when={ui('拿到往年样卷或考试说明时，先核对会考哪些题型。')}
          status={named ? calibration.status : ui('在教练里按课程查看校准记录')}
          action={<Button variant={variant('examcoach')} iconEnd="arrow-right" data-usage="examhub.coach" onClick={() => onOpen('examcoach')}>{ui('打开考试教练')}</Button>} />}
        {canPrep && <Step title={ui('补缺口')} when={ui('考法明确后，对照考点清单补上还没复习的内容。')}
          status={scoped(prepScope, prepStatus)}
          action={<Button variant={variant('examprep')} iconEnd="arrow-right" data-usage="examhub.prep" onClick={() => onOpen('examprep')}>{ui('打开备考补习')}</Button>} />}
        {canMock && <Step title={ui('整套模拟')} when={ui('考前几天，按正式考试的题型和时长做一套题。')}
          status={scoped(mockScope, mockStatus)}
          action={<Button variant={variant('exam')} iconEnd="arrow-right" data-usage="examhub.mock" onClick={() => onOpen('exam')}>{ui('打开模拟考试')}</Button>} />}
      </ol>
    </section>
  );
}
