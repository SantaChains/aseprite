import { z } from "zod";
import { composePixelMap, gridToPixelMap, type Pixel } from "../core/pixelmap.js";
import { luaColor } from "../core/security.js";
import { bodyResult, fail, json, runBody, type ToolDef } from "./registry.js";
import { luaOpen, spritePath } from "./common.js";

const fileArg = z.string().describe("Sprite .aseprite file path");
const layerArg = z.string().optional().describe("Layer name (default: first layer); supports group/child paths");
const frameArg = z.number().int().min(1).optional().describe("Frame number, 1-based (default 1)");

// Embed a pixel list as a Lua table of {x, y, Color{...}}.
function pixelsLua(pixels: Pixel[]): string {
  return "{" + pixels.map(([x, y, c]) => `{${x},${y},${luaColor(c)}}`).join(",") + "}";
}

function targetLua(args: Record<string, any>): string {
  const layer = args.layer ? `"${args.layer.replace(/"/g, '\\"')}"` : "nil";
  const frame = args.frame ?? "nil";
  return `local cel = target_cel(spr, ${layer}, ${frame}, true)\nlocal img, commit_img = cel_img(cel)`;
}

function activeLua(args: Record<string, any>): string {
  const layer = args.layer ? `resolve_layer(spr, "${args.layer.replace(/"/g, '\\"')}")` : "spr.layers[1]";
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
    description: "Read a rectangle back as a compact palette + char rows (same format pixel_map accepts). Edit rows and send back.",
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
      const w = args.width ?? "spr.width";
      const h = args.height ?? "spr.height";
      const body = `
${luaOpen(file)}
${targetLua(args)}
local rows = {}
local pal = (spr.colorMode == ColorMode.INDEXED) and get_palette(spr) or nil
local function dec(v)
  if pal then
    if v == spr.transparentColor then return 0, 0, 0, 0 end
    local c = pal:getColor(v)
    return c.red, c.green, c.blue, c.alpha
  elseif spr.colorMode == ColorMode.GRAY then
    local a = pc.grayaA(v)
    if a == 0 then return 0, 0, 0, 0 end
    local g = pc.grayaV(v)
    return g, g, g, a
  else
    local a = pc.rgbaA(v)
    if a == 0 then return 0, 0, 0, 0 end
    return pc.rgbaR(v), pc.rgbaG(v), pc.rgbaB(v), a
  end
end
for j = ${args.y ?? 0}, ${args.y ?? 0} + (${h}) - 1 do
  local row = ""
  for i = ${args.x ?? 0}, ${args.x ?? 0} + (${w}) - 1 do
    local r, g, b, al = dec(img:getPixel(i, j))
    row = row .. string.format("%02x%02x%02x%02x", r, g, b, al)
  end
  rows[#rows + 1] = row
end
ok_result({ rows = rows, x = ${args.x ?? 0}, y = ${args.y ?? 0} })
`;
      const r = await runBody(ctx, body);
      if (!r.ok) return fail(r.error ?? "read failed");
      const rows = (r.data?.rows as string[]) ?? [];
      const cells = rows.map((row) => row.match(/.{8}/g) ?? []);
      return json({ x: args.x ?? 0, y: args.y ?? 0, ...gridToPixelMap(cells) });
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
    description: "Paint-bucket flood fill at (x, y) with optional tolerance and contiguous flag.",
    schema: {
      file: fileArg,
      x: z.number().int(), y: z.number().int(), color: z.string(),
      tolerance: z.number().int().min(0).max(255).default(0),
      contiguous: z.boolean().default(true),
      layer: layerArg, frame: frameArg,
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
${activeLua(args)}
app.transaction(function()
  app.useTool{ tool="paint_bucket", color=${luaColor(args.color)}, points={ Point(${args.x},${args.y}) }, tolerance=${args.tolerance ?? 0}, contiguous=${args.contiguous ?? true} }
end)
save(spr)
ok_result({ filled = true })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "apply_dither_gradient",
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