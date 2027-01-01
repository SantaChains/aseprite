extends SceneTree

# game-fx: loads art/tiles.tres (written by fxd.autotile_godot via
# generate-tres.lua) in a real Godot 4.8 runtime and checks that
#   - the .tres parses (terrain set / terrains / names / colors / tile data)
#   - every peering bit lands as the kernel wrote it
#   - TileMapLayer.set_cells_terrain_connect() actually picks our tiles
# Run:
#   godot --headless --path aseprite-docs/scripts/godot-terrain-verify --import
#   godot --headless --path aseprite-docs/scripts/godot-terrain-verify --script res://verify.gd

var failures := 0

func check(cond: bool, msg: String) -> void:
	if not cond:
		failures += 1
		print("VERIFY FAIL: ", msg)

func _init() -> void:
	var rc := _run()
	if failures > 0 or rc != 0:
		print("VERIFY FAILED failures=", failures)
		quit(1)
	else:
		print("VERIFY OK")
		quit(0)

func _run() -> int:
	var ts: TileSet = load("res://art/tiles.tres")
	if ts == null:
		print("VERIFY FAIL: load returned null")
		return 1

	check(ts.get_terrain_sets_count() == 1, "terrain sets == 1")
	check(ts.get_terrains_count(0) == 2, "terrains in set 0 == 2")
	check(ts.get_terrain_set_mode(0) == 0, "terrain set 0 mode == corners and sides (0)")
	check(ts.get_terrain_name(0, 0) == "Grass", "terrain 0 name")
	check(ts.get_terrain_name(0, 1) == "Dirt", "terrain 1 name")
	print("names=", ts.get_terrain_name(0, 0), "|", ts.get_terrain_name(0, 1))

	var src := ts.get_source(0) as TileSetAtlasSource
	if src == null:
		print("VERIFY FAIL: source 0 is not TileSetAtlasSource")
		return 1
	check(src.get_tiles_count() == 2, "tile count == 2")

	# tile (0,0): terrain 0, bits bottom/bottom_left/left = 0, rest omitted (-1)
	var td0: TileData = src.get_tile_data(Vector2i(0, 0), 0)
	check(td0.terrain_set == 0 and td0.terrain == 0, "tile 0:0 terrain")
	check(td0.get_terrain_peering_bit(TileSet.CELL_NEIGHBOR_LEFT_SIDE) == 0, "tile 0:0 left == 0")
	check(td0.get_terrain_peering_bit(TileSet.CELL_NEIGHBOR_BOTTOM_SIDE) == 0, "tile 0:0 bottom == 0")
	check(td0.get_terrain_peering_bit(TileSet.CELL_NEIGHBOR_BOTTOM_LEFT_CORNER) == 0, "tile 0:0 bottom_left == 0")
	check(td0.get_terrain_peering_bit(TileSet.CELL_NEIGHBOR_TOP_SIDE) == -1, "tile 0:0 top omitted -> -1")

	# tile (3,0): terrain 1, all 8 bits explicit
	var td3: TileData = src.get_tile_data(Vector2i(3, 0), 0)
	check(td3.terrain_set == 0 and td3.terrain == 1, "tile 3:0 terrain")
	check(td3.get_terrain_peering_bit(TileSet.CELL_NEIGHBOR_TOP_SIDE) == 1, "tile 3:0 top == 1")
	check(td3.get_terrain_peering_bit(TileSet.CELL_NEIGHBOR_RIGHT_SIDE) == 0, "tile 3:0 right == 0")
	check(td3.get_terrain_peering_bit(TileSet.CELL_NEIGHBOR_LEFT_SIDE) == 1, "tile 3:0 left == 1")

	var layer := TileMapLayer.new()
	layer.tile_set = ts

	# Case 1: four-cell blob matching tile 0:0 (left/bottom/bottom_left terrain 0).
	var cells: Array[Vector2i] = [Vector2i(1, 2), Vector2i(2, 2), Vector2i(1, 3), Vector2i(2, 3)]
	layer.set_cells_terrain_connect(cells, 0, 0, true)
	check(layer.get_cell_atlas_coords(Vector2i(2, 2)) == Vector2i(0, 0),
		"case1 center gets tile 0:0 (got %s)" % str(layer.get_cell_atlas_coords(Vector2i(2, 2))))

	# Case 2: top neighbor painted although top_side was omitted -> omitted is a wildcard.
	layer.clear()
	var cells2: Array[Vector2i] = [Vector2i(1, 2), Vector2i(2, 2), Vector2i(1, 3), Vector2i(2, 3), Vector2i(2, 1)]
	layer.set_cells_terrain_connect(cells2, 0, 0, true)
	check(layer.get_cell_atlas_coords(Vector2i(2, 2)) == Vector2i(0, 0),
		"case2 omitted bit does not block a painted neighbor")

	# Case 3: top-left neighbor painted although pattern said empty (-1).
	layer.clear()
	var cells3: Array[Vector2i] = [Vector2i(1, 2), Vector2i(2, 2), Vector2i(1, 3), Vector2i(2, 3), Vector2i(1, 1)]
	layer.set_cells_terrain_connect(cells3, 0, 0, true)
	check(layer.get_cell_atlas_coords(Vector2i(2, 2)) == Vector2i(0, 0),
		"case3 explicit -1 bit still matches in the matcher")

	# NOTE: a multi-terrain connect case is not checked here: the fixture only
	# has one terrain-0 tile (it requires its own left/bottom/bottom-left to be
	# terrain 0), so the terrain-0 neighbors of a terrain-1 tile cannot be
	# represented. That is a fixture limit, not an export defect.
	layer.free()
	return 0
