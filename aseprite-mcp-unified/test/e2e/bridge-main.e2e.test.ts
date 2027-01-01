import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import net from "node:net";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LiveBackend } from "../../src/backend/live.js";
import { BatchBackend } from "../../src/backend/batch.js";
import { BackendRouter } from "../../src/backend/router.js";
import { seedScriptAccess } from "../../src/cli-setup.js";
import { drawingTools } from "../../src/tools/drawing.js";
import { viewTools } from "../../src/tools/view.js";
import { runLuaTool } from "../../src/tools/script.js";
import { REPO_GUI, findAseprite } from "../helpers/aseprite-paths.js";

// Real GUI Aseprite loading the REAL extension/main.lua bridge (not the minimal
// scripted client used by live.e2e.test.ts). Verifies extension autoload + HMAC,
// B38 bridge-side preserveActive tab restoration, activeSpriteId reporting,
// B47 _G.watch hygiene and _backup on-disk file verification, and run_lua.
const ASEPRITE_GUI = findAseprite(process.env.ASEPRITE_GUI_PATH, REPO_GUI);
const maybe = ASEPRITE_GUI ? describe : describe.skip;

const TOKEN = "bridge-main-e2e-token-0123456789abcdef";

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const addr = s.address() as { port: number };
      s.close(() => resolve(addr.port));
    });
  });
}

maybe("bridge main.lua extension e2e (real GUI Aseprite extension host)", () => {
  let dir: string, profile: string, extDir: string, port: number, fileA: string, fileB: string;
  let live: LiveBackend;
  let batch: BatchBackend;
  let router: BackendRouter;
  let ase: ChildProcess | null = null;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "mcp-bridge-main-"));
    profile = join(dir, "profile");
    extDir = join(profile, "extensions", "aseprite-mcp-unified-bridge");
    mkdirSync(extDir, { recursive: true });
    port = await freePort();
    fileA = join(dir, "sprite-a.aseprite").replace(/\\/g, "/");
    fileB = join(dir, "sprite-b.aseprite").replace(/\\/g, "/");

    for (const f of ["main.lua", "sha256.lua", "package.json"]) {
      writeFileSync(join(extDir, f), readFileSync(join(process.cwd(), "extension", f)));
    }
    writeFileSync(
      join(extDir, "__pref.lua"),
      `return {token="${TOKEN}",port=${port},allowLua=true,pinPort=true,autoDiscover=false}\n`,
    );
    const iniPath = join(profile, "aseprite.ini");
    writeFileSync(iniPath, "[extensions]\naseprite-mcp-unified-bridge=true\n");
    seedScriptAccess(iniPath, join(extDir, "main.lua"));

    live = new LiveBackend({
      port, token: TOKEN, asepritePath: ASEPRITE_GUI!,
      autosaveDir: join(dir, "backups"), timeoutMs: 30000,
    });
    await live.ensureListening();
    batch = new BatchBackend(ASEPRITE_GUI!, { worker: true, timeoutMs: 30000, profileDir: join(dir, "batch-profile") });
    router = new BackendRouter(live, batch);

    ase = spawn(ASEPRITE_GUI!, [], {
      env: { ...process.env, ASEPRITE_USER_FOLDER: profile },
      stdio: "ignore",
    });
    for (let i = 0; i < 300 && !live.isConnected; i++) await new Promise((r) => setTimeout(r, 100));
    if (!live.isConnected) throw new Error("Real bridge extension main.lua did not connect within 30s");
  }, 60000);

  afterAll(async () => {
    if (ase?.pid) {
      await new Promise<void>((resolve) => {
        execFile("taskkill", ["/PID", String(ase!.pid), "/T", "/F"], () => resolve());
      });
      ase = null;
    }
    await live?.close();
    await batch?.close();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  });

  it("autoloads the real bridge and creates two sprites with sprite A active", async () => {
    const r = await live.exec(`
local sa = Sprite(8, 8, ColorMode.RGB)
sa:saveAs("${fileA}")
local sb = Sprite(8, 8, ColorMode.RGB)
sb:saveAs("${fileB}")
-- Close B so later read-only tools exercise luaOpen's app.open fallback too.
sb:close()
app.activeSprite = sa
ok_result({ aName = sa.filename, count = #app.sprites })
`, { mutating: true, preserveActive: false });
    expect(r.ok, String(r.error)).toBe(true);
    expect(Number(r.data?.count)).toBe(1);
  });

  it("read-only read_pixels on another file restores the artist's active sprite in the bridge", async () => {
    const readPixels = drawingTools.find((t) => t.name === "read_pixels")!;
    const out = await readPixels.handler({ file: fileB, x: 0, y: 0, width: 2, height: 2 }, { backend: router } as never);
    expect((out as { isError?: boolean }).isError).toBeFalsy();

    // Verify with an explicit active-only probe that does NOT itself switch tabs.
    const probe = await live.exec(`ok_result({ fn = app.activeSprite and app.activeSprite.filename or "", n = #app.sprites })`);
    expect(probe.ok).toBe(true);
    expect(String(probe.data?.fn).replace(/\\/g, "/").toLowerCase()).toBe(fileA.toLowerCase());
    // B was opened by read_pixels; both tabs are fine, active must be A.
  });

  it("preserveActive restores active sprite even when the read-only script throws", async () => {
    const r = await live.exec(`
local sb = assert(app.open("${fileB}"))
error("intentional read failure")
`, { mutating: false, preserveActive: true });
    expect(r.ok).toBe(false);
    expect(r.error).toContain("intentional read failure");
    const probe = await live.exec(`ok_result({ fn = app.activeSprite and app.activeSprite.filename or "" })`);
    expect(String(probe.data?.fn).replace(/\\/g, "/").toLowerCase()).toBe(fileA.toLowerCase());
  });

  it("B57: bridge _eval xpcall maps Lua runtime errors to tool body line with source excerpt", async () => {
    const r = await live.exec("local __b57_a = 1\nlocal __b57_b = 2\nerror('live_boom_b57')");
    expect(r.ok).toBe(false);
    expect(r.error).toContain("body line 3");
    expect(r.error).toContain("live_boom_b57");
    expect(r.error).toContain("> error('live_boom_b57')");
    // Helper error raised inside PRELUDE (chunk line < bodyStartLine) still maps via traceback caller frame.
    const h = await live.exec("local __a = 1\nlocal __b = 2\ntarget_cel(app.sprite, nil, 999, true)");
    expect(h.ok).toBe(false);
    expect(h.error).toContain("body line 3");
    expect(h.error).toContain("Frame out of range: 999");
    expect(h.error).toContain("> target_cel(app.sprite, nil, 999, true)");
  });

  it("keeps active switch on mutating ops (preserveActive=false) and reports authoritative activeSpriteId", async () => {
    const r = await live.exec(`
local sb = assert(app.open("${fileB}"))
app.activeSprite = sb
ok_result({ opened = true })
`, { mutating: true, preserveActive: false });
    expect(r.ok).toBe(true);
    const probe = await live.exec(`ok_result({ fn = app.activeSprite and app.activeSprite.filename or "" })`, { preserveActive: false });
    expect(String(probe.data?.fn).replace(/\\/g, "/").toLowerCase()).toBe(fileB.toLowerCase());
    // Switch back to A for autosave test below.
    await live.exec(`for _, s in ipairs(app.sprites) do if (s.filename or ""):lower() == ("${fileA}"):lower() then app.activeSprite = s end end\nok_result({ back = true })`, { mutating: false, preserveActive: false });
  });

  it("keeps _G.watch clean and writes verified autosave backups via _backup", async () => {
    const hyg = await live.exec(`ok_result({ watchInGlobal = rawget(_G, "watch") ~= nil })`);
    expect(hyg.ok).toBe(true);
    expect(hyg.data?.watchInGlobal).toBe(false);

    // Exercise local `watch` snapshot and doChanges alpha-equivalence path.
    const c0 = await live.changes({ frame: 1, reset: true });
    expect(c0.ok, String(c0.error)).toBe(true);
    const c1 = await live.changes({ frame: 1 });
    expect(c1.ok, String(c1.error)).toBe(true);
    expect(Number(c1.data?.changed)).toBe(0);

    // Mutating edit schedules autosave after AUTOSAVE_DELAY_MS (2s).
    const mut = await live.exec(`
local spr = app.activeSprite
local cel = spr.layers[1]:cel(1) or spr:newCel(spr.layers[1], 1, Image(8, 8, ColorMode.RGB), Point(0, 0))
local im = Image(cel.image)
im:putPixel(0, 0, app.pixelColor.rgba(1, 2, 3, 255))
cel.image = im
ok_result({ edited = true })
`, { mutating: true, preserveActive: false });
    expect(mut.ok).toBe(true);

    let found = "";
    for (let i = 0; i < 60 && !found; i++) {
      await new Promise((r) => setTimeout(r, 200));
      const bakRoot = join(dir, "backups");
      if (existsSync(bakRoot)) {
        const groups = await readdir(bakRoot);
        for (const g of groups) {
          const files = await readdir(join(bakRoot, g)).catch(() => []);
          const hit = files.find((f) => f.endsWith(".aseprite") && !f.endsWith(".tmp"));
          if (hit) found = join(bakRoot, g, hit);
        }
      }
    }
    expect(found, "autosave backup file written to disk").toBeTruthy();
  });

  it("run_lua tool works through the real bridge when allowLua=true", async () => {
    const r = await runLuaTool.handler({ script: `local l = app.activeSprite:newLayer(); l.name = "rl_layer"; ok_result({ added = true })` }, { backend: router } as never);
    expect((r as { isError?: boolean }).isError).toBeFalsy();
  });

  it("view_sprite renders a 1024x480 live sprite without hitting the bridge 5MiB print clamp (U57)", async () => {
    const bigFile = join(dir, "big-view.aseprite").replace(/\\/g, "/");
    const made = await batch.exec(`
local spr = Sprite(1024, 480, ColorMode.RGB)
spr:saveAs("${bigFile}")
ok_result({ width = spr.width, height = spr.height })
`, { mutating: true });
    expect(made.ok, String(made.error)).toBe(true);
    expect(router.kind).toBe("live");
    const viewSprite = viewTools.find((t) => t.name === "view_sprite")!;
    const out = await viewSprite.handler({ file: bigFile, frame: 1, grid: false, critique: false }, { backend: router } as never);
    const res = out as { content: Array<{ type: string; data?: string; text?: string }>; isError?: boolean };
    expect(res.isError, JSON.stringify(res).slice(0, 300)).toBeFalsy();
    const png = res.content.find((c) => c.type === "image");
    expect(png?.data?.startsWith("iVBORw0KGgo")).toBe(true);
    const note = res.content.find((c) => c.type === "text");
    expect(note?.text).toContain("1024x480 at 1x");
  });
});
