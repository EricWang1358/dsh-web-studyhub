import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { prepareStudyMath, splitStudyMath, STUDY_IMAGE_PATTERN } from '../ui/study-media.js';

const compiled = await build({
  stdin: {
    contents: `export { default as Markdown } from './ui/Markdown.jsx';`,
    resolveDir: process.cwd(),
    loader: 'jsx',
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
  external: ['react', 'react-dom'],
  loader: { '.css': 'text' },
  logLevel: 'silent',
});
const mod = { exports: {} };
new Function('require', 'module', 'exports', compiled.outputFiles[0].text)(createRequire(import.meta.url), mod, mod.exports);
const { Markdown } = mod.exports;
const render = (text, props = {}) => renderToStaticMarkup(React.createElement(Markdown, { text, ...props }));

function countExecs(fn) {
  const originalExec = RegExp.prototype.exec;
  const stats = { total: 0, largeString: 0, unanchoredLarge: 0, bySourceLarge: new Map() };
  RegExp.prototype.exec = function instrumentedExec(str) {
    stats.total += 1;
    const text = String(str);
    if (text.length >= 1000) {
      stats.largeString += 1;
      stats.bySourceLarge.set(this.source, (stats.bySourceLarge.get(this.source) || 0) + 1);
      if (!this.sticky && !this.global) stats.unanchoredLarge += 1;
    }
    return originalExec.call(this, str);
  };
  try {
    return { result: fn(), stats };
  } finally {
    RegExp.prototype.exec = originalExec;
  }
}

test('Markdown inline boundary parity covers em lookbehind, url word boundaries, nested markup, terms, colors, images, fences and math', () => {
  assert.match(render('**bar***baz*'), /<strong>bar<\/strong><em>baz<\/em>/);
  assert.match(render('__bold__*em*'), /<strong>bold<\/strong><em>em<\/em>/);
  assert.doesNotMatch(render('a*b* foo*bar*baz _x_*y*'), /<em>/);
  assert.match(render('__bold__https://example.com'), /<strong>bold<\/strong><a href="https:\/\/example\.com"[^>]*>https:\/\/example\.com<\/a>/);
  assert.match(render('`code`https://example.com'), /<code>code<\/code><a href="https:\/\/example\.com"[^>]*>https:\/\/example\.com<\/a>/);
  assert.doesNotMatch(render('wordhttps://example.com'), /<a\b/);
  assert.match(render('中文https://example.com'), /中文<a href="https:\/\/example\.com"[^>]*>https:\/\/example\.com<\/a>/);
  assert.match(render('**a *b* `c`**'), /<strong>a <em>b<\/em> <code>c<\/code><\/strong>/);

  const withTerm = render('Study [[entropy]] here', { onTerm: () => {} });
  assert.match(withTerm, /class="[^"]*md-term[^"]*"[^>]*>entropy<\/button>/);
  assert.match(render('Study [[entropy]] here'), /\[\[entropy\]\]/);

  assert.match(
    render('<span style="color:#ff0000">x</span>'),
    /<span class="md-color" style="color:#ff0000">x<\/span>/,
  );

  const imgAndMath = render('![note] ![img](https://example.com/a.png) $x^2$');
  assert.match(imgAndMath, /!\[note\] /);
  assert.match(imgAndMath, /<img[^>]*src="https:\/\/example\.com\/a\.png"[^>]*alt="img"/);
  assert.equal((imgAndMath.match(/class="md-math(?:"| )/g) || []).length, 1);

  const nbspFence = render('p\n\u00A0```\n$x$\n```\n$y$');
  assert.match(nbspFence, /<code[^>]*>\$x\$<\/code>/);
  assert.equal((nbspFence.match(/class="md-math(?:"| )/g) || []).length, 1);
});

test('Markdown inline scanning stays linear on large rich paragraphs and scans absent rules once', () => {
  const parts = [];
  for (let i = 0; i < 400; i++) parts.push(`**bold${i}** \`code${i}\` $x_${i}^2$ plain${i}`);
  const paragraph = parts.join(' ');

  const { result: html, stats } = countExecs(() => render(paragraph));
  assert.equal((html.match(/<strong>bold\d+<\/strong>/g) || []).length, 400);
  assert.equal((html.match(/<code>code\d+<\/code>/g) || []).length, 400);
  assert.equal((html.match(/class="md-math(?:"| )/g) || []).length, 400);

  // Non-global, non-sticky execs on the full paragraph are O(1) block-level line checks (< 50 vs > 11,000 before fix).
  assert.ok(stats.unanchoredLarge < 50, `expected < 50 non-global/non-sticky execs on large strings, got ${stats.unanchoredLarge}`);
  // Present inline rules scan once per occurrence (~401 vs ~1,120 before fix).
  for (const presentSource of [
    /`([^`\n]+)`/.source,
    /\*\*(?=\S)([\s\S]*?\S)\*\*/.source,
    /\uE000(\d+)\uE001/.source,
  ]) {
    const count = stats.bySourceLarge.get(presentSource) || 0;
    assert.ok(count >= 400 && count <= 405, `expected present rule ${presentSource} to scan ~401 times, got ${count}`);
  }
  // Rules absent from the paragraph (image, __strong__, del, link) must each scan the paragraph at most once (vs ~1,120 before fix).
  for (const absentSource of [
    STUDY_IMAGE_PATTERN.source,
    /__(?=\S)([\s\S]*?\S)__/.source,
    /~~(?=\S)([\s\S]*?\S)~~/.source,
    /\[([^\]\n]+)\]\(([^)\s]+)\)/.source,
  ]) {
    const count = stats.bySourceLarge.get(absentSource) || 0;
    assert.ok(count <= 1, `expected absent rule ${absentSource} to scan <= 1 time, got ${count}`);
  }
});

test('prepareStudyMath and splitStudyMath stay linear on non-image ![note] tokens, indented lines and formulas', () => {
  const lines = [];
  for (let i = 0; i < 1200; i++) {
    lines.push(`  indented line ${i} with ![note_${i}] and formula $x_${i}^2$`);
  }
  const doc = lines.join('\n');

  const { result: prepared, stats: prepStats } = countExecs(() => prepareStudyMath(doc));
  assert.equal(prepared.formulas.length, 1200);
  assert.ok(prepared.value.includes('![note_0]') && prepared.value.includes('![note_1199]'));
  assert.equal(prepStats.unanchoredLarge, 0, `expected 0 unanchored large-string execs in prepareStudyMath, got ${prepStats.unanchoredLarge}`);

  const { result: pieces, stats: splitStats } = countExecs(() => splitStudyMath(doc));
  assert.equal(pieces.map((p) => (typeof p === 'string' ? p : p.raw)).join(''), doc);
  assert.equal(splitStats.unanchoredLarge, 0, `expected 0 unanchored large-string execs in splitStudyMath, got ${splitStats.unanchoredLarge}`);
});

test('citation last-grapheme boundary preserves ZWJ emoji, regional flags, combining accents, CJK, adjacent marks and long prefixes', () => {
  const cited = (text) => render(text, { onCite: () => {} });
  assert.match(cited('👨‍👩‍👧‍👦[^1]。'), /<span class="md-cite-keep">👨‍👩‍👧‍👦<sup class="md-cite">[\s\S]*?<\/sup>。<\/span>/);
  assert.match(cited('旗🇨🇳[^1]，后'), /旗<span class="md-cite-keep">🇨🇳<sup class="md-cite">[\s\S]*?<\/sup>，<\/span>后/);
  assert.match(cited('cafe\u0301[^1]!'), /caf<span class="md-cite-keep">e\u0301<sup class="md-cite">[\s\S]*?<\/sup>!<\/span>/);
  assert.match(cited('熵[^1][^2]'), /<span class="md-cite-keep">熵<sup class="md-cite">[\s\S]*?<\/sup><\/span><span class="md-cite-keep">\u2060<sup class="md-cite">/);

  const longPrefix = `${'熵只增不减'.repeat(4000)}👨‍👩‍👧‍👦`;
  const html = cited(`${longPrefix}[^1]。`);
  assert.match(html, /减<span class="md-cite-keep">👨‍👩‍👧‍👦<sup class="md-cite">[\s\S]*?<\/sup>。<\/span>/);
});
