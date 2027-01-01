import { existsSync, statSync } from "node:fs";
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

// The batch e2e suite runs REPO_CLI while the GUI-bridge e2e runs REPO_GUI.
// They are separate build trees, so one can be rebuilt without the other and
// the suite then "verifies" a stale binary (this actually happened: B67 was
// fixed and relinked in build-ui, but every e2e kept exercising the 2-day-old
// build-cli exe). Warn loudly when both exist but differ by more than a day.
const EXE_DRIFT_MS = 24 * 60 * 60 * 1000;
function warnExeDrift(): void {
  try {
    if (!existsSync(REPO_CLI) || !existsSync(REPO_GUI)) return;
    const a = statSync(REPO_CLI).mtimeMs, b = statSync(REPO_GUI).mtimeMs;
    if (Math.abs(a - b) > EXE_DRIFT_MS) {
      const older = a < b ? REPO_CLI : REPO_GUI;
      console.warn(
        `[aseprite-paths] build-cli and build-ui aseprite.exe differ by ${(Math.abs(a - b) / 3600000).toFixed(1)}h: ` +
        `${older} is OLDER. e2e may be exercising stale fork code; rebuild both trees.`,
      );
    }
  } catch { /* stat race: not a gate */ }
}
warnExeDrift();

export function findAseprite(...candidates: Array<string | undefined>): string | undefined {
  const found = candidates.filter((p): p is string => Boolean(p)).find((p) => existsSync(p));
  // Skipping must be LOUD (same policy as lua-syntax.test.ts L4): every e2e
  // file does `const maybe = ASEPRITE ? describe : describe.skip`, so without
  // this a machine lacking the build dirs reports a green gate while 10 e2e
  // files (~110 real-binary tests) silently never ran.
  if (!found) {
    console.warn(
      `[aseprite-paths] SKIPPING e2e: no Aseprite binary found. Tried: ${candidates.filter(Boolean).join(", ")}. ` +
      "Build build-cli (or set ASEPRITE_PATH / ASEPRITE_GUI_PATH) to run the real-binary tests.",
    );
  }
  return found;
}
