export interface CardOptionLike {
  id?: string;
  text?: string;
  correct?: boolean;
}

export interface CardClozeAnswerLike {
  id?: string;
  value?: string;
}

/** Return the first non-empty trimmed string among the given candidates. */
export function firstNonEmptyText(...values: ReadonlyArray<string | null | undefined>): string {
  for (const value of values) {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed) return trimmed;
    }
  }
  return '';
}

/** Normalize an option identifier into a display marker (A, B, C, ...). */
export function formatOptionTag(id: string | undefined, idx: number): string {
  const raw = String(id ?? '').trim();
  if (raw) {
    return /^[a-z]$/i.test(raw) ? raw.toUpperCase() : raw;
  }
  return String.fromCharCode(65 + (idx % 26));
}

/** Filter to renderable options that carry either non-empty text or a non-empty id. */
export function filterRenderableOptions<T extends CardOptionLike>(options: readonly T[] | undefined): T[] {
  if (!Array.isArray(options)) return [];
  return options.filter((o): o is T => Boolean(o && (String(o.text ?? '').trim() || String(o.id ?? '').trim())));
}

/**
 * Format the correct option(s) using their original index in the rendered option list so
 * options without an explicit `id` keep the exact same A/B/C letter shown in the question body.
 */
export function formatCorrectOptionsAnswer(options: readonly CardOptionLike[] | undefined): string {
  const renderable = filterRenderableOptions(options);
  return renderable
    .map((opt, idx) => {
      if (!opt.correct) return '';
      const tag = formatOptionTag(opt.id, idx);
      const text = String(opt.text ?? '').trim();
      return text ? `${tag}. ${text}` : tag;
    })
    .filter(Boolean)
    .join('; ');
}

/** Join non-empty cloze blank answers into a single display string. */
export function formatClozeAnswers(answers: readonly CardClozeAnswerLike[] | undefined): string {
  if (!Array.isArray(answers) || answers.length === 0) return '';
  return answers
    .map((a) => String(a?.value ?? '').trim())
    .filter(Boolean)
    .join('; ');
}

export interface ResolveCardPromptParams {
  kind?: string;
  clozeText?: string | null;
  fallbackClozeText?: string | null;
  prompt?: string | null;
  fallbackPrompt?: string | null;
  emptyLabel: string;
}

/**
 * Resolve a card's visible prompt text with whitespace-safe fallbacks.
 * Cloze cards (and untyped cards) prefer `cloze.text` over legacy `prompt` so edited or
 * pure-cloze cards never show stale prompts or an empty-prompt placeholder.
 */
export function resolveCardPromptText({
  kind,
  clozeText,
  fallbackClozeText,
  prompt,
  fallbackPrompt,
  emptyLabel,
}: ResolveCardPromptParams): string {
  const normalizedKind = String(kind ?? '').trim().toLowerCase();
  const preferCloze = !normalizedKind || normalizedKind === 'cloze';
  const resolved = preferCloze
    ? firstNonEmptyText(clozeText, fallbackClozeText, prompt, fallbackPrompt)
    : firstNonEmptyText(prompt, fallbackPrompt, clozeText, fallbackClozeText);
  return resolved || emptyLabel;
}

export interface ResolveExportReferenceAnswerParams {
  kind?: string;
  explicitCorrectAnswer?: string | null;
  options?: readonly CardOptionLike[];
  clozeAnswers?: readonly CardClozeAnswerLike[];
  fallbackCorrectAnswer?: string | null;
  answer?: string | null;
  rubric?: string | null;
}

/**
 * Resolve the authoritative reference answer for exported study sheets:
 * 1. Explicit caller override (`explicitCorrectAnswer`) when supplied.
 * 2. Live structured answers (`options` / `cloze.answers`, ordered by `kind`).
 * 3. Historical/legacy fallbacks (`fallbackCorrectAnswer`, `answer`, `rubric`).
 */
export function resolveExportReferenceAnswer({
  kind,
  explicitCorrectAnswer,
  options,
  clozeAnswers,
  fallbackCorrectAnswer,
  answer,
  rubric,
}: ResolveExportReferenceAnswerParams): string {
  const explicit = firstNonEmptyText(explicitCorrectAnswer);
  if (explicit) return explicit;
  const optAns = formatCorrectOptionsAnswer(options);
  const clozeAns = formatClozeAnswers(clozeAnswers);
  const isCloze = String(kind ?? '').trim().toLowerCase() === 'cloze';
  return firstNonEmptyText(
    isCloze ? clozeAns : optAns,
    isCloze ? optAns : clozeAns,
    fallbackCorrectAnswer,
    answer,
    rubric,
  );
}
