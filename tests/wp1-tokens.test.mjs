import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

// P52: text tokens must be readable (WCAG AA, 4.5:1) on every surface they sit
// on, in both themes and on card stock. Decoration that used --text-faint gets
// its own --decor-faint so raising text contrast does not brighten dots/rules.
const css = ((await readFile('ui/tokens.css', 'utf8')) + '\n' + (await readFile('ui/paper.css', 'utf8'))).replace(/\r\n/g, '\n').replace(/^[ \t]+/gm, ''); // wrapped in @layer and the scope: read blocks by their selector line
function block(selectorStart) {
  const start = css.indexOf(selectorStart);
  assert.ok(start >= 0, `token block ${selectorStart}`);
  const open = css.indexOf('{', start), close = css.indexOf('\n}', open);
  const body = css.slice(open + 1, close).replace(/\/\*[\s\S]*?\*\//g, '');
  return Object.fromEntries([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]));
}
const dark = block('.study-app,\n.study-seat {');
const light = block('.study-app[data-theme="light"],');
const card = block(':is(.sh-paper');
const resolve = (value, scope) => {
  const ref = value.match(/^var\((--[\w-]+)\)$/);
  return ref ? resolve(scope[ref[1]], scope) : value;
};
const channel = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
function luminance(hex) {
  const match = hex.match(/^#([0-9a-f]{6})$/i);
  assert.ok(match, `opaque hex colour expected, got ${hex}`);
  const [r, g, b] = [0, 2, 4].map(i => parseInt(match[1].slice(i, i + 2), 16));
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const TEXT = ['--text', '--text-dim', '--text-muted', '--text-faint', '--accent-text', '--ok', '--warn', '--bad', '--info'];
const SURFACES = ['--bg-canvas', '--bg-sunken', '--bg-surface', '--bg-raised', '--bg-selected'];

for (const [name, scope] of [['dark', dark], ['light', { ...dark, ...light }]]) {
  test(`${name} text tokens reach 4.5:1 on every surface`, () => {
    const failures = [];
    for (const fg of TEXT) for (const bg of SURFACES) {
      const ratio = contrast(resolve(scope[fg], scope), resolve(scope[bg], scope));
      if (ratio < 4.5) failures.push(`${fg} on ${bg}: ${ratio.toFixed(2)}`);
    }
    assert.deepEqual(failures, []);
  });
}

test('text on card stock reaches 4.5:1 on paper in both themes', () => {
  const failures = [];
  for (const [name, theme] of [['dark', dark], ['light', { ...dark, ...light }]]) {
    const scope = { ...theme, ...card };
    for (const fg of ['--text', '--text-dim', '--text-muted', '--text-faint']) {
      const ratio = contrast(resolve(scope[fg], scope), resolve(scope['--bg-raised'], scope));
      if (ratio < 4.5) failures.push(`${name} ${fg} on paper: ${ratio.toFixed(2)}`);
    }
  }
  assert.deepEqual(failures, []);
});

test('decoration has its own faint token and the old faint values are kept for it', () => {
  for (const scope of [dark, light, card]) assert.ok(scope['--decor-faint'], '--decor-faint is defined');
  assert.ok(contrast(resolve(dark['--decor-faint'], dark), dark['--bg-canvas']) < contrast(dark['--text-faint'], dark['--bg-canvas']), 'decoration stays quieter than text');
  assert.ok(contrast(light['--decor-faint'], light['--bg-canvas']) < contrast(light['--text-faint'], light['--bg-canvas']));
});

test('type scale and spacing tokens exist and nothing is smaller than 12px', () => {
  const sizes = Object.entries(dark).filter(([name]) => name.startsWith('--fs-'));
  assert.ok(sizes.length >= 6, 'a type scale of at least six steps');
  for (const [name, value] of sizes) assert.ok(parseFloat(value) >= 12, `${name}: ${value}`);
  const spaces = Object.entries(dark).filter(([name]) => name.startsWith('--space-'));
  assert.ok(spaces.length >= 8, 'a spacing scale of at least eight steps');
  const values = spaces.map(([, value]) => parseFloat(value));
  assert.deepEqual([...values].sort((a, b) => a - b), values, 'spacing grows monotonically');
});

test('decorative paints use --decor-faint and text never uses it', async () => {
  const offenders = [];
  const files = (await readdir('ui', { recursive: true })).filter(name => /\.(css|jsx)$/.test(name));
  for (const name of files) {
    const source = await readFile(`ui/${name}`, 'utf8');
    for (const [line, text] of source.split(/\r?\n/).entries()) {
      // `fill` is left out: SVG labels (.gn-ghost-label, .dash-trend-label) are text.
      if (/(background|border[\w-]*|stroke|box-shadow)\s*:[^;]*var\(--text-faint\)/.test(text)) offenders.push(`${name}:${line + 1} decorative --text-faint`);
      if (/(^|[^-])color\s*:\s*var\(--decor-faint\)/.test(text)) offenders.push(`${name}:${line + 1} text uses --decor-faint`);
      if (/"text-faint"/.test(text)) offenders.push(`${name}:${line + 1} inline decorative --text-faint`);
    }
  }
  assert.deepEqual(offenders, []);
});

// #66: the extra themes and the high-contrast setting (ui/appearance-themes.css) must reach the same bar. Each scope is built the way the cascade
// does it: the dark base, then the light theme where the palette sits on it, then the palette, then high contrast, then card stock on top.
const themesCss = (await readFile('ui/appearance-themes.css', 'utf8')).replace(/\r\n/g, '\n').replace(/^[ \t]+/gm, '');
function themeBlock(selectorStart) {
  const start = themesCss.indexOf(selectorStart);
  assert.ok(start >= 0, `theme block ${selectorStart}`);
  const open = themesCss.indexOf('{', start), close = themesCss.indexOf('\n}', open);
  const body = themesCss.slice(open + 1, close).replace(/\/\*[\s\S]*?\*\//g, '');
  return Object.fromEntries([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]));
}
const oled = themeBlock(".study-app[data-palette='oled'],");
const paper = themeBlock(".study-app[data-palette='paper'],");
const highDark = themeBlock(".study-app[data-contrast='high'],");
const highLight = themeBlock(".study-app[data-contrast='high'][data-theme='light'],");
const highCard = themeBlock(".study-app[data-contrast='high'] :is(");
const lightScope = { ...dark, ...light };
const scopes = [
  ['oled', { ...dark, ...oled }], ['paper', { ...lightScope, ...paper }],
  ['dark + high contrast', { ...dark, ...highDark }], ['light + high contrast', { ...lightScope, ...highLight }],
  ['oled + high contrast', { ...dark, ...oled, ...highDark }], ['paper + high contrast', { ...lightScope, ...paper, ...highLight }],
];

for (const [name, scope] of scopes) {
  test(`${name}: text tokens reach 4.5:1 on every surface`, () => {
    const failures = [];
    for (const fg of TEXT) for (const bg of SURFACES) {
      const ratio = contrast(resolve(scope[fg], scope), resolve(scope[bg], scope));
      if (ratio < 4.5) failures.push(`${fg} on ${bg}: ${ratio.toFixed(2)}`);
    }
    assert.deepEqual(failures, []);
  });
}

test('text on card stock reaches 4.5:1 on paper in the extra themes and under high contrast', () => {
  const failures = [];
  for (const [name, theme] of scopes) {
    const scope = { ...theme, ...card, ...(name.includes('high') ? highCard : {}) };
    for (const fg of ['--text', '--text-dim', '--text-muted', '--text-faint']) {
      const ratio = contrast(resolve(scope[fg], scope), resolve(scope['--bg-raised'], scope));
      if (ratio < 4.5) failures.push(`${name} ${fg} on paper: ${ratio.toFixed(2)}`);
    }
  }
  assert.deepEqual(failures, []);
});

test('high contrast: lines are visible (3:1) on the surfaces, faint text and decoration are clearly stronger than standard', () => {
  const failures = [];
  for (const [name, scope] of scopes.filter(([name]) => name.includes('high'))) {
    for (const line of ['--line', '--line-strong']) for (const bg of ['--bg-canvas', '--bg-surface', '--bg-raised']) {
      const ratio = contrast(resolve(scope[line], scope), resolve(scope[bg], scope));
      if (ratio < 3) failures.push(`${name} ${line} on ${bg}: ${ratio.toFixed(2)}`);
    }
    for (const bg of SURFACES) {
      const ratio = contrast(resolve(scope['--text-faint'], scope), resolve(scope[bg], scope));
      if (ratio < 7) failures.push(`${name} --text-faint on ${bg}: ${ratio.toFixed(2)} (7:1 expected)`);
    }
    const decor = contrast(resolve(scope['--decor-faint'], scope), resolve(scope['--bg-canvas'], scope));
    if (decor < 3) failures.push(`${name} --decor-faint on canvas: ${decor.toFixed(2)}`);
    const cardScope = { ...scope, ...card, ...highCard };
    for (const line of ['--line', '--line-strong']) {
      const ratio = contrast(resolve(cardScope[line], cardScope), resolve(cardScope['--bg-raised'], cardScope));
      if (ratio < 3) failures.push(`${name} card ${line} on paper: ${ratio.toFixed(2)}`);
    }
  }
  assert.deepEqual(failures, []);
});

test('the new themes keep the desk hierarchy and the cinnabar accent', () => {
  const luminances = ['--bg-sunken', '--bg-canvas', '--bg-surface', '--bg-raised'].map(name => luminance(oled[name]));
  assert.deepEqual([...luminances].sort((a, b) => a - b), luminances, 'oled layers grow lighter from the sunken desk to the raised card');
  assert.ok(luminance(oled['--bg-canvas']) <= luminance('#0b0a09'), 'oled canvas is near black');
  assert.ok(luminance(paper['--bg-canvas']) < luminance(paper['--bg-surface']), 'paper surfaces sit lighter than the desk');
  assert.equal(oled['--accent'] ?? dark['--accent'], dark['--accent'], 'oled keeps the same accent');
});

const clamp = x => Math.min(255, Math.max(0, x));
function rgba(value, scope) {
  value = value.trim();
  const ref = value.match(/^var\((--[\w-]+)\)$/);
  if (ref) { assert.ok(scope[ref[1]], `${ref[1]} is defined`); return rgba(scope[ref[1]], scope); }
  if (value === 'transparent') return [0, 0, 0, 0];
  if (value === 'black') return [0, 0, 0, 1];
  const hex = value.match(/^#([0-9a-f]{6})([0-9a-f]{2})?$/i);
  if (hex) return [0, 2, 4].map(i => parseInt(hex[1].slice(i, i + 2), 16)).concat(hex[2] ? parseInt(hex[2], 16) / 255 : 1);
  const mixed = value.match(/^color-mix\(in srgb,\s*(.+?)\s+(\d+(?:\.\d+)?)%\s*,\s*(.+)\)$/);
  assert.ok(mixed, `unreadable colour expression: ${value}`);
  const p = Number(mixed[2]) / 100, [a, b] = [rgba(mixed[1], scope), rgba(mixed[3], scope)];
  const alpha = a[3] * p + b[3] * (1 - p);
  return [0, 1, 2].map(i => (alpha ? (a[i] * a[3] * p + b[i] * b[3] * (1 - p)) / alpha : 0)).concat(alpha);
}
const over = (fg, bg) => [0, 1, 2].map(i => fg[i] * fg[3] + bg[i] * (1 - fg[3]));
const lumRgb = ([r, g, b]) => 0.2126 * channel(clamp(r)) + 0.7152 * channel(clamp(g)) + 0.0722 * channel(clamp(b));
const contrastRgb = (a, b) => { const [hi, lo] = [lumRgb(a), lumRgb(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

test('paper-card semantic tone inks reach WCAG AA (4.5:1) on tinted backgrounds and --ok-ink passes on --ok-halo in every theme', () => {
  const allThemes = [['dark', dark], ['light', lightScope], ...scopes];
  const failures = [];
  for (const [name, theme] of allThemes) {
    const scope = { ...theme, ...card, ...(name.includes('high') ? highCard : {}) };
    const paperRgb = rgba('var(--bg-raised)', scope);
    for (const tone of ['ok', 'warn', 'bad', 'info']) {
      const ink = rgba(`var(--${tone}-ink)`, scope);
      const bg = over(rgba(`var(--${tone}-bg)`, scope), paperRgb);
      const r = contrastRgb(ink, bg);
      if (r < 4.5) failures.push(`${name} card --${tone}-ink on --${tone}-bg: ${r.toFixed(2)}`);
    }
    const okInk = rgba('var(--ok-ink)', scope);
    const okHalo = over(rgba('var(--ok-halo)', scope), paperRgb);
    const haloRatio = contrastRgb(okInk, okHalo);
    if (haloRatio < 4.5) failures.push(`${name} card --ok-ink on --ok-halo: ${haloRatio.toFixed(2)}`);
  }
  assert.deepEqual(failures, []);
});

test('accent and semantic ink tokens reach WCAG AA (4.5:1) on every surface across all themes, card stock, and accent presets', async () => {
  const accentCss = (await readFile('ui/accent.css', 'utf8')).replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '');
  const parseDecls = body => Object.fromEntries([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, n, v]) => [n, v.trim()]));
  const accentPresets = { cinnabar: { dark: {}, light: {} } };
  for (const name of ['jade', 'ochre', 'graphite', 'plum']) {
    const start = accentCss.indexOf(`[data-accent=${name}]`);
    assert.ok(start >= 0, `accent preset ${name}`);
    const open = accentCss.indexOf('{', start);
    let depth = 1, j = open + 1;
    while (depth && j < accentCss.length) { depth += accentCss[j] === '{' ? 1 : accentCss[j] === '}' ? -1 : 0; j++; }
    const inner = accentCss.slice(open + 1, j - 1);
    const lightIdx = inner.indexOf('&:is([data-theme=light]');
    assert.ok(lightIdx >= 0, `accent preset ${name} light block`);
    accentPresets[name] = { dark: parseDecls(inner.slice(0, lightIdx)), light: parseDecls(inner.slice(lightIdx)) };
  }
  const semantic = block('/* ── Semantic tokens');
  const allThemes = [['dark', false, { ...dark, ...semantic }], ['light', true, { ...semantic, ...lightScope }], ...scopes.map(([name, scope]) => [name, name.includes('light') || name.includes('paper'), { ...semantic, ...scope }])];
  const semanticInks = ['--accent-text', '--ok-ink', '--warn-ink', '--bad-ink', '--info-ink'];
  const failures = [];
  for (const [themeName, isLight, themeScope] of allThemes) {
    for (const [presetName, preset] of Object.entries(accentPresets)) {
      const accentScope = isLight ? { ...preset.dark, ...preset.light } : preset.dark;
      const scope = { ...themeScope, ...accentScope };
      for (const fg of semanticInks) {
        const fgRgb = rgba(`var(${fg})`, scope);
        for (const bg of SURFACES) {
          const r = contrastRgb(fgRgb, rgba(`var(${bg})`, scope));
          if (r < 4.5) failures.push(`${themeName}/${presetName} ${fg} on ${bg}: ${r.toFixed(2)}`);
        }
      }
      const cardScope = { ...scope, ...card, ...(themeName.includes('high') ? highCard : {}) };
      const paperBg = rgba('var(--bg-raised)', cardScope);
      for (const fg of semanticInks) {
        const fgRgb = rgba(`var(${fg})`, cardScope);
        for (const bg of ['--bg-raised', '--bg-surface']) {
          const bgRgb = bg === '--bg-raised' ? paperBg : over(rgba(`var(${bg})`, cardScope), paperBg);
          const r = contrastRgb(fgRgb, bgRgb);
          if (r < 4.5) failures.push(`${themeName}/${presetName} card ${fg} on ${bg}: ${r.toFixed(2)}`);
        }
      }
    }
  }
  assert.deepEqual(failures, []);
});

test('accent foreground text uses --accent-text rather than --accent-soft or raw --accent', async () => {
  /* Existing decorative icons/markers and legacy non-Batch-3 sheets (counts may only shrink).
     Fixed sheets (review-results.css, coach.css, review/source-split.css, and all #2314 sheets) stay strictly at 0. */
  const ACCENT_SOFT_COLOR_ALLOW = {
    'audio-import.css': 1,       // large decorative upload icon
    'markdown.css': 1,           // list ::marker glyph
    'review/question.css': 2,    // decorative note svg & hover arrow glyph
    'skeleton.css': 4,           // legacy skeleton accents
    'study-map/catalog.css': 1,  // row-end arrow glyph
  };
  const ACCENT_COLOR_ALLOW = {
    'review/question.css': 1,    // .teaching-progress native progress bar value tint (non-text)
  };
  const RAW_OK_COLOR_ALLOW = {
    'document-preview/original-file.css': 1, // status SVG icon
    'generation-path.css': 1,                // legacy index status fallback
    'large-documents.css': 1,                // status SVG icon
  };
  const files = (await readdir('ui', { recursive: true })).map(name => name.replace(/\\/g, '/')).filter(name => name.endsWith('.css')).sort();
  const problems = [];
  const colorDecls = source => [...source.matchAll(/(?<![-\w])color\s*:\s*([^;{}]+)/g)].map(m => m[1].trim());
  for (const name of files) {
    const source = (await readFile(`ui/${name}`, 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
    const decls = colorDecls(source);
    const softCount = decls.filter(val => /\bvar\(--accent-soft\b/.test(val)).length;
    const allowedSoft = ACCENT_SOFT_COLOR_ALLOW[name] ?? 0;
    if (softCount > allowedSoft) problems.push(`${name}: ${softCount} color declarations using var(--accent-soft) (${allowedSoft} allowed) — use var(--accent-text) for readable foreground text`);
    const accentCount = decls.filter(val => /\bvar\(--accent(?![-\w])/.test(val)).length;
    const allowedAccent = ACCENT_COLOR_ALLOW[name] ?? 0;
    if (accentCount > allowedAccent) problems.push(`${name}: ${accentCount} color declarations using var(--accent) (${allowedAccent} allowed) — use var(--accent-text) for readable foreground text`);
    const midCount = decls.filter(val => /\bvar\(--(?:ok|warn|bad|info)-mid\b/.test(val)).length;
    if (midCount > 0) problems.push(`${name}: ${midCount} color declarations using non-AA --*-mid token — use semantic --*-ink`);
    const badCount = decls.filter(val => /^var\(--bad(?![-\w])/.test(val)).length;
    if (badCount > 0) problems.push(`${name}: ${badCount} color declarations using raw var(--bad) — use var(--bad-ink)`);
    const okCount = decls.filter(val => /^var\(--ok(?![-\w])/.test(val)).length;
    const allowedOk = RAW_OK_COLOR_ALLOW[name] ?? 0;
    if (okCount > allowedOk) problems.push(`${name}: ${okCount} color declarations using raw var(--ok) (${allowedOk} allowed) — use var(--ok-ink)`);
  }
  assert.deepEqual(problems, []);
  const splitCss = (await readFile('ui/review/source-split.css', 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(splitCss, /\.source-column__head\s+\[aria-pressed="true"\]\s*\{[^}]*color:\s*var\(--accent-text\)/, 'pinned source button uses AA --accent-text');
  const expectedFixes = [
    ['ui/document-preview/links/links.css', /\.reader-link-group\[data-mastery='familiar'\]\s+\.reader-link-group__no\s*\{[^}]*color:\s*var\(--ok-ink\)/],
    ['ui/document-preview/document-preview.css', /\.study-passage-mark\s+\.study-passage-mark__btn\s*\{[^}]*color:\s*var\(--accent-text\)/],
    ['ui/document-preview/document-preview.css', /\.study-passage-mark\[data-mastery='familiar'\]\s+\.study-passage-mark__btn\s*\{[^}]*color:\s*var\(--ok-ink\)/],
    ['ui/document-preview/marks/marks.css', /\.reader-explain__tag\s*\{[^}]*color:\s*var\(--accent-text\)/],
    ['ui/document-preview/reader/reader.css', /\.reader-find\s+\.reader-find__case\[aria-pressed='true'\]\s*\{[^}]*color:\s*var\(--accent-text\)/],
    ['ui/document-preview/reader/reader.css', /\.reader-outline__read\s*\{[^}]*color:\s*var\(--ok-ink\)/],
    ['ui/document-preview/reader/reader-slim.css', /\.reader-wrong__status\s*\{[^}]*color:\s*var\(--bad-ink\)/],
    ['ui/workflows.css', /\.wf-remedy\s+\.wf-eyebrow\s*\{[^}]*color:\s*var\(--accent-text\)/],
    ['ui/study-map/catalog.css', /\.map-play:not\(\.is-run\):hover:not\(:disabled\)\s*\{[^}]*color:\s*var\(--accent-text\)/],
    ['ui/study-map/desk.css', /\.draft-open\s*>\s*\.row-end\s*\{[^}]*color:\s*var\(--accent-text\)/],
    ['ui/markdown.css', /\.md\s+a,\s*\.md\s+\.md-link\s*\{[^}]*color:\s*var\(--md-link-ink,\s*var\(--accent-text\)\)/],
    ['ui/markdown.css', /\.option\.correct\s*>\s*div\s*>\s*\.md:first-child\s*\{[^}]*color:\s*var\(--ok-ink\)/],
  ];
  for (const [file, pattern] of expectedFixes) {
    const content = (await readFile(file, 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
    assert.match(content, pattern, `${file} uses AA foreground ink token`);
  }
});
