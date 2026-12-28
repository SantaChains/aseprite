import { z } from "zod";
import { composePixelMap, gridToPixelMap, type Pixel } from "../core/pixelmap.js";
import { luaColor, luaEscape } from "../core/security.js";
import { bodyResult, fail, json, type ToolDef } from "./registry.js";
import { luaOpen, readHexRowsChunked, spritePath } from "./common.js";

const fileArg = z.string().describe("Sprite .aseprite file path");
const layerArg = z.string().optional().describe("Layer name (default: first layer); supports group/child paths");
const frameArg = z.number().int().min(1).optional().describe("Frame number, 1-based (default 1)");

// Embed a pixel list as a Lua table of {x, y, Color{...}}.
function pixelsLua(pixels: Pixel[]): string {
  return "{" + pixels.map(([x, y, c]) => `{${x},${y},${luaColor(c)}}`).join(",") + "}";
}

function targetLua(args: Record<string, any>): string {
  const layer = args.layer ? `"${luaEscape(args.layer)}"` : "nil";
  const frame = args.frame ?? "nil";
  return `local cel = target_cel(spr, ${layer}, ${frame}, true)\nlocal img, commit_img = cel_img(cel)`;
}

function activeLua(args: Record<string, any>): string {
  const layer = args.layer ? `resolve_layer(spr, "${luaEscape(args.layer)}")` : "resolve_layer(spr, nil)";
  return `app.activeSprite = spr\napp.activeLayer = ${layer}\napp.activeFrame = spr.frames[${args.frame ?? 1}]`;
}

export const drawingTools: ToolDef[] = [
  {
    name: "draw_pixels",
    description: "Set individual exact pixels [x, y, color]. For many pixels prefer pixel_map (far fewer tokens).",
    schema: {
      file: fileArg,
      pixels: z.array(z.tuple([z.number().int(), z.number().int(), z.string()])).min(1).describe("List of [x, y, #hex]"),
      symmetry: z.enum(["none", "x", "y", "xy"]).default("none")
        .describe("Also draw each pixel mirrored around the canvas center (x = horizontally, y = vertically)"),
      layer: layerArg,
      frame: frameArg,
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const pts = pixelsLua(args.pixels as Pixel[]);
      const sym = args.symmetry && args.symmetry !== "none" ? args.symmetry : null;
      const symLua = !sym
        ? ""
        : sym === "xy"
          ? `local mx, my = spr.width - 1 - p[1], spr.height - 1 - p[2]
    pset(img, mx, my, p[3]); pset(img, p[1], my, p[3]); pset(img, mx, p[2], p[3])`
          : sym === "x"
            ? `pset(img, spr.width - 1 - p[1], p[2], p[3])`
            : `pset(img, p[1], spr.height - 1 - p[2], p[3])`;
      const body = `
${luaOpen(file)}
${targetLua(args)}
local pts = ${pts}
app.transaction(function()
  for _, p in ipairs(pts) do
    pset(img, p[1], p[2], p[3])
    ${symLua}
  end
  commit_img()
end)
save(spr)
ok_result({ drawn = #pts, symmetry = "${args.symmetry}" })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "pixel_map",
    description:
      "Token-efficient drawing: a palette of single-char keys + one text string per pixel row. " +
      "'.' and space leave a pixel unchanged; map a key to '#00000000' to erase. " +
      'Example: palette {"k":"#222034","y":"#fbf236"}, rows ["..kk..",".kyyk.","kyyyyk"]. ' +
      "Repeated parts: define stamps once, place them with [name, x, y, flip].",
    schema: {
      file: fileArg,
      palette: z.record(z.string(), z.string()).optional().describe("Single char -> hex color"),
      rows: z.array(z.string()).optional().describe("One string per pixel row, top to bottom"),
      x: z.number().int().default(0),
      y: z.number().int().default(0),
      stamps: z.record(z.string(), z.object({ rows: z.array(z.string()), palette: z.record(z.string(), z.string()).optional() })).optional(),
      place: z.array(z.tuple([z.string(), z.number().int(), z.number().int(), z.enum(["h", "v", "hv"]).optional()])).optional(),
      layer: layerArg,
      frame: frameArg,
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      let pixels: Pixel[];
      try {
        pixels = composePixelMap({ palette: args.palette, rows: args.rows, x: args.x ?? 0, y: args.y ?? 0, stamps: args.stamps, place: args.place as any });
      } catch (err) {
        return fail((err as Error).message);
      }
      const hasRows = Array.isArray(args.rows) && args.rows.length > 0;
      const hasPlace = Array.isArray(args.place) && args.place.length > 0;
      if (!hasRows && !hasPlace) {
        return fail("pixel_map needs 'rows' (with 'palette') or non-empty 'place' stamps to draw; nothing was drawn", [
          "Pass rows like ['.k.','kkk'] with palette { k: '#ff0000' }, or stamps + place",
        ]);
      }
      if (!pixels.length) return json({ drawn: 0 });
      const body = `
${luaOpen(file)}
${targetLua(args)}
local pts = ${pixelsLua(pixels)}
app.transaction(function()
  for _, p in ipairs(pts) do pset(img, p[1], p[2], p[3]) end
  commit_img()
end)
save(spr)
ok_result({ drawn = #pts })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "read_pixels",
    description:
      "Read a rectangle back as a compact palette + char rows (same format pixel_map accepts). Edit rows and send back. " +
      "Read-only (does not create/normalize cels). Colors beyond 62 single-char keys are reported via omittedColors/warning.",
    schema: {
      file: fileArg,
      x: z.number().int().default(0),
      y: z.number().int().default(0),
      width: z.number().int().min(1).optional(),
      height: z.number().int().min(1).optional(),
      layer: layerArg,
      frame: frameArg,
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const x0 = args.x ?? 0, y0 = args.y ?? 0;
      const w = args.width !== undefined ? String(args.width) : "(spr.width)";
      const h = args.height !== undefined ? String(args.height) : "(spr.height)";
      const layerLua = args.layer ? `"${luaEscape(args.layer)}"` : "nil";
      const frameLua = String(args.frame ?? 1);
      const setupLua = `${luaOpen(file)}
local __l = resolve_layer(spr, ${layerLua})
if ${frameLua} < 1 or ${frameLua} > #spr.frames then error("Frame out of range: " .. tostring(${frameLua})) end
local cel = (not __l.isGroup) and __l:cel(${frameLua}) or nil
local img = cel and cel.image or nil
local CX, CY = cel and cel.position.x or 0, cel and cel.position.y or 0
local RX, RY, RW, RH = ${x0}, ${y0}, ${w}, ${h}
local OX, OY = -CX, -CY`;
      const r = await readHexRowsChunked(ctx, setupLua, false);
      if (!r.ok) return fail(r.error);
      const pm = gridToPixelMap(r.value.rows);
      return json({
        x: r.value.x, y: r.value.y, width: r.value.w, height: r.value.h,
        ...pm,
        ...(pm.omittedColors > 0
          ? { warning: `${pm.omittedColors} distinct opaque colors exceed the 62 single-char keys and are shown as '.' (keep unchanged); this pixel_map is LOSSY if moved — use pixel positions or a smaller crop.` }
          : {}),
      });
    },
  },
  {
    name: "draw_line",
    description: "Draw a line. thickness=1 uses a pixel-perfect Bresenham stroke; thicker uses Aseprite's native brush.",
    schema: {
      file: fileArg,
      x1: z.number().int(), y1: z.number().int(), x2: z.number().int(), y2: z.number().int(),
      color: z.string().default("#000000"),
      thickness: z.number().int().min(1).max(64).default(1),
      layer: layerArg, frame: frameArg,
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const thick = args.thickness ?? 1;
      let body: string;
      if (thick <= 1) {
        body = `
${luaOpen(file)}
${targetLua(args)}
local c = ${luaColor(args.color ?? "#000000")}
local x0,y0,x1,y1 = ${args.x1},${args.y1},${args.x2},${args.y2}
local dx=math.abs(x1-x0); local sx=x0<x1 and 1 or -1
local dy=-math.abs(y1-y0); local sy=y0<y1 and 1 or -1
local err=dx+dy
app.transaction(function()
  while true do
    pset(img,x0,y0,c)
    if x0==x1 and y0==y1 then break end
    local e2=2*err
    if e2>=dy then err=err+dy; x0=x0+sx end
    if e2<=dx then err=err+dx; y0=y0+sy end
  end
  commit_img()
end)
save(spr)
ok_result({ drawn = true })
`;
      } else {
        body = `
${luaOpen(file)}
${activeLua(args)}
app.transaction(function()
  app.useTool{ tool="line", color=${luaColor(args.color ?? "#000000")}, brush=Brush{ size=${thick} }, points={ Point(${args.x1},${args.y1}), Point(${args.x2},${args.y2}) } }
end)
save(spr)
ok_result({ drawn = true })
`;
      }
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "draw_rectangle",
    description: "Draw a rectangle via Aseprite's native tool. Two inclusive corners (x,y) and (x+width-1, y+height-1).",
    schema: {
      file: fileArg,
      x: z.number().int(), y: z.number().int(), width: z.number().int().min(1), height: z.number().int().min(1),
      color: z.string().default("#000000"), fill: z.boolean().default(false),
      thickness: z.number().int().min(1).max(64).default(1),
      layer: layerArg, frame: frameArg,
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const tool = args.fill ? "filled_rectangle" : "rectangle";
      const x2 = args.x + args.width - 1, y2 = args.y + args.height - 1;
      const body = `
${luaOpen(file)}
${activeLua(args)}
app.transaction(function()
  app.useTool{ tool="${tool}", color=${luaColor(args.color ?? "#000000")}, brush=Brush{ size=${args.thickness ?? 1} }, points={ Point(${args.x},${args.y}), Point(${x2},${y2}) } }
end)
save(spr)
ok_result({ drawn = true })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "draw_circle",
    description: "Draw a circle/ellipse via Aseprite's native tool, from bounding-box corners.",
    schema: {
      file: fileArg,
      cx: z.number().int(), cy: z.number().int(), radius: z.number().int().min(1),
      color: z.string().default("#000000"), fill: z.boolean().default(false),
      thickness: z.number().int().min(1).max(64).default(1),
      layer: layerArg, frame: frameArg,
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const tool = args.fill ? "filled_ellipse" : "ellipse";
      const r = args.radius;
      const body = `
${luaOpen(file)}
${activeLua(args)}
app.transaction(function()
  app.useTool{ tool="${tool}", color=${luaColor(args.color ?? "#000000")}, brush=Brush{ size=${args.thickness ?? 1} }, points={ Point(${args.cx - r},${args.cy - r}), Point(${args.cx + r},${args.cy + r}) } }
end)
save(spr)
ok_result({ drawn = true })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "fill_area",
    description: "Paint-bucket flood fill at (x, y) with optional tolerance and contiguous flag. " +
      "Guarded: the fill is diffed pixel-by-pixel afterwards; when it changed more than max_pixels " +
      "(default: the whole canvas area) the cel is rolled back and the tool reports rolled_back=true " +
      "instead of silently flooding an unbounded region.",
    schema: {
      file: fileArg,
      x: z.number().int(), y: z.number().int(), color: z.string(),
      tolerance: z.number().int().min(0).max(255).default(0),
      contiguous: z.boolean().default(true),
      max_pixels: z.number().int().min(1).optional()
        .describe("Fill cap: roll back when more than this many pixels change (default: full canvas)"),
      layer: layerArg, frame: frameArg,
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const cap = args.max_pixels ?? "spr.width * spr.height";
      const layer = args.layer ? `"${luaEscape(args.layer)}"` : "nil";
      const frame = args.frame ?? "nil";
      const body = `
${luaOpen(file)}
${activeLua(args)}
local cel = target_cel(spr, ${layer}, ${frame}, true)
local before = Image(cel.image)
local beforePos = Point(cel.position.x, cel.position.y)
app.transaction(function()
  app.useTool{ tool="paint_bucket", color=${luaColor(args.color)}, points={ Point(${args.x},${args.y}) }, tolerance=${args.tolerance ?? 0}, contiguous=${args.contiguous ?? true} }
end)
-- The tool may TRIM the cel to its dirty rect, so diff in canvas coordinates
-- over the union of both cels' bounds; out-of-bounds counts as transparent 0.
-- Content that the trim drops from the cel then still registers as a change.
local after = cel.image
local afterPos = cel.position
local function cel_get(img, pos, cx, cy)
  local x, y = cx - pos.x, cy - pos.y
  if x < 0 or y < 0 or x >= img.width or y >= img.height then return 0 end
  return img:getPixel(x, y)
end
local changed = 0
local x0 = math.min(beforePos.x, afterPos.x)
local y0 = math.min(beforePos.y, afterPos.y)
local x1 = math.max(beforePos.x + before.width - 1, afterPos.x + after.width - 1)
local y1 = math.max(beforePos.y + before.height - 1, afterPos.y + after.height - 1)
for cy = y0, y1 do
  for cx = x0, x1 do
    if cel_get(before, beforePos, cx, cy) ~= cel_get(after, afterPos, cx, cy) then
      changed = changed + 1
    end
  end
end
if changed > ${cap} then
  -- Re-resolve the cel: the tool transaction replaced the old object, and an
  -- assignment on the stale handle lands on a detached cel. Restore as a
  -- full-canvas image so the trim cannot lose position or content.
  local cel2 = target_cel(spr, ${layer}, ${frame}, true)
  app.transaction(function()
    local restore = Image(spr.width, spr.height, spr.colorMode)
    restore:drawImage(before, beforePos)
    cel2.image = restore
    cel2.position = Point(0, 0)
  end)
  save(spr)
  ok_result({ rolled_back = true, changed = changed, cap = ${cap}, message = "fill exceeded cap and was rolled back; draw the containing outline first" })
else
  save(spr)
  ok_result({ filled_pixels = changed, cap = ${cap} })
end
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "apply_dither_gradient",
    domain: "fx",
    description:
      "Fill a rectangle with a two-color gradient using Bayer 4x4 ordered dithering — the classic pixel-art blend " +
      "that introduces no intermediate colors. Gradient runs color_start (top/left) to color_end (bottom/right).",
    schema: {
      file: fileArg,
      x: z.number().int(), y: z.number().int(), width: z.number().int().min(1), height: z.number().int().min(1),
      color_start: z.string(), color_end: z.string(),
      horizontal: z.boolean().default(false),
      layer: layerArg, frame: frameArg,
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const axis = args.horizontal ? `px - ${args.x}` : `py - ${args.y}`;
      const span = args.horizontal ? args.width : args.height;
      const body = `
${luaOpen(file)}
${targetLua(args)}
local bayer = {
  { 0,  8,  2, 10},
  {12,  4, 14,  6},
  { 3, 11,  1,  9},
  {15,  7, 13,  5},
}
local c1 = ${luaColor(args.color_start)}
local c2 = ${luaColor(args.color_end)}
app.transaction(function()
  for py = ${args.y}, ${args.y + args.height - 1} do
    for px = ${args.x}, ${args.x + args.width - 1} do
      local f = (${axis}) / math.max(1, ${span - 1})
      local t = (bayer[(py % 4) + 1][(px % 4) + 1] + 0.5) / 16
      pset(img, px, py, f >= t and c2 or c1)
    end
  end
  commit_img()
end)
save(spr)
ok_result({ filled = true, direction = "${args.horizontal ? "horizontal" : "vertical"}" })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
];