// Self-service setup & doctor for any MCP harness (C4).
// Lets an agent install/verify the live bridge, seed script-access grants,
// and write its own MCP client config entry with one command:
//   aseprite-mcp.exe setup --client workbuddy,zcode,minimax,cursor | --all | --print
//   aseprite-mcp.exe doctor [--json]

import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, mkdirSync, copyFileSync, cpSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import net from "node:net";
import { DEFAULT_LIVE_PORT, listLiveEndpoints } from "./core/registry.js";
import { detectAsepritePath } from "./core/security.js";
import { getOrCreateToken, tokenFilePath } from "./core/token.js";

const BRIDGE_NAME = "aseprite-mcp-unified-bridge";
const BRIDGE_FILES = ["main.lua", "sha256.lua", "package.json"] as const;

interface ClientSpec { label: string; path: string; keys: string[]; name: string; extra?: Record<string, unknown> }

function clientSpecs(cursorDir?: string): Record<string, ClientSpec> {
  const home = homedir();
  return {
    workbuddy: { label: "WorkBuddy", path: join(home, ".workbuddy", "mcp.json"), keys: ["mcpServers"], name: "aseprite" },
    zcode: { label: "ZCode", path: join(home, ".zcode", "cli", "config.json"), keys: ["mcp", "servers"], name: "aseprite" },
    minimax: { label: "MiniMax Code", path: join(home, ".minimax", "mcp.json"), keys: ["mcpServers"], name: "aseprite-unified", extra: { enabled: true, configured: true, builtin: false } },
    cursor: { label: "Cursor", path: join(cursorDir || process.cwd(), ".cursor", "mcp.json"), keys: ["mcpServers"], name: "aseprite" },
    // Doubao's personal connector is cloud-managed; its local path is documented
    // by printing config via --print (see doubaowork_mcp_connector.md).
  };
}

function sha1(s: string): string {
  return createHash("sha1").update(s, "utf8").digest("hex");
}

function sha256File(p: string): string | null {
  try { return createHash("sha256").update(readFileSync(p)).digest("hex"); } catch { return null; }
}

export function findBridgeSourceDir(): string | null {
  const candidates = [
    process.env.ASEPRITE_MCP_EXTENSION_SRC,
    join(dirname(process.execPath), "extension"),
    resolve(dirname(fileURLToPath(import.meta.url)), "..", "extension"),
    resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "extension"),
    join(process.cwd(), "extension"),
  ].filter((x): x is string => Boolean(x));
  for (const dir of candidates) {
    try {
      const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
      if (pkg.name === BRIDGE_NAME) return dir;
    } catch { /* keep looking */ }
  }
  return null;
}

// Mirrors C++ App::isPortable() (bin/aseprite.ini exists next to exe) and
// ResourceFinder::includeUserDir (ASEPRITE_USER_FOLDER > portable bin > %APPDATA%/Aseprite).
export function resolveAsepriteUserDir(asepriteExe: string): { userDir: string; portable: boolean; iniPath: string } {
  const exeDir = dirname(asepriteExe);
  if (process.env.ASEPRITE_USER_FOLDER) {
    const u = process.env.ASEPRITE_USER_FOLDER;
    return { userDir: u, portable: true, iniPath: join(u, "aseprite.ini") };
  }
  const localIni = join(exeDir, "aseprite.ini");
  if (existsSync(localIni)) return { userDir: exeDir, portable: true, iniPath: localIni };
  const roaming = process.env.APPDATA || join(homedir(), "AppData", "Roaming");
  const userDir = join(roaming, "Aseprite");
  return { userDir, portable: false, iniPath: join(userDir, "aseprite.ini") };
}

// B18: update fields inside an existing __pref.lua `return { ... }` table IN PLACE
// so extra user preferences (pinPort, autoDiscover, _autoconnect, ...) are never lost.
function setLuaTableField(tableLua: string, key: string, valueLua: string): string {
  const fieldRe = new RegExp(`\\b${key}\\s*=\\s*(?:"(?:[^"\\\\]|\\\\.)*"|[^,}\\n]+)`);
  if (fieldRe.test(tableLua)) return tableLua.replace(fieldRe, `${key}=${valueLua}`);
  return tableLua.replace(/return\s*\{/, (m) => `${m}${key}=${valueLua}, `);
}

export function renderBridgePref(
  existingRaw: string | null,
  token: string,
  overrides?: { port?: number; allowLua?: boolean },
): string {
  const raw = (existingRaw ?? "").trim();
  let out = /return\s*\{/.test(raw) ? raw : `return {port=9123,allowLua=false}`;
  out = setLuaTableField(out, "token", `"${token}"`);
  if (overrides?.port !== undefined) out = setLuaTableField(out, "port", String(overrides.port));
  if (overrides?.allowLua !== undefined) out = setLuaTableField(out, "allowLua", overrides.allowLua ? "true" : "false");
  return out.endsWith("\n") ? out : out + "\n";
}

// Sync a rotated token into installed bridge extension __pref.lua files.
// Returns the list of __pref.lua paths actually updated.
// Caveat: a running Aseprite writes in-memory plugin.preferences back on exit,
// so callers must tell the user to restart Aseprite (or re-paste in dialog).
export function updateInstalledBridgeToken(newToken: string, asepriteExe?: string): string[] {
  const dirs = new Set<string>();
  let exe: string | null = null;
  try { exe = asepriteExe || detectAsepritePath(); } catch { exe = asepriteExe || null; }
  if (exe) {
    const { userDir } = resolveAsepriteUserDir(exe);
    dirs.add(join(userDir, "extensions", BRIDGE_NAME));
    dirs.add(join(userDir, "data", "extensions", BRIDGE_NAME));
  }
  if (process.env.ASEPRITE_USER_FOLDER) {
    dirs.add(join(process.env.ASEPRITE_USER_FOLDER, "extensions", BRIDGE_NAME));
  }
  const updated: string[] = [];
  for (const dir of dirs) {
    const pf = join(dir, "__pref.lua");
    if (!existsSync(pf)) continue; // never invent prefs in non-installed dirs
    const prev = readFileSync(pf, "utf8");
    writeFileSync(pf, renderBridgePref(prev, newToken), "utf8");
    updated.push(pf);
  }
  return updated;
}

async function ensureToken(): Promise<{ token: string; tokenFile: string }> {
  return { token: await getOrCreateToken(false), tokenFile: tokenFilePath() };
}

// Seed [script_access] so even unmodified upstream Aseprite grants Full(31)
// to main.lua (native backslash path) and legacy "=op" chunks without dialogs.
export function seedScriptAccess(iniPath: string, bridgeMainLuaPath: string): { added: string[]; reEnabled: boolean } {
  const nativePath = process.platform === "win32" ? bridgeMainLuaPath.replace(/\//g, "\\") : bridgeMainLuaPath;
  const keys = [sha1(nativePath), sha1("=op")];
  const text = existsSync(iniPath) ? readFileSync(iniPath, "utf8").replace(/^\uFEFF/, "") : "";
  const lines = text ? text.split(/\r?\n/) : [];
  const added: string[] = [];
  const secIdx = lines.findIndex((l) => l.trim() === "[script_access]");
  const writeKey = (k: string, at: number) => {
    if (lines.some((l) => new RegExp(`^\\s*${k}\\s*=`).test(l))) return;
    lines.splice(at, 0, `${k} = 31`);
    added.push(k);
  };
  if (secIdx !== -1) {
    // Find end of section; insert sequentially so skipped existing keys never shift
    // subsequent keys past the section boundary.
    let end = secIdx + 1;
    while (end < lines.length && !lines[end].trim().startsWith("[")) end++;
    let insertAt = end;
    for (const k of keys) {
      const before = lines.length;
      writeKey(k, insertAt);
      if (lines.length > before) insertAt++;
    }
  } else {
    if (lines.length && lines[lines.length - 1] !== "") lines.push("");
    lines.push("[script_access]", ...keys.map((k) => `${k} = 31`), "");
  }
  // Ensure bridge extension is not explicitly disabled in [extensions]
  const extName = BRIDGE_NAME;
  const extSecIdx = lines.findIndex((l) => l.trim() === "[extensions]");
  let reEnabled = false;
  if (extSecIdx !== -1) {
    let end = extSecIdx + 1;
    while (end < lines.length && !lines[end].trim().startsWith("[")) end++;
    const rowRe = new RegExp(`^\\s*${extName}\\s*=\\s*(.+)$`);
    for (let i = extSecIdx + 1; i < end; i++) {
      const m = lines[i].match(rowRe);
      if (m && m[1].trim().toLowerCase() === "false") {
        lines[i] = `${extName} = true`;
        reEnabled = true;
      }
    }
  } else {
    if (lines.length && lines[lines.length - 1] !== "") lines.push("");
    lines.push("[extensions]", `${extName} = true`, "");
    reEnabled = true;
  }
  if (added.length || reEnabled) {
    mkdirSync(dirname(iniPath), { recursive: true });
    writeFileSync(iniPath, lines.join("\r\n"));
  }
  return { added, reEnabled };
}

function findDuplicateBridges(userDir: string): Array<{ dir: string; pkgName: string }> {
  const roots = [join(userDir, "extensions"), join(userDir, "data", "extensions")];
  const found: Array<{ dir: string; pkgName: string }> = [];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const sub of readdirSync(root)) {
      const pkg = join(root, sub, "package.json");
      if (!existsSync(pkg)) continue;
      try {
        const name = JSON.parse(readFileSync(pkg, "utf8")).name;
        if (name === BRIDGE_NAME) found.push({ dir: join(root, sub), pkgName: name });
      } catch { /* ignore */ }
    }
  }
  return found;
}

function checkPort(port: number, timeoutMs = 800): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host: "127.0.0.1", port });
    const done = (ok: boolean) => { sock.destroy(); resolve(ok); };
    sock.setTimeout(timeoutMs, () => done(false));
    sock.once("connect", () => done(true));
    sock.once("error", () => done(false));
  });
}

export async function runCliCommand(argv: string[], version: string): Promise<void> {
  const cmd = argv[0];
  const has = (f: string) => argv.includes(f);
  const argVal = (flag: string): string | undefined => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const asepriteExe = argVal("--aseprite") || process.env.ASEPRITE_PATH || detectAsepritePath();

  if (cmd === "doctor") {
    const { userDir, portable, iniPath } = resolveAsepriteUserDir(asepriteExe);
    const srcDir = findBridgeSourceDir();
    const dstDir = join(userDir, "extensions", BRIDGE_NAME);
    const { token } = await ensureToken();
    const iniText = existsSync(iniPath) ? readFileSync(iniPath, "utf8") : "";
    const mainKey = sha1(join(dstDir, "main.lua"));
    const mismatched = BRIDGE_FILES.filter((f) => sha256File(join(srcDir ?? "__none__", f)) !== sha256File(join(dstDir, f)));
    const dupes = findDuplicateBridges(userDir);
    const endpoints = listLiveEndpoints();
    const port9123Open = await checkPort(DEFAULT_LIVE_PORT);
    const port9124Open = await checkPort(9124);
    const prefsRaw = existsSync(join(dstDir, "__pref.lua")) ? readFileSync(join(dstDir, "__pref.lua"), "utf8") : "";
    const report = {
      version,
      asepriteExe,
      asepriteExists: existsSync(asepriteExe),
      userDir,
      portable,
      iniPath,
      sourceBridgeDir: srcDir,
      installedBridgeDir: dstDir,
      bridgeFilesInSync: mismatched.length === 0,
      mismatchedFiles: mismatched,
      prefPort: Number(prefsRaw.match(/port\s*=\s*(\d+)/)?.[1] ?? 0) || null,
      prefTokenMatches: prefsRaw.includes(token),
      iniScriptAccessGranted: iniText.includes(`${mainKey} = 31`) || new RegExp(`${mainKey}\\s*=\\s*31`).test(iniText),
      duplicateBridgeCopies: dupes,
      endpointsFromRegistry: endpoints.map((e) => ({ pid: e.pid, port: e.port })),
      tcpPort9123Open: port9123Open,
      tcpPort9124Open: port9124Open,
      ok: existsSync(asepriteExe) && mismatched.length === 0 && prefsRaw.includes(token) && dupes.length <= 1,
    };
    if (has("--json")) console.log(JSON.stringify(report, null, 2));
    else {
      console.log(`game-fx / aseprite-mcp-unified doctor (${version})`);
      for (const [k, v] of Object.entries(report)) console.log(`  ${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`);
      if (!report.ok) console.log("  hint: run `aseprite-mcp.exe setup` to sync bridge files, token and permissions.");
    }
    process.exitCode = report.ok ? 0 : 1;
    return;
  }

  if (cmd === "setup") {
    const { userDir, portable, iniPath } = resolveAsepriteUserDir(asepriteExe);
    const srcDir = findBridgeSourceDir();
    if (!srcDir) {
      console.error("Cannot locate bridge source directory (extension/package.json). Set ASEPRITE_MCP_EXTENSION_SRC.");
      process.exitCode = 1;
      return;
    }
    const dstDir = join(userDir, "extensions", BRIDGE_NAME);
    mkdirSync(dstDir, { recursive: true });
    for (const f of BRIDGE_FILES) cpSync(join(srcDir, f), join(dstDir, f), { force: true });

    const { token } = await ensureToken();
    const prefPath = join(dstDir, "__pref.lua");
    const oldPref = existsSync(prefPath) ? readFileSync(prefPath, "utf8") : "";
    const allowLua = /allowLua\s*=\s*true/.test(oldPref);
    writeFileSync(prefPath, renderBridgePref(oldPref, token, { port: DEFAULT_LIVE_PORT, allowLua }));
    const seeded = seedScriptAccess(iniPath, join(dstDir, "main.lua"));

    const clientsOut: Record<string, unknown> = {};
    const cursorDir = argVal("--cursor-dir");
    const specs = clientSpecs(cursorDir);
    const targets = has("--all") ? Object.keys(specs) : (argVal("--client")?.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean) ?? []);
    // Under Bun --compile process.execPath is aseprite-mcp.exe itself; under plain
    // `node dist/index.js` we must pass dist/index.js as argv[1] to node.exe.
    // node/bun interpreters need the entry script as argv[1]; a compiled
    // aseprite-mcp(.exe) self-contained binary does not.
    const isRuntime = /(^|[\\/])(node|bun)(\.exe)?$/i.test(process.execPath);
    const here = dirname(fileURLToPath(import.meta.url));
    const entryJs = resolve(here, "index.js");
    const entryTs = resolve(here, "index.ts");
    const scriptArg = existsSync(entryJs) ? entryJs : entryTs;
    const serverEntry = {
      type: "stdio",
      command: process.execPath,
      args: isRuntime ? [scriptArg] : [],
      env: { ASEPRITE_PATH: asepriteExe, ASEPRITE_MCP_TOOLS: "core" },
    };
    if (has("--print")) {
      console.log(JSON.stringify({ mcpServers: { aseprite: serverEntry } }, null, 2));
    }
    for (const t of targets) {
      const spec = specs[t];
      if (!spec) { clientsOut[t] = { error: `unknown client '${t}' (supported: ${Object.keys(specs).join(", ")})` }; continue; }
      let jsonObj: Record<string, any> = {};
      if (existsSync(spec.path)) {
        const rawCfg = readFileSync(spec.path, "utf8");
        try {
          jsonObj = JSON.parse(rawCfg);
        } catch (err) {
          // NEVER wipe a config with syntax errors (or JSONC comments) to {}:
          // that would silently delete every other MCP server the user has.
          clientsOut[t] = { error: `skipped ${spec.path}: invalid JSON (${(err as Error).message}); file left untouched` };
          continue;
        }
        if (!jsonObj || typeof jsonObj !== "object" || Array.isArray(jsonObj)) {
          clientsOut[t] = { error: `skipped ${spec.path}: top-level JSON value is not an object; file left untouched` };
          continue;
        }
        const stamp = new Date().toISOString().replace(/[:T]/g, "").slice(0, 14);
        copyFileSync(spec.path, `${spec.path}.bak-${stamp}`);
      }
      let cur: Record<string, any> = jsonObj;
      for (let i = 0; i < spec.keys.length - 1; i++) {
        const k = spec.keys[i];
        cur[k] = cur[k] && typeof cur[k] === "object" ? cur[k] : {};
        cur = cur[k];
      }
      const leaf = spec.keys[spec.keys.length - 1];
      cur[leaf] = cur[leaf] && typeof cur[leaf] === "object" ? cur[leaf] : {};
      const prev = cur[leaf][spec.name] && typeof cur[leaf][spec.name] === "object" ? cur[leaf][spec.name] : {};
      cur[leaf][spec.name] = {
        ...(spec.extra ?? {}),
        ...prev,
        ...(spec.extra ? { enabled: true, configured: true, builtin: false } : {}),
        type: "stdio",
        command: serverEntry.command,
        args: serverEntry.args,
        env: { ...(prev.env ?? {}), ...serverEntry.env },
      };
      mkdirSync(dirname(spec.path), { recursive: true });
      writeFileSync(spec.path, JSON.stringify(jsonObj, null, 2) + "\n");
      clientsOut[t] = { updated: spec.path, name: spec.name };
    }

    console.log(JSON.stringify({
      setup: "ok",
      userDir,
      portable,
      bridgeInstalledTo: dstDir,
      iniPath,
      scriptAccessKeysAdded: seeded.added.length,
      bridgeReEnabledInIni: seeded.reEnabled,
      clients: clientsOut,
      next: "Open Aseprite (extension auto-connects) and reconnect/reload MCP in the chosen client. Use `doctor` to verify.",
    }, null, 2));
    return;
  }
}
