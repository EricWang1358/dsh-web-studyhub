import test from "node:test";
import assert from "node:assert/strict";
import { headerSeconds } from "../lib/audio-headers.js";

/** Encode an unsigned integer into `width` big-endian bytes. */
function encodeUintBE(value, width) {
  const bytes = Buffer.alloc(width);
  let remaining = BigInt(value);
  for (let i = width - 1; i >= 0; i--) {
    bytes[i] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
  return bytes;
}

/** Build an EBML element with a raw ID and payload bytes. */
function ebmlElement(idBytes, body) {
  // For tests, payload sizes fit in a 1-byte VINT (<= 126) or 2-byte VINT.
  const len = body.length <= 126
    ? Buffer.from([0x80 | body.length])
    : Buffer.from([0x40 | (body.length >> 8), body.length & 0xff]);
  return Buffer.concat([Buffer.from(idBytes), len, body]);
}

/** Build a minimal WebM buffer whose Segment Info contains `infoBody` and optional `trailing`. */
function webmFromInfo(infoBody, { infoDeclaredSize = infoBody.length, trailing = Buffer.alloc(64) } = {}) {
  const header = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x80, 0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
  const infoSizeVint = infoDeclaredSize <= 126
    ? Buffer.from([0x80 | infoDeclaredSize])
    : Buffer.from([0x40 | (infoDeclaredSize >> 8), infoDeclaredSize & 0xff]);
  return Buffer.concat([header, Buffer.from([0x15, 0x49, 0xa9, 0x66]), infoSizeVint, infoBody, trailing]);
}

function durationElement(value, width = 8) {
  const body = Buffer.alloc(width);
  if (width === 8) body.writeDoubleBE(value, 0);
  else body.writeFloatBE(value, 0);
  return ebmlElement([0x44, 0x89], body);
}

function scaleElement(value, width) {
  return ebmlElement([0x2a, 0xd7, 0xb1], encodeUintBE(value, width));
}

function aiffWithRate({ frames = 44100, exponent, mantissa }) {
  const comm = Buffer.alloc(26);
  comm.write("COMM", 0, "latin1");
  comm.writeUInt32BE(18, 4);
  comm.writeUInt16BE(1, 8);
  comm.writeUInt32BE(frames, 10);
  comm.writeUInt16BE(16, 14);
  comm.writeUInt16BE(exponent, 16);
  comm.writeBigUInt64BE(mantissa, 18);
  const head = Buffer.alloc(12);
  head.write("FORM", 0, "latin1");
  head.writeUInt32BE(4 + comm.length, 4);
  head.write("AIFF", 8, "latin1");
  return Buffer.concat([head, comm]);
}

test("WebM 7-byte and 8-byte EBML TimecodeScale are read without 6-byte truncation", () => {
  const eightByteDefault = webmFromInfo(Buffer.concat([scaleElement(1_000_000, 8), durationElement(60_000, 8)]));
  assert.equal(headerSeconds(eightByteDefault, ".webm"), 60);

  const eightByteCustom = webmFromInfo(Buffer.concat([scaleElement(500_000, 8), durationElement(60_000, 8)]));
  assert.equal(headerSeconds(eightByteCustom, ".webm"), 30);

  // High bytes non-zero across all 8 bytes (within JS safe integer range)
  const highScale = 2n ** 48n; // 0x0001000000000000
  const eightByteHigh = webmFromInfo(Buffer.concat([scaleElement(highScale, 8), durationElement(1, 8)]));
  assert.equal(headerSeconds(eightByteHigh, ".webm"), Number(highScale) / 1e9);

  const sevenByteDefault = webmFromInfo(Buffer.concat([scaleElement(1_000_000, 7), durationElement(60_000, 8)]));
  assert.equal(headerSeconds(sevenByteDefault, ".webm"), 60);

  const sevenByteFloat32 = webmFromInfo(Buffer.concat([scaleElement(2_000_000, 7), durationElement(60_000, 4)]));
  assert.equal(headerSeconds(sevenByteFloat32, ".webm"), 120);
});

test("WebM 1- to 4-byte TimecodeScale, omitted default, and float32 Duration work", () => {
  // 1-byte scale = 100 ns/tick -> 600_000_000 ticks = 60s
  assert.equal(
    headerSeconds(webmFromInfo(Buffer.concat([scaleElement(100, 1), durationElement(600_000_000, 8)])), ".webm"),
    60,
  );
  // 2-byte scale = 50_000 ns/tick -> 60_000 ticks = 3s
  assert.equal(
    headerSeconds(webmFromInfo(Buffer.concat([scaleElement(50_000, 2), durationElement(60_000, 8)])), ".webm"),
    3,
  );
  // 3-byte scale = 1_000_000 ns/tick
  assert.equal(
    headerSeconds(webmFromInfo(Buffer.concat([scaleElement(1_000_000, 3), durationElement(60_000, 8)])), ".webm"),
    60,
  );
  // 4-byte scale = 1_000_000 ns/tick
  assert.equal(
    headerSeconds(webmFromInfo(Buffer.concat([scaleElement(1_000_000, 4), durationElement(60_000, 8)])), ".webm"),
    60,
  );
  // 5-byte and 6-byte scale = 1_000_000 ns/tick
  assert.equal(
    headerSeconds(webmFromInfo(Buffer.concat([scaleElement(1_000_000, 5), durationElement(60_000, 8)])), ".webm"),
    60,
  );
  assert.equal(
    headerSeconds(webmFromInfo(Buffer.concat([scaleElement(1_000_000, 6), durationElement(60_000, 8)])), ".webm"),
    60,
  );
  // Overlong (> 8 byte) TimecodeScale is ignored, keeping default 1_000_000
  assert.equal(
    headerSeconds(webmFromInfo(Buffer.concat([scaleElement(500_000, 9), durationElement(60_000, 8)])), ".webm"),
    60,
  );
  // Omitted TimecodeScale defaults to 1_000_000 with 4-byte float32 Duration
  assert.equal(
    headerSeconds(webmFromInfo(durationElement(60_000, 4)), ".webm"),
    60,
  );
  // TimecodeScale appearing after Duration
  assert.equal(
    headerSeconds(webmFromInfo(Buffer.concat([durationElement(60_000, 8), scaleElement(500_000, 8)])), ".webm"),
    30,
  );
});

test("WebM 0-byte and explicit zero TimecodeScale return null cleanly", () => {
  const zeroByteBefore = webmFromInfo(Buffer.concat([scaleElement(0, 0), durationElement(60_000, 8)]));
  assert.equal(headerSeconds(zeroByteBefore, ".webm"), null);

  const zeroByteAfter = webmFromInfo(Buffer.concat([durationElement(60_000, 8), scaleElement(0, 0)]));
  assert.equal(headerSeconds(zeroByteAfter, ".webm"), null);

  const explicitZero1Byte = webmFromInfo(Buffer.concat([scaleElement(0, 1), durationElement(60_000, 8)]));
  assert.equal(headerSeconds(explicitZero1Byte, ".webm"), null);

  const explicitZero8Byte = webmFromInfo(Buffer.concat([scaleElement(0, 8), durationElement(60_000, 8)]));
  assert.equal(headerSeconds(explicitZero8Byte, ".webm"), null);
});

test("WebM non-finite or non-positive Duration and product overflow return null", () => {
  for (const width of [8, 4]) {
    for (const badDuration of [Infinity, -Infinity, NaN, 0, -5]) {
      const bytes = webmFromInfo(Buffer.concat([scaleElement(1_000_000, 3), durationElement(badDuration, width)]));
      assert.equal(headerSeconds(bytes, ".webm"), null, `width=${width} duration=${badDuration}`);
    }
  }
  const hugeScale = webmFromInfo(Buffer.concat([
    scaleElement(0xffffffffffffffffn, 8),
    durationElement(1e305, 8),
  ]));
  assert.equal(headerSeconds(hugeScale, ".webm"), null);
});

test("AIFF non-finite or overflowing sample rate returns null", () => {
  // exponent 0x7fff -> IEEE 80-bit extended Infinity / NaN
  assert.equal(headerSeconds(aiffWithRate({ exponent: 0x7fff, mantissa: 0x8000_0000_0000_0000n }), ".aiff"), null);
  assert.equal(headerSeconds(aiffWithRate({ exponent: 0x7fff, mantissa: 0xc000_0000_0000_0000n }), ".aiff"), null);
  assert.equal(headerSeconds(aiffWithRate({ exponent: 0x7fff, mantissa: 0n }), ".aiff"), null);
  // Overflowing finite exponent (2 ** (16383 + 1024 - 16383 - 63) * mantissa = Infinity)
  assert.equal(headerSeconds(aiffWithRate({ exponent: 16383 + 1024, mantissa: 0x8000_0000_0000_0000n }), ".aiff"), null);
  // Tiny rate causing frames / rate to overflow to Infinity
  assert.equal(headerSeconds(aiffWithRate({ frames: 100_000, exponent: 16383 - 1060, mantissa: 0x8000_0000_0000_0000n }), ".aiff"), null);
  // Valid 44100 Hz AIFF still works
  assert.equal(headerSeconds(aiffWithRate({ frames: 44100 * 5, exponent: 16383 + 15, mantissa: 44100n << 48n }), ".aiff"), 5);
});

test("WebM Info child element exceeding Info declared end stops cleanly", () => {
  const scale = scaleElement(1_000_000, 3);
  const duration = durationElement(60_000, 8);
  const infoBody = Buffer.concat([scale, duration]);
  // Declare Info size so it ends partway through Duration's body, even though Buffer has full bytes after Info.
  const truncatedInfo = webmFromInfo(infoBody, {
    infoDeclaredSize: scale.length + 5,
    trailing: Buffer.alloc(64),
  });
  assert.equal(headerSeconds(truncatedInfo, ".webm"), null);

  // Valid Duration followed by a trailing child element that overruns Info end still yields Duration.
  const validPrefix = Buffer.concat([scale, duration]);
  const overrunChild = ebmlElement([0x4d, 0x80], Buffer.from("MuxingApp"));
  const infoWithTrailingOverrun = webmFromInfo(Buffer.concat([validPrefix, overrunChild]), {
    infoDeclaredSize: validPrefix.length + 4,
    trailing: Buffer.alloc(64),
  });
  assert.equal(headerSeconds(infoWithTrailingOverrun, ".webm"), 60);

  // Unknown-size Info (0xff / 0x01ffffffffffffff) stops cleanly at buffer end without looping or throwing.
  const header = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x80, 0x18, 0x53, 0x80]);
  const unknown1 = Buffer.concat([header, Buffer.from([0x15, 0x49, 0xa9, 0x66, 0xff]), scale, duration]);
  assert.equal(headerSeconds(unknown1, ".webm"), 60);
  const unknown8 = Buffer.concat([
    header,
    Buffer.from([0x15, 0x49, 0xa9, 0x66, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]),
    scale,
    duration,
  ]);
  assert.equal(headerSeconds(unknown8, ".webm"), 60);
});
