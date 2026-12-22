import { z } from "zod";
import { critiqueSheet, parseHexGrid, renderRowChunk, renderView } from "../core/raster.js";
import { fail, image, runBody, type Content, type ToolDef } from "./registry.js";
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
      scale: z.number().int().min(1).max(64).optional().describe("Upscale factor (auto if omitted; auto-capped to keep the sheet at 1568px)"),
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
local rows = hex_rows(spr, img, ${x}, ${y}, ${x} + (${w}) - 1, ${y} + (${h}) - 1, false)
local hexrows = {}
for _, c in ipairs(rows) do hexrows[#hexrows + 1] = table.concat(c) end
ok_result({ rows = hexrows, width = ${w}, height = ${h} })
`;
      const r = await runBody(ctx, body);
      if (!r.ok) return fail(r.error ?? "view failed");
      const grid = parseHexGrid((r.data?.rows as string[]) ?? []);
      const gw = grid[0]?.length ?? 0, gh = grid.length;
      // Auto scale: aim for ~384px frames, at least 6x, capped so the sheet stays sharp.
      let scale = args.scale ?? Math.max(6, Math.min(32, Math.floor(384 / Math.max(gw, gh, 1))));
      if (gw * scale > 1568 || gh * scale > 1568) scale = Math.max(1, Math.floor(1568 / Math.max(gw, gh, 1)));
      try {
        const renderStrip = (strip: typeof grid) =>
          args.critique
            ? critiqueSheet(strip, ["color", "gray", "silhouette", "deutan", "1x"], scale).png
            : renderView(strip, { scale, checker: true, gridLines: args.grid ?? false }).png;

        // Strip canvases taller/wider than the renderer's output budget instead
        // of failing: UI tables are exactly the oversized case, so chunk rows
        // client-side and return one image per strip.
        const rowsPerStrip = renderRowChunk(gw, scale);
        if (gh <= rowsPerStrip) {
          return image(renderStrip(grid), `Frame ${args.frame ?? 1}, ${gw}x${gh} at ${scale}x`);
        }
        const content: Content[] = [];
        for (let y0 = 0; y0 < gh; y0 += rowsPerStrip) {
          const strip = grid.slice(y0, y0 + rowsPerStrip);
          content.push({
            type: "image",
            data: renderStrip(strip).toString("base64"),
            mimeType: "image/png",
          });
          content.push({
            type: "text",
            text: `rows ${y0}-${Math.min(y0 + rowsPerStrip - 1, gh - 1)} of ${gh} at ${scale}x`,
          });
        }
        return { content };
      } catch (err) {
        return fail((err as Error).message);
      }
    },
  },
];