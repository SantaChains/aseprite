import { z } from "zod";
import { bodyResult, fail, type ToolDef } from "./registry.js";
import { spritePath } from "./common.js";
import { luaEscape, luaPath } from "../core/security.js";

export const sceneTools: ToolDef[] = [
  {
    name: "copy_layers_between_sprites",
    description:
      "Copy layers by name from a source sprite file into a target sprite file. Extends the target's frame count " +
      "when needed, creates missing target layers (flat at root), and optionally replaces existing cels (replace=false skips occupied target cels). " +
      "Restores the artist's previously active sprite tab afterwards.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    schema: {
      source: z.string().describe("Source .aseprite file path"),
      target: z.string().describe("Target .aseprite file path"),
      layer_names: z.array(z.string()).min(1).describe("Array of layer names (root or group/child paths) in the source sprite to copy into the target sprite"),
      replace: z.boolean().default(true).describe("true overwrites target layers that already share the name, false skips conflicting copies and leaves the target cel untouched (default true)"),
      create_missing_frames: z.boolean().default(true).describe("true extends the target sprite's frame count when source layers need more frames than the target has (default true)"),
    },
    handler: async (args, ctx) => {
      const src = spritePath(args.source as string);
      const dst = spritePath(args.target as string);
      const replace = args.replace ?? true;
      const createFrames = args.create_missing_frames ?? true;
      const layerNames = args.layer_names as string[];
      const layersLua = "{" + layerNames.map((n) => `"${luaEscape(n)}"`).join(",") + "}";
      if (src === dst) return fail("source and target must be different sprite files");
      const body = `
local prevActive = app.activeSprite
-- Reuse already-open sprites by normalized filename (app.open returns the
-- already-loaded doc anyway, but matching explicitly avoids needless reloads
-- and keeps tab order clean).
local spr_src, spr_dst = nil, nil
for _, s in ipairs(app.sprites) do
  local fn = (s.filename or ""):gsub("\\\\", "/")
  if ${process.platform === "win32" ? `(fn:lower() == "${luaPath(src).toLowerCase()}")` : `(fn == "${luaPath(src)}")`} then spr_src = s end
  if ${process.platform === "win32" ? `(fn:lower() == "${luaPath(dst).toLowerCase()}")` : `(fn == "${luaPath(dst)}")`} then spr_dst = s end
end
if not spr_src then spr_src = assert(app.open("${luaPath(src)}"), "Cannot open source sprite file") end
if not spr_dst then spr_dst = assert(app.open("${luaPath(dst)}"), "Cannot open target sprite file") end
local names = ${layersLua}
local missing, valid = {}, {}
for _, name in ipairs(names) do
  if find_layer(spr_src, name) then valid[#valid + 1] = name
  else missing[#missing + 1] = name end
end
if #valid == 0 then error("None of the requested layers exist in the source: " .. table.concat(missing, ", ")) end
-- ContextWriter (used by app.transaction) locks the ACTIVE document only, so
-- spr_dst must be active before entering the transaction.
app.activeSprite = spr_dst
local skipped_cels, dropped_frames = 0, 0
local okTx, errTx = pcall(function()
  app.transaction(function()
    ${createFrames ? `while #spr_dst.frames < #spr_src.frames do spr_dst:newEmptyFrame() end` : ""}
    for _, name in ipairs(valid) do
      local src_layer = find_layer(spr_src, name)
      local dst_layer = find_layer(spr_dst, name)
      if not dst_layer then
        dst_layer = spr_dst:newLayer()
        dst_layer.name = name
      end
      for i = 1, #spr_src.frames do
        local src_cel = src_layer:cel(spr_src.frames[i])
        if src_cel then
          if i > #spr_dst.frames then
            -- create_missing_frames=false: the target has fewer frames than the source.
            dropped_frames = dropped_frames + 1
          else
            local dst_cel = dst_layer:cel(spr_dst.frames[i])
            if dst_cel and ${replace ? "true" : "false"} then
              spr_dst:deleteCel(dst_cel)
              dst_cel = nil
            end
            if dst_cel then
              skipped_cels = skipped_cels + 1
            else
              spr_dst:newCel(dst_layer, spr_dst.frames[i], src_cel.image:clone(), src_cel.position)
            end
          end
        end
      end
    end
  end)
  -- save() not saveAs: on live SAVE_FILE=false keeps undo history; batch saves normally.
  save(spr_dst)
end)
if prevActive then
  local alive = false
  for _, s in ipairs(app.sprites) do if s == prevActive then alive = true break end end
  if alive and app.activeSprite ~= prevActive then pcall(function() app.activeSprite = prevActive end) end
end
if not okTx then error(errTx, 0) end
ok_result({ copied = valid, missing = missing, skipped = skipped_cels, dropped_frames = dropped_frames, target_frames = #spr_dst.frames })
`;
      const r = await bodyResult(ctx, body, { mutating: true, preserveActive: false });
      return r;
    },
  },
];
