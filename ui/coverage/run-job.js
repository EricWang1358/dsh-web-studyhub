import { draftRunFacts, roundList, runFacts } from '../../lib/contracts/coverage-resume.js';
import { activeJobOf } from './active-job.js';
import { runLine, stopText } from './copy.js';

export { activeJobOf };

/** The line a job's own copy of its run says (「第 3/12 轮 · 覆盖 31% · 已用 1.2M tok · 预计还要 2.0M tok、约 25 分钟」): what replaces 「生成中 · 草稿 8/30 题」 while rounds are being made. '' for a plain job.
    `cover: false` (the draft page, which says the coverage once in its summary): the line leaves the figure out. */
export function jobRunLine(job, percent, { cover = true } = {}) {
  const run = job?.coverageRun;
  if (!run || !Array.isArray(run.list) || !run.list.length) return '';
  return runLine(runFacts({ rounds: roundList({ rounds: run.list }), run, percent: Number.isFinite(percent) ? percent : run.percent ?? null, job }), { interrupted: job.status === 'interrupted', cover });
}

/** The line a run says about itself, and the reason it stopped: used by the draft page, the home row and the status that replaces the top-up button while a run works.
    `cover: false` (the draft page): the coverage is said once by ui/coverage/CoverageFact.jsx, so the line has the rounds and the tokens only. */
export function runSummary(draft, jobs, percent, coverage, { cover = true } = {}) {
  const job = activeJobOf(draft, jobs), facts = draftRunFacts(draft, { job, percent, coverage });
  return facts ? { facts, job, line: runLine(facts, { interrupted: facts.interrupted && !facts.live, cover }), stop: facts.live || facts.interrupted ? '' : stopText(facts.stop) } : null;
}
