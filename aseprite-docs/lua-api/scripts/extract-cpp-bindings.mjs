// Scan Aseprite C++ Lua bindings (src/app/script/*.cpp) to cross-check the runtime
// metatable dump and extract per-method argument-type hints from stack indices.
//
// Usage:
//   node aseprite-docs/lua-api/scripts/extract-cpp-bindings.mjs [out.json]
//
// Pure Node.js (ESM), no external dependencies. Paths resolved relative to this file
// so it works from any current working directory.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
// aseprite-docs/lua-api/scripts -> repo root is ../../..
export const REPO_ROOT = path.resolve(HERE, "..", "..", "..");
export const SCRIPT_DIR = path.join(REPO_ROOT, "src", "app", "script");

function extractBraces(src, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < src.length; i++) {
    const c = src[i];
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return src.slice(openIdx, i + 1);
    }
  }
  return src.slice(openIdx);
}

function findFunctionBody(src, funcName) {
  // Find definition `... funcName(lua_State* L) ... {` (not call site).
  const re = new RegExp(`(?:^|\\n)[\\w:<>,\\s*&]+\\b${funcName}\\s*\\(lua_State\\s*\\*\\s*L[^)]*\\)\\s*(?:const\\s*)?\\{`, "m");
  const m = re.exec(src);
  if (!m) return "";
  const open = src.indexOf("{", m.index + m[0].length - 2);
  const start = src.lastIndexOf("{", m.index + m[0].length - 1);
  return extractBraces(src, start !== -1 && src.slice(start, m.index + m[0].length).includes(")") ? start : open);
}

// Map C++ object template type T (used with get_obj<T>/may_get_obj<T>/push_new<T>) to runtime metatable name.
function buildTypeToMtMap(srcAll) {
  const map = new Map();
  // using Foo = ns::Bar; aliases
  const aliases = new Map();
  for (const m of srcAll.matchAll(/\busing\s+([A-Za-z_]\w*)\s*=\s*([\w:<>]+)\s*;/g)) {
    aliases.set(m[1], m[2]);
  }
  for (const m of srcAll.matchAll(/DEF_MTNAME\(\s*([\w:]+)\s*\)/g)) {
    map.set(m[1], m[1]);
    aliases.set(m[1], m[1]);
  }
  for (const m of srcAll.matchAll(/DEF_MTNAME_ALIAS\(\s*([\w:]+)\s*,\s*([\w:<>]+)\s*\)/g)) {
    map.set(m[2], m[1]);
  }
  // Map aliases: `using Sprite = doc::Sprite;` with DEF_MTNAME(doc::Sprite)
  for (const [alias, target] of aliases) {
    if (map.has(target)) map.set(alias, map.get(target));
  }
  map.set("Color", "app::Color");
  map.set("app::Color", "app::Color");
  map.set("Image", "ImageObj");
  map.set("ImageObj", "ImageObj");
  map.set("Brush", "BrushObj");
  map.set("BrushObj", "BrushObj");
  map.set("Sprite", "doc::Sprite");
  map.set("doc::Sprite", "doc::Sprite");
  map.set("Palette", "PaletteObj");
  map.set("PaletteObj", "PaletteObj");
  map.set("gfx::Point", "gfx::Point");
  map.set("gfx::Size", "gfx::Size");
  map.set("gfx::Rect", "gfx::Rect");
  map.set("Rectangle", "gfx::Rect");
  map.set("Point", "gfx::Point");
  map.set("Size", "gfx::Size");
  map.set("Selection", "SelectionObj");
  map.set("SelectionObj", "SelectionObj");
  map.set("ColorSpace", "gfx::ColorSpace");
  map.set("gfx::ColorSpace", "gfx::ColorSpace");
  map.set("Layer", "Layer");
  map.set("Cel", "Cel");
  map.set("Frame", "FrameObj");
  map.set("FrameObj", "FrameObj");
  map.set("Tag", "Tag");
  map.set("Slice", "Slice");
  map.set("Tileset", "Tileset");
  map.set("Tile", "Tile");
  map.set("Dialog", "Dialog");
  map.set("Timer", "Timer");
  map.set("WebSocket", "WebSocket");
  map.set("ImageSpec", "doc::ImageSpec");
  map.set("doc::ImageSpec", "doc::ImageSpec");
  map.set("Grid", "Grid");
  map.set("Uuid", "Uuid");
  map.set("base::Version", "base::Version");
  map.set("Version", "base::Version");
  return map;
}

const TYPE_HINTS = [
  { re: /\bluaL_optinteger\s*\(\s*L\s*,\s*(\d+)/g, type: "integer", opt: true },
  { re: /\bluaL_checkinteger\s*\(\s*L\s*,\s*(\d+)/g, type: "integer", opt: false },
  { re: /\blua_tointeger\s*\(\s*L\s*,\s*(\d+)/g, type: "integer", opt: true },
  { re: /\bluaL_optnumber\s*\(\s*L\s*,\s*(\d+)/g, type: "number", opt: true },
  { re: /\bluaL_checknumber\s*\(\s*L\s*,\s*(\d+)/g, type: "number", opt: false },
  { re: /\blua_tonumber\s*\(\s*L\s*,\s*(\d+)/g, type: "number", opt: true },
  { re: /\bluaL_optstring\s*\(\s*L\s*,\s*(\d+)/g, type: "string", opt: true },
  { re: /\bluaL_checkstring\s*\(\s*L\s*,\s*(\d+)/g, type: "string", opt: false },
  { re: /\blua_tostring\s*\(\s*L\s*,\s*(\d+)/g, type: "string", opt: true },
  { re: /\blua_istable\s*\(\s*L\s*,\s*(\d+)/g, type: "table", opt: true },
  { re: /\bluaL_checktype\s*\(\s*L\s*,\s*(\d+)\s*,\s*LUA_TTABLE/g, type: "table", opt: false },
  { re: /\blua_istable\s*\(\s*L\s*,\s*(\d+)/g, type: "table", opt: false },
  { re: /\blua_toboolean\s*\(\s*L\s*,\s*(\d+)/g, type: "boolean", opt: true },
  { re: /\blua_isboolean\s*\(\s*L\s*,\s*(\d+)/g, type: "boolean", opt: false },
  { re: /\bconvert_args_into_point\s*\(\s*L\s*,\s*(\d+)/g, type: "Point", opt: false },
  { re: /\bconvert_args_into_size\s*\(\s*L\s*,\s*(\d+)/g, type: "Size", opt: false },
  { re: /\bconvert_args_into_rect\s*\(\s*L\s*,\s*(\d+)/g, type: "Rectangle", opt: false },
  { re: /\bmay_get_image_from_arg\s*\(\s*L\s*,\s*(\d+)/g, type: "Image", opt: false },
];

export function extractCppBindings() {
  const files = fs.readdirSync(SCRIPT_DIR).filter((f) => f.endsWith(".cpp")).sort();
  const perFile = files.map((f) => ({ file: f, text: fs.readFileSync(path.join(SCRIPT_DIR, f), "utf8") }));
  const srcAll = perFile.map((f) => f.text).join("\n");
  const typeToMt = buildTypeToMtMap(srcAll);

  const out = {};
  for (const { text } of perFile) {
    // Resolve `using T = ns::U;` local aliases inside this file for REG_CLASS(L, T).
    const localAlias = new Map();
    for (const m of text.matchAll(/\busing\s+([A-Za-z_]\w*)\s*=\s*([\w:<>]+)\s*;/g)) localAlias.set(m[1], m[2]);

    // Collect REG_CLASS(L, Token) occurrences with token T -> methods table T_methods / properties T_properties.
    for (const m of text.matchAll(/REG_CLASS\(\s*L\s*,\s*([A-Za-z_:]\w*)\s*\)/g)) {
      const tok = m[1];
      const resolved = localAlias.get(tok) || tok;
      const mtString = typeToMt.get(resolved) || typeToMt.get(tok) || resolved;
      if (!mtString || mtString.startsWith("ImageIteratorObj<")) continue;

      // luaL_Reg <tok>_methods[] = { ... }
      const mtEntry = { methods: {}, properties: {} };
      const methodsRe = new RegExp(`(?:const\\s+)?luaL_Reg\\s+${tok}_methods\\[\\]\\s*=\\s*`);
      const mm = methodsRe.exec(text);
      if (mm) {
        const block = extractBraces(text, text.indexOf("{", mm.index + mm[0].length - 1));
        for (const e of block.matchAll(/\{\s*"([^"]+)"\s*,\s*([A-Za-z_]\w*)\s*\}/g)) {
          if (e[1].startsWith("__")) continue;
          const cfunc = e[2];
          const body = findFunctionBody(srcAll, cfunc);
          const args = {};
          const optsTableKeys = new Set();
          for (const h of TYPE_HINTS) {
            for (const hm of body.matchAll(h.re)) {
              const pos = Number(hm[1]);
              if (pos < 2 || pos > 10) continue; // stack 1 is self for methods
              args[pos] ??= new Set();
              args[pos].add(h.type + (h.opt ? "?" : ""));
            }
          }
          for (const gm of body.matchAll(/may_get_obj<([\w:<>]+)>\s*\(\s*L\s*,\s*(\d+)/g)) {
            const pos = Number(gm[2]);
            if (pos < 2 || pos > 10) continue;
            const cls = typeToMt.get(gm[1]);
            if (cls) { args[pos] ??= new Set(); args[pos].add(mtToLuaClass(cls)); }
          }
          for (const gm of body.matchAll(/get_(?:doc)?obj<([\w:<>]+)>\s*\(\s*L\s*,\s*(\d+)/g)) {
            const pos = Number(gm[2]);
            if (pos < 2 || pos > 10) continue;
            const cls = typeToMt.get(gm[1]);
            if (cls) { args[pos] ??= new Set(); args[pos].add(mtToLuaClass(cls)); }
          }
          // Table option keys accessed via lua_getfield(L, 2, "key") or after pushing arg 2
          if ([...Object.keys(args)].length === 1 && args[2]) {
            for (const km of body.matchAll(/lua_getfield\s*\(\s*L\s*,\s*-?\d+\s*,\s*"([^"]+)"\s*\)/g)) optsTableKeys.add(km[1]);
          }
          mtEntry.methods[e[1]] = {
            cfunc,
            hints: Object.fromEntries(Object.entries(args).map(([k, v]) => [k, [...v].join("|")])),
            optionKeys: optsTableKeys.size ? [...optsTableKeys] : undefined,
            snippet: body.slice(0, 700),
          };
        }
      }

      const propsRe = new RegExp(`(?:const\\s+)?Property\\s+${tok}_properties\\[\\]\\s*=\\s*`);
      const pm = propsRe.exec(text);
      if (pm) {
        const block = extractBraces(text, text.indexOf("{", pm.index + pm[0].length - 1));
        for (const e of block.matchAll(/\{\s*"([^"]+)"\s*,\s*([A-Za-z_]\w*)\s*,\s*([A-Za-z_]\w*|nullptr)\s*\}/g)) {
          const gbody = findFunctionBody(srcAll, e[2]);
          let pushType = "unknown";
          if (/lua_pushboolean/.test(gbody)) pushType = "boolean";
          else if (/lua_pushinteger|lua_pushnumber/.test(gbody)) pushType = "number";
          else if (/lua_pushstring/.test(gbody)) pushType = "string";
          const objPush = gbody.match(/push_new<([\w:<>]+)>|push_docobj(?:<[\w:<>]+>)?\([^;]*?([\w:]+)\(|push_obj\([^,]+,\s*[^)]+\)/);
          mtEntry.properties[e[1]] = { getter: e[2], setter: e[3] === "nullptr" ? null : e[3], hint: pushType, objPush: objPush ? objPush[0] : undefined };
        }
      }

      // Only merge non-empty entries; some REG_CLASS tokens share metatable via alias (Image).
      if (Object.keys(mtEntry.methods).length || Object.keys(mtEntry.properties).length) {
        out[mtString] ??= { methods: {}, properties: {} };
        Object.assign(out[mtString].methods, mtEntry.methods);
        Object.assign(out[mtString].properties, mtEntry.properties);
      }
    }
  }

  // Plain global-table functions: app.pixelColor, json
  out.__plain = {};
  for (const [cfile, prefix] of [["pixel_color_object.cpp", "app.pixelColor"], ["json_class.cpp", "json"]]) {
    const f = perFile.find((x) => x.file === cfile);
    if (!f) continue;
    for (const m of f.text.matchAll(/\{\s*"([^"]+)"\s*,\s*([A-Za-z_]\w*)\s*\}/g)) {
      const body = findFunctionBody(srcAll, m[2]);
      if (!body) continue;
      const pos = new Set();
      // Real C API spellings: luaL_check*/luaL_opt* (auxlib) and lua_to*/lua_is* —
      // the old `lua_L_check` alternation never matched anything.
      for (const pm of body.matchAll(/(?:lua[LO]_(?:check|opt)\w*|lua_to\w+|lua_is\w+)\s*\(\s*L\s*,\s*(\d+)/g)) {
        const p = Number(pm[1]);
        if (p >= 1 && p <= 10) pos.add(p);
      }
      out.__plain[`${prefix}.${m[1]}`] = { maxPos: pos.size ? Math.max(...pos) : 0, snippet: body.slice(0, 600) };
    }
  }
  return out;
}

// Placeholder replaced by build-lua-api's authoritative map; kept minimal for standalone hints.
export function mtToLuaClass(mt) {
  const M = {
    "app::Color": "Color", "doc::Sprite": "Sprite", "ImageObj": "Image", "BrushObj": "Brush",
    "gfx::Point": "Point", "gfx::Size": "Size", "gfx::Rect": "Rectangle", "gfx::ColorSpace": "ColorSpace",
    "PaletteObj": "Palette", "SelectionObj": "Selection", "FrameObj": "Frame", "base::Version": "Version",
    "doc::ImageSpec": "ImageSpec", "Layer": "Layer", "Cel": "Cel", "Tag": "Tag", "Slice": "Slice",
    "Tileset": "Tileset", "Tile": "Tile", "Dialog": "Dialog", "Timer": "Timer", "WebSocket": "WebSocket",
    "Grid": "Grid", "Uuid": "Uuid", "Sprite": "Sprite", "Image": "Image", "Color": "Color",
  };
  return M[mt] || mt;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = extractCppBindings();
  const outPath = process.argv[2];
  if (outPath) fs.writeFileSync(outPath, JSON.stringify(res, null, 2), "utf8");
  let mCount = 0, pCount = 0;
  for (const [mt, v] of Object.entries(res)) {
    if (mt === "__plain") continue;
    mCount += Object.keys(v.methods).length;
    pCount += Object.keys(v.properties).length;
  }
  console.log(`extract-cpp-bindings: ${mCount} methods, ${pCount} properties${outPath ? " -> " + outPath : ""}`);
}
