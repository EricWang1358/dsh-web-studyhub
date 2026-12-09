import { readFile } from 'node:fs/promises';
import { citationMetrics } from './judge.mjs';

const { sources } = JSON.parse(await readFile(new URL('../golden/sources.json', import.meta.url), 'utf8'));
const { targets } = JSON.parse(await readFile(new URL('../golden/targets.json', import.meta.url), 'utf8'));

const sampleSources = [
  ['computer-binary-search', [1, 2, 3, 4, 5, 6, 7, 10]],
  ['humanities-industrial-revolution', [1, 2, 3, 4, 5, 6, 7, 10]],
  ['math-limit', [1, 2, 3, 4, 5, 6, 7]],
  ['physics-ohms-law', [1, 2, 3, 4, 5, 6, 10]],
];
const byId = new Map(targets.map(target => [target.id, target]));
const sample = sampleSources.flatMap(([sourceId, ordinals]) => ordinals.map(ordinal => {
  const targetId = sourceId + '-' + String(ordinal).padStart(3, '0');
  const target = byId.get(targetId);
  if (!target) throw new Error('Missing fixed baseline target ' + targetId);
  return target;
}));

const predictions = sample.map(target => target.eligible
  ? { ...target, targetId: target.id, schemaOriginalValid: true, schemaRepairedValid: true }
  : { targetId: target.id, refused: true });
const wrongPage = predictions.map(prediction => prediction.targetId === 'math-limit-005'
  ? { ...prediction, page: 2, pageEnd: 2 }
  : prediction);

const evaluate = rows => citationMetrics({ sources, targets: sample, predictions: rows });
console.log(JSON.stringify({
  kind: 'synthetic',
  sampleIds: sample.map(target => target.id),
  metrics: evaluate(predictions),
  wrongPageControl: evaluate(wrongPage),
}, null, 2));
