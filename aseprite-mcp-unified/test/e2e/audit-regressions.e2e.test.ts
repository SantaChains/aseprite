import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BatchBackend } from "../../src/backend/batch.js";
import { allTools } from "../../src/server.js";
import type { ToolDef, ToolResult } from "../../src/tools/registry.js";
import { luaOpen } from "../../src/tools/common.js";
import { decodePng } from "../../src/core/raster.js";
import { parseBta } from "../../src/core/bta.js";
import { REPO_CLI, SYSTEM_ASEPRITE, findAseprite } from "../helpers/aseprite-paths.js";

// Real-Aseprite regressions for audit findings B39-B47 (render_layers ancestors,
// copy_frame overwrite/target, quantize/remap alpha & transparent index,
// export_bta full-canvas mapping, shift_cel transparentColor, remove_frame guard,
// read_pixels read-only & cel offset mapping, view_sprite explicit scale,
// sort_palette group remap + single undo).
const ASEPRITE = findAseprite(process.env.ASEPRITE_PATH, REPO_CLI, SYSTEM_ASEPRITE);
const maybe = ASEPRITE ? describe : describe.skip;

const tools = new Map<string, ToolDef>(allTools().map((t) => [t.name, t]));

function parseText(r: ToolResult): any {
  const t = r.content.find((c) => c.type === "text");
  if (!t || t.type !== "text") return {};
  try { return JSON.parse(t.text); } catch { return { text: t.text }; }
}

maybe("audit regressions e2e (real Aseprite, worker)", () => {
  let dir: string;
  let backend: BatchBackend;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "mcp-audit-e2e-"));
    backend = new BatchBackend(ASEPRITE!, {
      worker: true, timeoutMs: 30000, profileDir: join(dir, "profile"),
    });
  });

  afterAll(async () => {
    await backend?.close();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  });

  async function call(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const tool = tools.get(name);
    if (!tool) throw new Error(`tool ${name} does not exist`);
    return tool.handler(args, { backend });
  }

  async function luaOk(script: string): Promise<Record<string, unknown>> {
    const r = await backend.exec(script);
    expect(r.ok, String(r.error)).toBe(true);
    return r.data ?? {};
  }

  it("render_layers keeps target's parent group visible, excludes sibling roots and restores visibility", async () => {
    const file = join(dir, "group-render.aseprite");
    expect((await call("create_sprite", { file, width: 16, height: 16 })).isError).toBeFalsy();
    await luaOk(`
${luaOpen(file)}
local base = spr.layers[1]
base.name = "OtherRoot"
local imgO = Image(16, 16, ColorMode.RGB)
imgO:clear()
imgO:putPixel(10, 10, app.pixelColor.rgba(0, 255, 0, 255))
if base:cel(spr.frames[1]) then spr:deleteCel(base:cel(spr.frames[1])) end
spr:newCel(base, spr.frames[1], imgO, Point(0, 0))
base.isVisible = false -- deliberately hidden: must STAY hidden after export_layer
local g = spr:newGroup()
g.name = "GroupA"
local c = spr:newLayer()
c.name = "ChildA"
c.parent = g
local imgC = Image(16, 16, ColorMode.RGB)
imgC:clear()
imgC:putPixel(2, 3, app.pixelColor.rgba(255, 0, 0, 255))
if c:cel(spr.frames[1]) then spr:deleteCel(c:cel(spr.frames[1])) end
spr:newCel(c, spr.frames[1], imgC, Point(0, 0))
save(spr)
ok_result({ ok = true })
`);
    const outPng = join(dir, "group-render-child.png");
    const r = await call("export_layer", { file, layer: "ChildA", output: outPng });
    expect(r.isError, JSON.stringify(r)).toBeFalsy();
    const png = decodePng(readFileSync(outPng));
    const at = (x: number, y: number) => [...png.rgba.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 4)];
    expect(at(2, 3)).toEqual([255, 0, 0, 255]); // non-blank: parent group was NOT hidden during drawSprite
    expect(at(10, 10)[3]).toBe(0); // sibling root layer excluded

    const st = await luaOk(`
${luaOpen(file)}
local g = find_layer(spr, "GroupA")
local c = find_layer(spr, "ChildA")
local o = find_layer(spr, "OtherRoot")
ok_result({ gv = g.isVisible, cv = c.isVisible, ov = o.isVisible })
`);
    expect(st).toMatchObject({ gv: true, cv: true, ov: false });
  });

  it("copy_frame honors overwrite=false, self-copy losslessly, and reports appended target index", async () => {
    const file = join(dir, "copy-frame.aseprite");
    expect((await call("create_sprite", { file, width: 8, height: 8 })).isError).toBeFalsy();
    await luaOk(`
${luaOpen(file)}
spr:newFrame() -- frame 2
local l = spr.layers[1]
local function setPx(frame, v)
  local img = Image(8, 8, ColorMode.RGB)
  img:clear()
  img:putPixel(1, 1, v)
  local old = l:cel(frame)
  if old then spr:deleteCel(old) end
  spr:newCel(l, frame, img, Point(0, 0))
end
setPx(spr.frames[1], app.pixelColor.rgba(255, 0, 0, 255))
setPx(spr.frames[2], app.pixelColor.rgba(0, 255, 0, 255))
save(spr)
ok_result({ ok = true })
`);

    const keep = parseText(await call("copy_frame", { file, source_frame: 1, target_frame: 2, overwrite: false }));
    expect(keep).toMatchObject({ source: 1, target: 2, copied: 0, skipped: 1 });
    let chk = await luaOk(`
${luaOpen(file)}
local v = spr.layers[1]:cel(spr.frames[2]).image:getPixel(1, 1)
ok_result({ r = app.pixelColor.rgbaR(v), g = app.pixelColor.rgbaG(v), frames = #spr.frames })
`);
    expect(chk.r).toBe(0);
    expect(chk.g).toBe(255);

    const ow = parseText(await call("copy_frame", { file, source_frame: 1, target_frame: 2, overwrite: true }));
    expect(ow).toMatchObject({ source: 1, target: 2, copied: 1, skipped: 0 });

    const self = parseText(await call("copy_frame", { file, source_frame: 1, target_frame: 1, overwrite: true }));
    expect(self.copied).toBe(1);
    chk = await luaOk(`
${luaOpen(file)}
local v = spr.layers[1]:cel(spr.frames[1]).image:getPixel(1, 1)
ok_result({ r = app.pixelColor.rgbaR(v), g = app.pixelColor.rgbaG(v), frames = #spr.frames })
`);
    expect(chk.r).toBe(255); // self-copy did not wipe source before reading it

    const app = parseText(await call("copy_frame", { file, source_frame: 1 }));
    expect(app.target).toBe(3);
    expect(app.copied).toBeGreaterThanOrEqual(1);
    expect(app.skipped).toBe(0);
  });

  it("read_pixels is read-only (never creates a cel) and maps offset cel images correctly", async () => {
    const file = join(dir, "read-offset.aseprite");
    expect((await call("create_sprite", { file, width: 16, height: 16 })).isError).toBeFalsy();
    expect((await call("add_layer", { file, name: "Paint" })).isError).toBeFalsy();
    expect((await call("add_layer", { file, name: "EmptyL" })).isError).toBeFalsy();
    await luaOk(`
${luaOpen(file)}
local l = find_layer(spr, "Paint")
local img = Image(2, 2, ColorMode.RGB)
img:clear()
img:putPixel(0, 0, app.pixelColor.rgba(10, 20, 30, 255))
img:putPixel(1, 1, app.pixelColor.rgba(200, 100, 50, 255))
spr:newCel(l, spr.frames[1], img, Point(5, 3))
save(spr)
ok_result({ ok = true })
`);
    const off = parseText(await call("read_pixels", { file, layer: "Paint", x: 5, y: 3, width: 2, height: 2 }));
    expect(off.palette[off.rows[0][0]]).toBe("#0a141eff");
    expect(off.palette[off.rows[1][1]]).toBe("#c86432ff");
    expect(off.rows[0][1]).toBe(".");

    const empty = parseText(await call("read_pixels", { file, layer: "EmptyL", x: 0, y: 0, width: 4, height: 4 }));
    expect(empty.rows).toEqual(["....", "....", "....", "...."]);
    const after = await luaOk(`
${luaOpen(file)}
local el = find_layer(spr, "EmptyL")
ok_result({ hasCel = el:cel(spr.frames[1]) ~= nil })
`);
    expect(after.hasCel).toBe(false); // read_pixels must not normalize/create cels
  });

  it("quantize_palette never turns opaque black into transparent slot 0 with duplicate black RGB", async () => {
    const qFile = join(dir, "quant.aseprite");
    expect((await call("create_sprite", { file: qFile, width: 8, height: 8, colorMode: "indexed" })).isError).toBeFalsy();
    await luaOk(`
${luaOpen(qFile)}
local pal = Palette(8)
for i = 0, 7 do pal:setColor(i, Color{ r = 200, g = 50, b = 50, a = 255 }) end
pal:setColor(0, Color{ r = 0, g = 0, b = 0, a = 0 })   -- transparent black slot (transparentColor = 0)
pal:setColor(1, Color{ r = 0, g = 0, b = 0, a = 255 }) -- opaque black pixel at index 1 (same RGB as slot 0!)
spr:setPalette(pal)
spr.transparentColor = 0
local l = spr.layers[1]
local img = Image(8, 8, ColorMode.INDEXED)
img:clear()
for y = 0, 7 do for x = 0, 7 do img:putPixel(x, y, 0) end end
img:putPixel(0, 0, 1)
img:putPixel(1, 0, 1)
if l:cel(spr.frames[1]) then spr:deleteCel(l:cel(spr.frames[1])) end
spr:newCel(l, spr.frames[1], img, Point(0, 0))
save(spr)
ok_result({ ok = true })
`);
    const q = await call("quantize_palette", { file: qFile, start_frame: 1 });
    expect(q.isError, JSON.stringify(q)).toBeFalsy();
    const idx = await luaOk(`
${luaOpen(qFile)}
local im = spr.layers[1]:cel(spr.frames[1]).image
ok_result({ v0 = im:getPixel(0, 0), v1 = im:getPixel(1, 0), bg = im:getPixel(4, 4), tc = spr.transparentColor })
`);
    expect(idx.tc).toBe(0);
    expect(idx.v0).toBe(1); // must NOT be snapped to transparent index 0 by matching RGB alone
    expect(idx.v1).toBe(1);
    expect(idx.bg).toBe(0);
  });

  it("quantize_palette optional dither modes snap to exact palette via fxd.map_palette", async () => {
    const qFile = join(dir, "quant-dither.aseprite");
    expect((await call("create_sprite", { file: qFile, width: 32, height: 16, colorMode: "rgb" })).isError).toBeFalsy();
    const paintGradient = async () => {
      await luaOk(`
${luaOpen(qFile)}
local pal = Palette(5)
local shades = { 0, 64, 128, 192, 255 }
for i = 0, 4 do pal:setColor(i, Color{ r = shades[i + 1], g = shades[i + 1], b = shades[i + 1], a = 255 }) end
spr:setPalette(pal)
local l = spr.layers[1]
local img = Image(32, 16, ColorMode.RGB)
for y = 0, 15 do for x = 0, 31 do
  local v = math.floor(x * 255 / 31)
  img:putPixel(x, y, app.pixelColor.rgba(v, v, v, 255))
end end
if l:cel(spr.frames[1]) then spr:deleteCel(l:cel(spr.frames[1])) end
spr:newCel(l, spr.frames[1], img, Point(0, 0))
save(spr)
ok_result({ ok = true })
`);
    };
    const snapshot = async () => luaOk(`
${luaOpen(qFile)}
local im = spr.layers[1]:cel(spr.frames[1]).image
local allowed = { [0] = true, [64] = true, [128] = true, [192] = true, [255] = true }
local allPal = true
local rows = {}
local shades = {}
for y = 0, 15 do
  local row = {}
  for x = 0, 31 do
    local v = im:getPixel(x, y)
    local g = app.pixelColor.rgbaG(v)
    if not allowed[g] then allPal = false end
    if y == 0 then shades[g] = true end
    row[#row + 1] = g
  end
  rows[#rows + 1] = table.concat(row, ",")
end
local ndist = 0
for _ in pairs(shades) do ndist = ndist + 1 end
ok_result({ s = table.concat(rows, ";"), allPal = allPal, ndist = ndist })
`);

    // Each mode must start from the un-quantized gradient (snapping twice is idempotent).
    await paintGradient();
    const near = await call("quantize_palette", { file: qFile, start_frame: 1 });
    expect(near.isError, JSON.stringify(near)).toBeFalsy();
    const nearSnap = await snapshot();
    expect(nearSnap.allPal).toBe(true);

    await paintGradient();
    const bayer = await call("quantize_palette", { file: qFile, dither: "bayer", space: "oklab" });
    expect(bayer.isError, JSON.stringify(bayer)).toBeFalsy();
    const bayerSnap = await snapshot();
    expect(bayerSnap.allPal).toBe(true);
    expect(bayerSnap.s).not.toBe(nearSnap.s);
    expect(Number(bayerSnap.ndist)).toBeGreaterThanOrEqual(4); // Bayer mixes shades in transitions

    await paintGradient();
    const atr = await call("quantize_palette", { file: qFile, dither: "atkinson" });
    expect(atr.isError, JSON.stringify(atr)).toBeFalsy();
    const atrSnap = await snapshot();
    expect(atrSnap.allPal).toBe(true);
    expect(atrSnap.s).not.toBe(bayerSnap.s);

    await paintGradient();
    const lwOne = await call("quantize_palette", { file: qFile, dither: "stucki", space: "oklab", lweight: 1 });
    expect(lwOne.isError, JSON.stringify(lwOne)).toBeFalsy();
    expect((await snapshot()).allPal).toBe(true);
  });

  it("quantize_palette riemersma keeps mean gray balance and clamp_error stays on palette", async () => {
    const qFile = join(dir, "quant-riemersma.aseprite");
    expect((await call("create_sprite", { file: qFile, width: 64, height: 64, colorMode: "rgb" })).isError).toBeFalsy();
    await luaOk(`
${luaOpen(qFile)}
local pal = Palette(2)
pal:setColor(0, Color{ r = 0, g = 0, b = 0, a = 255 })
pal:setColor(1, Color{ r = 255, g = 255, b = 255, a = 255 })
spr:setPalette(pal)
local l = spr.layers[1]
local img = Image(64, 64, ColorMode.RGB)
for y = 0, 63 do for x = 0, 63 do
  img:putPixel(x, y, app.pixelColor.rgba(128, 128, 128, 255))
end end
if l:cel(spr.frames[1]) then spr:deleteCel(l:cel(spr.frames[1])) end
spr:newCel(l, spr.frames[1], img, Point(0, 0))
save(spr)
ok_result({ ok = true })
`);
    const r = await call("quantize_palette", { file: qFile, dither: "riemersma", riemersma_queue: 16 });
    expect(r.isError, JSON.stringify(r)).toBeFalsy();
    const stats = await luaOk(`
${luaOpen(qFile)}
local im = spr.layers[1]:cel(spr.frames[1]).image
local sum, white, pure = 0, 0, true
for y = 0, 63 do for x = 0, 63 do
  local v = im:getPixel(x, y)
  local rr, gg, bb = app.pixelColor.rgbaR(v), app.pixelColor.rgbaG(v), app.pixelColor.rgbaB(v)
  sum = sum + rr
  if rr == 255 then white = white + 1 end
  if not ((rr == 0 and gg == 0 and bb == 0) or (rr == 255 and gg == 255 and bb == 255)) then pure = false end
end end
ok_result({ meanR = sum / 4096, whiteFrac = white / 4096, pure = pure })
`);
    expect(stats.pure).toBe(true);
    expect(Math.abs(Number(stats.meanR) - 128)).toBeLessThan(2);
    expect(Math.abs(Number(stats.whiteFrac) - 128 / 255)).toBeLessThan(0.01);

    // Error diffusion with clamp_error on a gradient stays on palette.
    const rc = await call("quantize_palette", { file: qFile, dither: "fs", clamp_error: 32 });
    expect(rc.isError, JSON.stringify(rc)).toBeFalsy();
    const okClamped = await luaOk(`
${luaOpen(qFile)}
local im = spr.layers[1]:cel(spr.frames[1]).image
local pure = true
for y = 0, 63 do for x = 0, 63 do
  local rr = app.pixelColor.rgbaR(im:getPixel(x, y))
  if rr ~= 0 and rr ~= 255 then pure = false end
end end
ok_result({ pure = pure })
`);
    expect(okClamped.pure).toBe(true);
  });

  it("quantize_palette space=ciede2000 snaps to CIEDE2000-closest palette color", async () => {
    const qFile = join(dir, "quant-ciede2000.aseprite");
    expect((await call("create_sprite", { file: qFile, width: 8, height: 8, colorMode: "rgb" })).isError).toBeFalsy();
    expect((await call("set_palette", { file: qFile, colors: ["#0a3c82", "#4e4462"] })).isError).toBeFalsy();
    await luaOk(`
${luaOpen(qFile)}
local im = spr.layers[1]:cel(spr.frames[1]).image
for y = 0, 7 do for x = 0, 7 do
  im:putPixel(x, y, app.pixelColor.rgba(40, 80, 120, 255))
end end
save(spr)
ok_result({ ok = true })
`);
    const r = await call("quantize_palette", { file: qFile, space: "ciede2000" });
    expect(r.isError, JSON.stringify(r)).toBeFalsy();
    const stats = await luaOk(`
${luaOpen(qFile)}
local im = spr.layers[1]:cel(spr.frames[1]).image
local blueHits = 0
for y = 0, 7 do for x = 0, 7 do
  local v = im:getPixel(x, y)
  if app.pixelColor.rgbaR(v) == 10 and app.pixelColor.rgbaG(v) == 60 and app.pixelColor.rgbaB(v) == 130 then
    blueHits = blueHits + 1
  end
end end
ok_result({ blueHits = blueHits })
`);
    // CIEDE2000 favors hue-family blue (#0a3c82) over gray-purple (#4e4462) for #284e78.
    expect(stats.blueHits).toBe(64);
  });

  it("fixes legacy quantize_palette skipping palette[0] on RGB and palette_index out-of-range fallback", async () => {
    const qFile = join(dir, "quant-rgb-black.aseprite");
    expect((await call("create_sprite", { file: qFile, width: 4, height: 4, colorMode: "rgb" })).isError).toBeFalsy();
    expect((await call("set_palette", { file: qFile, colors: ["#000000", "#404040", "#ffffff"] })).isError).toBeFalsy();
    await luaOk(`
${luaOpen(qFile)}
local im = spr.layers[1]:cel(spr.frames[1]).image
for y = 0, 3 do for x = 0, 3 do im:putPixel(x, y, app.pixelColor.rgba(0, 0, 0, 255)) end end
save(spr)
ok_result({ ok = true })
`);
    const q = await call("quantize_palette", { file: qFile });
    expect(q.isError, JSON.stringify(q)).toBeFalsy();
    const px = await luaOk(`
${luaOpen(qFile)}
local v = spr.layers[1]:cel(spr.frames[1]).image:getPixel(0, 0)
ok_result({ r = app.pixelColor.rgbaR(v), g = app.pixelColor.rgbaG(v), b = app.pixelColor.rgbaB(v) })
`);
    expect(px).toMatchObject({ r: 0, g: 0, b: 0 });

    // INDEXED shrink-palette tolerance in interpolate_frames (pixel index >= #pal must not raise).
    const iFile = join(dir, "interp-shrunk-pal.aseprite");
    expect((await call("create_sprite", { file: iFile, width: 4, height: 4, colorMode: "indexed" })).isError).toBeFalsy();
    await luaOk(`
${luaOpen(iFile)}
local pal = Palette(8)
for i = 0, 7 do pal:setColor(i, Color(i * 30, i * 30, i * 30, 255)) end
spr:setPalette(pal)
local l = spr.layers[1]
spr:newEmptyFrame()
if l:cel(spr.frames[1]) then spr:deleteCel(l:cel(spr.frames[1])) end
local im1 = Image(4, 4, ColorMode.INDEXED)
im1:clear()
im1:putPixel(0, 0, 5)
spr:newCel(l, spr.frames[1], im1, Point(0, 0))
local im2 = Image(4, 4, ColorMode.INDEXED)
im2:clear()
im2:putPixel(0, 0, 6)
spr:newCel(l, spr.frames[2], im2, Point(0, 0))
local small = Palette(4)
for i = 0, 3 do small:setColor(i, Color(i * 60, i * 60, i * 60, 255)) end
spr:setPalette(small)
save(spr)
ok_result({ ok = true })
`);
    const interpIdx = await call("interpolate_frames", { file: iFile, frame_a: 1, frame_b: 2, count: 1 });
    expect(interpIdx.isError, JSON.stringify(interpIdx)).toBeFalsy();
  });

  it("interpolate_frames interpolates in premultiplied alpha without dark halos", async () => {
    const f = join(dir, "interp-premul.aseprite");
    expect((await call("create_sprite", { file: f, width: 4, height: 4, colorMode: "rgb" })).isError).toBeFalsy();
    await luaOk(`
${luaOpen(f)}
local l = spr.layers[1]
spr:newEmptyFrame()
if l:cel(spr.frames[1]) then spr:deleteCel(l:cel(spr.frames[1])) end
local im1 = Image(4, 4, ColorMode.RGB)
im1:clear()
spr:newCel(l, spr.frames[1], im1, Point(0, 0))
local im2 = Image(4, 4, ColorMode.RGB)
im2:clear()
im2:putPixel(0, 0, app.pixelColor.rgba(255, 0, 0, 255))
spr:newCel(l, spr.frames[2], im2, Point(0, 0))
save(spr)
ok_result({ ok = true })
`);
    const r = await call("interpolate_frames", { file: f, frame_a: 1, frame_b: 2, count: 1 });
    expect(r.isError, JSON.stringify(r)).toBeFalsy();
    const mid = await luaOk(`
${luaOpen(f)}
local v = spr.layers[1]:cel(spr.frames[2]).image:getPixel(0, 0)
ok_result({ r = app.pixelColor.rgbaR(v), g = app.pixelColor.rgbaG(v), a = app.pixelColor.rgbaA(v) })
`);
    expect(mid.r).toBe(255); // straight-alpha blending produced r=128 (dark red halo)
    expect(mid.g).toBe(0);
    expect(Number(mid.a)).toBeGreaterThanOrEqual(126);
    expect(Number(mid.a)).toBeLessThanOrEqual(130);
  });

  it("remap_colors matches full RGBA and writes target alpha", async () => {
    const rFile = join(dir, "remap-alpha.aseprite");
    expect((await call("create_sprite", { file: rFile, width: 8, height: 8 })).isError).toBeFalsy();
    await luaOk(`
${luaOpen(rFile)}
local l = spr.layers[1]
local img = Image(8, 8, ColorMode.RGB)
img:clear()
img:putPixel(0, 0, app.pixelColor.rgba(255, 0, 0, 128))
img:putPixel(1, 0, app.pixelColor.rgba(255, 0, 0, 255))
spr:newCel(l, spr.frames[1], img, Point(0, 0))
save(spr)
ok_result({ ok = true })
`);
    const lNameRes = await luaOk(`${luaOpen(rFile)}\nok_result({ name = spr.layers[1].name })`);
    const remap = await call("remap_colors", {
      file: rFile, layer: String(lNameRes.name), mappings: [{ from: "#ff0000", to: "#00ff0040" }], start_frame: 1,
    });
    expect(remap.isError, JSON.stringify(remap)).toBeFalsy();
    const px = await luaOk(`
${luaOpen(rFile)}
local im = spr.layers[1]:cel(spr.frames[1]).image
local a = im:getPixel(0, 0)
local b = im:getPixel(1, 0)
ok_result({ aR = app.pixelColor.rgbaR(a), aG = app.pixelColor.rgbaG(a), aA = app.pixelColor.rgbaA(a),
            bG = app.pixelColor.rgbaG(b), bA = app.pixelColor.rgbaA(b) })
`);
    // #ff0000 means alpha=255 -> only (1,0) matches; target alpha 0x40 must be written.
    expect(px).toMatchObject({ aR: 255, aG: 0, aA: 128, bG: 255, bA: 0x40 });
  });

  it("export_bta writes full-canvas RGBA images for offset cels and grayscale mode", async () => {
    const file = join(dir, "bta-offset.aseprite");
    expect((await call("create_sprite", { file, width: 8, height: 8 })).isError).toBeFalsy();
    await luaOk(`
${luaOpen(file)}
local l = spr.layers[1]
local img = Image(2, 2, ColorMode.RGB)
img:clear()
img:putPixel(0, 0, app.pixelColor.rgba(255, 0, 0, 255))
img:putPixel(1, 1, app.pixelColor.rgba(0, 255, 0, 255))
if l:cel(spr.frames[1]) then spr:deleteCel(l:cel(spr.frames[1])) end
spr:newCel(l, spr.frames[1], img, Point(3, 2))
save(spr)
ok_result({ ok = true })
`);
    const out = join(dir, "offset.bta");
    const r = await call("export_bta", { file, output: out });
    expect(r.isError, JSON.stringify(r)).toBeFalsy();
    const bta = parseBta(readFileSync(out));
    expect(bta.width).toBe(8);
    expect(bta.height).toBe(8);
    const imgIdx = bta.frames[0].imageIndex[0];
    expect(imgIdx).not.toBe(0xffffffff);
    const im = bta.images[imgIdx];
    expect([im.width, im.height]).toEqual([8, 8]);
    const px = (x: number, y: number) => [...im.rgba.subarray((y * 8 + x) * 4, (y * 8 + x) * 4 + 4)];
    expect(px(3, 2)).toEqual([255, 0, 0, 255]);
    expect(px(4, 3)).toEqual([0, 255, 0, 255]);
    expect(px(0, 0)[3]).toBe(0);

    const gFile = join(dir, "bta-gray.aseprite");
    expect((await call("create_sprite", { file: gFile, width: 8, height: 8, colorMode: "grayscale" })).isError).toBeFalsy();
    await luaOk(`
${luaOpen(gFile)}
local l = spr.layers[1]
local img = Image(2, 2, ColorMode.GRAY)
img:clear()
img:putPixel(0, 0, app.pixelColor.graya(180, 255))
if l:cel(spr.frames[1]) then spr:deleteCel(l:cel(spr.frames[1])) end
spr:newCel(l, spr.frames[1], img, Point(2, 4))
save(spr)
ok_result({ ok = true })
`);
    const gOut = join(dir, "gray.bta");
    const gr = await call("export_bta", { file: gFile, output: gOut });
    expect(gr.isError, JSON.stringify(gr)).toBeFalsy();
    const gb = parseBta(readFileSync(gOut));
    const gIm = gb.images[gb.frames[0].imageIndex[0]];
    const gpx = (x: number, y: number) => [...gIm.rgba.subarray((y * 8 + x) * 4, (y * 8 + x) * 4 + 4)];
    expect(gpx(2, 4)).toEqual([180, 180, 180, 255]);
    expect(gpx(0, 0)[3]).toBe(0);
  });

  it("shift_cel fills non-wrap gaps with spr.transparentColor in INDEXED sprites and remove_frame guards last frame", async () => {
    const file = join(dir, "shift-indexed.aseprite");
    expect((await call("create_sprite", { file, width: 8, height: 8, colorMode: "indexed" })).isError).toBeFalsy();
    await luaOk(`
${luaOpen(file)}
spr.transparentColor = 3
local pal = get_palette(spr)
for i = 0, #pal - 1 do pal:setColor(i, Color{ r = math.min(255, 10 * i), g = 0, b = 0, a = 255 }) end
spr:setPalette(pal)
local l = spr.layers[1]
l.name = "IL"
local img = Image(8, 8, ColorMode.INDEXED)
img:clear()
for y = 0, 7 do for x = 0, 7 do img:putPixel(x, y, 7) end end
if l:cel(spr.frames[1]) then spr:deleteCel(l:cel(spr.frames[1])) end
spr:newCel(l, spr.frames[1], img, Point(0, 0))
save(spr)
ok_result({ ok = true })
`);
    const s = await call("shift_cel", { file, layer: "IL", dx: 2, dy: 0, wrap: false });
    expect(s.isError, JSON.stringify(s)).toBeFalsy();
    const vals = await luaOk(`
${luaOpen(file)}
local im = spr.layers[1]:cel(spr.frames[1]).image
ok_result({ hole0 = im:getPixel(0, 0), hole1 = im:getPixel(1, 0), kept = im:getPixel(2, 0) })
`);
    expect(vals).toMatchObject({ hole0: 3, hole1: 3, kept: 7 });

    const rmOne = await call("remove_frame", { file, frame: 1 });
    expect(rmOne.isError).toBe(true);
    expect(JSON.stringify(rmOne)).toMatch(/last remaining frame/);
  });

  it("view_sprite honors explicit scale instead of silently shrinking it", async () => {
    const file = join(dir, "view-scale.aseprite");
    expect((await call("create_sprite", { file, width: 16, height: 16 })).isError).toBeFalsy();
    const r = await call("view_sprite", { file, scale: 8 });
    expect(r.isError).toBeFalsy();
    const imgBlock = r.content.find((c) => c.type === "image") as { type: "image"; data: string } | undefined;
    expect(imgBlock).toBeTruthy();
    const png = decodePng(Buffer.from(imgBlock!.data, "base64"));
    expect(png.width).toBe(16 * 8);
    expect(png.height).toBe(16 * 8);
  });

  it("sort_palette remaps group child pixel indices and palette in ONE undo step", async () => {
    const file = join(dir, "sort-pal.aseprite");
    expect((await call("create_sprite", { file, width: 8, height: 8, colorMode: "indexed" })).isError).toBeFalsy();
    await luaOk(`
${luaOpen(file)}
local pal = Palette(4)
pal:setColor(0, Color{ r = 200, g = 0, b = 0, a = 255 }) -- light = .392
pal:setColor(1, Color{ r = 50, g = 0, b = 0, a = 255 })  -- light = .098 (darkest -> new index 0)
pal:setColor(2, Color{ r = 150, g = 0, b = 0, a = 255 }) -- light = .294 (-> new index 1)
pal:setColor(3, Color{ r = 250, g = 0, b = 0, a = 255 }) -- light = .490 (-> new index 3)
spr:setPalette(pal)
spr.transparentColor = 0
local g = spr:newGroup()
g.name = "PG"
local c = spr:newLayer()
c.name = "ChildP"
c.parent = g
local img = Image(8, 8, ColorMode.INDEXED)
img:clear()
for y = 0, 7 do for x = 0, 7 do img:putPixel(x, y, 1) end end
img:putPixel(0, 0, 2)
if c:cel(spr.frames[1]) then spr:deleteCel(c:cel(spr.frames[1])) end
spr:newCel(c, spr.frames[1], img, Point(0, 0))
save(spr)
ok_result({ ok = true })
`);

    const s = await call("sort_palette", { file, by: "lightness", remap_pixels: true });
    expect(s.isError, JSON.stringify(s)).toBeFalsy();

    const afterSort = await luaOk(`
${luaOpen(file)}
local g = find_layer(spr, "PG")
local c = find_layer(spr, "ChildP")
local im = c:cel(spr.frames[1]).image
local p = get_palette(spr)
    local c0 = p:getColor(0)
    ok_result({ p00 = im:getPixel(0, 0), p11 = im:getPixel(1, 1), tc = spr.transparentColor,
            new0R = c0.red })
`);
    // Raw indices changed (1 -> 0 at (1,1)), palette[0] is now old (50,0,0).
    expect(afterSort.p11).toBe(0);
    expect(afterSort.p00).toBe(1);
    expect(afterSort.new0R).toBe(50);
    expect(afterSort.tc).toBe(2); // transparentColor 0 remapped to new position of old 0

    // Composited pixel color via palette must equal original color of index 1 = (50,0,0).
    const rgbAfter = await luaOk(`
${luaOpen(file)}
local im = find_layer(spr, "ChildP"):cel(spr.frames[1]).image
local col = get_palette(spr):getColor(im:getPixel(1, 1))
ok_result({ r = col.red, g = col.green })
`);
    expect(rgbAfter).toMatchObject({ r: 50, g: 0 });

    // ONE undo must restore BOTH palette order AND pixel indices AND transparentColor.
    await luaOk(`${luaOpen(file)}\napp.undo()\nok_result({ undone = true })`);
    const afterUndo = await luaOk(`
${luaOpen(file)}
local im = find_layer(spr, "ChildP"):cel(spr.frames[1]).image
local p = get_palette(spr)
local c0 = p:getColor(0)
ok_result({ p00 = im:getPixel(0, 0), p11 = im:getPixel(1, 1), tc = spr.transparentColor, orig0R = c0.red })
`);
    expect(afterUndo).toMatchObject({ p00: 2, p11: 1, tc: 0, orig0R: 200 });
  });
});
