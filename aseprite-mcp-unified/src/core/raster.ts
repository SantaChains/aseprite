// Zero-dependency PNG encoding + sprite view rendering.
// Ported from sloplink/aseprite-mcp (MIT): hand-written CRC32/IDAT, checkerboard
// behind transparency, optional pixel grid, and a multi-panel critique sheet.

import { deflateSync, inflateSync } from "node:zlib";
import { crc32 } from "./crc32.js";

// Encode RGBA bytes (width*height*4) as a PNG.
export function encodePng(width: number, height: number, rgba: Buffer): Buffer {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  const chunk = (type: string, data: Buffer): Buffer => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export type Grid = number[][][]; // [y][x] = [r,g,b,a]

export const MAX_VIEW_PIXELS = 4096 * 4096;

export const PANEL_GAP = 4;

// Output width of a strip rendered at `scale` (critique sheet adds 4 scaled
// panels + one 1x panel + 6 gaps; a plain view is gw*scale).
export function stripOutputWidth(gw: number, scale: number, critique = false): number {
  return critique ? gw * (4 * scale + 1) + 6 * PANEL_GAP : gw * scale;
}

// Rows per render strip so one strip's OUTPUT stays under MAX_VIEW_PIXELS.
// Output height is rows*scale (and W is gw*scale wide), hence the scale² area.
export function renderRowChunk(gw: number, scale: number, critique = false): number {
  const outW = Math.max(1, stripOutputWidth(gw, scale, critique));
  const padPx = critique ? 2 * PANEL_GAP * outW : 0;
  return Math.max(1, Math.floor((MAX_VIEW_PIXELS - padPx) / Math.max(1, outW * scale)));
}

export interface ViewOptions { scale: number; checker?: boolean; gridLines?: boolean }

// Upscale a pixel grid with checkerboard transparency and optional grid lines.
export function renderView(grid: Grid, { scale, checker = true, gridLines = false }: ViewOptions): { png: Buffer; width: number; height: number } {
  const h = grid.length, w = grid[0]?.length ?? 0;
  const W = w * scale, H = h * scale;
  if (W * H > MAX_VIEW_PIXELS) throw new Error(`Image would be ${W}x${H}px; use a smaller scale or rect.`);
  const out = Buffer.alloc(W * H * 4);
  const cs = scale >= 4 ? Math.max(2, Math.floor(scale / 2)) : 4;
  for (let y = 0; y < H; y++) {
    const rowGrid = grid[Math.floor(y / scale)];
    for (let x = 0; x < W; x++) {
      const cell = rowGrid[Math.floor(x / scale)];
      let r = cell[0], g = cell[1], b = cell[2], a = cell[3];
      if (checker) {
        const bg = (Math.floor(x / cs) + Math.floor(y / cs)) % 2 === 0 ? 204 : 255;
        const t = a / 255, u = 1 - t;
        r = r * t + bg * u; g = g * t + bg * u; b = b * t + bg * u; a = 255;
      }
      // Round, not floor: checker blending produces .5 values (alpha 128 over
      // bg 255 -> 127.5) and floor would bias every edge half a step darker.
      r = Math.round(r); g = Math.round(g); b = Math.round(b); a = Math.round(a);
      if (gridLines && scale >= 4) {
        // Sequential (not combined) checks preserve double-darkening at line crossings.
        if (x % scale === 0) { r = Math.floor(r * 0.7); g = Math.floor(g * 0.7); b = Math.floor(b * 0.7); a = 255; }
        if (y % scale === 0) { r = Math.floor(r * 0.7); g = Math.floor(g * 0.7); b = Math.floor(b * 0.7); a = 255; }
      }
      const o = (y * W + x) * 4;
      out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a;
    }
  }
  return { png: encodePng(W, H, out), width: W, height: H };
}

const DEUTAN = [
  [0.625, 0.375, 0],
  [0.7, 0.3, 0],
  [0, 0.3, 0.7],
];
export type CritiquePanel = "color" | "gray" | "silhouette" | "deutan" | "1x";

// One review sheet: color / grayscale (values) / silhouette (readability) / deutan / true 1x.
export function critiqueSheet(grid: Grid, panels: CritiquePanel[], scale: number): { png: Buffer; width: number; height: number } {
  const h = grid.length, w = grid[0]?.length ?? 0;
  const sizes = panels.map((p) => (p === "1x" ? 1 : scale));
  const W = sizes.reduce((sum, s) => sum + w * s, 0) + PANEL_GAP * (panels.length + 1);
  const H = Math.max(...sizes) * h + PANEL_GAP * 2;
  if (W * H > MAX_VIEW_PIXELS) throw new Error(`Critique sheet would be ${W}x${H}px; use a smaller scale or rect.`);
  const out = Buffer.alloc(W * H * 4, 0);
  for (let o = 0; o < out.length; o += 4) { out[o] = 96; out[o + 1] = 96; out[o + 2] = 104; out[o + 3] = 255; }
  let ox = PANEL_GAP;
  panels.forEach((p, idx) => {
    const s = sizes[idx];
    const cell = Math.max(2, Math.floor(s / 2)) * (s === 1 ? 2 : 1);
    const kind = p;
    for (let py = 0; py < h * s; py++) {
      for (let px = 0; px < w * s; px++) {
        const c = grid[Math.floor(py / s)][Math.floor(px / s)];
        let r = c[0], g = c[1], b = c[2];
        const a = c[3];
        let bg = (Math.floor(px / cell) + Math.floor(py / cell)) % 2 ? 204 : 255;
        if (kind === "gray") {
          const gr = 0.299 * r + 0.587 * g + 0.114 * b;
          r = gr; g = gr; b = gr;
        } else if (kind === "deutan") {
          const d0 = DEUTAN[0], d1 = DEUTAN[1], d2 = DEUTAN[2];
          const nr = d0[0] * r + d0[1] * g + d0[2] * b;
          const ng = d1[0] * r + d1[1] * g + d1[2] * b;
          const nb = d2[0] * r + d2[1] * g + d2[2] * b;
          r = nr; g = ng; b = nb;
        } else if (kind === "silhouette") { bg = 255; r = 0; g = 0; b = 0; }
        const t = a / 255, u = 1 - t;
        const o = ((PANEL_GAP + py) * W + ox + px) * 4;
        out[o] = Math.round(r * t + bg * u);
        out[o + 1] = Math.round(g * t + bg * u);
        out[o + 2] = Math.round(b * t + bg * u);
      }
    }
    ox += w * s + PANEL_GAP;
  });
  return { png: encodePng(W, H, out), width: W, height: H };
}

// Parse rows of "rrggbbaa" hex into a Grid.
export function parseHexGrid(rows: string[]): Grid {
  return rows.map((row) => (row.match(/.{8}/g) ?? []).map((h) => [0, 2, 4, 6].map((i) => parseInt(h.slice(i, i + 2), 16))));
}

export interface RawImage { width: number; height: number; rgba: Buffer }

// Minimal 8-bit PNG decoder (no interlace): gray / RGB / palette / gray+alpha / RGBA.
// Enough to read bitmap font sheets without any external dependency.
export function decodePng(buf: Buffer): RawImage {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error("Not a PNG file");
  let pos = 8;
  let width = 0, height = 0, depth = 0, colorType = 0, interlace = 0;
  let plte: Buffer | null = null, trns: Buffer | null = null;
  const idat: Buffer[] = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("ascii", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      depth = data[8]; colorType = data[9]; interlace = data[12];
    } else if (type === "PLTE") plte = Buffer.from(data);
    else if (type === "tRNS") trns = Buffer.from(data);
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    pos += 12 + len;
  }
  if (depth !== 8) throw new Error(`Unsupported PNG bit depth: ${depth}`);
  if (interlace !== 0) throw new Error("Interlaced PNG not supported");
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[colorType];
  if (!channels) throw new Error(`Unsupported PNG color type: ${colorType}`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  // Truncated IDAT would silently decode as garbage (undefined filter bytes are
  // skipped, out-of-range Buffer writes are no-ops), so assert the expected
  // filtered size up front instead of returning a corrupt image.
  if (raw.length < height * (stride + 1)) {
    throw new Error(`Truncated PNG data: got ${raw.length} filtered bytes, need ${height * (stride + 1)}`);
  }
  const out = Buffer.alloc(width * height * 4);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const base = y * (stride + 1);
    const filter = raw[base];
    const row = Buffer.from(raw.subarray(base + 1, base + 1 + stride));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? row[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      if (filter === 1) row[x] = (row[x] + a) & 255;
      else if (filter === 2) row[x] = (row[x] + b) & 255;
      else if (filter === 3) row[x] = (row[x] + ((a + b) >> 1)) & 255;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        row[x] = (row[x] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      }
    }
    prev = row;
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      let r: number, g: number, b: number, al: number;
      if (colorType === 6) { r = row[x * 4]; g = row[x * 4 + 1]; b = row[x * 4 + 2]; al = row[x * 4 + 3]; }
      else if (colorType === 2) { r = row[x * 3]; g = row[x * 3 + 1]; b = row[x * 3 + 2]; al = 255; }
      else if (colorType === 4) { r = g = b = row[x * 2]; al = row[x * 2 + 1]; }
      else if (colorType === 0) { r = g = b = row[x]; al = 255; }
      else {
        const idx = row[x];
        r = plte ? plte[idx * 3] : 0; g = plte ? plte[idx * 3 + 1] : 0; b = plte ? plte[idx * 3 + 2] : 0;
        al = trns && idx < trns.length ? trns[idx] : 255;
      }
      out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = al;
    }
  }
  return { width, height, rgba: out };
}