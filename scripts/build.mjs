import { build, transform } from 'esbuild';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { hostReact, shimJsxRuntime } from './host-react.mjs';
import { productionLogStripOptions } from './production-log-strip.mjs';
import { uiBuildDefine } from './ui-build-marker.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const packageId = '@ericwang1358/dsh-daily-flashcard';
const chunkName = /^client\.[A-Za-z0-9][A-Za-z0-9._-]*\.js$/;
const readPackageVersion = async () => JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8')).version;
export const buildCacheDir = resolve(root, 'node_modules', '.cache', 'studyhub-tests', 'bundles');
const cacheEnabled = () => process.env.STUDY_BUILD_CACHE !== '0';

export const UI_MODULE_EXTRA_FILES = ['tests/helpers/ui-module.mjs', 'tests/helpers/native-selects.mjs', 'tests/helpers/native-select-stub.jsx'];

/** One walk of ui/ and lib/: the hash of every source file that can affect UI/client bundles (emitted lib/client*.js chunks left out), still
 *  open so that more files can be added to a copy of it, and the files of lib/ it met (paths relative to lib/). */
async function scanSources(base) {
  const hash = createHash('sha256');
  const libFiles = [], libDir = resolve(base, 'lib');
  async function walk(dir, topLib = false) {
    const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (topLib && (entry.name === 'client.js' || chunkName.test(entry.name))) continue;
      const full = resolve(dir, entry.name);
      if (entry.isDirectory()) await walk(full, false);
      else if (entry.isFile()) {
        await hashFile(hash, base, full);
        if (full.startsWith(libDir + sep)) libFiles.push(relative(libDir, full).split(sep).join('/'));
      }
    }
  }
  await walk(resolve(base, 'ui'), false);
  await walk(libDir, true);
  for (const file of ['scripts/build.mjs', 'scripts/host-react.mjs', 'scripts/production-log-strip.mjs', 'scripts/ui-build-marker.mjs', 'package.json', 'package-lock.json']) {
    await hashFile(hash, base, resolve(base, file), { optional: true });
  }
  return { hash, libFiles };
}

async function hashFile(hash, base, full, { optional = false } = {}) {
  const info = await stat(full, { bigint: true }).catch(error => { if (optional) return null; throw error; });
  if (info) hash.update(`${relative(base, full).split(sep).join('/')}\0${info.size}\0${info.mtimeNs}\n`);
}

async function digestWith(scanned, base, extraFiles) {
  const hash = scanned.copy();
  for (const file of extraFiles) await hashFile(hash, base, resolve(base, file), { optional: true });
  return hash.digest('hex').slice(0, 32);
}

/** Fast nanosecond-resolution fingerprint of every source file that can affect UI/client bundles, excluding emitted lib/client*.js chunks. */
export async function sourceTreeDigest(extraFiles = []) {
  if (!extraFiles.length && process.env.STUDY_SOURCE_TREE_DIGEST) return process.env.STUDY_SOURCE_TREE_DIGEST;
  return digestWith((await scanSources(root)).hash, root, extraFiles);
}

/** Both cache keys of a test run from one walk: `source` is sourceTreeDigest() and `ui` is sourceTreeDigest(UI_MODULE_EXTRA_FILES). */
export async function sourceTreeDigests({ base = root } = {}) {
  const { hash, libFiles } = await scanSources(base);
  const [source, ui] = await Promise.all([digestWith(hash, base, []), digestWith(hash, base, UI_MODULE_EXTRA_FILES)]);
  return { source, ui, libFiles };
}

export async function writeCacheAtomically(file, contents) {
  await mkdir(resolve(file, '..'), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(tmp, contents, 'utf8');
  await rename(tmp, file).catch(async () => { await rm(tmp, { force: true }).catch(() => {}); });
}

/** The English catalogue on demand (#563, #1997). Chinese is the source language, so a Chinese interface needs none of ui/locales/en*.json nor
 * lib/application-messages*.js (about 1.15 MB). In the host build the static imports from ui/ that reach ui/english-catalogue.js or
 * lib/contracts/application-messages.js get tiny pass-through stubs instead; ui/i18n.js's dynamic import of ui/english-catalogue.js then brings the
 * catalogue and lib/application-messages.js together in one chunk when the interface is English. Node, tests and preview keep ordinary imports. */
const uiDir = resolve(root, 'ui');
const englishCatalogue = resolve(root, 'ui/english-catalogue.js'), i18nModule = resolve(root, 'ui/i18n.js');
const appMessages = resolve(root, 'lib/contracts/application-messages.js');
export const englishOnDemand = {
  name: 'english-on-demand',
  setup(build) {
    build.onResolve({ filter: /(?:english-catalogue|application-messages)\.js$/ }, args => {
      if (args.kind !== 'import-statement') return undefined;
      const target = resolve(args.resolveDir, args.path);
      if (args.importer === i18nModule && target === englishCatalogue) return { path: 'ui/english-catalogue.js', namespace: 'english-on-demand' };
      if (args.importer.startsWith(uiDir + sep) && args.importer !== englishCatalogue && target === appMessages)
        return { path: 'lib/contracts/application-messages.js', namespace: 'english-on-demand' };
      return undefined;
    });
    build.onLoad({ filter: /.*/, namespace: 'english-on-demand' }, args => ({
      loader: 'js',
      contents: args.path === 'ui/english-catalogue.js'
        ? 'export const ENGLISH_SOURCES = null;\n'
        : 'let localizer = (value) => value;\nexport function installEnglishAppMessages(_table, fn) { if (typeof fn === "function") localizer = fn; }\nexport function localizeAppMessage(value, language = "en") { return language === "en" ? localizer(value, language) : value; }\n',
    }));
  },
};

/** A stylesheet as the client ships it: without its comments and layout white space. esbuild's own CSS parser reads it, so comment marks inside strings and
 * url()s are left alone, and a /*! licence comment stays. tests/shipped-css-same-rules-browser.test.mjs checks that the browser reads the same rules. */
export async function stylesheetText(source, file) {
  const { code, warnings } = await transform(source, { loader: 'css', minifyWhitespace: true, sourcefile: file });
  // A stylesheet the parser does not fully understand might not come out as it went in: stop the build instead of shipping it.
  if (warnings.length) throw new Error(`${file}: ${warnings.map(warning => warning.text).join('; ')}`);
  return code;
}

/** The DSH client and the desktop app import stylesheets as strings and put them in <style> elements, where nothing else minifies them: the comments alone
 * were 223 KB of the source, most of it in the first load. */
export const stylesheetsAsText = {
  name: 'stylesheets-as-text',
  setup(build) {
    build.onLoad({ filter: /\.css$/ }, async args => ({ loader: 'text', contents: await stylesheetText(await readFile(args.path, 'utf8'), args.path), watchFiles: [args.path] }));
  },
};

/* Inline browserStorage from ui/storage.js and logError from ui/diagnostic-log.js into client.js (#630, #115, #2005)
   so ui/host.jsx uses the single shared UI helpers without creating a shared static chunk import on client.js. */
const hostEntry = resolve(root, 'ui/host.jsx');
const hostInlineModules = new Map([
  ['./storage.js', resolve(root, 'ui/storage.js')],
  ['./diagnostic-log.js', resolve(root, 'ui/diagnostic-log.js')],
]);
const entryStorageInline = {
  name: 'entry-storage-inline',
  setup(build) {
    build.onResolve({ filter: /^\.\/(?:storage|diagnostic-log)\.js$/ }, args => {
      const target = hostInlineModules.get(args.path);
      return args.importer === hostEntry && target && resolve(args.resolveDir, args.path) === target
        ? { path: target, namespace: 'entry-storage-inline' }
        : undefined;
    });
    build.onLoad({ filter: /.*/, namespace: 'entry-storage-inline' }, async args => ({
      loader: 'js', resolveDir: resolve(root, 'ui'), contents: await readFile(args.path, 'utf8'),
    }));
  },
};

/* Inline small browser-safe utilities per importer in the host build so esbuild does not split
   a shared leaf chunk that adds a load wave. Short-text lists use only the same shared primitives. */
const hostInlineUtilities = new Set(['lib/shared/primitives.js', 'lib/short-text-list.js'].map(file => resolve(root, file)));
const sharedPrimitivesInline = {
  name: 'shared-primitives-inline',
  setup(build) {
    build.onResolve({ filter: /(?:^|\/)(?:shared\/primitives|short-text-list)\.js$/ }, args => {
      if (args.kind !== 'import-statement') return undefined;
      const target = resolve(args.resolveDir, args.path);
      if (!hostInlineUtilities.has(target)) return undefined;
      return {
        path: `${target}?from=${encodeURIComponent(relative(root, args.importer).split(sep).join('/'))}`,
        namespace: 'shared-primitives-inline',
      };
    });
    build.onLoad({ filter: /.*/, namespace: 'shared-primitives-inline' }, async args => {
      const target = args.path.split('?from=')[0];
      return {
        loader: 'js', resolveDir: resolve(target, '..'),
        contents: await readFile(target, 'utf8'), watchFiles: [target],
      };
    });
  },
};

async function flushHostClient(outdir, outputFiles) {
  await mkdir(outdir, { recursive: true });
  // Remove only this build's obsolete hashed modules; backend files share lib.
  const current = new Set(outputFiles.map(file => basename(file.path)));
  for (const name of await readdir(outdir)) {
    if (chunkName.test(name) && !current.has(name)) await rm(resolve(outdir, name));
  }
  await Promise.all(outputFiles.map(file => writeFile(file.path, file.contents)));
}

const DYNAMIC_CLIENT_IMPORT = /import\("\.\/(client\.[^"]+\.js)"\)/g;

/** Compute topological `require.async` dependency waves for `target` invoked from `caller`.
 * Subtracts `caller`'s static dependency closure (keeping an empty prior for `client.js`,
 * which strips side-effect runtime helper imports), memoizes DAG depth while preserving
 * cycle detection, and returns an array of waves ending with `[target]`. */
function createHostWavePlanner(staticImportsOf) {
  const closures = new Map();
  function staticClosure(name, open = new Set()) {
    if (closures.has(name)) return closures.get(name);
    if (open.has(name)) throw new Error(`Client static module cycle at ${name}`);
    const next = new Set([...open, name]);
    const reached = new Set([name]);
    for (const dependency of staticImportsOf(name)) {
      for (const item of staticClosure(dependency, next)) reached.add(item);
    }
    closures.set(name, reached);
    return reached;
  }
  return function planWaves(target, caller = 'client.js') {
    const alreadyLoaded = caller && caller !== 'client.js' ? staticClosure(caller) : new Set();
    const levels = new Map();
    function visit(current, open = new Set()) {
      if (open.has(current)) throw new Error(`Client static module cycle at ${current}`);
      if (current !== target && alreadyLoaded.has(current)) return -1;
      if (levels.has(current)) return levels.get(current);
      const next = new Set([...open, current]);
      const depth = Math.max(-1, ...staticImportsOf(current).map(dependency => visit(dependency, next))) + 1;
      levels.set(current, depth);
      return depth;
    }
    const targetDepth = visit(target);
    const waves = [];
    for (let depth = 0; depth < targetDepth; depth++) {
      waves.push([...levels].filter(([, value]) => value === depth).map(([file]) => file));
    }
    waves.push([target]);
    return waves;
  };
}

function formatInlineWaves(waves) {
  const load = file => `require.async(${JSON.stringify(`./${file}`)})`;
  if (waves.length === 1) return load(waves[0][0]);
  let expression = '';
  for (const wave of waves) {
    const step = wave.length === 1 ? load(wave[0]) : `Promise.all([${wave.map(load).join(',')}])`;
    expression = expression ? `${expression}.then(()=>${step})` : step;
  }
  return expression;
}

/** Build a DSH `require.async` loader expression for `target` invoked from `caller`. */
export function createHostLoadExpression(staticImportsOf) {
  const planWaves = createHostWavePlanner(staticImportsOf);
  return (target, caller = 'client.js') => formatInlineWaves(planWaves(target, caller));
}

/** Rewrite dynamic `import("./client.*.js")` calls in one compiled DSH chunk.
 * Uses inline `require.async` expressions for small/single-import chunks and automatically
 * switches to a chunk-local indexed wave table when deduplicating repeated chunk names shrinks output. */
function rewriteHostDynamicImports(code, caller, planWaves) {
  if (!code.includes('import("./client.')) return { preamble: '', code };
  const planned = new Map();
  const getWaves = target => {
    if (!planned.has(target)) planned.set(target, planWaves(target, caller));
    return planned.get(target);
  };
  const inlineCode = code.replace(DYNAMIC_CLIENT_IMPORT, (_match, dep) => formatInlineWaves(getWaves(dep)));
  if (!planned.size) return { preamble: '', code: inlineCode };

  const chunkNames = [];
  const indexOf = file => {
    const short = file.slice('client.'.length, -'.js'.length);
    let idx = chunkNames.indexOf(short);
    if (idx === -1) { idx = chunkNames.length; chunkNames.push(short); }
    return idx;
  };
  let usesWaveRunner = false;
  const compactByTarget = new Map();
  for (const [target, waves] of planned) {
    if (waves.length === 1) {
      compactByTarget.set(target, `__dshA(${indexOf(target)})`);
    } else {
      usesWaveRunner = true;
      const encoded = waves.map(wave => (wave.length === 1 ? indexOf(wave[0]) : wave.map(indexOf)));
      compactByTarget.set(target, `__dshL(${JSON.stringify(encoded)})`);
    }
  }
  const compactCode = code.replace(DYNAMIC_CLIENT_IMPORT, (_match, dep) => compactByTarget.get(dep));
  const preamble = usesWaveRunner
    ? `var __dshC=${JSON.stringify(chunkNames)},__dshA=i=>require.async("./client."+__dshC[i]+".js"),__dshG=g=>Array.isArray(g)?Promise.all(g.map(__dshA)):__dshA(g),__dshL=w=>w.slice(1).reduce((p,g)=>p.then(()=>__dshG(g)),__dshG(w[0]));\n`
    : `var __dshC=${JSON.stringify(chunkNames)},__dshA=i=>require.async("./client."+__dshC[i]+".js");\n`;
  if (preamble.length + compactCode.length < inlineCode.length) return { preamble, code: compactCode };
  return { preamble: '', code: inlineCode };
}

/** Emit real ES module boundaries as DSH's package-local classic factories.
 * DSH serves sibling client.*.js files and supplies require.async('./client.*.js').
 * Its require is synchronous, so static dependencies must arrive before the
 * requested factory materializes. Shared chunks keep React and UI state single.
 */
export async function buildHostClient({ outdir = resolve(root, 'lib'), write = true } = {}) {
  const targetDir = resolve(outdir);
  const outKey = createHash('sha256').update(relative(root, targetDir).split(sep).join('/')).digest('hex').slice(0, 12);
  const cacheFile = cacheEnabled() ? resolve(buildCacheDir, `host-${outKey}-${await sourceTreeDigest()}.json`) : null;
  if (cacheFile) {
    const cached = await readFile(cacheFile, 'utf8').then(JSON.parse, () => null);
    if (cached?.metafile && Array.isArray(cached.files)) {
      const outputFiles = cached.files.map(({ name, text }) => ({ path: resolve(targetDir, name), text, contents: Buffer.from(text) }));
      if (write) await flushHostClient(targetDir, outputFiles);
      return { errors: [], warnings: [], metafile: cached.metafile, outputFiles };
    }
  }
  const version = await readPackageVersion();
  const result = await build({
    absWorkingDir: root, entryPoints: { client: 'ui/host.jsx' }, outdir: targetDir,
    chunkNames: 'client.[name]-[hash]', bundle: true, splitting: true,
    write: false, metafile: true, format: 'esm', platform: 'browser', charset: 'utf8',
    plugins: [hostReact, englishOnDemand, entryStorageInline, sharedPrimitivesInline, stylesheetsAsText], jsx: 'transform',
    define: uiBuildDefine(version),
    ...productionLogStripOptions(true),
    minify: true, logLevel: 'silent',
  });
  const outputs = new Map(Object.entries(result.metafile.outputs).map(([path, output]) => [basename(path), output]));
  const staticImports = name => outputs.get(name).imports
    .filter(edge => !edge.external && edge.kind === 'import-statement').map(edge => basename(edge.path));
  // Group shared dependencies by depth: unrelated files arrive in parallel,
  // while a factory's own synchronous imports are already registered.
  const planWaves = createHostWavePlanner(staticImports);
  // esbuild emits a side-effect-only import of its shared runtime helpers in
  // every entry, even this entry which uses none. They have no authored inputs;
  // their consumers load them through the normal shared dependency graph.
  for (const dependency of staticImports('client.js')) {
    if (Object.keys(outputs.get(dependency).inputs).length)
      throw new Error('Classic entry must expose apply without synchronous chunk imports');
  }
  result.outputFiles = await Promise.all(result.outputFiles.map(async file => {
    const name = basename(file.path);
    if (name !== 'client.js' && !chunkName.test(name)) throw new Error(`Unsupported DSH chunk name ${name}`);
    const source = name === 'client.js' ? file.text.replace(/import"\.\/client\.[^"]+\.js";/g, '') : file.text;
    const compiled = await transform(source, { format: 'cjs', minify: true, platform: 'browser', charset: 'utf8' });
    const withStaticRequires = compiled.code
      .replace(/require\("\.\/(client\.[^"]+\.js)"\)/g, (_match, dependency) => `require(${JSON.stringify(`${packageId}/${dependency}`)})`);
    const { preamble, code } = rewriteHostDynamicImports(withStaticRequires, name, planWaves);
    const registration = { id: packageId, ...(name === 'client.js' ? {} : { chunk: name }) };
    const text = `// Generated by scripts/build.mjs from ui modules.\nwindow.__ModuleLoader__.load({...${JSON.stringify(registration)},factory:function(require){var module={exports:{}};var exports=module.exports;\n${preamble}${code}\nreturn module.exports;}});\n`;
    return { path: file.path, text, contents: Buffer.from(text) };
  }));
  if (cacheFile) {
    await writeCacheAtomically(cacheFile, JSON.stringify({
      metafile: result.metafile,
      files: result.outputFiles.map(file => ({ name: basename(file.path), text: file.text })),
    })).catch(() => {});
  }
  if (write) await flushHostClient(targetDir, result.outputFiles);
  return result;
}

/** `production`: minified with React's production build, the way the shipped client modules are built. The default stays the readable development build the journeys debug against; `readable` keeps the names of a production build (React's production code, not minified), for a CPU profile a person can read; speed is measured with `production` (scripts/qa/ui-motion.mjs --production). */
export async function buildPreview({ outdir = resolve(root, 'dist'), write = true, production = false, readable = false, sourceDigest } = {}) {
  const targetDir = resolve(outdir);
  // The full test runner prepares one development preview for this source revision. Copy the actual files so each
  // browser fixture owns its outputs and avoids decoding and re-encoding the same multi-megabyte JSON bundle.
  const prepared = process.env.STUDY_TEST_PREVIEW_DIR;
  if (cacheEnabled() && write && !production && prepared && basename(prepared) === process.env.STUDY_SOURCE_TREE_DIGEST) {
    const names = await readdir(prepared).catch(() => []);
    if (names.length) {
      await mkdir(targetDir, { recursive: true });
      await Promise.all(names.map(name => copyFile(resolve(prepared, name), resolve(targetDir, name))));
      return { errors: [], warnings: [] };
    }
  }
  const cacheFile = cacheEnabled() ? resolve(buildCacheDir, `preview-${production ? (readable ? 'prod-readable' : 'prod') : 'dev'}-${sourceDigest || await sourceTreeDigest()}.json`) : null;
  let files = cacheFile ? await readFile(cacheFile, 'utf8').then(JSON.parse, () => null) : null;
  if (!Array.isArray(files)) {
    // The local preview server exposes app.js/app.css only. Its single IIFE
    // includes the same authored lazy boundaries without extra HTTP resources.
    const version = await readPackageVersion();
    const built = await build({
      absWorkingDir: root, entryPoints: ['ui/dev.jsx'], plugins: [shimJsxRuntime],
      bundle: true, outdir: targetDir, write: false, entryNames: 'app', platform: 'browser',
      format: 'iife', charset: 'utf8', loader: { '.css': 'css' }, minify: production && !readable,
      ...productionLogStripOptions(production),
      define: { ...uiBuildDefine(version), ...(production ? { 'process.env.NODE_ENV': '"production"' } : {}) },
    });
    files = built.outputFiles.map(file => ({ name: basename(file.path), text: file.text }));
    if (cacheFile) await writeCacheAtomically(cacheFile, JSON.stringify(files)).catch(() => {});
  }
  if (write) {
    await mkdir(targetDir, { recursive: true });
    await Promise.all(files.map(({ name, text }) => writeFile(resolve(targetDir, name), text)));
    return { errors: [], warnings: [] };
  }
  return { errors: [], warnings: [], outputFiles: files.map(({ name, text }) => ({ path: resolve(targetDir, name), text, contents: Buffer.from(text) })) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const hostOnly = process.argv.includes('--host-only');
  await buildHostClient();
  if (!hostOnly) await buildPreview();
  console.log(hostOnly ? 'Built DSH client modules' : 'Built DSH client modules and standalone preview');
}
