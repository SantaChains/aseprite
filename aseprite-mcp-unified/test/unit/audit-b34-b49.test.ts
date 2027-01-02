import { afterEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import net from "node:net";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { LiveBackend, PROTOCOL, hmac } from "../../src/backend/live.js";
import { BatchBackend } from "../../src/backend/batch.js";
import { FakeExtension } from "../helpers/fake-extension.js";
import { RESULT_MARKER } from "../../src/core/result.js";
import { parseResult } from "../../src/core/result.js";
import { gridToPixelMap, PALETTE_KEYS } from "../../src/core/pixelmap.js";
import { BitmapFont, FontError, composeStamp, shape } from "../../src/core/font.js";
import { encodePng } from "../../src/core/raster.js";
import { getOrCreateToken, tokenFilePath } from "../../src/core/token.js";
import { isLoopbackHost, startHttpServer } from "../../src/http.js";
import { runCliCommand } from "../../src/cli-setup.js";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type { Backend } from "../../src/backend/types.js";

const stubBackend = (): Backend => ({
  kind: "batch",
  capabilities: new Set(),
  exec: async () => ({ ok: true }),
  cli: async () => ({ stdout: "", stderr: "" }),
  close: async () => {},
}) as unknown as Backend;

function makeFakeWorker(): ChildProcessWithoutNullStreams & { crash(): void; reply(line: string): void; writes: string[] } {
  const child = new EventEmitter() as ChildProcessWithoutNullStreams & { crash(): void; reply(line: string): void; writes: string[] };
  const writes: string[] = [];
  (child as unknown as { writes: string[] }).writes = writes;
  (child as unknown as { stdin: object }).stdin = { write: (s: string) => { writes.push(s); return true; }, on: () => {} };
  (child as unknown as { stdout: object }).stdout = {
    setEncoding: () => {},
    on: (_: string, fn: (c: string) => void) => { child.reply = (line: string) => fn(line + "\n"); },
  };
  (child as unknown as { stderr: object }).stderr = { on: () => {} };
  child.kill = () => { child.emit("exit", 1); return true; };
  child.crash = () => { child.emit("exit", 1); };
  return child;
}

// Raw protocol client that can choose NOT to answer _eval (to simulate an in-flight request).
class ManualClient {
  ws: WebSocket;
  received: Array<Record<string, unknown>> = [];
  private welcomed!: Promise<void>;

  constructor(port: number, private token: string, private replyEval: (args: Record<string, unknown>) => Record<string, unknown> | undefined) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}`);
    this.welcomed = new Promise((resolve, reject) => {
      this.ws.on("error", reject);
      this.ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === "challenge") {
          const nonce = "deadbeef00112233";
          this.ws.send(JSON.stringify({
            type: "hello", v: PROTOCOL, nonce,
            mac: hmac(this.token, `client|${msg.nonce}|${nonce}`),
            version: "1.3.18", extension: "manual",
          }));
        } else if (msg.type === "welcome") {
          resolve();
        } else if (msg.cmd) {
          this.received.push(msg);
          let result: Record<string, unknown> | undefined;
          if (msg.cmd === "_info") result = { spriteId: "s1", name: "a", version: "1.3.18", extension: "manual" };
          else if (msg.cmd === "_eval") result = this.replyEval(msg.args ?? {});
          if (result !== undefined) this.ws.send(JSON.stringify({ id: msg.id, ok: true, result }));
        }
      });
    });
  }

  ready(): Promise<void> { return this.welcomed; }
  close(): void { try { this.ws.close(); } catch { /* ignore */ } }
}

// Mirror the real ok_result contract: the sent code declares its per-call
// __mcp_marker on the first line (B52 parity covers live too).
function evalMarker(code: unknown): string {
  const m = /^local __mcp_marker = "([^"]+)"/m.exec(String(code ?? ""));
  return m ? m[1] : RESULT_MARKER;
}

async function waitFor(cond: () => boolean, ms = 3000, what = "condition"): Promise<void> {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

describe("B34 live WS socket error handling and connection state", () => {
  let backend: LiveBackend | undefined;
  let ext: FakeExtension | undefined;

  afterEach(async () => {
    ext?.close();
    await backend?.close();
    ext = undefined;
    backend = undefined;
  });

  it("survives a WebSocket 'error' event without uncaughtException and reports disconnected", async () => {
    backend = new LiveBackend({ port: 0, token: "b34-token", asepritePath: "nonexistent", timeoutMs: 1500 });
    await backend.ensureListening();
    ext = new FakeExtension(backend.boundPort, "b34-token");
    await ext.connect();
    await waitFor(() => backend!.isConnected, 2000, "live connect");

    const serverWs = [...((backend as unknown as { wss: { clients: Set<WebSocket> } }).wss.clients)][0];
    expect(serverWs).toBeTruthy();
    // Without an 'error' listener on ws this emit would throw uncaught and fail the test process.
    serverWs.emit("error", new Error("simulated socket error"));
    await waitFor(() => !backend!.isConnected, 2000, "disconnect after terminate");
    expect(backend.isConnected).toBe(false);
    const r = await backend.exec("ok_result(1)");
    expect(r.ok).toBe(false);
    expect(r.error).toContain("LIVE_NOT_CONNECTED");
  });

  it("rejects only the replaced socket's pending ops and keeps the new socket's replies clean", async () => {
    backend = new LiveBackend({ port: 0, token: "b34-replace", asepritePath: "nonexistent", timeoutMs: 4000 });
    await backend.ensureListening();

    // Client 1 never answers _eval -> command stays pending on socket 1.
    const c1 = new ManualClient(backend.boundPort, "b34-replace", () => undefined);
    await c1.ready();
    const p1 = backend.exec("ok_result({ a = 1 })");
    await waitFor(() => c1.received.some((m) => m.cmd === "_eval"), 2000, "eval sent to c1");

    // Client 2 authenticates -> replaces client 1; only c1's pending jobs must be rejected.
    const c2 = new ManualClient(backend.boundPort, "b34-replace", (args) => ({
      lines: [evalMarker(args.code) + JSON.stringify({ ok: true, fromSecond: true })],
      activeSpriteId: "s1",
      activeSpriteName: "a",
    }));
    try {
      await c2.ready();
      const r1 = await Promise.race([
        p1,
        new Promise<{ ok: false; error: string }>((_, rej) => setTimeout(() => rej(new Error("p1 hung after replacement")), 2000)),
      ]);
      expect(r1.ok).toBe(false);
      expect(String(r1.error)).toMatch(/replaced/i);

      // A close frame from the replaced socket must not clear the new current client.
      const r2 = await backend.exec("ok_result({ a = 2 })");
      expect(r2.ok).toBe(true);
      expect(r2.data?.fromSecond).toBe(true);
      expect(backend.isConnected).toBe(true);
    } finally {
      c1.close();
      c2.close();
    }
  });
});

describe("B35 batch worker single-flight init and queued failure settlement", () => {
  it("spawns exactly one worker for many concurrent first exec calls", async () => {
    let spawnCalls = 0;
    const worker = makeFakeWorker();
    const backend = new BatchBackend("fake-aseprite", {
      worker: true, timeoutMs: 3000,
      spawnFn: () => { spawnCalls++; return worker; },
    });
    try {
      const pending = Array.from({ length: 8 }, (_, i) => backend.exec(`ok_result({ n = ${i} })`));
      await waitFor(() => worker.writes.length >= 1, 2000, "first worker write");
      expect(spawnCalls).toBe(1);
      // Drain sequentially like worker.lua does (one command at a time).
      for (let i = 0; i < 8; i++) {
        await waitFor(() => worker.writes.length > i, 2000, `write ${i}`);
        const cmd = JSON.parse(worker.writes[i]) as { marker: string; done: string };
        worker.reply(`${cmd.marker}{"ok":true,"n":${i}}`);
        worker.reply(cmd.done);
      }
      const results = await Promise.all(pending);
      expect(results.every((r) => r.ok)).toBe(true);
      expect(spawnCalls).toBe(1);
    } finally {
      await backend.close();
    }
  });

  it("settles queued jobs immediately when the worker crashes (no timeout stranding)", async () => {
    const worker = makeFakeWorker();
    const backend = new BatchBackend("fake-aseprite", { worker: true, timeoutMs: 10000, spawnFn: () => worker });
    try {
      const ps = [backend.exec("ok_result(1)"), backend.exec("ok_result(2)"), backend.exec("ok_result(3)")];
      await waitFor(() => worker.writes.length === 1, 2000, "first job dispatched");
      worker.crash();
      const results = await Promise.race([
        Promise.all(ps),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("queued jobs stranded after crash")), 1500)),
      ]);
      expect(results.every((r) => !r.ok)).toBe(true);
      // Dispatched job: outcome is ambiguous → surfaced as-is, never replayed.
      expect(String(results[0].error)).toContain("worker exited");
      // Queued jobs: proven never dispatched → settled immediately AND marked
      // pre-dispatch so exec() replays them on a fresh process (the fake binary
      // then fails to spawn, which proves the documented replay path ran).
      expect(String(results[1].error)).toContain("spawn fake-aseprite");
      expect(String(results[2].error)).toContain("spawn fake-aseprite");
    } finally {
      await backend.close();
    }
  });
});

describe("B36 HTTP transport: loopback hosts, UTF-8 chunk boundaries, bounded 413 and clean close", () => {
  it("classifies loopback host variants and binds IPv6 ::1 without requiring an auth token", async () => {
    for (const ok of ["127.0.0.1", "127.8.9.10", "localhost", "LOCALHOST", "::1", "[::1]", "::ffff:127.0.0.1"]) {
      expect(isLoopbackHost(ok), ok).toBe(true);
    }
    for (const bad of ["0.0.0.0", "192.168.1.1", "::", "evil.com", "127.0.0.1.evil.com", "128.0.0.1", "127.1"]) {
      expect(isLoopbackHost(bad), bad).toBe(false);
    }
    await expect(startHttpServer({ host: "0.0.0.0", port: 0, createBackend: stubBackend })).rejects.toThrow(/auth token/);
    const srv6 = await startHttpServer({ host: "::1", port: 0, createBackend: stubBackend });
    expect(srv6.port).toBeGreaterThan(0);
    await srv6.close();
  });

  it("reassembles UTF-8 split mid-codepoint across TCP packets and returns HTTP 413 (not ECONNRESET) on overflow", async () => {
    const srv = await startHttpServer({ host: "127.0.0.1", port: 0, createBackend: stubBackend });
    try {
      const payload = JSON.stringify({ jsonrpc: "2.0", method: "ping", params: { note: "中文🌑测试" } });
      const body = Buffer.from(payload, "utf8");
      // Split inside a 3-byte CJK char AND inside the 4-byte emoji.
      const cjkAt = body.indexOf(Buffer.from("中", "utf8"));
      const emojiAt = body.indexOf(Buffer.from("🌑", "utf8"));
      const cuts = [cjkAt + 1, emojiAt + 2];

      const firstRes = await new Promise<string>((resolve, reject) => {
        const sock = net.createConnection({ host: "127.0.0.1", port: srv.port }, () => {
          sock.write(`POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:${srv.port}\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: ${body.length}\r\n\r\n`);
          sock.write(body.subarray(0, cuts[0]));
          setTimeout(() => sock.write(body.subarray(cuts[0], cuts[1])), 15);
          setTimeout(() => sock.end(body.subarray(cuts[1])), 30);
        });
        let text = "";
        sock.setEncoding("utf8");
        sock.on("data", (d) => { text += d; });
        sock.on("end", () => resolve(text));
        sock.on("error", reject);
      });
      // Corrupted UTF-8 would fail JSON.parse -> -32700 Parse error instead.
      expect(firstRes).toContain("400");
      expect(firstRes).toContain("Missing Mcp-Session-Id");
      expect(firstRes).not.toContain("Parse error");

      // Oversized body: keep-alive socket stays connected long enough to read 413;
      // close() must still terminate promptly thanks to closeAllConnections().
      const bigSize = 10 * 1024 * 1024 + 4096;
      const big = Buffer.alloc(bigSize, 0x61);
      const bigRes = await new Promise<{ status: string; body: string; reset: boolean }>((resolve) => {
        const sock = net.createConnection({ host: "127.0.0.1", port: srv.port }, () => {
          sock.write(`POST /mcp HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: ${big.length}\r\n\r\n`);
          sock.write(big, () => sock.end());
        });
        let text = "";
        let reset = false;
        sock.setEncoding("utf8");
        sock.on("data", (d) => { text += d; });
        sock.on("end", () => resolve({ status: text.split("\r\n")[0], body: text, reset }));
        sock.on("error", () => { reset = true; resolve({ status: text.split("\r\n")[0], body: text, reset }); });
      });
      expect(bigRes.reset).toBe(false);
      expect(bigRes.status).toContain("413");
      expect(bigRes.body).toContain("-32600");
    } finally {
      await srv.close();
    }
  });
});

describe("B38 live target tracking via authoritative bridge state", () => {
  it("adopts result.activeSpriteId even when script body mentions app.activeSprite =, and sends preserveActive on reads", async () => {
    const dir = await mkdtemp(join(tmpdir(), "b38-live-"));
    const backend = new LiveBackend({ port: 0, token: "b38-token", asepritePath: "nonexistent", timeoutMs: 2000, autosaveDir: join(dir, "bak") });
    await backend.ensureListening();
    const ext = new FakeExtension(backend.boundPort, "b38-token");
    const evalArgs: Array<Record<string, unknown>> = [];
    ext.on("_eval", (args) => {
      evalArgs.push(args);
      return {
        lines: [evalMarker(args.code) + JSON.stringify({ ok: true })],
        activeSpriteId: "s-moved",
        activeSpriteName: "moved.png",
      };
    });
    try {
      await ext.connect();
      await backend.exec("app.activeSprite = other -- triggers old substring sniff", { mutating: true, preserveActive: false });
      await backend.exec("ok_result(1)");
      expect(evalArgs).toHaveLength(2);
      expect(evalArgs[0].preserveActive).toBeUndefined(); // mutating default does not force restore
      expect(evalArgs[0].expect).toBe("s1"); // adopted from _info
      expect(evalArgs[1].expect).toBe("s-moved"); // authoritative post-run activeSpriteId, NOT wiped to null
      expect(evalArgs[1].preserveActive).toBe(true); // read-only ops preserve user's active tab in bridge
    } finally {
      ext.close();
      await backend.close();
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });
});

describe("B46/B49 pixelmap omitted colors, result marker strictness and font budgets", () => {
  it("gridToPixelMap counts opaque colors beyond the single-char key pool", () => {
    const max = PALETTE_KEYS.length;
    const cellsOver = Array.from({ length: max + 1 }, (_, i) => `#${(i + 1).toString(16).padStart(2, "0")}0000ff`);
    const rOver = gridToPixelMap([cellsOver]);
    expect(Object.keys(rOver.palette)).toHaveLength(max);
    expect(rOver.omittedColors).toBe(1);

    const rFull = gridToPixelMap([cellsOver.slice(0, max)]);
    expect(rFull.omittedColors).toBe(0);
  });

  it("parseResult only matches RESULT_MARKER at line start (after indentation)", () => {
    const stdout = `log line mentioning __MCP_RESULT__{"ok":false,"error":"fake"}\n  ${RESULT_MARKER}{"ok":true,"x":7}\n`;
    const r = parseResult(stdout);
    expect(r.ok).toBe(true);
    expect(r.data?.x).toBe(7);
  });

  it("shape and composeStamp reject runaway parameters before allocating", async () => {
    const dir = await mkdtemp(join(tmpdir(), "font-budget-"));
    try {
      const rgba = Buffer.alloc(8 * 8 * 4, 0);
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) rgba.set([0, 0, 0, 255], (y * 8 + x) * 4);
      writeFileSync(join(dir, "sheet.png"), encodePng(8, 8, rgba));
      writeFileSync(join(dir, "font.json"), JSON.stringify({
        name: "t", letter_gap: 1, space_width: 2,
        sheets: [{ file: "sheet.png", cell_w: 4, cell_h: 4, ascent: 4, chars: ["A"] }],
      }));
      const font = new BitmapFont(dir);
      expect(() => shape("A", font, 100)).toThrow(FontError);
      expect(() => shape("A", font, 1, 0, 1e6)).toThrow(FontError);
      expect(() => shape("A".repeat(201), font)).toThrow(FontError);
      expect(() => composeStamp({ ink: new Set(["0,0"]), fill: "#fff", outline: { color: "#000", width: 100, diagonal: false } })).toThrow(FontError);
      expect(() => composeStamp({ ink: new Set(["0,0"]), fill: "#fff", outline: { color: "#000", width: 1, diagonal: false } })).not.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("B48 token resolution and setup non-destructive config writes", () => {
  it("getOrCreateToken honors env vars, persists once and supports rotation", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mcp-token-"));
    const prevFile = process.env.ASEPRITE_MCP_TOKEN_FILE;
    const prevTok = process.env.ASEPRITE_MCP_TOKEN;
    try {
      delete process.env.ASEPRITE_MCP_TOKEN;
      process.env.ASEPRITE_MCP_TOKEN_FILE = join(dir, "nested", "token");
      expect(tokenFilePath()).toBe(join(dir, "nested", "token"));
      const t1 = await getOrCreateToken();
      expect(t1).toMatch(/^[0-9a-f]{48}$/);
      expect(existsSync(tokenFilePath())).toBe(true);
      expect(await getOrCreateToken()).toBe(t1);
      const t2 = await getOrCreateToken(true);
      expect(t2).not.toBe(t1);
      process.env.ASEPRITE_MCP_TOKEN = "env-override-token";
      expect(await getOrCreateToken()).toBe("env-override-token");
    } finally {
      if (prevFile === undefined) delete process.env.ASEPRITE_MCP_TOKEN_FILE; else process.env.ASEPRITE_MCP_TOKEN_FILE = prevFile;
      if (prevTok === undefined) delete process.env.ASEPRITE_MCP_TOKEN; else process.env.ASEPRITE_MCP_TOKEN = prevTok;
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it("setup leaves invalid-JSON client configs byte-identical and preserves other servers in valid ones", async () => {
    const home = await mkdtemp(join(tmpdir(), "mcp-home-"));
    const savedEnv: Record<string, string | undefined> = {};
    for (const k of ["USERPROFILE", "HOME", "APPDATA", "ASEPRITE_USER_FOLDER", "ASEPRITE_MCP_TOKEN_FILE", "ASEPRITE_MCP_TOKEN", "ASEPRITE_MCP_EXTENSION_SRC"]) {
      savedEnv[k] = process.env[k];
    }
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    let out = "";
    try {
      delete process.env.ASEPRITE_USER_FOLDER;
      delete process.env.ASEPRITE_MCP_TOKEN;
      process.env.USERPROFILE = home;
      process.env.HOME = home;
      process.env.APPDATA = join(home, "AppData", "Roaming");
      process.env.ASEPRITE_MCP_TOKEN_FILE = join(home, ".aseprite-mcp-unified", "token");
      process.env.ASEPRITE_MCP_EXTENSION_SRC = join(process.cwd(), "extension");

      const binDir = join(home, "bin");
      mkdirSync(binDir, { recursive: true });
      const fakeExe = join(binDir, "aseprite.exe");
      writeFileSync(fakeExe, "");
      writeFileSync(join(binDir, "aseprite.ini"), "[script_access]\n");

      const wbPath = join(home, ".workbuddy", "mcp.json");
      mkdirSync(join(home, ".workbuddy"), { recursive: true });
      const brokenRaw = '{ "mcpServers": { broken:  // trailing comment\n';
      writeFileSync(wbPath, brokenRaw, "utf8");

      const mmPath = join(home, ".minimax", "mcp.json");
      mkdirSync(join(home, ".minimax"), { recursive: true });
      writeFileSync(mmPath, JSON.stringify({ mcpServers: { other: { command: "keep-me", args: ["--x"] } } }), "utf8");

      logSpy.mockImplementation((s?: unknown) => { out += String(s) + "\n"; });
      await runCliCommand(["setup", "--aseprite", fakeExe, "--client", "workbuddy,minimax"], "0.0.0-test");

      expect(readFileSync(wbPath, "utf8")).toBe(brokenRaw);
      const mm = JSON.parse(readFileSync(mmPath, "utf8"));
      expect(mm.mcpServers.other).toEqual({ command: "keep-me", args: ["--x"] });
      expect(mm.mcpServers["aseprite-unified"]).toBeTruthy();
      expect(mm.mcpServers["aseprite-unified"].args.length).toBeGreaterThan(0); // node runtime passes entry script
      const parsedOut = JSON.parse(out.trim().slice(out.indexOf("{")));
      expect(String(parsedOut.clients.workbuddy.error)).toContain("file left untouched");
      expect(parsedOut.clients.minimax.updated).toBe(mmPath);
    } finally {
      logSpy.mockRestore();
      for (const [k, v] of Object.entries(savedEnv)) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
      }
      await rm(home, { recursive: true, force: true }).catch(() => {});
    }
  });
});
