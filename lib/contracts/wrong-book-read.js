// Shared read projections for the Wrong Book diagnostics and related-question recommendations.

/** Topic names compare case-, spacing- and punctuation-insensitively; 未分类 is no topic at all. */
export function normalizeTopic(topic) {
  const text = String(topic ?? '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
  return text === '未分类' ? '' : text;
}

/** Titles as the learner reads them: the repeated course prefix and "｜90题" counters are noise. */
export function deckShortTitles(titles, course) {
  const unique = [...new Set(titles.map((title) => String(title ?? '')))];
  const split = new Map(unique.map((title) => {
    let parts = title.split(/[｜|]/).map((part) => part.trim()).filter(Boolean);
    if (parts.length > 1 && /^\d+\s*(题|questions?|cards?)$/i.test(parts.at(-1))) parts = parts.slice(0, -1);
    const name = String(course ?? '').trim();
    if (name && parts.length > 1 && parts[0].toLowerCase() === name.toLowerCase()) parts = parts.slice(1);
    else if (name && parts.length && parts[0].length > name.length && parts[0].toLowerCase().startsWith(name.toLowerCase())) {
      const rest = parts[0].slice(name.length).replace(/^[\s·\-:：—]+/, '');
      if (rest && rest !== parts[0].slice(name.length)) parts[0] = rest;
    }
    return [title, parts];
  }));
  const wordsOf = (title) => title.split(/[｜|]/).map((part) => part.trim()).filter(Boolean);
  if (unique.length > 1) {
    const first = [...split.values()][0][0];
    while ([...split.values()].every((parts) => parts.length > 1 && parts[0] === first))
      for (const [title, parts] of split) split.set(title, parts.slice(1));
  }
  return new Map(unique.map((title) => {
    const parts = split.get(title);
    // A title with nothing to trim keeps its exact text.
    return [title, parts.join('') === wordsOf(title).join('') ? title : parts.join(' · ') || title];
  }));
}

/**
 * Signal from a question's latest 用自己的话讲一遍 (#1016) aggregate for a stubborn question (#1027):
 * 'gap' when an explanation missed something, contradicted the material, or has not yet passed;
 * 'explained' when the last check passed with no gap; null when never tried or unreadable.
 */
export function retellSignal(retell) {
  if (!retell || typeof retell !== 'object') return null;
  const { tries, passes, gap } = retell;
  if (!(tries > 0)) return null;
  if (gap === 'missed' || gap === 'wrong' || !(passes > 0)) return 'gap';
  if (gap === 'none' && passes > 0) return 'explained';
  return null;
}
