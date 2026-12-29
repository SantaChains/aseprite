import { z } from "zod";
import { luaEscape } from "../core/security.js";
import { bodyResult, fail, json, type ToolDef } from "./registry.js";
import { luaOpen, readHexRowsChunked, spritePath } from "./common.js";

const fileArg = z.string().describe("Sprite .aseprite file path");

export const sliceTools: ToolDef[] = [
  {
    name: "list_slices",
    description:
      "List the sprite's slices with bounds, 9-patch center rect, pivot and user data. " +
      "Slices mark reusable regions (characters, props, UI parts) for export.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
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
      "pivot sets the anchor point. An existing slice with the same name is updated in place: " +
      "fields you provide are replaced and fields you omit keep their previous values.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg,
      name: z.string().min(1).describe("Unique slice name (an existing slice with this name is updated in place)"),
      bounds: z.object({ x: z.number().int().min(0), y: z.number().int().min(0), width: z.number().int().min(1), height: z.number().int().min(1) }).describe("Slice rectangle {x, y, width, height} in sprite pixel coordinates (x>=0, y>=0, width>=1, height>=1)"),
      center: z.object({ x: z.number().int().min(0), y: z.number().int().min(0), width: z.number().int().min(1), height: z.number().int().min(1) })
        .optional().describe("9-patch inner stretchable center rect with x/y RELATIVE to bounds top-left (borders outside center stay fixed); omit for non-9-patch slice"),
      pivot: z.object({ x: z.number().int(), y: z.number().int() }).optional().describe("Slice pivot {x, y} RELATIVE to slice bounds top-left (Aseprite Lua Slice.pivot convention, not sprite-absolute); omit for no pivot"),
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
  app.transaction(function()
    existing.bounds = Rectangle(${b.x}, ${b.y}, ${b.width}, ${b.height})
    ${c ? `existing.center = Rectangle(${c.x}, ${c.y}, ${c.width}, ${c.height})` : ""}
    ${p ? `existing.pivot = Point(${p.x}, ${p.y})` : ""}
    ${args.data != null ? `existing.data = "${luaEscape(args.data)}"` : ""}
  end)
  ok_result({ name = "${luaEscape(args.name)}", updated = true })
else
  local s
  app.transaction(function()
    s = spr:newSlice(Rectangle(${b.x}, ${b.y}, ${b.width}, ${b.height}))
    s.name = "${luaEscape(args.name)}"
    ${c ? `s.center = Rectangle(${c.x}, ${c.y}, ${c.width}, ${c.height})` : ""}
    ${p ? `s.pivot = Point(${p.x}, ${p.y})` : ""}
    ${args.data != null ? `s.data = "${luaEscape(args.data)}"` : ""}
  end)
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
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    schema: { file: fileArg, name: z.string().min(1).describe("Exact name of the slice to delete") },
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
      "Read a slice's region of the composited frame as rows (rows[y][x]) of 8-char 'rrggbbaa' hex strings, " +
      "with '.' for transparent cells. Read-only and transported in bounded strips.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg,
      name: z.string().min(1).describe("Exact name of the slice whose bounds are read"),
      frame: z.number().int().min(1).default(1).describe("1-based frame index to composite and read the slice region from (default 1)"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const frame = args.frame ?? 1;
      const setupLua = `${luaOpen(file)}
if ${frame} < 1 or ${frame} > #spr.frames then error("Frame out of range") end
local r = (function()
  for _, s in ipairs(spr.slices) do
    if s.name == "${luaEscape(args.name)}" then return s.bounds end
  end
  error("Slice not found: ${luaEscape(args.name)}")
end)()
local img = render_layers(spr, ${frame}, "")
local RX, RY, RW, RH = r.x, r.y, r.width, r.height
local OX, OY = 0, 0`;
      const r = await readHexRowsChunked(ctx, setupLua, true);
      if (!r.ok) return fail(r.error);
      return json({ x: r.value.x, y: r.value.y, width: r.value.w, height: r.value.h, rows: r.value.rows });
    },
  },
];
