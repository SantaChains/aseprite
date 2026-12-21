import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodePng, encodePng } from "../../src/core/raster.js";
import { BitmapFont, composeStamp, shape, anchorOrigin, FontError } from "../../src/core/font.js";

// build a 2-glyph font sheet: cell 4x4, glyph 'A' = 2x2 block at (0,1),
// glyph 'B' = single pixel at (0,0).
function makeFontDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "mcp-font-"));
  const W = 8, H = 4;
  const rgba = Buffer.alloc(W * H * 4, 0);
  const put = (x: number, y: number, r: number, g: number, b: number, a = 255) => rgba.set([r, g, b, a], (y * W + x) * 4);
  // 'A' cell (0,0): block
  for (let y = 1; y <= 2; y++) for (let x = 0; x <= 1; x++) put(x, y, 0, 0, 0);
  // 'B' cell (1,0): single pixel
  put(4, 0, 0, 0, 0);
  writeFileSync(join(dir, "sheet.png"), encodePng(W, H, rgba));
  writeFileSync(join(dir, "font.json"), JSON.stringify({
    name: "test", letter_gap: 1, space_width: 2,
    sheets: [{ file: "sheet.png", cell_w: 4, cell_h: 4, ascent: 3, chars: ["AB"] }],
  }));
  return dir;
}

describe("raster decodePng", () => {
  it("round-trips an encoded RGBA image", () => {
    const w = 3, h = 2;
    const rgba = Buffer.from([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0, 0, 0, 0, 0, 10, 20, 30, 40, 50, 60, 70, 80]);
    const img = decodePng(encodePng(w, h, rgba));
    expect(img.width).toBe(w);
    expect(img.height).toBe(h);
    expect(Buffer.compare(img.rgba, rgba)).toBe(0);
  });

  it("rejects non-PNG data", () => {
    expect(() => decodePng(Buffer.alloc(16, 1))).toThrow(/Not a PNG/);
  });
});

describe("BitmapFont", () => {
  // beforeAll, not module state: each it() must pass when run alone.
  let dir: string;
  beforeAll(() => {
    dir = makeFontDir();
  });
  it("loads a sheet font and shapes text", () => {
    const font = new BitmapFont(dir);
    expect(font.name).toBe("test");

    const { ink, metrics } = shape("A", font, 1, 0);
    // 'A' ink: pixels (0,1),(1,1),(0,2),(1,2) with ascent 3 -> baseline y = -2..-1
    expect(ink.size).toBe(4);
    expect(metrics).toEqual({ advance_width: 3, width: 2, height: 2, left: 0, top: -2, bottom: -1 });
  });

  it("advances the pen per glyph advance", () => {
    const font = new BitmapFont(dir);
    const { ink } = shape("AB", font, 1, 0);
    // 'A' advance = ink width 2 + gap 1 = 3; 'B' ink at pen 3 -> (3, -3)
    expect(ink.has("3,-3")).toBe(true);
    expect(ink.size).toBe(5);
  });

  it("scales by integer factor", () => {
    const font = new BitmapFont(dir);
    const { ink, metrics } = shape("A", font, 2, 0);
    expect(ink.size).toBe(16);
    expect(metrics.width).toBe(4);
    expect(metrics.height).toBe(4);
  });

  it("unknown chars are skipped and contribute no advance", () => {
    const font = new BitmapFont(dir);
    const { metrics } = shape("A A", font, 1, 0);
    // 'A' advance = ink 2 + gap 1 = 3; space glyph missing -> skipped entirely
    expect(metrics.advance_width).toBe(6);
  });

  it("composeStamp layers shadow, outline, ink without overlap", () => {
    const ink = new Set(["0,0", "1,0"]);
    const { pixels, minX, minY } = composeStamp({
      ink,
      fill: "#ff0000ff",
      outline: { color: "#000000ff", width: 1, diagonal: true },
      shadow: { color: "#808080ff", dx: 1, dy: 2 },
    });
    const black = pixels.filter(([, , c]) => c === "#000000ff");
    const red = pixels.filter(([, , c]) => c === "#ff0000ff");
    const gray = pixels.filter(([, , c]) => c === "#808080ff");
    expect(red.length).toBe(2);
    expect(black.length).toBeGreaterThan(2);
    expect(gray.length).toBeGreaterThan(0);
    // all coordinates normalised to >= 0
    expect(Math.min(...pixels.map(([x, y]) => Math.min(x, y)))).toBe(0);
    // stamp min corner extends past the ink box: outline above (y-1), shadow below (y+2)
    expect(minY).toBe(-1);
    expect(minX).toBeLessThanOrEqual(-1);
  });

  it("anchorOrigin resolves baseline vs box anchors", () => {
    const m = { advance_width: 5, width: 3, height: 2, left: 1, top: -2, bottom: 0 };
    expect(anchorOrigin("topleft", 10, 10, m)).toEqual([9, 12]);
    expect(anchorOrigin("baselineleft", 10, 10, m)).toEqual([9, 10]);
    expect(anchorOrigin("bottomright", 10, 10, m)).toEqual([6, 8]);
    expect(anchorOrigin("center", 10, 10, m)).toEqual([8, 9]);
  });

  it("throws a FontError for a bad directory", () => {
    expect(() => new BitmapFont(join(tmpdir()))).toThrow(FontError);
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });
});
