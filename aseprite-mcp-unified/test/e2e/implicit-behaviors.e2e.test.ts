import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BatchBackend } from "../../src/backend/batch.js";
import { allTools } from "../../src/server.js";
import type { ToolDef } from "../../src/tools/registry.js";
import { REPO_CLI, SYSTEM_ASEPRITE, findAseprite } from "../helpers/aseprite-paths.js";

// Round-2 implicit-behavior fixes, exercised against the real Aseprite binary:
//  - draw_pixels / draw_line report drawn + outOfBounds (clipped pixels counted)
//  - draw_line(thickness>1) / draw_rectangle / draw_circle report clipped
//  - add_layer / set_layer_properties reject duplicate names (names are the key)
//  - set_tag omitting direction keeps an existing tag's direction
//  - set_palette shrinking an INDEXED palette reports outOfRangePixels
//  - extract_palette varbox honours + reports layer/frame
//  - draw_on_tile / get_tile_at report out-of-bounds instead of silently clipping
//  - copy_layers_between_sprites reports skipped cels and dropped frames
//  - export_tag sheet mode honours --scale and replaces stale output
//  - rotate_pixels bake modes refuse existing outputs unless overwrite=true
const ASEPRITE = findAseprite(process.env.ASEPRITE_PATH, REPO_CLI, SYSTEM_ASEPRITE);
const maybe = ASEPRITE ? describe : describe.skip;

const tools = new Map<string, ToolDef>(allTools().map((t) => [t.name, t]));

maybe("implicit behavior audit round 2 (real Aseprite)", () => {
  let dir: string;
  let backend: BatchBackend;
  let seq = 0;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "mcp-implicit-e2e-"));
    backend = new BatchBackend(ASEPRITE!, { worker: true, timeoutMs: 30000, profileDir: join(dir, "profile") });
  });

  afterAll(async () => {
    await backend?.close();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  });

  async function call(name: string, args: Record<string, unknown>): Promise<{ data: any; isError: boolean; text: string }> {
    const tool = tools.get(name);
    if (!tool) throw new Error(`tool ${name} does not exist`);
    const r = await tool.handler(args, { backend } as never);
    const text = r.content.find((c) => c.type === "text")?.text ?? "";
    let data: any;
    try { data = JSON.parse(text); } catch { data = { text }; }
    return { data, isError: Boolean(r.isError), text };
  }

  const freshFile = (tag: string) => join(dir, `${tag}-${++seq}.aseprite`);

  async function newSprite(tag: string, width = 8, height = 8, colorMode?: string) {
    const file = freshFile(tag);
    const r = await call("create_sprite", { file, width, height, ...(colorMode ? { colorMode } : {}) });
    expect(r.isError, r.text).toBe(false);
    return file;
  }

  it("draw_pixels counts off-canvas pixels as outOfBounds", async () => {
    const file = await newSprite("dp");
    const r = await call("draw_pixels", {
      file,
      pixels: [[0, 0, "#ff0000"], [10, 10, "#00ff00"], [-1, 2, "#0000ff"]],
    });
    expect(r.isError, r.text).toBe(false);
    expect(r.data.drawn).toBe(1);
    expect(r.data.outOfBounds).toBe(2);
  });

  it("draw_line thickness=1 reports drawn + outOfBounds; thicker reports clipped", async () => {
    const file = await newSprite("line");
    const inside = await call("draw_line", { file, x1: 0, y1: 0, x2: 4, y2: 0 });
    expect(inside.isError, inside.text).toBe(false);
    expect(inside.data.drawn).toBe(5);
    expect(inside.data.outOfBounds).toBeUndefined();

    const outside = await call("draw_line", { file, x1: -3, y1: 0, x2: 0, y2: 0 });
    expect(outside.isError, outside.text).toBe(false);
    expect(outside.data.drawn).toBe(1);
    expect(outside.data.outOfBounds).toBe(3);

    const big = await newSprite("line16", 16, 16);
    const okThick = await call("draw_line", { file: big, x1: 4, y1: 4, x2: 10, y2: 4, thickness: 3 });
    expect(okThick.isError, okThick.text).toBe(false);
    expect(okThick.data.clipped).toBe(false);
    const clipThick = await call("draw_line", { file: big, x1: 14, y1: 4, x2: 15, y2: 4, thickness: 3 });
    expect(clipThick.isError, clipThick.text).toBe(false);
    expect(clipThick.data.clipped).toBe(true);
  });

  it("draw_rectangle and draw_circle report clipped when the box leaves the canvas", async () => {
    const file = await newSprite("shapes", 16, 16);
    const r1 = await call("draw_rectangle", { file, x: 2, y: 2, width: 4, height: 4, fill: true });
    expect(r1.isError, r1.text).toBe(false);
    expect(r1.data.clipped).toBe(false);
    const r2 = await call("draw_rectangle", { file, x: -1, y: 0, width: 3, height: 3, fill: true });
    expect(r2.isError, r2.text).toBe(false);
    expect(r2.data.clipped).toBe(true);

    const c1 = await call("draw_circle", { file, cx: 4, cy: 4, radius: 2, fill: true });
    expect(c1.isError, c1.text).toBe(false);
    expect(c1.data.clipped).toBe(false);
    const c2 = await call("draw_circle", { file, cx: 1, cy: 4, radius: 2, fill: true });
    expect(c2.isError, c2.text).toBe(false);
    expect(c2.data.clipped).toBe(true);
  });

  it("add_layer and set_layer_properties reject duplicate layer names", async () => {
    const file = await newSprite("layers");
    const a = await call("add_layer", { file, name: "L1" });
    expect(a.isError, a.text).toBe(false);
    const dup = await call("add_layer", { file, name: "L1" });
    expect(dup.isError).toBe(true);
    expect(dup.text).toContain("Layer already exists");

    const b = await call("add_layer", { file, name: "L2" });
    expect(b.isError, b.text).toBe(false);
    const clash = await call("set_layer_properties", { file, name: "L1", newName: "L2" });
    expect(clash.isError).toBe(true);
    expect(clash.text).toContain("Another layer already exists");
    const okRename = await call("set_layer_properties", { file, name: "L1", newName: "L3" });
    expect(okRename.isError, okRename.text).toBe(false);
    expect(okRename.data.newName).toBe("L3");
  });

  it("set_tag omitted direction keeps the existing direction; new tags default to forward", async () => {
    const file = await newSprite("tags");
    const frames = await call("add_frames", { file, count: 2, empty: true });
    expect(frames.isError, frames.text).toBe(false);

    const created = await call("set_tag", { file, name: "walk", from_frame: 1, to_frame: 2, direction: "reverse" });
    expect(created.isError, created.text).toBe(false);
    expect(created.data.direction).toBe("reverse");

    const updated = await call("set_tag", { file, name: "walk", from_frame: 1, to_frame: 3 });
    expect(updated.isError, updated.text).toBe(false);
    expect(updated.data.direction).toBe("reverse");
    expect(updated.data.to).toBe(3);

    const fresh = await call("set_tag", { file, name: "run", from_frame: 1, to_frame: 2 });
    expect(fresh.isError, fresh.text).toBe(false);
    expect(fresh.data.direction).toBe("forward");
  });

  it("set_palette shrinking an INDEXED palette reports outOfRangePixels + warning", async () => {
    const file = await newSprite("indexed", 8, 8, "indexed");
    const p = await call("set_palette", { file, colors: ["#ff0000", "#00ff00", "#0000ff", "#ffff00"] });
    expect(p.isError, p.text).toBe(false);
    const drawn = await call("draw_pixels", { file, pixels: [[0, 0, "#ff0000"], [1, 1, "#0000ff"]] });
    expect(drawn.isError, drawn.text).toBe(false);
    expect(drawn.data.drawn).toBe(2);

    const shrunk = await call("set_palette", { file, colors: ["#ff0000", "#00ff00"] });
    expect(shrunk.isError, shrunk.text).toBe(false);
    expect(shrunk.data.size).toBe(2);
    expect(shrunk.data.outOfRangePixels).toBeGreaterThanOrEqual(1);
    expect(shrunk.data.warning).toContain("still reference palette indices");
  });

  it("extract_palette (varbox) honours and reports layer/frame, and errors on bad values", async () => {
    const file = await newSprite("extract", 8, 8);
    await call("draw_pixels", { file, pixels: [[0, 0, "#ff0000"], [1, 0, "#00ff00"], [2, 0, "#0000ff"], [3, 0, "#ffffff"]] });

    const badLayer = await call("extract_palette", { file, method: "varbox", max_colors: 4, layer: "Nope" });
    expect(badLayer.isError).toBe(true);
    expect(badLayer.text).toContain("Layer not found");
    const badFrame = await call("extract_palette", { file, method: "varbox", max_colors: 4, frame: 99 });
    expect(badFrame.isError).toBe(true);
    expect(badFrame.text).toContain("Frame out of range");

    const ok = await call("extract_palette", { file, method: "varbox", max_colors: 4, layer: "Layer 1", frame: 1 });
    expect(ok.isError, ok.text).toBe(false);
    expect(ok.data.layer).toBe("Layer 1");
    expect(ok.data.frame).toBe(1);
    expect(Array.isArray(ok.data.colors)).toBe(true);
    expect(ok.data.colors.length).toBeGreaterThanOrEqual(1);
  });

  it("draw_on_tile counts out_of_bounds; get_tile_at flags out-of-range cells", async () => {
    const file = await newSprite("tile", 16, 16);
    const mk = await call("create_tilemap_layer", { file, layer: "T", tile_width: 8, tile_height: 8 });
    expect(mk.isError, mk.text).toBe(false);

    const draw = await call("draw_on_tile", {
      file,
      layer: "T",
      tile_index: 1,
      pixels: [
        { x: 0, y: 0, color: "#ff0000" },
        { x: 8, y: 0, color: "#00ff00" },
        { x: -1, y: 3, color: "#0000ff" },
      ],
    });
    expect(draw.isError, draw.text).toBe(false);
    expect(draw.data.drawn).toBe(1);
    expect(draw.data.out_of_bounds).toBe(2);
    expect(draw.data.tile_index).toBe(1);

    const oob = await call("get_tile_at", { file, layer: "T", col: 5, row: 0 });
    expect(oob.isError, oob.text).toBe(false);
    expect(oob.data.outOfBounds).toBe(true);
    expect(oob.data.tile_index).toBe(0);
    const inside = await call("get_tile_at", { file, layer: "T", col: 0, row: 0 });
    expect(inside.isError, inside.text).toBe(false);
    expect(inside.data.outOfBounds).toBeUndefined();
  });

  it("copy_layers_between_sprites reports skipped cels and dropped frames", async () => {
    const src = await newSprite("copy-src");
    await call("draw_pixels", { file: src, frame: 1, pixels: [[0, 0, "#ff0000"]] });
    await call("add_frames", { file: src, count: 2, empty: true });
    await call("draw_pixels", { file: src, frame: 2, pixels: [[1, 1, "#00ff00"]] });
    await call("draw_pixels", { file: src, frame: 3, pixels: [[2, 2, "#0000ff"]] });

    const dst = await newSprite("copy-dst");
    await call("draw_pixels", { file: dst, frame: 1, pixels: [[0, 0, "#ffff00"]] });

    const r = await call("copy_layers_between_sprites", {
      source: src,
      target: dst,
      layer_names: ["Layer 1"],
      replace: false,
      create_missing_frames: false,
    });
    expect(r.isError, r.text).toBe(false);
    expect(r.data.copied).toEqual(["Layer 1"]);
    expect(r.data.skipped).toBe(1);
    expect(r.data.dropped_frames).toBe(2);
    expect(r.data.target_frames).toBe(1);
  });

  it("export_tag sheet mode honours scale and never reuses a stale output", async () => {
    const file = await newSprite("tag-sheet");
    await call("add_frames", { file, count: 1, empty: true });
    const tag = await call("set_tag", { file, name: "walk", from_frame: 1, to_frame: 2 });
    expect(tag.isError, tag.text).toBe(false);

    const sheet = join(dir, "sheet-2x.png");
    // Stale bogus output: must be removed before the CLI runs, otherwise a CLI
    // no-op would leave this file in place and the header would be garbage.
    writeFileSync(sheet, "not a png");
    const r = await call("export_tag", { file, tag: "walk", output: sheet, mode: "sheet", scale: 2 });
    expect(r.isError, r.text).toBe(false);
    const png = readFileSync(sheet);
    expect(png.readUInt32BE(16)).toBe(32); // 8px * 2 frames * scale 2
    expect(png.readUInt32BE(20)).toBe(16); // 8px * scale 2
    expect(existsSync(sheet)).toBe(true);
  });

  it("rotate_pixels refuses to overwrite an existing bake output unless overwrite=true, and reports layer", async () => {
    const file = await newSprite("rot");
    await call("draw_pixels", { file, pixels: [[1, 1, "#ff0000"], [2, 2, "#00ff00"]] });
    const out = join(dir, "rot-out.png");

    const first = await call("rotate_pixels", { file, directions: 4, output: out });
    expect(first.isError, first.text).toBe(false);
    expect(first.data.baked).toBe(true);
    expect(first.data.layer).toBe("Layer 1");
    expect(existsSync(out)).toBe(true);

    const second = await call("rotate_pixels", { file, directions: 4, output: out });
    expect(second.isError).toBe(true);
    expect(second.text).toContain("Output already exists");

    const forced = await call("rotate_pixels", { file, directions: 4, output: out, overwrite: true });
    expect(forced.isError, forced.text).toBe(false);
    expect(forced.data.baked).toBe(true);

    const missingLayer = await call("rotate_pixels", { file, directions: 4, layer: "Nope", output: join(dir, "rot-nope.png") });
    expect(missingLayer.isError).toBe(true);
    expect(missingLayer.text).toContain("Layer not found");

    // Default output path still works (rot-N_dirs3.png next to the source).
    const dirs3 = await call("rotate_pixels", { file, directions: 3 });
    expect(dirs3.isError, dirs3.text).toBe(false);
    expect(dirs3.data.output).toContain("_dirs3.png");
  });

  it("interpolate_frames rejects frame_a >= frame_b", async () => {
    const file = await newSprite("interp");
    await call("add_frames", { file, count: 2, empty: true });
    const same = await call("interpolate_frames", { file, frame_a: 2, frame_b: 2, count: 1 });
    expect(same.isError).toBe(true);
    expect(same.text).toContain("frame_b must be greater than frame_a");
    const reversed = await call("interpolate_frames", { file, frame_a: 3, frame_b: 1, count: 1 });
    expect(reversed.isError).toBe(true);
  });
});
