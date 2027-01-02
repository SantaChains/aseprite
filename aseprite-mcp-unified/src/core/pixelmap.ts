// Pixel-map text protocol: palette of single-char keys + one string per pixel row.
// Ported from sloplink/aseprite-mcp (MIT): stamps/place reuse, erase via #00000000,
// '.' and space leave a pixel unchanged. ~1 token per 2-4 pixels.

import { normHex } from "./color.js";

export type Pixel = [number, number, string]; // x, y, #rrggbbaa
export type Palette = Record<string, string>;
export interface Stamp { rows: string[]; palette?: Palette }
export type Place = [string, number, number, ("h" | "v" | "hv")?];

export const MAX_PIXELS = 65536;
const SKIP_CHARS = new Set([".", " "]);
// Single-char key pool emitted by read_pixels: 62 alphanumerics + 29 safe
// punctuation chars (".", space, '"' and "\\" excluded so rows stay JSON/Lua
// friendly). pixel_map itself accepts any single Unicode code point as a key;
// this pool only bounds lossless read_pixels round-trips (91 colors, was 62).
export const PALETTE_KEYS =
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789" +
  "!#$%&'()*+,-/:;<=>?@[]^_`{|}~";

export interface PixelMapInput {
  palette?: Palette;
  rows?: string[];
  x?: number;
  y?: number;
  stamps?: Record<string, Stamp>;
  place?: Place[];
  hideChars?: boolean;
}

function normalizePalette(palette: Palette): Palette {
  const out: Palette = {};
  for (const [k, v] of Object.entries(palette)) {
    if (Array.from(k).length !== 1) throw new Error(`Palette key must be a single character: ${JSON.stringify(k)}`);
    out[k] = "#" + normHex(v);
  }
  return out;
}

function pixelMapToPixels(palette: Palette, rows: string[], x: number, y: number, hideChars: boolean): Pixel[] {
  const pixels: Pixel[] = [];
  const unknown = new Set<string>();
  rows.forEach((row, j) => {
    Array.from(row).forEach((ch, i) => {
      if (SKIP_CHARS.has(ch)) return;
      const c = palette[ch];
      if (c === undefined) unknown.add(ch);
      else pixels.push([x + i, y + j, c]);
    });
  });
  if (unknown.size) {
    const which = hideChars ? "some characters in the file" : [...unknown].map((c) => JSON.stringify(c)).join(", ");
    throw new Error(
      `Characters not in palette: ${which}. Palette keys: ${Object.keys(palette).join("") || "(none)"}; use '.' or space for "leave unchanged".`
    );
  }
  if (pixels.length > MAX_PIXELS) throw new Error(`Too many pixels (${pixels.length} > ${MAX_PIXELS}).`);
  return pixels;
}

function flipRows(rows: string[], flip?: string): string[] {
  let out = rows;
  if (flip === "h" || flip === "hv") {
    const w = Math.max(0, ...rows.map((r) => Array.from(r).length));
    out = out.map((r) => Array.from(r.padEnd(w, ".")).reverse().join(""));
  }
  if (flip === "v" || flip === "hv") out = [...out].reverse();
  return out;
}

// rows + placed stamps -> one pixel list; later pixels win, duplicates dropped.
export function composePixelMap(input: PixelMapInput): Pixel[] {
  const palette = normalizePalette(input.palette ?? {});
  const { rows = [], x = 0, y = 0, stamps = {}, place = [], hideChars = false } = input;
  const byPos = new Map<string, Pixel>();
  let total = 0;
  const add = (list: Pixel[]) => {
    total += list.length;
    if (total > MAX_PIXELS * 4) throw new Error(`Too many pixels before merging (> ${MAX_PIXELS * 4}); place fewer stamps.`);
    for (const p of list) byPos.set(`${p[0]},${p[1]}`, p);
  };
  add(pixelMapToPixels(palette, rows, x, y, hideChars));
  for (const [name, sx, sy, flip] of place) {
    const st = Object.hasOwn(stamps, name) ? stamps[name] : undefined;
    if (!st) throw new Error(`Unknown stamp '${name}'. Defined stamps: ${Object.keys(stamps).join(", ") || "(none)"}.`);
    try {
      add(pixelMapToPixels({ ...palette, ...normalizePalette(st.palette ?? {}) }, flipRows(st.rows, flip), x + sx, y + sy, hideChars));
    } catch (err) {
      throw new Error(`stamp '${name}': ${(err as Error).message}`);
    }
  }
  if (byPos.size > MAX_PIXELS) throw new Error(`Too many pixels (${byPos.size} > ${MAX_PIXELS}).`);
  return [...byPos.values()];
}

// Readback: a grid of bare rrggbbaa hex strings (no '#' prefix, as hex_rows emits)
// -> compact palette + char rows (inverse of draw).
// Assigns keys deterministically by ascending hex value (independent of pixel
// frequency/layout) so repeated reads of the same color set keep identical
// keys. '.' for fully transparent.
// `omittedColors` reports distinct opaque colors beyond the PALETTE_KEYS pool:
// callers MUST surface a lossy warning when it is > 0 ('.' means keep-in-place
// in pixel_map, so replaying a lossy map with offsets silently drops those colors).
export function gridToPixelMap(grid: string[][]): { palette: Palette; rows: string[]; omittedColors: number } {
  const distinct = new Set<string>();
  for (const row of grid) for (const h of row) if (!h.endsWith("00")) distinct.add(h);
  const colors = [...distinct].sort();
  const palette: Palette = {};
  const colorToKey = new Map<string, string>();
  colors.forEach((color, i) => {
    if (i < PALETTE_KEYS.length) {
      const k = PALETTE_KEYS.charAt(i);
      palette[k] = "#" + color;
      colorToKey.set(color, k);
    }
  });
  const rows = grid.map((row) =>
    row.map((h) => (h.endsWith("00") ? "." : colorToKey.get(h) ?? ".")).join("")
  );
  return { palette, rows, omittedColors: Math.max(0, colors.length - colorToKey.size) };
}