import { z } from "zod";
import { critiqueSheet, parseHexGrid, renderView, type CritiquePanel } from "../core/raster.js";
import { fail, image, runBody, type ToolDef } from "./registry.js";
import { luaOpen, spritePath } from "./common.js";

// Visual feedback: render the composite of a frame and return it as MCP image
// content so the model can see its work. critique=true gives a review sheet.
export const viewTools: ToolDef[] = [
  {
    name: "view_sprite",
    description:
      "Return an image of the sprite so you can see your work. Upscaled with a checkerboard and optional pixel grid. " +
      "critique=true returns one review sheet (color / grayscale / silhouette / color-blind / true 1x) for judging value and readability.",
    schema: {
      file: z.string().describe("Sprite .aseprite file path"),
      frame: z.number().int().min(1).default(1),
      scale: z.number().int().min(1).max(64).optional().describe("Upscale factor (auto if omitted)"),
      grid: z.boolean().default(false).describe("Draw pixel grid lines"),
      critique: z.boolean().default(false),
      x: z.number().int().optional(), y: z.number().int().optional(),
      width: z.number().int().min(1).optional(), height: z.number().int().min(1).optional(),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const x = args.x ?? 0, y = args.y ?? 0;
      const w = args.width ?? "spr.width", h = args.height ?? "spr.height";
      const body = `
${luaOpen(file)}
-- Image(spr) always renders frame 1; drawSprite on an RGB canvas honours the
-- requested frame and keeps getPixel output as true RGBA for every color mode.
local img = Image(spr.width, spr.height, ColorMode.RGB)
img:drawSprite(spr, ${args.frame ?? 1})
local rows = {}
for j = ${y}, ${y} + (${h}) - 1 do
  local row = ""
  for i = ${x}, ${x} + (${w}) - 1 do
    local c = img:getPixel(i, j)
    row = row .. string.format("%02x%02x%02x%02x", app.pixelColor.rgbaR(c), app.pixelColor.rgbaG(c), app.pixelColor.rgbaB(c), app.pixelColor.rgbaA(c))
  end
  rows[#rows + 1] = row
end
ok_result({ rows = rows, width = ${w}, height = ${h} })
`;
      const r = await runBody(ctx, body);
      if (!r.ok) return fail(r.error ?? "view failed");
      const grid = parseHexGrid((r.data?.rows as string[]) ?? []);
      const gw = grid[0]?.length ?? 0, gh = grid.length;
      // Auto scale: aim for ~384px frames, at least 6x, capped so the sheet stays sharp.
      let scale = args.scale ?? Math.max(6, Math.min(32, Math.floor(384 / Math.max(gw, gh, 1))));
      if (gw * scale > 1568 || gh * scale > 1568) scale = Math.max(1, Math.floor(1568 / Math.max(gw, gh, 1)));
      try {
        if (args.critique) {
          const panels: CritiquePanel[] = ["color", "gray", "silhouette", "deutan", "1x"];
          const { png } = critiqueSheet(grid, panels, scale);
          return image(png, `Critique sheet: color | grayscale | silhouette | deutan | 1x (frame ${args.frame ?? 1}, ${gw}x${gh})`);
        }
        const { png } = renderView(grid, { scale, checker: true, gridLines: args.grid ?? false });
        return image(png, `Frame ${args.frame ?? 1}, ${gw}x${gh} at ${scale}x`);
      } catch (err) {
        return fail((err as Error).message);
      }
    },
  },
];