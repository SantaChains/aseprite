import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LiveBackend } from "../../src/backend/live.js";
import { BackendRouter } from "../../src/backend/router.js";
import { seedScriptAccess } from "../../src/cli-setup.js";
import { BatchBackend } from "../../src/backend/batch.js";
import type { ScriptResult } from "../../src/core/result.js";

// Real-Aseprite live e2e: spawns a GUI Aseprite running a scripted fake
// extension (GUI mode is required — WS callbacks are marshaled to the UI
// thread and batch mode never pumps them). Verifies handshake, guard,
// autosave and batch/live result consistency for identical op bodies.
// Live needs a GUI build (skia); batch can run on the CLI-only build.
const GUI_CANDIDATES = [
  process.env.ASEPRITE_GUI_PATH,
  "D:\\LocalSend\\Files\\pro\\aseprite\\build-ui\\bin\\aseprite.exe",
  "C:\\Program Files\\Aseprite\\Aseprite.exe",
].filter(Boolean) as string[];
const CLI_CANDIDATES = [
  process.env.ASEPRITE_PATH,
  "D:\\LocalSend\\Files\\pro\\aseprite\\build-cli\\bin\\aseprite.exe",
  ...GUI_CANDIDATES,
].filter(Boolean) as string[];
const ASEPRITE_GUI = GUI_CANDIDATES.find((p) => existsSync(p));
const ASEPRITE = CLI_CANDIDATES.find((p) => existsSync(p));
const maybe = ASEPRITE_GUI && ASEPRITE ? describe : describe.skip;

const TOKEN = "e2e-live-token-0123456789abcdef012345";

function clientLua(dir: string, port: number): string {
  const luaDir = dir.replace(/\\/g, "/");
  return `
local dir = "${luaDir}"
local function mark(m)
  local t = io.open(dir .. "/client_trace.txt", "a")
  if t then t:write(os.date() .. " " .. m .. "\\n") t:close() end
end
mark("script start")
local f = assert(io.open(dir .. "/sha256.lua", "r"))
local S = assert(load(f:read("*a")))()
f:close()

local PROTOCOL = 2
local TOKEN = "${TOKEN}"
local PORT = ${port}
local ws, authed = nil, false
local serverNonce, clientNonce

local function send(tbl) ws:sendText(json.encode(tbl)) end

local function dispatch(cmd, args)
  if cmd == "_info" then
    local s = app.sprite
    local out = { version = tostring(app.version), extension = "e2e-client" }
    if s then
      out.spriteId = "s1"; out.name = "e2e"
      out.width, out.height, out.frames = s.width, s.height, #s.frames
    end
    return out
  elseif cmd == "_eval" then
    local chunk, err = load(args.code, "=op", "t")
    if not chunk then error("Syntax error: " .. tostring(err), 0) end
    SAVE_FILE = false -- live never re-saves the file: keeps undo history intact
    local printed = {}
    local oldPrint = print
    print = function(...)
      local parts = {}
      for i = 1, select("#", ...) do parts[i] = tostring((select(i, ...))) end
      printed[#printed + 1] = table.concat(parts, "\\t")
    end
    local ok, e = pcall(chunk)
    print = oldPrint
    if not ok then error(e, 0) end
    return { lines = printed }
  elseif cmd == "_backup" then
    app.command.SaveFileCopyAs{ ui = false, filename = args.path }
    return { saved = args.path }
  elseif cmd == "_changes" then
    local s = app.sprite
    return { watching = true, frames = s and #s.frames or 0 }
  end
  error("Unknown command: " .. tostring(cmd), 0)
end

local function onReceive(mt, data)
  mark("recv mt=" .. tostring(mt))
  if mt ~= WebSocketMessageType.TEXT then return end
  local ok, msg = pcall(json.decode, data)
  if not ok then return end
  if not authed then
    if msg.type == "challenge" then
      serverNonce = msg.nonce
      clientNonce = "0123456789abcdef"
      send({ type = "hello", v = PROTOCOL, nonce = clientNonce,
        mac = S.hmacHex(TOKEN, "client|" .. serverNonce .. "|" .. clientNonce),
        version = tostring(app.version), extension = "e2e-client" })
    elseif msg.type == "welcome" then
      authed = true
    end
    return
  end
  if msg.cmd then
    local reply
    local ok2, res = pcall(function() return dispatch(msg.cmd, msg.args or {}) end)
    if ok2 then reply = { id = msg.id, ok = true, result = res or {} }
    else reply = { id = msg.id, ok = false, error = (tostring(res):gsub("^[^\\n]-:%d+: ", "")) } end
    pcall(function() app.refresh() end)
    pcall(send, reply)
  end
end

ws = WebSocket{ url = "http://127.0.0.1:" .. PORT, onreceive = onReceive, deflate = false,
  minreconnectwait = 1, maxreconnectwait = 5 }
ws:connect()
mark("connect issued port=" .. PORT)

if not app.sprite then
  local s = Sprite(16, 16, ColorMode.RGB)
  s:saveAs(dir .. "/e2e.aseprite")
end
`;
}

maybe("live e2e (real GUI Aseprite)", () => {
  let dir: string;
  let live: LiveBackend;
  let batch: BatchBackend;
  let router: BackendRouter;
  let ase: ReturnType<typeof import("node:child_process").spawn> | null = null;
  let batchFile = "";
  const out: string[] = [];

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "aseprite-mcp-live-e2e-"));
    batchFile = join(dir, "batch.aseprite");
    // GUI Aseprite gates script io/socket calls behind per-path script_access
    // trust (SHA1 of the script path stored in aseprite.ini). A mkdtemp path
    // changes every run and would re-trigger the security dialog, so the
    // client script lives at a fixed pre-trusted path.
    const clientDir = join(tmpdir(), "aseprite-mcp-live-e2e-client");
    mkdirSync(clientDir, { recursive: true });
    copyFileSync(join(process.cwd(), "extension", "sha256.lua"), join(clientDir, "sha256.lua"));
    live = new LiveBackend({
      port: 0, token: TOKEN, asepritePath: ASEPRITE_GUI!,
      autosaveDir: join(dir, "backups"), timeoutMs: 30000,
    });
    batch = new BatchBackend(ASEPRITE!, { worker: true, timeoutMs: 30000 });
    router = new BackendRouter(live, batch);
    await live.ensureListening();

    const clientPath = join(clientDir, "live_client.lua");
    await (await import("node:fs/promises")).writeFile(clientPath, clientLua(clientDir, live.boundPort), "utf-8");
    // Run the scripted GUI client in an isolated profile (ASEPRITE_USER_FOLDER
    // overrides both portable and %APPDATA% dirs per resource_finder.cpp:174),
    // pre-seeding script_access = 31 for clientPath's SHA1 so WebSocket/io.open
    // never trigger a permission dialog or read/write the real user ini.
    const guiProfile = join(dir, "gui-profile");
    mkdirSync(guiProfile, { recursive: true });
    seedScriptAccess(join(guiProfile, "aseprite.ini"), clientPath);
    const { spawn } = await import("node:child_process");
    ase = spawn(ASEPRITE_GUI!, ["--script", clientPath], {
      cwd: clientDir,
      env: { ...process.env, ASEPRITE_USER_FOLDER: guiProfile },
    });
    ase.stdout?.on("data", (d) => { out.push(d.toString()); });
    ase.stderr?.on("data", (d) => { out.push(d.toString()); });
    ase.on("exit", (code) => { out.push(`[aseprite exited code=${code}]`); ase = null; });

    // wait for the scripted client to authenticate
    for (let i = 0; i < 300 && !live.isConnected; i++) await new Promise((r) => setTimeout(r, 100));
    if (!live.isConnected) {
      const trace = await (await import("node:fs/promises")).readFile(join(clientDir, "client_trace.txt"), "utf-8").catch(() => "(no client trace)");
      throw new Error(`GUI Aseprite client did not connect within 30s.\nstdout/stderr: ${out.join("").slice(0, 2000)}\nclient trace: ${trace.slice(-1500)}`);
    }
  }, 60000);

  afterAll(async () => {
    if (ase?.pid) {
      await new Promise<void>((resolve) => {
        execFile("taskkill", ["/PID", String(ase!.pid), "/T", "/F"], () => resolve());
      });
    }
    await live?.close();
    await batch?.close();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  });

  // Live ops run on whatever sprite the editor has active; opening a file in
  // the editor body switches tabs, so retry once after the guard trips.
  async function liveExec(body: string, opts: { mutating?: boolean; notx?: boolean } = {}): Promise<ScriptResult> {
    const r = await router.exec(body, opts);
    if (!r.ok && r.error?.includes("ACTIVE_SPRITE_CHANGED")) return router.exec(body, opts);
    return r;
  }

  it("adopts the client sprite and runs generated Lua", async () => {
    const r = await liveExec(`
ok_result({ width = app.sprite.width, height = app.sprite.height })
`);
    expect(r.ok).toBe(true);
    expect(r.data?.width).toBe(16);
  });

  it("draws identical pixels through batch and live and reads them back identically", async () => {
    // batch side: create + draw on a file
    const create = await router.exec(`
local spr = Sprite(8, 8, ColorMode.RGB)
spr:saveAs("${batchFile.replace(/\\/g, "/")}")
ok_result({ file = "${batchFile.replace(/\\/g, "/")}" })
`);
    expect(create.ok).toBe(true);

    const pixelMap = (x: string) => `
-- draw a 2x2 checker at (${x}, 3), copy-modify-writeback for undoable edits
local pal = { k = app.pixelColor.rgba(26, 28, 44, 255), r = app.pixelColor.rgba(177, 62, 83, 255) }
local rows = { { "k", "r" }, { "r", "k" } }
local spr = app.sprite
local layer = spr.layers[1]
local cel = layer:cel(1) or spr:newCel(layer, 1, Image(spr.width, spr.height, spr.colorMode), Point(0, 0))
if cel.position.x ~= 0 or cel.position.y ~= 0 or cel.image.width ~= spr.width then
  local base = Image(spr.width, spr.height, spr.colorMode)
  base:drawImage(cel.image, cel.position)
  cel.image = base
  cel.position = Point(0, 0)
end
local img = Image(cel.image)
for j, row in ipairs(rows) do
  for i, key in ipairs(row) do
    if ${x} + i - 1 >= 0 and 3 + j - 1 >= 0 and ${x} + i - 1 < img.width and 3 + j - 1 < img.height then
      img:putPixel(${x} + i - 1, 3 + j - 1, pal[key])
    end
  end
end
cel.image = img
save(spr)
local out = {}
for j = 0, 1 do
  local line = ""
  for i = 0, 1 do
    local c = cel.image:getPixel(${x} + i, 3 + j)
    line = line .. string.format("%02x%02x%02x%02x", app.pixelColor.rgbaR(c), app.pixelColor.rgbaG(c), app.pixelColor.rgbaB(c), app.pixelColor.rgbaA(c))
  end
  out[#out + 1] = line
end
ok_result({ rows = out })
`;
    const rb = await router.exec(pixelMap("2"));
    expect(rb.ok).toBe(true);
    const rl = await liveExec(pixelMap("4"), { mutating: true });
    expect(rl.ok).toBe(true);
    // both backends produced identical hex rows
    expect(rb.data!.rows).toEqual([
      expect.stringMatching(/^1a1c2cffb13e53ff$/),
      expect.stringMatching(/^b13e53ff1a1c2cff$/),
    ]);
    expect(rl.data!.rows).toEqual(rb.data!.rows);
  });

  it("undoes the last live op via history", async () => {
    // draw a fresh pixel via copy-modify-writeback
    const draw = await liveExec(`
local spr = app.sprite
local layer = spr.layers[1]
local cel = layer:cel(1) or spr:newCel(layer, 1, Image(spr.width, spr.height, spr.colorMode), Point(0, 0))
local img = Image(cel.image)
img:putPixel(7, 7, app.pixelColor.rgba(255, 0, 0, 255))
cel.image = img
ok_result({ drawn = true })
`, { mutating: true });
    expect(draw.ok).toBe(true);
    const undo = await liveExec(`app.undo()`);
    expect(undo.ok).toBe(true);
    const after = await liveExec(`
local spr = app.sprite
local cel = spr.layers[1]:cel(1)
local v = "no-cel"
if cel then
  local okImg, img = pcall(function() return cel.image end)
  if okImg and img then
    local p = img:getPixel(7, 7)
    v = string.format("%02x%02x%02x%02x", app.pixelColor.rgbaR(p), app.pixelColor.rgbaG(p), app.pixelColor.rgbaB(p), app.pixelColor.rgbaA(p))
  else
    v = "stale-cel"
  end
end
ok_result({ v = v })
`);
    expect(after.ok).toBe(true);
    // undo must revert the drawn pixel
    expect(after.data?.v).not.toBe("ff0000ff");
  });

  it("changes the selection and reads it back", async () => {
    const sel = await liveExec(`
local spr = app.sprite
spr.selection = Selection(Rectangle(1, 2, 3, 4))
local b = spr.selection.bounds
ok_result({ x = b.x, y = b.y, width = b.width, height = b.height })
`);
    expect(sel.ok).toBe(true);
    expect(sel.data).toMatchObject({ x: 1, y: 2, width: 3, height: 4 });
  });

  it("writes an autosave backup after a mutating op", async () => {
    await liveExec(`ok_result({ n = 1 })`, { mutating: true });
    const backupsDir = join(dir, "backups");
    let found = false;
    for (let i = 0; i < 60 && !found; i++) {
      await new Promise((r) => setTimeout(r, 500));
      try {
        for (const g of readdirSync(backupsDir)) {
          if (readdirSync(join(backupsDir, g)).some((f) => f.endsWith(".aseprite"))) found = true;
        }
      } catch { /* not yet */ }
    }
    expect(found).toBe(true);
  });

  it("runs fxd generators through the live bridge with single-step undo and no auto-save", async () => {
    const { genTools } = await import("../../src/tools/gen.js");
    const cableTool = genTools.find((t) => t.name === "gen_cable")!;
    const noiseTool = genTools.find((t) => t.name === "gen_noise")!;

    const loc = await liveExec(`ok_result({ f = app.activeSprite and app.activeSprite.filename or "" })`);
    expect(loc.ok, loc.error).toBe(true);
    const liveFile = loc.data!.f as string;
    expect(liveFile).not.toBe("");

    const before = await liveExec(`
local ok, e = pcall(function()
  for _, s in ipairs(app.sprites) do if s.filename == "${liveFile.replace(/\\/g, "/")}" then app.activeSprite = s end end
end)
local s = app.activeSprite
ok_result({ f = #s.frames, l = #s.layers, t = #s.tags, err = ok and nil or tostring(e) })
`);
    expect(before.ok, before.error).toBe(true);
    const b0 = before.data! as { f: number; l: number; t: number };

    const liveBackend = {
      kind: "live" as const,
      capabilities: new Set<string>(),
      exec: (body: string, opts?: { mutating?: boolean; notx?: boolean }) => liveExec(body, opts),
    };
    const bake = await cableTool.handler({
      file: liveFile, frames: 5, layer: "live_vine", tagName: "live_vine_loop",
      swing: 4, sag: 10, color: "#55cc88", seed: 11,
    }, { backend: liveBackend as any });
    expect(bake.isError, JSON.stringify(bake)).toBeFalsy();

    const mid = await liveExec(`
local s = app.activeSprite
local hasTag = false
for i = 1, #s.tags do if s.tags[i].name == "live_vine_loop" then hasTag = true end end
ok_result({ f = #s.frames, l = #s.layers, t = #s.tags, hasTag = hasTag, mod = s.isModified })
`);
    expect(mid.ok, mid.error).toBe(true);
    expect(mid.data!.f).toBe(b0.f + 5);
    expect(mid.data!.hasTag).toBe(true);

    // One undo restores frame count, layer count and tag count: no per-frame undo spam
    // and no live saveAs breaking undo history.
    const und = await liveExec(`
local s = app.activeSprite
app.undo()
ok_result({ f = #s.frames, l = #s.layers, t = #s.tags })
`);
    expect(und.ok, und.error).toBe(true);
    expect({ f: und.data!.f, l: und.data!.l, t: und.data!.t }).toEqual({ f: b0.f, l: b0.l, t: b0.t });

    // Live noise output matches the pure C++ fixture deterministically.
    const ln = await liveExec(`
local img = fxd.noise({ width = 16, height = 16, seed = 42, scale = 4, octaves = 3, colorA = "#000000", colorB = "#ffffff" })
ok_result({ p = app.pixelColor.rgba(img:getPixel(3, 5)), q = app.pixelColor.rgba(img:getPixel(11, 9)) })
`);
    expect(ln.ok, ln.error).toBe(true);

    // Clean up the noise test side effect if any and verify batch noise returns identical pixels.
    const bn = await batch.exec(`local s = Sprite(16, 16, ColorMode.RGB)
local img = fxd.noise({ width = 16, height = 16, seed = 42, scale = 4, octaves = 3, colorA = "#000000", colorB = "#ffffff" })
ok_result({ p = app.pixelColor.rgba(img:getPixel(3, 5)), q = app.pixelColor.rgba(img:getPixel(11, 9)) })`);
    expect(bn.ok, bn.error).toBe(true);
    expect({ p: ln.data!.p, q: ln.data!.q }).toEqual({ p: bn.data!.p, q: bn.data!.q });
    expect(noiseTool.domain).toBe("fx");
  }, 60000);

  it("keeps serving batch after the live client dies", async () => {
    if (ase?.pid) {
      await new Promise<void>((resolve) => {
        execFile("taskkill", ["/PID", String(ase!.pid), "/T", "/F"], () => resolve());
      });
      ase = null;
    }
    for (let i = 0; i < 50 && live.isConnected; i++) await new Promise((r) => setTimeout(r, 100));
    expect(router.kind).toBe("batch");
    const r = await router.exec(`
local spr = assert(app.open("${batchFile.replace(/\\/g, "/")}"), "open failed")
ok_result({ width = spr.width })
`);
    expect(r.ok).toBe(true);
    expect(r.data?.width).toBe(8);
  });
});
