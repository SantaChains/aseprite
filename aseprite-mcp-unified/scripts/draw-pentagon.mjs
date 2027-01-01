// Draw a centered pentagon on the CURRENTLY ACTIVE sprite via the live MCP
// bridge (run_lua, no on-disk path needed) and verify it in the SAME session.
// Key API contract: cel_img(cel) returns a CLONE plus a writeback closure —
// pixels must be applied via wb() (`cel.image = img`), otherwise they live in
// a discarded copy.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ASE = process.env.ASEPRITE_PATH || "D:/LocalSend/Files/pro/aseprite/build-ui/bin/aseprite.exe";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const transport = new StdioClientTransport({
  command: process.execPath, args: [`${ROOT}/dist/index.js`],
  env: { ...process.env, ASEPRITE_PATH: ASE, ASEPRITE_MCP_ALLOW_LUA: "1" }, stderr: "pipe",
});
const client = new Client({ name: "draw-pentagon", version: "1" });
const textOf = (r) => (r.content ?? []).map((c) => c.text ?? "").join("\n");
const dataOf = (r) => { try { return JSON.parse(textOf(r)); } catch { return { _raw: textOf(r) }; } };
async function call(name, args = {}) {
  const r = await client.callTool({ name, arguments: args });
  return { raw: r, data: dataOf(r), isError: Boolean(r.isError), text: textOf(r) };
}
await client.connect(transport);
await call("live_status", { claim: true });
let ok = false;
for (let i = 0; i < 30; i++) { await sleep(500); if ((await call("live_status", {})).data.liveConnected) { ok = true; break; } }
if (!ok) throw new Error("bridge did not attach within 15s");

const lua = `
local spr = app.activeSprite
if not spr then error("No active sprite", 0) end
local w, h = spr.width, spr.height
local cx, cy = w / 2, h / 2
local R = math.max(6, math.floor(math.min(w, h) * 0.35))
local vx, vy = {}, {}
for i = 0, 4 do
  local th = math.rad(-90 + 72 * i)
  vx[#vx + 1] = math.floor(cx + R * math.cos(th) + 0.5)
  vy[#vy + 1] = math.floor(cy + R * math.sin(th) + 0.5)
end
local lyr, fr = app.activeLayer, app.activeFrame
local cel = lyr:cel(fr)
if not cel then
  spr:newCel(lyr, fr, Image(w, h, spr.colorMode), Point(0, 0))
  cel = lyr:cel(fr)
end
-- cel_img returns a CLONE + writeback; apply via wb() or nothing persists.
local img, wb = cel_img(cel)
local col = parse_color('#ff2222cc')
local v = pixel_value(spr, col)
local function line(x0, y0, x1, y1)
  local dx, dy = math.abs(x1 - x0), math.abs(y1 - y0)
  local sx = x0 < x1 and 1 or -1
  local sy = y0 < y1 and 1 or -1
  local err = dx - dy
  local n = 0
  while true do
    if x0 >= 0 and y0 >= 0 and x0 < img.width and y0 < img.height then
      pset(img, x0, y0, v)
      n = n + 1
    end
    if x0 == x1 and y0 == y1 then break end
    local e2 = err * 2
    if e2 > -dy then err = err - dy; x0 = x0 + sx end
    if e2 < dx then err = err + dx; y0 = y0 + sy end
  end
  return n
end
local counts = {}
for i = 1, 5 do
  local j = i % 5 + 1
  counts[#counts + 1] = line(vx[i], vy[i], vx[j], vy[j])
end
wb() -- apply the clone to the cel (document-level, single undo step)
-- fresh-read verification inside this same script
local img2 = Image(cel.image)
local hits = 0
for y = 0, img2.height - 1 do
  for x = 0, img2.width - 1 do
    if app.pixelColor.rgbaA(img2:getPixel(x, y)) > 0 then hits = hits + 1 end
  end
end
ok_result({
  sprite = tostring(spr.filename ~= "" and spr.filename or "(unsaved)"),
  size = { w = w, h = h }, center = { math.floor(cx), math.floor(cy) }, radius = R,
  vertices = { { vx[1], vy[1] }, { vx[2], vy[2] }, { vx[3], vy[3] }, { vx[4], vy[4] }, { vx[5], vy[5] } },
  edgePixels = counts,
  committedPixels = hits,
})
`;
const r = await call("run_lua", { script: lua });
if (r.isError || r.data.ok === false) throw new Error("run_lua failed: " + r.text.slice(0, 300));
console.log("draw:", JSON.stringify(r.data));
const FILE = r.data.sprite;

// Visual + numeric verification in the same claimed session.
const view = await call("view_sprite", { file: FILE, scale: 3 });
for (const c of view.raw.content ?? []) {
  if (c.type === "image" && c.data) {
    const out = resolve("..", "try", "pentagon-check.png");
    writeFileSync(out, Buffer.from(c.data, "base64"));
    console.log("preview ->", out);
  }
}
if (/\.(aseprite|ase|png)$/i.test(FILE)) {
  const V = r.data.vertices;
  const rp = await call("read_pixels", { file: FILE, x: 0, y: 0, width: r.data.size.w, height: r.data.size.h });
  if (!rp.isError) {
    const rows = rp.data.rows ?? [];
    let onEdge = 0;
    for (const [vx, vy] of V) {
      const hex = (((rows[vy - 1] ?? [])[vx - 1]) ?? "").toLowerCase();
      const good = hex.startsWith("ff22") && hex.endsWith("cc");
      console.log(`vertex (${vx},${vy}): #${hex} ${good ? "EDGE-OK" : "miss"}`);
      if (good) onEdge++;
    }
    console.log(`vertices on drawn edges: ${onEdge}/5`);
  }
}
await client.close();
process.exit(0);
