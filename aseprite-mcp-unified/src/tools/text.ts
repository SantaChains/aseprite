import { z } from "zod";
import { normHex } from "../core/color.js";
import {
  availableFonts, anchorOrigin, composeStamp, resolveFont, shape, TEXT_ANCHORS,
  type TextAnchor,
} from "../core/font.js";
import { luaColor } from "../core/security.js";
import { bodyResult, fail, json, type ToolDef } from "./registry.js";
import { luaOpen, spritePath } from "./common.js";
import { luaEscape } from "../core/security.js";

const fileArg = z.string().describe("Sprite .aseprite file path");
const layerArg = z.string().optional().describe("Layer name (default: first layer)");
const frameArg = z.number().int().min(1).optional().describe("Frame number, 1-based (default 1)");

function checkHex(c: string, label: string): string | null {
  try { normHex(c); return null; } catch { return `Invalid ${label}: ${c}`; }
}

export const textTools: ToolDef[] = [
  {
    name: "list_text_fonts",
    description:
      "List bitmap fonts usable by draw_text. The built-in 'builtin5x7' (5x7 pixel font, always available) is listed first; " +
      "user-installed bitmap fonts live in ~/.aseprite-mcp/fonts as directories holding font.json plus sheet PNGs " +
      "(diivi font.json schema). TTF files are listed for discovery only — " +
      "draw_text supports bitmap fonts, which is what pixel art needs anyway.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {},
    handler: async () => {
      const fonts = availableFonts();
      const usable = fonts.filter((f) => f.kind === "bitmap");
      const ttf = fonts.filter((f) => f.kind === "truetype");
      const lines: string[] = [];
      lines.push(`Bitmap fonts (${usable.length}, usable by draw_text):`);
      lines.push(...usable.map((f) => `  ${f.name}  [${f.source}] ${f.path}`));
      lines.push(`TTF/OTF found (${ttf.length}, not rasterizable by this server):`);
      lines.push(...ttf.map((f) => `  ${f.name}`));
      if (usable.length === 1) lines.push("No user fonts installed; draw_text uses the built-in 'builtin5x7'. To add fonts, drop a bitmap font directory (font.json + sheets) into ~/.aseprite-mcp/fonts.");
      return json({ bitmap: usable, truetype_discovered: ttf.length, fonts: lines.join("\n") });
    },
  },
  {
    name: "measure_text",
    description: "Measure text with a bitmap font without drawing it — width/height/advance plus ink extents.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      text: z.string().min(1).max(200).describe("Text string to measure (1-200 characters, including spaces)"),
      font: z.string().optional().default("builtin5x7")
        .describe("Font name from list_text_fonts, or a path to a bitmap font directory (default: built-in 5x7)"),
      size: z.number().int().min(1).max(32).default(1).describe("Integer scale factor for bitmap fonts (1..32)"),
      letter_spacing: z.number().int().min(-32).max(64).default(0).describe("Extra horizontal pixels between adjacent glyphs after scaling (-32..64, default 0)"),
      bold: z.number().int().min(0).max(8).default(0).describe("Faux-bold dilation strength in pixels (0-8, default 0; grows glyph ink right and down, large values can close narrow gaps)"),
    },
    handler: async (args) => {
      try {
        const font = resolveFont(args.font);
        const { metrics } = shape(args.text, font, args.size ?? 1, args.letter_spacing ?? 0, args.bold ?? 0);
        return json({ ...metrics });
      } catch (err) {
        return fail((err as Error).message, ["Call list_text_fonts to see available fonts"]);
      }
    },
  },
  {
    name: "draw_text",
    description:
      "Draw text onto a sprite by rasterising a bitmap font here and blitting the stamp as pixels. " +
      "Supports 12 anchors, faux bold, 1px outline and drop shadow.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: {
      file: fileArg,
      text: z.string().min(1).max(200).describe("Text string to draw onto the sprite (1-200 characters)"),
      x: z.number().int().describe("Reference X pixel coordinate on canvas for the text anchor position named by anchor (with default anchor topleft, the left edge of the text)"), y: z.number().int().describe("Reference Y pixel coordinate on canvas for the text anchor position named by anchor (with default anchor topleft, the top edge of the text)"),
      font: z.string().optional().default("builtin5x7")
        .describe("Font name from list_text_fonts, or a path to a bitmap font directory (default: built-in 5x7)"),
      size: z.number().int().min(1).max(32).default(1).describe("Integer nearest-neighbor font scale factor (1-32, default 1; size 1 renders the bitmap font at native pixel size)"),
      color: z.string().default("#ffffff").describe("Text fill color as hex string (default '#ffffff')"),
      anchor: z.enum(TEXT_ANCHORS).default("topleft").describe("Which point of the text bounding box lands at (x, y): 9-box anchors (topleft..bottomright), center variants, or baseline* variants (default 'topleft')"),
      letter_spacing: z.number().int().min(-32).max(64).default(0).describe("Extra horizontal pixels between adjacent glyphs after scaling (-32..64, default 0)"),
      bold: z.number().int().min(0).max(8).default(0).describe("Faux-bold dilation strength in pixels (0-8, default 0; grows glyph ink right and down)"),
      outline_color: z.string().optional().describe("Optional outline hex color (draws a halo around glyphs); omit for no outline"),
      outline_width: z.number().int().min(1).max(16).default(1).describe("Outline thickness in pixels (1-16, default 1; only used when outline_color is provided)"),
      outline_diagonal: z.boolean().default(true).describe("true includes diagonal neighbors in the outline halo for thicker corners, false uses 4-neighbor cross halo (default true)"),
      shadow_color: z.string().optional().describe("Optional drop-shadow hex color (draws an offset copy behind the text); omit for no shadow"),
      shadow_dx: z.number().int().min(-32).max(32).default(1).describe("Horizontal shadow offset in pixels (-32..32, default 1; only used when shadow_color is provided)"),
      shadow_dy: z.number().int().min(-32).max(32).default(1).describe("Vertical shadow offset in pixels (-32..32, default 1; only used when shadow_color is provided)"),
      max_width: z.number().int().min(1).optional()
        .describe("Container width: warn when the rendered text is wider instead of clipping silently"),
      layer: layerArg,
      frame: frameArg,
    },
    handler: async (args, ctx) => {
      for (const [k, v] of [
        ["color", args.color], ["outline_color", args.outline_color], ["shadow_color", args.shadow_color],
      ] as const) {
        if (v) {
          const err = checkHex(v, k);
          if (err) return fail(err);
        }
      }
      let font: ReturnType<typeof resolveFont>;
      let pixels: [number, number, string][];
      let originX: number, originY: number;
      let minX = 0, minY = 0;
      let overflow: string | undefined;
      try {
        font = resolveFont(args.font);
        const anchor = (args.anchor ?? "topleft") as TextAnchor;
        const { ink, metrics } = shape(args.text, font, args.size ?? 1, args.letter_spacing ?? 0, args.bold ?? 0);
        if (!ink.size) return json({ drawn: 0, note: "text has no visible glyphs" });
        [originX, originY] = anchorOrigin(anchor, args.x, args.y, metrics);
        // Surface overflow up front instead of drawing past the container edge
        // unnoticed (the stamp is blitted as-is either way).
        if (args.max_width && metrics.width > args.max_width) {
          overflow = `text is ${metrics.width}px wide, over the ${args.max_width}px container; it will overflow`;
        }
        const stamp = composeStamp({
          ink,
          fill: normHex(args.color),
          outline: args.outline_color
            ? { color: normHex(args.outline_color), width: args.outline_width ?? 1, diagonal: args.outline_diagonal ?? true }
            : undefined,
          shadow: args.shadow_color ? { color: normHex(args.shadow_color), dx: args.shadow_dx ?? 1, dy: args.shadow_dy ?? 1 } : undefined,
        });
        pixels = stamp.pixels;
        minX = stamp.minX;
        minY = stamp.minY;
      } catch (err) {
        return fail((err as Error).message, ["Call list_text_fonts to see available fonts"]);
      }
      const file = spritePath(args.file);
      const layer = args.layer ? `"${luaEscape(args.layer)}"` : "nil";
      const frame = args.frame ?? "nil";
      const pts = "{" + pixels.map(([x, y, c]) => `{${x},${y},${luaColor(c)}}`).join(",") + "}";
      const body = `
${luaOpen(file)}
local cel = target_cel(spr, ${layer}, ${frame}, true)
local img, commit_img = cel_img(cel)
local pts = ${pts}
local bx, by = ${originX + minX}, ${originY + minY}
local oob = 0
app.transaction(function()
  for _, p in ipairs(pts) do
    if bx + p[1] < 0 or by + p[2] < 0 or bx + p[1] >= img.width or by + p[2] >= img.height then
      oob = oob + 1
    else
      pset(img, bx + p[1], by + p[2], p[3])
    end
  end
  commit_img()
end)
save(spr)
ok_result({ drawn = #pts - oob, out_of_bounds = oob, blit = { bx, by }, font = "${luaEscape(font.name)}"${overflow ? `, warning = "${luaEscape(overflow)}"` : ""} })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
];
