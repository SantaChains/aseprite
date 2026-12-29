import { describe, expect, it, afterEach } from "vitest";
import { mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import WebSocket from "ws";
import {
  writeEndpointFile, listLiveEndpoints, readPreferredPort, writePreferredPort,
} from "../../src/core/registry.js";
import { LiveBackend } from "../../src/backend/live.js";
import { BatchBackend } from "../../src/backend/batch.js";
import { buildServer } from "../../src/server.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createHash } from "node:crypto";
import { seedScriptAccess } from "../../src/cli-setup.js";

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

describe("C1 endpoint registry and port fallback", () => {
  it("writes, heartbeats, lists and prunes stale endpoint records; tracks preferred port", () => {
    const dir = mkdtempSync(join(tmpdir(), "mcp-reg-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    writeEndpointFile(dir, { v: 1, pid: process.pid, port: 9345, startedAt: Date.now(), heartbeatAt: Date.now() });
    writeEndpointFile(dir, { v: 1, pid: 99999999, port: 9346, startedAt: Date.now(), heartbeatAt: Date.now() }); // dead pid pruned
    expect(listLiveEndpoints(dir).map((e) => e.port)).toEqual([9345]);

    writePreferredPort(9345, dir);
    expect(readPreferredPort(dir)).toBe(9345);
    writePreferredPort("auto", dir);
    expect(readPreferredPort(dir)).toBe("auto");
  });

  it("rebinds to an ephemeral port when preferred port is busy and publishes/cleans its endpoint", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcp-reg-live-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const token = "reg-test-token-0123456789";
    const first = new LiveBackend({ port: 0, token, asepritePath: "x" });
    await first.ensureListening();
    cleanups.push(() => first.close());

    const closedFlags: string[] = [];
    const sharedBatch = new BatchBackend("nonexistent");
    const origClose = sharedBatch.close.bind(sharedBatch);
    sharedBatch.close = async () => { closedFlags.push("shared"); return origClose(); };

    const second = new LiveBackend({
      port: first.boundPort,
      fallbackToEphemeral: true,
      token,
      asepritePath: "nonexistent",
      batch: sharedBatch,
      registryDir: dir,
    });
    await second.ensureListening();
    cleanups.push(() => second.close());
    expect(second.boundPort).not.toBe(first.boundPort);

    const eps = listLiveEndpoints(dir);
    expect(eps.map((e) => e.port)).toContain(second.boundPort);

    const st = await second.liveStatus({ claim: true });
    expect(st.claim ?? true).toBeTruthy();
    expect(readPreferredPort(dir)).toBe(second.boundPort);

    await second.close();
    expect(listLiveEndpoints(dir).map((e) => e.port)).not.toContain(second.boundPort);
    expect(readPreferredPort(dir)).toBe("auto");
    // Shared BatchBackend owned by caller must not be closed by LiveBackend.
    expect(closedFlags).toEqual([]);
    await sharedBatch.close();
    expect(closedFlags).toEqual(["shared"]);
  });

  it("live_status directive distinguishes no bridge from another endpoint (U56)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcp-reg-status-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const lone = new LiveBackend({ port: 0, token: "status-test-token-0123456", asepritePath: "x", registryDir: dir });
    await lone.ensureListening();
    cleanups.push(() => lone.close());
    const solo = await lone.liveStatus({ claim: false });
    expect(String(solo.directive)).toContain("No Aseprite bridge is attached");
    expect(String(solo.directive)).not.toContain("another endpoint");

    const peer = new LiveBackend({ port: 0, token: "status-test-token-0123456", asepritePath: "x", registryDir: dir });
    await peer.ensureListening();
    cleanups.push(() => peer.close());
    const two = await peer.liveStatus({ claim: false });
    expect(String(two.directive)).toContain("another endpoint");
  });

  it("rejects non-local browser Origin headers before authentication", async () => {
    const live = new LiveBackend({ port: 0, token: "origin-test-token-012345", asepritePath: "x", timeoutMs: 1000 });
    await live.ensureListening();
    cleanups.push(() => live.close());

    const code = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${live.boundPort}`, { headers: { origin: "https://evil.example.com" } });
      ws.on("close", (c) => resolve(c));
      ws.on("error", () => {});
    });
    expect(code).toBe(4003);
    expect(live.isConnected).toBe(false);
  });
});

describe("D1 batch refuses to replay dispatched jobs", () => {
  it("falls back to process when worker setup fails before dispatch, never after dispatch", async () => {
    // Case A: spawnFn throws synchronously -> pre-dispatch -> tries execProcess (ENOENT error, no refusal string).
    const a = new BatchBackend("nonexistent-aseprite-binary-xyz", {
      worker: true,
      timeoutMs: 300,
      spawnFn: () => { throw new Error("spawn boom"); },
    });
    const ra = await a.exec("ok_result({ n = 1 })", { mutating: true });
    expect(ra.ok).toBe(false);
    expect(ra.error).not.toContain("refusing automatic process replay");
    await a.close();

    // Case B: job written to fake worker stdin (dispatched) then worker times out -> must NOT replay in process.
    const writes: string[] = [];
    const fakeChild = new EventEmitter() as any;
    fakeChild.stdin = new PassThrough();
    fakeChild.stdin.on("data", (d: Buffer) => writes.push(d.toString()));
    fakeChild.stdout = new PassThrough();
    fakeChild.stderr = new PassThrough();
    fakeChild.kill = () => { fakeChild.emit("exit", 0); return true; };

    const b = new BatchBackend("nonexistent-aseprite-binary-xyz", {
      worker: true,
      timeoutMs: 150,
      spawnFn: () => fakeChild,
    });
    const rb = await b.exec("ok_result({ n = 2 })", { mutating: true });
    expect(rb.ok).toBe(false);
    expect(rb.error).toContain("refusing automatic process replay");
    expect(writes.length).toBe(1);
    await b.close();
  });

  it("isolates headless child env via ASEPRITE_USER_FOLDER", async () => {
    const prof = mkdtempSync(join(tmpdir(), "mcp-prof-"));
    cleanups.push(() => rmSync(prof, { recursive: true, force: true }));
    let seenEnv: NodeJS.ProcessEnv | undefined;
    const fakeChild = new EventEmitter() as any;
    fakeChild.stdin = new PassThrough();
    fakeChild.stdout = new PassThrough();
    fakeChild.stderr = new PassThrough();
    fakeChild.kill = () => true;
    const b = new BatchBackend("nonexistent", {
      worker: true,
      timeoutMs: 200,
      profileDir: prof,
      spawnFn: (_cmd, _args, opts: any) => { seenEnv = opts?.env; return fakeChild; },
    });
    await b.exec("ok_result({ ok = true })");
    expect(seenEnv?.ASEPRITE_USER_FOLDER).toBe(prof);
    expect(existsSync(prof)).toBe(true);
    await b.close();
  });
});

describe("T1/T3 default tool surface and on-demand domain reveal", () => {
  it("keeps core small, hides tween/palette_ext/list duplicates, still runs hidden tools by name", async () => {
    const stub: any = {
      kind: "batch",
      capabilities: new Set(["draw", "export", "inspect"]),
      exec: async () => ({ ok: true, data: { ok: true, mode: "rgb" } }),
      cli: async () => ({ stdout: "1.0", stderr: "" }),
      close: async () => {},
    };
    const server = buildServer(stub);
    const [c, s] = InMemoryTransport.createLinkedPair();
    await server.connect(s);
    const client = new Client({ name: "t", version: "1" });
    await client.connect(c);
    cleanups.push(() => client.close(), () => server.close());

    const list1 = (await client.listTools()).tools.map((t) => t.name);
    for (const must of ["pixel_map", "get_sprite_info", "view_sprite", "live_status", "export_image"]) {
      expect(list1).toContain(must);
    }
    for (const hidden of ["tween_cel_position", "list_layers", "list_frames", "apply_palette_preset", "set_color_mode", "export_tag"]) {
      expect(list1).not.toContain(hidden);
    }

    // Direct call by name to a hidden domain still executes and reveals its domain.
    const r = await client.callTool({ name: "set_color_mode", arguments: { file: "x.aseprite", mode: "rgb" } });
    expect(r.isError).toBeFalsy();
    const list2 = (await client.listTools()).tools.map((t) => t.name);
    expect(list2).toContain("set_color_mode");
  });
});

describe("C4 setup ini seeding", () => {
  it("keeps new script_access hashes inside their section and re-enables a disabled bridge", () => {
    const dir = mkdtempSync(join(tmpdir(), "mcp-seed-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const ini = join(dir, "aseprite.ini");
    const mainLua = join(dir, "main.lua");
    const native = process.platform === "win32" ? mainLua.replace(/\//g, "\\") : mainLua;
    const key0 = createHash("sha1").update(native, "utf8").digest("hex");
    // First key already present, section immediately followed by [extensions] with bridge disabled.
    writeFileSync(ini, `[script_access]\r\n${key0} = 31\r\n[extensions]\r\naseprite-mcp-unified-bridge = false\r\n`);

    const r = seedScriptAccess(ini, mainLua);
    expect(r.reEnabled).toBe(true);
    expect(r.added.length).toBe(1);
    const lines = readFileSync(ini, "utf8").split("\r\n");
    const secIdx = lines.indexOf("[script_access]");
    const extIdx = lines.indexOf("[extensions]");
    expect(secIdx).toBe(0);
    expect(extIdx).toBeGreaterThan(secIdx + 2);
    expect(lines.slice(secIdx + 1, extIdx).every((l) => l.includes("= 31"))).toBe(true);
    expect(lines[extIdx + 1]).toBe("aseprite-mcp-unified-bridge = true");

    // Idempotent second pass
    const r2 = seedScriptAccess(ini, mainLua);
    expect(r2.added.length).toBe(0);
    expect(r2.reEnabled).toBe(false);
  });

  it("bridge main.lua uses Aseprite's lowercase event handler keys (ontick, not onTick)", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const src = readFileSync(resolve(process.cwd(), "extension/main.lua"), "utf8");
    expect(src).not.toMatch(/\bonTick\s*=/);
    expect(src).not.toMatch(/\bonClick\s*=/);
    expect(src).not.toMatch(/\bonReceive\s*=/);
    // Timer ontick is called with 0 args (timer_class.cpp), and pcall(io.open, ...) puts
    // a C frame on top of stack so Aseprite's security check sees script "=[C]".
    expect(src).not.toMatch(/\bpcall\(io\.open/);
    expect(src).toContain("ontick = function()");
  });
});
