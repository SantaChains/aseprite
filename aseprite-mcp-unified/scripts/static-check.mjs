#!/usr/bin/env node
// Project-specific static quality gate for aseprite-mcp-unified.
// Complements tsc + oxlint with MCP/Lua contract rules that generic linters miss:
//   1. unique tool names, strict object inputSchema (additionalProperties: false)
//   2. parameter .describe() 100% hard gate (zero missing, no ratchet whitelist)
//   3. duration/timeout/interval parameters declare explicit units
//   4. default core tools/list JSON byte budget
//   5. Lua generation rules: no bare string literal :method(), no onTick key,
//      no bare pcall(io.open, ...), no raw ${args.<stringField>} inside Lua templates
//   6. _G export allowlist (no accidental globals leaked into Aseprite Lua VM)
//   7. runtime probe: readOnlyHint tools never call mutating/lua exec, write files, or run mutating CLI
//   8. innerScript line-offset invariant (B57 error-line mapping depends on it)
//   9. annotations 100% explicit coverage (all 4 hints boolean on all tools incl. opt-in run_lua)
//      and consistency (readOnlyHint must not pair with destructiveHint)
//
// Runs the TypeScript probe through local `tsx` so checks execute against real
// tool definitions instead of regex-guessing schemas.

import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const baseline = JSON.parse(readFileSync(join(ROOT, "scripts/static-baseline.json"), "utf8"));

const PROBE = `
import { z } from "zod";
import { allTools } from "./src/server.ts";
import { initialDomains } from "./src/tools/domains.ts";
import { PRELUDE, WORKER_SCRIPT, innerScript, INNER_BODY_START_LINE } from "./src/lua/snippets.ts";
import { runLuaTool } from "./src/tools/script.ts";

function kindOf(schema) {
  let cur = schema;
  for (let i = 0; i < 12 && cur; i++) {
    const type = cur._zod?.def?.type;
    if (!type) return "unknown";
    if (["optional", "nullable", "default", "prefault", "catch", "readonly", "branded"].includes(type)) {
      cur = cur._zod.def.innerType;
      continue;
    }
    if (type === "union") {
      const opts = cur._zod.def.options ?? [];
      return opts.length && opts.every((o) => kindOf(o) === "string") ? "string" : "union";
    }
    return type;
  }
  return "unknown";
}

const tools = allTools().map((t) => ({
  name: t.name,
  domain: t.domain ?? null,
  capability: t.capability ?? null,
  description: t.description,
  annotations: t.annotations ?? null,
  inputSchema: z.toJSONSchema(z.object(t.schema).strict(), { io: "input" }),
  params: Object.entries(t.schema).map(([k, v]) => ({ name: k, desc: v.description || "", kind: kindOf(v) })),
}));

const enabled = initialDomains();
const batchVisible = allTools().filter((t) => (!t.domain || enabled.has(t.domain)) && !t.capability)
  .map((t) => ({ name: t.name, description: t.description, inputSchema: z.toJSONSchema(z.object(t.schema).strict(), { io: "input" }), ...(t.annotations ? { annotations: t.annotations } : {}) }));
const liveCaps = new Set(["live"]);
const liveVisible = allTools().filter((t) => (!t.domain || enabled.has(t.domain)) && (!t.capability || liveCaps.has(t.capability)))
  .map((t) => ({ name: t.name, description: t.description, inputSchema: z.toJSONSchema(z.object(t.schema).strict(), { io: "input" }), ...(t.annotations ? { annotations: t.annotations } : {}) }));

const optInTools = (allTools().some((x) => x.name === runLuaTool.name) ? [] : [runLuaTool]).map((t) => ({
  name: t.name,
  annotations: t.annotations ?? null,
  params: Object.entries(t.schema).map(([k, v]) => ({ name: k, desc: v.description || "" })),
}));

process.stdout.write(JSON.stringify({
  tools,
  optInTools,
  batchCoreBytes: Buffer.byteLength(JSON.stringify(batchVisible)),
  batchCoreCount: batchVisible.length,
  liveCoreBytes: Buffer.byteLength(JSON.stringify(liveVisible)),
  liveCoreCount: liveVisible.length,
  prelude: PRELUDE,
  workerScript: WORKER_SCRIPT,
  innerLineOk: innerScript("__MCP_SENTINEL__").split("\\n")[INNER_BODY_START_LINE - 1] === "__MCP_SENTINEL__",
}));
`;

function runProbe() {
  const r = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", PROBE], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, ASEPRITE_MCP_TOOLS: "core" },
  });
  if (r.status !== 0) {
    throw new Error(`static-check probe failed (exit ${r.status}):\n${r.stderr || r.stdout}`);
  }
  const line = r.stdout.trim().split(/\r?\n/).pop();
  return JSON.parse(line);
}

function listTsFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...listTsFiles(p));
    else if (e.name.endsWith(".ts")) out.push(p);
  }
  return out;
}

// Collect text of all template literal chunks in a TS source file + template spans.
function collectTemplates(file) {
  const src = readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true);
  const texts = [];
  const spans = [];
  function visit(node) {
    if (ts.isNoSubstitutionTemplateLiteral(node)) {
      texts.push(node.text);
      return;
    }
    if (ts.isTemplateExpression(node)) {
      const group = [];
      texts.push(node.head.text);
      group.push(node.head.text);
      for (const s of node.templateSpans) {
        texts.push(s.literal.text);
        group.push(s.literal.text);
        spans.push({ expr: s.expression.getText(sf), line: sf.getLineAndCharacterOfPosition(s.getStart(sf)).line + 1, templateText: null });
      }
      const joined = group.join(" ");
      for (let i = spans.length - node.templateSpans.length; i < spans.length; i++) spans[i].templateText = joined;
      ts.forEachChild(node.expression, visit);
      for (const s of node.templateSpans) ts.forEachChild(s.expression, visit);
      return;
    }
    if (ts.isTemplateSpan(node)) {
      return;
    }
    if (ts.isStringLiteral(node)) {
      texts.push(node.text);
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return { file, texts, spans, src };
}

// Only real Lua-safe encoders may sanitize a string parameter into a template.
// `String(...)` (raw code injection) and `JSON.stringify(...)` (emits \u00XX
// control escapes that are NOT valid Lua escapes) are deliberately absent —
// if a template needs them, the value must flow through luaEscape instead.
const SANITIZERS = /\b(luaEscape|luaPath|luaColor|luaOpen|encodeGroups|pixelsLua|Number)\b/;
const BARE_STR_METHOD = /"(?:[^"\\\n]|\\.)*"\s*:\s*(?:lower|upper|sub|gsub|match|find|gmatch|format|rep|len|byte|char)\s*\(/;
const ONTICK_KEY = /\bonTick\s*[=:]/;
const BARE_PCALL_IO = /pcall\s*\(\s*io\.open\s*,/;
const ALLOWED_GLOBALS = new Set([
  "find_layer", "normalize_cel", "cel_img", "pset",
  "resolve_layer", "target_cel", "ok_result", "save", "get_palette", "new_tag",
  "path_key", "file_fingerprint", "mark_sprite_synced",
  "color_mode_name", "blend_mode_name", "ani_dir_name",
  "parse_color", "palette_index", "pixel_value", "pixel_rgba", "hex_rows",
  "render_layers", "ease", "fxd_gen_filter", "fxd_gen_bake_cable",
  "__mcp_disk_fp", "__mcp_spr", "__mcp_worker",
]);

function stripLuaComments(lua) {
  return lua.replace(/--\[\[[\s\S]*?\]\]/g, "").replace(/--[^\n]*/g, "");
}

async function checkReadOnlyTools() {
  // Use tsx child to execute handlers so src/*.ts is evaluated directly (dist may be stale).
  const script = `
  import { allTools } from "./src/server.ts";
  const out = [];
  for (const tool of allTools()) {
    if (tool.annotations?.readOnlyHint !== true) continue;
    const calls = [];
    const cliCalls = [];
    const backend = {
      kind: "batch", capabilities: new Set(["live"]),
      exec: async (body, opts) => { calls.push({ body, opts }); return { ok: true, data: {} }; },
      cli: async (args) => { cliCalls.push(args); return { stdout: "", stderr: "" }; },
      close: async () => {},
    };
    const variants = [
      {},
      { file: "C:/tmp/nonexistent-readonly-fixture.aseprite", width: 8, height: 8, layer: "L", frame: 1 },
      { file: "C:/tmp/nonexistent-readonly-fixture.aseprite", mode: "get", name: "L", tag: "t", action: "undo", claim: false, region: { x: 0, y: 0, width: 4, height: 4 } },
    ];
    for (const args of variants) {
      try { await tool.handler(args, { backend }); } catch {}
    }
    const LUA_WRITE = /\\bsave\\s*\\(|:saveAs\\s*\\(|:saveCopyAs\\s*\\(|:putPixel\\s*\\(|:drawImage\\s*\\(|:putImage\\s*\\(|:newLayer\\s*\\(|:newCel\\s*\\(|:newEmptyFrame\\s*\\(|:newFrame\\s*\\(|:newTag\\s*\\(|:newSlice\\s*\\(|app\\.command\\./;
    const badBodies = calls.filter((c) => c.opts?.mutating === true || c.opts?.lua === true || LUA_WRITE.test(c.body));
    const READ_ONLY_CLI = new Set(["--version", "-v", "--help"]);
    const badCli = cliCalls.filter((args) => !args.every((a) => READ_ONLY_CLI.has(String(a))));
    if (badBodies.length || badCli.length) out.push({ tool: tool.name, badBodies: badBodies.length, cliCalls: badCli.length });
  }
  process.stdout.write(JSON.stringify(out));
  `;
  const r = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], {
    cwd: ROOT, encoding: "utf8", maxBuffer: 16 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`readOnlyHint probe failed: ${r.stderr || r.stdout}`);
  return JSON.parse(r.stdout.trim().split(/\r?\n/).pop());
}

async function main() {
  const errors = [];
  const notes = [];
  const probe = runProbe();
  const { tools } = probe;

  // 1. unique names + strict object schemas
  const seen = new Set();
  for (const t of tools) {
    if (seen.has(t.name)) errors.push(`duplicate tool name: ${t.name}`);
    seen.add(t.name);
    if (t.inputSchema.type !== "object" || t.inputSchema.additionalProperties !== false) {
      errors.push(`${t.name}: inputSchema must be type=object additionalProperties=false`);
    }
  }

  // 2. describe 100% hard gate (P1: no ratchet whitelist)
  let totalParams = 0, missingParams = 0;
  for (const t of tools) {
    for (const p of t.params) {
      totalParams++;
      if (!p.desc.trim()) {
        missingParams++;
        errors.push(`${t.name}.${p.name}: parameter missing non-empty .describe() (100% hard gate)`);
      }
    }
  }
  for (const t of probe.optInTools || []) {
    for (const p of t.params) {
      totalParams++;
      if (!p.desc.trim()) {
        missingParams++;
        errors.push(`${t.name}.${p.name} (opt-in): parameter missing non-empty .describe() (100% hard gate)`);
      }
    }
  }
  notes.push(`params ${totalParams} (incl. opt-in), missing .describe() ${missingParams} (hard limit 0, coverage ${(100 * (totalParams - missingParams) / totalParams).toFixed(1)}%)`);

  // 3. explicit time units (prefix AND suffix naming: durationMs, waitSeconds, ...)
  for (const t of tools) {
    for (const p of t.params) {
      const isTimeName = /^(duration|timeout|interval|delay|wait)/i.test(p.name)
        || /(Ms|Seconds|Minutes|Hours)$/i.test(p.name);
      if (!isTimeName) continue;
      const isMs = /Ms$/i.test(p.name);
      const isSeconds = /(Seconds|Sec)$/i.test(p.name);
      const isMinutes = /Minutes$/i.test(p.name);
      const isHours = /Hours$/i.test(p.name);
      const ok = (isMs && /\bms\b|millisecond/i.test(p.desc))
        || (isSeconds && /\b(?:s|sec|secs|second|seconds)\b/i.test(p.desc))
        || (isMinutes && /\bminute|minutes|min\b/i.test(p.desc))
        || (isHours && /\bhour|hours\b/i.test(p.desc))
        || (!isMs && !isSeconds && !isMinutes && !isHours
          && /\b(ms|millisecond|milliseconds|second|seconds|sec)\b/i.test(p.desc));
      if (!p.desc.trim() || !ok) errors.push(`${t.name}.${p.name}: time parameter needs explicit unit in .describe() -> "${p.desc}"`);
    }
  }

  // 4. core tools/list byte budget
  const maxCoreBytes = Math.max(probe.batchCoreBytes, probe.liveCoreBytes);
  if (maxCoreBytes > baseline.maxCoreListBytes) {
    errors.push(`default core tools/list JSON is ${maxCoreBytes} bytes > budget ${baseline.maxCoreListBytes}`);
  } else {
    notes.push(`core tools/list: batch ${probe.batchCoreCount} tools (${probe.batchCoreBytes} B), live-ish ${probe.liveCoreCount} tools (${probe.liveCoreBytes} B), budget ${baseline.maxCoreListBytes} B`);
  }

  // 5-6. Lua template AST checks + _G allowlist
  const stringFields = new Set(tools.flatMap((t) => t.params.filter((p) => p.kind === "string").map((p) => p.name)));
  // Scan every place Lua templates can live — a migration into src/core must
  // not escape the injection gate.
  const tsFiles = [...listTsFiles(join(ROOT, "src/tools")), ...listTsFiles(join(ROOT, "src/lua")), ...listTsFiles(join(ROOT, "src/core"))];
  for (const f of tsFiles) {
    const { file, texts, spans } = collectTemplates(f);
    const rel = file.slice(ROOT.length + 1);
    for (const text of texts) {
      const clean = stripLuaComments(text);
      if (BARE_STR_METHOD.test(clean)) errors.push(`${rel}: bare Lua string literal followed by :method() (wrap in parentheses)`);
      if (ONTICK_KEY.test(clean)) errors.push(`${rel}: Lua Timer callback must be lowercase 'ontick', not 'onTick'`);
      if (BARE_PCALL_IO.test(clean)) errors.push(`${rel}: pcall(io.open, ...) breaks security.cpp script path resolution; wrap in function() ... end`);
      for (const m of clean.matchAll(/(?:_G\.[A-Za-z_0-9]+\s*,\s*)*_G\.[A-Za-z_0-9]+\s*=/g)) {
        const names = [...m[0].matchAll(/_G\.([A-Za-z_0-9]+)/g)].map((x) => x[1]);
        for (const n of names) if (!ALLOWED_GLOBALS.has(n)) errors.push(`${rel}: new _G export '${n}' is not in ALLOWED_GLOBALS`);
      }
    }
    // "Is this a Lua template?" must NOT be a guess from a few hint words: a
    // template like `ok_result({ label = "${args.label}" })` contains none of
    // local/spr/app./function yet embeds a raw user string in a Lua statement
    // (verified: the gate passed it silently). Match any Lua statement feature.
    const LUA_HINT = /\b(local|spr|app\.|cel|function|Image|Color|ok_result|error|return|pcall|then|end|nil|true|false|ipairs|pairs|math|table|string|Point|Rectangle)\b|--|==|~=|\(\)/;
    for (const span of spans) {
      if (!span.templateText || !LUA_HINT.test(span.templateText)) continue;
      for (const m of span.expr.matchAll(/\bargs\.([A-Za-z_0-9]+)\b/g)) {
        if (stringFields.has(m[1]) && !SANITIZERS.test(span.expr)) {
          errors.push(`${rel}:${span.line}: raw string parameter \${${span.expr}} embedded in Lua template without luaEscape/luaPath`);
        }
      }
    }
  }
  const mainLua = stripLuaComments(readFileSync(join(ROOT, "extension/main.lua"), "utf8"));
  if (ONTICK_KEY.test(mainLua)) errors.push("extension/main.lua: uses onTick instead of lowercase ontick");
  if (BARE_PCALL_IO.test(mainLua)) errors.push("extension/main.lua: uses bare pcall(io.open, ...)");

  // 7. runtime readOnlyHint probe
  const roViolations = await checkReadOnlyTools();
  for (const v of roViolations) errors.push(`readOnlyHint tool ${v.tool} performed mutating exec (${v.badBodies}) or cli (${v.cliCalls})`);

  // 8. line mapping invariant
  if (!probe.innerLineOk) errors.push("INNER_BODY_START_LINE does not point at first body line of innerScript()");

  // 9. annotations 100% explicit + consistency gate (all default tools + opt-in run_lua)
  const REQUIRED_ANNOTATIONS = ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"];
  for (const t of [...tools, ...(probe.optInTools || [])]) {
    const a = t.annotations;
    if (!a || typeof a !== "object") {
      errors.push(`${t.name}: missing explicit annotations object (100% coverage required)`);
      continue;
    }
    for (const k of REQUIRED_ANNOTATIONS) {
      if (typeof a[k] !== "boolean") errors.push(`${t.name}.annotations.${k}: must be an explicit boolean`);
    }
    if (a.readOnlyHint === true && a.destructiveHint === true) {
      errors.push(`${t.name}.annotations: readOnlyHint=true contradicts destructiveHint=true`);
    }
  }
  notes.push(`annotations explicit on all ${tools.length} default tools + ${(probe.optInTools || []).length} opt-in tool(s)`);

  for (const n of notes) console.log(`[static-check] ${n}`);
  if (errors.length) {
    console.error(`[static-check] FAIL (${errors.length} error(s)):`);
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  console.log(`[static-check] PASS (${tools.length} default + ${(probe.optInTools || []).length} opt-in tools, 9 rule groups)`);
}

main().catch((err) => {
  console.error(`[static-check] crashed: ${err.stack || err}`);
  process.exit(1);
});
