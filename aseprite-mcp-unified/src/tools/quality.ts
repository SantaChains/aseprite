import { z } from "zod";
import { lintPixels } from "../core/analysis.js";
import { luaEscape } from "../core/security.js";
import { bodyResult, fail, json, runBody, type ToolDef } from "./registry.js";
import { luaOpen, spritePath } from "./common.js";

const fileArg = z.string().describe("Sprite .aseprite file path");

// Read the composite RGBA pixel grid of a rendered frame as compact rows
// (tokens are 8-char hex or "." for transparent) for the TS-side analysis.
// Decoding lives in the shared hex_rows helper (image-mode aware).
function readRowsLua(): string {
  return `
local rows = hex_rows(spr, img, 0, 0, img.width - 1, img.height - 1, true)
ok_result({ rows = rows })
`;
}

export const qualityTools: ToolDef[] = [
  {
    name: "lint_sprite",
    description:
      "Find pixel-art mistakes with exact coordinates: detached pixel groups not connected to the main shape " +
      "(diagonals count as connected), lone single pixels, and orphan pixels matching none of their 8 neighbours. " +
      "Run per-layer for objects on their own layer; on a full scene only orphans are meaningful.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg,
      frame: z.number().int().min(1).default(1).describe("1-based frame number to lint for stray pixels/clusters (default 1)"),
      layer: z.string().optional().describe("Check only this layer (default: all visible layers composited)"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const layer = args.layer ?? "";
      const body = `
${luaOpen(file)}
if ${args.frame} < 1 or ${args.frame} > #spr.frames then error("Frame out of range: ${args.frame}") end
local img = render_layers(spr, ${args.frame}, "${luaEscape(layer)}")
${readRowsLua()}
`;
      const r = await runBody(ctx, body);
      if (!r.ok) return fail(r.error ?? "lint failed");
      const rows = (r.data?.rows as string[][]) ?? [];
      return json({ frame: args.frame, layer: args.layer || null, ...lintPixels(rows) });
    },
  },
  {
    name: "get_bounds",
    description:
      "Bounding box of non-transparent pixels per rendered frame. Use to measure instead of eyeballing: " +
      "mirrored frames, feet on the ground line, character never leaving the canvas.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg,
      layer: z.string().optional().describe("Measure only this layer"),
      frames: z.array(z.number().int().min(1)).optional().describe("Frame list (default: all frames)"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const layer = args.layer ?? "";
      const picked = args.frames?.length ? args.frames : null;
      const body = `
${luaOpen(file)}
local picked = { ${picked ? picked.join(", ") : ""} }
if #picked == 0 then
  for i = 1, #spr.frames do picked[i] = i end
end
local entries = {}
for _, f in ipairs(picked) do
  if f < 1 or f > #spr.frames then error("Frame out of range: " .. f) end
  local r = render_layers(spr, f, "${luaEscape(layer)}"):shrinkBounds()
  entries[#entries + 1] = r.isEmpty
    and { frame = f, empty = true }
    or { frame = f, x = r.x, y = r.y, width = r.width, height = r.height }
end
ok_result({ frames = entries, layer = "${luaEscape(layer)}" ~= "" and "${luaEscape(layer)}" or nil })
`;
      return bodyResult(ctx, body);
    },
  },
  {
    name: "compare_frames",
    description:
      "Diff two rendered frames pixel by pixel: changed pixel count, percent changed, bounding box of the change. " +
      "Use while animating to confirm a frame actually changed (or not too much).",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg,
      frame_a: z.number().int().min(1).describe("First 1-based frame index to compare (baseline frame)"),
      frame_b: z.number().int().min(1).describe("Second 1-based frame index to compare (modified frame)"),
      layer: z.string().optional().describe("Optional layer name to diff; omit to compare composited frames (all visible layers)"),
      region: z.object({
        x: z.number().int().min(0), y: z.number().int().min(0),
        width: z.number().int().min(1), height: z.number().int().min(1),
      }).optional().describe("Compare only this rect (sprite coordinates)"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const layer = args.layer ?? "";
      const reg = args.region;
      const rx = reg?.x ?? 0, ry = reg?.y ?? 0;
      const rw = reg?.width ?? 0, rh = reg?.height ?? 0;
      const body = `
${luaOpen(file)}
local a, b = ${args.frame_a}, ${args.frame_b}
if a < 1 or a > #spr.frames or b < 1 or b > #spr.frames then error("Frame index out of range") end
local img_a = render_layers(spr, a, "${luaEscape(layer)}")
local img_b = render_layers(spr, b, "${luaEscape(layer)}")
local x0, y0, x1, y1 = 0, 0, img_a.width - 1, img_a.height - 1
if ${rw} > 0 then
  x0, y0 = math.max(0, ${rx}), math.max(0, ${ry})
  x1, y1 = math.min(x1, ${rx + rw - 1}), math.min(y1, ${ry + rh - 1})
  if x1 < x0 or y1 < y0 then error("Region is outside the sprite") end
end
local changed, min_x, min_y, max_x, max_y = 0, math.huge, math.huge, -1, -1
for py = y0, y1 do
  for px = x0, x1 do
    local va, vb = img_a:getPixel(px, py), img_b:getPixel(px, py)
    local diff = pc.rgbaA(va) == 0 and pc.rgbaA(vb) == 0
    if not diff and va ~= vb then
      changed = changed + 1
      if px < min_x then min_x = px end
      if py < min_y then min_y = py end
      if px > max_x then max_x = px end
      if py > max_y then max_y = py end
    end
  end
end
local total = (x1 - x0 + 1) * (y1 - y0 + 1)
ok_result({
  frame_a = a, frame_b = b,
  changed_pixels = changed, total_pixels = total,
  percent_changed = total > 0 and math.floor(changed / total * 10000 + 0.5) / 100 or 0,
  changed_bounds = changed > 0 and { x = min_x, y = min_y, width = max_x - min_x + 1, height = max_y - min_y + 1 } or nil,
})
`;
      return bodyResult(ctx, body);
    },
  },
  {
    name: "get_color_stats",
    description:
      "Histogram the colors used in a rendered frame. Use to check palette discipline: " +
      "too many near-duplicate colors is a common pixel-art mistake.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg,
      frame: z.number().int().min(1).default(1).describe("1-based frame index whose color histogram is computed (default 1)"),
      layer: z.string().optional().describe("Optional layer name to histogram; omit for composited visible frame colors"),
      top: z.number().int().min(1).default(16).describe("How many of the most-used colors to list"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const layer = args.layer ?? "";
      const body = `
${luaOpen(file)}
if ${args.frame} < 1 or ${args.frame} > #spr.frames then error("Frame out of range: ${args.frame}") end
local img = render_layers(spr, ${args.frame}, "${luaEscape(layer)}")
local counts, opaque = {}, 0
for py = 0, img.height - 1 do
  for px = 0, img.width - 1 do
    local v = img:getPixel(px, py)
    if pc.rgbaA(v) > 0 then
      opaque = opaque + 1
      local hex = string.format("#%02x%02x%02x", pc.rgbaR(v), pc.rgbaG(v), pc.rgbaB(v))
      counts[hex] = (counts[hex] or 0) + 1
    end
  end
end
local colors = {}
for hex, n in pairs(counts) do colors[#colors + 1] = { color = hex, count = n } end
ok_result({ frame = ${args.frame}, opaque_pixels = opaque, colors = colors })
`;
      const r = await runBody(ctx, body);
      if (!r.ok) return fail(r.error ?? "stats failed");
      const colors = ((r.data?.colors as { color: string; count: number }[]) ?? []).sort((x, y) => y.count - x.count);
      return json({
        frame: args.frame,
        layer: args.layer || null,
        opaque_pixels: r.data?.opaque_pixels ?? 0,
        unique_colors: colors.length,
        top_colors: colors.slice(0, args.top ?? 16),
      });
    },
  },
];
