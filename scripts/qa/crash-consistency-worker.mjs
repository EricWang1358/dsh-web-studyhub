import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { Store } from '../../lib/store.js';

const [root, stage, mode] = process.argv.slice(2);

function applyTransaction(state) {
  for (const deck of state.decks.slice(0, 2)) deck.title += ' (crash fixture update)';
  state.notes.push({
    id: 'crash-consistency-note-' + state.revision,
    title: 'Crash consistency candidate',
    body: 'Deterministic transaction fixture',
  });
}

function snapshot(state) {
  // Match persisted state without depending on JSON key order or host defaults.
  const fields = Object.fromEntries(Object.entries(state)
    .filter(([field]) => field !== 'settings')
    .sort(([left], [right]) => left.localeCompare(right)));
  return {
    revision: state.revision,
    cards: state.decks.reduce((count, deck) => count + deck.cards.length, 0),
    notes: state.notes.length,
    digest: createHash('sha256').update(JSON.stringify(fields)).digest('hex'),
  };
}

async function inspectLibrary() {
  const state = await new Store(root).read();
  if (state.storageIssues?.length) throw new Error('Unreadable committed shards: ' + JSON.stringify(state.storageIssues));
  const before = snapshot(state);
  if (stage === 'read') return before;
  const next = structuredClone(state);
  applyTransaction(next);
  next.revision++;
  return { before, after: snapshot(next) };
}

async function writeTransaction() {
  const parked = new Promise(() => {});
  const pendingShard = Promise.withResolvers();
  const allowRemainingRenames = Promise.withResolvers();
  let firstShard;
  let reached = false;
  async function report(info) {
    reached = true;
    process.send({ type: 'stage', stage, info });
    if (mode === 'io-failure') {
      await writeFile(info.tempPath, '{"id":"half-written', 'utf8');
      throw Object.assign(new Error('Injected I/O failure before shard rename'), { code: 'EIO' });
    }
    if (mode === 'crash' || mode === 'timeout') await parked;
  }
  async function betweenReplaces(point, info) {
    if (point === 'during-shard-write') {
      if (firstShard === undefined) {
        firstShard = info.name;
      } else {
        pendingShard.resolve(info);
        await allowRemainingRenames.promise;
      }
    }
    if (point === 'after-shard-replace' && info.name === firstShard) {
      await report({ replaced: info, pending: await pendingShard.promise });
      allowRemainingRenames.resolve();
    }
  }
  const store = new Store(root, { onCommitStage: stage === 'between-shard-replaces'
    ? betweenReplaces
    : (point, info) => {
      if (point !== stage) return;
      // Leave every shard at this stage until killed so none can race the controller.
      if (!reached) return report(info);
      if (mode === 'crash' || mode === 'timeout') return parked;
    },
  });
  await store.update(applyTransaction);
}

if (stage === 'read' || stage === 'expected') {
  console.log(JSON.stringify(await inspectLibrary()));
} else {
  const onLostParent = () => process.exit(1);
  process.once('disconnect', onLostParent);
  try {
    await writeTransaction();
  } catch (error) {
    if (error?.code !== 'EIO' || mode !== 'io-failure') throw error;
    process.send({ type: 'failure', failureCode: error.code });
    process.exitCode = 1;
  } finally {
    process.off('disconnect', onLostParent);
    process.disconnect();
  }
}
