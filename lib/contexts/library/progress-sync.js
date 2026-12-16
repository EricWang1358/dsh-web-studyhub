import { createHash, randomUUID } from 'node:crypto';
import { isCountedWrongBookAttempt, isImportedAttempt } from '../../mastery.js';
import { cardStemWithContext } from '../../cloze-text.js';
import { initialReview } from '../../sm2.js';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const date = value => typeof value === 'string' && value.length <= 35 && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value));
const token = value => typeof value === 'string' && /^[\w.:-]{1,128}$/.test(value);
const integer = n => Number.isSafeInteger(n) && n >= 0;
const numeric = ['stability', 'difficulty', 'ease_factor'];
const counters = ['repetitions', 'interval_days', 'reps', 'lapses', 'spaced_reps', 'elapsed_days', 'maximum_interval', 'last_grade'];
const dates = ['last_review', 'due_at', 'last_lapse_at', 'unaligned_due_at'];
const fields = ['algorithm', ...numeric, ...counters, ...dates];
const reviewHash = review => digest(fields.map(key => [key, Object.hasOwn(review, key), review[key]]));
const fresh = reviewHash(initialReview());

function validReview(r) {
  if (!r || typeof r !== 'object' || Object.keys(r).some(k => !fields.includes(k))) return false;
  if (!integer(r.repetitions) || !integer(r.interval_days) || !Number.isFinite(r.ease_factor)) return false;
  if (!numeric.every(k => !(k in r) || (Number.isFinite(r[k]) && r[k] > 0))) return false;
  if (!counters.every(k => !(k in r) || integer(r[k])) || r.last_grade > 5) return false;
  if (r.algorithm === undefined && r.due_at === null) return reviewHash(r) === fresh;
  return r.algorithm === 'fsrs-6' && date(r.due_at) && date(r.last_review) &&
    dates.every(k => !(k in r) || date(r[k])) && r.difficulty >= 1 && r.difficulty <= 10 &&
    r.stability > 0 && ['reps', 'lapses', 'spaced_reps', 'last_grade', 'elapsed_days'].every(k => integer(r[k]));
}

// Remember only recent exported/accepted revisions. Missing ancestry always
// becomes a conflict, never a guess based on wall clocks or streak lengths.
function revision(card) {
  const hash = reviewHash(card.review);
  const old = card.syncHistory;
  if (old?.hash === hash) return old;
  return old ? { hash, head: digest([old.head, hash]), parents: [old.head, ...old.parents].slice(0, 16) }
    : { hash, head: hash, parents: hash === fresh ? [] : [fresh] };
}

const active = deck => !deck.archived && !deck.systemKind;
const identity = card => card.syncId || card.id;
const pair = (deck, card) => JSON.stringify([deck, card]);
function summary(a) {
  if (!a || !token(a.id) || !date(a.timestamp) || !integer(a.grade) || a.grade > 5 ||
      !['graded', 'self'].includes(a.assessment) || !isCountedWrongBookAttempt(a) || isImportedAttempt(a)) return null;
  return { id: a.id, timestamp: a.timestamp, grade: a.grade, assessment: a.assessment,
    ...(typeof a.correct === 'boolean' ? { correct: a.correct } : {}), retry: !!a.retry };
}

// A hint for unpaired cards only. Keep operators, letter case, option order and
// grading keys intact. Never send raw question text or answers in the package.
function fingerprint(card) {
  const stem = cardStemWithContext(card).normalize('NFC').trim().replace(/[?？。]+$/u, '').trim();
  if (!stem || !card.kind) return undefined;
  return digest([card.kind, stem, card.answer, card.back,
    card.options?.map(o => typeof o === 'string' ? o : [o.text, o.correct]),
    card.cloze?.answers, card.rubric, card.rubricCriteria]);
}

function exportProgress(state, includeAttempts) {
  const attempts = new Map();
  if (includeAttempts) for (const a of state.attempts) {
    const item = summary(a);
    if (!item) continue;
    const key = pair(a.deckId, a.quiz_id);
    if (!attempts.has(key)) attempts.set(key, []);
    attempts.get(key).push(item);
  }
  const decks = state.decks.filter(active).map(deck => ({
    title: deck.title, course: deck.course || '',
    cards: deck.cards.map(card => {
      if (!validReview(card.review) || !token(identity(card))) throw Error('Unsupported review in ' + deck.title);
      const history = revision(card);
      if (history !== card.syncHistory) card.syncHistory = history;
      return { syncId: identity(card), fingerprint: fingerprint(card), review: structuredClone(card.review),
        history: { head: history.head, hash: history.hash, parents: [...history.parents] },
        ...(includeAttempts ? { attempts: attempts.get(pair(deck.id, card.id)) || [] } : {}) };
    }),
  }));
  return { kind: 'studyhub-sync-package', schemaVersion: 1, algorithm: 'fsrs-6', exportedAt: new Date().toISOString(), decks };
}

function validItem(item) {
  const h = item?.history;
  return token(item?.syncId) && validReview(item.review) && h?.hash === reviewHash(item.review) &&
    token(h.head) && Array.isArray(h.parents) && h.parents.length <= 16 && h.parents.every(token) &&
    (item.attempts === undefined || (Array.isArray(item.attempts) && item.attempts.every(a => summary(a))));
}

// Reserve every exact id before suggesting any matches, including ids in
// archived decks. Only a legacy card without an explicit identity may adopt one.
function pairingIndex(state, targets, counts, bindings) {
  const candidates = new Map(), reserved = new Set();
  for (const deck of state.decks) for (const card of deck.cards) {
    reserved.add(identity(card));
    if (!active(deck) || card.syncId || counts.has(card.id) || !targets.get(card.id) || !validReview(card.review)) continue;
    const hash = fingerprint(card);
    if (!hash) continue;
    if (!candidates.has(hash)) candidates.set(hash, []);
    candidates.get(hash).push({ id: card.id, title: deck.title, course: deck.course || '', prompt: cardStemWithContext(card) });
  }
  if (!Array.isArray(bindings)) throw stale();
  const selected = new Map(), used = new Set();
  for (const binding of bindings) {
    if (!token(binding?.syncId) || !token(binding?.cardId) || selected.has(binding.syncId) || used.has(binding.cardId)) throw stale();
    selected.set(binding.syncId, binding.cardId);
    used.add(binding.cardId);
  }
  return { candidates, reserved, selected };
}

function plan(state, data, bindings = []) {
  if (data?.kind !== 'studyhub-sync-package' || data.schemaVersion !== 1 || data.algorithm !== 'fsrs-6' ||
      !date(data.exportedAt) || !Array.isArray(data.decks) ||
      !data.decks.every(d => typeof d?.title === 'string' && Array.isArray(d.cards)))
    throw Error('Unsupported or damaged StudyHub progress file');
  const targets = new Map(), counts = new Map(), seen = new Set(state.attempts.map(a => a.id));
  for (const deck of state.decks.filter(active)) for (const card of deck.cards) {
    const key = identity(card);
    targets.set(key, targets.has(key) ? null : { deck, card });
  }
  for (const d of data.decks) for (const c of d.cards) counts.set(c?.syncId, (counts.get(c?.syncId) || 0) + 1);
  const { candidates, reserved, selected } = pairingIndex(state, targets, counts, bindings);
  const rows = [];
  for (const d of data.decks) for (const item of d.cards) {
    const key = item?.syncId;
    const valid = validItem(item) && counts.get(key) === 1;
    const eligible = valid && !reserved.has(key) && candidates.has(item.fingerprint);
    const pairing = selected.get(key);
    if (pairing) {
      const choice = targets.get(pairing);
      if (!eligible || !choice || choice.card.syncId || counts.has(pairing) || fingerprint(choice.card) !== item.fingerprint ||
          !validReview(choice.card.review)) throw stale();
      selected.delete(key);
    }
    const target = targets.get(pairing || key);
    const { card, deck } = target || {};
    let status = 'invalid', local;
    if (valid && target !== null) {
      if (!target) status = 'missing';
      else if (validReview(card.review)) {
        local = revision(card);
        const remote = item.history;
        if (local.hash === remote.hash) status = 'same';
        else if (local.parents.includes(remote.head)) status = 'local';
        else if (remote.parents.includes(local.head)) status = 'remote';
        else status = 'conflict';
      }
    }
    const additions = [];
    if (local) for (const a of item.attempts || []) {
      if (seen.has(a.id)) continue;
      seen.add(a.id);
      additions.push({ ...summary(a), quiz_id: card.id, deckId: deck.id, topic: card.topic, runId: null });
    }
    const detail = {
      ...(eligible ? { match: item.fingerprint, ...(pairing ? { pairing } : {}) } : {}),
      deck: d.title, course: typeof d.course === 'string' ? d.course : '', status, syncId: token(key) ? key : null, attempts: additions.length,
      ...(local ? { prompt: card.prompt, localAt: card.review.last_review, remoteAt: item.review.last_review } : {}) };
    rows.push({ detail, card, deck, local, item, additions });
  }
  if (selected.size) throw stale();
  const options = {};
  for (const { detail } of rows) if (detail.match) options[detail.match] = candidates.get(detail.match);
  const previewId = digest([data, options, rows.map(r => [r.detail, r.deck?.id, r.card?.id, r.local, r.additions])]);
  return { rows, previewId, options };
}

const guard = state => digest([state.decks.map(d => [d.id, d.archived, d.cards.map(c => [c.id, c.syncId, c.review, c.syncHistory])]),
  state.attempts.map(a => [a.id, a.timestamp, a.grade, a.deckId, a.quiz_id, a.voidedAt])]);
const stale = () => Error('Progress changed. Preview the file again.');

// Operation ports are short-lived. Keep one undo per recent library in this process.
const receipts = new Map();
export function progressOperations(store) {
  return {
    'sync.export': ({ includeAttempts } = {}) => store.update(s => exportProgress(s, includeAttempts === true)),
    'sync.preview': async ({ data, bindings }) => {
      const { rows, previewId, options } = plan(await store.view(['decks', 'attempts']), data, bindings);
      return { previewId, options, rows: rows.map(r => r.detail) };
    },
    'sync.apply': async ({ data, bindings, previewId, policy = 'skip' }) => {
      if (!['skip', 'local', 'remote', 'newer'].includes(policy)) throw Error('Unknown conflict policy');
      const request = digest([previewId, policy, data, bindings]);
      const result = await store.update(s => {
        const last = receipts.get(store.root);
        if (last?.request === request && last.guard === guard(s)) return { replay: last.undoId };
        const current = plan(s, data, bindings);
        if (previewId !== current.previewId) throw stale();
        const changes = [], additions = [], results = [];
        for (const { detail, card, deck, item, local, additions: extra } of current.rows) {
          const conflict = detail.status === 'conflict';
          const newer = conflict && policy === 'newer' && Date.parse(detail.remoteAt) > Date.parse(detail.localAt);
          const replace = detail.status === 'remote' || (conflict && (policy === 'remote' || newer));
          const skip = conflict && !replace && policy !== 'local';
          if (!skip) additions.push(...extra);
          results.push({ ...detail, resolved: conflict && !skip, applied: replace, added: skip ? 0 : extra.length });
          if (!replace && !detail.pairing && !(conflict && !skip)) continue;
          changes.push({ id: pair(deck.id, card.id), syncId: card.syncId, review: card.review, history: card.syncHistory });
          if (detail.pairing) card.syncId = item.syncId;
          if (replace) card.review = structuredClone(item.review);
          if (conflict && !skip) {
            // Either resolution descends from both heads, so the trip back
            // does not ask the learner to resolve the same conflict again.
            const remote = item.history;
            const hash = replace ? remote.hash : local.hash;
            const parents = [...new Set([local.head, remote.head, ...local.parents, ...remote.parents])].slice(0, 16);
            card.syncHistory = { hash, head: digest([hash, parents]), parents };
          } else if (replace) {
            const h = item.history;
            card.syncHistory = { hash: h.hash, head: h.head, parents: [...h.parents] };
          }
        }
        if (additions.length) {
          additions.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
          // Merge in time order without reordering any existing attempts.
          const merged = [];
          let i = 0;
          for (const a of s.attempts) {
            while (i < additions.length && Date.parse(additions[i].timestamp) < Date.parse(a.timestamp)) merged.push(additions[i++]);
            merged.push(a);
          }
          s.attempts = merged.concat(additions.slice(i));
        }
        return { changes, results, ids: additions.map(a => a.id), guard: guard(s) };
      });
      if (result.replay) return { undoId: result.replay, updated: 0, added: 0, replay: true, results: [] };
      const undoId = result.changes.length || result.ids.length ? randomUUID() : null;
      if (undoId) {
        receipts.delete(store.root);
        receipts.set(store.root, { request, changes: result.changes, ids: result.ids, guard: result.guard, undoId });
        if (receipts.size > 4) receipts.delete(receipts.keys().next().value);
      }
      return { undoId, resolved: result.results.filter(r => r.resolved).length, paired: result.results.filter(r => r.pairing).length, updated: result.results.filter(r => r.applied).length, added: result.ids.length, results: result.results };
    },
    'sync.undo': ({ undoId }) => store.update(s => {
      const undo = receipts.get(store.root);
      if (!undoId || undoId !== undo?.undoId || guard(s) !== undo.guard) throw stale();
      const previous = new Map(undo.changes.map(c => [c.id, c]));
      for (const deck of s.decks) for (const card of deck.cards) {
        const old = previous.get(pair(deck.id, card.id));
        if (!old) continue;
        if (old.syncId) card.syncId = old.syncId;
        else delete card.syncId;
        card.review = old.review;
        if (old.history) card.syncHistory = old.history;
        else delete card.syncHistory;
      }
      const ids = new Set(undo.ids);
      if (ids.size) s.attempts = s.attempts.filter(a => !ids.has(a.id));
      return { undone: true };
    }),
  };
}
