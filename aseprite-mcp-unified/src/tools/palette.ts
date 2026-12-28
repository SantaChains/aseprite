import { z } from "zod";
import { rampColors, hexToRgba } from "../core/color.js";
import { PALETTE_PRESETS, fetchLospec } from "../core/palettes.js";
import { luaColor, luaEscape } from "../core/security.js";
import { bodyResult, fail, json, type ToolDef } from "./registry.js";
import { luaOpen, spritePath } from "./common.js";

const fileArg = z.string().describe("Sprite .aseprite file path");

// Shared Lua tail: resize the sprite palette and fill it with hex colors.
// extraResult appends extra ok_result fields (e.g. preset name).
function applyPaletteLua(file: string, colors: string[], extraResult = ""): string {
  const sets = colors.map((c, i) => `p:setColor(${i}, ${luaColor(c)})`).join("\n");
  return `
${luaOpen(file)}
local p = get_palette(spr)
p:resize(${colors.length})
${sets}
spr:setPalette(p)
save(spr)
ok_result({ size = ${colors.length}${extraResult} })
`;
}

export const paletteTools: ToolDef[] = [
  {
    name: "get_palette",
    description: "Read the sprite palette as a list of hex colors.",
    schema: { file: fileArg },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
local p = get_palette(spr)
local out = {}
for i = 0, #p - 1 do local c = p:getColor(i); out[#out + 1] = string.format("#%02x%02x%02x%02x", c.red, c.green, c.blue, c.alpha) end
ok_result({ palette = out, size = #p })
`;
      return bodyResult(ctx, body);
    },
  },
  {
    name: "set_palette",
    description: "Replace the sprite palette with a list of hex colors.",
    schema: { file: fileArg, colors: z.array(z.string()).min(1) },
    handler: async (args, ctx) => {
      return bodyResult(ctx, applyPaletteLua(spritePath(args.file), args.colors as string[]), { mutating: true });
    },
  },
  {
    name: "lospec_import",
    domain: "palette_ext",
    description:
      "Import a palette from lospec.com by slug or palette-list URL (e.g. 'ender-16' or " +
      "'https://lospec.com/palette-list/ender-16'). Returns the hex colors; with `file`, also " +
      "applies the palette to that sprite. Requires network access to lospec.com.",
    schema: {
      palette: z.string().min(1).describe("Lospec palette slug or full palette-list URL"),
      file: z.string().optional().describe("Optional sprite to receive the palette"),
    },
    handler: async (args, ctx) => {
      let pal;
      try {
        pal = await fetchLospec(args.palette);
      } catch (err) {
        return fail(`Lospec import failed: ${(err as Error).message}`, [
          "Check the slug exists at lospec.com/palette-list",
          "Network access to lospec.com is required (10s timeout)",
        ]);
      }
      if (!args.file) return json({ slug: pal.slug, name: pal.name, author: pal.author, colors: pal.colors });
      const r = await ctx.backend.exec(applyPaletteLua(spritePath(args.file), pal.colors), { mutating: true });
      if (!r.ok) return fail(r.error ?? "palette application failed");
      return json({ slug: pal.slug, name: pal.name, author: pal.author, colors: pal.colors, applied_to: args.file, size: pal.colors.length });
    },
  },
  {
    name: "color_ramp",
    domain: "palette_ext",
    description:
      "Generate a hue-shifted shading ramp (dark -> light, base in the middle) in perceptually uniform OKLCH. " +
      "Shadows shift toward cool violet, highlights toward warm yellow. Returns hex colors; optionally set as the sprite palette.",
    schema: {
      base: z.string().describe("Base hex color"),
      steps: z.number().int().min(1).max(16).default(5),
      shift: z.number().min(0).max(60).default(20).describe("Max hue shift in degrees"),
      file: z.string().optional().describe("Optional sprite to receive the ramp as its palette"),
    },
    handler: async (args, ctx) => {
      const ramp = rampColors(args.base, args.steps ?? 5, args.shift ?? 20);
      if (!args.file) return json({ ramp });
      const r = await bodyResult(ctx, applyPaletteLua(spritePath(args.file), ramp), { mutating: true });
      return r.isError ? r : json({ ramp, appliedTo: args.file });
    },
  },
  {
    name: "list_palette_presets",
    domain: "palette_ext",
    description: "List the built-in retro palette presets with their colors (pico8, sweetie16, endesga32, gameboy, c64, dawnbringer16/32, ...).",
    schema: {},
    handler: async () => json(PALETTE_PRESETS),
  },
  {
    name: "apply_palette_preset",
    domain: "palette_ext",
    description:
      "Set the sprite palette to a built-in preset. Only the palette changes; " +
      "existing pixels keep their colors — run quantize_palette afterwards to snap them.",
    schema: { file: fileArg, preset: z.string().describe("Preset name from list_palette_presets") },
    handler: async (args, ctx) => {
      const colors = PALETTE_PRESETS[args.preset.toLowerCase()];
      if (!colors) {
        return fail(`Unknown preset '${args.preset}'`, [`Available: ${Object.keys(PALETTE_PRESETS).join(", ")}`]);
      }
      const file = spritePath(args.file);
      const body = applyPaletteLua(file, colors, `, preset = "${luaEscape(args.preset.toLowerCase())}"`);
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "quantize_palette",
    domain: "palette_ext",
    description:
      "Snap every opaque pixel to the nearest palette color (squared RGB distance). " +
      "Run after apply_palette_preset or set_palette to make existing art conform to the palette.",
    schema: {
      file: fileArg,
      layer: z.string().optional().describe("Layer to quantize (default: all image layers)"),
      start_frame: z.number().int().min(1).default(1),
      end_frame: z.number().int().min(1).optional().describe("Default: last frame"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
local pal = get_palette(spr)
local colors = {}
for i = 0, #pal - 1 do
  local c = pal:getColor(i)
  colors[#colors + 1] = { c.red, c.green, c.blue }
end
local function nearest(r, g, b)
  local best, bestD = 0, math.huge
  for i, c in ipairs(colors) do
    local dr, dg, db = r - c[1], g - c[2], b - c[3]
    local d = dr * dr + dg * dg + db * db
    if d < bestD then best, bestD = i - 1, d end
  end
  return best
end
local from = ${args.start_frame}
local to = ${args.end_frame ?? "#spr.frames"}
if from < 1 or to > #spr.frames or from > to then error("Frame range out of bounds") end
local layers = {}
${args.layer ? `local l = find_layer(spr, "${luaEscape(args.layer)}")
if not l then error("Layer not found: ${luaEscape(args.layer)}") end
layers[1] = l` : `for _, l in ipairs(spr.layers) do
  if l.isImage then layers[#layers + 1] = l end
end`}
local count = 0
app.transaction(function()
  for _, layer in ipairs(layers) do
    for fi = from, to do
      local cel = layer:cel(spr.frames[fi])
      if cel then
        local img, commit = cel_img(cel)
        local cache = {}
        for y = 0, img.height - 1 do
          for x = 0, img.width - 1 do
            local v = img:getPixel(x, y)
            local r, g, b, a = pixel_rgba(spr, v)
            if r then
              local idx = nearest(r, g, b)
              local c = pal:getColor(idx)
              local nv = pixel_value(spr, Color{ r = c.red, g = c.green, b = c.blue, a = a }, cache)
              if nv ~= v then img:putPixel(x, y, nv); count = count + 1 end
            end
          end
        end
        commit()
      end
    end
  end
end)
save(spr)
ok_result({ changed = count, layers = #layers, frames = to - from + 1 })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "remap_colors",
    domain: "palette_ext",
    description:
      "Replace specific colors in a layer across a frame range with explicit from -> to mappings.",
    schema: {
      file: fileArg,
      layer: z.string().describe("Layer name"),
      mappings: z.array(z.object({ from: z.string(), to: z.string() })).min(1),
      start_frame: z.number().int().min(1).default(1),
      end_frame: z.number().int().min(1).optional().describe("Default: last frame"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const pairs = (args.mappings as { from: string; to: string }[])
        .map((m) => `{ ${luaColor(m.from)}, ${luaColor(m.to)} }`)
        .join(", ");
      const body = `
${luaOpen(file)}
local layer = find_layer(spr, "${luaEscape(args.layer)}")
if not layer then error("Layer not found: ${luaEscape(args.layer)}") end
local map = { ${pairs} }
local from = ${args.start_frame}
local to = ${args.end_frame ?? "#spr.frames"}
if from < 1 or to > #spr.frames or from > to then error("Frame range out of bounds") end
local count = 0
app.transaction(function()
  for fi = from, to do
    local cel = layer:cel(spr.frames[fi])
    if cel then
      local img, commit = cel_img(cel)
      local cache = {}
      for y = 0, img.height - 1 do
        for x = 0, img.width - 1 do
          local v = img:getPixel(x, y)
          local r, g, b, a = pixel_rgba(spr, v)
          if r then
            for _, m in ipairs(map) do
              if r == m[1].red and g == m[1].green and b == m[1].blue then
                local nv = pixel_value(spr, Color{ r = m[2].red, g = m[2].green, b = m[2].blue, a = a }, cache)
                if nv ~= v then img:putPixel(x, y, nv); count = count + 1 end
                break
              end
            end
          end
        end
      end
      commit()
    end
  end
end)
save(spr)
ok_result({ changed = count, mappings = ${args.mappings.length} })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "set_color_mode",
    domain: "palette_ext",
    description: "Convert the sprite's color mode: 'rgb', 'grayscale', or 'indexed'.",
    schema: { file: fileArg, mode: z.enum(["rgb", "grayscale", "indexed"]) },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
app.command.ChangePixelFormat { format = "${args.mode}" }
save(spr)
ok_result({ mode = "${args.mode}" })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "sort_palette",
    domain: "palette_ext",
    description:
      "Sort the sprite palette. In RGB mode this is cosmetic reordering; in INDEXED mode pass remap_pixels=true " +
      "to rewrite cel pixel indices so the artwork keeps its appearance after the reorder.",
    schema: {
      file: fileArg,
      by: z.enum(["lightness", "hue", "saturation", "luminance", "rgb"]).default("lightness"),
      reverse: z.boolean().default(false),
      remap_pixels: z.boolean().default(true),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const keyLua = ({
        // HSL lightness (max+min)/2, matching the key name; (r+g+b)/3 would
        // rank pure blue equal to mid-gray.
        lightness: "(math.max(r, g, b) + math.min(r, g, b)) / 2",
        hue: "hue",
        saturation: "sat",
        luminance: "0.299 * r + 0.587 * g + 0.114 * b",
        rgb: "r * 65536 + g * 256 + b",
      } as Record<string, string>)[String(args.by ?? "lightness")];
      const body = `
${luaOpen(file)}
local p = get_palette(spr)
local n = #p
local cols = {}
for i = 0, n - 1 do
  local c = p:getColor(i)
  local r, g, b = c.red, c.green, c.blue
  local mx, mn = math.max(r, g, b), math.min(r, g, b)
  local sat = mx == mn and 0 or (mx - mn) / mx
  local hue = 0
  if mx ~= mn then
    local d = mx - mn
    if mx == r then hue = ((g - b) / d) % 6
    elseif mx == g then hue = (b - r) / d + 2
    else hue = (r - g) / d + 4 end
    hue = hue * 60
  end
  cols[#cols + 1] = { i = i, r = r, g = g, b = b, a = c.alpha, sat = sat, hue = hue, key = ${keyLua} }
end
table.sort(cols, function(a, b)
  if a.key == b.key then return a.i < b.i end
  local lt = a.key < b.key
  return ${args.reverse ? "not lt" : "lt"}
end)
app.transaction(function()
  for j = 0, n - 1 do
    local c = cols[j + 1]
    p:setColor(j, Color{ r = c.r, g = c.g, b = c.b, a = c.a })
  end
  spr:setPalette(p)
end)
local remapped = 0
if spr.colorMode == ColorMode.INDEXED and ${args.remap_pixels ? "true" : "false"} then
  local old2new = {}
  for new_i = 0, n - 1 do old2new[cols[new_i + 1].i] = new_i end
  app.transaction(function()
    for _, layer in ipairs(spr.layers) do
      for _, frame in ipairs(spr.frames) do
        local cel = layer:cel(frame)
        if cel and not layer.isTilemap then
          local img = Image(cel.image)
          for y = 0, img.height - 1 do
            for x = 0, img.width - 1 do
              local v = img:getPixel(x, y)
              if v >= 0 and v < n then
                img:putPixel(x, y, old2new[v])
                remapped = remapped + 1
              end
            end
          end
          cel.image = img
        end
      end
    end
    -- Follow the transparent index to its new slot, or pre-sort transparent
    -- pixels turn into solid color after remapping.
    if old2new[spr.transparentColor] ~= nil then
      spr.transparentColor = old2new[spr.transparentColor]
    end
  end)
end
save(spr)
ok_result({ size = n, by = "${args.by}", reversed = ${args.reverse ? "true" : "false"}, remapped_pixels = remapped })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
];