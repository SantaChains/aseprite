import { z } from "zod";
import { luaColor, luaEscape } from "../core/security.js";
import { bodyResult, fail, json, type ToolDef } from "./registry.js";
import { luaOpen, spritePath } from "./common.js";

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
app.activeLayer = target` : ""}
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
ok_result(${result})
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
  ok_result({ changed = changed, width = w, height = h, frame = ${frame} })
else
  ok_result({ changed = 0, skipped = true, frame = ${frame} })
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
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const method = args.method ?? "native";
      const maxColors = args.max_colors ?? 16;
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
      const body = `
${luaOpen(file)}
app.activeSprite = spr
if spr.colorMode ~= ColorMode.RGB then error("extract_palette requires RGB mode; convert with set_color_mode first") end
local l = app.activeLayer or spr.layers[#spr.layers]
local cel = app.activeCel
if not cel or cel.layer ~= l then cel = l:cel(app.activeFrame) end
if not cel then
  local anyCel = nil
  for _, f in ipairs(spr.frames) do local c0 = l:cel(f) if c0 then anyCel = c0 break end end
  cel = anyCel
end
if not cel or not cel.image or cel.image.colorMode ~= ColorMode.RGB then error("extract_palette varbox/median requires an RGB cel image on the target layer") end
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
ok_result({ colors = colors, count = #colors, counts = res.counts, method = "${luaEscape(method)}" })
`;
      return bodyResult(ctx, body, { mutating: true });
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
