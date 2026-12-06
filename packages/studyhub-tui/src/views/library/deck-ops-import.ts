import type { StudySnapshot } from '../../types/contracts.js';
import { t } from '../../state/store.js';
import { truncateDisplay } from '../../render/cjk.js';

export type DeckItem = NonNullable<StudySnapshot['decks']>[number];

export interface ParsedDeckPreview {
  title: string;
  course: string;
  cardCount: number;
}

export interface ImportProposalState {
  title: string;
  course: string;
  mergeTargetId: string | null;
  method: string;
  sourcePath: string;
}

export type DeckImportArgs = {
  path: string;
  course?: string;
  into?: string;
};

const TEX_COMMANDS = new Set([
  'alpha', 'beta', 'gamma', 'delta', 'epsilon', 'varepsilon', 'zeta', 'eta', 'theta', 'vartheta', 'iota', 'kappa', 'lambda', 'mu', 'nu', 'xi',
  'pi', 'varpi', 'rho', 'varrho', 'sigma', 'varsigma', 'tau', 'upsilon', 'phi', 'varphi', 'chi', 'psi', 'omega',
  'Gamma', 'Delta', 'Theta', 'Lambda', 'Xi', 'Pi', 'Sigma', 'Upsilon', 'Phi', 'Psi', 'Omega',
  'frac', 'dfrac', 'tfrac', 'sqrt', 'sum', 'prod', 'int', 'oint', 'iint', 'lim', 'limsup', 'liminf', 'sup', 'inf', 'max', 'min', 'arg', 'argmax',
  'argmin', 'det', 'dim', 'ker', 'exp', 'log', 'ln', 'lg', 'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'sinh', 'cosh', 'tanh', 'arcsin', 'arccos', 'arctan',
  'binom', 'begin', 'end', 'left', 'right', 'big', 'Big', 'bigg', 'Bigg',
  'infty', 'partial', 'nabla', 'cdot', 'cdots', 'ldots', 'dots', 'vdots', 'ddots', 'times', 'div', 'pm', 'mp', 'ast', 'star', 'circ', 'bullet',
  'oplus', 'otimes', 'odot', 'leq', 'geq', 'neq', 'ne', 'le', 'ge', 'approx', 'equiv', 'sim', 'simeq', 'cong', 'propto', 'll', 'gg', 'subset',
  'supset', 'subseteq', 'supseteq', 'in', 'notin', 'ni', 'cup', 'cap', 'emptyset', 'setminus', 'forall', 'exists', 'neg', 'not', 'land', 'lor',
  'wedge', 'vee', 'implies', 'iff', 'mid', 'parallel', 'perp', 'angle', 'triangle', 'prime', 'quad', 'qquad', 'hbar', 'ell', 'Re', 'Im', 'aleph',
  'langle', 'rangle', 'lceil', 'rceil', 'lfloor', 'rfloor',
  'to', 'gets', 'rightarrow', 'leftarrow', 'leftrightarrow', 'Rightarrow', 'Leftarrow', 'Leftrightarrow', 'mapsto', 'uparrow', 'downarrow',
  'mathbb', 'mathbf', 'mathrm', 'mathcal', 'mathit', 'mathsf', 'mathtt', 'boldsymbol', 'text', 'textbf', 'textit', 'vec', 'hat', 'bar', 'tilde',
  'overline', 'underline', 'overrightarrow', 'operatorname', 'boxed', 'cancel',
  'ce', 'pu', 'si', 'SI', 'unit', 'qty', 'num', 'textdegree', 'degree', 'celsius', 'ohm', 'angstrom',
]);
const TEX_PUNCTUATION = '()[]{},;:!|%&#_^~\'';

export function deckLabel(deck: DeckItem): string {
  return String(deck.title ?? deck.name ?? deck.id);
}

export function isOrdinaryActiveDeck(deck: DeckItem): boolean {
  return !deck.archived && !(deck as Record<string, unknown>).systemKind;
}

/** Mirror lib/tex-text.js repairTexEscapes so single-backslash LaTeX previews cleanly before deck.import. */
export function repairTexEscapes(text: string): string {
  let out = '';
  let quoted = false;
  let changed = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (!quoted) {
      out += ch;
      if (ch === '"') quoted = true;
      continue;
    }
    if (ch === '"') {
      quoted = false;
      out += ch;
      continue;
    }
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const next = text[i + 1];
    if (next === undefined) {
      out += ch;
      continue;
    }
    if ('"\\/bfnrt'.includes(next)) {
      out += ch + next;
      i += 1;
      continue;
    }
    if (next === 'u' && /^[0-9a-fA-F]{4}/.test(text.slice(i + 2, i + 6))) {
      out += text.slice(i, i + 6);
      i += 5;
      continue;
    }
    const word = /^[A-Za-z]+/.exec(text.slice(i + 1))?.[0] || '';
    if (TEX_PUNCTUATION.includes(next) || (word && TEX_COMMANDS.has(word))) {
      out += '\\\\';
      changed = true;
      continue;
    }
    out += ch;
  }
  return changed ? out : text;
}

export function stripJsonWrapper(raw: string): string {
  return String(raw)
    .replace(/^\uFEFF/, '')
    .trim()
    .replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i, '$1')
    .trim();
}

export function validateDeckJsonText(
  rawText: string,
  lang: 'zh' | 'en',
): { ok: true; preview: ParsedDeckPreview } | { ok: false; error: string } {
  const cleaned = stripJsonWrapper(rawText);
  if (!cleaned) {
    return { ok: false, error: t(lang, '文件内容为空', 'File is empty') };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    const repaired = repairTexEscapes(cleaned);
    if (repaired !== cleaned) {
      try {
        parsed = JSON.parse(repaired);
      } catch {
        const msg = err instanceof Error ? err.message : String(err);
        return { ok: false, error: t(lang, `JSON 解析失败：${msg}`, `Invalid JSON: ${msg}`) };
      }
    } else {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, error: t(lang, `JSON 解析失败：${msg}`, `Invalid JSON: ${msg}`) };
    }
  }
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) {
      return { ok: false, error: t(lang, '题目数组不能为空', 'Card array cannot be empty') };
    }
    if (parsed.some((item) => !item || Array.isArray(item) || typeof item !== 'object')) {
      return { ok: false, error: t(lang, '题目数组中每一项都必须是对象', 'Each item in card array must be an object') };
    }
    return {
      ok: true,
      preview: { title: '', course: '', cardCount: parsed.length },
    };
  }
  if (!parsed || typeof parsed !== 'object') {
    return {
      ok: false,
      error: t(
        lang,
        'JSON 顶层必须是包含 cards 数组的对象，或题目对象数组',
        'Top-level JSON must be an object with cards[] or an array of cards',
      ),
    };
  }
  const obj = parsed as Record<string, unknown>;
  if (!Array.isArray(obj.cards) || obj.cards.length === 0) {
    return { ok: false, error: t(lang, 'cards 必须包含至少一道题', 'cards must contain at least one card') };
  }
  if (obj.cards.some((item) => !item || Array.isArray(item) || typeof item !== 'object')) {
    return { ok: false, error: t(lang, 'cards 中的每一项都必须是对象', 'Each card entry must be an object') };
  }
  return {
    ok: true,
    preview: {
      title: typeof obj.title === 'string' ? obj.title.trim() : '',
      course: typeof obj.course === 'string' ? obj.course.trim() : '',
      cardCount: obj.cards.length,
    },
  };
}

export function clearProposalMergeOnCourseChange(
  proposal: ImportProposalState | null,
  nextCourse: string,
): ImportProposalState | null {
  if (!proposal || proposal.mergeTargetId === null) return proposal;
  if (nextCourse.trim() === proposal.course) return proposal;
  return { ...proposal, mergeTargetId: null };
}

export function resolveProposalMergeDeck(
  proposal: ImportProposalState | null,
  decks: readonly DeckItem[] | undefined,
): DeckItem | undefined {
  const mergeTargetId = proposal?.mergeTargetId?.trim();
  if (!mergeTargetId || !decks?.length) return undefined;
  const deck = decks.find((d) => d.id === mergeTargetId);
  return deck && isOrdinaryActiveDeck(deck) ? deck : undefined;
}

export function formatImportProposalBanner(opts: {
  proposal: ImportProposalState;
  previewTitle?: string;
  decks?: readonly DeckItem[];
  lang: 'zh' | 'en';
  asciiMode: boolean;
  ell: string;
}): string {
  const { proposal, previewTitle, decks, lang, asciiMode, ell } = opts;
  const sep = asciiMode ? ' - ' : ' · ';
  const prefix = asciiMode ? '* ' : '✦ ';
  const courseStr = proposal.course || '-';
  const titleStr = proposal.title || previewTitle || '-';
  const mergeDeck = resolveProposalMergeDeck(proposal, decks);
  const mergePart = mergeDeck
    ? `${sep}${t(lang, '可合并:', 'Merge:')}${truncateDisplay(deckLabel(mergeDeck), 22, ell)}`
    : '';
  return `${prefix}${t(
    lang,
    `建议归属: 课程 ${courseStr}${sep}标题 ${titleStr}`,
    `Suggested: Course ${courseStr}${sep}Title ${titleStr}`,
  )}${mergePart}`;
}

export function buildDeckImportArgs(opts: {
  resolvedPath: string;
  courseOverride: string;
  proposal: ImportProposalState | null;
  decks?: readonly DeckItem[];
}): DeckImportArgs {
  const { resolvedPath, courseOverride, proposal, decks } = opts;
  const course = courseOverride.trim();
  const mergeDeck =
    proposal &&
    proposal.sourcePath === resolvedPath &&
    (!course || course === proposal.course)
      ? resolveProposalMergeDeck(proposal, decks)
      : undefined;
  return {
    path: resolvedPath,
    ...(course ? { course } : {}),
    ...(mergeDeck ? { into: mergeDeck.id } : {}),
  };
}
