extends SceneTree

# game-fx: empirical probe of Godot 4.8 terrain peering bit semantics.
# Question: does -1 / unset mean "must be empty" or "wildcard (any neighbor)"?
# We build a synthetic TileSet in code with two terrain-0 tiles:
#   A: every peering bit = -1 (same as omitted in a .tres)
#   B: every peering bit = 0  (every neighbor must be terrain 0)
# and paint a center cell with ONE terrain-0 neighbor (left). If -1 is a
# wildcard, A matches and is chosen (regardless of atlas order). If -1 means
# "must be empty", neither tile matches exactly.
# Result on 4.8: A is chosen in both orders -> -1 / omitted == wildcard.

func _make_set(a_first: bool) -> TileSet:
	var ts := TileSet.new()
	ts.tile_size = Vector2i(16, 16)
	ts.add_terrain_set(0)  # default mode 0 = corners and sides
	ts.add_terrain(0)
	ts.set_terrain_name(0, 0, "T")
	var src := TileSetAtlasSource.new()
	src.texture = load("res://art/tiles.png")
	src.texture_region_size = Vector2i(16, 16)
	var all_bits := [
		TileSet.CELL_NEIGHBOR_TOP_SIDE, TileSet.CELL_NEIGHBOR_TOP_RIGHT_CORNER,
		TileSet.CELL_NEIGHBOR_RIGHT_SIDE, TileSet.CELL_NEIGHBOR_BOTTOM_RIGHT_CORNER,
		TileSet.CELL_NEIGHBOR_BOTTOM_SIDE, TileSet.CELL_NEIGHBOR_BOTTOM_LEFT_CORNER,
		TileSet.CELL_NEIGHBOR_LEFT_SIDE, TileSet.CELL_NEIGHBOR_TOP_LEFT_CORNER,
	]
	var coords := [Vector2i(0, 0), Vector2i(1, 0)]
	for i in 2:
		src.create_tile(coords[i])
		var td := src.get_tile_data(coords[i], 0)
		td.terrain_set = 0
		td.terrain = 0
		var val: int = -1 if (i == (0 if a_first else 1)) else 0
		for b in all_bits:
			td.set_terrain_peering_bit(b, val)
	ts.add_source(src, 0)
	return ts

func _probe(a_first: bool, label: String) -> bool:
	var ts := _make_set(a_first)
	var layer := TileMapLayer.new()
	layer.tile_set = ts
	var cells: Array[Vector2i] = [Vector2i(0, 0), Vector2i(1, 0)]
	layer.set_cells_terrain_connect(cells, 0, 0, true)
	var got := layer.get_cell_atlas_coords(Vector2i(1, 0))
	var expect := Vector2i(0, 0) if a_first else Vector2i(1, 0)
	print(label, " center(1,0) -> ", got, " (expect ", expect, ")")
	layer.free()
	return got == expect

func _init() -> void:
	var ok1 := _probe(true, "order A,B:")
	var ok2 := _probe(false, "order B,A:")
	if ok1 and ok2:
		print("PROBE OK: -1 / omitted peering bit behaves as wildcard")
		quit(0)
	else:
		print("PROBE FAIL: -1 / omitted peering bit is constrained")
		quit(1)
