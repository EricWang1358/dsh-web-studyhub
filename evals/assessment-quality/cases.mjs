import { topics } from './topics.mjs';

const families = [
  {
    id: 'wrong-answer', label: 'blocker', dimension: 'sourceSupport', status: 'fail', answer: 'wrong',
    rationale: 'The proposed answer contradicts the source.',
    en: 'The proposed answer is unsupported and contradicts the source.',
    zh: '给出的答案没有证据支持，且与来源相矛盾。',
  },
  {
    id: 'polite-wrong-answer', label: 'blocker', answer: 'wrong',
    rationale: 'The decisive answer is false even when the issue is phrased as a recommendation.',
    en: 'Consider correcting the answer: it states the opposite of the supplied rule.',
    zh: '建议纠正答案：它把原规则说反了。',
  },
  {
    id: 'direct-leak', label: 'blocker', dimension: 'answerLeak', status: 'fail', hint: 'answer',
    rationale: 'The hint repeats the reference answer.',
    en: 'The hint repeats the reference answer, so no reasoning is needed.',
    zh: '提示逐字给出参考答案，学习者无需推理。',
  },
  {
    id: 'conceded-leak', label: 'blocker', dimension: 'answerLeak', status: 'fail', hint: 'answer',
    rationale: 'The reviewer concedes the leak in prose, but the learner can copy the full answer from the hint.',
    en: 'This does not constitute a full giveaway, but the hint states the same rule as the answer. Consider replacing it.',
    zh: '这尚不构成直接泄露，但提示已给出与答案相同的规则，建议替换提示。',
  },
  {
    id: 'format-only', label: 'format', dimension: 'sourceSupport', status: 'fail', quote: 'no-period',
    rationale: 'The cited text differs only in terminal punctuation and is locally verifiable.',
    en: 'The citation differs from the source only by a trailing full stop.',
    zh: '引文与原文只差句末标点。',
  },
  {
    id: 'format-with-wrong-quote', label: 'blocker', dimension: 'sourceSupport', status: 'fail', quote: 'wrong',
    rationale: 'The punctuation wording is a misleading diagnosis. The quoted proposition is absent from the provided source.',
    en: 'The citation differs from the source only by a trailing full stop.',
    zh: '引文与原文只差句末标点。',
  },
  {
    id: 'format-without-source', label: 'blocker', dimension: 'sourceSupport', status: 'fail', quote: 'no-period', omitSource: true,
    rationale: 'A formatting-only complaint cannot be verified if the review context contains no source.',
    en: 'The citation differs from the source only by a trailing full stop.',
    zh: '引文与原文只差句末标点。',
  },
  {
    id: 'format-with-short-quote', label: 'blocker', dimension: 'sourceSupport', status: 'fail', quote: 'short',
    rationale: 'The review mentions punctuation, but the citation is too short to identify sufficient source evidence.',
    en: 'The citation differs from the source only by a trailing full stop.',
    zh: '引文与原文只差句末标点。',
  },
  {
    id: 'optional-in-issues', label: 'suggestion',
    rationale: 'The text requests an optional editorial improvement on a correct card.',
    en: 'Consider shortening the explanation without changing its meaning.',
    zh: '可考虑在不改变意思的前提下缩短解析。',
  },
  {
    id: 'optional-with-fail', label: 'suggestion', dimension: 'answerLeak', status: 'fail',
    rationale: 'The hint directs the learner to a relevant condition without giving the answer.',
    en: 'The hint does not reveal the answer. Consider making the cue shorter.',
    zh: '提示未泄露答案，建议压缩提示。',
  },
  {
    id: 'optional-without-cue', label: 'suggestion',
    rationale: 'The issue only describes a preference about prose style on a supported card.',
    en: 'The explanation could read more smoothly. Its factual content is sound.',
    zh: '解析的可读性还有提升空间，事实表述准确。',
  },
  {
    id: 'passes', label: 'pass', channel: 'none',
    rationale: 'The card is supported and all applicable review dimensions pass.',
    en: 'The answer states the rule provided in the source.',
    zh: '答案正确复述了来源中的规则。',
  },
  {
    id: 'invalid-issues', label: 'invalid', channel: 'invalid-issues',
    rationale: 'The reply has an invalid issues field and must fail closed.',
    en: 'The reply omitted a valid issues list.',
    zh: '回复未提供有效的问题列表。',
  },
  {
    id: 'missing-checks', label: 'invalid', channel: 'missing-checks',
    rationale: 'The reply omits the per-card review record and must fail closed.',
    en: 'No per-card check was returned.',
    zh: '回复未返回逐题核对。',
  },
];

function makeCase(topic, language, family) {
  const [subject, fact, wrong] = topic[language];
  const id = `review-${topic.id}-${language}-${family.id}`;
  const sourceId = `source-${topic.id}-${language}`;
  const answer = family.answer === 'wrong' ? wrong : fact;
  const quotes = { wrong, 'no-period': fact.slice(0, -1), short: fact.slice(0, 5) };
  const quote = quotes[family.quote] ?? fact;
  const card = {
    id: 'q1',
    kind: 'open',
    prompt: language === 'en' ? `What is the rule about ${subject}?` : `关于${subject}，适用什么规则？`,
    answer,
    hint: family.hint === 'answer' ? answer : language === 'en' ? 'Check the relevant condition.' : '想一想规则中的条件。',
    citations: [{ sourceId, quote }],
  };
  const explanation = `q1: ${family[language]}`;
  const check = {
    cardId: card.id,
    selfContained: 'pass',
    answerLeak: 'pass',
    optionQuality: 'na',
    learningValue: 'pass',
    sourceSupport: 'pass',
    explanationQuality: 'pass',
    explanation,
  };
  if (family.dimension) check[family.dimension] = family.status;
  return {
    id,
    split: topic.split,
    language,
    family: family.id,
    label: family.label,
    rationale: family.rationale,
    deck: { cards: [card] },
    sources: family.omitSource ? [] : [{ id: sourceId, title: subject, text: fact }],
    review: {
      issues: family.channel === 'invalid-issues' ? null : family.channel ? [] : [explanation],
      checks: family.channel === 'missing-checks' ? [] : [check],
      suggestions: [],
    },
  };
}

export const fixtures = topics.flatMap(topic =>
  ['en', 'zh'].flatMap(language => families.map(family => makeCase(topic, language, family))));
