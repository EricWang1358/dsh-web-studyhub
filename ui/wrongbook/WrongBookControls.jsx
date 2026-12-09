import { ui, uiFormat } from "../i18n.js";
import React from "react";
import { hostWords } from '../host-copy.js';
import { Button } from '../components/index.js';
import { VARIANT_BATCH_CAP } from '../wrongbook-model.js';

/** A tooltip body: one sentence, and at most one line on what follows from it. */
export const tip = (sentence, consequence) => <>{sentence}{consequence && <><br />{consequence}</>}</>;
/** What 生成变式 does, said wherever a button starts it. */
export const generateTip = () => tip(uiFormat('为错题改写新的变式题：每道题约 1 次轻量模型调用，一次最多 {0} 题。', [VARIANT_BATCH_CAP]), ui('写好的变式会先备好等你，点「去练」或从侧栏「为你定制」开练。'));
/** What each kind of low outcome means: the chips and the row marks say it in the same words. */
export function statusTip(kind) {
  switch (kind) {
    case 'graded': return tip(ui('答错：单选、多选、判断、填空由系统判分，最近一次得分低于 3 分。'), ui('再答对一次，它会移到「已订正」，记录仍保留。'));
    case 'oral': return tip(ui('最近一次口头 AI 评估：需要巩固'));
    case 'rubric': return tip(ui('最近一次按评分标准批改：得分不足六成'));
    default: return tip(ui('未掌握：闪卡和开放题由你自评，最近一次自评低于 3 分。'), ui('自评到 3 分以上，它会移到「已订正」，记录仍保留。'));
  }
}

/** What each rescue action does, said where its button is. */
export const rescueTip = (kind, canChat = true) => kind === 'experiment'
  ? tip(ui(hostWords(canChat, '围绕你上次选错的点做一个 3–4 页交互实验（约 15–30 秒，1–2 次模型调用）；没配生成模型时可走主会话零密钥编译。', '围绕你上次选错的点做一个 3–4 页交互实验（约 15–30 秒，1–2 次模型调用）；要先配好生成模型。')), ui('做完关闭窗口后会直接回到这道题。'))
  : kind === 'fix'
    ? tip(ui('记下「这题有问题」，由后台助教检查并修这道题；没有可用模型时会提示先配好模型。有模型时会调用轻量模型，出错时最多再试 2 次。'), ui('会直接改这张卡；完成时信箱会提醒你，在信箱里可以一步撤销。'))
    : kind === 'easier'
      ? tip(ui('记下「太难」，写一张更基础的前置小卡（调用轻量模型）；没有可用模型时会提示先配好模型，未开启后台准备时会先在这里请你确认。'), ui('写好后放进「为你定制」。'))
      : tip(ui('暂停后，这道题不再出现在练习和错题里，也不调用模型。'), ui('在题组的管理页点「恢复学习」可以恢复。'));

export const PROMPT_TIP_MIN = 48;

/** The one fold control of the page (a group header, a question row, a recommendation): a whole row is the target. */
export function FoldButton({ className, open, controls, onClick, children, ...rest }) {
  return <Button variant="surface" className={className} aria-expanded={open} aria-controls={controls} onClick={onClick} {...rest}>{children}</Button>;
}
