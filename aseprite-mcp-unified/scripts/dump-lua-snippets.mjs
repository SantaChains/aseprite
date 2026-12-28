#!/usr/bin/env node
// Dump Lua chunks produced by aseprite-mcp-unified for Luacheck analysis.
// Runs against real TypeScript sources via `tsx` (never stale dist/).
// Output goes to .cache/lua-lint/ (gitignored).

import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const SCRIPT = `
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { allTools } from "./src/server.ts";
import { runLuaTool } from "./src/tools/script.ts";
import { innerScript, WORKER_SCRIPT } from "./src/lua/snippets.ts";

const outDir = path.join(process.cwd(), ".cache", "lua-lint");
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

function sample(s, depth = 0, keyName = "") {
  if (!s || depth > 9) return undefined;
  if (s.default !== undefined) return s.default;
  if (Array.isArray(s.enum) && s.enum.length) return s.enum[0];
  const opts = s.anyOf || s.oneOf;
  if (opts && opts.length) {
    const nonNull = opts.find((o) => o.type !== "null") || opts[0];
    return sample(nonNull, depth + 1, keyName);
  }
  const kn = keyName.toLowerCase();
  if (s.type === "string" || s.type === undefined) {
    if (kn === "color" || kn.endsWith("color") || kn === "fill") return "#ff8800";
    if (kn.includes("file") || kn.includes("path")) return "try/lua-lint/dummy.aseprite";
    if (kn === "layer" || kn.includes("layername")) return "Layer 1";
    if (kn === "name" || kn === "tag") return "lint_sample";
    if (kn === "script" || kn === "code" || kn === "lua") return "local __probe = 1";
    if (kn.includes("hex") || kn === "map" || kn === "pixelmap") return "FF8800FF";
    if (s.pattern) {
      if (s.pattern.includes("0-9a-f")) return "#ff8800ff";
    }
    return s.minLength && s.minLength > 4 ? "sample".padEnd(s.minLength, "x") : "test";
  }
  switch (s.type) {
    case "integer":
    case "number": {
      const min = s.minimum !== undefined ? s.minimum : (s.exclusiveMinimum !== undefined ? s.exclusiveMinimum + 1 : 1);
      const max = s.maximum !== undefined ? s.maximum : min;
      const v = Math.min(Math.max(1, Math.ceil(min)), max);
      return s.type === "integer" ? Math.trunc(v) : v;
    }
    case "boolean": return true;
    case "array": {
      const n = Math.max(1, s.minItems || 1);
      const item = sample(s.items, depth + 1, keyName);
      return Array.from({ length: Math.min(n, 4) }, () => item).filter((x) => x !== undefined);
    }
    case "object": {
      const out = {};
      for (const r of s.required || []) {
        const v = sample(s.properties?.[r], depth + 1, r);
        if (v !== undefined) out[r] = v;
      }
      return out;
    }
    default: return undefined;
  }
}

const fakeData = {
  ok: true, rows: [["ff8800ff"]], x: 0, y: 0, w: 1, h: 1, width: 1, height: 1,
  palette: ["#ff8800ff"], layers: ["Layer 1"], tags: [], slices: [], frames: [], colors: [], indices: [],
  path: "try/lua-lint/dummy.aseprite", exists: true, count: 1, layersCount: 1, paletteSize: 16,
  tileWidth: 8, tileHeight: 8, tilesetCount: 1, frameCount: 1, format: "png", data: "eA==",
};

const bodies = [];
const toolHits = new Set();
const errors = [];
const backend = new Proxy({
  kind: "batch",
  name: "luacheck-mock",
  isLive: false,
  capabilities: new Set(["live", "draw", "export", "inspect", "undo", "watch", "selection"]),
  exec: async (body) => {
    if (typeof body === "string" && body.trim()) bodies.push(body);
    return { ok: true, data: fakeData };
  },
  live: async () => fakeData,
  call: async () => fakeData,
  close: async () => {},
}, {
  get(target, prop) {
    if (prop in target) return target[prop];
    return async () => fakeData;
  },
});

const tools = allTools();
if (!tools.some((t) => t.name === runLuaTool.name)) tools.push(runLuaTool);

for (const t of tools) {
  const schemaObj = z.object(t.schema);
  const jsonSchema = z.toJSONSchema(schemaObj, { io: "input" });
  const args = sample(jsonSchema) || {};
  const parsed = schemaObj.safeParse(args);
  const runArgs = parsed.success ? parsed.data : args;
  const before = bodies.length;
  try {
    await t.handler(runArgs, { backend });
  } catch (e) {
    errors.push(t.name + ": " + String(e && e.message || e).slice(0, 120));
  }
  if (bodies.length > before) toolHits.add(t.name);
}

// Body exercising PRELUDE helpers directly so every helper's call shape is linted.
const helperProbeBody = [
  "local spr = app.sprite or app.open('x.aseprite')",
  "local lay = spr.layers[1]",
  "local cel = lay:cel(1)",
  "local __l = find_layer(spr, 'Layer 1')",
  "local __rl = resolve_layer(spr, 'Layer 1')",
  "local __tc = target_cel(spr, 'Layer 1', 1, true)",
  "local __nc = normalize_cel(spr, lay, 1, true)",
  "local __ci, __wb = cel_img(cel)",
  "local __pv = parse_color('#ff8800ff', spr)",
  "local __piv = pixel_value(spr, parse_color('#ff8800ff', spr))",
  "local __pr = pixel_rgba(spr, __piv)",
  "local __hr = hex_rows(spr, __ci, 0, 0, 1, 1, false)",
  "local __im = render_layers(spr, { 'Layer 1' }, 1)",
  "local __e = ease('linear', 0.5)",
  "local __fx = fxd_gen_filter('noise', { seed = 1 })",
  "local __fb = fxd_gen_bake_cable(spr, {})",
  "pset(__ci, 0, 0, __pv)",
  "__wb()",
  "local __pi = palette_index(spr.palettes[1], { r = 255, g = 136, b = 0, alpha = 255 })",
  "local __ok = save(spr, false)",
  "local __pal = get_palette(spr)",
  "local __tag = new_tag(spr, 1, 2, 'idle')",
  "local __fp = file_fingerprint('x')",
  "mark_sprite_synced(spr)",
  "local __cm = color_mode_name(spr.colorMode)",
  "local __bm = blend_mode_name(lay.blendMode)",
  "local __ad = ani_dir_name(AniDir.FORWARD)",
  "ok_result({ l = __l, rl = __rl, tc = __tc, nc = __nc, ci = __ci, pv = __pv, piv = __piv, pr = __pr, hr = __hr, im = __im, e = __e, fx = __fx, fb = __fb, pi = __pi, ok = __ok, pal = __pal, tag = __tag, fp = __fp, cm = __cm, bm = __bm, ad = __ad })",
].join("\\n");

const files = [];
const seen = new Set();
function writeChunk(fileName, text) {
  if (seen.has(text)) return;
  seen.add(text);
  const full = path.join(outDir, fileName);
  fs.writeFileSync(full, text, "utf8");
  files.push(full);
}

writeChunk("worker.lua", WORKER_SCRIPT);
writeChunk("prelude_helpers.lua", innerScript(helperProbeBody));
for (let i = 0; i < bodies.length; i++) {
  const slug = String(i).padStart(3, "0");
  writeChunk("snippet_" + slug + ".lua", innerScript(bodies[i]));
}

process.stdout.write(JSON.stringify({
  outDir,
  files: files.length,
  toolBodies: bodies.length,
  toolsTotal: tools.length,
  toolsWithBodies: toolHits.size,
  handlerErrors: errors.length,
  errorsSample: errors.slice(0, 12),
}));
`;

const r = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", SCRIPT], {
  cwd: ROOT,
  encoding: "utf8",
  maxBuffer: 128 * 1024 * 1024,
  env: { ...process.env, ASEPRITE_MCP_TOOLS: "all" },
});

if (r.status !== 0) {
  console.error(r.stderr || r.stdout);
  process.exit(r.status ?? 1);
}

const summary = JSON.parse(r.stdout.trim().split(/\r?\n/).pop());
console.log(`[dump-lua-snippets] wrote ${summary.files} chunks (${summary.toolBodies} bodies from ${summary.toolsWithBodies}/${summary.toolsTotal} tools) -> .cache/lua-lint/`);
if (process.argv.includes("--json")) console.log(JSON.stringify(summary));
