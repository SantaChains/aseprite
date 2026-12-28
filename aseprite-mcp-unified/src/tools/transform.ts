import { z } from "zod";
import { bodyResult, type ToolDef } from "./registry.js";
import { luaOpen, spritePath } from "./common.js";
import { luaEscape } from "../core/security.js";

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
