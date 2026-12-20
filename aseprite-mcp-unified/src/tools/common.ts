import { luaPath, resolveUserPath } from "../core/security.js";

// Resolve a user-supplied sprite path to an absolute path (cwd-relative allowed).
export function spritePath(file: string): string {
  return resolveUserPath(file);
}

// Lua lines to open a sprite by absolute path, failing loudly if missing.
export function luaOpen(absPath: string): string {
  return `local spr = assert(app.open("${luaPath(absPath)}"), "Cannot open sprite file")`;
}

export const MODE_MAP: Record<string, string> = {
  rgb: "ColorMode.RGB",
  grayscale: "ColorMode.GRAYSCALE",
  indexed: "ColorMode.INDEXED",
};