import { z } from "zod";
import { bodyResult, type ToolDef } from "./registry.js";
import { spritePath } from "./common.js";
import { luaEscape, luaPath } from "../core/security.js";

export const sceneTools: ToolDef[] = [
  {
    name: "copy_layers_between_sprites",
    description:
      "Copy layers by name from a source sprite file into a target sprite file. Extends the target's frame count " +
      "when needed, creates missing target layers, and optionally replaces existing cels.",
    schema: {
      source: z.string().describe("Source .aseprite file path"),
      target: z.string().describe("Target .aseprite file path"),
      layer_names: z.array(z.string()).min(1),
      replace: z.boolean().default(true),
      create_missing_frames: z.boolean().default(true),
    },
    handler: async (args, ctx) => {
      const src = spritePath(args.source as string);
      const dst = spritePath(args.target as string);
      const replace = args.replace ?? true;
      const createFrames = args.create_missing_frames ?? true;
      const layerNames = args.layer_names as string[];
      const layersLua = "{" + layerNames.map((n) => `"${luaEscape(n)}"`).join(",") + "}";
      const body = `
local spr_src = assert(app.open("${luaPath(src)}"), "Cannot open source sprite file")
local spr_dst = assert(app.open("${luaPath(dst)}"), "Cannot open target sprite file")
local names = ${layersLua}
local missing, valid = {}, {}
for _, name in ipairs(names) do
  if find_layer(spr_src, name) then valid[#valid + 1] = name
  else missing[#missing + 1] = name end
end
if #valid == 0 then error("None of the requested layers exist in the source: " .. table.concat(missing, ", ")) end
app.transaction(function()
  ${createFrames ? `while #spr_dst.frames < #spr_src.frames do spr_dst:newFrame() end` : ""}
  for _, name in ipairs(valid) do
    local src_layer = find_layer(spr_src, name)
    local dst_layer = find_layer(spr_dst, name)
    if not dst_layer then
      dst_layer = spr_dst:newLayer()
      dst_layer.name = name
    end
    ${replace ? `for i = 1, #spr_dst.frames do
      local cel = dst_layer:cel(spr_dst.frames[i])
      if cel then spr_dst:deleteCel(cel) end
    end` : ""}
    for i = 1, #spr_src.frames do
      if i <= #spr_dst.frames then
        local src_cel = src_layer:cel(spr_src.frames[i])
        if src_cel then
          local dst_cel = dst_layer:cel(spr_dst.frames[i])
          if dst_cel and ${replace ? "true" : "false"} then
            spr_dst:deleteCel(dst_cel)
            dst_cel = nil
          end
          if not dst_cel then
            spr_dst:newCel(dst_layer, spr_dst.frames[i], src_cel.image:clone(), src_cel.position)
          end
        end
      end
    end
  end
end)
-- save() not saveAs: on the live backend saving would clear the editor undo
-- history (SAVE_FILE=false keeps it); batch saves normally either way.
save(spr_dst)
ok_result({ copied = valid, missing = missing, target_frames = #spr_dst.frames })
`;
      const r = await bodyResult(ctx, body, { mutating: true });
      return r;
    },
  },
];
