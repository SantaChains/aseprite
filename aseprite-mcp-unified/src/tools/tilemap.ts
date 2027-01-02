import { z } from "zod";
import { luaColor, luaEscape } from "../core/security.js";
import { bodyResult, type ToolDef } from "./registry.js";
import { luaOpen, spritePath } from "./common.js";

const fileArg = z.string().describe("Sprite .aseprite file path");
const layerArg = z.string().describe("Tilemap layer name");

// Guard: the resolved layer must be a tilemap layer.
const TILEMAP_GUARD = `
if not target.isTilemap then error("Layer is not a tilemap layer") end
local ts = target.tileset
if not ts then error("Layer has no tileset") end`;

export const tilemapTools: ToolDef[] = [
  {
    name: "create_tilemap_layer",
    description:
      "Create a tilemap layer with its own tileset. Sets the sprite grid to the tile size. Tile 0 is the reserved " +
      "empty tile; add real tiles with draw_on_tile (index = tile count appends a new one).",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: { file: fileArg, layer: layerArg, tile_width: z.number().int().min(1).describe("Tileset tile width in pixels (>=1); also sets sprite grid width to tile_width"), tile_height: z.number().int().min(1).describe("Tileset tile height in pixels (>=1); also sets sprite grid height to tile_height") },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
if find_layer(spr, "${luaEscape(args.layer)}") then error("Layer with that name already exists") end
app.activeSprite = spr
app.transaction(function()
  spr.gridBounds = Rectangle(0, 0, ${args.tile_width}, ${args.tile_height})
  app.command.NewLayer { tilemap = true }
  app.activeLayer.name = "${luaEscape(args.layer)}"
end)
save(spr)
ok_result({ layer = "${luaEscape(args.layer)}", tile_width = ${args.tile_width}, tile_height = ${args.tile_height} })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "draw_on_tile",
    description:
      "Draw pixels onto a tile in a tilemap layer's tileset (tile-local coordinates). " +
      "tile_index = tile count appends a new tile automatically; tile 0 (empty) cannot be drawn on. Off-tile pixels are skipped and counted in out_of_bounds.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg, layer: layerArg,
      tile_index: z.number().int().min(1).describe("1-based tile index in the tileset to draw on (use current tile count + 1 to append a new tile; index 0 is reserved for empty tile)"),
      pixels: z.array(z.object({ x: z.number().int(), y: z.number().int(), color: z.string() })).min(1).describe("List of {x, y, color} pixels in tile-local coordinates (0..tile_width-1, 0..tile_height-1) with hex color strings"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const pixels = args.pixels as { x: number; y: number; color: string }[];
      const puts = pixels.map((p) => `put(img, ${p.x}, ${p.y}, ${luaColor(p.color)})`).join("\n  ");
      const body = `
${luaOpen(file)}
local target = find_layer(spr, "${luaEscape(args.layer)}")
if not target then error("Layer not found: ${luaEscape(args.layer)}") end
${TILEMAP_GUARD}
local idx = ${args.tile_index}
if idx > #ts then error("tile_index out of range (tileset has " .. (#ts - 1) .. " real tiles; pass " .. #ts .. " to append)") end
local __drawn, __oob = 0, 0
local __cache = {}
app.transaction(function()
  if idx == #ts then spr:newTile(ts) end
  local tile = ts:tile(idx)
  local img = tile.image:clone()
  local function put(im, x, y, color)
    if x >= 0 and y >= 0 and x < im.width and y < im.height then
      -- INDEXED/GRAY tile images: map the color through the sprite's own palette.
      local v = color
      if im.colorMode ~= ColorMode.RGB then v = pixel_value(spr, color, __cache) end
      im:putPixel(x, y, v)
      __drawn = __drawn + 1
    else
      __oob = __oob + 1
    end
  end
  ${puts}
  tile.image = img
end)
save(spr)
local out = { drawn = __drawn, tile_index = idx }
if __oob > 0 then out.out_of_bounds = __oob end
ok_result(out)
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "set_tiles",
    description:
      "Place tiles on a tilemap layer by grid position. tile_index 0 clears the cell. " +
      "flip_x/flip_y mirror the tile when placed.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg, layer: layerArg,
      frame: z.number().int().min(1).optional().describe("1-based frame index of the tilemap layer to place tiles on (each frame of a tilemap layer is a separate map)"),
      tiles: z.array(z.object({
        col: z.number().int().min(0),
        row: z.number().int().min(0),
        tile_index: z.number().int().min(0),
        flip_x: z.boolean().optional(),
        flip_y: z.boolean().optional(),
      })).min(1).describe("List of {col, row, tile_index, flip_x?, flip_y?} entries: 0-based grid col/row, tile_index 0 clears cell, optional flip_x/flip_y booleans"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const tiles = args.tiles as { col: number; row: number; tile_index: number; flip_x?: boolean; flip_y?: boolean }[];
      // doc/tile.h: tile_t = index | xflip<<31 | yflip<<30 | dflip<<29
      const tilesLua = "{" + tiles.map((t) =>
        `{${t.col},${t.row},${t.tile_index},${t.flip_x ? 0x80000000 : 0},${t.flip_y ? 0x40000000 : 0}}`,
      ).join(",") + "}";
      const frame = args.frame ?? 1;
      const body = `
${luaOpen(file)}
local target = find_layer(spr, "${luaEscape(args.layer)}")
if not target then error("Layer not found: ${luaEscape(args.layer)}") end
${TILEMAP_GUARD}
local frame = spr.frames[${frame}]
if not frame then error("Frame out of range") end
local grid = spr.gridBounds
local tw, th = grid.width, grid.height
local cols, rows = math.ceil(spr.width / tw), math.ceil(spr.height / th)
local tiles = ${tilesLua}
for _, t in ipairs(tiles) do
  if t[1] >= cols or t[2] >= rows then error("Tile position (" .. t[1] .. "," .. t[2] .. ") outside the " .. cols .. "x" .. rows .. " map") end
  if t[3] >= #ts then error("tile_index " .. t[3] .. " out of range (tileset has " .. (#ts - 1) .. " real tiles)") end
end
app.transaction(function()
  local cel = target:cel(frame)
  local img
  if cel and cel.image.width == cols and cel.image.height == rows
     and cel.position.x == 0 and cel.position.y == 0 then
    -- Copy-modify-writeback: in-place putPixel on a cel image produces no undo
    -- record; draw on a clone and commit with the cel.image setter.
    img = Image(cel.image)
  else
    img = Image(cols, rows, ColorMode.TILEMAP)
    if cel then
      local old = cel.image
      local ox, oy = cel.position.x // tw, cel.position.y // th
      for y = 0, old.height - 1 do
        for x = 0, old.width - 1 do
          local nx, ny = x + ox, y + oy
          if nx >= 0 and ny >= 0 and nx < cols and ny < rows then img:putPixel(nx, ny, old:getPixel(x, y)) end
        end
      end
    end
    cel = spr:newCel(target, frame, img, Point(0, 0))
  end
  for _, t in ipairs(tiles) do img:putPixel(t[1], t[2], t[3] | t[4] | t[5]) end
  if cel.image ~= img then cel.image = img end
end)
save(spr)
ok_result({ placed = ${tiles.length} })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "get_tile_at",
    description: "Read which tile is placed at a grid position (0 = empty).",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: { file: fileArg, layer: layerArg, frame: z.number().int().min(1).optional().describe("1-based frame index of the tilemap layer to read"), col: z.number().int().min(0).describe("0-based grid column index to query"), row: z.number().int().min(0).describe("0-based grid row index to query") },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const frame = args.frame ?? 1;
      const body = `
${luaOpen(file)}
local target = find_layer(spr, "${luaEscape(args.layer)}")
if not target then error("Layer not found: ${luaEscape(args.layer)}") end
${TILEMAP_GUARD}
local grid = spr.gridBounds
local mcols, mrows = math.ceil(spr.width / grid.width), math.ceil(spr.height / grid.height)
if ${args.col} >= mcols or ${args.row} >= mrows then
  ok_result({ col = ${args.col}, row = ${args.row}, tile_index = 0, outOfBounds = true })
  return
end
local cel = target:cel(spr.frames[${frame}])
local tile = 0
if cel then
  local cx, cy = ${args.col} - cel.position.x // grid.width, ${args.row} - cel.position.y // grid.height
  if cx >= 0 and cy >= 0 and cx < cel.image.width and cy < cel.image.height then
    tile = app.pixelColor.tileI(cel.image:getPixel(cx, cy))
  end
end
ok_result({ col = ${args.col}, row = ${args.row}, tile_index = tile })
`;
      return bodyResult(ctx, body);
    },
  },
  {
    name: "get_tilemap_info",
    description: "Tilemap layer info: tile size, real tile count, and map grid dimensions.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: { file: fileArg, layer: layerArg },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
local target = find_layer(spr, "${luaEscape(args.layer)}")
if not target then error("Layer not found: ${luaEscape(args.layer)}") end
${TILEMAP_GUARD}
local grid = spr.gridBounds
ok_result({
  tile_width = grid.width, tile_height = grid.height,
  tile_count = #ts - 1,
  map_cols = math.ceil(spr.width / grid.width),
  map_rows = math.ceil(spr.height / grid.height),
})
`;
      return bodyResult(ctx, body);
    },
  },
];
