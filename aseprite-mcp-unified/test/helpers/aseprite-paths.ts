import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Locate the real Aseprite binaries relative to the repo so a fresh clone runs
// the integration tests instead of silently skipping them. Explicit env
// overrides come first for machines with system installs.
const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = join(HERE, "..", "..", "..");
export const REPO_CLI = join(REPO_ROOT, "build-cli", "bin", "aseprite.exe");
export const REPO_GUI = join(REPO_ROOT, "build-ui", "bin", "aseprite.exe");
export const SYSTEM_ASEPRITE = "C:\\Program Files\\Aseprite\\Aseprite.exe";

export function findAseprite(...candidates: Array<string | undefined>): string | undefined {
  return candidates.filter((p): p is string => Boolean(p)).find((p) => existsSync(p));
}
