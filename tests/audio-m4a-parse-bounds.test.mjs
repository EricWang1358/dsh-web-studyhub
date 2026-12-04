import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { M4aError, parseM4a } from "../lib/audio-m4a.js";
import { loadAudio } from "../lib/audio-file.js";

const FIXTURE = new URL("./fixtures/wp6-tone.m4a", import.meta.url);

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
  moovFirst = false,
  co64 = false,
  overrides = {},
} = {}) {
  const totalDuration = samples.length * durationPerSample;
  const movieDuration = Math.round((totalDuration / timescale) * movieTimescale);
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

const assertUnreadable = (bytes, label) => {
  assert.throws(
    () => parseM4a(bytes),
    (error) => {
      assert.ok(error instanceof M4aError, `${label}: expected M4aError, got ${error?.name}: ${error?.message}`);
      assert.equal(error.code, "M4A_UNREADABLE", `${label}: expected M4A_UNREADABLE, got ${error.code}`);
      return true;
    },
  );
};

test("stsz fixed-size OOM attacks reject immediately with M4A_UNREADABLE", () => {
  const hugeFixed = buildM4a({ overrides: { stsz: full("stsz", 0, 0, u32(512, 0xffffffff)) } });
  assertUnreadable(hugeFixed, "fixed=512 count=0xffffffff");

  const oneByteBase = buildM4a();
  const countOverFile = buildM4a({ overrides: { stsz: full("stsz", 0, 0, u32(1, oneByteBase.length + 1)) } });
  assertUnreadable(countOverFile, "fixed=1 count=bytes.length+1");

  const hugeCountFixedOne = buildM4a({ overrides: { stsz: full("stsz", 0, 0, u32(1, 0xffffffff)) } });
  assertUnreadable(hugeCountFixedOne, "fixed=1 count=0xffffffff");
});

test("boxes() rejects truncated 64-bit sizes, unsafe integer sizes, and undersized headers", () => {
  const ftyp = box("ftyp", Buffer.from("M4A "), u32(512), Buffer.from("M4A isomiso2"));
  assertUnreadable(Buffer.concat([ftyp, box("free").subarray(0, 0), Buffer.from([0, 0, 0, 1, 0x6d, 0x6f, 0x6f, 0x76, 0, 0, 0, 0])]), "truncated 64-bit box header");
  assertUnreadable(Buffer.concat([ftyp, box64("moov", 0xffffffffffffffffn)]), "64-bit unsafe integer box size");
  assertUnreadable(Buffer.concat([ftyp, box64("moov", BigInt(Number.MAX_SAFE_INTEGER) + 10n)]), "64-bit > MAX_SAFE_INTEGER box size");
  assertUnreadable(Buffer.concat([ftyp, box64("moov", 12n)]), "64-bit box size < 16");

  const badSmallBox = Buffer.alloc(8);
  badSmallBox.writeUInt32BE(4, 0);
  badSmallBox.write("free", 4, "latin1");
  assertUnreadable(Buffer.concat([ftyp, badSmallBox]), "32-bit box size < 8");

  // size === 0 extends to parent/file end and remains valid
  const base = buildM4a({ moovFirst: true });
  const mdatAt = base.indexOf("mdat") - 4;
  const zeroSizeMdat = Buffer.from(base);
  zeroSizeMdat.writeUInt32BE(0, mdatAt);
  const parsed = parseM4a(zeroSizeMdat);
  assert.equal(parsed.samples.count, 3);
});

test("truncated or invalid-version mvhd, hdlr, mdhd, and stsd throw M4A_UNREADABLE", () => {
  for (const len of [0, 3, 4, 15]) {
    assertUnreadable(buildM4a({ overrides: { mvhd: box("mvhd", Buffer.alloc(len)) } }), `mvhd v0 len=${len}`);
  }
  for (const len of [16, 20, 23]) {
    const body = Buffer.alloc(len);
    body[0] = 1;
    assertUnreadable(buildM4a({ overrides: { mvhd: box("mvhd", body) } }), `mvhd v1 len=${len}`);
  }
  assertUnreadable(buildM4a({ overrides: { mvhd: full("mvhd", 2, 0, Buffer.alloc(32)) } }), "mvhd invalid version 2");

  for (const len of [0, 4, 8, 11]) {
    assertUnreadable(buildM4a({ overrides: { hdlr: box("hdlr", Buffer.alloc(len)) } }), `hdlr len=${len}`);
  }

  for (const len of [0, 4, 16, 21]) {
    assertUnreadable(buildM4a({ overrides: { mdhd: box("mdhd", Buffer.alloc(len)) } }), `mdhd v0 len=${len}`);
  }
  for (const len of [22, 32, 33]) {
    const body = Buffer.alloc(len);
    body[0] = 1;
    assertUnreadable(buildM4a({ overrides: { mdhd: box("mdhd", body) } }), `mdhd v1 len=${len}`);
  }
  assertUnreadable(buildM4a({ overrides: { mdhd: full("mdhd", 2, 0, Buffer.alloc(36)) } }), "mdhd invalid version 2");

  for (const len of [0, 4, 7]) {
    assertUnreadable(buildM4a({ overrides: { stsd: box("stsd", Buffer.alloc(len)) } }), `stsd len=${len}`);
  }
  assertUnreadable(buildM4a({ overrides: { stsd: full("stsd", 0, 0, u32(0)) } }), "stsd entryCount=0");
  assertUnreadable(buildM4a({ overrides: { stsd: full("stsd", 0, 0, u32(2), box("mp4a", Buffer.alloc(28))) } }), "stsd missing second entry");
});

test("truncated or malformed stsz, stts, stco, co64, and stsc throw M4A_UNREADABLE", () => {
  for (const len of [0, 4, 8, 11]) {
    assertUnreadable(buildM4a({ overrides: { stsz: box("stsz", Buffer.alloc(len)) } }), `stsz header len=${len}`);
  }
  assertUnreadable(buildM4a({ overrides: { stsz: full("stsz", 0, 0, u32(0, 0)) } }), "stsz count=0");
  assertUnreadable(buildM4a({ overrides: { stsz: full("stsz", 0, 0, u32(0, 10), u32(8, 8)) } }), "stsz variable truncated");

  for (const len of [0, 4, 7]) {
    assertUnreadable(buildM4a({ overrides: { stts: box("stts", Buffer.alloc(len)) } }), `stts header len=${len}`);
  }
  assertUnreadable(buildM4a({ overrides: { stts: full("stts", 0, 0, u32(3, 1, 1024)) } }), "stts entries truncated");
  assertUnreadable(buildM4a({ overrides: { stts: full("stts", 0, 0, u32(1, 0xffffffff, 1024)) } }), "stts run overflow vs count");
  assertUnreadable(buildM4a({ overrides: { stts: full("stts", 0, 0, u32(1, 2, 1024)) } }), "stts sum < count");
  assertUnreadable(buildM4a({ overrides: { stts: full("stts", 0, 0, u32(2, 2, 1024, 2, 1024)) } }), "stts sum > count");

  for (const len of [0, 4, 7]) {
    assertUnreadable(buildM4a({ overrides: { stco: box("stco", Buffer.alloc(len)) } }), `stco header len=${len}`);
    assertUnreadable(buildM4a({ overrides: { stco: box("co64", Buffer.alloc(len)) } }), `co64 header len=${len}`);
  }
  assertUnreadable(buildM4a({ overrides: { stco: full("stco", 0, 0, u32(5, 36)) } }), "stco entries truncated");
  assertUnreadable(buildM4a({ overrides: { stco: full("co64", 0, 0, u32(2), u64(36)) } }), "co64 entries truncated");
  assertUnreadable(buildM4a({ overrides: { stco: full("co64", 0, 0, u32(1), u64(0xffffffffffffffffn)) } }), "co64 unsafe integer offset");
  assertUnreadable(buildM4a({ overrides: { stco: full("co64", 0, 0, u32(1), u64(BigInt(Number.MAX_SAFE_INTEGER) + 1n)) } }), "co64 > MAX_SAFE_INTEGER");

  for (const len of [0, 4, 7]) {
    assertUnreadable(buildM4a({ overrides: { stsc: box("stsc", Buffer.alloc(len)) } }), `stsc header len=${len}`);
  }
  assertUnreadable(buildM4a({ overrides: { stsc: full("stsc", 0, 0, u32(0)) } }), "stsc entryCount=0");
  assertUnreadable(buildM4a({ overrides: { stsc: full("stsc", 0, 0, u32(0xffffffff, 1, 3, 1)) } }), "stsc entryCount=0xffffffff");
  assertUnreadable(buildM4a({ overrides: { stsc: full("stsc", 0, 0, u32(3, 1, 3, 1)) } }), "stsc entries truncated");
  assertUnreadable(buildM4a({ overrides: { stsc: full("stsc", 0, 0, u32(1, 0, 3, 1)) } }), "stsc first=0");
  assertUnreadable(buildM4a({ overrides: { stsc: full("stsc", 0, 0, u32(2, 2, 1, 1, 1, 2, 1)) } }), "stsc decreasing first");

  const valid = buildM4a();
  const outOfRangeOffset = buildM4a({ overrides: { stco: full("stco", 0, 0, u32(1, valid.length - 4)) } });
  assertUnreadable(outOfRangeOffset, "sample offset + size > bytes.length");
});

test("byte-by-byte truncation fuzz across synthetic and real M4A never throws RangeError or TypeError", async () => {
  const synthCases = [buildM4a({ moovFirst: false }), buildM4a({ moovFirst: true, version: 1, fixedSize: 8, co64: true })];
  for (const fullBytes of synthCases) {
    for (let len = 0; len < fullBytes.length; len++) {
      try {
        parseM4a(fullBytes.subarray(0, len));
      } catch (error) {
        assert.ok(error instanceof M4aError, `synthetic prefix len=${len}: got ${error?.name}: ${error?.message}`);
      }
    }
  }

  const realBytes = await readFile(FIXTURE);
  for (let len = 0; len < realBytes.length; len++) {
    try {
      parseM4a(realBytes.subarray(0, len));
    } catch (error) {
      assert.ok(error instanceof M4aError, `fixture prefix len=${len}: got ${error?.name}: ${error?.message}`);
    }
  }
});

test("valid v0/v1 M4A (variable and fixed stsz) and loadAudio corrupt M4A fallback remain intact", async (t) => {
  const samples = [Buffer.alloc(10, 0xaa), Buffer.alloc(12, 0xbb), Buffer.alloc(8, 0xcc)];
  const v0Var = buildM4a({ version: 0, fixedSize: 0, samples, movieTimescale: 1000, timescale: 16000 });
  const parsedV0 = parseM4a(v0Var);
  assert.equal(parsedV0.movieTimescale, 1000);
  assert.equal(parsedV0.timescale, 16000);
  assert.equal(parsedV0.samples.count, 3);
  assert.deepEqual([...parsedV0.samples.sizes], [10, 12, 8]);

  const fixedSamples = [Buffer.alloc(8, 0x01), Buffer.alloc(8, 0x02), Buffer.alloc(8, 0x03), Buffer.alloc(8, 0x04)];
  const v1Fixed = buildM4a({ version: 1, fixedSize: 8, samples: fixedSamples, movieTimescale: 44100, timescale: 48000, co64: true, moovFirst: true });
  const parsedV1 = parseM4a(v1Fixed);
  assert.equal(parsedV1.movieTimescale, 44100);
  assert.equal(parsedV1.timescale, 48000);
  assert.equal(parsedV1.samples.count, 4);
  assert.deepEqual([...parsedV1.samples.sizes], [8, 8, 8, 8]);
  assert.equal(parsedV1.duration, 4 * 1024);

  const dir = await mkdtemp(join(tmpdir(), "m4a-bounds-"));
  t.after(() => rm(dir, { recursive: true, force: true }));

  // loadAudio fallback when parseM4a throws M4aError on corrupt M4A:
  // 1) short/unreadable M4A falls back cleanly to single chunk without crashing
  const corruptOom = buildM4a({ overrides: { stsz: full("stsz", 0, 0, u32(512, 0xffffffff)) } });
  const shortFile = join(dir, "corrupt.m4a");
  await writeFile(shortFile, corruptOom);
  const shortResult = await loadAudio({ path: shortFile, partSeconds: 3600 });
  assert.equal(shortResult.ext, ".m4a");
  assert.equal(shortResult.chunks.length, 1);

  // 2) >60m M4A with corrupt stsz uses m4aSeconds fallback and rejects with AUDIO_UNSPLITTABLE
  const longCorrupt = buildM4a({
    movieTimescale: 1000,
    timescale: 16000,
    overrides: {
      mvhd: full("mvhd", 0, 0, u32(0, 0, 1000, 70 * 60 * 1000, 0x00010000), Buffer.from([1, 0]), Buffer.alloc(10), Buffer.alloc(36), Buffer.alloc(24), u32(2)),
      stsz: full("stsz", 0, 0, u32(512, 0xffffffff)),
    },
  });
  const longFile = join(dir, "long-corrupt.m4a");
  await writeFile(longFile, longCorrupt);
  await assert.rejects(
    () => loadAudio({ path: longFile, partSeconds: 59 * 60 }),
    (error) => error?.code === "AUDIO_UNSPLITTABLE",
  );
});
