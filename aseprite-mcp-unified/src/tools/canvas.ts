import { existsSync } from "node:fs";
import { z } from "zod";
import { luaColor, luaPath } from "../core/security.js";
import { bodyResult, fail, type ToolDef } from "./registry.js";
import { luaOpen, luaPathEquals, MODE_MAP, spritePath } from "./common.js";

const fileArg = z.string().describe("Sprite .aseprite file path (relative to cwd or absolute)");

export const canvasTools: ToolDef[] = [
  {
    name: "create_sprite",
    description: "Create a .aseprite sprite with one layer; optionally fill the background. " +
      "Fails if `file` exists unless overwrite=true (prevents destroying source art).",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    schema: {
      file: z.string().describe("Output .aseprite path"),
      width: z.number().int().min(1).max(4096).default(32).describe("Canvas width in pixels (1-4096, default 32)"),
      height: z.number().int().min(1).max(4096).default(32).describe("Canvas height in pixels (1-4096, default 32)"),
      colorMode: z.enum(["rgb", "grayscale", "indexed"]).default("rgb").describe("Initial sprite color mode: 'rgb', 'grayscale', or 'indexed' (default 'rgb')"),
      background: z.string().optional().describe("Optional hex color to fill the canvas"),
      overwrite: z.boolean().optional().describe("Allow replacing an existing file (default false: fail if it exists)"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      if (existsSync(file) && !args.overwrite) {
        return fail(`File already exists: ${file}`, ["Pass overwrite: true to replace it", "Choose a different output path"]);
      }
      const mode = MODE_MAP[args.colorMode ?? "rgb"];
      // pset() (PRELUDE) maps Color through pixel_value() against the sprite's
      // OWN palette for INDEXED/GRAY; a raw img:putPixel(Color) would pick the
      // global current palette index and silently write the wrong color.
      const bg = args.background
        ? `do _G.__mcp_spr = spr local c=${luaColor(args.background)} local img=spr.layers[1]:cel(1).image for y=0,spr.height-1 do for x=0,spr.width-1 do pset(img, x, y, c) end end end`
        : "";
      const body = `
-- Close any stale tab bound to the same target file BEFORE creating the new
-- sprite. Otherwise two tabs share one filename and luaOpen() binds subsequent
-- draws to the stale first match instead of this new sprite.
for _, s in ipairs(app.sprites) do
  if ${luaPathEquals('(s.filename or ""):gsub("\\\\", "/")', file)} then
    pcall(function() s:close() end)
  end
end
local spr = Sprite(${args.width ?? 32}, ${args.height ?? 32}, ${mode})
${bg}
spr:saveAs("${luaPath(file)}")
mark_sprite_synced(spr)
ok_result({ file = "${luaPath(file)}", width = spr.width, height = spr.height, colorMode = "${args.colorMode ?? "rgb"}", layers = #spr.layers, frames = #spr.frames })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "get_sprite_info",
    description: "Read sprite metadata: size, colorMode (e.g. 'indexed' plus numeric colorModeId), transparentColor, layers (blendMode name + blendModeId), frames (duration seconds + durationMs), tags (aniDir + aniDirId), palette (always for INDEXED; RGB/GRAY omit the default palette unless includePalette=true).",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: { file: fileArg, includePalette: z.boolean().default(false).describe("Include the palette array for RGB/GRAY sprites too (default false; INDEXED always includes it)") },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
local function layerInfo(layers, depth, out)
  for _, l in ipairs(layers) do
    local info = { name = l.name, isGroup = l.isGroup, visible = l.isVisible, opacity = l.opacity, blendMode = blend_mode_name(l.blendMode), blendModeId = l.blendMode, depth = depth }
    out[#out + 1] = info
    if l.isGroup then layerInfo(l.layers, depth + 1, out) end
  end
  return out
end
local frames = {}
for i = 1, #spr.frames do
  local d = spr.frames[i].duration
  frames[i] = { index = i, duration = d, durationMs = math.floor(d * 1000 + 0.5) }
end
local tags = {}
for i = 1, #spr.tags do local t = spr.tags[i]; tags[i] = { name = t.name, from = t.fromFrame.frameNumber, to = t.toFrame.frameNumber, aniDir = ani_dir_name(t.aniDir), aniDirId = t.aniDir } end
local pal = nil
if spr.colorMode == ColorMode.INDEXED or ${args.includePalette} then
  pal = {}
  local p = get_palette(spr)
  for i = 0, #p - 1 do local c = p:getColor(i); pal[#pal + 1] = string.format("#%02x%02x%02x%02x", c.red, c.green, c.blue, c.alpha) end
end
ok_result({ width = spr.width, height = spr.height, colorMode = color_mode_name(spr.colorMode), colorModeId = spr.colorMode, transparentColor = spr.transparentColor, filename = spr.filename, layers = layerInfo(spr.layers, 0, {}), frames = frames, tags = tags, palette = pal })
`;
      return bodyResult(ctx, body);
    },
  },
  {
    name: "resize_canvas",
    description: "Resize the sprite canvas (no resampling of pixel art; use crop_canvas to trim).",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: { file: fileArg, width: z.number().int().min(1).max(8192).describe("New canvas width in pixels (1-8192, matching the fxd kernel bound; pixels are not resampled, only clipped/padded)"), height: z.number().int().min(1).max(8192).describe("New canvas height in pixels (1-8192, matching the fxd kernel bound; pixels are not resampled, only clipped/padded)") },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
-- Direct width/height assignment resizes the canvas only; spr:resize() would
-- scale every cel's content, which this tool must not do.
spr.width = ${args.width}
spr.height = ${args.height}
save(spr)
ok_result({ width = spr.width, height = spr.height })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "crop_canvas",
    domain: "transform",
    description: "Crop the canvas to a rectangle [x, y, width, height].",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: { file: fileArg, x: z.number().int().describe("Left X pixel coordinate of the crop rectangle (may be negative, out-of-canvas area is padded)"), y: z.number().int().describe("Top Y pixel coordinate of the crop rectangle (may be negative, out-of-canvas area is padded)"), width: z.number().int().min(1).describe("Crop rectangle width in pixels (>=1)"), height: z.number().int().min(1).describe("Crop rectangle height in pixels (>=1)") },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
spr:crop(Rectangle(${args.x}, ${args.y}, ${args.width}, ${args.height}))
save(spr)
ok_result({ width = spr.width, height = spr.height })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
];