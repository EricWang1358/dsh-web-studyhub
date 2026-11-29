import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { MINERU } from '../lib/contexts/audio/mineru-api.js';
import { hasMineruToken, mineruSettingsPath, publicMineruSettings, readMineruSettings, saveMineruSettings } from '../lib/contexts/audio/mineru-settings.js';

/* MinerU cloud/local settings: default is always local (no upload), custom baseUrl + Key support,
   secret masking, upload acknowledgement tied to endpoint, and 3.5.4 / future-version compatibility [C38]. */

async function withHome(t) {
  const home = await mkdtemp(join(tmpdir(), 'study-mineru-settings-'));
  const before = { DSH_HOME: process.env.DSH_HOME, MINERU_API_KEY: process.env.MINERU_API_KEY };
  process.env.DSH_HOME = home;
  delete process.env.MINERU_API_KEY;
  t.after(async () => {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(home, { recursive: true, force: true });
  });
  return home;
}

test('default mode is local with empty baseUrl (defaulting to official MINERU.baseUrl) and no upload acknowledgement', async t => {
  await withHome(t);
  const settings = await readMineruSettings();
  assert.equal(settings.mode, 'local');
  assert.equal(settings.baseUrl, '');
  assert.equal(settings.effectiveBaseUrl, MINERU.baseUrl);
  assert.equal(hasMineruToken(settings), false);
  assert.equal(settings.acknowledgedAt, '');
  const pub = publicMineruSettings(settings);
  assert.equal(pub.mode, 'local');
  assert.equal(pub.baseUrl, '');
  assert.equal(pub.effectiveBaseUrl, MINERU.baseUrl);
  assert.equal(pub.defaultBaseUrl, MINERU.baseUrl);
  assert.deepEqual(pub.token, { set: false, hint: '', source: '' });
  assert.equal(pub.acknowledged, false);
});

test('saves mode, custom baseUrl, and Key (official JWT or third-party key) while masking Key in public view', async t => {
  await withHome(t);
  const key = 'sk-custom-provider-key-9876';
  const saved = await saveMineruSettings({ mode: 'cloud', baseUrl: 'https://parser.example.com/v4///', token: key, acknowledge: true });
  assert.equal(saved.mode, 'cloud');
  assert.equal(saved.baseUrl, 'https://parser.example.com/v4');
  assert.equal(saved.effectiveBaseUrl, 'https://parser.example.com/v4');
  assert.equal(saved.token, key);
  assert.ok(saved.acknowledgedAt);
  if (process.platform !== 'win32') {
    const info = await stat(mineruSettingsPath());
    assert.equal(info.mode & 0o777, 0o600, 'settings file with Key is owner-only (0600)');
  }

  const pub = publicMineruSettings(saved);
  assert.equal(pub.mode, 'cloud');
  assert.equal(pub.baseUrl, 'https://parser.example.com/v4');
  assert.equal(pub.effectiveBaseUrl, 'https://parser.example.com/v4');
  assert.deepEqual(pub.token, { set: true, hint: '••••9876', source: 'file' });
  assert.equal(pub.acknowledged, true);
  assert.ok(!JSON.stringify(pub).includes(key), 'raw key never appears in public settings');

  // Clearing baseUrl restores the official default AND resets upload acknowledgement for the changed destination.
  const resetBase = await saveMineruSettings({ baseUrl: '' });
  assert.equal(resetBase.baseUrl, '');
  assert.equal(resetBase.effectiveBaseUrl, MINERU.baseUrl);
  assert.equal(resetBase.acknowledgedAt, '', 'changing destination endpoint requires re-confirming upload');

  // Clearing token removes it from disk.
  const cleared = await saveMineruSettings({ token: '' });
  assert.equal(hasMineruToken(cleared), false);
});

test('rejects invalid mode, invalid baseUrl scheme, and invalid key format', async t => {
  await withHome(t);
  await assert.rejects(saveMineruSettings({ mode: 'hybrid' }), /mode/);
  await assert.rejects(saveMineruSettings({ baseUrl: 'file:///tmp/x' }), /http:\/\/|https:\/\//);
  await assert.rejects(saveMineruSettings({ baseUrl: 'javascript:alert(1)' }), /http:\/\/|https:\/\//);
  await assert.rejects(saveMineruSettings({ token: 'has spaces inside' }), /格式/);
  await assert.rejects(saveMineruSettings({ token: 'abc' }), /格式/);
});

test('plain http is refused except to this computer, and consent once given to an address no longer accepted is not moved to the official endpoint', async t => {
  await withHome(t);
  await assert.rejects(saveMineruSettings({ baseUrl: 'http://parser.example.com/api/v4' }), { code: 'invalid-base-url' });
  assert.equal((await saveMineruSettings({ baseUrl: 'http://127.0.0.1:8080/api/v4' })).effectiveBaseUrl, 'http://127.0.0.1:8080/api/v4');
  // A file from a build that still took plain http: its address now falls back to the official one, and so must not its consent.
  const target = mineruSettingsPath();
  await writeFile(target, JSON.stringify({ version: 1, mode: 'cloud', baseUrl: 'http://parser.example.com/api/v4', token: 'sk-third-party-123456',
    acknowledgedAt: '2026-11-28T10:00:00.000Z', acknowledgedBaseUrl: 'http://parser.example.com/api/v4' }));
  const settings = await readMineruSettings();
  assert.equal(settings.effectiveBaseUrl, MINERU.baseUrl);
  assert.equal(settings.acknowledgedAt, '', 'the third-party key is not uploaded to MinerU official on a consent given for another address');
});

test('3.5.4 compatibility [C38]: reads legacy mineru.json with token + acknowledgedAt and keeps default mode local', async t => {
  await withHome(t);
  const target = mineruSettingsPath();
  await mkdir(dirname(target), { recursive: true });
  // Real 3.5.4 mineru.json shape (no `mode`, no `baseUrl`, no `acknowledgedBaseUrl`).
  await writeFile(target, JSON.stringify({ version: 1, token: 'eyJhbGciOiJIUzI1NiJ9.legacy.token9999', acknowledgedAt: '2026-01-15T10:00:00.000Z' }, null, 2));
  const settings = await readMineruSettings();
  assert.equal(settings.mode, 'local', 'never silently switches to cloud upload from a 3.5.4 file');
  assert.equal(settings.baseUrl, '');
  assert.equal(settings.effectiveBaseUrl, MINERU.baseUrl);
  assert.equal(settings.token, 'eyJhbGciOiJIUzI1NiJ9.legacy.token9999');
  assert.equal(settings.acknowledgedAt, '2026-01-15T10:00:00.000Z', 'official consent from 3.5.4 is preserved');

  // Changing to a third-party baseUrl invalidates the 3.5.4 official consent so the user confirms the new host.
  const custom = await saveMineruSettings({ baseUrl: 'https://third-party.example.com/api/v4' });
  assert.equal(custom.acknowledgedAt, '');
});

test('a consent sent with the endpoint the screen showed is recorded only while Settings still point there (endpoint-changed otherwise, nothing written)', async t => {
  await withHome(t);
  await saveMineruSettings({ mode: 'cloud', baseUrl: 'https://parser-a.example.com/v4', token: 'sk-fake-key-123456' });
  // The screen showed A; meanwhile Settings moved to B (another window, the web panel).
  await saveMineruSettings({ baseUrl: 'https://parser-b.example.com/v4' });
  const before = await readFile(mineruSettingsPath(), 'utf8');
  await assert.rejects(saveMineruSettings({ acknowledge: true, endpoint: 'https://parser-a.example.com/v4' }),
    error => error.code === 'endpoint-changed' && /没有记下确认/.test(error.message));
  assert.equal(await readFile(mineruSettingsPath(), 'utf8'), before, 'nothing was written');
  assert.equal((await readMineruSettings()).acknowledgedAt, '');
  // The endpoint shown is the current one (trailing slash and all, as normalized): recorded for it.
  const saved = await saveMineruSettings({ acknowledge: true, endpoint: 'https://parser-b.example.com/v4/' });
  assert.ok(saved.acknowledgedAt);
  assert.equal(saved.effectiveBaseUrl, 'https://parser-b.example.com/v4');
  // Withdrawing needs no endpoint, and a consent without one is recorded for the current endpoint as before.
  assert.equal((await saveMineruSettings({ acknowledge: false, endpoint: 'https://parser-a.example.com/v4' })).acknowledgedAt, '');
  assert.ok((await saveMineruSettings({ acknowledge: true })).acknowledgedAt);
});

test('unknown future version in mineru.json is refused and left untouched [C38]', async t => {
  await withHome(t);
  const target = mineruSettingsPath();
  await mkdir(dirname(target), { recursive: true });
  const future = JSON.stringify({ version: 99, mode: 'cloud', futureField: true });
  await writeFile(target, future);
  await assert.rejects(readMineruSettings(), { code: 'unsupported-store-version' });
  await assert.rejects(saveMineruSettings({ mode: 'local' }), { code: 'unsupported-store-version' });
  assert.equal(await readFile(target, 'utf8'), future, 'future file bytes untouched');
});
