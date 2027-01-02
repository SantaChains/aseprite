-- G7 benchmark batch runner (executed by build-cli/bin/aseprite.exe -b --script ...).
local opts = dofile(app.params.opts)
assert(opts and opts.inp and opts.out and opts.res, "opts table must provide inp, out, res")

local function jsonEscape(s)
  s = tostring(s):gsub("\\", "\\\\"):gsub("\"", "\\\""):gsub("\n", "\\n"):gsub("\r", "\\r")
  return "\"" .. s .. "\""
end

local function toJson(v)
  local t = type(v)
  if t == "number" or t == "boolean" then return tostring(v) end
  if t == "string" then return jsonEscape(v) end
  if t == "table" then
    local isArr = true
    local n = 0
    for k in pairs(v) do
      if type(k) ~= "number" then isArr = false break end
      if k > n then n = k end
    end
    local parts = {}
    if isArr then
      for i = 1, n do parts[#parts + 1] = toJson(v[i]) end
      return "[" .. table.concat(parts, ",") .. "]"
    end
    for k, val in pairs(v) do
      parts[#parts + 1] = jsonEscape(k) .. ":" .. toJson(val)
    end
    return "{" .. table.concat(parts, ",") .. "}"
  end
  return "null"
end

local s = assert(app.open(opts.inp), "cannot open input: " .. opts.inp)
local rgbIn = Image(s.width, s.height, ColorMode.RGB)
rgbIn:drawSprite(s, 1)
local outDir = app.fs.filePath(opts.out)
pcall(function() app.fs.makeAllDirectories(outDir) end)

local res = fxd.pixelize_photo(rgbIn, opts.fxdOpts)
assert(res and res.image, "pixelize_photo failed")
local okSave = res.image:saveAs(opts.out)
assert(okSave and app.fs.isFile(opts.out), "failed to write 1x PNG: " .. opts.out)

if opts.prev then
  local scale = opts.scale or 4
  local prevImg = Image(res.width * scale, res.height * scale, ColorMode.RGB)
  for y = 0, res.height - 1 do
    for x = 0, res.width - 1 do
      local v = res.image:getPixel(x, y)
      for dy = 0, scale - 1 do
        for dx = 0, scale - 1 do
          prevImg:putPixel(x * scale + dx, y * scale + dy, v)
        end
      end
    end
  end
  assert(prevImg:saveAs(opts.prev), "failed to write preview PNG: " .. opts.prev)
end

local palHex = {}
for i = 1, #res.palette do
  local c = res.palette[i]
  palHex[#palHex + 1] = string.format("#%02x%02x%02x", c.r, c.g, c.b)
end

local summary = {
  width = res.width, height = res.height,
  crop = { x = res.cropX, y = res.cropY, w = res.cropW, h = res.cropH },
  radiusUsed = res.radiusUsed, stages = res.stages,
  palette = palHex, paletteSize = #palHex,
  speckBefore = res.speckBefore, speckAfter = res.speckAfter,
  finalSpeck4 = res.finalSpeck4, finalSpeck8 = res.finalSpeck8,
}

local f = assert(io.open(opts.res, "wb"))
f:write(toJson(summary))
f:close()

s:close()
