/* Lossless splitting of M4A / MP4 audio (AAC, ALAC…) without ffmpeg.

   A long phone or lecture recording is usually an M4A. A transcription request takes at most an hour (and the free
   providers take a limited file size), so a longer one is cut here, losslessly: the sample table of the first audio
   track (stsz sizes, stco/co64 chunk offsets, stsc sample-to-chunk, stts durations) is read, the coded frames are
   copied unchanged into each part, and every part is written as a small, complete M4A of its own:

     ftyp (copied) · moov [ mvhd · trak [ tkhd · mdia [ mdhd · hdlr (copied) · minf [ smhd · dinf · stbl [
       stsd (copied byte for byte, so the decoder setup in esds is untouched) · stts · stsc · stsz · stco ] ] ] ] ] · mdat

   Nothing is re-encoded. Cuts fall on frame boundaries (about 64 ms apart for 16 kHz AAC) nearest to equal durations.
   Limits: fragmented MP4 (moof/mvex) and files without an audio track are refused with a reason; only the first
   audio track is kept (video, chapters and metadata are dropped); the edit list is not copied, so the encoder's
   priming (a few tens of milliseconds of silence) stays at the start of each part. */

export class M4aError extends Error {
  constructor(message, code) { super(message); this.name = "M4aError"; this.code = code; }
}
export const m4aUnreadable = (detail) => new M4aError(`读不懂这份 M4A 文件的结构（${detail}），可能不完整或已损坏`, "M4A_UNREADABLE");
const unreadable = m4aUnreadable;
const MAX_SAMPLES = 10_000_000;
const requireBytes = (box, needed, detail) => {
  if (box.end - box.body < needed) throw unreadable(detail);
};

/** Parse one MP4 box header (8 or 16 bytes) within `remaining` bytes of the parent container. */
export function readM4aBoxHeader(bytes, remaining, at = 0) {
  if (remaining < 8 || bytes.length < at + 8) throw unreadable("box 头不完整");
  let size = bytes.readUInt32BE(at), header = 8;
  const type = bytes.toString("latin1", at + 4, at + 8);
  if (size === 1) {
    if (remaining < 16 || bytes.length < at + 16) throw unreadable(`${type} 的长度不完整`);
    size = Number(bytes.readBigUInt64BE(at + 8)); header = 16;
  } else if (size === 0) size = remaining;
  if (!Number.isSafeInteger(size) || size < header || size > remaining) throw unreadable(`${type} 超出了文件或上一层`);
  return { type, header, size };
}

/** The boxes between `from` and `to`: { type, start, body, end }. */
function boxes(bytes, from = 0, to = bytes.length) {
  const list = [];
  for (let at = from; at + 8 <= to;) {
    const { type, header, size } = readM4aBoxHeader(bytes, to - at, at);
    list.push({ type, start: at, body: at + header, end: at + size });
    at += size;
  }
  return list;
}
const find = (bytes, parent, type) => boxes(bytes, parent.body, parent.end).find((box) => box.type === type);
const need = (box, what) => { if (!box) throw unreadable(`缺少 ${what}`); return box; };
const slice = (bytes, box) => bytes.subarray(box.start, box.end);

/** Shared `moov` audio-track parser used by both `parseM4a` (full) and `probeM4aMoov` (`measureOnly`). */
function parseMoovAudioTrack(bytes, moov, { totalBytes = bytes.length, collectSamples = true } = {}) {
  if (find(bytes, moov, "mvex")) throw new M4aError("这份 M4A 是分片格式（fragmented MP4），不能在本地无损切分", "M4A_UNSUPPORTED");
  const mvhd = need(find(bytes, moov, "mvhd"), "mvhd");
  requireBytes(mvhd, 4, "mvhd 不完整");
  const mvhdVersion = bytes[mvhd.body];
  if (mvhdVersion !== 0 && mvhdVersion !== 1) throw unreadable(`mvhd 版本不支持 (${mvhdVersion})`);
  requireBytes(mvhd, mvhdVersion === 1 ? 24 : 16, "mvhd 不完整");
  const movieTimescale = bytes.readUInt32BE(mvhd.body + (mvhdVersion === 1 ? 20 : 12)) || 1000;
  let track = null;
  for (const trak of boxes(bytes, moov.body, moov.end).filter((box) => box.type === "trak")) {
    const mdia = find(bytes, trak, "mdia"), hdlr = mdia && find(bytes, mdia, "hdlr");
    if (hdlr) {
      requireBytes(hdlr, 12, "hdlr 不完整");
      if (bytes.toString("latin1", hdlr.body + 8, hdlr.body + 12) === "soun") { track = { trak, mdia, hdlr }; break; }
    }
  }
  if (!track) throw new M4aError("这份 MP4 里没有音频轨", "M4A_UNSUPPORTED");
  const mdhd = need(find(bytes, track.mdia, "mdhd"), "mdhd");
  requireBytes(mdhd, 4, "mdhd 不完整");
  const mdhdVersion = bytes[mdhd.body];
  if (mdhdVersion !== 0 && mdhdVersion !== 1) throw unreadable(`mdhd 版本不支持 (${mdhdVersion})`);
  const v1 = mdhdVersion === 1;
  requireBytes(mdhd, v1 ? 34 : 22, "mdhd 不完整");
  const timescale = bytes.readUInt32BE(mdhd.body + (v1 ? 20 : 12));
  if (!timescale) throw unreadable("时间刻度为 0");
  const language = bytes.readUInt16BE(mdhd.body + (v1 ? 32 : 20));
  const minf = need(find(bytes, track.mdia, "minf"), "minf"), stbl = need(find(bytes, minf, "stbl"), "stbl");
  const stsd = need(find(bytes, stbl, "stsd"), "stsd"), stts = need(find(bytes, stbl, "stts"), "stts");
  const stsc = need(find(bytes, stbl, "stsc"), "stsc"), stsz = need(find(bytes, stbl, "stsz"), "stsz");
  const stco = find(bytes, stbl, "stco") || need(find(bytes, stbl, "co64"), "stco / co64");

  requireBytes(stsd, 8, "stsd 不完整");
  const stsdEntries = bytes.readUInt32BE(stsd.body + 4);
  if (!stsdEntries || boxes(bytes, stsd.body + 8, stsd.end).length < stsdEntries) throw unreadable("stsd 不完整");

  requireBytes(stsz, 12, "stsz 不完整");
  const fixed = bytes.readUInt32BE(stsz.body + 4), count = bytes.readUInt32BE(stsz.body + 8);
  if (!count) throw unreadable("没有音频帧");
  if (count > MAX_SAMPLES) throw unreadable("stsz 帧数过多");
  if (fixed ? !Number.isSafeInteger(count * fixed) || count * fixed > totalBytes : 12 + count * 4 > stsz.end - stsz.body) throw unreadable("stsz 不完整");
  const sizes = collectSamples ? new Uint32Array(count) : null;
  if (sizes) for (let i = 0; i < count; i++) sizes[i] = fixed || bytes.readUInt32BE(stsz.body + 12 + i * 4);
  const sampleSizeAt = (index) => (sizes ? sizes[index] : (fixed || bytes.readUInt32BE(stsz.body + 12 + index * 4)));

  requireBytes(stts, 8, "stts 不完整");
  const sttsCount = bytes.readUInt32BE(stts.body + 4);
  if (8 + sttsCount * 8 > stts.end - stts.body) throw unreadable("stts 不完整");
  const durations = collectSamples ? new Uint32Array(count) : null;
  let filled = 0, duration = 0;
  for (let i = 0; i < sttsCount; i++) {
    const run = bytes.readUInt32BE(stts.body + 8 + i * 8), delta = bytes.readUInt32BE(stts.body + 12 + i * 8);
    if (run > count - filled) throw unreadable("stts 与帧数不一致");
    if (durations) {
      for (let k = 0; k < run; k++) { durations[filled++] = delta; duration += delta; }
    } else {
      const span = run * delta;
      if (!Number.isSafeInteger(span) || !Number.isSafeInteger(duration + span)) throw unreadable("stts 与帧数不一致");
      filled += run; duration += span;
    }
  }
  if (filled !== count || !Number.isSafeInteger(duration)) throw unreadable("stts 与帧数不一致");

  requireBytes(stco, 8, `${stco.type} 不完整`);
  const wide = stco.type === "co64", chunkCount = bytes.readUInt32BE(stco.body + 4);
  if (8 + chunkCount * (wide ? 8 : 4) > stco.end - stco.body) throw unreadable(`${stco.type} 不完整`);
  const chunkOffset = (index) => {
    const offset = wide ? Number(bytes.readBigUInt64BE(stco.body + 8 + index * 8)) : bytes.readUInt32BE(stco.body + 8 + index * 4);
    if (!Number.isSafeInteger(offset)) throw unreadable(`${stco.type} 偏移量无效`);
    return offset;
  };
  requireBytes(stsc, 8, "stsc 不完整");
  const entryCount = bytes.readUInt32BE(stsc.body + 4);
  if (!entryCount) throw unreadable("stsc 为空");
  if (8 + entryCount * 12 > stsc.end - stsc.body) throw unreadable("stsc 不完整");
  const entries = Array.from({ length: entryCount }, (_, i) => ({
    first: bytes.readUInt32BE(stsc.body + 8 + i * 12), per: bytes.readUInt32BE(stsc.body + 12 + i * 12) }));
  for (let i = 0; i < entries.length; i++) {
    if (entries[i].first < 1 || (i > 0 && entries[i].first < entries[i - 1].first)) throw unreadable("stsc 块索引无效");
  }
  const offsets = collectSamples ? new Float64Array(count) : null;
  let sample = 0;
  for (let chunk = 0, entry = 0; chunk < chunkCount && sample < count; chunk++) {
    while (entry + 1 < entries.length && entries[entry + 1].first <= chunk + 1) entry++;
    let at = chunkOffset(chunk);
    for (let k = 0; k < entries[entry].per && sample < count; k++) {
      const sampleSize = sampleSizeAt(sample);
      if (!Number.isSafeInteger(at + sampleSize) || at + sampleSize > totalBytes) throw unreadable("音频帧超出了文件末尾（文件可能没有传完整）");
      if (offsets) offsets[sample] = at;
      at += sampleSize; sample++;
    }
  }
  if (sample !== count) throw unreadable("块表与帧数不一致");
  return {
    movieTimescale, timescale, duration, seconds: duration / timescale, language,
    hdlr: collectSamples ? slice(bytes, track.hdlr) : null,
    stsd: collectSamples ? slice(bytes, stsd) : null,
    samples: collectSamples ? { count, sizes, offsets, durations } : { count },
  };
}

/** Validate a `moov` body buffer against `totalBytes` without allocating per-sample arrays (for streaming preflight). */
export function probeM4aMoov(moovBytes, totalBytes) {
  if (!Buffer.isBuffer(moovBytes)) throw unreadable("moov 不完整");
  if (!Number.isSafeInteger(totalBytes) || totalBytes < 0) throw unreadable("文件大小无效");
  const parsed = parseMoovAudioTrack(moovBytes, { body: 0, end: moovBytes.length }, { totalBytes, collectSamples: false });
  return { movieTimescale: parsed.movieTimescale, timescale: parsed.timescale, duration: parsed.duration, seconds: parsed.seconds, count: parsed.samples.count };
}

/**
 * The first audio track's sample table. Throws M4aError (code M4A_UNREADABLE or M4A_UNSUPPORTED).
 * Returns { ftyp, movieTimescale, timescale, duration, seconds, language, hdlr, stsd, samples: { count, sizes, offsets, durations } }.
 */
export function parseM4a(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 16 || bytes.toString("latin1", 4, 8) !== "ftyp") throw unreadable("开头没有 ftyp");
  const top = boxes(bytes);
  if (top.some((box) => box.type === "moof")) throw new M4aError("这份 M4A 是分片格式（fragmented MP4），不能在本地无损切分", "M4A_UNSUPPORTED");
  const moov = need(top.find((box) => box.type === "moov"), "moov");
  const parsed = parseMoovAudioTrack(bytes, moov, { totalBytes: bytes.length, collectSamples: true });
  return { ftyp: slice(bytes, top[0]), ...parsed };
}

/* ---------- writing ---------- */
function box(type, ...parts) {
  const body = Buffer.concat(parts), head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length); head.write(type, 4, "latin1");
  return Buffer.concat([head, body]);
}
const full = (type, version, flags, ...parts) => { const head = Buffer.alloc(4); head.writeUInt32BE(((version << 24) | flags) >>> 0); return box(type, head, ...parts); };
const u32 = (...values) => list32(values);
/** Big-endian 32-bit words from an array or typed array, without spreading it into arguments (tables can be long). */
const list32 = (values) => { const out = Buffer.alloc(values.length * 4); for (let i = 0; i < values.length; i++) out.writeUInt32BE(values[i] >>> 0, i * 4); return out; };
const u64 = (value) => { const out = Buffer.alloc(8); out.writeBigUInt64BE(BigInt(Math.round(value))); return out; };
const MATRIX = u32(0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000);
const BIG = 0xffffffff;
/** creation/modification time, timescale-ish field and a duration, as version 0 (32-bit) or 1 (64-bit). */
const times = (duration, scale) => (duration > BIG
  ? { version: 1, bytes: [u64(0), u64(0), ...(scale === undefined ? [] : [u32(scale)]), u64(duration)] }
  : { version: 0, bytes: [u32(0, 0), ...(scale === undefined ? [] : [u32(scale)]), u32(duration)] });

function partFile(info, bytes, from, to) {
  const { samples } = info, count = to - from;
  let duration = 0;
  const runs = [];
  for (let i = from; i < to; i++) {
    const delta = samples.durations[i];
    duration += delta;
    if (runs.length && runs.at(-1)[1] === delta) runs.at(-1)[0]++; else runs.push([1, delta]);
  }
  const data = Buffer.concat(Array.from({ length: count }, (_, k) => bytes.subarray(samples.offsets[from + k], samples.offsets[from + k] + samples.sizes[from + k])));
  const movieDuration = Math.round(duration * info.movieTimescale / info.timescale);
  const mvhdTimes = times(movieDuration, info.movieTimescale), mdhdTimes = times(duration, info.timescale);
  const tkhdTimes = movieDuration > BIG ? { version: 1, bytes: [u64(0), u64(0), u32(1, 0), u64(movieDuration)] } : { version: 0, bytes: [u32(0, 0, 1, 0, movieDuration)] };
  const wide = data.length + 1024 > BIG;
  const moovFor = (offset) => box("moov",
    full("mvhd", mvhdTimes.version, 0, ...mvhdTimes.bytes, u32(0x00010000), Buffer.from([1, 0]), Buffer.alloc(10), MATRIX, Buffer.alloc(24), u32(2)),
    box("trak",
      full("tkhd", tkhdTimes.version, 3, ...tkhdTimes.bytes, Buffer.alloc(8), Buffer.from([0, 0, 0, 0, 1, 0, 0, 0]), MATRIX, u32(0, 0)),
      box("mdia",
        full("mdhd", mdhdTimes.version, 0, ...mdhdTimes.bytes, Buffer.from([info.language >> 8, info.language & 0xff, 0, 0])),
        info.hdlr,
        box("minf", full("smhd", 0, 0, u32(0)), box("dinf", full("dref", 0, 0, u32(1), full("url ", 0, 1))),
          box("stbl", info.stsd,
            full("stts", 0, 0, u32(runs.length), list32(runs.flat())),
            full("stsc", 0, 0, u32(1, 1, count, 1)),
            full("stsz", 0, 0, u32(0, count), list32(samples.sizes.subarray(from, to))),
            wide ? full("co64", 0, 0, u32(1), u64(offset)) : full("stco", 0, 0, u32(1, offset)))))));
  const head = wide ? Buffer.concat([u32(1), Buffer.from("mdat", "latin1"), u64(16 + data.length)]) : Buffer.concat([u32(8 + data.length), Buffer.from("mdat", "latin1")]);
  const size = moovFor(0).length, offset = info.ftyp.length + size + head.length;
  return { bytes: Buffer.concat([info.ftyp, moovFor(offset), head, data]), seconds: duration / info.timescale, samples: count };
}

/**
 * `parts` standalone M4A files of about equal duration, cut on frame boundaries. Each is { bytes, seconds, samples }.
 * `info` is parseM4a(bytes) when the caller already has it.
 */
export function splitM4a(bytes, parts, info = parseM4a(bytes)) {
  const { count, durations } = info.samples;
  if (count <= 0) return [];
  const wanted = Math.max(1, Math.min(Math.floor(parts) || 1, count));
  const cuts = [0];
  let elapsed = 0;
  for (let i = 0, part = 1; i < count && part < wanted; i++) {
    const target = info.duration * part / wanted;
    // Cut before sample i when nearest the target, or at the latest index that still leaves 1 sample per remaining part.
    if (i > cuts.at(-1) && (i >= count - (wanted - part) || elapsed + durations[i] / 2 >= target)) {
      cuts.push(i);
      part++;
    }
    elapsed += durations[i];
  }
  cuts.push(count);
  return cuts.slice(0, -1).map((from, index) => partFile(info, bytes, from, cuts[index + 1]));
}

/** The fewest equal-duration parts that each fit `limit` bytes, or null when even single frames do not. */
export function splitM4aBySize(bytes, limit, info = parseM4a(bytes)) {
  const count = info.samples.count;
  if (!(limit > 0) || count <= 0) return null;
  let parts = Math.min(count, Math.max(1, Math.ceil(bytes.length / (limit * 0.95))));
  while (true) {
    const pieces = splitM4a(bytes, parts, info);
    if (pieces.every((piece) => piece.bytes.length <= limit)) return pieces;
    if (parts >= count) return null;
    parts = Math.min(count, Math.ceil(parts * 1.25) + 1);
  }
}
