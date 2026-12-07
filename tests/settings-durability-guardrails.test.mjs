// Behavioral durability guardrails (#2430 / #1354 D11 / [C38]) for
// lib/audio-settings.js, lib/jev-settings.js, and lib/marker-settings.js.
// Real filesystem only (mkdtemp), zero source-grep assertions, zero node:fs mocks.
import assert from 'node:assert/strict';
import { constants as fsConstants } from 'node:fs';
import { chmod, mkdir, mkdtemp, open, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';

import {
  AUDIO_DEFAULTS,
  audioSettingsPath,
  partSecondsOf,
  readAudioSettings,
  readAudioSettingsSafe,
  saveAudioSettings,
} from '../lib/audio-settings.js';
import {
  jevSettingsPath,
  publicJevSettings,
  readJevSettings,
  readJevSettingsSafe,
  saveJevSettings,
} from '../lib/jev-settings.js';
import {
  markerSettingsPath,
  readMarkerSettings,
  readMarkerSettingsSafe,
  saveMarkerSettings,
} from '../lib/marker-settings.js';

const UV_FS_O_EXLOCK = 0x10000000;

async function withTempDshHome(t, prefix = 'studyhub-settings-durability-') {
  const home = await mkdtemp(path.join(os.tmpdir(), prefix));
  const prevHome = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  t.after(async () => {
    if (prevHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = prevHome;
    await chmod(path.join(home, 'study'), 0o700).catch(() => {});
    await rm(home, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 });
  });
  await mkdir(path.join(home, 'study'), { recursive: true });
  return home;
}

async function withEnv(t, overrides) {
  const previous = {};
  for (const [key, val] of Object.entries(overrides)) {
    previous[key] = process.env[key];
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
  }
  t.after(() => {
    for (const [key, val] of Object.entries(previous)) {
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  });
}

async function holdUnreadable(file) {
  if (process.platform === 'win32') {
    const handle = await open(file, fsConstants.O_RDONLY | UV_FS_O_EXLOCK);
    return () => handle.close();
  }
  await chmod(file, 0o000);
  return () => chmod(file, 0o600);
}

const findBackupFiles = async (dir, prefix) =>
  (await readdir(dir)).filter((name) => name.startsWith(`${prefix}.corrupt-`) && name.endsWith('.bak'));

describe('DSH settings durability guardrails (#2430)', () => {
  test('1) [C38] future version:2 files reject save with json-unsupported-version and leave bytes untouched', async (t) => {
    const home = await withTempDshHome(t);
    const studyDir = path.join(home, 'study');

    const v2Audio = `${JSON.stringify({ version: 2, mode: 'VERBATIM', freeKey: 'AIzaFutureKey_000000000001', futureFlag: true }, null, 2)}\n`;
    const v2Jev = `${JSON.stringify({ version: 2, enabled: true, threshold: 0.91, futureMode: 'v2' }, null, 2)}\n`;
    const v2Marker = `${JSON.stringify({ version: 2, command: '/opt/marker-v2', futureWorker: 4 }, null, 2)}\n`;

    await writeFile(audioSettingsPath(), v2Audio, 'utf8');
    await writeFile(jevSettingsPath(), v2Jev, 'utf8');
    await writeFile(markerSettingsPath(), v2Marker, 'utf8');

    await assert.rejects(
      saveAudioSettings({ mode: 'SMART' }),
      (err) => err?.code === 'json-unsupported-version' && err?.version === 2,
    );
    await assert.rejects(
      saveJevSettings({ enabled: false }),
      (err) => err?.code === 'json-unsupported-version' && err?.version === 2,
    );
    await assert.rejects(
      saveMarkerSettings({ command: '/usr/local/bin/marker' }),
      (err) => err?.code === 'json-unsupported-version' && err?.version === 2,
    );

    assert.equal(await readFile(audioSettingsPath(), 'utf8'), v2Audio, 'v2 audio.json bytes must stay untouched');
    assert.equal(await readFile(jevSettingsPath(), 'utf8'), v2Jev, 'v2 jev.json bytes must stay untouched');
    assert.equal(await readFile(markerSettingsPath(), 'utf8'), v2Marker, 'v2 marker.json bytes must stay untouched');

    // BOM-prefixed version:2 must also fail closed without writing or creating backups
    await writeFile(audioSettingsPath(), `\uFEFF${v2Audio}`, 'utf8');
    await assert.rejects(
      saveAudioSettings({ mode: 'SMART' }),
      (err) => err?.code === 'json-unsupported-version' && err?.version === 2,
    );
    assert.equal(await readFile(audioSettingsPath(), 'utf8'), `\uFEFF${v2Audio}`);
    assert.deepEqual(await findBackupFiles(studyDir, 'audio.json'), []);
  });

  test('2) read*Safe distinguishes missing, ok, unsupported-version, corrupt/non-object, and unreadable; read* never leaks v2 fields as v1', async (t) => {
    await withTempDshHome(t);
    await withEnv(t, { GEMINI_FREE_API_KEY: undefined, JEV_API_KEY: undefined });

    // A) missing
    assert.equal((await readAudioSettingsSafe()).status, 'missing');
    assert.equal((await readJevSettingsSafe()).status, 'missing');
    assert.equal((await readMarkerSettingsSafe()).status, 'missing');

    // B) unsupported-version (version: 2)
    await writeFile(audioSettingsPath(), JSON.stringify({ version: 2, mode: 'VERBATIM', futureAudioKey: 'x' }), 'utf8');
    await writeFile(jevSettingsPath(), JSON.stringify({ version: 2, enabled: true, threshold: 0.92 }), 'utf8');
    await writeFile(markerSettingsPath(), JSON.stringify({ version: 2, command: '/opt/v2/marker', futureOpt: 1 }), 'utf8');

    const audioV2Safe = await readAudioSettingsSafe();
    const jevV2Safe = await readJevSettingsSafe();
    const markerV2Safe = await readMarkerSettingsSafe();
    assert.equal(audioV2Safe.status, 'unsupported-version');
    assert.equal(jevV2Safe.status, 'unsupported-version');
    assert.equal(markerV2Safe.status, 'unsupported-version');
    assert.ok(audioV2Safe.error && jevV2Safe.error && markerV2Safe.error);

    // Backwards-compatible readers must return safe defaults and never parse v2 fields as v1
    const audioV2 = await readAudioSettings();
    const jevV2 = await readJevSettings();
    const markerV2 = await readMarkerSettings();
    assert.equal(audioV2.mode, AUDIO_DEFAULTS.mode);
    assert.equal(Object.hasOwn(audioV2, 'futureAudioKey'), false);
    assert.equal(jevV2.enabled, false);
    assert.equal(jevV2.threshold, 0.8);
    assert.deepEqual(markerV2, { command: '' });

    // C) corrupt / non-object JSON ('{ broken', [], "str", null) -> corrupt
    for (const bad of ['{ broken', '[]', '"hello"', 'null']) {
      await writeFile(audioSettingsPath(), bad, 'utf8');
      await writeFile(jevSettingsPath(), bad, 'utf8');
      await writeFile(markerSettingsPath(), bad, 'utf8');
      assert.equal((await readAudioSettingsSafe()).status, 'corrupt', `audio ${bad}`);
      assert.equal((await readJevSettingsSafe()).status, 'corrupt', `jev ${bad}`);
      assert.equal((await readMarkerSettingsSafe()).status, 'corrupt', `marker ${bad}`);
      assert.deepEqual(await readMarkerSettings(), { command: '' });
    }

    // D) UTF-8 BOM valid v1 -> ok
    await writeFile(audioSettingsPath(), `\uFEFF${JSON.stringify({ version: 1, mode: 'VERBATIM' })}`, 'utf8');
    await writeFile(jevSettingsPath(), `\uFEFF${JSON.stringify({ version: 1, enabled: true })}`, 'utf8');
    await writeFile(markerSettingsPath(), `\uFEFF${JSON.stringify({ version: 1, command: '/bin/marker' })}`, 'utf8');
    const audioOk = await readAudioSettingsSafe();
    const jevOk = await readJevSettingsSafe();
    const markerOk = await readMarkerSettingsSafe();
    assert.equal(audioOk.status, 'ok');
    assert.equal(audioOk.settings.mode, 'VERBATIM');
    assert.equal(jevOk.status, 'ok');
    assert.equal(jevOk.settings.enabled, true);
    assert.equal(markerOk.status, 'ok');
    assert.equal(markerOk.settings.command, '/bin/marker');
  });

  test('3) Unreadable settings (EISDIR & persistent EACCES) report unreadable and fail closed on save without overwriting', async (t) => {
    const home = await withTempDshHome(t);
    const studyDir = path.join(home, 'study');

    // A) EISDIR on every platform
    await rm(audioSettingsPath(), { recursive: true, force: true });
    await rm(jevSettingsPath(), { recursive: true, force: true });
    await rm(markerSettingsPath(), { recursive: true, force: true });
    await mkdir(audioSettingsPath());
    await mkdir(jevSettingsPath());
    await mkdir(markerSettingsPath());

    assert.equal((await readAudioSettingsSafe()).status, 'unreadable');
    assert.equal((await readJevSettingsSafe()).status, 'unreadable');
    assert.equal((await readMarkerSettingsSafe()).status, 'unreadable');

    await assert.rejects(saveAudioSettings({ mode: 'VERBATIM' }), (err) => err?.code === 'json-unreadable');
    await assert.rejects(saveJevSettings({ enabled: true }), (err) => err?.code === 'json-unreadable');
    await assert.rejects(saveMarkerSettings({ command: '/bin/marker' }), (err) => err?.code === 'json-unreadable');

    // B) Transient lock on read*Safe is retried via retryDenied, persistent lock reports unreadable
    if (process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() === 0) return;
    await rm(audioSettingsPath(), { recursive: true, force: true });
    await rm(jevSettingsPath(), { recursive: true, force: true });
    await rm(markerSettingsPath(), { recursive: true, force: true });
    await saveAudioSettings({ mode: 'VERBATIM' });
    await saveJevSettings({ enabled: true });
    await saveMarkerSettings({ command: '/usr/bin/marker' });

    await withEnv(t, { STUDY_FS_RETRY_MS: '25' });
    for (const [name, file, readSafe] of [
      ['audio.json', audioSettingsPath(), readAudioSettingsSafe],
      ['jev.json', jevSettingsPath(), readJevSettingsSafe],
      ['marker.json', markerSettingsPath(), readMarkerSettingsSafe],
    ]) {
      const release = await holdUnreadable(file);
      const released = new Promise((done) => setTimeout(() => done(release()), 100));
      const res = await readSafe();
      await released;
      assert.equal(res.status, 'ok', `${name}: read*Safe must wait out transient lock`);
    }

    await withEnv(t, { STUDY_FS_RETRY_MS: '2' });
    for (const [name, file, readSafe, save] of [
      ['audio.json', audioSettingsPath(), readAudioSettingsSafe, () => saveAudioSettings({ mode: 'SMART' })],
      ['jev.json', jevSettingsPath(), readJevSettingsSafe, () => saveJevSettings({ enabled: false })],
      ['marker.json', markerSettingsPath(), readMarkerSettingsSafe, () => saveMarkerSettings({ command: '' })],
    ]) {
      const beforeBytes = await readFile(file, 'utf8');
      const release = await holdUnreadable(file);
      try {
        const readDenied = await readFile(file, 'utf8').then(() => false, () => true);
        const safeRes = await readSafe();
        const saveErr = await save().then(() => null, (err) => err);
        if (readDenied) {
          assert.equal(safeRes.status, 'unreadable', `${name}: persistent lock must report unreadable`);
          assert.equal(saveErr?.code, 'json-unreadable', `${name}: save must fail closed with json-unreadable`);
        } else {
          assert.ok(
            ['EPERM', 'EBUSY', 'EACCES'].includes(saveErr?.code),
            `${name}: when read gets through lock, replace must be refused (got ${saveErr?.code})`,
          );
        }
      } finally {
        await release();
      }
      assert.equal(await readFile(file, 'utf8'), beforeBytes, `${name}: locked file bytes must stay untouched`);
      assert.deepEqual(await findBackupFiles(studyDir, name), [], `${name}: lock must create 0 .bak files`);
    }
  });

  test('4) Non-object JSON is backed up before recovery on explicit save', async (t) => {
    const home = await withTempDshHome(t);
    const studyDir = path.join(home, 'study');

    await writeFile(audioSettingsPath(), '["bad"]', 'utf8');
    await writeFile(jevSettingsPath(), '"bad"', 'utf8');
    await writeFile(markerSettingsPath(), 'null', 'utf8');

    const savedAudio = await saveAudioSettings({ mode: 'VERBATIM' });
    const savedJev = await saveJevSettings({ enabled: true });
    const savedMarker = await saveMarkerSettings({ command: '/bin/marker' });

    assert.equal(savedAudio.mode, 'VERBATIM');
    assert.equal(savedJev.enabled, true);
    assert.equal(savedMarker.command, '/bin/marker');
    assert.equal((await findBackupFiles(studyDir, 'audio.json')).length, 1);
    assert.equal((await findBackupFiles(studyDir, 'jev.json')).length, 1);
    assert.equal((await findBackupFiles(studyDir, 'marker.json')).length, 1);
  });

  test('5) jev-settings: arrays in features/replace never spread, non-string key never masks env, and publicJevSettings survives malformed customEndpoint', async (t) => {
    await withTempDshHome(t);
    await withEnv(t, { JEV_API_KEY: 'tsk_env_jev_key_0000000000000001' });
    await writeFile(
      jevSettingsPath(),
      JSON.stringify({ version: 1, key: true, features: ['stray-feature'], replace: ['stray-site'] }),
      'utf8',
    );

    const readNonStringKey = await readJevSettings();
    assert.equal(readNonStringKey.key, 'tsk_env_jev_key_0000000000000001', 'non-string key must not mask env var');
    assert.equal(readNonStringKey.keySource, 'env');
    await assert.rejects(saveJevSettings({ key: true }), /密钥格式/);
    await assert.rejects(saveJevSettings({ key: 12345 }), /密钥格式/);

    const saved = await saveJevSettings({
      features: { courseSuggest: true },
      replace: { cardReview: true },
    });
    assert.equal(saved.features.courseSuggest, true);
    assert.equal(saved.replace.cardReview, true);

    const onDisk = JSON.parse(await readFile(jevSettingsPath(), 'utf8'));
    assert.equal(Object.hasOwn(onDisk.features, '0'), false, 'features array must not spread into "0" key');
    assert.equal(Object.hasOwn(onDisk.replace, '0'), false, 'replace array must not spread into "0" key');
    assert.deepEqual(onDisk.features, { courseSuggest: true });
    assert.deepEqual(onDisk.replace, { cardReview: true });

    const pub = publicJevSettings({
      provider: 'custom',
      customEndpoint: 'not a valid url :::',
      customModel: 'm',
      features: {},
      replace: {},
      threshold: 0.8,
    });
    assert.equal(pub.custom.host, '', 'malformed customEndpoint must not throw ERR_INVALID_URL');
  });

  test('6) audio-settings: non-string key fields never mask env vars, and invalid partMinutes never produces NaN', async (t) => {
    await withTempDshHome(t);
    await withEnv(t, { GEMINI_FREE_API_KEY: 'AIzaEnvFreeKey_00000000000001' });

    await writeFile(
      audioSettingsPath(),
      JSON.stringify({
        version: 1,
        freeKey: true,
        paidKey: 12345,
        groqKey: { nested: 'obj' },
        siliconflowKey: ['arr'],
        partMinutes: 'not-a-number',
      }),
      'utf8',
    );

    const read = await readAudioSettings();
    assert.equal(read.freeKey, 'AIzaEnvFreeKey_00000000000001', 'non-string freeKey must not mask env var');
    assert.equal(read.paidKey, '', 'numeric paidKey must not coerce into fake key');
    assert.equal(read.groqKey, '', 'object groqKey must not coerce into fake key');
    assert.equal(read.siliconflowKey, '', 'array siliconflowKey must not coerce into fake key');
    assert.equal(read.partMinutes, AUDIO_DEFAULTS.partMinutes);
    assert.equal(partSecondsOf(read), AUDIO_DEFAULTS.partMinutes * 60);
    assert.equal(partSecondsOf({ partMinutes: 'bad' }), AUDIO_DEFAULTS.partMinutes * 60);
    assert.equal(partSecondsOf({ partMinutes: -10 }), AUDIO_DEFAULTS.partMinutes * 60);
    assert.equal(partSecondsOf({ partMinutes: Number.NaN }), AUDIO_DEFAULTS.partMinutes * 60);

    await assert.rejects(saveAudioSettings({ freeKey: true }), /密钥格式/);
    await assert.rejects(saveAudioSettings({ freeKey: 12345 }), /密钥格式/);
  });
});
