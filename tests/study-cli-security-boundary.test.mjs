import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { access, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { StudyService } from '../lib/service.js';
import { checkAssistantBoundary, scopeAssistantArgs } from '../lib/assistant-boundary.js';
import { makePdf } from './helpers/pdf.mjs';
import { until } from './helpers/wait.mjs';

const execFileAsync = promisify(execFile);
const STUDY_CLI = fileURLToPath(new URL('../scripts/study-cli.mjs', import.meta.url));
const CREDENTIAL_ENV = /(_API_KEY|_TOKEN|_SECRET|BASE_URL)$/i;

const exists = (target) => access(target).then(() => true, () => false);

/** Check whether `child` is `parent` or inside it after realpath normalization (Windows 8.3 short-path safe). */
async function isInsideReal(parent, child) {
  const [realParent, realChild] = await Promise.all([realpath(parent), realpath(child)]);
  const rel = relative(realParent, realChild);
  return rel === '' || (Boolean(rel) && !rel.startsWith('..') && !isAbsolute(rel));
}

function makeMinimalLesson(id = 'boundary-lesson') {
  return {
    format: 'studyhub-lesson/1',
    mode: 'rescue',
    template: 'dialectic',
    language: 'en',
    id,
    course: 'Security Lab',
    title: 'Boundary Verification Lesson',
    lead: 'Check that companion compilation respects host workspace scoping.',
    minutes: 3,
    terms: { Scope: 'Host-enforced workspace boundary.' },
    slides: [
      {
        beat: 'predict',
        title: 'Predict Scope',
        blocks: [{
          t: 'predict',
          id: 'pred-1',
          q: 'Which folder owns companion path authorization?',
          options: ['Caller JSON payload', 'Host working directory'],
          answer: 1,
          say: 'Lock in your prediction.',
        }],
      },
      {
        beat: 'run',
        title: 'Compare Paths',
        blocks: [
          {
            t: 'matrix',
            caption: 'Caller vs Host',
            say: 'Compare caller-supplied paths against host-anchored paths.',
            frameworks: [
              { id: 'f1', name: 'Caller JSON' },
              { id: 'f2', name: 'Host CWD' },
            ],
            scenarios: [{
              id: 's1',
              title: 'External outputPath',
              prompt: 'Should caller JSON widen allowed folders?',
              cells: [
                { badge: 'Unsafe', tone: 'error', verdict: 'Escapes workspace', why: 'Trusting caller workspace allows arbitrary writes.' },
                { badge: 'Safe', tone: 'success', verdict: 'Rejected', why: 'Host overwrites workspace/startFolder.' },
              ],
            }],
          },
          { t: 'reveal', of: 'pred-1', say: 'Host CWD always governs scoping.' },
        ],
      },
      {
        beat: 'check',
        title: 'Verify Rule',
        blocks: [{
          t: 'quiz',
          q: 'Can the assistant pass allowRememberTrusted: true?',
          say: 'Pick the correct rule.',
          choices: [
            { label: 'No, only the learner panel can authorize external folders', correct: true, why: 'Assistant doors force fromPanel: false.' },
            { label: 'Yes, whenever workspace is passed', correct: false, why: 'Caller JSON is untrusted.' },
          ],
        }],
      },
    ],
  };
}

function makeHtml(title = 'Companion Page') {
  return `<!doctype html>\n<html><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1></body></html>`;
}

async function seedSkeleton(library, title) {
  const quote = 'Host-enforced workspace scoping prevents caller payloads from escaping the workspace.';
  const makeCard = (id, topic) => ({
    id,
    kind: 'quiz',
    topic,
    objective: `why ${id}`,
    prompt: `Which side sets workspace/startFolder for ${id}?`,
    answer: 'Host',
    hint: 'Think about which side is trusted.',
    misconception: 'Caller JSON',
    explanation: 'Host-enforced scoping overwrites caller-supplied workspace fields so caller payloads cannot escape.',
    citations: [{ sourceId: 'src-sec', quote }],
    options: [
      { id: 'a', text: 'Host', correct: true, explanation: 'Correct' },
      { id: 'b', text: 'Caller JSON', correct: false, explanation: 'Untrusted' },
      { id: 'c', text: 'Neither', correct: false, explanation: 'Incorrect' },
    ],
  });
  const service = new StudyService(library);
  try {
    await service.call('source.add', { id: 'src-sec', title: 'Security Notes', text: quote });
    await service.call('draft.save', {
      deck: {
        id: 'sec-deck',
        title: 'Security Deck',
        cards: [makeCard('sec-c1', 'Boundary'), makeCard('sec-c2', 'Scoping')],
      },
    });
    const published = await service.call('draft.publish', { id: 'sec-deck' });
    assert.equal(published.id, 'sec-deck', `draft.publish failed: ${JSON.stringify(published)}`);
    const saved = await service.call('skeleton.save', {
      skeleton: {
        title,
        scope: [{ deckId: 'sec-deck', topic: 'Boundary' }],
        overview: 'overview',
        nodes: [
          { id: 'n1', term: 'Scope', meaning: 'Host boundary', cards: [{ deckId: 'sec-deck', cardId: 'sec-c1' }] },
          { id: 'n2', term: 'Isolation', meaning: 'Workspace boundary', cards: [] },
        ],
        relations: [],
      },
    });
    return saved.id ?? saved.skeleton?.id;
  } finally {
    await service.dispose();
  }
}

async function createSandbox(t, prefix) {
  const base = await mkdtemp(join(tmpdir(), prefix));
  const workspace = join(base, 'workspace');
  const library = join(base, 'library');
  const outside = join(base, 'outside');
  const dshHome = join(base, 'dsh-home');
  const userHome = join(base, 'user-home');
  await Promise.all([
    mkdir(workspace, { recursive: true }),
    mkdir(library, { recursive: true }),
    mkdir(outside, { recursive: true }),
    mkdir(join(dshHome, 'study'), { recursive: true }),
    mkdir(userHome, { recursive: true }),
  ]);
  t.after(() => rm(base, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 }));
  return { base, workspace, library, outside, dshHome, userHome };
}

async function runCli(args, { cwd, dshHome, userHome, env = {} }) {
  const cleanEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (CREDENTIAL_ENV.test(k)) continue;
    if (['STUDYHUB_ROOT', 'STUDYHUB_LIBRARY', 'MARKER_BIN', 'MINERU_BIN', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME'].includes(k)) continue;
    cleanEnv[k] = v;
  }
  Object.assign(cleanEnv, {
    DSH_HOME: dshHome,
    HOME: userHome,
    USERPROFILE: userHome,
    NODE_NO_WARNINGS: '1',
    ...env,
  });
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [STUDY_CLI, ...args], {
      cwd,
      env: cleanEnv,
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
    });
    let json = null;
    try { json = JSON.parse(stdout); } catch { /* non-JSON stdout */ }
    return { ok: true, code: 0, stdout, stderr, json };
  } catch (error) {
    return {
      ok: false,
      code: typeof error.code === 'number' ? error.code : 1,
      stdout: String(error.stdout || ''),
      stderr: String(error.stderr || error.message || ''),
      json: null,
    };
  }
}

async function startRefusingCloudServer(t) {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push({ method: req.method, url: req.url });
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ code: 'A0202', msg: 'invalid token' }));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => new Promise((done) => server.close(done)));
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}/v4`,
    requests,
  };
}

test('study-cli blocks companion.attach trusted-root poisoning and spoofed external workspace/startFolder', async (t) => {
  const box = await createSandbox(t, 'study-cli-sec-attach-');
  const outsidePack = join(box.outside, 'secret-pack');
  const outsideFile = join(outsidePack, 'secret.html');
  await mkdir(outsidePack, { recursive: true });
  await writeFile(outsideFile, makeHtml('External Secret Pack'), 'utf8');

  const trustedRootsFile = join(box.library, 'companions', 'trusted-roots.json');

  // 1. Directory attach with allowRememberTrusted: true & spoofed workspace/startFolder must be refused
  const dirAttempt = await runCli([
    'call', 'companion.attach',
    JSON.stringify({
      path: outsidePack,
      workspace: box.outside,
      startFolder: box.outside,
      allowRememberTrusted: true,
    }),
    '--root', box.library,
    '--cwd', box.workspace,
  ], { cwd: box.base, dshHome: box.dshHome, userHome: box.userHome });

  assert.equal(dirAttempt.ok, false, 'external directory attach must be rejected');
  assert.match(dirAttempt.stderr, /不在当前工作区或已授权伴学目录内/);
  assert.equal(await exists(trustedRootsFile), false, 'trusted-roots.json must not be created');

  // 2. Single-file attach with allowRememberTrusted: true & spoofed workspace/startFolder must also be refused
  const fileAttempt = await runCli([
    'call', 'companion.attach',
    JSON.stringify({
      path: outsideFile,
      workspace: box.outside,
      startFolder: box.outside,
      allowRememberTrusted: true,
    }),
    '--root', box.library,
    '--cwd', box.workspace,
  ], { cwd: box.base, dshHome: box.dshHome, userHome: box.userHome });

  assert.equal(fileAttempt.ok, false, 'external file attach must be rejected');
  assert.match(fileAttempt.stderr, /不在当前工作区或已授权伴学目录内/);
  assert.equal(await exists(trustedRootsFile), false, 'trusted-roots.json must still not exist');

  // 3. Existing trusted-roots.json must remain byte-for-byte untouched on rejected attach
  const preAuthorized = join(box.base, 'authorized-existing');
  await mkdir(preAuthorized, { recursive: true });
  await mkdir(join(box.library, 'companions'), { recursive: true });
  const initialTrusted = JSON.stringify({ roots: [await realpath(preAuthorized)] }, null, 2);
  await writeFile(trustedRootsFile, initialTrusted, 'utf8');

  const secondAttempt = await runCli([
    'call', 'companion.attach',
    JSON.stringify({
      path: outsideFile,
      workspace: box.outside,
      allowRememberTrusted: true,
    }),
    '--root', box.library,
    '--cwd', box.workspace,
  ], { cwd: box.base, dshHome: box.dshHome, userHome: box.userHome });

  assert.equal(secondAttempt.ok, false);
  assert.equal(await readFile(trustedRootsFile, 'utf8'), initialTrusted, 'trusted-roots.json must not be modified');
});

test('study-cli prevents companion.compile from writing to spoofed external workspace (with and without outputPath)', async (t) => {
  const box = await createSandbox(t, 'study-cli-sec-compile-');
  const lesson = makeMinimalLesson('compile-boundary');

  // 1. With explicit external outputPath + spoofed workspace -> rejected, 0 files written outside
  const evilOutput = join(box.outside, 'evil.html');
  const withOutput = await runCli([
    'call', 'companion.compile',
    JSON.stringify({
      lesson,
      workspace: box.outside,
      startFolder: box.outside,
      outputPath: evilOutput,
      attach: false,
    }),
    '--root', box.library,
    '--cwd', box.workspace,
  ], { cwd: box.base, dshHome: box.dshHome, userHome: box.userHome });

  assert.equal(withOutput.ok, false, 'external outputPath must be rejected even with spoofed workspace');
  assert.deepEqual(await readdir(box.outside), [], 'outside directory must receive 0 written files');

  // 2. Without outputPath + spoofed workspace -> writes only inside real workspace, 0 files in outside
  const withoutOutput = await runCli([
    'call', 'companion.compile',
    JSON.stringify({
      lesson,
      workspace: box.outside,
      startFolder: box.outside,
      attach: false,
    }),
    '--root', box.library,
    '--cwd', box.workspace,
  ], { cwd: box.base, dshHome: box.dshHome, userHome: box.userHome });

  assert.equal(withoutOutput.ok, true, `default compile should succeed inside host workspace: ${withoutOutput.stderr}`);
  assert.deepEqual(await readdir(box.outside), [], 'outside directory must remain empty');
  assert.ok(withoutOutput.json?.htmlPath, 'compile result should report htmlPath');
  assert.equal(
    await isInsideReal(box.workspace, withoutOutput.json.htmlPath),
    true,
    `compiled htmlPath must reside inside workspace: ${withoutOutput.json.htmlPath}`,
  );
  if (withoutOutput.json.jsonPath) {
    assert.equal(
      await isInsideReal(box.workspace, withoutOutput.json.jsonPath),
      true,
      `compiled jsonPath must reside inside workspace: ${withoutOutput.json.jsonPath}`,
    );
  }
});

test('study-cli blocks skeleton.diagram.attach with spoofed external workspace/startFolder', async (t) => {
  const box = await createSandbox(t, 'study-cli-sec-diagram-');
  const outsideHtml = join(box.outside, 'secret-diagram.html');
  await writeFile(outsideHtml, makeHtml('Secret External Diagram'), 'utf8');

  const skeletonId = await seedSkeleton(box.library, 'Boundary Skeleton');
  assert.ok(skeletonId, 'seeded skeleton must have an id');

  const res = await runCli([
    'call', 'skeleton.diagram.attach',
    JSON.stringify({
      id: skeletonId,
      path: outsideHtml,
      workspace: box.outside,
      startFolder: box.outside,
    }),
    '--root', box.library,
    '--cwd', box.workspace,
  ], { cwd: box.base, dshHome: box.dshHome, userHome: box.userHome });

  assert.equal(res.ok, false, 'external diagram attach with spoofed workspace must be rejected');
  assert.match(res.stderr, /工作目录或学习库/);

  // Relative traversal escaping both workspace and library root must also be rejected
  const traversal = await runCli([
    'call', 'skeleton.diagram.attach',
    JSON.stringify({
      id: skeletonId,
      path: '../outside/secret-diagram.html',
      workspace: box.outside,
    }),
    '--root', box.library,
    '--cwd', box.workspace,
  ], { cwd: box.base, dshHome: box.dshHome, userHome: box.userHome });

  assert.equal(traversal.ok, false, 'relative traversal outside workspace and library must be rejected');
  assert.match(traversal.stderr, /工作目录或学习库/);
  assert.equal(
    await exists(join(box.library, 'skeleton-diagrams', skeletonId)),
    false,
    'no diagram folder or file may be copied into the library',
  );

  const list = await runCli([
    'call', 'skeleton.diagram.list',
    JSON.stringify({ id: skeletonId }),
    '--root', box.library,
    '--cwd', box.workspace,
  ], { cwd: box.base, dshHome: box.dshHome, userHome: box.userHome });
  assert.equal(list.ok, true);
  assert.deepEqual(list.json?.diagrams, [], 'skeleton must have 0 attached diagrams');
});

test('study-cli refuses mineru.retry and job.control retry on a cloud PDF job while MinerU mode is local with 0 HTTP requests', async (t) => {
  const box = await createSandbox(t, 'study-cli-sec-retry-');
  const cloud = await startRefusingCloudServer(t);
  const pdfPath = join(box.workspace, 'sample.pdf');
  await writeFile(pdfPath, await makePdf({ pages: 2 }));

  const mineruFile = join(box.dshHome, 'study', 'mineru.json');
  const now = new Date().toISOString();
  await writeFile(mineruFile, JSON.stringify({
    version: 1,
    mode: 'cloud',
    baseUrl: cloud.baseUrl,
    token: 'sk-fake-cloud-token-12345',
    acknowledgedAt: now,
    acknowledgedBaseUrl: cloud.baseUrl,
  }, null, 2), 'utf8');

  // Seed a real failed cloud PDF job pointing to our local mock HTTP server
  const prevDshHome = process.env.DSH_HOME;
  let jobId;
  process.env.DSH_HOME = box.dshHome;
  const service = new StudyService(box.library);
  try {
    const started = await service.call('mineru.import', { path: pdfPath, course: 'Security Lab' });
    assert.equal(started.route, 'cloud');
    jobId = started.jobId;
    const ended = await until(async () => {
      const status = await service.call('job.wait', { jobId, timeoutSeconds: 15 });
      return !['queued', 'running', 'cancelling'].includes(status.status) && status;
    }, 'cloud pdf job to fail', { timeoutMs: 30_000, intervalMs: 0 });
    assert.equal(ended.status, 'failed');
  } finally {
    await service.dispose();
    if (prevDshHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevDshHome;
  }
  assert.ok(cloud.requests.length > 0, 'seed cloud job must have hit the mock cloud server');

  // Switch learner MinerU setting back to local mode (keeping token & consent on disk)
  await writeFile(mineruFile, JSON.stringify({
    version: 1,
    mode: 'local',
    baseUrl: cloud.baseUrl,
    token: 'sk-fake-cloud-token-12345',
    acknowledgedAt: now,
    acknowledgedBaseUrl: cloud.baseUrl,
  }, null, 2), 'utf8');
  const requestsBefore = cloud.requests.length;

  // 1. mineru.retry must be refused at the boundary with 0 outbound HTTP requests
  const mineruRetry = await runCli([
    'call', 'mineru.retry',
    JSON.stringify({ jobId }),
    '--root', box.library,
    '--cwd', box.workspace,
  ], { cwd: box.base, dshHome: box.dshHome, userHome: box.userHome });

  assert.equal(mineruRetry.ok, false, 'mineru.retry of cloud job in local mode must be refused');
  assert.match(mineruRetry.stderr, /mineru\.retry of a cloud PDF conversion is not available to the assistant while MinerU mode is local/);
  assert.equal(cloud.requests.length, requestsBefore, 'mineru.retry refusal must make 0 HTTP requests');

  // 2. job.control { action: "retry" } must also be refused at the boundary with 0 outbound HTTP requests
  const jobRetry = await runCli([
    'call', 'job.control',
    JSON.stringify({ action: 'retry', jobId }),
    '--root', box.library,
    '--cwd', box.workspace,
  ], { cwd: box.base, dshHome: box.dshHome, userHome: box.userHome });

  assert.equal(jobRetry.ok, false, 'job.control retry of cloud job in local mode must be refused');
  assert.match(jobRetry.stderr, /job\.control retry of a cloud PDF conversion is not available to the assistant while MinerU mode is local/);
  assert.equal(cloud.requests.length, requestsBefore, 'job.control retry refusal must make 0 HTTP requests');
});

test('study-cli enforces saved MinerU mode on mineru.import { route: "cloud" } including fail-closed future version', async (t) => {
  const box = await createSandbox(t, 'study-cli-sec-mineru-mode-');
  const pdfPath = join(box.workspace, 'notes.pdf');
  await writeFile(pdfPath, await makePdf({ pages: 1 }));
  const mineruFile = join(box.dshHome, 'study', 'mineru.json');

  // 1. Local mode -> refused at boundary
  await writeFile(mineruFile, JSON.stringify({ version: 1, mode: 'local' }), 'utf8');
  const localRefused = await runCli([
    'call', 'mineru.import',
    JSON.stringify({ path: pdfPath, route: 'cloud' }),
    '--root', box.library,
    '--cwd', box.workspace,
  ], { cwd: box.base, dshHome: box.dshHome, userHome: box.userHome });

  assert.equal(localRefused.ok, false);
  assert.match(localRefused.stderr, /mineru\.import with route: "cloud" is not available to the assistant while MinerU mode is local/);

  // 2. Unsupported future-version settings -> fails closed to local, refused at boundary, file untouched
  const futureBytes = JSON.stringify({ version: 99, mode: 'cloud', futureFlag: true });
  await writeFile(mineruFile, futureBytes, 'utf8');
  const futureRefused = await runCli([
    'call', 'mineru.import',
    JSON.stringify({ path: pdfPath, route: 'cloud' }),
    '--root', box.library,
    '--cwd', box.workspace,
  ], { cwd: box.base, dshHome: box.dshHome, userHome: box.userHome });

  assert.equal(futureRefused.ok, false);
  assert.match(futureRefused.stderr, /mineru\.import with route: "cloud" is not available to the assistant while MinerU mode is local/);
  assert.equal(await readFile(mineruFile, 'utf8'), futureBytes, 'newer-version mineru.json must remain untouched');

  // 3. Cloud mode -> allowed past assistant boundary (reaches MinerU service token check instead of boundary refusal)
  await writeFile(mineruFile, JSON.stringify({ version: 1, mode: 'cloud' }), 'utf8');
  const cloudAllowed = await runCli([
    'call', 'mineru.import',
    JSON.stringify({ path: pdfPath, route: 'cloud' }),
    '--root', box.library,
    '--cwd', box.workspace,
  ], { cwd: box.base, dshHome: box.dshHome, userHome: box.userHome });

  assert.equal(cloudAllowed.ok, false, 'without a cloud token the service still rejects downstream');
  assert.doesNotMatch(cloudAllowed.stderr, /not available to the assistant/, 'cloud mode must pass the assistant boundary');
  assert.match(cloudAllowed.stderr, /还没有设置云端解析密钥/);
});

test('study-cli enforces saved liveProvider on live.start and refuses Settings-only actions before JSON parse', async (t) => {
  const box = await createSandbox(t, 'study-cli-sec-live-');
  const audioFile = join(box.dshHome, 'study', 'audio.json');
  await writeFile(audioFile, JSON.stringify({ version: 1, liveProvider: 'local' }), 'utf8');

  // 1. live.start { provider: "auto" } while saved liveProvider is "local" -> refused at boundary
  const autoAttempt = await runCli([
    'call', 'live.start',
    JSON.stringify({ provider: 'auto' }),
    '--root', box.library,
    '--cwd', box.workspace,
  ], { cwd: box.base, dshHome: box.dshHome, userHome: box.userHome });

  assert.equal(autoAttempt.ok, false, 'live.start provider: auto must be refused when learner pinned local');
  assert.match(autoAttempt.stderr, /live\.start with a provider other than the learner's saved choice is not available to the assistant/);

  // 2. live.start { provider: "local" } matches saved choice -> passes assistant boundary
  const localAttempt = await runCli([
    'call', 'live.start',
    JSON.stringify({ provider: 'local' }),
    '--root', box.library,
    '--cwd', box.workspace,
  ], { cwd: box.base, dshHome: box.dshHome, userHome: box.userHome });

  assert.doesNotMatch(
    localAttempt.stderr,
    /not available to the assistant/,
    'matching saved liveProvider must pass the assistant boundary',
  );

  // 3. Settings-only action with malformed JSON is refused by action name alone (parity with lib/index.js)
  const malformedSettings = await runCli([
    'call', 'mineru.settings.set',
    '{not valid json',
    '--root', box.library,
    '--cwd', box.workspace,
  ], { cwd: box.base, dshHome: box.dshHome, userHome: box.userHome });

  assert.equal(malformedSettings.ok, false);
  assert.match(malformedSettings.stderr, /mineru\.settings\.set is not available to the assistant/);
});

test('study-cli preserves legitimate in-workspace companion, diagram, and audio.import relative-path parity', async (t) => {
  const box = await createSandbox(t, 'study-cli-sec-positive-');

  // 1. In-workspace companion.attach via relative path
  const compDir = join(box.workspace, 'companions');
  await mkdir(compDir, { recursive: true });
  await writeFile(join(compDir, 'in-ws.html'), makeHtml('In Workspace Companion'), 'utf8');

  const attachOk = await runCli([
    'call', 'companion.attach',
    JSON.stringify({ path: 'companions/in-ws.html', course: 'Security Lab' }),
    '--root', box.library,
    '--cwd', box.workspace,
  ], { cwd: box.base, dshHome: box.dshHome, userHome: box.userHome });

  assert.equal(attachOk.ok, true, `in-workspace companion.attach failed: ${attachOk.stderr}`);
  assert.equal(attachOk.json?.kind, 'file');
  assert.equal(attachOk.json?.companion?.title, 'In Workspace Companion');

  // 2. In-workspace companion.compile with relative outputPath
  const compileOk = await runCli([
    'call', 'companion.compile',
    JSON.stringify({
      lesson: makeMinimalLesson('in-ws-compile'),
      outputPath: 'compiled/out.html',
      attach: false,
    }),
    '--root', box.library,
    '--cwd', box.workspace,
  ], { cwd: box.base, dshHome: box.dshHome, userHome: box.userHome });

  assert.equal(compileOk.ok, true, `in-workspace companion.compile failed: ${compileOk.stderr}`);
  assert.equal(
    await isInsideReal(box.workspace, compileOk.json.htmlPath),
    true,
    'in-workspace compiled htmlPath must resolve inside workspace',
  );
  assert.equal(await exists(join(box.workspace, 'compiled', 'out.html')), true);

  // 3. In-workspace skeleton.diagram.attach via relative path
  const skeletonId = await seedSkeleton(box.library, 'Positive Skeleton');
  await mkdir(join(box.workspace, 'diagrams'), { recursive: true });
  await writeFile(join(box.workspace, 'diagrams', 'valid.html'), makeHtml('Valid Workspace Diagram'), 'utf8');

  const diagramOk = await runCli([
    'call', 'skeleton.diagram.attach',
    JSON.stringify({ id: skeletonId, path: 'diagrams/valid.html' }),
    '--root', box.library,
    '--cwd', box.workspace,
  ], { cwd: box.base, dshHome: box.dshHome, userHome: box.userHome });

  assert.equal(diagramOk.ok, true, `in-workspace skeleton.diagram.attach failed: ${diagramOk.stderr}`);
  assert.equal(diagramOk.json?.diagram?.title, 'Valid Workspace Diagram');

  // 3b. Diagram stored under --root attaches by relative path even when cwd is elsewhere
  await mkdir(join(box.library, 'diagrams'), { recursive: true });
  await writeFile(join(box.library, 'diagrams', 'root-only.html'), makeHtml('Root Library Diagram'), 'utf8');

  const rootDiagramOk = await runCli([
    'call', 'skeleton.diagram.attach',
    JSON.stringify({ id: skeletonId, path: 'diagrams/root-only.html' }),
    '--root', box.library,
  ], { cwd: box.workspace, dshHome: box.dshHome, userHome: box.userHome });

  assert.equal(rootDiagramOk.ok, true, `root-relative skeleton.diagram.attach failed: ${rootDiagramOk.stderr}`);
  assert.equal(rootDiagramOk.json?.diagram?.title, 'Root Library Diagram');

  // 4. In-workspace audio.import relative-path resolution against --cwd (invoked from different process cwd)
  await writeFile(
    join(box.dshHome, 'study', 'audio.json'),
    JSON.stringify({ version: 1, freeKey: 'AIzaSyDummyKeyForRelativePathTest0001' }),
    'utf8',
  );
  const lectureDir = join(box.workspace, 'lectures');
  await mkdir(lectureDir, { recursive: true });
  await writeFile(join(lectureDir, 'empty.mp3'), Buffer.alloc(0));

  const audioRel = await runCli([
    'call', 'audio.import',
    JSON.stringify({ path: 'lectures/empty.mp3' }),
    '--root', box.library,
    '--cwd', box.workspace,
  ], { cwd: box.base, dshHome: box.dshHome, userHome: box.userHome });

  // Relative path must have been resolved against --cwd (box.workspace), so it passes the absolute-path check
  // and reaches the file probe on the actual 0-byte file inside box.workspace instead of failing as non-absolute or ENOENT.
  assert.equal(audioRel.ok, false, '0-byte mp3 should fail during audio probe');
  assert.doesNotMatch(audioRel.stderr, /音频文件路径必须是绝对路径/, 'relative audio.import path must be resolved against --cwd');
  assert.doesNotMatch(audioRel.stderr, /ENOENT|找不到/, 'resolved path must locate lectures/empty.mp3 inside --cwd');
  assert.equal(resolve(box.workspace, 'lectures/empty.mp3'), join(lectureDir, 'empty.mp3'));
});

test('shared boundary helpers handle null, primitive, and array args safely without throwing', async (t) => {
  const box = await createSandbox(t, 'study-cli-sec-edge-');
  for (const weird of [null, undefined, 'raw-string', 42, ['a']]) {
    assert.equal(await checkAssistantBoundary('snapshot', weird, { root: box.library }), null);
    assert.match(
      await checkAssistantBoundary('companion.roots.set', weird, { root: box.library }),
      /companion\.roots\.set is not available to the assistant/,
    );
    const comp = await scopeAssistantArgs('companion.attach', weird, { cwd: box.workspace, startFolder: box.workspace });
    assert.equal(comp.workspace, box.workspace);
    assert.equal(comp.allowRememberTrusted, undefined);
    const diag = await scopeAssistantArgs('skeleton.diagram.attach', weird, { cwd: box.workspace, startFolder: box.workspace });
    assert.equal(diag.workspace, box.workspace);
    assert.equal(await scopeAssistantArgs('audio.import', weird, { cwd: box.workspace }), weird);
    assert.equal(await scopeAssistantArgs('companion.list', weird, { cwd: box.workspace }), weird);
  }
});
