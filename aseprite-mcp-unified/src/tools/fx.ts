import { z } from "zod";
import { luaColor, luaEscape, luaPath, resolveUserPath } from "../core/security.js";
import { PALETTE_PRESETS } from "../core/palettes.js";
import { bodyResult, fail, json, type ToolDef } from "./registry.js";
import { luaOpen, spritePath } from "./common.js";

function hexColorToPackedInt(hex: string): number | null {
  const m = /^#?([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/.exec(hex.trim());
  if (!m) return null;
  const r = parseInt(m[1]!.slice(0, 2), 16);
  const g = parseInt(m[1]!.slice(2, 4), 16);
  const b = parseInt(m[1]!.slice(4, 6), 16);
  const a = m[2] ? parseInt(m[2], 16) : 255;
  return (r | (g << 8) | (b << 16) | (a << 24)) >>> 0;
}

const fileArg = z.string().describe("Sprite .aseprite file path");
const frameArg = z.number().int().min(1).default(1);
const regionArg = z.object({
  x: z.number().int().min(0), y: z.number().int().min(0),
  width: z.number().int().min(1), height: z.number().int().min(1),
}).optional().describe("Scope the filter to this rect via a temporary selection");

// Native app.command.* filters act on the ACTIVE sprite/layer/frame (and the
// active selection), so the wrapper activates the target first — error-first
// or the filter silently hits the wrong layer. Activating the sprite switches
// to its tab in the live editor; that is inherent to the native commands.
function nativeBody(file: string, layer: string, frame: number, region: { x: number; y: number; width: number; height: number } | undefined, cmd: string, result: string): string {
  const hasRegion = !!region;
  // Note: spr.selection getter returns a LIVE view of the document mask (C++
  // SelectionObj with maskId=0), NOT a snapshot — saving `local prev = spr.selection`
  // would alias the new selection. Snapshot bounds/origin/isEmpty by value and
  // restore via a standalone Selection (SetMask deep-copies masks).
  const body = `
${luaOpen(file)}
if ${frame} < 1 or ${frame} > #spr.frames then error("Frame out of range: ${frame}") end
app.activeFrame = spr.frames[${frame}]
${layer ? `local target = find_layer(spr, "${luaEscape(layer)}")
if not target then error("Layer not found: ${luaEscape(layer)}") end
if target.isGroup then error("Layer is a group: ${luaEscape(layer)}") end
app.activeLayer = target` : `if app.activeLayer and app.activeLayer.isGroup then error("Active layer is a group; pass an explicit layer name (image layer)") end`}
${hasRegion ? `local __sb = spr.selection.bounds
local __so = spr.selection.origin
local __se = spr.selection.isEmpty
spr.selection = Selection(Rectangle(${region!.x}, ${region!.y}, ${region!.width}, ${region!.height}))` : ""}
local __ok, __err = pcall(function()
  app.transaction(function()
    ${cmd}
  end)
end)
${hasRegion ? `local __rok = pcall(function()
  if __se then
    spr.selection:deselect()
  else
    local __rs = Selection(Rectangle(__sb.x, __sb.y, __sb.width, __sb.height))
    __rs.origin = __so
    spr.selection = __rs
  end
end)` : "local __rok = true"}
if not __ok then error(__err, 0) end
if not __rok then error("Filter succeeded but restoring the previous selection failed") end
save(spr)
local __res = ${result}
__res.frame = ${frame}
__res.layer = app.activeLayer and app.activeLayer.name or nil
ok_result(__res)
`;
  return body;
}

export const fxTools: ToolDef[] = [
  {
    name: "outline",
    description:
      "Native Aseprite Outline around opaque pixels (app.command.Outline). Higher quality than a hand-rolled " +
      "1px stroke: inside/outside placement plus a circle/square brush.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: {
      file: fileArg, layer: z.string().optional().describe("Optional target layer name (default: active layer); must be a non-group image layer"), frame: frameArg.describe("1-based frame index to apply the outline on (default 1)"),
      color: z.string().default("#000000").describe("Outline color as hex string (default '#000000')"),
      place: z.enum(["outside", "inside"]).default("outside").describe("Where to draw the outline: 'outside' silhouette (default) or 'inside' opaque edge"),
      matrix: z.enum(["circle", "square"]).default("circle").describe("Brush footprint kernel for the outline: 'circle' (default) or 'square'"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = nativeBody(file, args.layer ?? "", args.frame ?? 1, undefined,
        `app.command.Outline{ui=false, color=${luaColor(args.color ?? "#000000")}, place="${luaEscape(args.place ?? "outside")}", matrix="${luaEscape(args.matrix ?? "circle")}"}`,
        `{ outlined = true }`);
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "adjust_hsl",
    description: "Native Hue/Saturation/Lightness filter (engine quality). hue -180..180, saturation/lightness -100..100.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: {
      file: fileArg, layer: z.string().optional().describe("Optional target layer name (default: active layer)"), frame: frameArg.describe("1-based frame index to adjust (default 1)"),
      hue: z.number().int().min(-180).max(180).default(0).describe("Hue rotation in degrees (-180..180, default 0)"),
      saturation: z.number().int().min(-100).max(100).default(0).describe("Saturation delta in percent (-100..100, default 0)"),
      lightness: z.number().int().min(-100).max(100).default(0).describe("Lightness delta in percent (-100..100, default 0)"),
      region: regionArg,
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = nativeBody(file, args.layer ?? "", args.frame ?? 1, args.region,
        `app.command.HueSaturation{ui=false, hue=${args.hue ?? 0}, saturation=${args.saturation ?? 0}, lightness=${args.lightness ?? 0}, alpha=0}`,
        `{ adjusted = true }`);
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "adjust_brightness_contrast",
    description: "Native Brightness/Contrast filter. Both -100..100.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: {
      file: fileArg, layer: z.string().optional().describe("Optional target layer name (default: active layer)"), frame: frameArg.describe("1-based frame index to adjust (default 1)"),
      brightness: z.number().int().min(-100).max(100).default(0).describe("Brightness delta in percent (-100..100, default 0)"),
      contrast: z.number().int().min(-100).max(100).default(0).describe("Contrast delta in percent (-100..100, default 0)"),
      region: regionArg,
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = nativeBody(file, args.layer ?? "", args.frame ?? 1, args.region,
        `app.command.BrightnessContrast{ui=false, brightness=${args.brightness ?? 0}, contrast=${args.contrast ?? 0}}`,
        `{ adjusted = true }`);
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "invert_colors",
    description: "Native color inversion (app.command.InvertColor), optionally scoped to a region.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: { file: fileArg, layer: z.string().optional().describe("Optional target layer name (default: active layer)"), frame: frameArg.describe("1-based frame index to invert (default 1)"), region: regionArg },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = nativeBody(file, args.layer ?? "", args.frame ?? 1, args.region,
        `app.command.InvertColor{ui=false}`, `{ inverted = true }`);
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "despeckle_pixels",
    description:
      "Remove isolated pixel clusters (connected components of identical RGBA smaller than min_area) using the game-fx " +
      "C++ fxd.despeckle kernel. Replacement colors come only from surrounding existing neighbor colors (output color set " +
      "is a strict subset of input), so pixel-art palettes are never polluted with blended intermediate colors. " +
      "keep_sharp_corners protects 45-degree 1px diagonal strokes and sharp tips; erase_orphans removes specks floating on " +
      "transparency. Works on RGB, INDEXED and GRAY sprites (results snap back through the sprite palette when indexed).",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: {
      file: fileArg,
      layer: z.string().optional().describe("Optional target layer name (default: active layer, or bottom layer if none active); must be a non-group image layer"),
      frame: frameArg.describe("1-based frame index to despeckle (default 1)"),
      min_area: z.number().int().min(1).max(4096).default(2).describe("Connected components with pixel area strictly less than min_area are candidates for cleanup (1-4096, default 2; min_area=1 is a no-op)"),
      connectivity_8: z.boolean().default(false).describe("When false (default) components use 4-connectivity so 1px diagonal lines stay separate; when true, diagonal neighbors of identical color merge into one component"),
      keep_sharp_corners: z.boolean().default(true).describe("Protect 45-degree diagonal 1px strokes (including endpoints) and sharp diagonal corner tips from removal (default true)"),
      erase_orphans: z.boolean().default(true).describe("Erase isolated speckles that have no opaque neighbors and only touch transparency (default true); set false to preserve floating dots"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const frame = Number(args.frame ?? 1);
      const minArea = Number(args.min_area ?? 2);
      const layerLua = args.layer
        ? `local layer = find_layer(spr, "${luaEscape(args.layer)}")
if not layer then error("Layer not found: ${luaEscape(args.layer)}") end`
        : "local layer = app.activeLayer or spr.layers[1]";
      const body = `
${luaOpen(file)}
${layerLua}
if layer.isGroup then error("Cannot despeckle a group layer") end
if ${frame} < 1 or ${frame} > #spr.frames then error("Frame out of range: ${frame}") end
if type(fxd) ~= "table" or type(fxd.despeckle) ~= "function" then
  error("despeckle_pixels requires the game-fx kernel (fxd.despeckle not found)")
end
local cel = layer:cel(spr.frames[${frame}])
if cel then
  local srcImg = cel.image
  local w, h = srcImg.width, srcImg.height
  local rgbIn = Image(w, h, ColorMode.RGB)
  for y = 0, h - 1 do
    for x = 0, w - 1 do
      local r, g, b, a = pixel_rgba(spr, srcImg:getPixel(x, y))
      if r then rgbIn:putPixel(x, y, app.pixelColor.rgba(r, g, b, a or 255)) end
    end
  end
  local out = fxd.despeckle(rgbIn, {
    minArea = ${minArea},
    connectivity8 = ${args.connectivity_8 ? "true" : "false"},
    keepSharpCorners = ${args.keep_sharp_corners === false ? "false" : "true"},
    eraseOrphans = ${args.erase_orphans === false ? "false" : "true"},
  })
  local changed = 0
  local cache = {}
  app.transaction(function()
    local img, commit = cel_img(cel)
    for y = 0, h - 1 do
      for x = 0, w - 1 do
        local v = out:getPixel(x, y)
        local c = Color{ r = app.pixelColor.rgbaR(v), g = app.pixelColor.rgbaG(v),
                         b = app.pixelColor.rgbaB(v), a = app.pixelColor.rgbaA(v) }
        local nv = pixel_value(spr, c, cache)
        if img:getPixel(x, y) ~= nv then
          img:putPixel(x, y, nv)
          changed = changed + 1
        end
      end
    end
    commit()
  end)
  save(spr)
  ok_result({ changed = changed, width = w, height = h, frame = ${frame}, layer = layer.name })
else
  ok_result({ changed = 0, skipped = true, frame = ${frame}, layer = layer.name })
end
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "apply_convolution",
    description:
      "Native convolution filter (blur/sharpen/edges/emboss). matrix must be a built-in name from list_convolution_matrices.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: {
      file: fileArg, matrix: z.string().min(1).describe("Built-in convolution matrix resource name (e.g. 'blur-3x3', 'sharpen-3x3', 'edges-find'; see list_convolution_matrices)"),
      layer: z.string().optional().describe("Optional target layer name (default: active layer)"), frame: frameArg.describe("1-based frame index to filter (default 1)"), region: regionArg,
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      if (!CONVOLUTION_MATRICES.has(args.matrix)) {
        return fail(`Unknown matrix '${args.matrix}'`, ["Call list_convolution_matrices for valid names"]);
      }
      const body = nativeBody(file, args.layer ?? "", args.frame ?? 1, args.region,
        `app.command.ConvolutionMatrix{ui=false, fromResource="${luaEscape(args.matrix)}"}`,
        `{ matrix = "${luaEscape(args.matrix)}" }`);
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "list_convolution_matrices",
    description: "List the built-in convolution-matrix names usable with apply_convolution.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {},
    handler: async () => json([...CONVOLUTION_MATRICES].sort()),
  },
  {
    name: "extract_palette",
    description:
      "Build an OPTIMAL palette from the sprite, write it to the sprite palette and return it. " +
      "Default method='native' uses Aseprite ColorQuantization (legacy behavior unchanged; samples sprite/selection via native command). " +
      "method='varbox' or 'median' uses deterministic C++ fxd.extract_palette on the active layer's current cel image: " +
      "'varbox' greedy variance-reduction box splitting preserves tiny vivid accent colors (e.g. a 1% bright red highlight on dark background) " +
      "that 'median' (classic pixel-frequency median-cut) merges into background averages; optional K-means refinement and exact source-pixel medoids. " +
      "All methods require RGB mode.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: {
      file: fileArg,
      max_colors: z.number().int().min(1).max(256).default(16).describe("Target number of colors for the extracted optimal palette (1-256, default 16); sprite must be RGB mode"),
      with_alpha: z.boolean().default(false).describe("method='native' only: true includes alpha in ColorQuantization (default false); varbox/median preserve the alpha of snapped source pixels"),
      method: z.enum(["native", "varbox", "median"]).default("native").optional()
        .describe("Extraction algorithm: 'native' (default, Aseprite ColorQuantization, unchanged legacy path), 'varbox' (C++ variance-reduction box priority + best cut position; preserves minority vivid accents), or 'median' (C++ classic pixel-frequency median-cut baseline)"),
      space: z.enum(["oklab", "rgb"]).optional()
        .describe("For method='varbox'/'median' only: clustering distance space (default 'oklab'; ignored for method='native')"),
      snap_to_source: z.boolean().optional()
        .describe("For method='varbox'/'median' only: true (default) snaps every cluster representative to an actual source pixel color; false returns raw cluster centroids (ignored for method='native')"),
      kmeans: z.number().int().min(0).max(32).optional()
        .describe("For method='varbox'/'median' only: K-means refinement iterations after initial box splitting (default 6; pass 0 for pure initial box partition; ignored for method='native')"),
      layer: z.string().optional()
        .describe("For method='varbox'/'median' only: layer name (or group/child path) to sample; default is the active layer (or top image layer if not an image layer); reported back in `layer`"),
      frame: z.number().int().min(1).optional()
        .describe("For method='varbox'/'median' only: 1-based frame to sample (default: active frame, falling back to the layer's first cel with a cel; reported back in `frame`)"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const method = args.method ?? "native";
      const maxColors = args.max_colors ?? 16;
      if (method === "native" && (args.layer !== undefined || args.frame !== undefined)) {
        return fail("extract_palette: layer/frame only apply to method='varbox' or 'median' (method='native' uses Aseprite ColorQuantization).");
      }
      if (method === "native") {
        const body = `
${luaOpen(file)}
app.activeSprite = spr
if spr.colorMode ~= ColorMode.RGB then error("extract_palette requires RGB mode; convert with set_color_mode first") end
app.transaction(function()
  app.command.ColorQuantization{ui=false, maxColors=${maxColors}, withAlpha=${args.with_alpha ? "true" : "false"}}
end)
local p = get_palette(spr)
local colors = {}
for i = 0, #p - 1 do
  local c = p:getColor(i)
  colors[#colors + 1] = string.format("#%02x%02x%02x", c.red, c.green, c.blue)
end
save(spr)
ok_result({ colors = colors, count = #colors })
`;
        return bodyResult(ctx, body, { mutating: true });
      }

      const space = args.space ?? "oklab";
      const snap = args.snap_to_source !== false;
      const kmeans = args.kmeans ?? 6;
      const layerLua = args.layer !== undefined ? `"${luaEscape(args.layer)}"` : "nil";
      const frameLua = args.frame !== undefined ? String(args.frame) : "nil";
      const body = `
${luaOpen(file)}
app.activeSprite = spr
if spr.colorMode ~= ColorMode.RGB then error("extract_palette requires RGB mode; convert with set_color_mode first") end
local layerName = ${layerLua}
local frameIdx = ${frameLua}
local l
if layerName then
  l = find_layer(spr, layerName)
  if not l then error("Layer not found: " .. layerName) end
  if l.isGroup then error("Layer is a group (holds no cels): " .. layerName) end
else
  l = app.activeLayer or spr.layers[#spr.layers]
  if l and l.isGroup then
    l = nil
    local function firstImage(ls)
      for i = #ls, 1, -1 do
        local c = ls[i]
        if c.isGroup then firstImage(c.layers) elseif not c.isTilemap then l = c return end
        if l then return end
      end
    end
    firstImage(spr.layers)
  end
  if not l then error("No image layer found to sample; pass layer explicitly") end
end
local frameNumber = frameIdx or (app.activeFrame and app.activeFrame.frameNumber) or 1
if frameNumber < 1 or frameNumber > #spr.frames then error("Frame out of range: " .. tostring(frameNumber)) end
local cel = l:cel(spr.frames[frameNumber])
if not cel and not frameIdx then
  -- Default (no explicit frame): fall back to the layer's first cel and report which frame was sampled.
  for fi, fr in ipairs(spr.frames) do
    local c0 = l:cel(fr)
    if c0 then cel = c0 frameNumber = fi break end
  end
end
if not cel then error("Layer has no cel at frame " .. frameNumber .. ": " .. l.name) end
if not cel.image or cel.image.colorMode ~= ColorMode.RGB then error("extract_palette varbox/median requires an RGB cel image on the target layer (layer=" .. l.name .. ", frame=" .. frameNumber .. ")") end
local res = fxd.extract_palette(cel.image, ${maxColors}, {
  method = "${luaEscape(method)}", space = "${luaEscape(space)}",
  snapToSource = ${snap}, kmeans = ${kmeans}
})
if #res.colors == 0 then error("extract_palette: sampled image has no opaque pixels to extract") end
app.transaction(function()
  local pal = Palette(#res.colors)
  for i = 1, #res.colors do
    local c = res.colors[i]
    pal:setColor(i - 1, Color{ r = c.r, g = c.g, b = c.b, a = c.a })
  end
  spr:setPalette(pal)
end)
local colors = {}
for i = 1, #res.colors do
  local c = res.colors[i]
  colors[#colors + 1] = string.format("#%02x%02x%02x", c.r, c.g, c.b)
end
save(spr)
ok_result({ colors = colors, count = #colors, counts = res.counts, method = "${luaEscape(method)}", layer = l.name, frame = frameNumber })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "pixelize_image",
    description:
      "Deterministic photo / render-to-pixel pipeline (game-fx G7 C++ fxd.pixelize_photo kernel, pure linear chain, never mutates the input file). " +
      "Golden stage order: (1) CIELAB L* contrast + CLAHE (clipLimit clamped <= 2) -> (2) edge-preserving Kuwahara pre-smoothing before downscaling -> " +
      "(3) OKLCh saturation boost with gamutMapOklch (fixed L, hue) -> (4) source-resolution DoG structural edge mask (max-pooled to target grid) -> " +
      "(5) pixelate (mode/kcentroid/median/box/nearest) -> (6) palette quantize in OkLab with pipeline-local lweight=0.35 -> (7) despeckle -> " +
      "(8) Selout dark-side selective outline (darkens only edge pixels that touch a brighter neighbor, snapping to a deeper same-hue palette ramp entry " +
      "instead of pure black, with an anti-speckle guard so Selout never spawns area<=2 specks). Despeckle runs up to despeckle_passes passes to convergence; " +
      "an optional despeckle_polish pass after Selout removes bridge-cut islands (appends 'despeckle_polish' to stages when it changes pixels). " +
      "Center-crops to target aspect ratio by default (fit='crop', never stretches pixel cells non-uniformly). Output non-transparent colors are strictly a " +
      "subset of the effective palette P and 100% reproducible for fixed inputs. Writes a 1x PNG plus an integer NEAREST-enlarged preview PNG (zero interpolation). " +
      "Palette can be locked via palette (hex array), palette_preset (e.g. 'dawnbringer16', 'pico8', 'endesga32'), or auto-extracted with max_colors via varbox.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: z.string().describe("Input image path: PNG, .aseprite, or any format Aseprite can open (first frame composite, or specified layer/frame)"),
      layer: z.string().optional().describe("Optional non-group layer name to sample instead of the composite frame"),
      frame: frameArg.describe("1-based frame index to sample (default 1)"),
      width: z.number().int().min(1).max(2048).default(64).describe("Target pixel-art grid width gw in pixels (1-2048, default 64; portraits 32-48, characters 64-96, scenes 128-240)"),
      height: z.number().int().min(1).max(2048).default(64).describe("Target pixel-art grid height gh in pixels (1-2048, default 64)"),
      fit: z.enum(["crop", "stretch"]).default("crop").describe("Aspect-ratio handling when input aspect != width/height: 'crop' (default, center-crop to target aspect, square pixel cells) or 'stretch'"),
      output: z.string().optional().describe("Output 1x PNG path (default: '<input_stem>_pixel.png' in the input directory; must end in .png and must not equal input)"),
      preview: z.string().optional().describe("Output NEAREST-enlarged preview PNG path (default: '<input_stem>_pixel_preview_x<scale>.png')"),
      preview_scale: z.number().int().min(1).max(16).default(4).describe("Integer NEAREST scale factor for the preview PNG (1-16, default 4; 1 writes an identical 1x copy)"),
      palette: z.array(z.string()).min(1).max(1024).optional().describe("Explicit palette P as hex strings '#rrggbb' or '#rrggbbaa' (overrides palette_preset and max_colors)"),
      palette_preset: z.string().optional().describe("Built-in palette preset key (case-insensitive): gameboy, monochrome, grayscale_4, cga, pico8, c64, dawnbringer16, dawnbringer32, endesga32, sweetie16 (overrides max_colors)"),
      max_colors: z.number().int().min(1).max(256).default(16).describe("Palette size to auto-extract with varbox when neither palette nor palette_preset is given (1-256, default 16)"),
      extract_method: z.enum(["varbox", "median"]).default("varbox").describe("Auto palette extraction method (default 'varbox' variance-reduction box; 'median' classic median-cut baseline)"),
      adjust: z.boolean().default(true).describe("Enable stage 1 global contrast + optional CIELAB L* CLAHE pre-adjustment (default true)"),
      contrast: z.number().min(-0.9).max(2).default(0.05).describe("Stage 1 global L* contrast gain offset (default 0.05, benchmark-tuned)"),
      clip_limit: z.number().min(0).max(2).default(0).describe("Stage 1 CLAHE clipLimit on L* histograms (0-2, default 0 = local CLAHE off so skin/window tones do not blotch; pass 1.5-1.6 to enable local CDF)"),
      adjust_tiles: z.number().int().min(1).max(64).default(8).describe("Stage 1 CLAHE tile count per axis (1-64, default 8; used when clip_limit > 0)"),
      kuwahara: z.boolean().default(true).describe("Enable stage 2 Kuwahara edge-preserving pre-smoothing (default true)"),
      kuwahara_radius: z.number().int().min(0).max(32).default(4).describe("Stage 2 Kuwahara quadrant radius (default 4 benchmark-tuned; 0 = auto clamp(round(minDim/(min(gw,gh)*3)), 2, 8))"),
      kuwahara_mode: z.enum(["classic", "generalized"]).default("classic").describe("Stage 2 Kuwahara variant: 'classic' (min-variance quadrant mean) or 'generalized' (weighted)"),
      kuwahara_sharpness: z.number().min(0.05).max(4).default(1.0).describe("Stage 2 generalized Kuwahara exponent q in 0.05-4 (default 1.0; ignored in classic mode)"),
      saturation: z.boolean().default(true).describe("Enable stage 3 OKLCh saturation boost + gamut mapping (default true)"),
      sat_boost: z.number().min(-0.5).max(2).default(0.15).describe("Stage 3 OKLCh chroma boost ratio (default 0.15 = +15%, mapped into sRGB at fixed L and hue)"),
      edge: z.boolean().default(true).describe("Enable stage 4 DoG edge mask computation (also used by Selout; default true)"),
      dog_sigma: z.number().min(0.1).max(20).default(1.2).describe("Stage 4 Difference-of-Gaussians base sigma in source pixels (default 1.2)"),
      dog_ratio: z.number().min(1.05).max(10).default(1.6).describe("Stage 4 DoG sigma2/sigma1 ratio (1.05-10, default 1.6)"),
      dog_threshold: z.number().min(0).max(1).default(0.5).describe("Stage 8 Selout minimum DoG mask strength in 0-1 (default 0.50, benchmark-tuned to skip skin/eye interiors)"),
      pixel_mode: z.enum(["mode", "kcentroid", "median", "box", "nearest"]).default("kcentroid")
        .describe("Stage 5 downsample representative color: 'kcentroid' (default, cluster centroid snapped to source color; preserves tonal ramps and eyes better than mode), 'mode' (2-means cluster vote), 'median', 'box', 'nearest'"),
      quantize: z.boolean().default(true).describe("Enable stage 6 palette snapping (default true; palette P is still returned and Selout uses it)"),
      space: z.enum(["oklab", "rgb", "ciede2000"]).default("oklab").describe("Stage 6 palette matching color space (default 'oklab'; 'ciede2000' uses 16-color OkLab shortlist)"),
      dither: z.enum(["nearest", "bayer", "diffuse", "riemersma"]).default("nearest").describe("Stage 6 dither mode: 'nearest' (default, cleanest for art look) or bayer/diffuse/riemersma"),
      amount: z.number().min(0).max(255).default(64).describe("Stage 6 Bayer perturbation strength in 0-255 (default 64; 25%-60% = 64-150 for illustration)"),
      bayer_size: z.number().int().min(2).max(8).default(4).describe("Stage 6 Bayer matrix size: 2, 4, or 8 (default 4)"),
      lweight: z.number().min(0).max(8).default(1.2).describe("Stage 6 OkLab lightness L^2 weight for space='oklab' (default 1.2 pipeline-local so lightness is preserved and hues do not swap ramps; does not change map_palette default 1.0)"),
      despeckle: z.boolean().default(true).describe("Enable stage 7 isolated cluster cleanup (default true; replacement colors only from neighbors, palette preserved)"),
      min_area: z.number().int().min(1).max(1024).default(3).describe("Stage 7 connected components with area strictly below min_area are cleaned (default 3 removes area 1 and 2 speckles)"),
      connectivity_8: z.boolean().default(false).describe("Stage 7 component connectivity: false (default 4-connectivity) or true (8-connectivity)"),
      keep_sharp_corners: z.boolean().default(true).describe("Stage 7 protect 45-degree 1px diagonal strokes and sharp tips (default true)"),
      despeckle_passes: z.number().int().min(1).max(8).default(2).describe("Stage 7 max fixed-point despeckle passes (1-8, default 2; balances speck removal vs posterization of small features)"),
      despeckle_polish: z.boolean().default(true).describe("After stage 8 Selout, run an optional despeckle polish (max 2 passes) to remove bridge-cut islands isolated by Selout strokes (default true; requires despeckle=true)"),
      selout: z.boolean().default(true).describe("Enable stage 8 Selout selective outline (default true; requires edge=true)"),
      selout_step_l: z.number().min(0.01).max(0.5).default(0.06).describe("Stage 8 Selout target OkLab lightness drop stepL (default 0.06)"),
      selout_min_contrast: z.number().min(0).max(0.5).default(0.08).describe("Stage 8 minimum OkLab L difference of a brighter 4-neighbor to qualify as dark side (default 0.08)"),
      selout_max_delta_e: z.number().min(0.01).max(2).default(0.24).describe("Stage 8 maximum OkLab delta-E from source pixel to candidate darker palette color (default 0.24, prevents hue jumps to black)"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const frame = args.frame ?? 1;
      const gw = args.width ?? 64;
      const gh = args.height ?? 64;
      const previewScale = args.preview_scale ?? 4;
      const normIn = file.replace(/\\/g, "/");
      const slash = normIn.lastIndexOf("/");
      const dirPart = slash >= 0 ? normIn.slice(0, slash + 1) : "";
      const fileName = slash >= 0 ? normIn.slice(slash + 1) : normIn;
      const dot = fileName.lastIndexOf(".");
      const stem = dot > 0 ? fileName.slice(0, dot) : fileName;

      const outAbs = resolveUserPath(args.output ?? `${dirPart}${stem}_pixel.png`);
      const prevAbs = resolveUserPath(args.preview ?? `${dirPart}${stem}_pixel_preview_x${previewScale}.png`);
      if (!outAbs.toLowerCase().endsWith(".png") || !prevAbs.toLowerCase().endsWith(".png")) {
        return fail("pixelize_image writes PNG files only; output and preview paths must end in .png");
      }
      const keyIn = normIn.toLowerCase();
      if (outAbs.replace(/\\/g, "/").toLowerCase() === keyIn || prevAbs.replace(/\\/g, "/").toLowerCase() === keyIn) {
        return fail("pixelize_image never overwrites its input file; choose a different output path");
      }
      if (outAbs === prevAbs) {
        return fail("pixelize_image output and preview paths must be different");
      }

      let hexPalette: string[] | undefined = args.palette;
      if (hexPalette !== undefined && (!Array.isArray(hexPalette) || hexPalette.some((h) => typeof h !== "string"))) {
        return fail("pixelize_image: palette must be an array of hex strings");
      }
      if (args.palette_preset !== undefined) {
        if (hexPalette !== undefined) return fail("pixelize_image: pass either palette or palette_preset, not both");
        const presetKey = args.palette_preset.toLowerCase();
        const presetColors = PALETTE_PRESETS[presetKey];
        if (!presetColors) {
          return fail(`Unknown palette preset '${args.palette_preset}'`, [`Available: ${Object.keys(PALETTE_PRESETS).join(", ")}`]);
        }
        hexPalette = presetColors;
      }

      let paletteLua = "{}";
      if (hexPalette !== undefined) {
        const packed: string[] = [];
        for (const hx of hexPalette) {
          const p = hexColorToPackedInt(hx);
          if (p === null) return fail(`Invalid palette hex color '${hx}' (expected #rrggbb or #rrggbbaa)`);
          packed.push(String(p));
        }
        paletteLua = `{ ${packed.join(", ")} }`;
      }

      const layerName = args.layer ?? "";
      const optsLua = [
        `gw = ${gw}`, `gh = ${gh}`, `fit = "${luaEscape(args.fit ?? "crop")}"`,
        `adjust = ${args.adjust !== false ? "true" : "false"}`, `contrast = ${args.contrast ?? 0.05}`,
        `clipLimit = ${args.clip_limit ?? 0}`, `adjustTiles = ${args.adjust_tiles ?? 8}`,
        `kuwahara = ${args.kuwahara !== false ? "true" : "false"}`, `kuwaharaRadius = ${args.kuwahara_radius ?? 4}`,
        `kuwaharaMode = "${luaEscape(args.kuwahara_mode ?? "classic")}"`, `kuwaharaSharpness = ${args.kuwahara_sharpness ?? 1}`,
        `saturation = ${args.saturation !== false ? "true" : "false"}`, `satBoost = ${args.sat_boost ?? 0.15}`,
        `edge = ${args.edge !== false ? "true" : "false"}`, `dogSigma = ${args.dog_sigma ?? 1.2}`,
        `dogRatio = ${args.dog_ratio ?? 1.6}`, `dogThreshold = ${args.dog_threshold ?? 0.5}`,
        `pixelMode = "${luaEscape(args.pixel_mode ?? "kcentroid")}"`,
        `palette = ${paletteLua}`, `maxColors = ${args.max_colors ?? 16}`,
        `extractMethod = "${luaEscape(args.extract_method ?? "varbox")}"`,
        `quantize = ${args.quantize !== false ? "true" : "false"}`, `space = "${luaEscape(args.space ?? "oklab")}"`,
        `dither = "${luaEscape(args.dither ?? "nearest")}"`, `amount = ${args.amount ?? 64}`,
        `bayerSize = ${args.bayer_size ?? 4}`, `lweight = ${args.lweight ?? 1.2}`,
        `despeckle = ${args.despeckle !== false ? "true" : "false"}`, `minArea = ${args.min_area ?? 3}`,
        `connectivity8 = ${args.connectivity_8 === true ? "true" : "false"}`, `keepSharpCorners = ${args.keep_sharp_corners !== false ? "true" : "false"}`,
        `despecklePasses = ${args.despeckle_passes ?? 2}`, `despecklePolish = ${args.despeckle_polish !== false ? "true" : "false"}`,
        `selout = ${args.selout !== false ? "true" : "false"}`, `seloutStepL = ${args.selout_step_l ?? 0.06}`,
        `seloutMinContrast = ${args.selout_min_contrast ?? 0.08}`, `seloutMaxDeltaE = ${args.selout_max_delta_e ?? 0.24}`,
      ].join(", ");

      const body = `
${luaOpen(file)}
if type(fxd) ~= "table" or type(fxd.pixelize_photo) ~= "function" then
  error("pixelize_image requires the game-fx kernel (fxd.pixelize_photo not found)")
end
if ${frame} < 1 or ${frame} > #spr.frames then error("Frame out of range: ${frame}") end
app.activeFrame = spr.frames[${frame}]
local rgbIn
if ${layerName ? `true` : `false`} then
  local layer = find_layer(spr, "${luaEscape(layerName)}")
  if not layer then error("Layer not found: ${luaEscape(layerName)}") end
  if layer.isGroup then error("Cannot sample a group layer; omit layer to composite") end
  local cel = layer:cel(spr.frames[${frame}])
  if not cel or not cel.image then error("Layer has no cel image on frame ${frame}") end
  local sw, sh = cel.image.width, cel.image.height
  local layImg = Image(sw, sh, ColorMode.RGB)
  for y = 0, sh - 1 do
    for x = 0, sw - 1 do
      local r, g, b, a = pixel_rgba(spr, cel.image:getPixel(x, y))
      if r then layImg:putPixel(x, y, app.pixelColor.rgba(r, g, b, a or 255)) end
    end
  end
  rgbIn = layImg
else
  local baseImg = Image(spr.width, spr.height, ColorMode.RGB)
  baseImg:drawSprite(spr, ${frame})
  local convImg = Image(spr.width, spr.height, ColorMode.RGB)
  for y = 0, spr.height - 1 do
    for x = 0, spr.width - 1 do
      local r, g, b, a = pixel_rgba(spr, baseImg:getPixel(x, y))
      if r then convImg:putPixel(x, y, app.pixelColor.rgba(r, g, b, a or 255)) end
    end
  end
  rgbIn = convImg
end

local res = fxd.pixelize_photo(rgbIn, { ${optsLua} })
local outImg = res.image
local outPath = "${luaPath(outAbs)}"
local prevPath = "${luaPath(prevAbs)}"
local okSave = outImg:saveAs(outPath)
if not okSave or not app.fs.isFile(outPath) then error("Failed to write 1x PNG: " .. outPath) end

local scale = ${previewScale}
local prevImg = Image(res.width * scale, res.height * scale, ColorMode.RGB)
for y = 0, res.height - 1 do
  for x = 0, res.width - 1 do
    local v = outImg:getPixel(x, y)
    for dy = 0, scale - 1 do
      for dx = 0, scale - 1 do
        prevImg:putPixel(x * scale + dx, y * scale + dy, v)
      end
    end
  end
end
local okPrev = prevImg:saveAs(prevPath)
if not okPrev or not app.fs.isFile(prevPath) then error("Failed to write preview PNG: " .. prevPath) end

local palHex = {}
for i = 1, #res.palette do
  local c = res.palette[i]
  palHex[#palHex + 1] = string.format("#%02x%02x%02x", c.r, c.g, c.b)
end

-- Count exact output color usage; verify subset of P and collect sorted used colors.
local freq, subsetOk = {}, true
for y = 0, res.height - 1 do
  for x = 0, res.width - 1 do
    local v = outImg:getPixel(x, y)
    local a = app.pixelColor.rgbaA(v)
    if a >= 128 then
      local rgbKey = app.pixelColor.rgba(app.pixelColor.rgbaR(v), app.pixelColor.rgbaG(v), app.pixelColor.rgbaB(v), 255)
      freq[rgbKey] = (freq[rgbKey] or 0) + 1
      local inP = false
      for j = 1, #res.palette do
        local palItem = res.palette[j]
        if palItem.r == app.pixelColor.rgbaR(v) and palItem.g == app.pixelColor.rgbaG(v) and palItem.b == app.pixelColor.rgbaB(v) then
          inP = true
          break
        end
      end
      if not inP then subsetOk = false end
    end
  end
end
local keys = {}
for k in pairs(freq) do keys[#keys + 1] = k end
table.sort(keys, function(x, y)
  if freq[x] ~= freq[y] then return freq[x] > freq[y] end
  return x < y
end)
local usedColors = {}
for i = 1, #keys do
  local k = keys[i]
  usedColors[#usedColors + 1] = string.format("#%02x%02x%02x", app.pixelColor.rgbaR(k), app.pixelColor.rgbaG(k), app.pixelColor.rgbaB(k))
end

ok_result({
  width = res.width, height = res.height,
  output = "${luaPath(outAbs)}", preview = "${luaPath(prevAbs)}", previewScale = scale,
  palette = palHex, paletteSize = #palHex, usedColors = usedColors, usedCount = #usedColors,
  paletteSubsetOk = subsetOk,
  crop = { x = res.cropX, y = res.cropY, w = res.cropW, h = res.cropH },
  radiusUsed = res.radiusUsed, stages = res.stages,
  speckBefore = res.speckBefore, speckAfter = res.speckAfter,
  finalSpeck4 = res.finalSpeck4, finalSpeck8 = res.finalSpeck8,
})
`;
      return bodyResult(ctx, body, { mutating: false, preserveActive: true });
    },
  },
];

// Built-in convolution-matrix resource names (Aseprite data/convmatr.def),
// ported from diivi/aseprite-mcp native_fx.py (MIT).
const CONVOLUTION_MATRICES = new Set([
  "brightness", "contrast", "negative",
  "blur-3x3", "blur-3x3-hard", "blur-5x5", "blur-7x7", "blur-9x9", "blur-17x17",
  "blur-5x3-left", "blur-17x3-left", "blur-3x17-top",
  "blur-5x5-diagonal(\\)", "blur-5x5-diagonal(/)",
  "sharpen-3x3", "sharpen-5x5", "sharpen-7x7",
  "edges-find", "edges-find-horizontal", "edges-find-vertical",
  "misc-contour", "misc-texturize", "misc-emboss", "misc-marmolize",
  "misc-rock", "misc-rock-edges",
  "drunk-3x3_x", "drunk-3x3_+", "drunk-5x5_x", "drunk-5x5_+",
  "drunk-7x7_x", "drunk-7x7_+", "drunk-9x9_x", "drunk-9x9_+",
  "drunk-17x17_x", "drunk-17x17_+", "drunk-17x17_o",
  "outline-transparent-layer-(cross)", "outline-transparent-layer-(square)",
]);
