import { describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { canvasTools } from "../../src/tools/canvas.js";
import { drawingTools } from "../../src/tools/drawing.js";
import { exportTools } from "../../src/tools/export.js";
import { gridToPixelMap, PALETTE_KEYS } from "../../src/core/pixelmap.js";

const createSprite = canvasTools.find((t) => t.name === "create_sprite")!;
const pixelMap = drawingTools.find((t) => t.name === "pixel_map")!;
const exportImage = exportTools.find((t) => t.name === "export_image")!;
const exportSpritesheet = exportTools.find((t) => t.name === "export_spritesheet")!;

function stubBackend(kind: "batch" | "live" = "batch") {
  const bodies: string[] = [];
  const cliCalls: string[][] = [];
  return {
    bodies,
    cliCalls,
    backend: {
      kind,
      capabilities: new Set<string>(),
      exec: async (body: string) => { bodies.push(body); return { ok: true, data: { ok: true } }; },
      cli: async (args: string[]) => { cliCalls.push(args); return { stdout: "", stderr: "" }; },
      close: async () => {},
    },
  };
}

function parseJson(r: { content: Array<{ type: string; text?: string }> }): any {
  const txt = r.content.find((c) => c.type === "text")?.text ?? "";
  return JSON.parse(txt);
}

const normPath = (p: string) => p.replace(/\\/g, "/");

describe("create_sprite overwrite guard", () => {
  it("refuses to overwrite an existing file unless overwrite=true", async () => {
    const dir = mkdtempSync(join(tmpdir(), "create-overwrite-"));
    const file = join(dir, "art.aseprite");
    writeFileSync(file, "existing");
    try {
      const { bodies, backend } = stubBackend();
      const blocked = await createSprite.handler({ file, width: 8, height: 8 }, { backend });
      expect(blocked.isError).toBe(true);
      expect(bodies).toHaveLength(0);
      expect(blocked.content.map((c) => ("text" in c ? c.text : "")).join("\n")).toContain("already exists");
      expect(existsSync(file)).toBe(true);

      const allowed = await createSprite.handler({ file, width: 8, height: 8, overwrite: true }, { backend });
      expect(allowed.isError).toBeFalsy();
      expect(bodies).toHaveLength(1);
      expect(bodies[0]).toContain("local spr = Sprite(");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("pixel_map jsonFile rowsFile support and strict payload fields", () => {
  it("accepts rowsFile relative to the JSON file directory", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pixelmap-json-"));
    try {
      writeFileSync(join(dir, "rows.txt"), "kk\r\n.k\r\n", "utf8");
      writeFileSync(join(dir, "map.json"), JSON.stringify({ palette: { k: "#112233" }, rowsFile: "rows.txt" }), "utf8");
      const { bodies, backend } = stubBackend();
      const r = await pixelMap.handler({ file: join(dir, "a.aseprite"), jsonFile: join(dir, "map.json") }, { backend });
      expect(r.isError, JSON.stringify(r)).toBeFalsy();
      expect(bodies).toHaveLength(1);
      expect(bodies[0]).toContain("matrixRows = 2");
      expect(bodies[0]).toContain("matrixCols = 2");
      expect((bodies[0].match(/\{\d+,\d+,1\}/g) ?? []).length).toBe(3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects unknown fields (e.g. colors) and rows+rowsFile conflicts before exec", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pixelmap-json-bad-"));
    try {
      writeFileSync(join(dir, "rows.txt"), "k\n", "utf8");
      const { bodies, backend } = stubBackend();
      const cases: Array<[string, Record<string, unknown>]> = [
        ["unknown", { palette: { k: "#112233" }, rows: ["k"], colors: 5 }],
        ["both", { palette: { k: "#112233" }, rows: ["k"], rowsFile: "rows.txt" }],
        ["frames-unknown", { frames: [{ frame: 1, rows: ["k"], colors: 3 }] }],
      ];
      for (const [name, payload] of cases) {
        const f = join(dir, `${name}.json`);
        writeFileSync(f, JSON.stringify(payload), "utf8");
        const r = await pixelMap.handler({ file: join(dir, "a.aseprite"), jsonFile: f }, { backend });
        expect(r.isError, name).toBe(true);
        const msg = r.content.map((c) => ("text" in c ? c.text : "")).join("\n");
        expect(msg).toMatch(/unknown field|rows cannot be combined/);
      }
      expect(bodies).toHaveLength(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("accepts per-frame rowsFile inside jsonFile.frames", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pixelmap-json-frames-"));
    try {
      writeFileSync(join(dir, "f1.txt"), "zz\n", "utf8");
      writeFileSync(join(dir, "map.json"), JSON.stringify({ palette: { z: "#ff00ff" }, frames: [{ frame: 1, rowsFile: "f1.txt" }] }), "utf8");
      const { bodies, backend } = stubBackend();
      const r = await pixelMap.handler({ file: join(dir, "a.aseprite"), jsonFile: join(dir, "map.json") }, { backend });
      expect(r.isError, JSON.stringify(r)).toBeFalsy();
      expect(bodies).toHaveLength(1);
      expect(bodies[0]).toContain("{0,0,1},{1,0,1}");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("pixel_map safety and accuracy options", () => {
  it("strictColors emits a pre-transaction error; save=false guards process mode and skips save", async () => {
    const { bodies, backend } = stubBackend();
    const strict = await pixelMap.handler({
      file: "C:/tmp/a.aseprite", palette: { x: "#123456" }, rows: ["x"], strictColors: true, save: false,
    }, { backend });
    expect(strict.isError).toBeFalsy();
    expect(bodies).toHaveLength(1);
    const body = bodies[0];
    expect(body).toContain("pixel_map strictColors:");
    expect(body.indexOf("pixel_map strictColors:")).toBeLessThan(body.indexOf("app.transaction(function()"));
    expect(body).toContain("local __do_save = false");
    expect(body).toContain("if __do_save then save(spr) end");
    expect(body).toContain("rawget(_G, \"__mcp_worker\")");
    expect(body).toContain("outOfBounds = clipped");
    expect(body).toContain("saved = __do_save");
  });
});

describe("read_pixels deterministic keys and wider key pool", () => {
  it("assigns identical keys to the same color set regardless of frequency or layout", () => {
    const a = gridToPixelMap([["000001ff", "000002ff"], ["000002ff", "000002ff"]]);
    const b = gridToPixelMap([["000002ff", "000001ff"], ["000001ff", "000001ff"]]);
    expect(a.palette).toEqual(b.palette);
    expect(a.rows).not.toEqual(b.rows);
    expect(a.palette[PALETTE_KEYS[0]]).toBe("#000001ff");
    expect(a.palette[PALETTE_KEYS[1]]).toBe("#000002ff");
  });

  it("keeps up to PALETTE_KEYS.length opaque colors lossless", () => {
    expect(PALETTE_KEYS.length).toBeGreaterThanOrEqual(88);
    const colors = Array.from({ length: PALETTE_KEYS.length }, (_, i) => `#${(0x100000 + i).toString(16)}ff`);
    const pm = gridToPixelMap([colors]);
    expect(pm.omittedColors).toBe(0);
    expect(Object.keys(pm.palette)).toHaveLength(PALETTE_KEYS.length);
    expect(pm.rows[0]).not.toContain(".");
  });
});

describe("export_spritesheet live-memory parity with export_image", () => {
  it("snapshots an open live sprite via saveCopyAs, runs CLI on the snapshot, and cleans it up", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sheet-live-"));
    const file = join(dir, "a.aseprite");
    const out = join(dir, "sheet.png");
    try {
      const bodies: string[] = [];
      const cliArgs: string[][] = [];
      let snapshotPath = "";
      const backend = {
        kind: "live" as const,
        capabilities: new Set<string>(),
        exec: async (body: string) => {
          bodies.push(body);
          const m = /saveCopyAs\("([^"]+)"\)/.exec(body);
          if (m) {
            snapshotPath = m[1];
            writeFileSync(snapshotPath, "snapshot");
          }
          return { ok: true, data: { snapshot: true } };
        },
        cli: async (args: string[]) => {
          cliArgs.push(args);
          expect(existsSync(args[1])).toBe(true);
          writeFileSync(out, "png");
          return { stdout: "", stderr: "" };
        },
        close: async () => {},
      };
      const r = await exportSpritesheet.handler({ file, output: out, type: "horizontal", scale: 1 }, { backend });
      expect(r.isError, JSON.stringify(r)).toBeFalsy();
      expect(bodies).toHaveLength(1);
      expect(bodies[0]).toContain("saveCopyAs");
      expect(bodies[0]).toContain("app.fs.isFile");
      expect(cliArgs).toHaveLength(1);
      expect(normPath(cliArgs[0][1])).toBe(normPath(snapshotPath));
      expect(normPath(snapshotPath)).not.toBe(normPath(file));
      expect(parseJson(r).source).toBe("live");
      expect(existsSync(snapshotPath)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("falls back to the on-disk file when no live sprite is open, and from_disk skips exec", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sheet-disk-"));
    const file = join(dir, "a.aseprite");
    const out = join(dir, "sheet.png");
    try {
      const bodies: string[] = [];
      const cliArgs: string[][] = [];
      const backend = {
        kind: "live" as const,
        capabilities: new Set<string>(),
        exec: async (body: string) => { bodies.push(body); return { ok: true, data: { fallback: true } }; },
        cli: async (args: string[]) => { cliArgs.push(args); writeFileSync(out, "png"); return { stdout: "", stderr: "" }; },
        close: async () => {},
      };
      const r1 = await exportSpritesheet.handler({ file, output: out, type: "horizontal", scale: 1 }, { backend });
      expect(r1.isError).toBeFalsy();
      expect(normPath(cliArgs[0][1])).toBe(normPath(file));
      expect(parseJson(r1).source).toBe("disk");

      const r2 = await exportSpritesheet.handler({ file, output: out, type: "horizontal", scale: 1, from_disk: true }, { backend });
      expect(r2.isError).toBeFalsy();
      expect(bodies).toHaveLength(1); // from_disk did not call exec
      expect(parseJson(r2).source).toBe("disk");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("export_image disk branch reports source=disk", async () => {
    const dir = mkdtempSync(join(tmpdir(), "img-disk-"));
    const out = join(dir, "out.png");
    try {
      const { backend } = stubBackend("batch");
      backend.cli = async () => { writeFileSync(out, "png"); return { stdout: "", stderr: "" }; };
      const r = await exportImage.handler({ file: join(dir, "a.aseprite"), output: out, scale: 1 }, { backend });
      expect(r.isError, JSON.stringify(r)).toBeFalsy();
      expect(parseJson(r).source).toBe("disk");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
