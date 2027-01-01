-- game-fx smoke test: fxd.autotile_godot via real binary (batch mode).
local function contains(hay, needle, what)
  if not string.find(hay, needle, 1, true) then
    error(what .. ": missing `" .. needle .. "`")
  end
end

-- Blob rule: center value 1, top & top-left empty, left/bottom/bottom-left solid.
local rules = {
  {
    matchValue = 1, outValue = 1,
    pattern = { -1, 0, -1,  1, 1, 0,  1, 1, 0 },
  },
  {
    matchValue = 2, outValue = 4,
    pattern = { 2, 2, 2,  2, 2, 1,  2, 1, 1 },
  },
}

local res = fxd.autotile_godot(rules, {
  texture = "res://art/tiles.png",
  tileW = 16, tileH = 16, columns = 4,
  terrainNames = { "Grass", "Dirt" },
})

assert(type(res.tres) == "string", "tres is a string")
assert(#res.warnings == 0, "no warnings, got " .. #res.warnings)
assert(#res.tiles == 2, "two tiles, got " .. #res.tiles)

-- Tile 1: atlas (0,0), terrain 0, top wildcard omitted, left solid bit 0.
assert(res.tiles[1].outValue == 1, "tile 1 outValue")
assert(res.tiles[1].x == 0 and res.tiles[1].y == 0, "tile 1 atlas coords")
assert(res.tiles[1].terrain == 0, "tile 1 center terrain")
assert(res.tiles[1].bits.top_side == nil, "tile 1 top wildcard omitted")
assert(res.tiles[1].bits.top_right_corner == -1, "tile 1 top_right empty")
assert(res.tiles[1].bits.left_side == 0, "tile 1 left solid")

-- Tile 4: index 3 with 4 columns -> atlas (3,0), terrain 1 (value 2), right neighbor value 1 -> bit 0.
assert(res.tiles[2].outValue == 4, "tile 2 outValue")
assert(res.tiles[2].x == 3 and res.tiles[2].y == 0, "tile 2 atlas coords")
assert(res.tiles[2].terrain == 1, "tile 2 center terrain")
assert(res.tiles[2].bits.right_side == 0, "tile 2 right neighbor value 1 -> bit 0")
assert(res.tiles[2].bits.top_side == 1, "tile 2 top neighbor value 2 -> bit 1")

local t = res.tres
contains(t, '[gd_resource type="TileSet" load_steps=3 format=3]', "header")
contains(t, 'path="res://art/tiles.png"', "texture path")
contains(t, "0:0/0 = 0\n0:0/0/terrain_set = 0\n0:0/0/terrain = 0\n", "tile 1 block")
contains(t, "0:0/0/terrains_peering_bit/left_side = 0", "tile 1 left bit")
if string.find(t, "0:0/0/terrains_peering_bit/top_side", 1, true) then
  error("wildcard top_side must be omitted")
end
contains(t, "3:0/0/terrain = 1", "tile 2 terrain 1")
contains(t, "3:0/0/terrains_peering_bit/right_side = 0", "tile 2 right bit")
contains(t, 'terrain_set_0/terrain_0/name = "Grass"', "terrain 0 name")
contains(t, 'terrain_set_0/terrain_1/name = "Dirt"', "terrain 1 name")
contains(t, 'sources/0 = SubResource("TileSetAtlasSource_1")', "sources line")

local out = "aseprite-docs/scripts/godot-terrain-verify/art/tiles.tres"
local f = assert(io.open(out, "w"))
f:write(t)
f:close()

-- Rule dynamics still export but warn.
local res2 = fxd.autotile_godot({ { matchValue = 1, outValue = 2, chance = 0.5 } }, {})
assert(#res2.warnings == 1, "chance warning expected, got " .. #res2.warnings)
assert(#res2.tiles == 1, "dynamic rule still exports a tile")

-- 2027-01-01: physics collision polygon + custom data layers -> tiles_physics.tres
local res3 = fxd.autotile_godot(rules, {
  texture = "res://art/tiles.png",
  tileW = 16, tileH = 16, columns = 4,
  terrainNames = { "Grass", "Dirt" },
  collision = true, oneWay = true, oneWayMargin = 0.5,
  collisionLayer = 2, collisionMask = 4,
  customData = {
    { name = "terrain", type = "int", values = { [1] = 0, [4] = 1 } },
    { name = "label", type = "string", values = { [1] = "grass", [4] = "dirt" } },
  },
})
assert(#res3.warnings == 0, "physics/customData export has no warnings, got " .. #res3.warnings)
contains(res3.tres, "0:0/0/physics_layer_0/polygons_count = 1", "physics polygons_count")
contains(res3.tres, "0:0/0/physics_layer_0/polygon_0/points = PackedVector2Array(0, 0, 16, 0, 16, 16, 0, 16)", "physics points")
contains(res3.tres, "physics_layer_0/collision_layer = 2", "collision_layer")
contains(res3.tres, "custom_data_layer_0/name = \"terrain\"", "custom data 0 name")
contains(res3.tres, "3:0/0/custom_data_1 = \"dirt\"", "custom data string value")
local out3 = "aseprite-docs/scripts/godot-terrain-verify/art/tiles_physics.tres"
local f3 = assert(io.open(out3, "w"))
f3:write(res3.tres)
f3:close()

-- 2027-01-01: SpriteFrames .tres (kernel port of TS buildGodotTres) -> sprites.tres
local res4 = fxd.godot_sprites({
  sheet = "art/tiles.png",
  rects = {
    { x = 0, y = 0, w = 16, h = 16 },
    { x = 16, y = 0, w = 16, h = 16 },
    { x = 48, y = 0, w = 16, h = 16 },
  },
  anims = {
    { name = "walk", frames = { 1, 2 }, durations = { 100, 250 }, loop = true },
    { name = "idle", frames = { 1 }, durations = { 200 }, loop = false },
  },
})
contains(res4.tres, '[gd_resource type="SpriteFrames" load_steps=4 format=3]', "SpriteFrames header")
contains(res4.tres, "animations = [{", "SpriteFrames animations")
local out4 = "aseprite-docs/scripts/godot-terrain-verify/art/sprites.tres"
local f4 = assert(io.open(out4, "w"))
f4:write(res4.tres)
f4:close()

-- godot_sprites validation errors surface as Lua errors.
local okBad, errBad = pcall(fxd.godot_sprites, { rects = {}, anims = {} })
assert(not okBad and string.find(errBad, "no sheet frames", 1, true), "empty rects must raise")

print("OK: autotile_godot smoke passed; wrote " .. out .. ", " .. out3 .. ", " .. out4)
return "OK"
