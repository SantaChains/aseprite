// Zero-dependency PNG encoding + sprite view rendering.
// Ported from sloplink/aseprite-mcp (MIT): hand-written CRC32/IDAT, checkerboard
// behind transparency, optional pixel grid, and a multi-panel critique sheet.

import { deflateSync } from "node:zlib";

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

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

export interface ViewOptions { scale: number; checker?: boolean; gridLines?: boolean }

// Upscale a pixel grid with checkerboard transparency and optional grid lines.
export function renderView(grid: Grid, { scale, checker = true, gridLines = false }: ViewOptions): { png: Buffer; width: number; height: number } {
  const h = grid.length, w = grid[0]?.length ?? 0;
  const W = w * scale, H = h * scale;
  if (W * H > MAX_VIEW_PIXELS) throw new Error(`Image would be ${W}x${H}px; use a smaller scale or rect.`);
  const out = Buffer.alloc(W * H * 4);
  const cs = scale >= 4 ? Math.max(2, Math.floor(scale / 2)) : 4;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let [r, g, b, a] = grid[Math.floor(y / scale)][Math.floor(x / scale)];
      if (checker) {
        const bg = (Math.floor(x / cs) + Math.floor(y / cs)) % 2 === 0 ? 204 : 255;
        const t = a / 255;
        [r, g, b, a] = [r * t + bg * (1 - t), g * t + bg * (1 - t), b * t + bg * (1 - t), 255];
      }
      [r, g, b, a] = [r, g, b, a].map(Math.floor);
      if (gridLines && scale >= 4) {
        for (const onLine of [x % scale === 0, y % scale === 0]) {
          if (onLine) [r, g, b, a] = [r, g, b].map((v) => Math.floor(v * 0.7)).concat(255);
        }
      }
      out.set([r, g, b, a], (y * W + x) * 4);
    }
  }
  return { png: encodePng(W, H, out), width: W, height: H };
}

const PANEL_GAP = 4;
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
  const out = Buffer.alloc(W * H * 4, 0);
  for (let i = 0; i < W * H; i++) out.set([96, 96, 104, 255], i * 4);
  let ox = PANEL_GAP;
  panels.forEach((p, idx) => {
    const s = sizes[idx];
    const cell = Math.max(2, Math.floor(s / 2)) * (s === 1 ? 2 : 1);
    for (let py = 0; py < h * s; py++) {
      for (let px = 0; px < w * s; px++) {
        let [r, g, b, a] = grid[Math.floor(py / s)][Math.floor(px / s)];
        let bg = (Math.floor(px / cell) + Math.floor(py / cell)) % 2 ? [204, 204, 204] : [255, 255, 255];
        if (p === "gray") r = g = b = 0.299 * r + 0.587 * g + 0.114 * b;
        else if (p === "deutan") [r, g, b] = DEUTAN.map(([x, y, z]) => x * r + y * g + z * b);
        else if (p === "silhouette") { bg = [255, 255, 255]; r = g = b = 0; }
        const t = a / 255;
        const o = ((PANEL_GAP + py) * W + ox + px) * 4;
        out.set([r * t + bg[0] * (1 - t), g * t + bg[1] * (1 - t), b * t + bg[2] * (1 - t)].map(Math.round), o);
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