/* What one shape of a legacy .ppt shows that is not read ([MS-ODRAW]), as Microsoft PowerPoint writes it: OfficeArtFSP (the shape type is the record
   instance; its flags say it is an embedded object, deleted, or the slide's background) and OfficeArtFOPT (the picture it shows or is filled with). */

const ART = Object.freeze({ fsp: 0xf00a, fopt: 0xf00b });
const FLAG = Object.freeze({ deleted: 0x8, oleObject: 0x10, background: 0x400 });
const PICTURE_FRAME = 75;
const PROPERTY = Object.freeze({ picture: 0x0104, fillType: 0x0180, fillPicture: 0x0186, fillFlags: 0x01bf });
const PICTURE_FILL = 3;
// Fill flags: 0x100000 says this shape sets "filled or not" itself, 0x10 that it is filled.
const FILL_SET = 0x100000, FILLED = 0x10;

/** The properties of an OfficeArtFOPT: `instance` entries of a 14-bit id (and two flags) and a 4-byte value; complex data follows them. */
function properties(stream, record) {
  const map = new Map();
  for (let at = record?.start ?? 0, left = record?.instance ?? 0; left > 0 && at + 6 <= record.end; at += 6, left--)
    map.set(stream.readUInt16LE(at) & 0x3fff, stream.readUInt32LE(at + 2));
  return map;
}

/**
 * parts: the records of one OfficeArtSpContainer; embedded: it points at an external object (an OLE object, media or a control).
 * -> { kind: 'image' | 'object' } for a shape with unread content, { background: pictureId | undefined } for a background filled with a picture, else null.
 */
export function shapeVisual(stream, parts, { embedded = false } = {}) {
  const shape = parts.find(part => part.type === ART.fsp);
  const flags = shape && shape.end - shape.start >= 8 ? stream.readUInt32LE(shape.start + 4) : 0;
  if (flags & FLAG.deleted) return null;
  const set = properties(stream, parts.find(part => part.type === ART.fopt));
  const fill = set.get(PROPERTY.fillFlags) ?? 0;
  const pictureFill = set.get(PROPERTY.fillType) === PICTURE_FILL && !((fill & FILL_SET) && !(fill & FILLED));
  if (flags & FLAG.background) return pictureFill ? { background: set.get(PROPERTY.fillPicture) } : null;
  if (embedded || flags & FLAG.oleObject) return { kind: 'object' };
  return shape?.instance === PICTURE_FRAME || set.has(PROPERTY.picture) || pictureFill ? { kind: 'image' } : null;
}
