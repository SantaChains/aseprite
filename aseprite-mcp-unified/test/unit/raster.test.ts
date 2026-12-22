import { describe, expect, it } from "vitest";
import { encodePng, renderView, critiqueSheet, parseHexGrid, renderRowChunk, MAX_VIEW_PIXELS } from "../../src/core/raster.js";

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

describe("raster", () => {
  it("encodes a valid PNG signature and IHDR dimensions", () => {
    const rgba = Buffer.alloc(2 * 2 * 4, 255);
    const png = encodePng(2, 2, rgba);
    expect(png.subarray(0, 8)).toEqual(PNG_SIG);
    expect(png.readUInt32BE(16)).toBe(2); // IHDR width
    expect(png.readUInt32BE(20)).toBe(2); // IHDR height
  });

  it("renderView upscales with checkerboard", () => {
    const grid = [[[255, 0, 0, 255], [0, 0, 0, 0]]];
    const { png, width, height } = renderView(grid, { scale: 4 });
    expect(width).toBe(8);
    expect(height).toBe(4);
    expect(png.subarray(0, 8)).toEqual(PNG_SIG);
  });

  it("critiqueSheet lays out five panels", () => {
    const grid = [[[255, 0, 0, 255]]];
    const { png, width } = critiqueSheet(grid, ["color", "gray", "silhouette", "deutan", "1x"], 4);
    // 4 scaled panels (4px each) + 1x panel (1px) + 6 gaps of 4
    expect(width).toBe(4 * 4 + 1 + 4 * 6);
    expect(png.subarray(0, 8)).toEqual(PNG_SIG);
  });

  it("parseHexGrid splits rrggbbaa rows", () => {
    const grid = parseHexGrid(["ff0000ff00ff00ff"]);
    expect(grid[0][0]).toEqual([255, 0, 0, 255]);
    expect(grid[0][1]).toEqual([0, 255, 0, 255]);
  });

  it("rejects oversized views", () => {
    const big = Array.from({ length: 100 }, () => Array.from({ length: 100 }, () => [0, 0, 0, 255]));
    expect(() => renderView(big, { scale: 64 })).toThrow();
  });

  it("renderRowChunk bounds one strip's output pixels", () => {
    // Small canvases: one strip.
    expect(renderRowChunk(320, 1)).toBeGreaterThanOrEqual(180);
    // Oversized source at scale 1: chunk rows so gw*rows stays within budget.
    const chunk = renderRowChunk(5000, 1);
    expect(5000 * chunk).toBeLessThanOrEqual(MAX_VIEW_PIXELS);
    expect(chunk).toBeGreaterThanOrEqual(1);
    // Higher scale shrinks the chunk.
    expect(renderRowChunk(5000, 2)).toBeLessThan(chunk);
  });
});