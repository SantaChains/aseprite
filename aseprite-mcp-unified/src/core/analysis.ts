// Sprite lint analysis: connected-piece, lone-pixel and orphan-pixel detection.
// Algorithm ported from diivi/aseprite-mcp tools/analysis.py (MIT); runs on
// pixels rendered by the Lua render_layers helper, so it is testable in TS.

export interface RectIssue { x: number; y: number; width: number; height: number; pixels: number }
export interface PointIssue { x: number; y: number; color?: string }

export interface LintResult {
  opaquePixels: number;
  pieces: number;
  mainPiecePixels: number;
  detachedCount: number;
  detached: RectIssue[];
  lonePixelCount: number;
  lonePixels: PointIssue[];
  orphanPixelCount: number;
  orphanPixels: PointIssue[];
}

const NEIGHBOURS_8 = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const;

type Cell = [number, number, number, number] | null;

function parseRows(rows: string[][]): Cell[][] {
  return rows.map((row) =>
    row.map((t) => {
      if (t === "." || !/^[0-9a-f]{8}$/.test(t)) return null;
      return [0, 2, 4, 6].map((i) => parseInt(t.slice(i, i + 2), 16)) as [number, number, number, number];
    }),
  );
}

// Connected groups of opaque pixels (diagonals connect), largest first.
function pieces(grid: Cell[][]): [number, number][][] {
  const h = grid.length, w = grid[0]?.length ?? 0;
  const seen = Array.from({ length: h }, () => Array<boolean>(w).fill(false));
  const out: [number, number][][] = [];
  for (let sy = 0; sy < h; sy++) {
    for (let sx = 0; sx < w; sx++) {
      if (seen[sy][sx] || !grid[sy][sx]) continue;
      seen[sy][sx] = true;
      const stack: [number, number][] = [[sx, sy]];
      const piece: [number, number][] = [];
      while (stack.length) {
        const [x, y] = stack.pop()!;
        piece.push([x, y]);
        for (const [dx, dy] of NEIGHBOURS_8) {
          const nx = x + dx, ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < w && ny < h && !seen[ny][nx] && grid[ny][nx]) {
            seen[ny][nx] = true;
            stack.push([nx, ny]);
          }
        }
      }
      out.push(piece);
    }
  }
  return out.sort((a, b) => b.length - a.length);
}

export function lintPixels(rows: string[][], maxListed = 50): LintResult {
  const grid = parseRows(rows);
  const h = grid.length, w = grid[0]?.length ?? 0;
  const p = pieces(grid);

  const detached: RectIssue[] = [];
  const lone: PointIssue[] = [];
  for (const piece of p.slice(1).reverse()) { // smallest first
    if (piece.length === 1) {
      lone.push({ x: piece[0][0], y: piece[0][1] });
    } else {
      const xs = piece.map((q) => q[0]), ys = piece.map((q) => q[1]);
      detached.push({
        x: Math.min(...xs), y: Math.min(...ys),
        width: Math.max(...xs) - Math.min(...xs) + 1,
        height: Math.max(...ys) - Math.min(...ys) + 1,
        pixels: piece.length,
      });
    }
  }

  const orphans: PointIssue[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = grid[y][x];
      if (!c) continue;
      const around: Cell[] = [];
      for (const [dx, dy] of NEIGHBOURS_8) {
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < w && ny < h) around.push(grid[ny][nx]);
      }
      const opaque = around.filter((n) => n) as [number, number, number, number][];
      if (opaque.length && !opaque.some((n) => n[0] === c[0] && n[1] === c[1] && n[2] === c[2])) {
        const hex = (v: number) => v.toString(16).padStart(2, "0");
        orphans.push({ x, y, color: `#${c.slice(0, 3).map(hex).join("")}` });
      }
    }
  }

  return {
    opaquePixels: p.reduce((s, q) => s + q.length, 0),
    pieces: p.length,
    mainPiecePixels: p[0]?.length ?? 0,
    detachedCount: detached.length,
    detached: detached.slice(0, maxListed),
    lonePixelCount: lone.length,
    lonePixels: lone.slice(0, maxListed),
    orphanPixelCount: orphans.length,
    orphanPixels: orphans.slice(0, maxListed),
  };
}
