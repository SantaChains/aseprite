// Build Aseprite Lua API deliverables from the live runtime dump + curated signatures:
//   aseprite-docs/lua-api/aseprite.d.lua       LuaCATS ---@meta definitions (LuaLS / IDE hover)
//   aseprite-docs/lua-api/luacheck-globals.lua read_globals field table for Luacheck
//   aseprite-docs/lua-api/reference.md         Full Chinese reference tables
//
// Deterministic: identical inputs produce byte-identical outputs (no timestamps).
// Usage: node aseprite-docs/lua-api/scripts/build-lua-api.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  MT_TO_CLASS, IGNORED_METATABLES, CLASS_DESC, CONSTRUCTORS, METHOD_SIGS, PROP_TYPES,
  COLLECTIONS, PIXEL_COLOR, FXD_TABLE, FXD_NAMESPACES, ENUM_NOTES,
} from "./api-curated.mjs";
import { extractCppBindings } from "./extract-cpp-bindings.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(HERE, "..");
const RUNTIME = JSON.parse(fs.readFileSync(path.join(OUT_DIR, "api-runtime.json"), "utf8"));

const objKeys = (x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.keys(x) : []);

// Split a signature parameter list on top-level commas (ignoring <...> and {...}).
function splitTopLevel(s) {
  const parts = [];
  let buf = "", angle = 0, brace = 0, paren = 0;
  for (const ch of s) {
    if (ch === "<") angle++;
    else if (ch === ">" && angle > 0) angle--;
    else if (ch === "{") brace++;
    else if (ch === "}" && brace > 0) brace--;
    else if (ch === "(") paren++;
    else if (ch === ")" && paren > 0) paren--;
    if (ch === "," && angle === 0 && brace === 0 && paren === 0) {
      if (buf.trim()) parts.push(buf.trim());
      buf = "";
    } else {
      buf += ch;
    }
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts;
}

function parseParams(paramsStr) {
  if (!paramsStr || !paramsStr.trim()) return [];
  return splitTopLevel(paramsStr).map((piece) => {
    if (piece.trim() === "...") return { name: "...", optional: true, type: "any" };
    const idx = piece.indexOf(":");
    if (idx < 0) throw new Error(`Bad param piece (missing ':') in "${paramsStr}": "${piece}"`);
    const rawName = piece.slice(0, idx).trim();
    const type = piece.slice(idx + 1).trim();
    const optional = rawName.endsWith("?") || type.startsWith("optional ");
    const name = rawName.endsWith("?") ? rawName.slice(0, -1) : rawName;
    return { name, optional, type };
  });
}

function paramsToArgList(parsed) {
  return parsed.map((p) => (p.name === "..." ? "..." : p.name)).join(", ");
}

function sanitizeComment(s) {
  return String(s || "").replace(/[\r\n]+/g, " ").replace(/#/g, "＃").trim();
}

// ---------------------------------------------------------------------------
// Validate coverage: every runtime getter/method must have curated type/sig.
// ---------------------------------------------------------------------------
const classes = new Map(); // luaClassName -> { mtNames: [], props: Map, methods: Map, metamethods: Set }

for (const mtName of Object.keys(RUNTIME.metatables).sort()) {
  const mt = RUNTIME.metatables[mtName];
  if (IGNORED_METATABLES.has(mtName)) continue;
  let clsName;
  if (mtName.startsWith("ImageIteratorObj<")) clsName = "ImageIterator";
  else clsName = MT_TO_CLASS[mtName];
  if (!clsName) throw new Error(`Unmapped runtime metatable: ${mtName}`);
  if (!classes.has(clsName)) classes.set(clsName, { mtNames: [], props: new Map(), methods: new Map(), metamethods: new Set(), setters: new Set() });
  const c = classes.get(clsName);
  c.mtNames.push(mtName);
  for (const p of objKeys(mt.getters)) c.props.set(p, true);
  for (const s of objKeys(mt.setters)) c.setters.add(s);
  for (const m of objKeys(mt.methods)) c.methods.set(m, true);
  for (const mm of objKeys(mt.metamethods)) c.metamethods.add(mm);
}

// Synthetic members that C++ serves via custom __index (not __getters):
// ImageIterator .x/.y getters (ImageIterator_index handles "x"/"y")
const imageIter = classes.get("ImageIterator");
if (!imageIter) throw new Error("runtime snapshot is missing the ImageIterator metatable; re-dump api-runtime.json");
imageIter.props.set("x", true);
imageIter.props.set("y", true);
const SYNTHETIC_PROPS = { "ImageIterator.x": ["integer", "当前像素 X 坐标（只读，由自定义 `__index` 返回）"], "ImageIterator.y": ["integer", "当前像素 Y 坐标（只读）"] };
const SYNTHETIC_READONLY = new Set(["ImageIterator.x", "ImageIterator.y"]);

const missingProps = [];
for (const [clsName, c] of classes) {
  for (const p of c.props.keys()) {
    const entry = PROP_TYPES[clsName]?.[p] || SYNTHETIC_PROPS[`${clsName}.${p}`];
    if (!entry) missingProps.push(`${clsName}.${p}`);
  }
}
if (missingProps.length) {
  throw new Error(`Missing PROP_TYPES entries for runtime getters (${missingProps.length}):\n  ` + missingProps.join("\n  "));
}

// Stale PROP_TYPES entries that don't exist as runtime getters:
for (const [clsName, table] of Object.entries(PROP_TYPES)) {
  const c = classes.get(clsName);
  if (!c) { if (clsName !== "ImageIterator") console.warn(`WARN: PROP_TYPES for unknown class ${clsName}`); continue; }
  for (const p of Object.keys(table)) {
    if (!c.props.has(p)) throw new Error(`Stale PROP_TYPES entry ${clsName}.${p}: not a runtime getter`);
  }
}

const missingSigs = [];
for (const [clsName, c] of classes) {
  for (const m of c.methods.keys()) {
    if (!METHOD_SIGS[clsName] || !METHOD_SIGS[clsName][m]) missingSigs.push(`${clsName}.${m}`);
  }
}
if (missingSigs.length) {
  throw new Error(`Missing METHOD_SIGS entries for runtime methods (${missingSigs.length}):\n  ` + missingSigs.join("\n  "));
}
for (const [clsName, table] of Object.entries(METHOD_SIGS)) {
  const c = classes.get(clsName);
  if (!c) throw new Error(`METHOD_SIGS for unknown class ${clsName}`);
  for (const m of Object.keys(table)) {
    if (!c.methods.has(m)) throw new Error(`Stale METHOD_SIGS entry ${clsName}.${m}: not a runtime method`);
  }
}

// Enum tables from runtime globals (table values with numeric fields, not constructors/app/fxd).
const ENUM_NAMES = Object.keys(ENUM_NOTES).sort();
for (const en of ENUM_NAMES) {
  if (!RUNTIME.globals[en] || !RUNTIME.globals[en].keys) throw new Error(`Enum ${en} missing from runtime globals`);
}
const ctorNames = Object.keys(CONSTRUCTORS).sort();
const LUA_STDLIB_GLOBALS = new Set([
  "assert", "collectgarbage", "dofile", "error", "getmetatable", "ipairs", "load", "loadfile", "next",
  "pairs", "pcall", "print", "rawequal", "rawget", "rawlen", "rawset", "require", "select", "setmetatable",
  "tonumber", "tostring", "type", "warn", "xpcall",
]);
const runtimeFnGlobals = Object.entries(RUNTIME.globals)
  .filter(([k, v]) => v.type === "function" && !LUA_STDLIB_GLOBALS.has(k) && !k.startsWith("__"))
  .map(([k]) => k)
  .sort();
if (JSON.stringify(ctorNames) !== JSON.stringify(runtimeFnGlobals)) {
  throw new Error(`Constructor set mismatch vs runtime: curated=[${ctorNames}] runtime=[${runtimeFnGlobals}]`);
}

// C++ static cross-check (informational only; runtime dump is ground truth for
// field existence). Count honest intersections: a runtime method "matched"
// means a same-named luaL_reg entry exists under that metatable in the C++
// sources (extractCppBindings returns { [metatable]: { methods, properties } }).
const cpp = extractCppBindings();
let cppMethodsMatched = 0;
const totalRuntimeMethods = [...classes.values()].reduce((n, c) => n + c.methods.size, 0);
for (const [cls, c] of classes) {
  const cppMethods = cpp[cls]?.methods;
  if (!cppMethods) continue;
  for (const m of c.methods.keys()) if (m && cppMethods[m]) cppMethodsMatched++;
}
const totalRuntimeProps = [...classes.values()].reduce((n, c) => n + c.props.size, 0);

// ---------------------------------------------------------------------------
// 1. Generate aseprite.d.lua
// ---------------------------------------------------------------------------
const DOT_CALL_CLASSES = new Set(["App", "AppFS"]);
const DYNAMIC_INDEX = {
  AppCommand: ["Command", "按命令 ID（区分大小写）返回 `Command`；不存在的命令抛 Lua 错误"],
  AppPreferences: ["any", "动态偏好节/键名"],
  PreferencesSection: ["any", "动态偏好键"],
  ThemeColor: ["Color", "按主题颜色 ID 字符串索引返回 `Color`"],
  ThemeDimension: ["integer", "按主题尺寸 ID 字符串索引返回像素整数"],
  JsonObject: ["any", "JSON 对象/数组动态键或 1-based 数字索引"],
  Properties: ["any", "自定义属性键（值为布尔/数字/字符串等）"],
};

// LuaLS ---@operator syntax accepts TYPES ONLY inside parens (no param names),
// and supports arithmetic/bitwise/len/call operators (not tostring/eq/lt/le).
const CLASS_OPERATORS = {
  Command: ["---@operator call(table?): boolean"],
  Properties: ["---@operator call(string): Properties"],
  ImageIterator: ["---@operator call: integer"],
  Point: [
    "---@operator add(Point): Point", "---@operator sub(Point): Point",
    "---@operator mul(number): Point", "---@operator div(number): Point",
    "---@operator unm: Point",
  ],
  Size: [
    "---@operator add(Size): Size", "---@operator sub(Size): Size",
    "---@operator mul(number): Size", "---@operator div(number): Size",
    "---@operator unm: Size",
  ],
  Rectangle: ["---@operator band(Rectangle): Rectangle", "---@operator bor(Rectangle): Rectangle"],
};

// LuaLS inline table types `{ k: fun(): T }` choke on `:` return inside nested fun();
// strip nested fun return annotations inside `{ ... }` and drop `, ...` table tails.
function cleanInlineType(typeStr) {
  if (!typeStr.includes("{")) return typeStr;
  let out = "";
  let depth = 0;
  let segment = "";
  const flushSegment = () => {
    if (depth > 0) {
      segment = segment.replace(/,\s*\.\.\.(?=\s*[,}])/g, "").replace(/\.\.\.\s*,/g, "");
      segment = segment.replace(/(fun\([^)]*\))\s*:\s*[^,)}\]]+/g, "$1");
      out += segment;
      segment = "";
    } else {
      out += segment;
      segment = "";
    }
  };
  for (const ch of typeStr) {
    if (ch === "{") {
      if (depth === 0) flushSegment();
      depth++;
      out += ch;
      continue;
    }
    if (ch === "}") {
      if (depth > 0) {
        depth--;
        if (depth === 0) { flushSegment(); out += ch; continue; }
      }
      out += ch;
      continue;
    }
    if (depth > 0) segment += ch;
    else out += ch;
  }
  if (segment) out += segment;
  return out;
}

function emitClassDts(clsName, c, lines) {
  const desc = CLASS_DESC[clsName] || "";
  if (desc) lines.push(`--- ${sanitizeComment(desc)}`);
  lines.push(`---@class ${clsName}`);

  if (COLLECTIONS[clsName]) {
    const col = COLLECTIONS[clsName];
    lines.push(`---@operator len(): integer`);
    lines.push(`---@field [integer] ${col.elem}`);
    if (col.stringIndex) lines.push(`---@field [string] ${col.elem}`);
  } else {
    if (c.metamethods.has("__len")) lines.push(`---@operator len(): integer`);
  }
  if (DYNAMIC_INDEX[clsName]) {
    const [valType, note] = DYNAMIC_INDEX[clsName];
    lines.push(`--- ${sanitizeComment(note)}`);
    lines.push(`---@field [string] ${valType}`);
  }

  const props = [...c.props.keys()].sort();
  for (const p of props) {
    const entry = PROP_TYPES[clsName]?.[p] || SYNTHETIC_PROPS[`${clsName}.${p}`];
    let [type, note] = entry;
    note = note || "";
    const writable = !SYNTHETIC_READONLY.has(`${clsName}.${p}`) && c.setters.has(p);
    const tag = writable ? "可读写" : "只读";
    const fullNote = [tag, note].filter(Boolean).join(" — ");
    lines.push(`---@field ${p} ${type} # ${sanitizeComment(fullNote)}`);
  }

  for (const op of CLASS_OPERATORS[clsName] || []) lines.push(op);

  const methods = [...c.methods.keys()].sort();
  for (const m of methods) {
    const [paramsStr, ret, note] = METHOD_SIGS[clsName][m];
    const parsed = parseParams(paramsStr);
    if (note) lines.push(`--- ${sanitizeComment(note)}`);
    const fnParts = parsed.map((p) => `${p.name === "..." ? "..." : p.name}${p.optional && p.name !== "..." ? "?" : ""}: ${cleanInlineType(p.type)}`);
    if (DOT_CALL_CLASSES.has(clsName)) {
      lines.push(`---@field ${m} fun(${fnParts.join(", ")})${ret ? `: ${cleanInlineType(ret)}` : ""}`);
    } else {
      // Explicit self param inside fun() is the LuaCATS form that attaches cleanly to @class
      // even when the class name is also a global constructor function.
      lines.push(`---@field ${m} fun(self: ${clsName}${fnParts.length ? ", " + fnParts.join(", ") : ""})${ret ? `: ${cleanInlineType(ret)}` : ""}`);
    }
  }
  lines.push("");
}

const dts = [];
dts.push("---@meta");
dts.push("-- Aseprite Lua API 完整 LuaCATS 类型定义（game-fx fork / Aseprite 1.3.18 同源绑定）。");
dts.push("-- 由 aseprite-docs/lua-api/scripts/build-lua-api.mjs 生成：字段与方法集合来自真机运行时元表快照");
dts.push("-- (api-runtime.json, debug.getregistry)，签名与类型经 C++ src/app/script/*.cpp 源码逐项核对。");
dts.push("-- 用法：在 .luarc.json 中设置 workspace.library = [\"../aseprite-docs/lua-api\"]（或包含本文件的目录）。");
dts.push("-- 注意：本文件描述原生 Aseprite 宿主 API，不含 MCP 桥/PRELUDE 注入的辅助全局。");
dts.push("");

// Special helper classes for plain-table libraries
dts.push("--- `app.pixelColor` 像素编码函数库（普通 table，**只能用点号调用** `app.pixelColor.rgba(...)`，冒号会错位）");
dts.push("---@class PixelColorLib");
for (const [k, t] of Object.entries(PIXEL_COLOR.constants)) dts.push(`---@field ${k} ${t} # 瓦片翻转标志常量`);
for (const [k, [ps, ret, note]] of Object.entries(PIXEL_COLOR.funcs).sort()) {
  const parsed = parseParams(ps);
  const fnParts = parsed.map((p) => `${p.name === "..." ? "..." : p.name}${p.optional && p.name !== "..." ? "?" : ""}: ${cleanInlineType(p.type)}`);
  dts.push(`--- ${sanitizeComment(note)}`);
  dts.push(`---@field ${k} fun(${fnParts.join(", ")}): ${ret}`);
}
dts.push("");

dts.push("--- 全局 `json` 模块（table + metatable）。**必须用点号 `json.decode` / `json.encode`，冒号调用会出错**（见 reference.md）");
dts.push("---@class JsonModule");
dts.push("--- 解析 JSON 字符串，返回 `JsonObject` userdata（对象/数组为 userdata，数字为 Lua float）。解析失败抛 Lua 错误。");
dts.push("---@field decode fun(text: string): JsonObject");
dts.push("--- 把 Lua table 或 `JsonObject` 编码为 JSON 字符串。空 Lua 表编码为 `'[]'`。");
dts.push("---@field encode fun(value: any): string");
dts.push("");

dts.push("--- `fxd`：game-fx fork 内置程序化生成器命名空间（纯函数表，非官方上游 Aseprite API）");
dts.push("---@class FxdModule");
for (const [k, [ps, ret, note]] of Object.entries(FXD_TABLE).sort()) {
  // Namespace keys (fxd.color / fxd.palette) are sub-tables, not functions.
  if (FXD_NAMESPACES[k]) { dts.push(`--- ${sanitizeComment(note)}`); dts.push(`---@field ${k} table`); continue; }
  const parsed = parseParams(ps);
  const fnParts = parsed.map((p) => `${p.name === "..." ? "..." : p.name}${p.optional && p.name !== "..." ? "?" : ""}: ${cleanInlineType(p.type)}`);
  dts.push(`--- ${sanitizeComment(note)}`);
  dts.push(`---@field ${k} fun(${fnParts.join(", ")}): ${ret}`);
}
dts.push("");

const sortedClassNames = [...classes.keys()].sort();
for (const clsName of sortedClassNames) {
  emitClassDts(clsName, classes.get(clsName), dts);
}

// app.pixelColor property on App: override type via field merge — App class already has fields from getters,
// pixelColor is a raw table field not in __getters, so emit extra `---@field` on App block? Simpler: emit raw fields
// directly into the App class above via hook. (Handled below by appending fields in a dedicated block — LuaLS merges
// duplicate @class fields across blocks poorly, so we instead re-emit raw fields inside App block.)
// To keep one clean App block, we remove the App block and re-generate with raw fields appended.

const appExtraRawFields = [
  "--- `app.command` 命令对象（动态命令 ID 索引）",
  "---@field command AppCommand",
  "--- `app.fs` 文件系统 API（点号调用）",
  "---@field fs AppFS",
  "--- `app.os` 系统信息（只读属性，无方法；环境变量用标准库 `os.getenv`）",
  "---@field os AppOS",
  "--- 传给 `--script-param key=value` 的脚本参数表（动态键）",
  "---@field params table<string, any>",
  "--- `app.pixelColor` 像素值编解码表（点号调用）",
  "---@field pixelColor PixelColorLib",
  "--- `app.preferences` 用户偏好对象（动态键访问）",
  "---@field preferences AppPreferences",
];

// Rebuild dts with App extra raw fields merged into App class block:
const fullDts = [];
fullDts.push(...dts.slice(0, dts.length));
// Insert appExtraRawFields right before App's first method block (or before App's end):
// Find `---@class App\n` index and insert before the first line after `---@class App` that is not `---`/`---@` header.
{
  const idx = fullDts.indexOf("---@class App");
  if (idx !== -1) {
    let insertAt = idx + 1;
    while (insertAt < fullDts.length && (fullDts[insertAt].startsWith("---") || fullDts[insertAt].startsWith("---@"))) insertAt++;
    fullDts.splice(insertAt, 0, ...appExtraRawFields);
  }
}

// Globals: app, json, fxd
fullDts.push("--- Aseprite 宿主全局对象（详见 App 类说明与坑点注释）");
fullDts.push("---@type App");
fullDts.push("app = app");
fullDts.push("");
fullDts.push("---@type JsonModule");
fullDts.push("json = json");
fullDts.push("");
fullDts.push("---@type FxdModule");
fullDts.push("fxd = fxd");
fullDts.push("");

// Enum global tables as @class + global variable of that type
for (const en of ENUM_NAMES) {
  fullDts.push(`--- ${sanitizeComment(ENUM_NOTES[en] || en)}`);
  fullDts.push(`---@class ${en}`);
  const entries = RUNTIME.globals[en].keys;
  for (const k of objKeys(entries).sort()) {
    const val = entries[k].value;
    fullDts.push(`---@field ${k} integer # 值 = ${val}`);
  }
  fullDts.push("");
  fullDts.push(`---@type ${en}`);
  fullDts.push(`${en} = ${en}`);
  fullDts.push("");
}

// Optional-field spec classes for table-literal constructors (avoids LuaLS matching literal
// against the runtime userdata class and raising missing-fields).
fullDts.push("--- `Color{...}` 表构造规格（所有键可选；RGB / HSV / HSL / gray / index / tile 任选一组）");
fullDts.push("---@class ColorSpec");
const COLOR_SPEC_FIELDS = [
  ["r?", "integer"], ["g?", "integer"], ["b?", "integer"], ["a?", "integer"],
  ["red?", "integer"], ["green?", "integer"], ["blue?", "integer"], ["alpha?", "integer"],
  ["h?", "number"], ["s?", "number"], ["v?", "number"],
  ["hue?", "number"], ["saturation?", "number"], ["value?", "number"],
  ["l?", "number"], ["lightness?", "number"],
  ["gray?", "number"], ["index?", "integer"], ["tile?", "integer"],
];
for (const [k, t] of COLOR_SPEC_FIELDS) fullDts.push(`---@field ${k} ${t}`);
fullDts.push("");

// Global constructors
for (const name of ctorNames) {
  const info = CONSTRUCTORS[name];
  if (info.doc) fullDts.push(`--- ${sanitizeComment(info.doc)}`);
  for (const ov of info.overloads) fullDts.push(`---@overload ${ov}`);
  const parsed = parseParams(info.mainSig.params);
  for (const p of parsed) fullDts.push(`---@param ${p.name === "..." ? "..." : p.name + (p.optional ? "?" : "")} ${cleanInlineType(p.type)}`);
  fullDts.push(`---@return ${info.mainSig.ret}`);
  fullDts.push(`function ${name}(${paramsToArgList(parsed)}) end`);
  fullDts.push("");
}

// LuaLS sometimes flags globals defined without assignment-to-itself for enums if `ColorMode = ColorMode`
// looks self-referential; use `ColorMode = ColorMode` is fine in ---@meta (runtime assignment of global value).
fs.writeFileSync(path.join(OUT_DIR, "aseprite.d.lua"), fullDts.join("\n"), "utf8");

// ---------------------------------------------------------------------------
// 2. Generate luacheck-globals.lua (read_globals field table)
// ---------------------------------------------------------------------------
function luaQuote(s) {
  return '"' + String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r") + '"';
}

function luaSerialize(v, indent = "  ") {
  if (v === null) return "nil";
  if (typeof v === "boolean" || typeof v === "number") return String(v);
  if (typeof v === "string") return luaQuote(v);
  if (Array.isArray(v)) return "{" + v.map((x) => luaSerialize(x, indent)).join(", ") + "}";
  if (typeof v === "object") {
    const keys = Object.keys(v);
    if (!keys.length) return "{}";
    const isIdent = (k) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k);
    const entries = keys.map((k) => `${isIdent(k) ? k : "[" + luaQuote(k) + "]"} = ${luaSerialize(v[k], indent)}`);
    return "{ " + entries.join(", ") + " }";
  }
  throw new Error("Unsupported value in luaSerialize: " + typeof v);
}

const LC_FN = { type: "function" };
const LC_ANY = { type: "any" };
const lcFields = (obj) => {
  const out = {};
  for (const [k, v] of Object.entries(obj)) out[k] = v;
  return out;
};

const appFields = {};
const appCls = classes.get("App");
for (const p of appCls.props.keys()) appFields[p] = { type: "any", other_fields: true, read_only: !appCls.setters.has(p) };
// App dot/colon methods (open/close/transaction/undo/useTool/alert/...) live in the App metatable,
// not in __getters, so they must be listed explicitly for Luacheck's other_fields=false table.
for (const m of appCls.methods.keys()) appFields[m] = { type: "function", read_only: false };
const fsCls = classes.get("AppFS");
appFields.fs = { type: "table", fields: lcFields(Object.fromEntries([
  ...[...fsCls.methods.keys()].map((m) => [m, { type: "function", read_only: false }]),
  ...[...fsCls.props.keys()].map((p) => [p, { type: "any", other_fields: true, read_only: !fsCls.setters.has(p) }]),
])), other_fields: false };
const osCls = classes.get("AppOS");
appFields.os = { type: "table", fields: lcFields(Object.fromEntries([
  ...[...osCls.props.keys()].map((p) => [p, { type: "any", other_fields: true, read_only: true }]),
])), other_fields: false };
appFields.pixelColor = { type: "table", fields: lcFields(Object.fromEntries([
  ...Object.keys(PIXEL_COLOR.funcs).map((f) => [f, LC_FN]),
  ...Object.keys(PIXEL_COLOR.constants).map((c) => [c, { type: "number" }]),
])), other_fields: false };
appFields.command = { type: "table", other_fields: true };
appFields.preferences = { type: "table", other_fields: true };
appFields.params = { type: "table", other_fields: true };

const readGlobals = {
  app: { type: "table", fields: appFields, other_fields: false },
  json: { type: "table", fields: { decode: LC_FN, encode: LC_FN }, other_fields: false },
  fxd: {
    type: "table",
    fields: {
      ...Object.fromEntries(Object.keys(FXD_TABLE).filter((k) => !FXD_NAMESPACES[k]).map((k) => [k, LC_FN])),
      ...Object.fromEntries(Object.entries(FXD_NAMESPACES).map(([ns, fns]) => [
        ns,
        { type: "table", fields: Object.fromEntries(fns.map((f) => [f, LC_FN])), other_fields: false },
      ])),
    },
    other_fields: false,
  },
};
for (const en of ENUM_NAMES) {
  const fields = {};
  for (const k of objKeys(RUNTIME.globals[en].keys)) fields[k] = { type: "number" };
  readGlobals[en] = { type: "table", fields, other_fields: false };
}
for (const name of ctorNames) readGlobals[name] = { type: "function" };

const sortedReadGlobals = Object.fromEntries(Object.keys(readGlobals).sort().map((k) => [k, readGlobals[k]]));
const lcLua = [
  "-- Luacheck read_globals field table for native Aseprite Lua scripts.",
  "-- Generated by build-lua-api.mjs. Load in .luacheckrc via: read_globals = dofile(path)",
  "-- Field strictness: app, app.fs, app.os, app.pixelColor, json, fxd and all enums use other_fields=false,",
  "-- so typos like app.os.getenv, app.fs.joinpth, ColorMode.RGBA, fxd.unknownOp are flagged.",
  "-- Dynamic tables (app.command, app.preferences, app.params) allow other_fields=true.",
  "return " + luaSerialize(sortedReadGlobals, "  "),
  "",
].join("\n");
fs.writeFileSync(path.join(OUT_DIR, "luacheck-globals.lua"), lcLua, "utf8");

// ---------------------------------------------------------------------------
// 3. Generate reference.md (Chinese full reference)
// ---------------------------------------------------------------------------
const md = [];
md.push("# Aseprite Lua API 全量参考表");
md.push("");
md.push(`> 本文件由 \`aseprite-docs/lua-api/scripts/build-lua-api.mjs\` 自动生成（字段与方法清单来自真机 \`debug.getregistry()\` 元表快照 \`api-runtime.json\`，共 **${Object.keys(RUNTIME.metatables).length} 个元表**（映射为 ${classes.size} 个类）；参数与返回类型经 \`src/app/script/*.cpp\` C++ 源码核对）。勿手改生成表格；改类型与说明请改 \`scripts/api-curated.mjs\` 后重新生成。`);
md.push(">");
md.push("> 配套文件：中文上手与坑点指南 `README.md`、LuaLS 类型定义 `aseprite.d.lua`、Luacheck 全局字段表 `luacheck-globals.lua`。");
md.push("");
md.push("## 目录");
md.push("");
md.push("- [全局构造函数](#全局构造函数)");
md.push("- [枚举常量表](#枚举常量表)");
md.push("- [`app` 全局对象与 `app.*` 子对象](#app-全局对象与子对象)");
md.push("- [`app.pixelColor` 像素值编解码](#apppixelcolor-像素值编解码)");
md.push("- [`json` 模块与 `JsonObject`](#json-模块与-jsonobject)");
md.push("- [`fxd` 程序化生成器（本 fork 扩展）](#fxd-程序化生成器本-fork-扩展)");
md.push("- [各类型成员详表](#各类型成员详表)");
md.push("- [标准库安全改写与 MCP 脚本辅助全局](#标准库安全改写与-mcp-脚本辅助全局)");
md.push("");
md.push("## 全局构造函数");
md.push("");
md.push("| 全局函数 | 支持的调用形式（重载） | 说明 |");
md.push("| --- | --- | --- |");
for (const name of ctorNames) {
  const info = CONSTRUCTORS[name];
  const forms = [...info.overloads, info.mainSig.params ? `fun(${info.mainSig.params}): ${info.mainSig.ret}` : ""].filter(Boolean);
  md.push(`| \`${name}\` | ${forms.map((f) => `\`${f}\``).join("<br>")} | ${(info.doc || "").replace(/\|/g, "\\|")} |`);
}
md.push("");
md.push("## 枚举常量表");
md.push("");
for (const en of ENUM_NAMES) {
  md.push(`### \`${en}\``);
  md.push("");
  if (ENUM_NOTES[en]) md.push(ENUM_NOTES[en]);
  md.push("");
  const entries = RUNTIME.globals[en].keys;
  const ks = objKeys(entries).sort();
  // Compact multi-column value table
  const pairs = ks.map((k) => `\`${en}.${k}\` = \`${entries[k].value}\``);
  const rows = [];
  for (let i = 0; i < pairs.length; i += 2) {
    rows.push(`| ${pairs[i]} | ${pairs[i + 1] || ""} |`);
  }
  md.push("| 常量与值 | 常量与值 |");
  md.push("| --- | --- |");
  md.push(...rows);
  md.push("");
}
md.push("## `app` 全局对象与子对象");
md.push("");
md.push("### `app` 自有原始字段（不是 getter）");
md.push("");
md.push("| 字段 | 类型 | 说明 |");
md.push("| --- | --- | --- |");
md.push("| `app.command` | `AppCommand` | 按命令 ID 取 `Command`（命令 ID 区分大小写；不存在抛错） |");
md.push("| `app.fs` | `AppFS` | 文件系统方法集（点号调用） |");
md.push(`| \`app.os\` | \`AppOS\` | 系统信息（${osCls.props.size} 个只读属性，**无方法**） |`);
md.push("| `app.params` | `table<string, any>` | `--script-param k=v` 传入的参数表 |");
md.push("| `app.pixelColor` | `PixelColorLib` | 像素值编码工具表（**点号调用**） |");
md.push("| `app.preferences` | `AppPreferences` | 偏好动态对象 |");
md.push("");
md.push("### `app` 属性与方法（metatable `__getters`/`__setters`/`App_methods`）");
md.push("");
md.push("| 属性 | 类型 | 读写 | 说明 |");
md.push("| --- | --- | --- | --- |");
for (const p of [...classes.get("App").props.keys()].sort()) {
  const [t, note] = PROP_TYPES.App[p];
  const rw = classes.get("App").setters.has(p) ? "R/W" : "R";
  md.push(`| \`app.${p}\` | \`${t}\` | ${rw} | ${(note || "").replace(/\|/g, "\\|")} |`);
}
md.push("");
md.push("| 方法（点号调用） | 参数 | 返回 | 说明 |");
md.push("| --- | --- | --- | --- |");
for (const m of [...classes.get("App").methods.keys()].sort()) {
  const [ps, ret, note] = METHOD_SIGS.App[m];
  md.push(`| \`app.${m}(...)\` | \`${ps || "—"}\` | ${ret ? `\`${ret}\`` : "无"} | ${(note || "").replace(/\|/g, "\\|")} |`);
}
md.push("");

// Dynamic subobjects details
md.push(`### \`app.os\` ${osCls.props.size} 个只读属性`);
md.push("");
md.push(`${[...osCls.props.keys()].sort().map((p) => `\`${p}\``).join("、")}（类型见 \`aseprite.d.lua\` 的 \`AppOS\`）。**没有 \`app.os.getenv\`**，环境变量用标准库 \`os.getenv\`。`);
md.push("");
md.push("## `app.pixelColor` 像素值编解码");
md.push("");
md.push("**必须用点号调用**：`app.pixelColor.rgba(r, g, b, a)`，冒号 `app.pixelColor:rgba(...)` 会把整个表当第一个参数 `r` 导致报错或全 0。");
md.push("");
md.push("| 函数 / 常量 | 参数 | 返回 | 说明 |");
md.push("| --- | --- | --- | --- |");
for (const [k, [ps, ret, note]] of Object.entries(PIXEL_COLOR.funcs)) {
  md.push(`| \`app.pixelColor.${k}\` | \`${ps}\` | \`${ret}\` | ${note} |`);
}
for (const [k] of Object.entries(PIXEL_COLOR.constants)) {
  md.push(`| \`app.pixelColor.${k}\` | — | \`integer\` | 瓦片翻转位标志常量 |`);
}
md.push("");
md.push("## `json` 模块与 `JsonObject`");
md.push("");
md.push("- `json.decode(text: string): JsonObject`：**必须点号调用** `json.decode(str)`。冒号 `json:decode(str)` 因 C++ 从栈位 1 取字符串而拿不到参数，**返回 0 个值**（赋给变量为 `nil`，放进 `type(json:decode(...))` 会直接报 `bad argument #1 to 'type' (value expected)`）。");
md.push("- `json.encode(value): string`：**必须点号调用**。冒号 `json:encode(t)` 会把 `json` 全局空表自身编码为字符串 `'[]'`（静默产出错误数据！）。");
md.push("- `json.decode` 返回的 `JsonObject` 是 `userdata`（不是 Lua table）：对象键 `d.k`/`d['k']` 或写 `d.k = v`、数组 1-based 索引 `d[i]`（支持写 `d[i] = v`），数字解码为 Lua float；`pairs` 可遍历（对象的 JSON `null` 键会以 `key, nil` 返回，而 Lua `for k, v in pairs` 只检查第一个返回值 `key` 非 nil，所以 `null` 键**也会被迭代出来**）；`tostring(d)` 返回紧凑 JSON 文本。");
md.push("");
md.push("## `fxd` 程序化生成器（本 fork 扩展）");
md.push("");
md.push(`\`fxd\` 是 game-fx fork 注入的纯 Lua/原生辅助函数表（官方原版 Aseprite 没有 \`fxd\`），${Object.keys(FXD_TABLE).filter((k) => !FXD_NAMESPACES[k]).length} 个函数键 + ${Object.keys(FXD_NAMESPACES).length} 个命名空间。命名空间：`);
md.push("");
for (const ns of Object.keys(FXD_NAMESPACES).sort()) {
  md.push(`- **\`fxd.${ns}\`**（子表）：${FXD_NAMESPACES[ns].map((f) => `\`fxd.${ns}.${f}\``).join("、")}`);
}
md.push("");
md.push("| 函数 | 参数 | 返回 | 说明 |");
md.push("| --- | --- | --- | --- |");
for (const [k, [ps, ret, note]] of Object.entries(FXD_TABLE).sort()) {
  if (FXD_NAMESPACES[k]) continue; // namespaces listed above
  md.push(`| \`fxd.${k}\` | \`${ps.replace(/\|/g, "\\|")}\` | \`${ret}\` | ${note.replace(/\|/g, "\\|")} |`);
}
md.push("");
md.push("## 各类型成员详表");
md.push("");
for (const clsName of sortedClassNames) {
  const c = classes.get(clsName);
  md.push(`### \`${clsName}\``);
  md.push("");
  md.push(`- 运行时元表名：${c.mtNames.map((m) => `\`${m}\``).join("、")}`);
  if (COLLECTIONS[clsName]) md.push(`- 索引语义：${COLLECTIONS[clsName].note}`);
  if (CLASS_DESC[clsName]) md.push(`- 说明：${CLASS_DESC[clsName]}`);
  md.push("");

  const props = [...c.props.keys()].sort();
  if (props.length) {
    md.push("#### 属性");
    md.push("");
    md.push("| 属性 | 类型 | 读写 | 说明 |");
    md.push("| --- | --- | --- | --- |");
    for (const p of props) {
      const entry = PROP_TYPES[clsName]?.[p] || SYNTHETIC_PROPS[`${clsName}.${p}`];
      const [t, note] = entry;
      const ro = SYNTHETIC_READONLY.has(`${clsName}.${p}`);
      const rw = !ro && c.setters.has(p) ? "R/W" : "R";
      md.push(`| \`.${p}\` | \`${t}\` | ${rw} | ${(note || "—").replace(/\|/g, "\\|")} |`);
    }
    md.push("");
  }

  const methods = [...c.methods.keys()].sort();
  if (methods.length) {
    md.push("#### 方法");
    md.push("");
    md.push("| 方法 | 参数（不含 self） | 返回 | 说明 |");
    md.push("| --- | --- | --- | --- |");
    for (const m of methods) {
      const [ps, ret, note] = METHOD_SIGS[clsName][m];
      const sep = DOT_CALL_CLASSES.has(clsName) ? "." : ":";
      md.push(`| \`${clsName === "App" || clsName === "AppFS" ? "" : clsName.toLowerCase()}${sep}${m}()\` | \`${(ps || "—").replace(/\|/g, "\\|")}\` | ${ret ? `\`${ret.replace(/\|/g, "\\|")}\`` : "无（0 个返回值）"} | ${(note || "—").replace(/\|/g, "\\|")} |`);
    }
    md.push("");
  }
}

md.push("## 标准库安全改写与 MCP 脚本辅助全局");
md.push("");
md.push("### 标准库差异（`src/app/script/security.cpp`、`engine.cpp`）");
md.push("");
md.push("- 嵌入版本：**Lua 5.4.6**（`third_party/lua/lua.h`），支持 `<close>`、整数除法 `//`、位运算、`utf8` 等 Lua 5.4 特性。");
md.push("- 禁用函数：`os.exit`（直接禁用）与 `os.tmpname`（禁用）。");
md.push("- 需文件/权限访问检查的包装函数（沙箱审批 `ask_access`）：`io.open`、`io.popen`、`io.lines`、`io.input`、`io.output`、`os.execute`、`os.remove`、`os.rename`、`package.loadlib`。");
md.push("- 自定义实现：`os.clock`（高精度计时覆盖）、`print`（Aseprite 控制台/stdout 重定向，worker 模式下无缓冲立即输出）、`dofile`/`loadfile`/`require`（插件包路径 `_PACKAGE_PATH_STACK` 支持）。");
md.push("- **权限检查与 `pcall` 的大坑**：`security.cpp` 的 `ask_access` 通过 `debug.getinfo` 获取调用者源文件路径来匹配脚本权限 SHA1；如果写 `pcall(io.open, path, 'w')`，`io.open` 的直接调用者 C 栈帧 `source` 变成 `'=[C]'`，导致权限哈希失配并触发权限弹窗或拒绝。**必须写成闭包**：`pcall(function() return io.open(path, 'w') end)`。");
md.push("- 扩展免弹窗白名单（本 fork F1）：`aseprite-mcp-unified-bridge`、`gamefx-mcp-bridge` 扩展目录内脚本已获文件 IO 权限。");
md.push("");
md.push("### MCP（`aseprite-mcp-unified`）脚本上下文注入的全局");
md.push("");
md.push("以下全局**仅**在通过本 MCP 工具执行脚本（batch worker / process wrapper / live 桥）时由 `PRELUDE` 注入 `_G`，原生 Aseprite 或 Luacheck 通用配置里**不应当作原生宿主全局**（写纯原生脚本时不依赖它们，或自行 `dofile` 库）：");
md.push("");
md.push("`find_layer`、`normalize_cel`、`cel_img`、`pset`、`resolve_layer`、`target_cel`、`ok_result`、`save`、`get_palette`、`new_tag`、`path_key`、`file_fingerprint`、`mark_sprite_synced`、`color_mode_name`、`blend_mode_name`、`ani_dir_name`、`parse_color`、`palette_index`、`pixel_value`、`pixel_rgba`、`hex_rows`、`render_layers`、`ease`、`fxd_gen_filter`、`fxd_gen_bake_cable`。");
md.push("");

fs.writeFileSync(path.join(OUT_DIR, "reference.md"), md.join("\n"), "utf8");

// Also generate a companion luarc snippet hint in README (not auto-written, referenced in README).
console.log(
  `[build-lua-api] classes=${sortedClassNames.length} (+PixelColorLib/JsonModule/FxdModule), enums=${ENUM_NAMES.length}, ctors=${ctorNames.length}, ` +
  `runtime methods=${totalRuntimeMethods}, runtime props=${totalRuntimeProps} -> aseprite.d.lua (${Buffer.byteLength(fullDts.join("\n"))} B), reference.md, luacheck-globals.lua` +
  ` (cpp_methods_tracked=${Object.values(cpp).filter((v) => v.methods).reduce((n, v) => n + Object.keys(v.methods).length, 0)}, cppMethodsMatched=${cppMethodsMatched})`
);
