import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BatchBackend } from "../../src/backend/batch.js";
import { allTools } from "../../src/server.js";
import type { ToolDef, ToolResult } from "../../src/tools/registry.js";
import { runLuaTool } from "../../src/tools/script.js";
import { REPO_CLI, SYSTEM_ASEPRITE, findAseprite } from "../helpers/aseprite-paths.js";

// Real-Aseprite integration tests. Skipped when no binary is available.
const ASEPRITE = findAseprite(process.env.ASEPRITE_PATH, REPO_CLI, SYSTEM_ASEPRITE);
const maybe = ASEPRITE ? describe : describe.skip;

// Golden sha256 of the export_bta artifact for the deterministic fixture
// built below. Update ONLY when the BTA format intentionally changes, and
// record the reason in the commit message.
const BTA_GOLDEN_SHA256 = "d7eed14a542fda2d42e66d4f848886e962823a70f50d907b5c349840579e6346";

const tools = new Map<string, ToolDef>(allTools().map((t) => [t.name, t]));

function parseText(r: ToolResult): any {
  const t = r.content.find((c) => c.type === "text");
  if (!t || t.type !== "text") return {};
  try { return JSON.parse(t.text); } catch { return { text: t.text }; }
}

maybe("batch e2e (real Aseprite)", () => {
  let dir: string;
  const backends: Record<string, BatchBackend> = {};

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "aseprite-mcp-e2e-"));
    backends.worker = new BatchBackend(ASEPRITE!, { worker: true, timeoutMs: 30000 });
    backends.process = new BatchBackend(ASEPRITE!, { worker: false, timeoutMs: 30000 });
  });

  afterAll(async () => {
    await backends.worker?.close();
    await backends.process?.close();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  });

  async function call(mode: string, name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const tool = tools.get(name)!;
    expect(tool, `tool ${name} exists`).toBeTruthy();
    return tool.handler(args, { backend: backends[mode] });
  }

  for (const mode of ["worker", "process"]) {
    describe(`mode=${mode}`, () => {
      const file = () => join(dir, `${mode}.aseprite`);

      it("creates a sprite", async () => {
        const r = await call(mode, "create_sprite", { file: file(), width: 16, height: 16 });
        expect(r.isError, JSON.stringify(r)).toBeFalsy();
        expect(parseText(r).width).toBe(16);
        expect(existsSync(file())).toBe(true);
      });

      it("draws via pixel_map and reads back", async () => {
        const r = await call(mode, "pixel_map", {
          file: file(),
          palette: { k: "#1a1c2c", r: "#b13e53" },
          rows: ["kk", "rr"],
          x: 2, y: 3,
        });
        expect(r.isError, JSON.stringify(r)).toBeFalsy();
        expect(parseText(r).drawn).toBe(4);

        const back = await call(mode, "read_pixels", { file: file(), x: 2, y: 3, width: 2, height: 2 });
        const data = parseText(back);
        const key = data.rows[0][0];
        expect(data.palette[key]).toBe("#1a1c2cff");
        expect(data.rows[1][0]).not.toBe(".");
      });

      it("edits a single-frame .png in place: '.' keeps pixels and only #00000000 erases", async () => {
        const src = join(dir, `${mode}-png-src.aseprite`);
        const png = join(dir, `${mode}-png-edit.png`);
        const created = await call(mode, "create_sprite", { file: src, width: 4, height: 4, background: "#112233" });
        expect(created.isError, JSON.stringify(created)).toBeFalsy();
        const exported = await call(mode, "export_image", { file: src, output: png });
        expect(exported.isError, JSON.stringify(exported)).toBeFalsy();
        const edit = await call(mode, "pixel_map", { file: png, palette: { r: "#ff0000", t: "#00000000" }, rows: ["r.t."] });
        expect(edit.isError, JSON.stringify(edit)).toBeFalsy();
        const edited = parseText(edit);
        expect(edited.drawn).toBe(2);
        expect(edited.erased).toBe(1);
        const read = parseText(await call(mode, "read_pixels", { file: png, x: 0, y: 0, width: 4, height: 1 }));
        expect(read.rows[0]).toHaveLength(4);
        const hexAt = (i: number) => (read.rows[0][i] === "." ? "#00000000" : read.palette[read.rows[0][i]]);
        expect(hexAt(0)).toBe("#ff0000ff");
        expect(hexAt(1)).toBe("#112233ff");
        expect(hexAt(2)).toBe("#00000000");
        expect(hexAt(3)).toBe("#112233ff");
      });

      it("adds a layer and draws a line on it", async () => {
        const add = await call(mode, "add_layer", { file: file(), name: "lines" });
        expect(add.isError, JSON.stringify(add)).toBeFalsy();
        const line = await call(mode, "draw_line", { file: file(), x1: 0, y1: 0, x2: 5, y2: 0, color: "#00ff00", layer: "lines" });
        expect(line.isError, JSON.stringify(line)).toBeFalsy();
        const info = await call(mode, "get_sprite_info", { file: file() });
        const names = parseText(info).layers.map((l: any) => l.name);
        expect(names).toContain("lines");
      });

      it("generates an OKLCH ramp and applies it as palette", async () => {
        const r = await call(mode, "color_ramp", { base: "#b13e53", steps: 5, file: file() });
        expect(r.isError, JSON.stringify(r)).toBeFalsy();
        const ramp = parseText(r).ramp;
        expect(ramp).toHaveLength(5);
        expect(ramp[2]).toBe("#b13e53");
      });

      it("lists presets and applies one", async () => {
        const list = parseText(await call(mode, "list_palette_presets", {}));
        expect(Object.keys(list)).toContain("sweetie16");
        const r = await call(mode, "apply_palette_preset", { file: file(), preset: "sweetie16" });
        expect(r.isError, JSON.stringify(r)).toBeFalsy();
        const pal = parseText(await call(mode, "get_palette", { file: file() }));
        expect(pal.size).toBe(16);
        expect(pal.palette[0]).toBe("#1a1c2cff");
        const bad = await call(mode, "apply_palette_preset", { file: file(), preset: "nope" });
        expect(bad.isError).toBe(true);
      });

      it("quantizes off-palette pixels to the palette", async () => {
        await call(mode, "pixel_map", { file: file(), palette: { k: "#123456" }, rows: ["k"], x: 14, y: 0 });
        const q = await call(mode, "quantize_palette", { file: file(), start_frame: 1 });
        expect(q.isError, JSON.stringify(q)).toBeFalsy();
        expect(parseText(q).changed).toBeGreaterThanOrEqual(1);
        const read = parseText(await call(mode, "read_pixels", { file: file(), x: 14, y: 0, width: 1, height: 1 }));
        expect(Object.values(read.palette)).not.toContain("#123456ff");
      });

      it("remaps colors on a layer", async () => {
        await call(mode, "pixel_map", { file: file(), layer: "lines", palette: { k: "#ff0000" }, rows: ["k"], x: 10, y: 0 });
        const r = await call(mode, "remap_colors", {
          file: file(), layer: "lines",
          mappings: [{ from: "#ff0000", to: "#0000ff" }],
          start_frame: 1,
        });
        expect(r.isError, JSON.stringify(r)).toBeFalsy();
        expect(parseText(r).changed).toBe(1);
        const read = parseText(await call(mode, "read_pixels", { file: file(), layer: "lines", x: 10, y: 0, width: 1, height: 1 }));
        expect(Object.values(read.palette)).toContain("#0000ffff");
      });

      it("lints, bounds, compares and histograms", async () => {
        // fresh 8x8 file: a 2x2 blob + a lone pixel
        const f = join(dir, `${mode}-quality.aseprite`);
        await call(mode, "create_sprite", { file: f, width: 8, height: 8 });
        await call(mode, "pixel_map", {
          file: f, palette: { k: "#ff0000", z: "#00ff00" },
          rows: ["kk", "kk"], x: 1, y: 1,
        });
        await call(mode, "pixel_map", { file: f, palette: { z: "#00ff00" }, rows: ["z"], x: 6, y: 6 });

        const lint = parseText(await call(mode, "lint_sprite", { file: f, frame: 1 }));
        expect(lint.pieces).toBe(2);
        expect(lint.mainPiecePixels).toBe(4);
        expect(lint.lonePixelCount).toBe(1);
        expect(lint.lonePixels[0]).toEqual({ x: 6, y: 6 });

        const bounds = parseText(await call(mode, "get_bounds", { file: f, frames: [1] }));
        expect(bounds.frames[0]).toMatchObject({ frame: 1, x: 1, y: 1, width: 6, height: 6 });

        const cmp = parseText(await call(mode, "compare_frames", { file: f, frame_a: 1, frame_b: 1 }));
        expect(cmp.changed_pixels).toBe(0);

        await call(mode, "add_frame", { file: f });
        await call(mode, "pixel_map", { file: f, palette: { k: "#0000ff" }, rows: ["k"], x: 0, y: 0, frame: 2 });
        const cmp2 = parseText(await call(mode, "compare_frames", { file: f, frame_a: 1, frame_b: 2 }));
        expect(cmp2.changed_pixels).toBe(1);
        expect(cmp2.changed_bounds).toMatchObject({ x: 0, y: 0, width: 1, height: 1 });

        const stats = parseText(await call(mode, "get_color_stats", { file: f, frame: 1 }));
        expect(stats.opaque_pixels).toBe(5);
        expect(stats.top_colors[0]).toMatchObject({ color: "#ff0000", count: 4 });
      });

      it("tweens and oscillates cels, manages tags", async () => {
        const f = join(dir, `${mode}-anim.aseprite`);
        await call(mode, "create_sprite", { file: f, width: 32, height: 32 });
        await call(mode, "add_layer", { file: f, name: "obj" });
        await call(mode, "pixel_map", { file: f, layer: "obj", palette: { k: "#ff0000" }, rows: ["kk", "kk"], x: 10, y: 10 });
        for (let i = 0; i < 3; i++) await call(mode, "add_frame", { file: f });

        const tw = await call(mode, "tween_cel_position", {
          file: f, layer: "obj", start_frame: 1, end_frame: 4,
          start_x: 0, start_y: 0, end_x: 12, end_y: 12, easing: "linear",
        });
        expect(tw.isError, JSON.stringify(tw)).toBeFalsy();
        const b4 = parseText(await call(mode, "get_bounds", { file: f, layer: "obj", frames: [4] })).frames[0];
        expect(b4).toMatchObject({ x: 12, y: 12, width: 2, height: 2 });

        const osc = await call(mode, "oscillate_cel_position", {
          file: f, layer: "obj", start_frame: 1, end_frame: 4,
          amplitude_x: 4, amplitude_y: 0, cycles: 2,
        });
        expect(osc.isError, JSON.stringify(osc)).toBeFalsy();

        const op = await call(mode, "tween_cel_opacity", {
          file: f, layer: "obj", start_frame: 1, end_frame: 4,
          start_opacity: 255, end_opacity: 64,
        });
        expect(op.isError, JSON.stringify(op)).toBeFalsy();

        const sc = await call(mode, "tween_cel_scale", {
          file: f, layer: "obj", start_frame: 1, end_frame: 4,
          start_scale: 1, end_scale: 2, source_frame: 4,
        });
        expect(sc.isError, JSON.stringify(sc)).toBeFalsy();
        const b4s = parseText(await call(mode, "get_bounds", { file: f, layer: "obj", frames: [4] })).frames[0];
        expect(b4s.width).toBe(4);

        const tag = await call(mode, "set_tag", { file: f, name: "walk", from_frame: 1, to_frame: 4, direction: "pingpong" });
        expect(tag.isError, JSON.stringify(tag)).toBeFalsy();
        const info = parseText(await call(mode, "get_sprite_info", { file: f }));
        expect(info.tags[0]).toMatchObject({ name: "walk", from: 1, to: 4 });
        const del = await call(mode, "delete_tag", { file: f, name: "walk" });
        expect(del.isError, JSON.stringify(del)).toBeFalsy();

        const cp = await call(mode, "copy_frame", { file: f, source_frame: 1, target_frame: 4 });
        expect(cp.isError, JSON.stringify(cp)).toBeFalsy();
      });

      it("applies native fx filters and extracts a palette", async () => {
        const f = join(dir, `${mode}-fx.aseprite`);
        await call(mode, "create_sprite", { file: f, width: 8, height: 8 });
        await call(mode, "pixel_map", { file: f, palette: { k: "#ff0000" }, rows: ["kk", "kk"], x: 2, y: 2 });

        const inv = await call(mode, "invert_colors", { file: f });
        expect(inv.isError, JSON.stringify(inv)).toBeFalsy();
        const read = parseText(await call(mode, "read_pixels", { file: f, x: 2, y: 2, width: 1, height: 1 }));
        expect(Object.values(read.palette)).toContain("#00ffffff"); // red inverted to cyan

        const hsl = await call(mode, "adjust_hsl", { file: f, hue: 0, saturation: 0, lightness: 50, region: { x: 2, y: 2, width: 1, height: 1 } });
        expect(hsl.isError, JSON.stringify(hsl)).toBeFalsy();

        const bc = await call(mode, "adjust_brightness_contrast", { file: f, brightness: 20, contrast: 10 });
        expect(bc.isError, JSON.stringify(bc)).toBeFalsy();

        const mats = parseText(await call(mode, "list_convolution_matrices", {}));
        expect(mats).toContain("blur-3x3");
        const conv = await call(mode, "apply_convolution", { file: f, matrix: "blur-3x3" });
        expect(conv.isError, JSON.stringify(conv)).toBeFalsy();
        const bad = await call(mode, "apply_convolution", { file: f, matrix: "nope" });
        expect(bad.isError).toBe(true);

        const out = await call(mode, "outline", { file: f, color: "#000000", place: "outside", matrix: "circle" });
        expect(out.isError, JSON.stringify(out)).toBeFalsy();

        const pal = parseText(await call(mode, "extract_palette", { file: f, max_colors: 8 }));
        expect(pal.count).toBeGreaterThan(0);
        expect(pal.count).toBeLessThanOrEqual(8);
      });

      it("extract_palette varbox preserves tiny vivid accents where median-cut loses them", async () => {
        const f = join(dir, `${mode}-extract-varbox.aseprite`);
        expect((await call(mode, "create_sprite", { file: f, width: 64, height: 64, colorMode: "rgb" })).isError).toBeFalsy();
        const script = [
          "local cel = spr.cels[1]",
          "local img = cel.image:clone()",
          "for y = 0, 63 do for x = 0, 63 do",
          "  local r = 20 + ((x * 13 + y * 29) % 18)",
          "  local g = 18 + ((x * 31 + y * 11) % 18)",
          "  local b = 26 + ((x * 17 + y * 37) % 18)",
          "  img:putPixel(x, y, app.pixelColor.rgba(r, g, b, 255))",
          "end end",
          "local n, i = 0, 0",
          "while n < 41 and i < 4096 do",
          "  img:putPixel(i % 64, math.floor(i / 64), app.pixelColor.rgba(255, 30, 30, 255))",
          "  n = n + 1",
          "  i = i + 97",
          "end",
          "cel.image = img",
          "ok_result({ ok = true })",
        ].join("\n");
        const seeded = await runLuaTool.handler({ file: f, save: true, script }, { backend: backends[mode] });
        expect(seeded.isError, JSON.stringify(seeded)).toBeFalsy();
        const v = parseText(await call(mode, "extract_palette", { file: f, max_colors: 4, method: "varbox", kmeans: 0 }));
        expect(v.count, JSON.stringify(v)).toBeLessThanOrEqual(4);
        expect(v.colors).toContain("#ff1e1e");
        expect((v.counts as number[]).reduce((a, b) => a + b, 0)).toBe(4096);

        const m = parseText(await call(mode, "extract_palette", { file: f, max_colors: 4, method: "median", kmeans: 0 }));
        expect(m.colors).not.toContain("#ff1e1e");

        // Default native method is unchanged and still works on the same RGB sprite.
        const nat = parseText(await call(mode, "extract_palette", { file: f, max_colors: 4 }));
        expect(nat.count).toBeGreaterThan(0);
        expect(nat.count).toBeLessThanOrEqual(4);
      });

      it("cleans isolated clusters with despeckle_pixels while keeping diagonal strokes on RGB and INDEXED sprites", async () => {
        const f = join(dir, `${mode}-despeckle.aseprite`);
        await call(mode, "create_sprite", { file: f, width: 9, height: 9 });
        const rows = [
          "rrrrrrrrr",
          "brrrrrrrr",
          "rrrrrrrrr",
          "rrrrrrrrr",
          "rrrrrrrrr",
          "rrgrrrrrr",
          "rrrgrrrrr",
          "rrrrgrrrr",
          "rrrrrrrrr",
        ];
        for (const r of rows) expect(r).toHaveLength(9);
        await call(mode, "pixel_map", {
          file: f, palette: { r: "#ff0000", b: "#0000ff", g: "#00ff00" }, rows, x: 0, y: 0,
        });

        // min_area=3, keep_sharp_corners=true: removes 1 isolated blue dot, protects 3px diagonal line.
        const r1 = parseText(await call(mode, "despeckle_pixels", { file: f, min_area: 3 }));
        expect(r1.changed, JSON.stringify(r1)).toBe(1);
        const at11 = parseText(await call(mode, "read_pixels", { file: f, x: 1, y: 1, width: 1, height: 1 }));
        expect(Object.values(at11.palette)).toContain("#ff0000ff");

        // INDEXED round-trip: convert sprite to indexed, re-plant an isolated blue dot, clean it.
        await call(mode, "set_color_mode", { file: f, mode: "indexed" });
        const gdot = await call(mode, "despeckle_pixels", { file: f, min_area: 3, keep_sharp_corners: false });
        expect(gdot.isError, JSON.stringify(gdot)).toBeFalsy();
        expect(parseText(gdot).changed).toBe(3); // green diagonal cleaned once sharp-corner guard is off

        // Blue was already removed from the canvas before INDEXED conversion, so the
        // extracted palette holds only red and green (blue would snap to red on pixel_map).
        // Use green, which is still a palette entry, as the isolated INDEXED dot.
        await call(mode, "pixel_map", { file: f, palette: { g: "#00ff00" }, rows: ["g"], x: 5, y: 5 });
        const rIdx = await call(mode, "despeckle_pixels", { file: f, min_area: 2 });
        expect(rIdx.isError, JSON.stringify(rIdx)).toBeFalsy();
        expect(parseText(rIdx).changed).toBe(1);
        const at55 = parseText(await call(mode, "read_pixels", { file: f, x: 5, y: 5, width: 1, height: 1 }));
        expect(Object.values(at55.palette)).toContain("#ff0000ff");
        expect(Object.values(at55.palette)).not.toContain("#00ff00ff");
      });

      it("pixelize_image converts photo-like sprite deterministically into palette subset and NEAREST preview", async () => {
        const src = join(dir, `${mode}-pixelize-photo-src.aseprite`);
        expect((await call(mode, "create_sprite", { file: src, width: 128, height: 64, colorMode: "rgb" })).isError).toBeFalsy();
        const seedScript = [
          "local cel = spr.layers[1]:cel(spr.frames[1])",
          "local img = Image(128, 64, ColorMode.RGB)",
          "for y = 0, 63 do for x = 0, 127 do",
          "  local blob = ((math.floor(x / 16) + math.floor(y / 12)) % 5)",
          "  local n = ((x * 37 + y * 73 + (x * y) % 19) % 41) - 20",
          "  local r = math.max(0, math.min(255, 40 + blob * 38 + n))",
          "  local g = math.max(0, math.min(255, 55 + ((math.floor(x / 20)) % 4) * 35 + n))",
          "  local b = math.max(0, math.min(255, 75 + ((math.floor(y / 16)) % 4) * 30 - n))",
          "  if x % 17 == 0 or y % 23 == 0 then r = 18; g = 18; b = 24 end",
          "  img:putPixel(x, y, app.pixelColor.rgba(r, g, b, 255))",
          "end end",
          "cel.image = img",
          "spr:saveAs(spr.filename)",
          "ok_result({ ok = true })",
        ].join("\n");
        const seeded = await runLuaTool.handler({ file: src, save: true, script: seedScript }, { backend: backends[mode] });
        expect(seeded.isError, JSON.stringify(seeded)).toBeFalsy();
        const srcBytesBefore = readFileSync(src);

        const tool = tools.get("pixelize_image")!;
        const callPix = (extra: Record<string, unknown>) =>
          tool.handler({ file: src, ...extra }, { backend: backends[mode] });

        const out1 = join(dir, `${mode}-pixelize-out1.png`);
        const out2 = join(dir, `${mode}-pixelize-out2.png`);
        const prev1 = join(dir, `${mode}-pixelize-prev1.png`);
        const r1Raw = await callPix({ width: 32, height: 32, palette_preset: "dawnbringer16", output: out1, preview: prev1, preview_scale: 4 });
        expect(r1Raw.isError, JSON.stringify(r1Raw)).toBeFalsy();
        const r1 = parseText(r1Raw);
        expect(r1.width).toBe(32);
        expect(r1.height).toBe(32);
        expect(r1.paletteSize).toBe(16);
        expect(r1.paletteSubsetOk).toBe(true);
        expect(r1.usedCount).toBeLessThanOrEqual(16);
        expect(r1.palette).toEqual(expect.arrayContaining(r1.usedColors));
        expect(r1.finalSpeck4.speckPixels).toBeLessThanOrEqual(r1.speckBefore.speckPixels);
        expect(existsSync(out1) && existsSync(prev1)).toBe(true);

        // Input file on disk must be completely untouched.
        expect(readFileSync(src).equals(srcBytesBefore)).toBe(true);

        // Second identical run -> pixel-identical 1x PNG; preview is exact 4x NEAREST blocks of 1x.
        const r2 = parseText(await callPix({ width: 32, height: 32, palette_preset: "dawnbringer16", output: out2 }));
        expect(r2.isError).toBeFalsy();
        const checkScript = [
          `local s1 = assert(app.open("${out1.replace(/\\/g, "/")}"))`,
          `local s2 = assert(app.open("${out2.replace(/\\/g, "/")}"))`,
          `local sp = assert(app.open("${prev1.replace(/\\/g, "/")}"))`,
          "local function flat(s)",
          "  local im = Image(s.width, s.height, ColorMode.RGB)",
          "  im:drawSprite(s, 1)",
          "  return im",
          "end",
          "local i1, i2, ip = flat(s1), flat(s2), flat(sp)",
          "local same = (s1.width == s2.width and s1.height == s2.height)",
          "if same then",
          "  for y = 0, s1.height - 1 do for x = 0, s1.width - 1 do",
          "    if i1:getPixel(x, y) ~= i2:getPixel(x, y) then same = false break end",
          "  end end",
          "end",
          "local nearest = (sp.width == s1.width * 4 and sp.height == s1.height * 4)",
          "if nearest then",
          "  for y = 0, s1.height - 1 do for x = 0, s1.width - 1 do",
          "    local v = i1:getPixel(x, y)",
          "    for dy = 0, 3 do for dx = 0, 3 do",
          "      if ip:getPixel(x * 4 + dx, y * 4 + dy) ~= v then nearest = false break end",
          "    end end",
          "  end end",
          "end",
          "local dims = { w1 = s1.width, h1 = s1.height, pw = sp.width, ph = sp.height }",
          "s1:close(); s2:close(); sp:close()",
          "ok_result({ same = same, nearest = nearest, dims = dims })",
        ].join("\n");
        const chk = parseText(await runLuaTool.handler({ file: src, script: checkScript }, { backend: backends[mode] }));
        expect(chk.dims).toEqual({ w1: 32, h1: 32, pw: 128, ph: 128 });
        expect(chk.same).toBe(true);
        expect(chk.nearest).toBe(true);

        // Custom hex palette + stage toggles (only pixelate and quantize run).
        const four = ["#140c1c", "#854c30", "#d27d2c", "#deeed6"];
        const outCustom = join(dir, `${mode}-pixelize-custom.png`);
        const rCustom = parseText(await callPix({
          width: 40, height: 24, fit: "stretch", palette: four, output: outCustom, preview_scale: 2,
          adjust: false, kuwahara: false, saturation: false, edge: false,
          quantize: true, despeckle: false, selout: false,
        }));
        expect(rCustom.isError).toBeFalsy();
        expect(rCustom.stages).toEqual(["pixelate", "quantize"]);
        expect(rCustom.paletteSubsetOk).toBe(true);
        expect(rCustom.usedColors.every((c: string) => four.includes(c))).toBe(true);

        // Palette guard rails: refuse to overwrite input, reject unknown preset.
        const overIn = await callPix({ output: src });
        expect(overIn.isError).toBe(true);
        const badPreset = await callPix({ palette_preset: "does_not_exist" });
        expect(badPreset.isError).toBe(true);
      });

      it("manages slices", async () => {
        const f = join(dir, `${mode}-slices.aseprite`);
        await call(mode, "create_sprite", { file: f, width: 16, height: 16 });
        await call(mode, "pixel_map", { file: f, palette: { k: "#ff0000" }, rows: ["kk", "kk"], x: 4, y: 4 });
        await call(mode, "add_slice", {
          file: f, name: "hero",
          bounds: { x: 2, y: 2, width: 8, height: 8 },
          center: { x: 2, y: 2, width: 4, height: 4 },
          pivot: { x: 0, y: 0 },
          data: "main",
        });
        const list = parseText(await call(mode, "list_slices", { file: f }));
        expect(list.count).toBe(1);
        expect(list.slices[0]).toMatchObject({ name: "hero", data: "main" });
        expect(list.slices[0].bounds).toMatchObject({ x: 2, y: 2, width: 8, height: 8 });

        const px = parseText(await call(mode, "get_slice_pixels", { file: f, name: "hero" }));
        expect(px.width).toBe(8);
        expect(px.rows[3].join(",").split(",").filter((t: string) => t !== ".").length).toBe(2);

        const upd = await call(mode, "add_slice", { file: f, name: "hero", bounds: { x: 0, y: 0, width: 4, height: 4 } });
        expect(upd.isError, JSON.stringify(upd)).toBeFalsy();
        const list2 = parseText(await call(mode, "list_slices", { file: f }));
        expect(list2.count).toBe(1);
        expect(list2.slices[0].bounds).toMatchObject({ x: 0, y: 0, width: 4, height: 4 });

        const del = await call(mode, "delete_slice", { file: f, name: "hero" });
        expect(del.isError, JSON.stringify(del)).toBeFalsy();
        expect(parseText(await call(mode, "list_slices", { file: f })).count).toBe(0);
      });

      it("exports a layer and a tag", async () => {
        const f = join(dir, `${mode}-export2.aseprite`);
        await call(mode, "create_sprite", { file: f, width: 8, height: 8 });
        await call(mode, "add_layer", { file: f, name: "obj" });
        await call(mode, "pixel_map", { file: f, layer: "obj", palette: { k: "#ff0000" }, rows: ["kk"], x: 1, y: 1 });
        await call(mode, "add_frame", { file: f });
        await call(mode, "set_tag", { file: f, name: "idle", from_frame: 1, to_frame: 2 });

        const l1 = join(dir, `${mode}-layer.png`);
        const r1 = await call(mode, "export_layer", { file: f, layer: "obj", output: l1, scale: 2 });
        expect(r1.isError, JSON.stringify(r1)).toBeFalsy();
        expect(existsSync(l1)).toBe(true);

        const l2 = join(dir, `${mode}-all.png`);
        const r2 = await call(mode, "export_layer", { file: f, output: l2 });
        expect(r2.isError, JSON.stringify(r2)).toBeFalsy();
        expect(existsSync(l2)).toBe(true);

        const tagFrames = join(dir, `${mode}-idle.png`);
        const r3 = await call(mode, "export_tag", { file: f, tag: "idle", output: tagFrames, mode: "frames" });
        expect(r3.isError, JSON.stringify(r3)).toBeFalsy();
        expect(existsSync(join(dir, `${mode}-idle1.png`))).toBe(true);
        expect(existsSync(join(dir, `${mode}-idle2.png`))).toBe(true);

        const sheet = join(dir, `${mode}-idle-sheet.png`);
        const r4 = await call(mode, "export_tag", { file: f, tag: "idle", output: sheet, mode: "sheet" });
        expect(r4.isError, JSON.stringify(r4)).toBeFalsy();
        expect(existsSync(sheet)).toBe(true);
      });

      it("converts color mode to indexed and back without losing pixel colors", async () => {
        // get_sprite_info reports readable colorMode plus numeric colorModeId (RGB=0, INDEXED=2).
        await call(mode, "pixel_map", {
          file: file(), palette: { r: "#ff0000", b: "#0000ff" },
          rows: ["rrbb", "bbrr"], x: 0, y: 0,
        });
        const r = await call(mode, "set_color_mode", { file: file(), mode: "indexed" });
        expect(r.isError, JSON.stringify(r)).toBeFalsy();
        const idxInfo = parseText(await call(mode, "get_sprite_info", { file: file() }));
        expect(idxInfo.colorMode).toBe("indexed");
        expect(idxInfo.colorModeId).toBe(2);
        // Regression: plain ChangePixelFormat used to map pixels onto the default
        // palette instead of deriving a palette from pixels, wiping colors.
        const idxPx = parseText(await call(mode, "read_pixels", { file: file(), x: 0, y: 0, width: 4, height: 1 }));
        expect(Object.values(idxPx.palette)).toContain("#ff0000ff");
        expect(Object.values(idxPx.palette)).toContain("#0000ffff");
        const back = await call(mode, "set_color_mode", { file: file(), mode: "rgb" });
        expect(back.isError, JSON.stringify(back)).toBeFalsy();
        const rgbInfo = parseText(await call(mode, "get_sprite_info", { file: file() }));
        expect(rgbInfo.colorMode).toBe("rgb");
        expect(rgbInfo.colorModeId).toBe(0);
        const rgbPx = parseText(await call(mode, "read_pixels", { file: file(), x: 0, y: 0, width: 4, height: 1 }));
        expect(Object.values(rgbPx.palette)).toEqual(expect.arrayContaining(["#ff0000ff", "#0000ffff"]));

        // extract_palette=false maps onto an explicitly set palette instead.
        await call(mode, "set_palette", { file: file(), colors: ["#000000", "#00ff00", "#0000ff"] });
        await call(mode, "pixel_map", { file: file(), palette: { r: "#10ff10" }, rows: ["r"], x: 3, y: 0 });
        const fixedMap = await call(mode, "set_color_mode", { file: file(), mode: "indexed", extract_palette: false });
        expect(fixedMap.isError, JSON.stringify(fixedMap)).toBeFalsy();
        const fixedPx = parseText(await call(mode, "read_pixels", { file: file(), x: 3, y: 0, width: 1, height: 1 }));
        expect(Object.values(fixedPx.palette)).toContain("#00ff00ff");
      });

      it("adds frames and sets duration", async () => {
        await call(mode, "add_frame", { file: file() });
        const d = await call(mode, "set_frame_duration", { file: file(), duration: 100, all: true });
        expect(d.isError, JSON.stringify(d)).toBeFalsy();
        const frames = parseText(await call(mode, "list_frames", { file: file() })).frames;
        expect(frames.length).toBeGreaterThanOrEqual(2);
        expect(frames[0].duration).toBeCloseTo(0.1, 5);
        // U54: preferred durationMs alias (same name as add_frame), legacy duration stays compatible (also ms).
        const dm = await call(mode, "set_frame_duration", { file: file(), frame: 1, durationMs: 90 });
        expect(dm.isError, JSON.stringify(dm)).toBeFalsy();
        expect(parseText(dm).durationMs).toBe(90);
        const afterDm = parseText(await call(mode, "list_frames", { file: file() })).frames;
        expect(afterDm[0].durationMs).toBe(90);
        expect(afterDm[1].durationMs).toBe(100);
        const both = await call(mode, "set_frame_duration", { file: file(), durationMs: 90, duration: 90 });
        expect(both.isError).toBe(true);
        const neither = await call(mode, "set_frame_duration", { file: file() });
        expect(neither.isError).toBe(true);
      });

      it("exports a PNG", async () => {
        const out = join(dir, `${mode}.png`);
        const r = await call(mode, "export_image", { file: file(), output: out, scale: 4 });
        expect(r.isError, JSON.stringify(r)).toBeFalsy();
        expect(existsSync(out)).toBe(true);
      });

      it("returns a view image", async () => {
        const r = await call(mode, "view_sprite", { file: file(), scale: 8 });
        expect(r.isError, JSON.stringify(r)).toBeFalsy();
        expect(r.content.some((c) => c.type === "image")).toBe(true);
      });

      it("returns a critique sheet", async () => {
        const r = await call(mode, "view_sprite", { file: file(), critique: true, scale: 6 });
        expect(r.isError, JSON.stringify(r)).toBeFalsy();
        expect(r.content.some((c) => c.type === "image")).toBe(true);
      });

      it("reports a structured error for a missing layer", async () => {
        const r = await call(mode, "draw_line", { file: file(), x1: 0, y1: 0, x2: 1, y2: 1, layer: "does-not-exist" });
        expect(r.isError).toBe(true);
      });

      it("flips, rotates, shifts and reorders", async () => {
        const f = join(dir, `${mode}-transform.aseprite`);
        await call(mode, "create_sprite", { file: f, width: 8, height: 8 });
        await call(mode, "add_layer", { file: f, name: "obj" });
        await call(mode, "pixel_map", { file: f, layer: "obj", palette: { k: "#ff0000" }, rows: ["kk"], x: 0, y: 0 });

        const flip = await call(mode, "flip_layer", { file: f, layer: "obj", direction: "horizontal" });
        expect(flip.isError, JSON.stringify(flip)).toBeFalsy();
        let read = parseText(await call(mode, "read_pixels", { file: f, layer: "obj", x: 6, y: 0, width: 2, height: 1 }));
        expect(Object.values(read.palette)).toContain("#ff0000ff");

        const rot = await call(mode, "rotate_layer", { file: f, layer: "obj", angle: 90 });
        expect(rot.isError, JSON.stringify(rot)).toBeFalsy();
        read = parseText(await call(mode, "read_pixels", { file: f, layer: "obj", x: 6, y: 6, width: 2, height: 2 }));
        expect(Object.values(read.palette)).toContain("#ff0000ff");

        const shift = await call(mode, "shift_cel", { file: f, layer: "obj", dx: 2, dy: 0, wrap: true });
        expect(shift.isError, JSON.stringify(shift)).toBeFalsy();
        // content column x=7 (after rotate) wraps to x=1
        read = parseText(await call(mode, "read_pixels", { file: f, layer: "obj", x: 1, y: 6, width: 1, height: 1 }));
        expect(Object.values(read.palette)).toContain("#ff0000ff");

        await call(mode, "add_layer", { file: f, name: "top" });
        const reorder = await call(mode, "reorder_layer", { file: f, layer: "top", position: 1 });
        expect(reorder.isError, JSON.stringify(reorder)).toBeFalsy();
        const info = parseText(await call(mode, "get_sprite_info", { file: f }));
        expect(info.layers[0].name).toBe("top");
      });

      it("rotates pixel art by arbitrary angles without blending and bakes direction sheets with rotate_pixels", async () => {
        const f = join(dir, `${mode}-rotpix.aseprite`);
        await call(mode, "create_sprite", { file: f, width: 32, height: 32 });
        const rows = Array.from({ length: 32 }, (_, y) =>
          Array.from({ length: 32 }, (_, x) => (y >= 4 && y <= 27 && (x === y || x === 31 - y)) ? "r" : ".").join(""));
        await call(mode, "pixel_map", { file: f, palette: { r: "#ff0000", ".": "#00000000" }, rows, x: 0, y: 0 });

        const rRot = await call(mode, "rotate_pixels", { file: f, angle: 45, algo: "rotsprite", expand: true });
        expect(rRot.isError, JSON.stringify(rRot)).toBeFalsy();
        const rInfo = parseText(rRot);
        expect(rInfo.baked).toBe(false);
        expect(rInfo.width).toBeGreaterThan(32);
        const infoAfter = parseText(await call(mode, "get_sprite_info", { file: f }));
        const wAfter = infoAfter.width;
        const px = parseText(await call(mode, "read_pixels", { file: f, x: 0, y: 0, width: wAfter, height: infoAfter.height }));
        const cols = Object.values(px.palette) as string[];
        for (const c of cols) expect(["#ff0000ff", "#00000000"]).toContain(c);

        // Cover shear and nearest branches + in-place non-expanded INDEXED path.
        await call(mode, "set_color_mode", { file: f, mode: "indexed" });
        const rShear = await call(mode, "rotate_pixels", { file: f, angle: 8, algo: "shear", expand: false });
        expect(rShear.isError, JSON.stringify(rShear)).toBeFalsy();
        expect(parseText(rShear).width).toBe(rInfo.width); // expand=false keeps cel image size
        const rNear = await call(mode, "rotate_pixels", { file: f, angle: 20, algo: "nearest", expand: false });
        expect(rNear.isError, JSON.stringify(rNear)).toBeFalsy();

        // Bake 8 directions and mirror4 without touching source file.
        const beforeW = parseText(await call(mode, "get_sprite_info", { file: f })).width;
        const out8 = join(dir, `${mode}-rot8.png`);
        const b8 = await call(mode, "rotate_pixels", { file: f, directions: 8, output: out8 });
        expect(b8.isError, JSON.stringify(b8)).toBeFalsy();
        const b8Info = parseText(b8);
        expect(b8Info.baked).toBe(true);
        expect(b8Info.count).toBe(8);
        expect(b8Info.width).toBe(b8Info.cellWidth * 8);
        expect(existsSync(out8)).toBe(true);

        const outM4 = join(dir, `${mode}-m4.png`);
        const bm = await call(mode, "rotate_pixels", { file: f, symmetry: "mirror4", output: outM4 });
        expect(bm.isError, JSON.stringify(bm)).toBeFalsy();
        const bmInfo = parseText(bm);
        expect(bmInfo.count).toBe(4);
        expect(existsSync(outM4)).toBe(true);
        expect(parseText(await call(mode, "get_sprite_info", { file: f })).width).toBe(beforeW);
      });

      it("draws a bayer dither gradient with symmetry", async () => {
        const f = join(dir, `${mode}-dither.aseprite`);
        await call(mode, "create_sprite", { file: f, width: 16, height: 8 });
        const r = await call(mode, "apply_dither_gradient", {
          file: f, x: 0, y: 0, width: 8, height: 8,
          color_start: "#000000", color_end: "#ffffff",
        });
        expect(r.isError, JSON.stringify(r)).toBeFalsy();
        const read = parseText(await call(mode, "read_pixels", { file: f, x: 0, y: 0, width: 8, height: 8 }));
        const vals = Object.values(read.palette) as string[];
        expect(vals).toContain("#000000ff");
        expect(vals).toContain("#ffffffff");

        const sym = await call(mode, "draw_pixels", {
          file: f, pixels: [[0, 0, "#ff0000"]], symmetry: "x",
        });
        expect(sym.isError, JSON.stringify(sym)).toBeFalsy();
        const back = parseText(await call(mode, "read_pixels", { file: f, x: 15, y: 0, width: 1, height: 1 }));
        expect(Object.values(back.palette)).toContain("#ff0000ff");
      });

      it("sorts the palette", async () => {
        const f = join(dir, `${mode}-sortpal.aseprite`);
        await call(mode, "create_sprite", { file: f, width: 4, height: 4 });
        await call(mode, "set_palette", { file: f, colors: ["#ffffff", "#000000", "#808080"] });
        const r = await call(mode, "sort_palette", { file: f, by: "lightness", remap_pixels: false });
        expect(r.isError, JSON.stringify(r)).toBeFalsy();
        const pal = parseText(await call(mode, "get_palette", { file: f }));
        expect(pal.palette[0]).toBe("#000000ff");
        expect(pal.palette[2]).toBe("#ffffffff");
      });

      it("interpolates in-between frames", async () => {
        const f = join(dir, `${mode}-interp.aseprite`);
        await call(mode, "create_sprite", { file: f, width: 8, height: 8 });
        await call(mode, "add_layer", { file: f, name: "obj" });
        await call(mode, "pixel_map", { file: f, layer: "obj", palette: { k: "#000000" }, rows: ["k"], x: 0, y: 0 });
        await call(mode, "add_frame", { file: f });
        await call(mode, "pixel_map", { file: f, layer: "obj", palette: { k: "#ffffff" }, rows: ["k"], x: 0, y: 0, frame: 2 });
        await call(mode, "add_frame", { file: f });
        await call(mode, "pixel_map", { file: f, layer: "obj", palette: { k: "#ffffff" }, rows: ["k"], x: 0, y: 0, frame: 3 });

        const r = await call(mode, "interpolate_frames", { file: f, layer: "obj", frame_a: 1, frame_b: 2, count: 1 });
        expect(r.isError, JSON.stringify(r)).toBeFalsy();
        const created = parseText(r).created;
        expect(created).toEqual([2]);
        // mid gray lands between black and white; and old frame 2 moved to 3
        const read = parseText(await call(mode, "read_pixels", { file: f, layer: "obj", x: 0, y: 0, width: 1, height: 1, frame: 2 }));
        const mid = Object.keys(read.palette).length ? Object.values(read.palette)[0] : ".";
        const m = (mid as string).match(/#(..)(..)(..)/)!;
        const v = parseInt(m![1], 16);
        expect(v).toBeGreaterThan(0x60);
        expect(v).toBeLessThan(0xa0);
      });

      it("manages tilemaps", async () => {
        const f = join(dir, `${mode}-tilemap.aseprite`);
        await call(mode, "create_sprite", { file: f, width: 16, height: 16 });
        const cr = await call(mode, "create_tilemap_layer", { file: f, layer: "map", tile_width: 8, tile_height: 8 });
        expect(cr.isError, JSON.stringify(cr)).toBeFalsy();

        const draw = await call(mode, "draw_on_tile", {
          file: f, layer: "map", tile_index: 1,
          pixels: [{ x: 0, y: 0, color: "#ff0000" }, { x: 7, y: 7, color: "#00ff00" }],
        });
        expect(draw.isError, JSON.stringify(draw)).toBeFalsy();

        const place = await call(mode, "set_tiles", {
          file: f, layer: "map",
          tiles: [{ col: 0, row: 0, tile_index: 1 }, { col: 1, row: 1, tile_index: 1 }],
        });
        expect(place.isError, JSON.stringify(place)).toBeFalsy();

        const at = parseText(await call(mode, "get_tile_at", { file: f, layer: "map", col: 1, row: 1 }));
        expect(at.tile_index).toBe(1);
        const empty = parseText(await call(mode, "get_tile_at", { file: f, layer: "map", col: 1, row: 0 }));
        expect(empty.tile_index).toBe(0);

        const info = parseText(await call(mode, "get_tilemap_info", { file: f, layer: "map" }));
        expect(info).toMatchObject({ tile_width: 8, tile_height: 8, tile_count: 1, map_cols: 2, map_rows: 2 });
      });

      it("exports a tilemap as an LDtk project", async () => {
        const f = join(dir, `${mode}-ldtk.aseprite`);
        await call(mode, "create_sprite", { file: f, width: 32, height: 32 });
        await call(mode, "create_tilemap_layer", { file: f, layer: "map", tile_width: 8, tile_height: 8 });
        await call(mode, "draw_on_tile", {
          file: f, layer: "map", tile_index: 1,
          pixels: [{ x: 0, y: 0, color: "#ff0000" }, { x: 1, y: 1, color: "#ff0000" }],
        });
        await call(mode, "draw_on_tile", {
          file: f, layer: "map", tile_index: 2,
          pixels: [{ x: 1, y: 1, color: "#0000ff" }, { x: 2, y: 2, color: "#0000ff" }],
        });
        await call(mode, "set_tiles", {
          file: f, layer: "map",
          tiles: [
            { col: 0, row: 0, tile_index: 1 },
            { col: 1, row: 1, tile_index: 2 },
            { col: 2, row: 0, tile_index: 2, flip_x: true },
          ],
        });

        const out = join(dir, `${mode}.ldtk`);
        const r = await call(mode, "export_ldtk", { file: f, output: out });
        expect(r.isError, JSON.stringify(r)).toBeFalsy();
        const data = parseText(r);
        expect(data.tiles).toBe(3);
        const sheet = out.replace(/\.ldtk$/, ".png");
        expect(data.tileset).toBe(sheet);
        expect(existsSync(out)).toBe(true);
        expect(existsSync(sheet)).toBe(true);

        const project = JSON.parse(readFileSync(out, "utf8"));
        const ts = project.defs.tilesets[0];
        const li = project.levels[0].layerInstances[0];
        // tileset: 3 tiles (incl. reserved empty tile 0) -> 3x1 cells of 8px
        expect(ts).toMatchObject({ __cWid: 3, __cHei: 1, pxWid: 24, pxHei: 8, tileGridSize: 8, uid: 1, relPath: `${mode}.png` });
        expect(li.__tilesetDefUid).toBe(1);
        expect(li.__cWid).toBe(4);
        // coordId = cx + cy*4; tileId = aseprite index; flip_x -> f=1
        expect(li.gridTiles).toEqual([
          expect.objectContaining({ px: [0, 0], src: [8, 0], t: 1, f: 0, d: [0] }),
          expect.objectContaining({ px: [16, 0], src: [16, 0], t: 2, f: 1, d: [2] }),
          expect.objectContaining({ px: [8, 8], src: [16, 0], t: 2, f: 0, d: [5] }),
        ]);

        // verify the tileset PNG layout: tile 0 empty, tile 1 red dot, tile 2 blue dot at cell 2
        const { decodePng } = await import("../../src/core/raster.js");
        const png = decodePng(readFileSync(sheet));
        expect(png.width).toBe(24);
        expect(png.height).toBe(8);
        const at = (x: number, y: number) => {
          const i = (y * png.width + x) * 4;
          return [png.rgba[i], png.rgba[i + 1], png.rgba[i + 2], png.rgba[i + 3]];
        };
        expect(at(0, 0)).toEqual([0, 0, 0, 0]); // tile 0 is empty
        expect(at(8, 0)).toEqual([255, 0, 0, 255]); // tile 1 red at tile-local (0,0)
        expect(at(9, 1)).toEqual([255, 0, 0, 255]);
        expect(at(16 + 1, 1)).toEqual([0, 0, 255, 255]); // tile 2 blue at tile-local (1,1)
        expect(at(16 + 2, 2)).toEqual([0, 0, 255, 255]);
      });

      it("copies layers between sprites", async () => {
        const srcF = join(dir, `${mode}-scene-src.aseprite`);
        const dstF = join(dir, `${mode}-scene-dst.aseprite`);
        await call(mode, "create_sprite", { file: srcF, width: 8, height: 8 });
        await call(mode, "add_layer", { file: srcF, name: "hero" });
        await call(mode, "pixel_map", { file: srcF, layer: "hero", palette: { k: "#ff0000" }, rows: ["kk"], x: 1, y: 1 });
        await call(mode, "add_frame", { file: srcF });
        await call(mode, "create_sprite", { file: dstF, width: 8, height: 8 });

        const r = await call(mode, "copy_layers_between_sprites", {
          source: srcF, target: dstF, layer_names: ["hero", "missing-layer"],
        });
        expect(r.isError, JSON.stringify(r)).toBeFalsy();
        const data = parseText(r);
        expect(data.copied).toEqual(["hero"]);
        expect(data.missing).toEqual(["missing-layer"]);
        const info = parseText(await call(mode, "get_sprite_info", { file: dstF }));
        expect(info.layers.map((l: any) => l.name)).toContain("hero");
        expect(info.frames.length).toBe(2);
      });

      it("exports a BTA v2 runtime binary", async () => {
        const f = join(dir, `${mode}-bta.aseprite`);
        await call(mode, "create_sprite", { file: f, width: 8, height: 8 });
        await call(mode, "add_layer", { file: f, name: "obj" });
        await call(mode, "pixel_map", { file: f, layer: "obj", palette: { k: "#ff0000" }, rows: ["kk"], x: 1, y: 1 });
        await call(mode, "add_frame", { file: f });
        await call(mode, "pixel_map", { file: f, layer: "obj", palette: { k: "#0000ff" }, rows: ["kk"], x: 2, y: 2, frame: 2 });
        await call(mode, "add_frame", { file: f });
        await call(mode, "set_tag", { file: f, name: "idle", from_frame: 1, to_frame: 3 });
        await call(mode, "set_frame_duration", { file: f, duration: 120, all: true });

        const out = join(dir, `${mode}.bta`);
        const r = await call(mode, "export_bta", { file: f, output: out });
        expect(r.isError, JSON.stringify(r)).toBeFalsy();
        const data = parseText(r);
        expect(data.frames).toBe(3);
        expect(data.layers).toBe(2);
        expect(data.tags).toBe(1);
        expect(data.unique_images).toBe(3); // bg cel + red 2x2 + blue 2x2 (frame 3 clones frame 2's cel)
        expect(existsSync(out)).toBe(true);

        // game-fx golden lock: BTA bytes must be identical for this
        // deterministic fixture across runs, backends, and eventually the
        // fork-native writer (FORK-ROADMAP architecture decision 2). Any
        // intentional format change updates this hash in the same commit.
        const { createHash } = await import("node:crypto");
        const sha256 = createHash("sha256").update(readFileSync(out)).digest("hex");
        if (sha256 !== BTA_GOLDEN_SHA256) {
          // Attribute a mismatch before failing: a different Aseprite binary
          // (ASEPRITE_PATH or the CANDIDATES fallback chain) changes the Lua
          // dump output without any BTA format change.
          const ver = parseText(await call(mode, "aseprite_version", {}));
          throw new Error(
            `BTA golden sha256 mismatch — aseprite reports "${ver.text ?? ver}". ` +
            `If only the Aseprite binary changed, re-baseline the hash; ` +
            `if the BTA format changed intentionally, update the hash in the same commit.`);
        }
        expect(sha256).toBe(BTA_GOLDEN_SHA256);

        const { parseBta } = await import("../../src/core/bta.js");
        const bta = parseBta(readFileSync(out));
        expect(bta.tags[0]).toMatchObject({ name: "idle", from: 1, to: 3 });
        expect(bta.layers.map((l) => l.name)).toEqual(["Layer 1", "obj"]);
        expect(bta.frames[0].durationMs).toBe(120);
        // cels are canvas-normalized (8x8); the red cel pixels must survive the roundtrip
        expect(bta.images.every((im) => im.width === 8 && im.height === 8)).toBe(true);
        expect(bta.images.some((im) => im.rgba.includes(Buffer.from([255, 0, 0, 255])))).toBe(true);
        // frame 3 clones frame 2's cel via add_frame -> same deduplicated image index
        expect(bta.frames[2].imageIndex[0]).toBe(bta.frames[1].imageIndex[0]);
      });

      it("exports a Godot 4 SpriteFrames .tres with tags and a default animation", async () => {
        const f = join(dir, `${mode}-godot.aseprite`);
        await call(mode, "create_sprite", { file: f, width: 8, height: 8 });
        for (let i = 0; i < 3; i++) await call(mode, "add_frame", { file: f });
        await call(mode, "set_tag", { file: f, name: "idle", from_frame: 1, to_frame: 3 });
        await call(mode, "set_frame_duration", { file: f, duration: 120, all: true });

        const out = join(dir, `${mode}.tres`);
        const r = await call(mode, "export_godot", { file: f, output: out });
        expect(r.isError, JSON.stringify(r)).toBeFalsy();
        const data = parseText(r);
        expect(data.animations).toEqual([
          { name: "idle", frames: 3, fps: 8.333 },
          { name: "default", frames: 1, fps: 8.333 }, // frame 4 is untagged
        ]);
        expect(existsSync(out)).toBe(true);
        const sheet = out.replace(/\.tres$/, ".png");
        expect(existsSync(sheet)).toBe(true);

        const tres = readFileSync(out, "utf8");
        expect(tres).toContain('[gd_resource type="SpriteFrames" load_steps=6 format=3]'); // 1 ext + 4 rects + resource
        expect(tres).toContain(`path="res://${sheet.split(/[\\/]/).pop()}"`);
        expect(tres).toContain('&"idle"');
        expect(tres).toContain('&"default"');
        expect(tres).toContain('"speed": 8.3333');
        expect((tres.match(/region = Rect2\(\d+, \d+, 8, 8\)/g) ?? []).length).toBe(4);
      });

      it("guards fill_area with a pixel cap and rolls back floods", async () => {
        const f = join(dir, `${mode}-fill.aseprite`);
        await call(mode, "create_sprite", { file: f, width: 16, height: 16 });
        await call(mode, "add_layer", { file: f, name: "art" });
        // Bounded region: outline rect, fill inside stays under the cap.
        await call(mode, "pixel_map", {
          file: f, layer: "art", palette: { o: "#000000" },
          rows: ["oooo", "o..o", "o..o", "oooo"], x: 4, y: 4,
        });
        const ok = parseText(await call(mode, "fill_area", {
          file: f, x: 5, y: 5, color: "#ff0000", layer: "art", max_pixels: 100,
        }));
        expect(ok.rolled_back).toBeFalsy();
        expect(ok.filled_pixels).toBeGreaterThan(0);

        // Unbounded region with a tiny cap: the flood trips the cap and the
        // cel is restored — the bug that once flooded a whole canvas.
        const flood = parseText(await call(mode, "fill_area", {
          file: f, x: 1, y: 1, color: "#0000ff", layer: "art", max_pixels: 10,
        }));
        expect(flood.rolled_back).toBe(true);
        expect(flood.changed).toBeGreaterThan(10);
        const inside = parseText(await call(mode, "read_pixels", { file: f, layer: "art", x: 5, y: 5, width: 1, height: 1 }));
        expect(Object.values(inside.palette)).toContain("#ff0000ff"); // red survived the rollback
      });

      it("measures and draws text from a bitmap font", async () => {
        // build a minimal font fixture with the zero-dep encoder
        const { encodePng } = await import("../../src/core/raster.js");
        const fontDir = join(dir, `${mode}-font`);
        mkdirSync(fontDir, { recursive: true });
        const W = 8, H = 4;
        const rgba = Buffer.alloc(W * H * 4, 0);
        const put = (x: number, y: number) => rgba.set([0, 0, 0, 255], (y * W + x) * 4);
        for (let y = 1; y <= 2; y++) for (let x = 0; x <= 1; x++) put(x, y); // 'A'
        put(4, 0); // 'B'
        writeFileSync(join(fontDir, "sheet.png"), encodePng(W, H, rgba));
        writeFileSync(join(fontDir, "font.json"), JSON.stringify({
          name: "e2efont", letter_gap: 1, space_width: 2,
          sheets: [{ file: "sheet.png", cell_w: 4, cell_h: 4, ascent: 3, chars: ["AB"] }],
        }));

        const m = parseText(await call(mode, "measure_text", { text: "A", font: fontDir }));
        expect(m).toMatchObject({ width: 2, height: 2 });

        const f = join(dir, `${mode}-text.aseprite`);
        await call(mode, "create_sprite", { file: f, width: 16, height: 16 });
        const draw = await call(mode, "draw_text", {
          file: f, text: "A", x: 2, y: 2, font: fontDir, color: "#ff0000",
        });
        expect(draw.isError, JSON.stringify(draw)).toBeFalsy();
        const read = parseText(await call(mode, "read_pixels", { file: f, x: 2, y: 2, width: 2, height: 2 }));
        expect(Object.values(read.palette)).toContain("#ff0000ff");

        const list = parseText(await call(mode, "list_text_fonts", {}));
        expect(Array.isArray(list.bitmap)).toBe(true);

        // Container overflow surfaces a warning instead of clipping silently.
        const warn = parseText(await call(mode, "draw_text", {
          file: f, text: "AB", x: 2, y: 8, font: fontDir, color: "#ffffff", max_width: 3,
        }));
        expect(warn.warning).toContain("overflow");

        // Text hanging off the canvas edge reports the dropped pixels.
        const oob = parseText(await call(mode, "draw_text", {
          file: f, text: "AB", x: 15, y: 1, font: fontDir, color: "#ffffff",
        }));
        expect(oob.out_of_bounds).toBeGreaterThan(0);
      });
    });
  }

  it("run_lua save=true persists completed edits and never saves failed scripts", async () => {
    const f = join(dir, "run-lua-save.aseprite");
    await call("worker", "create_sprite", { file: f, width: 8, height: 8 });
    const ctx = { backend: backends.worker };
    const ok = await runLuaTool.handler({
      file: f, save: true,
      script: [
        "local img = spr.cels[1].image:clone()",
        "img:putPixel(3, 3, Color{r=18, g=52, b=86, a=255})",
        "spr.cels[1].image = img",
        "ok_result({ saved = true })",
      ].join("\n"),
    }, ctx);
    expect(ok.isError, JSON.stringify(ok)).toBeFalsy();

    const bad = await runLuaTool.handler({
      file: f, save: true,
      script: [
        "local img = spr.cels[1].image:clone()",
        "img:putPixel(3, 3, Color{r=255, g=0, b=0, a=255})",
        "spr.cels[1].image = img",
        "ok_result({ stage = 'before-error' })",
        'error("intentional post-marker failure")',
      ].join("\n"),
    }, ctx);
    expect(bad.isError).toBe(true);

    const disk = parseText(await tools.get("read_pixels")!.handler(
      { file: f, x: 3, y: 3, width: 1, height: 1 },
      { backend: backends.process },
    ));
    expect(Object.values(disk.palette)).toContain("#123456ff");
    expect(Object.values(disk.palette)).not.toContain("#ff0000ff");
  }, 60000);
});