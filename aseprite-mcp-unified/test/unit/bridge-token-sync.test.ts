import { afterEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderBridgePref, updateInstalledBridgeToken } from "../../src/cli-setup.js";

const dirs: string[] = [];
const prevEnvFolder = process.env.ASEPRITE_USER_FOLDER;
afterEach(() => {
  if (prevEnvFolder === undefined) delete process.env.ASEPRITE_USER_FOLDER;
  else process.env.ASEPRITE_USER_FOLDER = prevEnvFolder;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function mkTemp() {
  const d = mkdtempSync(join(tmpdir(), "unified-tok-"));
  dirs.push(d);
  return d;
}

describe("B18 token rotation syncs installed bridge __pref.lua", () => {
  it("renderBridgePref preserves port/allowLua AND extra prefs (pinPort/autoDiscover) while replacing token safely", () => {
    const out = renderBridgePref('return {token="old-tok-1234567890", port = 19223, allowLua = true, pinPort=true, autoDiscover=false}\n', "brand-new-token-abcdef123456");
    expect(out).toContain('token="brand-new-token-abcdef123456"');
    expect(out).toContain("19223");
    expect(out).toMatch(/allowLua\s*=\s*true/);
    expect(out).toContain("pinPort=true");
    expect(out).toContain("autoDiscover=false");
    expect(out).not.toContain("old-tok");
  });

  it("renderBridgePref falls back to defaults when pref file is missing/garbage", () => {
    const out = renderBridgePref(null, "t0ken-value-123456");
    expect(out.replace(/\s+/g, " ")).toContain('token="t0ken-value-123456"');
    expect(out).toContain("port=9123");
    expect(out).toContain("allowLua=false");
  });

  it("updateInstalledBridgeToken updates existing portable __pref.lua only (no phantom dirs)", () => {
    delete process.env.ASEPRITE_USER_FOLDER;
    const root = mkTemp();
    // Portable layout: <bin>/aseprite.ini exists next to exe
    const bin = join(root, "bin");
    const prefDir = join(bin, "extensions", "aseprite-mcp-unified-bridge");
    mkdirSync(prefDir, { recursive: true });
    writeFileSync(join(bin, "aseprite.ini"), "");
    writeFileSync(join(prefDir, "__pref.lua"), 'return {token="stale", port=9123, allowLua=true}\n');

    const exe = join(bin, "aseprite.exe");
    const updated = updateInstalledBridgeToken("fresh-hex-token-0123456789abcdef", exe);
    expect(updated).toEqual([join(prefDir, "__pref.lua")]);
    const after = readFileSync(join(prefDir, "__pref.lua"), "utf8");
    expect(after).toContain('token="fresh-hex-token-0123456789abcdef"');
    expect(after).toContain("allowLua=true");

    // Non-installed candidate (data/extensions without __pref.lua) must NOT be created
    expect(existsSync(join(bin, "data", "extensions", "aseprite-mcp-unified-bridge", "__pref.lua"))).toBe(false);
  });

  it("respects ASEPRITE_USER_FOLDER override", () => {
    const profile = mkTemp();
    process.env.ASEPRITE_USER_FOLDER = profile;
    const prefDir = join(profile, "extensions", "aseprite-mcp-unified-bridge");
    mkdirSync(prefDir, { recursive: true });
    writeFileSync(join(prefDir, "__pref.lua"), 'return {token="stale", port=9155, allowLua=false}\n');
    const updated = updateInstalledBridgeToken("env-token-1234567890abcdef", join(mkTemp(), "aseprite.exe"));
    expect(updated).toContain(join(prefDir, "__pref.lua"));
    expect(readFileSync(join(prefDir, "__pref.lua"), "utf8")).toContain("port=9155");
    expect(readFileSync(join(prefDir, "__pref.lua"), "utf8")).toContain("env-token-1234567890abcdef");
  });
});
