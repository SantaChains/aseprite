// Bitmap sprite-sheet font loading + text shaping.
// Faithful port of diivi/aseprite-mcp core/fonts.py (MIT), bitmap backend only:
// Aseprite's Lua API has no text drawing, so glyphs are rasterised here and
// composited into the sprite as a stamp. TTF rasterisation is out of scope.
//
// font.json schema (see ref/mcp/aseprite_mcp/core/fonts.py):
//   { "letter_gap": px after each glyph, "space_width": advance for empty glyphs,
//     "sheets": [{ "file", "cell_w", "cell_h", "ascent", "origin"?, "ink_rule"?: "alpha"|"dark",
//                  "advance"?: "ink"|"box", "chars": [one string per sheet row] }],
//     "overrides": { "<codepoint>": { "ascent"?, "rows": ["#..#", ".#."] } } }

import { accessSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { decodePng } from "./raster.js";
import { BUILTIN_FONT_NAME, builtinFontSpec } from "./font5x7.js";

export class FontError extends Error {}

export interface FontInfo { name: string; kind: "bitmap" | "truetype"; path: string; source: "user" | "system" }

interface Sheet {
  rgba: Buffer;
  width: number;
  height: number;
  cellW: number;
  cellH: number;
  ascent: number;
  origin: [number, number];
  inkRule: "alpha" | "dark";
  advance: "ink" | "box";
}

interface Glyph {
  ink: Set<string>; // "x,y"
  advance: number;
  ascent: number;
  height: number;
}

export interface TextMetrics {
  advance_width: number;
  width: number;
  height: number;
  left: number;
  top: number;
  bottom: number;
}

export function userFontDir(): string {
  return join(homedir(), ".aseprite-mcp", "fonts");
}

// Discover fonts: user dir (~/.aseprite-mcp/fonts) + system TTF directories.
// TTF files are reported for discovery but draw_text supports bitmap fonts only.
export function availableFonts(): FontInfo[] {
  const found: FontInfo[] = [];
  const seen = new Set<string>();
  const push = (info: FontInfo) => {
    const key = info.name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    found.push(info);
  };
  // The built-in font always exists — draw_text never runs into a fontless
  // install (I8). A user font redefining "builtin5x7" is ignored, not merged.
  push({ name: BUILTIN_FONT_NAME, kind: "bitmap", path: `<builtin:${BUILTIN_FONT_NAME}>`, source: "system" });
  const user = userFontDir();
  try {
    for (const entry of readdirSorted(user)) {
      const full = join(user, entry);
      if (statIsDir(full) && existsSync2(join(full, "font.json"))) push({ name: entry, kind: "bitmap", path: full, source: "user" });
      else if (/\.(ttf|otf|ttc)$/i.test(entry)) push({ name: entry.replace(/\.(ttf|otf|ttc)$/i, ""), kind: "truetype", path: full, source: "user" });
    }
  } catch { /* no user dir */ }
  for (const dir of ["C:/Windows/Fonts", "/usr/share/fonts", "/usr/local/share/fonts"]) {
    try {
      for (const entry of readdirSorted(dir)) {
        if (/\.(ttf|otf|ttc)$/i.test(entry)) push({ name: entry.replace(/\.(ttf|otf|ttc)$/i, ""), kind: "truetype", path: join(dir, entry), source: "system" });
      }
    } catch { /* not present */ }
  }
  return found;
}

function readdirSorted(dir: string): string[] {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
}

function statIsDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function existsSync2(path: string): boolean {
  try {
    accessSync(path);
    return true;
  } catch {
    return false;
  }
}

export class BitmapFont {
  readonly name: string;
  readonly letterGap: number;
  readonly spaceWidth: number;
  private sheets: Sheet[] = [];
  private index = new Map<number, [number, number, number]>(); // codepoint -> [sheet, row, col]
  private overrides = new Map<number, Glyph>();
  private cache = new Map<number, Glyph | null>();
  readonly isBitmap = true as const;

  constructor(readonly dir: string, specOverride?: any) {
    let spec = specOverride;
    if (!spec) {
      try {
        spec = JSON.parse(readFileSync(join(dir, "font.json"), "utf-8"));
      } catch (err) {
        throw new FontError(`Could not read ${join(dir, "font.json")}: ${(err as Error).message}`);
      }
    }
    this.name = spec.name ?? dir.split(/[\\/]/).pop() ?? dir;
    this.letterGap = Math.trunc(spec.letter_gap ?? 1);
    this.spaceWidth = Math.trunc(spec.space_width ?? 3);

    for (const sheet of spec.sheets ?? []) {
      let img: { width: number; height: number; rgba: Buffer };
      try {
        img = decodePng(readFileSync(join(dir, sheet.file)));
      } catch (err) {
        throw new FontError(`Bad sheet "${sheet.file}" in ${dir}/font.json: ${(err as Error).message}`);
      }
      this.sheets.push({
        rgba: img.rgba,
        width: img.width,
        height: img.height,
        cellW: Math.trunc(sheet.cell_w),
        cellH: Math.trunc(sheet.cell_h),
        ascent: Math.trunc(sheet.ascent),
        origin: [sheet.origin?.[0] ?? 0, sheet.origin?.[1] ?? 0],
        inkRule: sheet.ink_rule === "dark" ? "dark" : "alpha",
        advance: sheet.advance === "box" ? "box" : "ink",
      });
      const sheetIdx = this.sheets.length - 1;
      (sheet.chars as string[] | undefined)?.forEach((line, row) => {
        // Array.from iterates by Unicode code point (layout() uses codePointAt
        // on code points too; charCodeAt broke on surrogate pairs and shifted cols).
        Array.from(line).forEach((ch, col) => {
          const cp = ch.codePointAt(0)!;
          if (cp && !this.index.has(cp)) this.index.set(cp, [sheetIdx, row, col]);
        });
      });
    }
    for (const [key, entry] of Object.entries(spec.overrides ?? {})) {
      this.overrides.set(Number(key), glyphFromRows((entry as any).rows, (entry as any).ascent, this.letterGap, this.spaceWidth));
    }
    // Overrides-only fonts (no sheet PNGs) are legal — the built-in 5x7 is
    // exactly that. Reject only fonts with neither source of glyphs.
    if (!this.sheets.length && !this.overrides.size)
      throw new FontError(`${dir}/font.json declares neither sheets nor glyph overrides`);
  }

  glyph(codepoint: number): Glyph | null {
    const cached = this.cache.get(codepoint);
    if (cached !== undefined) return cached;
    let glyph = this.overrides.get(codepoint) ?? null;
    if (!glyph) {
      const loc = this.index.get(codepoint);
      if (!loc) {
        this.cache.set(codepoint, null);
        return null;
      }
      glyph = this.readCell(...loc);
    }
    this.cache.set(codepoint, glyph);
    return glyph;
  }

  private readCell(sheetIdx: number, row: number, col: number): Glyph {
    const s = this.sheets[sheetIdx];
    const ox = s.origin[0] + col * s.cellW;
    const oy = s.origin[1] + row * s.cellH;
    const px = (x: number, y: number): [number, number, number, number] => {
      const o = (y * s.width + x) * 4;
      return [s.rgba[o], s.rgba[o + 1], s.rgba[o + 2], s.rgba[o + 3]];
    };
    const isBackground = (x: number, y: number) => {
      const [r, g, b, a] = px(x, y);
      return a === 255 && r === 255 && g === 255 && b === 255;
    };
    let boxW = s.cellW, boxH = s.cellH;
    if (s.inkRule === "dark") {
      boxW = 0;
      while (boxW < s.cellW && ox + boxW < s.width && !isBackground(ox + boxW, oy)) boxW++;
      boxH = 0;
      while (boxH < s.cellH && oy + boxH < s.height && !isBackground(ox, oy + boxH)) boxH++;
    }
    const ink = new Set<string>();
    let inkWidth = 0;
    for (let y = 0; y < boxH; y++) {
      for (let x = 0; x < boxW; x++) {
        const [r, g, b, a] = px(ox + x, oy + y);
        const lit = s.inkRule === "dark" ? a > 0 && Math.max(r, g, b) < 128 : a > 0;
        if (lit) {
          ink.add(`${x},${y}`);
          inkWidth = Math.max(inkWidth, x + 1);
        }
      }
    }
    const advance = (s.advance === "box" ? (boxW || this.spaceWidth) : (inkWidth || this.spaceWidth)) + this.letterGap;
    return { ink, advance, ascent: s.ascent, height: boxH };
  }

  // Rasterise text: ink offsets run from the pen origin on x and from the baseline on y.
  // maxInk aborts layout as soon as the Set exceeds the budget, so a single huge
  // custom glyph cannot allocate tens of millions of entries before shape()'s
  // post-layout check ever runs.
  layout(text: string, scale: number, letterSpacing: number, maxInk = Infinity): { ink: Set<string>; advance: number } {
    const ink = new Set<string>();
    let pen = 0;
    for (const ch of text) {
      const glyph = this.glyph(ch.codePointAt(0)!);
      if (!glyph) continue;
      for (const key of glyph.ink) {
        const [gx, gy] = key.split(",").map(Number);
        const baseX = pen + gx * scale;
        const baseY = (gy - glyph.ascent) * scale;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            ink.add(`${baseX + dx},${baseY + dy}`);
            if (ink.size > maxInk) throw new FontError(`Text ink exceeds the ${maxInk}-pixel safety limit; reduce size or letter count.`);
          }
        }
      }
      pen += glyph.advance * scale + letterSpacing;
    }
    return { ink, advance: Math.max(0, pen - letterSpacing) };
  }
}

function glyphFromRows(rows: string[], ascent: number | undefined, letterGap: number, spaceWidth: number): Glyph {
  const ink = new Set<string>();
  let width = 0;
  rows.forEach((line, y) => {
    for (let x = 0; x < line.length; x++) {
      if (line[x] !== "." && line[x] !== " ") {
        ink.add(`${x},${y}`);
        width = Math.max(width, x + 1);
      }
    }
  });
  // Empty glyph (the space character) advances by space_width, mirroring the
  // sheet ink-rule fallback in readCell.
  return { ink, advance: (width || spaceWidth) + letterGap, ascent: ascent ?? rows.length, height: rows.length };
}

// Faux bold: grow ink right and down on each pass. Large bold values on tight
// 1-2px counters can close them, which is why schema/shape bound bold <= 8.
function dilate(ink: Set<string>, passes: number): Set<string> {
  let cur = ink;
  for (let i = 0; i < passes; i++) {
    const grown = new Set(cur);
    for (const key of cur) {
      const [x, y] = key.split(",").map(Number);
      grown.add(`${x + 1},${y}`);
      grown.add(`${x},${y + 1}`);
    }
    cur = grown;
  }
  return cur;
}

let builtinSingleton: BitmapFont | null = null;

// The built-in 5x7 font: a BitmapFont over the in-memory spec, no disk access.
export function builtinFont(): BitmapFont {
  if (!builtinSingleton) builtinSingleton = new BitmapFont(`<builtin:${BUILTIN_FONT_NAME}>`, structuredClone(builtinFontSpec));
  return builtinSingleton;
}

export function resolveFont(spec: string): BitmapFont {
  const name = spec.trim().toLowerCase();
  if (name === "builtin" || name === "default" || name === BUILTIN_FONT_NAME) return builtinFont();
  const isPath = /[\\/]/.test(spec) || /\.(ttf|otf|ttc)$/i.test(spec);
  if (isPath) {
    const expanded = spec.replace(/^~/, homedir());
    if (existsSync2(join(expanded, "font.json"))) return new BitmapFont(expanded);
    throw new FontError(
      `No font.json in "${expanded}". draw_text supports bitmap font directories; call list_text_fonts to see what is available.`,
    );
  }
  for (const entry of availableFonts()) {
    if (entry.name.toLowerCase() === spec.toLowerCase() && entry.kind === "bitmap") return new BitmapFont(entry.path);
  }
  throw new FontError(
    `Font "${spec}" not found. The built-in "${BUILTIN_FONT_NAME}" is always available; call list_text_fonts for the full list.`,
  );
}

const MAX_GLYPH_INK = 80_000; // pre-outline ink cells cap (keeps Lua blit script well under WS limits)
const MAX_STAMP_PIXELS = 100_000;

export function shape(
  text: string,
  font: BitmapFont,
  size = 1,
  letterSpacing = 0,
  bold = 0,
): { ink: Set<string>; metrics: TextMetrics } {
  if (!Number.isInteger(bold) || bold < 0 || bold > 8) throw new FontError("bold must be an integer between 0 and 8");
  if (!Number.isInteger(size) || size < 1 || size > 32) throw new FontError("size is an integer scale factor for bitmap fonts between 1 and 32");
  if (!Number.isFinite(letterSpacing) || letterSpacing < -32 || letterSpacing > 64) throw new FontError("letter_spacing must be between -32 and 64");
  const codePoints = Array.from(text);
  if (!codePoints.length || codePoints.length > 200) throw new FontError("text must contain between 1 and 200 characters");
  // Advisory early-out (assumes a 40px max advance); the authoritative bound is
  // the incremental MAX_GLYPH_INK cap inside layout(), which also covers fonts
  // whose real cells are far larger than that estimate.
  if (codePoints.length * 40 * size * size > MAX_GLYPH_INK * 2) {
    throw new FontError(`Text raster would be too large (length=${codePoints.length}, size=${size}); reduce text length or size.`);
  }
  const { ink: laid, advance } = font.layout(text, size, letterSpacing, MAX_GLYPH_INK);
  if (laid.size > MAX_GLYPH_INK) {
    throw new FontError(`Text ink exceeds the ${MAX_GLYPH_INK}-pixel safety limit; reduce size or letter count.`);
  }
  const ink = bold ? dilate(laid, bold) : laid;
  if (!ink.size) {
    return { ink, metrics: { advance_width: advance, width: 0, height: 0, left: 0, top: 0, bottom: 0 } };
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const key of ink) {
    const [x, y] = key.split(",").map(Number);
    minX = Math.min(minX, x); minY = Math.min(minY, y);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  }
  return {
    ink,
    metrics: {
      advance_width: advance + bold,
      width: maxX - minX + 1,
      height: maxY - minY + 1,
      left: minX,
      top: minY,
      bottom: maxY,
    },
  };
}

export const TEXT_ANCHORS = [
  "topleft", "top", "topright",
  "left", "center", "right",
  "bottomleft", "bottom", "bottomright",
  "baselineleft", "baseline", "baselineright",
] as const;
export type TextAnchor = (typeof TEXT_ANCHORS)[number];

// Map the anchor point to the pen origin the glyph run starts from. The anchor
// is resolved against the glyph box alone so outlines/shadows never shift it.
export function anchorOrigin(anchor: TextAnchor, x: number, y: number, m: TextMetrics): [number, number] {
  let ox = x;
  if (anchor.endsWith("right")) ox -= m.width;
  else if (["top", "center", "bottom", "baseline"].includes(anchor)) ox -= Math.floor(m.width / 2);
  ox -= m.left;

  let oy = y;
  if (anchor.startsWith("baseline")) oy = y;
  else if (anchor.startsWith("bottom")) oy = y - m.height;
  else if (["left", "center", "right"].includes(anchor)) oy = y - Math.floor(m.height / 2);
  else oy = y - m.top;
  return [ox, oy];
}

export interface StampOptions {
  ink: Set<string>;
  fill: string;
  outline?: { color: string; width: number; diagonal: boolean };
  shadow?: { color: string; dx: number; dy: number };
}

// Compose the stamp (shadow -> outline -> ink, back to front) into pixel
// triples [x, y, "#rrggbbaa"] plus the stamp's min-corner offset from the pen
// origin. The Lua blit lands the stamp at (origin + min) — matching the
// reference implementation where the anchor resolves against the glyph box
// alone so outlines/shadows never shift the letters.
export function composeStamp({ ink, fill, outline, shadow }: StampOptions): { pixels: [number, number, string][]; minX: number; minY: number } {
  if (outline && (!Number.isInteger(outline.width) || outline.width < 1 || outline.width > 16)) {
    throw new FontError("outline width must be an integer between 1 and 16");
  }
  let outlineInk = new Set<string>();
  if (outline) {
    outlineInk = new Set(ink);
    for (let i = 0; i < Math.max(1, outline.width); i++) {
      const grown = new Set(outlineInk);
      for (const key of outlineInk) {
        const [x, y] = key.split(",").map(Number);
        grown.add(`${x - 1},${y}`); grown.add(`${x + 1},${y}`);
        grown.add(`${x},${y - 1}`); grown.add(`${x},${y + 1}`);
        if (outline.diagonal) {
          grown.add(`${x - 1},${y - 1}`); grown.add(`${x + 1},${y - 1}`);
          grown.add(`${x - 1},${y + 1}`); grown.add(`${x + 1},${y + 1}`);
        }
      }
      outlineInk = grown;
    }
    for (const key of ink) outlineInk.delete(key);
  }
  const shadowInk = new Set<string>();
  if (shadow) {
    for (const key of ink) {
      const [x, y] = key.split(",").map(Number);
      shadowInk.add(`${x + shadow.dx},${y + shadow.dy}`);
    }
    for (const key of ink) shadowInk.delete(key);
    if (outline) for (const key of outlineInk) shadowInk.delete(key);
  }

  const totalCount = ink.size + outlineInk.size + shadowInk.size;
  if (totalCount > MAX_STAMP_PIXELS) {
    throw new FontError(`Text stamp would exceed ${MAX_STAMP_PIXELS} pixels; reduce size, bold or outline_width.`);
  }
  const all = [...ink, ...outlineInk, ...shadowInk];
  if (!all.length) return { pixels: [], minX: 0, minY: 0 };
  let minX = Infinity, minY = Infinity;
  for (const key of all) {
    const [x, y] = key.split(",").map(Number);
    minX = Math.min(minX, x); minY = Math.min(minY, y);
  }
  const pixels: [number, number, string][] = [];
  for (const [key, color] of [
    ...[...shadowInk].map((k) => [k, shadow!.color] as const),
    ...[...outlineInk].map((k) => [k, outline!.color] as const),
    ...[...ink].map((k) => [k, fill] as const),
  ]) {
    const [x, y] = key.split(",").map(Number);
    pixels.push([x - minX, y - minY, color]);
  }
  return { pixels, minX, minY };
}
