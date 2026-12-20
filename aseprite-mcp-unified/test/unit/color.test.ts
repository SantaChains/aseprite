import { describe, expect, it } from "vitest";
import { hexToRgba, rgbaToHex, rampColors, rgbToOklch, oklchToRgb, hueToward } from "../../src/core/color.js";

describe("color", () => {
  it("parses short and long hex", () => {
    expect(hexToRgba("#f00")).toEqual([255, 0, 0, 255]);
    expect(hexToRgba("#ff0000")).toEqual([255, 0, 0, 255]);
    expect(hexToRgba("#ff000080")).toEqual([255, 0, 0, 128]);
  });

  it("round-trips rgba -> hex", () => {
    expect(rgbaToHex([255, 0, 0, 255])).toBe("#ff0000");
    expect(rgbaToHex([255, 0, 0, 128])).toBe("#ff000080");
  });

  it("rejects invalid colors", () => {
    expect(() => hexToRgba("nope")).toThrow();
  });

  it("oklch round-trips approximately", () => {
    const [L, C, h] = rgbToOklch(180, 90, 40);
    const [r, g, b] = oklchToRgb(L, C, h);
    expect(Math.abs(r - 180)).toBeLessThanOrEqual(2);
    expect(Math.abs(g - 90)).toBeLessThanOrEqual(2);
    expect(Math.abs(b - 40)).toBeLessThanOrEqual(2);
  });

  it("ramp keeps the base color in the middle and spans dark->light", () => {
    const ramp = rampColors("#b13e53", 5);
    expect(ramp).toHaveLength(5);
    expect(ramp[2]).toBe("#b13e53");
    const lum = (hex: string) => {
      const [r, g, b] = hexToRgba(hex);
      return rgbToOklch(r, g, b)[0];
    };
    expect(lum(ramp[0])).toBeLessThan(lum(ramp[2]));
    expect(lum(ramp[4])).toBeGreaterThan(lum(ramp[2]));
  });

  it("hueToward takes the shortest arc (result may be unnormalized)", () => {
    const norm = (h: number) => ((h % 360) + 360) % 360;
    expect(norm(hueToward(350, 10, 30))).toBeCloseTo(10, 5);
    expect(norm(hueToward(10, 350, 30))).toBeCloseTo(350, 5);
    expect(hueToward(100, 200, 15)).toBeCloseTo(115, 5);
  });
});