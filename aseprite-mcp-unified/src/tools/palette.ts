import { z } from "zod";
import { rampColors } from "../core/color.js";
import { PALETTE_PRESETS, fetchLospec } from "../core/palettes.js";
import { luaColor, luaEscape } from "../core/security.js";
import { bodyResult, fail, json, type ToolDef } from "./registry.js";
import { luaOpen, spritePath } from "./common.js";

const fileArg = z.string().describe("Sprite .aseprite file path");

// Shared Lua tail: resize the sprite palette and fill it with hex colors.
// extraResult appends extra ok_result fields (e.g. preset name).
function applyPaletteLua(file: string, colors: string[], extraResult = "", transparentIndex?: number): string {
  const sets = colors.map((c, i) => `p:setColor(${i}, ${luaColor(c)})`).join("\n");
  // transparentIndex only exists on INDEXED sprites; on RGB/GRAY the assignment
  // would be a silent no-op, so it is guarded and reported as a warning.
  const setTcol = transparentIndex !== undefined
    ? `if spr.colorMode == ColorMode.INDEXED then\n  spr.transparentColor = ${transparentIndex}\nend\n`
    : "";
  const warnIgnored = transparentIndex !== undefined
    ? `if spr.colorMode ~= ColorMode.INDEXED then\n  warn = "transparentIndex ignored: only INDEXED sprites have a transparent palette slot"\nend\n`
    : "";
  return `
${luaOpen(file)}
local p = get_palette(spr)
local __old_size = #p
local __oob = 0
app.transaction(function()
  p:resize(${colors.length})
  ${sets}
  spr:setPalette(p)
end)
${setTcol}local tcol = spr.transparentColor
local warn = nil
${warnIgnored}if spr.colorMode == ColorMode.INDEXED then
  -- Shrinking an INDEXED palette leaves pixels whose index is now past the
  -- palette end (Aseprite renders them as garbage/transparent). Count them so
  -- the caller sees the silent breakage instead of guessing.
  if #p < __old_size then
    for _, layer in ipairs(spr.layers) do
      if not layer.isGroup and not layer.isTilemap then
        for _, frame in ipairs(spr.frames) do
          local cel = layer:cel(frame)
          if cel then
            local img = cel.image
            for y = 0, img.height - 1 do
              for x = 0, img.width - 1 do
                if img:getPixel(x, y) >= #p then __oob = __oob + 1 end
              end
            end
          end
        end
      end
    end
  end
  if tcol >= 0 and tcol < #p then
    local tc = p:getColor(tcol)
    if tc.alpha > 0 then
      warn = "INDEXED transparentColor slot " .. tostring(tcol) .. " holds an opaque color; pixels at that palette index render transparent. Pass transparentIndex or place #00000000 at that slot."
    end
  end
end
save(spr)
local out = { size = ${colors.length}, transparentColor = tcol, warning = warn${extraResult} }
if __oob > 0 then
  out.outOfRangePixels = __oob
  out.warning = ((out.warning and (out.warning .. " | ") or "") .. __oob .. " pixel(s) still reference palette indices >= new palette size " .. #p .. " (they render as invalid/transparent indices); run quantize_palette or paint them with palette colors.")
end
ok_result(out)
`;
}

export const paletteTools: ToolDef[] = [
  {
    name: "get_palette",
    description: "Read the sprite palette as a list of hex colors, plus transparentColor (0-based transparent index, relevant for INDEXED sprites).",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: { file: fileArg },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
local p = get_palette(spr)
local out = {}
for i = 0, #p - 1 do local c = p:getColor(i); out[#out + 1] = string.format("#%02x%02x%02x%02x", c.red, c.green, c.blue, c.alpha) end
ok_result({ palette = out, size = #p, transparentColor = spr.transparentColor, colorMode = color_mode_name(spr.colorMode) })
`;
      return bodyResult(ctx, body);
    },
  },
  {
    name: "set_palette",
    description:
      "Replace the sprite palette with a list of hex colors. On INDEXED sprites, slot index 0 is normally the transparent slot " +
      "(transparentColor defaults to 0, which is 0-based); putting an opaque color in the transparent slot makes pixels with that index render transparent " +
      "and triggers a `warning` in the result. Pass transparentIndex to also set which palette slot is transparent. " +
      "INDEXED pixel indices are NOT remapped: colors re-render against the new palette, and shrinking the palette reports outOfRangePixels.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg,
      colors: z.array(z.string()).min(1).describe("Palette colors as hex strings (#rrggbb or #rrggbbaa), ordered from slot 0"),
      transparentIndex: z.number().int().min(0).optional().describe("Optional 0-based index of the transparent slot to set via spr.transparentColor (INDEXED sprites)"),
    },
    handler: async (args, ctx) => {
      const ti = args.transparentIndex;
      if (ti !== undefined && ti >= (args.colors as string[]).length) {
        return fail(`transparentIndex (${ti}) is out of range for ${(args.colors as string[]).length}-color palette`);
      }
      return bodyResult(ctx, applyPaletteLua(spritePath(args.file), args.colors as string[], "", ti), { mutating: true });
    },
  },
  {
    name: "lospec_import",
    domain: "palette_ext",
    description:
      "Import a palette from lospec.com by slug or palette-list URL (e.g. 'ender-16' or " +
      "'https://lospec.com/palette-list/ender-16'). Returns the hex colors; with `file`, also " +
      "applies the palette to that sprite. Requires network access to lospec.com.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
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
      return json({ slug: pal.slug, name: pal.name, author: pal.author, colors: pal.colors, applied_to: args.file, ...(r.data ?? {}) });
    },
  },
  {
    name: "color_ramp",
    domain: "palette_ext",
    description:
      "Generate a hue-shifted shading ramp (dark -> light, base in the middle) in perceptually uniform OKLCH. " +
      "Shadows shift toward cool violet, highlights toward warm yellow. Returns hex colors; optionally set as the sprite palette.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      base: z.string().describe("Base hex color"),
      steps: z.number().int().min(1).max(16).default(5).describe("Number of ramp colors to generate from dark to light (1-16, default 5; base hue sits near the middle)"),
      shift: z.number().min(0).max(60).default(20).describe("Max hue shift in degrees"),
      file: z.string().optional().describe("Optional sprite to receive the ramp as its palette"),
    },
    handler: async (args, ctx) => {
      const ramp = rampColors(args.base, args.steps ?? 5, args.shift ?? 20);
      if (!args.file) return json({ ramp });
      const r = await ctx.backend.exec(applyPaletteLua(spritePath(args.file), ramp), { mutating: true });
      if (!r.ok) return fail(r.error ?? "palette application failed");
      return json({ ramp, appliedTo: args.file, ...(r.data ?? {}) });
    },
  },
  {
    name: "list_palette_presets",
    domain: "palette_ext",
    description: "List the built-in retro palette presets with their colors (pico8, sweetie16, endesga32, gameboy, c64, dawnbringer16/32, ...).",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {},
    handler: async () => json(PALETTE_PRESETS),
  },
  {
    name: "apply_palette_preset",
    domain: "palette_ext",
    description:
      "Set the sprite palette to a built-in preset. Only the palette changes; " +
      "existing pixels keep their colors — run quantize_palette afterwards to snap them.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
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
      "Snap opaque pixels to palette colors. Default: squared-RGB nearest, no dither. " +
      "dither (bayer/fs/jjn/atkinson/stucki/burkes/sierra/riemersma) or space='oklab'/'ciede2000' runs the C++ fxd.map_palette kernel " +
      "(OkLab or CIEDE2000 matching; serpentine error diffusion; Bayer; Riemersma Hilbert dither; transparent pixels kept). " +
      "OkLab lweight defaults to 0.35 so saturated hues are not washed to grey (1 = classic). " +
      "ciede2000 is exact delta-E over a 16-candidate OkLab shortlist (ignores lweight). " +
      "Inapplicable mode options error instead of being ignored. Run after apply_palette_preset/set_palette to conform existing art.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg,
      layer: z.string().optional().describe("Layer to quantize (default: all image layers)"),
      start_frame: z.number().int().min(1).default(1).describe("First frame of the range to quantize, 1-based (default 1; pair with end_frame which defaults to last frame)"),
      end_frame: z.number().int().min(1).optional().describe("Default: last frame"),
      dither: z.enum(["none", "bayer", "fs", "jjn", "atkinson", "stucki", "burkes", "sierra", "riemersma"]).default("none").optional()
        .describe("Dithering mode: 'none' (default) snaps without dithering; 'bayer' ordered dithering; 'riemersma' Hilbert-curve balanced dithering (structure-preserving, normalized weights); others are error-diffusion kernels (fs=Floyd-Steinberg, jjn, atkinson, stucki, burkes, sierra)"),
      space: z.enum(["rgb", "oklab", "ciede2000"]).optional()
        .describe("Color match space for palette snapping: 'rgb' squared distance (legacy default), 'oklab' perceptual (recommended with dithering; defaults to oklab when dither is used, rgb otherwise), or 'ciede2000' (CIELAB CIEDE2000 via 16-candidate OkLab shortlist)"),
      serpentine: z.boolean().optional().describe("Snake scan direction on alternate rows for error-diffusion kernels (default true)"),
      amount: z.number().min(0).max(255).optional().describe("Bayer dithering perturbation strength in 0..255 RGB units (default 64; only used with dither='bayer')"),
      clamp_error: z.number().min(0).max(255).optional().describe("Error-diffusion kernels only: clamp diffused per-channel error to +/- clamp_error in 0..255 RGB units before pushing to neighbors (default 0 = unclamped; 32..64 reduces dark-region worm artifacts)"),
      riemersma_queue: z.number().int().min(1).max(64).optional().describe("dither='riemersma' ring buffer slot count in 1..64 (default 16)"),
      lweight: z.number().min(0).max(8).optional().describe("OkLab lightness L^2 weight in 0..8 (only used when space='oklab', ignored for 'ciede2000'; defaults to 0.35 in fxd.map_palette path to preserve saturated hues on sparse palettes, or 1 for classic OkLab distance)"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const dither = args.dither ?? "none";
      const space = args.space ?? (dither === "none" ? "rgb" : "oklab");
      const diffuseKernels = new Set(["fs", "jjn", "atkinson", "stucki", "burkes", "sierra"]);
      // Mode-specific options used to be silently dropped; fail loudly instead.
      if (args.amount !== undefined && dither !== "bayer") {
        return fail("quantize_palette: amount only applies with dither='bayer'.");
      }
      if (args.riemersma_queue !== undefined && dither !== "riemersma") {
        return fail("quantize_palette: riemersma_queue only applies with dither='riemersma'.");
      }
      if (args.clamp_error !== undefined && !diffuseKernels.has(dither)) {
        return fail("quantize_palette: clamp_error only applies to error-diffusion kernels (fs, jjn, atkinson, stucki, burkes, sierra).");
      }
      if (args.serpentine !== undefined && !diffuseKernels.has(dither)) {
        return fail("quantize_palette: serpentine only applies to error-diffusion kernels (fs, jjn, atkinson, stucki, burkes, sierra).");
      }
      if (args.lweight !== undefined && space !== "oklab") {
        return fail("quantize_palette: lweight only applies with space='oklab'.");
      }
      const legacyNearest = dither === "none" && space === "rgb";
      const startFrame = args.start_frame ?? 1;
      const endFrameLua = args.end_frame !== undefined ? String(args.end_frame) : "#spr.frames";

      if (!legacyNearest) {
        const mode = dither === "none" ? "nearest"
          : (dither === "bayer" ? "bayer" : (dither === "riemersma" ? "riemersma" : "diffuse"));
        const optsLua: string[] = [
          `mode = "${mode}"`,
          `space = "${space}"`,
        ];
        if (dither !== "none" && mode === "diffuse") optsLua.push(`kernel = "${dither}"`);
        if (args.serpentine !== undefined) optsLua.push(`serpentine = ${args.serpentine ? "true" : "false"}`);
        if (args.amount !== undefined) optsLua.push(`amount = ${args.amount}`);
        if (mode === "diffuse" && args.clamp_error !== undefined) optsLua.push(`clampError = ${args.clamp_error}`);
        if (mode === "riemersma" && args.riemersma_queue !== undefined) optsLua.push(`riemersmaQueue = ${args.riemersma_queue}`);
        if (space === "oklab") {
          const lw = args.lweight ?? 0.35;
          optsLua.push(`lweight = ${lw}`);
        }
        const optsExpr = `{ ${optsLua.join(", ")} }`;

        const body = `
${luaOpen(file)}
local pal = get_palette(spr)
local tcol = spr.transparentColor
local isIdx = spr.colorMode == ColorMode.INDEXED
local palInts = {}
for i = 0, #pal - 1 do
  if not (isIdx and i == tcol) then
    local c = pal:getColor(i)
    if c.alpha > 0 then palInts[#palInts + 1] = app.pixelColor.rgba(c.red, c.green, c.blue, c.alpha) end
  end
end
if #palInts == 0 then error("quantize_palette: palette has no opaque non-transparent colors to snap to") end
local from = ${startFrame}
local to = ${endFrameLua}
if from < 1 or to > #spr.frames or from > to then error("Frame range out of bounds") end
local layers = {}
${args.layer ? `local l = find_layer(spr, "${luaEscape(args.layer)}")
if not l then error("Layer not found: ${luaEscape(args.layer)}") end
if l.isGroup then error("Cannot quantize a group layer") end
layers[1] = l` : `local function collect(ls)
  for _, l in ipairs(ls) do
    if l.isGroup then collect(l.layers)
    elseif not l.isTilemap then layers[#layers + 1] = l end
  end
end
collect(spr.layers)`}
local count = 0
app.transaction(function()
  for _, layer in ipairs(layers) do
    for fi = from, to do
      local cel = layer:cel(spr.frames[fi])
      if cel then
        local img, commit = cel_img(cel)
        local w, h = img.width, img.height
        -- fxd.map_palette needs an RGB source image; build one from decoded pixels
        -- unless the cel image is already RGB (map_palette never mutates its input).
        local rgbIn = cel.image
        if rgbIn.colorMode ~= ColorMode.RGB then
          rgbIn = Image(w, h, ColorMode.RGB)
          for y = 0, h - 1 do
            for x = 0, w - 1 do
              local r, g, b, a = pixel_rgba(spr, cel.image:getPixel(x, y))
              if r then rgbIn:putPixel(x, y, app.pixelColor.rgba(r, g, b, a)) end
            end
          end
        end
        local out = fxd.map_palette(rgbIn, palInts, ${optsExpr})
        local cache = {}
        for y = 0, h - 1 do
          for x = 0, w - 1 do
            local v = out:getPixel(x, y)
            local c = Color{ r = app.pixelColor.rgbaR(v), g = app.pixelColor.rgbaG(v),
                             b = app.pixelColor.rgbaB(v), a = app.pixelColor.rgbaA(v) }
            local nv = pixel_value(spr, c, cache)
            if img:getPixel(x, y) ~= nv then
              img:putPixel(x, y, nv)
              count = count + 1
            end
          end
        end
        commit()
      end
    end
  end
end)
save(spr)
ok_result({ changed = count, layers = #layers, frames = to - from + 1, dither = "${dither}", space = "${space}" })
`;
        return bodyResult(ctx, body, { mutating: true });
      }

      const body = `
${luaOpen(file)}
local pal = get_palette(spr)
if #pal == 0 then error("quantize_palette: sprite palette is empty") end
local from = ${startFrame}
local to = ${endFrameLua}
if from < 1 or to > #spr.frames or from > to then error("Frame range out of bounds") end
local layers = {}
${args.layer ? `local l = find_layer(spr, "${luaEscape(args.layer)}")
if not l then error("Layer not found: ${luaEscape(args.layer)}") end
if l.isGroup then error("Cannot quantize a group layer") end
layers[1] = l` : `local function collect(ls)
  for _, l in ipairs(ls) do
    if l.isGroup then collect(l.layers)
    elseif not l.isTilemap then layers[#layers + 1] = l end
  end
end
collect(spr.layers)`}
local count = 0
app.transaction(function()
  for _, layer in ipairs(layers) do
    local cache = {} -- keyed by integer pixel value: many hits, zero Color userdata allocations
    for fi = from, to do
      local cel = layer:cel(spr.frames[fi])
      if cel then
        local img, commit = cel_img(cel)
        for y = 0, img.height - 1 do
          for x = 0, img.width - 1 do
            local v = img:getPixel(x, y)
            local nv = cache[v]
            if nv == nil then
              local r, g, b, a = pixel_rgba(spr, v)
              if r then
                -- palette_index skips spr.transparentColor on INDEXED sprites
                -- (and never on RGB/GRAY) so opaque pixels never snap to the
                -- transparent slot while RGB palette color #0 stays reachable.
                local idx = palette_index(spr, Color{ r = r, g = g, b = b, a = a })
                local c = pal:getColor(idx)
                nv = pixel_value(spr, Color{ r = c.red, g = c.green, b = c.blue, a = a })
              else
                nv = v -- keep transparent pixels unchanged
              end
              cache[v] = nv
            end
            if nv ~= v then img:putPixel(x, y, nv); count = count + 1 end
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
      "Replace specific colors in a layer across a frame range with explicit from -> to mappings. " +
      "Matches full RGBA (from alpha included, #rrggbb assumes alpha=255); replaced pixels take the target color's RGBA (including its alpha).",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: {
      file: fileArg,
      layer: z.string().describe("Layer name"),
      mappings: z.array(z.object({ from: z.string(), to: z.string() })).min(1).describe("List of {from, to} hex color pairs (#rrggbb) mapping exact source RGB colors to replacement RGB colors"),
      start_frame: z.number().int().min(1).default(1).describe("First frame of the range to remap, 1-based (default 1; pair with end_frame which defaults to last frame)"),
      end_frame: z.number().int().min(1).optional().describe("Default: last frame"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const pairs = (args.mappings as { from: string; to: string }[])
        .map((m) => `{ ${luaColor(m.from)}, ${luaColor(m.to)} }`)
        .join(", ");
      // RGB sprites take the kernel path (fxd.palette.remapRgb walks the image
      // buffer; per-pixel exact RGBA compare). INDEXED/GRAY keep the
      // palette-aware loop: their pixel values are palette indices / graya, and
      // matching goes through pixel_rgba + pixel_value (palette nearest with the
      // transparent slot skipped) - raw byte compare there would be wrong.
      const body = `
${luaOpen(file)}
local layer = find_layer(spr, "${luaEscape(args.layer)}")
if not layer then error("Layer not found: ${luaEscape(args.layer)}") end
if layer.isGroup then error("Cannot remap colors on a group layer") end
local fromC, toC = {}, {}
do
  local pairs = { ${pairs} }
  for i, m in ipairs(pairs) do fromC[i] = m[1]; toC[i] = m[2] end
end
local from = ${args.start_frame}
local to = ${args.end_frame ?? "#spr.frames"}
if from < 1 or to > #spr.frames or from > to then error("Frame range out of bounds") end
local count = 0
local function eachCel(fn)
  app.transaction(function()
    for fi = from, to do
      local cel = layer:cel(spr.frames[fi])
      if cel then fn(cel) end
    end
  end)
end
if spr.colorMode == ColorMode.RGB then
  eachCel(function(cel)
    local img, commit = cel_img(cel)
    local changed = fxd.palette.remapRgb(img, fromC, toC)
    count = count + changed
    if changed > 0 then commit() end
  end)
else
  eachCel(function(cel)
    local img, commit = cel_img(cel)
    for y = 0, img.height - 1 do
      for x = 0, img.width - 1 do
        local v = img:getPixel(x, y)
        local r, g, b, a = pixel_rgba(spr, v)
        r, g, b, a = r or 0, g or 0, b or 0, a or 0
        for i, fc in ipairs(fromC) do
          if r == fc.red and g == fc.green and b == fc.blue and a == fc.alpha then
            local nv = pixel_value(spr, toC[i])
            if nv ~= v then img:putPixel(x, y, nv); count = count + 1 end
            break
          end
        end
      end
    end
    commit()
  end)
end
save(spr)
ok_result({ changed = count, mappings = ${args.mappings.length} })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "set_color_mode",
    domain: "palette_ext",
    description:
      "Convert the sprite's color mode: 'rgb', 'grayscale', or 'indexed'. For 'indexed', by default extracts an optimal " +
      "palette from the sprite's own pixels (ColorQuantization, transparent index preserved) before mapping pixels to " +
      "indices -- this prevents mapping pixels onto an unrelated/default palette and losing colors. Pass " +
      "extract_palette=false ONLY when you intentionally want to map pixels onto an existing palette set beforehand via set_palette.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg,
      mode: z.enum(["rgb", "grayscale", "indexed"]).describe("Target sprite color mode: 'rgb' (16M colors), 'grayscale', or 'indexed' (uses sprite palette)"),
      extract_palette: z.boolean().default(true).describe("For mode='indexed': true (default) derives optimal palette from sprite pixels via ColorQuantization first so colors survive conversion; false maps pixels onto the current palette unchanged (only use after set_palette)"),
      max_colors: z.number().int().min(1).max(256).default(256).describe("For mode='indexed' with extract_palette=true: maximum palette size (1-256, default 256) passed to ColorQuantization (transparent entry occupies one slot when sprite has transparent pixels)"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const mode = args.mode ?? "rgb";
      const extractPal = mode === "indexed" && args.extract_palette !== false;
      const body = `
${luaOpen(file)}
app.activeSprite = spr
${extractPal ? "app.activeFrame = spr.frames[1]" : ""}
app.transaction(function()
  if ${extractPal} and spr.colorMode ~= ColorMode.INDEXED then
    app.command.ColorQuantization{ ui = false, maxColors = ${Number(args.max_colors ?? 256)}, withAlpha = true }
  end
  local targetMode = "${luaEscape(mode)}" == "indexed" and ColorMode.INDEXED or ("${luaEscape(mode)}" == "grayscale" and ColorMode.GRAY or ColorMode.RGB)
  if spr.colorMode ~= targetMode then
    app.command.ChangePixelFormat{ ui = false, format = "${mode}"${mode === "indexed" ? ', dithering = "none"' : ""} }
  end
end)
save(spr)
ok_result({ mode = "${mode}", colorModeId = spr.colorMode })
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
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg,
      by: z.enum(["lightness", "hue", "saturation", "luminance", "rgb"]).default("lightness").describe("Palette sort criterion: lightness, hue, saturation, luminance, or rgb (default 'lightness')"),
      reverse: z.boolean().default(false).describe("true reverses the sorted order (e.g. light-to-dark when sorting by lightness, default false)"),
      remap_pixels: z.boolean().default(true).describe("true remaps INDEXED pixel indices so pixel colors stay unchanged after reordering (default true; set false only for pure palette reordering)"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      // Sort keys live in the fork kernel (fxd.palette.sortPermutation): HSL
      // lightness/saturation, HSV hue, Rec.709 luminance, packed rgb - the same
      // code path as fxd.quantize's color math, no Lua-side key duplication.
      const body = `
${luaOpen(file)}
local p = get_palette(spr)
local n = #p
if n == 0 then error("Sprite has an empty palette") end
local cols = {}
for i = 0, n - 1 do
  local c = p:getColor(i)
  cols[#cols + 1] = { r = c.red, g = c.green, b = c.blue, a = c.alpha }
end
-- perm[new(1-based)] = old(1-based); kernel computes the sort keys.
local perm = fxd.palette.sortPermutation(cols, "${args.by ?? "lightness"}", ${args.reverse ? "true" : "false"})
local remapPixels = (spr.colorMode == ColorMode.INDEXED and ${args.remap_pixels ? "true" : "false"})
local layers = {}
local function collect(ls)
  for _, l in ipairs(ls) do
    if l.isGroup then collect(l.layers)
    elseif not l.isTilemap then layers[#layers + 1] = l end
  end
end
collect(spr.layers)
local remapped = 0
-- Palette rewrite and pixel index rewrite MUST share ONE transaction: a single
-- Ctrl+Z must never roll back only half and scramble every color.
app.transaction(function()
  for j = 0, n - 1 do
    local c = cols[perm[j + 1]]
    p:setColor(j, Color{ r = c.r, g = c.g, b = c.b, a = c.a })
  end
  spr:setPalette(p)
  if remapPixels then
    for _, layer in ipairs(layers) do
      for _, frame in ipairs(spr.frames) do
        local cel = layer:cel(frame)
        if cel then
          local img, commit = cel_img(cel)
          -- Kernel path: byte LUT per pixel over the image buffer.
          local changed = fxd.palette.remapIndexed(img, perm)
          if changed > 0 then remapped = remapped + changed; commit() end
        end
      end
    end
    local old2new = {}
    for new_i = 0, n - 1 do old2new[perm[new_i + 1] - 1] = new_i end
    if old2new[spr.transparentColor] ~= nil then
      spr.transparentColor = old2new[spr.transparentColor]
    end
  end
end)
save(spr)
ok_result({ size = n, by = "${args.by}", reversed = ${args.reverse ? "true" : "false"}, remapped_pixels = remapped })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
];