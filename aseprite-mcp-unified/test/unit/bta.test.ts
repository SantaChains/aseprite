import { describe, expect, it } from "vitest";
import { NO_IMAGE, packBta, parseBta, BTA_VERSION } from "../../src/core/bta.js";

function sample() {
  return {
    width: 16,
    height: 16,
    images: [
      { width: 2, height: 2, rgba: Buffer.from([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]) },
      { width: 1, height: 1, rgba: Buffer.from([10, 20, 30, 40]) },
    ],
    layers: [
      { name: "背景", visible: true, blendMode: 0, opacity: 255 },
      { name: "obj", visible: true, blendMode: 1, opacity: 128 },
    ],
    frames: [
      { durationMs: 100, imageIndex: [0, 1] },
      { durationMs: 250, imageIndex: [0, NO_IMAGE] },
      { durationMs: 80, imageIndex: [0, 1] },
    ],
    tags: [{ name: "walk", from: 1, to: 3, direction: 2 }],
  };
}

describe("BTA v2 pack/parse", () => {
  it("round-trips a sprite with dedup and empty cels", () => {
    const s = sample();
    const buf = packBta(s);
    const back = parseBta(buf);
    expect(back.width).toBe(16);
    expect(back.height).toBe(16);
    expect(back.layers).toEqual(s.layers);
    expect(back.tags).toEqual(s.tags);
    expect(back.frames).toEqual(s.frames);
    expect(back.images).toHaveLength(2);
    expect(Buffer.compare(back.images[0].rgba, s.images[0].rgba)).toBe(0);
    expect(Buffer.compare(back.images[1].rgba, s.images[1].rgba)).toBe(0);
  });

  it("writes magic, version and section table", () => {
    const buf = packBta(sample());
    expect(buf.toString("ascii", 0, 4)).toBe("BTA2");
    expect(buf.readUInt16LE(4)).toBe(BTA_VERSION);
    // first section id/offset/size present
    expect(buf.readUInt32LE(32)).toBe(1);
    expect(buf.readUInt32LE(36)).toBe(128); // header 32 + table 96
    expect(buf.readUInt32LE(40)).toBeGreaterThan(0);
  });

  it("rejects corrupted payloads via CRC", () => {
    const buf = packBta(sample());
    buf[60] ^= 0xff;
    expect(() => parseBta(buf)).toThrow(/checksum/);
  });

  it("rejects foreign data via magic", () => {
    expect(() => parseBta(Buffer.alloc(64, 0x41))).toThrow(/magic/);
  });

  it("rejects unsupported versions", () => {
    const buf = packBta(sample());
    buf.writeUInt16LE(999, 4);
    // CRC now stale -> fix it up so we reach the version check
    const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      return c >>> 0;
    });
    const crc = (b: Buffer) => {
      let c = 0xffffffff;
      for (const x of b) c = CRC_TABLE[(c ^ x) & 0xff] ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    };
    buf.writeUInt32LE(crc(buf.subarray(0, buf.length - 4)), buf.length - 4);
    expect(() => parseBta(buf)).toThrow(/version/);
  });

  it("grows buffers for large payloads", () => {
    const big = Buffer.alloc(4 * 32 * 32, 7);
    const s = sample();
    s.images.push({ width: 32, height: 32, rgba: big });
    s.frames[0].imageIndex[1] = 2;
    const back = parseBta(packBta(s));
    expect(back.images).toHaveLength(3);
    expect(back.images[2].rgba.length).toBe(4 * 32 * 32);
  });

  it("rejects imageIndex/layer mismatch", () => {
    const s = sample();
    s.frames[0].imageIndex = [0];
    expect(() => packBta(s)).toThrow(/imageIndex/);
  });
});
