import React from 'react';
import { ui, uiFormat } from '../i18n.js';
import { Hint, InlineMessage } from '../components/index.js';
import { useInjectCss } from '../shared.js';
import { WorkspaceNote } from './WorkspaceNote.jsx';
import css from './desktop.css';

export { WorkspaceNote };

const LEGACY_PROBLEM_RE = /^无法打开学习库目录「([^」]+)」（([\s\S]+)），已暂时改用「([^」]+)」$/;
const KNOWN_PROBLEM_REASONS = new Set(['学习库目录不能包含配置文件所在目录', '目录不可写']);

function localizeProblemReason(reasonCode, reason) {
  if (reasonCode === 'contains-config-dir') return ui('学习库目录不能包含配置文件所在目录');
  if (reasonCode === 'not-writable' && (!reason || reason === '目录不可写')) return ui('目录不可写');
  if (typeof reason === 'string' && KNOWN_PROBLEM_REASONS.has(reason)) return ui(reason);
  return reason || '';
}

function resolveProblemParts(problem) {
  if (!problem || typeof problem !== 'object') return null;
  if (problem.root && problem.fallbackRoot) {
    return {
      root: problem.root,
      reason: localizeProblemReason(problem.reasonCode, problem.reason) || ui('目录不可写'),
      fallbackRoot: problem.fallbackRoot,
    };
  }
  if (typeof problem.message === 'string' && problem.message) {
    const legacy = LEGACY_PROBLEM_RE.exec(problem.message);
    if (legacy) {
      const [, root, rawReason, fallbackRoot] = legacy;
      return {
        root: problem.root || root,
        reason: localizeProblemReason(problem.reasonCode, problem.reason || rawReason),
        fallbackRoot,
      };
    }
  }
  return null;
}

function formatLibraryProblem(problem) {
  const parts = resolveProblemParts(problem);
  if (parts) {
    return uiFormat('无法打开学习库目录「{0}」（{1}），已暂时改用「{2}」', [parts.root, parts.reason, parts.fallbackRoot]);
  }
  if (typeof problem?.message === 'string' && problem.message) {
    return KNOWN_PROBLEM_REASONS.has(problem.message) ? ui(problem.message) : problem.message;
  }
  if (typeof problem?.reason === 'string' && problem.reason) {
    return localizeProblemReason(problem.reasonCode, problem.reason);
  }
  return '';
}

/* Under the library folder in Settings › 学习库与模型 (ui/host-parts.js LibraryNotice). */
export default function DesktopLibraryNotice({ binding }) {
  useInjectCss(css, 'study-desktop');
  const problemText = formatLibraryProblem(binding?.libraryProblem);
  return (
    <div className="desktop-library-note">
      <WorkspaceNote binding={binding} />
      {problemText && (
        <InlineMessage tone="warning" data-desktop-library-problem="">
          {problemText}
        </InlineMessage>
      )}
      <Hint data-desktop-library-move="">
        {ui('换文件夹不会搬动已有内容；要搬，先退出 StudyHub，把整个文件夹移到新位置，再回来选它。')}
      </Hint>
      <Hint>
        {ui('想接着用 DSH 插件里的学习库，选那个工作区文件夹就行；两边通过文件锁共用同一份资料与题库。如需同时运行，建议避开两边同时执行批量写入。')}
      </Hint>
    </div>
  );
}
