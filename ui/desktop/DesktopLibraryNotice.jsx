import React from 'react';
import { ui } from '../i18n.js';
import { Hint, InlineMessage } from '../components/index.js';
import { useInjectCss } from '../shared.js';
import { WorkspaceNote } from './WorkspaceNote.jsx';
import css from './desktop.css';

export { WorkspaceNote };

/* Under the library folder in Settings › 学习库与模型 (ui/host-parts.js LibraryNotice). */
export default function DesktopLibraryNotice({ binding }) {
  useInjectCss(css, 'study-desktop');
  const problem = binding?.libraryProblem;
  const problemText = problem?.message || problem?.reason || '';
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
