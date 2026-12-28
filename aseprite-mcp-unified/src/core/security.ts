// Security & Lua-embedding helpers.
// luaEscape incl. NUL (diivi/aseprite-mcp, MIT); execFile-only execution and
// path policy follow sloplink/aseprite-mcp (MIT).

import { existsSync } from "node:fs";
import { isAbsolute, normalize, resolve, sep } from "node:path";
import { hexToRgba } from "./color.js";

// Escape a string for safe embedding inside a Lua double-quoted literal.
// NUL must be \000 (three digits): Lua's \ddd escape is greedy decimal, so "\0"
// followed by '1'..'9' (or a second digit of the next char) would swallow digits.
export function luaEscape(s: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\0/g, "\\000");
}

// Normalize a filesystem path for Lua (forward slashes, escaped).
export function luaPath(p: string): string {
  return luaEscape(p.replace(/\\/g, "/"));
}

export interface RGBA { r: number; g: number; b: number; a: number }

// Parse #rgb / #rgba / #rrggbb / #rrggbbaa into bytes. Throws on invalid input.
export function parseColor(color: string): RGBA {
  const [r, g, b, a] = hexToRgba(color);
  return { r, g, b, a };
}

// Generate a Lua Color{...} literal from a hex string.
export function luaColor(color: string): string {
  const { r, g, b, a } = parseColor(color);
  return `Color{ r=${r}, g=${g}, b=${b}, a=${a} }`;
}

const IMAGE_EXT = /\.(aseprite|ase|png|gif|jpe?g|bmp|webp|tga|pcx|pcc|ico|flc|fli|svg|qoi|css)$/i;

// Only image formats Aseprite understands, absolute paths only (sloplink policy).
export function checkImagePath(p: string): void {
  if (!isAbsolute(p)) throw new Error(`Path must be absolute: ${p}`);
  if (!IMAGE_EXT.test(p)) throw new Error(`Not a supported image format: ${p}`);
}

// Reject parent-directory traversal on normalized components (diivi policy).
export function rejectTraversal(p: string): void {
  const parts = normalize(p).split(/[\\/]/);
  if (parts.includes("..")) throw new Error("Invalid path: parent directory traversal not allowed");
}

export interface PathPolicy {
  // Directories the file side-channel may read from. Empty = allow any absolute path.
  allowedDirs?: string[];
}

// Resolve a user path against cwd, reject traversal, optionally scope to allowed dirs.
export function resolveUserPath(p: string, policy: PathPolicy = {}): string {
  rejectTraversal(p);
  const abs = isAbsolute(p) ? normalize(p) : resolve(process.cwd(), p);
  if (policy.allowedDirs && policy.allowedDirs.length > 0) {
    const inside = policy.allowedDirs.some((d) => {
      const base = normalize(d);
      return abs === base || abs.startsWith(base + sep);
    });
    if (!inside) throw new Error(`Path outside allowed directories: ${p}`);
  }
  return abs;
}

// Detect the Aseprite executable: env override, common install paths, then PATH.
export function detectAsepritePath(): string {
  const env = process.env.ASEPRITE_PATH;
  if (env) {
    if (existsSync(env)) return env;
    throw new Error(`ASEPRITE_PATH set to "${env}" but file not found`);
  }
  const candidates: string[] =
    process.platform === "win32"
      ? [
          "C:\\Program Files\\Aseprite\\Aseprite.exe",
          "C:\\Program Files (x86)\\Aseprite\\Aseprite.exe",
          "C:\\Program Files (x86)\\Steam\\steamapps\\common\\Aseprite\\Aseprite.exe",
          "C:\\Program Files\\Steam\\steamapps\\common\\Aseprite\\Aseprite.exe",
        ]
      : process.platform === "darwin"
        ? [
            "/Applications/Aseprite.app/Contents/MacOS/aseprite",
            `${process.env.HOME}/Applications/Aseprite.app/Contents/MacOS/aseprite`,
            `${process.env.HOME}/Library/Application Support/Steam/steamapps/common/Aseprite/Aseprite.app/Contents/MacOS/aseprite`,
          ]
        : [
            "/usr/bin/aseprite",
            "/usr/local/bin/aseprite",
            "/snap/bin/aseprite",
            `${process.env.HOME}/.steam/steam/steamapps/common/Aseprite/aseprite`,
          ];
  for (const p of candidates) if (p && existsSync(p)) return p;
  return "aseprite"; // rely on PATH
}

export const DEBUG = process.env.DEBUG === "true";
export function logDebug(msg: string): void {
  if (DEBUG) console.error(`[aseprite-mcp] ${msg}`);
}