// StreamableHTTP transport with true per-session isolation: one transport +
// one MCP server + one batch backend per Mcp-Session-Id. (The shared-transport
// mistake of ts-mcp is exactly what this avoids - see MCP-DESIGN §3.1.8.)
// Local service: bind 127.0.0.1 only; live bridge stays stdio-local.

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { buildServer } from "./server.js";
import type { Backend } from "./backend/types.js";

export interface HttpServerOptions {
  port: number;
  /** One backend per MCP session (typically a BatchBackend worker). */
  createBackend: () => Backend;
  onLog?: (msg: string) => void;
  /** Bind address; defaults to loopback. Non-loopback binds require authToken. */
  host?: string;
  /** When set, every request must carry it via Authorization: Bearer or x-mcp-token. */
  authToken?: string;
}

interface Session {
  transport: StreamableHTTPServerTransport;
  server: ReturnType<typeof buildServer>;
  backend: Backend;
  lastSeen: number;
}

// Safety valves for the local server: crash-leaked sessions would otherwise
// keep their per-session Aseprite workers alive forever, and unbounded bodies
// let any local process pin memory.
const MAX_SESSIONS = 16;
const SESSION_IDLE_MS = 10 * 60 * 1000;
const MAX_BODY_BYTES = 10 * 1024 * 1024;

export function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h === "::1") return true;
  const v4 = h.startsWith("::ffff:") ? h.slice(7) : h;
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(v4);
}

// Collect Buffer chunks (not string concatenation per chunk, which corrupts
// multi-byte UTF-8 characters split across TCP packets). On overflow stop
// buffering further data (memory stays bounded) and reject at end-of-stream
// WITHOUT destroying the socket so the caller can still deliver HTTP 413.
function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooBig = false;
    req.on("data", (c: Buffer | string) => {
      const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
      size += buf.length;
      if (size > MAX_BODY_BYTES) {
        tooBig = true;
        chunks.length = 0;
        return;
      }
      if (!tooBig) chunks.push(buf);
    });
    req.on("end", () => {
      if (tooBig) reject(new Error("body too large"));
      else resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("aborted", () => reject(new Error("request aborted")));
    req.on("error", reject);
  });
}

function rpcError(res: ServerResponse, status: number, jsonRpcCode: number, message: string): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: jsonRpcCode, message }, id: null }));
}

export async function startHttpServer(opts: HttpServerOptions): Promise<{ port: number; sessionCount(): number; close(): Promise<void> }> {
  const sessions = new Map<string, Session>();
  const log = opts.onLog ?? (() => {});
  const host = opts.host ?? "127.0.0.1";
  // Token is mandatory whenever the bind is not loopback: a LAN-visible MCP
  // endpoint without auth would let anyone drive the editor.
  const requireToken = !isLoopbackHost(host);
  if (requireToken && !opts.authToken) {
    throw new Error(`Non-loopback host "${host}" requires an auth token`);
  }

  async function closeSession(id: string): Promise<void> {
    if (!id) return;
    const s = sessions.get(id);
    if (!s) return;
    sessions.delete(id);
    await s.backend.close().catch(() => {});
    await s.server.close().catch(() => {});
    await s.transport.close().catch(() => {});
    log(`session ${id.slice(0, 8)} closed (${sessions.size} active)`);
  }

  // Constant-time token comparison (length is public; contents are not).
  const tokenMatches = (provided: string, expected: string): boolean => {
    const a = Buffer.from(provided, "utf8");
    const b = Buffer.from(expected, "utf8");
    return a.length === b.length && timingSafeEqual(a, b);
  };

  const httpServer: Server = createServer(async (req, res) => {
    const sessionId = req.headers["mcp-session-id"] as string | undefined;
    try {
      if (opts.authToken) {
        const provided = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "") || String(req.headers["x-mcp-token"] ?? "");
        if (!tokenMatches(provided, opts.authToken)) {
          return rpcError(res, 401, -32000, "Missing or invalid auth token");
        }
      }
      // Local-only server: block cross-origin browser requests (DNS rebinding /
      // simple-request drive-by) regardless of method; the MCP SDK only gates
      // POST server-side, so GET (SSE) and DELETE need the same guard.
      const origin = req.headers.origin;
      if (origin) {
        let originHost = "";
        try { originHost = new URL(origin).hostname; } catch { /* malformed origin */ }
        if (!isLoopbackHost(originHost)) {
          return rpcError(res, 403, -32000, "Cross-origin requests are not allowed");
        }
      }
      if (req.method === "POST") {
        if (!String(req.headers["content-type"] ?? "").toLowerCase().includes("application/json")) {
          return rpcError(res, 415, -32000, "Content-Type must be application/json");
        }
        let bodyText: string;
        try {
          bodyText = await readBody(req);
        } catch {
          return rpcError(res, 413, -32600, "Request body too large");
        }
        let body: unknown;
        try {
          body = JSON.parse(bodyText);
        } catch {
          return rpcError(res, 400, -32700, "Parse error");
        }
        const method = body && typeof body === "object" ? (body as { method?: string }).method : undefined;
        let session = sessionId ? sessions.get(sessionId) : undefined;
        if (session) session.lastSeen = Date.now();
        if (!session) {
          if (method !== "initialize") {
            return rpcError(res, sessionId ? 404 : 400, sessionId ? -32001 : -32000, sessionId ? "Session not found" : "Missing Mcp-Session-Id (initialize first)");
          }
          if (sessions.size >= MAX_SESSIONS) {
            return rpcError(res, 503, -32000, "Too many sessions");
          }
          const backend = opts.createBackend();
          const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID() });
          const server = buildServer(backend);
          // Closed during initialize handling would otherwise leak the backend:
          // onclose fires before the session ever lands in the map.
          let dead = false;
          transport.onclose = () => {
            dead = true;
            void closeSession(transport.sessionId ?? "");
          };
          await server.connect(transport);
          session = { transport, server, backend, lastSeen: Date.now() };
          // The transport assigns its session id while handling initialize.
          try {
            await session.transport.handleRequest(req, res, body);
          } catch (err) {
            // The session never entered the map and transport.onclose ->
            // closeSession cannot find it there, so dispose it here or the
            // per-session Aseprite worker leaks until process exit.
            await backend.close().catch(() => {});
            await transport.close().catch(() => {});
            throw err;
          }
          const id = transport.sessionId;
          if (dead) {
            await backend.close().catch(() => {});
          } else if (id) {
            sessions.set(id, session);
            log(`session ${id.slice(0, 8)} opened (${sessions.size} active)`);
          } else {
            void backend.close();
          }
          return;
        }
        await session.transport.handleRequest(req, res, body);
        return;
      }
      if (req.method === "GET" || req.method === "DELETE") {
        if (!sessionId) return rpcError(res, 400, -32000, "Missing Mcp-Session-Id");
        const session = sessions.get(sessionId);
        if (!session) return rpcError(res, 404, -32001, "Session not found");
        session.lastSeen = Date.now();
        await session.transport.handleRequest(req, res);
        return;
      }
      rpcError(res, 405, -32600, "Method not allowed");
    } catch (err) {
      log(`request error: ${(err as Error).message}`);
      if (!res.headersSent) rpcError(res, 500, -32603, "Internal error");
      else res.end();
    }
  });

  // Reap sessions whose client crashed without DELETE: they hold one Aseprite
  // worker each.
  const sweeper = setInterval(() => {
    const now = Date.now();
    for (const [id, s] of sessions) {
      if (now - s.lastSeen > SESSION_IDLE_MS) void closeSession(id);
    }
  }, 60 * 1000);
  sweeper.unref();

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(opts.port, host, resolve);
  });
  const address = httpServer.address();
  const port = typeof address === "object" && address ? address.port : opts.port;

  return {
    port,
    sessionCount: () => sessions.size,
    close: async () => {
      clearInterval(sweeper);
      for (const id of [...sessions.keys()]) await closeSession(id);
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 2000);
        timer.unref?.();
        httpServer.close(() => { clearTimeout(timer); resolve(); });
        // Drop keep-alive sockets that would otherwise prevent server.close().
        httpServer.closeAllConnections();
      });
    },
  };
}
