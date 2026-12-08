import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseTree, walkTree } from '../scripts/qa/css-tools.mjs';

/* In a narrow reader (a phone-width window) the toolbar's end group held "Practise these pages", search, 译, Aa, the panel toggle and the generate button on ONE
   nowrap line, right-aligned: wider than the reader, it overflowed to the LEFT, so the first button sat at x < 0 and could not be reached. The group must wrap.
   And every wrapping toolbar container (.reader-toolbar__actions, .reader-toolbar__group, narrow .reader-toolbar__group--end) must allow shrinking (not `flex: none`)
   and cap `max-width: 100%`, otherwise `flex-wrap: wrap` never activates on 320px-375px viewports and buttons like "Mind map" overflow off-screen (#2485). */

const readerCss = readFileSync(new URL('../ui/document-preview/reader/reader.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const slimCss = readFileSync(new URL('../ui/document-preview/reader/reader-slim.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const findRule = (css, selectorRe, containerPrelude = null) => {
  let match = null;
  walkTree(parseTree(css), (node, ancestors) => {
    if (node.kind !== 'rule' || !selectorRe.test(node.prelude)) return;
    const containers = ancestors.filter((a) => a.kind === 'at' && /^@container\b/.test(a.prelude));
    if (containerPrelude === null) {
      if (containers.length === 0) match = node;
    } else if (containers.some((a) => a.prelude === containerPrelude)) {
      match = node;
    }
  });
  return match;
};

const declOf = (rule, prop) => rule?.decls.find((d) => d.prop === prop)?.value ?? '';

const end640 = findRule(readerCss, /(^|,\s*)\.reader-toolbar__group--end$/, '@container reader (max-width: 640px)');
const end899 = findRule(readerCss, /(^|,\s*)\.reader-toolbar__group--end$/, '@container reader (max-width: 899.98px)');
const groupBase = findRule(readerCss, /(^|,\s*)\.reader-toolbar__group$/);
const actionsBase = findRule(slimCss, /(^|,\s*)\.reader-toolbar__actions$/);

const assertShrinkableWrap = (rule, label) => {
  assert.ok(rule, `${label}: CSS rule exists`);
  assert.match(declOf(rule, 'flex-wrap'), /^wrap$/, `${label}: wraps onto multiple lines when needed`);
  const flex = declOf(rule, 'flex');
  assert.notEqual(flex, 'none', `${label}: must not use flex: none (blocks shrinking and disables flex-wrap)`);
  assert.match(flex, /^\d+(?:\.\d+)?\s+[1-9]\d*(?:\.\d+)?(?:\s+\S+)?$/, `${label}: flex shorthand enables shrinking (got "${flex}")`);
  assert.equal(declOf(rule, 'max-width'), '100%', `${label}: caps max-width at 100% of the toolbar`);
};

test('in a narrow reader the toolbar end group wraps instead of overflowing to the left', () => {
  assert.ok(end640, 'the narrow container block has a rule for the end group');
  assert.match(declOf(end640, 'flex-wrap'), /^wrap$/);
  assert.match(declOf(end640, 'justify-content'), /^flex-start$/, 'a wrapped row starts at the left edge, so nothing can end up at a negative x');
});

test('toolbar action and button groups allow shrinking and cap max-width so flex-wrap activates on narrow viewports (#2485)', () => {
  assertShrinkableWrap(actionsBase, 'reader-slim.css .reader-toolbar__actions');
  assert.equal(declOf(actionsBase, 'min-width'), '0', 'reader-slim.css .reader-toolbar__actions: allows shrinking below min-content');
  assertShrinkableWrap(groupBase, 'reader.css .reader-toolbar__group');
  assert.equal(declOf(groupBase, 'min-width'), '0', 'reader.css .reader-toolbar__group: allows shrinking below min-content');
  assertShrinkableWrap(end899, 'reader.css @container(<=899.98px) .reader-toolbar__group--end');
  assertShrinkableWrap(end640, 'reader.css @container(<=640px) .reader-toolbar__group--end');
});
