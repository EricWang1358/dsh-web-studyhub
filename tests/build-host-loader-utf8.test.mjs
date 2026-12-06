import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import vm from 'node:vm';
import React from 'react';
import ReactDOM from 'react-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildHostClient, buildPreview, createHostLoadExpression } from '../scripts/build.mjs';
import { buildDesktopUi } from '../packages/studyhub-desktop/scripts/build-ui.mjs';
import { buildDemoClient } from '../scripts/build-demo.mjs';

const PACKAGE_ID = '@ericwang1358/dsh-daily-flashcard';
const CJK_UNICODE_ESCAPE = /\\u(?:4[eEfF][0-9a-fA-F]{2}|[5-9][0-9a-fA-F]{3})/g;

/** Count unescaped `\u4e00`–`\u9fff` sequences inside JS string/template literals (ignoring regex literals like `/[\u4e00-\u9fff]/` and escaped `\\u4e00`). */
function countStringCjkEscapes(source) {
  let count = 0;
  let i = 0;
  const n = source.length;
  let prevToken = '';
  const regexAllowedAfter = ch => ch === '' || '=(,:;[!&|?{}>+-*%^~'.includes(ch);

  const countInLiteral = (start, end) => {
    const body = source.slice(start, end);
    for (const match of body.matchAll(CJK_UNICODE_ESCAPE)) {
      let backslashes = 0;
      for (let k = match.index - 1; k >= 0 && body[k] === '\\'; k -= 1) backslashes += 1;
      if (backslashes % 2 === 0) count += 1;
    }
  };

  while (i < n) {
    const ch = source[i];
    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < n && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i + 1;
      i += 1;
      while (i < n && source[i] !== quote && source[i] !== '\n') i += source[i] === '\\' ? 2 : 1;
      countInLiteral(start, i);
      if (i < n && source[i] === quote) i += 1;
      prevToken = quote;
      continue;
    }
    if (ch === '`') {
      const start = i + 1;
      i += 1;
      while (i < n && source[i] !== '`') i += source[i] === '\\' ? 2 : 1;
      countInLiteral(start, i);
      if (i < n && source[i] === '`') i += 1;
      prevToken = '`';
      continue;
    }
    if (ch === '/' && regexAllowedAfter(prevToken)) {
      i += 1;
      let inClass = false;
      while (i < n && (inClass || source[i] !== '/') && source[i] !== '\n') {
        if (source[i] === '\\') { i += 2; continue; }
        if (source[i] === '[') inClass = true;
        else if (source[i] === ']') inClass = false;
        i += 1;
      }
      if (i < n && source[i] === '/') i += 1;
      prevToken = '/';
      continue;
    }
    if (!/\s/.test(ch)) prevToken = ch;
    i += 1;
  }
  return count;
}

function staticImportsOf(outputs, name) {
  return (outputs.get(name)?.imports || [])
    .filter(edge => !edge.external && edge.kind === 'import-statement')
    .map(edge => basename(edge.path));
}

function computeStaticClosure(outputs, entry) {
  const seen = new Set();
  const stack = [entry];
  while (stack.length) {
    const current = stack.pop();
    if (seen.has(current)) continue;
    seen.add(current);
    for (const dep of staticImportsOf(outputs, current)) stack.push(dep);
  }
  return seen;
}

function computeDepthWaves(outputs, entry) {
  const memo = new Map();
  const depthOf = current => {
    if (memo.has(current)) return memo.get(current);
    const depth = Math.max(-1, ...staticImportsOf(outputs, current).map(depthOf)) + 1;
    memo.set(current, depth);
    return depth;
  };
  return depthOf(entry);
}

test('createHostLoadExpression subtracts caller static closure, simplifies single/zero-dep waves, keeps client.js empty prior, handles diamonds in O(V+E), and throws on cycles', () => {
  const graph = new Map([
    ['client.js', ['client.runtime.js']],
    ['client.runtime.js', []],
    ['client.shared.js', ['client.runtime.js']],
    ['client.caller.js', ['client.shared.js']],
    ['client.leaf.js', ['client.shared.js']],
    ['client.peer-a.js', ['client.leaf.js']],
    ['client.peer-b.js', ['client.leaf.js', 'client.shared.js']],
    ['client.feature.js', ['client.peer-a.js', 'client.peer-b.js']],
    ['client.zero-extra.js', ['client.shared.js', 'client.runtime.js']],
  ]);
  const loadExpression = createHostLoadExpression(name => graph.get(name) || []);

  // Caller already has client.shared.js and client.runtime.js in its static closure:
  // client.zero-extra.js has zero unloaded prerequisites -> direct require.async without Promise.resolve().
  assert.equal(
    loadExpression('client.zero-extra.js', 'client.caller.js'),
    'require.async("./client.zero-extra.js")',
  );

  // client.feature.js needs leaf (single-item wave, no Promise.all) -> [peer-a, peer-b] (Promise.all) -> feature.
  assert.equal(
    loadExpression('client.feature.js', 'client.caller.js'),
    'require.async("./client.leaf.js").then(()=>Promise.all([require.async("./client.peer-a.js"),require.async("./client.peer-b.js")])).then(()=>require.async("./client.feature.js"))',
  );

  // client.js strips side-effect runtime helper imports before wrapping, so it must NOT subtract client.runtime.js!
  assert.equal(
    loadExpression('client.zero-extra.js', 'client.js'),
    'require.async("./client.runtime.js").then(()=>require.async("./client.shared.js")).then(()=>require.async("./client.zero-extra.js"))',
  );

  // 30-layer diamond DAG (2^30 paths): linear memoized traversal finishes immediately with exact 30 waves.
  const diamond = new Map([['client.d0.js', []]]);
  for (let i = 1; i <= 30; i += 1) {
    const prev = `client.d${i - 1}.js`;
    const left = `client.l${i}.js`;
    const right = `client.r${i}.js`;
    diamond.set(left, [prev]);
    diamond.set(right, [prev]);
    diamond.set(`client.d${i}.js`, [left, right]);
  }
  const diamondLoad = createHostLoadExpression(name => diamond.get(name) || []);
  const diamondExpr = diamondLoad('client.d30.js', 'client.js');
  assert.ok(diamondExpr.startsWith('require.async("./client.d0.js").then(()=>Promise.all([require.async("./client.l1.js"),require.async("./client.r1.js")]))'));
  assert.ok(diamondExpr.endsWith('.then(()=>require.async("./client.d30.js"))'));
  assert.equal((diamondExpr.match(/require\.async\(/g) || []).length, 91, 'each unique diamond node appears exactly once');

  // Cycle detection still fires even with memoization enabled.
  const cyclic = new Map([
    ['client.entry.js', ['client.a.js']],
    ['client.a.js', ['client.b.js']],
    ['client.b.js', ['client.a.js']],
  ]);
  const cyclicLoad = createHostLoadExpression(name => cyclic.get(name) || []);
  assert.throws(() => cyclicLoad('client.entry.js', 'client.js'), /Client static module cycle at client\.a\.js/);
});

test('all three build targets (DSH Host + Preview, Desktop UI, Static Demo) emit raw UTF-8 with zero CJK \\uXXXX string escapes', async t => {
  const desktopDir = await mkdtemp(join(tmpdir(), 'studyhub-utf8-desktop-'));
  const demoDir = await mkdtemp(join(tmpdir(), 'studyhub-utf8-demo-'));
  t.after(() => Promise.all([
    rm(desktopDir, { recursive: true, force: true }),
    rm(demoDir, { recursive: true, force: true }),
  ]));

  const [host, preview, desktopSummary, demo] = await Promise.all([
    buildHostClient({ write: false }),
    buildPreview({ write: false, production: true }),
    buildDesktopUi({ outdir: desktopDir, production: true }),
    buildDemoClient({ outdir: demoDir, write: false }),
  ]);

  const targets = [
    {
      label: 'DSH Host',
      jsFiles: host.outputFiles.map(file => ({ name: basename(file.path), text: file.text })),
    },
    {
      label: 'Preview',
      jsFiles: preview.outputFiles
        .filter(file => file.path.endsWith('.js'))
        .map(file => ({ name: basename(file.path), text: file.text })),
    },
    {
      label: 'Desktop UI',
      jsFiles: await Promise.all(
        desktopSummary
          .filter(item => item.relPath.endsWith('.js'))
          .map(async item => ({ name: item.relPath, text: await readFile(join(desktopDir, item.relPath), 'utf8') })),
      ),
    },
    {
      label: 'Static Demo',
      jsFiles: demo.outputFiles
        .filter(file => file.path.endsWith('.js'))
        .map(file => ({ name: basename(file.path), text: file.text })),
    },
  ];

  for (const target of targets) {
    assert.ok(target.jsFiles.length > 0, `${target.label} emitted JS files`);
    const offenders = [];
    let hasRawChineseUi = false;
    for (const file of target.jsFiles) {
      const escaped = countStringCjkEscapes(file.text);
      if (escaped > 0) offenders.push(`${file.name} (${escaped})`);
      if (/学习|复习/.test(file.text)) hasRawChineseUi = true;
    }
    assert.deepEqual(offenders, [], `${target.label} must emit zero \\u4e00-\\u9fff escapes in JS strings`);
    assert.equal(hasRawChineseUi, true, `${target.label} emits raw UTF-8 Chinese UI strings directly`);
  }
});

function referencedAsyncChunks(text) {
  const refs = new Set();
  for (const match of text.matchAll(/require\.async\("\.\/(client\.[^"]+\.js)"\)/g)) {
    refs.add(match[1]);
  }
  const tableMatch = text.match(/var __dshC=(\[[^\]]+\])/);
  if (tableMatch) {
    for (const shortName of JSON.parse(tableMatch[1])) {
      refs.add(`client.${shortName}.js`);
    }
  }
  return refs;
}

test('DSH host build subtracts caller static closures, keeps workspace require.async < 250 within 6 waves, and materializes lazy chunks and UTF-8 Chinese strings in window.__ModuleLoader__', async () => {
  const result = await buildHostClient({ write: false });
  const files = new Map(result.outputFiles.map(file => [basename(file.path), file.text]));
  const outputs = new Map(Object.entries(result.metafile.outputs).map(([path, record]) => [basename(path), record]));

  const workspaceName = [...outputs].find(([, record]) => record.entryPoint === 'ui/host/workspace.jsx')?.[0];
  assert.ok(workspaceName, 'workspace entry chunk exists');
  const workspaceClosure = computeStaticClosure(outputs, workspaceName);
  const workspaceWaves = computeDepthWaves(outputs, workspaceName);
  assert.ok(workspaceWaves <= 6, `workspace dependency waves stayed <= 6 (got ${workspaceWaves})`);

  // Regression guard (#2276): tiny pure helpers (resumableRunForStart/sameScope, gateTitle, runSummary)
  // must stay decoupled from heavy UI chunks so esbuild does not re-introduce depth-6 shared chunks.
  const chunkOfInput = suffix => [...outputs].find(([, record]) => Object.keys(record.inputs).includes(suffix))?.[0];
  assert.equal(
    chunkOfInput('ui/app/use-intents.js'),
    workspaceName,
    'ui/app/use-intents.js stays in the workspace chunk instead of splitting into a depth-6 shared chunk with LazyDialogs',
  );
  const coverageTopUpChunk = chunkOfInput('ui/coverage/CoverageTopUp.jsx');
  const modelSetupGateChunk = chunkOfInput('ui/ModelSetupGate.jsx');
  assert.ok(coverageTopUpChunk && modelSetupGateChunk, 'CoverageTopUp and ModelSetupGate chunks exist');
  assert.equal(
    staticImportsOf(outputs, coverageTopUpChunk).includes(modelSetupGateChunk),
    false,
    'CoverageTopUp chunk must not statically import ModelSetupGate chunk just for gateTitle',
  );
  const runPanelChunk = chunkOfInput('ui/coverage/RunPanel.jsx');
  assert.ok(runPanelChunk, 'RunPanel chunk exists');
  assert.equal(
    workspaceClosure.has(runPanelChunk),
    false,
    'RunPanel must stay out of the workspace static closure when HomeActivity only reads runSummary',
  );

  // Guardrail 1: no non-entry chunk may schedule a prerequisite chunk already in its own static closure
  // (checked across both inline require.async("./...") calls and chunk-local __dshC wave tables).
  const redundantCalls = [];
  for (const [name, text] of files) {
    if (name === 'client.js') continue;
    const prior = computeStaticClosure(outputs, name);
    const dynamicTargets = new Set(
      (outputs.get(name)?.imports || [])
        .filter(edge => !edge.external && edge.kind === 'dynamic-import')
        .map(edge => basename(edge.path)),
    );
    for (const dep of referencedAsyncChunks(text)) {
      if (prior.has(dep) && !dynamicTargets.has(dep)) {
        redundantCalls.push(`${name} -> ${dep}`);
      }
    }
  }
  assert.deepEqual(redundantCalls, [], 'non-entry chunks must never schedule prerequisite chunks already in their static closure');

  // Guardrail 2: total require.async() calls across the workspace static closure dropped from 3,305 to < 250.
  let workspaceReqAsyncCount = 0;
  for (const name of workspaceClosure) {
    workspaceReqAsyncCount += (files.get(name).match(/require\.async\(/g) || []).length;
  }
  assert.ok(
    workspaceReqAsyncCount < 250,
    `workspace static closure require.async() count must be < 250 (got ${workspaceReqAsyncCount})`,
  );

  // Guardrail 3: client.js keeps empty prior and still preloads every static dependency of client.workspace.
  const clientJs = files.get('client.js');
  const clientAsyncRefs = referencedAsyncChunks(clientJs);
  for (const dep of workspaceClosure) {
    assert.ok(
      clientAsyncRefs.has(dep),
      `client.js must preload workspace static dependency ${dep}`,
    );
  }

  // Runtime verification: materialize client.js -> client.workspace -> lazy views + english-catalogue in VM.
  const factories = new Map();
  const cache = new Map();
  const lazyLoads = [];
  let captureEffects = null;
  const hostReact = new Proxy(React, {
    get(target, key) {
      if (key === 'lazy') return load => { lazyLoads.push(load); return target.lazy(load); };
      if (key === 'useEffect' && captureEffects) return fn => { captureEffects.push(fn); };
      return Reflect.get(target, key);
    },
  });
  const slots = [];
  const previews = [];
  const effects = [];
  const browser = {
    addEventListener() {},
    removeEventListener() {},
    document: {
      compatMode: 'CSS1Compat',
      documentElement: { style: {} },
      createElement: () => ({ style: {}, remove() {} }),
      head: { append() {}, appendChild() {} },
    },
  };
  const context = vm.createContext({
    window: browser,
    document: browser.document,
    console,
    TextDecoder,
    TextEncoder,
    URL,
    navigator: { platform: 'Linux', userAgent: 'test', language: 'zh-CN', languages: ['zh-CN'] },
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval() {},
  });
  browser.__ModuleLoader__ = {
    load({ id, chunk, factory }) {
      assert.equal(id, PACKAGE_ID);
      const key = chunk ? `${id}/${chunk}` : id;
      assert.equal(factories.has(key), false, `duplicate registration for ${key}`);
      factories.set(key, factory);
    },
  };
  async function asyncModule(spec) {
    assert.match(spec, /^\.\/client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/);
    const name = spec.slice(2);
    const key = `${PACKAGE_ID}/${name}`;
    if (!factories.has(key)) {
      assert.ok(files.has(name), `missing emitted chunk ${name}`);
      vm.runInContext(files.get(name), context, { filename: name });
    }
    return materialize(key);
  }
  function materialize(id) {
    if (id === 'react') return hostReact;
    if (id === 'react-dom') return ReactDOM;
    if (cache.has(id)) return cache.get(id);
    assert.ok(factories.has(id), `missing preloaded module ${id}`);
    const require = spec => materialize(spec);
    require.async = asyncModule;
    const exports = factories.get(id)(require);
    cache.set(id, exports);
    return exports;
  }

  vm.runInContext(clientJs, context, { filename: 'client.js' });
  const entry = materialize(PACKAGE_ID);
  const dictionaries = {};
  const ctx = {
    get: () => undefined,
    effect(fn, label) { effects.push(label); fn(); },
    locale: {
      register(ns, dict) { dictionaries[ns] = dict; return () => {}; },
      bind: ns => key => dictionaries[ns]?.zh?.[key] ?? key,
    },
    slots: {
      inject: (_name, fn) => fn(),
      register: (descriptor, component) => { slots.push({ descriptor, component }); return () => {}; },
    },
    sidebarRightTabs: { register: () => () => {} },
    documentPreviews: { register: def => { previews.push(def); return () => {}; } },
    inject: (_services, fn) => fn(ctx),
  };
  await entry.apply(ctx);
  assert.equal(previews[0]?.title(), '学习 HTML', 'UTF-8 Chinese title executes cleanly from client.js');

  captureEffects = [];
  renderToStaticMarkup(React.createElement(slots.find(slot => slot.descriptor.id === 'study-workspace').component, {
    sessionId: 's',
    openView() {},
  }));
  const mountEffects = captureEffects;
  captureEffects = null;
  for (const runEffect of mountEffects) runEffect();
  for (let tick = 0; tick < 40 && !effects.includes('study conversation panel bridge'); tick += 1) {
    await new Promise(resolve => setImmediate(resolve));
  }
  assert.ok(effects.includes('study conversation panel bridge'), 'workspace chunk materialized via client.js loadExpression');
  assert.ok(lazyLoads.length >= 20, `workspace registered lazy feature loaders (got ${lazyLoads.length})`);

  // Execute every React.lazy loader registered by the workspace (whose loadExpressions subtracted workspace's static closure).
  for (let loaded = 0; loaded < lazyLoads.length;) {
    const batch = lazyLoads.slice(loaded);
    loaded = lazyLoads.length;
    await Promise.all(batch.map(load => load()));
  }

  // Also execute the real emitted dynamic import chain for english-catalogue (UTF-8 Chinese keys -> English values).
  const englishName = [...outputs].find(([, record]) => Object.keys(record.inputs).some(input => /english-catalogue\.js$/.test(input)))?.[0];
  assert.ok(englishName, 'english-catalogue chunk exists');
  const i18nCaller = [...files.entries()].find(([name, text]) => name !== 'client.js' && referencedAsyncChunks(text).has(englishName));
  assert.ok(i18nCaller, 'an emitted chunk dynamically imports english-catalogue');
  const englishMod = await asyncModule(`./${englishName}`);
  assert.ok(englishMod.ENGLISH_SOURCES && typeof englishMod.ENGLISH_SOURCES === 'object', 'ENGLISH_SOURCES materialized');
  const mergedCatalogue = Object.assign({}, ...Object.values(englishMod.ENGLISH_SOURCES));
  const sampleChineseKeys = Object.keys(mergedCatalogue).filter(key => /[\u4e00-\u9fff]/.test(key));
  assert.ok(sampleChineseKeys.length > 500, `ENGLISH_SOURCES preserves UTF-8 Chinese source keys (got ${sampleChineseKeys.length})`);
  assert.equal(mergedCatalogue['复习'], 'Review', 'UTF-8 Chinese key round-trips cleanly to English');
});
