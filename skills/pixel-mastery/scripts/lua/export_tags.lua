-- Deterministically export Aseprite Tags to spritesheet PNG + Aseprite-compatible JSON.
-- Never uses packed order (unstable) and never merges duplicate frames (breaks frame indices).
-- Parameters:
--   input        : optional .aseprite path to open (default app.activeSprite)
--   outDir       : required directory for exported PNG/JSON
--   mode         : "per-tag" (default: one PNG+JSON per tag, frame indices 0-based local to tag)
--                  or "combined" (all frames/tags in one spritesheet, meta.frameTags ranges 0-based)
--   columns      : number of sheet columns (default: max tag length for per-tag, 8 or ceil(sqrt(n)) for combined)
--   layers       : optional comma-separated layer name whitelist (default all visible image layers)
--   scale        : integer nearest-neighbor scale factor (default 1)
--   jsonFormat   : "hash" (default) or "array" (TexturePacker array style with filename)

local lib = (function()
  local src = debug.getinfo(1, "S").source:sub(2)
  local dir = src:match("^(.*)[/\\][^/\\]+$") or "."
  package.path = dir .. "/?.lua;" .. package.path
  return require("pixel_lib")
end)()

local inputPath = lib.param("input", nil)
local sprite = nil
if inputPath and inputPath ~= "" then
  sprite = app.open(inputPath)
end
sprite = sprite or app.activeSprite
if not sprite then error("export_tags.lua: no open sprite") end

local outDir = lib.param("outDir", nil)
if not outDir or outDir == "" then error("export_tags.lua requires outDir") end
app.fs.makeAllDirectories(outDir)

local exportMode = tostring(lib.param("mode", "per-tag")):lower()
local scale = math.max(1, math.floor(lib.numParam("scale", 1)))
local jsonFormat = tostring(lib.param("jsonFormat", "hash")):lower()
local W, H = sprite.width, sprite.height
local palRGBA = lib.paletteSlotRGBA(sprite.palettes[1])

-- Selected source layer filter (flatten visible image layers in bottom-to-top sprite order? sprite.layers is top-to-bottom)
local layerFilter = nil
local lfStr = lib.param("layers", "")
if lfStr and lfStr ~= "" then
  layerFilter = {}
  for _, nm in ipairs(lib.split(lfStr, ",")) do layerFilter[nm] = true end
end

-- Collect visible leaf image layers from BOTTOM to TOP so compositing (over) paints bottom first.
-- Aseprite Lua lists (sprite.layers and group.layers) already order index 1 = BOTTOM (stackIndex 1 = bottom).
local leafLayers = {}
local function collectLeaf(layers, parentVisible)
  for i = 1, #layers do
    local l = layers[i]
    local vis = parentVisible and l.isVisible
    if l.isGroup then
      collectLeaf(l.layers, vis)
    elseif l.isImage then
      if (layerFilter and layerFilter[l.name]) or (not layerFilter and vis) then
        table.insert(leafLayers, l)
      end
    end
  end
end
collectLeaf(sprite.layers, true)

-- Composite specific source frame(s) of source sprite into an RGB canvas of size W*scale x H*scale
local function renderFrameToCanvas(srcFrameNums, dstX, dstY, canvas, frameDurSecondsOut)
  for _, layer in ipairs(leafLayers) do
    for _, sf in ipairs(srcFrameNums) do
      local cel = layer:cel(sf)
      if cel then
        local img = cel.image
        local ox, oy = cel.position.x, cel.position.y
        for y = 0, img.height - 1 do
          for x = 0, img.width - 1 do
            local r, g, b, a = lib.readRGBA(img, x, y, sprite, palRGBA)
            if a > 0 then
              local dx, dy = dstX + (x + ox) * scale, dstY + (y + oy) * scale
              for sy = 0, scale - 1 do
                for sx = 0, scale - 1 do
                  local tx, ty = dx + sx, dy + sy
                  if tx >= 0 and tx < canvas.width and ty >= 0 and ty < canvas.height then
                    local dst = canvas:getPixel(tx, ty)
                    local dr, dg, db, da = 0, 0, 0, 0
                    if dst ~= 0 then
                      dr, dg, db = app.pixelColor.rgbaR(dst), app.pixelColor.rgbaG(dst), app.pixelColor.rgbaB(dst)
                      da = app.pixelColor.rgbaA(dst)
                    end
                    -- Alpha over in sRGB
                    local na = a / 255.0
                    local nr = math.floor(r * na + dr * (1 - na) + 0.5)
                    local ng = math.floor(g * na + dg * (1 - na) + 0.5)
                    local nb = math.floor(b * na + db * (1 - na) + 0.5)
                    local outA = a + da * (1 - na)
                    canvas:putPixel(tx, ty, app.pixelColor.rgba(math.min(255, nr), math.min(255, ng), math.min(255, nb), math.floor(outA + 0.5)))
                  end
                end
              end
            end
          end
        end
      end
    end
  end
end

local function safeName(s)
  return tostring(s):gsub("[^%w_%-%.]", "_")
end

-- Slice metadata helper for a range of exported frames
local function buildSlicesJSON(exportedCount, frameMap)
  local parts = {}
  for _, s in ipairs(sprite.slices) do
    local keyParts = {}
    local foundAny = false
    for localIdx = 0, exportedCount - 1 do
      local srcF = frameMap[localIdx + 1]
      local b = s.bounds
      local c = s.center
      local p = s.pivot
      if srcF then
        foundAny = true
        local keyStr = string.format(
          '{"frame": %d, "bounds": {"x": %d, "y": %d, "w": %d, "h": %d}',
          localIdx, b.x, b.y, b.w, b.h
        )
        if c and c.w > 0 and c.h > 0 then
          keyStr = keyStr .. string.format(', "center": {"x": %d, "y": %d, "w": %d, "h": %d}', c.x, c.y, c.w, c.h)
        end
        if p then
          keyStr = keyStr .. string.format(', "pivot": {"x": %d, "y": %d}', p.x, p.y)
        end
        keyStr = keyStr .. "}"
        keyParts[#keyParts + 1] = keyStr
      end
    end
    if foundAny then
      parts[#parts + 1] = string.format('{"name": "%s", "color": "#000000ff", "keys": [%s]}',
        lib.jsonEscape(s.name), table.concat(keyParts, ", "))
    end
  end
  return table.concat(parts, ", ")
end

local function writeJsonForSheet(pngPath, jsonPath, ncols, exportedCount, dursMs, frameTagsList, frameMap)
  local ncolsSafe = math.max(1, math.floor(ncols))
  local nrows = math.max(1, math.ceil(exportedCount / ncolsSafe))
  local sheetW = ncolsSafe * W * scale
  local sheetH = nrows * H * scale

  local fchunks = {}
  for i = 1, exportedCount do
    local col = (i - 1) % ncolsSafe
    local row = math.floor((i - 1) / ncolsSafe)
    local fx, fy = col * W * scale, row * H * scale
    local fname = string.format("frame_%04d", i - 1)
    local entry = string.format(
      '"%s": {"frame": {"x": %d, "y": %d, "w": %d, "h": %d}, "rotated": false, "trimmed": false, ' ..
      '"spriteSourceSize": {"x": 0, "y": 0, "w": %d, "h": %d}, "sourceSize": {"w": %d, "h": %d}, "duration": %d}',
      fname, fx, fy, W * scale, H * scale, W * scale, H * scale, W * scale, H * scale, dursMs[i] or 100
    )
    if jsonFormat == "array" then
      entry = string.format(
        '{"filename": "%s", "frame": {"x": %d, "y": %d, "w": %d, "h": %d}, "rotated": false, "trimmed": false, ' ..
        '"spriteSourceSize": {"x": 0, "y": 0, "w": %d, "h": %d}, "sourceSize": {"w": %d, "h": %d}, "duration": %d}',
        fname, fx, fy, W * scale, H * scale, W * scale, H * scale, W * scale, H * scale, dursMs[i] or 100
      )
    end
    fchunks[i] = entry
  end
  local framesBlock
  if jsonFormat == "array" then
    framesBlock = "[" .. table.concat(fchunks, ",\n") .. "]"
  else
    framesBlock = "{\n" .. table.concat(fchunks, ",\n") .. "\n}"
  end

  local tagChunks = {}
  for i, t in ipairs(frameTagsList) do
    tagChunks[i] = string.format('{"name": "%s", "from": %d, "to": %d, "direction": "%s"}',
      lib.jsonEscape(t.name), t.from, t.to, lib.jsonEscape(t.direction))
  end
  local slicesJson = buildSlicesJSON(exportedCount, frameMap)
  local pngBase = app.fs.fileName(pngPath)
  local jsonText = string.format(
    '{\n"frames": %s,\n"meta": {"app": "pixel-mastery/lua/export_tags.lua", "version": "1.0", ' ..
    '"image": "%s", "format": "RGBA8888", "size": {"w": %d, "h": %d}, "scale": "%d", ' ..
    '"frameTags": [%s], "slices": [%s]}\n}\n',
    framesBlock, lib.jsonEscape(pngBase), sheetW, sheetH, scale,
    table.concat(tagChunks, ", "), slicesJson
  )
  lib.ensureParentDir(jsonPath)
  local f = assert(io.open(jsonPath, "w"))
  f:write(jsonText)
  f:close()
end

local exportManifest = { mode = exportMode, source = inputPath or sprite.filename or "<active>", files = {} }
local prevActive = app.activeSprite

local function exportFrameSequence(frameNums, baseName, tagEntriesInLocal)
  local count = #frameNums
  if count == 0 then return end
  local cols = lib.numParam("columns", 0)
  if cols <= 0 then cols = math.min(count, 8) end
  cols = math.max(1, math.floor(cols))

  local rows = math.ceil(count / cols)
  local canvas = Image(cols * W * scale, rows * H * scale, ColorMode.RGB)
  canvas:clear()
  local dursMs, frameMap = {}, {}
  for i, sf in ipairs(frameNums) do
    local col = (i - 1) % cols
    local row = math.floor((i - 1) / cols)
    renderFrameToCanvas({ sf }, col * W * scale, row * H * scale, canvas)
    dursMs[i] = math.floor((sprite.frames[sf].duration or 0.1) * 1000 + 0.5)
    frameMap[i] = sf
  end

  local tmpSprite = Sprite(cols * W * scale, rows * H * scale, ColorMode.RGB)
  local tcel = tmpSprite.layers[1]:cel(1) or tmpSprite:newCel(tmpSprite.layers[1], 1, canvas, Point(0, 0))
  tcel.image = canvas
  tcel.position = Point(0, 0)

  local pngPath = app.fs.joinPath(outDir, safeName(baseName) .. ".png")
  local jsonPath = app.fs.joinPath(outDir, safeName(baseName) .. ".json")
  local ok, err = lib.safeSaveCopy(tmpSprite, pngPath)
  pcall(function() tmpSprite:close() end)
  app.activeSprite = prevActive
  if not ok then error("Export PNG failed: " .. tostring(err)) end

  writeJsonForSheet(pngPath, jsonPath, cols, count, dursMs, tagEntriesInLocal, frameMap)
  -- Also write per-frame durations JSON sidecar (useful for engines needing exact ms)
  table.insert(exportManifest.files, {
    name = baseName, png = pngPath, json = jsonPath, frameCount = count,
    columns = cols, durationsMs = dursMs,
  })
end

if exportMode == "combined" then
  local frameNums = {}
  for f = 1, #sprite.frames do frameNums[#frameNums + 1] = f end
  local tagsOut = {}
  for _, t in ipairs(sprite.tags) do
    local tf = lib.frameNumber(t.fromFrame, 1)
    local tt = lib.frameNumber(t.toFrame, 1)
    tagsOut[#tagsOut + 1] = { name = t.name, from = tf - 1, to = tt - 1, direction = lib.aniDirString(t.aniDir) }
  end
  exportFrameSequence(frameNums, lib.param("name", "spritesheet"), tagsOut)
else
  local tagFilter = nil
  local tfStr = lib.param("tags", "")
  if tfStr and tfStr ~= "" then
    tagFilter = {}
    for _, nm in ipairs(lib.split(tfStr, ",")) do tagFilter[nm] = true end
  end
  for _, t in ipairs(sprite.tags) do
    if not tagFilter or tagFilter[t.name] then
      local tf = lib.frameNumber(t.fromFrame, 1)
      local tt = lib.frameNumber(t.toFrame, 1)
      local frameNums = {}
      for f = tf, tt do frameNums[#frameNums + 1] = f end
      local tagsOut = { { name = t.name, from = 0, to = #frameNums - 1, direction = lib.aniDirString(t.aniDir) } }
      exportFrameSequence(frameNums, t.name, tagsOut)
    end
  end
end

-- Write manifest JSON manually (simple deterministic structure)
local mParts = {}
for _, f in ipairs(exportManifest.files) do
  local dstr = {}
  for i, d in ipairs(f.durationsMs) do dstr[i] = tostring(d) end
  mParts[#mParts + 1] = string.format(
    '{"name": "%s", "png": "%s", "json": "%s", "frameCount": %d, "columns": %d, "durationsMs": [%s]}',
    lib.jsonEscape(f.name), lib.jsonEscape(f.png), lib.jsonEscape(f.json), f.frameCount, f.columns, table.concat(dstr, ",")
  )
end
local mf = assert(io.open(app.fs.joinPath(outDir, "export_manifest.json"), "w"))
mf:write(string.format('{"mode": "%s", "files": [%s]}\n', exportMode, table.concat(mParts, ",")))
mf:close()

print(string.format("PIXEL_EXPORT_OK dir=%s mode=%s sheets=%d", outDir, exportMode, #exportManifest.files))
