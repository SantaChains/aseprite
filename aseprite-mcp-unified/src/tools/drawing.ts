import { readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { z } from "zod";
import { composePixelMap, gridToPixelMap, MAX_PIXELS, PALETTE_KEYS, type Pixel } from "../core/pixelmap.js";
import { luaColor, luaEscape, rejectTraversal, resolveUserPath } from "../core/security.js";
import { bodyResult, fail, json, type ToolDef } from "./registry.js";
import { luaOpen, readHexRowsChunked, spritePath } from "./common.js";

const fileArg = z.string().describe("Sprite file path (.aseprite; a single-frame .png is opened and saved back in place)");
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

// Compact Lua encoding: deduplicate Color userdata once into `cols` and emit
// only {x, y, colorIndex} triples (~12 bytes/pixel vs ~60 bytes with inline Color{}).
function encodeGroups(groups: Array<{ frame?: number; pixels: Pixel[] }>) {
  const ciByHex = new Map<string, number>();
  const cols: string[] = [];
  let totalDrawn = 0, totalErased = 0;
  const groupsLua = groups.map((g) => {
    const cells: string[] = [];
    let erased = 0;
    for (const [x, y, c] of g.pixels) {
      const hex = c.toLowerCase();
      if (hex === "#00000000") { erased++; totalErased++; }
      let ci = ciByHex.get(hex);
      if (!ci) {
        ci = cols.length + 1;
        ciByHex.set(hex, ci);
        cols.push(luaColor(hex));
      }
      cells.push(`{${x},${y},${ci}}`);
    }
    totalDrawn += g.pixels.length;
    return `{ frame = ${g.frame !== undefined ? g.frame : "nil"}, erased = ${erased}, pts = {${cells.join(",")}} }`;
  }).join(",\n");
  return { colsLua: `{${cols.join(",")}}`, groupsLua: `{${groupsLua}}`, totalDrawn, totalErased };
}

const paletteShape = z.record(z.string(), z.string()).optional().describe("Single character -> hex color (#rrggbb or #rrggbbaa). '.' and space are reserved for 'leave unchanged' (they never erase; map a key to '#00000000' to erase).");
const rowsShape = z.array(z.string()).optional().describe("One string per pixel row, top to bottom. Each character indexes into palette (except '.'/space, which leave that pixel unchanged — use a #00000000 palette key to erase).");
const stampsShape = z.record(z.string(), z.object({ rows: z.array(z.string()), palette: paletteShape }))
  .optional().describe("Reusable stamp definitions referenced by place ([stampName, x, y, flip]).");
const placeShape = z.array(z.tuple([z.string(), z.number().int(), z.number().int(), z.enum(["h", "v", "hv"]).optional()]))
  .optional().describe("Stamp placements: [stampName, originX, originY, optionalFlip]. Later placements overwrite earlier ones.");

const MAX_PIXEL_MAP_FILE_BYTES = 8 * 1024 * 1024;
function readRowsFileAbs(abs: string): string[] {
  const st = statSync(abs);
  if (st.size > MAX_PIXEL_MAP_FILE_BYTES) throw new Error(`rowsFile exceeds ${MAX_PIXEL_MAP_FILE_BYTES} byte limit`);
  let text = readFileSync(abs, "utf-8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  text = text.replace(/\r\n?/g, "\n");
  if (text.endsWith("\n")) text = text.slice(0, -1);
  return text.length ? text.split("\n") : [];
}
function readRowsFile(file: string): string[] {
  return readRowsFileAbs(resolveUserPath(file));
}
// Resolve a rowsFile reference found inside jsonFile: relative paths are
// relative to the JSON file's directory, absolute paths stay absolute.
function readRowsFileFrom(ref: unknown, baseDir: string): string[] {
  if (typeof ref !== "string" || !ref) throw new Error("rowsFile must be a non-empty string path");
  rejectTraversal(ref);
  return readRowsFileAbs(resolveUserPath(isAbsolute(ref) ? ref : resolve(baseDir, ref)));
}
function rejectUnknownKeys(obj: Record<string, unknown>, allowed: readonly string[], where: string): void {
  const unknown = Object.keys(obj).filter((k) => !allowed.includes(k));
  if (unknown.length) {
    throw new Error(`${where} has unknown field(s): ${unknown.join(", ")}. Allowed fields: ${allowed.join(", ")}`);
  }
}

export const drawingTools: ToolDef[] = [
  {
    name: "draw_pixels",
    description: "Set individual exact pixels [x, y, color]. For many pixels prefer pixel_map (far fewer tokens). Off-canvas pixels are skipped and counted in outOfBounds.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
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
          ? `put(spr.width - 1 - p[1], spr.height - 1 - p[2], p[3]); put(spr.width - 1 - p[1], p[2], p[3]); put(p[1], spr.height - 1 - p[2], p[3])`
          : sym === "x"
            ? `put(spr.width - 1 - p[1], p[2], p[3])`
            : `put(p[1], spr.height - 1 - p[2], p[3])`;
      const body = `
${luaOpen(file)}
${targetLua(args)}
local pts = ${pts}
local written, clipped = 0, 0
local function put(x, y, c)
  if x >= 0 and y >= 0 and x < img.width and y < img.height then pset(img, x, y, c); written = written + 1
  else clipped = clipped + 1 end
end
app.transaction(function()
  for _, p in ipairs(pts) do
    put(p[1], p[2], p[3])
    ${symLua}
  end
  commit_img()
end)
save(spr)
local out = { drawn = written, symmetry = "${args.symmetry}" }
if clipped > 0 then out.outOfBounds = clipped end
ok_result(out)
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "pixel_map",
    description:
      "Token-efficient drawing: single-char palette keys + one string per pixel row (.aseprite or single-frame .png). " +
      "'.' and space leave pixels unchanged (NOT erase; map a key to '#00000000' to erase). " +
      "Repeat parts via stamps + place [name,x,y,flip]. " +
      "Large inputs: rowsFile (text lines), jsonFile (JSON; may contain rowsFile relative to the JSON dir), " +
      "or frames:[{frame,rows}] for multi-frame draws in ONE transaction/save. " +
      "Caps: 65536 pixels/frame, 131072/call. drawn = actual in-bounds writes (incl. erase cells; erased/outOfBounds); '.'/space never count. " +
      "Compare matrixRows/matrixCols with sprite size for dropped rows. " +
      "INDEXED sprites: out-of-palette colors snap to nearest entry and report snappedColors/paletteWarning (strictColors=true errors before writing).",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg,
      palette: paletteShape,
      rows: rowsShape,
      x: z.number().int().optional().describe("X origin of rows (0-based, default 0)"),
      y: z.number().int().optional().describe("Y origin of rows (0-based, default 0)"),
      stamps: stampsShape,
      place: placeShape,
      rowsFile: z.string().optional().describe("Path to a local text file with one pixel row per line (CRLF/LF ok). Requires inline `palette`. Mutually exclusive with rows/jsonFile/frames."),
      jsonFile: z.string().optional().describe("Path to a local JSON object holding a pixel_map payload ({palette, rows|rowsFile, stamps, place, x, y} or {palette, frames}). Unknown fields are rejected. Inline x/y/layer may override. Mutually exclusive with rows/rowsFile/frames."),
      frames: z.array(z.object({
        frame: z.number().int().min(1).describe("Target frame number (1-based)"),
        palette: paletteShape.describe("Optional per-frame palette merged over the top-level palette"),
        rows: rowsShape,
        x: z.number().int().optional().describe("X origin for this frame (default 0)"),
        y: z.number().int().optional().describe("Y origin for this frame (default 0)"),
        place: placeShape,
      })).optional().describe("Batch multi-frame drawing: draw many frames in one transaction/save. Uses shared top-level palette unless overridden per frame. Mutually exclusive with top-level rows/rowsFile."),
      createFrames: z.boolean().optional().describe("When true, auto-append empty frames up to the highest requested frame index (default false: out-of-range frames error before any mutation)"),
      strictColors: z.boolean().optional().describe("INDEXED sprites: when true, error before drawing if any color is missing from the palette (default false: snap to nearest + report)"),
      save: z.boolean().optional().describe("Save the file after drawing in batch mode (default true). Worker/live: false skips this call's disk write; flush later with save=true"),
      layer: layerArg,
      frame: frameArg,
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const defaultFrame = args.frame ?? 1;
      const failNeeds = () => fail(
        "pixel_map needs 'rows' (with 'palette') or non-empty 'place' stamps to draw; nothing was drawn",
        ["Pass rows like ['.k.','kkk'] with palette { k: '#ff0000' }, or stamps + place", "Or pass rowsFile / jsonFile / frames to avoid inline matrices"],
      );

      type TargetGroup = { frame?: number; rows: string[]; cols: number; pixels: Pixel[] };
      // Max row width without spreading rows into Math.max — rowsFile can hold
      // up to 8MB of lines and a giant spread would blow the call stack.
      const rowCols = (rows: string[]): number => rows.reduce((m, r) => Math.max(m, Array.from(r).length), 0);
      const groups: TargetGroup[] = [];
      try {
        if (args.rowsFile !== undefined) {
          if (args.rows !== undefined || args.frames !== undefined || args.jsonFile !== undefined) {
            return fail("pixel_map: rowsFile cannot be combined with rows, frames, or jsonFile.");
          }
          const rows = readRowsFile(args.rowsFile);
          const pixels = composePixelMap({ palette: args.palette, rows, x: args.x ?? 0, y: args.y ?? 0 });
          groups.push({ frame: defaultFrame, rows, cols: rowCols(rows), pixels });
        } else if (args.jsonFile !== undefined) {
          if (args.rows !== undefined || args.rowsFile !== undefined || args.frames !== undefined) {
            return fail("pixel_map: jsonFile cannot be combined with inline rows, rowsFile, or frames (pass overrides via palette/x/y/layer).");
          }
          const abs = resolveUserPath(args.jsonFile);
          if (statSync(abs).size > MAX_PIXEL_MAP_FILE_BYTES) return fail(`jsonFile exceeds ${MAX_PIXEL_MAP_FILE_BYTES} byte limit: ${abs}`);
          const parsedJson = JSON.parse(readFileSync(abs, "utf-8"));
          if (!parsedJson || typeof parsedJson !== "object" || Array.isArray(parsedJson)) {
            return fail("pixel_map jsonFile must contain a JSON object");
          }
          const fj = parsedJson as Record<string, any>;
          const jsonDir = dirname(abs);
          rejectUnknownKeys(fj, ["palette", "rows", "rowsFile", "stamps", "place", "x", "y", "frames"], "pixel_map jsonFile");
          const mergedPalette = { ...(fj.palette ?? {}), ...(args.palette ?? {}) };
          if (fj.frames !== undefined) {
            if (!Array.isArray(fj.frames)) throw new Error("jsonFile.frames must be an array");
            if (args.frame !== undefined) return fail("pixel_map: do not pass top-level frame together with jsonFile.frames.");
            fj.frames.forEach((entry: any, idx: number) => {
              if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
                throw new Error(`jsonFile.frames[${idx}] must be an object`);
              }
              rejectUnknownKeys(entry, ["frame", "palette", "rows", "rowsFile", "stamps", "x", "y", "place"], `jsonFile.frames[${idx}]`);
              if (entry.rows !== undefined && entry.rowsFile !== undefined) {
                throw new Error(`jsonFile.frames[${idx}]: rows cannot be combined with rowsFile`);
              }
              let rows: string[];
              if (entry.rowsFile !== undefined) rows = readRowsFileFrom(entry.rowsFile, jsonDir);
              else if (entry.rows !== undefined) {
                if (!Array.isArray(entry.rows)) throw new Error(`jsonFile.frames[${idx}].rows must be an array of strings`);
                rows = entry.rows as string[];
              } else rows = [];
              const pixels = composePixelMap({
                palette: { ...mergedPalette, ...(entry.palette ?? {}) }, rows,
                x: entry.x ?? args.x ?? 0, y: entry.y ?? args.y ?? 0,
                stamps: entry.stamps ?? fj.stamps, place: entry.place,
              });
              groups.push({ frame: entry.frame, rows, cols: rowCols(rows), pixels });
            });
          } else {
            if (fj.rows !== undefined && fj.rowsFile !== undefined) {
              throw new Error("jsonFile: rows cannot be combined with rowsFile");
            }
            let rows: string[];
            if (fj.rowsFile !== undefined) rows = readRowsFileFrom(fj.rowsFile, jsonDir);
            else if (fj.rows !== undefined) {
              if (!Array.isArray(fj.rows)) throw new Error("jsonFile.rows must be an array of strings");
              rows = fj.rows as string[];
            } else rows = [];
            const hasRows = rows.length > 0;
            const hasPlace = Array.isArray(fj.place) && fj.place.length > 0;
            if (!hasRows && !hasPlace) return failNeeds();
            const pixels = composePixelMap({
              palette: mergedPalette, rows, x: args.x ?? fj.x ?? 0, y: args.y ?? fj.y ?? 0,
              stamps: fj.stamps, place: fj.place,
            });
            groups.push({ frame: defaultFrame, rows, cols: rowCols(rows), pixels });
          }
        } else if (Array.isArray(args.frames)) {
          if (args.rows !== undefined || args.rowsFile !== undefined) {
            return fail("pixel_map: frames cannot be combined with top-level rows or rowsFile (pass shared palette at top level).");
          }
          if (args.frame !== undefined) return fail("pixel_map: pass frame numbers inside frames[] entries, not top-level frame.");
          const seen = new Set<number>();
          for (const entry of args.frames as Array<Record<string, any>>) {
            const fi = Number(entry.frame);
            if (seen.has(fi)) return fail(`pixel_map: duplicate frame ${fi} in frames array`);
            seen.add(fi);
            const rows = Array.isArray(entry.rows) ? entry.rows as string[] : [];
            const hasRows = rows.length > 0;
            const hasPlace = Array.isArray(entry.place) && entry.place.length > 0;
            if (!hasRows && !hasPlace) return fail(`pixel_map: frame ${fi} entry has neither rows nor place.`);
            const pixels = composePixelMap({
              palette: { ...(args.palette ?? {}), ...(entry.palette ?? {}) },
              rows, x: entry.x ?? args.x ?? 0, y: entry.y ?? args.y ?? 0,
              stamps: args.stamps, place: entry.place,
            });
            groups.push({ frame: fi, rows, cols: rowCols(rows), pixels });
          }
        } else {
          const rows = args.rows ?? [];
          const hasRows = Array.isArray(rows) && rows.length > 0;
          const hasPlace = Array.isArray(args.place) && args.place.length > 0;
          if (!hasRows && !hasPlace) return failNeeds();
          const pixels = composePixelMap({
            palette: args.palette, rows, x: args.x ?? 0, y: args.y ?? 0,
            stamps: args.stamps, place: args.place as any,
          });
          groups.push({ frame: defaultFrame, rows, cols: rowCols(rows), pixels });
        }
      } catch (err) {
        return fail(`pixel_map input error: ${(err as Error).message}`);
      }

      const nonEmpty = groups.filter((g) => g.pixels.length > 0);
      const total = nonEmpty.reduce((acc, g) => acc + g.pixels.length, 0);
      if (total > MAX_PIXELS * 2) {
        return fail(`Total pixels across frames (${total}) exceeds per-call cap (${MAX_PIXELS * 2}). Split into smaller pixel_map calls.`);
      }
      if (nonEmpty.length === 0) {
        return json({ drawn: 0, erased: 0, writtenFrames: [] });
      }
      const { colsLua, groupsLua } = encodeGroups(nonEmpty.map((g) => ({ frame: g.frame, pixels: g.pixels })));
      const layerLua = args.layer ? `"${luaEscape(args.layer)}"` : "nil";
      const first = nonEmpty[0];
      const doSave = args.save !== false;
      const strictColors = args.strictColors === true;
      const body = `
${luaOpen(file)}
local __do_save = ${doSave ? "true" : "false"}
if not __do_save and SAVE_FILE ~= false and not rawget(_G, "__mcp_worker") then
  error("pixel_map save=false requires live mode or the batch worker (per-call process mode would discard edits)")
end
local cols = ${colsLua}
local groups = ${groupsLua}
local maxFrame = 1
for _, g in ipairs(groups) do
  local f = g.frame or 1
  if f < 1 then error("Frame out of range: " .. tostring(f)) end
  if f > maxFrame then maxFrame = f end
end
if maxFrame > #spr.frames and not ${args.createFrames ? "true" : "false"} then
  error("Target frame " .. maxFrame .. " exceeds sprite frame count " .. #spr.frames .. " (pass createFrames=true or call add_frames first)")
end
local __snapped, __snappedCount = {}, 0
if spr.colorMode == ColorMode.INDEXED then
  local pal, skip = get_palette(spr), spr.transparentColor
  for ci = 1, #cols do
    local c = cols[ci]
    if c.alpha > 0 then
      local exact = false
      for i = 0, #pal - 1 do
        if i ~= skip then
          local p = pal:getColor(i)
          if p.red == c.red and p.green == c.green and p.blue == c.blue then exact = true break end
        end
      end
      if not exact then
        __snappedCount = __snappedCount + 1
        if #__snapped < 12 then __snapped[#__snapped + 1] = string.format("#%02x%02x%02x", c.red, c.green, c.blue) end
      end
    end
  end
end
if ${strictColors ? "true" : "false"} and __snappedCount > 0 then
  error("pixel_map strictColors: " .. __snappedCount .. " color(s) are not in the INDEXED palette: " .. table.concat(__snapped, ", "))
end
local written, erased, clipped = 0, 0, 0
local writtenFrames = {}
app.transaction(function()
  while #spr.frames < maxFrame do spr:newEmptyFrame() end
  for _, g in ipairs(groups) do
    local fi = g.frame or ${defaultFrame}
    local cel = target_cel(spr, ${layerLua}, fi, true)
    local img, commit_img = cel_img(cel)
    for _, p in ipairs(g.pts) do
      if p[1] >= 0 and p[2] >= 0 and p[1] < img.width and p[2] < img.height then
        local c = cols[p[3]]
        pset(img, p[1], p[2], c)
        written = written + 1
        if c.red == 0 and c.green == 0 and c.blue == 0 and c.alpha == 0 then erased = erased + 1 end
      else
        clipped = clipped + 1
      end
    end
    commit_img()
    writtenFrames[#writtenFrames + 1] = fi
  end
end)
if __do_save then save(spr) end
local out = { drawn = written, erased = erased, matrixRows = ${first.rows.length}, matrixCols = ${first.cols}, spriteWidth = spr.width, spriteHeight = spr.height, spriteFrames = #spr.frames, writtenFrames = writtenFrames, saved = __do_save }
if clipped > 0 then out.outOfBounds = clipped end
if ${groups.length > 1} then out.perFrame = #groups end
if __snappedCount > 0 then
  out.snappedColors = __snapped
  out.paletteWarning = __snappedCount .. " input color(s) are not in the INDEXED palette and were snapped to nearest palette entry (see snappedColors)."
end
ok_result(out)
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "read_pixels",
    description:
      "Read a rectangle back as compact palette + char rows (same format pixel_map accepts). " +
      "Read-only (no cel mutation). Colors beyond " + PALETTE_KEYS.length + " single-char keys are reported via omittedColors/warning. " +
      "Keys are assigned deterministically by ascending hex value (stable while the color set is unchanged); " +
      "still match colors by hex in `palette`, not key name (see keyNote).",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg,
      x: z.number().int().default(0).describe("Left X pixel coordinate of the rectangle to read (default 0)"),
      y: z.number().int().default(0).describe("Top Y pixel coordinate of the rectangle to read (default 0)"),
      width: z.number().int().min(1).optional().describe("Optional width of the region to read in pixels (>=1; defaults to sprite width minus x)"),
      height: z.number().int().min(1).optional().describe("Optional height of the region to read in pixels (>=1; defaults to sprite height minus y)"),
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
        keyNote: "Keys are deterministic for a given color set (sorted by hex value) but may shift when colors are added/removed; map by hex value in palette. '.' = transparent (and 'leave unchanged' if sent back to pixel_map).",
        ...(pm.omittedColors > 0
          ? { warning: `${pm.omittedColors} distinct opaque colors exceed the ${PALETTE_KEYS.length} single-char keys and are shown as '.' (keep unchanged); this pixel_map is LOSSY if moved — use pixel positions or a smaller crop.` }
          : {}),
      });
    },
  },
  {
    name: "draw_line",
    description: "Draw a line. thickness=1 is a Bresenham stroke (reports drawn pixel count + outOfBounds); thicker uses the native brush (reports clipped=true when the span leaves the canvas).",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: {
      file: fileArg,
      x1: z.number().int().describe("Line start X pixel coordinate"), y1: z.number().int().describe("Line start Y pixel coordinate"), x2: z.number().int().describe("Line end X pixel coordinate (inclusive)"), y2: z.number().int().describe("Line end Y pixel coordinate (inclusive)"),
      color: z.string().default("#000000").describe("Stroke color as hex '#rrggbb' or '#rrggbbaa' (default '#000000')"),
      thickness: z.number().int().min(1).max(64).default(1).describe("Brush thickness in pixels (1-64, default 1; 1 uses pixel-perfect Bresenham)"),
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
local written, clipped = 0, 0
local function put(x, y)
  if x >= 0 and y >= 0 and x < img.width and y < img.height then pset(img, x, y, c); written = written + 1
  else clipped = clipped + 1 end
end
app.transaction(function()
  while true do
    put(x0, y0)
    if x0==x1 and y0==y1 then break end
    local e2=2*err
    if e2>=dy then err=err+dy; x0=x0+sx end
    if e2<=dx then err=err+dx; y0=y0+sy end
  end
  commit_img()
end)
save(spr)
local out = { drawn = written }
if clipped > 0 then out.outOfBounds = clipped end
ok_result(out)
`;
      } else {
        const pad = Math.ceil(thick / 2);
        const minX = Math.min(args.x1, args.x2) - pad, maxX = Math.max(args.x1, args.x2) + pad;
        const minY = Math.min(args.y1, args.y2) - pad, maxY = Math.max(args.y1, args.y2) + pad;
        body = `
${luaOpen(file)}
${activeLua(args)}
local clipped = ${minX} < 0 or ${minY} < 0 or ${maxX} >= spr.width or ${maxY} >= spr.height
app.transaction(function()
  app.useTool{ tool="line", color=${luaColor(args.color ?? "#000000")}, brush=Brush{ size=${thick} }, points={ Point(${args.x1},${args.y1}), Point(${args.x2},${args.y2}) } }
end)
save(spr)
ok_result({ drawn = true, clipped = clipped })
`;
      }
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "draw_rectangle",
    description: "Draw a rectangle via Aseprite's native tool. Inclusive corners (x,y)-(x+width-1,y+height-1); clipped=true when the box extends past the canvas.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: {
      file: fileArg,
      x: z.number().int().describe("Left X pixel coordinate of the rectangle's top-left corner"), y: z.number().int().describe("Top Y pixel coordinate of the rectangle's top-left corner"), width: z.number().int().min(1).describe("Rectangle width in pixels (>=1; right edge is x + width - 1)"), height: z.number().int().min(1).describe("Rectangle height in pixels (>=1; bottom edge is y + height - 1)"),
      color: z.string().default("#000000").describe("Stroke/fill color as hex string (default '#000000')"), fill: z.boolean().default(false).describe("true fills the rectangle interior, false draws outline only (default false)"),
      thickness: z.number().int().min(1).max(64).default(1).describe("Outline brush thickness in pixels (1-64, default 1; ignored when fill=true)"),
      layer: layerArg, frame: frameArg,
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const tool = args.fill ? "filled_rectangle" : "rectangle";
      const x2 = args.x + args.width - 1, y2 = args.y + args.height - 1;
      const pad = args.fill ? 0 : Math.ceil((args.thickness ?? 1) / 2);
      const body = `
${luaOpen(file)}
${activeLua(args)}
local clipped = ${args.x - pad} < 0 or ${args.y - pad} < 0 or ${x2 + pad} >= spr.width or ${y2 + pad} >= spr.height
app.transaction(function()
  app.useTool{ tool="${tool}", color=${luaColor(args.color ?? "#000000")}, brush=Brush{ size=${args.thickness ?? 1} }, points={ Point(${args.x},${args.y}), Point(${x2},${y2}) } }
end)
save(spr)
ok_result({ drawn = true, clipped = clipped })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "draw_circle",
    description: "Draw a circle/ellipse via Aseprite's native tool, from bounding-box corners; clipped=true when the bounds extend past the canvas.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: {
      file: fileArg,
      cx: z.number().int().describe("Circle/ellipse center X pixel coordinate (bounding box spans cx-radius .. cx+radius)"), cy: z.number().int().describe("Circle/ellipse center Y pixel coordinate (bounding box spans cy-radius .. cy+radius)"), radius: z.number().int().min(1).describe("Radius in pixels (>=1); bounding box width/height are 2*radius+1 pixels"),
      color: z.string().default("#000000").describe("Stroke/fill color as hex string (default '#000000')"), fill: z.boolean().default(false).describe("true draws a filled ellipse, false draws an ellipse outline (default false)"),
      thickness: z.number().int().min(1).max(64).default(1).describe("Outline brush thickness in pixels (1-64, default 1)"),
      layer: layerArg, frame: frameArg,
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const tool = args.fill ? "filled_ellipse" : "ellipse";
      const r = args.radius;
      const pad = args.fill ? 0 : Math.ceil((args.thickness ?? 1) / 2);
      const body = `
${luaOpen(file)}
${activeLua(args)}
local clipped = ${args.cx - r - pad} < 0 or ${args.cy - r - pad} < 0 or ${args.cx + r + pad} >= spr.width or ${args.cy + r + pad} >= spr.height
app.transaction(function()
  app.useTool{ tool="${tool}", color=${luaColor(args.color ?? "#000000")}, brush=Brush{ size=${args.thickness ?? 1} }, points={ Point(${args.cx - r},${args.cy - r}), Point(${args.cx + r},${args.cy + r}) } }
end)
save(spr)
ok_result({ drawn = true, clipped = clipped })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "fill_area",
    description: "Paint-bucket flood fill at (x, y) with optional tolerance and contiguous flag. " +
      "Guarded: the fill is diffed afterwards; when more than max_pixels changed (default: whole canvas area) " +
      "the cel is rolled back and reports rolled_back=true instead of silently flooding an unbounded region.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: {
      file: fileArg,
      x: z.number().int().describe("Seed X pixel coordinate where flood fill starts (sprite/canvas coordinates)"), y: z.number().int().describe("Seed Y pixel coordinate where flood fill starts (sprite/canvas coordinates)"), color: z.string().describe("Fill color as hex string '#rrggbb' or '#rrggbbaa'"),
      tolerance: z.number().int().min(0).max(255).default(0).describe("Color matching tolerance 0-255 (default 0 = exact RGBA match)"),
      contiguous: z.boolean().default(true).describe("true fills only the connected region containing the seed, false fills all matching pixels (default true)"),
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
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg,
      x: z.number().int().describe("Top-left X pixel coordinate of the gradient rectangle"), y: z.number().int().describe("Top-left Y pixel coordinate of the gradient rectangle"), width: z.number().int().min(1).describe("Gradient rectangle width in pixels (>=1)"), height: z.number().int().min(1).describe("Gradient rectangle height in pixels (>=1)"),
      color_start: z.string().describe("Gradient start hex color (at left edge when horizontal=true, else at top edge)"), color_end: z.string().describe("Gradient end hex color (at right edge when horizontal=true, else at bottom edge)"),
      horizontal: z.boolean().default(false).describe("true interpolates left-to-right, false interpolates top-to-bottom (default false = vertical)"),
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