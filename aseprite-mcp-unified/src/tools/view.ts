import { z } from "zod";
import { critiqueSheet, parseHexGrid, renderRowChunk, renderView, stripOutputWidth } from "../core/raster.js";
import { fail, image, type Content, type ToolDef } from "./registry.js";
import { luaOpen, readHexRowsChunked, spritePath } from "./common.js";

const MAX_STRIPS = 16;

// Visual feedback: render the composite of a frame and return it as MCP image
// content so the model can see its work. critique=true gives a review sheet.
export const viewTools: ToolDef[] = [
  {
    name: "view_sprite",
    description:
      "Return an image of the sprite so you can see your work (reads the live in-memory sprite when already open in Aseprite). " +
      "Upscaled with a checkerboard and optional pixel grid. Explicit scale is honored (sliced into row strips when tall); " +
      "omitted scale auto-picks a sharp scale capped to ~1568px width. " +
      "critique=true returns one review sheet (color / grayscale / silhouette / color-blind / true 1x) for judging value and readability.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: z.string().describe("Sprite file path (.aseprite or .png)"),
      frame: z.number().int().min(1).default(1).describe("1-based frame number (range-checked against the sprite)"),
      scale: z.number().int().min(1).max(64).optional().describe("Upscale factor (auto if omitted; explicit scale is never silently reduced)"),
      grid: z.boolean().default(false).describe("Draw pixel grid lines"),
      critique: z.boolean().default(false).describe("true returns a multi-panel review sheet (color / grayscale / silhouette / color-blind / true 1x) instead of plain upscaled view (default false)"),
      x: z.number().int().optional().describe("Optional left X pixel coordinate of a sub-region to crop for inspection (default 0)"), y: z.number().int().optional().describe("Optional top Y pixel coordinate of a sub-region to crop for inspection (default 0)"),
      width: z.number().int().min(1).optional().describe("Optional width in pixels of the region to crop (defaults to sprite width minus x)"), height: z.number().int().min(1).optional().describe("Optional height in pixels of the region to crop (defaults to sprite height minus y)"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const frame = args.frame ?? 1;
      const x = args.x ?? 0, y = args.y ?? 0;
      const w = args.width !== undefined ? String(args.width) : `(spr.width - ${x})`;
      const h = args.height !== undefined ? String(args.height) : `(spr.height - ${y})`;
      const setupLua = `${luaOpen(file)}
-- schema guarantees frame >= 1; only the upper bound needs a runtime check.
if ${frame} > #spr.frames then error("Frame out of range: ${frame} (sprite has " .. #spr.frames .. " frames)") end
-- Image(spr) always renders frame 1; drawSprite on an RGB canvas honours the
-- requested frame and keeps getPixel output as true RGBA for every color mode.
local img = Image(spr.width, spr.height, ColorMode.RGB)
img:drawSprite(spr, ${frame})
local RX, RY, RW, RH = ${x}, ${y}, ${w}, ${h}
local OX, OY = 0, 0`;
      const r = await readHexRowsChunked(ctx, setupLua, false);
      if (!r.ok) return fail(r.error);
      const hexLines = r.value.rows.map((row) => row.join(""));
      if (!hexLines.length || !hexLines[0]) return fail("Requested view rectangle produced 0 rows; adjust x/y/width/height.");
      const grid = parseHexGrid(hexLines);
      const gw = grid[0]?.length ?? 0, gh = grid.length;
      const critique = args.critique ?? false;
      if (!gw) return fail("Requested view rectangle produced 0 columns; adjust x/y/width.");

      let scale: number;
      if (args.scale !== undefined) {
        // Explicit scale is part of the user's contract: never silently shrink it.
        scale = args.scale;
      } else {
        // Auto scale: normal view aims for ~384px frames; critique aims for ~256px
        // panels so small sprites don't blow up to a ~1512px mostly-checkerboard
        // sheet with a tiny 1x strip. Both capped to ~1568px sheet width.
        scale = critique
          ? Math.max(6, Math.min(20, Math.floor(256 / Math.max(gw, gh, 1))))
          : Math.max(6, Math.min(32, Math.floor(384 / Math.max(gw, gh, 1))));
        while (scale > 1 && stripOutputWidth(gw, scale, critique) > 1568) scale--;
      }

      try {
        const renderStrip = (strip: typeof grid) =>
          critique
            ? critiqueSheet(strip, ["color", "gray", "silhouette", "deutan", "1x"], scale).png
            : renderView(strip, { scale, checker: true, gridLines: args.grid ?? false }).png;

        const rowsPerStrip = renderRowChunk(gw, scale, critique);
        if (gh <= rowsPerStrip) {
          return image(renderStrip(grid), `Frame ${frame}, ${gw}x${gh} at ${scale}x`);
        }
        const stripCount = Math.ceil(gh / rowsPerStrip);
        if (stripCount > MAX_STRIPS) {
          if (args.scale !== undefined) {
            return fail(`Explicit scale ${scale}x on ${gw}x${gh} would split into ${stripCount} images (max ${MAX_STRIPS}). Reduce scale or pass a smaller height/width crop.`);
          }
          // Auto mode: pick a smaller scale that fits MAX_STRIPS instead of dumping dozens of images.
          let s2 = scale;
          while (s2 > 1 && Math.ceil(gh / renderRowChunk(gw, s2, critique)) > MAX_STRIPS) s2--;
          scale = s2;
        }
        const finalRowsPerStrip = renderRowChunk(gw, scale, critique);
        const content: Content[] = [];
        for (let y0 = 0; y0 < gh && content.length < MAX_STRIPS * 2; y0 += finalRowsPerStrip) {
          const strip = grid.slice(y0, y0 + finalRowsPerStrip);
          content.push({
            type: "image",
            data: renderStrip(strip).toString("base64"),
            mimeType: "image/png",
          });
          content.push({
            type: "text",
            text: `rows ${y0}-${Math.min(y0 + finalRowsPerStrip - 1, gh - 1)} of ${gh} at ${scale}x`,
          });
        }
        return { content };
      } catch (err) {
        return fail(`${(err as Error).message} (requested scale=${scale}, ${gw}x${gh}; pass a smaller scale or a tighter rect)`);
      }
    },
  },
];
