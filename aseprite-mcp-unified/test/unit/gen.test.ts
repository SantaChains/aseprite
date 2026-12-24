import { describe, expect, it } from "vitest";
import { z } from "zod";
import { genTools } from "../../src/tools/gen.js";
import type { ToolDef } from "../../src/tools/registry.js";
import type { Backend, ExecOpts } from "../../src/backend/types.js";
import type { ScriptResult } from "../../src/core/result.js";

class StubBackend implements Backend {
  readonly kind = "batch" as const;
  readonly capabilities = new Set<string>();
  bodies: string[] = [];
  next: ScriptResult = { ok: true, data: { ok: true, frames: 8 } };
  async exec(body: string, _opts?: ExecOpts): Promise<ScriptResult> {
    this.bodies.push(body);
    return this.next;
  }
  async cli(): Promise<{ stdout: string; stderr: string }> {
    return { stdout: "", stderr: "" };
  }
  async close(): Promise<void> {}
}

function getTool(name: string): ToolDef {
  const t = genTools.find((t) => t.name === name);
  if (!t) throw new Error(`missing tool ${name}`);
  return t;
}

async function call(tool: ToolDef, input: Record<string, unknown>, backend: Backend) {
  const parsed = z.object(tool.schema).parse(input) as Record<string, unknown>;
  return tool.handler(parsed, { backend: backend as any });
}

describe("gen tools passthrough and validation", () => {
  it("gen_noise emits shared helper call with noise params and domain fx", async () => {
    const b = new StubBackend();
    const t = getTool("gen_noise");
    expect(t.domain).toBe("fx");
    const r = await call(t, { file: "D:/tmp/s.aseprite", seed: 7, scale: 4, newLayer: 'a"b', blendMode: "max" }, b);
    expect(r.isError).toBeFalsy();
    expect(b.bodies).toHaveLength(1);
    expect(b.bodies[0]).toContain('opts.op = "noise"');
    expect(b.bodies[0]).toContain("seed = 7");
    expect(b.bodies[0]).toContain("scale = 4");
    expect(b.bodies[0]).toContain('newLayer = "a\\"b"');
    expect(b.bodies[0]).toContain("save(spr)");
  });

  it("gen_displace builds noise map table and validates range", async () => {
    const b = new StubBackend();
    const t = getTool("gen_displace");
    await call(t, { file: "D:/tmp/s.aseprite", mode: "angle", strength: 12, mapSeed: 3, mapScale: 8 }, b);
    expect(b.bodies[0]).toContain('opts.op = "displace"');
    expect(b.bodies[0]).toContain("map = { seed = 3, scale = 8 }");
    await expect(call(t, { file: "D:/tmp/s.aseprite", mid: 1.5 }, b)).rejects.toThrow();
  });

  it("gen_quantize rejects invalid levels before calling backend", async () => {
    const b = new StubBackend();
    const t = getTool("gen_quantize");
    await expect(call(t, { file: "D:/tmp/s.aseprite", levels: 1 }, b)).rejects.toThrow();
    await expect(call(t, { file: "D:/tmp/s.aseprite", levels: 999 }, b)).rejects.toThrow();
    expect(b.bodies).toHaveLength(0);
    await call(t, { file: "D:/tmp/s.aseprite", levels: 8, space: "oklab", allFrames: true }, b);
    expect(b.bodies[0]).toContain("opts.allFrames = true");
    expect(b.bodies[0]).toContain('space = "oklab"');
  });

  it("gen_cable serializes bake options and maps backend errors to isError", async () => {
    const b = new StubBackend();
    const t = getTool("gen_cable");
    await expect(call(t, { file: "D:/tmp/s.aseprite", frames: 2.5 }, b)).rejects.toThrow();
    expect(b.bodies).toHaveLength(0);

    const r = await call(t, { file: "D:/tmp/s.aseprite", frames: 8, color: "#ff8800", outline: true, tagEnabled: false }, b);
    expect(r.isError).toBeFalsy();
    expect(b.bodies[0]).toContain("fxd_gen_bake_cable(spr, opts)");
    expect(b.bodies[0]).toContain("tag = false");
    expect(b.bodies[0]).toContain('color = "#ff8800"');

    b.next = { ok: false, error: "boom" };
    const failed = await call(t, { file: "D:/tmp/s.aseprite" }, b);
    expect(failed.isError).toBe(true);
  });

  it("zod schemas reject out-of-range seeds, periods, cable counts and non-finite strengths", async () => {
    const b = new StubBackend();
    await expect(call(getTool("gen_noise"), { file: "D:/tmp/s.aseprite", seed: -1 }, b)).rejects.toThrow();
    await expect(call(getTool("gen_noise"), { file: "D:/tmp/s.aseprite", seed: 2 ** 32 }, b)).rejects.toThrow();
    await expect(call(getTool("gen_noise"), { file: "D:/tmp/s.aseprite", periodX: 100000 }, b)).rejects.toThrow();
    await expect(call(getTool("gen_cable"), { file: "D:/tmp/s.aseprite", cables: 1000 }, b)).rejects.toThrow();
    await expect(call(getTool("gen_cable"), { file: "D:/tmp/s.aseprite", segments: 1 }, b)).rejects.toThrow();
    await expect(call(getTool("gen_displace"), { file: "D:/tmp/s.aseprite", strength: NaN }, b)).rejects.toThrow();
    await expect(call(getTool("gen_displace"), { file: "D:/tmp/s.aseprite", strength: 1e9 }, b)).rejects.toThrow();
    expect(b.bodies).toHaveLength(0);
  });
});
