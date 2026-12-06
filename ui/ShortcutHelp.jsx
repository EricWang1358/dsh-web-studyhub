import { ui } from "./i18n.js";
import React, { useEffect, useRef } from "react";
import { CloseButton, useDismiss, useTopDialog } from "./components/index.js";

/* 快捷键速查（按 ? 打开）。只列当前页面用得上的，避免一屏说明书。 */
const REVIEW = [
  ["1–6", "选择选项"],
  ["0 / Backspace", "多选题：清空已选选项"],
  ["1–7", "「这题有问题」标签展开时：选标签"],
  ["0–5", "闪卡 / 开放题自评"],
  ["Z / Ctrl+Z / ⌘Z", "撤销上一题评分"],
  ["Enter", "下一题 · 提交多选/填空 · 翻卡"],
  ["Space", "翻卡"],
  ["← →", "上一题 / 下一题"],
  ["H", "提示 / 讲解"],
  ["T", "打开「帮我弄懂」并预选「通俗详解」（不自动调用模型）"],
  ["Shift+T", "围绕本题接着问：打开 / 收起题旁苏格拉底带学"],
  ["G / B", "这题不错 / 这题有问题"],
  ["A", "自动跳下一步 开/关"],
  // The actions of 更多 that have a key (#1008).
  ["K", "先跳过：这道题留到这一轮最后再做"],
  ["N", "写笔记"],
  ["F", "标为重点 / 取消重点"],
  ["O", "打开这道题出自的资料页"],
  ["Alt+`", "资料对照栏：在题目与资料之间切换焦点"],
  // Voice answering (#1031): an input method, so only where the answer is typed (flashcard, open question, cloze).
  ["W", "标生词：点选或拖选不认识的词，Esc 退出"],
  ["V", "语音作答：闪卡、开放题、填空题；再按一次发送"],
  ["Shift+V", "语音提问：把疑问说进「帮我弄懂」"],
];
// 复习全书: the keys of the reading surface (ui/book/reading.js useStepKeys, ui/book/BookToc.jsx).
const BOOK = [
  ["← → / Esc", "复习全书：← → 换一个知识点；Esc 关掉滑出的目录或菜单"],
  ["Ctrl+F / ⌘F", "复习全书：在书里找"],
];
const EXAM = [
  ["1–9 / A–I", "模拟考试：选择选项"],
  ["← →", "上一题 / 下一题"],
];
// 资料: rename the focused document row (ui/Sources.jsx, ui/document-preview/RenameTitle.jsx).
const SOURCES = [
  ["F2", "重命名当前聚焦的资料"],
];
const READER = [
  ["P", "阅读资料时：做这几页的题（范围可选，做完回到阅读）"],
  ["[ / ]", "阅读资料时：上一章 / 下一章"],
  ["Ctrl+F / ⌘F", "阅读资料时：在文中查找"],
  ["Alt+←", "阅读资料时：跳转后返回刚才的位置"],
  ["Alt+T", "阅读资料时：翻译选中文字或当前段"],
  ["Alt+Enter", "阅读资料时：标为「已重读」"],
];
const EVERYWHERE = [
  ["S", "从任意页继续上一轮或开始今日学习"],
  ["Ctrl K / ⌘K / /", "找功能：搜一个功能在哪，选中后直接带你过去（/ 在没有输入框聚焦时可用）"],
  // The sidebar's reorder keys (ui/nav-order.js): its tooltips say them once only (ui/nav-reorder-hint.js), so they are kept here.
  ["Alt+↑ / Alt+↓", "侧栏：把有焦点的那一项上移 / 下移（用鼠标就长按并拖动）"],
  ["Alt+Shift+A", "打开 / 关闭书房声景与光影"],
  ["?", "打开 / 关闭这张速查"],
  ["Esc", "关闭弹层"],
];

/** A non-modal sheet: focus moves into it when it opens, Escape or a press outside closes it and focus goes back to where it was. */
export default function ShortcutHelp({ page, onClose }) {
  const rows = page === "review"
    ? [...REVIEW, ...READER, ...EVERYWHERE]
    : page === "exam"
      ? [...EXAM, ...EVERYWHERE.filter(([key]) => key !== "S")]
      : page === "book"
        ? [...BOOK, ...EVERYWHERE, ["A", "自动跳下一步 开/关"]]
        : [...(page === "sources" ? SOURCES : []), ...READER, ...EVERYWHERE, ["A", "自动跳下一步 开/关"]];
  const sheet = useRef(null), opener = useRef(null);
  useEffect(() => {
    opener.current = document.activeElement;
    sheet.current?.focus({ preventScroll: true });
    return () => {
      const back = opener.current, active = document.activeElement;
      if (back?.isConnected && (!active || active === document.body)) back.focus?.({ preventScroll: true });
    };
  }, []);
  // While a dialog is open on top of the sheet, Escape belongs to the dialog alone: one press closes one layer.
  const dialogOpen = !!useTopDialog();
  useDismiss({ open: true, onClose, refs: sheet, returnFocusRef: opener, escape: !dialogOpen });
  return (
    <div className="shortcut-sheet" role="dialog" aria-label={ui("快捷键")} tabIndex={-1} ref={sheet}>
      <div className="shortcut-sheet__head">
        <h3>{ui("快捷键")}</h3>
        <CloseButton label={ui("关闭快捷键")} onClick={onClose} />
      </div>
      <dl>
        {rows.map(([k, v]) => (
          <React.Fragment key={k}>
            <dt>
              {k.split(" / ").map((x) => (
                <kbd key={x}>{x}</kbd>
              ))}
            </dt>
            <dd>{ui(v)}</dd>
          </React.Fragment>
        ))}
      </dl>
    </div>
  );
}
