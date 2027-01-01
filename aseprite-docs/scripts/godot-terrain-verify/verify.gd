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
	if rc == 0:
		rc = _run_extras()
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

# 2027-01-01: physics collision polygon / custom data layers (tiles_physics.tres)
# and SpriteFrames .tres produced by fxd.godot_sprites (sprites.tres).
func _run_extras() -> int:
	var ts: TileSet = load("res://art/tiles_physics.tres")
	if ts == null:
		print("VERIFY FAIL: tiles_physics.tres load returned null")
		return 1
	check(ts.get_physics_layers_count() == 1, "physics layers == 1")
	check(ts.get_physics_layer_collision_layer(0) == 2, "physics collision_layer == 2")
	check(ts.get_physics_layer_collision_mask(0) == 4, "physics collision_mask == 4")
	check(ts.get_custom_data_layers_count() == 2, "custom data layers == 2")
	check(ts.get_custom_data_layer_name(0) == "terrain", "custom layer 0 name")
	check(ts.get_custom_data_layer_type(0) == TYPE_INT, "custom layer 0 type int")
	check(ts.get_custom_data_layer_name(1) == "label", "custom layer 1 name")
	check(ts.get_custom_data_layer_type(1) == TYPE_STRING, "custom layer 1 type string")

	var src := ts.get_source(0) as TileSetAtlasSource
	if src == null:
		print("VERIFY FAIL: tiles_physics source 0 not atlas")
		return 1
	var td: TileData = src.get_tile_data(Vector2i(0, 0), 0)
	check(td.get_collision_polygons_count(0) == 1, "tile 0:0 collision polygon count == 1")
	var pts: PackedVector2Array = td.get_collision_polygon_points(0, 0)
	check(pts.size() == 4, "tile 0:0 polygon has 4 points")
	if pts.size() == 4:
		check(pts[0] == Vector2(0, 0) and pts[1] == Vector2(16, 0)
			and pts[2] == Vector2(16, 16) and pts[3] == Vector2(0, 16),
			"tile 0:0 polygon covers the full 16x16 tile")
	check(td.is_collision_polygon_one_way(0, 0), "tile 0:0 polygon one_way")
	check(is_equal_approx(td.get_collision_polygon_one_way_margin(0, 0), 0.5), "one_way_margin == 0.5")
	check(td.get_custom_data("terrain") == 0, "tile 0:0 custom terrain == 0")
	check(td.get_custom_data("label") == "grass", "tile 0:0 custom label == grass")
	var td3: TileData = src.get_tile_data(Vector2i(3, 0), 0)
	check(td3.get_collision_polygons_count(0) == 1, "tile 3:0 also has collision")
	check(td3.get_custom_data("terrain") == 1, "tile 3:0 custom terrain == 1")
	check(td3.get_custom_data("label") == "dirt", "tile 3:0 custom label == dirt")

	var sf: SpriteFrames = load("res://art/sprites.tres")
	if sf == null:
		print("VERIFY FAIL: sprites.tres load returned null")
		return 1
	check(sf.get_animation_names().size() == 2, "SpriteFrames: 2 animations")
	check(sf.has_animation("walk") and sf.has_animation("idle"), "SpriteFrames: walk & idle exist")
	check(is_equal_approx(sf.get_animation_speed("walk"), 10.0), "walk speed == 10 fps")
	check(is_equal_approx(sf.get_animation_speed("idle"), 5.0), "idle speed == 5 fps")
	check(sf.get_animation_loop("walk") == true, "walk loops")
	check(sf.get_animation_loop("idle") == false, "idle does not loop")
	check(sf.get_frame_count("walk") == 2, "walk frame count == 2")
	check(sf.get_frame_count("idle") == 1, "idle frame count == 1")
	check(is_equal_approx(sf.get_frame_duration("walk", 0), 1.0), "walk frame0 duration 1.0")
	check(is_equal_approx(sf.get_frame_duration("walk", 1), 2.5), "walk frame1 duration 2.5")
	check(is_equal_approx(sf.get_frame_duration("idle", 0), 1.0), "idle frame0 duration 1.0")
	var tex0 = sf.get_frame_texture("walk", 0)
	var tex1 = sf.get_frame_texture("walk", 1)
	check(tex0 is AtlasTexture and tex1 is AtlasTexture, "frames are AtlasTextures")
	if tex0 is AtlasTexture:
		check(tex0.region == Rect2(0, 0, 16, 16), "walk frame0 region (rect 0)")
		check(tex0.atlas != null and tex0.atlas.resource_path == "res://art/tiles.png", "atlas is art/tiles.png")
	if tex1 is AtlasTexture:
		check(tex1.region == Rect2(16, 0, 16, 16), "walk frame1 region (rect 1)")
	var texIdle = sf.get_frame_texture("idle", 0)
	if texIdle is AtlasTexture:
		check(texIdle.region == Rect2(0, 0, 16, 16), "idle frame0 shares rect 0")
	return 0
