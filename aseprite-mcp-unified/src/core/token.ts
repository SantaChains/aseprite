// Single source of truth for the live-bridge pairing token (shared by the MCP
// server entry and `setup`/`doctor` CLI commands so they can never disagree).

import { randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export function defaultTokenFilePath(): string {
  return join(homedir(), ".aseprite-mcp-unified", "token");
}

export function tokenFilePath(): string {
  return process.env.ASEPRITE_MCP_TOKEN_FILE?.trim() || defaultTokenFilePath();
}

export async function getOrCreateToken(renew = false): Promise<string> {
  const file = tokenFilePath();
  const env = process.env.ASEPRITE_MCP_TOKEN?.trim();
  if (env && !renew) return env;
  if (!renew) {
    try {
      const existing = (await readFile(file, "utf-8")).trim();
      if (existing) return existing;
    } catch { /* first run or unreadable; generate below */ }
  }
  const token = randomBytes(24).toString("hex");
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, token + "\n", { mode: 0o600 });
  await chmod(file, 0o600).catch(() => {});
  return token;
}
