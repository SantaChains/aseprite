// BTA v2 runtime sprite format: pack/parse.
// The engine-facing successor of billybasso's Bean Tech Animation format
// (see aseprite-docs/BTA-EXPORT-GUIDE.md §6/§10): same model (deduplicated
// images + per-frame layer image indices + tags), but with an explicit
// version, a section table, zlib-deflated payloads, string-safe encoding and
// a CRC32 trailer instead of raw structs and pointer fields.

import { deflateSync, inflateSync } from "node:zlib";

export const BTA_MAGIC = "BTA2";
export const BTA_VERSION = 2;
export const NO_IMAGE = 0xffffffff;

const SECTION_IDS = { images: 1, layers: 2, frames: 3, tags: 4 } as const;

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export interface BtaImage { width: number; height: number; rgba: Buffer } // w*h*4

export interface BtaLayer {
  name: string;
  visible: boolean;
  blendMode: number; // Aseprite BlendMode enum value
  opacity: number; // 0-255
}

export interface BtaFrame {
  durationMs: number;
  imageIndex: number[]; // per layer; NO_IMAGE = empty cel
}

export interface BtaTag {
  name: string;
  from: number; // frame, 1-based
  to: number;
  direction: number; // 0 forward, 1 reverse, 2 pingpong
}

export interface BtaSprite {
  width: number;
  height: number;
  images: BtaImage[];
  layers: BtaLayer[];
  frames: BtaFrame[];
  tags: BtaTag[];
}

function writeStr(buf: Buffer, pos: number, s: string): number {
  const bytes = Buffer.byteLength(s, "utf-8");
  if (bytes > 255) throw new Error(`String too long for BTA u8-length field: ${bytes} bytes`);
  buf[pos] = bytes;
  buf.write(s, pos + 1, "utf-8");
  return pos + 1 + bytes;
}

// Strict length-prefixed string reader: Buffer.toString clamps out-of-range
// indices instead of throwing, so an unchecked reader can walk past the end of
// a section forever on a large u32 count (B53 OOM). Always bound-check first.
function readStr(buf: Buffer, pos: number): [string, number] {
  if (pos < 0 || pos >= buf.length) throw new Error(`BTA truncated string length at offset ${pos}`);
  const len = buf[pos];
  if (pos + 1 + len > buf.length) throw new Error(`BTA string length ${len} exceeds section bounds at offset ${pos}`);
  return [buf.toString("utf-8", pos + 1, pos + 1 + len), pos + 1 + len];
}

const BTA_HEADER_SIZE = 32;
const BTA_TABLE_SLOTS = 8;
const BTA_TABLE_SIZE = BTA_TABLE_SLOTS * 12;
const BTA_MIN_BYTES = BTA_HEADER_SIZE + BTA_TABLE_SIZE + 4; // + CRC32 trailer
const MAX_IMAGE_BYTES = 0x7fffffff; // 2 GiB single image cap (Node Buffer limit safety)

export function packBta(s: BtaSprite): Buffer {
  if (s.images.length > 0xffff) throw new Error("BTA v2 supports up to 65535 unique images");
  if (s.layers.length > 0xff) throw new Error("BTA v2 supports up to 255 layers");
  if (s.frames.length > 0xffff) throw new Error("BTA v2 supports up to 65535 frames");
  for (const img of s.images) {
    if (!Number.isInteger(img.width) || !Number.isInteger(img.height) || img.width < 0 || img.height < 0 || img.width > 0xffff || img.height > 0xffff) {
      throw new Error(`Invalid BTA image dimensions ${img.width}x${img.height}`);
    }
    if (img.rgba.length !== img.width * img.height * 4) {
      throw new Error(`BTA image rgba length ${img.rgba.length} != width*height*4 (${img.width * img.height * 4})`);
    }
  }
  for (const f of s.frames) {
    if (f.imageIndex.length !== s.layers.length) {
      throw new Error(`Frame imageIndex length ${f.imageIndex.length} != layer count ${s.layers.length}`);
    }
    for (const idx of f.imageIndex) {
      if (idx !== NO_IMAGE && (!Number.isInteger(idx) || idx < 0 || idx >= s.images.length)) {
        throw new Error(`Frame imageIndex ${idx} out of range (images: ${s.images.length})`);
      }
    }
  }

  const sections: Buffer[] = [];

  // IMAGES: { u16 w, u16 h, u32 compLen, deflate(rgba) } *
  let images = Buffer.alloc(1024);
  let p = 0;
  for (const img of s.images) {
    const comp = deflateSync(img.rgba, { level: 9 });
    const need = p + 8 + comp.length;
    if (need > images.length) {
      const grown = Buffer.alloc(Math.max(need, images.length * 2));
      images.copy(grown, 0, 0, p);
      images = grown;
    }
    images.writeUInt16LE(img.width, p);
    images.writeUInt16LE(img.height, p + 2);
    images.writeUInt32LE(comp.length, p + 4);
    comp.copy(images, p + 8);
    p += 8 + comp.length;
  }
  sections.push(images.subarray(0, p));

  // LAYERS: { u8 visible, u8 blend, u8 opacity, u8 flags, u8 nameLen, name } *
  let layers = Buffer.alloc(1024);
  p = 0;
  for (const l of s.layers) {
    const need = p + 4 + 1 + Buffer.byteLength(l.name, "utf-8");
    if (need > layers.length) {
      const grown = Buffer.alloc(Math.max(need, layers.length * 2));
      layers.copy(grown, 0, 0, p);
      layers = grown;
    }
    layers[p] = l.visible ? 1 : 0;
    layers[p + 1] = l.blendMode & 0xff;
    layers[p + 2] = l.opacity & 0xff;
    layers[p + 3] = 0; // flags reserved
    p = writeStr(layers, p + 4, l.name);
  }
  sections.push(layers.subarray(0, p));

  // FRAMES: { u32 durationMs } * frameCount, then u32 imageIndex * frames * layers
  const frames = Buffer.alloc(4 * s.frames.length * (1 + s.layers.length) + 1024);
  p = 0;
  for (const f of s.frames) {
    frames.writeUInt32LE(Math.round(f.durationMs), p);
    p += 4;
  }
  for (const f of s.frames) {
    for (const idx of f.imageIndex) {
      frames.writeUInt32LE(idx >>> 0, p);
      p += 4;
    }
  }
  sections.push(frames.subarray(0, p));

  // TAGS: { u16 from, u16 to, u8 dir, u8 nameLen, name } *
  let tags = Buffer.alloc(1024);
  p = 0;
  for (const t of s.tags) {
    // entry = 5 header bytes + writeStr(1 len byte + name)
    const need = p + 6 + Buffer.byteLength(t.name, "utf-8");
    if (need > tags.length) {
      const grown = Buffer.alloc(Math.max(need, tags.length * 2));
      tags.copy(grown, 0, 0, p);
      tags = grown;
    }
    tags.writeUInt16LE(t.from, p);
    tags.writeUInt16LE(t.to, p + 2);
    tags[p + 4] = t.direction & 0xff;
    p = writeStr(tags, p + 5, t.name);
  }
  sections.push(tags.subarray(0, p));

  // Layout: header(32) + section table(8*12=96; 4 used + 4 reserved zero) + payload + crc trailer(4)
  const headerSize = 32;
  const tableSize = 96;
  const offsets: number[] = [];
  let off = headerSize + tableSize;
  for (const sec of sections) {
    offsets.push(off);
    off += sec.length;
  }
  const total = off + 4;
  const out = Buffer.alloc(total);

  out.write(BTA_MAGIC, 0, "ascii");
  out.writeUInt16LE(BTA_VERSION, 4);
  out.writeUInt16LE(0, 6); // flags
  out.writeUInt32LE(s.width, 8);
  out.writeUInt32LE(s.height, 12);
  out.writeUInt32LE(s.frames.length, 16);
  out.writeUInt32LE(s.layers.length, 20);
  out.writeUInt32LE(s.tags.length, 24);
  out.writeUInt32LE(s.images.length, 28);
  // section table: id, offset, size per section; 4 used + 4 reserved
  const ids = Object.values(SECTION_IDS);
  ids.forEach((id, i) => {
    const tp = headerSize + i * 12;
    out.writeUInt32LE(id, tp);
    out.writeUInt32LE(offsets[i], tp + 4);
    out.writeUInt32LE(sections[i].length, tp + 8);
  });
  sections.forEach((sec, i) => sec.copy(out, offsets[i]));
  out.writeUInt32LE(crc32(out.subarray(0, total - 4)), total - 4);
  return out;
}

export function parseBta(buf: Buffer): BtaSprite {
  if (!Buffer.isBuffer(buf) || buf.length < BTA_MIN_BYTES || buf.toString("ascii", 0, 4) !== BTA_MAGIC) {
    throw new Error("Not a BTA v2 file (bad magic or truncated header)");
  }
  const storedCrc = buf.readUInt32LE(buf.length - 4);
  if (crc32(buf.subarray(0, buf.length - 4)) !== storedCrc) {
    throw new Error("BTA checksum mismatch");
  }
  const version = buf.readUInt16LE(4);
  if (version !== BTA_VERSION) throw new Error(`Unsupported BTA version: ${version}`);
  const width = buf.readUInt32LE(8);
  const height = buf.readUInt32LE(12);
  const frameCount = buf.readUInt32LE(16);
  const layerCount = buf.readUInt32LE(20);
  const tagCount = buf.readUInt32LE(24);
  const imageCount = buf.readUInt32LE(28);

  const payloadStart = BTA_HEADER_SIZE + BTA_TABLE_SIZE;
  const payloadEnd = buf.length - 4;
  const sections = new Map<number, Buffer>();
  const sectionOffsets = new Map<number, number>();
  // 8 table slots (96 bytes) precede the payload; a zero id marks the first
  // reserved slot. Every listed range must lie strictly inside the payload area
  // and must not overlap another section (unknown ids are skipped, per spec).
  for (let i = 0; i < BTA_TABLE_SLOTS; i++) {
    const tp = BTA_HEADER_SIZE + i * 12;
    const id = buf.readUInt32LE(tp);
    if (id === 0) break;
    const off = buf.readUInt32LE(tp + 4);
    const size = buf.readUInt32LE(tp + 8);
    if (off < payloadStart || off > payloadEnd || size > payloadEnd - off) {
      throw new Error(`BTA section ${id} range out of bounds (off=${off}, size=${size})`);
    }
    if (sections.has(id)) throw new Error(`BTA duplicate section id ${id}`);
    sections.set(id, buf.subarray(off, off + size));
    sectionOffsets.set(id, off);
  }
  const ranges = [...sections.entries()].map(([id, b]) => {
    const off = sectionOffsets.get(id)!;
    return { id, off, end: off + b.length };
  }).sort((a, b) => a.off - b.off);
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i].off < ranges[i - 1].end) throw new Error(`BTA overlapping sections ${ranges[i - 1].id} and ${ranges[i].id}`);
  }
  for (const id of Object.values(SECTION_IDS)) {
    if (!sections.has(id)) throw new Error(`BTA missing required section ${id}`);
  }

  // IMAGES — each entry is >= 8 bytes; verify counts before iterating and bound
  // decompressed size to the exact pixel byte length (anti decompression bomb).
  const sec = sections.get(SECTION_IDS.images)!;
  if (imageCount > Math.floor(sec.length / 8)) throw new Error(`BTA imageCount ${imageCount} exceeds section data`);
  const images: BtaImage[] = [];
  let p = 0;
  for (let i = 0; i < imageCount; i++) {
    if (p + 8 > sec.length) throw new Error("BTA truncated image header");
    const w = sec.readUInt16LE(p);
    const h = sec.readUInt16LE(p + 2);
    const compLen = sec.readUInt32LE(p + 4);
    if (p + 8 + compLen > sec.length) throw new Error("BTA compressed image length exceeds section bounds");
    const expected = w * h * 4;
    if (expected > MAX_IMAGE_BYTES) throw new Error(`BTA image dimensions too large: ${w}x${h}`);
    let rgba: Buffer;
    try {
      rgba = inflateSync(sec.subarray(p + 8, p + 8 + compLen), { maxOutputLength: expected + 1 });
    } catch (err) {
      throw new Error(`BTA image inflate failed: ${(err as Error).message}`);
    }
    if (rgba.length !== expected) throw new Error(`BTA inflated image size ${rgba.length} != expected ${expected}`);
    images.push({ width: w, height: h, rgba });
    p += 8 + compLen;
  }
  if (p !== sec.length) throw new Error("BTA images section has trailing bytes");

  // LAYERS — min 5 bytes per entry (4 fixed + 1 u8 length)
  const ls = sections.get(SECTION_IDS.layers)!;
  if (layerCount > Math.floor(ls.length / 5)) throw new Error(`BTA layerCount ${layerCount} exceeds section data`);
  const layers: BtaLayer[] = [];
  p = 0;
  for (let i = 0; i < layerCount; i++) {
    if (p + 5 > ls.length) throw new Error("BTA truncated layer header");
    const visible = ls[p] === 1;
    const blendMode = ls[p + 1];
    const opacity = ls[p + 2];
    const [name, np] = readStr(ls, p + 4);
    layers.push({ name, visible, blendMode, opacity });
    p = np;
  }
  if (p !== ls.length) throw new Error("BTA layers section has trailing bytes");

  // FRAMES — exact byte size = 4*frameCount (durations) + 4*frameCount*layerCount (indices)
  const fs = sections.get(SECTION_IDS.frames)!;
  const expectedFramesBytes = 4 * frameCount + 4 * frameCount * layerCount;
  if (fs.length !== expectedFramesBytes) throw new Error(`BTA frames section size ${fs.length} != expected ${expectedFramesBytes}`);
  const frames: BtaFrame[] = [];
  p = 0;
  for (let i = 0; i < frameCount; i++) {
    frames.push({ durationMs: fs.readUInt32LE(p), imageIndex: [] });
    p += 4;
  }
  for (const f of frames) {
    for (let l = 0; l < layerCount; l++) {
      const idx = fs.readUInt32LE(p) >>> 0;
      if (idx !== NO_IMAGE && idx >= imageCount) throw new Error(`BTA frame imageIndex ${idx} out of range (${imageCount} images)`);
      f.imageIndex.push(idx);
      p += 4;
    }
  }

  // TAGS — min 6 bytes per entry (5 fixed + 1 u8 length)
  const ts = sections.get(SECTION_IDS.tags)!;
  if (tagCount > Math.floor(ts.length / 6)) throw new Error(`BTA tagCount ${tagCount} exceeds section data`);
  const tags: BtaTag[] = [];
  p = 0;
  for (let i = 0; i < tagCount; i++) {
    if (p + 6 > ts.length) throw new Error("BTA truncated tag header");
    const from = ts.readUInt16LE(p);
    const to = ts.readUInt16LE(p + 2);
    const direction = ts[p + 4];
    const [name, np] = readStr(ts, p + 5);
    tags.push({ name, from, to, direction });
    p = np;
  }
  if (p !== ts.length) throw new Error("BTA tags section has trailing bytes");

  return { width, height, images, layers, frames, tags };
}
