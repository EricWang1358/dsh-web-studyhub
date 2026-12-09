import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadUi } from './helpers/ui-module.mjs';
import { inApp } from './helpers/fake-app.mjs';

const m = await loadUi(`
  export { default as Manage } from './ui/Manage.jsx';
  export { AppContext } from './ui/app/app-context.js';
  export { StudyServicesContext } from './ui/study-context.jsx';
`);

test('a 10,000-question Manage page draws only its first chunk and an end marker', () => {
  const managedDeck = {
    id: 'scale',
    title: 'Scale deck',
    course: 'Scale',
    cards: Array.from({ length: 10_000 }, (_, index) => ({
      id: `card-${index}`,
      kind: 'flashcard',
      topic: `Topic ${index}`,
      prompt: `Question ${index}?`,
      answer: `Answer ${index}`,
    })),
  };
  const html = renderToStaticMarkup(inApp(m, React.createElement(m.Manage, {
    openDraft: () => {},
    setPage: () => {},
    managedDeck,
    decks: [managedDeck],
    sources: [],
    setManagedDeck: () => {},
    folderDraft: 'Scale',
    setFolderDraft: () => {},
    onRemoveDeck: () => {},
  }), { data: {} }));

  const drawnCards = (html.match(/class="[^"]*\bmanage-card\b/g) || []).length;
  assert.equal(drawnCards, 120);
  assert.match(html, /data-chunk-end/);
  assert.doesNotMatch(html, /Question 120\?/, 'the next card is not drawn until the list grows');
});
