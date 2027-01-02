import { describe, expect, it } from "vitest";
import { z } from "zod";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { allTools } from "../../src/server.js";
import type { ToolDef } from "../../src/tools/registry.js";

// Round-2 implicit-behavior fixes: parameters that used to be silently
// ignored / silently overridden now fail before touching the backend.
const tools = new Map<string, ToolDef>(allTools().map((t) => [t.name, t]));

function stubBackend() {
  const bodies: string[] = [];
  return {
    bodies,
    backend: {
      kind: "batch" as const,
      capabilities: new Set<string>(),
      exec: async (body: string) => { bodies.push(body); return { ok: true, data: { ok: true } }; },
      cli: async () => ({ stdout: "", stderr: "" }),
      close: async () => {},
    },
  };
}

function textOf(r: { content: { type: string; text?: string }[] }): string {
  return r.content.find((c) => c.type === "text")?.text ?? "";
}

describe("implicit behaviors: pre-exec argument guards", () => {
  it("rotate_pixels rejects conflicting / inapplicable options without running Lua", async () => {
    const { bodies, backend } = stubBackend();
    const t = tools.get("rotate_pixels")!;
    const cases: Record<string, unknown>[] = [
      { file: "C:/tmp/x.aseprite", directions: 4, symmetry: "mirror4" },
      { file: "C:/tmp/x.aseprite", directions: 4, expand: true },
      { file: "C:/tmp/x.aseprite", symmetry: "mirror4", expand: false },
      { file: "C:/tmp/x.aseprite", output: "C:/tmp/out.png" },
      { file: "C:/tmp/x.aseprite", overwrite: true },
    ];
    for (const args of cases) {
      const r = await t.handler(args, { backend } as never);
      expect(r.isError, JSON.stringify(args)).toBe(true);
    }
    expect(bodies).toHaveLength(0);
  });

  it("rotate_pixels bake modes refuse to overwrite the source or an existing output unless overwrite=true", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rot-guard-"));
    try {
      const src = join(dir, "src.aseprite");
      const out = join(dir, "out.png");
      writeFileSync(src, "src");
      writeFileSync(out, "stale");
      const t = tools.get("rotate_pixels")!;

      const same = await t.handler({ file: src, directions: 4, output: src, overwrite: true }, { backend: stubBackend().backend } as never);
      expect(same.isError).toBe(true);
      expect(textOf(same)).toContain("output must differ from the source");

      const exists = await t.handler({ file: src, directions: 4, output: out }, { backend: stubBackend().backend } as never);
      expect(exists.isError).toBe(true);
      expect(textOf(exists)).toContain("Output already exists");
      

      const stubbed = stubBackend();
      const forced = await t.handler({ file: src, directions: 4, output: out, overwrite: true }, { backend: stubbed.backend } as never);
      expect(forced.isError, textOf(forced)).toBeFalsy();
      expect(stubbed.bodies).toHaveLength(1);
      expect(stubbed.bodies[0]).toContain("layer = layer.name");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("quantize_palette rejects mode-specific options that the chosen mode would ignore", async () => {
    const { bodies, backend } = stubBackend();
    const t = tools.get("quantize_palette")!;
    const base = { file: "C:/tmp/x.aseprite" };
    const cases: Record<string, unknown>[] = [
      { ...base, amount: 32 }, // amount requires dither='bayer'
      { ...base, dither: "fs", amount: 32 },
      { ...base, dither: "fs", riemersma_queue: 8 },
      { ...base, dither: "none", clamp_error: 32 },
      { ...base, dither: "bayer", clamp_error: 32 },
      { ...base, dither: "bayer", serpentine: false },
      { ...base, dither: "riemersma", serpentine: true },
      { ...base, space: "rgb", lweight: 0.5 },
      { ...base, space: "ciede2000", lweight: 0.5 },
      { ...base, dither: "none", lweight: 0.5 },
    ];
    for (const args of cases) {
      const r = await t.handler(args, { backend } as never);
      expect(r.isError, JSON.stringify(args)).toBe(true);
    }
    expect(bodies).toHaveLength(0);

    // Valid combinations must still reach the backend.
    const okBayer = stubBackend();
    const r1 = await t.handler({ ...base, dither: "bayer", amount: 32 }, { backend: okBayer.backend } as never);
    expect(r1.isError, textOf(r1)).toBeFalsy();
    expect(okBayer.bodies).toHaveLength(1);
    const okFs = stubBackend();
    const r2 = await t.handler({ ...base, dither: "fs", clamp_error: 32, serpentine: false }, { backend: okFs.backend } as never);
    expect(r2.isError, textOf(r2)).toBeFalsy();
    const okOklab = stubBackend();
    const r3 = await t.handler({ ...base, space: "oklab", lweight: 0.5 }, { backend: okOklab.backend } as never);
    expect(r3.isError, textOf(r3)).toBeFalsy();
  });

  it("extract_palette rejects layer/frame for method='native' (legacy path ignores them)", async () => {
    const { bodies, backend } = stubBackend();
    const t = tools.get("extract_palette")!;
    const a = await t.handler({ file: "C:/tmp/x.aseprite", method: "native", layer: "L" }, { backend } as never);
    const b = await t.handler({ file: "C:/tmp/x.aseprite", layer: "L" }, { backend } as never);
    const c = await t.handler({ file: "C:/tmp/x.aseprite", method: "native", frame: 1 }, { backend } as never);
    expect(a.isError).toBe(true);
    expect(b.isError).toBe(true);
    expect(c.isError).toBe(true);
    expect(bodies).toHaveLength(0);
  });

  it("interpolate_frames rejects frame_a >= frame_b instead of generating garbage frames", async () => {
    const { bodies, backend } = stubBackend();
    const t = tools.get("interpolate_frames")!;
    for (const [frame_a, frame_b] of [[2, 2], [3, 1]] as const) {
      const r = await t.handler({ file: "C:/tmp/x.aseprite", frame_a, frame_b, count: 1 }, { backend } as never);
      expect(r.isError, `${frame_a}->${frame_b}`).toBe(true);
      expect(textOf(r)).toContain("frame_b must be greater than frame_a");
    }
    expect(bodies).toHaveLength(0);
  });

  it("set_tag direction schema is optional with no default, so omitted keeps the existing direction", () => {
    const t = tools.get("set_tag")!;
    const parsed = z.object(t.schema).parse({ file: "C:/tmp/x.aseprite", name: "walk", from_frame: 1, to_frame: 2 }) as Record<string, unknown>;
    expect(parsed.direction).toBeUndefined();
    const withDir = z.object(t.schema).parse({ file: "C:/tmp/x.aseprite", name: "walk", from_frame: 1, to_frame: 2, direction: "reverse" }) as Record<string, unknown>;
    expect(withDir.direction).toBe("reverse");
  });
});
