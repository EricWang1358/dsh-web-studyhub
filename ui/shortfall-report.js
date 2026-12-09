/* Pure shortfall and omission reporting for generation drafts and selection jobs.
   Kept separate from ui/draft-shortfall.js's live job-status helper (`draftWorkLabel` -> `ui/coverage/run-job.js`)
   so document-preview selection jobs do not pull coverage top-up/run-job chunks into native slots. */
import { ui, uiFormat } from './i18n.js';
import { describeFailure, failureSentence } from './generation-status.js';
import { missingQuestions } from '../lib/contracts/coverage-resume.js';
import { issueCode, reasonLabel } from './quality-reasons.js';

const cardToken = (line) => {
  const match = /^(?:q(\d+)|Card\s+(\d+))\b/i.exec(String(line).trim());
  return match ? `q${match[1] || match[2]}` : null;
};

const words = (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

function record(part, lines, extra = {}) {
  const codes = [...new Set(lines.map(issueCode).filter(Boolean))];
  const note = lines.find((line) => issueCode(line) === null);
  return {
    part,
    prompt: words(extra.prompt),
    objective: words(extra.objective),
    topic: words(extra.topic),
    codes: codes.length ? codes : ['review'],
    note: note ? String(note).slice(0, 220) : '',
  };
}

/** What a dropped question is called in the list: its stem, else its objective, else its topic, else its batch; never blank (an author can leave the stem out). */
export function omissionTitle(item) {
  const found = words(item?.prompt) || words(item?.objective) || words(item?.topic);
  if (found) return found;
  return Number.isInteger(item?.part) ? uiFormat('第 {0} 批的一道题', [item.part]) : ui('一道没进入草稿的题');
}

/** Dropped questions as one record each: from `editorial.omitted`, else (older drafts) rebuilt from each batch's omitted issues. */
function records(editorial) {
  if (Array.isArray(editorial.omitted) && editorial.omitted.length)
    return editorial.omitted.map((item) => record(item.part, Array.isArray(item.reasons) ? item.reasons : [], item));
  const out = [];
  for (const audit of Array.isArray(editorial.audits) ? editorial.audits : []) {
    const groups = new Map();
    for (const line of Array.isArray(audit?.omittedIssues) ? audit.omittedIssues : []) {
      const key = cardToken(line) || `other:${groups.size}`;
      groups.set(key, [...(groups.get(key) || []), line]);
    }
    for (const lines of groups.values()) out.push(record(audit.part, lines));
  }
  return out;
}

const RETAINED = /^Part (\d+): retained (\d+)\/(\d+) reviewed questions; omitted or missing candidates/;
const DUPLICATE = /^Part (\d+): duplicate learning target omitted/;
const PART = /^Part (\d+): (.+)$/s;

/**
 * Why the draft has fewer questions than were asked for: `{ missing, records, reasons, partFailures, duplicates }`.
 * `reasons` counts dropped questions per reason (a question can have several), most common first;
 * `partFailures` are whole batches that did not finish.
 */
export function shortfall(draft) {
  const editorial = draft?.editorial || {};
  const found = records(editorial), counts = new Map(), partFailures = [];
  let duplicates = 0;
  for (const item of found) for (const code of item.codes) counts.set(code, (counts.get(code) || 0) + 1);
  for (const line of Array.isArray(editorial.failures) ? editorial.failures : []) {
    if (DUPLICATE.test(line) || line === '补题时跳过了一道与已有草稿重复的题') { duplicates++; continue; }
    if (RETAINED.test(line)) continue;
    const part = PART.exec(line);
    // The same sentence the generation record list prints (describeGenerationRecord): one description of a failure, said once.
    if (part) { const foundFailure = describeFailure(part[2]); partFailures.push({ part: Number(part[1]), ...foundFailure, sentence: failureSentence(foundFailure) }); }
  }
  const reasons = [...counts].map(([code, count]) => ({ code, count, label: reasonLabel(code) })).sort((a, b) => b.count - a.count);
  return { missing: missingQuestions(draft), records: found, reasons, partFailures, duplicates, report: describePartReport(editorial.partReport) };
}

/**
 * What happened to the parts of the run, in the UI language: `{ lead, reasons }` from the draft's `editorial.partReport` (lib/generation-report.js),
 * or null for a draft that has none. `reasons` is one plain sentence per reason, for example "5 个批次的引用在资料里找不到".
 */
export function describePartReport(report) {
  if (!report || !(report.total > 0) || report.passed === report.total) return null;
  const reasons = report.reasons || {}, line = {
    'parent-gone': (n) => uiFormat('{0} 个批次因发起任务的对话已关闭或重新加载而没有完成', [n]),
    engine: (n) => uiFormat('{0} 个批次因 DSH 没能启动出题用的子代理而没有完成', [n]),
    'plan-short': (n) => uiFormat('{0} 个批次里模型给出的考点比计划的少，补问一次后仍然不足', [n]),
    quote: (n) => uiFormat('{0} 个批次的引用在资料里找不到', [n]),
    plan: (n) => uiFormat('{0} 个批次的考点规划没有通过检查', [n]),
    quality: (n) => uiFormat('{0} 个批次的题没有通过质量审阅', [n]),
    'review-protocol': (n) => uiFormat('{0} 个批次的审阅回复格式不对，重新审阅后仍然不行', [n]),
    timeout: (n) => uiFormat('{0} 个批次因模型长时间没有回应而没有完成', [n]),
    'rate-limit': (n) => uiFormat('{0} 个批次被模型服务限流，重试后仍未完成', [n]),
    'no-reply': (n) => uiFormat('{0} 个批次因模型没有返回内容而没有完成', [n]),
    quota: (n) => uiFormat('{0} 个批次因模型账户余额或额度不足而没有完成', [n]),
    credential: (n) => uiFormat('{0} 个批次因模型密钥缺失或被拒绝而没有完成', [n]),
    budget: (n) => uiFormat('{0} 个批次因为这一轮的时间用完了而被停止，没有完成', [n]),
    cancelled: (n) => uiFormat('{0} 个批次因为你停止了任务而没有完成', [n]),
    unavailable: (n) => uiFormat('有 {0} 个批次没能完成，因为模型服务不可用', [n]),
    other: (n) => uiFormat('{0} 个批次因其他原因没有完成', [n]),
  };
  return {
    lead: uiFormat('共 {0} 个批次：{1} 个全部通过，{2} 个只保留了部分题，{3} 个没有出题。', [report.total, report.passed, report.partial, report.failed]),
    reasons: Object.entries(reasons).filter(([, count]) => count > 0).map(([code, count]) => (line[code] || line.other)(count)),
    ...(report.citationsRepaired ? { repaired: uiFormat('已自动重试并修正了 {0} 道题的引用。', [report.citationsRepaired]) } : {}),
  };
}

const clipLine = (value, size = 200) => (value.length > size ? value.slice(0, size - 1) + '…' : value);
/** The text of a record line: a string as is, an object by its message / error / reason / text, anything else nothing. */
const recordText = (line) => {
  if (typeof line === 'string') return line.trim();
  if (line && typeof line === 'object') for (const key of ['message', 'error', 'reason', 'text']) if (typeof line[key] === 'string' && line[key].trim()) return line[key].trim();
  return '';
};

/** A generation record kept on the draft by the backend (English prose with a part number), as a sentence in the UI language. */
export function describeGenerationRecord(line) {
  const text = recordText(line);
  const retained = RETAINED.exec(text);
  if (retained) return uiFormat('第 {0} 批：计划 {2} 题，通过检查 {1} 题；其余没有通过，原因见「没进入草稿的题」。', [retained[1], retained[2], retained[3]]);
  const duplicate = DUPLICATE.exec(text);
  if (duplicate) return uiFormat('第 {0} 批：有一道题与前面的题考点重复，已略过。', [duplicate[1]]);
  if (text === '补题时跳过了一道与已有草稿重复的题') return ui('补题时跳过了一道与已有草稿重复的题');
  const part = PART.exec(text);
  if (part) {
    // The cause is the shared description (generation-status.js): plain words, what was already tried again, and for a cause nothing knows the first
    // 160 characters of the pipeline's own words next to the plain headline.
    return uiFormat('第 {0} 批没有完成：{1}', [part[1], failureSentence(describeFailure(part[2]))]);
  }
  return clipLine(text);
}

/** The records of a draft as sentences, one per line that has anything to say: an empty or unreadable line is dropped, so no list shows a blank row. */
export function generationRecordLines(lines) {
  return (Array.isArray(lines) ? lines : []).map(describeGenerationRecord).filter((line) => line.trim());
}
