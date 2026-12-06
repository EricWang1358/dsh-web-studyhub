import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadAudio,
  splitWav,
  splitWavQuiet,
  wavInfo,
  wavInfoFromFile,
} from "../lib/audio-file.js";
import { groqPlan } from "../lib/groq.js";

const REAL_M4A_FIXTURE = fileURLToPath(new URL("./fixtures/wp6-tone.m4a", import.meta.url));

const memoryFile = (bytes) => ({
  async read(buffer, offset, length, position) {
    const start = Math.max(0, position ?? 0);
    const available = Math.max(0, bytes.length - start);
    const count = Math.min(length, available);
    if (count > 0) bytes.copy(buffer, offset, start, start + count);
    return { bytesRead: count };
  },
});

function buildWav({
  tag = 1,
  channels = 1,
  sampleRate = 16000,
  byteRate = 32000,
  blockAlign = 2,
  bits = 16,
  fmtSize = 16,
  fmtExtra = Buffer.alloc(0),
  data = Buffer.alloc(320, 0),
  dataSizeOverride = null,
  prefixChunks = [],
} = {}) {
  const fmtBody = Buffer.alloc(16);
  fmtBody.writeUInt16LE(tag, 0);
  fmtBody.writeUInt16LE(channels, 2);
  fmtBody.writeUInt32LE(sampleRate, 4);
  fmtBody.writeUInt32LE(byteRate, 8);
  fmtBody.writeUInt16LE(blockAlign, 12);
  fmtBody.writeUInt16LE(bits, 14);
  const actualFmtBody = fmtSize < 16 ? fmtBody.subarray(0, fmtSize) : Buffer.concat([fmtBody, fmtExtra]);
  const fmtHead = Buffer.alloc(8);
  fmtHead.write("fmt ", 0, "latin1");
  fmtHead.writeUInt32LE(fmtSize, 4);
  const fmtPad = actualFmtBody.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0);

  const dataHead = Buffer.alloc(8);
  dataHead.write("data", 0, "latin1");
  dataHead.writeUInt32LE(dataSizeOverride === null ? data.length : dataSizeOverride, 4);

  const body = Buffer.concat([...prefixChunks, fmtHead, actualFmtBody, fmtPad, dataHead, data]);
  const riff = Buffer.alloc(12);
  riff.write("RIFF", 0, "latin1");
  riff.writeUInt32LE(4 + body.length, 4);
  riff.write("WAVE", 8, "latin1");
  return Buffer.concat([riff, body]);
}

const box = (type, ...parts) => {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length, 0);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, body]);
};

const box64 = (type, sizeValue, ...parts) => {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(16);
  head.writeUInt32BE(1, 0);
  head.write(type, 4, "latin1");
  head.writeBigUInt64BE(BigInt(sizeValue), 8);
  return Buffer.concat([head, body]);
};

const full = (type, version, flags, ...parts) => {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(((version << 24) | flags) >>> 0, 0);
  return box(type, head, ...parts);
};

const words = (values) => {
  const out = Buffer.alloc(values.length * 4);
  values.forEach((value, i) => out.writeUInt32BE(value >>> 0, i * 4));
  return out;
};
const u32 = (...values) => words(values);
const u64 = (value) => {
  const out = Buffer.alloc(8);
  out.writeBigUInt64BE(BigInt(value), 0);
  return out;
};

const STSD = full(
  "stsd",
  0,
  0,
  u32(1),
  box(
    "mp4a",
    Buffer.alloc(6),
    Buffer.from([0, 1]),
    Buffer.alloc(8),
    Buffer.from([0, 1, 0, 16, 0, 0, 0, 0, 0x3e, 0x80, 0, 0]),
    full("esds", 0, 0, Buffer.from([3, 25, 0, 1, 0, 4, 17, 0x40, 0x15, 0, 0, 0, 0, 0, 0x5d, 0xc0, 0, 0, 0x5d, 0xc0, 5, 2, 0x14, 0x08, 6, 1, 2])),
  ),
);

function buildM4a({
  version = 0,
  fixedSize = 0,
  samples = [Buffer.alloc(8, 0x11), Buffer.alloc(8, 0x22), Buffer.alloc(8, 0x33)],
  durationPerSample = 1024,
  timescale = 16000,
  movieTimescale = 1000,
  movieDurationOverride = null,
  moovFirst = false,
  co64 = false,
  overrides = {},
} = {}) {
  const totalDuration = samples.length * durationPerSample;
  const movieDuration = movieDurationOverride ?? Math.round((totalDuration / timescale) * movieTimescale);
  const ftyp = overrides.ftyp || box("ftyp", Buffer.from("M4A "), u32(512), Buffer.from("M4A isomiso2"));
  const mdatPayload = Buffer.concat(samples);
  const mdat = overrides.mdat || box("mdat", mdatPayload);

  const mvhdBox =
    overrides.mvhd ||
    (version === 1
      ? full("mvhd", 1, 0, u64(0), u64(0), u32(movieTimescale), u64(movieDuration), u32(0x00010000), Buffer.from([1, 0]), Buffer.alloc(10), Buffer.alloc(36), Buffer.alloc(24), u32(2))
      : full("mvhd", 0, 0, u32(0, 0, movieTimescale, movieDuration, 0x00010000), Buffer.from([1, 0]), Buffer.alloc(10), Buffer.alloc(36), Buffer.alloc(24), u32(2)));

  const mdhdBox =
    overrides.mdhd ||
    (version === 1
      ? full("mdhd", 1, 0, u64(0), u64(0), u32(timescale), u64(totalDuration), Buffer.from([0x55, 0xc4, 0, 0]))
      : full("mdhd", 0, 0, u32(0, 0, timescale, totalDuration), Buffer.from([0x55, 0xc4, 0, 0])));

  const hdlrBox = overrides.hdlr || full("hdlr", 0, 0, u32(0), Buffer.from("soun"), Buffer.alloc(12), Buffer.from("SoundHandler\0"));
  const stsdBox = overrides.stsd || STSD;
  const sttsBox = overrides.stts || full("stts", 0, 0, u32(1, samples.length, durationPerSample));
  const stscBox = overrides.stsc || full("stsc", 0, 0, u32(1, 1, samples.length, 1));
  const stszBox =
    overrides.stsz ||
    (fixedSize > 0
      ? full("stsz", 0, 0, u32(fixedSize, samples.length))
      : full("stsz", 0, 0, u32(0, samples.length), words(samples.map((s) => s.length))));

  const makeMoov = (offset) => {
    const stcoBox = overrides.stco || (co64 ? full("co64", 0, 0, u32(1), u64(offset)) : full("stco", 0, 0, u32(1, offset)));
    return box(
      "moov",
      mvhdBox,
      box(
        "trak",
        full("tkhd", 0, 3, u32(0, 0, 1, 0, movieDuration), Buffer.alloc(32), Buffer.alloc(36), u32(0, 0)),
        box("mdia", mdhdBox, hdlrBox, box("minf", full("smhd", 0, 0, u32(0)), box("dinf", full("dref", 0, 0, u32(1), full("url ", 0, 1))), box("stbl", stsdBox, sttsBox, stscBox, stszBox, stcoBox))),
      ),
    );
  };

  if (!moovFirst) return Buffer.concat([ftyp, mdat, makeMoov(ftyp.length + 8)]);
  const moovSize = makeMoov(0).length;
  return Buffer.concat([ftyp, makeMoov(ftyp.length + moovSize + 8), mdat]);
}

const assertNoRawV8Error = (message, label) => {
  assert.doesNotMatch(
    message,
    /RangeError|ERR_OUT_OF_RANGE|out of range|The value of|offset/i,
    `${label}: raw V8 error leaked into user-facing message: ${message}`,
  );
};

test("wavInfo and wavInfoFromFile reject truncated/oversized fmt chunks and oversized chunk advance cleanly", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "wav-fmt-bounds-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  // fmt chunk declaring size=4 followed immediately by data chunk: must NOT read "data" bytes as sampleRate/byteRate
  const shortFmt = buildWav({ fmtSize: 4, data: Buffer.alloc(64, 0x11) });
  assert.equal(wavInfo(shortFmt), null, "wavInfo rejects fmt size < 16");
  assert.equal(await wavInfoFromFile(memoryFile(shortFmt), shortFmt.length), null, "wavInfoFromFile rejects fmt size < 16");

  // fmt chunk claiming size larger than remaining file bytes
  const oversizedFmt = buildWav({ fmtSize: 5000, data: Buffer.alloc(64, 0x22) });
  assert.equal(wavInfo(oversizedFmt), null, "wavInfo rejects fmt size > remaining bytes");
  assert.equal(await wavInfoFromFile(memoryFile(oversizedFmt), oversizedFmt.length), null, "wavInfoFromFile rejects fmt size > remaining bytes");

  // Unknown chunk declaring 0xffffffff before fmt: chunk advance must terminate cleanly without loop or crash
  const junkHead = Buffer.alloc(8);
  junkHead.write("JUNK", 0, "latin1");
  junkHead.writeUInt32LE(0xffffffff, 4);
  const maxChunkWav = buildWav({ prefixChunks: [junkHead], data: Buffer.alloc(64) });
  assert.equal(wavInfo(maxChunkWav), null, "wavInfo terminates on 0xffffffff chunk size");
  assert.equal(await wavInfoFromFile(memoryFile(maxChunkWav), maxChunkWav.length), null, "wavInfoFromFile terminates on 0xffffffff chunk size");

  for (const [name, bytes] of [
    ["short-fmt.wav", shortFmt],
    ["oversized-fmt.wav", oversizedFmt],
    ["max-chunk.wav", maxChunkWav],
  ]) {
    const file = join(dir, name);
    await writeFile(file, bytes);
    await assert.rejects(() => loadAudio({ path: file, measureOnly: true }), (err) => err?.code === "AUDIO_CORRUPT");
    await assert.rejects(() => loadAudio({ path: file, measureOnly: false, vad: false }), (err) => err?.code === "AUDIO_CORRUPT");
  }
});

test("wavInfo, wavInfoFromFile, and loadAudio reject zero/inconsistent WAV format fields without RangeError or OOM", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "wav-field-bounds-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const invalidCases = [
    ["blockAlign=0 (long >45m)", buildWav({ tag: 1, channels: 1, sampleRate: 16000, byteRate: 1, blockAlign: 0, bits: 16, data: Buffer.alloc(5000) })],
    ["byteRate=0", buildWav({ tag: 1, channels: 1, sampleRate: 16000, byteRate: 0, blockAlign: 2, bits: 16, data: Buffer.alloc(100) })],
    ["sampleRate=0", buildWav({ tag: 1, channels: 1, sampleRate: 0, byteRate: 32000, blockAlign: 2, bits: 16, data: Buffer.alloc(100) })],
    ["channels=0", buildWav({ tag: 1, channels: 0, sampleRate: 16000, byteRate: 32000, blockAlign: 2, bits: 16, data: Buffer.alloc(100) })],
    ["PCM bits=0", buildWav({ tag: 1, channels: 1, sampleRate: 16000, byteRate: 32000, blockAlign: 2, bits: 0, data: Buffer.alloc(100) })],
    ["PCM bits=12 (non-byte-multiple)", buildWav({ tag: 1, channels: 1, sampleRate: 16000, byteRate: 32000, blockAlign: 2, bits: 12, data: Buffer.alloc(100) })],
    ["PCM blockAlign < channels*(bits/8)", buildWav({ tag: 1, channels: 2, sampleRate: 16000, byteRate: 64000, blockAlign: 2, bits: 16, data: Buffer.alloc(100) })],
    ["IEEE float bits=0", buildWav({ tag: 3, channels: 1, sampleRate: 16000, byteRate: 64000, blockAlign: 4, bits: 0, data: Buffer.alloc(100) })],
    ["IEEE float blockAlign < channels*(bits/8)", buildWav({ tag: 3, channels: 2, sampleRate: 16000, byteRate: 128000, blockAlign: 4, bits: 32, data: Buffer.alloc(100) })],
    ["extensible 0xfffe inconsistent blockAlign", buildWav({ tag: 0xfffe, channels: 2, sampleRate: 16000, byteRate: 64000, blockAlign: 2, bits: 16, fmtSize: 40, fmtExtra: Buffer.alloc(24), data: Buffer.alloc(100) })],
  ];

  for (let i = 0; i < invalidCases.length; i++) {
    const [label, bytes] = invalidCases[i];
    assert.equal(wavInfo(bytes), null, `wavInfo should reject ${label}`);
    assert.equal(await wavInfoFromFile(memoryFile(bytes), bytes.length), null, `wavInfoFromFile should reject ${label}`);

    const file = join(dir, `invalid-${i}.wav`);
    await writeFile(file, bytes);
    await assert.rejects(
      () => loadAudio({ path: file, measureOnly: true }),
      (err) => err?.code === "AUDIO_CORRUPT",
      `loadAudio(measureOnly: true) should reject ${label} with AUDIO_CORRUPT`,
    );
    await assert.rejects(
      () => loadAudio({ path: file, measureOnly: false, vad: false }),
      (err) => err?.code === "AUDIO_CORRUPT",
      `loadAudio(measureOnly: false) should reject ${label} with AUDIO_CORRUPT`,
    );
  }
});

test("splitWav and splitWavQuiet enforce defense-in-depth on synthetic invalid info while keeping empty data valid", () => {
  const wav = buildWav({ data: Buffer.alloc(640) });
  const baseInfo = wavInfo(wav);
  assert.ok(baseInfo);

  const badInfos = [
    ["blockAlign=0", { ...baseInfo, blockAlign: 0 }],
    ["blockAlign=-2", { ...baseInfo, blockAlign: -2 }],
    ["byteRate=0", { ...baseInfo, byteRate: 0 }],
    ["byteRate=NaN", { ...baseInfo, byteRate: Number.NaN }],
    ["sampleRate=0", { ...baseInfo, sampleRate: 0 }],
    ["dataStart<0", { ...baseInfo, dataStart: -1 }],
    ["dataLength<0", { ...baseInfo, dataLength: -4 }],
    ["dataStart+dataLength > bytes.length", { ...baseInfo, dataLength: wav.length }],
  ];

  for (const [label, info] of badInfos) {
    assert.throws(() => splitWav(wav, info, 10), (err) => err?.code === "AUDIO_CORRUPT", `splitWav rejects ${label}`);
    assert.throws(() => splitWavQuiet(wav, info, 2), (err) => err?.code === "AUDIO_CORRUPT", `splitWavQuiet rejects ${label}`);
  }

  for (const badChunkSeconds of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => splitWav(wav, baseInfo, badChunkSeconds), (err) => err?.code === "AUDIO_CORRUPT");
  }
  for (const badParts of [0, -2, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => splitWavQuiet(wav, baseInfo, badParts), (err) => err?.code === "AUDIO_CORRUPT");
  }

  // Valid zero-length WAV data still returns []
  const emptyWav = buildWav({ data: Buffer.alloc(0) });
  const emptyInfo = wavInfo(emptyWav);
  assert.ok(emptyInfo);
  assert.equal(emptyInfo.dataLength, 0);
  assert.deepEqual(splitWav(emptyWav, emptyInfo, 10), []);
  assert.deepEqual(splitWavQuiet(emptyWav, emptyInfo, 2), []);
});

test("measureM4aFile shares parseM4a #2109 bounds: zero OOM on huge stsc/stsz, no V8 RangeError leak, and stts parity", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "m4a-measure-bounds-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const longMovieMs = 10 * 60 * 1000; // 10 minutes (> partSeconds=300 => parts=2)

  // Cases with valid long mvhd (> partSeconds) + malformed sample tables -> BOTH measureOnly and full loadAudio reject with AUDIO_UNSPLITTABLE and clean reason
  const longBadCases = [
    ["stsc entryCount=0x7fffffff (OOM guard)", buildM4a({ movieDurationOverride: longMovieMs, overrides: { stsc: full("stsc", 0, 0, u32(0x7fffffff, 1, 3, 1)) } })],
    ["stsc truncated header", buildM4a({ movieDurationOverride: longMovieMs, overrides: { stsc: box("stsc", Buffer.alloc(4)) } })],
    ["stsc first=0", buildM4a({ movieDurationOverride: longMovieMs, overrides: { stsc: full("stsc", 0, 0, u32(1, 0, 3, 1)) } })],
    ["stsc decreasing first", buildM4a({ movieDurationOverride: longMovieMs, overrides: { stsc: full("stsc", 0, 0, u32(2, 2, 1, 1, 1, 2, 1)) } })],
    ["stsz fixed > MAX_SAMPLES", buildM4a({ movieDurationOverride: longMovieMs, overrides: { stsz: full("stsz", 0, 0, u32(512, 0xffffffff)) } })],
    ["stsz fixed*count > file size", buildM4a({ movieDurationOverride: longMovieMs, overrides: { stsz: full("stsz", 0, 0, u32(1024, 5000)) } })],
    ["stsz truncated header", buildM4a({ movieDurationOverride: longMovieMs, overrides: { stsz: box("stsz", Buffer.alloc(6)) } })],
    ["stts truncated header", buildM4a({ movieDurationOverride: longMovieMs, overrides: { stts: box("stts", Buffer.alloc(5)) } })],
    ["stts truncated entries", buildM4a({ movieDurationOverride: longMovieMs, overrides: { stts: full("stts", 0, 0, u32(5, 1, 1024)) } })],
    ["stts sum > stsz count (parity with parseM4a)", buildM4a({ movieDurationOverride: longMovieMs, overrides: { stts: full("stts", 0, 0, u32(2, 2, 1024, 2, 1024)) } })],
    ["stco truncated header", buildM4a({ movieDurationOverride: longMovieMs, overrides: { stco: box("stco", Buffer.alloc(5)) } })],
    ["co64 truncated entries", buildM4a({ movieDurationOverride: longMovieMs, overrides: { stco: full("co64", 0, 0, u32(3), u64(36)) } })],
    ["co64 unsafe integer offset", buildM4a({ movieDurationOverride: longMovieMs, overrides: { stco: full("co64", 0, 0, u32(1), u64(BigInt(Number.MAX_SAFE_INTEGER) + 10n)) } })],
    ["hdlr truncated", buildM4a({ movieDurationOverride: longMovieMs, overrides: { hdlr: box("hdlr", Buffer.alloc(8)) } })],
    ["mdhd truncated v0", buildM4a({ movieDurationOverride: longMovieMs, overrides: { mdhd: box("mdhd", Buffer.alloc(16)) } })],
    ["mdhd invalid version 2", buildM4a({ movieDurationOverride: longMovieMs, overrides: { mdhd: full("mdhd", 2, 0, Buffer.alloc(36)) } })],
    ["stsd truncated", buildM4a({ movieDurationOverride: longMovieMs, overrides: { stsd: box("stsd", Buffer.alloc(4)) } })],
    ["stsd entryCount=0", buildM4a({ movieDurationOverride: longMovieMs, overrides: { stsd: full("stsd", 0, 0, u32(0)) } })],
    ["moov child 64-bit unsafe largesize", buildM4a({ movieDurationOverride: longMovieMs, overrides: { stts: box64("stts", BigInt(Number.MAX_SAFE_INTEGER) + 10n) } })],
  ];

  for (let i = 0; i < longBadCases.length; i++) {
    const [label, bytes] = longBadCases[i];
    const file = join(dir, `bad-m4a-${i}.m4a`);
    await writeFile(file, bytes);

    let measureErr = null;
    try {
      await loadAudio({ path: file, measureOnly: true, partSeconds: 300 });
    } catch (error) {
      measureErr = error;
    }
    assert.ok(measureErr, `measureOnly should reject ${label}`);
    assert.equal(measureErr.code, "AUDIO_UNSPLITTABLE", `measureOnly code for ${label}`);
    assertNoRawV8Error(measureErr.message, `measureOnly ${label}`);

    let fullErr = null;
    try {
      await loadAudio({ path: file, measureOnly: false, partSeconds: 300 });
    } catch (error) {
      fullErr = error;
    }
    assert.ok(fullErr, `full loadAudio should reject ${label}`);
    assert.equal(fullErr.code, "AUDIO_UNSPLITTABLE", `full loadAudio code for ${label}`);
    assertNoRawV8Error(fullErr.message, `full ${label}`);
    assert.equal(measureErr.message, fullErr.message, `measureOnly and full loadAudio error messages match for ${label}`);
  }

  // Top-level non-safe 64-bit largesize and truncated mvhd: measureOnly and full loadAudio both fall back cleanly without crashing
  const ftyp = box("ftyp", Buffer.from("M4A "), u32(512), Buffer.from("M4A isomiso2"));
  const topUnsafe64 = Buffer.concat([ftyp, box64("moov", BigInt(Number.MAX_SAFE_INTEGER) + 10n)]);
  const truncMvhd = buildM4a({ overrides: { mvhd: box("mvhd", Buffer.alloc(10)) } });

  for (const [name, bytes] of [
    ["top-unsafe-64.m4a", topUnsafe64],
    ["trunc-mvhd.m4a", truncMvhd],
  ]) {
    const file = join(dir, name);
    await writeFile(file, bytes);
    const measured = await loadAudio({ path: file, measureOnly: true, partSeconds: 300 });
    assert.equal(measured.ext, ".m4a");
    assert.equal(measured.seconds, null);
    assert.equal(measured.parts, 1);

    const loaded = await loadAudio({ path: file, measureOnly: false, partSeconds: 300 });
    assert.equal(loaded.ext, ".m4a");
    assert.equal(loaded.seconds, null);
    assert.equal(loaded.chunks.length, 1);
  }
});

test("valid WAV variants (PCM, IEEE float, extensible 0xfffe, compressed) and valid M4A still measure and split cleanly", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "audio-valid-variants-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  // Odd-length JUNK chunk before fmt to verify RIFF 2-byte word alignment padding still works
  const oddJunk = Buffer.concat([Buffer.from("JUNK", "latin1"), Buffer.from([3, 0, 0, 0]), Buffer.from("abc\0", "latin1")]);

  const validWavs = [
    ["pcm16", buildWav({ tag: 1, channels: 2, sampleRate: 16000, byteRate: 64000, blockAlign: 4, bits: 16, prefixChunks: [oddJunk], data: Buffer.alloc(64000) }), 1],
    ["ieee-float", buildWav({ tag: 3, channels: 1, sampleRate: 16000, byteRate: 64000, blockAlign: 4, bits: 32, data: Buffer.alloc(64000) }), 1],
    ["extensible-0xfffe", buildWav({ tag: 0xfffe, channels: 2, sampleRate: 16000, byteRate: 64000, blockAlign: 4, bits: 16, fmtSize: 40, fmtExtra: Buffer.alloc(24), data: Buffer.alloc(64000) }), 1],
    ["compressed-adpcm-4bit", buildWav({ tag: 2, channels: 1, sampleRate: 8000, byteRate: 4055, blockAlign: 256, bits: 4, data: Buffer.alloc(4055) }), 1],
    ["compressed-mp3-in-wav-0bit", buildWav({ tag: 85, channels: 1, sampleRate: 44100, byteRate: 16000, blockAlign: 1, bits: 0, data: Buffer.alloc(16000) }), 1],
    ["streamed-wav-size-zero", buildWav({ tag: 1, channels: 1, sampleRate: 16000, byteRate: 32000, blockAlign: 2, bits: 16, data: Buffer.alloc(32000), dataSizeOverride: 0 }), 1],
  ];

  for (const [name, bytes, expectedSec] of validWavs) {
    const info = wavInfo(bytes);
    assert.ok(info, `wavInfo accepts ${name}`);
    assert.ok(Math.abs(info.seconds - expectedSec) < 0.01, `wavInfo seconds for ${name}`);
    const fileInfo = await wavInfoFromFile(memoryFile(bytes), bytes.length);
    assert.deepEqual(fileInfo, info, `wavInfoFromFile matches wavInfo for ${name}`);

    const file = join(dir, `${name}.wav`);
    await writeFile(file, bytes);
    const measured = await loadAudio({ path: file, measureOnly: true });
    const loaded = await loadAudio({ path: file, measureOnly: false, vad: false });
    assert.equal(measured.ext, ".wav");
    assert.equal(measured.seconds, loaded.seconds);
    assert.equal(measured.parts, loaded.chunks.length);
  }

  // Valid v0 variable and v1 fixed+co64 M4A files measure identically in measureOnly and full loadAudio, and split cleanly
  const longSamples = Array.from({ length: 10 }, (_, i) => Buffer.alloc(16, 0x30 + i));
  const v0M4a = buildM4a({ version: 0, samples: longSamples, durationPerSample: 16000 * 60, timescale: 16000, movieTimescale: 1000 }); // 10 min
  const v1M4a = buildM4a({ version: 1, fixedSize: 16, samples: longSamples, durationPerSample: 48000 * 60, timescale: 48000, movieTimescale: 1000, co64: true, moovFirst: true });

  for (const [name, bytes] of [
    ["valid-v0.m4a", v0M4a],
    ["valid-v1-co64.m4a", v1M4a],
  ]) {
    const file = join(dir, name);
    await writeFile(file, bytes);
    const measured = await loadAudio({ path: file, measureOnly: true, partSeconds: 300 });
    const loaded = await loadAudio({ path: file, measureOnly: false, partSeconds: 300 });
    assert.equal(measured.ext, ".m4a");
    assert.equal(measured.seconds, 600);
    assert.equal(measured.parts, 2);
    assert.equal(loaded.seconds, 600);
    assert.equal(loaded.chunks.length, 2);
  }

  // Real M4A fixture: measureOnly agrees with full loadAudio
  const fixtureMeasured = await loadAudio({ path: REAL_M4A_FIXTURE, measureOnly: true });
  const fixtureLoaded = await loadAudio({ path: REAL_M4A_FIXTURE, measureOnly: false });
  assert.equal(fixtureMeasured.ext, ".m4a");
  assert.equal(fixtureMeasured.seconds, fixtureLoaded.seconds);
  assert.equal(fixtureMeasured.parts, fixtureLoaded.chunks.length);

  // Downstream groqPlan rejects malformed PCM WAV cleanly instead of OOB readInt16LE in toSpeechWav
  const badStereoWav = buildWav({ tag: 1, channels: 2, sampleRate: 44100, byteRate: 176400, blockAlign: 2, bits: 16, data: Buffer.alloc(100) });
  const plan = await groqPlan({ bytes: badStereoWav, kind: ".wav", ffmpeg: null });
  assert.equal(plan.error, "读不出 WAV 文件头");
});
