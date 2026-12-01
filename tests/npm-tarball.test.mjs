import test from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync, gzipSync } from 'node:zlib';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractPackage, readTar } from '../lib/npm-tarball.js';
import { makeTgz, paxRecord } from './helpers/make-tgz.mjs';

/* The npm tarball reader of the local live engine's install (lib/npm-tarball.js): regular files only, nothing outside the target folder, whatever
   form the name takes (absolute, a drive letter, backslashes, UNC, PAX or GNU long names), no links or devices, no odd size encodings, and bounded
   in what it unpacks. Every refusal is InstallError 'checksum' and writes nothing outside the target. */

async function scratch(t) {
  const dir = await mkdtemp(join(tmpdir(), 'npm-tarball-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}
const exists = file => stat(file).then(() => true, () => false);
async function unpack(dir, entries, limits) {
  const file = join(dir, `t-${Math.random().toString(36).slice(2)}.tgz`), out = join(dir, 'out', Math.random().toString(36).slice(2));
  await writeFile(file, Buffer.isBuffer(entries) ? entries : makeTgz(entries));
  return { out, run: () => extractPackage(file, out, limits) };
}

test('a plain package unpacks without its package/ folder; PAX and GNU long names inside the folder work', async t => {
  const dir = await scratch(t);
  const long = `package/${'deep/'.repeat(30)}file.js`;
  const { out, run } = await unpack(dir, [{ name: 'package/package.json', data: '{"name":"x"}' }, { name: 'ignored', type: 'x', data: paxRecord('path', long) },
    { name: 'short-name-in-header', data: 'pax' }, { name: '././@LongLink', type: 'L', data: 'package/gnu/long/name.js' }, { name: 'whatever', data: 'gnu' }]);
  const written = await run();
  assert.ok(written.includes('package.json'));
  assert.equal(await readFile(join(out, ...`${'deep/'.repeat(30)}file.js`.split('/')), 'utf8'), 'pax');
  assert.equal(await readFile(join(out, 'gnu', 'long', 'name.js'), 'utf8'), 'gnu');
});

const REFUSED = {
  'a parent folder': [{ name: 'package/../../evil.js', data: 'x' }],
  'an absolute name': [{ name: '/etc/evil.js', data: 'x' }],
  'an absolute name inside the folder name': [{ name: 'package//etc/evil.js', data: 'x' }],
  'a drive letter': [{ name: 'package/C:/evil.js', data: 'x' }],
  'a drive letter first': [{ name: 'C:/evil.js', data: 'x' }],
  'backslashes': [{ name: 'package\\..\\..\\evil.js', data: 'x' }],
  'a UNC path': [{ name: '\\\\server\\share\\evil.js', data: 'x' }],
  'a PAX path that climbs out': [{ name: 'x', type: 'x', data: paxRecord('path', 'package/../../evil.js') }, { name: 'package/fine.js', data: 'x' }],
  'a GNU long name that climbs out': [{ name: '././@LongLink', type: 'L', data: 'package/../../evil.js' }, { name: 'package/fine.js', data: 'x' }],
  'a symbolic link': [{ name: 'package/link', type: '2' }],
  'a hard link': [{ name: 'package/hard', type: '1' }],
  'a character device': [{ name: 'package/dev', type: '3' }],
  'a FIFO': [{ name: 'package/fifo', type: '6' }],
  'a base-256 size': [{ name: 'package/big.js', data: 'x', base256: true }],
};
for (const [what, entries] of Object.entries(REFUSED)) {
  test(`refused: ${what}`, async t => {
    const dir = await scratch(t);
    const { run } = await unpack(dir, entries);
    await assert.rejects(run(), { code: 'checksum' });
    assert.equal(await exists(join(dir, 'evil.js')), false);
    assert.equal(await exists(join(dir, 'out', 'evil.js')), false);
    assert.equal(await exists('/etc/evil.js'), false);
  });
}

test('bounded: a gzip bomb, too many entries, too many bytes and a cut archive are refused', async t => {
  const dir = await scratch(t);
  const bomb = await unpack(dir, gzipSync(Buffer.alloc(8 * 1_048_576)), { maxUnpackedBytes: 1_048_576, maxEntries: 10 });
  await assert.rejects(bomb.run(), { code: 'checksum' });
  const many = await unpack(dir, Array.from({ length: 12 }, (_, i) => ({ name: `package/f${i}.js`, data: 'x' })), { maxUnpackedBytes: 1_048_576, maxEntries: 10 });
  await assert.rejects(many.run(), { code: 'checksum' });
  const big = await unpack(dir, [{ name: 'package/a.bin', data: Buffer.alloc(600_000) }, { name: 'package/b.bin', data: Buffer.alloc(600_000) }], { maxUnpackedBytes: 1_048_576, maxEntries: 10 });
  await assert.rejects(big.run(), { code: 'checksum' });
  const whole = makeTgz([{ name: 'package/a.js', data: Buffer.alloc(5000, 1) }]);
  const { gunzipSync } = await import('node:zlib');
  const cut = await unpack(dir, gzipSync(gunzipSync(whole).subarray(0, 2000)));
  await assert.rejects(cut.run(), { code: 'checksum' });
  // Every refusal above comes before the first file is written.
  for (const run of [bomb, many, big, cut]) assert.deepEqual(await readdir(run.out).catch(() => []), []);
});

function recomputeChecksum(block, { signed = false } = {}) {
  block.write('        ', 148);
  let sum = 0;
  for (const byte of block) sum += signed && byte >= 0x80 ? byte - 0x100 : byte;
  block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
}

/** POSIX-compliant PAX record whose length counts UTF-8 bytes (not UTF-16 code units). */
function utf8PaxRecord(key, value) {
  const body = Buffer.from(` ${key}=${value}\n`, 'utf8');
  let length = body.length + 1;
  while (String(length).length + body.length !== length) length = String(length).length + body.length;
  return Buffer.concat([Buffer.from(String(length), 'ascii'), body]);
}

test('benign directory entries, dotdot-prefixed names, consecutive PAX headers, empty archive and signed checksums work', async t => {
  const dir = await scratch(t);
  const empty = await unpack(dir, []);
  assert.deepEqual(await empty.run(), []);
  assert.deepEqual(readTar(gunzipSync(makeTgz([]))), []);

  const utf8Long = `package/课程/${'深层/'.repeat(12)}笔记.txt`;
  const valid = await unpack(dir, [
    { name: 'package/', type: '5' },
    { name: 'package/sub/', type: '5' },
    { name: 'package/sub/a.js', data: 'a' },
    { name: 'package/./dot-seg.js', data: 'dot-seg' },
    { name: 'package/..hidden', data: 'dot' },
    { name: 'package/foo', data: 'sibling-file' },
    { name: 'package/foobar/baz.js', data: 'sibling-dir-file' },
    { name: 'package/dup.js', data: 'first' },
    { name: 'package/dup.js', data: 'second' },
    { name: 'x1', type: 'x', data: paxRecord('path', 'package/pax/multi.js') },
    { name: 'x2', type: 'x', data: paxRecord('mtime', '1700000000') },
    { name: 'x3', type: 'x', data: paxRecord('path', '') },
    { name: 'placeholder', data: 'multi-pax' },
    { name: 'x4', type: 'x', data: paxRecord('mtime', '1700000000') },
    { name: 'package/mtime-only.js', data: 'mtime' },
    { name: 'x5', type: 'x', data: utf8PaxRecord('path', utf8Long) },
    { name: 'placeholder-utf8', data: 'utf8-pax' },
    { name: 'x6', type: 'x', data: paxRecord('comment', 'hello\n21 path=package/pwn.js') },
    { name: 'package/safe-comment.js', data: 'safe' },
  ]);
  const written = await valid.run();
  assert.ok(written.includes('sub/a.js'));
  assert.equal(await readFile(join(valid.out, 'dot-seg.js'), 'utf8'), 'dot-seg');
  assert.equal(await readFile(join(valid.out, '..hidden'), 'utf8'), 'dot');
  assert.equal(await readFile(join(valid.out, 'foo'), 'utf8'), 'sibling-file');
  assert.equal(await readFile(join(valid.out, 'foobar', 'baz.js'), 'utf8'), 'sibling-dir-file');
  assert.equal(await readFile(join(valid.out, 'dup.js'), 'utf8'), 'second');
  assert.equal(await readFile(join(valid.out, 'pax', 'multi.js'), 'utf8'), 'multi-pax');
  assert.equal(await readFile(join(valid.out, 'mtime-only.js'), 'utf8'), 'mtime');
  assert.equal(await readFile(join(valid.out, '课程', ...Array(12).fill('深层'), '笔记.txt'), 'utf8'), 'utf8-pax');
  assert.equal(await readFile(join(valid.out, 'safe-comment.js'), 'utf8'), 'safe');
  assert.equal(await exists(join(valid.out, 'pwn.js')), false);

  // Legacy tar tools that sum signed header bytes still unpack cleanly for UTF-8 names (bytes >= 0x80).
  const signedTar = gunzipSync(makeTgz([{ name: 'package/中文.txt', data: 'ok' }]));
  recomputeChecksum(signedTar.subarray(0, 512), { signed: true });
  const signedRun = await unpack(dir, gzipSync(signedTar));
  assert.deepEqual(await signedRun.run(), ['中文.txt']);
  assert.equal(await readFile(join(signedRun.out, '中文.txt'), 'utf8'), 'ok');
});

const HARDENED_REFUSED = {
  'leading dotdot file': [{ name: 'package/good.js', data: 'ok' }, { name: '../evil.js', data: 'x' }],
  'leading dotdot with backslash': [{ name: 'package/good.js', data: 'ok' }, { name: '..\\evil.js', data: 'x' }],
  'bare dotdot': [{ name: 'package/good.js', data: 'ok' }, { name: '..', data: 'x' }],
  'double dotdot': [{ name: 'package/good.js', data: 'ok' }, { name: '../..', data: 'x' }],
  'dot slash dotdot': [{ name: 'package/good.js', data: 'ok' }, { name: './../evil.js', data: 'x' }],
  'PAX leading dotdot': [{ name: 'package/good.js', data: 'ok' }, { name: 'x', type: 'x', data: paxRecord('path', '../evil.js') }, { name: 'package/ok.js', data: 'x' }],
  'GNU long leading dotdot': [{ name: 'package/good.js', data: 'ok' }, { name: '././@LongLink', type: 'L', data: '../evil.js' }, { name: 'package/ok.js', data: 'x' }],
  'directory entry climbing out': [{ name: 'package/good.js', data: 'ok' }, { name: '../evil/', type: '5' }],
  'directory entry absolute': [{ name: 'package/good.js', data: 'ok' }, { name: '/etc/', type: '5' }],
  'directory entry double slash': [{ name: 'package/good.js', data: 'ok' }, { name: 'package//etc/', type: '5' }],
  'PAX path with NUL byte': [{ name: 'package/good.js', data: 'ok' }, { name: 'x', type: 'x', data: paxRecord('path', 'package/bad\0.js') }, { name: 'package/fallback.js', data: 'x' }],
  'GNU long path with embedded NUL byte': [{ name: 'package/good.js', data: 'ok' }, { name: '././@LongLink', type: 'L', data: 'package/bad\0.js\0' }, { name: 'package/fallback.js', data: 'x' }],
  'PAX path with newline control char': [{ name: 'package/good.js', data: 'ok' }, { name: 'x', type: 'x', data: paxRecord('path', 'package/bad\n.js') }, { name: 'package/fallback.js', data: 'x' }],
  'PAX path with newline plus trailing junk': [{ name: 'package/good.js', data: 'ok' }, { name: 'x', type: 'x', data: `${paxRecord('path', 'package/bad\n.js')}junk` }, { name: 'package/fallback.js', data: 'x' }],
  'PAX comment injecting path plus trailing junk': [{ name: 'package/good.js', data: 'ok' }, { name: 'x', type: 'x', data: `${paxRecord('comment', 'hello\n21 path=package/pwn.js')}junk` }, { name: 'package/fallback.js', data: 'x' }],
  'malformed PAX invalid length': [{ name: 'package/good.js', data: 'ok' }, { name: 'x', type: 'x', data: '0 path=package/a.js\n' }, { name: 'package/fallback.js', data: 'x' }],
  'malformed PAX out-of-bounds length': [{ name: 'package/good.js', data: 'ok' }, { name: 'x', type: 'x', data: '99 path=package/a.js\n' }, { name: 'package/fallback.js', data: 'x' }],
  'malformed PAX missing equals': [{ name: 'package/good.js', data: 'ok' }, { name: 'x', type: 'x', data: '8 nokey\n' }, { name: 'package/fallback.js', data: 'x' }],
  'malformed PAX empty keyword': [{ name: 'package/good.js', data: 'ok' }, { name: 'x', type: 'x', data: '7 =val\n' }, { name: 'package/fallback.js', data: 'x' }],
  'malformed PAX raw garbage': [{ name: 'package/good.js', data: 'ok' }, { name: 'x', type: 'x', data: 'not-a-pax-record' }, { name: 'package/fallback.js', data: 'x' }],
  'PAX path with CR control char': [{ name: 'package/good.js', data: 'ok' }, { name: 'x', type: 'x', data: paxRecord('path', 'package/bad\r.js') }, { name: 'package/fallback.js', data: 'x' }],
  'dangling PAX header with path': [{ name: 'package/good.js', data: 'ok' }, { name: 'x', type: 'x', data: paxRecord('path', 'package/missing.js') }],
  'dangling PAX header with mtime only': [{ name: 'package/good.js', data: 'ok' }, { name: 'x', type: 'x', data: paxRecord('mtime', '1700000000') }],
  'dangling GNU long name': [{ name: 'package/good.js', data: 'ok' }, { name: '././@LongLink', type: 'L', data: 'package/missing.js' }],
  'file then child file collision': [{ name: 'package/foo', data: 'file' }, { name: 'package/foo/bar.js', data: 'child' }],
  'child file then parent file collision': [{ name: 'package/foo/bar.js', data: 'child' }, { name: 'package/foo', data: 'file' }],
  'multi-level file/folder collision': [{ name: 'package/a/b/c.js', data: 'deep' }, { name: 'package/a', data: 'file' }],
  'directory entry colliding with file': [{ name: 'package/foo/', type: '5' }, { name: 'package/foo', data: 'file' }],
  'file colliding with nested directory entry': [{ name: 'package/foo', data: 'file' }, { name: 'package/foo/sub/', type: '5' }],
  'case-insensitive file/folder collision': [{ name: 'package/Foo', data: 'file' }, { name: 'package/foo/bar.js', data: 'child' }],
};

for (const [what, entries] of Object.entries(HARDENED_REFUSED)) {
  test(`hardened refused atomically: ${what}`, async t => {
    const dir = await scratch(t);
    const { out, run } = await unpack(dir, entries);
    await assert.rejects(run(), { code: 'checksum' });
    assert.deepEqual(await readdir(out).catch(() => []), []);
    assert.equal(await exists(join(dir, 'evil.js')), false);
    assert.equal(await exists(join(dir, 'out', 'evil.js')), false);
  });
}

test('truncated tar streams, missing EOF blocks, and oversized/truncated PAX/GNU metadata are refused atomically', async t => {
  const dir = await scratch(t);
  const fullTwoFiles = gunzipSync(makeTgz([
    { name: 'package/good.js', data: 'ok' },
    { name: 'package/second.js', data: 'two' },
  ]));

  const cases = [
    Buffer.alloc(0), // empty stream
    fullTwoFiles.subarray(0, 100), // truncated first header
    fullTwoFiles.subarray(0, 1024), // cut on 512-byte boundary without EOF zero block
    fullTwoFiles.subarray(0, 1024 + 200), // valid first entry + trailing partial header
  ];
  for (const raw of cases) {
    assert.throws(() => readTar(raw), { code: 'checksum' });
    const run = await unpack(dir, gzipSync(raw));
    await assert.rejects(run.run(), { code: 'checksum' });
    assert.deepEqual(await readdir(run.out).catch(() => []), []);
  }

  // Oversized PAX and GNU metadata count against maxUnpackedBytes.
  const limits = { maxUnpackedBytes: 1024, maxEntries: 10 };
  const bigPax = await unpack(dir, [
    { name: 'x', type: 'x', data: paxRecord('comment', 'a'.repeat(1200)) },
    { name: 'package/good.js', data: 'ok' },
  ], limits);
  await assert.rejects(bigPax.run(), { code: 'checksum' });
  assert.deepEqual(await readdir(bigPax.out).catch(() => []), []);

  const bigGnu = await unpack(dir, [
    { name: '././@LongLink', type: 'L', data: `package/${'a'.repeat(1200)}.js` },
    { name: 'short', data: 'ok' },
  ], limits);
  await assert.rejects(bigGnu.run(), { code: 'checksum' });
  assert.deepEqual(await readdir(bigGnu.out).catch(() => []), []);

  // Oversized PAX global ('g') header also counts against maxUnpackedBytes.
  const globalHeader = Buffer.alloc(512);
  const globalPayload = Buffer.from(paxRecord('comment', 'g'.repeat(1200)), 'utf8');
  globalHeader.write('pax_global_header', 0, 'utf8');
  globalHeader.write('0000644\0', 100);
  globalHeader.write('0000000\0', 108);
  globalHeader.write('0000000\0', 116);
  globalHeader.write(`${globalPayload.length.toString(8).padStart(11, '0')}\0`, 124);
  globalHeader.write('00000000000\0', 136);
  globalHeader.write('g', 156);
  globalHeader.write('ustar\0', 257);
  globalHeader.write('00', 263);
  recomputeChecksum(globalHeader);
  const bigGlobalTar = Buffer.concat([
    globalHeader,
    globalPayload,
    Buffer.alloc((512 - (globalPayload.length % 512)) % 512),
    gunzipSync(makeTgz([{ name: 'package/good.js', data: 'ok' }])),
  ]);
  const bigGlobal = await unpack(dir, gzipSync(bigGlobalTar), limits);
  await assert.rejects(bigGlobal.run(), { code: 'checksum' });
  assert.deepEqual(await readdir(bigGlobal.out).catch(() => []), []);

  // Truncated PAX metadata payload.
  const paxTar = gunzipSync(makeTgz([
    { name: 'x', type: 'x', data: paxRecord('comment', 'a'.repeat(2000)) },
    { name: 'package/good.js', data: 'ok' },
  ]));
  const cutPax = await unpack(dir, gzipSync(paxTar.subarray(0, 1200)));
  await assert.rejects(cutPax.run(), { code: 'checksum' });
  assert.deepEqual(await readdir(cutPax.out).catch(() => []), []);
});

test('corrupt header checksums and invalid octal size/mode fields are refused atomically', async t => {
  const dir = await scratch(t);
  const baseTar = gunzipSync(makeTgz([
    { name: 'package/good.js', data: 'ok' },
    { name: 'package/target.js', data: 'payload' },
  ]));
  const mutateSecond = fn => {
    const copy = Buffer.from(baseTar);
    fn(copy.subarray(1024, 1536));
    return copy;
  };

  const badTars = [
    // Flipped header byte without recomputing checksum
    mutateSecond(h => { h[0] ^= 0x01; }),
    // Wrong octal checksum
    mutateSecond(h => { h.write('000001\0 ', 148); }),
    // Non-octal checksum
    mutateSecond(h => { h.write('999999\0 ', 148); }),
    // Blank checksum
    mutateSecond(h => { h.write('        ', 148); }),
    // Invalid octal size fields (with recomputed valid header checksum)
    ...['10xyz\0', '-10\0', '+10\0', '999\0', '10 20\0', '\t00000002\n\0', '\t\0'].map(badSize => mutateSecond(h => {
      h.fill(0, 124, 136);
      h.write(badSize, 124);
      recomputeChecksum(h);
    })),
    // Invalid octal mode fields (with recomputed valid header checksum)
    ...['999\0', '-10\0', '+10\0', '75x\0', '\t0644\0', '\r0644\0'].map(badMode => mutateSecond(h => {
      h.fill(0, 100, 108);
      h.write(badMode, 100);
      recomputeChecksum(h);
    })),
  ];

  for (const raw of badTars) {
    assert.throws(() => readTar(raw), { code: 'checksum' });
    const run = await unpack(dir, gzipSync(raw));
    await assert.rejects(run.run(), { code: 'checksum' });
    assert.deepEqual(await readdir(run.out).catch(() => []), []);
  }
});
