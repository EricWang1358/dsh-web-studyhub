// @ts-check
/** Legacy reviews may put style advice in issues or mark a near-leak as fail.
 * Only a specific, independently checked exception can soften a failure. */
export const REVIEW_DIMENSIONS = /** @type {const} */ ([
  'selfContained', 'answerLeak', 'optionQuality', 'learningValue', 'sourceSupport', 'explanationQuality',
]);
/** @typedef {typeof REVIEW_DIMENSIONS[number]} Dimension */

const SUGGESTION_CUE = /建议|可考虑|不妨|宜(?:改|压缩|收敛)|suggest|consider|recommend|could be (?:shortened|simplified|tightened|reworded)|optional|nice to have/i;
const CONCESSION_CUE = /未泄[漏露]|不构成|并不构成|尚不构成|不影响(?:答案|正确)|does not (?:fully )?(?:reveal|leak|constitute)|doesn't (?:reveal|leak|constitute)|not (?:a )?(?:full|direct|real) (?:leak|giveaway)/i;
const QUOTE_FORMAT_CUE = /(?:引文|引用|quote|citation)[^。.;；]{0,80}(?:逐字|verbatim|punctuation|trailing|curly|straight|full stop|period|句点|句号|标点|引号|空白|whitespace|dash|破折号|连字符)|(?:逐字一致|not verbatim|differs? from the (?:source|evidence))[^。.;；]{0,120}(?:period|full stop|punctuation|quote mark|引号|句点|句号|标点)/i;
const SOURCE_CONFLICT = /不支持|无法支持|缺乏(?:资料|证据|依据)|没有(?:资料|证据|依据)|相悖|矛盾|错误|不正确|与[^。；]{1,64}相反|unsupported|not supported|does not support|no (?:source|evidence)|contradict|incorrect|\bwrong\b|\bopposite\b/i;

// Accept a complete editing request, never just a polite opening. Extra clauses
// must also be editorial, so a correction cannot hide behind an optional edit.
const EN_EDIT = /^(?:(?:please )?(?:consider|suggest|recommend) )?(?:shorten(?:ing)?|simplify(?:ing)?|tighten(?:ing)?|reword(?:ing)?|polish(?:ing)?) (?:the |this )?(?:explanation|hint|stem|wording|question|sentence|option)(?: for (?:clarity|readability|brevity)| without changing (?:its |the )?meaning)?$/i;
const ZH_EDIT = /^(?:建议|可考虑|不妨|可以)?(?:在不改变(?:意思|原意|含义)的前提下)?(?:精简|缩短|简化|压缩|润色)(?:一下)?(?:这段|该)?(?:解析|提示|题干|表述|问题|句子|选项)$/;
const STYLE = /^(?:(?:the )?(?:explanation|hint|wording|sentence|question|stem) could (?:read more smoothly|be (?:shorter|clearer|more concise|reworded))|(?:解析|提示|表述|题干)(?:的)?(?:可读性|流畅性|措辞)(?:还有提升空间|可以改善|可以更好))$/i;
const ASSURANCE = /^(?:(?:its |the )?(?:factual content|facts|answer|reasoning) (?:is|are) (?:sound|correct|accurate)|(?:事实|答案|内容)(?:表述)?(?:正确|准确|无误))$/i;

/** @param {string} line @param {string} id */
export function isEditorialOnly(line, id) {
  const raw = line.trim();
  const text = raw.startsWith(id) ? raw.slice(id.length).replace(/^\s*[:：-]\s*/, '') : raw.replace(/^Card \d+:\s*/, '');
  const clauses = text.split(/[。.,，;；\n]/u).map(part => part.trim()).filter(Boolean);
  const edit = (/** @type {string} */ part) => EN_EDIT.test(part) || ZH_EDIT.test(part) || STYLE.test(part);
  return clauses.some(edit) && clauses.every(part => edit(part) || ASSURANCE.test(part));
}

/** @param {string} text @param {() => boolean} verified */
export function verifiedFormatOnly(text, verified) {
  return QUOTE_FORMAT_CUE.test(text) && !SOURCE_CONFLICT.test(text) && verified();
}

/** @param {string} text @param {() => boolean} leaks */
export function concededHint(text, leaks) {
  return SUGGESTION_CUE.test(text) && CONCESSION_CUE.test(text) && !SOURCE_CONFLICT.test(text) && !leaks();
}

/**
 * Classify each failed dimension from its own check, never from another
 * issue, card or dimension. The caller still validates the reply shape.
 * @param {Dimension} key
 * @param {string} text
 * @param {() => boolean} verified
 * @param {() => boolean} leaks
 * @returns {'format' | 'suggestion' | null}
 */
export function failedDisposition(key, text, verified, leaks) {
  if (key === 'sourceSupport' && verifiedFormatOnly(text, verified)) return 'format';
  if (key === 'answerLeak' && concededHint(text, leaks)) return 'suggestion';
  return null;
}
