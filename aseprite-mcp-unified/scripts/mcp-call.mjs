#!/usr/bin/env node
// One-shot MCP debugging client: call any tool over stdio without booting an IDE
// or keeping a session attached (a stuck client otherwise holds a lock on the
// compiled aseprite-mcp.exe and steals live-bridge leadership).
//
// Usage:
//   node scripts/mcp-call.mjs --tool get_sprite_info --args '{"file":"D:/x.aseprite"}'
//   node scripts/mcp-call.mjs --tool pixel_map --args-file payload.json --save-images tmp
//   node scripts/mcp-call.mjs --tool live_status --bin ./aseprite-mcp.exe --env ASEPRITE_MCP_LIVE=1
//
// Default server command: node dist/index.js (override with --bin or --node).

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { resolve, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const out = { extraEnv: {} };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--tool") out.tool = argv[++i];
    else if (a === "--args") out.args = argv[++i];
    else if (a === "--args-file") out.argsFile = argv[++i];
    else if (a === "--bin") out.bin = argv[++i];
    else if (a === "--node") out.useNode = true;
    else if (a === "--save-images") out.saveImages = argv[++i];
    else if (a === "--list-tools") out.listTools = true;
    else if (a === "--env") {
      const spec = argv[++i];
      const eq = spec.indexOf("=");
      if (eq <= 0) throw new Error(`--env expects KEY=VALUE, got: ${spec}`);
      out.extraEnv[spec.slice(0, eq)] = spec.slice(eq + 1);
    } else throw new Error(`Unknown flag: ${a}`);
  }
  if (!out.listTools && !out.tool) throw new Error("--tool <name> (or --list-tools) is required");
  return out;
}

async function main() {
  const opts = parseArgs(process.argv);
  const toolArgs = opts.argsFile
    ? JSON.parse(readFileSync(resolve(opts.argsFile), "utf8"))
    : opts.args ? JSON.parse(opts.args) : {};

  const command = opts.bin ? resolve(opts.bin) : process.execPath;
  const args = opts.bin ? [] : [join(ROOT, "dist/index.js")];

  const defaultAseprite = [
    "D:/LocalSend/Files/pro/aseprite/build-ui/bin/aseprite.exe",
    "D:/LocalSend/Files/pro/aseprite/build-cli/bin/aseprite.exe",
  ].find((p) => existsSync(p));
  const transport = new StdioClientTransport({
    command,
    args,
    cwd: process.cwd(),
    env: {
      ...process.env,
      ...(defaultAseprite ? { ASEPRITE_PATH: defaultAseprite } : {}),
      ...opts.extraEnv,
    },
    stderr: "pipe",
  });
  let stderrTail = "";
  if (transport.stderr) {
    transport.stderr.on("data", (chunk) => {
      stderrTail = (stderrTail + chunk.toString()).slice(-4000);
      if (process.env.MCP_CALL_VERBOSE) process.stderr.write(`[server-stderr] ${chunk}`);
    });
  }
  const client = new Client({ name: "mcp-call-debugger", version: "1.0.0" });
  const t0 = Date.now();
  try {
    try {
      await client.connect(transport);
    } catch (connErr) {
      if (stderrTail.trim()) console.error(`[mcp-call] server stderr before exit:\n${stderrTail.trim()}`);
      throw connErr;
    }
    if (opts.listTools) {
      const res = await client.listTools();
      console.log(JSON.stringify(res.tools.map((t) => ({ name: t.name, annotations: t.annotations ?? null })), null, 2));
      return;
    }
    const res = await client.callTool({ name: opts.tool, arguments: toolArgs });
    const elapsedMs = Date.now() - t0;
    let imgIdx = 0;
    const saved = [];
    for (const item of res.content ?? []) {
      if (item.type === "image" && opts.saveImages) {
        mkdirSync(resolve(opts.saveImages), { recursive: true });
        const p = join(resolve(opts.saveImages), `${opts.tool}-${Date.now()}-${imgIdx++}.png`);
        writeFileSync(p, Buffer.from(item.data, "base64"));
        saved.push(p);
        item.data = `<saved ${Buffer.byteLength(Buffer.from(item.data, "base64"))} bytes>`;
      } else if (item.type === "image") {
        item.data = `<base64 ${Buffer.from(item.data, "base64").length} bytes>`;
      }
    }
    console.log(JSON.stringify({ elapsedMs, isError: Boolean(res.isError), content: res.content, ...(saved.length ? { savedImages: saved } : {}) }, null, 2));
    if (res.isError) process.exitCode = 1;
  } finally {
    await client.close().catch(() => {});
  }
}

main().catch((err) => {
  console.error(`[mcp-call] failed: ${err.stack || err}`);
  process.exit(2);
});
