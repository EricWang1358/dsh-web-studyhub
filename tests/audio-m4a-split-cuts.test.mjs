import test from "node:test";
import assert from "node:assert/strict";
import { parseM4a, splitM4a, splitM4aBySize } from "../lib/audio-m4a.js";

const box = (type, ...parts) => {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, body]);
};
const full = (type, version, flags, ...parts) => {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(((version << 24) | flags) >>> 0);
  return box(type, head, ...parts);
};
const words = (values) => {
  const out = Buffer.alloc(values.length * 4);
  values.forEach((value, i) => out.writeUInt32BE(value >>> 0, i * 4));
  return out;
};
const u32 = (...values) => words(values);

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
    full(
      "esds",
      0,
      0,
      Buffer.from([3, 25, 0, 1, 0, 4, 17, 0x40, 0x15, 0, 0, 0, 0, 0, 0x5d, 0xc0, 0, 0, 0x5d, 0xc0, 5, 2, 0x14, 0x08, 6, 1, 2]),
    ),
  ),
);

function buildM4a({ samples, durations, timescale = 1000, gapBytes = 0 }) {
  const runs = [];
  for (const d of durations) {
    if (runs.length && runs.at(-1)[1] === d) runs.at(-1)[0]++;
    else runs.push([1, d]);
  }
  const total = durations.reduce((a, b) => a + b, 0);
  const movieDuration = Math.round((total / timescale) * 1000);
  const ftyp = box("ftyp", Buffer.from("M4A "), u32(512), Buffer.from("M4A isomiso2"));
  const gap = gapBytes > 0 ? Buffer.alloc(gapBytes, 0xee) : Buffer.alloc(0);
  const mdatPayload = Buffer.concat([gap, ...samples]);
  const mdat = box("mdat", mdatPayload);
  const offset = ftyp.length + 8 + gap.length;
  const moov = box(
    "moov",
    full(
      "mvhd",
      0,
      0,
      u32(0, 0, 1000, movieDuration, 0x00010000),
      Buffer.from([1, 0]),
      Buffer.alloc(10),
      u32(0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000),
      Buffer.alloc(24),
      u32(2),
    ),
    box(
      "trak",
      full(
        "tkhd",
        0,
        3,
        u32(0, 0, 1, 0, movieDuration),
        Buffer.alloc(8),
        Buffer.from([0, 0, 0, 0, 1, 0, 0, 0]),
        u32(0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000),
        u32(0, 0),
      ),
      box(
        "mdia",
        full("mdhd", 0, 0, u32(0, 0, timescale, total), Buffer.from([0x55, 0xc4, 0, 0])),
        full("hdlr", 0, 0, u32(0), Buffer.from("soun"), Buffer.alloc(12), Buffer.from("SoundHandler\0")),
        box(
          "minf",
          full("smhd", 0, 0, u32(0)),
          box("dinf", full("dref", 0, 0, u32(1), full("url ", 0, 1))),
          box(
            "stbl",
            STSD,
            full("stts", 0, 0, u32(runs.length), words(runs.flat())),
            full("stsc", 0, 0, u32(1, 1, samples.length, 1)),
            full("stsz", 0, 0, u32(0, samples.length), words(samples.map((s) => s.length))),
            full("stco", 0, 0, u32(1, offset)),
          ),
        ),
      ),
    ),
  );
  return Buffer.concat([ftyp, mdat, moov]);
}

function makeFrames(count, frameSize = 16) {
  return Array.from({ length: count }, (_, i) => Buffer.alloc(frameSize, (i + 1) & 0xff));
}

function assertRoundTrip(bytes, parts, expectedCount, expectedDuration, timescale, expectedPayload) {
  let totalSamples = 0;
  let totalSeconds = 0;
  const parsedPayloads = [];
  for (const part of parts) {
    assert.ok(part.samples >= 1, `expected samples >= 1, got ${part.samples}`);
    assert.ok(part.seconds >= 0, `expected seconds >= 0, got ${part.seconds}`);
    const parsed = parseM4a(part.bytes);
    assert.equal(parsed.samples.count, part.samples, "parsed sample count matches part.samples");
    assert.ok(Math.abs(parsed.seconds - part.seconds) < 1e-9, "parsed seconds match part.seconds");
    for (let i = 0; i < parsed.samples.count; i++) {
      const start = parsed.samples.offsets[i];
      parsedPayloads.push(part.bytes.subarray(start, start + parsed.samples.sizes[i]));
    }
    totalSamples += part.samples;
    totalSeconds += part.seconds;
  }
  assert.equal(totalSamples, expectedCount, "sum of part samples matches original count");
  assert.ok(Math.abs(totalSeconds - expectedDuration / timescale) < 1e-9, "sum of part seconds matches original duration");
  assert.ok(Buffer.concat(parsedPayloads).equals(expectedPayload), "concatenated frame payloads match original bytes");
}

test("splitM4a handles front-light / back-heavy durations without non-monotonic cuts or corrupt parts", () => {
  for (const { durations, partCounts } of [
    { durations: [1, 1, 1, 27], partCounts: [4] },
    { durations: [1, 1, 1, 1, 1, 100], partCounts: [4, 5, 6] },
  ]) {
    const samples = makeFrames(durations.length, 24);
    const bytes = buildM4a({ samples, durations, timescale: 1000 });
    const info = parseM4a(bytes);
    const expectedPayload = Buffer.concat(samples);
    for (const wanted of partCounts) {
      const parts = splitM4a(bytes, wanted, info);
      assert.equal(parts.length, wanted);
      assertRoundTrip(bytes, parts, info.samples.count, info.duration, info.timescale, expectedPayload);
    }
  }
});

test("splitM4a handles front-heavy, middle-spike, all-zero durations, and boundary part counts", () => {
  const cases = [
    { durations: [27, 1, 1, 1], partCounts: [1, 2, 3, 4, 5, 6, 0, -2, NaN, 1.7] },
    { durations: [1, 1, 100, 1, 1], partCounts: [1, 2, 3, 4, 5, 7] },
    { durations: [0, 0, 0, 0], partCounts: [1, 2, 3, 4, 5] },
    { durations: [1, 1, 1, 27], partCounts: [1, 2, 3, 4, 5, 6, 0, -1, NaN] },
  ];
  for (const { durations, partCounts } of cases) {
    const samples = makeFrames(durations.length, 20);
    const bytes = buildM4a({ samples, durations, timescale: 1000 });
    const info = parseM4a(bytes);
    const expectedPayload = Buffer.concat(samples);
    for (const rawParts of partCounts) {
      const expectedLength = Math.max(1, Math.min(Math.floor(rawParts) || 1, info.samples.count));
      const parts = splitM4a(bytes, rawParts, info);
      assert.equal(parts.length, expectedLength, `parts=${rawParts} for durations=${durations}`);
      assertRoundTrip(bytes, parts, info.samples.count, info.duration, info.timescale, expectedPayload);
    }
  }
});

test("splitM4a returns [] if given an empty sample table instead of emitting a 0-sample M4A", () => {
  const info = {
    ftyp: box("ftyp", Buffer.from("M4A "), u32(512), Buffer.from("M4A isomiso2")),
    movieTimescale: 1000,
    timescale: 1000,
    duration: 0,
    seconds: 0,
    language: 0,
    hdlr: full("hdlr", 0, 0, u32(0), Buffer.from("soun"), Buffer.alloc(12), Buffer.from("SoundHandler\0")),
    stsd: STSD,
    samples: { count: 0, sizes: new Uint32Array(0), offsets: new Float64Array(0), durations: new Uint32Array(0) },
  };
  assert.deepEqual(splitM4a(Buffer.alloc(0), 2, info), []);
});

test("splitM4aBySize tries single-frame partitioning when step Math.ceil(parts * 1.25) + 1 jumps past count", () => {
  const count = 10;
  const samples = makeFrames(count, 500);
  const durations = Array.from({ length: count }, () => 1024);
  const bytes = buildM4a({ samples, durations, timescale: 16000 });
  const info = parseM4a(bytes);

  const nineParts = splitM4a(bytes, 9, info);
  const tenParts = splitM4a(bytes, 10, info);
  const maxSingleFrameSize = Math.max(...tenParts.map((p) => p.bytes.length));
  const maxNinePartSize = Math.max(...nineParts.map((p) => p.bytes.length));
  assert.ok(maxSingleFrameSize < maxNinePartSize, "9-part split has a 2-frame part larger than all single-frame parts");

  const limit = maxSingleFrameSize;
  const initialEstimate = Math.max(1, Math.ceil(bytes.length / (limit * 0.95)));
  assert.ok(initialEstimate < count, `precondition: initial parts estimate ${initialEstimate} < ${count}`);

  const result = splitM4aBySize(bytes, limit, info);
  assert.ok(result !== null, "splitM4aBySize must not skip final single-frame count=10 step");
  assert.equal(result.length, count);
  assert.ok(result.every((piece) => piece.bytes.length <= limit));
  assertRoundTrip(bytes, result, count, info.duration, info.timescale, Buffer.concat(samples));

  assert.equal(splitM4aBySize(bytes, maxSingleFrameSize - 1, info), null, "returns null when even a single frame exceeds limit");
});

test("splitM4aBySize handles invalid limits, Infinity, and oversized container gaps safely", () => {
  const samples = makeFrames(4, 64);
  const durations = [1024, 1024, 1024, 1024];
  const bytes = buildM4a({ samples, durations, timescale: 16000 });
  const info = parseM4a(bytes);

  assert.equal(splitM4aBySize(bytes, 0, info), null);
  assert.equal(splitM4aBySize(bytes, -100, info), null);
  assert.equal(splitM4aBySize(bytes, NaN, info), null);
  assert.equal(splitM4aBySize(bytes, -Infinity, info), null);

  const infParts = splitM4aBySize(bytes, Infinity, info);
  assert.equal(infParts.length, 1);
  assertRoundTrip(bytes, infParts, 4, info.duration, info.timescale, Buffer.concat(samples));

  const paddedBytes = buildM4a({ samples, durations, timescale: 16000, gapBytes: 10000 });
  const paddedInfo = parseM4a(paddedBytes);
  const singlePartSize = splitM4a(paddedBytes, 1, paddedInfo)[0].bytes.length;
  const trimmed = splitM4aBySize(paddedBytes, singlePartSize, paddedInfo);
  assert.ok(trimmed !== null && trimmed.length <= 4);
  assert.ok(trimmed.every((piece) => piece.bytes.length <= singlePartSize));
  assertRoundTrip(paddedBytes, trimmed, 4, paddedInfo.duration, paddedInfo.timescale, Buffer.concat(samples));
});
