import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LiveBackend, PROTOCOL, hmac, safeEqualHex } from "../../src/backend/live.js";
import { BackendRouter } from "../../src/backend/router.js";
import { BatchBackend } from "../../src/backend/batch.js";
import { CAP } from "../../src/backend/types.js";
import { FakeExtension } from "../helpers/fake-extension.js";

describe("live protocol", () => {
  let dir: string;
  let backend: LiveBackend;
  let ext: FakeExtension;
  const created: Array<LiveBackend | FakeExtension> = [];
  const TOKEN = "unit-test-token-0123456789abcdef";

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "aseprite-mcp-live-"));
    backend = new LiveBackend({
      port: 0, token: TOKEN, asepritePath: "nonexistent-aseprite",
      autosaveDir: join(dir, "backups"), timeoutMs: 3000,
    });
    await backend.ensureListening();
    ext = new FakeExtension(backend.boundPort, TOKEN);
    created.push(backend, ext);
  });

  afterEach(async () => {
    while (created.length) {
      const c = created.pop()!;
      await (c instanceof LiveBackend ? c.close() : Promise.resolve(c.close()));
    }
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  });

  it("computes HMACs the extension can verify (vector sanity)", () => {
    expect(hmac("key", "client|n1|n2")).toMatch(/^[0-9a-f]{64}$/);
    expect(hmac("key", "client|n1|n2")).toBe(hmac("key", "client|n1|n2"));
    expect(hmac("key2", "client|n1|n2")).not.toBe(hmac("key", "client|n1|n2"));
    expect(safeEqualHex(hmac("k", "m"), hmac("k", "m"))).toBe(true);
    expect(safeEqualHex(hmac("k", "m"), "deadbeef")).toBe(false);
    expect(PROTOCOL).toBe(2);
  });

  it("authenticates, adopts the active sprite and evaluates bodies", async () => {
    await ext.connect();
    const r = await backend.exec("ok_result({ width = 8 })");
    expect(r.ok).toBe(true);
    expect(r.data?.fake).toBe(true);
    const info = await ext.waitFor((m) => m.cmd === "_info");
    const evalMsg = await ext.waitFor((m) => m.cmd === "_eval");
    expect(evalMsg.args.expect).toBe(info.result.spriteId);
  });

  it("rejects connections with the wrong token", async () => {
    const bad = new FakeExtension(backend.boundPort, "wrong-token-wrong-token-wrong");
    await bad.connect();
    await bad.waitFor((m) => m.error === "denied");
    bad.close();
  });

  it("clears the target on ACTIVE_SPRITE_CHANGED and re-adopts", async () => {
    await ext.connect();
    await backend.exec("x"); // adopt s1
    ext.failEval("ACTIVE_SPRITE_CHANGED: The artist switched sprites (now s2 'other.png'). Nothing was changed.");
    const r = await backend.exec("x");
    expect(r.ok).toBe(false);
    expect(r.error).toContain("switched sprites");
    // next exec re-adopts via _info and succeeds again
    const r2 = await backend.exec("x");
    expect(r2.ok).toBe(true);
  });

  it("marks mutating ops and triggers autosave backups", async () => {
    await ext.connect();
    await backend.exec("x", { mutating: true });
    const backup = await ext.waitFor((m) => m.cmd === "_backup", 6000);
    expect(backup.args.path).toContain(join(dir, "backups"));
    expect(backup.args.path).toMatch(/\d{4}-\d{2}-\d{2}-\d{6}\.aseprite$/);
  });

  it("does not autosave for read-only ops", async () => {
    await ext.connect();
    await backend.exec("x");
// AUTOSAVE_DELAY_MS is 2000ms in live.ts: wait past the debounce to prove no backup fires.
await new Promise((r) => setTimeout(r, 2600));
    expect(ext.sent.find((m) => m.cmd === "_backup")).toBeUndefined();
  });

  it("exposes changes and listBackups for live-only tools", async () => {
    await ext.connect();
    const c = await backend.changes({ frame: 1 });
    expect(c.ok).toBe(true);
    const backups = await backend.listBackups();
    expect(Array.isArray(backups)).toBe(true);
  });

  it("reports LIVE_NOT_CONNECTED when no editor is attached", async () => {
    const r = await backend.exec("x");
    expect(r.ok).toBe(false);
    expect(r.error).toContain("LIVE_NOT_CONNECTED");
  });
});

describe("backend router (capability negotiation)", () => {
  let dir: string;
  let live: LiveBackend;
  let batch: BatchBackend;
  let router: BackendRouter;
  let ext: FakeExtension;
  const created: Array<LiveBackend | BatchBackend | FakeExtension> = [];
  const TOKEN = "router-test-token-0123456789";

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "aseprite-mcp-router-"));
    live = new LiveBackend({ port: 0, token: TOKEN, asepritePath: "nonexistent", timeoutMs: 3000 });
    await live.ensureListening();
    batch = new BatchBackend("nonexistent-aseprite", { worker: false, timeoutMs: 3000 });
    router = new BackendRouter(live, batch);
    ext = new FakeExtension(live.boundPort, TOKEN);
    created.push(live, batch, ext);
  });

  afterEach(async () => {
    while (created.length) {
      const c = created.pop()!;
      if (c instanceof FakeExtension) c.close();
      else await c.close();
    }
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  });

  it("falls back to batch when live is not connected", async () => {
    expect(router.kind).toBe("batch");
    expect(router.capabilities.has(CAP.undo)).toBe(false);
    const r = await router.exec("x");
    expect(r.ok).toBe(false); // bogus aseprite path, but routed to batch
  });

  it("prefers live once an editor connects and gains its capabilities", async () => {
    await ext.connect();
    // give the server a moment to register the authenticated client
    for (let i = 0; i < 50 && !live.isConnected; i++) await new Promise((r) => setTimeout(r, 20));
    expect(router.kind).toBe("live");
    expect(router.capabilities.has(CAP.undo)).toBe(true);
    expect(router.capabilities.has(CAP.watch)).toBe(true);
    expect(router.capabilities.has(CAP.selection)).toBe(true);
    const r = await router.exec("x");
    expect(r.ok).toBe(true);
    const evalMsg = await ext.waitFor((m) => m.cmd === "_eval");
    expect(evalMsg.args.expect).toBe("s1");
  });
});
