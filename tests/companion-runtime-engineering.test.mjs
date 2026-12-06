import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseMathAst } from '../lib/companion-template/math-eval.js';
import {
  buildCurve1DPath,
  detectDiscontinuity1D,
  evalAst,
} from '../lib/companion-template/runtime/math-sandbox.js';
import {
  COMPANION_PROTOCOL,
  createCompanionBridge,
} from '../lib/companion-template/runtime/bridge.js';
import {
  LESSON_TEMPLATE_RUNTIME_JS,
  RUNTIME_MODULE_FILES,
  buildLessonTemplateRuntimeJs,
} from '../lib/companion-template/template-runtime.js';
import { compileLessonHtml } from '../lib/companion-template/render-html.js';
import { loadUi } from './helpers/ui-module.mjs';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const { createCompanionChannel, framedDocument } = await loadUi(`
  export { createCompanionChannel, framedDocument } from './ui/diagram-frame.js';
`);

const CJK_RE = /[\u3400-\u9fff]/;

function plotSampled1D(expr, { min, max, steps = 161, yMin = -10, yMax = 10 }) {
  const ast = parseMathAst(expr);
  const evalFn = (x) => evalAst(ast, { x });
  const Lp = 50, pw = 472, Tp = 16, ph = 216;
  const px = (x) => Lp + ((Math.min(max, Math.max(min, x)) - min) / Math.max(1e-9, max - min)) * pw;
  const pyCurve = (y) => {
    const raw = Tp + ph - ((y - yMin) / Math.max(1e-9, yMax - yMin)) * ph;
    return Math.min(Tp + ph * 3.5, Math.max(Tp - ph * 2.5, raw));
  };
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const x = min + ((max - min) * i) / steps;
    const y = evalFn(x);
    pts.push({ x, y: Number.isFinite(y) ? y : null, u: x });
  }
  const built = buildCurve1DPath(evalFn, { pts, yMin, yMax, px, pyCurve });
  return { ...built, Tp, ph };
}

function hasVerticalCrossingLine(commands, Tp, ph) {
  let prev = null;
  for (const cmd of commands) {
    const type = cmd[0];
    const [xStr, yStr] = cmd.slice(1).trim().split(/\s+/);
    const pt = { x: Number(xStr), y: Number(yStr) };
    if (type === 'L' && prev) {
      const dx = Math.abs(pt.x - prev.x);
      const dy = Math.abs(pt.y - prev.y);
      const crossesFullPlot = (prev.y <= Tp + 4 && pt.y >= Tp + ph - 4) || (prev.y >= Tp + ph - 4 && pt.y <= Tp + 4);
      if (crossesFullPlot && dx < 12 && dy > ph * 0.9) return true;
    }
    prev = pt;
  }
  return false;
}

/* ---------- 1. Modular runtime assembly ---------- */

test('template-runtime assembles real modular JS files cleanly, strips ESM syntax, and boots both zh and en IIFE bundles', async () => {
  assert.ok(RUNTIME_MODULE_FILES.length >= 6, 'runtime should be split across modular files');

  const zhBundle = buildLessonTemplateRuntimeJs('zh');
  const enBundle = buildLessonTemplateRuntimeJs('en');
  assert.equal(zhBundle, LESSON_TEMPLATE_RUNTIME_JS, 'zh bundle matches exported LESSON_TEMPLATE_RUNTIME_JS');
  assert.ok(enBundle.length < LESSON_TEMPLATE_RUNTIME_JS.length, 'en bundle omits Chinese tables and is strictly shorter');

  let zhResidual = zhBundle;
  let enResidual = enBundle;
  for (const file of RUNTIME_MODULE_FILES) {
    const src = await readFile(join(repoRoot, 'lib/companion-template/runtime', file), 'utf8');
    const stripped = src
      .replace(/\r\n/g, '\n')
      .replace(/^import\s+(?:[\s\S]*?)\s+from\s+['"][^'"]+['"];?\n?/gm, '')
      .replace(/^export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '')
      .trim();
    assert.ok(stripped.length > 50, `module ${file} must contain real code`);
    assert.equal(zhBundle.includes(stripped), true, `zh bundle must assemble current stripped source of runtime/${file}`);
    zhResidual = zhResidual.replace(stripped, '');
    if (file === 'i18n-zh.js') {
      assert.equal(enBundle.includes(stripped), false, 'en bundle must omit runtime/i18n-zh.js');
    } else {
      assert.equal(enBundle.includes(stripped), true, `en bundle must assemble current stripped source of runtime/${file}`);
      enResidual = enResidual.replace(stripped, '');
    }
  }
  assert.ok(zhResidual.trim().length < 120, `zh bundle must only wrap ./runtime/*.js modules (residual ${zhResidual.trim().length} chars)`);
  assert.ok(enResidual.trim().length < 200, `en bundle must only wrap ./runtime/*.js modules plus en stubs (residual ${enResidual.trim().length} chars)`);

  for (const [label, bundle] of [['zh', zhBundle], ['en', enBundle]]) {
    assert.doesNotThrow(() => new vm.Script(bundle), `${label} bundle must parse as valid JS`);
    assert.ok(!/<\/script/i.test(bundle), `${label} bundle must not contain raw </script`);
    assert.doesNotMatch(bundle, /^\s*import\s+[\s\S]*?\s+from\s+['"]/m, `${label} bundle must strip top-level ESM imports`);
    assert.doesNotMatch(bundle, /^\s*export\s+(?:(?:async\s+)?function|const|let|var|class)\b/m, `${label} bundle must strip top-level ESM exports`);
  }
  assert.ok(!/https?:\/\/(?!www\.w3\.org\/)/i.test(LESSON_TEMPLATE_RUNTIME_JS), 'runtime must stay 100% offline with zero external URLs');
  assert.ok(!CJK_RE.test(enBundle), 'English runtime bundle must contain zero Han characters');

  const makeStubEl = (tag = 'div') => ({
    tagName: String(tag).toUpperCase(),
    className: '',
    textContent: '',
    hidden: false,
    disabled: false,
    style: {},
    dataset: {},
    children: [],
    parentNode: null,
    isConnected: false,
    offsetWidth: 0,
    offsetHeight: 0,
    scrollTop: 0,
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute() {},
    getAttribute: () => null,
    addEventListener() {},
    removeEventListener() {},
    append(...kids) { this.children.push(...kids); },
    prepend(...kids) { this.children.unshift(...kids); },
    replaceChildren(...kids) { this.children = [...kids]; },
    insertBefore(node) { return node; },
    remove() {},
    contains: () => false,
    querySelector: () => null,
    querySelectorAll: () => [],
    closest: () => null,
    scrollIntoView() {},
  });

  for (const [lang, bundle] of [['zh', zhBundle], ['en', enBundle]]) {
    const token = `tok-boot-${lang}`;
    const posted = [];
    const lessonPayload = {
      id: `lesson-${lang}`,
      title: lang === 'en' ? 'Consensus Intro' : '共识入门',
      language: lang,
      beats: [{ id: 'intro', label: lang === 'en' ? 'Intro' : '引入' }],
      slides: [{
        title: lang === 'en' ? 'Slide 1' : '第 1 页',
        beat: 'intro',
        blocks: [{ t: 'text', md: 'Hello **world**' }],
      }],
    };
    const bootPayload = {
      channelToken: token,
      theme: 'light',
      askLabel: lang === 'en' ? 'Ask' : '提问',
      selectionLabel: lang === 'en' ? 'Ask selection' : '问选中内容',
    };
    const countParent = makeStubEl('div');
    const countEl = makeStubEl('span');
    countEl.parentNode = countParent;
    const byId = new Map([
      ['lesson-data', { textContent: JSON.stringify(lessonPayload) }],
      ['sh-companion-boot', { textContent: JSON.stringify(bootPayload) }],
      ['stage', makeStubEl('main')],
      ['line', makeStubEl('p')],
      ['key', makeStubEl('p')],
      ['prev', makeStubEl('button')],
      ['next', makeStubEl('button')],
      ['count', countEl],
      ['notes', makeStubEl('button')],
      ['notes-list', makeStubEl('ul')],
      ['beats', makeStubEl('nav')],
      ['title', makeStubEl('h1')],
      ['theme', makeStubEl('button')],
    ]);
    const topTools = makeStubEl('div');
    const voice = makeStubEl('section');
    const doc = {
      body: makeStubEl('body'),
      documentElement: makeStubEl('html'),
      getElementById: (id) => byId.get(id) ?? null,
      querySelector: (sel) => (sel === '.top__tools' ? topTools : sel === '.voice' ? voice : null),
      querySelectorAll: () => [],
      createElement: (tag) => makeStubEl(tag),
      createElementNS: (_ns, tag) => makeStubEl(tag),
      createDocumentFragment: () => makeStubEl('fragment'),
      createTextNode: (text) => ({ textContent: String(text) }),
      addEventListener() {},
      removeEventListener() {},
    };
    const win = {
      innerWidth: 1024,
      innerHeight: 768,
      parent: { postMessage(msg) { posted.push(msg); } },
      addEventListener() {},
      removeEventListener() {},
      matchMedia: () => ({ matches: false }),
      getSelection: () => ({ toString: () => '', rangeCount: 0 }),
    };
    const sandbox = vm.createContext({
      window: win,
      document: doc,
      location: { hash: '' },
      localStorage: { getItem: () => null, setItem() {} },
      requestAnimationFrame: () => 0,
      setTimeout: () => 0,
      clearTimeout() {},
    });

    new vm.Script(bundle).runInContext(sandbox);

    assert.equal(win.__shCompanionMounted, true, `${lang} bundle mounts companion bridge`);
    assert.equal(typeof win.Lesson?.blocks, 'object', `${lang} bundle initializes window.Lesson`);
    const ready = posted.find((msg) => msg?.kind === 'ready');
    assert.ok(ready, `${lang} bundle posts a ready handshake on boot`);
    assert.equal(ready.protocol, COMPANION_PROTOCOL);
    assert.equal(ready.token, token);
    assert.equal(ready.slideTotal, 1);
    if (lang === 'en') {
      assert.doesNotMatch(byId.get('theme').textContent, CJK_RE, 'en boot renders English theme label');
    } else {
      assert.match(byId.get('theme').textContent, CJK_RE, 'zh boot renders Chinese theme label');
    }
  }
});

/* ---------- 2. function-plot-style 1D singularity / asymptote protection ---------- */

test('buildCurve1DPath breaks cleanly at odd poles (1/x, 0.05/x, tan(x)) with zero false vertical crossing lines', () => {
  // Odd steps (161) guarantees x=0 is NOT a grid sample point — catches asymptotes straddling samples!
  const invX = plotSampled1D('1 / x', { min: -5, max: 5, steps: 161, yMin: -10, yMax: 10 });
  assert.ok(invX.breaks >= 1, `1/x must break at x=0, got breaks=${invX.breaks}`);
  assert.ok(invX.segments >= 2, `1/x must produce >= 2 disjoint segments, got ${invX.segments}`);
  assert.equal(hasVerticalCrossingLine(invX.commands, invX.Tp, invX.ph), false, '1/x must never draw a vertical line across x=0');

  // Tiny-residue pole 0.05/x where adjacent sample y-values are small (|dy| < 0.16 * ySpan)!
  const tinyInvX = plotSampled1D('0.05 / x', { min: -5, max: 5, steps: 161, yMin: -10, yMax: 10 });
  assert.ok(tinyInvX.breaks >= 1, `0.05/x must still break at x=0 via opposing-slope detection, got breaks=${tinyInvX.breaks}`);
  assert.ok(tinyInvX.segments >= 2);
  assert.equal(hasVerticalCrossingLine(tinyInvX.commands, tinyInvX.Tp, tinyInvX.ph), false);

  // tan(x) on [-4, 4] has two asymptotes at -pi/2 and +pi/2 -> must split into 3 segments!
  const tanX = plotSampled1D('tan(x)', { min: -4, max: 4, steps: 161, yMin: -8, yMax: 8 });
  assert.ok(tanX.breaks >= 2, `tan(x) on [-4,4] must break at both -pi/2 and +pi/2, got breaks=${tanX.breaks}`);
  assert.ok(tanX.segments >= 3, `tan(x) on [-4,4] must produce >= 3 disjoint branches, got ${tanX.segments}`);
  assert.equal(hasVerticalCrossingLine(tanX.commands, tanX.Tp, tanX.ph), false, 'tan(x) must never draw false vertical bars across asymptotes');
});

test('buildCurve1DPath breaks cleanly at even-order poles (1/x^2) and jump discontinuities (step(x)) without false breaks on smooth curves', () => {
  // Even pole: same sign (+inf) on both sides of x=0 (both fine grid and coarse grid where endpoints are inside viewport!)
  const evenFine = plotSampled1D('1 / (x ^ 2)', { min: -3, max: 3, steps: 161, yMin: -1, yMax: 10 });
  assert.ok(evenFine.breaks >= 1, `1/x^2 must break at x=0, got breaks=${evenFine.breaks}`);
  assert.ok(evenFine.segments >= 2);

  const evenShiftedCoarse = plotSampled1D('1 / ((x - 0.13) ^ 2)', { min: -3, max: 3, steps: 30, yMin: -1, yMax: 10 });
  assert.ok(evenShiftedCoarse.breaks >= 1, `shifted 1/(x-0.13)^2 on coarse grid must still break at x=0.13, got breaks=${evenShiftedCoarse.breaks}`);

  // Step discontinuity
  const stepCurve = plotSampled1D('step(x)', { min: -2, max: 2, steps: 161, yMin: -0.5, yMax: 1.5 });
  assert.ok(stepCurve.breaks >= 1, `step(x) must break at x=0, got breaks=${stepCurve.breaks}`);
  assert.ok(stepCurve.segments >= 2);

  // Smooth steep curves MUST remain 1 continuous unbroken segment!
  for (const [expr, opts] of [
    ['exp(-20 * x ^ 2)', { min: -2, max: 2, steps: 160, yMin: -0.2, yMax: 1.2 }],
    ['x ^ 3', { min: -2, max: 2, steps: 160, yMin: -9, yMax: 9 }],
    ['sin(4 * x)', { min: -3, max: 3, steps: 160, yMin: -1.5, yMax: 1.5 }],
  ]) {
    const smooth = plotSampled1D(expr, opts);
    assert.equal(smooth.breaks, 0, `smooth curve "${expr}" must not have false breaks (got ${smooth.breaks})`);
    assert.equal(smooth.segments, 1, `smooth curve "${expr}" must remain a single continuous segment`);
  }

  // Direct detector sanity & prototype hardening on evalAst
  assert.equal(detectDiscontinuity1D((x) => 1 / x, -0.1, -10, 0.1, 10, -20, 20), true);
  assert.equal(detectDiscontinuity1D((x) => x * x, -0.1, 0.01, 0.1, 0.01, -5, 5), false);
  assert.ok(Number.isNaN(evalAst({ t: 'call', fn: 'constructor', args: [] }, {})));
  assert.ok(Number.isNaN(evalAst({ t: 'var', name: 'toString' }, {})));
});

/* ---------- 3. Sandpack-style ready handshake & pre-ready message queue ---------- */

test('createCompanionChannel buffers & coalesces pre-ready messages, flushes on ready, and supports legacy progress fallback', () => {
  const delivered = [];
  const fakeWin = { postMessage(msg) { delivered.push(msg); } };
  const channel = createCompanionChannel({ token: 'tok-123', getTargetWindow: () => fakeWin });

  assert.equal(channel.isReady(), false);
  // Queue multiple pre-ready state sync messages: theme and goto coalesce to latest value!
  assert.equal(channel.send({ kind: 'theme', theme: 'light' }), false);
  assert.equal(channel.send({ kind: 'goto', slide: 2 }), false);
  assert.equal(channel.send({ kind: 'labels', askLabel: 'Ask', selectionLabel: 'Sel' }), false);
  assert.equal(channel.send({ kind: 'theme', theme: 'dark' }), false);
  assert.equal(channel.send({ kind: 'goto', slide: 5 }), false);
  assert.equal(delivered.length, 0, 'nothing is posted before iframe signals ready');
  assert.equal(channel.pendingCount(), 3, 'coalesced to latest labels + theme + goto');

  // Foreign source or mismatched token is ignored and never unlocks the queue.
  assert.equal(channel.handleMessage({ source: {}, data: { protocol: COMPANION_PROTOCOL, token: 'tok-123', kind: 'ready' } }), null);
  assert.equal(channel.handleMessage({ source: fakeWin, data: { protocol: COMPANION_PROTOCOL, token: 'wrong', kind: 'ready' } }), null);
  assert.equal(channel.isReady(), false);
  assert.equal(delivered.length, 0);

  // ping sends immediately even before ready so late-attached host can elicit handshake
  assert.equal(channel.ping(), true);
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].kind, 'ping');

  // Receiving `ready` unlocks channel and atomically flushes all queued messages in order!
  const readyMsg = channel.handleMessage({ source: fakeWin, data: { protocol: COMPANION_PROTOCOL, token: 'tok-123', kind: 'ready', version: 1 } });
  assert.equal(readyMsg.kind, 'ready');
  assert.equal(channel.isReady(), true);
  assert.equal(channel.pendingCount(), 0);
  assert.deepEqual(
    delivered.slice(1).map(m => [m.kind, m.theme ?? m.slide ?? m.askLabel]),
    [['labels', 'Ask'], ['theme', 'dark'], ['goto', 5]],
  );

  // Post-ready sends go straight through immediately
  assert.equal(channel.send({ kind: 'goto', slide: 6 }), true);
  assert.equal(delivered.at(-1).slide, 6);

  // Resetting for a new document re-enables buffering; older companion sending `progress` also marks ready!
  channel.reset({ clearQueue: true });
  assert.equal(channel.isReady(), false);
  channel.send({ kind: 'theme', theme: 'light' });
  assert.equal(channel.pendingCount(), 1);
  const prog = channel.handleMessage({ source: fakeWin, data: { protocol: COMPANION_PROTOCOL, token: 'tok-123', kind: 'progress', slide: 1 } });
  assert.equal(prog.kind, 'progress');
  assert.equal(channel.isReady(), true);
  assert.equal(channel.pendingCount(), 0);
  assert.equal(delivered.at(-1).theme, 'light');
});

test('createCompanionBridge emits ready on boot and responds to ping, and DiagramFrame shim includes ready/ping handshake', () => {
  // Verify universal shim in framedDocument carries ready + ping support
  const framed = framedDocument('<!doctype html><html><head></head><body></body></html>', {
    channelToken: 'tok-shim',
    theme: 'light',
  });
  assert.match(framed, /d\.kind==='ping'/, 'universal shim must answer ping with ready');
  assert.match(framed, /kind:'ready'/, 'universal shim must emit ready handshake');

  // Verify createCompanionBridge directly in a minimal browser stub
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const postedToParent = [];
  const winListeners = new Map();
  const root = { dataset: { theme: 'light' } };
  let themePaints = 0;
  let gotoArgs = null;

  globalThis.window = {
    innerWidth: 1024,
    parent: { postMessage(msg) { postedToParent.push(msg); } },
    addEventListener(type, fn) { winListeners.set(type, fn); },
    getSelection: () => ({ toString: () => '', rangeCount: 0 }),
  };
  const stubEl = () => ({ style: {}, hidden: false, textContent: '', prepend() {}, append() {}, addEventListener() {}, setAttribute() {} });
  globalThis.document = {
    body: stubEl(),
    querySelector: () => stubEl(),
    addEventListener() {},
  };
  try {
    const h = () => stubEl();
    const bridge = createCompanionBridge({
      boot: { channelToken: 'tok-bridge', askLabel: 'Ask', selectionLabel: 'Sel' },
      lesson: { slides: [{}, {}, {}] },
      h,
      T: { askBtn: 'Ask', askSel: 'Sel' },
      root,
      paintTheme: () => { themePaints++; },
      getCurrentContext: () => ({ slide: 1 }),
      onGoto: (s, m) => { gotoArgs = [s, m]; },
    });
    const mounted = bridge.mount();
    assert.equal(mounted.mounted, true);
    bridge.announceReady();
    assert.equal(postedToParent.length, 1);
    assert.equal(postedToParent[0].kind, 'ready');
    assert.equal(postedToParent[0].slideTotal, 3);

    // Host pings -> bridge replies ready
    const onMsg = winListeners.get('message');
    onMsg({ data: { protocol: COMPANION_PROTOCOL, token: 'tok-bridge', kind: 'ping' } });
    assert.equal(postedToParent.length, 2);
    assert.equal(postedToParent[1].kind, 'ready');
    assert.equal(postedToParent[1].replyToPing, true);

    // Host sends theme + goto -> applied cleanly
    onMsg({ data: { protocol: COMPANION_PROTOCOL, token: 'tok-bridge', kind: 'theme', theme: 'dark' } });
    assert.equal(root.dataset.theme, 'dark');
    assert.equal(themePaints, 1);

    onMsg({ data: { protocol: COMPANION_PROTOCOL, token: 'tok-bridge', kind: 'goto', slide: 3 } });
    assert.deepEqual(gotoArgs, [2, 0]);
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});

/* ---------- 4. Interactive companion overlay accessibility (C23) ---------- */

function bootInteractiveCompanion(lang = 'en') {
  const docListeners = new Map(), winListeners = new Map(), byId = new Map();
  let activeElement = null;

  const matchSel = (el, sel) => {
    const t = sel.trim();
    if (!t) return false;
    if (t.startsWith('#')) return el.getAttribute('id') === t.slice(1);
    const parts = t.split('.').filter(Boolean);
    if (t.startsWith('.')) return parts.every((c) => el.classList.contains(c));
    const [tag, ...cls] = parts;
    return el.tagName === tag.toUpperCase() && cls.every((c) => el.classList.contains(c));
  };

  class StubEl {
    constructor(tag = 'div') {
      this.tagName = String(tag).toUpperCase();
      this.attrs = new Map();
      this.classes = new Set();
      this.listeners = new Map();
      this.children = [];
      this.parentNode = null;
      this.style = {};
      this.dataset = {};
      this.textContent = '';
      this.hidden = false;
      this.disabled = false;
      this.scrollTop = 0;
      this.scrollLeft = 0;
      this.clientWidth = 600;
      this.scrollWidth = 600;
      this.offsetWidth = 100;
      this.offsetHeight = 32;
      this.classList = {
        add: (...ns) => ns.filter(Boolean).forEach((n) => this.classes.add(n)),
        remove: (...ns) => ns.forEach((n) => this.classes.delete(n)),
        toggle: (n, f) => (f === undefined ? (this.classes.has(n) ? this.classes.delete(n) : this.classes.add(n)) : (f ? this.classes.add(n) : this.classes.delete(n))),
        contains: (n) => this.classes.has(n),
      };
    }
    get className() { return [...this.classes].join(' '); }
    set className(v) { this.classes = new Set(String(v || '').split(/\s+/).filter(Boolean)); }
    setAttribute(name, value) {
      this.attrs.set(name, String(value));
      if (name === 'id') byId.set(String(value), this);
      if (name === 'hidden') this.hidden = true;
    }
    getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
    addEventListener(type, fn) { (this.listeners.get(type) || this.listeners.set(type, []).get(type)).push(fn); }
    removeEventListener(type, fn) { if (this.listeners.has(type)) this.listeners.set(type, this.listeners.get(type).filter((x) => x !== fn)); }
    append(...kids) {
      for (const k of kids) {
        if (k == null || k === false) continue;
        if (k instanceof StubEl) { k.parentNode = this; this.children.push(k); }
        else if (k._isFrag) this.append(...k.children);
        else this.children.push(k);
      }
    }
    prepend(...kids) { for (const k of [...kids].reverse()) if (k instanceof StubEl) { k.parentNode = this; this.children.unshift(k); } }
    replaceChildren(...kids) { this.children = []; this.append(...kids); }
    insertBefore(node, ref) {
      node.parentNode = this;
      const i = this.children.indexOf(ref);
      if (i >= 0) this.children.splice(i, 0, node); else this.children.push(node);
      return node;
    }
    remove() { if (this.parentNode) { this.parentNode.children = this.parentNode.children.filter((x) => x !== this); this.parentNode = null; } }
    contains(t) { for (let c = t; c; c = c.parentNode) if (c === this) return true; return false; }
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => { for (const ch of n.children) if (ch instanceof StubEl) { if (matchSel(ch, sel)) out.push(ch); walk(ch); } };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    closest(sel) {
      const parts = sel.split(',').map((s) => s.trim()).filter(Boolean);
      for (let c = this; c instanceof StubEl; c = c.parentNode) if (parts.some((p) => matchSel(c, p))) return c;
      return null;
    }
    focus() { activeElement = this; }
    scrollIntoView() {}
    getBoundingClientRect() { return { left: 0, width: 100 }; }
  }

  const mk = (tag, id, cls = '') => { const el = new StubEl(tag); if (cls) el.className = cls; if (id) el.setAttribute('id', id); return el; };
  const body = mk('body'), htmlEl = mk('html'), topTools = mk('div', null, 'top__tools');
  const count = mk('span', 'count', 'num'), notesWrap = mk('div', null, 'notes');
  const notes = mk('button', 'notes', 'tool'), notesList = mk('ul', 'notes-list', 'notes__list');
  notesList.hidden = true;
  notesWrap.append(notes, notesList);
  const theme = mk('button', 'theme', 'tool');
  topTools.append(count, notesWrap, theme);
  const voice = mk('footer', null, 'voice');
  body.append(mk('div', 'title'), mk('nav', 'beats'), topTools, mk('main', 'stage', 'stage'), voice, mk('p', 'line'), mk('p', 'key'), mk('button', 'prev'), mk('button', 'next'));
  htmlEl.append(body);

  const lesson = {
    id: `a11y-${lang}`,
    title: lang === 'en' ? 'Overlay A11y Lesson' : '弹层无障碍课程',
    language: lang,
    beats: [{ id: 'b1', label: lang === 'en' ? 'Start' : '引入' }, { id: 'b2', label: lang === 'en' ? 'Core' : '核心' }],
    slides: [
      { title: lang === 'en' ? 'Slide One' : '第一页', beat: 'b1', blocks: [{ t: 'text', md: 'One', key: 'Key 1' }] },
      { title: lang === 'en' ? 'Slide Two' : '第二页', beat: 'b2', blocks: [{ t: 'text', md: 'Two' }] },
      { title: lang === 'en' ? 'Slide Three' : '第三页', beat: 'b2', blocks: [{ t: 'text', md: 'Three' }] },
    ],
  };
  mk('script', 'lesson-data').textContent = JSON.stringify(lesson);
  mk('script', 'sh-companion-boot').textContent = JSON.stringify({ channelToken: `tok-a11y-${lang}`, theme: 'light' });

  const doc = {
    body,
    documentElement: htmlEl,
    get activeElement() { return activeElement; },
    set activeElement(el) { activeElement = el; },
    getElementById: (id) => byId.get(id) ?? null,
    querySelector: (sel) => (sel === '.top__tools' ? topTools : sel === '.voice' ? voice : body.querySelector(sel)),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    createElement: (tag) => new StubEl(tag),
    createElementNS: (_ns, tag) => new StubEl(tag),
    createDocumentFragment: () => ({ _isFrag: true, children: [], append(...k) { this.children.push(...k); } }),
    createTextNode: (text) => ({ textContent: String(text) }),
    addEventListener: (type, fn) => { (docListeners.get(type) || docListeners.set(type, []).get(type)).push(fn); },
    removeEventListener() {},
  };

  const dispatch = (target, type, props = {}) => {
    let stopped = false;
    const ev = { type, target, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { stopped = true; }, ...props };
    for (let c = target; c instanceof StubEl && !stopped; c = c.parentNode) for (const fn of c.listeners.get(type) || []) fn(ev);
    if (!stopped) for (const fn of docListeners.get(type) || []) fn(ev);
    return ev;
  };

  const win = {
    innerWidth: 1024,
    innerHeight: 768,
    parent: { postMessage() {} },
    addEventListener: (type, fn) => { (winListeners.get(type) || winListeners.set(type, []).get(type)).push(fn); },
    removeEventListener() {},
    matchMedia: () => ({ matches: false }),
    getSelection: () => ({ toString: () => '', rangeCount: 0 }),
  };

  const sandbox = vm.createContext({
    window: win,
    document: doc,
    location: { hash: '' },
    localStorage: { getItem: () => null, setItem() {} },
    requestAnimationFrame: (fn) => { fn(); return 0; },
    setTimeout: () => 0,
    clearTimeout() {},
  });
  new vm.Script(buildLessonTemplateRuntimeJs(lang)).runInContext(sandbox);
  return { doc, winListeners, byId, dispatch };
}

test('companion overlays manage dialog focus, ARIA state, TOC arrow navigation, slide-key isolation, and theme toggle (C23)', () => {
  const compiled = compileLessonHtml({
    id: 'html-a11y-check',
    title: 'A11y Check',
    language: 'en',
    beats: [{ id: 'b1', label: 'Intro' }],
    slides: [1, 2, 3, 4].map((n) => ({ title: `Slide ${n}`, beat: 'b1', blocks: [{ t: 'text', md: `Body ${n}` }] })),
  });
  assert.match(compiled.html, /<button[^>]*id="notes"[^>]*aria-expanded="false"[^>]*aria-controls="notes-list"/);
  assert.match(compiled.html, /\.toc__item:hover,\s*\.toc__item:focus-visible\s*\{[^}]*var\(--surface\)/);

  for (const lang of ['en', 'zh']) {
    const { doc, byId, winListeners, dispatch } = bootInteractiveCompanion(lang);
    const count = byId.get('count'), tocPop = byId.get('toc-pop');
    const kbdBtn = byId.get('kbd-btn'), kbdPop = byId.get('kbd-pop');
    const notes = byId.get('notes'), notesList = byId.get('notes-list'), theme = byId.get('theme');

    assert.equal(tocPop.getAttribute('role'), 'dialog');
    assert.equal(tocPop.getAttribute('tabindex'), '-1');
    assert.equal(kbdPop.getAttribute('role'), 'dialog');
    assert.equal(kbdPop.getAttribute('tabindex'), '-1');
    assert.equal(notes.getAttribute('aria-controls'), 'notes-list');
    assert.equal(notes.getAttribute('aria-expanded'), 'false');
    assert.equal(count.textContent, '1 / 3');
    assert.equal(count.getAttribute('aria-label'), lang === 'en' ? 'Slide map (1 / 3)' : '全课目录（第 1 / 3 页）');
    assert.equal(theme.getAttribute('aria-pressed'), 'false');
    assert.equal(theme.getAttribute('aria-label'), lang === 'en' ? 'Dark theme' : '深色主题');

    // Theme toggle click + host sync
    dispatch(theme, 'click');
    assert.equal(theme.getAttribute('aria-pressed'), 'true');
    assert.equal(theme.getAttribute('aria-label'), lang === 'en' ? 'Dark theme' : '深色主题');
    assert.equal(theme.textContent, lang === 'en' ? 'Light' : '浅色');
    dispatch(theme, 'click');
    assert.equal(theme.getAttribute('aria-pressed'), 'false');
    assert.equal(theme.textContent, lang === 'en' ? 'Dark' : '深色');
    for (const fn of winListeners.get('message') || []) {
      fn({ data: { protocol: COMPANION_PROTOCOL, token: `tok-a11y-${lang}`, kind: 'theme', theme: 'dark' } });
    }
    assert.equal(theme.getAttribute('aria-pressed'), 'true');

    // TOC via `g`: opens, focuses .toc__item.is-now, blocks slide keys, Arrow/Home/End walk, Esc restores #count
    dispatch(doc.body, 'keydown', { key: 'g' });
    assert.equal(tocPop.hidden, false);
    assert.equal(count.getAttribute('aria-expanded'), 'true');
    const tocItems = tocPop.querySelectorAll('.toc__item');
    assert.equal(tocItems.length, 3);
    assert.equal(doc.activeElement, tocItems[0], `${lang}: TOC focuses current slide item`);

    for (const key of ['ArrowRight', 'ArrowLeft', 'PageDown', 'PageUp', ' ']) {
      dispatch(doc.activeElement, 'keydown', { key });
      assert.equal(count.textContent, '1 / 3', `${lang}: ${key} blocked while TOC open`);
    }
    const downEv = dispatch(doc.activeElement, 'keydown', { key: 'ArrowDown' });
    assert.equal(downEv.defaultPrevented, true);
    assert.equal(doc.activeElement, tocItems[1]);
    dispatch(doc.activeElement, 'keydown', { key: 'End' });
    assert.equal(doc.activeElement, tocItems[2]);
    dispatch(doc.activeElement, 'keydown', { key: 'ArrowDown' });
    assert.equal(doc.activeElement, tocItems[0], 'ArrowDown wraps last -> first');
    dispatch(doc.activeElement, 'keydown', { key: 'ArrowUp' });
    assert.equal(doc.activeElement, tocItems[2], 'ArrowUp wraps first -> last');
    dispatch(doc.activeElement, 'keydown', { key: 'Home' });
    assert.equal(doc.activeElement, tocItems[0]);

    dispatch(doc.activeElement, 'keydown', { key: 'Escape' });
    assert.equal(tocPop.hidden, true);
    assert.equal(count.getAttribute('aria-expanded'), 'false');
    assert.equal(doc.activeElement, count, `${lang}: Escape from TOC restores #count`);

    // Keyboard activation on #count (`Enter`) + `g` toggle close restore #count
    dispatch(count, 'keydown', { key: 'Enter' });
    assert.equal(tocPop.hidden, false);
    assert.equal(doc.activeElement, tocPop.querySelectorAll('.toc__item')[0]);
    dispatch(doc.activeElement, 'keydown', { key: 'g' });
    assert.equal(tocPop.hidden, true);
    assert.equal(count.getAttribute('aria-expanded'), 'false');
    assert.equal(doc.activeElement, count, `${lang}: g toggle close restores #count`);

    // Opening #kbd-btn from TOC must NOT steal focus back to #count
    dispatch(count, 'click');
    assert.equal(tocPop.hidden, false);
    dispatch(kbdBtn, 'click');
    assert.equal(tocPop.hidden, true);
    assert.equal(count.getAttribute('aria-expanded'), 'false');
    assert.equal(kbdPop.hidden, false);
    assert.equal(kbdBtn.getAttribute('aria-expanded'), 'true');
    assert.equal(doc.activeElement, kbdPop, `${lang}: #kbd-btn focuses #kbd-pop without #count stealing focus`);

    // Opening #notes from #kbd-pop must NOT steal focus back to #kbd-btn
    doc.activeElement = notes;
    dispatch(notes, 'click');
    assert.equal(kbdPop.hidden, true);
    assert.equal(kbdBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(notesList.hidden, false);
    assert.equal(notes.getAttribute('aria-expanded'), 'true');
    assert.equal(doc.activeElement, notes, `${lang}: clicking #notes from #kbd-pop does not steal focus back`);
    dispatch(notes, 'click');
    assert.equal(notesList.hidden, true);
    assert.equal(notes.getAttribute('aria-expanded'), 'false');
    dispatch(kbdBtn, 'click');

    // #kbd-pop blocks slide keys and Escape restores #kbd-btn; `?` toggles cleanly
    for (const key of ['ArrowRight', 'ArrowLeft', 'PageDown', 'PageUp', ' ']) {
      dispatch(kbdPop, 'keydown', { key });
      assert.equal(count.textContent, '1 / 3', `${lang}: ${key} blocked while #kbd-pop open`);
    }
    dispatch(kbdPop, 'keydown', { key: 'Escape' });
    assert.equal(kbdPop.hidden, true);
    assert.equal(kbdBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(doc.activeElement, kbdBtn, `${lang}: Escape from #kbd-pop restores #kbd-btn`);

    dispatch(doc.body, 'keydown', { key: '?' });
    assert.equal(kbdPop.hidden, false);
    assert.equal(doc.activeElement, kbdPop);
    dispatch(kbdPop, 'keydown', { key: '?' });
    assert.equal(kbdPop.hidden, true);
    assert.equal(doc.activeElement, kbdBtn);

    // Selecting a TOC item navigates, updates #count aria-label, closes TOC, restores #count
    dispatch(count, 'click');
    dispatch(tocPop.querySelectorAll('.toc__item')[1], 'click');
    assert.equal(tocPop.hidden, true);
    assert.equal(count.textContent, '2 / 3');
    assert.equal(count.getAttribute('aria-label'), lang === 'en' ? 'Slide map (2 / 3)' : '全课目录（第 2 / 3 页）');
    assert.equal(doc.activeElement, count);

    // Notes disclosure: aria-expanded synced on click, outside click, TOC/kbd open, Escape + focus restore
    dispatch(notes, 'click');
    assert.equal(notesList.hidden, false);
    assert.equal(notes.getAttribute('aria-expanded'), 'true');
    doc.activeElement = theme;
    dispatch(doc.body, 'click');
    assert.equal(notesList.hidden, true);
    assert.equal(notes.getAttribute('aria-expanded'), 'false');
    assert.equal(doc.activeElement, theme, 'outside click must not steal focus back to #notes');

    for (const openKey of ['g', '?']) {
      dispatch(notes, 'click');
      assert.equal(notes.getAttribute('aria-expanded'), 'true');
      dispatch(doc.body, 'keydown', { key: openKey });
      assert.equal(notesList.hidden, true);
      assert.equal(notes.getAttribute('aria-expanded'), 'false');
      dispatch(doc.activeElement, 'keydown', { key: 'Escape' });
    }

    dispatch(notes, 'click');
    doc.activeElement = notesList;
    dispatch(notesList, 'keydown', { key: 'Escape' });
    assert.equal(notesList.hidden, true);
    assert.equal(notes.getAttribute('aria-expanded'), 'false');
    assert.equal(doc.activeElement, notes, `${lang}: Escape from inside notesList restores #notes`);

    // Escape while an overlay is open but focus moved to an external control (#theme) must NOT steal focus
    for (const [label, openFn, pop, trigger] of [
      ['notes', () => dispatch(notes, 'click'), notesList, notes],
      ['toc', () => dispatch(doc.body, 'keydown', { key: 'g' }), tocPop, count],
      ['kbd', () => dispatch(doc.body, 'keydown', { key: '?' }), kbdPop, kbdBtn],
    ]) {
      openFn();
      assert.equal(pop.hidden, false);
      doc.activeElement = theme;
      dispatch(theme, 'keydown', { key: 'Escape' });
      assert.equal(pop.hidden, true, `${lang}: Escape closes ${label}`);
      assert.equal(trigger.getAttribute('aria-expanded'), 'false', `${lang}: Escape syncs ${label} aria-expanded`);
      assert.equal(doc.activeElement, theme, `${lang}: Escape from external control keeps focus on #theme (${label})`);
    }

    // Escape when focus was lost to document.body while dialog is open still restores dialog trigger
    dispatch(doc.body, 'keydown', { key: 'g' });
    doc.activeElement = doc.body;
    dispatch(doc.body, 'keydown', { key: 'Escape' });
    assert.equal(tocPop.hidden, true);
    assert.equal(doc.activeElement, count, `${lang}: Escape with focus on body restores #count`);

    dispatch(doc.body, 'keydown', { key: '?' });
    doc.activeElement = doc.body;
    dispatch(doc.body, 'keydown', { key: 'Escape' });
    assert.equal(kbdPop.hidden, true);
    assert.equal(doc.activeElement, kbdBtn, `${lang}: Escape with focus on body restores #kbd-btn`);

    // Escape with no overlay open must not steal focus; slide nav works when overlays closed
    doc.activeElement = theme;
    dispatch(theme, 'keydown', { key: 'Escape' });
    assert.equal(doc.activeElement, theme);
    dispatch(doc.body, 'keydown', { key: 'ArrowRight' });
    assert.equal(count.textContent, '3 / 3');
  }
});
