// Shared Lua snippet library — single source for batch scripts (and, in M2, the
// live extension handlers). FIND_LAYER / NORMALIZE_CEL / PSET ported from
// diivi/aseprite-mcp (MIT); result helpers follow the structured JSON protocol.

import { RESULT_MARKER } from "../core/result.js";

// Resolve a layer by name: exact full-name BFS first, then "group/child" path
// with longest-prefix backtracking (Aseprite allows "/" inside layer names).
export const FIND_LAYER = `
local function find_layer(spr, name)
  local queue = {}
  for _, layer in ipairs(spr.layers) do queue[#queue + 1] = layer end
  local head = 1
  while head <= #queue do
    local layer = queue[head]; head = head + 1
    if layer.name == name then return layer end
    if layer.isGroup then
      for _, child in ipairs(layer.layers) do queue[#queue + 1] = child end
    end
  end
  if not string.find(name, "/", 1, true) then return nil end
  local segs = {}
  for segment in string.gmatch(name, "[^/]+") do segs[#segs + 1] = segment end
  local function resolve(layers, i)
    for j = #segs, i, -1 do
      local cand = table.concat(segs, "/", i, j)
      for _, layer in ipairs(layers) do
        if layer.name == cand then
          if j == #segs then return layer end
          if layer.isGroup then
            local found = resolve(layer.layers, j + 1)
            if found then return found end
          end
        end
      end
    end
    return nil
  end
  return resolve(spr.layers, 1)
end
`;

// Replace a cel's image with a canvas-sized image anchored at (0,0) so
// sprite-global coordinates work without cel-offset math.
export const NORMALIZE_CEL = `
local function normalize_cel(spr, layer, frame, create)
  local cel = layer:cel(frame)
  if not cel then
    if not create then return nil end
    local img = Image(spr.width, spr.height, spr.colorMode)
    return spr:newCel(layer, frame, img, Point(0, 0))
  end
  if cel.position.x == 0 and cel.position.y == 0
     and cel.image.width == spr.width and cel.image.height == spr.height then
    return cel
  end
  local img = Image(spr.width, spr.height, spr.colorMode)
  img:drawImage(cel.image, cel.position)
  cel.image = img
  cel.position = Point(0, 0)
  return cel
end
`;

// Copy-modify-writeback: in-place edits on cel.image bypass the undo record
// (in particular on the preset cel of a freshly created sprite — verified on
// 1.3.18). Draw on a copy and commit with the cel.image setter, which is
// undoable and stays a single step inside a transaction.
export const CEL_IMG = `
local function cel_img(cel)
  local img = Image(cel.image)
  return img, function() cel.image = img end
end
`;

// Bounds-guarded putPixel.
export const PSET = `
local function pset(img, x, y, color)
  if x >= 0 and y >= 0 and x < img.width and y < img.height then
    img:putPixel(x, y, color)
  end
end
`;

// Target resolution + structured result printing.
export const HELPERS = `
local function resolve_layer(spr, name)
  if name and name ~= "" then
    local l = find_layer(spr, name)
    if not l then error("Layer not found: " .. name) end
    return l
  end
  return spr.layers[1]
end
local function target_cel(spr, layerName, frameIndex, create)
  local layer = resolve_layer(spr, layerName)
  local frame = frameIndex or 1
  if frame < 1 or frame > #spr.frames then error("Frame out of range: " .. tostring(frame)) end
  local cel = normalize_cel(spr, layer, frame, create)
  if not cel then error("No cel at layer/frame and create=false") end
  return cel, layer
end
local function ok_result(t)
  t.ok = true
  print("${RESULT_MARKER}" .. json.encode(t))
end
-- Save to the sprite file. Skipped on the live backend (SAVE_FILE=false, set
-- by the extension): the editor keeps the sprite in memory and saving would
-- clear the undo history — in-place pixel edits after saveAs stop being
-- undoable (verified on 1.3.18). Live persistence = user save + autosave.
local function save(spr)
  if SAVE_FILE == false then return end
  spr:saveAs(spr.filename)
end
-- Cross-version palette access: older Aseprite exposes spr.palette; 1.3.18+
-- exposes spr.palettes (a per-frame list). Try the singular, fall back to [1].
local function get_palette(spr)
  local ok, p = pcall(function() return spr.palette end)
  if ok and p then return p end
  return spr.palettes[1]
end
`;

export const PRELUDE = FIND_LAYER + NORMALIZE_CEL + CEL_IMG + PSET + HELPERS;

// The self-contained operation script: helpers + body. Both execution modes run
// this identical text — per-call wraps it in an outer pcall, the worker load()s it.
export function innerScript(body: string): string {
  return `${PRELUDE}\n${body}\n`;
}

// Wrap an operation body so any Lua error becomes a structured failure result.
export function wrapScript(body: string): string {
  return `local __ok, __err = pcall(function()\n${innerScript(body)}end)\nif not __ok then print("${RESULT_MARKER}" .. json.encode({ ok = false, error = tostring(__err) })) end\n`;
}

// The persistent worker: read JSON {script} commands from stdin, load+pcall each
// self-contained script (which prints its own result line). Validated on 1.3.18.
export const WORKER_SCRIPT = `
while true do
  local line = io.read("*l")
  if not line then break end
  local dok, cmd = pcall(json.decode, line)
  if not dok or (type(cmd) ~= "table" and type(cmd) ~= "userdata") or type(cmd.script) ~= "string" then
    print("${RESULT_MARKER}" .. json.encode({ ok = false, error = "bad command" }))
  else
    local fn, lerr = load(cmd.script, "op", "t")
    if not fn then
      print("${RESULT_MARKER}" .. json.encode({ ok = false, error = tostring(lerr) }))
    else
      local pok, perr = pcall(fn)
      if not pok then print("${RESULT_MARKER}" .. json.encode({ ok = false, error = tostring(perr) })) end
    end
  end
  io.flush()
end
`;