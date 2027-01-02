import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BatchBackend } from "../../src/backend/batch.js";
import { allTools } from "../../src/server.js";
import type { ToolDef, ToolResult } from "../../src/tools/registry.js";
import { REPO_CLI, SYSTEM_ASEPRITE, findAseprite } from "../helpers/aseprite-paths.js";

const ASEPRITE = findAseprite(process.env.ASEPRITE_PATH, REPO_CLI, SYSTEM_ASEPRITE);
const maybe = ASEPRITE ? describe : describe.skip;
const tools = new Map<string, ToolDef>(allTools().map((t) => [t.name, t]));

function parseText(r: ToolResult): any {
  const t = r.content.find((c) => c.type === "text");
  if (!t || t.type !== "text") return {};
  try { return JSON.parse(t.text); } catch { return { text: t.text }; }
}

maybe("pixel_map fixes e2e (real Aseprite)", () => {
  let dir: string;
  const backends: Record<string, BatchBackend> = {};

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "aseprite-mcp-pmfix-"));
    backends.worker = new BatchBackend(ASEPRITE!, { worker: true, timeoutMs: 30000 });
    backends.process = new BatchBackend(ASEPRITE!, { worker: false, timeoutMs: 30000 });
  });

  afterAll(async () => {
    await backends.worker?.close();
    await backends.process?.close();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  });

  async function call(mode: string, name: string, args: Record<string, unknown>): Promise<ToolResult> {
    return tools.get(name)!.handler(args, { backend: backends[mode] });
  }

  it("reports drawn/erased/outOfBounds from actually written in-bounds cells", async () => {
    const file = join(dir, "bounds.aseprite");
    expect((await call("worker", "create_sprite", { file, width: 4, height: 4 })).isError).toBeFalsy();
    const r = await call("worker", "pixel_map", {
      file, palette: { k: "#ff0000", t: "#00000000" }, rows: ["kkt", "tt"], x: 2, y: 2,
    });
    expect(r.isError, JSON.stringify(r)).toBeFalsy();
    const d = parseText(r);
    expect(d).toMatchObject({ drawn: 4, erased: 2, outOfBounds: 1, matrixRows: 2, matrixCols: 3 });
    const rd = parseText(await call("worker", "read_pixels", { file, x: 2, y: 2, width: 2, height: 2 }));
    expect(rd.palette[rd.rows[0][0]]).toBe("#ff0000ff");
    expect(rd.rows[0][1]).not.toBe(".");
    expect(rd.rows[1][0]).toBe(".");
    expect(rd.rows[1][1]).toBe(".");
  });

  it("strictColors fails before mutating an INDEXED sprite", async () => {
    const file = join(dir, "strict.aseprite");
    expect((await call("worker", "create_sprite", { file, width: 8, height: 8, colorMode: "indexed" })).isError).toBeFalsy();
    expect((await call("worker", "set_palette", { file, colors: ["#00000000", "#ff0000"], transparentIndex: 0 })).isError).toBeFalsy();
    const bad = await call("worker", "pixel_map", {
      file, palette: { x: "#123456" }, rows: ["xx", "xx"], strictColors: true,
    });
    expect(bad.isError).toBe(true);
    expect(parseText(bad).text ?? JSON.stringify(bad)).toContain("strictColors");
    const rd = parseText(await call("worker", "read_pixels", { file, x: 0, y: 0, width: 2, height: 2 }));
    expect(rd.rows).toEqual(["..", ".."]);

    const snap = await call("worker", "pixel_map", { file, palette: { x: "#123456" }, rows: ["x"] });
    expect(snap.isError).toBeFalsy();
    const sd = parseText(snap);
    expect(sd.paletteWarning).toBeTruthy();
    expect(Array.isArray(sd.snappedColors)).toBe(true);
  });

  it("save=false defers worker writes until a later save; process mode rejects save=false", async () => {
    const file = join(dir, "defer.aseprite");
    expect((await call("worker", "create_sprite", { file, width: 4, height: 4 })).isError).toBeFalsy();
    const r1 = await call("worker", "pixel_map", { file, palette: { r: "#ff0000" }, rows: ["r"], save: false });
    expect(r1.isError, JSON.stringify(r1)).toBeFalsy();
    expect(parseText(r1).saved).toBe(false);
    // Fresh process reads the on-disk file: the deferred pixel is not there yet.
    const before = parseText(await call("process", "read_pixels", { file, x: 0, y: 0, width: 1, height: 1 }));
    expect(before.rows[0]).toBe(".");
    // Flush with a default save call; both pixels reach disk.
    const r2 = await call("worker", "pixel_map", { file, palette: { g: "#00ff00" }, rows: ["g"], x: 1, save: true });
    expect(r2.isError, JSON.stringify(r2)).toBeFalsy();
    const after1 = parseText(await call("process", "read_pixels", { file, x: 0, y: 0, width: 2, height: 1 }));
    expect(after1.palette[after1.rows[0][0]]).toBe("#ff0000ff");
    expect(after1.palette[after1.rows[0][1]]).toBe("#00ff00ff");

    const p = await call("process", "pixel_map", { file, palette: { b: "#0000ff" }, rows: ["b"], x: 2, save: false });
    expect(p.isError).toBe(true);
    expect(JSON.stringify(p)).toContain("save=false");
    const after2 = parseText(await call("process", "read_pixels", { file, x: 2, y: 0, width: 1, height: 1 }));
    expect(after2.rows[0]).toBe(".");
  });

  it("read_pixels palette keys are deterministic (sorted hex) across repeated reads", async () => {
    const file = join(dir, "readkeys.aseprite");
    expect((await call("worker", "create_sprite", { file, width: 6, height: 2 })).isError).toBeFalsy();
    expect((await call("worker", "pixel_map", {
      file, palette: { a: "#ff0000", b: "#00ff00", c: "#0000ff" }, rows: ["aaabbb", "ccaaaa"],
    })).isError).toBeFalsy();
    const r1 = parseText(await call("worker", "read_pixels", { file }));
    const r2 = parseText(await call("worker", "read_pixels", { file }));
    expect(Object.keys(r1.palette)).toEqual(Object.keys(r2.palette));
    expect(r1.rows).toEqual(r2.rows);
    const hexValues = Object.values(r1.palette) as string[];
    expect(hexValues).toEqual([...hexValues].sort());
  });

  it("jsonFile can point rowsFile relative to the JSON directory", async () => {
    const { writeFileSync } = await import("node:fs");
    const file = join(dir, "jsonrows.aseprite");
    expect((await call("worker", "create_sprite", { file, width: 4, height: 4 })).isError).toBeFalsy();
    writeFileSync(join(dir, "rows.txt"), "kk\n.k\n", "utf8");
    writeFileSync(join(dir, "payload.json"), JSON.stringify({ palette: { k: "#abcdef" }, rowsFile: "rows.txt" }), "utf8");
    const r = await call("worker", "pixel_map", { file, jsonFile: join(dir, "payload.json") });
    expect(r.isError, JSON.stringify(r)).toBeFalsy();
    expect(parseText(r)).toMatchObject({ drawn: 3, matrixRows: 2, matrixCols: 2 });
  });
});
