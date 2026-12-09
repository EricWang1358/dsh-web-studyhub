import React from 'react';
import { ui, uiFormat } from '../i18n.js';
import { Button, Tooltip } from '../components/index.js';
import { TokenEstimateView } from '../TokenUsage.jsx';
import { callsText } from '../token-usage.js';
import { useInjectCss } from '../shared.js';
import { bookCostTipText, levelText } from '../outline/words.js';
import css from './book-sample.css';

const pointId = point => point.id;
const pointHid = point => point.hid;
// Older hosts supplied only the sample-wide flag.
const pointWritten = (sample, point) => point.written ?? sample.written;

/** How long the rest takes at the current text concurrency, from the sample's own call times. */
function timeText(minutes, lanes) {
  if (minutes.high < 1) return uiFormat('按现在的并行 {0} 个，不到 1 分钟', [lanes]);
  const low = Math.max(1, minutes.low);
  return low === minutes.high ? uiFormat('按现在的并行 {0} 个，大约 {1} 分钟', [lanes, low]) : uiFormat('按现在的并行 {0} 个，大约 {1}–{2} 分钟', [lanes, low, minutes.high]);
}
const methodText = count => uiFormat('按样例这 {0} 个知识点实际用的调用和 token 推算：较轻的那个是下限，样例的平均是上限；缓存命中越多，实际越少。', [count]);

/** Explanation depth is the one setting exposed in the outline alongside the waiting sample. */
function depthChange(sample, coverage) {
  return coverage && coverage !== sample.level
    ? uiFormat('讲解详尽程度改成了「{0}」，样例是按「{1}」写的：先重做样例，再生成其余。', [levelText(coverage), levelText(sample.level)])
    : null;
}

function Scale({ estimate, chapters }) {
  const { total, sample, rest } = estimate.points, lead = ui('生成其余：');
  return (
    <div className="book-sample__scale" data-book-sample-scale="">
      <p className="book-sample__line">{chapters
        ? uiFormat('所选 {0} 章：共 {1} 个知识点，样例 {2} 个，其余 {3} 个', [chapters, total, sample, rest])
        : uiFormat('这次共 {0} 个知识点，样例 {1} 个，其余 {2} 个', [total, sample, rest])}</p>
      {estimate.totalTokens
        ? <TokenEstimateView state={{ status: 'ready', estimate }} lead={lead} method={methodText(sample)} />
        : <p className="book-sample__line">{lead}{callsText(estimate.calls)}</p>}
      {estimate.minutes && <p className="book-sample__line">{timeText(estimate.minutes, estimate.concurrency)}</p>}
    </div>
  );
}

/** The sample entry in the outline and the book. Reading works without a model. */
export default function BookSample({ sample, coverage = null, off = false, quiet = false, onRedo, onOpen, inBook = false }) {
  useInjectCss(css, 'study-book-sample');
  const targetOf = inBook ? pointHid : pointId;
  const first = sample.points.find(point => pointWritten(sample, point) && targetOf(point));
  const depth = depthChange(sample, coverage);
  const problem = !sample.written ? ui('样例没写成：模型没有给出可用的讲解。可以改设置后重做样例。')
    : !first ? ui('目前无法打开样例，可以重做样例。') : depth;
  return (
    <section className="book-sample" aria-label={ui('样例')} data-book-sample="">
      <h3 className="book-sample__title">{sample.written && first ? ui('样例已写好') : ui('样例')}</h3>
      {problem && <p className="book-sample__block" role="status">{problem}</p>}
      <ul className="book-sample__points">
        {sample.points.map(point => {
          const target = pointWritten(sample, point) && targetOf(point);
          return <li key={point.id}>
            {target && onOpen ? <Button wrap variant={first === point ? (quiet ? 'secondary' : 'primary') : 'quiet'}
              size={first === point ? 'md' : 'sm'} iconEnd="arrow-right" onClick={() => onOpen(target)}>
              {first === point ? uiFormat('读样例：{0}', [point.title]) : point.title}
            </Button> : <span>{target ? point.title : uiFormat('{0} · 暂无样例讲解', [point.title])}</span>}
          </li>;
        })}
      </ul>
      {onRedo && <div className="book-sample__actions">
        <Tooltip layer content={uiFormat('改了讲解详尽程度或样卷以后，按新的设置只重写这 {0} 个知识点；其余的还没写。', [sample.points.length])}>
          <Button variant={!first && !quiet ? 'primary' : 'quiet'} size={!first ? 'md' : 'sm'} icon="refresh" disabled={off} onClick={onRedo}>{ui('重做样例')}</Button>
        </Tooltip>
      </div>}
    </section>
  );
}

/** Beside the end of a readable sample point, with the remaining build's scope and use next to its button. */
export function BookSampleNext({ sample, hid, coverage, off, lock, onAcceptSample, onOpen }) {
  const readable = sample.points.filter(point => point.hid && pointWritten(sample, point));
  if (!readable.some(point => point.hid === hid)) return null;
  const rest = sample.estimate?.points.rest ?? null, depth = depthChange(sample, coverage);
  return (
    <section className="book-sample book-sample--next" aria-label={ui('样例读完后')} data-book-sample-next="">
      {readable.filter(point => point.hid !== hid).map(point => (
        <Button key={point.id} wrap variant="link" iconEnd="arrow-right" onClick={() => onOpen(point.hid)}>{uiFormat('读另一个样例：{0}', [point.title])}</Button>
      ))}
      {depth ? <p className="book-sample__block">{depth}</p> : rest === 0
        ? <p className="book-sample__line">{ui('所选范围内没有其余知识点。')}</p>
        : <>
          <p className="book-sample__lead">{ui('满意样例后，可以用同样的写法生成其余知识点。')}</p>
          {sample.estimate ? <Scale estimate={sample.estimate} chapters={sample.chapters} />
            : <>
              {sample.chapters > 0 && <p className="book-sample__line">{uiFormat('只生成所选 {0} 章里的其余知识点。', [sample.chapters])}</p>}
              <p className="book-sample__line">{ui('生成其余会使用模型，暂时没有用量估算。')}</p>
            </>}
          {sample.points.some(point => !pointWritten(sample, point)) && <p className="book-sample__line">{ui('生成时还会重试没写成的样例，用量可能增加。')}</p>}
          <p className="book-sample__tip">{bookCostTipText()}</p>
          <div className="book-sample__actions"><Button variant="secondary" icon="sparkle" disabled={off} lock={lock} onClick={onAcceptSample}>
            {rest === null ? ui('生成其余知识点') : uiFormat('生成其余 {0} 个', [rest])}
          </Button></div>
        </>}
    </section>
  );
}
