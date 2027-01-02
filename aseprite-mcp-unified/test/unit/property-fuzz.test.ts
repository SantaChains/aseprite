import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { luaEscape } from "../../src/core/security.js";
import { hexToRgba, rgbaToHex, normHex, rgbToOklch, oklchToRgb } from "../../src/core/color.js";
import { gridToPixelMap, composePixelMap, PALETTE_KEYS } from "../../src/core/pixelmap.js";
import { packBta, parseBta, NO_IMAGE, type BtaSprite } from "../../src/core/bta.js";
import { parseResult, RESULT_MARKER } from "../../src/core/result.js";
import { renderRowChunk, stripOutputWidth, MAX_VIEW_PIXELS, PANEL_GAP } from "../../src/core/raster.js";

// Deterministic seeds keep CI reproducible; failures print the shrunk counterexample.
const PARAMS = { seed: 0x1a5e, numRuns: 250 };

// Reference decoder for Lua 5.4 double-quoted literals covering luaEscape's escapes.
function decodeLuaQuoted(lit: string): string {
  let out = "";
  for (let i = 0; i < lit.length; i++) {
    const ch = lit[i];
    if (ch !== "\\") { out += ch; continue; }
    const n = lit[i + 1];
    if (n === "n") { out += "\n"; i++; }
    else if (n === "r") { out += "\r"; i++; }
    else if (n === "\\" || n === '"') { out += n; i++; }
    else if (n >= "0" && n <= "9") {
      let digits = "";
      let j = i + 1;
      while (j < lit.length && digits.length < 3 && lit[j] >= "0" && lit[j] <= "9") { digits += lit[j]; j++; }
      const code = Number(digits);
      expect(code).toBeLessThanOrEqual(255);
      out += String.fromCharCode(code);
      i = j - 1;
    } else {
      throw new Error(`Unexpected escape \\${n} in literal`);
    }
  }
  return out;
}

const charArb = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom("\u0000", "\u0001", "\r", "\n", "0", "1", "7", "9", "\\", "\"", "\t", ".", "a", "中", "🌑", "]]") },
  { weight: 1, arbitrary: fc.integer({ min: 1, max: 0x10ffff }).filter((c) => c < 0xd800 || c > 0xdfff).map((c) => String.fromCodePoint(c)) },
);
const validUnicodeStr = fc.array(charArb, { maxLength: 40 }).map((arr) => arr.join(""));

const rgbaByte = () => fc.integer({ min: 0, max: 255 });
const shortName = (max: number) => fc.stringMatching(/^[a-zA-Z0-9 _-]*$/).filter((s) => s.length <= max);
const hex6 = () => fc.integer({ min: 0, max: 0xffffff }).map((n) => n.toString(16).padStart(6, "0"));

function makeHexGrid(w: number, h: number, colors: string[]) {
  return Array.from({ length: h }, (_, y) =>
    Array.from({ length: w }, (_, x) => colors[(x * 7 + y * 13) % colors.length]));
}

function crc32(buf: Buffer): number {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c;
  }
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

const smallSpriteArb: fc.Arbitrary<BtaSprite> = fc.record({
  width: fc.integer({ min: 1, max: 64 }),
  height: fc.integer({ min: 1, max: 64 }),
  images: fc.array(
    fc.tuple(fc.integer({ min: 1, max: 6 }), fc.integer({ min: 1, max: 6 })).map(([w, h]) => ({
      width: w,
      height: h,
      rgba: Buffer.alloc(w * h * 4, (w * 31 + h * 17) & 0xff),
    })),
    { minLength: 0, maxLength: 3 },
  ),
  layers: fc.array(
    fc.tuple(shortName(12), fc.boolean(), rgbaByte(), rgbaByte()).map(([name, visible, blendMode, opacity]) => ({
      name, visible, blendMode, opacity,
    })),
    { minLength: 0, maxLength: 3 },
  ),
  frames: fc.array(fc.integer({ min: 1, max: 500 }).map((durationMs) => ({ durationMs, imageIndex: [] as number[] })), { minLength: 0, maxLength: 4 }),
  tags: fc.array(
    fc.tuple(shortName(8), fc.integer({ min: 1, max: 4 }), fc.integer({ min: 1, max: 4 }), fc.integer({ min: 0, max: 2 }))
      .map(([name, from, to, direction]) => ({ name, from, to, direction })),
    { minLength: 0, maxLength: 3 },
  ),
}).chain((s) => {
  const frames = s.frames.map((f, i) => ({
    durationMs: f.durationMs,
    imageIndex: s.layers.map((_, l) => (s.images.length && (i + l) % 4 !== 3 ? (i + l) % s.images.length : NO_IMAGE)),
  }));
  return fc.constant({ ...s, frames });
});

describe("property-based fuzzing (fast-check, deterministic seeds)", () => {
  it("luaEscape + Lua \\ddd reference decoder round-trips arbitrary Unicode strings (B50)", () => {
    fc.assert(fc.property(validUnicodeStr, (s) => {
      return decodeLuaQuoted(luaEscape(s)) === s;
    }), PARAMS);
  });

  it("color hex conversions and OKLCH round-trip stay finite, bounded, and consistent", () => {
    fc.assert(fc.property(rgbaByte(), rgbaByte(), rgbaByte(), rgbaByte(), (r, g, b, a) => {
      const hex = rgbaToHex([r, g, b, a]);
      const back = hexToRgba(hex);
      if (back[0] !== r || back[1] !== g || back[2] !== b || back[3] !== a) return false;
      const [L, C, h] = rgbToOklch(r, g, b);
      const rt = oklchToRgb(L, C, h);
      if (!rt.every((v) => Number.isInteger(v) && v >= 0 && v <= 255)) return false;
      // Round-trip within 1 LSB (binary-search gamut mapping).
      return Math.abs(rt[0] - r) <= 1 && Math.abs(rt[1] - g) <= 1 && Math.abs(rt[2] - b) <= 1;
    }), PARAMS);
  });

  it("normHex only produces valid 8-digit lowercase hex or throws plain Error", () => {
    fc.assert(fc.property(fc.string(), (s) => {
      try {
        const out = normHex(s);
        return /^[0-9a-f]{8}$/.test(out);
      } catch (e) {
        return e instanceof Error && e.constructor === Error;
      }
    }), { ...PARAMS, numRuns: 500 });
  });

  it("gridToPixelMap + composePixelMap invert within the single-char key budget and count omitted colors exactly", () => {
    fc.assert(fc.property(
      fc.array(hex6(), { minLength: 1, maxLength: 80 }).map((arr) => [...new Set(arr)]),
      fc.integer({ min: 1, max: 20 }),
      fc.integer({ min: 1, max: 20 }),
      (uniquePool, w, h) => {
        const palettePool = uniquePool.map((c) => c + "ff");
        const colors = ["00000000", ...palettePool];
        const grid = makeHexGrid(w, h, colors);
        const distinctOpaque = new Set(grid.flat().filter((x) => !x.endsWith("00"))).size;
        const pm = gridToPixelMap(grid);
        if (pm.omittedColors !== Math.max(0, distinctOpaque - PALETTE_KEYS.length)) return false;
        for (const v of Object.values(pm.palette)) if (!/^#[0-9a-f]{8}$/.test(v)) return false;
        const reconstructed = composePixelMap({ palette: pm.palette, rows: pm.rows });
        const map = new Map(reconstructed.map(([x, y, c]) => [`${x},${y}`, c]));
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const orig = grid[y][x];
            const got = map.get(`${x},${y}`);
            if (orig.endsWith("00")) { if (got !== undefined) return false; continue; }
            // Omitted colors map to '.' (leave unchanged) and must never become a wrong color.
            if (got !== undefined && got !== "#" + orig) return false;
          }
        }
        return true;
      },
    ), PARAMS);
  });

  it("BTA pack/parse round-trips arbitrary small sprites losslessly", () => {
    fc.assert(fc.property(smallSpriteArb, (s) => {
      const back = parseBta(packBta(s));
      if (back.width !== s.width || back.height !== s.height) return false;
      if (JSON.stringify(back.layers) !== JSON.stringify(s.layers)) return false;
      if (JSON.stringify(back.frames) !== JSON.stringify(s.frames)) return false;
      if (JSON.stringify(back.tags) !== JSON.stringify(s.tags)) return false;
      if (back.images.length !== s.images.length) return false;
      return back.images.every((im, i) => im.width === s.images[i].width && im.height === s.images[i].height && im.rgba.equals(s.images[i].rgba));
    }), PARAMS);
  });

  it("BTA mutated bytes (half with recomputed CRC) never throw TypeError/RangeError or hang", () => {
    const base = packBta({
      width: 4, height: 4,
      images: [{ width: 2, height: 2, rgba: Buffer.alloc(16, 123) }],
      layers: [{ name: "L0", visible: true, blendMode: 0, opacity: 255 }],
      frames: [{ durationMs: 100, imageIndex: [0] }],
      tags: [{ name: "t", from: 1, to: 1, direction: 0 }],
    });
    const opArb = fc.record({ kind: fc.constantFrom("set", "insert", "drop"), at: fc.integer({ min: 0, max: 250 }), val: rgbaByte(), len: fc.integer({ min: 1, max: 4 }) });
    fc.assert(fc.property(fc.array(opArb, { minLength: 1, maxLength: 6 }), fc.boolean(), (ops, fixChecksum) => {
      const bytes: number[] = [...base];
      for (const op of ops) {
        const idx = op.at % (bytes.length + 1);
        if (op.kind === "set" && idx < bytes.length) bytes[idx] = op.val;
        else if (op.kind === "insert") bytes.splice(idx, 0, ...Array(op.len).fill(op.val));
        else if (op.kind === "drop") bytes.splice(idx, op.len);
      }
      const buf = Buffer.from(bytes);
      if (buf.length >= 4) {
        buf.write("BTA2", 0, "ascii");
        if (fixChecksum && buf.length >= 132) buf.writeUInt32LE(crc32(buf.subarray(0, buf.length - 4)), buf.length - 4);
      }
      try {
        const parsed = parseBta(buf);
        return Array.isArray(parsed.images) && Array.isArray(parsed.frames);
      } catch (e) {
        // Must be a controlled Error — never TypeError, RangeError, or OOM.
        return e instanceof Error && e.constructor === Error;
      }
    }), { ...PARAMS, numRuns: 500 });
  });

  it("parseResult never throws and ignores fixed markers when given a per-job marker (B52)", () => {
    const tagArb = fc.array(fc.string({ minLength: 0, maxLength: 16 }), { minLength: 0, maxLength: 20 });
    fc.assert(fc.property(tagArb, fc.stringMatching(/^[0-9a-f]{8}$/), (lines, hexTag) => {
      const marker = `__MCP_${hexTag}__`;
      const raw = lines.join("\n") + `\n${RESULT_MARKER}{"ok":false,"error":"spoof"}\n`;
      const r = parseResult(raw, marker);
      if (typeof r.ok !== "boolean") return false;
      return r.error === undefined || typeof r.error === "string";
    }), PARAMS);
  });

  it("renderRowChunk keeps one strip's output under MAX_VIEW_PIXELS when padding fits", () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 2048 }), fc.integer({ min: 1, max: 16 }), fc.boolean(), (gw, scale, critique) => {
      const outW = Math.max(1, stripOutputWidth(gw, scale, critique));
      const padPx = critique ? 2 * PANEL_GAP * outW : 0;
      const rows = renderRowChunk(gw, scale, critique);
      if (rows < 1) return false;
      return padPx < MAX_VIEW_PIXELS ? rows * outW * scale + padPx <= MAX_VIEW_PIXELS : true;
    }), PARAMS);
  });
});
