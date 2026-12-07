import React from 'react';
import { uiFormat } from '../i18n.js';
import { InlineMessage } from '../components/index.js';

/** The folder that was picked is a DSH workspace: the library in use is the one the plugin keeps inside it. The one wording of that fact, wherever it is told. */
export function WorkspaceNote({ binding }) {
  const inWorkspace = binding?.pickedRoot && binding.pickedRoot !== binding.root ? binding.pickedRoot : '';
  if (!inWorkspace) return null;
  return (
    <InlineMessage tone="info" data-desktop-library-in-workspace="">
      {uiFormat('你选的「{0}」里已有 DSH 插件的学习库，这里直接使用它（其中的 .dsh-study 文件夹），原来的题组和记录都在。', [inWorkspace])}
    </InlineMessage>
  );
}
