import { z } from "zod";
import { luaEscape, resolveUserPath } from "../core/security.js";
import { fail, json, text, type ToolDef } from "./registry.js";
import { luaOpen, spritePath } from "./common.js";

const fileArg = z.string().describe("Sprite .aseprite file path");

// Export via the Aseprite CLI; format is inferred from the output extension.
export const exportTools: ToolDef[] = [
  {
    name: "export_image",
    description: "Export the sprite to PNG/GIF/etc. Format follows the output extension. Optional integer upscale.",
    schema: {
      file: fileArg,
      output: z.string().describe("Output path (.png, .gif, ...)"),
      scale: z.number().int().min(1).max(64).default(1),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const output = resolveUserPath(args.output);
      const ext = output.toLowerCase().split(".").pop() ?? "";
      const cliArgs = ["-b", file];
      // Static formats export one image (first frame). --frame-range must precede
      // --save-as, otherwise multi-frame sprites write frame-numbered files.
      // GIF keeps all frames (animated).
      if (ext !== "gif") cliArgs.push("--frame-range", "1,1");
      cliArgs.push("--save-as", output);
      if ((args.scale ?? 1) !== 1) cliArgs.push("--scale", String(args.scale));
      try {
        await ctx.backend.cli(cliArgs);
        return json({ exported: output, scale: args.scale ?? 1 });
      } catch (err) {
        return fail(`Export failed: ${(err as Error).message}`, ["Check the output directory exists", "For GIF ensure the sprite has frames"]);
      }
    },
  },
  {
    name: "export_spritesheet",
    description: "Export a sprite sheet PNG with optional JSON metadata. type: horizontal/vertical/rows/columns/packed.",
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
        return json({ sheet: output, type: args.type ?? "horizontal", data: args.data ?? null });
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
    description:
      "Export an animation tag's frames. mode 'frames' writes frame-numbered PNGs (name1.png, name2.png, ...) " +
      "from a path template ending in .png; mode 'sheet' writes one horizontal strip PNG.",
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
      const cliArgs = ["-b", file, "--frame-range", `${from},${to}`];
      if (args.mode === "sheet") {
        cliArgs.push("--sheet", output, "--sheet-type", "horizontal");
      } else {
        cliArgs.push("--save-as", output);
      }
      if ((args.scale ?? 1) !== 1) cliArgs.push("--scale", String(args.scale));
      try {
        await ctx.backend.cli(cliArgs);
        return json({
          tag: args.tag, from, to, mode: args.mode ?? "frames",
          output: args.mode === "sheet" ? output : output.replace(/\.png$/i, `${from}.png`),
        });
      } catch (err) {
        return fail(`Tag export failed: ${(err as Error).message}`);
      }
    },
  },
];