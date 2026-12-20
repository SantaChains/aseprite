import { z } from "zod";
import { luaEscape } from "../core/security.js";
import { bodyResult, fail, type ToolDef } from "./registry.js";
import { luaOpen, spritePath } from "./common.js";

const fileArg = z.string().describe("Sprite .aseprite file path");

export const sliceTools: ToolDef[] = [
  {
    name: "list_slices",
    description:
      "List the sprite's slices with bounds, 9-patch center rect, pivot and user data. " +
      "Slices mark reusable regions (characters, props, UI parts) for export.",
    schema: { file: fileArg },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
local out = {}
for _, s in ipairs(spr.slices) do
  local entry = {
    name = s.name,
    bounds = { x = s.bounds.x, y = s.bounds.y, width = s.bounds.width, height = s.bounds.height },
  }
  if s.center then
    entry.center = { x = s.center.x, y = s.center.y, width = s.center.width, height = s.center.height }
  end
  if s.pivot then entry.pivot = { x = s.pivot.x, y = s.pivot.y } end
  if s.data and s.data ~= "" then entry.data = s.data end
  out[#out + 1] = entry
end
ok_result({ slices = out, count = #out })
`;
      return bodyResult(ctx, body);
    },
  },
  {
    name: "add_slice",
    description:
      "Create or update a slice. Bounds define the region; give center for 9-patch slices; " +
      "pivot sets the anchor point. An existing slice with the same name is updated.",
    schema: {
      file: fileArg,
      name: z.string().min(1),
      bounds: z.object({ x: z.number().int().min(0), y: z.number().int().min(0), width: z.number().int().min(1), height: z.number().int().min(1) }),
      center: z.object({ x: z.number().int().min(0), y: z.number().int().min(0), width: z.number().int().min(1), height: z.number().int().min(1) })
        .optional().describe("9-patch center rect (fills outside stretch, center repeats)"),
      pivot: z.object({ x: z.number().int(), y: z.number().int() }).optional(),
      data: z.string().optional().describe("User data string stored on the slice"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const b = args.bounds;
      const c = args.center;
      const p = args.pivot;
      const body = `
${luaOpen(file)}
local existing = nil
for _, s in ipairs(spr.slices) do
  if s.name == "${luaEscape(args.name)}" then existing = s break end
end
if existing then
  existing.bounds = Rectangle(${b.x}, ${b.y}, ${b.width}, ${b.height})
  ${c ? `existing.center = Rectangle(${c.x}, ${c.y}, ${c.width}, ${c.height})` : ""}
  ${p ? `existing.pivot = Point(${p.x}, ${p.y})` : ""}
  ${args.data != null ? `existing.data = "${luaEscape(args.data)}"` : ""}
  ok_result({ name = "${luaEscape(args.name)}", updated = true })
else
  local s = spr:newSlice(Rectangle(${b.x}, ${b.y}, ${b.width}, ${b.height}))
  s.name = "${luaEscape(args.name)}"
  ${c ? `s.center = Rectangle(${c.x}, ${c.y}, ${c.width}, ${c.height})` : ""}
  ${p ? `s.pivot = Point(${p.x}, ${p.y})` : ""}
  ${args.data != null ? `s.data = "${luaEscape(args.data)}"` : ""}
  ok_result({ name = "${luaEscape(args.name)}", updated = false })
end
save(spr)
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "delete_slice",
    description: "Delete a slice by name.",
    schema: { file: fileArg, name: z.string().min(1) },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
local found = false
for _, s in ipairs(spr.slices) do
  if s.name == "${luaEscape(args.name)}" then found = true break end
end
if not found then return error("Slice not found: ${luaEscape(args.name)}") end
spr:deleteSlice("${luaEscape(args.name)}")
save(spr)
ok_result({ deleted = "${luaEscape(args.name)}" })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "get_slice_pixels",
    description:
      "Read a slice's region of the composited frame as a compact palette + char rows (same format " +
      "pixel_map accepts). The token-efficient way to grab a named part of the sprite.",
    schema: {
      file: fileArg,
      name: z.string().min(1),
      frame: z.number().int().min(1).default(1),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
if ${args.frame ?? 1} < 1 or ${args.frame ?? 1} > #spr.frames then error("Frame out of range") end
local r = (function()
  for _, s in ipairs(spr.slices) do
    if s.name == "${luaEscape(args.name)}" then return s.bounds end
  end
  error("Slice not found: ${luaEscape(args.name)}")
end)()
local img = render_layers(spr, ${args.frame ?? 1}, "")
local rows = {}
for py = r.y, r.y + r.height - 1 do
  local cells = {}
  for px = r.x, r.x + r.width - 1 do
    local v = (px >= 0 and py >= 0 and px < img.width and py < img.height) and img:getPixel(px, py) or 0
    if pc.rgbaA(v) > 0 then
      cells[#cells + 1] = string.format("%02x%02x%02x%02x", pc.rgbaR(v), pc.rgbaG(v), pc.rgbaB(v), pc.rgbaA(v))
    else
      cells[#cells + 1] = "."
    end
  end
  rows[#rows + 1] = cells
end
ok_result({ rows = rows, x = r.x, y = r.y, width = r.width, height = r.height })
`;
      return bodyResult(ctx, body);
    },
  },
];
