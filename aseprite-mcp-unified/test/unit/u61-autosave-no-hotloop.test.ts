import { describe, expect, it } from "vitest";
import { LiveBackend } from "../../src/backend/live.js";
import { FakeExtension } from "../helpers/fake-extension.js";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

function evalMarker(args: Record<string, unknown>): string {
  const m = /^local __mcp_marker = "([^"]+)"/m.exec(String(args.code ?? ""));
  return m ? m[1] : "__MCP_RESULT__";
}

// U61: lock in the invariant that the U29 flushBackups re-entry chain cannot
// become a 2s retry storm when _backup PERSISTS in failing (dirty entry never
// cleared). Verified by audit (2027-01-01): the chain terminates on its own
// because the re-entry branch is only reached while a flush is in flight, and
// the timer it installs fires at most once per flush completion. These tests
// exist so a future change to the scheduling cannot silently reintroduce a loop.
describe("U61 autosave: persistent backup failure must not cause a retry storm (invariant)", () => {
  it("variant A: single mutation, failing backup -> exactly one attempt", async () => {
    const dir = await mkdtemp(join(tmpdir(), "u61a-"));
    const backend = new LiveBackend({ port: 0, token: "t", asepritePath: "nonexistent", timeoutMs: 1500, autosaveDir: join(dir, "bak") });
    await backend.ensureListening();
    const ext = new FakeExtension(backend.boundPort, "t");
    let backups = 0;
    ext.on("_eval", (a) => ({ lines: [evalMarker(a) + JSON.stringify({ ok: true })], activeSpriteId: "s1", activeSpriteName: "x" }));
    ext.on("_backup", () => { backups++; throw new Error("fail"); });
    try {
      await ext.connect();
      await backend.exec("ok_result(1)", { mutating: true });
      await new Promise((r) => setTimeout(r, 7000));
      expect(backups).toBe(1);
    } finally { ext.close(); await backend.close(); await rm(dir, { recursive: true, force: true }).catch(() => {}); }
  });

  it("variant B: two mutations, slow failing backup -> bounded retries, then idle", async () => {
    const dir = await mkdtemp(join(tmpdir(), "u61b-"));
    const backend = new LiveBackend({ port: 0, token: "t", asepritePath: "nonexistent", timeoutMs: 4000, autosaveDir: join(dir, "bak") });
    await backend.ensureListening();
    const ext = new FakeExtension(backend.boundPort, "t");
    let backups = 0;
    ext.on("_eval", (a) => ({ lines: [evalMarker(a) + JSON.stringify({ ok: true })], activeSpriteId: "s1", activeSpriteName: "x" }));
    // Slow failing backup: takes 2.5s so the second noteDirty lands mid-flush
    // and takes the U29 re-entry branch.
    ext.on("_backup", async () => { backups++; await new Promise((r) => setTimeout(r, 2500)); throw new Error("fail"); });
    try {
      await ext.connect();
      await backend.exec("ok_result(1)", { mutating: true });
      // first flush starts at ~2s; second mutation lands while it is in flight
      await new Promise((r) => setTimeout(r, 3000));
      await backend.exec("ok_result(2)", { mutating: true });
      const atSecond = backups;
      // Wait through several more 2s periods with NO further mutations.
      await new Promise((r) => setTimeout(r, 12000));
      const after = backups;
      // Correct behaviour: at most a handful of retries (first flush + one
      // re-check). A storm would grow by ~1 per 2s => >= 6 more.
      expect(after - atSecond).toBeLessThanOrEqual(2);
    } finally { ext.close(); await backend.close(); await rm(dir, { recursive: true, force: true }).catch(() => {}); }
  });
});
