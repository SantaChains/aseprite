-- LuaLS positive check for aseprite.d.lua: every call below is valid Aseprite Lua code.
-- Verified with zero warnings and zero diagnostics.disable by scripts/check-luals.mjs.

local spr = Sprite(32, 32, ColorMode.RGB)
local grp = spr:newGroup()
local lay = spr:newLayer()
lay.name = "Body"
lay.stackIndex = 2
lay.blendMode = BlendMode.NORMAL
lay.opacity = 255
assert(spr.layers[1] ~= nil and spr.layers["body"] ~= nil)

local c = Color{ r = 10, g = 20, b = 30, a = 255 }
local c2 = Color(10, 20, 30)
local c3 = Color{ hue = 120, saturation = 0.5, value = 0.8 }
local c4 = Color{ index = 3 }
local _sum = c.red + c2.green + c3.hsvHue + c4.index

local img = Image(16, 16, ColorMode.INDEXED)
img:putPixel(1, 2, app.pixelColor.rgba(1, 2, 3, 255))
local px = img:getPixel(1, 2)
img:drawImage(img, Point(0, 0))
img:drawPixel(2, 3, c)
img:clear(Color(0, 0, 0, 0))
assert(px >= 0)
for it in img:pixels() do
  local v = it()
  it(v)
  local x, y = it.x, it.y
  assert(x >= 0 and y >= 0)
end

local pos = Point(1, 2) + Point{ x = 3, y = 4 } * 2
local sz = Size(16, 16)
local r = Rectangle(Point(0, 0), sz)
local b1 = r:contains(pos)
local r2 = r & Rectangle(2, 2, 8, 8)
assert(b1 and r2.x >= 0)
img:drawPixel(pos.x, pos.y, 1)

local j = json.decode('{"a": 1, "b": [10, 20], "c": null}')
local first = j.b[1]
local raw = json.encode({ x = first })
local compact = tostring(j)
assert(type(raw) == "string" and #compact > 0)
for k, v in pairs(j) do
  local _kv = k .. tostring(v)
end
for i, v in ipairs(j.b) do
  local _iv = i + v
end

local pal = spr.palettes[1] or Palette(16)
local c0 = pal:getColor(0)
pal:setColor(1, c0)
local _ncolors = #pal

local tag = spr:newTag(1, 4)
tag.name = "idle"
tag.repeats = 0
tag.fromFrame = spr.frames[1]
tag.toFrame = spr.frames[4]
local _nframes = tag.frames

local brush = Brush{ size = 3, type = BrushType.CIRCLE }
brush:setFgColor(c)
local _bsz = brush.size

local ts = spr:newTileset(Rectangle(0, 0, 8, 8), 4)
local tile = ts:tile(1)
if tile then
  local tim = tile.image
  tim:clear(0)
end

local timer
timer = Timer{
  interval = 0.1,
  ontick = function()
    timer:stop()
  end,
}
timer:start()
timer:stop()

local _p1 = app.fs.joinPath("a", "b")
local _exists = app.fs.isFile("aseprite.ini")
local _ver = tostring(app.version) .. " api=" .. app.apiVersion
app.alert{ title = "MCP", text = { "line 1", "line 2" }, buttons = "OK" }
app.useTool{ tool = "pencil", color = c, layer = lay, points = { Point(0, 0), Point(3, 3) } }
local _cmdOk = app.command.Outline{ width = 1 }
local _outlineEnabled = app.command.Outline.enabled

local themeMetrics = app.theme:styleMetrics("button_normal")
local _left = themeMetrics.left
app.events:on("sitechange", function() end)

local _fxd = fxd and app.pixelColor.rgbaA(px)
