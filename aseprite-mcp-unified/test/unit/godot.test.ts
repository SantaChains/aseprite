import { describe, expect, it } from "vitest";
import { buildGodotTres, type GodotAnimation, type GodotRect } from "../../src/core/godot.js";

const rects: GodotRect[] = [
  { x: 0, y: 0, w: 16, h: 16 },
  { x: 16, y: 0, w: 16, h: 16 },
  { x: 32, y: 0, w: 16, h: 16 },
];

function anim(name: string, idx: number[], dur: number[]): GodotAnimation {
  return { name, frameIndices: idx, durationMs: dur, loop: true };
}

describe("buildGodotTres", () => {
  it("emits a valid Godot 4 SpriteFrames skeleton", () => {
    const s = buildGodotTres("walk.png", rects, [anim("walk", [0, 1], [100, 100])]);
    expect(s).toContain('[gd_resource type="SpriteFrames" load_steps=4 format=3]');
    expect(s).toContain('[ext_resource type="Texture2D" path="res://walk.png" id="1"]');
    expect(s).toContain("[sub_resource type=\"AtlasTexture\" id=\"AtlasTexture_0\"]");
    expect(s).toContain("region = Rect2(16, 0, 16, 16)");
    expect(s).toContain('"name": &"walk"');
    expect(s).toContain('"speed": 10');
    expect(s).toContain('"duration": 1');
    expect(s).toContain('"loop": true');
  });

  it("preserves variable timing as multipliers (base = shortest frame)", () => {
    const s = buildGodotTres("a.png", rects, [anim("mix", [0, 1, 2], [100, 300, 150])]);
    expect(s).toContain('"speed": 10');
    expect(s).toContain('"duration": 1');
    expect(s).toContain('"duration": 3');
    expect(s).toContain('"duration": 1.5');
  });

  it("dedupes sub-resources across shared animations", () => {
    const s = buildGodotTres("a.png", rects, [anim("a", [0, 1], [100, 100]), anim("b", [1, 2], [100, 100])]);
    const ids = s.match(/AtlasTexture_\d+/g) ?? [];
    expect(new Set(ids)).toHaveLength(3); // one sub-resource per distinct rect
    expect(s).toContain("load_steps=5");
  });

  it("escapes quotes and backslashes in names", () => {
    const s = buildGodotTres("a.png", rects, [anim('we"ird\\name', [0], [100])]);
    expect(s).toContain('&"we\\"ird\\\\name"');
  });

  it("rejects malformed input", () => {
    expect(() => buildGodotTres("a.png", [], [anim("x", [0], [100])])).toThrow(/no sheet frames/);
    expect(() => buildGodotTres("a.png", rects, [])).toThrow(/no animations/);
    expect(() => buildGodotTres("a.png", rects, [anim("x", [0], [])])).toThrow(/length mismatch/);
    expect(() => buildGodotTres("a.png", rects, [anim("x", [], [100])])).toThrow(/length mismatch/);
    expect(() => buildGodotTres("a.png", rects, [anim("x", [], [])])).toThrow(/empty/);
    expect(() => buildGodotTres("a.png", rects, [anim("x", [9], [100])])).toThrow(/out of range/);
  });
});
