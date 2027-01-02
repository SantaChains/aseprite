import { existsSync, statSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";
import { buildGodotTres, type GodotAnimation, type GodotRect } from "../core/godot.js";
import { buildLdtkProject, type LdtkTile } from "../core/ldtk.js";
import { packBta, parseBta, type BtaSprite } from "../core/bta.js";
import { luaEscape, luaPath, resolveUserPath } from "../core/security.js";
import { fail, json, text, type ToolContext, type ToolDef } from "./registry.js";
import { luaOpen, luaPathEquals, spritePath } from "./common.js";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";

const fileArg = z.string().describe("Sprite .aseprite file path");

// Live-mode CLI exports: CLI reads only the disk file, so when the sprite is
// open in the live editor (with unsaved edits) snapshot it via saveCopyAs
// (which keeps filename/modified state untouched) to a temp .aseprite and run
// the CLI on that copy. Returns the file to pass to the CLI plus cleanup().
async function resolveCliFile(
  ctx: ToolContext, file: string, opts: { fromDisk?: boolean; label: string },
): Promise<{ ok: true; file: string; source: "live" | "disk"; cleanup: () => void } | { ok: false; error: string }> {
  if (opts.fromDisk || ctx.backend.kind !== "live") {
    return { ok: true, file, source: "disk", cleanup: () => {} };
  }
  const snap = join(tmpdir(), `aseprite-mcp-${opts.label}-${randomUUID()}.aseprite`);
  const body = `
local target = nil
for _, s in ipairs(app.sprites) do
  if ${luaPathEquals('(s.filename or ""):gsub("\\\\", "/")', file)} then target = s break end
end
if not target then
  ok_result({ fallback = true })
else
  local ok, err = pcall(function() target:saveCopyAs("${luaPath(snap)}") end)
  if not ok or not app.fs.isFile("${luaPath(snap)}") then
    error("Live ${opts.label} snapshot failed: " .. tostring(err or "saveCopyAs produced no file"))
  end
  ok_result({ snapshot = true })
end
`;
  const r = await ctx.backend.exec(body, { mutating: false });
  if (!r.ok) return { ok: false, error: r.error ?? `Live ${opts.label} snapshot failed` };
  if (!r.data?.snapshot) return { ok: true, file, source: "disk", cleanup: () => {} };
  return {
    ok: true, file: snap, source: "live",
    cleanup: () => { try { unlinkSync(snap); } catch { /* already removed */ } },
  };
}

// Export via the Aseprite CLI; format is inferred from the output extension.
export const exportTools: ToolDef[] = [
  {
    name: "export_image",
    description:
      "Export the sprite to PNG/GIF/etc; format follows the output extension. Optional integer upscale. " +
      "Live mode exports the in-memory canvas (PNG composite; other formats: CLI on a live snapshot); otherwise (or from_disk=true) uses the disk file via CLI.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg,
      output: z.string().describe("Output path (.png, .gif, ...)"),
      scale: z.number().int().min(1).max(64).default(1).describe("Integer nearest-neighbor upscale factor applied to the exported image (1-64, default 1)"),
      frame: z.number().int().min(1).optional().describe("1-based frame to export (default 1; GIF exports full animation unless frame is given)"),
      from_disk: z.boolean().optional().describe("Force exporting the on-disk file even if open in the live editor (default false)"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const output = resolveUserPath(args.output);
      const ext = output.toLowerCase().split(".").pop() ?? "";
      const frame = args.frame ?? 1;
      // Live PNG: composite in memory (Image:saveAs) so unsaved canvas edits
      // are included. Other live formats (GIF animation etc.) must go through
      // the CLI, which needs a file: run it on a saveCopyAs snapshot below.
      if (!args.from_disk && ctx.backend.kind === "live" && ext === "png") {
        const scale = args.scale ?? 1;
        const body = `
local target = nil
for _, s in ipairs(app.sprites) do
  if ${luaPathEquals('(s.filename or ""):gsub("\\\\", "/")', file)} then target = s break end
end
if not target then
  ok_result({ fallback = true })
else
  -- schema guarantees frame >= 1; only the upper bound needs a runtime check.
  if ${frame} > #target.frames then error("Frame out of range: ${frame} (sprite has " .. #target.frames .. ")") end
  local img = Image(target.width, target.height, ColorMode.RGB)
  img:drawSprite(target, ${frame})
  if ${scale} > 1 then img:resize(target.width * ${scale}, target.height * ${scale}) end
  local okSave = img:saveAs("${luaPath(output)}")
  if not okSave or not app.fs.isFile("${luaPath(output)}") then error("Image:saveAs failed: ${luaPath(output)}") end
  ok_result({ exported = "${luaPath(output)}", scale = ${scale}, frame = ${frame}, source = "live" })
end
`;
        const r = await ctx.backend.exec(body, { mutating: false });
        if (!r.ok) return fail(r.error ?? "live export failed");
        if (!r.data?.fallback) {
          if (!existsSync(output)) return fail(`Live export produced no output at ${output}`);
          return json(r.data);
        }
      }
      const src = await resolveCliFile(ctx, file, { fromDisk: args.from_disk, label: "image" });
      if (!src.ok) return fail(src.error);
      try {
        const cliArgs = ["-b", src.file];
        // Aseprite CLI options apply in order: "--scale" resizes sprites opened
        // BEFORE it. Placing it after --save-as silently writes a 1x image.
        if ((args.scale ?? 1) !== 1) cliArgs.push("--scale", String(args.scale));
        // Static formats export one image. --frame-range must precede
        // --save-as, otherwise multi-frame sprites write frame-numbered files.
        // This build's frame indexing is 0-based: "1,1" points past the last
        // frame and silently exports a blank image.
        if (ext !== "gif" || args.frame !== undefined) cliArgs.push("--frame-range", `${frame - 1},${frame - 1}`);
        cliArgs.push("--save-as", output);
        // B58: never rely on mtimeMs increasing to detect overwrite (coarse fs
        // timestamps or same-tick overwrites false-fail). Remove stale output
        // first and verify a fresh non-empty file exists afterwards.
        if (resolve(output) === resolve(file)) {
          return fail("Export output path must differ from the source sprite file.");
        }
        try {
          if (existsSync(output)) unlinkSync(output);
        } catch (err) {
          return fail(`Cannot remove previous export output at ${output}: ${(err as Error).message}`);
        }
        try {
          await ctx.backend.cli(cliArgs);
          // Aseprite exits 0 even when it writes nothing (e.g. a bogus frame range).
          if (!existsSync(output) || statSync(output).size <= 0) {
            return fail(`Export produced no output at ${output}`, ["Check the frame range and layer visibility", "Check the output directory exists"]);
          }
          return json({ exported: output, scale: args.scale ?? 1, ...(ext === "gif" && args.frame === undefined ? {} : { frame }), source: src.source });
        } catch (err) {
          return fail(`Export failed: ${(err as Error).message}`, ["Check the output directory exists", "For GIF ensure the sprite has frames"]);
        }
      } finally {
        src.cleanup();
      }
    },
  },
  {
    name: "export_spritesheet",
    description: "Export a sprite sheet PNG with optional JSON metadata. type: horizontal/vertical/rows/columns/packed. " +
      "In live mode an open sprite is snapshotted from memory (including unsaved edits) unless from_disk=true; otherwise reads the file on disk via CLI.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg,
      output: z.string().describe("Output sheet .png path"),
      type: z.enum(["horizontal", "vertical", "rows", "columns", "packed"]).default("horizontal").describe("Spritesheet layout arrangement: horizontal, vertical, rows, columns, or packed (default 'horizontal')"),
      data: z.string().optional().describe("Optional JSON metadata output path"),
      scale: z.number().int().min(1).max(64).default(1).describe("Integer nearest-neighbor upscale factor for spritesheet cells (1-64, default 1)"),
      from_disk: z.boolean().optional().describe("Force reading the on-disk file instead of the live in-memory snapshot"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const output = resolveUserPath(args.output);
      const src = await resolveCliFile(ctx, file, { fromDisk: args.from_disk, label: "sheet" });
      if (!src.ok) return fail(src.error);
      const dataPath = args.data ? resolveUserPath(args.data) : undefined;
      // Remove stale outputs first: otherwise a CLI that silently wrote nothing
      // would still pass the existsSync checks below with last run's file.
      for (const p of [output, dataPath]) {
        if (!p) continue;
        try { if (existsSync(p)) unlinkSync(p); } catch (err) {
          return fail(`Cannot remove previous output at ${p}: ${(err as Error).message}`);
        }
      }
      const cliArgs = ["-b", src.file, "--sheet", output, "--sheet-type", args.type ?? "horizontal"];
      if (dataPath) cliArgs.push("--data", dataPath, "--format", "json-array");
      if ((args.scale ?? 1) !== 1) cliArgs.push("--scale", String(args.scale));
      try {
        await ctx.backend.cli(cliArgs);
        if (!existsSync(output) || statSync(output).size <= 0) {
          return fail(`Spritesheet export produced no output at ${output}`, ["Check that the file on disk exists and layer visibility/frame range are valid"]);
        }
        if (dataPath && (!existsSync(dataPath) || statSync(dataPath).size <= 0)) {
          return fail(`Spritesheet metadata was not written: ${args.data}`);
        }
        return json({ sheet: output, type: args.type ?? "horizontal", data: args.data ?? null, source: src.source });
      } catch (err) {
        return fail(`Spritesheet export failed: ${(err as Error).message}`);
      } finally {
        src.cleanup();
      }
    },
  },
  {
    name: "aseprite_version",
    description: "Report the Aseprite executable version.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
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
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg,
      output: z.string().describe("Output .png path"),
      layer: z.string().optional().describe("Layer to render (default: all visible layers)"),
      frame: z.number().int().min(1).default(1).describe("1-based frame index to render the layer(s) from (default 1)"),
      scale: z.number().int().min(1).max(64).default(1).describe("Integer nearest-neighbor upscale factor for the exported PNG (1-64, default 1)"),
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
local okSave = img:saveAs("${outLua}")
if not okSave or not app.fs.isFile("${outLua}") then error("Image:saveAs failed: ${outLua}") end
ok_result({ exported = "${outLua}", width = img.width, height = img.height })
`;
      const r = await ctx.backend.exec(body, { mutating: false });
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
      "In live mode an open sprite is snapshotted from memory (including unsaved edits) unless from_disk=true; otherwise CLI reads the disk file.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg,
      tag: z.string().min(1).describe("Exact name of the animation tag to export (frame range and direction come from the tag)"),
      output: z.string().describe("Output path template (.png); sheet mode writes exactly this path, frames mode appends 1-based sequence numbers over the tag range (a single-frame tag writes the bare path)"),
      mode: z.enum(["frames", "sheet"]).default("frames").describe("'frames' writes one numbered PNG per tag frame (base1.png..baseN.png), 'sheet' writes a single combined sprite sheet PNG (default 'frames')"),
      scale: z.number().int().min(1).max(64).default(1).describe("Integer nearest-neighbor upscale factor (1-64, default 1)"),
      from_disk: z.boolean().optional().describe("Force reading the on-disk file instead of the live in-memory snapshot"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const output = resolveUserPath(args.output);
      if (args.mode !== "sheet" && !/\.png$/i.test(output)) {
        return fail("mode=frames requires a .png output path (sequence numbers are appended before the extension)");
      }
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
      const src = await resolveCliFile(ctx, file, { fromDisk: args.from_disk, label: "tag" });
      if (!src.ok) return fail(src.error);
      // Tool arguments and reports use 1-based frame numbers (Lua frameNumber);
      // the CLI's --frame-range is 0-based in this build.
      const cliArgs = ["-b", src.file, "--frame-range", `${from - 1},${to - 1}`];
      const frameCount = to - from + 1;
      // Expected output paths: remove any stale copies first so a CLI no-op
      // cannot pass the existsSync checks with a previous run's files.
      const expected = frameCount === 1
        ? [output]
        : Array.from({ length: frameCount }, (_, i) => output.replace(/\.png$/i, `${i + 1}.png`));
      const targets = args.mode === "sheet" ? [output] : expected;
      for (const p of targets) {
        try { if (existsSync(p)) unlinkSync(p); } catch (err) {
          src.cleanup();
          return fail(`Cannot remove previous export output at ${p}: ${(err as Error).message}`);
        }
      }
      if (args.mode === "sheet") {
        // --scale resizes loaded sprites before the deferred sheet export, so
        // it applies to sheet mode too (previously silently ignored there).
        if ((args.scale ?? 1) !== 1) cliArgs.push("--scale", String(args.scale));
        cliArgs.push("--sheet", output, "--sheet-type", "horizontal");
      } else {
        // Per-frame --save-as appends a 1-based sequence number over the
        // exported range before the extension (file.cpp outputFrame + {frame1});
        // a single-frame range writes the bare path with no number. Pin .png.
        // --scale must precede --save-as: the CLI executes --save-as immediately
        // inside the option loop (saveFile), so a later --scale never applies
        // (same ordering bug class as B54 on export_image).
        if ((args.scale ?? 1) !== 1) cliArgs.push("--scale", String(args.scale));
        cliArgs.push("--save-as", output);
      }
      try {
        await ctx.backend.cli(cliArgs);
        if (args.mode === "sheet") {
          if (!existsSync(output) || statSync(output).size <= 0) {
            return fail(`Tag export produced no output at ${output}`, ["The on-disk file may not contain this tag/range — save the sprite first if the tag was just created in live mode"]);
          }
          return json({
            tag: args.tag, from, to, mode: args.mode,
            output, source: src.source,
          });
        }
        const missing = expected.find((p) => !existsSync(p) || statSync(p).size <= 0);
        if (missing) {
          return fail(`Tag export produced no output at ${missing}`, ["The on-disk file may not contain this tag/range — save the sprite first if the tag was just created in live mode"]);
        }
        return json({
          tag: args.tag, from, to, mode: args.mode, frames: frameCount,
          output: expected[0], source: src.source,
        });
      } catch (err) {
        return fail(`Tag export failed: ${(err as Error).message}`);
      } finally {
        src.cleanup();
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
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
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
-- BTA v2 images have no per-layer cel offset field, so EVERY cel image must be
-- canvas-anchored at (0,0) and sized spr.width x spr.height before writing.
-- Full-canvas RGB cels use img.bytes directly (fast path, byte-identical dump);
-- offset cels and GRAY/INDEXED cels are decoded via pixel_rgba (respects palette
-- alpha and spr.transparentColor) into a full-canvas RGBA buffer. Binary dump
-- file avoids pushing megabytes of hex strings through JSON/WS.
-- pc (app.pixelColor) is already a chunk-local in PRELUDE (COLOR_HELPERS).
local drawLayers = {}
for _, l in ipairs(spr.layers) do if not l.isGroup then drawLayers[#drawLayers + 1] = l end end
local dumpFile = io.open("${dumpLua}", "wb")
if not dumpFile then error("Cannot open BTA dump file: ${dumpLua}") end
local okDump, errDump = pcall(function()
  for _, frame in ipairs(spr.frames) do
    local f = { duration = math.floor(frame.duration * 1000 + 0.5), cells = {} }
    for _, layer in ipairs(drawLayers) do
      local cel = layer:cel(frame)
      if cel then
        local img = cel.image
        if out.colorMode == 0 and cel.position.x == 0 and cel.position.y == 0
           and img.width == spr.width and img.height == spr.height then
          dumpFile:write(img.bytes)
        else
          local full = Image(spr.width, spr.height, ColorMode.RGB)
          for y = 0, img.height - 1 do
            local dy = cel.position.y + y
            if dy >= 0 and dy < spr.height then
              for x = 0, img.width - 1 do
                local dx = cel.position.x + x
                if dx >= 0 and dx < spr.width then
                  local r, g, b, a = pixel_rgba(spr, img:getPixel(x, y))
                  if r and a > 0 then full:putPixel(dx, dy, pc.rgba(r, g, b, a)) end
                end
              end
            end
          end
          dumpFile:write(full.bytes)
        end
        f.cells[#f.cells + 1] = { w = spr.width, h = spr.height }
      else
        f.cells[#f.cells + 1] = false
      end
    end
    out.frames[#out.frames + 1] = f
  end
end)
dumpFile:close()
if not okDump then error(tostring(errDump), 0) end
out.dump = "${dumpLua}"
ok_result(out)
`;
      const r = await ctx.backend.exec(body);
      if (!r.ok) {
        // The Lua side may have half-written the dump before failing; clean it.
        try { unlinkSync(dumpPath); } catch { /* never created or already gone */ }
        return fail(r.error ?? "BTA collection failed");
      }
      const d = r.data as any;
      if (!d || !d.ok) {
        try { unlinkSync(dumpPath); } catch { /* ignore */ }
        return fail("BTA collection returned no data");
      }
      let dump: Buffer;
      try {
        if (typeof d.dump !== "string") throw new Error("Lua did not return a dump path");
        dump = readFileSync(d.dump);
      } catch (err) {
        try { unlinkSync(dumpPath); } catch { /* ignore */ }
        return fail(`BTA binary dump missing or unreadable: ${(err as Error).message}`);
      } finally {
        try { unlinkSync(d.dump ?? dumpPath); } catch { /* already gone */ }
      }
      const sprite: BtaSprite = { width: d.width, height: d.height, images: [], layers: d.layers, frames: [], tags: d.tags };
      const imageIndex = new Map<string, number>();
      let offset = 0;
      let badDump: string | null = null;
      for (const f of d.frames) {
        const indices: number[] = [];
        f.cells.forEach((cell: any) => {
          if (badDump) return;
          if (!cell) {
            indices.push(0xffffffff);
            return;
          }
          const len = cell.w * cell.h * 4;
          if (offset + len > dump.length) {
            badDump = `RGBA dump truncated at offset ${offset} (need ${len} bytes)`;
            return;
          }
          const rgba = Buffer.from(dump.subarray(offset, offset + len));
          offset += len;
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
      if (badDump || offset !== dump.length) {
        return fail(badDump ?? `RGBA dump size mismatch: read ${offset} of ${dump.length} bytes`);
      }
      let buf: Buffer;
      try {
        buf = packBta(sprite);
      } catch (err) {
        return fail((err as Error).message);
      }
      writeFileSync(output, buf);
      let verify: BtaSprite;
      try {
        verify = parseBta(buf); // self-check: parse-back must match
      } catch (err) {
        return fail(`BTA written to ${output} but failed parse-back self-check: ${(err as Error).message}`);
      }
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
      "Export as a Godot 4 SpriteFrames resource (.tres) plus a horizontal spritesheet PNG beside it, ready to " +
      "drop into a Godot project root. In live mode an open sprite is snapshotted from memory (including unsaved edits) unless from_disk=true; otherwise CLI reads the disk file. " +
      "Tags become SpriteFrames animations; untagged frames become a 'default' animation. " +
      "Variable frame timing is preserved via per-frame duration multipliers (speed = fps of the shortest frame). " +
      "Uses a horizontal sheet (not packed) so frame order stays deterministic; the PNG path in .tres is res://<basename>. " +
      "Tag playback direction (reverse/pingpong) is not encoded in SpriteFrames: every animation loops forward over the tag frames.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg,
      output: z.string().describe("Output .tres path (the sheet PNG is written next to it with the same basename)"),
      scale: z.number().int().min(1).max(64).default(1).describe("Integer nearest-neighbor upscale factor for the Godot SpriteFrames sheet PNG (1-64, default 1)"),
      from_disk: z.boolean().optional().describe("Force reading the on-disk file instead of the live in-memory snapshot"),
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
      const src = await resolveCliFile(ctx, file, { fromDisk: args.from_disk, label: "godot" });
      if (!src.ok) return fail(src.error);

      try {
        const sheetPath = output.replace(/\.tres$/i, "") + ".png";
        const dataTmp = output + ".frames.json";
        // Remove stale sheet/data first so a silent CLI no-op cannot pass the
        // existence checks below using a previous run's files.
        for (const p of [sheetPath, dataTmp]) {
          try { if (existsSync(p)) unlinkSync(p); } catch { /* best effort */ }
        }
        // Horizontal sheet (not packed): packed packing reorders/merges duplicate
        // frames, breaking the 1:1 source-frame -> rect index mapping below.
        const cliArgs = ["-b", src.file, "--sheet", sheetPath, "--sheet-type", "horizontal", "--data", dataTmp, "--format", "json-array"];
        if (scale !== 1) cliArgs.push("--scale", String(scale));
        try {
          await ctx.backend.cli(cliArgs);
        } catch (err) {
          return fail(`Spritesheet export failed: ${(err as Error).message}`);
        }
        if (!existsSync(sheetPath) || statSync(sheetPath).size <= 0) {
          try { unlinkSync(dataTmp); } catch { /* ignore */ }
          return fail(`Spritesheet PNG was not written at ${sheetPath}`);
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
          source: src.source,
          animations: anims.map((a) => ({
            name: a.name,
            frames: a.frameIndices.length,
            fps: +(1000 / Math.min(...a.durationMs)).toFixed(3),
          })),
        });
      } finally {
        src.cleanup();
      }
    },
  },
  {
    name: "export_ldtk",
    domain: "advanced_export",
    description:
      "Export a tilemap layer as an LDtk 1.5.3 project (.ldtk) plus a tileset PNG beside it, ready to open " +
      "in LDtk or feed an LDtk importer. Requires square tiles (LDtk gridSize is a single scalar). Tile IDs are index-aligned " +
      "with the tileset PNG (Aseprite tile 0 is the reserved empty cell). X/Y tile flips map to LDtk flip bits; diagonal flip is dropped.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg,
      output: z.string().describe("Output .ldtk path (tileset PNG is written next to it with the same basename)"),
      layer: z.string().optional().describe("Tilemap layer (default: first tilemap layer)"),
      frame: z.number().int().min(1).default(1).describe("1-based frame index of the tilemap layer to export into the LDtk level (default 1)"),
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
  local function find_tm(ls)
    for _, l in ipairs(ls) do
      if l.isTilemap then return l end
      if l.isGroup then local t = find_tm(l.layers); if t then return t end end
    end
    return nil
  end
  target = find_tm(spr.layers)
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
if gw ~= gh then error("LDtk gridSize is a single scalar; non-square tiles (" .. gw .. "x" .. gh .. ") are not supported") end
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
local okSheet = sheet:saveAs("${sheetLua}")
if not okSheet or not app.fs.isFile("${sheetLua}") then error("Tileset sheet saveAs failed: ${sheetLua}") end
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