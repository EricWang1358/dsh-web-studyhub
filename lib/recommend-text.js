// Prompt matching for recommendations; Wrong Book shares topic grouping and deck titles with the ranker.
export { deckShortTitles, normalizeTopic } from './contracts/wrong-book-read.js';

const ENGLISH_STOP = new Set(['what', 'which', 'when', 'where', 'who', 'whom', 'whose', 'why', 'how', 'the', 'and', 'for', 'are', 'was',
  'were', 'with', 'that', 'this', 'these', 'those', 'from', 'into', 'does', 'did', 'following', 'correct', 'incorrect', 'true', 'false',
  'statement', 'statements', 'best', 'not', 'all', 'any', 'can', 'will', 'would', 'should', 'about', 'between', 'there', 'their',
  'answer', 'question', 'choose', 'select', 'option', 'options', 'none', 'both', 'above', 'most', 'least', 'than', 'then', 'each']);
// Question boilerplate that many unrelated prompts share.
const CJK_STOP = new Set(['下列', '哪个', '哪些', '哪项', '哪种', '以下', '关于', '正确', '错误', '说法', '描述', '属于', '是指', '可以', '如何',
  '为什', '什么', '这个', '以及', '下面', '表述', '叙述', '的是', '不是', '是否', '一个', '之一', '最佳', '最好', '主要', '通常', '一般',
  '下述', '包括', '其中', '对于', '应该', '需要', '请问', '选择', '判断', '以上', '都是', '哪一', '一项', '关系', '作用', '特点']);

/** CJK bigrams plus latin words, minus question boilerplate. */
export function promptTokens(text) {
  const out = new Set();
  const value = String(text ?? '').normalize('NFKC').toLowerCase();
  for (const word of value.match(/[a-z][a-z0-9+#.-]{2,}/g) || []) {
    const clean = word.replace(/[.-]+$/, '');
    if (clean.length >= 3 && !ENGLISH_STOP.has(clean)) out.add(clean);
  }
  for (const run of value.match(/\p{Script=Han}+/gu) || [])
    for (let i = 0; i + 1 < run.length; i++) {
      const bigram = run.slice(i, i + 2);
      if (!CJK_STOP.has(bigram)) out.add(bigram);
    }
  return out;
}
