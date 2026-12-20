import { z } from "zod";
import { rampColors, hexToRgba } from "../core/color.js";
import { luaColor } from "../core/security.js";
import { bodyResult, json, type ToolDef } from "./registry.js";
import { luaOpen, spritePath } from "./common.js";

const fileArg = z.string().describe("Sprite .aseprite file path");

export const paletteTools: ToolDef[] = [
  {
    name: "get_palette",
    description: "Read the sprite palette as a list of hex colors.",
    schema: { file: fileArg },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
local p = get_palette(spr)
local out = {}
for i = 0, #p - 1 do local c = p:getColor(i); out[#out + 1] = string.format("#%02x%02x%02x%02x", c.red, c.green, c.blue, c.alpha) end
ok_result({ palette = out, size = #p })
`;
      return bodyResult(ctx, body);
    },
  },
  {
    name: "set_palette",
    description: "Replace the sprite palette with a list of hex colors.",
    schema: { file: fileArg, colors: z.array(z.string()).min(1) },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const sets = (args.colors as string[]).map((c, i) => `p:setColor(${i}, ${luaColor(c)})`).join("\n");
      const body = `
${luaOpen(file)}
local p = get_palette(spr)
p:resize(${args.colors.length})
${sets}
spr:setPalette(p)
save(spr)
ok_result({ size = ${args.colors.length} })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "color_ramp",
    description:
      "Generate a hue-shifted shading ramp (dark -> light, base in the middle) in perceptually uniform OKLCH. " +
      "Shadows shift toward cool violet, highlights toward warm yellow. Returns hex colors; optionally set as the sprite palette.",
    schema: {
      base: z.string().describe("Base hex color"),
      steps: z.number().int().min(1).max(16).default(5),
      shift: z.number().min(0).max(60).default(20).describe("Max hue shift in degrees"),
      file: z.string().optional().describe("Optional sprite to receive the ramp as its palette"),
    },
    handler: async (args, ctx) => {
      const ramp = rampColors(args.base, args.steps ?? 5, args.shift ?? 20);
      if (!args.file) return json({ ramp });
      const file = spritePath(args.file);
      const sets = ramp.map((c, i) => `p:setColor(${i}, ${luaColor(c)})`).join("\n");
      const body = `
${luaOpen(file)}
local p = get_palette(spr)
p:resize(${ramp.length})
${sets}
spr:setPalette(p)
save(spr)
ok_result({ size = ${ramp.length} })
`;
      const r = await bodyResult(ctx, body, { mutating: true });
      return r.isError ? r : json({ ramp, appliedTo: args.file });
    },
  },
];