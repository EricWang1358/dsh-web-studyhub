import React from 'react';
import { ui, uiFormat } from '../i18n.js';
import { InlineMessage } from '../components/index.js';
import { pageListText } from '../unread-visuals.js';
import { displayTitle } from '../../lib/contracts/materials/document-groups.js';

/* 备考补习, said before a build starts: the pages the build can read next to nothing from (the estimate's `unread`, from
   lib/contexts/generation/blueprint/unread-pages.js), by material. Nothing is blocked: it names the way to read those pages (PDF 解析 in 添加资料). */

const lineOf = ({ title, slides, pages, total }) => uiFormat(slides ? '{0}：共 {2} 张，其中 {1} 张几乎没有文字（张号：{3}）' : '{0}：共 {2} 页，其中 {1} 页几乎没有文字（页码：{3}）',
  [displayTitle(title), pages.length, total, pageListText(pages)]);

/** unread: [{ title, slides, pages, total }]. onImport opens 添加资料 (left out where nothing can be imported). */
export default function UnreadPages({ unread, onImport }) {
  if (!unread?.length) return null;
  return (
    <InlineMessage tone="warning" boxed actionsBelow title={ui('有些页面几乎没有读到文字，考点清单列不出它们的内容')} data-unread-pages
      action={onImport ? { label: ui('打开添加资料'), iconEnd: 'arrow-right', onClick: onImport } : undefined}>
      <ul className="exam-prep-unread">{unread.map((item, index) => <li key={`${item.title}-${index}`}>{lineOf(item)}</li>)}</ul>
      <p className="exam-prep-unread__how">{ui('如果这些页本来有内容，多半是图片、公式对象或扫描页。在添加资料里展开「PDF 解析」读出图里的文字和公式（PPT 先另存为 PDF），再改选解析出来的资料。也可以直接开始。')}</p>
    </InlineMessage>
  );
}
