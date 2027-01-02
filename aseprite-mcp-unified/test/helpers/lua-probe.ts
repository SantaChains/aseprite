import { z } from "zod";

// Shared argument probes for extracting Lua bodies from tool handlers under a
// mock backend (used by scripts/dump-lua-snippets.mjs for Luacheck and by
// test/unit/lua-syntax.test.ts for real Aseprite load() syntax compilation).

type JsonSchema = {
  type?: string;
  enum?: unknown[];
  required?: string[];
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema | JsonSchema[];
  prefixItems?: JsonSchema[];
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  additionalProperties?: JsonSchema | boolean;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  minLength?: number;
  minItems?: number;
  default?: unknown;
  pattern?: string;
};

export function sampleJsonValue(s: JsonSchema | undefined, depth = 0, keyName = ""): unknown {
  if (!s || typeof s !== "object" || depth > 9) return undefined;
  if (s.default !== undefined) return s.default;
  if (Array.isArray(s.enum) && s.enum.length) return s.enum[0];
  const opts = s.anyOf ?? s.oneOf;
  if (opts?.length) {
    const nonNull = opts.find((o) => o.type !== "null") ?? opts[0];
    return sampleJsonValue(nonNull, depth + 1, keyName);
  }
  const kn = keyName.toLowerCase();
  if (s.type === "string" || s.type === undefined) {
    if (kn === "matrix") return "blur-3x3";
    if (kn === "preset" || kn === "palette_preset") return "gameboy";
    // Color-ish keys incl. tuples' color element and remap from/to pairs.
    if ((kn.includes("color") && !kn.includes("mode")) || kn === "fill" || kn === "base"
        || kn === "background" || kn === "from" || kn === "to") return "#ff8800";
    if (kn === "output" || kn.startsWith("output")) return "try/lua-lint/out.png";
    if (kn.includes("file") || kn.includes("path")) return "try/lua-lint/dummy.aseprite";
    if (kn === "layer" || kn.includes("layername")) return "Layer 1";
    if (kn === "name" || kn === "tag") return "lint_sample";
    if (kn === "script" || kn === "code" || kn === "lua") return "local __probe = 1";
    if (kn.includes("hex") || kn === "map" || kn === "pixelmap") return "FF8800FF";
    if (s.pattern?.includes("0-9a-f")) return "#ff8800ff";
    const len = s.minLength && s.minLength > 4 ? s.minLength : 4;
    return "test".padEnd(len, "x");
  }
  switch (s.type) {
    case "integer":
    case "number": {
      const min = s.minimum ?? (s.exclusiveMinimum !== undefined ? s.exclusiveMinimum + 1 : 1);
      const max = s.maximum ?? min;
      const v = Math.min(Math.max(1, Math.ceil(min)), max);
      return s.type === "integer" ? Math.trunc(v) : v;
    }
    case "boolean":
      return true;
    case "array": {
      // Tuple schemas (zod tuples emit prefixItems / array-form items) sample
      // element-wise; repeating a single schema here would feed the handler
      // garbage like ["test"] instead of [0, 0, "#ff8800ff"].
      const tuple = Array.isArray(s.items) ? s.items : s.prefixItems;
      if (tuple?.length) {
        return tuple.map((t, i) => {
          // Pixel triples carry their color element by position only — name
          // the last element "color" so it samples as a valid hex value.
          const elemKey = i === tuple.length - 1 && (keyName.includes("pixel") || keyName.includes("map"))
            ? "color"
            : keyName;
          return sampleJsonValue(t, depth + 1, elemKey);
        }).filter((x) => x !== undefined);
      }
      const n = Math.max(1, s.minItems ?? 1);
      const item = sampleJsonValue(s.items as JsonSchema | undefined, depth + 1, keyName);
      return Array.from({ length: Math.min(n, 4) }, () => item).filter((x) => x !== undefined);
    }
    case "object": {
      const out: Record<string, unknown> = {};
      for (const r of s.required ?? []) {
        const v = sampleJsonValue(s.properties?.[r], depth + 1, r);
        if (v !== undefined) out[r] = v;
      }
      // z.record(...) schemas describe values via additionalProperties, not required keys.
      // Seed plausible palette keys so record-typed params don't arrive as an empty {}.
      if (!Object.keys(out).length && s.additionalProperties && typeof s.additionalProperties === "object") {
        const kv = sampleJsonValue(s.additionalProperties, depth + 1, "color");
        if (kv !== undefined) {
          out.k = kv;
          out["."] = kv;
        }
      }
      return out;
    }
    default:
      return undefined;
  }
}

// Build a small deterministic matrix of argument sets per tool:
// - required-only baseline
// - required + optional fields (unlocks optional file/layer branch bodies)
// - per-enum variants (unlocks mode/kernel/preset dispatch branches)
export function luaProbeVariants(schema: z.ZodRawShape): Record<string, unknown>[] {
  const js = z.toJSONSchema(z.object(schema).strict(), { io: "input" }) as unknown as JsonSchema;
  const props = js.properties ?? {};
  const reqSet = new Set(js.required ?? []);

  const full: Record<string, unknown> = {};
  for (const [k, ps] of Object.entries(props)) {
    const v = sampleJsonValue(ps, 0, k);
    if (v !== undefined) full[k] = v;
  }
  // Domain fixtures for record-palette + row-string pixel grids.
  const pixelExtras: Record<string, unknown> = {};
  if (props.palette) pixelExtras.palette = { k: "#ff0000ff", ".": "#00000000" };
  if (props.rows?.type === "array") pixelExtras.rows = ["kk", ".k"];
  if (props.pixels?.type === "array") {
    const pixelItems = Array.isArray(props.pixels.items) ? undefined : props.pixels.items;
    const first = (pixelItems?.type === "object"
      ? { x: 0, y: 0, color: "#ff0000ff" }
      : [0, 0, "#ff0000ff"]);
    pixelExtras.pixels = [first, first];
  }
  if (props.mappings) pixelExtras.mappings = [{ from: "#000000", to: "#ffffff" }];
  if (props.source?.type === "string" && props.target?.type === "string") {
    pixelExtras.source = "try/lua-lint/src.aseprite";
    pixelExtras.target = "try/lua-lint/dst.aseprite";
  }
  for (const [k, ps] of Object.entries(props)) {
    if (ps.type === "number" || ps.type === "integer") {
      const cur = full[k];
      if (k.includes("amplitude") && cur === 0) full[k] = 2;
      if (k === "transparentIndex" && typeof cur === "number" && Array.isArray(full.colors) && cur >= full.colors.length) {
        full[k] = 0;
      }
    }
  }

  const reqOnly: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(full)) {
    if (reqSet.has(k)) reqOnly[k] = v;
  }

  const candidates: Record<string, unknown>[] = [
    reqOnly,
    { ...full },
    { ...reqOnly, ...pixelExtras },
    { ...full, ...pixelExtras },
  ];

  for (const [k, ps] of Object.entries(props)) {
    if (!Array.isArray(ps.enum) || ps.enum.length <= 1) continue;
    for (const ev of ps.enum.slice(0, 12)) {
      candidates.push({ ...full, ...pixelExtras, [k]: ev });
      if (candidates.length >= 36) break;
    }
    if (candidates.length >= 36) break;
  }

  const out: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    const key = JSON.stringify(c);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(c);
  }
  return out;
}
