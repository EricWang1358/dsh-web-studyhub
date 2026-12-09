// @ts-check
/* The citation syntax written by answer cards and read by the Book HTML export. */
const QUOTE_WORDS = {
  zh: { concepts: '概念', sep: '：', open: '「', close: '」' },
  en: { concepts: 'Concepts', sep: ': ', open: '“', close: '”' },
};

/** @param {unknown} language */
export const answerCardQuoteWords = language => QUOTE_WORDS[language === 'en' ? 'en' : 'zh'];
