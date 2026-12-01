import { id as defaultId } from './util.js';
import { totalTokens } from './token-usage.js';
import { studySessionReadout } from './study-resume.js';
import { shouldRecordPrediction } from './study-time-estimate.js';
import { methodProgress, stageCards } from './course-method-progress.js';
import { courseScope } from './course-tree.js';
import { knownCourseNames } from './source-courses.js';

export const MAX_RETURN_DEPTH = 5;
export const MAX_ARTIFACT_REFS = 20;
export const MAX_ARTIFACT_CHARS = 12000;
export const MAX_PREDICTIONS = 10;
export const MAX_RECEIPTS = 32;
export const MAX_AUTO_CHECK_ITEMS = 30;

const clipTitle = (value, limit = 120) => {
  const clean = String(value || '').replace(/\s+/g, ' ').trim();
  return clean.length > limit ? `${clean.slice(0, limit - 1)}…` : clean;
};

function autoStageCheckItems(state, courseRecord, scope = []) {
  const progress = methodProgress(state, courseRecord.name);
  const candidates = stageCards(state, courseRecord.name, progress.stage);
  if (!candidates.length) return { progress, items: [] };

  const deckIds = new Set(scope.filter(item => item?.kind === 'deck' && item.id).map(item => item.id));
  const cardIds = new Set(scope.filter(item => item?.kind === 'card' && (item.id || item.cardId)).map(item => item.id || item.cardId));
  const sourceIds = new Set(scope.filter(item => item?.kind === 'source' && item.id).map(item => item.id));

  let narrowed = candidates;
  if (deckIds.size || cardIds.size) {
    const filtered = candidates.filter(({ deck, card }) => deckIds.has(deck.id) || cardIds.has(card.id));
    if (filtered.length) narrowed = filtered;
  } else if (sourceIds.size) {
    const filtered = candidates.filter(({ deck, card }) =>
      (Array.isArray(card.citations) && card.citations.some(cite => sourceIds.has(cite?.sourceId)))
      || (deck?.case?.sourceId && sourceIds.has(deck.case.sourceId)));
    if (filtered.length) narrowed = filtered;
  }

  const items = narrowed.slice(0, MAX_AUTO_CHECK_ITEMS).map(({ card }) => ({
    id: defaultId(),
    title: clipTitle(card.objective || card.prompt || card.topic || card.id),
    weight: 1,
    targetCardIds: [card.id],
    ...(card.topic ? { topic: String(card.topic) } : {}),
  }));
  return { progress, items };
}

/**
 * Strips script tags, inline on* handlers and javascript: protocols.
 */
export function sanitizeTeachingMarkdown(markdown) {
  if (typeof markdown !== 'string') return '';
  let clean = markdown;
  // Strip <script>...</script>
  clean = clean.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '');
  // Strip inline on* handlers e.g. onerror=, onclick=
  clean = clean.replace(/\son\w+\s*=\s*(['"]).*?\1/gi, '');
  clean = clean.replace(/\son\w+\s*=\s*[^>\s]+/gi, '');
  // Strip javascript: links
  clean = clean.replace(/javascript\s*:/gi, 'about:blank#blocked-');
  return clean;
}

function resolveCourseName(raw, state) {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return '';
  const record = Array.isArray(state?.courses)
    ? state.courses.find(c => c && (c.id === trimmed || c.name === trimmed))
    : null;
  return record?.name || trimmed;
}

function resolveSessionCourseName(session, state) {
  return resolveCourseName(session?.courseId, state);
}

function resolveDeckCourseName(deck, state) {
  if (!deck) return '';
  if (typeof deck.course === 'string') return deck.course.trim();
  if (typeof deck.folder === 'string') return deck.folder.trim();
  return resolveCourseName(deck.courseId, state);
}

function isSourceAllowed(src, within) {
  if (!src) return false;
  const raw = Array.isArray(src.courses) ? src.courses : [src.course, src.audio?.course];
  const courses = raw.filter(c => typeof c === 'string' && c.trim()).map(c => c.trim());
  return !courses.length || Boolean(within && courses.some(within));
}

function isDeckAllowed(deck, within, state) {
  if (!deck) return false;
  const deckCourse = resolveDeckCourseName(deck, state);
  return !deckCourse || Boolean(within && within(deckCourse));
}

/**
 * Asserts that a target resource is within the session scope.
 */
export function assertScopeAllowed(session, targetRef, state) {
  if (!session || !targetRef) {
    const err = new Error('Invalid session or target reference');
    err.code = 'study-scope-denied';
    throw err;
  }
  const scope = Array.isArray(session.scope) ? session.scope : [];
  const scopeCourse = resolveSessionCourseName(session, state);
  const within = scopeCourse ? courseScope(scopeCourse, knownCourseNames(state || {})) : null;

  if (targetRef.kind === 'source') {
    const sourceId = targetRef.id;
    if (sourceId && state?.sources) {
      const src = state.sources.find(s => s.id === sourceId);
      if (isSourceAllowed(src, within)) return true;
    } else if (sourceId && scope.some(s => s?.kind === 'source' && s.id === sourceId)) {
      return true;
    }
  } else if (targetRef.kind === 'deck') {
    const deckId = targetRef.id;
    if (deckId && state?.decks) {
      const deck = state.decks.find(d => d.id === deckId);
      if (isDeckAllowed(deck, within, state)) return true;
    } else if (deckId && scope.some(s => s?.kind === 'deck' && s.id === deckId)) {
      return true;
    }
  } else if (targetRef.kind === 'card') {
    const deckId = targetRef.deckId || '';
    const cardId = targetRef.cardId || targetRef.id || '';
    if (state?.decks) {
      if (deckId) {
        const deck = state.decks.find(d => d.id === deckId);
        if (isDeckAllowed(deck, within, state) && (!cardId || deck.cards?.some(c => c.id === cardId))) {
          return true;
        }
      } else if (cardId && state.decks.some(d => isDeckAllowed(d, within, state) && d.cards?.some(c => c.id === cardId))) {
        return true;
      }
    } else if ((deckId && scope.some(s => s?.kind === 'deck' && s.id === deckId))
      || (cardId && scope.some(s => s?.kind === 'card' && (s.cardId || s.id) === cardId && (!s.deckId || !deckId || s.deckId === deckId)))) {
      return true;
    }
  } else if (targetRef.kind === 'topic') {
    if (!targetRef.course || (within && within(targetRef.course))) return true;
  }

  const err = new Error(`Target ${targetRef.kind}:${targetRef.id || targetRef.cardId || targetRef.hid} is outside the allowed session scope`);
  err.code = 'study-scope-denied';
  throw err;
}

/**
 * Creates a new StudySession domain record.
 * When the target course has its own 学法 (`own === true`, #777) and `input.goal?.checkItems` is not explicitly provided, `goal.checkItems` is automatically
 * populated from the current stage's existing questions (`targetCardIds: [card.id]`). Courses on default `课堂跟学` remain 100% unchanged.
 */
export function createStudySession(state, input = {}, now = Date.now()) {
  const courseId = typeof input.courseId === 'string' ? input.courseId.trim() : '';
  if (!courseId) {
    const err = new Error('courseId is required to start a StudySession');
    err.code = 'study-scope-denied';
    throw err;
  }
  const courseRecord = Array.isArray(state?.courses)
    ? state.courses.find(c => c && (c.name === courseId || c.id === courseId)) || null
    : null;
  if (state?.courses && state.courses.length > 0 && !courseRecord) {
    const err = new Error(`Course ${courseId} is not in user's authorized courses`);
    err.code = 'study-scope-denied';
    throw err;
  }
  const scope = Array.isArray(input.scope) ? input.scope : [];
  const checkCourseId = courseRecord?.name || courseId;
  for (const item of scope) {
    assertScopeAllowed({ courseId: checkCourseId, scope: [] }, item, state);
  }

  const explicitItems = Array.isArray(input.goal?.checkItems)
    ? input.goal.checkItems.map(item => ({
        id: item.id || defaultId(),
        title: String(item.title || '').trim(),
        weight: Number.isFinite(item.weight) && item.weight > 0 ? item.weight : 1,
        targetCardIds: Array.isArray(item.targetCardIds) ? item.targetCardIds : [],
        ...(item.topic ? { topic: String(item.topic) } : {}),
      }))
    : null;

  const useStageItems = !explicitItems && courseRecord && (Boolean(courseRecord.method) || input.useMethodStage === true);
  const autoStage = useStageItems ? autoStageCheckItems(state, courseRecord, scope) : null;
  const checkItems = explicitItems ?? autoStage?.items ?? [];

  const goal = input.goal
    ? {
        title: String(input.goal.title || autoStage?.progress?.stage?.name || '').trim(),
        checkItems,
        scopeNote: typeof input.goal.scopeNote === 'string' ? input.goal.scopeNote : '',
      }
    : autoStage
      ? {
          title: String(autoStage.progress?.stage?.name || courseRecord.name).trim(),
          checkItems,
          scopeNote: '',
        }
      : null;

  const settings = {
    allowNewQuestions: !!input.settings?.allowNewQuestions,
    autoOrganizeQA: !!input.settings?.autoOrganizeQA,
    allowNoteEdits: !!input.settings?.allowNoteEdits,
  };

  return {
    id: input.id || defaultId(),
    courseId,
    scope,
    goal,
    settings,
    focus: input.focus || null,
    returnPath: [],
    artifactRefs: [],
    predictions: [],
    usage: [],
    receipts: [],
    status: 'active',
    version: 1,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Pure domain update for StudySession.
 */
export function updateStudySession(session, input = {}, _state = null, now = Date.now()) {
  if (!session) throw new Error('Session is required');
  if (input.expectedVersion !== undefined && input.expectedVersion !== session.version) {
    const err = new Error(`Version conflict: expected ${input.expectedVersion}, got ${session.version}`);
    err.code = 'study-session-version-conflict';
    throw err;
  }

  const updated = structuredClone(session);

  if (input.settings) {
    const curSettings = updated.settings || {};
    const newSettings = { ...curSettings };
    for (const [k, v] of Object.entries(input.settings)) {
      if (v === true && !curSettings[k]) {
        if (!input.explicitUserAuthorization) {
          const err = new Error(`Widening setting '${k}' requires explicit user authorization`);
          err.code = 'study-setting-disabled';
          throw err;
        }
      }
      newSettings[k] = !!v;
    }
    updated.settings = newSettings;
  }

  if (input.goal) {
    const prevItemsCount = updated.goal?.checkItems?.length || 0;
    const checkItems = Array.isArray(input.goal.checkItems)
      ? input.goal.checkItems.map(item => ({
          id: item.id || defaultId(),
          title: String(item.title || '').trim(),
          weight: Number.isFinite(item.weight) && item.weight > 0 ? item.weight : 1,
          targetCardIds: Array.isArray(item.targetCardIds) ? item.targetCardIds : [],
          ...(item.topic ? { topic: String(item.topic) } : {}),
        }))
      : (updated.goal?.checkItems || []);

    if (checkItems.length !== prevItemsCount && !input.goal.scopeNote && !updated.goal?.scopeNote) {
      const err = new Error('Changing checkItems denominator requires a scopeNote');
      err.code = 'study-goal-scope-note-required';
      throw err;
    }

    updated.goal = {
      title: input.goal.title ? String(input.goal.title).trim() : (updated.goal?.title || ''),
      checkItems,
      scopeNote: input.goal.scopeNote ?? (updated.goal?.scopeNote || ''),
    };
  }

  if (input.focus !== undefined) {
    updated.focus = input.focus;
  }
  if (input.status && ['active', 'paused', 'ended'].includes(input.status)) {
    updated.status = input.status;
  }

  updated.version = (session.version || 1) + 1;
  updated.updatedAt = now;
  return updated;
}

/**
 * Upserts a teaching artifact into session with idempotency via operationId.
 */
export function upsertTeachingArtifact(session, artifactInput = {}, now = Date.now()) {
  if (!session) throw new Error('Session is required');
  const operationId = artifactInput.operationId || null;

  if (!session.receipts) session.receipts = [];
  if (operationId) {
    const existing = session.receipts.find(r => r.operationId === operationId);
    if (existing) {
      const found = session.artifactRefs?.find(a => a.id === existing.artifactId);
      return { artifact: found, artifactId: existing.artifactId, operationId, deduplicated: true };
    }
  }

  if (!session.artifactRefs) session.artifactRefs = [];
  if (session.artifactRefs.length >= MAX_ARTIFACT_REFS && !artifactInput.id) {
    const err = new Error(`Teaching artifacts exceeded maximum limit of ${MAX_ARTIFACT_REFS}`);
    err.code = 'study-artifact-limit-exceeded';
    throw err;
  }

  const rawMarkdown = String(artifactInput.markdown || '').slice(0, MAX_ARTIFACT_CHARS);
  const cleanMarkdown = sanitizeTeachingMarkdown(rawMarkdown);

  const artifactId = artifactInput.id || defaultId();
  const artifact = {
    id: artifactId,
    kind: artifactInput.kind || 'explanation',
    title: String(artifactInput.title || '讲解').trim(),
    topic: artifactInput.topic ? String(artifactInput.topic) : undefined,
    sourceAnchors: Array.isArray(artifactInput.sourceAnchors) ? artifactInput.sourceAnchors : [],
    markdown: cleanMarkdown,
    updatedAt: now,
  };

  const existingIdx = session.artifactRefs.findIndex(a => a.id === artifactId);
  if (existingIdx >= 0) {
    session.artifactRefs[existingIdx] = artifact;
  } else {
    session.artifactRefs.push(artifact);
  }

  if (operationId) {
    session.receipts.push({ operationId, artifactId, at: now });
    if (session.receipts.length > MAX_RECEIPTS) {
      session.receipts.splice(0, session.receipts.length - MAX_RECEIPTS);
    }
  }

  session.version = (session.version || 1) + 1;
  session.updatedAt = now;
  return { artifact, artifactId, operationId, deduplicated: false };
}

const BUCKETS = ['uncachedInputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens'];

/**
 * Keeps what the job that wrote a question for the session used, as DSH's four token buckets (never a price). A job that reported nothing usable is
 * still recorded, without tokens, so the cost says "not measured" instead of 0. One record per job.
 */
export function recordGenerationUsage(session, { jobId, deckId, cardId, tokenUsage } = {}, now = Date.now()) {
  if (!jobId || (session.usage || []).some((record) => record.kind === 'generation' && record.jobId === jobId)) return null;
  const usage = tokenUsage && typeof tokenUsage === 'object'
    ? Object.fromEntries(BUCKETS.map((field) => [field, Number.isSafeInteger(tokenUsage[field]) && tokenUsage[field] >= 0 ? tokenUsage[field] : 0]))
    : null;
  const tokens = usage ? totalTokens(usage) : 0;
  const record = { kind: 'generation', at: now, jobId, ...(cardId ? { cardId } : {}),
    ...(cardId && deckId ? { deckId } : {}), ...(tokens > 0 ? { tokens, usage } : {}) };
  (session.usage ||= []).push(record);
  return record;
}

/**
 * Adds a line to the session's predictions when the remaining-time range moved enough (or `reason` names a change of scope). Called when
 * something changed the range, never when the panel reads it, so polling writes nothing.
 */
export function recordPredictionChange(state, session, reason = '', now = Date.now()) {
  const { estimate } = studySessionReadout(state, session);
  const next = shouldRecordPrediction(session.predictions?.at(-1), estimate, reason, now);
  if (!next) return null;
  (session.predictions ||= []).push(next);
  if (session.predictions.length > MAX_PREDICTIONS) session.predictions.splice(0, session.predictions.length - MAX_PREDICTIONS);
  return next;
}
