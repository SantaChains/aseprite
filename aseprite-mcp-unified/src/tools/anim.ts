import { z } from "zod";
import { luaEscape } from "../core/security.js";
import { bodyResult, fail, type ToolDef } from "./registry.js";
import { luaOpen, spritePath } from "./common.js";

const fileArg = z.string().describe("Sprite .aseprite file path");
const easingArg = z.enum(["linear", "ease_in", "ease_out", "ease_in_out", "smoothstep"]).default("smoothstep");

// Shared prologue for cel-loop tools: layer resolution, frame range validation
// and source frame normalization.
function celRangeLua(args: { layer: string; start_frame: number; end_frame: number; sourceFrame?: number }): string {
  const source = args.sourceFrame ?? "nil";
  return `
local layer = find_layer(spr, "${luaEscape(args.layer)}")
if not layer then error("Layer not found: ${luaEscape(args.layer)}") end
local start_idx, end_idx = ${args.start_frame}, ${args.end_frame}
if start_idx < 1 or end_idx > #spr.frames or start_idx > end_idx then error("Frame range out of bounds") end
local source_idx = ${source}
if source_idx == nil then source_idx = start_idx end
`;
}

// Lua block shared by the tween/oscillate tools: resolve the layer, pick or
// create the per-frame cel (cloning the source frame's cel image when creating),
// then apply the caller's per-frame callback. requireCel surfaces missing cels
// as errors instead of a silently skipped frame that still reports success.
function celLoopLua(args: {
  layer: string; start_frame: number; end_frame: number;
  createMissing?: boolean; sourceFrame?: number; requireCel?: boolean;
}, cb: string): string {
  const create = args.createMissing ? "true" : "false";
  const requireCel = args.requireCel ? "true" : "false";
  return `
${celRangeLua(args)}
if source_idx < 1 or source_idx > #spr.frames then error("Source frame out of range") end
local __written, __skipped = 0, 0
app.transaction(function()
  for fi = start_idx, end_idx do
    local frame = spr.frames[fi]
    local cel = layer:cel(frame)
    if not cel then
      if ${create} then
        local src = layer:cel(spr.frames[source_idx])
        if src then
          cel = spr:newCel(layer, frame, src.image:clone(), src.position)
        else
          cel = spr:newCel(layer, frame, Image(spr.width, spr.height, spr.colorMode), Point(0, 0))
        end
      elseif ${requireCel} then
        error("No cel at frame " .. fi .. "; pass create=true to make one")
      end
    end
    if cel then
      __written = __written + 1
      ${cb}
    else
      __skipped = __skipped + 1
    end
  end
end)
`;
}

export const animTools: ToolDef[] = [
  {
    name: "set_cel_position",
    domain: "anim_ext",
    description:
      "Set where a cel's visible content lands on a layer/frame (coordinates refer to the content's " +
      "shrink bounds, so canvas-anchored and trimmed cels behave identically). Optionally creates the cel " +
      "from another frame's cel.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg,
      layer: z.string().describe("Layer name"),
      frame: z.number().int().min(1).describe("1-based frame index containing the target cel"),
      x: z.number().int().describe("Target canvas X where the cel's visible content top-left (shrink bounds) should land"), y: z.number().int().describe("Target canvas Y where the cel's visible content top-left (shrink bounds) should land"),
      create: z.boolean().optional().describe("Create the cel from source_frame's cel if missing"),
      source_frame: z.number().int().min(1).optional().describe("Optional 1-based source frame to copy the cel from when creating a missing cel (used with create=true)"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const cb = `
      local sb = cel.image:shrinkBounds()
      local ox, oy = 0, 0
      if not sb.isEmpty then ox, oy = sb.x, sb.y end
      cel.position = Point(${args.x} - ox, ${args.y} - oy)`;
      const body = `
${luaOpen(file)}
if ${args.frame} < 1 or ${args.frame} > #spr.frames then error("Frame out of range") end
${celLoopLua({ ...args, start_frame: args.frame, end_frame: args.frame, createMissing: args.create, sourceFrame: args.source_frame ?? args.frame, requireCel: !args.create } as any, cb)}
save(spr)
ok_result({ layer = "${luaEscape(args.layer)}", frame = ${args.frame}, x = ${args.x}, y = ${args.y}, written = __written })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "tween_cel_position",
    domain: "anim_ext",
    description:
      "Tween a cel's visible content across a frame range with easing (smoothstep default): start_x/y is " +
      "where the content is at start_frame, end_x/y where it lands at end_frame. Coordinates refer to the " +
      "content's shrink bounds, so canvas-anchored and trimmed cels behave identically. Missing cels are " +
      "cloned from the source frame's cel.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: {
      file: fileArg,
      layer: z.string().describe("Layer name"),
      start_frame: z.number().int().min(1).describe("1-based first frame of the position tween range (inclusive)"), end_frame: z.number().int().min(1).describe("1-based last frame of the position tween range (inclusive, >= start_frame)"),
      start_x: z.number().int().describe("Cel visible content top-left X at start_frame"), start_y: z.number().int().describe("Cel visible content top-left Y at start_frame"),
      end_x: z.number().int().describe("Cel visible content top-left X at end_frame"), end_y: z.number().int().describe("Cel visible content top-left Y at end_frame"),
      easing: easingArg.describe("Interpolation curve applied across frames (default 'smoothstep')"),
      create: z.boolean().default(true).describe("true creates cels on intermediate frames (copied from source_frame or existing cel), false skips missing cels (default true)"),
      source_frame: z.number().int().min(1).optional().describe("Optional 1-based frame to copy cel image from when creating missing cels (defaults to start_frame's cel)"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const easing = args.easing ?? "smoothstep";
      const cb = `
      local t = end_idx > start_idx and (fi - start_idx) / (end_idx - start_idx) or 0
      local e = ease(t, "${easing}")
      local x = math.floor(${args.start_x} + (${args.end_x} - ${args.start_x}) * e + 0.5)
      local y = math.floor(${args.start_y} + (${args.end_y} - ${args.start_y}) * e + 0.5)
      local sb = cel.image:shrinkBounds()
      local ox, oy = 0, 0
      if not sb.isEmpty then ox, oy = sb.x, sb.y end
      cel.position = Point(x - ox, y - oy)`;
      const body = `
${luaOpen(file)}
${celLoopLua({ ...args, createMissing: args.create !== false } as any, cb)}
save(spr)
ok_result({ layer = "${luaEscape(args.layer)}", frames = ${args.end_frame} - ${args.start_frame} + 1, written = __written, skipped = __skipped, easing = "${easing}" })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "tween_cel_opacity",
    domain: "anim_ext",
    description: "Tween a cel's opacity (0-255) across a frame range with easing.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg,
      layer: z.string().describe("Layer name"),
      start_frame: z.number().int().min(1).describe("1-based first frame of the opacity tween range (inclusive)"), end_frame: z.number().int().min(1).describe("1-based last frame of the opacity tween range (inclusive, >= start_frame)"),
      start_opacity: z.number().int().min(0).max(255).describe("Cel opacity (0-255) at start_frame"), end_opacity: z.number().int().min(0).max(255).describe("Cel opacity (0-255) at end_frame"),
      easing: easingArg.describe("Interpolation curve applied across frames (default 'smoothstep')"),
      create: z.boolean().default(true).describe("true creates missing cels on tween frames by copying an existing/source cel (default true)"),
      source_frame: z.number().int().min(1).optional().describe("Optional 1-based frame to copy cel image from when creating missing cels"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const easing = args.easing ?? "smoothstep";
      const cb = `
      local t = end_idx > start_idx and (fi - start_idx) / (end_idx - start_idx) or 0
      local e = ease(t, "${easing}")
      cel.opacity = math.floor(${args.start_opacity} + (${args.end_opacity} - ${args.start_opacity}) * e + 0.5)`;
      const body = `
${luaOpen(file)}
${celLoopLua({ ...args, createMissing: args.create !== false } as any, cb)}
save(spr)
ok_result({ layer = "${luaEscape(args.layer)}", frames = ${args.end_frame} - ${args.start_frame} + 1, written = __written, skipped = __skipped, easing = "${easing}" })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "tween_cel_scale",
    domain: "anim_ext",
    description:
      "Tween a cel's scale across a frame range with easing: the cel's visible content is cropped, resized " +
      "per frame and re-anchored. Anchor 'center' keeps the content center fixed ('topleft' keeps its top-left).",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: {
      file: fileArg,
      layer: z.string().describe("Layer name"),
      start_frame: z.number().int().min(1).describe("1-based first frame of the scale tween range (inclusive)"), end_frame: z.number().int().min(1).describe("1-based last frame of the scale tween range (inclusive, >= start_frame)"),
      start_scale: z.number().gt(0).describe("Scale factor for the cel's cropped visible content at start_frame (e.g. 0.5 or 1.0; >0)"), end_scale: z.number().gt(0).describe("Scale factor for the cel's cropped visible content at end_frame (e.g. 2.0; >0)"),
      easing: easingArg.describe("Interpolation curve applied across frames (default 'smoothstep')"),
      anchor: z.enum(["center", "topleft"]).default("center").describe("Fixed point around which scaled content is anchored: 'center' (default) or 'topleft'"),
      replace: z.boolean().default(true).describe("Replace existing target cels; false skips frames that already have a cel (counted in skipped)"),
      source_frame: z.number().int().min(1).optional().describe("Optional 1-based frame to copy the source cel from when creating missing cels"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const easing = args.easing ?? "smoothstep";
      const anchor = args.anchor ?? "center";
      const body = `
${luaOpen(file)}
${celRangeLua({ ...args, sourceFrame: args.source_frame } as never)}
local src = layer:cel(spr.frames[source_idx])
if not src then error("Source cel not found") end
-- Crop the cel to its visible content so scaling matches content-anchored
-- expectations on both trimmed and canvas-anchored cels.
local sb = src.image:shrinkBounds()
local cw, ch = sb.width, sb.height
if sb.isEmpty then error("Source cel is empty") end
local base_img = Image(cw, ch, src.image.colorMode)
base_img:drawImage(src.image, Point(-sb.x, -sb.y))
local cx, cy = src.position.x + sb.x + cw / 2, src.position.y + sb.y + ch / 2
local tlx, tly = src.position.x + sb.x, src.position.y + sb.y
local written, skipped = 0, 0
app.transaction(function()
  for fi = start_idx, end_idx do
    local t = end_idx > start_idx and (fi - start_idx) / (end_idx - start_idx) or 0
    local e = ease(t, "${easing}")
    local s = ${args.start_scale} + (${args.end_scale} - ${args.start_scale}) * e
    local w = math.max(1, math.floor(cw * s + 0.5))
    local h = math.max(1, math.floor(ch * s + 0.5))
    local dst = layer:cel(spr.frames[fi])
    if dst and ${args.replace === false ? "false" : "true"} then
      spr:deleteCel(dst); dst = nil
    end
    if not dst then
      local img = base_img:clone()
      img:resize(w, h)
      local px, py = tlx, tly
      if "${anchor}" == "center" then
        px = math.floor(cx - w / 2 + 0.5)
        py = math.floor(cy - h / 2 + 0.5)
      end
      spr:newCel(layer, spr.frames[fi], img, Point(px, py))
      written = written + 1
    else
      skipped = skipped + 1
    end
  end
end)
save(spr)
ok_result({ layer = "${luaEscape(args.layer)}", frames = end_idx - start_idx + 1, written = written, skipped = skipped, easing = "${easing}", anchor = "${anchor}" })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "oscillate_cel_position",
    domain: "anim_ext",
    description:
      "Offset cel positions along a sine wave across a frame range (e.g. bobbing, breathing). " +
      "Both X and Y use sin(angle) (phase_deg shifts the phase; same phase gives diagonal sway, set phase_deg=90 for circular orbit). " +
      "Applied as a delta on top of each cel's current position.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: {
      file: fileArg,
      layer: z.string().describe("Layer name"),
      start_frame: z.number().int().min(1).describe("1-based first frame of the oscillation range (inclusive)"), end_frame: z.number().int().min(1).describe("1-based last frame of the oscillation range (inclusive, >= start_frame)"),
      amplitude_x: z.number().int().default(0).describe("Peak X pixel displacement from the base position (can be negative; default 0)"), amplitude_y: z.number().int().default(0).describe("Peak Y pixel displacement from the base position (can be negative; default 0)"),
      cycles: z.number().default(1).describe("Number of full sine oscillations across the frame range (default 1; use integer for seamless loop)"),
      phase_deg: z.number().default(0).describe("Initial sine wave phase offset in degrees (0-360, default 0)"),
      create: z.boolean().default(true).describe("true creates cels on frames missing a cel so the oscillation stays visible (default true)"),
      source_frame: z.number().int().min(1).optional().describe("Optional 1-based frame to copy cel image from when creating missing cels"),
    },
    handler: async (args, ctx) => {
      if (!args.amplitude_x && !args.amplitude_y) {
        return fail("At least one of amplitude_x / amplitude_y must be non-zero");
      }
      const file = spritePath(args.file);
      const cb = `
      local t = end_idx > start_idx and (fi - start_idx) / (end_idx - start_idx) or 0
      local angle = 2 * math.pi * ${args.cycles ?? 1} * t + (${args.phase_deg ?? 0}) * math.pi / 180
      local dx = math.floor(${args.amplitude_x ?? 0} * math.sin(angle) + 0.5)
      local dy = math.floor(${args.amplitude_y ?? 0} * math.sin(angle) + 0.5)
      cel.position = Point(cel.position.x + dx, cel.position.y + dy)`;
      const body = `
${luaOpen(file)}
${celLoopLua({ ...args, createMissing: args.create !== false } as any, cb)}
save(spr)
ok_result({ layer = "${luaEscape(args.layer)}", frames = ${args.end_frame} - ${args.start_frame} + 1, written = __written, skipped = __skipped, cycles = ${args.cycles ?? 1} })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "set_tag",
    description: "Create or update an animation tag. Direction: forward | reverse | pingpong | pingpong_reverse (default forward for new tags; omitted on an existing tag keeps its current direction).",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg,
      name: z.string().min(1).describe("Unique animation tag name (creating an existing name updates its frame range/direction)"),
      from_frame: z.number().int().min(1).describe("1-based first frame of the tag (inclusive)"), to_frame: z.number().int().min(1).describe("1-based last frame of the tag (inclusive, >= from_frame and <= sprite frame count)"),
      direction: z.enum(["forward", "reverse", "pingpong", "pingpong_reverse"]).optional().describe("Playback direction of the tag: forward, reverse, pingpong, or pingpong_reverse (new tag default 'forward'; omitted on update = keep existing)"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const aniDirMap: Record<string, string> = { forward: "AniDir.FORWARD", reverse: "AniDir.REVERSE", pingpong: "AniDir.PING_PONG", pingpong_reverse: "AniDir.PING_PONG_REVERSE" };
      const aniDir = args.direction ? aniDirMap[args.direction] : "nil";
      const body = `
${luaOpen(file)}
local from, to = ${args.from_frame}, ${args.to_frame}
if from < 1 or to > #spr.frames or from > to then error("Frame range out of bounds") end
local tag = nil
for _, t in ipairs(spr.tags) do
  if t.name == "${luaEscape(args.name)}" then tag = t break end
end
if not tag then
  tag = spr:newTag(from, to)
  tag.aniDir = ${aniDir} or AniDir.FORWARD
else
  tag.fromFrame = spr.frames[from]
  tag.toFrame = spr.frames[to]
  if ${aniDir} then tag.aniDir = ${aniDir} end
end
tag.name = "${luaEscape(args.name)}"
save(spr)
ok_result({ name = "${luaEscape(args.name)}", from = from, to = to, direction = ani_dir_name(tag.aniDir) })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "delete_tag",
    description: "Delete an animation tag by name.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    schema: { file: fileArg, name: z.string().min(1).describe("Exact name of the animation tag to delete (frames and cels are kept)") },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
local target = nil
for _, t in ipairs(spr.tags) do
  if t.name == "${luaEscape(args.name)}" then target = t break end
end
if not target then error("Tag not found: ${luaEscape(args.name)}") end
spr:deleteTag(target)
save(spr)
ok_result({ deleted = "${luaEscape(args.name)}" })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "copy_frame",
    description: "Copy all cels from a source frame to a target frame (or append a new frame when target is omitted). With overwrite=false, existing target cels are kept and reported in skipped.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: {
      file: fileArg,
      source_frame: z.number().int().min(1).describe("1-based source frame whose non-group layer cels are cloned"),
      target_frame: z.number().int().min(1).optional().describe("Omit to append a new frame"),
      overwrite: z.boolean().default(true).describe("true replaces existing target cels, false keeps existing target cels and lists them in skipped (default true; omit target_frame to append a new frame)"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const hasTarget = args.target_frame != null;
      const body = `
${luaOpen(file)}
local src_idx = ${args.source_frame}
if src_idx < 1 or src_idx > #spr.frames then error("Source frame out of range") end
${hasTarget ? `if ${args.target_frame} < 1 or ${args.target_frame} > #spr.frames then error("Target frame out of range") end` : ""}
-- Snapshot source cels BEFORE deleting/replacing anything (and before newFrame):
-- self-copy (source == target) and shared source layers stay lossless.
local src_cels = {}
for _, layer in ipairs(spr.layers) do
  if not layer.isGroup then
    local c = layer:cel(spr.frames[src_idx])
    if c then src_cels[#src_cels + 1] = { layer = layer, img = c.image:clone(), pos = Point(c.position.x, c.position.y) } end
  end
end
local target_idx, copied, skipped = 0, 0, 0
app.transaction(function()
  local dst_frame
  if ${hasTarget ? "true" : "false"} then
    dst_frame = spr.frames[${args.target_frame ?? 1}]
    target_idx = dst_frame.frameNumber
    if ${args.overwrite !== false ? "true" : "false"} then
      for _, layer in ipairs(spr.layers) do
        if not layer.isGroup then
          local cel = layer:cel(dst_frame)
          if cel then spr:deleteCel(cel) end
        end
      end
    end
  else
    dst_frame = spr:newFrame()
    target_idx = dst_frame.frameNumber
  end
  for _, item in ipairs(src_cels) do
    local existing = item.layer:cel(dst_frame)
    if existing and ${args.overwrite === false ? "true" : "false"} then
      skipped = skipped + 1
    else
      if existing then spr:deleteCel(existing) end
      spr:newCel(item.layer, dst_frame, item.img:clone(), item.pos)
      copied = copied + 1
    end
  end
end)
save(spr)
ok_result({ source = src_idx, target = target_idx, copied = copied, skipped = skipped })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "interpolate_frames",
    domain: "anim_ext",
    description:
      "Create count in-between frames between frame_a and frame_b by per-pixel linear interpolation " +
      "in premultiplied alpha (so transparent->opaque edges keep their hue instead of darkening; for pixel art keep count low, 1-3). " +
      "New frames are inserted after frame_a. INDEXED sprites map interpolated colors to the nearest non-transparent palette entry.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: {
      file: fileArg,
      layer: z.string().optional().describe("Layer name (default: first layer); supports group/child paths"),
      frame_a: z.number().int().min(1).describe("1-based start frame of the interpolation pair"),
      frame_b: z.number().int().min(1).describe("1-based end frame of the interpolation pair (interpolated frames are inserted between frame_a and frame_b)"),
      count: z.number().int().min(1).max(16).default(1).describe("Number of in-between frames to generate between frame_a and frame_b (1-16, default 1)"),
    },
    handler: async (args, ctx) => {
      if (args.frame_a >= args.frame_b) {
        return fail("interpolate_frames: frame_b must be greater than frame_a (in-between frames are inserted after frame_a, up to frame_b).");
      }
      const file = spritePath(args.file);
      const layerRef = args.layer ? `find_layer(spr, "${luaEscape(args.layer)}")` : "resolve_layer(spr, nil)";
      const body = `
${luaOpen(file)}
local layer = ${layerRef}
if not layer or layer.isGroup then error("Target layer not found or is a group${args.layer ? ": " + luaEscape(args.layer) : ""}") end
if ${args.frame_a} > #spr.frames or ${args.frame_b} > #spr.frames then error("Frame out of range") end
local fa, fb = spr.frames[${args.frame_a}], spr.frames[${args.frame_b}]
local w, h, mode = spr.width, spr.height, spr.colorMode
local pal = nil
if mode == ColorMode.INDEXED then
  pal = get_palette(spr)
end
local created = {}
app.transaction(function()
  -- Normalize source cels INSIDE the transaction so a single undo reverts
  -- both the source normalization and the inserted frames together.
  normalize_cel(spr, layer, fa, true)
  normalize_cel(spr, layer, fb, true)
  local imgA = layer:cel(fa).image
  local imgB = layer:cel(fb).image
  for i = 1, ${args.count} do
    local f = spr:newEmptyFrame(${args.frame_a} + i)
    local t = i / (${args.count} + 1)
    local out = Image(w, h, mode)
    for py = 0, h - 1 do
      for px = 0, w - 1 do
        local a = imgA:getPixel(px, py)
        local b = imgB:getPixel(px, py)
        -- getPixel returns palette indices (INDEXED) or packed graya (GRAY),
        -- so decode per mode before interpolating; rgbaR/G/B/A only parse RGB.
        local ar, ag, ab, aa, br, bg, bb, ba
        if mode == ColorMode.INDEXED then
          aa, ba = 0, 0
          if a ~= spr.transparentColor and a >= 0 and a < #pal then
            local c = pal:getColor(a)
            if c.alpha > 0 then ar, ag, ab, aa = c.red, c.green, c.blue, c.alpha end
          end
          if b ~= spr.transparentColor and b >= 0 and b < #pal then
            local c = pal:getColor(b)
            if c.alpha > 0 then br, bg, bb, ba = c.red, c.green, c.blue, c.alpha end
          end
        elseif mode == ColorMode.GRAY then
          aa, ar = pc.grayaA(a), pc.grayaV(a)
          ba, br = pc.grayaA(b), pc.grayaV(b)
          ag, ab, bg, bb = ar, ar, br, br
          if aa == 0 then ar, ag, ab = 0, 0, 0 end
          if ba == 0 then br, bg, bb = 0, 0, 0 end
        else
          ar, ag, ab, aa = pc.rgbaR(a), pc.rgbaG(a), pc.rgbaB(a), pc.rgbaA(a)
          br, bg, bb, ba = pc.rgbaR(b), pc.rgbaG(b), pc.rgbaB(b), pc.rgbaA(b)
          if aa == 0 then ar, ag, ab = 0, 0, 0 end
          if ba == 0 then br, bg, bb = 0, 0, 0 end
        end
        -- Premultiplied alpha interpolation: straight-alpha blending mixes in
        -- transparent pixels' (0,0,0) and produces dark halos on moving edges.
        ar, ag, ab = ar or 0, ag or 0, ab or 0
        br, bg, bb = br or 0, bg or 0, bb or 0
        local alExact = aa + (ba - aa) * t
        local al = math.floor(alExact + 0.5)
        local r, g, bl = 0, 0, 0
        if alExact > 0 then
          local p_ar, p_ag, p_ab = ar * aa / 255, ag * aa / 255, ab * aa / 255
          local p_br, p_bg, p_bb = br * ba / 255, bg * ba / 255, bb * ba / 255
          r = math.min(255, math.max(0, math.floor((p_ar + (p_br - p_ar) * t) * 255 / alExact + 0.5)))
          g = math.min(255, math.max(0, math.floor((p_ag + (p_bg - p_ag) * t) * 255 / alExact + 0.5)))
          bl = math.min(255, math.max(0, math.floor((p_ab + (p_bb - p_ab) * t) * 255 / alExact + 0.5)))
        end
        if mode == ColorMode.INDEXED then
          if al < 128 then out:putPixel(px, py, spr.transparentColor)
          else
            -- PRELUDE palette_index: same nearest-color rule as every other
            -- tool, and it skips the transparent slot so a set_palette-filled
            -- transparent entry can never swallow interpolated pixels.
            out:putPixel(px, py, palette_index(spr, Color{ r = r, g = g, b = bl }))
          end
        elseif mode == ColorMode.GRAY then
          out:putPixel(px, py, pc.graya(r, al))
        else
          out:putPixel(px, py, pc.rgba(r, g, bl, al))
        end
      end
    end
    spr:newCel(layer, f, out, Point(0, 0))
    created[#created + 1] = f.frameNumber
  end
end)
save(spr)
ok_result({ created = created })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
];
