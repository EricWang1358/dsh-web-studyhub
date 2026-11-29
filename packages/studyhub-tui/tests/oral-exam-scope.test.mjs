import assert from 'node:assert/strict';
import test from 'node:test';
import { tsImport } from 'tsx/esm/api';

const { buildScopeChoices } = await tsImport('../src/views/exam/utils.ts', import.meta.url);

test('oral exam scopes use the host’s eligible counts and accept older snapshot rows', () => {
  const snapshot = { decks: [
    { id: 'mixed', count: 6, oralCount: 2 },
    { id: 'tasks', count: 3, oralCount: 0 },
    { id: 'case', count: 4, format: 'case-study' },
    { id: 'parked', count: 1, oralCount: 1, inactive: true },
    { id: 'legacy', count: 7, available: 1 },
  ] };
  const choices = buildScopeChoices(snapshot, 'oral', 'en');
  assert.deepEqual(choices.map(({ id, hint }) => [id, hint]), [['all', '3 Q'], ['deck:mixed', '2 Q'], ['deck:legacy', '1 Q']]);
  assert.deepEqual(buildScopeChoices({ decks: snapshot.decks.slice(1, 4) }, 'oral', 'en'), []);
});
