import { z } from "zod";
import { luaEscape } from "../core/security.js";
import { bodyResult, fail, type ToolDef } from "./registry.js";
import { luaOpen, spritePath } from "./common.js";

const fileArg = z.string().describe("Sprite .aseprite file path");

export const layerTools: ToolDef[] = [
  {
    name: "add_layer",
    description: "Add a new layer, optionally inside a named group (group/child paths supported). Errors if a layer with that name already exists (names are the targeting key).",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: { file: fileArg, name: z.string().default("Layer").describe("Name for the new layer (default 'Layer'; layer names are used to target it later)"), group: z.string().optional().describe("Optional parent group name or path; omit to create the layer at the sprite root") },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const lname = args.name ?? "Layer";
      const group = args.group ? `"${luaEscape(args.group)}"` : "nil";
      const body = `
${luaOpen(file)}
if find_layer(spr, "${luaEscape(lname)}") then error("Layer already exists: ${luaEscape(lname)} (layer names are the targeting key; pick a unique name or rename the existing layer)") end
local parent
if ${group} then
  parent = find_layer(spr, ${group})
  if not parent then error("Group not found: " .. ${group}) end
  if not parent.isGroup then error("Target is not a group") end
end
app.transaction(function()
  local lyr = spr:newLayer()
  lyr.name = "${luaEscape(lname)}"
  if parent then lyr.parent = parent end
end)
save(spr)
ok_result({ layer = "${luaEscape(lname)}", layers = #spr.layers })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "remove_layer",
    description: "Delete a layer by name.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    schema: { file: fileArg, name: z.string().describe("Exact name of the layer to delete (destructive; deletes its cels too)") },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
local l = find_layer(spr, "${luaEscape(args.name)}")
if not l then error("Layer not found: ${luaEscape(args.name)}") end
app.transaction(function() spr:deleteLayer(l) end)
save(spr)
ok_result({ removed = "${luaEscape(args.name)}", layers = #spr.layers })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "set_layer_properties",
    description: "Set a layer's opacity (0-255), visibility, blend mode, or rename it.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg, name: z.string().describe("Current name of the target layer"),
      opacity: z.number().int().min(0).max(255).optional().describe("New layer opacity in 0-255 (0 fully transparent, 255 opaque); omit to leave unchanged"),
      visible: z.boolean().optional().describe("New layer visibility boolean; omit to leave unchanged"),
      blendMode: z.enum(["normal", "multiply", "screen", "overlay", "darken", "lighten", "addition", "subtract", "divide"]).optional().describe("New layer blend mode (normal/multiply/screen/overlay/darken/lighten/addition/subtract/divide); omit to leave unchanged"),
      newName: z.string().min(1).optional().describe("New name to rename the layer to; omit to keep current name (errors if another layer already has that name)"),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const sets: string[] = [];
      if (args.opacity !== undefined) sets.push(`l.opacity = ${args.opacity}`);
      if (args.visible !== undefined) sets.push(`l.isVisible = ${args.visible}`);
      if (args.blendMode) sets.push(`l.blendMode = BlendMode.${args.blendMode.toUpperCase()}`);
      if (args.newName) sets.push(`l.name = __new_name`);
      if (sets.length === 0) return fail("Nothing to set: provide at least one of opacity, visible, blendMode, or newName");
      const nn = args.newName !== undefined ? `"${luaEscape(args.newName)}"` : "nil";
      const body = `
${luaOpen(file)}
local l = find_layer(spr, "${luaEscape(args.name)}")
if not l then error("Layer not found: ${luaEscape(args.name)}") end
local __new_name = ${nn}
if __new_name then
  local __other = find_layer(spr, __new_name)
  if __other and __other ~= l then error("Another layer already exists: " .. __new_name) end
end
app.transaction(function() ${sets.join("\n")} end)
save(spr)
ok_result({ updated = "${luaEscape(args.name)}", newName = __new_name })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "list_layers",
    domain: "quality",
    description: "List all layers (recursive through groups) with visibility, opacity and blend mode.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: { file: fileArg },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
local out = {}
local function walk(layers, depth, prefix)
  for _, l in ipairs(layers) do
    out[#out + 1] = { name = prefix .. l.name, isGroup = l.isGroup, visible = l.isVisible, opacity = l.opacity, blendMode = blend_mode_name(l.blendMode), blendModeId = l.blendMode, depth = depth }
    if l.isGroup then walk(l.layers, depth + 1, prefix .. l.name .. "/") end
  end
end
walk(spr.layers, 0, "")
ok_result({ layers = out })
`;
      return bodyResult(ctx, body);
    },
  },
];

export const frameTools: ToolDef[] = [
  {
    name: "add_frame",
    description:
      "Append ONE frame (copies the last frame by default; empty=true for a blank frame). " +
      "UNITS: prefer `durationMs` in MILLISECONDS (e.g. 83). Legacy `duration` is in SECONDS (0.083); do not pass both. " +
      "For multiple frames in one call use add_frames. Use set_frame_duration (milliseconds) to change existing frames.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: {
      file: fileArg,
      empty: z.boolean().default(false).describe("Create a blank empty frame (true) or copy the last frame (false, default)"),
      duration: z.number().positive().optional().describe("LEGACY duration in SECONDS (e.g. 0.083). Prefer durationMs (milliseconds); never pass both."),
      durationMs: z.number().positive().optional().describe("New frame duration in MILLISECONDS (e.g. 83 for 83ms). Preferred over legacy seconds field `duration`."),
    },
    handler: async (args, ctx) => {
      if (args.duration !== undefined && args.durationMs !== undefined) {
        return fail("add_frame: pass either durationMs (milliseconds) or legacy duration (seconds), not both.");
      }
      const file = spritePath(args.file);
      const secs = args.durationMs !== undefined ? args.durationMs / 1000 : args.duration;
      const body = `
${luaOpen(file)}
app.transaction(function()
  local f = ${args.empty ? "spr:newEmptyFrame()" : "spr:newFrame()"}
  ${secs !== undefined ? `f.duration = ${secs}` : ""}
end)
save(spr)
ok_result({ frames = #spr.frames, durationMs = math.floor(spr.frames[#spr.frames].duration * 1000 + 0.5) })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "add_frames",
    description:
      "Append `count` frames in ONE transaction and ONE save (much faster than N add_frame calls). " +
      "Duration is strictly in MILLISECONDS (`durationMs`, e.g. 83). Combine with pixel_map({frames:[...]}) to build multi-frame animations in two calls.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: {
      file: fileArg,
      count: z.number().int().min(1).max(256).default(1).describe("Number of frames to append (1-256)"),
      empty: z.boolean().default(false).describe("Append blank empty frames (true) or copy the last frame (false, default)"),
      durationMs: z.number().positive().optional().describe("Duration in MILLISECONDS for every appended frame (e.g. 83 for 83ms). Default: inherit copied/default duration."),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const secs = args.durationMs !== undefined ? args.durationMs / 1000 : undefined;
      const count = args.count ?? 1;
      const body = `
${luaOpen(file)}
app.transaction(function()
  for i = 1, ${count} do
    local f = ${args.empty ? "spr:newEmptyFrame()" : "spr:newFrame()"}
    ${secs !== undefined ? `f.duration = ${secs}` : ""}
  end
end)
save(spr)
ok_result({ added = ${count}, frames = #spr.frames, durationMs = math.floor(spr.frames[#spr.frames].duration * 1000 + 0.5) })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "remove_frame",
    description: "Delete a frame by 1-based index.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    schema: { file: fileArg, frame: z.number().int().min(1).describe("1-based frame number to delete") },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
if ${args.frame} > #spr.frames then error("Frame out of range") end
if #spr.frames <= 1 then error("Cannot remove the last remaining frame of a sprite") end
app.transaction(function() spr:deleteFrame(${args.frame}) end)
save(spr)
ok_result({ frames = #spr.frames })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "set_frame_duration",
    description:
      "Set existing frame duration in MILLISECONDS (e.g. 83 = 83ms), or all frames with all=true. " +
      "Prefer `durationMs` (same field name as add_frame/add_frames); legacy `duration` is accepted as an alias and is ALSO MILLISECONDS on this tool (unlike add_frame's legacy `duration`, which is seconds). Do not pass both. " +
      "When adding new frames prefer add_frame(durationMs) / add_frames(durationMs).",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg,
      frame: z.number().int().min(1).optional().describe("1-based target frame index (default 1; ignored when all=true)"),
      durationMs: z.number().positive().optional().describe("Duration in MILLISECONDS (preferred; e.g. 83 = 83ms)"),
      duration: z.number().positive().optional().describe("LEGACY alias for durationMs — also MILLISECONDS on this tool (e.g. 83, NOT 0.083 seconds). Do not pass both."),
      all: z.boolean().default(false).describe("Apply duration to all frames instead of only `frame` (default false)"),
    },
    handler: async (args, ctx) => {
      if (args.durationMs !== undefined && args.duration !== undefined) {
        return fail("set_frame_duration: pass either durationMs (milliseconds) or legacy duration (alias, also milliseconds), not both.");
      }
      const ms = args.durationMs ?? args.duration;
      if (ms === undefined) {
        return fail("set_frame_duration: durationMs is required (milliseconds, e.g. 83).");
      }
      const file = spritePath(args.file);
      const secs = ms / 1000;
      const body = `
${luaOpen(file)}
app.transaction(function()
  if ${args.all} then
    for i = 1, #spr.frames do spr.frames[i].duration = ${secs} end
  else
    local n = ${args.frame ?? 1}
    if n > #spr.frames then error("Frame out of range") end
    spr.frames[n].duration = ${secs}
  end
end)
save(spr)
ok_result({ frames = #spr.frames, durationMs = ${args.all} and ${ms} or math.floor(spr.frames[${args.frame ?? 1}].duration * 1000 + 0.5) })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "list_frames",
    domain: "quality",
    description: "List frames with durations in both seconds (`duration`) and milliseconds (`durationMs`). Use set_frame_duration/add_frames to write ms.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: { file: fileArg },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
local out = {}
for i = 1, #spr.frames do
  local d = spr.frames[i].duration
  out[i] = { index = i, duration = d, durationMs = math.floor(d * 1000 + 0.5) }
end
ok_result({ frames = out })
`;
      return bodyResult(ctx, body);
    },
  },
];