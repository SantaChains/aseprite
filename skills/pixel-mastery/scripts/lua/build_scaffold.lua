-- Build an Aseprite document scaffold with native groups/layers, frames, Tags, Slices and palette.
-- Parameters (via --script-param key=value or global PIXEL_PARAMS):
--   width (default 32), height (default 32), mode ("indexed" default | "rgb")
--   palette (comma hex list or .hex/.gpl file path; default empty -> transparent index 0 only)
--   groups ("body,head,weapon" comma-separated top-level groups; bottom-to-top order)
--   layers ("bg@body,body@body,outline" -> layer names with optional @groupName parent; bottom-to-top order)
--   frameCount (default 1), defaultDurationMs (default 100)
--   tags ("idle:1:4:200:forward;walk:5:12:83:forward" semicolon-separated name:from:to:durMs:dir)
--   slices ("panel:0:0:16:16:4,4,8,8:8,8:uiPanel" -> name:x:y:w:h:cx,cy,cw,ch:px,py:data)
--          center (cx,cy,cw,ch) is RELATIVE to slice bounds top-left (matches slice.center and JSON export).
--          pivot (px,py) is RELATIVE to slice bounds top-left (matches slice.pivot).
--   out (required path to save .aseprite)
--   closeAfter (optional "true": close sprite cleanly after saving in batch mode)

local lib = (function()
  local src = debug.getinfo(1, "S").source:sub(2)
  local dir = src:match("^(.*)[/\\][^/\\]+$") or "."
  package.path = dir .. "/?.lua;" .. package.path
  return require("pixel_lib")
end)()

local width = lib.numParam("width", 32)
local height = lib.numParam("height", 32)
local modeStr = tostring(lib.param("mode", "indexed")):lower()
local colorMode = (modeStr == "rgb") and ColorMode.RGB or ColorMode.INDEXED
local colors = lib.loadPaletteColors(lib.param("palette", ""))
if colorMode == ColorMode.INDEXED and #colors > 255 then
  error("Indexed sprite palette cannot exceed 255 colors plus transparent slot 0")
end

local outPath = lib.param("out", nil)
if not outPath or outPath == "" then
  error("build_scaffold.lua requires --script-param out=<path.aseprite>")
end

local sprite = Sprite(width, height, colorMode)
local prevActive = app.activeSprite

-- Palette setup (index 0 = transparent)
if colorMode == ColorMode.INDEXED then
  sprite.transparentColor = 0
  sprite:setPalette(lib.buildPalette(colors))
elseif #colors > 0 then
  sprite:setPalette(lib.buildPalette(colors))
end

-- Remove default layer so scaffold structure is exact (only after groups/layers exist we clean default)
local defaultLayers = {}
for i, layer in ipairs(sprite.layers) do
  defaultLayers[#defaultLayers + 1] = layer
end

-- Create groups
local groups = {}
local groupCount = 0
for _, gname in ipairs(lib.split(lib.param("groups", ""), ",")) do
  local g = sprite:newGroup()
  g.name = gname
  -- sprite.layers is ordered bottom-to-top (stackIndex 1 = BOTTOM) and newGroup/newLayer
  -- append to the top by default; keep creation order untouched so list order = bottom-to-top.
  groups[gname] = g
  groupCount = groupCount + 1
end

-- Create layers (respect group mapping; keep deterministic creation order)
local layerSpec = lib.param("layers", "")
local createdAny = false
for _, item in ipairs(lib.split(layerSpec, ",")) do
  local lname, gname = item:match("^([^@]+)@([^@]+)$")
  lname = lname or item
  local l = sprite:newLayer()
  l.name = lname
  if gname and groups[gname] then
    l.parent = groups[gname]
  end
  -- Do NOT set stackIndex=1 here: stackIndex 1 is the BOTTOM layer in Aseprite.
  createdAny = true
end
if not createdAny and next(groups) == nil then
  -- Keep default layer renamed to main
  if #defaultLayers > 0 then
    defaultLayers[1].name = "main"
  end
else
  for _, l in ipairs(defaultLayers) do
    pcall(function() sprite:deleteLayer(l) end)
  end
end

-- Frames and durations
local frameCount = math.max(1, math.floor(lib.numParam("frameCount", 1)))
local defaultDur = lib.numParam("defaultDurationMs", 100)
for f = 2, frameCount do
  sprite:newEmptyFrame(f)
end
for _, fr in ipairs(sprite.frames) do
  fr.duration = defaultDur / 1000.0
end

-- Tags: name:from:to:durMs:dir
for _, tspec in ipairs(lib.split(lib.param("tags", ""), ";")) do
  local parts = lib.split(tspec, ":")
  local tname = parts[1]
  local tfrom = tonumber(parts[2]) or 1
  local tto = tonumber(parts[3]) or tfrom
  local tdur = tonumber(parts[4])
  local tdir = parts[5] or "forward"
  tfrom = math.max(1, math.min(frameCount, math.floor(tfrom)))
  tto = math.max(tfrom, math.min(frameCount, math.floor(tto)))
  if tname and tname ~= "" then
    local tag = sprite:newTag(tfrom, tto)
    tag.name = tname
    tag.aniDir = lib.aniDirInt(tdir)
    if tdur then
      for fi = tfrom, tto do
        sprite.frames[fi].duration = tdur / 1000.0
      end
    end
  end
end

-- Slices: name:x:y:w:h:cx,cy,cw,ch:px,py:data
for _, sspec in ipairs(lib.split(lib.param("slices", ""), ";")) do
  local parts = lib.split(sspec, ":")
  local sname = parts[1]
  local sx, sy, sw, sh = tonumber(parts[2]) or 0, tonumber(parts[3]) or 0, tonumber(parts[4]) or width, tonumber(parts[5]) or height
  if sname and sname ~= "" then
    local s = sprite:newSlice(Rectangle(sx, sy, sw, sh))
    s.name = sname
    if parts[6] then
      local c = lib.split(parts[6], ",")
      if #c >= 4 then
        s.center = Rectangle(tonumber(c[1]) or 0, tonumber(c[2]) or 0, tonumber(c[3]) or 0, tonumber(c[4]) or 0)
      end
    end
    if parts[7] then
      local p = lib.split(parts[7], ",")
      if #p >= 2 then
        s.pivot = Point(tonumber(p[1]) or 0, tonumber(p[2]) or 0)
      end
    end
    if parts[8] then s.data = parts[8] end
  end
end

local ok, err = lib.safeSaveCopy(sprite, outPath)
if not ok then error("Failed to save scaffold: " .. tostring(err)) end

-- Summary printed for CLI verification
print(string.format("PIXEL_SCAFFOLD_OK path=%s layers=%d groups=%d frames=%d tags=%d slices=%d colorMode=%d",
  outPath, #sprite.layers, groupCount, #sprite.frames, #sprite.tags, #sprite.slices, sprite.colorMode))

if lib.boolParam("closeAfter", false) then
  pcall(function() app.activeSprite = prevActive end)
  pcall(function() sprite:close() end)
end
