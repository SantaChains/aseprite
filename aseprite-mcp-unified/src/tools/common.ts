import { luaPath, luaEscape, resolveUserPath } from "../core/security.js";

// Resolve a user-supplied sprite path to an absolute path (cwd-relative allowed).
export function spritePath(file: string): string {
  return resolveUserPath(file);
}

// Lua lines to resolve a sprite by absolute path: reuse an already-open sprite
// (avoids piling up tabs in the live editor; also reuses the batch worker's
// resident copy), only fall back to app.open when it is not loaded yet.
export function luaOpen(absPath: string): string {
  return `local spr = nil
for _, s in ipairs(app.sprites) do
  -- Normalize backslashes: s.filename on Windows uses backslashes while
  -- luaPath produces forward slashes. Comparing raw strings missed open
  -- sprites and re-opened stale copies from disk on every call.
  if (s.filename or ""):gsub("\\\\", "/") == "${luaPath(absPath)}" then spr = s break end
end
if not spr then spr = assert(app.open("${luaPath(absPath)}"), "Cannot open sprite file") end
-- Ops like ChangePixelFormat target the active sprite; the reused copy may not
-- be active when several tabs are open in the live editor.
app.activeSprite = spr`;
}

export const MODE_MAP: Record<string, string> = {
  rgb: "ColorMode.RGB",
  grayscale: "ColorMode.GRAYSCALE",
  indexed: "ColorMode.INDEXED",
};