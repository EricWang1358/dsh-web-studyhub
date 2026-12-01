import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadAudio, m4aSeconds } from "../lib/audio-file.js";

const memoryFile = (bytes) => ({
  async read(buffer, offset, length, position) {
    const start = Math.max(0, position ?? 0);
    const available = Math.max(0, bytes.length - start);
    const count = Math.min(length, available);
    if (count > 0) bytes.copy(buffer, offset, start, start + count);
    return { bytesRead: count };
  },
});

const box = (type, body) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length, 0);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, body]);
};

const ftypBox = () => box("ftyp", Buffer.from("M4A \x00\x00\x02\x00M4A isom", "latin1"));

const mvhdV0 = (timescale, duration, bodyLen = 100) => {
  const body = Buffer.alloc(bodyLen);
  body[0] = 0;
  body.writeUInt32BE(timescale, 12);
  body.writeUInt32BE(duration, 16);
  return box("mvhd", body);
};

const mvhdV1 = (timescale, duration, bodyLen = 112) => {
  const body = Buffer.alloc(bodyLen);
  body[0] = 1;
  body.writeUInt32BE(timescale, 20);
  body.writeBigUInt64BE(BigInt(duration), 24);
  return box("mvhd", body);
};

const aiffWithComm = ({ frames, exponent, mantissa, sign = 0 }) => {
  const comm = Buffer.alloc(26);
  comm.write("COMM", 0, "latin1");
  comm.writeUInt32BE(18, 4);
  comm.writeUInt16BE(1, 8);
  comm.writeUInt32BE(frames, 10);
  comm.writeUInt16BE(16, 14);
  comm.writeUInt16BE((sign ? 0x8000 : 0) | (exponent & 0x7fff), 16);
  comm.writeBigUInt64BE(BigInt(mantissa), 18);
  const ssnd = Buffer.from("SSND\0\0\0\x08\0\0\0\0\0\0\0\0", "latin1");
  const head = Buffer.alloc(12);
  head.write("FORM", 0, "latin1");
  head.writeUInt32BE(4 + comm.length + ssnd.length, 4);
  head.write("AIFF", 8, "latin1");
  return Buffer.concat([head, comm, ssnd]);
};

test("m4aSeconds returns null instead of throwing RangeError on truncated moov/mvhd", async () => {
  // mvhd v0 with < 20 body bytes (19 bytes)
  const v0Short = Buffer.concat([
    ftypBox(),
    box("moov", Buffer.concat([Buffer.from([0, 0, 0, 28]), Buffer.from("mvhd", "latin1"), Buffer.alloc(19, 0)])),
  ]);
  assert.equal(await m4aSeconds(memoryFile(v0Short), v0Short.length), null);

  // mvhd v1 with < 32 body bytes (31 bytes)
  const v1Body = Buffer.alloc(31, 0);
  v1Body[0] = 1;
  const v1Short = Buffer.concat([
    ftypBox(),
    box("moov", Buffer.concat([Buffer.from([0, 0, 0, 40]), Buffer.from("mvhd", "latin1"), v1Body])),
  ]);
  assert.equal(await m4aSeconds(memoryFile(v1Short), v1Short.length), null);

  // "mvhd" at the very end of moov with 0 body bytes
  const zeroBody = Buffer.concat([
    ftypBox(),
    box("moov", Buffer.concat([Buffer.from([0, 0, 0, 28]), Buffer.from("mvhd", "latin1")])),
  ]);
  assert.equal(await m4aSeconds(memoryFile(zeroBody), zeroBody.length), null);
});

test("m4aSeconds returns null instead of throwing RangeError on early EOF box headers", async () => {
  // File shorter than reported size, causing head.length < 8 on next box read
  const bytes = ftypBox();
  assert.equal(await m4aSeconds(memoryFile(bytes), bytes.length + 100), null);

  // 64-bit extended size box truncated mid-header (head.length === 10 < 16)
  const extTruncated = Buffer.concat([ftypBox(), Buffer.from([0, 0, 0, 1]), Buffer.from("moov", "latin1"), Buffer.alloc(2)]);
  assert.equal(await m4aSeconds(memoryFile(extTruncated), extTruncated.length + 100), null);

  // 64-bit extended size box with invalid size < 16
  const extInvalidSize = Buffer.alloc(16);
  extInvalidSize.writeUInt32BE(1, 0);
  extInvalidSize.write("free", 4, "latin1");
  extInvalidSize.writeBigUInt64BE(12n, 8);
  const extBad = Buffer.concat([ftypBox(), extInvalidSize]);
  assert.equal(await m4aSeconds(memoryFile(extBad), extBad.length), null);
});

test("m4aSeconds returns null on corrupt mvhd version instead of reading wrong offsets", async () => {
  for (const version of [2, 99]) {
    const body = Buffer.alloc(100);
    body[0] = version;
    body.writeUInt32BE(1000, 12);
    body.writeUInt32BE(5000, 16);
    const bytes = Buffer.concat([ftypBox(), box("moov", box("mvhd", body))]);
    assert.equal(await m4aSeconds(memoryFile(bytes), bytes.length), null, `version ${version} returns null`);
  }
});

test("m4aSeconds returns exact duration / timescale for valid v0 and v1 mvhd, and null when timescale is 0", async () => {
  const v0 = Buffer.concat([ftypBox(), box("moov", mvhdV0(1000, 45250))]);
  assert.equal(await m4aSeconds(memoryFile(v0), v0.length), 45.25);

  const v1 = Buffer.concat([ftypBox(), box("moov", mvhdV1(48000, 48000n * 3600n * 5n))]);
  assert.equal(await m4aSeconds(memoryFile(v1), v1.length), 18000);

  const zeroDuration = Buffer.concat([ftypBox(), box("moov", mvhdV0(1000, 0))]);
  assert.equal(await m4aSeconds(memoryFile(zeroDuration), zeroDuration.length), 0);

  const zeroTimescale = Buffer.concat([ftypBox(), box("moov", mvhdV0(0, 5000))]);
  assert.equal(await m4aSeconds(memoryFile(zeroTimescale), zeroTimescale.length), null);
});

test("loadAudio(measureOnly: true) resolves with seconds: null on a temp .m4a with truncated mvhd", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "audio-m4a-bounds-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "truncated-mvhd.m4a");
  const bytes = Buffer.concat([
    ftypBox(),
    box("moov", Buffer.concat([Buffer.from([0, 0, 0, 28]), Buffer.from("mvhd", "latin1"), Buffer.alloc(15, 0)])),
  ]);
  await writeFile(file, bytes);

  const measured = await loadAudio({ path: file, measureOnly: true });
  assert.equal(measured.ext, ".m4a");
  assert.equal(measured.seconds, null);
  assert.equal(measured.parts, 1);

  const loaded = await loadAudio({ path: file });
  assert.equal(loaded.ext, ".m4a");
  assert.equal(loaded.seconds, null);
  assert.equal(loaded.chunks.length, 1);
});

test("loadAudio(measureOnly: true) resolves with seconds: null on a temp .aiff with corrupt COMM rate/exponent", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "audio-aiff-bounds-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  // exponent = 0x7fff (IEEE 754 extended Inf/NaN -> rate = Infinity -> previously frames / Infinity = 0)
  const infRateFile = join(dir, "inf-rate.aiff");
  await writeFile(infRateFile, aiffWithComm({ frames: 48000, exponent: 0x7fff, mantissa: 0x8000000000000000n }));
  const infMeasured = await loadAudio({ path: infRateFile, measureOnly: true });
  assert.equal(infMeasured.ext, ".aiff");
  assert.equal(infMeasured.seconds, null);

  // exponent = 0x7fff, mantissa = 0 (rate = NaN)
  const nanRateFile = join(dir, "nan-rate.aiff");
  await writeFile(nanRateFile, aiffWithComm({ frames: 48000, exponent: 0x7fff, mantissa: 0n }));
  const nanMeasured = await loadAudio({ path: nanRateFile, measureOnly: true });
  assert.equal(nanMeasured.ext, ".aiff");
  assert.equal(nanMeasured.seconds, null);

  // subnormal rate causing frames / rate === Infinity (previously threw AUDIO_TOO_LONG)
  const subnormalRateFile = join(dir, "subnormal-rate.aiff");
  await writeFile(subnormalRateFile, aiffWithComm({ frames: 1000, exponent: 15400, mantissa: 1n }));
  const subnormalMeasured = await loadAudio({ path: subnormalRateFile, measureOnly: true });
  assert.equal(subnormalMeasured.ext, ".aiff");
  assert.equal(subnormalMeasured.seconds, null);

  // negative 80-bit sample rate (sign bit 0x80 set on exponent MSB)
  const negRateFile = join(dir, "negative-rate.aiff");
  await writeFile(negRateFile, aiffWithComm({ frames: 441000, exponent: 0x400e, mantissa: 0xac44000000000000n, sign: 1 }));
  const negMeasured = await loadAudio({ path: negRateFile, measureOnly: true });
  assert.equal(negMeasured.ext, ".aiff");
  assert.equal(negMeasured.seconds, null);

  // truncated COMM chunk (chunkSize < 18) followed by bytes that look like a rate/frame count
  const shortComm = Buffer.alloc(14);
  shortComm.write("COMM", 0, "latin1");
  shortComm.writeUInt32BE(6, 4);
  shortComm.writeUInt16BE(1, 8);
  shortComm.writeUInt32BE(44100 * 5, 10);
  const trailing = Buffer.alloc(20);
  trailing.writeUInt16BE(16, 0);
  trailing.writeUInt16BE(0x400e, 2);
  trailing.writeBigUInt64BE(0xac44000000000000n, 4);
  const form = Buffer.alloc(12);
  form.write("FORM", 0, "latin1");
  form.writeUInt32BE(4 + shortComm.length + trailing.length, 4);
  form.write("AIFF", 8, "latin1");
  const shortCommFile = join(dir, "short-comm.aiff");
  await writeFile(shortCommFile, Buffer.concat([form, shortComm, trailing]));
  const shortCommMeasured = await loadAudio({ path: shortCommFile, measureOnly: true });
  assert.equal(shortCommMeasured.ext, ".aiff");
  assert.equal(shortCommMeasured.seconds, null);
});

test("m4aSeconds and loadAudio treat all-1s mvhd unknown-duration sentinels as null instead of AUDIO_TOO_LONG", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "audio-m4a-sentinel-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const v0Sentinel = Buffer.concat([ftypBox(), box("moov", mvhdV0(1000, 0xffffffff))]);
  assert.equal(await m4aSeconds(memoryFile(v0Sentinel), v0Sentinel.length), null);

  const v1Sentinel = Buffer.concat([ftypBox(), box("moov", mvhdV1(1000, 0xffffffffffffffffn))]);
  assert.equal(await m4aSeconds(memoryFile(v1Sentinel), v1Sentinel.length), null);

  for (const [name, bytes] of [["v0-unknown.m4a", v0Sentinel], ["v1-unknown.m4a", v1Sentinel]]) {
    const file = join(dir, name);
    await writeFile(file, bytes);
    const measured = await loadAudio({ path: file, measureOnly: true });
    assert.equal(measured.seconds, null, `${name} measureOnly returns null`);
    const loaded = await loadAudio({ path: file, ffmpeg: null });
    assert.equal(loaded.seconds, null, `${name} loadAudio returns null instead of AUDIO_TOO_LONG`);
  }
});

test("m4aSeconds clamps huge moov boxSize to remaining file size and rejects unsafe integers", async () => {
  const makeSpyFile = (bytes) => {
    const requestedLengths = [];
    const base = memoryFile(bytes);
    return {
      requestedLengths,
      async read(buffer, offset, length, position) {
        requestedLengths.push(length);
        return base.read(buffer, offset, length, position);
      },
    };
  };

  // 64-bit boxSize = 0xffffffffffffffffn in a 36-byte file
  const extHead = Buffer.alloc(16);
  extHead.writeUInt32BE(1, 0);
  extHead.write("moov", 4, "latin1");
  extHead.writeBigUInt64BE(0xffffffffffffffffn, 8);
  const huge64 = Buffer.concat([ftypBox(), extHead]);
  const spy64 = makeSpyFile(huge64);
  assert.equal(await m4aSeconds(spy64, huge64.length), null);
  assert.ok(spy64.requestedLengths.every((len) => len <= huge64.length));

  // 32-bit boxSize = 100_000_000 in a 40-byte file containing valid-looking mvhd bytes
  const head32 = Buffer.alloc(8);
  head32.writeUInt32BE(100_000_000, 0);
  head32.write("moov", 4, "latin1");
  const huge32 = Buffer.concat([ftypBox(), head32, Buffer.alloc(12)]);
  const spy32 = makeSpyFile(huge32);
  assert.equal(await m4aSeconds(spy32, huge32.length), null);
  assert.ok(spy32.requestedLengths.every((len) => len <= huge32.length));
});

test("m4aSeconds survives byte-by-byte truncation across every prefix length of v0 and v1 M4A", async () => {
  const v0Full = Buffer.concat([ftypBox(), box("moov", mvhdV0(1000, 12345))]);
  for (let len = 0; len <= v0Full.length; len++) {
    const prefix = v0Full.subarray(0, len);
    const result = await m4aSeconds(memoryFile(prefix), prefix.length);
    if (len < ftypBox().length + 8 + 8 + 20) assert.equal(result, null, `v0 prefix ${len}`);
    else assert.equal(result, 12.345, `v0 prefix ${len}`);
  }

  const v1Full = Buffer.concat([ftypBox(), box("moov", mvhdV1(48000, 96000n))]);
  for (let len = 0; len <= v1Full.length; len++) {
    const prefix = v1Full.subarray(0, len);
    const result = await m4aSeconds(memoryFile(prefix), prefix.length);
    if (len < ftypBox().length + 8 + 8 + 32) assert.equal(result, null, `v1 prefix ${len}`);
    else assert.equal(result, 2, `v1 prefix ${len}`);
  }
});
