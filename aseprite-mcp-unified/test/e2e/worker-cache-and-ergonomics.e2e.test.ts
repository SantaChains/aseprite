import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { BatchBackend } from "../../src/backend/batch.js";
import { buildServer, allTools } from "../../src/server.js";
import type { ToolDef, ToolResult } from "../../src/tools/registry.js";
import { REPO_CLI, REPO_GUI, findAseprite } from "../helpers/aseprite-paths.js";

const ASEPRITE = findAseprite(process.env.ASEPRITE_PATH, REPO_CLI, REPO_GUI);
const maybe = ASEPRITE ? describe : describe.skip;
const tools = new Map<string, ToolDef>(allTools().map((t) => [t.name, t]));

type LooseContent = { content?: Array<{ type: string; text?: string; data?: string }> };
function textOf(r: unknown): string {
  return ((r as LooseContent | undefined)?.content ?? []).map((c) => c.text ?? "").join("\n");
}
function dataOf(r: unknown): any {
  const t = textOf(r);
  try { return JSON.parse(t); } catch { return { text: t }; }
}

maybe("B56/B57/B58 + U21-U24 regression on real Aseprite", () => {
  let dir: string;
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "mcp-cache-diag-e2e-")); });
  afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

  async function call(backend: any, name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const tool = tools.get(name)!;
    expect(tool, `tool ${name} exists`).toBeTruthy();
    return tool.handler(args, { backend });
  }

  async function readHex(backend: any, file: string, x: number, y: number, w: number, h: number, frame = 1) {
    const d = dataOf(await call(backend, "read_pixels", { file, x, y, width: w, height: h, frame }));
    expect(d.rows, JSON.stringify(d)).toBeTruthy();
    return (d.rows as string[]).map((row) => [...row].map((ch) => ch === "." ? "." : d.palette[ch]));
  }

  it("B56: worker never reads stale cached sprite or clobbers external writes from another worker/process", async () => {
    const file = join(dir, "b56-shared.aseprite");
    const a = new BatchBackend(ASEPRITE!, { worker: true, timeoutMs: 30_000 });
    const b = new BatchBackend(ASEPRITE!, { worker: true, timeoutMs: 30_000 });
    const p = new BatchBackend(ASEPRITE!, { worker: false, timeoutMs: 30_000 });
    try {
      expect((await call(a, "create_sprite", { file, width: 8, height: 8 })).isError).toBeFalsy();
      await call(a, "pixel_map", { file, palette: { r: "#ff0000" }, rows: ["r"] });
      // Warm A's cache: second call reuses in-memory spr without reopening from disk.
      await call(a, "pixel_map", { file, palette: { r: "#ff0000" }, rows: ["r"], x: 1 });

      // External writer B (separate worker process) overwrites pixel and appends frames.
      await call(b, "pixel_map", { file, palette: { b: "#0000ff" }, rows: ["b"], x: 0, y: 0 });
      const added = await call(b, "add_frames", { file, count: 2, durationMs: 83 });
      expect(added.isError).toBeFalsy();

      // A must immediately see blue at (0,0), not its stale red.
      expect(await readHex(a, file, 0, 0, 1, 1)).toEqual([["#0000ffff"]]);
      // A writes on frame 3 — must NOT clobber B's newly appended frames 2/3.
      await call(a, "pixel_map", { file, palette: { g: "#00ff00" }, rows: ["g"], x: 2, y: 2, frame: 3 });
      const info = dataOf(await call(a, "get_sprite_info", { file }));
      expect(info.frames).toHaveLength(3);
      expect(info.frames[1].durationMs).toBe(83);
      expect(await readHex(a, file, 0, 0, 1, 1)).toEqual([["#0000ffff"]]);

      // Cross-mode: per-process writer P also invalidates worker A's cache.
      await call(p, "pixel_map", { file, palette: { y: "#ffff00" }, rows: ["y"], x: 3, y: 3 });
      expect(await readHex(a, file, 3, 3, 1, 1)).toEqual([["#ffff00ff"]]);
    } finally {
      await a.close();
      await b.close();
      await p.close();
    }
  }, 90_000);

  it("B57: worker and process modes map errors to body line + source excerpt; DUMP_LUA writes script", async () => {
    for (const worker of [true, false]) {
      const b = new BatchBackend(ASEPRITE!, { worker, timeoutMs: 30_000 });
      try {
        const r1 = await b.exec("local a = 1\nlocal b = 2\nerror('boom_body_line3')");
        expect(r1.ok).toBe(false);
        expect(r1.error).toContain("body line 3");
        expect(r1.error).toContain("boom_body_line3");
        expect(r1.error).toContain("> error('boom_body_line3')");

        // Failure inside PRELUDE helper (target_cel) -> innermost body call line from traceback.
        const file = join(dir, `b57-helper-${worker}.aseprite`);
        await call(b, "create_sprite", { file, width: 8, height: 8 });
        const body = `do local __p = "${file.replace(/\\/g, "/")}"\nfor _, s in ipairs(app.sprites) do if (s.filename or "") == __p then end end\nend\nlocal spr = assert(app.open("${file.replace(/\\/g, "/")}"))\nlocal dummy = 1\ntarget_cel(spr, nil, 99, true)`;
        const r2 = await b.exec(body);
        expect(r2.ok).toBe(false);
        expect(r2.error).toContain("body line 6");
        expect(r2.error).toContain("Frame out of range: 99");
        expect(r2.error).toContain("> target_cel(spr, nil, 99, true)");

        process.env.ASEPRITE_MCP_DUMP_LUA = "1";
        try {
          const r3 = await b.exec("error('dump_me')");
          const m = /script dump: ([^\n]+)\.lua/.exec(r3.error ?? "");
          expect(m, r3.error).toBeTruthy();
          const dumpPath = m![1] + ".lua";
          expect(existsSync(dumpPath)).toBe(true);
          expect(readFileSync(dumpPath, "utf8")).toContain("dump_me");
          rmSync(dumpPath, { force: true });
        } finally {
          delete process.env.ASEPRITE_MCP_DUMP_LUA;
        }
      } finally {
        await b.close();
      }
    }
  }, 90_000);

  it("B58: export_image overwrites pre-existing file with ancient mtime and rejects overwriting source", async () => {
    const b = new BatchBackend(ASEPRITE!, { worker: true, timeoutMs: 30_000 });
    const file = join(dir, "b58-src.aseprite");
    const out = join(dir, "b58-out.png");
    try {
      await call(b, "create_sprite", { file, width: 16, height: 16, background: "#ff0000" });
      await call(b, "export_image", { file, output: out, scale: 1 });
      const firstBytes = readFileSync(out);
      expect(firstBytes.readUInt32BE(16)).toBe(16);

      // Simulate coarse/frozen mtime where CLI writes in the same tick (or mtime preserved).
      writeFileSync(out, "STALE_GARBAGE_BYTES");
      const ancient = new Date(1_000_000_000);
      utimesSync(out, ancient, ancient);

      await call(b, "pixel_map", { file, palette: { c: "#00ff00" }, rows: ["cccc", "cccc"], x: 0, y: 0 });
      const r = await call(b, "export_image", { file, output: out, scale: 2 });
      expect(r.isError, textOf(r)).toBeFalsy();
      const after = readFileSync(out);
      expect(after.subarray(0, 8).equals(firstBytes.subarray(0, 8))).toBe(true);
      expect(after.readUInt32BE(16)).toBe(32);
      expect(after.equals(Buffer.from("STALE_GARBAGE_BYTES"))).toBe(false);

      const selfOut = await call(b, "export_image", { file, output: file });
      expect(selfOut.isError).toBe(true);
    } finally {
      await b.close();
    }
  }, 60_000);

  it("U21-U24: multi-frame pixel_map, rowsFile/jsonFile, durations, enum names, palette warnings, critique width", async () => {
    const b = new BatchBackend(ASEPRITE!, { worker: true, timeoutMs: 30_000 });
    const server = buildServer(b);
    const client = new Client({ name: "ergonomics-e2e", version: "1" });
    try {
      const [c, s] = InMemoryTransport.createLinkedPair();
      await server.connect(s);
      await client.connect(c);

      // MCP tools/list surfaces annotations and includes add_frames in core.
      const listed = await client.listTools();
      const names = listed.tools.map((t) => t.name);
      expect(names).toContain("add_frames");
      const getInfoMeta = listed.tools.find((t) => t.name === "get_sprite_info");
      expect(getInfoMeta?.annotations?.readOnlyHint).toBe(true);
      const byName = (n: string) => listed.tools.find((t) => t.name === n)!;

      const rgbFile = join(dir, "u-rgb.aseprite");
      expect((await client.callTool({ name: "create_sprite", arguments: { file: rgbFile, width: 16, height: 16 } })).isError).toBeFalsy();

      // U21: durations in ms
      const af = await client.callTool({ name: "add_frame", arguments: { file: rgbFile, durationMs: 83 } });
      expect(dataOf(af as ToolResult)).toMatchObject({ frames: 2, durationMs: 83 });
      const both = await client.callTool({ name: "add_frame", arguments: { file: rgbFile, duration: 0.05, durationMs: 50 } });
      expect(both.isError).toBe(true);
      const m = await client.callTool({ name: "add_frames", arguments: { file: rgbFile, count: 7, empty: true, durationMs: 83 } });
      expect(dataOf(m as ToolResult)).toMatchObject({ added: 7, frames: 9, durationMs: 83 });

      // U22: multi-frame frames[] with createFrames, single call.
      const pm = await client.callTool({
        name: "pixel_map",
        arguments: {
          file: rgbFile,
          palette: { k: "#123456", e: "#00000000" },
          frames: [
            { frame: 1, rows: ["kk", "k."] },
            { frame: 12, rows: ["ee", ".k"] },
          ],
          createFrames: true,
        },
      });
      expect(pm.isError, textOf(pm as ToolResult)).toBeFalsy();
      const pmData = dataOf(pm as ToolResult);
      expect(pmData).toMatchObject({ drawn: 6, erased: 2, spriteFrames: 12, writtenFrames: [1, 12] });
      expect(pmData.perFrame).toBe(2);
      // Frame 12 was created empty, so erased cells write transparent (alpha=0) -> read as ".".
      const f12 = dataOf(await client.callTool({ name: "read_pixels", arguments: { file: rgbFile, x: 0, y: 0, width: 2, height: 2, frame: 12 } }));
      expect(f12.rows[0]).toBe("..");
      expect(f12.palette[f12.rows[1][1]]).toBe("#123456ff");

      // Out-of-range frame without createFrames fails cleanly without partial frames added.
      const over = await client.callTool({
        name: "pixel_map",
        arguments: { file: rgbFile, palette: { k: "#123456" }, frames: [{ frame: 99, rows: ["k"] }] },
      });
      expect(over.isError).toBe(true);
      const infoAfterOver = dataOf(await client.callTool({ name: "get_sprite_info", arguments: { file: rgbFile } }));
      expect(infoAfterOver.frames).toHaveLength(12);

      // rowsFile (CRLF) and jsonFile paths.
      const rowsPath = join(dir, "u-rows.txt");
      writeFileSync(rowsPath, "kk\r\n.k\r\n", "utf8");
      const rfRes = await client.callTool({ name: "pixel_map", arguments: { file: rgbFile, rowsFile: rowsPath, palette: { k: "#abcdef" }, x: 4, y: 4 } });
      expect(rfRes.isError, textOf(rfRes as ToolResult)).toBeFalsy();
      expect(dataOf(rfRes as ToolResult)).toMatchObject({ drawn: 3, matrixRows: 2, matrixCols: 2, spriteHeight: 16, spriteWidth: 16 });

      const jsonPath = join(dir, "u-map.json");
      writeFileSync(jsonPath, JSON.stringify({ palette: { z: "#ff00ff" }, frames: [{ frame: 3, rows: ["zz"] }] }), "utf8");
      const jfRes = await client.callTool({ name: "pixel_map", arguments: { file: rgbFile, jsonFile: jsonPath } });
      expect(jfRes.isError, textOf(jfRes as ToolResult)).toBeFalsy();

      // read_pixels keyNote and get_sprite_info readable enums + durationMs.
      const rp = dataOf(await client.callTool({ name: "read_pixels", arguments: { file: rgbFile, x: 4, y: 4, width: 2, height: 2 } }));
      expect(typeof rp.keyNote).toBe("string");
      const info = dataOf(await client.callTool({ name: "get_sprite_info", arguments: { file: rgbFile } }));
      expect(info.colorMode).toBe("rgb");
      expect(info.layers[0].blendMode).toBe("normal");
      expect(info.frames[2].durationMs).toBeGreaterThan(0);
      // U55: RGB/灰度默认不再带 256 条默认黑色调色板；需要时 includePalette 显式取回。
      expect(info.palette).toBeUndefined();
      const infoWithPal = dataOf(await client.callTool({ name: "get_sprite_info", arguments: { file: rgbFile, includePalette: true } }));
      expect(Array.isArray(infoWithPal.palette)).toBe(true);
      expect(infoWithPal.palette.length).toBeGreaterThan(0);

      // U23 critique sheet on small sprite is compact (~1064px wide, not 1512px).
      const tinyFile = join(dir, "tiny16.aseprite");
      await call(b, "create_sprite", { file: tinyFile, width: 16, height: 16 });
      const crit = await client.callTool({ name: "view_sprite", arguments: { file: tinyFile, critique: true } });
      const img = ((crit as LooseContent).content ?? []).find((x) => x.type === "image") as { data?: string } | undefined;
      expect(img, textOf(crit as ToolResult)).toBeTruthy();
      const png = Buffer.from(img!.data!, "base64");
      const w = png.readUInt32BE(16);
      expect(w).toBeLessThan(1200);
      expect(w).toBeGreaterThan(500);

      // U24: INDEXED palette transparent slot warning + snappedColors + readable enums.
      const idxFile = join(dir, "u-idx.aseprite");
      await client.callTool({ name: "create_sprite", arguments: { file: idxFile, width: 8, height: 8, colorMode: "indexed" } });
      const warnRes = await client.callTool({ name: "set_palette", arguments: { file: idxFile, colors: ["#000000", "#ff0000"] } });
      const warnData = dataOf(warnRes as ToolResult);
      expect(warnData.warning).toBeTruthy();
      expect(warnData.transparentColor).toBe(0);

      const cleanPal = await client.callTool({ name: "set_palette", arguments: { file: idxFile, colors: ["#00000000", "#ff0000"], transparentIndex: 0 } });
      const cleanData = dataOf(cleanPal as ToolResult);
      expect(cleanData.warning).toBeUndefined();
      expect(cleanData.transparentColor).toBe(0);

      const gp = dataOf(await client.callTool({ name: "get_palette", arguments: { file: idxFile } }));
      expect(gp.colorMode).toBe("indexed");
      expect(gp.transparentColor).toBe(0);

      const snap = await client.callTool({ name: "pixel_map", arguments: { file: idxFile, palette: { x: "#123456" }, rows: ["x"] } });
      expect(snap.isError).toBeFalsy();
      const snapData = dataOf(snap as ToolResult);
      expect(Array.isArray(snapData.snappedColors)).toBe(true);
      expect(snapData.paletteWarning).toBeTruthy();

      const exact = await client.callTool({ name: "pixel_map", arguments: { file: idxFile, palette: { x: "#ff0000" }, rows: ["x"], x: 2 } });
      expect(exact.isError).toBeFalsy();
      expect(dataOf(exact as ToolResult).snappedColors).toBeUndefined();

      const idxInfo = dataOf(await client.callTool({ name: "get_sprite_info", arguments: { file: idxFile } }));
      expect(idxInfo.colorMode).toBe("indexed");
      expect(idxInfo.transparentColor).toBe(0);
      expect(Array.isArray(idxInfo.palette)).toBe(true);
      const layers = dataOf(await client.callTool({ name: "list_layers", arguments: { file: idxFile } }));
      expect(layers.layers[0].blendMode).toBe("normal");
      void byName;
    } finally {
      await client.close().catch(() => {});
      await server.close().catch(() => {});
      await b.close();
    }
  }, 120_000);
});
