/**
 * The quiet frame of a practice card: one header line, the stuck nudge, the reference answer and the rating row.
 * No box around the card; colour marks meaning only (green = the answer, accent = a key to press).
 */
import React, { memo, type ReactNode } from 'react';
import { Box, Text } from 'ink';
import type { UiLanguage } from '../../types/contracts.js';
import { t } from '../../state/store.js';
import { useTheme } from '../../theme/tokens.js';
import { ProgressBar } from '../../components/Badge.js';
import { ClickableBox } from '../../components/mouse.js';
import { displayWidth, truncateDisplay } from '../../render/cjk.js';
import { glyph } from '../../render/glyphs.js';
import { FSRS_GRADES } from '../../grade-scale.js';
import { buildStuckNudgeMessage } from './stuck-nudge.js';

const HEADER_BAR_MIN_WIDTH = 60;
const HEADER_BAR_COLS = 16;
/** A badge draws its label with one column of padding (or a bracket) on each side. */
const BADGE_CHROME_COLS = 2;
/** The busy spinner is one column; its slot is always reserved so the title does not shift when work starts. */
const SPINNER_SLOT_COLS = 1;
const HEADER_GAP_COLS = 1;

/** Columns the spinner slot and the given state badges take on the header's right, gaps included. */
export function cardHeaderStatusWidth(badgeLabels: readonly string[]): number {
  return badgeLabels.reduce(
    (cols, label) => cols + displayWidth(label) + BADGE_CHROME_COLS + HEADER_GAP_COLS,
    SPINNER_SLOT_COLS + HEADER_GAP_COLS,
  );
}

/** Columns the deck title may use in the header before it is cut. */
export function cardHeaderTitleBudget(width: number, position: string, statusWidth: number): number {
  const bar = width >= HEADER_BAR_MIN_WIDTH ? HEADER_BAR_COLS + HEADER_GAP_COLS : 0;
  const marker = 2;
  return Math.max(8, width - marker - HEADER_GAP_COLS - statusWidth - bar - displayWidth(position));
}

export interface CardHeaderProps {
  title: string;
  /** Where the learner is in the round, e.g. `3/9`. */
  position: string;
  /** Columns of the spinner slot and badges passed as children (`cardHeaderStatusWidth`). */
  statusWidth: number;
  /** Share of the round already answered, 0..1. */
  ratio: number;
  width: number;
  focused: boolean;
  ascii: boolean;
  /** Spinner and state badges, right of the title. */
  children?: ReactNode;
}

export const CardHeader = memo(function CardHeader({
  title,
  position,
  statusWidth,
  ratio,
  width,
  focused,
  ascii,
  children,
}: CardHeaderProps) {
  const theme = useTheme();
  const shownTitle = truncateDisplay(title, cardHeaderTitleBudget(width, position, statusWidth), glyph('ellipsis', ascii));
  return (
    <Box flexDirection="row" justifyContent="space-between" height={1} width={width} flexShrink={0} overflow="hidden">
      {/* The title is already cut to its budget; should the right side still need room, the title gives way, not the position. */}
      <Box flexDirection="row" flexShrink={1} overflow="hidden">
        <Text wrap="truncate">
          <Text color={focused ? theme.primary : theme.dim}>{`${glyph('play', ascii)} `}</Text>
          <Text color={focused ? theme.text : theme.muted} bold={focused}>
            {shownTitle}
          </Text>
        </Text>
      </Box>
      <Box flexDirection="row" alignItems="center" gap={1} flexShrink={0}>
        {children}
        {width >= HEADER_BAR_MIN_WIDTH ? <ProgressBar ratio={ratio} width={HEADER_BAR_COLS} showPercent={false} /> : null}
        <Text color={theme.muted}>{position}</Text>
      </Box>
    </Box>
  );
});

export interface ReferenceAnswerProps {
  label: string;
  answer: string;
  /** The answer in the other language, when the card is being shown translated. */
  translated?: string;
  width: number;
  ascii: boolean;
}

/** The reference answer behind a green bar: green says "this is the answer", the text stays in the reading colour. */
export const ReferenceAnswer = memo(function ReferenceAnswer({ label, answer, translated, width, ascii }: ReferenceAnswerProps) {
  const theme = useTheme();
  return (
    <Box
      flexDirection="column"
      flexShrink={0}
      width={width}
      borderStyle={ascii ? 'classic' : 'bold'}
      borderColor={theme.success}
      borderTop={false}
      borderBottom={false}
      borderRight={false}
      paddingLeft={1}
    >
      <Text wrap="wrap">
        <Text color={theme.muted}>{`${label}: `}</Text>
        <Text color={theme.text} bold>
          {answer}
        </Text>
      </Text>
      {translated ? <Text color={theme.muted} wrap="wrap">{`EN: ${translated}`}</Text> : null}
    </Box>
  );
});

const RATING_GAP_MIN_WIDTH = 96;

export interface RatingItem {
  key: string;
  grade: number;
  word: string;
  /** When the card comes back after this grade, e.g. `3 天`; only on a wide row. */
  gap: string;
}

export interface RatingRowPlan {
  items: RatingItem[];
  columnGap: number;
  /** A space between the key and its word (Chinese words may sit right against the key on a very narrow row). */
  spaced: boolean;
}

const ratingItemWidth = (item: RatingItem, spaced: boolean, sepWidth: number): number =>
  displayWidth(item.key) +
  (spaced ? 1 : 0) +
  displayWidth(item.word) +
  (item.gap ? 1 + sepWidth + 1 + displayWidth(item.gap) : 0);

/**
 * How the six rating keys fit on one row, widest wording first: full words with the next-review gaps,
 * full words, short words, short words packed tighter. The first plan that fits is used; the last one
 * is the fallback. The words come from the shared grade table, so the row never names a grade differently
 * from the help screen.
 */
export function planRatingRow(
  lang: UiLanguage,
  width: number,
  ascii: boolean,
  gapOf?: (intervalIndex: number) => string,
): RatingRowPlan {
  const sepWidth = displayWidth(glyph('middot', ascii));
  const word = (full: boolean) => (g: (typeof FSRS_GRADES)[number]) =>
    lang === 'en' ? (full ? g.labelEn : g.compactEn) : full ? g.labelZh : g.compactZh;
  const itemsOf = (full: boolean, withGap: boolean): RatingItem[] =>
    FSRS_GRADES.map((g) => ({
      key: g.key,
      grade: g.grade,
      word: word(full)(g),
      gap: withGap && gapOf ? gapOf(g.intervalIndex) : '',
    }));
  const candidates: Array<{ items: RatingItem[]; columnGap: number; spaced: boolean }> = [];
  if (gapOf && width >= RATING_GAP_MIN_WIDTH) candidates.push({ items: itemsOf(true, true), columnGap: 3, spaced: true });
  candidates.push(
    { items: itemsOf(true, false), columnGap: 3, spaced: true },
    { items: itemsOf(false, false), columnGap: 3, spaced: true },
    { items: itemsOf(false, false), columnGap: 1, spaced: true },
    { items: itemsOf(false, false), columnGap: 1, spaced: lang === 'en' },
  );
  const fits = (c: RatingRowPlan) =>
    c.items.reduce((n, item) => n + ratingItemWidth(item, c.spaced, sepWidth), 0) + c.columnGap * (c.items.length - 1) <= width;
  return candidates.find(fits) ?? candidates[candidates.length - 1];
}

export interface RatingRowProps {
  lang: UiLanguage;
  width: number;
  ascii: boolean;
  /** Next-review gap text per grade (already formatted), shown only on wide terminals. */
  gapOf?: (intervalIndex: number) => string;
  clickActive: boolean;
  onGrade: (grade: number) => void;
}

/** The six rating keys in one colour: the key is what you press, the word says what it means. */
export const RatingRow = memo(function RatingRow({ lang, width, ascii, gapOf, clickActive, onGrade }: RatingRowProps) {
  const theme = useTheme();
  const plan = planRatingRow(lang, width, ascii, gapOf);
  const sep = glyph('middot', ascii);
  return (
    <Box flexDirection="row" columnGap={plan.columnGap} width={width} overflow="hidden">
      {plan.items.map((item) => (
        <ClickableBox key={item.key} clickActive={clickActive} onClick={() => onGrade(item.grade)} flexShrink={0}>
          <Text>
            <Text color={theme.primary} bold>
              {item.key}
            </Text>
            <Text color={theme.text}>{`${plan.spaced ? ' ' : ''}${item.word}`}</Text>
            {item.gap ? <Text color={theme.dim}>{` ${sep} ${item.gap}`}</Text> : null}
          </Text>
        </ClickableBox>
      ))}
    </Box>
  );
});

export interface ReviewStuckNudgeBannerProps {
  innerW: number;
  lang: UiLanguage;
  asciiMode: boolean;
  cardScopeActive: boolean;
  onDisableProactiveHints: () => void;
}

export function ReviewStuckNudgeBanner({
  innerW,
  lang,
  asciiMode,
  cardScopeActive,
  onDisableProactiveHints,
}: ReviewStuckNudgeBannerProps) {
  const theme = useTheme();
  return (
    <Box height={1} width={innerW} flexDirection="row" justifyContent="space-between" overflow="hidden" marginTop={0}>
      <Text color={theme.accent} wrap="truncate">
        {truncateDisplay(buildStuckNudgeMessage(lang, asciiMode), Math.max(12, innerW - 10), asciiMode ? '...' : '…')}
      </Text>
      <ClickableBox clickActive={cardScopeActive} onClick={onDisableProactiveHints}>
        <Text color={theme.dim}>{t(lang, '[关闭]', '[Off]')}</Text>
      </ClickableBox>
    </Box>
  );
}
