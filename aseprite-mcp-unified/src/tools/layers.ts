import { z } from "zod";
import { luaEscape } from "../core/security.js";
import { bodyResult, type ToolDef } from "./registry.js";
import { luaOpen, spritePath } from "./common.js";

const fileArg = z.string().describe("Sprite .aseprite file path");

export const layerTools: ToolDef[] = [
  {
    name: "add_layer",
    description: "Add a new layer, optionally inside a named group (group/child paths supported).",
    schema: { file: fileArg, name: z.string().default("Layer"), group: z.string().optional() },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const group = args.group ? `"${luaEscape(args.group)}"` : "nil";
      const body = `
${luaOpen(file)}
local parent = nil
if ${group} then
  parent = find_layer(spr, ${group})
  if not parent then error("Group not found: " .. ${group}) end
  if not parent.isGroup then error("Target is not a group") end
end
app.transaction(function()
  local lyr = spr:newLayer()
  lyr.name = "${luaEscape(args.name ?? "Layer")}"
  if parent then lyr.parent = parent end
end)
save(spr)
ok_result({ layer = "${luaEscape(args.name ?? "Layer")}", layers = #spr.layers })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "remove_layer",
    description: "Delete a layer by name.",
    schema: { file: fileArg, name: z.string() },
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
    schema: {
      file: fileArg, name: z.string(),
      opacity: z.number().int().min(0).max(255).optional(),
      visible: z.boolean().optional(),
      blendMode: z.enum(["normal", "multiply", "screen", "overlay", "darken", "lighten", "addition", "subtract", "divide"]).optional(),
      newName: z.string().optional(),
    },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const sets: string[] = [];
      if (args.opacity !== undefined) sets.push(`l.opacity = ${args.opacity}`);
      if (args.visible !== undefined) sets.push(`l.isVisible = ${args.visible}`);
      if (args.blendMode) sets.push(`l.blendMode = BlendMode.${args.blendMode.toUpperCase()}`);
      if (args.newName) sets.push(`l.name = "${luaEscape(args.newName)}"`);
      const body = `
${luaOpen(file)}
local l = find_layer(spr, "${luaEscape(args.name)}")
if not l then error("Layer not found: ${luaEscape(args.name)}") end
app.transaction(function() ${sets.join("\n")} end)
save(spr)
ok_result({ updated = "${luaEscape(args.name)}" })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "list_layers",
    domain: "quality",
    description: "List all layers (recursive through groups) with visibility, opacity and blend mode.",
    schema: { file: fileArg },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
local out = {}
local function walk(layers, depth, prefix)
  for _, l in ipairs(layers) do
    out[#out + 1] = { name = prefix .. l.name, isGroup = l.isGroup, visible = l.isVisible, opacity = l.opacity, blendMode = tostring(l.blendMode), depth = depth }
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
    description: "Append a new frame (copies the last frame by default; empty=true for a blank frame).",
    schema: { file: fileArg, empty: z.boolean().default(false), duration: z.number().positive().optional().describe("Seconds") },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
app.transaction(function()
  local f = ${args.empty ? "spr:newEmptyFrame()" : "spr:newFrame()"}
  ${args.duration ? `f.duration = ${args.duration}` : ""}
end)
save(spr)
ok_result({ frames = #spr.frames })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "remove_frame",
    description: "Delete a frame by 1-based index.",
    schema: { file: fileArg, frame: z.number().int().min(1) },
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
    description: "Set a frame's duration in milliseconds (or all frames with all=true).",
    schema: { file: fileArg, frame: z.number().int().min(1).optional(), duration: z.number().positive().describe("Milliseconds"), all: z.boolean().default(false) },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const secs = args.duration / 1000;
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
ok_result({ frames = #spr.frames })
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "list_frames",
    domain: "quality",
    description: "List frames with their durations (seconds).",
    schema: { file: fileArg },
    handler: async (args, ctx) => {
      const file = spritePath(args.file);
      const body = `
${luaOpen(file)}
local out = {}
for i = 1, #spr.frames do out[i] = { index = i, duration = spr.frames[i].duration } end
ok_result({ frames = out })
`;
      return bodyResult(ctx, body);
    },
  },
];