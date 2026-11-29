import { ui, uiFormat } from '../i18n.js';

/* The lines a search-index build writes into its log (lib/contexts/generation/retrieval/jobs/retrieval-index.js), as sentences. A build asks no model,
   so until its one local call ends these are all its log has to say: that it started, and whether it is waiting for another build. */

/** The sentence of one line of an index build's log, or null when the code is not a build's. */
export function indexEventText(event) {
  switch (event.code) {
    case 'index-start': return uiFormat('开始建立索引：有 {0} 页要处理', [event.args?.pages ?? 0]);
    case 'index-lock-wait': return ui('另一项建索引正在写检索索引（可能是 DSH 里的 StudyHub，或另一个学习库）。它写完就开始；不想等可以停止。');
    case 'index-lock-acquired': return ui('等到了，开始写入');
    default: return null;
  }
}
