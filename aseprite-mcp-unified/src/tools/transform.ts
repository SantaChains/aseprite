import { existsSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { z } from "zod";
import { bodyResult, fail, type ToolDef } from "./registry.js";
import { luaOpen, spritePath } from "./common.js";
import { luaEscape, luaPath } from "../core/security.js";

const fileArg = z.string().describe("Sprite .aseprite file path");
const layerArg = z.string().describe("Layer name; supports group/child paths");
const frameArg = z.number().int().min(1).optional().describe("Frame number, 1-based (default 1)");

// Target cel without canvas normalization: transforms operate on the cel's own
// image and keep its position. Copy-modify-commit via cel_img for undo safety.
function rawCelLua(args: Record<string, any>): string {
  return `
local layer = find_layer(spr, "${luaEscape(args.layer)}")
if not layer then error("Layer not found: ${luaEscape(args.layer)}") end
if layer.isGroup then error("Layer is a group (holds no cels): ${luaEscape(args.layer)}") end
local frame_idx = ${args.frame ?? 1}
if frame_idx < 1 or frame_idx > #spr.frames then error("Frame out of range: " .. tostring(frame_idx) .. " (sprite has " .. #spr.frames .. ")") end
local frame = spr.frames[frame_idx]
local cel = layer:cel(frame)
if not cel then error("No cel at layer/frame") end
local img, commit_img = cel_img(cel)`;
}

export const transformTools: ToolDef[] = [
  {
    name: "flip_layer",
    description: "Flip a cel's image horizontally or vertically in place.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: { file: fileArg, layer: layerArg, frame: frameArg, direction: z.enum(["horizontal", "vertical"]).default("horizontal").describe("Flip axis for the cel image: 'horizontal' (left-right mirror, default) or 'vertical' (top-bottom mirror)") },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
${rawCelLua(args)}
app.transaction(function()
  local w, h = img.width, img.height
  local horiz = ${args.direction === "vertical" ? "false" : "true"}
  local buf = {}
  for py = 0, h - 1 do
    buf[py] = {}
    for px = 0, w - 1 do buf[py][px] = img:getPixel(px, py) end
  end
  for py = 0, h - 1 do
    for px = 0, w - 1 do
      if horiz then img:putPixel(px, py, buf[py][w - 1 - px])
      else img:putPixel(px, py, buf[h - 1 - py][px]) end
    end
  end
  commit_img()
end)
save(spr)
ok_result({ flipped = "${args.direction}" })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "rotate_layer",
    description: "Rotate a cel's image 90/180/270 degrees clockwise in place.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: { file: fileArg, layer: layerArg, frame: frameArg, angle: z.union([z.literal(90), z.literal(180), z.literal(270)]).describe("Clockwise rotation angle in degrees: 90, 180, or 270 (non-90 increments unsupported to keep exact pixel grid)") },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const rot = args.angle === 180
        ? `
  local new_img = Image(w, h, spr.colorMode)
  for py = 0, h - 1 do
    for px = 0, w - 1 do new_img:putPixel(px, py, img:getPixel(w - 1 - px, h - 1 - py)) end
  end`
        : args.angle === 90
          ? `
  local new_img = Image(h, w, spr.colorMode)
  for py = 0, h - 1 do
    for px = 0, w - 1 do new_img:putPixel(h - 1 - py, px, img:getPixel(px, py)) end
  end`
          : `
  local new_img = Image(h, w, spr.colorMode)
  for py = 0, h - 1 do
    for px = 0, w - 1 do new_img:putPixel(py, w - 1 - px, img:getPixel(px, py)) end
  end`;
      const body = `
${luaOpen(file)}
${rawCelLua(args)}
app.transaction(function()
  local w, h = img.width, img.height
${rot}
  cel.image = new_img
end)
save(spr)
ok_result({ rotated = ${args.angle} })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "rotate_pixels",
    description:
      "Rotate pixel art by any angle without color blending (C++ fxd kernels, pure pixel selection -- output non-transparent colors are exact input colors). " +
      "algo='rotsprite' (default, Scale2x 8x supersample + nearest subpixel selection, best line/cluster preservation), 'shear' (integer 3-shear, cleanest for small angles -12..12), or 'nearest'. " +
      "Default rotates one layer/frame cel in place on `file` (expand=false keeps canvas size). " +
      "When `directions` (2..64) is given, bakes N evenly spaced rotation angles into a horizontal spritesheet of uniform cells saved to `output` (original file untouched; refuses to replace an existing output unless overwrite=true). " +
      "When `symmetry='mirror4'` is given, bakes [base, flipH, flipV, flipHV] quadrants (useful for isometric props/tiles) into a 4-column spritesheet (mutually exclusive with directions). Never modifies rotate_layer.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: {
      file: fileArg,
      layer: z.string().optional().describe("Layer name or group/child path (default: active image layer, falling back to first non-group image layer)"),
      frame: frameArg,
      angle: z.number().min(-100000).max(100000).optional().describe("Base clockwise angle in degrees (default 0; in directions mode each direction i uses angle + i*360/directions; in mirror4 mode pre-rotates base before mirroring)"),
      algo: z.enum(["rotsprite", "shear", "nearest"]).default("rotsprite").describe("Rotation kernel: 'rotsprite' (default, 8x Scale2x pixel-art supersampling), 'shear' (Paeth integer 3-shear), or 'nearest' (raw nearest neighbor)"),
      expand: z.boolean().optional().describe("In-place single-cel mode only (rejected in bake modes): false (default) keeps original cel width/height and adjusts cel position around center; true expands cel to the rotated bounding box (bake modes always use uniform non-clipping cells)"),
      directions: z.number().int().min(2).max(64).optional().describe("Bake N rotation directions into a horizontal spritesheet saved to output instead of editing the source sprite in place (2..64; original file is not modified; mutually exclusive with symmetry='mirror4')"),
      symmetry: z.enum(["none", "mirror4"]).default("none").describe("'none' (default): use angle/directions; 'mirror4': bake 4 quadrant mirror variants [base, flipH, flipV, flipHV] into a 4-column horizontal spritesheet (great for isometric props; mutually exclusive with directions)"),
      output: z.string().optional().describe("Destination image path for spritesheet bake modes (.png recommended; rejected in in-place mode). Default: <source_base>_dirs<N>.png or <source_base>_mirror4.png next to source file"),
      overwrite: z.boolean().optional().describe("Bake modes only: allow replacing an existing output file (default false: fail if output exists)"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const angle = args.angle ?? 0;
      const algo = args.algo ?? "rotsprite";
      const symmetry = args.symmetry ?? "none";
      const directions = args.directions;
      const isBake = symmetry === "mirror4" || directions !== undefined;
      if (symmetry === "mirror4" && directions !== undefined) {
        return fail("rotate_pixels: pass either symmetry='mirror4' or directions, not both (mirror4 always bakes 4 mirrored quadrants).");
      }
      if (isBake && args.expand !== undefined) {
        return fail("rotate_pixels: expand only applies to in-place rotation (bake modes always use uniform expanded cells).");
      }
      if (!isBake && args.output !== undefined) {
        return fail("rotate_pixels: output only applies with directions or symmetry='mirror4' (in-place mode edits the `file` sprite itself).");
      }
      if (!isBake && args.overwrite !== undefined) {
        return fail("rotate_pixels: overwrite only applies to bake modes (directions / symmetry='mirror4').");
      }
      const variantCount = symmetry === "mirror4" ? 4 : (directions ?? 4);
      const baseName = basename(file, extname(file));
      const outAbs = args.output
        ? spritePath(args.output)
        : join(dirname(file), symmetry === "mirror4" ? `${baseName}_mirror4.png` : `${baseName}_dirs${variantCount}.png`);
      if (isBake) {
        if (resolve(outAbs) === resolve(file)) {
          return fail("rotate_pixels: output must differ from the source sprite file (the source is never overwritten by bake modes).");
        }
        if (existsSync(outAbs) && !args.overwrite) {
          return fail(`Output already exists: ${outAbs}`, ["Pass overwrite: true to replace it", "Choose a different output path"]);
        }
      }
      const fnName = algo === "shear" ? "fxd.rotate_shear" : (algo === "nearest" ? "fxd.rotate_nearest" : "fxd.rotsprite");

      const body = `
${luaOpen(file)}
if type(fxd) ~= "table" or type(${fnName}) ~= "function" then error("${fnName} is not available in this Aseprite build") end
local layer = ${args.layer ? `find_layer(spr, "${luaEscape(args.layer)}")` : `app.activeLayer or spr.layers[1]`}
if not layer then error("Layer not found${args.layer ? ": " + luaEscape(args.layer) : ""}") end
if layer.isGroup then
  ${args.layer ? `error("Layer is a group (holds no cels): ${luaEscape(args.layer)}")` : `layer = nil
  local function firstImage(ls)
    for _, l in ipairs(ls) do
      if not l.isGroup and not l.isTilemap then layer = l return end
      if l.isGroup then firstImage(l.layers) if layer then return end end
    end
  end
  firstImage(spr.layers)`}
end
if not layer or layer.isGroup then error("No non-group image layer found") end
local frame_idx = ${args.frame ?? 1}
if frame_idx < 1 or frame_idx > #spr.frames then error("Frame out of range: " .. tostring(frame_idx)) end
local cel = layer:cel(spr.frames[frame_idx])
if not cel then error("No cel at layer/frame") end
local srcImg = cel.image
local w0, h0 = srcImg.width, srcImg.height
local rgbIn = Image(w0, h0, ColorMode.RGB)
for y = 0, h0 - 1 do
  for x = 0, w0 - 1 do
    if srcImg.colorMode == ColorMode.RGB then
      rgbIn:putPixel(x, y, srcImg:getPixel(x, y))
    else
      local r, g, b, a = pixel_rgba(spr, srcImg:getPixel(x, y))
      if r then rgbIn:putPixel(x, y, app.pixelColor.rgba(r, g, b, a)) end
    end
  end
end
local rotFn = ${fnName}
local expandArg = ${args.expand ? "true" : "false"}
local angleArg = ${angle}
if not ${isBake ? "true" : "false"} then
  local out = rotFn(rgbIn, angleArg, { expand = expandArg })
  local finalImg
  if spr.colorMode == ColorMode.RGB then
    finalImg = out
  else
    finalImg = Image(out.width, out.height, spr.colorMode)
    local cache = {}
    for y = 0, out.height - 1 do
      for x = 0, out.width - 1 do
        local v = out:getPixel(x, y)
        local c = Color{ r = app.pixelColor.rgbaR(v), g = app.pixelColor.rgbaG(v), b = app.pixelColor.rgbaB(v), a = app.pixelColor.rgbaA(v) }
        finalImg:putPixel(x, y, pixel_value(spr, c, cache))
      end
    end
  end
  local oldX, oldY = cel.position.x, cel.position.y
  local newPos = expandArg and Point(oldX + math.floor((w0 - out.width) / 2), oldY + math.floor((h0 - out.height) / 2)) or Point(oldX, oldY)
  app.transaction(function()
    cel.image = finalImg
    cel.position = newPos
  end)
  save(spr)
  ok_result({ width = out.width, height = out.height, angle = angleArg, algo = "${algo}", baked = false, frame = frame_idx, layer = layer.name })
else
  local cellW, cellH = 0, 0
  local count
  local parts = {}
  local placeX, placeY = {}, {}
  if "${symmetry}" == "mirror4" then
    local base = angleArg ~= 0 and rotFn(rgbIn, angleArg, { expand = false }) or rgbIn
    local bw, bh = base.width, base.height
    local function mirrored(fx, fy)
      if not fx and not fy then return base end
      local m = Image(bw, bh, ColorMode.RGB)
      for y = 0, bh - 1 do for x = 0, bw - 1 do
        m:putPixel(fx and (bw - 1 - x) or x, fy and (bh - 1 - y) or y, base:getPixel(x, y))
      end end
      return m
    end
    local v1, v2, v3 = mirrored(true, false), mirrored(false, true), mirrored(true, true)
    parts = { base, v1, v2, v3 }
    count, cellW, cellH = 4, bw, bh
    for i = 1, 4 do placeX[i], placeY[i] = (i - 1) * cellW, 0 end
  else
    count = ${directions !== undefined ? Number(directions) : 4}
    for i = 0, count - 1 do
      local p = rotFn(rgbIn, angleArg + i * 360.0 / count, { expand = true })
      parts[i + 1] = p
      if p.width > cellW then cellW = p.width end
      if p.height > cellH then cellH = p.height end
    end
    for i = 1, count do
      local p = parts[i]
      placeX[i] = (i - 1) * cellW + math.floor((cellW - p.width) / 2)
      placeY[i] = math.floor((cellH - p.height) / 2)
    end
  end
  local sheet = Image(cellW * count, cellH, ColorMode.RGB)
  for i = 1, count do
    local p, ox, oy = parts[i], placeX[i], placeY[i]
    for y = 0, p.height - 1 do for x = 0, p.width - 1 do
      sheet:putPixel(ox + x, oy + y, p:getPixel(x, y))
    end end
  end
  local outPath = "${luaPath(outAbs)}"
  local okSave = sheet:saveAs(outPath)
  if not okSave or not app.fs.isFile(outPath) then error("Spritesheet saveAs failed: " .. outPath) end
  ok_result({ output = outPath, directions = count, count = count, cellWidth = cellW, cellHeight = cellH,
              width = cellW * count, height = cellH, pivotX = math.floor(cellW / 2), pivotY = math.floor(cellH / 2),
              angle = angleArg, algo = "${algo}", symmetry = "${symmetry}", baked = true, layer = layer.name })
end
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "shift_cel",
    description: "Shift a cel's image by (dx, dy). wrap=true wraps around the edges (tileable scroll); wrap=false leaves transparent gaps.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: {
      file: fileArg, layer: layerArg, frame: frameArg,
      dx: z.number().int().describe("Horizontal pixel offset to shift the cel content by (positive = right, negative = left)"), dy: z.number().int().describe("Vertical pixel offset to shift the cel content by (positive = down, negative = up)"),
      wrap: z.boolean().default(false).describe("true wraps pixels around sprite edges for seamless tile scrolling, false discards pixels shifted off-canvas (default false)"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
${rawCelLua(args)}
app.transaction(function()
  local w, h = img.width, img.height
  local src = Image(img)
  local wrap = ${args.wrap ? "true" : "false"}
  -- Color-mode-correct transparent gap: index 0 is NOT the transparent index
  -- in every INDEXED sprite (spr.transparentColor can be non-zero).
  local emptyVal = 0
  if img.colorMode == ColorMode.INDEXED then emptyVal = spr.transparentColor
  elseif img.colorMode == ColorMode.GRAY then emptyVal = app.pixelColor.graya(0, 0) end
  for py = 0, h - 1 do
    for px = 0, w - 1 do
      local sx, sy = px - ${args.dx}, py - ${args.dy}
      if wrap then
        sx = (sx % w + w) % w
        sy = (sy % h + h) % h
        img:putPixel(px, py, src:getPixel(sx, sy))
      elseif sx >= 0 and sy >= 0 and sx < w and sy < h then
        img:putPixel(px, py, src:getPixel(sx, sy))
      else
        img:putPixel(px, py, emptyVal)
      end
    end
  end
  commit_img()
end)
save(spr)
ok_result({ shifted = { ${args.dx}, ${args.dy} }, wrap = ${args.wrap ? "true" : "false"} })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "reorder_layer",
    description: "Move a layer to a new stack position (1 = bottom layer).",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: { file: fileArg, layer: layerArg, position: z.number().int().min(1).describe("Target stack position within the layer's parent group: 1 = bottom layer, sibling count = top layer (must be in 1..sibling count)") },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
local layer = find_layer(spr, "${luaEscape(args.layer)}")
if not layer then error("Layer not found: ${luaEscape(args.layer)}") end
-- stackIndex is relative to the layer's own parent; a top-level position
-- range check would silently corrupt nesting for group children.
local siblings = layer.parent and layer.parent.layers or spr.layers
if ${args.position} > #siblings then error("Position out of range: 1.." .. #siblings) end
app.transaction(function() layer.stackIndex = ${args.position} end)
save(spr)
ok_result({ layer = "${luaEscape(args.layer)}", position = ${args.position} })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
];
