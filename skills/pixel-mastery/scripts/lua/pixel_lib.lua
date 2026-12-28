-- pixel-mastery native Lua helper library (Aseprite 1.3+, zero UI dialogs).
-- Pure functions + safe helpers. No auto-executing side effects on require.

local M = {}

local function script_dir()
  local src = debug.getinfo(1, "S").source or ""
  if src:sub(1, 1) == "@" then src = src:sub(2) end
  return src:match("^(.*)[/\\][^/\\]+$") or "."
end
M.scriptDir = script_dir()

function M.param(key, default)
  if type(app.params) == "table" and app.params[key] ~= nil then
    return app.params[key]
  end
  if type(_G.PIXEL_PARAMS) == "table" and _G.PIXEL_PARAMS[key] ~= nil then
    return _G.PIXEL_PARAMS[key]
  end
  return default
end

function M.numParam(key, default)
  local v = M.param(key, nil)
  if v == nil or v == "" then return default end
  return tonumber(v) or default
end

function M.boolParam(key, default)
  local v = M.param(key, nil)
  if v == nil then return default end
  if type(v) == "boolean" then return v end
  v = tostring(v):lower()
  return v == "true" or v == "1" or v == "yes"
end

function M.split(s, sep)
  local out = {}
  if not s or s == "" then return out end
  sep = sep or ","
  local pat = "([^" .. sep:gsub("(%W)", "%%%1") .. "]+)"
  for item in tostring(s):gmatch(pat) do
    local trimmed = item:match("^%s*(.-)%s*$")
    if trimmed ~= "" then table.insert(out, trimmed) end
  end
  return out
end

function M.parseHex(h)
  h = tostring(h):gsub("#", ""):gsub("%s", "")
  if #h == 3 then
    h = h:sub(1, 1) .. h:sub(1, 1) .. h:sub(2, 2) .. h:sub(2, 2) .. h:sub(3, 3) .. h:sub(3, 3)
  end
  local r = tonumber(h:sub(1, 2), 16) or 0
  local g = tonumber(h:sub(3, 4), 16) or 0
  local b = tonumber(h:sub(5, 6), 16) or 0
  return r, g, b
end

function M.toHex(r, g, b)
  return string.format("#%02x%02x%02x", math.floor(r + 0.5), math.floor(g + 0.5), math.floor(b + 0.5))
end

-- Load palette spec: comma-separated hex list, or path to .hex/.txt/.gpl file.
-- Returns list of {r=, g=, b=} tables.
function M.loadPaletteColors(spec)
  local colors = {}
  if not spec or spec == "" then return colors end
  if type(spec) == "table" then
    for _, item in ipairs(spec) do
      local r, g, b = M.parseHex(item)
      table.insert(colors, { r = r, g = g, b = b })
    end
    return colors
  end
  local str = tostring(spec)
  if app.fs.isFile(str) then
    local f = assert(io.open(str, "r"))
    local content = f:read("*a")
    f:close()
    if str:lower():match("%.gpl$") then
      for line in content:gmatch("[^\r\n]+") do
        local r, g, b = line:match("^%s*(%d+)%s+(%d+)%s+(%d+)")
        if r then
          table.insert(colors, { r = tonumber(r), g = tonumber(g), b = tonumber(b) })
        end
      end
    else
      for tok in content:gmatch("#?[%x][%x][%x][%x][%x][%x]") do
        local r, g, b = M.parseHex(tok)
        table.insert(colors, { r = r, g = g, b = b })
      end
    end
    return colors
  end
  for _, tok in ipairs(M.split(str, ",")) do
    local r, g, b = M.parseHex(tok)
    table.insert(colors, { r = r, g = g, b = b })
  end
  return colors
end

-- Build Aseprite Palette with slot 0 transparent (Color(0,0,0,0)) and colors in slots 1..N.
function M.buildPalette(colors)
  local pal = Palette(#colors + 1)
  pal:setColor(0, Color({ r = 0, g = 0, b = 0, a = 0 }))
  for i, c in ipairs(colors) do
    pal:setColor(i, Color({ r = c.r, g = c.g, b = c.b, a = c.a or 255 }))
  end
  return pal
end

-- sRGB <-> OKLab (exact Bjorn Ottosson matrices)
local function srgb_to_lin(c)
  c = c / 255.0
  if c <= 0.04045 then return c / 12.92 end
  return ((c + 0.055) / 1.055) ^ 2.4
end

local function lin_to_srgb(c)
  if c < 0 then c = 0 end
  local v
  if c <= 0.0031308 then v = c * 12.92 else v = 1.055 * (c ^ (1.0 / 2.4)) - 0.055 end
  v = math.max(0, math.min(255, v * 255))
  return math.floor(v + 0.5)
end

function M.oklab(r, g, b)
  local lr, lg, lb = srgb_to_lin(r), srgb_to_lin(g), srgb_to_lin(b)
  local l = 0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb
  local m = 0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb
  local s = 0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb
  local l_, m_, s_ = l ^ (1 / 3), m ^ (1 / 3), s ^ (1 / 3)
  return {
    L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    a = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    b = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_,
  }
end

function M.precomputePaletteLab(colors)
  local out = {}
  for i, c in ipairs(colors) do
    local lab = M.oklab(c.r, c.g, c.b)
    lab.slot = i -- palette slot (1-based, slot 0 reserved for transparent)
    out[i] = lab
  end
  return out
end

function M.nearestPaletteSlot(r, g, b, palLabs)
  local lab = M.oklab(r, g, b)
  local bestSlot, bestD2 = 1, math.huge
  for _, p in ipairs(palLabs) do
    local d2 = (lab.L - p.L) ^ 2 + (lab.a - p.a) ^ 2 + (lab.b - p.b) ^ 2
    if d2 < bestD2 then
      bestD2, bestSlot = d2, p.slot
    end
  end
  return bestSlot
end

function M.parentDir(path)
  return tostring(path):match("^(.*)[/\\][^/\\]+$")
end

function M.ensureParentDir(path)
  local dir = M.parentDir(path)
  if dir and dir ~= "" and not app.fs.isDirectory(dir) then
    app.fs.makeAllDirectories(dir)
  end
end

-- Save without rebinding filename or dirtying saved flag; restore active tab.
function M.safeSaveCopy(sprite, path)
  M.ensureParentDir(path)
  local prev = app.activeSprite
  local ok, err = pcall(function() sprite:saveCopyAs(path) end)
  if prev ~= nil then pcall(function() app.activeSprite = prev end) end
  if not ok then
    return false, tostring(err)
  end
  if not app.fs.isFile(path) then
    return false, "saveCopyAs did not produce file: " .. path
  end
  return true, nil
end

function M.jsonEscape(s)
  s = tostring(s or "")
  s = s:gsub("\\", "\\\\"):gsub('"', '\\"'):gsub("\n", "\\n"):gsub("\r", "\\r"):gsub("\t", "\\t")
  return s
end

local ANI_DIR_STR = { [0] = "forward", "reverse", "pingpong", "pingpong_reverse" }
local ANI_DIR_INT = { forward = 0, reverse = 1, pingpong = 2, pingpong_reverse = 3 }

function M.aniDirString(dirInt)
  return ANI_DIR_STR[tonumber(dirInt) or 0] or "forward"
end

function M.aniDirInt(str)
  return ANI_DIR_INT[tostring(str or "forward"):lower()] or 0
end

-- Frame number helper compatible with Frame userdata or integer property
function M.frameNumber(frameObjOrNum, fallback)
  if type(frameObjOrNum) == "number" then return frameObjOrNum end
  if type(frameObjOrNum) == "userdata" then
    local ok, v = pcall(function() return frameObjOrNum.frameNumber end)
    if ok and v then return v end
  end
  return fallback
end

-- Read RGBA components from a cel image pixel (supports RGBA, Grayscale and Indexed sprites).
function M.readRGBA(img, x, y, sprite, palRGBA)
  local v = img:getPixel(x, y)
  if sprite.colorMode == ColorMode.RGB then
    local r = app.pixelColor.rgbaR(v)
    local g = app.pixelColor.rgbaG(v)
    local b = app.pixelColor.rgbaB(v)
    local a = app.pixelColor.rgbaA(v)
    return r, g, b, a
  elseif sprite.colorMode == ColorMode.GRAYSCALE then
    local val = app.pixelColor.grayaV(v)
    local a = app.pixelColor.grayaA(v)
    return val, val, val, a
  else
    -- Indexed: v is palette index (0..paletteSize-1)
    local slot = tonumber(v) or 0
    if slot == (sprite.transparentColor or 0) then
      return 0, 0, 0, 0
    end
    local c = palRGBA and palRGBA[slot + 1]
    if c then return c.r, c.g, c.b, (c.a or 255) end
    local pc = sprite.palettes[1]:getColor(slot)
    return pc.red, pc.green, pc.blue, pc.alpha
  end
end

function M.paletteSlotRGBA(palette)
  local out = {}
  for i = 0, #palette - 1 do
    local c = palette:getColor(i)
    out[i + 1] = { r = c.red, g = c.green, b = c.blue, a = c.alpha }
  end
  return out
end

return M
