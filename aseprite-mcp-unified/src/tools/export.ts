import { z } from "zod";
import { resolveUserPath } from "../core/security.js";
import { fail, json, text, type ToolDef } from "./registry.js";
import { spritePath } from "./common.js";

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
];