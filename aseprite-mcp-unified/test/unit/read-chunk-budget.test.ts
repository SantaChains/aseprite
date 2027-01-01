import { describe, expect, it } from "vitest";
import type { ScriptResult } from "../../src/core/result.js";
import { HEX_CHUNK_PIXELS, readHexRowsChunked } from "../../src/tools/common.js";

// The live bridge clamps `_eval` printed lines by JSON-ENCODED size at 5 MiB
// (extension/main.lua PRINT_BUDGET_BYTES). Each 8-hex cell inside a JSON row
// costs up to 14 encoded bytes (quoted hex + escaped quotes + separator), so
// hex transport strips must stay below that ceiling or view_sprite /
// read_pixels on large live sprites fail with "Failed to parse result JSON"
// (U57).
const LIVE_PRINT_BUDGET = 5 * 1024 * 1024;
const MAX_ENCODED_BYTES_PER_CELL = 14;

function makeBackend(width: number, height: number, spans: Array<{ y0: number; y1: number }>) {
  let call = 0;
  return {
    kind: "batch" as const,
    capabilities: new Set<string>(),
    close: async () => {},
    exec: async (body: string): Promise<ScriptResult> => {
      call++;
      if (call === 1) return { ok: true, data: { x: 0, y: 0, w: width, h: height, empty: false } };
      const m = /hex_rows\(spr, img, OX \+ \d+, OY \+ (\d+), OX \+ \d+, OY \+ (\d+), false\)/.exec(body);
      if (!m) return { ok: false, error: "unexpected script" };
      const y0 = Number(m[1]);
      const y1 = Number(m[2]);
      spans.push({ y0, y1 });
      const rows = Array.from({ length: y1 - y0 + 1 }, () => Array.from({ length: width }, () => "061018ff"));
      return { ok: true, data: { rows } };
    },
  };
}

describe("hex transport strip budget (live bridge print clamp, U57)", () => {
  it("keeps HEX_CHUNK_PIXELS inside the 5 MiB JSON-encoded print budget", () => {
    expect(HEX_CHUNK_PIXELS * MAX_ENCODED_BYTES_PER_CELL).toBeLessThanOrEqual(LIVE_PRINT_BUDGET - 512 * 1024);
  });

  for (const [width, height] of [[1024, 480], [960, 544]] as const) {
    it(`splits ${width}x${height} into budget-safe strips and returns every row`, async () => {
      const spans: Array<{ y0: number; y1: number }> = [];
      const r = await readHexRowsChunked({ backend: makeBackend(width, height, spans) as never }, "local img, spr, OX, OY, RX, RY, RW, RH = nil", false);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.value.rows).toHaveLength(height);
      expect(r.value.rows[0]).toHaveLength(width);
      expect(spans.length).toBeGreaterThanOrEqual(2);
      spans.sort((a, b) => a.y0 - b.y0);
      expect(spans[0].y0).toBe(0);
      expect(spans[spans.length - 1].y1).toBe(height - 1);
      for (let i = 1; i < spans.length; i++) expect(spans[i].y0).toBe(spans[i - 1].y1 + 1);
      for (const s of spans) {
        const cells = (s.y1 - s.y0 + 1) * width;
        expect(cells).toBeLessThanOrEqual(HEX_CHUNK_PIXELS);
        expect(cells * MAX_ENCODED_BYTES_PER_CELL).toBeLessThanOrEqual(LIVE_PRINT_BUDGET - 512 * 1024);
      }
    });
  }

  it("keeps the 480x272 crop workaround in one strip", async () => {
    const spans: Array<{ y0: number; y1: number }> = [];
    const r = await readHexRowsChunked({ backend: makeBackend(480, 272, spans) as never }, "local img, spr, OX, OY, RX, RY, RW, RH = nil", false);
    expect(r.ok).toBe(true);
    expect(spans).toHaveLength(1);
  });
});
