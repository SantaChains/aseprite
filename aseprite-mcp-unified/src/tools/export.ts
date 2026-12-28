import { existsSync } from "node:fs";
import { z } from "zod";
import { buildGodotTres, type GodotAnimation, type GodotRect } from "../core/godot.js";
import { buildLdtkProject, type LdtkTile } from "../core/ldtk.js";
import { packBta, parseBta, type BtaSprite } from "../core/bta.js";
import { luaEscape, luaPath, resolveUserPath } from "../core/security.js";
import { fail, json, text, type ToolDef } from "./registry.js";
import { luaOpen, luaPathEquals, spritePath } from "./common.js";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";

const fileArg = z.string().describe("Sprite .aseprite file path");

// Export via the Aseprite CLI; format is inferred from the output extension.
export const exportTools: ToolDef[] = [
  {
    name: "export_image",
    description:
      "Export the sprite to PNG/GIF/etc. Format follows the output extension. Optional integer upscale. " +
      "In live mode, if this file is open in the editor it exports the CURRENT IN-MEMORY canvas (including unsaved edits); " +
      "otherwise (or with from_disk=true) it runs Aseprite CLI on the file on disk.",
    schema: {
      file: fileArg,
      output: z.string().describe("Output path (.png, .gif, ...)"),
      scale: z.number().int().min(1).max(64).default(1),
      from_disk: z.boolean().optional().describe("Force exporting the on-disk file even if open in the live editor (default false)"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const output = resolveUserPath(args.output);
      const ext = output.toLowerCase().split(".").pop() ?? "";
      // Live mode: CLI export reads the stale on-disk file and silently drops
      // unsaved canvas edits while returning success. When this sprite is open
      // in the editor, composite it in memory and Image:saveAs directly.
      if (!args.from_disk && ctx.backend.kind === "live") {
        const scale = args.scale ?? 1;
        const body = `
local target = nil
for _, s in ipairs(app.sprites) do
  if ${luaPathEquals('(s.filename or ""):gsub("\\\\", "/")', file)} then target = s break end
end
if not target then
  ok_result({ fallback = true })
else
  local img = Image(target.width, target.height, ColorMode.RGB)
  img:drawSprite(target, 1)
  if ${scale} > 1 then img:resize(target.width * ${scale}, target.height * ${scale}) end
  img:saveAs("${luaPath(output)}")
  ok_result({ exported = "${luaPath(output)}", scale = ${scale}, source = "live" })
end
`;
        const r = await ctx.backend.exec(body, { mutating: false });
        if (!r.ok) return fail(r.error ?? "live export failed");
        if (!r.data?.fallback) {
          if (!existsSync(output)) return fail(`Live export produced no output at ${output}`);
          return json(r.data);
        }
      }
      const cliArgs = ["-b", file];
      // Static formats export one image (first frame). --frame-range must precede
      // --save-as, otherwise multi-frame sprites write frame-numbered files.
      // This build's frame indexing is 0-based: "1,1" points past the last
      // frame and silently exports a blank image.
      if (ext !== "gif") cliArgs.push("--frame-range", "0,0");
      cliArgs.push("--save-as", output);
      if ((args.scale ?? 1) !== 1) cliArgs.push("--scale", String(args.scale));
      try {
        await ctx.backend.cli(cliArgs);
        // Aseprite exits 0 even when it writes nothing (e.g. a bogus frame
        // range); verify the artifact actually landed.
        if (!existsSync(output)) {
          return fail(`Export produced no output at ${output}`, ["Check the frame range and layer visibility", "Check the output directory exists"]);
        }
        return json({ exported: output, scale: args.scale ?? 1 });
      } catch (err) {
        return fail(`Export failed: ${(err as Error).message}`, ["Check the output directory exists", "For GIF ensure the sprite has frames"]);
      }
    },
  },
  {
    name: "export_spritesheet",
    description: "Export a sprite sheet PNG with optional JSON metadata. type: horizontal/vertical/rows/columns/packed. " +
      "Reads the ON-DISK file via Aseprite CLI (does NOT include unsaved live-canvas edits).",
    schema: {
      file: fileArg,
      output: z.string().describe("Output sheet .png path"),
      type: z.enum(["horizontal", "vertical", "rows", "columns", "packed"]).default("horizontal"),
      data: z.string().optional().describe("Optional JSON metadata output path"),
      scale: z.number().int().min(1).max(64).default(1),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const output = resolveUserPath(args.output);
      const cliArgs = ["-b", file, "--sheet", output, "--sheet-type", args.type ?? "horizontal"];
      if (args.data) cliArgs.push("--data", resolveUserPath(args.data), "--format", "json-array");
      if ((args.scale ?? 1) !== 1) cliArgs.push("--scale", String(args.scale));
      try {
        await ctx.backend.cli(cliArgs);
        if (!existsSync(output)) {
          return fail(`Spritesheet export produced no output at ${output}`, ["Check that the file on disk exists and layer visibility/frame range are valid"]);
        }
        if (args.data && !existsSync(resolveUserPath(args.data))) {
          return fail(`Spritesheet metadata was not written: ${args.data}`);
        }
        return json({ sheet: output, type: args.type ?? "horizontal", data: args.data ?? null, source: "disk" });
      } catch (err) {
        return fail(`Spritesheet export failed: ${(err as Error).message}`);
      }
    },
  },
  {
    name: "aseprite_version",
    description: "Report the Aseprite executable version.",
    schema: {},
    handler: async (_args, ctx) => {
      try {
        const { stdout } = await ctx.backend.cli(["--version"]);
        return text(stdout.trim());
      } catch (err) {
        return fail(`Failed to query version: ${(err as Error).message}`);
      }
    },
  },
  {
    name: "export_layer",
    domain: "advanced_export",
    description:
      "Export one layer's composited rendering (or all layers when layer is omitted) for a frame to PNG, " +
      "with optional nearest-neighbor upscale. Renders inside the engine, so visibility/opacity/blend apply.",
    schema: {
      file: fileArg,
      output: z.string().describe("Output .png path"),
      layer: z.string().optional().describe("Layer to render (default: all visible layers)"),
      frame: z.number().int().min(1).default(1),
      scale: z.number().int().min(1).max(64).default(1),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const output = resolveUserPath(args.output);
      if (!output.toLowerCase().endsWith(".png")) {
        return fail("export_layer writes PNG only; use an output path ending in .png");
      }
      const outLua = luaEscape(output.replaceAll("\\", "/"));
      const scale = args.scale ?? 1;
      const body = `
${luaOpen(file)}
if ${args.frame ?? 1} < 1 or ${args.frame ?? 1} > #spr.frames then error("Frame out of range") end
local img = render_layers(spr, ${args.frame ?? 1}, "${luaEscape(args.layer ?? "")}")
${scale > 1 ? `local big = Image(img.width * ${scale}, img.height * ${scale}, img.colorMode)
for py = 0, img.height - 1 do
  for px = 0, img.width - 1 do
    local v = img:getPixel(px, py)
    for oy = 0, ${scale - 1} do
      for ox = 0, ${scale - 1} do
        big:putPixel(px * ${scale} + ox, py * ${scale} + oy, v)
      end
    end
  end
end
img = big` : ""}
img:saveAs("${outLua}")
ok_result({ exported = "${outLua}", width = img.width, height = img.height })
`;
      const r = await ctx.backend.exec(body, { mutating: true });
      if (!r.ok) return fail(r.error ?? "export failed");
      return json({ exported: output, scale });
    },
  },
  {
    name: "export_tag",
    domain: "advanced_export",
    description:
      "Export an animation tag's frames. mode 'frames' writes frame-numbered PNGs (name1.png, name2.png, ...) " +
      "from a path template ending in .png; mode 'sheet' writes one horizontal strip PNG. " +
      "Tag range is looked up on the active sprite, but rendering runs via Aseprite CLI on the ON-DISK file (unsaved live edits are not included).",
    schema: {
      file: fileArg,
      tag: z.string().min(1),
      output: z.string().describe("Output path template (.png); sheet mode writes exactly this path"),
      mode: z.enum(["frames", "sheet"]).default("frames"),
      scale: z.number().int().min(1).max(64).default(1),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const output = resolveUserPath(args.output);
      const probe = `
${luaOpen(file)}
for _, t in ipairs(spr.tags) do
  if t.name == "${luaEscape(args.tag)}" then
    ok_result({ from = t.fromFrame.frameNumber, to = t.toFrame.frameNumber })
    return
  end
end
error("Tag not found: ${luaEscape(args.tag)}")
`;
      const r = await ctx.backend.exec(probe);
      if (!r.ok) return fail(r.error ?? "tag lookup failed");
      const { from, to } = r.data as { from: number; to: number };
      // Tool arguments and reports use 1-based frame numbers (Lua frameNumber);
      // the CLI's --frame-range is 0-based in this build.
      const cliArgs = ["-b", file, "--frame-range", `${from - 1},${to - 1}`];
      if (args.mode === "sheet") {
        cliArgs.push("--sheet", output, "--sheet-type", "horizontal");
      } else {
        // Per-frame --save-as appends the frame number before the extension;
        // the report below assumes the same shape, so pin the extension here.
        if (!/\.png$/i.test(output)) return fail("mode=frames requires a .png output path (frame numbers are appended before the extension)");
        cliArgs.push("--save-as", output);
      }
      if ((args.scale ?? 1) !== 1) cliArgs.push("--scale", String(args.scale));
      try {
        await ctx.backend.cli(cliArgs);
        const expected = args.mode === "sheet" ? output : output.replace(/\.png$/i, `${from}.png`);
        if (!existsSync(expected)) {
          return fail(`Tag export produced no output at ${expected}`, ["The on-disk file may not contain this tag/range — save the sprite first if the tag was just created in live mode"]);
        }
        return json({
          tag: args.tag, from, to, mode: args.mode ?? "frames",
          output: expected, source: "disk",
        });
      } catch (err) {
        return fail(`Tag export failed: ${(err as Error).message}`);
      }
    },
  },
  {
    name: "export_bta",
    domain: "advanced_export",
    description:
      "Export the sprite as BTA v2 (.bta): a versioned runtime binary (magic + section table + deflated RGBA " +
      "images + layer metadata + per-frame layer image indices + tags + CRC32 trailer) for custom engines. " +
      "Engine-facing successor of billybasso's Bean Tech Animation format - images are deduplicated across " +
      "frames, empty cels carry NO_IMAGE, and every field is ABI-independent.",
    schema: {
      file: fileArg,
      output: z.string().describe("Output path (.bta)"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const output = resolveUserPath(args.output);
      const dumpPath = output + ".raw";
      const dumpLua = luaEscape(dumpPath.replaceAll("\\", "/"));
      const body = `
${luaOpen(file)}
local out = { width = spr.width, height = spr.height, colorMode = tonumber(spr.colorMode) or -1, frames = {}, layers = {}, tags = {} }
for _, layer in ipairs(spr.layers) do
  if not layer.isGroup then
    local l = { name = layer.name, visible = layer.isVisible == true, blendMode = tonumber(layer.blendMode) or 0, opacity = 255 }
    if layer.isTransparent then
      l.opacity = layer.opacity
    end
    out.layers[#out.layers + 1] = l
  end
end
for _, tag in ipairs(spr.tags) do
  out.tags[#out.tags + 1] = { name = tag.name, from = tag.fromFrame.frameNumber, to = tag.toFrame.frameNumber, direction = tonumber(tag.aniDir) or 0 }
end
-- ColorMode.RGB=0: dump raw straight-RGBA buffers via the official Image.bytes
-- property (batch mode has full io access; avoids per-pixel Lua round-trips).
-- ColorMode.INDEXED=2: map indices through palette 1 (getPixel returns the
-- palette index, not a color). Other modes fall back to per-pixel collection.
local dumpFile = nil
if out.colorMode == 0 then
  dumpFile = io.open("${dumpLua}", "wb")
  if not dumpFile then error("Cannot open BTA dump file: ${dumpLua}") end
end
for fi, frame in ipairs(spr.frames) do
  local f = { duration = math.floor(frame.duration * 1000 + 0.5), cells = {} }
  for _, layer in ipairs(spr.layers) do
    if not layer.isGroup then
      local cel = layer:cel(frame)
      if cel then
        local img = cel.image
        if dumpFile then
          dumpFile:write(img.bytes)
          f.cells[#f.cells + 1] = { w = img.width, h = img.height, x = cel.position.x, y = cel.position.y }
        elseif out.colorMode == 2 then
          local pal = spr.palettes[1]
          local hex = {}
          for y = 0, img.height - 1 do
            local row = {}
            for x = 0, img.width - 1 do
              local c = pal:getColor(img:getPixel(x, y) & 0xFF)
              row[#row + 1] = string.format("%02x%02x%02x%02x", c.red, c.green, c.blue, c.alpha)
            end
            hex[#hex + 1] = table.concat(row)
          end
          f.cells[#f.cells + 1] = { w = img.width, h = img.height, x = cel.position.x, y = cel.position.y, pixels = table.concat(hex) }
        else
          local hex = {}
          for y = 0, img.height - 1 do
            local row = {}
            for x = 0, img.width - 1 do
              row[#row + 1] = string.format("%02x%02x%02x%02x",
                app.pixelColor.rgbaR(img:getPixel(x, y)),
                app.pixelColor.rgbaG(img:getPixel(x, y)),
                app.pixelColor.rgbaB(img:getPixel(x, y)),
                app.pixelColor.rgbaA(img:getPixel(x, y)))
            end
            hex[#hex + 1] = table.concat(row)
          end
          f.cells[#f.cells + 1] = { w = img.width, h = img.height, x = cel.position.x, y = cel.position.y, pixels = table.concat(hex) }
        end
      else
        f.cells[#f.cells + 1] = false
      end
    end
  end
  out.frames[#out.frames + 1] = f
end
if dumpFile then
  dumpFile:close()
  out.dump = "${dumpLua}"
end
ok_result(out
)
`;
      const r = await ctx.backend.exec(body);
      if (!r.ok) {
        // The Lua side may have half-written the dump before failing; clean it.
        try { unlinkSync(dumpPath); } catch { /* never created or already gone */ }
        return fail(r.error ?? "BTA collection failed");
      }
      const d = r.data as any;
      if (!d || !d.ok) return fail("BTA collection returned no data");
      let dump: Buffer | null = null;
      if (d.dump) {
        try {
          dump = readFileSync(d.dump);
        } finally {
          try { unlinkSync(d.dump); } catch { /* already gone */ }
        }
      }
      const sprite: BtaSprite = { width: d.width, height: d.height, images: [], layers: d.layers, frames: [], tags: d.tags };
      const imageIndex = new Map<string, number>();
      let offset = 0;
      if (d.colorMode === 0 && !dump) return fail("RGBA dump file missing");
      for (const f of d.frames) {
        const indices: number[] = [];
        f.cells.forEach((cell: any) => {
          if (!cell) {
            indices.push(0xffffffff);
            return;
          }
          let rgba: Buffer;
          if (cell.pixels !== undefined) {
            rgba = Buffer.alloc(cell.w * cell.h * 4);
            for (let i = 0; i < cell.w * cell.h; i++) {
              const hex = cell.pixels.slice(i * 8, i * 8 + 8);
              rgba[i * 4] = parseInt(hex.slice(0, 2), 16);
              rgba[i * 4 + 1] = parseInt(hex.slice(2, 4), 16);
              rgba[i * 4 + 2] = parseInt(hex.slice(4, 6), 16);
              rgba[i * 4 + 3] = parseInt(hex.slice(6, 8), 16);
            }
          } else {
            const len = cell.w * cell.h * 4;
            rgba = dump!.subarray(offset, offset + len);
            offset += len;
          }
          const key = `${cell.w}x${cell.h}:${rgba.toString("base64")}`;
          let idx = imageIndex.get(key);
          if (idx === undefined) {
            idx = sprite.images.length;
            imageIndex.set(key, idx);
            sprite.images.push({ width: cell.w, height: cell.h, rgba });
          }
          indices.push(idx);
        });
        sprite.frames.push({ durationMs: f.duration, imageIndex: indices });
      }
      let buf: Buffer;
      try {
        buf = packBta(sprite);
      } catch (err) {
        return fail((err as Error).message);
      }
      writeFileSync(output, buf);
      const verify = parseBta(buf); // self-check: parse-back must match
      return json({
        output,
        bytes: buf.length,
        frames: verify.frames.length,
        layers: verify.layers.length,
        tags: verify.tags.length,
        unique_images: verify.images.length,
        dedup_ratio: d.frames.length * sprite.layers.length === 0 ? 1 : +(sprite.frames.length * sprite.layers.length / Math.max(1, sprite.images.length)).toFixed(2),
      });
    },
  },
  {
    name: "export_godot",
    domain: "advanced_export",
    description:
      "Export as a Godot 4 SpriteFrames resource (.tres) plus a packed spritesheet PNG beside it, ready to " +
      "drop into a project. Tags become SpriteFrames animations; untagged frames become a 'default' animation. " +
      "Variable frame timing is preserved via per-frame duration multipliers (speed = fps of the shortest frame).",
    schema: {
      file: fileArg,
      output: z.string().describe("Output .tres path (the sheet PNG is written next to it with the same basename)"),
      scale: z.number().int().min(1).max(64).default(1),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const output = resolveUserPath(args.output);
      if (!output.toLowerCase().endsWith(".tres")) {
        return fail("export_godot writes .tres only; use an output path ending in .tres");
      }
      const scale = args.scale ?? 1;
      const probe = `
${luaOpen(file)}
local tags = {}
for _, t in ipairs(spr.tags) do
  tags[#tags + 1] = { name = t.name, from = t.fromFrame.frameNumber, to = t.toFrame.frameNumber }
end
ok_result({ frames = #spr.frames, tags = tags })
`;
      const p = await ctx.backend.exec(probe);
      if (!p.ok) return fail(p.error ?? "frame/tag probe failed");
      const d = p.data as { frames: number; tags: { name: string; from: number; to: number }[] };

      const sheetPath = output.replace(/\.tres$/i, "") + ".png";
      const dataTmp = output + ".frames.json";
      const cliArgs = ["-b", file, "--sheet", sheetPath, "--sheet-type", "packed", "--data", dataTmp, "--format", "json-array"];
      if (scale !== 1) cliArgs.push("--scale", String(scale));
      try {
        await ctx.backend.cli(cliArgs);
      } catch (err) {
        return fail(`Spritesheet export failed: ${(err as Error).message}`);
      }

      let rects: GodotRect[];
      let durations: number[];
      try {
        const data = JSON.parse(readFileSync(dataTmp, "utf8"));
        unlinkSync(dataTmp);
        const frames = data.frames as { frame: { x: number; y: number; w: number; h: number }; duration: number }[];
        if (!Array.isArray(frames) || frames.length !== d.frames) {
          return fail(`Sheet data frame count ${frames?.length} != sprite frame count ${d.frames}`);
        }
        rects = frames.map((f) => ({ x: f.frame.x, y: f.frame.y, w: f.frame.w, h: f.frame.h }));
        durations = frames.map((f) => Math.max(1, Math.round(f.duration)));
      } catch (err) {
        try { unlinkSync(dataTmp); } catch { /* already gone */ }
        return fail(`Failed to read sheet frame data: ${(err as Error).message}`);
      }

      const covered = new Set<number>();
      const anims: GodotAnimation[] = [];
      for (const t of d.tags) {
        const idxs: number[] = [];
        const durs: number[] = [];
        for (let n = t.from; n <= t.to; n++) {
          idxs.push(n - 1);
          durs.push(durations[n - 1]);
          covered.add(n);
        }
        anims.push({ name: t.name, frameIndices: idxs, durationMs: durs, loop: true });
      }
      const rest: number[] = [];
      for (let n = 1; n <= d.frames; n++) if (!covered.has(n)) rest.push(n);
      if (rest.length > 0) {
        anims.push({ name: "default", frameIndices: rest.map((n) => n - 1), durationMs: rest.map((n) => durations[n - 1]), loop: true });
      }

      const sheetBasename = sheetPath.split(/[\\/]/).pop()!;
      let tres: string;
      try {
        tres = buildGodotTres(sheetBasename, rects, anims);
      } catch (err) {
        return fail((err as Error).message);
      }
      writeFileSync(output, tres);
      return json({
        tres: output,
        sheet: sheetPath,
        scale,
        animations: anims.map((a) => ({
          name: a.name,
          frames: a.frameIndices.length,
          fps: +(1000 / Math.min(...a.durationMs)).toFixed(3),
        })),
      });
    },
  },
  {
    name: "export_ldtk",
    domain: "advanced_export",
    description:
      "Export a tilemap layer as an LDtk 1.5.3 project (.ldtk) plus a tileset PNG beside it, ready to open " +
      "in LDtk or feed an LDtk importer. Tile IDs are index-aligned with the tileset PNG (Aseprite tile 0 " +
      "is the reserved empty cell). X/Y tile flips map to LDtk flip bits; diagonal flip is dropped.",
    schema: {
      file: fileArg,
      output: z.string().describe("Output .ldtk path (tileset PNG is written next to it with the same basename)"),
      layer: z.string().optional().describe("Tilemap layer (default: first tilemap layer)"),
      frame: z.number().int().min(1).default(1),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const output = resolveUserPath(args.output);
      if (!output.toLowerCase().endsWith(".ldtk")) {
        return fail("export_ldtk writes .ldtk only; use an output path ending in .ldtk");
      }
      const frame = args.frame ?? 1;
      const sheetPath = output.replace(/\.ldtk$/i, "") + ".png";
      const sheetLua = luaEscape(sheetPath.replaceAll("\\", "/"));
      const body = `
${luaOpen(file)}
local target
if "${luaEscape(args.layer ?? "")}" == "" then
  for _, l in ipairs(spr.layers) do
    if l.isTilemap then target = l break end
  end
else
  target = find_layer(spr, "${luaEscape(args.layer ?? "")}")
end
if not target then error("Tilemap layer not found") end
if not target.isTilemap then error("Layer is not a tilemap layer: " .. target.name) end
if ${frame} < 1 or ${frame} > #spr.frames then error("Frame out of range") end
local cel = target:cel(spr.frames[${frame}])
if not cel then error("No tilemap data on frame ${frame}") end
local ts = target.tileset
local gw, gh = ts.grid.tileSize.width, ts.grid.tileSize.height
local count = #ts
if count < 1 then error("Tileset has no tiles to export") end
local cols = math.min(count, 16)
local rows = math.ceil(count / cols)
local sheet = Image(cols * gw, rows * gh, spr.colorMode)
for i = 0, count - 1 do
  local t = ts:tile(i)
  if t and t.image then
    sheet:drawImage(t.image, (i % cols) * gw, math.floor(i / cols) * gh)
  end
end
sheet:saveAs("${sheetLua}")
local tiles = {}
local img = cel.image
for y = 0, img.height - 1 do
  for x = 0, img.width - 1 do
    local v = img:getPixel(x, y) & 0xffffffff
    local idx = v & 0x1fffffff
    if idx > 0 and idx < count then
      local f = (v & 0x80000000) ~= 0 and 1 or 0
      if (v & 0x40000000) ~= 0 then f = f + 2 end
      tiles[#tiles + 1] = { cx = cel.position.x // gw + x, cy = cel.position.y // gh + y, tileId = idx, flips = f }
    end
  end
end
ok_result({
  grid_w = gw, grid_h = gh, cols = cols, rows = rows, count = count,
  level_w = spr.width, level_h = spr.height,
  cwid = math.ceil(spr.width / gw), chei = math.ceil(spr.height / gh),
  opacity = target.isTransparent and (target.opacity / 255) or 1,
  tiles = tiles,
})
`;
      const r = await ctx.backend.exec(body);
      if (!r.ok) return fail(r.error ?? "LDtk collection failed");
      const d = r.data as {
        ok?: boolean; grid_w: number; grid_h: number; cols: number; rows: number; count: number;
        level_w: number; level_h: number; cwid: number; chei: number; opacity: number; tiles: LdtkTile[];
      };
      if (!d || !d.ok) return fail("LDtk collection returned no data");
      const sheetBasename = sheetPath.split(/[\\/]/).pop()!;
      let project: Record<string, unknown>;
      try {
        project = buildLdtkProject({
          levelName: "Level_1",
          layerName: args.layer ?? "Tiles",
          tilesetName: "Tileset_1",
          tilesetRelPath: sheetBasename,
          gridW: d.grid_w,
          gridH: d.grid_h,
          levelW: d.level_w,
          levelH: d.level_h,
          cWid: d.cwid,
          cHei: d.chei,
          tilesetCols: d.cols,
          tilesetRows: d.rows,
          opacity: d.opacity,
          tiles: d.tiles,
        });
      } catch (err) {
        return fail((err as Error).message);
      }
      writeFileSync(output, JSON.stringify(project));
      return json({ output, tileset: sheetPath, tiles: d.tiles.length, tileset_size: `${d.count} tiles (${d.cols}x${d.rows})`, grid: `${d.grid_w}x${d.grid_h}` });
    },
  },
];