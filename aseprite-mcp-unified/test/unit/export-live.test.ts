import { describe, expect, it } from "vitest";
import { mkdtempSync, existsSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { exportTools } from "../../src/tools/export.js";

const exportImage = exportTools.find((t) => t.name === "export_image")!;

describe("export_image live memory export", () => {
  it("uses in-memory exec export when live and sprite is open (does not call cli)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exp-live-"));
    const out = join(dir, "out.png");
    const calls: string[] = [];
    const ctx = {
      backend: {
        kind: "live",
        capabilities: new Set<string>(),
        exec: async (body: string) => {
          calls.push(body);
          // simulate Lua Image:saveAs side effect
          writeFileSync(out, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
          return { ok: true, data: { exported: out, scale: 4, source: "live" } };
        },
        cli: async () => { throw new Error("cli must not be called"); },
        close: async () => {},
      },
    };
    try {
      const r = await exportImage.handler({ file: join(dir, "a.aseprite"), output: out, scale: 4 }, ctx as never);
      expect((r as any).isError).toBeFalsy();
      expect(existsSync(out)).toBe(true);
      expect(calls.length).toBe(1);
      expect(calls[0]).toContain("drawSprite");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("falls back to CLI when target sprite is not open in editor", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exp-fb-"));
    const out = join(dir, "out.png");
    let cliCalled = false;
    const ctx = {
      backend: {
        kind: "live",
        capabilities: new Set<string>(),
        exec: async () => ({ ok: true, data: { fallback: true } }),
        cli: async () => { cliCalled = true; writeFileSync(out, "png"); return { stdout: "", stderr: "" }; },
        close: async () => {},
      },
    };
    try {
      const r = await exportImage.handler({ file: join(dir, "closed.aseprite"), output: out, scale: 1 }, ctx as never);
      expect((r as any).isError).toBeFalsy();
      expect(cliCalled).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("from_disk=true skips live exec and uses CLI", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exp-disk-"));
    const out = join(dir, "out.png");
    let cliCalled = false;
    const ctx = {
      backend: {
        kind: "live",
        capabilities: new Set<string>(),
        exec: async () => { throw new Error("exec must not be called"); },
        cli: async () => { cliCalled = true; writeFileSync(out, "png"); return { stdout: "", stderr: "" }; },
        close: async () => {},
      },
    };
    try {
      const r = await exportImage.handler({ file: join(dir, "a.aseprite"), output: out, scale: 1, from_disk: true }, ctx as never);
      expect((r as any).isError).toBeFalsy();
      expect(cliCalled).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("export_image CLI option order (B54)", () => {
  it("places --scale BEFORE --save-as so CLI actually resizes the opened sprite", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exp-order-"));
    const out = join(dir, "out.png");
    let seen: string[] = [];
    const ctx = {
      backend: {
        kind: "batch",
        capabilities: new Set<string>(),
        exec: async () => { throw new Error("unexpected exec"); },
        cli: async (args: string[]) => { seen = args; writeFileSync(out, "png"); return { stdout: "", stderr: "" }; },
        close: async () => {},
      },
    };
    try {
      await exportImage.handler({ file: join(dir, "s.aseprite"), output: out, scale: 4 }, ctx as never);
      const sIdx = seen.indexOf("--scale");
      const saveIdx = seen.indexOf("--save-as");
      expect(sIdx).toBeGreaterThan(-1);
      expect(saveIdx).toBeGreaterThan(-1);
      expect(sIdx).toBeLessThan(saveIdx);
      expect(seen[sIdx + 1]).toBe("4");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
