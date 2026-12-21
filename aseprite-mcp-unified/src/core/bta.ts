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

function readStr(buf: Buffer, pos: number): [string, number] {
  const len = buf[pos];
  return [buf.toString("utf-8", pos + 1, pos + 1 + len), pos + 1 + len];
}

export function packBta(s: BtaSprite): Buffer {
  if (s.images.length > 0xffff) throw new Error("BTA v2 supports up to 65535 unique images");
  if (s.layers.length > 0xff) throw new Error("BTA v2 supports up to 255 layers");
  if (s.frames.length > 0xffff) throw new Error("BTA v2 supports up to 65535 frames");
  for (const f of s.frames) {
    if (f.imageIndex.length !== s.layers.length) {
      throw new Error(`Frame imageIndex length ${f.imageIndex.length} != layer count ${s.layers.length}`);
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
  if (buf.length < 36 || buf.toString("ascii", 0, 4) !== BTA_MAGIC) {
    throw new Error("Not a BTA v2 file (bad magic)");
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

  const sections = new Map<number, Buffer>();
  // 8 table slots (96 bytes) precede the payload; a zero id marks the first
  // reserved slot, so scanning stops before touching payload bytes.
  for (let i = 0; i < 8; i++) {
    const tp = 32 + i * 12;
    const id = buf.readUInt32LE(tp);
    if (id === 0) break;
    const off = buf.readUInt32LE(tp + 4);
    const size = buf.readUInt32LE(tp + 8);
    sections.set(id, buf.subarray(off, off + size));
  }

  // IMAGES
  const sec = sections.get(SECTION_IDS.images)!;
  const images: BtaImage[] = [];
  let p = 0;
  for (let i = 0; i < imageCount; i++) {
    const w = sec.readUInt16LE(p);
    const h = sec.readUInt16LE(p + 2);
    const compLen = sec.readUInt32LE(p + 4);
    images.push({ width: w, height: h, rgba: inflateSync(sec.subarray(p + 8, p + 8 + compLen)) });
    p += 8 + compLen;
  }

  // LAYERS
  const ls = sections.get(SECTION_IDS.layers)!;
  const layers: BtaLayer[] = [];
  p = 0;
  for (let i = 0; i < layerCount; i++) {
    const visible = ls[p] === 1;
    const blendMode = ls[p + 1];
    const opacity = ls[p + 2];
    const [name, np] = readStr(ls, p + 4);
    layers.push({ name, visible, blendMode, opacity });
    p = np;
  }

  // FRAMES
  const fs = sections.get(SECTION_IDS.frames)!;
  const frames: BtaFrame[] = [];
  p = 0;
  for (let i = 0; i < frameCount; i++) {
    frames.push({ durationMs: fs.readUInt32LE(p), imageIndex: [] });
    p += 4;
  }
  for (const f of frames) {
    for (let l = 0; l < layerCount; l++) {
      f.imageIndex.push(fs.readUInt32LE(p) >>> 0);
      p += 4;
    }
  }

  // TAGS
  const ts = sections.get(SECTION_IDS.tags)!;
  const tags: BtaTag[] = [];
  p = 0;
  for (let i = 0; i < tagCount; i++) {
    const from = ts.readUInt16LE(p);
    const to = ts.readUInt16LE(p + 2);
    const direction = ts[p + 4];
    const [name, np] = readStr(ts, p + 5);
    tags.push({ name, from, to, direction });
    p = np;
  }

  return { width, height, images, layers, frames, tags };
}
