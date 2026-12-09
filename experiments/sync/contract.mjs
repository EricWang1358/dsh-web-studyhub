import { isDeepStrictEqual } from 'node:util';

export const STRATEGIES = Object.freeze(['lww', 'fieldMerge', 'queue']);
const ID = /^[a-z0-9][a-z0-9._:-]{0,127}$/i;
const FIELDS = new Set(['prompt', 'answer', 'hint']);
const TYPES = new Set(['update', 'delete', 'resolve']);
const text = value => typeof value === 'string' && value.length <= 4096;
const id = value => typeof value === 'string' && ID.test(value);
const compareId = (left, right) => left === right ? 0 : left < right ? -1 : 1;

function snapshotOf(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot))
    throw new Error('An update requires a complete card snapshot.');
  return Object.fromEntries(Object.entries(snapshot).sort(([left], [right]) => compareId(left, right)).map(([key, value]) => {
    if (!FIELDS.has(key) || !text(value)) throw new Error('Invalid snapshot field.');
    return [key, value];
  }));
}

export function syncOperation(input) {
  const { replicaId, cardId, opId, clock, type, field, value, snapshot, resolves, previousOpId = null } = input ?? {};
  if (![replicaId, cardId, opId].every(id) || !Number.isSafeInteger(clock) || clock < 1 || !TYPES.has(type))
    throw new Error('Invalid sync operation identity.');
  const operation = { replicaId, cardId, opId, clock, type };
  if (type === 'delete') return operation;
  if (!FIELDS.has(field) || !text(value)) throw new Error('Invalid edited field or value.');
  if (type === 'resolve') {
    if (!Array.isArray(resolves) || resolves.length !== 2 || resolves[0] === resolves[1] || !resolves.every(id))
      throw new Error('A resolution requires two distinct operation IDs.');
    return { ...operation, field, value, resolves: [...resolves] };
  }
  if (previousOpId !== null && (!id(previousOpId) || previousOpId === opId)) throw new Error('Invalid previous operation ID.');
  const cardSnapshot = snapshotOf(snapshot);
  if (cardSnapshot[field] !== value) throw new Error('Snapshot does not contain its update.');
  return { ...operation, field, value, previousOpId, snapshot: cardSnapshot };
}

/** Refuse an entire delivery if an operation ID was reused with different content. */
export function unionOperations(...journals) {
  const unique = new Map();
  for (const journal of journals) {
    for (const raw of journal) {
      const operation = syncOperation(raw);
      const known = unique.get(operation.opId);
      if (known && !isDeepStrictEqual(known, operation)) throw new Error('Conflicting content for operation ' + operation.opId);
      if (!known) unique.set(operation.opId, operation);
    }
  }
  return [...unique.values()].sort((left, right) => left.clock - right.clock || compareId(left.opId, right.opId));
}

function conflictOf(card, operation, field, reason, previous, next) {
  return { cardId: card.id, field, reason, previous, next,
    previousOpId: card.fieldOps[field] ?? card.lastOpId ?? null, nextOpId: operation.opId };
}

function applyCardSnapshot(card, operation, conflicts) {
  const keys = new Set([...Object.keys(card.fields), ...Object.keys(operation.snapshot)]);
  for (const field of [...keys].sort()) {
    const previous = card.fields[field];
    const next = operation.snapshot[field];
    if (previous !== undefined && previous !== next) {
      conflicts.push(conflictOf(card, operation, field, next === undefined ? 'lww-snapshot-replaced' : 'lww-overwrite',
        previous, next ?? null));
    }
  }
  const previousFields = card.fields;
  card.fields = { ...operation.snapshot };
  card.fieldOps = Object.fromEntries(Object.keys(card.fields).map(field => [field,
    previousFields[field] === card.fields[field] && field !== operation.field ? card.fieldOps[field] : operation.opId]));
}

function applyResolution(card, operation, conflicts) {
  const [previousId, nextId] = operation.resolves;
  const pending = conflicts.find(record => record.reason === 'manual-queue' && record.cardId === card.id
    && record.field === operation.field && record.previousOpId === previousId && record.nextOpId === nextId);
  if (!pending || pending.resolvedBy || card.fieldOps[operation.field] !== previousId
      || ![pending.previous, pending.next].includes(operation.value)) {
    conflicts.push(conflictOf(card, operation, operation.field, 'resolution-stale',
      card.fields[operation.field] ?? null, operation.value));
    return;
  }
  pending.resolvedBy = operation.opId;
  card.fields[operation.field] = operation.value;
  card.fieldOps[operation.field] = operation.opId;
}

function foldSyncOperations(operations, strategy) {
  if (!STRATEGIES.includes(strategy)) throw new Error('Unknown sync strategy: ' + strategy);
  const ordered = unionOperations(operations);
  const cards = new Map(), conflicts = [];
  for (const operation of ordered) {
    const { cardId, field, type, value } = operation;
    const card = cards.get(cardId) ?? { id: cardId, fields: {}, fieldOps: {}, deleted: false };
    cards.set(cardId, card);
    if (type === 'delete') {
      if (card.deleted) continue;
      conflicts.push(conflictOf(card, operation, null, 'delete', { ...card.fields }, null));
      card.fields = {};
      card.fieldOps = {};
      card.deleted = true;
      card.lastOpId = operation.opId;
      continue;
    }
    if (card.deleted) {
      conflicts.push(conflictOf(card, operation, field, 'update-after-delete', null, value));
      continue;
    }
    if (type === 'resolve') {
      if (strategy === 'queue') applyResolution(card, operation, conflicts);
      continue;
    }
    if (strategy === 'lww') {
      applyCardSnapshot(card, operation, conflicts);
    } else {
      const previous = card.fields[field];
      if (previous !== undefined && previous !== value && operation.previousOpId !== card.fieldOps[field]) {
        const reason = strategy === 'queue' ? 'manual-queue' : 'field-merge-overwrite';
        conflicts.push(conflictOf(card, operation, field, reason, previous, value));
        if (strategy === 'queue') continue;
      }
      card.fields[field] = value;
      card.fieldOps[field] = operation.opId;
    }
    card.lastOpId = operation.opId;
  }
  const state = [...cards.values()].sort((left, right) => compareId(left.id, right.id))
    .map(({ id: cardId, fields, deleted }) => ({ id: cardId, fields, deleted }));
  return { cards, output: { strategy, state, conflicts } };
}

export function mergeSyncOperations(operations, strategy = 'lww') {
  return foldSyncOperations(operations, strategy).output;
}

export function createReplica(replicaId, strategy, journal = []) {
  if (!id(replicaId) || replicaId.length > 100 || !STRATEGIES.includes(strategy)) throw new Error('Invalid replica or strategy.');
  let operations = unionOperations(journal);
  let clock = operations.at(-1)?.clock ?? 0;
  let projected = foldSyncOperations(operations, strategy);
  function receive(incoming) {
    const next = unionOperations(operations, incoming);
    const state = foldSyncOperations(next, strategy);
    operations = next;
    clock = operations.at(-1)?.clock ?? 0;
    projected = state;
  }
  function apply(change) {
    const tick = clock + 1;
    const operation = syncOperation({ ...change, clock: tick, replicaId, opId: replicaId + ':' + tick });
    receive([operation]);
    return operation;
  }
  return {
    receive,
    journal: () => structuredClone(operations),
    project: () => structuredClone(projected.output),
    edit(cardId, field, value) {
      const current = projected.cards.get(cardId);
      if (current?.deleted) throw new Error('A tombstoned card cannot be edited.');
      return apply({ type: 'update', cardId, field, value, previousOpId: current?.fieldOps[field] ?? null,
        snapshot: { ...current?.fields, [field]: value } });
    },
    remove(cardId) { return apply({ type: 'delete', cardId }); },
    resolve(conflict, chosenOpId) {
      if (strategy !== 'queue') throw new Error('Only the review queue accepts resolutions.');
      const pending = projected.output.conflicts.find(record => record.reason === 'manual-queue' && !record.resolvedBy
        && record.cardId === conflict?.cardId && record.field === conflict?.field
        && record.previousOpId === conflict?.previousOpId && record.nextOpId === conflict?.nextOpId);
      if (!pending || projected.cards.get(pending.cardId)?.fieldOps[pending.field] !== pending.previousOpId
          || ![pending.previousOpId, pending.nextOpId].includes(chosenOpId))
        throw new Error('The selected resolution is not pending.');
      const { cardId, field, previousOpId, nextOpId, previous, next } = pending;
      return apply({ type: 'resolve', cardId, field, value: chosenOpId === previousOpId ? previous : next,
        resolves: [previousOpId, nextOpId] });
    },
  };
}
