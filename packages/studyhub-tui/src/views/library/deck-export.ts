import type { UiLanguage } from '../../types/contracts.js';
import { t } from '../../state/store.js';
import { atomicWriteExportText, defaultBackupFilePath } from '../../host/atomic-write.js';
import {
  filterRenderableOptions,
  formatOptionTag,
  resolveCardPromptText,
  resolveExportReferenceAnswer,
} from '../../render/card-text.js';

export interface DeckExportOption {
  id?: string;
  text?: string;
  correct?: boolean;
}

export interface DeckExportCard {
  id?: string;
  kind?: string;
  topic?: string;
  prompt?: string;
  answer?: string;
  correctAnswer?: string;
  hint?: string;
  rubric?: string;
  explanation?: string;
  options?: readonly DeckExportOption[];
  cloze?: { text?: string; answers?: readonly { id?: string; value?: string }[] };
}

export interface DeckExportInput {
  id?: string;
  title?: string;
  name?: string;
  course?: string;
  cards?: readonly DeckExportCard[];
}

function localDayKey(value: Date | string | number): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Format a deck and its cards into a printable Markdown study sheet with collapsible answers. */
export function formatDeckMarkdown({
  deck,
  lang,
  generatedAt,
}: {
  deck: DeckExportInput;
  lang: UiLanguage;
  generatedAt?: Date | string;
}): string {
  const cards: readonly DeckExportCard[] = Array.isArray(deck.cards) ? deck.cards : [];
  const title = String(deck.title || deck.name || deck.id || t(lang, '未命名题组', 'Untitled Deck')).trim();
  const course = String(deck.course || '').trim() || t(lang, '未分课', 'General');
  const d = generatedAt instanceof Date && !Number.isNaN(generatedAt.getTime()) ? generatedAt : new Date();
  const date =
    typeof generatedAt === 'string' && generatedAt.trim()
      ? generatedAt.trim()
      : `${localDayKey(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const lines: string[] = [
    `# ${title}`,
    '',
    `- **${t(lang, '课程', 'Course')}**: ${course}`,
    `- **${t(lang, '生成日期', 'Generated')}**: ${date}`,
    `- **${t(lang, '题目数量', 'Cards')}**: ${cards.length}`,
    '',
    '---',
  ];
  if (cards.length === 0) {
    lines.push('', t(lang, '_该题组暂无卡片。_', '_No cards in this deck._'), '');
    return lines.join('\n');
  }
  cards.forEach((c, i) => {
    const kind = String(c.kind || 'card').trim();
    const topic = String(c.topic || '').trim();
    const badges = [`\`${kind}\``, ...(topic ? [`\`${topic}\``] : [])].join(' ');
    const prompt = resolveCardPromptText({
      kind: c.kind,
      clozeText: c.cloze?.text,
      prompt: c.prompt,
      emptyLabel: t(lang, '（无题干）', '(No prompt)'),
    });
    lines.push('', `## ${i + 1}. ${topic || t(lang, `第 ${i + 1} 题`, `Card ${i + 1}`)}`, '', badges, '', prompt);
    const opts = filterRenderableOptions(c.options);
    if (opts.length > 0) {
      lines.push('');
      opts.forEach((o, oi) => lines.push(`- **${formatOptionTag(o.id, oi)}.** ${String(o.text ?? '').trim()}`));
    }
    const ans = resolveExportReferenceAnswer({
      kind: c.kind,
      options: opts,
      clozeAnswers: c.cloze?.answers,
      fallbackCorrectAnswer: c.correctAnswer,
      answer: c.answer,
      rubric: c.rubric,
    });
    const hint = String(c.hint || '').trim();
    const expl = String(c.explanation || '').trim();
    lines.push('', '<details>', '<summary>参考答案与解析 / Answer & Explanation</summary>', '');
    if (ans) lines.push(`- **${t(lang, '参考答案', 'Reference Answer')}**: ${ans}`);
    if (hint) lines.push(`- **${t(lang, '提示', 'Hint')}**: ${hint}`);
    if (expl) lines.push('', `**${t(lang, '解析', 'Explanation')}**:`, '', expl);
    if (!ans && !hint && !expl) lines.push(t(lang, '_暂无参考答案与解析。_', '_No answer or explanation._'));
    lines.push('', '</details>', '', '---');
  });
  lines.push('');
  return lines.join('\n');
}

/** Atomically write a deck study sheet Markdown file under the backups directory without overwriting. */
export async function exportDeckToMarkdown({
  libraryRoot,
  deck,
  lang,
}: {
  libraryRoot: string;
  deck: DeckExportInput;
  lang: UiLanguage;
}): Promise<{ targetPath: string; count: number }> {
  const slugLabel = deck.title || deck.name || deck.course || deck.id || undefined;
  const defaultPath = defaultBackupFilePath(libraryRoot, 'studyhub-deck', '.md', slugLabel);
  const written = await atomicWriteExportText(defaultPath, formatDeckMarkdown({ deck, lang }));
  const count = Array.isArray(deck.cards) ? deck.cards.length : 0;
  return { targetPath: written.path, count };
}
