import { luaPath, resolveUserPath } from "../core/security.js";
import { runBody, type ToolContext } from "./registry.js";

// Resolve a user-supplied sprite path to an absolute path (cwd-relative allowed).
export function spritePath(file: string): string {
  return resolveUserPath(file);
}

// Lua lines to resolve a sprite by absolute path: reuse an already-open sprite
// (avoids piling up tabs in the live editor; also reuses the batch worker's
// resident copy), only fall back to app.open when it is not loaded yet.
// Windows paths are case-insensitive (drive letter casing frequently differs
// between user input and Sprite.filename); compare lowercased there only.
export function luaPathEquals(luaExpr: string, absPath: string): string {
  // Lua forbids method calls on bare string literals: wrap literals in (..).
  if (process.platform !== "win32") return `${luaExpr} == "${luaPath(absPath)}"`;
  return `(${luaExpr}):lower() == ("${luaPath(absPath)}"):lower()`;
}

export function luaOpen(absPath: string): string {
  const key = process.platform === "win32"
    ? absPath.replace(/\\/g, "/").toLowerCase()
    : absPath.replace(/\\/g, "/");
  return `local __lua_path = "${luaPath(absPath)}"
local __path_key = "${luaPath(key)}"
local __disk_fp = file_fingerprint(__lua_path)
local spr = nil
for _, s in ipairs(app.sprites) do
  -- Normalize backslashes: s.filename on Windows uses backslashes while
  -- luaPath produces forward slashes. Comparing raw strings missed open
  -- sprites and re-opened stale copies from disk on every call.
  if ${luaPathEquals('(s.filename or ""):gsub("\\\\", "/")', absPath)} then spr = s break end
end
-- B56: in batch mode (SAVE_FILE ~= false) another process may have rewritten
-- the file on disk. If the worker's in-memory copy no longer matches the disk
-- fingerprint recorded at last open/save, drop the stale copy and reopen.
-- Live mode (SAVE_FILE == false) NEVER auto-closes artist tabs.
if spr and SAVE_FILE ~= false and __disk_fp then
  local __prev_fp = _G.__mcp_disk_fp and _G.__mcp_disk_fp[__path_key]
  if __prev_fp and __prev_fp ~= __disk_fp then
    local ok_close = pcall(function() spr:close() end)
    local still_open = false
    for _, s in ipairs(app.sprites) do if s == spr then still_open = true break end end
    if ok_close and not still_open then spr = nil end
  end
end
if not spr then spr = assert(app.open("${luaPath(absPath)}"), "Cannot open sprite file") end
-- Ops like ChangePixelFormat target the active sprite; the reused copy may not
-- be active when several tabs are open in the live editor.
app.activeSprite = spr
-- Expose target sprite to pset() (declared in PRELUDE before local spr exists)
-- so putPixel receives native pixel values for INDEXED/GRAY images.
_G.__mcp_spr = spr
_G.__mcp_disk_fp = _G.__mcp_disk_fp or {}
if __disk_fp and SAVE_FILE ~= false then _G.__mcp_disk_fp[__path_key] = __disk_fp end`;
}

export const MODE_MAP: Record<string, string> = {
  rgb: "ColorMode.RGB",
  grayscale: "ColorMode.GRAYSCALE",
  indexed: "ColorMode.INDEXED",
};

// Total read budget per tool call and per internal hex transport strip. A full
// 1024x1024 hex dump is ~8.6MB of JSON, which would blow through the live WS
// 8MB maxPayload and drop the bridge; transport strips are also kept below
// the live bridge's 5 MiB print clamp (see HEX_CHUNK_PIXELS below).
export const MAX_READ_PIXELS = 4 * 1024 * 1024;
// Each strip stays under the live bridge's 5 MiB _eval print budget
// (extension/main.lua PRINT_BUDGET_BYTES): each cell is an 8-hex string in a
// JSON row and costs up to 14 encoded bytes (quoted hex + escaped quotes +
// separator). 300k cells * 14 = ~4.2MB, leaving ~1MB headroom. At 400k a
// 1024-wide strip (390 rows) exceeded 5 MiB and the bridge clamped the result
// line mid-JSON, failing parseResult on view_sprite/read_pixels of large live
// sprites (U57).
export const HEX_CHUNK_PIXELS = 300_000;

export interface HexReadResult {
  rows: string[][]; // token rows from hex_rows (8-char RRGGBBAA, or "." when dotted)
  x: number; y: number; w: number; h: number;
}

// setupLua must define `img` (Image or nil for an all-transparent cel), and
// numeric locals RX, RY, RW, RH (sprite-space rect) and OX, OY (image-local
// offset added to sprite coordinates: OX = -cel.position.x, OY = -cel.position.y
// for a cel's own image, or 0, 0 for a full-canvas image).
export async function readHexRowsChunked(
  ctx: ToolContext, setupLua: string, dotted: boolean,
): Promise<{ ok: true; value: HexReadResult } | { ok: false; error: string }> {
  const probe = await runBody(ctx, `${setupLua}\nok_result({ x = RX, y = RY, w = RW, h = RH, empty = (img == nil) })`);
  if (!probe.ok) return { ok: false, error: probe.error ?? "read failed" };
  const x = Number(probe.data?.x ?? 0), y = Number(probe.data?.y ?? 0);
  const w = Math.trunc(Number(probe.data?.w ?? 0)), h = Math.trunc(Number(probe.data?.h ?? 0));
  if (!Number.isFinite(w) || !Number.isFinite(h) || w < 0 || h < 0) {
    return { ok: false, error: `Invalid read dimensions ${String(probe.data?.w)}x${String(probe.data?.h)}` };
  }
  if (w === 0 || h === 0) return { ok: true, value: { rows: [], x, y, w, h } };
  if (w * h > MAX_READ_PIXELS) {
    return { ok: false, error: `Region ${w}x${h} (${w * h} pixels) exceeds the ${MAX_READ_PIXELS}-pixel read limit; narrow width/height to a smaller crop.` };
  }
  if (probe.data?.empty) {
    const token = dotted ? "." : "00000000";
    const row = Array.from({ length: w }, () => token);
    return { ok: true, value: { rows: Array.from({ length: h }, () => [...row]), x, y, w, h } };
  }
  const rowsPerChunk = Math.max(1, Math.floor(HEX_CHUNK_PIXELS / w));
  const rows: string[][] = [];
  const dottedLua = dotted ? "true" : "false";
  for (let y0 = y; y0 < y + h; y0 += rowsPerChunk) {
    const yEnd = Math.min(y + h - 1, y0 + rowsPerChunk - 1);
    const script = `${setupLua}
ok_result({ rows = hex_rows(spr, img, OX + ${x}, OY + ${y0}, OX + ${x + w - 1}, OY + ${yEnd}, ${dottedLua}) })`;
    const r = await runBody(ctx, script);
    if (!r.ok) return { ok: false, error: r.error ?? "read failed" };
    for (const row of (r.data?.rows as string[][]) ?? []) {
      rows.push(row);
    }
  }
  return { ok: true, value: { rows, x, y, w, h } };
}