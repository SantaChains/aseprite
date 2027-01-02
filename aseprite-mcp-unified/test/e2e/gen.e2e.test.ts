import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BatchBackend } from "../../src/backend/batch.js";
import { allTools } from "../../src/server.js";
import { genTools } from "../../src/tools/gen.js";
import { runLuaTool } from "../../src/tools/script.js";
import { luaPath } from "../../src/core/security.js";
import type { ToolDef, ToolResult } from "../../src/tools/registry.js";
import { REPO_CLI, findAseprite } from "../helpers/aseprite-paths.js";

const ASEPRITE = findAseprite(process.env.ASEPRITE_PATH, REPO_CLI);
const maybe = ASEPRITE ? describe : describe.skip;

// Golden sha256 of PNG produced by gen_noise + gen_quantize on 32x32 RGB with
// the fixture params below. Update only on intentional algorithm changes.
const GOLDEN_NOISE_QUANTIZE_SHA256 = "57690dd9cb574eb914f53fe2fd93f13f473588347956b404d76aba493894c3ad";

const tools = new Map<string, ToolDef>(allTools().map((t) => [t.name, t]));

function parseText(r: ToolResult): any {
  const t = r.content.find((c) => c.type === "text");
  if (!t || t.type !== "text") return {};
  try { return JSON.parse(t.text); } catch { return { text: t.text }; }
}

maybe("procedural fxd generators e2e (real Aseprite)", () => {
  let dir: string;
  const backends: Record<string, BatchBackend> = {};

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "aseprite-mcp-gen-e2e-"));
    backends.worker = new BatchBackend(ASEPRITE!, { worker: true, timeoutMs: 30000 });
    backends.process = new BatchBackend(ASEPRITE!, { worker: false, timeoutMs: 30000 });
  }, 60000);

  afterAll(async () => {
    await backends.worker?.close();
    await backends.process?.close();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  });

  async function callGen(mode: string, name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const tool = genTools.find((t) => t.name === name)!;
    return tool.handler(args, { backend: backends[mode] });
  }

  async function lua(mode: string, file: string, script: string, save = false): Promise<ToolResult> {
    return runLuaTool.handler({ file, script, save }, { backend: backends[mode] });
  }

  it("exposes fxd C++ module and listOps through Lua", async () => {
    const r = await backends.worker.exec('ok_result({ ops = fxd.listOps(), ver = tostring(app.version) })');
    expect(r.ok, r.error).toBe(true);
    expect(r.data!.ops).toEqual([
      "noise", "displace", "quantize", "driver", "cable", "pixelate", "despeckle",
      "kuwahara", "clahe", "pixelize_photo",
      "rotsprite", "rotate_shear", "rotate_nearest", "errdiffuse",
      "map_palette", "blue_noise_map", "extract_palette", "ramp", "height_to_normal", "height_shadow",
      "gradient_map", "autotile", "autotile_godot", "autotile_ldtk", "godot_sprites",
    ]);
    expect(typeof r.data!.ver).toBe("string");
  });

  for (const mode of ["worker", "process"]) {
    it(`mode=${mode}: bakes cable tag frames and persists cleanly to disk`, async () => {
      const file = join(dir, `${mode}-bake.aseprite`);
      await tools.get("create_sprite")!.handler({ file, width: 32, height: 32 }, { backend: backends[mode] });

      const r = await callGen(mode, "gen_cable", {
        file, frames: 8, layer: "vine", tagName: "vine_loop",
        anchorMode: "both", swing: 5, sag: 10, cycles: 2, color: "#40c080", outline: true,
      });
      expect(r.isError, JSON.stringify(r)).toBeFalsy();
      expect(parseText(r)).toMatchObject({ frames: 8, from: 2, to: 9, spriteFrames: 9, tag: "vine_loop" });

      // Read back from a fresh process open to confirm persistence.
      const disk = await lua("process", file, `
local found = nil
for _, t in ipairs(spr.tags) do if t.name == "vine_loop" then found = t end end
local layer = find_layer(spr, "vine")
local celCount = 0
for f = 1, #spr.frames do if layer and layer:cel(f) then celCount = celCount + 1 end end
ok_result({ frames = #spr.frames, tagFrom = found and found.fromFrame.frameNumber, tagTo = found and found.toFrame.frameNumber,
  celCount = celCount, layers = #spr.layers })
`);
      expect(disk.isError, JSON.stringify(disk)).toBeFalsy();
      expect(parseText(disk)).toMatchObject({ frames: 9, tagFrom: 2, tagTo: 9, celCount: 8 });

      // Duplicate layer name fails explicitly unless overwrite is set.
      const dup = await callGen(mode, "gen_cable", { file, frames: 4, layer: "vine" });
      expect(dup.isError).toBe(true);
      const after = await lua(mode, file, `ok_result({ frames = #spr.frames, tags = #spr.tags })`);
      expect(parseText(after)).toMatchObject({ frames: 9, tags: 1 });
    }, 60000);
  }

  it("bake is one atomic undo step in memory and failure has zero side effects", async () => {
    const file = join(dir, "undo.aseprite");
    await tools.get("create_sprite")!.handler({ file, width: 24, height: 24 }, { backend: backends.worker });

    const r = await lua("worker", file, `
local bf, bl, bt = #spr.frames, #spr.layers, #spr.tags
local res = fxd_gen_bake_cable(spr, { frames = 6, layer = "atomic_layer", tagName = "atomic_tag",
  params = { swing = 3, color = "#40c080" } })
local mf, ml, mt = #spr.frames, #spr.layers, #spr.tags
app.undo()
local uf, ul, ut = #spr.frames, #spr.layers, #spr.tags
app.redo()
local rf, rl, rt = #spr.frames, #spr.layers, #spr.tags

local ok1 = pcall(function()
  fxd_gen_bake_cable(spr, { frames = 4, layer = "never_layer", tagName = "", params = {} })
end)
local ok2 = pcall(function()
  fxd_gen_bake_cable(spr, { frames = 4, layer = "never_layer2", params = { color = "zzzzzz" } })
end)
ok_result({
  b = { bf, bl, bt }, m = { mf, ml, mt }, u = { uf, ul, ut }, r = { rf, rl, rt },
  ok1 = ok1, ok2 = ok2,
  cleanAfterFail = (#spr.frames == rf and #spr.layers == rl and #spr.tags == rt
    and find_layer(spr, "never_layer") == nil and find_layer(spr, "never_layer2") == nil),
})
`);
    expect(r.isError, JSON.stringify(r)).toBeFalsy();
    const d = parseText(r);
    expect(d.b).toEqual([1, 1, 0]);
    expect(d.m).toEqual([7, 2, 1]);
    expect(d.u).toEqual([1, 1, 0]);
    expect(d.r).toEqual([7, 2, 1]);
    expect(d.ok1).toBe(false);
    expect(d.ok2).toBe(false);
    expect(d.cleanAfterFail).toBe(true);
  }, 60000);

  it("quantize, displace and noise produce cross-backend identical pixels and golden PNG", async () => {
    const hashes: string[] = [];
    let version = "";
    for (const mode of ["worker", "process"]) {
      const file = join(dir, `${mode}-golden.aseprite`);
      await tools.get("create_sprite")!.handler({ file, width: 32, height: 32 }, { backend: backends[mode] });
      const n = await callGen(mode, "gen_noise", {
        file, newLayer: "noiseLayer", seed: 42, scale: 6, octaves: 4,
        colorA: "#101020", colorB: "#f0d080", blendMode: "max",
      });
      expect(n.isError, JSON.stringify(n)).toBeFalsy();

      const q = await callGen(mode, "gen_quantize", {
        file, layer: "noiseLayer", space: "oklab", levels: 8, contrast: 0.35, bayerSize: 4,
      });
      expect(q.isError, JSON.stringify(q)).toBeFalsy();

      const png = join(dir, `${mode}-golden.png`);
      const out = await lua(mode, file, `
local layer = find_layer(spr, "noiseLayer")
local cel = layer:cel(1)
cel.image:saveAs("${luaPath(png)}")
local mapImg = fxd.noise({ width = 32, height = 32, seed = 9, scale = 4 })
local d = fxd.displace(cel.image, mapImg, { mode = "gradient", strength = 6 })
ok_result({ hex = hex_rows(spr, d, 0, 0, 3, 3, false), ver = tostring(app.version) })
`);
      expect(out.isError, JSON.stringify(out)).toBeFalsy();
      if (!version) version = parseText(out).ver;
      expect(parseText(out).ver).toBe(version);

      const hash = createHash("sha256").update(readFileSync(png)).digest("hex");
      hashes.push(hash);
      if (mode === "worker") {
        var goldenHex = parseText(out).hex;
      } else {
        expect(parseText(out).hex).toEqual(goldenHex);
      }
    }
    expect(hashes[0]).toBe(hashes[1]);
    const ver = await backends.process.exec('ok_result({ v = tostring(app.version) })');
    expect(hashes[0], `Golden PNG hash mismatch (Aseprite version ${ver.data?.v}; check version drift before changing algorithm)`)
      .toBe(GOLDEN_NOISE_QUANTIZE_SHA256);
  }, 90000);

  it("displace with mapLayer shifts exact pixels and bad layer name fails cleanly", async () => {
    const file = join(dir, "displace.aseprite");
    await tools.get("create_sprite")!.handler({ file, width: 24, height: 24 }, { backend: backends.worker });
    const info = parseText(await tools.get("get_sprite_info")!.handler({ file }, { backend: backends.worker }));
    const baseName = info.layers[0].name as string;
    await lua("worker", file, `
do
  local bl = find_layer(spr, "${baseName}")
  local bimg = Image(24, 24, ColorMode.RGB)
  bimg:clear()
  for x = 2, 4 do bimg:putPixel(x, 4, Color{r=255, g=0, b=0, a=255}) end
  spr:newCel(bl, 1, bimg, Point(0, 0))
end
local l = spr:newLayer(); l.name = "mapLayer"
local img = Image(24, 24, ColorMode.RGB)
img:clear(app.pixelColor.rgba(128, 128, 255, 255))
spr:newCel(l, 1, img, Point(0, 0))
save(spr)
ok_result({ ok = true })
`, true);

    // Vector map r=128 -> dx=0, g=128 -> dy=0 at mid=128/255 so shift by 0 is identity.
    const beforeFail = parseText(await lua("worker", file, `
local l = find_layer(spr, "${baseName}")
ok_result({ v = l:cel(1).image:getPixel(2, 4) })
`));
    const bad = await callGen("worker", "gen_displace", {
      file, layer: "does_not_exist", mode: "vector", strength: 8, mapLayer: "mapLayer",
    });
    expect(bad.isError).toBe(true);
    const afterFail = parseText(await lua("worker", file, `
local l = find_layer(spr, "${baseName}")
ok_result({ v = l:cel(1).image:getPixel(2, 4) })
`));
    expect(afterFail.v).toBe(beforeFail.v);

    // Now fill mapLayer with r=255, g=128 so dx = (1 - 128/255) * strength -> choose strength for 4px.
    await lua("worker", file, `
local l = find_layer(spr, "mapLayer")
local img = Image(24, 24, ColorMode.RGB)
for y = 0, 23 do for x = 0, 23 do img:putPixel(x, y, Color{r=255, g=128, b=0, a=255}) end end
l:cel(1).image = img
l:cel(1).position = Point(0, 0)
ok_result({ ok = true })
`, true);
    const res = await callGen("worker", "gen_displace", {
      // Displacement uses sample-offset convention: output x samples x + dx, so negative dx shifts features right.
      file, layer: baseName, mode: "vector", mid: 128 / 255, strengthX: -4 / (1 - 128 / 255), strengthY: 0, mapLayer: "mapLayer",
    });
    expect(res.isError, JSON.stringify(res)).toBeFalsy();
    const check = parseText(await lua("worker", file, `
local l = find_layer(spr, "${baseName}")
local pc = app.pixelColor
local function isRed(v) return pc.rgbaR(v) == 255 and pc.rgbaG(v) == 0 end
local row = {}
for x = 0, 12 do row[#row+1] = pc.rgbaR(l:cel(1).image:getPixel(x, 4)) .. "/" .. pc.rgbaA(l:cel(1).image:getPixel(x, 4)) end
ok_result({ leftEmpty = pc.rgbaA(l:cel(1).image:getPixel(2, 4)) == 0, moved = isRed(l:cel(1).image:getPixel(6, 4)) })
`));
    expect({ leftEmpty: check.leftEmpty, moved: check.moved }, JSON.stringify(check)).toEqual({ leftEmpty: true, moved: true });
  }, 60000);

  it("C++ Lua bridge rejects out-of-range, NaN and malformed color parameters with clean errors", async () => {
    const r = await backends.worker.exec(`
local img = fxd.noise({ width = 8, height = 8 })
local cases = {
  function() return fxd.noise({ periodX = 100000 }) end,
  function() return fxd.noise({ octaves = 99 }) end,
  function() return fxd.noise({ seed = 4294967296 }) end,
  function() return fxd.noise({ gain = 0 / 0 }) end,
  function() return fxd.noise({ gain = 1 / 0 }) end,
  function() return fxd.noise({ colorA = { red = 300 } }) end,
  function() return fxd.noise({ colorA = { red = -1 } }) end,
  function() return fxd.noise({ colorA = true }) end,
  function() return fxd.quantize(img, { alphaStep = 1 }) end,
  function() return fxd.quantize(img, { levelsG = 1 }) end,
  function() return fxd.quantize(img, { contrast = 2 }) end,
  function() return fxd.displace(img, img, { strength = 1e9 }) end,
  function() return fxd.displace(img, img, { strength = 0 / 0 }) end,
  function() return fxd.cable({ cables = 10000 }, 0, 1) end,
  function() return fxd.cable({ segments = 0 }, 0, 1) end,
  function() return fxd.cable({ thickness = 0 }, 0, 1) end,
  function() return fxd.driver("sine", {}, 0, 2 ^ 40) end,
}
local allFailed = true
local messages = {}
for i, fn in ipairs(cases) do
  local ok, err = pcall(fn)
  if ok then allFailed = false end
  messages[#messages + 1] = tostring(err)
end
local maxSeed = fxd.noise({ width = 4, height = 4, seed = 4294967295 })
local a = fxd.driver("sine", { base = 1, amplitude = 2 }, 0, 4)
local b = fxd.driver("sine", { base = 1, amplitude = 2 }, 4, 4)
ok_result({ allFailed = allFailed, count = #cases, seedOk = maxSeed ~= nil,
  driverClose = math.abs(a - b) < 1e-12, sampleErr = messages[1], nonStringErr = messages[8] })
`);
    expect(r.ok, r.error).toBe(true);
    expect(r.data!.allFailed).toBe(true);
    expect(r.data!.count).toBe(17);
    expect(r.data!.seedOk).toBe(true);
    expect(r.data!.driverClose).toBe(true);
    expect(String(r.data!.sampleErr)).toContain("periodX");
    expect(String(r.data!.nonStringErr)).toContain("color must be");
  }, 60000);

  it("overwrite bake replaces cels and tags without duplicates, fraction from fails cleanly, no globals leak", async () => {
    const file = join(dir, "overwrite.aseprite");
    await tools.get("create_sprite")!.handler({ file, width: 20, height: 20 }, { backend: backends.worker });

    const r = await lua("worker", file, `
fxd_gen_bake_cable(spr, { frames = 4, from = 1, layer = "ow", tagName = "ow_tag", params = { swing = 2 } })
local r2 = fxd_gen_bake_cable(spr, { frames = 6, from = 1, layer = "ow", overwrite = true, tagName = "ow_tag", params = { swing = 3 } })
local tags = 0
for _, t in ipairs(spr.tags) do if t.name == "ow_tag" then tags = tags + 1 end end
local noGlobal = rawget(_G, "__fxd_baked_layer") == nil
local okFrac = pcall(function() fxd_gen_bake_cable(spr, { frames = 2, from = 1.5 }) end)
local okMapBool = pcall(function()
  fxd_gen_filter(spr, { op = "displace", layer = "ow", frame = 1, params = { map = true } })
end)
ok_result({ from = r2.from, to = r2.to, tags = tags, layers = #spr.layers, noGlobal = noGlobal,
  okFrac = okFrac, okMapBool = okMapBool, tagsAfterFail = #spr.tags, framesAfterFail = #spr.frames })
`);
    expect(r.isError, JSON.stringify(r)).toBeFalsy();
    expect(parseText(r)).toMatchObject({
      from: 1, to: 6, tags: 1, layers: 2, noGlobal: true,
      okFrac: false, okMapBool: false, tagsAfterFail: 1, framesAfterFail: 6,
    });
  }, 60000);

  it("C++ Lua bridge accepts omitted optional args and rejects strict pixelate/errdiffuse/autotile violations", async () => {
    const r = await backends.worker.exec(`
local img = Image(8, 8)
img:clear(0xFF0000FF)
local okP, p = pcall(fxd.pixelate, img)
local okQ, q = pcall(fxd.quantize, img)
local okD, d = pcall(fxd.displace, img, img)
local okR, rv = pcall(fxd.driver, "sine", nil, 0, 4)
local grid = { w = 2, h = 2, cells = { 1, 0, 0, 1 } }
local rules = { { matchValue = 1, outValue = 3 } }
local okA, cells = pcall(fxd.autotile, grid, rules)
local bad = {
  function() return fxd.pixelate(img, 42) end,
  function() return fxd.pixelate(img, { algo = "bogus" }) end,
  function() return fxd.pixelate(img, { gw = 0 }) end,
  function() return fxd.errdiffuse(img, {}) end,
  function() return fxd.errdiffuse(img, { "red" }) end,
  function() return fxd.errdiffuse(img, { 0xFF0000FF }, { kernel = "bogus" }) end,
  function() return fxd.autotile({ w = 2, h = 2, cells = { 1, 1, 1 } }, rules) end,
  function() return fxd.autotile({ w = 2, h = 2 }, rules) end,
  function() return fxd.autotile(grid, { { matchValue = 1, outValue = 1, pattern = { 1 } } }) end,
  function() return fxd.autotile(grid, rules, -1) end,
}
local allFailed = true
local messages = {}
for i, fn in ipairs(bad) do
  local ok, err = pcall(fn)
  if ok then allFailed = false end
  messages[i] = tostring(err)
end
ok_result({
  omittedOk = okP and okQ and okD and okR and okA,
  pixelateW = okP and p.width or -1,
  quantizeW = okQ and q.width or -1,
  cells = okA and table.concat(cells, ",") or "",
  allFailed = allFailed,
  badCount = #bad,
  algoErr = messages[2],
  gwErr = messages[3],
  emptyPaletteErr = messages[4],
  paletteTypeErr = messages[5],
  kernelErr = messages[6],
  cellsErr = messages[7],
  missingCellsErr = messages[8],
  patternErr = messages[9],
  seedErr = messages[10],
})
`);
    expect(r.ok, r.error).toBe(true);
    expect(r.data!.omittedOk).toBe(true);
    expect(r.data!.pixelateW).toBe(32);
    expect(r.data!.quantizeW).toBe(8);
    expect(r.data!.cells).toBe("3,0,0,3");
    expect(r.data!.allFailed).toBe(true);
    expect(r.data!.badCount).toBe(10);
    expect(String(r.data!.algoErr)).toContain("unknown algo");
    expect(String(r.data!.gwErr)).toContain("gw and gh");
    expect(String(r.data!.emptyPaletteErr)).toContain("palette must not be empty");
    expect(String(r.data!.paletteTypeErr)).toContain("palette entries must be");
    expect(String(r.data!.kernelErr)).toContain("unknown kernel");
    expect(String(r.data!.cellsErr)).toContain("cells length");
    expect(String(r.data!.missingCellsErr)).toContain("cells array");
    expect(String(r.data!.patternErr)).toContain("pattern length");
    expect(String(r.data!.seedErr)).toContain("seed must be");
  }, 60000);
});
