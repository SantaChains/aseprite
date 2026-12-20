import { describe, expect, it } from "vitest";
import { PALETTE_PRESETS } from "../../src/core/palettes.js";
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
