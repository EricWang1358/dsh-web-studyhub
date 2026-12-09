import { initialReview, norm, quoteFound, schedule } from '../domain.js';
import { inferLessonLanguage } from '../companion-template/validate.js';
import { courseIdOf, courseIndex, courseKey } from '../courses.js';
import { linkPrerequisite } from '../prereq.js';
import { id as makeId } from '../util.js';
import { cardCurrentAnswers, cardStemText, clozeSearchAnswers } from '../cloze-text.js';
import { cardRef } from '../mastery.js';
import { clip, detokenizeLesson, primaryInteractiveSlide } from './lesson-data.js';
import { compileLessonCards, projectLessonSource, safeQuoteFrom } from './lesson-compile.js';

const GENERIC_TERMS = new Set([
  'java', 'code', 'method', 'class', 'object', 'value', 'thread', 'data', 'list', 'map', 'set', 'key', 'lock', 'time', 'step', 'case', 'rule', 'test', 'model',
  '代码', '方法', '对象', '变量', '线程', '数据', '列表', '集合', '加锁', '时间', '步骤', '情况', '规则', '测试', '模型', '结果', '问题', '方案', '系统', '函数',
]);

/** Build high-confidence anchor terms for ADR-3 zero-token card matching (never loose single words). */
export function highConfidenceTermsOf(rawLesson) {
  const lesson = detokenizeLesson(rawLesson);
  const phrases = new Set();
  const add = raw => {
    const clean = String(raw || '')
      .replace(/\$[^$]*\$/g, '')
      .replace(/[（(][^）)]*[）)]/g, '')
      .trim();
    if (!clean) return;
    const lower = clean.toLowerCase();
    if (GENERIC_TERMS.has(lower)) return;
    const isAscii = /^[\x20-\x7e]+$/.test(clean);
    if (isAscii && clean.length < 4) return;
    if (!isAscii && clean.length < 3) return;
    phrases.add(lower);
  };
  for (const slide of lesson.slides || []) {
    for (const block of slide.blocks || []) {
      if (block.t === 'name') {
        add(block.term);
        if (block.alias) for (const part of String(block.alias).split(/[,/，、;；]/)) add(part);
      }
    }
  }
  for (const term of Object.keys(lesson.terms || {})) add(term);
  return [...phrases];
}

/** ADR-3: Attach `companionRef` only to high-confidence matching cards in existing decks of the course. */
export function matchHighConfidenceCards(state, { course, companionId, lesson }) {
  const phrases = highConfidenceTermsOf(lesson);
  if (!phrases.length) return 0;
  const index = courseIndex(state);
  const targetCourseId = index.resolve(course)?.id;
  if (!targetCourseId) return 0;
  const visual = primaryInteractiveSlide(lesson, inferLessonLanguage(lesson));
  let matched = 0;

  for (const deck of state.decks || []) {
    if (deck.archived || deck.systemKind || courseIdOf(deck, index) !== targetCourseId) continue;
    for (const card of deck.cards || []) {
      if (card.companionRef && card.companionRef.manual) continue;
      const answers = card.kind === 'cloze' ? clozeSearchAnswers(card) : cardCurrentAnswers(card);
      const haystack = [card.topic, cardStemText(card), ...answers].join(' ').toLowerCase();
      const hits = phrases.filter(p => haystack.includes(p));
      if (hits.length >= 1 && (hits.some(h => h.length >= 5) || hits.length >= 2)) {
        if (!card.companionRef) {
          card.companionRef = { companionId, anchor: visual.anchor, slide: visual.slide, label: visual.label };
          matched++;
        }
      }
    }
  }
  return matched;
}

const quizKeySignature = card => JSON.stringify((card.options || []).map(o => [o.id, Boolean(o.correct)]));

/** Explicit pairs stay exact. A bare ID must name a single eligible card in the course. */
export function resolveCompanionTargets(state, { course, deckId, targetCardIds, targetCardRefs }) {
  const ids = new Set((Array.isArray(targetCardIds) ? targetCardIds : []).map(id => (typeof id === 'string' ? id.trim() : '')).filter(Boolean));
  const pairs = Array.isArray(targetCardRefs) ? new Set(targetCardRefs
    .filter(ref => typeof ref?.deckId === 'string' && typeof ref?.cardId === 'string')
    .map(ref => cardRef(ref.deckId, ref.cardId))) : null;
  if (pairs ? !pairs.size : !ids.size) return [];
  const index = courseIndex(state);
  const courseId = course ? index.resolve(course)?.id : null;
  if (course && !courseId) return [];
  const entries = [], counts = new Map();
  for (const deck of state.decks || []) {
    if (deck.systemKind || (deckId && deck.id !== deckId) || (courseId && courseIdOf(deck, index) !== courseId)) continue;
    for (const card of deck.cards || []) {
      if (pairs ? !pairs.has(cardRef(deck.id, card.id)) : !ids.has(card.id)) continue;
      if (!deck.archived) entries.push({ deck, card });
      counts.set(card.id, (counts.get(card.id) || 0) + 1);
    }
  }
  return pairs ? entries : entries.filter(({ card }) => counts.get(card.id) === 1);
}

/** Explicitly link targeted cards (e.g. stubborn cards that launched a rescue companion) to the companion. */
function linkTargetCards(entries, { companionId, lesson }) {
  if (!entries.length || !companionId) return 0;
  const lang = inferLessonLanguage(lesson);
  const isRescue = lesson?.mode === 'rescue';
  const target = isRescue
    ? { slide: 1, anchor: '#1', label: lang === 'en' ? 'Slide 1 · Rescue lab' : '第 1 页 · 急救实验' }
    : primaryInteractiveSlide(lesson, lang);
  const hid = typeof lesson?.hid === 'string' && lesson.hid.trim() ? lesson.hid.trim() : '';
  for (const { card } of entries) {
    card.companionRef = {
      companionId,
      anchor: target.anchor,
      slide: target.slide,
      label: target.label,
      ...(isRescue ? { mode: 'rescue' } : {}),
      ...(hid ? { hid } : {}),
    };
  }
  return entries.length;
}

/**
 * Sync a `studyhub-lesson/1` companion into `state` (inside one store transaction).
 * Implements ADR-2 (`enrich-existing` vs `full-pack`) and 3-tier FSRS schedule preservation.
 */
export function syncLessonIntoState(state, { course, companionId, lesson, mountMode = 'auto', grounded = true, includeCaseCards, targetCardIds, targetCardRefs }) {
  const targetCourse = (course || lesson.course || '').trim();
  const isEn = inferLessonLanguage(lesson) === 'en';
  const provenance = grounded ? 'independent-source' : 'ai-drafted-unverified';
  const projected = projectLessonSource(lesson, { companionId, course: targetCourse, provenance });

  const existingSource = state.sources.find(s => s.id === projected.id);
  if (existingSource) {
    delete existingSource.archived;
    delete existingSource.archivedAt;
    existingSource.title = projected.title;
    existingSource.text = projected.text;
    existingSource.provenance = projected.provenance;
    existingSource.companionId = companionId;
    if (targetCourse) existingSource.courses = [...new Set([...(existingSource.courses || []), targetCourse])];
  } else {
    state.sources.push({ createdAt: new Date().toISOString(), ...projected });
  }

  const targets = targetCourse ? resolveCompanionTargets(state, {
    course: targetCourse, targetCardIds: targetCardIds ?? lesson.targetCardIds, targetCardRefs: targetCardRefs ?? lesson.targetCardRefs,
  }) : [];
  const targetLinked = linkTargetCards(targets, { companionId, lesson });

  const index = courseIndex(state);
  const courseEntity = targetCourse ? index.resolve(targetCourse) : null;
  const catchupTitles = new Set(['伴学拾遗', 'companion catch-ups']);
  const hasExistingDecks = Boolean(courseEntity && (state.decks || []).some(deck =>
    !deck.archived && !deck.systemKind && courseIdOf(deck, index) === courseEntity.id
    && !deck.companionDeck && !catchupTitles.has(String(deck.title || '').trim().toLowerCase())));

  const resolvedMode = mountMode === 'auto'
    ? (lesson?.mode === 'rescue' ? 'companion-only' : (hasExistingDecks ? 'enrich-existing' : 'full-pack'))
    : mountMode;
  if (resolvedMode === 'companion-only') {
    return { sourceId: projected.id, mode: 'companion-only', cardsAdded: 0, cardsUpdated: 0, cardsLinked: targetLinked, deckId: null };
  }

  const compiledCards = compileLessonCards(lesson, {
    source: existingSource || projected,
    companionId,
    grounded,
    includeCaseCards,
  });

  if (resolvedMode === 'enrich-existing') {
    const linked = targetLinked + (targetCourse ? matchHighConfidenceCards(state, { course: targetCourse, companionId, lesson }) : 0);
    const oralCards = compiledCards.filter(c => c.kind === 'open' || c.kind === 'task');
    let added = 0;
    let deckId = null;
    if (oralCards.length) {
      let supDeck = (state.decks || []).find(d => !d.archived && d.companionSupplementFor === (courseEntity?.id || targetCourse));
      if (!supDeck) {
        supDeck = {
          id: `deck-comp-sup-${makeId()}`,
          title: isEn ? `${targetCourse || lesson.title} · Oral & Lab Drills` : `${targetCourse || lesson.title} · 伴学口述与演练`,
          course: targetCourse,
          folder: targetCourse,
          companionDeck: true,
          companionSupplementFor: courseEntity?.id || targetCourse,
          createdAt: new Date().toISOString(),
          cards: [],
        };
        state.decks.push(supDeck);
      }
      deckId = supDeck.id;
      for (const nextCard of oralCards) {
        const cur = supDeck.cards.find(c => c.id === nextCard.id);
        if (!cur) {
          supDeck.cards.push({ ...nextCard, review: initialReview(state.settings) });
          added++;
        } else {
          Object.assign(cur, { ...nextCard, review: cur.review, revisions: cur.revisions });
        }
      }
    }
    return { sourceId: projected.id, mode: 'enrich-existing', cardsAdded: added, cardsUpdated: 0, cardsLinked: linked, deckId };
  }

  // `full-pack`: create or sync dedicated lesson deck with 3-tier FSRS preservation (#1367-5)
  // One folder attached to two courses gives both the same companion id; each course keeps its own lesson deck.
  const deterministicDeckId = `deck-comp-${companionId}`;
  const courseDeckId = courseEntity ? `${deterministicDeckId}-${courseEntity.id}` : deterministicDeckId;
  const inTargetCourse = d => !courseEntity || [null, courseEntity.id].includes(courseIdOf(d, index));
  const existingDeck = (state.decks || []).find(d =>
    (d.companionId === companionId || d.id === deterministicDeckId || d.id === courseDeckId) && inTargetCourse(d));
  let deck = null;
  if (existingDeck) {
    if (!existingDeck.archived) {
      existingDeck.companionDeck = true;
      existingDeck.companionId = companionId;
      if (targetCourse && !existingDeck.course) {
        existingDeck.course = targetCourse;
        existingDeck.folder = targetCourse;
      }
      deck = existingDeck;
    }
    // If existingDeck is explicitly archived, never push a duplicate deck with the same id.
  } else if (compiledCards.length) {
    const takenDeckIds = new Set((state.decks || []).map(d => d.id));
    deck = {
      id: [deterministicDeckId, courseDeckId].find(deckId => !takenDeckIds.has(deckId)) || `${courseDeckId}-${makeId()}`,
      title: lesson.title,
      course: targetCourse,
      folder: targetCourse,
      companionDeck: true,
      companionId,
      createdAt: new Date().toISOString(),
      cards: [],
    };
    state.decks.push(deck);
  }

  let added = 0;
  let updated = 0;
  if (deck) {
    const usedCardIds = new Set((state.decks || []).flatMap(d => (d.cards || []).map(c => c.id)));
    // A card id another deck already uses (the same companion in another course) gets a stable per-course
    // tag, so the next sync finds the card again instead of adding a copy.
    const taggedId = cardId => `${cardId}-${courseEntity?.id || deck.id}`;
    for (const nextCard of compiledCards) {
      const existing = deck.cards.find(c => c.id === nextCard.id) || deck.cards.find(c => c.id === taggedId(nextCard.id));
      if (!existing) {
        let cardId = nextCard.id;
        if (usedCardIds.has(cardId)) cardId = taggedId(nextCard.id);
        while (usedCardIds.has(cardId)) cardId = `${nextCard.id}-${makeId().slice(0, 6)}`;
        usedCardIds.add(cardId);
        deck.cards.push({ ...nextCard, id: cardId, review: initialReview(state.settings) });
        added++;
      } else {
        const keyFlipped = existing.kind === 'quiz' && nextCard.kind === 'quiz' && quizKeySignature(existing) !== quizKeySignature(nextCard);
        const preservedReview = keyFlipped ? initialReview(state.settings) : existing.review;
        const idx = deck.cards.indexOf(existing);
        deck.cards[idx] = {
          ...existing,
          ...nextCard,
          id: existing.id,
          review: preservedReview,
          ...(existing.followups ? { followups: existing.followups } : {}),
          ...(existing.requires ? { requires: existing.requires } : {}),
        };
        updated++;
      }
    }

    // Wire lesson `needs` into prerequisite graph when matching prerequisite lesson cards exist in the course
    if (Array.isArray(lesson.needs) && lesson.needs.length && deck.cards.length) {
      const entryCard = deck.cards[0];
      for (const needText of lesson.needs.slice(0, 6)) {
        const cleanNeed = String(needText).replace(/（第[^）]*）/g, '').trim().toLowerCase();
        if (cleanNeed.length < 3) continue;
        const prereqDeck = (state.decks || []).find(d => d.id !== deck.id && !d.archived && courseKey(d.course) === courseKey(targetCourse)
          && (String(d.title || '').toLowerCase().includes(cleanNeed) || (d.cards || []).some(c => String(c.topic || '').toLowerCase().includes(cleanNeed))));
        const prereqCard = prereqDeck?.cards?.[0];
        if (prereqDeck && prereqCard) {
          try { linkPrerequisite(state, { deckId: deck.id, cardId: entryCard.id }, { deckId: prereqDeck.id, cardId: prereqCard.id }); } catch { /* ignore cycle/cap */ }
        }
      }
    }
  }

  return { sourceId: projected.id, mode: 'full-pack', cardsAdded: added, cardsUpdated: updated, cardsLinked: compiledCards.length, deckId: deck?.id || null };
}

/** Round 3 Audit: Grant first-pass FSRS credit to untouched cards of a completed interactive lesson so the learner is not immediately re-quizzed on the same day. */
export function applyFirstPassCredit(state, { companionId, checkResults = {}, hadPriorProgress = true }, now = new Date()) {
  const stamp = typeof now === 'string' ? now : now.toISOString();
  const hasCheckCards = (state.decks || []).some(d =>
    !d.archived && !d.systemKind && (d.cards || []).some(c => c.companionRef?.companionId === companionId && String(c.companionRef?.slot || '').startsWith('check:')));
  // Guard against 1-hop jump straight to final slide without touching any intermediate slides or check quizzes
  if (hasCheckCards && Object.keys(checkResults || {}).length === 0 && !hadPriorProgress) {
    return 0;
  }

  let credited = 0;
  for (const deck of state.decks || []) {
    if (deck.archived || deck.systemKind) continue;
    for (const card of deck.cards || []) {
      const ref = card.companionRef;
      if (!ref || ref.companionId !== companionId) continue;
      if ((card.review?.reps || 0) > 0) continue;
      const slot = ref.slot || '';
      if (slot.startsWith('check:') && checkResults[slot] === false) continue;
      if (slot.startsWith('take:') || (slot.startsWith('check:') && checkResults[slot] === true)) {
        card.review = schedule(card.review || initialReview(state.settings), 4, stamp, state.settings);
        credited++;
      }
    }
  }
  return credited;
}

/** ADR-5: Save a confusion resolved in-lesson directly into the course's `伴学拾遗 / Companion Catch-ups` deck scheduled for next-day review. */
export function saveCompanionCatchupCard(state, {
  course, companionId, companionTitle = '', slide = 1, slideTitle = '',
  prompt, answer, misconception = '', quote = '', sourceId = '', language = 'zh',
}, now = new Date()) {
  const isEn = language === 'en';
  const targetCourse = String(course || state.focus?.course || '').trim();
  const deckTitle = isEn ? 'Companion Catch-ups' : '伴学拾遗';
  let deck = (state.decks || []).find(d => !d.archived && !d.systemKind && courseKey(d.course) === courseKey(targetCourse)
    && (d.companionCatchup === true || String(d.title || '').trim() === deckTitle));
  if (!deck) {
    deck = {
      id: `deck-catchup-${makeId()}`,
      title: deckTitle,
      course: targetCourse,
      folder: targetCourse,
      companionCatchup: true,
      createdAt: now.toISOString(),
      cards: [],
    };
    state.decks.push(deck);
  }

  let cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) throw new Error(isEn ? 'Question prompt is required' : '请填写防混卡的问题');
  while (deck.cards.some(c => norm(c.prompt) === norm(cleanPrompt))) {
    cleanPrompt = `${cleanPrompt} · Slide ${slide}`;
  }
  const cleanAnswer = String(answer || '').trim();
  if (!cleanAnswer) throw new Error(isEn ? 'Answer is required' : '请填写防混卡的解答');

  const source = sourceId ? (state.sources || []).find(s => s.id === sourceId) : null;
  const citations = [];
  if (source) {
    const matchedQuote = safeQuoteFrom(source.text, [quote, slideTitle, companionTitle]);
    if (matchedQuote && quoteFound(source.text, matchedQuote)) {
      citations.push({ sourceId: source.id, quote: matchedQuote });
    }
  }

  const cardId = `card-catchup-${makeId()}`;
  const label = isEn
    ? `Slide ${slide}${slideTitle ? ` · ${clip(slideTitle, 28)}` : ''}`
    : `第 ${slide} 页${slideTitle ? ` · ${clip(slideTitle, 24)}` : ''}`;

  const stamp = typeof now === 'string' ? now : now.toISOString();
  const nextDayReview = schedule(initialReview(state.settings), 3, stamp, state.settings);
  const card = {
    id: cardId,
    kind: 'flashcard',
    topic: clip(slideTitle || companionTitle || deckTitle, 60),
    objective: `[${cardId}] ${clip(cleanPrompt, 110)}`,
    prompt: cleanPrompt,
    answer: cleanAnswer,
    hint: isEn ? `Think back to the distinction clarified on ${label}.` : `回想在「${label}」厘清的易混边界。`,
    explanation: cleanAnswer,
    misconception: String(misconception || '').trim() || (isEn ? 'Blurred boundary encountered during interactive study.' : '看交互伴学页时曾混淆的关键边界。'),
    citations,
    companionRef: { companionId, anchor: `#${slide}`, slide, label, manual: true },
    grounded: citations.length > 0,
    review: nextDayReview,
  };

  deck.cards.push(card);
  return { deckId: deck.id, deckTitle: deck.title, cardId: card.id, card };
}
