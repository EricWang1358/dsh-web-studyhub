import test from 'node:test';
import assert from 'node:assert/strict';
import { readZip, OfficeFileError } from '../lib/office/zip.js';
import { readCompoundFile, OLE_SIGNATURE } from '../lib/office/cfb.js';
import { zipFiles } from './helpers/office.mjs';
import { compoundFile } from './helpers/ppt.mjs';

const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;
const FATSECT = 0xfffffffd;
const NOSTREAM = 0xffffffff;

const isCorrupt = pattern => error =>
  error instanceof OfficeFileError && error.code === 'corrupt' && (!pattern || pattern.test(error.message));

const isCode = expected => error =>
  error instanceof OfficeFileError && error.code === expected;

function findDirectoryEntryOffset(cfbBytes, entryIndex) {
  const shift = cfbBytes.readUInt16LE(0x1e);
  const sectorSize = 1 << shift;
  const firstDir = cfbBytes.readUInt32LE(0x30);
  return (firstDir + 1) * sectorSize + entryIndex * 128;
}

function buildVersion4CompoundFile(streamName, payload) {
  const sectorSize = 4096;
  const header = Buffer.alloc(sectorSize);
  OLE_SIGNATURE.copy(header, 0);
  header.writeUInt16LE(0x3e, 0x18);
  header.writeUInt16LE(4, 0x1a);
  header.writeUInt16LE(0xfffe, 0x1c);
  header.writeUInt16LE(12, 0x1e);
  header.writeUInt16LE(6, 0x20);
  header.writeUInt32LE(1, 0x28); // directory sector count (v4)
  header.writeUInt32LE(1, 0x2c); // FAT sectors
  header.writeUInt32LE(1, 0x30); // first directory sector
  header.writeUInt32LE(4096, 0x38); // mini stream cutoff
  header.writeUInt32LE(ENDOFCHAIN, 0x3c); // first mini FAT
  header.writeUInt32LE(0, 0x40); // mini FAT sectors
  header.writeUInt32LE(ENDOFCHAIN, 0x44); // first DIFAT
  header.writeUInt32LE(0, 0x48); // DIFAT sectors
  for (let i = 0; i < 109; i++) header.writeUInt32LE(i === 0 ? 2 : FREESECT, 0x4c + i * 4);

  // Sector 0: stream data (regular sector, >= 4096 bytes)
  const streamSector = Buffer.alloc(sectorSize);
  payload.copy(streamSector, 0);

  // Sector 1: directory (Root Entry + Stream entry)
  const dirSector = Buffer.alloc(sectorSize);
  const writeEntry = (slot, { name, type, child = NOSTREAM, first = ENDOFCHAIN, size = 0n }) => {
    const off = slot * 128;
    const encoded = Buffer.from(`${name}\0`, 'utf16le');
    encoded.copy(dirSector, off);
    dirSector.writeUInt16LE(encoded.length, off + 0x40);
    dirSector[off + 0x42] = type;
    dirSector[off + 0x43] = 1;
    dirSector.writeUInt32LE(NOSTREAM, off + 0x44);
    dirSector.writeUInt32LE(NOSTREAM, off + 0x48);
    dirSector.writeUInt32LE(child, off + 0x4c);
    dirSector.writeUInt32LE(first, off + 0x74);
    dirSector.writeBigUInt64LE(size, off + 0x78);
  };
  writeEntry(0, { name: 'Root Entry', type: 5, child: 1, first: ENDOFCHAIN, size: 0n });
  writeEntry(1, { name: streamName, type: 2, first: 0, size: BigInt(payload.length) });

  // Sector 2: FAT
  const fatSector = Buffer.alloc(sectorSize, 0xff);
  fatSector.writeUInt32LE(ENDOFCHAIN, 0); // sector 0: stream
  fatSector.writeUInt32LE(ENDOFCHAIN, 4); // sector 1: directory
  fatSector.writeUInt32LE(FATSECT, 8); // sector 2: FAT

  return Buffer.concat([header, streamSector, dirSector, fatSector]);
}

/* -------------------- 1. ZIP EOCD comment length validation -------------------- */

test('ZIP findEnd ignores fake EOCD signatures embedded inside archive comments', () => {
  // Fake PK\x05\x06 followed by 24 bytes with non-zero disk numbers and non-matching comment length.
  const fakeSignatureA = Buffer.concat([
    Buffer.from('prefix-'),
    Buffer.from([0x50, 0x4b, 0x05, 0x06]),
    Buffer.from([0x01, 0x00, 0x02, 0x00]), // fake multi-part disk numbers
    Buffer.alloc(20, 0x41),
  ]);
  const zipA = readZip(zipFiles([{ name: 'word/document.xml', data: '<w:document>alpha</w:document>' }], { comment: fakeSignatureA }));
  assert.equal(zipA.text('word/document.xml'), '<w:document>alpha</w:document>');

  // Fake PK\x05\x06 followed by 24 zero bytes (at +20 commentLen=0, but 6 trailing bytes remain).
  const fakeSignatureB = Buffer.concat([
    Buffer.from([0x50, 0x4b, 0x05, 0x06]),
    Buffer.alloc(24, 0x00),
  ]);
  const zipB = readZip(zipFiles([{ name: 'ppt/presentation.xml', data: '<p:presentation/>' }], { comment: fakeSignatureB }));
  assert.equal(zipB.text('ppt/presentation.xml'), '<p:presentation/>');

  // Compatibility: empty comment, normal comment, truncated EOCD comment, and non-ZIP input.
  assert.equal(readZip(zipFiles([{ name: 'a.txt', data: 'ok' }])).text('a.txt'), 'ok');
  const withComment = zipFiles([{ name: 'a.txt', data: 'ok' }], { comment: 'ordinary archive comment' });
  assert.equal(readZip(withComment).text('a.txt'), 'ok');
  assert.throws(() => readZip(withComment.subarray(0, withComment.length - 5)), isCorrupt(/end of the archive is missing/));
  assert.throws(() => readZip(Buffer.from('plain text without zip header')), isCode('not-zip'));
});

/* -------------------- 2. ZIP central directory & localOffset bounds -------------------- */

test('ZIP rejects central directory entries whose extra or comment fields exceed central directory bounds', () => {
  const base = zipFiles([{ name: 'a.txt', data: 'hello', method: 'stored' }]);
  const cdOffset = base.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  assert.ok(cdOffset > 0);

  // extraLength overflows cdEnd (and EOCD)
  const badExtra = Buffer.from(base);
  badExtra.writeUInt16LE(200, cdOffset + 30);
  assert.throws(() => readZip(badExtra), isCorrupt(/bad file index/));

  // commentLength overflows cdEnd (and EOCD)
  const badComment = Buffer.from(base);
  badComment.writeUInt16LE(200, cdOffset + 32);
  assert.throws(() => readZip(badComment), isCorrupt(/bad file index/));

  // Entry overflows cdEnd while still staying before EOCD (slack gap between CD and EOCD)
  const eocdOffset = base.length - 22;
  const cdSize = base.readUInt32LE(eocdOffset + 12);
  const gap = Buffer.alloc(64, 0x00);
  const withGap = Buffer.concat([base.subarray(0, eocdOffset), gap, base.subarray(eocdOffset)]);
  // EOCD still declares original cdSize, so cdEnd = cdOffset + cdSize < new eocdOffset
  assert.equal(withGap.readUInt32LE(withGap.length - 22 + 12), cdSize);
  withGap.writeUInt16LE(10, cdOffset + 30); // overflows cdEnd by 10 bytes, still < eocdOffset
  assert.throws(() => readZip(withGap), isCorrupt(/bad file index/));
});

test('ZIP read() rejects localOffset whose 30-byte local header overlaps or enters the central directory', () => {
  const base = zipFiles([{ name: 'a.txt', data: '', method: 'stored' }]);
  const eocdOffset = base.length - 22;
  const cdOffset = base.readUInt32LE(eocdOffset + 16);

  // Place a fake local file header signature inside slack bytes right after the central directory
  const fakeLocal = Buffer.alloc(30);
  fakeLocal.writeUInt32LE(0x04034b50, 0);
  const crafted = Buffer.concat([base.subarray(0, eocdOffset), fakeLocal, base.subarray(eocdOffset)]);
  // Patch the CD entry's localOffset (at cdOffset + 42) to point to the fake local header past cdOffset
  crafted.writeUInt32LE(eocdOffset, cdOffset + 42);

  const zip = readZip(crafted);
  assert.throws(() => zip.read('a.txt'), isCorrupt(/bad file header/));

  // Also test localOffset overlapping the boundary (cdOffset - 10, so localOffset + 30 > cdOffset)
  const overlap = Buffer.from(base);
  overlap.writeUInt32LE(0x04034b50, cdOffset - 10);
  overlap.writeUInt32LE(cdOffset - 10, cdOffset + 42);
  assert.throws(() => readZip(overlap).read('a.txt'), isCorrupt(/bad file header/));
});

/* -------------------- 3. CFB non-64-byte-aligned root.size mini-stream -------------------- */

test('CFB reads valid mini-streams when root.size is not 64-byte aligned, while rejecting truncated or out-of-range mini-streams', () => {
  // 100-byte stream spans 2 mini-sectors (64 + 36 bytes); real writers may set root.size = 100.
  const payload100 = Buffer.from(Array.from({ length: 100 }, (_, i) => (i * 13 + 7) & 0xff));
  const cfb100 = Buffer.from(compoundFile([{ name: 'Small100', data: payload100 }]));
  const rootOff100 = findDirectoryEntryOffset(cfb100, 0);
  cfb100.writeUInt32LE(100, rootOff100 + 0x78);
  assert.deepEqual(readCompoundFile(cfb100).read('Small100'), payload100);

  // 50-byte stream fits in 1 partial mini-sector; root.size = 50.
  const payload50 = Buffer.from('fifty bytes of non-aligned mini stream content!!!!');
  assert.equal(payload50.length, 50);
  const cfb50 = Buffer.from(compoundFile([{ name: 'Small50', data: payload50 }]));
  const rootOff50 = findDirectoryEntryOffset(cfb50, 0);
  cfb50.writeUInt32LE(50, rootOff50 + 0x78);
  assert.deepEqual(readCompoundFile(cfb50).read('Small50'), payload50);

  // Truncated: entry declares 120 bytes while root.size is only 100 -> rejected as shorter than declared.
  const truncated = Buffer.from(cfb100);
  const streamOff = findDirectoryEntryOffset(truncated, 1);
  truncated.writeUInt32LE(120, streamOff + 0x78);
  assert.throws(() => readCompoundFile(truncated).read('Small100'), isCorrupt(/stream shorter than declared/));

  // Out-of-range mini-sector index: entry starts at mini-sector 2 (offset 128 >= root.size 100).
  const outOfRange = Buffer.from(cfb100);
  outOfRange.writeUInt32LE(2, streamOff + 0x74);
  const miniFatSector = outOfRange.readUInt32LE(0x3c);
  outOfRange.writeUInt32LE(ENDOFCHAIN, (miniFatSector + 1) * 512 + 2 * 4);
  assert.throws(() => readCompoundFile(outOfRange).read('Small100'), isCorrupt(/mini sector out of range/));
});

/* -------------------- 4. CFB v4 header size, truncated DIFAT & DIFAT cycles -------------------- */

test('CFB rejects Version 4 files shorter than 4096 bytes as bad header and reads valid Version 4 files', () => {
  for (const length of [512, 2048, 4095]) {
    const shortV4 = Buffer.alloc(length);
    OLE_SIGNATURE.copy(shortV4, 0);
    shortV4.writeUInt16LE(4, 0x1a);
    shortV4.writeUInt16LE(0xfffe, 0x1c);
    shortV4.writeUInt16LE(12, 0x1e);
    shortV4.writeUInt16LE(6, 0x20);
    shortV4.writeUInt32LE(ENDOFCHAIN, 0x30);
    shortV4.writeUInt32LE(ENDOFCHAIN, 0x3c);
    shortV4.writeUInt32LE(ENDOFCHAIN, 0x44);
    assert.throws(() => readCompoundFile(shortV4), isCorrupt(/bad header/));
  }

  const payload = Buffer.alloc(4096, 0x5a);
  const validV4 = buildVersion4CompoundFile('V4Stream', payload);
  const reader = readCompoundFile(validV4);
  assert.deepEqual(reader.read('V4Stream'), payload);
});

test('CFB rejects truncated DIFAT sectors and DIFAT cycles immediately, while allowing valid DIFAT chains', () => {
  const base = compoundFile([{ name: 'Doc', data: Buffer.from('hello cfb') }]);
  const baseSectors = Math.ceil((base.length - 512) / 512);

  // Truncated DIFAT sector (2 bytes -> words() empty; previously produced difat=undefined and NaN slicing)
  const trunc2 = Buffer.concat([base, Buffer.from([0x01, 0x02])]);
  trunc2.writeUInt32LE(baseSectors, 0x44);
  trunc2.writeUInt32LE(2, 0x48);
  assert.throws(() => readCompoundFile(trunc2), isCorrupt(/truncated DIFAT sector/));

  // Truncated DIFAT sector (12 bytes -> 3 uint32s, still missing the next-DIFAT slot at sectorSize - 4)
  const trunc12 = Buffer.concat([base, Buffer.alloc(12, 0xff)]);
  trunc12.writeUInt32LE(baseSectors, 0x44);
  trunc12.writeUInt32LE(1, 0x48);
  assert.throws(() => readCompoundFile(trunc12), isCorrupt(/truncated DIFAT sector/));

  // DIFAT self-loop (previously silent because difatSectors <= sectorCount made seen > sectorCount unreachable)
  const selfLoopSector = Buffer.alloc(512, 0xff);
  selfLoopSector.writeUInt32LE(baseSectors, 508);
  const difatSelfLoop = Buffer.concat([base, selfLoopSector]);
  difatSelfLoop.writeUInt32LE(baseSectors, 0x44);
  difatSelfLoop.writeUInt32LE(2, 0x48);
  assert.throws(() => readCompoundFile(difatSelfLoop), isCorrupt(/DIFAT loop/));

  // 2-sector DIFAT cycle: d1 -> d2 -> d1
  const d1 = Buffer.alloc(512, 0xff);
  const d2 = Buffer.alloc(512, 0xff);
  d1.writeUInt32LE(baseSectors + 1, 508);
  d2.writeUInt32LE(baseSectors, 508);
  const difatTwoCycle = Buffer.concat([base, d1, d2]);
  difatTwoCycle.writeUInt32LE(baseSectors, 0x44);
  difatTwoCycle.writeUInt32LE(3, 0x48);
  assert.throws(() => readCompoundFile(difatTwoCycle), isCorrupt(/DIFAT loop/));

  // Valid DIFAT sector (full 512 bytes ending with ENDOFCHAIN) succeeds cleanly
  const validDifatSector = Buffer.alloc(512, 0xff);
  validDifatSector.writeUInt32LE(ENDOFCHAIN, 508);
  const validDifat = Buffer.concat([base, validDifatSector]);
  validDifat.writeUInt32LE(baseSectors, 0x44);
  validDifat.writeUInt32LE(1, 0x48);
  assert.deepEqual(readCompoundFile(validDifat).read('Doc'), Buffer.from('hello cfb'));
});

/* -------------------- 5. CFB chain() immediate cycle & limit checks -------------------- */

test('CFB chain() rejects cycles immediately and enforces exact sector limits without off-by-one overrun', () => {
  // Off-by-one limit overrun in mini-FAT: 2 mini-sectors (data.length=128, limit=2), chain [0 -> 1 -> 2 -> END]
  const miniPayload = Buffer.alloc(120, 0x33);
  const miniOverrun = Buffer.from(compoundFile([{ name: 'Mini', data: miniPayload }]));
  const miniFatSector = miniOverrun.readUInt32LE(0x3c);
  const miniFatBase = (miniFatSector + 1) * 512;
  miniOverrun.writeUInt32LE(1, miniFatBase + 0 * 4);
  miniOverrun.writeUInt32LE(2, miniFatBase + 1 * 4);
  miniOverrun.writeUInt32LE(ENDOFCHAIN, miniFatBase + 2 * 4);
  assert.throws(() => readCompoundFile(miniOverrun).read('Mini'), isCorrupt(/broken sector chain/));

  // Mini-FAT self-loop: miniFat[0] = 0
  const miniSelfLoop = Buffer.from(compoundFile([{ name: 'Mini', data: miniPayload }]));
  miniSelfLoop.writeUInt32LE(0, miniFatBase + 0 * 4);
  assert.throws(() => readCompoundFile(miniSelfLoop).read('Mini'), isCorrupt(/broken sector chain/));

  // Mini-FAT 2-node cycle: miniFat[0] = 1, miniFat[1] = 0
  const miniTwoCycle = Buffer.from(compoundFile([{ name: 'Mini', data: miniPayload }]));
  miniTwoCycle.writeUInt32LE(1, miniFatBase + 0 * 4);
  miniTwoCycle.writeUInt32LE(0, miniFatBase + 1 * 4);
  assert.throws(() => readCompoundFile(miniTwoCycle).read('Mini'), isCorrupt(/broken sector chain/));

  // Regular FAT 2-node cycle and off-by-one limit overrun
  const bigBase = compoundFile([{ name: 'Big', data: Buffer.alloc(4096, 0x42) }]);
  const fatSector = bigBase.readUInt32LE(0x4c);
  const fatBase = (fatSector + 1) * 512;
  const sectorCount = Math.ceil((bigBase.length - 512) / 512);

  // Regular FAT 2-node cycle: sector 0 -> 1 -> 0
  const fatCycle = Buffer.from(bigBase);
  fatCycle.writeUInt32LE(1, fatBase + 0 * 4);
  fatCycle.writeUInt32LE(0, fatBase + 1 * 4);
  assert.throws(() => readCompoundFile(fatCycle).read('Big'), isCorrupt(/broken sector chain/));

  // Regular FAT chain of length sectorCount + 1 (skips directory sector so directory loads, then overruns sectorCount)
  const dirSector = bigBase.readUInt32LE(0x30);
  const fatOverrun = Buffer.from(bigBase);
  const nodes = [];
  for (let i = 0; nodes.length < sectorCount + 1; i++) if (i !== dirSector) nodes.push(i);
  for (let i = 0; i < nodes.length - 1; i++) fatOverrun.writeUInt32LE(nodes[i + 1], fatBase + nodes[i] * 4);
  fatOverrun.writeUInt32LE(ENDOFCHAIN, fatBase + nodes.at(-1) * 4);
  assert.throws(() => readCompoundFile(fatOverrun).read('Big'), isCorrupt(/broken sector chain/));

  // Regular FAT self-loop: sector 0 -> 0
  const fatSelfLoop = Buffer.from(bigBase);
  fatSelfLoop.writeUInt32LE(0, fatBase + 0 * 4);
  assert.throws(() => readCompoundFile(fatSelfLoop).read('Big'), isCorrupt(/broken sector chain/));
});
