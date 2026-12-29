import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { allTools } from "../../src/server.js";
import { innerScript } from "../../src/lua/snippets.js";
import { luaProbeVariants } from "../helpers/lua-probe.js";

// Guards against "mock unit tests pass, real Lua fails to parse" regressions.
// Intercepts every script body handed to backend.exec while invoking all
// tool handlers with plausible arguments (JS-side schema/handler exceptions
// are ignored; whatever Lua bodies were built are syntax-checked by the real
// Aseprite Lua interpreter via load(..., "t") without executing them).

// Resolve from this file's location so the probe works on any checkout;
// ASEPRITE_PATH always wins. Skip must be LOUD (L4): a silently skipped gate
// turns `npm run check` green on machines with no real Lua interpreter.
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const CANDIDATES = [
  process.env.ASEPRITE_PATH,
  join(REPO_ROOT, "build-cli", "bin", "aseprite.exe"),
  join(REPO_ROOT, "build-ui", "bin", "aseprite.exe"),
].filter(Boolean) as string[];
const ASEPRITE = CANDIDATES.find((p) => existsSync(p));
if (!ASEPRITE) {
  console.warn(
    "[lua-syntax] SKIPPING real-Aseprite load() gate: no ASEPRITE_PATH and no build-{cli,ui}/bin/aseprite.exe found. " +
    "Set ASEPRITE_PATH to keep this gate active.",
  );
}

function longBracket(s: string): string {
  for (let eq = 0; eq < 10; eq++) {
    const close = "]" + "=".repeat(eq) + "]";
    if (!s.includes(close)) return "[" + "=".repeat(eq) + "[" + s + close;
  }
  throw new Error("could not bracket-escape body");
}

describe("generated Lua syntax (compiled by real Aseprite load())", () => {
  it.skipIf(!ASEPRITE)("every generated innerScript body compiles cleanly", async () => {
    const bodies: { tool: string; code: string }[] = [];
    const backend = {
      kind: "batch" as const,
      capabilities: new Set<string>(),
      exec: async (body: string) => { bodies.push({ tool: "", code: body }); return { ok: true, data: {} }; },
      cli: async () => ({ stdout: "", stderr: "" }),
      close: async () => {},
    };
    // Two passes per tool: default args and args with explicit file/layer/frame.
    const baseFile = join(tmpdir(), "mcp-syntax-fixture.aseprite").replace(/\\/g, "/");
    for (const tool of allTools()) {
      const before = bodies.length;
      const variants: Record<string, unknown>[] = [
        {},
        {
          file: baseFile, output: join(tmpdir(), "mcp-syntax-out.png").replace(/\\/g, "/"),
          width: 16, height: 16, layer: "L", frame: 1, from: 1, to: 2, name: "tag",
          palette: { k: "#ff0000", ".": "#00000000" }, rows: ["k.", ".k"],
          code: "local x = 1", x: 0, y: 0, x1: 0, y1: 0, x2: 4, y2: 4, color: "#ff0000",
        },
        ...luaProbeVariants(tool.schema),
      ];
      for (const args of variants) {
        const startIdx = bodies.length;
        try { await tool.handler(args, { backend: backend as never }); } catch { /* ignore JS validation */ }
        for (let i = startIdx; i < bodies.length; i++) bodies[i].tool = tool.name;
      }
      void before;
    }
    // Deduplicate by code (keep first tool label).
    const unique = new Map<string, string>();
    for (const b of bodies) if (!unique.has(b.code)) unique.set(b.code, b.tool);

    const entries: string[] = [];
    const labels: string[] = [];
    let i = 0;
    for (const [code, tool] of unique) {
      i++;
      labels.push(tool || `anon${i}`);
      entries.push(longBracket(innerScript(code)));
    }
    const dir = mkdtempSync(join(tmpdir(), "mcp-lua-syntax-"));
    try {
      const scriptPath = join(dir, "check.lua");
      const lua = `local cases = {\n${entries.map((e, k) => `[${k + 1}] = ${e}`).join(",\n")}\n}
local labels = { "${labels.join('", "')}" }
local bad = {}
for k, src in ipairs(cases) do
  local fn, err = load(src, "=tool_" .. k, "t")
  if not fn then bad[#bad + 1] = labels[k] .. " => " .. tostring(err) end
end
if #bad > 0 then
  local f = assert(io.open("${dir.replace(/\\/g, "/")}/errors.txt", "w"))
  f:write(table.concat(bad, "\\n")) f:close()
  os.exit(1)
end
print("ALL_LUA_OK " .. #cases)
`;
      writeFileSync(scriptPath, lua, "utf-8");
      const out = execFileSync(ASEPRITE!, ["-b", "--script", scriptPath], {
        encoding: "utf8",
        timeout: 60000,
        // Isolate Aseprite profile so parallel unit runs never touch the user's GUI config.
        env: { ...process.env, ASEPRITE_USER_FOLDER: dir },
      });
      expect(out).toContain(`ALL_LUA_OK ${entries.length}`);
      expect(unique.size).toBeGreaterThan(40);
    } catch (e: any) {
      const detail = existsSync(join(dir, "errors.txt"))
        ? readFileSync(join(dir, "errors.txt"), "utf8")
        : (e?.stdout || e?.message);
      expect.fail(`Lua syntax check failed:\n${detail}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
