// Shared local discovery registry for live MCP endpoints (C1/C2).
// Every LiveBackend writes <home>/.aseprite-mcp-unified/endpoints/<pid>.json
// (no token inside; token stays in ~/.aseprite-mcp-unified/token and bridge prefs).
// Multiple harness-spawned MCP servers can then coexist: the bridge discovers
// all live servers and fails over or switches to a preferred port on demand.
// Protocol notes shared with extension/main.lua: the bridge heartbeats its own
// entry every few seconds and treats entries fresh within 45s; this side uses a
// 30s freshness window (listLiveEndpoints maxAgeMs) plus isPidAlive, so the
// server is strictly stricter than the bridge by design.

import { homedir } from "node:os";
import { join } from "node:path";
import { mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { logDebug } from "./security.js";

// Single source for the default live WebSocket port. Keep in sync with the
// ASEPRITE_MCP_PORT documentation in index.ts and extension/main.lua DEFAULT_PORT.
export const DEFAULT_LIVE_PORT = 9123;

export interface LiveEndpoint {
  v: 1;
  pid: number;
  port: number;
  startedAt: number;
  heartbeatAt: number;
  version?: string;
}

export function defaultHomeDir(): string {
  return join(homedir(), ".aseprite-mcp-unified");
}

export function defaultRegistryDir(): string {
  return join(defaultHomeDir(), "endpoints");
}

export function registryDir(override?: string): string {
  return override || process.env.ASEPRITE_MCP_REGISTRY_DIR || join(defaultHomeDir(), "endpoints");
}

function preferredFile(dir: string): string {
  return join(dir, "..", "preferred");
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}

export function writeEndpointFile(dir: string, ep: LiveEndpoint): void {
  try {
    mkdirSync(dir, { recursive: true });
    // Key by pid+port so two LiveBackend instances in one process never clobber each other.
    writeFileSync(join(dir, `${ep.pid}-${ep.port}.json`), JSON.stringify(ep));
  } catch (err) {
    logDebug(`writeEndpointFile failed: ${(err as Error).message}`);
  }
}

export function removeEndpointFile(dir: string, pid: number, port?: number): void {
  try {
    if (port !== undefined) {
      rmSync(join(dir, `${pid}-${port}.json`), { force: true });
      return;
    }
    rmSync(join(dir, `${pid}.json`), { force: true }); // legacy name
    for (const f of readdirSync(dir)) {
      if (f.startsWith(`${pid}-`) && f.endsWith(".json")) rmSync(join(dir, f), { force: true });
    }
  } catch { /* ignore */ }
}

export function listLiveEndpoints(dir = registryDir(), maxAgeMs = 30_000): LiveEndpoint[] {
  let names: string[] = [];
  try { names = readdirSync(dir).filter((f) => f.endsWith(".json")); } catch { return []; }
  const now = Date.now();
  const out: LiveEndpoint[] = [];
  for (const name of names) {
    const full = join(dir, name);
    let ep: LiveEndpoint | null = null;
    try {
      const raw = JSON.parse(readFileSync(full, "utf8")) as LiveEndpoint;
      if (raw && raw.v === 1 && typeof raw.port === "number" && raw.port >= 1024 && raw.port <= 65535
          && typeof raw.heartbeatAt === "number" && isPidAlive(raw.pid)) {
        ep = raw;
      }
    } catch { /* partial write or bad json */ }
    if (ep && now - ep.heartbeatAt <= maxAgeMs) {
      out.push(ep);
    } else if (!ep) {
      // Prune stale files for dead processes so Lua bridge never sees them
      // either. Entries whose process is alive but heartbeat lapsed stay on
      // disk (the bridge keeps refreshing them; pruning here would race it).
      try { rmSync(full, { force: true }); } catch { /* ignore */ }
    }
  }
  return out.sort((a, b) => (a.port === DEFAULT_LIVE_PORT ? -1 : b.port === DEFAULT_LIVE_PORT ? 1 : b.heartbeatAt - a.heartbeatAt));
}

export function readPreferredPort(dir = registryDir()): number | "auto" {
  try {
    const s = readFileSync(preferredFile(dir), "utf8").trim();
    if (s === "auto" || s === "") return "auto";
    const n = Number(s);
    return Number.isInteger(n) && n >= 1024 && n <= 65535 ? n : "auto";
  } catch { return "auto"; }
}

export function writePreferredPort(port: number | "auto", dir = registryDir()): void {
  try {
    mkdirSync(join(dir, ".."), { recursive: true });
    writeFileSync(preferredFile(dir), String(port));
  } catch (err) {
    logDebug(`writePreferredPort failed: ${(err as Error).message}`);
  }
}

// Only reset preferred back to "auto" if it still points at this server.
export function clearPreferredIfMatches(port: number, dir = registryDir()): void {
  if (readPreferredPort(dir) === port) writePreferredPort("auto", dir);
}
