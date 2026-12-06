import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseTree, walkTree } from '../scripts/qa/css-tools.mjs';
import { loadUi } from './helpers/ui-module.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFile(join(root, rel), 'utf8');

function findRules(cssText, predicate) {
  const matches = [];
  walkTree(parseTree(cssText), (node, ancestors) => {
    if (node.kind !== 'rule') return;
    const selector = node.prelude.replace(/\s+/g, ' ').trim();
    const containers = ancestors.map((a) => (a.prelude || '').replace(/\s+/g, ' ').trim()).filter((p) => p.startsWith('@container'));
    const decls = new Map(node.decls.map((d) => [d.prop, d.value]));
    if (predicate({ selector, containers, decls })) matches.push({ selector, containers, decls });
  });
  return matches;
}

test('#1975 shell.css clips .environment-status, hides model on narrow main (768px tablet), protects trailing icons, and bounds narrow crumbs', async () => {
  const css = await read('ui/shell.css');

  const crumbsRules = findRules(css, ({ selector, containers }) => selector === '.crumbs' && containers.length === 0);
  assert.ok(crumbsRules.length > 0, '.crumbs base rule exists');
  assert.equal(crumbsRules[0].decls.get('flex-shrink'), '0', 'desktop .crumbs keeps flex-shrink: 0 so long folder names ellipsis first');
  assert.equal(crumbsRules[0].decls.get('overflow'), 'hidden', '.crumbs clips long page titles cleanly');

  const narrowCrumbs = findRules(css, ({ selector, containers, decls }) =>
    selector === '.crumbs'
    && containers.some((c) => c.startsWith('@container study') && /max-width:\s*520px/.test(c))
    && decls.get('max-width') === '38%',
  );
  assert.ok(narrowCrumbs.length > 0, 'narrow .crumbs caps width at 38% so .environment-status fits whole on 420px study view');

  const envRules = findRules(css, ({ selector }) => selector === '.environment-status');
  assert.ok(envRules.some(({ decls }) => decls.get('overflow') === 'hidden'), '.environment-status clips internal content so dot/arrow never escape its border');

  const mainModelHide = findRules(css, ({ selector, containers, decls }) =>
    selector.includes('.environment-status__model')
    && containers.some((c) => c.startsWith('@container main') && /max-width:\s*600px/.test(c))
    && decls.get('display') === 'none',
  );
  assert.ok(mainModelHide.length > 0, '@container main (max-width: 600px) hides .environment-status__model at 768px tablet while preserving 860px desktop');

  const topRightBase = findRules(css, ({ selector, containers }) => selector === '.top-right' && containers.length === 0);
  assert.ok(topRightBase.length > 0, '.top-right base rule exists');
  assert.notEqual(topRightBase[0].decls.get('flex-shrink'), '0', '.top-right stays shrinkable so desktop folder names do not crush page titles');

  const rightProtect = findRules(css, ({ selector, decls }) =>
    selector === '.top-right > :not(.environment-status-anchor)' && decls.get('flex-shrink') === '0',
  );
  assert.ok(rightProtect.length > 0, '.top-right protects trailing icons from shrinking');
});

test('#1975 inbox.css keeps .mailbox__count inside the 51px topbar with breathing room', async () => {
  const css = await read('ui/inbox.css');
  const countRules = findRules(css, ({ selector }) => selector === '.mailbox__count');
  assert.ok(countRules.length > 0, '.mailbox__count rule exists');
  const topVal = parseFloat(countRules[0].decls.get('top') || '-99');
  assert.ok(topVal >= -3, `.mailbox__count top (${countRules[0].decls.get('top')}) must be >= -3px so badge never touches viewport top`);
});

test('#1975 DocumentViewer renders outline TOC IconButton at size sm (sh-btn--sm) matching sibling toolbar controls', async () => {
  const m = await loadUi(`export { default as DocumentViewer } from './ui/document-preview/DocumentViewer.jsx';`);
  const html = renderToStaticMarkup(React.createElement(m.DocumentViewer, {
    source: { id: 's1', title: 'Lecture 1.md', text: '# Chapter 1\n\nContent.\n\n## Section 1.1\n\nMore content.' },
    call: async () => null,
    data: { sources: [], decks: [], drafts: [], jobs: [], focus: { courses: [] } },
  }));
  const tocMatch = html.match(/<button[^>]*class="[^"]*reader-toolbar__icon-btn[^"]*"[^>]*>/);
  assert.ok(tocMatch, 'DocumentViewer renders .reader-toolbar__icon-btn');
  assert.match(tocMatch[0], /\bsh-btn--sm\b/, `TOC IconButton must render with sh-btn--sm: ${tocMatch[0]}`);
});

test('#1975 question.css lays out narrow .question-meta in a bounded 2-column grid without crushing the left column', async () => {
  const css = await read('ui/review/question.css');
  const narrowMeta = findRules(css, ({ selector, containers, decls }) =>
    selector === '.question-meta'
    && containers.some((c) => c.startsWith('@container study') && /max-width:\s*720px/.test(c))
    && decls.get('display') === 'grid',
  );
  assert.ok(narrowMeta.length > 0, '@container study (max-width:720px) uses grid for .question-meta');
  assert.equal(narrowMeta[0].decls.get('grid-template-columns'), 'minmax(0, 1fr) minmax(0, 46%)');
});

test('#1975 wrongbook.css removes outer border on narrow .wb-retrain to eliminate triple-nested borders', async () => {
  const css = await read('ui/wrongbook.css');
  const narrowRetrain = findRules(css, ({ selector, containers, decls }) =>
    selector === '.wb-retrain'
    && containers.some((c) => c.startsWith('@container study') && /max-width:\s*640px/.test(c))
    && decls.get('border') === '0',
  );
  assert.ok(narrowRetrain.length > 0, '@container study (max-width: 640px) strips outer card border from .wb-retrain');
  assert.equal(narrowRetrain[0].decls.get('background'), 'var(--bg-sunken)');
});

test('#1975 source-picker.css aligns open .sources-facets controls in a 2-column grid without overriding [hidden]', async () => {
  const css = await read('ui/source-picker.css');
  const gridRules = findRules(css, ({ selector, containers, decls }) =>
    selector === '.sources-facets .material-category-bar__controls:not([hidden])'
    && containers.some((c) => c.startsWith('@container study') && /max-width:\s*520px/.test(c))
    && decls.get('display') === 'grid',
  );
  assert.ok(gridRules.length > 0, '@container study (max-width: 520px) aligns visible .sources-facets controls with CSS grid while respecting [hidden]');
  assert.equal(gridRules[0].decls.get('grid-template-columns'), 'max-content minmax(0, 1fr)');
});
