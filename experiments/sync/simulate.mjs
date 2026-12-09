import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createReplica, STRATEGIES } from './contract.mjs';

const cardId = number => 'card-' + String(number).padStart(4, '0');

function seed() {
  return Array.from({ length: 1000 }, (_, index) => {
    const number = index + 1, card = cardId(number);
    return { opId: 'seed:' + number, clock: number, replicaId: 'seed', cardId: card,
      type: 'update', field: 'prompt', value: 'Base ' + number, snapshot: { prompt: 'Base ' + number } };
  });
}

function offlineJournal(replica, name) {
  const first = name === 'a' ? 1 : 61;
  return Array.from({ length: 100 }, (_, index) => {
    const number = first + index, card = cardId(number);
    if (number >= 91 && number <= 100 && name === 'a') return replica.remove(card);
    const field = number >= 81 && number <= 90 ? name === 'a' ? 'hint' : 'answer' : 'prompt';
    return replica.edit(card, field, name.toUpperCase() + ' ' + field + ' ' + number);
  });
}

function runWorker(name, strategy) {
  const replica = createReplica(name, strategy, seed());
  const edits = offlineJournal(replica, name);
  process.send(edits);
  process.on('message', delivery => {
    replica.receive(delivery);
    process.send({ ...replica.project(), operations: replica.journal().length }, error => {
      if (error) process.exitCode = 1;
      process.disconnect();
    });
  });
}

export async function simulate(strategy) {
  const workers = ['a', 'b'].map(name => fork(fileURLToPath(import.meta.url), ['--replica', name, strategy],
    { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] }));
  const exits = workers.map(worker => once(worker, 'exit'));
  const message = (worker, exit) => Promise.race([
    once(worker, 'message'),
    exit.then(([code]) => { throw new Error('Replica exited before delivering its report: ' + code); }),
  ]).then(([value]) => value);
  try {
    const edited = await Promise.all(workers.map((worker, index) => message(worker, exits[index])));
    const projections = workers.map((worker, index) => {
      const received = message(worker, exits[index]);
      const incoming = edited[1 - index];
      const reversed = [...incoming].reverse();
      worker.send(index === 0 ? [...reversed, ...incoming] : [...incoming, ...reversed]);
      return received;
    });
    const [a, b] = await Promise.all(projections);
    const released = await Promise.all(exits);
    assert.ok(released.every(([code]) => code === 0));
    assert.deepEqual(a, b, 'replicas converge after each sees independently ordered duplicate delivery');
    return a;
  } finally {
    for (const worker of workers) {
      if (worker.exitCode === null && worker.signalCode === null) worker.kill();
    }
    await Promise.allSettled(exits);
  }
}

const direct = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (direct) {
  const [, , mode, name, workerStrategy] = process.argv;
  if (mode === '--replica' && process.send) runWorker(name, workerStrategy);
  else {
    assert.ok(mode === undefined || mode === '--snapshots');
    const reports = {};
    for (const strategy of STRATEGIES) {
      const report = await simulate(strategy);
      reports[strategy] = mode === '--snapshots' ? report : {
        operations: report.operations,
        cards: report.state.length,
        active: report.state.filter(card => !card.deleted).length,
        tombstones: report.state.filter(card => card.deleted).length,
        conflicts: Object.fromEntries([...new Set(report.conflicts.map(conflict => conflict.reason))]
          .map(reason => [reason, report.conflicts.filter(conflict => conflict.reason === reason).length])),
        samples: [61, 81, 91].map(number => report.state.find(card => card.id === cardId(number))),
      };
    }
    console.log(JSON.stringify(reports, null, 2));
  }
}
