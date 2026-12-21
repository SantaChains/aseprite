import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LiveBackend } from "../../src/backend/live.js";
import { BackendRouter } from "../../src/backend/router.js";
import { CAP, type Backend, type ExecOpts } from "../../src/backend/types.js";
import type { ScriptResult } from "../../src/core/result.js";
import { liveTools } from "../../src/tools/live.js";
import { FakeExtension } from "../helpers/fake-extension.js";

// Unit coverage for the four live-only tools through their handler path:
// history/select run op bodies via exec; changes/backups delegate to the
// LiveOnly surface. A stub batch backend stands in for the headless fallback.

class StubBatch implements Backend {
  readonly kind = "batch" as const;
  readonly capabilities = new Set<string>([CAP.draw, CAP.export, CAP.inspect]);
  execBodies: string[] = [];
  async exec(body: string, _opts?: ExecOpts): Promise<ScriptResult> {
    this.execBodies.push(body);
    return { ok: true, data: { ok: true, via: "batch" } };
  }
  async cli(): Promise<{ stdout: string; stderr: string }> {
    return { stdout: "", stderr: "" };
  }
  async close(): Promise<void> {}
}

describe("live-only tools via handlers", () => {
  let dir: string;
  let live: LiveBackend;
  let ext: FakeExtension;
  const TOKEN = "unit-test-token-0123456789abcdef";

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "aseprite-mcp-live-tools-"));
    live = new LiveBackend({
      port: 0, token: TOKEN, asepritePath: "nonexistent-aseprite",
      autosaveDir: join(dir, "backups"), timeoutMs: 3000,
    });
    await live.ensureListening();
    ext = new FakeExtension(live.boundPort, TOKEN);
    await ext.connect();
  });

  afterEach(async () => {
    ext.close();
    await live.close();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  });

  function ctxWith(backend: Backend) {
    return { backend } as never;
  }

  it("history sends undo/redo bodies through the router to live", async () => {
    const router = new BackendRouter(live, new StubBatch());
    const history = liveTools.find((t) => t.name === "history")!;
    const r = await history.handler({ action: "undo" }, ctxWith(router)) as { content: { text: string }[] };
    const data = JSON.parse(r.content[0].text);
    expect(data.fake).toBe(true);
    expect(ext.evalCodes.at(-1)).toContain("app.undo()");
    await history.handler({ action: "redo" }, ctxWith(router));
    expect(ext.evalCodes.at(-1)).toContain("app.redo()");
    expect(ext.evalCodes.at(-1)).toContain("ok_result");
  });

  it("select builds the right selection op per mode", async () => {
    const router = new BackendRouter(live, new StubBatch());
    const select = liveTools.find((t) => t.name === "select")!;
    for (const [args, marker] of [
      [{ mode: "rect", x: 1, y: 2, w: 3, h: 4 }, "Selection(Rectangle(1, 2, 3, 4))"],
      [{ mode: "all" }, "Rectangle(0, 0, spr.width, spr.height)"],
      [{ mode: "none" }, "app.command.Deselect"],
      [{ mode: "get" }, "spr.selection.bounds"],
    ] as const) {
      await select.handler(args as never, ctxWith(router));
      expect(ext.evalCodes.at(-1)).toContain(marker as string);
    }
  });

  it("select mode=rect without coordinates fails before any exec", async () => {
    const batch = new StubBatch();
    const router = new BackendRouter(live, batch);
    const select = liveTools.find((t) => t.name === "select")!;
    const r = await select.handler({ mode: "rect", x: 1 }, ctxWith(router)) as { isError: boolean };
    expect(r.isError).toBe(true);
    expect(ext.evalCodes).toHaveLength(0);
    expect(batch.execBodies).toHaveLength(0);
  });

  it("changes passes frame/reset/peek through to the live backend", async () => {
    const router = new BackendRouter(live, new StubBatch());
    const changes = liveTools.find((t) => t.name === "changes")!;
    await changes.handler({ frame: 3, reset: true, peek: false }, ctxWith(router));
    expect(ext.lastChangesArgs).toEqual({ frame: 3, reset: true, peek: false });
    await changes.handler({}, ctxWith(router));
    expect(ext.lastChangesArgs).toEqual({});
  });

  it("backups slices the live backup list by limit", async () => {
    const router = new BackendRouter(live, new StubBatch());
    const list = [1, 2, 3, 4, 5].map((i) => ({ dir: "d", file: `b${i}.aseprite`, path: `d/b${i}`, mtime: "t" }));
    (router as unknown as { listBackups: () => Promise<typeof list> }).listBackups = async () => list;
    const backups = liveTools.find((t) => t.name === "backups")!;
    const r = await backups.handler({ limit: 2 }, ctxWith(router)) as { content: { text: string }[] };
    const data = JSON.parse(r.content[0].text) as { backups: unknown[]; total: number };
    expect(data.backups).toHaveLength(2);
    expect(data.total).toBe(5);
  });

  it("changes and backups fail with guidance on a batch-only backend", async () => {
    const batch = new StubBatch();
    const changes = liveTools.find((t) => t.name === "changes")!;
    const backups = liveTools.find((t) => t.name === "backups")!;
    const rc = await changes.handler({}, ctxWith(batch)) as { isError: boolean; content?: { text: string }[] };
    expect(rc.isError).toBe(true);
    expect(rc.content?.[0].text).toContain("changes requires the live backend");
    const rb = await backups.handler({}, ctxWith(batch)) as { isError: boolean };
    expect(rb.isError).toBe(true);
  });
});
