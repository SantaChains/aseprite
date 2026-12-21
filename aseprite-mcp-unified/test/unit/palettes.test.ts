import { describe, expect, it } from "vitest";
import { PALETTE_PRESETS, lospecSlug, parseLospec } from "../../src/core/palettes.js";
import { normHex } from "../../src/core/color.js";

describe("palette presets", () => {
  it("exposes the documented presets", () => {
    for (const name of ["pico8", "sweetie16", "endesga32", "gameboy", "c64", "dawnbringer16", "dawnbringer32"]) {
      expect(PALETTE_PRESETS[name], name).toBeTruthy();
    }
  });

  it("has valid hex colors throughout", () => {
    for (const [name, colors] of Object.entries(PALETTE_PRESETS)) {
      for (const c of colors) expect(() => normHex(c), `${name}: ${c}`).not.toThrow();
    }
  });

  it("canonical sizes match the sources", () => {
    expect(PALETTE_PRESETS.pico8).toHaveLength(16);
    expect(PALETTE_PRESETS.sweetie16).toHaveLength(16);
    expect(PALETTE_PRESETS.endesga32).toHaveLength(32);
    expect(PALETTE_PRESETS.gameboy).toHaveLength(4);
  });
});

describe("lospec import", () => {
  it("extracts slugs from bare slugs and URLs", () => {
    expect(lospecSlug("ender-16")).toBe("ender-16");
    expect(lospecSlug("  Endersby  ")).toBe("endersby");
    expect(lospecSlug("https://lospec.com/palette-list/nyx8")).toBe("nyx8");
    expect(lospecSlug("https://lospec.com/palette-list/pico-8")).toBe("pico-8");
  });

  it("rejects traversal, hosts and protocol garbage", () => {
    for (const bad of ["../etc/passwd", "https://evil.com/palette-list/x", "a b", "", "x".repeat(65)]) {
      expect(() => lospecSlug(bad), bad).toThrow();
    }
  });

  it("parses the palette-list JSON shape", () => {
    const p = parseLospec({ name: "Nyx8", author: "someone", colors: ["#111111", "#abc", "#ABCDEF"] });
    expect(p.name).toBe("Nyx8");
    expect(p.colors).toEqual(["#111111", "#aabbcc", "#abcdef"]);
  });

  it("rejects malformed payloads", () => {
    expect(() => parseLospec(null)).toThrow();
    expect(() => parseLospec({ name: "x" })).toThrow();
    expect(() => parseLospec({ colors: [] })).toThrow();
    expect(() => parseLospec({ colors: ["#12345", "zzz"] })).toThrow();
  });
});
