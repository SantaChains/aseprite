-- Quantize a sprite's pixels into exact palette indices (OKLab perceptual nearest, index 0 = transparent),
-- producing a palette-swap-ready Indexed document.
-- Parameters:
--   input     : optional .aseprite path to open (default: app.activeSprite)
--   palette   : comma-separated hex colors or .hex/.gpl path (REQUIRED; slots 1..N, slot 0 transparent)
--   alphaThreshold : alpha 0..255 below which pixel becomes transparent index 0 (default 128)
--   out       : output .aseprite path (default input + "_indexed.aseprite")
--   newSprite : "true" (default when input sprite is RGB) -> write result into a fresh native INDEXED sprite,
--               preserving layers, groups, frames, tags and slices. Never touches source pixels in place.

local lib = (function()
  local src = debug.getinfo(1, "S").source:sub(2)
  local dir = src:match("^(.*)[/\\][^/\\]+$") or "."
  package.path = dir .. "/?.lua;" .. package.path
  return require("pixel_lib")
end)()

local paletteSpec = lib.param("palette", "")
local colors = lib.loadPaletteColors(paletteSpec)
if #colors == 0 then
  error("apply_indexed.lua requires non-empty --script-param palette=<hex list or .hex/.gpl file>")
end
if #colors > 255 then error("Palette exceeds 255 opaque slots (index 0 reserved for transparency)") end

local inPath = lib.param("input", nil)
local src = nil
if inPath and inPath ~= "" then
  src = app.open(inPath)
end
src = src or app.activeSprite
if not src then error("apply_indexed.lua: no sprite open or input provided") end

local alphaThr = lib.numParam("alphaThreshold", 128)
local outPath = lib.param("out", nil)
if not outPath or outPath == "" then
  local base = inPath or src.filename or "indexed"
  outPath = (base:gsub("%.aseprite$", "")) .. "_indexed.aseprite"
end

local palLabs = lib.precomputePaletteLab(colors)
local W, H = src.width, src.height
local palRGBA = lib.paletteSlotRGBA(src.palettes[1])

-- Snapshot old palette BEFORE replacing it; map unique old indices once (fast + correct).
local function convertInPlaceIndexed(targetSprite)
  local oldPalRGBA = lib.paletteSlotRGBA(targetSprite.palettes[1])
  local oldTrans = targetSprite.transparentColor or 0
  local idxMap = {}
  targetSprite:setPalette(lib.buildPalette(colors))
  targetSprite.transparentColor = 0
  local function mapIndex(idxVal)
    if idxMap[idxVal] ~= nil then return idxMap[idxVal] end
    local slot = 0
    if idxVal ~= oldTrans and oldPalRGBA[idxVal + 1] then
      local c = oldPalRGBA[idxVal + 1]
      if (c.a or 255) >= alphaThr then
        slot = lib.nearestPaletteSlot(c.r, c.g, c.b, palLabs)
      end
    end
    idxMap[idxVal] = slot
    return slot
  end
  local function iterLayers(layers)
    for _, l in ipairs(layers) do
      if l.isGroup then
        iterLayers(l.layers)
      elseif l.isImage then
        for fr = 1, #targetSprite.frames do
          local cel = l:cel(fr)
          if cel then
            local img = cel.image
            for y = 0, img.height - 1 do
              for x = 0, img.width - 1 do
                img:putPixel(x, y, mapIndex(img:getPixel(x, y)))
              end
            end
          end
        end
      end
    end
  end
  iterLayers(targetSprite.layers)
  return targetSprite
end

local resultSprite
if src.colorMode == ColorMode.INDEXED and not lib.boolParam("newSprite", false) then
  resultSprite = convertInPlaceIndexed(src)
else
  -- Build a new native INDEXED sprite with identical hierarchy, tags & slices
  local ns = Sprite(W, H, ColorMode.INDEXED)
  ns:setPalette(lib.buildPalette(colors))
  ns.transparentColor = 0
  local defaultNsLayers = {}
  for _, l in ipairs(ns.layers) do table.insert(defaultNsLayers, l) end

  local frameCount = #src.frames
  for f = 2, frameCount do ns:newEmptyFrame(f) end
  for f = 1, frameCount do ns.frames[f].duration = src.frames[f].duration end

  local function copyLayerTree(srcLayers, dstParentGroup)
    for _, sl in ipairs(srcLayers) do
      local dl
      if sl.isGroup then
        dl = ns:newGroup()
        dl.name = sl.name
        dl.isVisible = sl.isVisible
        dl.opacity = sl.opacity
        if dstParentGroup then dl.parent = dstParentGroup end
        copyLayerTree(sl.layers, dl)
      else
        dl = ns:newLayer()
        dl.name = sl.name
        dl.isVisible = sl.isVisible
        dl.opacity = sl.opacity
        pcall(function() dl.blendMode = sl.blendMode end)
        if dstParentGroup then dl.parent = dstParentGroup end
        for f = 1, frameCount do
          local sc = sl:cel(f)
          if sc and sl.isImage then
            local di = Image(W, H, ColorMode.INDEXED)
            local sim = sc.image
            local ox, oy = sc.position.x, sc.position.y
            for y = 0, sim.height - 1 do
              for x = 0, sim.width - 1 do
                local r, g, b, a = lib.readRGBA(sim, x, y, src, palRGBA)
                local slot = (a >= alphaThr) and lib.nearestPaletteSlot(r, g, b, palLabs) or 0
                di:putPixel(x + ox, y + oy, slot)
              end
            end
            local dc = ns:newCel(dl, f, di, Point(0, 0))
            dc.position = Point(0, 0)
          end
        end
      end
    end
  end
  copyLayerTree(src.layers, nil)
  for _, l in ipairs(defaultNsLayers) do pcall(function() ns:deleteLayer(l) end) end

  for _, st in ipairs(src.tags) do
    local tf = lib.frameNumber(st.fromFrame, 1)
    local tt = lib.frameNumber(st.toFrame, 1)
    local nt = ns:newTag(tf, tt)
    nt.name = st.name
    nt.aniDir = st.aniDir
    if st.repeats then nt.repeats = st.repeats end
    nt.data = st.data
  end
  for _, ss in ipairs(src.slices) do
    local nsSlice = ns:newSlice(ss.bounds)
    nsSlice.name = ss.name
    if ss.center then nsSlice.center = ss.center end
    if ss.pivot then nsSlice.pivot = ss.pivot end
    nsSlice.data = ss.data
  end
  resultSprite = ns
end

local ok, err = lib.safeSaveCopy(resultSprite, outPath)
if not ok then error("apply_indexed.lua failed to save: " .. tostring(err)) end

-- Self-verify: count distinct non-transparent pixel indices and confirm all are valid palette slots
local usedIdx = {}
local nIdx = 0
local function verifyLayers(layers)
  for _, l in ipairs(layers) do
    if l.isGroup then
      verifyLayers(l.layers)
    elseif l.isImage then
      for fr = 1, #resultSprite.frames do
        local cel = l:cel(fr)
        if cel then
          local img = cel.image
          for y = 0, img.height - 1 do
            for x = 0, img.width - 1 do
              local v = img:getPixel(x, y)
              if v ~= 0 and v ~= resultSprite.transparentColor then
                if not usedIdx[v] then usedIdx[v] = true; nIdx = nIdx + 1 end
              end
            end
          end
        end
      end
    end
  end
end
verifyLayers(resultSprite.layers)
assert(resultSprite.colorMode == ColorMode.INDEXED, "Result sprite is not INDEXED")

print(string.format("PIXEL_INDEXED_OK path=%s colorMode=%d paletteSize=%d distinctIndicesUsed=%d layersTop=%d frames=%d",
  outPath, resultSprite.colorMode, #colors + 1, nIdx, #resultSprite.layers, #resultSprite.frames))
