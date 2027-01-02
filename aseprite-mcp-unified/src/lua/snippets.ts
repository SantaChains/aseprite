// Shared Lua snippet library — single source for batch scripts (and, in M2, the
// live extension handlers). FIND_LAYER / NORMALIZE_CEL / PSET ported from
// diivi/aseprite-mcp (MIT); result helpers follow the structured JSON protocol.

import { RESULT_MARKER, RESULT_DONE } from "../core/result.js";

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
local __pset_cache = {}
local function pset(img, x, y, color)
  if x >= 0 and y >= 0 and x < img.width and y < img.height then
    local s = _G.__mcp_spr
    if s and _G.pixel_value and type(color) ~= "number" then
      -- In INDEXED/GRAY modes putPixel(x,y,Color) routes through Color::getIndex()
      -- which queries the GLOBAL current palette, not spr.palettes[1] (color.cpp:666).
      -- Convert via pixel_value against the sprite's own palette instead.
      local v = _G.pixel_value(s, color, __pset_cache)
      img:putPixel(x, y, v)
      return
    end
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
  -- Default: first drawable layer; a group head holds no cels and normalize_cel
  -- would fail on it.
  for _, l in ipairs(spr.layers) do
    if not l.isGroup then return l end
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
  print(__mcp_marker .. json.encode(t))
end
-- Save to the sprite file. Skipped on the live backend (SAVE_FILE=false, set
-- by the extension): the editor keeps the sprite in memory and saving would
-- clear the undo history — in-place pixel edits after saveAs stop being
-- undoable (verified on 1.3.18). Live persistence = user save + autosave.
local function path_key(path)
  local s = tostring(path or ""):gsub("\\\\", "/")
  if package.config:sub(1, 1) == "\\\\" then s = s:lower() end
  return s
end
-- Binary fingerprint (size + 4 x 4KB samples across the file). .aseprite is a zip
-- container with CRC32s in the central directory near EOF, so external edits
-- change this even within one mtime tick. Returns nil on IO failure so callers
-- degrade to the previous reuse behavior instead of looping reloads.
local function file_fingerprint(path)
  if type(path) ~= "string" or path == "" then return nil end
  local ok, sig = pcall(function()
    local f = io.open(path, "rb")
    if not f then return nil end
    local size = f:seek("end")
    if type(size) ~= "number" or size <= 0 then f:close() return nil end
    local parts = { tostring(size) }
    local offs = { 0, math.floor(size / 4), math.floor(size / 2), math.max(0, size - 4096) }
    for _, o in ipairs(offs) do
      f:seek("set", o)
      parts[#parts + 1] = f:read(math.min(4096, size - o)) or ""
    end
    f:close()
    return table.concat(parts, "|")
  end)
  if ok and type(sig) == "string" then return sig end
  return nil
end
local function mark_sprite_synced(spr)
  if SAVE_FILE == false then return end
  if not spr or type(spr.filename) ~= "string" or spr.filename == "" then return end
  local fp = file_fingerprint(spr.filename)
  if fp then
    _G.__mcp_disk_fp = _G.__mcp_disk_fp or {}
    _G.__mcp_disk_fp[path_key(spr.filename)] = fp
  end
end
local function save(spr)
  if SAVE_FILE == false then return end
  if not spr or type(spr.filename) ~= "string" or spr.filename == "" then
    error("save: sprite has no filename — call spr:saveAs(path) first")
  end
  spr:saveAs(spr.filename)
  mark_sprite_synced(spr)
end
local COLOR_MODE_NAME = {
  [ColorMode.RGB] = "rgb", [ColorMode.GRAYSCALE] = "grayscale",
  [ColorMode.INDEXED] = "indexed", [ColorMode.TILEMAP] = "tilemap",
}
local function color_mode_name(m) return COLOR_MODE_NAME[m] or tostring(m) end
local ANI_DIR_NAME = {
  [AniDir.FORWARD] = "forward", [AniDir.REVERSE] = "reverse",
  [AniDir.PING_PONG] = "pingpong", [AniDir.PING_PONG_REVERSE] = "pingpong_reverse",
}
local function ani_dir_name(d) return ANI_DIR_NAME[d] or tostring(d) end
-- Canonical keys only (no NORMAL / HSL_* aliases) so pairs() order never matters.
local BLEND_MODE_KEYS = {
  "SRC_OVER", "DST_OVER", "SRC_IN", "DST_IN", "SRC_OUT", "DST_OUT", "SRC_ATOP", "DST_ATOP",
  "MULTIPLY", "SCREEN", "OVERLAY", "DARKEN", "LIGHTEN", "COLOR_DODGE", "COLOR_BURN",
  "HARD_LIGHT", "SOFT_LIGHT", "DIFFERENCE", "EXCLUSION", "HUE", "SATURATION", "COLOR",
  "LUMINOSITY", "ADDITION", "SUBTRACT", "DIVIDE", "CLEAR", "SRC", "DST", "XOR", "PLUS", "MODULATE",
}
local BLEND_MODE_NAME = {}
for _, k in ipairs(BLEND_MODE_KEYS) do
  local v = BlendMode[k]
  if type(v) == "number" and BLEND_MODE_NAME[v] == nil then
    -- Map SRC_OVER to "normal" so the result round-trips into set_layer_properties.blendMode.
    BLEND_MODE_NAME[v] = (k == "SRC_OVER") and "normal" or k:lower()
  end
end
local function blend_mode_name(b) return BLEND_MODE_NAME[b] or tostring(b) end
-- Cross-version palette access: older Aseprite exposes spr.palette; 1.3.18+
-- exposes spr.palettes (a per-frame list). Try the singular, fall back to [1].
local function get_palette(spr)
  local ok, p = pcall(function() return spr.palette end)
  if ok and p then return p end
  return spr.palettes[1]
end
-- Correct tag creation for the 1.3.18-dev build (I7): spr:newTag only parses
-- from/to — the default name "Tag" sticks unless tag.name is assigned
-- afterwards, and a tag ending on the last frame grows when frames are
-- appended. new_tag asserts the range up front so silent full-frame tags
-- cannot happen. Colors for tag.color must be built with Color{...} — this
-- build has no app.color.
local function new_tag(spr, from, to, name, direction)
  if from < 1 or to > #spr.frames or from > to then
    error(string.format("Tag range %d-%d out of bounds (sprite has %d frames)", from, to, #spr.frames))
  end
  local tag = spr:newTag(from, to)
  tag.name = name
  if direction and direction ~= "forward" then
    local dirs = {
      reverse = AniDir.REVERSE,
      pingpong = AniDir.PING_PONG,
      pingpong_reverse = AniDir.PING_PONG_REVERSE,
    }
    if dirs[direction] then tag.aniDir = dirs[direction] end
  end
  return tag
end
-- Export to _G (I6): the wrapper chunk's locals are invisible to chunks
-- loaded via dofile(), which silently fail with "attempt to call a nil
-- value". Every helper a user library may need is re-exported as a global.
_G.find_layer, _G.normalize_cel, _G.cel_img, _G.pset =
  find_layer, normalize_cel, cel_img, pset
_G.resolve_layer, _G.target_cel, _G.ok_result, _G.save, _G.get_palette, _G.new_tag =
  resolve_layer, target_cel, ok_result, save, get_palette, new_tag
_G.path_key, _G.file_fingerprint, _G.mark_sprite_synced =
  path_key, file_fingerprint, mark_sprite_synced
_G.color_mode_name, _G.blend_mode_name, _G.ani_dir_name =
  color_mode_name, blend_mode_name, ani_dir_name
`;

// Color entry points, absorbed from sloplink handlers.lua so every pixel write
// is color-mode correct: short/long hex parsing with a bounded cache, nearest
// palette index (never the transparent index), and Color -> pixel-value
// conversion per sprite color mode (RGB / GRAY / INDEXED).
export const COLOR_HELPERS = `
local pc = app.pixelColor
local colorCache, cachedColors = {}, 0
local function parse_color(s)
  local c = colorCache[s]
  if c then return c end
  if cachedColors >= 4096 then colorCache, cachedColors = {}, 0 end
  local h = tostring(s):gsub("^#", "")
  if #h == 3 or #h == 4 then h = h:gsub(".", "%0%0") end
  if not (#h == 6 or #h == 8) or h:find("[^%x]") then
    error("Invalid color: " .. tostring(s))
  end
  c = Color{
    r = tonumber(h:sub(1, 2), 16),
    g = tonumber(h:sub(3, 4), 16),
    b = tonumber(h:sub(5, 6), 16),
    a = (#h == 8) and tonumber(h:sub(7, 8), 16) or 255,
  }
  colorCache[s] = c
  cachedColors = cachedColors + 1
  return c
end
-- Nearest palette entry by squared RGB distance. Only INDEXED sprites skip the
-- transparent slot (spr.transparentColor is meaningless on RGB/GRAY and defaults
-- to 0, which used to exclude palette color #0 such as pure black). Fallback is
-- clamped to 0 rather than skip so shrunk/tiny palettes never yield out-of-range
-- indices that make pal:getColor raise luaL_error.
local function palette_index(spr, c)
  local pal = get_palette(spr)
  if #pal == 0 then return 0 end
  local skip = (spr.colorMode == ColorMode.INDEXED) and spr.transparentColor or -1
  local best, bestD = nil, math.huge
  for i = 0, #pal - 1 do
    if i ~= skip then
      local p = pal:getColor(i)
      local dr, dg, db = p.red - c.red, p.green - c.green, p.blue - c.blue
      local d = dr * dr + dg * dg + db * db
      if d < bestD then best, bestD = i, d end
      if d == 0 then break end
    end
  end
  return best or 0
end
local function pixel_value(spr, c, cache)
  local mode = spr.colorMode
  if mode == ColorMode.INDEXED then
    if c.alpha == 0 then return spr.transparentColor end
    local key = pc.rgba(c.red, c.green, c.blue, c.alpha)
    local v = cache and cache[key]
    if not v then
      v = palette_index(spr, c)
      if cache then cache[key] = v end
    end
    return v
  elseif mode == ColorMode.GRAY then
    return pc.graya(c.gray, c.alpha)
  else
    return pc.rgba(c.red, c.green, c.blue, c.alpha)
  end
end
-- Decode any pixel value to r,g,b,a for the sprite's mode; returns nil for
-- fully transparent pixels. Needed because rgbaR/rgbaA only decode RGB values.
local function pixel_rgba(spr, v)
  local mode = spr.colorMode
  if mode == ColorMode.INDEXED then
    local pal = get_palette(spr)
    -- Palette:getColor raises luaL_error on v >= #pal (palette_class.cpp:178);
    -- shrunk palettes can leave pixel indices beyond the new size.
    if v == spr.transparentColor or v < 0 or v >= #pal then return nil end
    local c = pal:getColor(v)
    return c.red, c.green, c.blue, c.alpha
  elseif mode == ColorMode.GRAY then
    local a = pc.grayaA(v)
    if a == 0 then return nil end
    local g = pc.grayaV(v)
    return g, g, g, a
  else
    local a = pc.rgbaA(v)
    if a == 0 then return nil end
    return pc.rgbaR(v), pc.rgbaG(v), pc.rgbaB(v), a
  end
end
-- Read a rectangle of an image as rows of 8-char RRGGBBAA hex tokens, decoded
-- by the IMAGE's own color mode (rendered RGB canvases, GRAY and INDEXED cels
-- are all correct). Transparent pixels become "." when dotted, else
-- "00000000"; out-of-bounds reads count as transparent. spr supplies the
-- palette for INDEXED images.
local function hex_rows(spr, img, x0, y0, x1, y1, dotted)
  local rows = {}
  local pal, tcol
  if img.colorMode == ColorMode.INDEXED then
    pal = get_palette(spr)
    tcol = spr.transparentColor
  end
  for py = y0, y1 do
    local cells = {}
    for px = x0, x1 do
      local inb = px >= 0 and py >= 0 and px < img.width and py < img.height
      local v = inb and img:getPixel(px, py) or 0
      if pal then
        if not inb or v == tcol or v < 0 or v >= #pal then
          cells[#cells + 1] = dotted and "." or "00000000"
        else
          local c = pal:getColor(v)
          if c.alpha == 0 then
            cells[#cells + 1] = dotted and "." or "00000000"
          else
            cells[#cells + 1] = string.format("%02x%02x%02x%02x", c.red, c.green, c.blue, c.alpha)
          end
        end
      elseif img.colorMode == ColorMode.GRAY then
        local a = pc.grayaA(v)
        if inb and a > 0 then
          local g = pc.grayaV(v)
          cells[#cells + 1] = string.format("%02x%02x%02x%02x", g, g, g, a)
        else
          cells[#cells + 1] = dotted and "." or "00000000"
        end
      else
        if inb and pc.rgbaA(v) > 0 then
          cells[#cells + 1] = string.format("%02x%02x%02x%02x", pc.rgbaR(v), pc.rgbaG(v), pc.rgbaB(v), pc.rgbaA(v))
        else
          cells[#cells + 1] = dotted and "." or "00000000"
        end
      end
    end
    rows[#rows + 1] = cells
  end
  return rows
end
_G.parse_color, _G.palette_index, _G.pixel_value, _G.pixel_rgba, _G.hex_rows =
  parse_color, palette_index, pixel_value, pixel_rgba, hex_rows
`;

// Composite frame renderer for analysis tools. Honours layer visibility,
// opacity and blend modes via Image:drawSprite. With layerName, temporarily
// hides every other layer (restoring visibility afterwards) instead of
// cloning the sprite — no stray tabs in the live editor, no sprite dirtying
// beyond the toggled-visibility window.
export const RENDER_HELPERS = `
local function render_layers(spr, frame_idx, layerName)
  -- Index parent links by numeric position, NEVER by Layer userdata key:
  -- Aseprite's push_docobj creates fresh userdata wrappers per access and Lua
  -- table lookup ignores Layer.__eq, so parents[find_layer(...)] would be nil.
  local flat = {}
  local function walk(layers, parentIdx)
    for _, l in ipairs(layers) do
      flat[#flat + 1] = { l = l, parent = parentIdx }
      if l.isGroup then walk(l.layers, #flat) end
    end
  end
  walk(spr.layers, nil)
  local targetIdx = nil
  if layerName and layerName ~= "" then
    local target = find_layer(spr, layerName)
    if not target then error("Layer not found: " .. layerName) end
    for i, entry in ipairs(flat) do
      if entry.l == target then targetIdx = i break end
    end
    if not targetIdx then error("Layer not found in tree: " .. layerName) end
  end
  local saved = {}
  if targetIdx then
    -- Keep BOTH descendants (their pixels belong to the target subtree) AND
    -- ancestors: hiding a parent group in Aseprite suppresses all its children,
    -- so hiding the target's parent produced a blank render.
    local function is_related(i)
      if i == targetIdx then return true end
      local p = flat[i].parent
      while p do
        if p == targetIdx then return true end
        p = flat[p].parent
      end
      local tp = flat[targetIdx].parent
      while tp do
        if tp == i then return true end
        tp = flat[tp].parent
      end
      return false
    end
    for i, entry in ipairs(flat) do
      local l = entry.l
      saved[#saved + 1] = { l = l, v = l.isVisible }
      local want = is_related(i)
      if l.isVisible ~= want then l.isVisible = want end
    end
  end
  local img = Image(spr.width, spr.height, ColorMode.RGB)
  local ok, err = pcall(function() img:drawSprite(spr, frame_idx) end)
  for _, s in ipairs(saved) do
    if s.l.isVisible ~= s.v then s.l.isVisible = s.v end
  end
  if not ok then error(err, 0) end
  return img
end
_G.render_layers = render_layers
`;

// Easing curves for animation tools (ported from diivi/aseprite-mcp).
export const EASE = `
local function ease(t, mode)
  if mode == "linear" then return t end
  if mode == "ease_in" then return t * t end
  if mode == "ease_out" then return 1 - (1 - t) * (1 - t) end
  if mode == "ease_in_out" then
    if t < 0.5 then return 2 * t * t end
    local u = -2 * t + 2
    return 1 - (u * u) / 2
  end
  return t * t * (3 - 2 * t) -- smoothstep
end
_G.ease = ease
`;

// Single-source procedural generator orchestration backed by the fork's C++
// fxd module. All output Images are computed BEFORE any document mutation so
// invalid parameters leave the sprite untouched, and all writes happen inside
// one app.transaction via cel.image setter / newCel for a single undo step.
export const FXD_HELPERS = `
local function fxd_copy_tbl(src)
  local t = {}
  for k, v in pairs(src or {}) do t[k] = v end
  return t
end

local function fxd_make_noise(p, w, h)
  local t = fxd_copy_tbl(p)
  t.width, t.height = w, h
  return fxd.noise(t)
end

local function fxd_gen_filter(spr, opts)
  if type(opts) ~= "table" then error("fxd_gen_filter: opts table required") end
  local op = opts.op
  if op ~= "noise" and op ~= "quantize" and op ~= "displace" then
    error("fxd_gen_filter: op must be noise, quantize, or displace")
  end
  local w, h = spr.width, spr.height
  local frames = {}
  if opts.allFrames then
    for i = 1, #spr.frames do frames[#frames + 1] = i end
  else
    local f = opts.frame or 1
    if type(f) ~= "number" or f % 1 ~= 0 or f < 1 or f > #spr.frames then
      error("Frame out of range: " .. tostring(f))
    end
    frames[1] = f
  end

  local newLayer = opts.newLayer
  local targetLayer = nil
  if newLayer and newLayer ~= "" then
    if find_layer(spr, newLayer) then error("Layer already exists: " .. newLayer) end
  else
    targetLayer = resolve_layer(spr, opts.layer)
    if targetLayer.isGroup then error("Target layer is a group: " .. targetLayer.name) end
  end

  local p = fxd_copy_tbl(opts.params)
  local mapImg = nil
  local mapLayerObj = nil
  if op == "displace" then
    if p.map ~= nil then
      if type(p.map) ~= "table" then error("fxd_gen_filter: params.map must be a noise options table") end
      mapImg = fxd_make_noise(p.map, w, h)
    elseif p.mapLayer and p.mapLayer ~= "" then
      mapLayerObj = find_layer(spr, p.mapLayer)
      if not mapLayerObj or mapLayerObj.isGroup then error("Map layer not found: " .. tostring(p.mapLayer)) end
    end
  end

  local function canvas_image_of(cel, label)
    if cel.image.colorMode ~= ColorMode.RGB then
      error("fxd_gen_filter: " .. label .. " requires RGB cel image")
    end
    local src = cel.image
    if cel.position.x == 0 and cel.position.y == 0 and src.width == w and src.height == h then
      return src
    end
    local dst = Image(w, h, ColorMode.RGB)
    dst:clear()
    dst:drawImage(src, cel.position)
    return dst
  end

  -- Precompute every output image before touching the document. Cel-local
  -- images with offsets are placed on a fresh full-canvas RGB image first so
  -- offsets are preserved without mutating existing cels before transaction.
  local outImages = {}
  for i, f in ipairs(frames) do
    if op == "noise" then
      outImages[i] = fxd_make_noise(p, w, h)
    else
      local cel = targetLayer:cel(f)
      if not cel then error("No cel at layer/frame " .. tostring(f) .. " and op=" .. op) end
      local srcImg = canvas_image_of(cel, op)
      if op == "quantize" then
        outImages[i] = fxd.quantize(srcImg, p)
      else
        local m = mapImg or srcImg
        if mapLayerObj then
          local mc = mapLayerObj:cel(f) or mapLayerObj:cel(1)
          if not mc then error("Map layer has no cel") end
          m = canvas_image_of(mc, "mapLayer")
        end
        outImages[i] = fxd.displace(srcImg, m, p)
      end
    end
  end

  app.transaction(opts.label or ("fxd " .. op), function()
    if newLayer and newLayer ~= "" then
      targetLayer = spr:newLayer()
      targetLayer.name = newLayer
    end
    for i, f in ipairs(frames) do
      local cel = normalize_cel(spr, targetLayer, f, true)
      cel.image = outImages[i]
    end
  end)
  app.activeLayer = targetLayer
  local out = { op = op, changed = #frames, layer = targetLayer.name }
  return out
end

local function fxd_gen_bake_cable(spr, opts)
  if type(opts) ~= "table" then error("fxd_gen_bake_cable: opts table required") end
  local n = opts.frames or 8
  if type(n) ~= "number" or n < 1 or n > 360 or n % 1 ~= 0 then
    error("fxd_gen_bake_cable: frames must be an integer in 1..360")
  end
  local from = opts.from or (#spr.frames + 1)
  if type(from) ~= "number" or from % 1 ~= 0 or from < 1 or from > #spr.frames + 1 then
    error("fxd_gen_bake_cable: from must be an integer in 1.." .. tostring(#spr.frames + 1))
  end
  local direction = opts.direction or "forward"
  local validDir = { forward = true, reverse = true, pingpong = true, pingpong_reverse = true }
  if not validDir[direction] then error("Invalid direction: " .. tostring(direction)) end

  local layerName = opts.layer or "fx-cable"
  local existing = find_layer(spr, layerName)
  if existing and not opts.overwrite then
    error("Layer already exists: " .. layerName)
  end
  if existing and existing.isGroup then error("Target layer is a group: " .. layerName) end

  local tagEnabled = opts.tag ~= false
  local tagName = opts.tagName or (type(opts.tag) == "string" and opts.tag or layerName)
  if tagEnabled and (type(tagName) ~= "string" or #tagName == 0) then
    error("Tag name must be a non-empty string")
  end

  local cOpts = fxd_copy_tbl(opts.params)
  cOpts.width, cOpts.height = spr.width, spr.height

  -- Precompute all frames first: any parameter error aborts before mutation.
  local images = {}
  for i = 1, n do
    images[i] = fxd.cable(cOpts, i - 1, n)
  end

  local bakedLayer = existing
  app.transaction(opts.label or "fxd cable bake", function()
    while #spr.frames < from + n - 1 do
      spr:newEmptyFrame()
    end
    local layer = bakedLayer
    if not layer then
      layer = spr:newLayer()
      layer.name = layerName
      bakedLayer = layer
    end
    for i = 1, n do
      spr:newCel(layer, from + i - 1, images[i], Point(0, 0))
    end
    if opts.overwrite then
      local overlapping = {}
      for _, t in ipairs(spr.tags) do
        local tf, tt = t.fromFrame.frameNumber, t.toFrame.frameNumber
        if tf <= from + n - 1 and tt >= from then overlapping[#overlapping + 1] = t end
      end
      for _, t in ipairs(overlapping) do spr:deleteTag(t) end
    end
    if tagEnabled then
      local tagObj = new_tag(spr, from, from + n - 1, tagName, direction)
      if opts.repeats then tagObj.repeats = opts.repeats end
    end
  end)
  local layer = bakedLayer
  app.activeLayer = layer
  app.activeFrame = spr.frames[from]
  return {
    layer = layer.name,
    tag = tagEnabled and tagName or nil,
    from = from,
    to = from + n - 1,
    frames = n,
    spriteFrames = #spr.frames,
  }
end

_G.fxd_gen_filter = fxd_gen_filter
_G.fxd_gen_bake_cable = fxd_gen_bake_cable
`;

export const PRELUDE = FIND_LAYER + NORMALIZE_CEL + CEL_IMG + PSET + HELPERS + COLOR_HELPERS + RENDER_HELPERS + EASE + FXD_HELPERS;

// The self-contained operation script: helpers + body. Both execution modes run
// this identical text — per-call wraps it in an outer pcall, the worker load()s it.
// `__mcp_marker` is declared BEFORE PRELUDE so ok_result closes over it; default
// equals RESULT_MARKER so live execution is byte-for-byte unchanged.
export function innerScript(body: string, marker: string = RESULT_MARKER): string {
  return `local __mcp_marker = ${JSON.stringify(marker)}\n${PRELUDE}\n${body}\n`;
}

// Wrap an operation body so any Lua error becomes a structured failure result.
export function wrapScript(body: string, marker: string = RESULT_MARKER): string {
  return `local __ok, __err = xpcall(function()\n${innerScript(body, marker)}end, function(e) return tostring(e) .. "\\n" .. debug.traceback("", 2) end)\nif not __ok then print(${JSON.stringify(marker)} .. json.encode({ ok = false, error = tostring(__err) })) end\n`;
}

// 1-based line number of body[0] inside innerScript()/LiveBackend._eval scripts.
// Computed from the exact prefix text so PRELUDE edits never cause off-by-one drift.
export const INNER_BODY_START_LINE = `local __mcp_marker = x\n${PRELUDE}\n`.split("\n").length;
// wrapScript() puts innerScript one line below `xpcall(function()`.
export const PROCESS_BODY_START_LINE = INNER_BODY_START_LINE + 1;

// The persistent worker: read JSON {script, marker, done} commands from stdin,
// load+pcall each self-contained script (which prints its own result line).
// Per-job marker/done strings prevent a script's print/io.write of fixed sentinel
// strings from forging a result or prematurely ending the job (B52).
// A DONE sentinel is printed after the op fully finishes — Aseprite print is
// unbuffered, so the node side must not treat the first marker line as completion
// (post-result side effects like the save=true tail would race with the next op).
export const WORKER_SCRIPT = `
_G.__mcp_worker = true
while true do
  local line = io.read("*l")
  if not line then break end
  local dok, cmd = pcall(json.decode, line)
  local m, d = nil, nil
  if dok and (type(cmd) == "table" or type(cmd) == "userdata") then m = cmd.marker; d = cmd.done end
  if type(m) ~= "string" or type(d) ~= "string" or m:sub(1, 6) ~= "__MCP_" or d:sub(1, 6) ~= "__MCP_" then
    -- Reply with the FIXED sentinels: no per-job m/d exists here, so the node
    -- side cannot match a job — replying on the fixed channel at least makes
    -- the failure visible in stdout logs instead of hanging silently until the
    -- job timeout. (Node always sends well-formed commands; this is a last resort.)
    print("${RESULT_MARKER}" .. json.encode({ ok = false, error = "bad command" }))
    io.write("${RESULT_DONE}\\n")
  else
    if type(cmd.script) ~= "string" then
      print(m .. json.encode({ ok = false, error = "bad command" }))
    else
      local fn, lerr = load(cmd.script, "op", "t")
      if not fn then
        print(m .. json.encode({ ok = false, error = tostring(lerr) }))
      else
        local pok, perr = xpcall(fn, function(e)
          return tostring(e) .. "\\n" .. debug.traceback("", 2)
        end)
        if not pok then print(m .. json.encode({ ok = false, error = tostring(perr) })) end
      end
    end
    io.write(d, "\\n")
  end
  io.flush()
end
`;