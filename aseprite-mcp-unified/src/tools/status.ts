import { z } from "zod";
import { existsSync, mkdirSync, copyFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { fail, json, type ToolDef } from "./registry.js";
import { findBridgeSourceDir, resolveAsepriteUserDir } from "../cli-setup.js";

// Report which code this running MCP process is actually executing: the #1
// cause of "I rebuilt dist but nothing changed" is an old long-lived server
// process or an unrebuilt exe locked by a client connector.
function runtimeBuildInfo(): Record<string, unknown> {
  const entry = process.argv[1] ? resolve(process.argv[1]) : "";
  let entryMtimeMs: number | null = null;
  let entrySize: number | null = null;
  try {
    if (entry && existsSync(entry)) {
      const st = statSync(entry);
      entryMtimeMs = st.mtimeMs;
      entrySize = st.size;
    }
  } catch { /* ignore */ }
  const selfPath = fileURLToPath(import.meta.url);
  const info: Record<string, unknown> = {
    pid: process.pid,
    runtime: (process.versions as Record<string, string | undefined>).bun ? "bun" : "node",
    nodeVersion: process.version,
    entry,
    entryMtimeMs,
    entrySize,
    moduleFile: selfPath,
    startedAt: new Date(Date.now() - Math.round(process.uptime() * 1000)).toISOString(),
    uptimeSec: Math.round(process.uptime()),
  };
  if ((process.versions as Record<string, string | undefined>).bun) {
    info.bunVersion = process.versions.bun;
  }
  return info;
}

// live_status is intentionally always visible (no domain, no capability gate):
// it is the universal entry point for any agent/harness to diagnose why live
// drawing is or is not attached, and to claim bridge focus onto this server.
export const statusTools: ToolDef[] = [
  {
    name: "live_status",
    description:
      "Check live-editor bridge status for THIS server (connected, port, known endpoints, target sprite). " +
      "Pass claim=true to ask the Aseprite bridge to switch to this server when multiple clients are open.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      claim: z.boolean().default(false).describe("Ask the bridge to prefer and connect to this server's live port"),
    },
    handler: async (args, ctx) => {
      if (typeof ctx.backend.liveStatus === "function") {
        const out = await ctx.backend.liveStatus({ claim: args.claim });
        return json({ ...out, runtime: runtimeBuildInfo() });
      }
      // Pure batch backend (e.g. tests or HTTP batch-only): still report endpoints
      // from the shared registry so agents get actionable diagnostics.
      return json({
        ready: false,
        runtime: runtimeBuildInfo(),
        backend: ctx.backend.kind,
        liveConnected: false,
        directive: "This MCP session runs the headless batch backend only (edits files on disk, not an open GUI canvas).",
        remediation: [
          "Start Aseprite GUI with the MCP Unified Bridge extension enabled.",
          "Ensure ASEPRITE_MCP_FORCE_BATCH is not 1 and reconnect this client if 9123 was not occupied.",
        ],
      });
    },
  },
  {
    name: "reload_bridge",
    domain: "live_ext",
    description:
      "Hot-reload the MCP Unified Bridge Lua code inside the running Aseprite editor without restarting Aseprite. " +
      "The bridge disconnects, reloads main.lua in memory and reconnects automatically (~1-2s). " +
      "Set syncFromRepo=true to copy extension/*.lua from this project into the installed bridge folder first.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      syncFromRepo: z.boolean().default(false).describe("Copy main.lua/sha256.lua/package.json from source into installed bridge folders before reloading"),
    },
    handler: async (args, ctx) => {
      if (typeof ctx.backend.reloadBridge !== "function") {
        return fail("reload_bridge requires a live-connected server (BackendRouter).", ["Open Aseprite with the MCP Unified Bridge extension and call live_status."]);
      }
      let syncedTo: string[] = [];
      if (args.syncFromRepo) {
        const src = findBridgeSourceDir();
        if (!src) return fail("Cannot find bridge source extension/ directory to sync from.");
        const candidates: string[] = [];
        const { userDir } = resolveAsepriteUserDir(process.env.ASEPRITE_PATH || "aseprite.exe");
        candidates.push(join(userDir, "extensions", "aseprite-mcp-unified-bridge"));
        const roaming = process.env.APPDATA || join(homedir(), "AppData", "Roaming");
        candidates.push(join(roaming, "Aseprite", "extensions", "aseprite-mcp-unified-bridge"));
        // Also sync repo build-ui portable bridge when present next to exe.
        const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
        candidates.push(join(repoRoot, "build-ui", "bin", "extensions", "aseprite-mcp-unified-bridge"));
        for (const dir of [...new Set(candidates)]) {
          if (!existsSync(dir)) continue;
          try {
            mkdirSync(dir, { recursive: true });
            for (const f of ["main.lua", "sha256.lua", "package.json"]) {
              if (existsSync(join(src, f))) copyFileSync(join(src, f), join(dir, f));
            }
            syncedTo.push(dir);
          } catch (err) {
            return fail(`Failed to sync bridge files into ${dir}: ${(err as Error).message}`);
          }
        }
        if (!syncedTo.length) return fail("No installed bridge folder exists yet to sync into.", ["Run `aseprite-mcp.exe setup` first to install the bridge."]);
      }
      const r = await ctx.backend.reloadBridge();
      if (!r.ok) {
        const msg = r.error ?? "bridge reload failed";
        return fail(msg.includes("Unknown command") || msg.includes("_reload")
          ? `${msg} — the installed bridge is older than 0.2.0; run with syncFromRepo=true and restart Aseprite once.`
          : msg);
      }
      return json({ reloaded: true, syncedTo, ...(r.data as Record<string, unknown>) });
    },
  },
];
