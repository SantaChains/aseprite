#!/usr/bin/env node
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { homedir } from "node:os";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { BatchBackend } from "./backend/batch.js";
import { LiveBackend } from "./backend/live.js";
import { BackendRouter } from "./backend/router.js";
import { detectAsepritePath, logDebug } from "./core/security.js";
import { startHttpServer } from "./http.js";
import { buildServer, notifyToolsChanged, VERSION } from "./server.js";
import { runCliCommand, updateInstalledBridgeToken } from "./cli-setup.js";
import { defaultRegistryDir } from "./core/registry.js";

const TOKEN_FILE = process.env.ASEPRITE_MCP_TOKEN_FILE?.trim() || join(homedir(), ".aseprite-mcp-unified", "token");
const HELP = `aseprite-mcp-unified ${VERSION}

  aseprite-mcp-unified               start the MCP server (stdio)
  aseprite-mcp-unified --http        start with StreamableHTTP transport (per-session, batch backend)
  aseprite-mcp-unified token         print the live-bridge pairing token
  aseprite-mcp-unified token --new   generate a new pairing token and sync installed bridge __pref.lua
  aseprite-mcp-unified setup --client workbuddy,zcode,minimax,cursor | --all | --print
                                     install/sync live bridge, seed permissions and write client config
  aseprite-mcp-unified doctor [--json]  diagnose bridge files, token, grants, endpoints and ports

Environment:
  ASEPRITE_PATH              Aseprite executable (required for batch mode)
  ASEPRITE_MCP_HTTP_PORT     HTTP transport port with --http (default 6290)
  ASEPRITE_MCP_PORT          live WebSocket port (default 9123)
  ASEPRITE_MCP_TOKEN         live pairing token (else token file)
  ASEPRITE_MCP_TOKEN_FILE    token file location (default ${TOKEN_FILE})
  ASEPRITE_MCP_AUTOSAVE      backup copies folder, or "off" (default under os tmp)
  ASEPRITE_MCP_AUTOSAVE_KEEP backup copies kept per sprite (default 5)
  ASEPRITE_MCP_AUTOSAVE_DAYS delete backup copies older than this (default 14)
  ASEPRITE_MCP_TIMEOUT       per-command timeout in ms (default 60000)
  ASEPRITE_MCP_WORKER=0      disable the persistent batch worker
  ASEPRITE_MCP_FORCE_BATCH=1 disable the live bridge entirely
  ASEPRITE_MCP_ALLOW_LUA=1   register the run_lua tool
  ASEPRITE_MCP_TOOLS         optional tool domains at start: "core" (default, core only),
                             "all", or a comma list of: quality fx slices transform tilemap scene text
                             advanced_export palette_ext anim_ext live_ext
  ASEPRITE_MCP_TOOLS_LOCK=1  never auto-enable hidden domains on call (strict lists)`;

async function token(renew: boolean): Promise<string> {
  const env = process.env.ASEPRITE_MCP_TOKEN?.trim();
  if (env && !renew) return env;
  try {
    const existing = (await readFile(TOKEN_FILE, "utf-8")).trim();
    if (existing && !renew) return existing;
  } catch { /* first run */ }
  const token = randomBytes(24).toString("hex");
  await mkdir(join(TOKEN_FILE, ".."), { recursive: true });
  await writeFile(TOKEN_FILE, token + "\n", { mode: 0o600 });
  await chmod(TOKEN_FILE, 0o600).catch(() => {});
  return token;
}

// Numeric env: NaN from garbage input would silently poison timeouts/ports.
function envInt(name: string, fallback: number): number {
  const n = Number(process.env[name] ?? fallback);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv[0] === "token") {
    const renew = argv.includes("--new");
    const t = await token(renew);
    let synced: string[] = [];
    if (renew) {
      try { synced = updateInstalledBridgeToken(t); } catch (err) {
        console.error(`Warning: could not update installed bridge __pref.lua: ${(err as Error).message}`);
      }
    }
    console.log(t);
    if (renew) {
      console.error(`New token written to ${TOKEN_FILE}.`);
      if (synced.length) {
        console.error(`Also updated bridge prefs: ${synced.join(", ")}`);
        console.error(`If Aseprite is currently running, RESTART it so in-memory prefs do not overwrite __pref.lua on exit (or paste the new token in File > MCP Unified Bridge...).`);
      } else {
        console.error(`No installed bridge __pref.lua found to update. Paste it into Aseprite (File > MCP Unified Bridge...).`);
      }
    } else {
      console.error(`Token file: ${TOKEN_FILE}`);
    }
    return;
  }
  if (argv[0] === "setup" || argv[0] === "doctor") {
    await runCliCommand(argv, VERSION);
    return;
  }
  if (argv[0] === "--help" || argv[0] === "-h") {
    console.log(HELP);
    return;
  }

  const aseprite = detectAsepritePath();
  // Fail fast with an actionable message: otherwise the first tool call dies
  // with a bare "spawn aseprite ENOENT" long after startup.
  if (!existsSync(aseprite)) {
    console.error(
      `Aseprite executable not found at "${aseprite}".\n` +
      `Set ASEPRITE_PATH to the full path of aseprite.exe, or put it on PATH.\n` +
      `Typical build locations: build-cli/bin/aseprite.exe, build-ui/bin/aseprite.exe.`,
    );
    process.exit(1);
  }
  const worker = process.env.ASEPRITE_MCP_WORKER !== "0";
  const timeoutMs = envInt("ASEPRITE_MCP_TIMEOUT", 60000);

  // --http: StreamableHTTP with one batch backend per MCP session. The live
  // bridge (a process-level WebSocket for the local editor) stays stdio-local.
  if (process.argv.includes("--http")) {
    const httpPort = envInt("ASEPRITE_MCP_HTTP_PORT", 6290);
    const httpHost = process.env.ASEPRITE_MCP_HTTP_HOST ?? "127.0.0.1";
    const nonLoopback = !/^(127\.0\.0\.1|localhost|\[::1\])$/i.test(httpHost);
    // Non-loopback binds are LAN-visible and must be token-protected.
    const authToken = await token(false);
    if (nonLoopback && !authToken) {
      console.error("ASEPRITE_MCP_HTTP_HOST is non-loopback but no auth token exists. Run `aseprite-mcp-unified token --new` first.");
      process.exit(1);
    }
    const httpServer = await startHttpServer({
      port: httpPort,
      host: httpHost,
      authToken: nonLoopback ? authToken : undefined,
      createBackend: () => new BatchBackend(aseprite, { worker, timeoutMs }),
      onLog: (m) => logDebug(m),
    });
    console.error(`[aseprite-mcp-unified ${VERSION}] pid=${process.pid} http=http://${httpHost}:${httpServer.port}/mcp worker=${worker} aseprite=${aseprite}`);
    const shutdown = async () => {
      await httpServer.close();
      process.exit(0);
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
    return;
  }

  const batch = new BatchBackend(aseprite, { worker, timeoutMs });

  const forceBatch = process.env.ASEPRITE_MCP_FORCE_BATCH === "1";
  let live: LiveBackend | null = null;
  let router: BackendRouter | null = null;
  let server: ReturnType<typeof buildServer> | null = null;

  if (!forceBatch) {
    const autosaveEnv = process.env.ASEPRITE_MCP_AUTOSAVE;
    const autosaveDir = autosaveEnv === "off" ? null : (autosaveEnv || join(tmpdir(), "aseprite-mcp-unified-backups"));
    const port = envInt("ASEPRITE_MCP_PORT", 9123);
    try {
      live = new LiveBackend({
        port,
        token: await token(false),
        timeoutMs,
        autosaveDir,
        autosaveKeep: envInt("ASEPRITE_MCP_AUTOSAVE_KEEP", 5),
        autosaveDays: envInt("ASEPRITE_MCP_AUTOSAVE_DAYS", 14),
        asepritePath: aseprite,
        batch,
        fallbackToEphemeral: process.env.ASEPRITE_MCP_PORT_STRICT !== "1",
        registryDir: process.env.ASEPRITE_MCP_REGISTRY_DIR || defaultRegistryDir(),
        onChange: () => { if (server && router) notifyToolsChanged(server); },
      });
      router = new BackendRouter(live, batch);
      // Bind now so an occupied port surfaces here, not as an unhandled
      // rejection on the first client connect.
      await live.ensureListening();
      logDebug(`live bridge listening on 127.0.0.1:${live.boundPort} (autosave: ${autosaveDir ?? "off"})`);
    } catch (err) {
      // Clients (WorkBuddy/Claude) spawn one server per session: a second
      // session must degrade to batch-only, not die on EADDRINUSE.
      logDebug(`live bridge unavailable (${(err as Error).message}); continuing batch-only`);
      live = null;
      router = null;
    }
  }

  const backend: BackendRouter | BatchBackend = router ?? batch;
  server = buildServer(backend);

  console.error(`[aseprite-mcp-unified ${VERSION}] pid=${process.pid} backend=${backend.kind} worker=${worker} aseprite=${aseprite}`);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  logDebug("connected via stdio");

  let shuttingDown = false;
  const shutdown = (reason: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logDebug(`shutting down (${reason})`);
    // Bounded shutdown: never hang on a stuck worker/ws close. Under Bun's
    // compiled runtime StdioServerTransport does not reliably fire onclose on
    // stdin EOF (verified: process outlived stdin close by >3s and kept 9123).
    const forceTimer = setTimeout(() => process.exit(0), 2500);
    void (async () => {
      try {
        await backend.close();
        await server!.close();
      } catch { /* best effort teardown */ }
      clearTimeout(forceTimer);
      process.exit(0);
    })();
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  server.onclose = () => { shutdown("server close"); };
  // Explicit stdin EOF hooks: client exit closes the pipe without a clean JSON-RPC close.
  process.stdin.on("end", () => shutdown("stdin EOF"));
  process.stdin.on("close", () => shutdown("stdin close"));
}

main().catch((err) => {
  console.error("[aseprite-mcp-unified] fatal:", err);
  process.exit(1);
});
