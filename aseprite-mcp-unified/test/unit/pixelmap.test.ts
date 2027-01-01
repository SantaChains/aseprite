import { describe, expect, it } from "vitest";
import { composePixelMap, gridToPixelMap } from "../../src/core/pixelmap.js";

describe("pixelmap", () => {
  it("composes rows with palette, skipping . and space", () => {
    const pixels = composePixelMap({ palette: { k: "#000000", r: "#ff0000" }, rows: [".k", "r "], x: 1, y: 2 });
    expect(pixels).toContainEqual([2, 2, "#000000ff"]);
    expect(pixels).toContainEqual([1, 3, "#ff0000ff"]);
    expect(pixels).toHaveLength(2);
  });

  it("throws on unknown characters", () => {
    expect(() => composePixelMap({ palette: { k: "#000000" }, rows: ["kz"] })).toThrow(/not in palette/);
  });

  it("erase key maps to transparent", () => {
    const pixels = composePixelMap({ palette: { e: "#00000000" }, rows: ["e"] });
    expect(pixels[0][2]).toBe("#00000000");
  });

  it("places stamps with flip and later pixels win", () => {
    const pixels = composePixelMap({
      palette: { k: "#000000", w: "#ffffff" },
      rows: ["kkkk"],
      stamps: { eye: { rows: ["kw"] } },
      place: [["eye", 1, 0, "h"]],
    });
    // stamp flipped h: "wk" at x=1 -> (1,0)=w overrides k, (2,0)=k
    const at = (x: number, y: number) => pixels.find((p) => p[0] === x && p[1] === y)?.[2];
    expect(at(1, 0)).toBe("#ffffffff");
    expect(at(2, 0)).toBe("#000000ff");
  });

  it("rejects unknown stamp", () => {
    expect(() => composePixelMap({ palette: { k: "#000000" }, rows: ["k"], place: [["nope", 0, 0]] })).toThrow(/Unknown stamp/);
  });

  it("gridToPixelMap inverts a grid into palette + rows", () => {
    const grid = [
      ["ff0000ff", "00000000"],
      ["00000000", "ff0000ff"],
    ];
    const { palette, rows } = gridToPixelMap(grid);
    expect(rows[0][1]).toBe(".");
    expect(rows[1][0]).toBe(".");
    const key = rows[0][0];
    expect(palette[key]).toBe("#ff0000ff");
    expect(rows[1][1]).toBe(key);
  });

  it("accepts more than 62 single-char palette keys on input (62-key limit is readback-only)", () => {
    const keys: string[] = [];
    for (let cp = 0x21; keys.length < 76; cp++) {
      const ch = String.fromCodePoint(cp);
      if (ch !== ".") keys.push(ch);
    }
    const palette: Record<string, string> = {};
    keys.forEach((k, i) => { palette[k] = "#" + (0x100000 + i).toString(16).padStart(6, "0"); });
    const pixels = composePixelMap({ palette, rows: [keys.join("")] });
    expect(pixels).toHaveLength(76);
  });

  it("'.' emits no write (keeps original) while a #00000000 palette key erases", () => {
    const pixels = composePixelMap({ palette: { k: "#ff0000", t: "#00000000" }, rows: ["k.t"] });
    expect(pixels).toEqual([[0, 0, "#ff0000ff"], [2, 0, "#00000000"]]);
  });
});