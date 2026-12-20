import { describe, expect, it } from "vitest";
import { lintPixels } from "../../src/core/analysis.js";

const px = (hex: string) => hex;
const T = ".";

describe("lintPixels", () => {
  it("empty grid", () => {
    const r = lintPixels([[T, T], [T, T]]);
    expect(r.opaquePixels).toBe(0);
    expect(r.pieces).toBe(0);
    expect(r.mainPiecePixels).toBe(0);
  });

  it("one connected shape", () => {
    const k = px("ff0000ff");
    const r = lintPixels([[k, k, T], [k, k, T]]);
    expect(r.pieces).toBe(1);
    expect(r.mainPiecePixels).toBe(4);
    expect(r.detachedCount).toBe(0);
    expect(r.lonePixelCount).toBe(0);
  });

  it("diagonals connect", () => {
    const k = px("00ff00ff");
    const r = lintPixels([[k, T], [T, k]]);
    expect(r.pieces).toBe(1);
  });

  it("detects a detached piece and lone pixels, smallest first", () => {
    const k = px("0000ffff");
    // 2x1 main blob at (0,0); a 2x1 detached blob at (4,0); a lone pixel at (2,3)
    const grid = [
      [k, k, T, T, k, k],
      [T, T, T, T, k, k],
      [T, T, T, T, T, T],
      [T, T, k, T, T, T],
    ];
    const r = lintPixels(grid);
    expect(r.pieces).toBe(3);
    expect(r.mainPiecePixels).toBe(4); // the 2x2 blob is the largest piece
    expect(r.detachedCount).toBe(1);
    expect(r.detached[0]).toMatchObject({ x: 0, y: 0, width: 2, height: 1, pixels: 2 });
    expect(r.lonePixelCount).toBe(1);
    expect(r.lonePixels[0]).toEqual({ x: 2, y: 3 });
  });

  it("detects orphan pixels (color matches no neighbour)", () => {
    const red = px("ff0000ff");
    const blue = px("0000ffff");
    // every pixel here matches none of its neighbours: all three are orphans
    const r = lintPixels([[red, blue, red]]);
    expect(r.orphanPixelCount).toBe(3);
    expect(r.orphanPixels.some((o) => o.x === 1 && o.y === 0 && o.color === "#0000ff")).toBe(true);
  });

  it("does not flag interior pixels with same-color neighbours", () => {
    const k = px("ff0000ff");
    const r = lintPixels([[k, k, k]]);
    expect(r.orphanPixelCount).toBe(0);
  });
});
