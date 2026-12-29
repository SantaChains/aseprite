// Live backend: WebSocket bridge to the MCP Unified Bridge extension running
// inside a GUI Aseprite. Eval model — the server sends its own generated Lua
// via `_eval` (single source with the batch backend). Auth handshake (HMAC
// challenge, protocol 2), guard, autosave and watch ported from
// sloplink/aseprite-mcp (MIT). WS callbacks only fire in GUI Aseprite (they
// are marshaled via ui::execute_from_ui_thread), so live mode requires the
// editor window; headless work falls back to the batch backend.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, stat, rm } from "node:fs/promises";
import { join } from "node:path";
import type { IncomingMessage } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import { mapLuaError, parseResult, type ScriptResult } from "../core/result.js";
import { logDebug } from "../core/security.js";
import {
  registryDir as resolveRegistryDir, writeEndpointFile, removeEndpointFile,
  listLiveEndpoints, readPreferredPort, writePreferredPort, clearPreferredIfMatches,
} from "../core/registry.js";
import { INNER_BODY_START_LINE, innerScript } from "../lua/snippets.js";
import { BatchBackend } from "./batch.js";
import { CAP, type Backend, type ExecOpts } from "./types.js";

export const PROTOCOL = 2;
const AUTOSAVE_DELAY_MS = 2000;
const BACKUP_FILE = /^\d{4}-\d{2}-\d{2}-\d{6}(?:-\d+)?\.aseprite$/;

export const hmac = (token: string, msg: string): string =>
  createHmac("sha256", token).update(msg).digest("hex");

export function safeEqualHex(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

interface Pending { resolve: (r: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout; ws: WebSocket }

export interface LiveOptions {
  port: number;
  host?: string;
  token: string;
  timeoutMs?: number;
  autosaveDir?: string | null;
  autosaveKeep?: number;
  autosaveDays?: number;
  asepritePath: string;
  /** Shared BatchBackend from router/index.ts (avoids a redundant instance). */
  batch?: BatchBackend;
  /** On EADDRINUSE, rebind to an OS-assigned ephemeral port instead of failing live. */
  fallbackToEphemeral?: boolean;
  /** Override endpoint registry dir (defaults to ~/.aseprite-mcp-unified/endpoints). */
  registryDir?: string | null;
  onChange?: () => void;
}

interface Target { id: string; name: string }

const pad = (n: number) => String(n).padStart(2, "0");
const stamp = (d = new Date()): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
const safeName = (n: string): string =>
  n.replace(/\.(aseprite|ase)$/i, "").replace(/[^\w .-]+/g, "_").replace(/^[.\s]+/, "").trim().slice(0, 60) || "sprite";

export class LiveBackend implements Backend {
  readonly kind = "live" as const;
  readonly capabilities = new Set<string>([CAP.draw, CAP.export, CAP.inspect, CAP.undo, CAP.watch, CAP.selection]);
  private readonly opts: LiveOptions;
  private readonly batch: BatchBackend;
  private readonly ownsBatch: boolean;
  private wss!: WebSocketServer;
  private readonly ready: Promise<void>;
  private readonly regDir: string | null;
  private endpointTimer: NodeJS.Timeout | null = null;
  private endpointPublished = false;
  private startedAt = Date.now();
  private client: WebSocket | null = null;
  private extensionVersion: string | null = null;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private tail: Promise<unknown> = Promise.resolve(); // serialize commands
  private target: Target | null = null;
  private closed = false;
  // autosave bookkeeping
  private dirty = new Map<string, string>(); // spriteId -> name
  private backupTimer: NodeJS.Timeout | null = null;
  private flushing: Promise<void> | null = null;

  constructor(opts: LiveOptions) {
    this.opts = opts;
    this.batch = opts.batch ?? new BatchBackend(opts.asepritePath, {});
    this.ownsBatch = !opts.batch;
    // Opt-in publishing (index.ts passes the real dir) so unit tests binding
    // random ports never pollute the live discovery registry the GUI reads.
    this.regDir = opts.registryDir ? resolveRegistryDir(opts.registryDir) : null;
    this.ready = this.bindWithFallback(opts.port);
    // Avoid unhandled-rejection noise when callers construct and discard after
    // an EADDRINUSE error (e.g. index.ts catch fallback to batch-only).
    this.ready.catch(() => {});
  }

  private bindWithFallback(initialPort: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const attempt = (port: number, allowFallback: boolean) => {
        const wss = new WebSocketServer({ host: this.opts.host ?? "127.0.0.1", port, maxPayload: 8 * 1024 * 1024 });
        this.wss = wss;
        wss.once("listening", () => {
          wss.on("connection", (ws, req) => this.onConnection(ws, req));
          wss.on("error", (err) => logDebug(`live ws error: ${err.message}`));
          resolve();
        });
        wss.once("error", (err: NodeJS.ErrnoException) => {
          if (err.code === "EADDRINUSE" && allowFallback && port !== 0) {
            logDebug(`live port ${port} in use; rebinding on an ephemeral port (endpoint registry keeps discovery working)`);
            try { wss.close(); } catch { /* not running */ }
            attempt(0, false);
          } else {
            reject(err);
          }
        });
      };
      attempt(initialPort, this.opts.fallbackToEphemeral ?? false);
    });
  }

  // Resolves once the WebSocket server is bound (mandatory before connecting
  // clients when constructed with port=0) and registers this endpoint.
  async ensureListening(): Promise<void> {
    await this.ready;
    if (!this.endpointPublished && !this.closed && this.regDir) {
      this.endpointPublished = true;
      this.startedAt = Date.now();
      const publish = () => writeEndpointFile(this.regDir!, {
        v: 1, pid: process.pid, port: this.boundPort, startedAt: this.startedAt,
        heartbeatAt: Date.now(), version: this.extensionVersion ?? undefined,
      });
      publish();
      this.endpointTimer = setInterval(publish, 5000);
      this.endpointTimer.unref?.();
    }
  }

  get isConnected(): boolean {
    return this.client !== null && this.client.readyState === WebSocket.OPEN && !this.closed;
  }

  // Actual bound port (supports port=0 ephemeral in tests).
  get boundPort(): number {
    const a = this.wss.address() as { port: number } | null;
    return a?.port ?? this.opts.port;
  }

  // ---- protocol ------------------------------------------------------------

  private onConnection(ws: WebSocket, req: IncomingMessage): void {
    const peer = req.socket.remoteAddress ?? "?";
    // A WebSocket without an 'error' listener throws an uncaughtException that
    // kills the whole MCP server. Always attach one, even before auth finishes.
    ws.on("error", (err) => {
      logDebug(`live client socket error (${peer}): ${err.message}`);
      try { ws.terminate(); } catch { /* already closed */ }
    });
    const origin = req.headers.origin;
    // Browsers always attach an Origin header; non-browser ws clients normally
    // send none. Block non-local browser origins before any HMAC work.
    if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) {
      logDebug(`Rejected live connection from ${peer}: disallowed Origin ${origin}`);
      try { ws.close(4003, "forbidden origin"); } catch { /* ignore */ }
      return;
    }
    const serverNonce = randomBytes(16).toString("hex");
    let authed = false;
    const authTimer = setTimeout(() => { if (!authed) ws.close(4001, "authentication timeout"); }, 10000);

    ws.send(JSON.stringify({ type: "challenge", v: PROTOCOL, nonce: serverNonce }));

    ws.on("message", (raw) => {
      let msg: any;
      try { msg = JSON.parse(raw.toString()); } catch { return; }

      if (!authed) {
        if (msg.type !== "hello") return;
        const nonceOk = typeof msg.nonce === "string" && msg.nonce.length >= 16 && msg.nonce.length <= 128;
        const expected = nonceOk ? hmac(this.opts.token, `client|${serverNonce}|${msg.nonce}`) : "";
        if (msg.v !== PROTOCOL || !nonceOk || !safeEqualHex(msg.mac, expected)) {
          logDebug(`Rejected live connection from ${peer}: bad token or protocol.`);
          ws.send(JSON.stringify({ type: "denied" }));
          ws.close(4003, "denied");
          return;
        }
        authed = true;
        clearTimeout(authTimer);
        ws.send(JSON.stringify({ type: "welcome", mac: hmac(this.opts.token, `server|${msg.nonce}|${serverNonce}`), autosave: this.opts.autosaveDir ?? undefined }));
        if (this.client && this.client !== ws) {
          // Reject only the replaced connection's pending commands so the new
          // client never inherits orphaned or cross-wired requests.
          this.rejectForSocket(this.client, "Connection replaced by a newer Aseprite client.");
          try { this.client.close(4000, "replaced"); } catch { /* already closing */ }
        }
        this.client = ws;
        this.extensionVersion = typeof msg.extension === "string" ? msg.extension : null;
        this.target = null; // re-adopt on next command
        logDebug(`Aseprite ${msg.version ?? "?"} (extension ${this.extensionVersion}) connected on live backend.`);
        this.opts.onChange?.();
        return;
      }

      // Only the currently active, authenticated socket may settle pending ops.
      if (ws !== this.client) return;
      const p = this.pending.get(msg.id);
      if (!p || p.ws !== ws) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.ok) p.resolve(msg.result ?? {});
      else p.reject(new Error(msg.error ?? "Unknown error in Aseprite"));
    });

    ws.on("close", () => {
      clearTimeout(authTimer);
      this.rejectForSocket(ws, "Connection to Aseprite was lost.");
      if (this.client === ws) {
        this.client = null;
        this.extensionVersion = null;
        logDebug("Aseprite disconnected from live backend.");
        this.opts.onChange?.();
      }
    });
  }

  private rejectForSocket(ws: WebSocket, reason: string): void {
    for (const [id, p] of this.pending) {
      if (p.ws !== ws) continue;
      this.pending.delete(id);
      clearTimeout(p.timer);
      p.reject(new Error(reason));
    }
  }

  private rejectAll(reason: string): void {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error(reason));
    }
    this.pending.clear();
  }

  private sendOp<T = Record<string, unknown>>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
    const ws = this.client;
    if (this.closed || !ws || ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("LIVE_NOT_CONNECTED: no Aseprite connected on the live backend."));
    }
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Live command timed out after ${this.timeoutMs}ms: ${cmd}`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer, ws });
      try {
        // Callback receives async send errors (e.g. socket closed mid-send)
        // instead of dropping the message silently or emitting unhandled error.
        ws.send(JSON.stringify({ id, cmd, args }), (err) => {
          if (!err) return;
          const p = this.pending.get(id);
          if (!p) return;
          this.pending.delete(id);
          clearTimeout(timer);
          reject(err);
        });
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(err as Error);
      }
    });
  }

  private get timeoutMs(): number {
    return this.opts.timeoutMs ?? 15000;
  }

  // Serialized command runner: every op goes through the promise tail.
  private run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => {});
    return next;
  }

  // ---- Backend -------------------------------------------------------------

  async exec(body: string, opts: ExecOpts = {}): Promise<ScriptResult> {
    if (this.closed) return { ok: false, error: "backend closed" };
    if (!this.isConnected) return { ok: false, error: "LIVE_NOT_CONNECTED: no Aseprite editor is connected; falling back is up to the router." };
    return this.run(async () => {
      // Adopt the active sprite once per connection; guard every guarded op.
      if (!this.target) {
        const info = await this.sendOp<{ spriteId?: string; name?: string }>("_info");
        if (info.spriteId) this.target = { id: info.spriteId, name: info.name ?? "Sprite" };
      }
      // Fresh editor with zero open tabs: still run the script. File tools use
      // luaOpen (app.open fallback) and create_sprite calls Sprite(...), so they
      // can bootstrap the first tab themselves. checkExpect skips a nil expect;
      // post-run re-adoption below adopts the newly opened/created tab.
      // Per-call nonce marker (B52 parity with batch): a script printing the
      // fixed default sentinel could otherwise forge or shadow the real result.
      const marker = `__MCP_R_${randomBytes(16).toString("hex")}__`;
      const args: Record<string, unknown> = { code: innerScript(body, marker), bodyStartLine: INNER_BODY_START_LINE, ...(this.target ? { expect: this.target.id } : {}) };
      if (opts.mutating) args.mutating = true;
      if (opts.lua) args.lua = true;
      if (opts.preserveActive ?? !opts.mutating) args.preserveActive = true;
      let result: { lines?: string[]; activeSpriteId?: string; activeSpriteName?: string };
      try {
        result = await this.sendOp<{ lines?: string[]; activeSpriteId?: string; activeSpriteName?: string }>("_eval", args);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes("ACTIVE_SPRITE_CHANGED")) {
          this.target = null;
          return { ok: false, error: `${msg} Select the sprite again or call status to re-adopt.` };
        }
        return { ok: false, error: mapLuaError(msg, body, INNER_BODY_START_LINE) };
      }
      const r = parseResult((result.lines ?? []).join("\n"), marker);
      if (!r.ok && r.error) r.error = mapLuaError(r.error, body, INNER_BODY_START_LINE);
      if (r.ok && opts.mutating && this.opts.autosaveDir) this.noteDirty();
      if (typeof result.activeSpriteId === "string") {
        // Authoritative post-run active tab reported by the bridge. Track it on
        // BOTH mutating and read-only runs instead of guessing from substrings
        // in the script body (which wiped `target` on every luaOpen call and
        // defeated the cross-call `expect` guard).
        this.target = result.activeSpriteId
          ? { id: result.activeSpriteId, name: result.activeSpriteName || (this.target?.id === result.activeSpriteId ? this.target.name : "Sprite") }
          : null;
      } else if (r.ok && opts.mutating && (body.includes("app.activeSprite =") || body.includes("Sprite("))) {
        // Compatibility path for bridges/test doubles that do not report activeSpriteId.
        this.target = null;
      }
      return r;
    });
  }

  async cli(args: string[]): Promise<{ stdout: string; stderr: string }> {
    return this.batch.cli(args);
  }

  // ---- live-only operations --------------------------------------------------

  changes(args: { frame?: number; reset?: boolean; peek?: boolean } = {}): Promise<ScriptResult> {
    if (!this.isConnected) return Promise.resolve({ ok: false, error: "LIVE_NOT_CONNECTED" });
    return this.run(async () => {
      const out = await this.sendOp<Record<string, unknown>>("_changes", args);
      if (this.target && out.spriteId && out.spriteId !== this.target.id) {
        this.target = { id: String(out.spriteId), name: String(out.name ?? "Sprite") };
      }
      return { ok: true, data: out };
    }).catch((err) => ({ ok: false as const, error: (err as Error).message }));
  }

  async listBackups(): Promise<Array<{ dir: string; file: string; path: string; mtime: string }>> {
    const dir = this.opts.autosaveDir;
    if (!dir) return [];
    const out: Array<{ dir: string; file: string; path: string; mtime: string }> = [];
    let groups: string[] = [];
    try { groups = (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name); }
    catch { return []; }
    for (const g of groups) {
      let files: string[] = [];
      try { files = (await readdir(join(dir, g))).filter((f) => BACKUP_FILE.test(f)); } catch { continue; }
      for (const f of files) {
        const p = join(dir, g, f);
        let mtime = "";
        try { mtime = (await stat(p)).mtime.toISOString(); } catch { continue; }
        out.push({ dir: g, file: f, path: p, mtime });
      }
    }
    out.sort((a, b) => b.mtime.localeCompare(a.mtime));
    return out;
  }

  // ---- status, claim and hot reload -------------------------------------------

  async liveStatus(opts: { claim?: boolean } = {}): Promise<Record<string, unknown>> {
    if (opts.claim && this.regDir) writePreferredPort(this.boundPort, this.regDir);
    const endpoints = this.regDir ? listLiveEndpoints(this.regDir).map((e) => ({ pid: e.pid, port: e.port })) : [];
    // The endpoint registry includes THIS server's own registration; a bridge
    // only contends with peers when some OTHER endpoint is registered.
    const otherEndpoints = endpoints.filter((e) => !(e.pid === process.pid && e.port === this.boundPort));
    const connected = this.isConnected;
    const preferredPort = this.regDir ? readPreferredPort(this.regDir) : "auto";
    const ready = connected;
    const directive = connected
      ? "Live editor is connected to this server; mutating tools edit the open GUI canvas."
      : otherEndpoints.length
        ? "This server is listening but the Aseprite bridge is attached to another endpoint (or still scanning). Call live_status with claim=true to switch the bridge to this server."
        : "No Aseprite bridge is attached to this server. Open the game-fx Aseprite GUI (bridge auto-connects) or run file-scoped tools in headless batch mode.";
    return {
      ready,
      backend: connected ? "live" : "batch",
      liveConnected: connected,
      boundPort: this.boundPort,
      preferredPort,
      endpoints,
      target: this.target ? this.target.name : null,
      extensionVersion: this.extensionVersion,
      directive,
      remediation: [
        "Ensure the MCP Unified Bridge extension is installed and enabled in Aseprite (token in __pref.lua).",
        "If multiple clients are open, claim=true asks the bridge to prefer this server's port.",
      ],
    };
  }

  reloadBridge(): Promise<ScriptResult> {
    if (!this.isConnected) return Promise.resolve({ ok: false, error: "LIVE_NOT_CONNECTED: bridge is not connected to this server." });
    return this.run(async () => {
      const out = await this.sendOp<{ reloading?: boolean }>("_reload", {});
      // Bridge will exit() and init() fresh; sprite ids may be reassigned.
      this.target = null;
      return { ok: true, data: out };
    }).catch((err) => ({ ok: false as const, error: (err as Error).message }));
  }

  // ---- autosave --------------------------------------------------------------

  private noteDirty(): void {
    if (!this.target) return;
    this.dirty.set(this.target.id, this.target.name);
    if (this.backupTimer) clearTimeout(this.backupTimer);
    this.backupTimer = setTimeout(() => {
      this.flushBackups().catch((err) => logDebug(`flushBackups timer error: ${(err as Error).message}`));
    }, AUTOSAVE_DELAY_MS);
    this.backupTimer.unref?.();
  }

  private async flushBackups(): Promise<void> {
    if (this.backupTimer) { clearTimeout(this.backupTimer); this.backupTimer = null; }
    if (this.flushing) {
      // Re-entry while a flush is in flight: the timer that led here is now
      // consumed, and this.dirty may hold entries noted after the running
      // flush took its snapshot. Chain a re-check so those entries still get
      // backed up instead of waiting for the next unrelated mutation.
      void this.flushing.then(() => {
        if (!this.flushing && this.dirty.size > 0 && !this.closed) {
          this.backupTimer = setTimeout(() => {
            this.backupTimer = null;
            this.flushBackups().catch((err) => logDebug(`flushBackups re-entry error: ${(err as Error).message}`));
          }, AUTOSAVE_DELAY_MS);
          this.backupTimer.unref?.();
        }
      });
      return this.flushing;
    }
    this.flushing = (async () => {
      const dir = this.opts.autosaveDir!;
      const keep = this.opts.autosaveKeep ?? 5;
      const days = this.opts.autosaveDays ?? 14;
      for (const [id, name] of [...this.dirty]) {
        if (!this.isConnected) break;
        const folder = name && name !== "Sprite" ? safeName(name) : `unsaved ${id}`;
        const full = join(dir, folder);
        await mkdir(full, { recursive: true });
        // Two mutating ops within the same second must not overwrite each other.
        const base = stamp();
        let path = join(full, `${base}.aseprite`);
        for (let seq = 1; existsSync(path); seq++) path = join(full, `${base}-${seq}.aseprite`);
        // Pass spriteId so the extension backs up THAT sprite specifically (not
        // whatever tab the artist switched to) and restores active tab after.
        const res = await this.run(() => this.sendOp<{ saved?: string; spriteId?: string }>("_backup", { path, spriteId: id })).catch((err) => {
          logDebug(`backup failed for ${id}: ${(err as Error).message}`);
          return null;
        });
        if (res?.saved && (!res.spriteId || res.spriteId === id)) {
          this.dirty.delete(id);
        }
      }
      await this.pruneBackups(keep, days);
    })().finally(() => { this.flushing = null; });
    return this.flushing;
  }

  private async pruneBackups(keep: number, days: number): Promise<void> {
    const dir = this.opts.autosaveDir!;
    const cutoff = Date.now() - days * 86400_000;
    let groups: string[] = [];
    try { groups = (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name); }
    catch { return; }
    for (const g of groups) {
      const full = join(dir, g);
      let files: string[] = [];
      try { files = (await readdir(full)).filter((f) => BACKUP_FILE.test(f)).sort(); } catch { continue; }
      const victims: string[] = [];
      for (let i = 0; i < files.length - keep; i++) victims.push(join(full, files[i]));
      for (const f of files) {
        try {
          if ((await stat(join(full, f))).mtimeMs < cutoff) victims.push(join(full, f));
        } catch { /* ignore */ }
      }
      for (const v of [...new Set(victims)]) await rm(v, { force: true }).catch(() => {});
    }
  }

  // ---- lifecycle ---------------------------------------------------------------

  async close(): Promise<void> {
    // Flush pending dirty backups while WS is still up, bounded to 1.5s so
    // shutdown never hangs on a stuck extension.
    if (this.opts.autosaveDir && this.dirty.size > 0 && this.isConnected) {
      await Promise.race([
        this.flushBackups().catch((err) => logDebug(`close flushBackups error: ${(err as Error).message}`)),
        new Promise<void>((resolve) => setTimeout(resolve, 1500)),
      ]);
    }
    this.closed = true;
    this.rejectAll("backend closed");
    if (this.backupTimer) clearTimeout(this.backupTimer);
    if (this.endpointTimer) clearInterval(this.endpointTimer);
    if (this.regDir && this.endpointPublished) {
      removeEndpointFile(this.regDir, process.pid, this.boundPort);
      clearPreferredIfMatches(this.boundPort, this.regDir);
    }
    for (const ws of this.wss.clients) ws.close(4000, "server shutting down");
    await new Promise<void>((resolve) => { try { this.wss.close(() => resolve()); } catch { resolve(); } });
    if (this.ownsBatch) await this.batch.close();
  }
}
