import { describe, expect, it } from "vitest";
import { PROMPTS } from "../../src/prompts.js";
import { listResources, readResource, RULES_URI } from "../../src/resources.js";
import { allTools } from "../../src/server.js";
import { PALETTE_PRESETS } from "../../src/core/palettes.js";

describe("prompts", () => {
  it("renders required args into user messages that reference real tools", () => {
    const p = PROMPTS.find((x) => x.name === "pixel_art_critique")!;
    const msgs = p.render({ file: "hero.aseprite", focus: "shading" });
    expect(msgs).toHaveLength(1);
    expect(msgs[0].role).toBe("user");
    expect(msgs[0].content.text).toContain("hero.aseprite");
    expect(msgs[0].content.text).toContain("view_sprite");
    expect(msgs[0].content.text).toContain("shading");
    expect(msgs[0].content.text).toContain("pixel_map");
  });

  it("every prompt references at least one registered tool name", () => {
    const toolNames = new Set(allTools().map((t) => t.name));
    for (const p of PROMPTS) {
      const text = p.render({}).map((m) => m.content.text).join(" ");
      expect(text.length).toBeGreaterThan(50);
      const snakeTokens = new Set(text.match(/\b[a-z][a-z_]{3,}\b/g) ?? []);
      const referenced = [...snakeTokens].filter((t) => toolNames.has(t));
      expect(referenced.length, `${p.name} references no real tool`).toBeGreaterThan(0);
    }
  });

  it("animation_pass interpolates frames/tag/motion", () => {
    const p = PROMPTS.find((x) => x.name === "animation_pass")!;
    const text = p.render({ file: "w.aseprite", frames: "6", tag: "walk", motion: "leg swing" })[0].content.text;
    expect(text).toContain("6-frame");
    expect(text).toContain("walk");
    expect(text).toContain("leg swing");
    expect(text).toContain("set_frame_duration");
  });

  it("game_export branches on engine", () => {
    const g = PROMPTS.find((x) => x.name === "game_export")!;
    expect(g.render({ file: "a", engine: "godot" })[0].content.text).toContain("export_godot");
    expect(g.render({ file: "a", engine: "ldtk" })[0].content.text).toContain("export_ldtk");
  });
});

describe("resources", () => {
  it("lists the rules resource and the palette template", () => {
    const l = listResources();
    expect(l.resources.map((r) => r.uri)).toContain(RULES_URI);
    expect(l.resourceTemplates[0].uriTemplate).toContain("palettes/{preset}");
  });

  it("reads the rules resource with the instructions content", () => {
    const r = readResource(RULES_URI);
    expect(r.mimeType).toBe("text/markdown");
    expect(r.text).toContain("pixel_map");
  });

  it("reads palette presets as hex lines", () => {
    const r = readResource("aseprite-mcp://palettes/pico8");
    const lines = r.text.trim().split("\n");
    expect(lines).toEqual(PALETTE_PRESETS.pico8);
    expect(readResource("aseprite-mcp://palettes/PICO8").text).toBe(r.text);
  });

  it("rejects unknown resources", () => {
    expect(() => readResource("aseprite-mcp://palettes/nope")).toThrow(/Unknown palette preset/);
    expect(() => readResource("file:///etc/passwd")).toThrow(/Unknown resource/);
  });
});
