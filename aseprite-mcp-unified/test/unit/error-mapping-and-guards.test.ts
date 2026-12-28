import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mapLuaError } from "../../src/core/result.js";
import { innerScript, wrapScript, INNER_BODY_START_LINE, PROCESS_BODY_START_LINE } from "../../src/lua/snippets.js";
import { allTools } from "../../src/server.js";
import type { ToolDef } from "../../src/tools/registry.js";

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

describe("B57 Lua error line mapping (pure + generated layout)", () => {
  it("INNER_BODY_START_LINE and PROCESS_BODY_START_LINE point at exact first body line", () => {
    const body = "local __p = 1\nerror('x')";
    expect(innerScript(body).split("\n")[INNER_BODY_START_LINE - 1]).toBe("local __p = 1");
    expect(wrapScript(body).split("\n")[PROCESS_BODY_START_LINE - 1]).toBe("local __p = 1");
  });

  it("maps an error raised on body line N in worker/process chunks with source excerpt", () => {
    const body = "local a = 1\nlocal b = 2\nerror('boom_line3')";
    const chunkLine = INNER_BODY_START_LINE + 2;
    const raw = `op:${chunkLine}: boom_line3\nstack traceback:\n\t[C]: in function 'error'\n\top:${chunkLine}: in main chunk`;
    const out = mapLuaError(raw, body, INNER_BODY_START_LINE);
    expect(out).toContain(`body line 3 (chunk line ${chunkLine}): boom_line3`);
    expect(out).toContain("> error('boom_line3')");
  });

  it("maps a PRELUDE helper failure back to the innermost body caller line via traceback", () => {
    const body = "local a = 1\nlocal b = 2\ntarget_cel(spr, nil, 99, true)";
    const callLine = INNER_BODY_START_LINE + 2;
    // Lua error() inside target_cel reports PRELUDE line ~148 on line 1; caller line is in traceback.
    const raw = `op:148: Frame out of range: 99\nstack traceback:\n\t[C]: in function 'error'\n\top:148: in function 'target_cel'\n\top:${callLine}: in main chunk\n\t[C]: in function 'xpcall'`;
    const out = mapLuaError(raw, body, INNER_BODY_START_LINE);
    expect(out).toContain(`body line 3 (chunk line ${callLine}): Frame out of range: 99`);
    expect(out).toContain("> target_cel(spr, nil, 99, true)");
  });

  it("understands live bridge pre-mapped errors and leaves non-Lua errors untouched", () => {
    const body = "local a = 1\nlocal b = 2\nfoo()";
    const live = mapLuaError("mcp body line 3: attempt to call a nil value (global 'foo')\nstack traceback:\n\t...", body, INNER_BODY_START_LINE);
    expect(live).toContain("body line 3: attempt to call a nil value (global 'foo')");
    expect(live).toContain("> foo()");
    expect(mapLuaError("LIVE_NOT_CONNECTED", body, INNER_BODY_START_LINE)).toBe("LIVE_NOT_CONNECTED");
  });
});

describe("B58 / U21 / U22 / U23 / U24 handler guards (unit, no Aseprite needed)", () => {
  it("U21 add_frame rejects passing duration and durationMs together without touching backend", async () => {
    const { bodies, backend } = stubBackend();
    const r = await tools.get("add_frame")!.handler({ file: "C:/tmp/x.aseprite", duration: 0.083, durationMs: 83 }, { backend });
    expect(r.isError).toBe(true);
    expect(bodies).toHaveLength(0);
  });

  it("U21 add_frames emits a single transaction, single save, and millisecond duration", async () => {
    const { bodies, backend } = stubBackend();
    const r = await tools.get("add_frames")!.handler({ file: "C:/tmp/x.aseprite", count: 7, durationMs: 83, empty: true }, { backend });
    expect(r.isError).toBeFalsy();
    expect(bodies).toHaveLength(1);
    const b = bodies[0];
    expect((b.match(/app\.transaction/g) ?? []).length).toBe(1);
    expect((b.match(/save\(spr\)/g) ?? []).length).toBe(1);
    expect(b).toContain("for i = 1, 7 do");
    expect(b).toContain("f.duration = 0.083");
  });

  it("U22 pixel_map rejects mutually exclusive inputs and duplicate frame targets before exec", async () => {
    const { bodies, backend } = stubBackend();
    const t = tools.get("pixel_map")!;
    const file = join(tmpdir(), "rows-guard-test.txt");
    writeFileSync(file, "k\n", "utf8");
    const cases = [
      { file: "C:/tmp/x.aseprite", rowsFile: file, palette: { k: "#ff0000" }, rows: ["k"] },
      { file: "C:/tmp/x.aseprite", rowsFile: file, frames: [{ frame: 1, rows: ["k"] }], palette: { k: "#ff0000" } },
      { file: "C:/tmp/x.aseprite", palette: { k: "#ff0000" }, rows: ["k"], frames: [{ frame: 1, rows: ["k"] }] },
      { file: "C:/tmp/x.aseprite", palette: { k: "#ff0000" }, frame: 1, frames: [{ frame: 1, rows: ["k"] }] },
      { file: "C:/tmp/x.aseprite", palette: { k: "#ff0000" }, frames: [{ frame: 2, rows: ["k"] }, { frame: 2, rows: ["."] }] },
    ];
    for (const args of cases) {
      const r = await t.handler(args, { backend });
      expect(r.isError, JSON.stringify(args)).toBe(true);
    }
    expect(bodies).toHaveLength(0);
    rmSync(file, { force: true });
  });

  it("U22 pixel_map rowsFile handles BOM/CRLF and emits compact color-indexed groups", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rowsfile-unit-"));
    try {
      const rf = join(dir, "m.txt");
      writeFileSync(rf, "\uFEFFkk.\r\n.kk\r\n", "utf8");
      const { bodies, backend } = stubBackend();
      const r = await tools.get("pixel_map")!.handler({ file: "C:/tmp/x.aseprite", rowsFile: rf, palette: { k: "#112233" } }, { backend });
      expect(r.isError).toBeFalsy();
      expect(bodies[0]).toContain("local cols = {Color{ r=17, g=34, b=51, a=255 }}");
      expect(bodies[0]).toContain("matrixRows = 2");
      expect(bodies[0]).toContain("matrixCols = 3");
      // 3 unique positions? rows "kk." and ".kk" -> 4 painted pixels (0,0)(1,0)(1,1)(2,1)
      expect((bodies[0].match(/\{\d+,\d+,1\}/g) ?? []).length).toBe(4);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("U24 set_palette validates transparentIndex range client-side", async () => {
    const { bodies, backend } = stubBackend();
    const r = await tools.get("set_palette")!.handler({ file: "C:/tmp/x.aseprite", colors: ["#00000000", "#ff0000"], transparentIndex: 2 }, { backend });
    expect(r.isError).toBe(true);
    expect(bodies).toHaveLength(0);
  });

  it("B58 export_image refuses output == source file", async () => {
    const { backend } = stubBackend();
    const f = "C:/tmp/same-export.aseprite";
    const r = await tools.get("export_image")!.handler({ file: f, output: f, scale: 1 }, { backend });
    expect(r.isError).toBe(true);
  });
});
