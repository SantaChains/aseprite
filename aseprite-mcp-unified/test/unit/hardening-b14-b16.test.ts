import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { canvasTools } from "../../src/tools/canvas.js";
import { drawingTools } from "../../src/tools/drawing.js";
import { exportTools } from "../../src/tools/export.js";
import { BackendRouter } from "../../src/backend/router.js";

const createSprite = canvasTools.find((t) => t.name === "create_sprite")!;
const exportSpritesheet = exportTools.find((t) => t.name === "export_spritesheet")!;
const exportTag = exportTools.find((t) => t.name === "export_tag")!;

describe("U10 pixel_map rejects missing rows/place instead of silent {drawn:0}", () => {
  it("returns isError when neither rows nor place is given", async () => {
    const t = drawingTools.find((x) => x.name === "pixel_map")!;
    let execCalled = false;
    const ctx = { backend: { kind: "batch", exec: async () => { execCalled = true; return { ok: true, data: {} }; } } };
    const r = await t.handler({ file: join(tmpdir(), "x.aseprite"), palette: { k: "#ff0000" } }, ctx as never);
    expect(r.isError).toBe(true);
    expect(execCalled).toBe(false);
  });
});

describe("B14 create_sprite duplicate open tab cleanup + path normalization", () => {
  it("closes stale open tabs for the same filename before creating Sprite()", async () => {
    let captured = "";
    const ctx = {
      backend: {
        kind: "live",
        exec: async (body: string) => { captured = body; return { ok: true, data: { ok: true } }; },
      },
    };
    const r = await createSprite.handler({ file: join(tmpdir(), "dup.aseprite"), width: 8, height: 8, colorMode: "rgb" }, ctx as never);
    expect((r as any).isError).toBeFalsy();
    expect(captured).toContain("s:close()");
    expect(captured.indexOf("s:close()")).toBeLessThan(captured.indexOf("local spr = Sprite("));
    if (process.platform === "win32") {
      expect(captured).toContain("):lower() == (");
    }
  });
});

describe("B15 router refuses silent batch fallback for mutating ops on LIVE_NOT_CONNECTED", () => {
  function makeRouter(liveConnected: boolean) {
    const calls: string[] = [];
    const live = {
      isConnected: liveConnected,
      exec: async () => ({ ok: false, error: "LIVE_NOT_CONNECTED: no Aseprite editor is connected" }),
      close: async () => {},
    };
    const batch = {
      exec: async (body: string) => { calls.push(body); return { ok: true, data: { ranOn: "batch" } }; },
      close: async () => {},
    };
    return { router: new BackendRouter(live as never, batch as never), calls };
  }

  it("does NOT write disk via batch when mutating live op loses connection", async () => {
    const { router, calls } = makeRouter(true);
    const r = await router.exec("img:putPixel(0,0,1)", { mutating: true });
    expect(r.ok).toBe(false);
    expect(r.error).toContain("Refusing to silently run a mutating script");
    expect(calls.length).toBe(0);
  });

  it("still falls back to batch for read-only ops", async () => {
    const { router, calls } = makeRouter(true);
    const r = await router.exec("ok_result(1)", { mutating: false });
    expect(r.ok).toBe(true);
    expect(calls.length).toBe(1);
  });
});

describe("B16 spritesheet/tag export verify artifact existence (U4 completion)", () => {
  it("export_spritesheet fails when CLI writes nothing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exp-sheet-miss-"));
    try {
      const ctx = { backend: { kind: "batch", cli: async () => ({ stdout: "", stderr: "" }) } };
      const r = await exportSpritesheet.handler({ file: join(dir, "a.aseprite"), output: join(dir, "sheet.png"), type: "horizontal", scale: 1 }, ctx as never);
      expect((r as any).isError).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("export_tag fails when CLI writes no frame file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exp-tag-miss-"));
    try {
      const ctx = {
        backend: {
          kind: "batch",
          exec: async () => ({ ok: true, data: { from: 1, to: 3 } }),
          cli: async () => ({ stdout: "", stderr: "" }),
        },
      };
      const r = await exportTag.handler({ file: join(dir, "a.aseprite"), tag: "idle", output: join(dir, "f.png"), mode: "frames", scale: 1 }, ctx as never);
      expect((r as any).isError).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
