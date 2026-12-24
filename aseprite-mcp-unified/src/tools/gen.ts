// Procedural generator passthrough tools. All pixel math and sprite-level
// orchestration live in the fork C++ fxd module and the shared PRELUDE Lua
// helpers, so batch (worker and process) and live backends run identical code.

import { z } from "zod";
import { luaEscape } from "../core/security.js";
import { bodyResult, type ToolDef } from "./registry.js";
import { luaOpen, spritePath } from "./common.js";

function luaValue(v: unknown): string {
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error("Non-finite numeric parameter");
    return String(v);
  }
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "string") return `"${luaEscape(v)}"`;
  throw new Error(`Unsupported Lua value type: ${typeof v}`);
}

function luaTable(obj: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) throw new Error(`Invalid parameter key: ${k}`);
    if (typeof v === "object" && v !== null && !Array.isArray(v)) {
      parts.push(`${k} = ${luaTable(v as Record<string, unknown>)}`);
    }
    else {
      parts.push(`${k} = ${luaValue(v)}`);
    }
  }
  return `{ ${parts.join(", ")} }`;
}

function optNum(v: unknown, min?: number, max?: number): number | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error("Parameter must be a finite number");
  if (min !== undefined && v < min) throw new Error(`Parameter must be >= ${min}`);
  if (max !== undefined && v > max) throw new Error(`Parameter must be <= ${max}`);
  return v;
}

function optInt(v: unknown, min?: number, max?: number): number | undefined {
  optNum(v, min, max);
  if (v !== undefined && !Number.isInteger(v)) throw new Error("Parameter must be an integer");
  return v as number | undefined;
}

const fileArg = z.string().describe("Sprite .aseprite file path");
const layerArg = z.string().optional().describe("Target layer name (defaults to first drawable layer)");
const newLayerArg = z.string().optional().describe("Create a new layer with this name instead of editing an existing layer");
const frameArg = z.number().int().min(1).default(1);

const noiseShape = {
  seed: z.number().int().optional().describe("Integer noise seed (deterministic integer hash)"),
  scale: z.number().int().min(1).optional().describe("Cells across the image for seamless tiling"),
  periodX: z.number().int().min(1).optional(),
  periodY: z.number().int().min(1).optional(),
  octaves: z.number().int().min(1).max(12).optional(),
  gain: z.number().min(0).max(1).optional(),
  blendMode: z.enum(["add", "max", "min", "mul"]).optional(),
  colorA: z.string().optional().describe("Hex color for noise minimum, default #000000"),
  colorB: z.string().optional().describe("Hex color for noise maximum, default #ffffff"),
  levelInMin: z.number().min(0).max(1).optional(),
  levelInMax: z.number().min(0).max(1).optional(),
  levelOutMin: z.number().min(0).max(1).optional(),
  levelOutMax: z.number().min(0).max(1).optional(),
};

function pickNoiseParams(args: Record<string, unknown>): Record<string, unknown> {
  const keys = ["seed", "scale", "periodX", "periodY", "octaves", "gain", "blendMode",
    "colorA", "colorB", "levelInMin", "levelInMax", "levelOutMin", "levelOutMax"];
  const out: Record<string, unknown> = {};
  for (const k of keys) if (args[k] !== undefined) out[k] = args[k];
  return out;
}

function targetLua(args: Record<string, unknown>, extra: string): string {
  const file = spritePath(String(args.file));
  const frame = optInt(args.frame, 1) ?? 1;
  const layer = typeof args.layer === "string" ? luaEscape(args.layer) : "";
  const newLayer = typeof args.newLayer === "string" ? luaEscape(args.newLayer) : "";
  return `
${luaOpen(file)}
local opts = { frame = ${frame} }
${layer ? `opts.layer = "${layer}"` : ""}
${newLayer ? `opts.newLayer = "${newLayer}"` : ""}
${extra}
local res = fxd_gen_filter(spr, opts)
save(spr)
ok_result(res)
`;
}

export const genTools: ToolDef[] = [
  {
    name: "gen_noise",
    domain: "fx",
    description:
      "Generate seamless periodic Perlin fbm noise from the fork C++ fxd kernel (integer-hash deterministic) " +
      "into an existing layer cel or a new layer. Returns a fresh image; edits are single-transaction undoable.",
    schema: {
      file: fileArg, layer: layerArg, newLayer: newLayerArg, frame: frameArg,
      ...noiseShape,
    },
    handler: async (args, ctx) => {
      const params = pickNoiseParams(args);
      const body = targetLua(args, `opts.op = "noise"\nopts.params = ${luaTable(params)}`);
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "gen_displace",
    domain: "fx",
    description:
      "Six-mode image displacement (linear, vector, angle, gradient, radial, zoom) from fxd C++ kernel. " +
      "Map source can be procedural noise (default, mapSeed/mapScale) or another RGB layer via mapLayer.",
    schema: {
      file: fileArg, layer: layerArg, frame: frameArg,
      mode: z.enum(["linear", "vector", "angle", "gradient", "radial", "zoom"]).optional(),
      strength: z.number().optional(), strengthX: z.number().optional(), strengthY: z.number().optional(),
      mid: z.number().min(0).max(1).optional(), angleOffset: z.number().optional(),
      wrap: z.boolean().optional(), nearest: z.boolean().optional(),
      mapLayer: z.string().optional(), mapSeed: z.number().int().optional(),
      mapScale: z.number().int().min(1).optional(), mapOctaves: z.number().int().min(1).max(12).optional(),
    },
    handler: async (args, ctx) => {
      const p: Record<string, unknown> = {};
      for (const k of ["mode", "strength", "strengthX", "strengthY", "mid", "angleOffset", "wrap", "nearest", "mapLayer"])
        if (args[k] !== undefined) p[k] = args[k];
      if (!args.mapLayer && (args.mapSeed !== undefined || args.mapScale !== undefined || args.mapOctaves !== undefined)) {
        const map: Record<string, unknown> = {};
        if (args.mapSeed !== undefined) map.seed = optInt(args.mapSeed);
        if (args.mapScale !== undefined) map.scale = optInt(args.mapScale, 1);
        if (args.mapOctaves !== undefined) map.octaves = optInt(args.mapOctaves, 1, 12);
        p.map = map;
      }
      const body = targetLua(args, `opts.op = "displace"\nopts.params = ${luaTable(p)}`);
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "gen_quantize",
    domain: "fx",
    description:
      "Bayer ordered color quantization with transition-contrast control (exact band colors stay pure as contrast rises). " +
      "Color spaces: rgb, hsv, yiq, exact oklab. Optional alphaStep quantizes alpha independently.",
    schema: {
      file: fileArg, layer: layerArg, frame: frameArg,
      allFrames: z.boolean().default(false),
      space: z.enum(["rgb", "hsv", "yiq", "oklab"]).optional(),
      levels: z.number().int().min(2).max(256).optional(),
      bayerSize: z.union([z.literal(2), z.literal(4), z.literal(8)]).optional(),
      contrast: z.number().min(0).max(1).optional(),
      invert: z.boolean().optional(),
      alphaStep: z.number().int().min(0).max(256).optional(),
    },
    handler: async (args, ctx) => {
      optInt(args.levels, 2, 256);
      const p: Record<string, unknown> = {};
      for (const k of ["space", "levels", "bayerSize", "contrast", "invert", "alphaStep"])
        if (args[k] !== undefined) p[k] = args[k];
      const body = targetLua(args,
        `opts.op = "quantize"\nopts.allFrames = ${args.allFrames ? "true" : "false"}\nopts.params = ${luaTable(p)}`);
      return bodyResult(ctx, body, { mutating: true });
    },
  },
  {
    name: "gen_cable",
    domain: "fx",
    description:
      "Bake analytic swinging cables/vines into N sprite frames on a new layer plus a loopable tag. Stateless per-frame " +
      "formula closes the loop over integer cycles. Precomputes all frames before mutating so errors leave zero side effects.",
    schema: {
      file: fileArg,
      frames: z.number().int().min(1).max(360).optional(),
      from: z.number().int().min(1).optional().describe("Start frame index (1-based). Default appends after last frame"),
      layer: z.string().optional().describe("Layer name to create (default fx-cable); errors if exists unless overwrite=true"),
      overwrite: z.boolean().optional(),
      tagEnabled: z.boolean().default(true),
      tagName: z.string().optional(),
      direction: z.enum(["forward", "reverse", "pingpong", "pingpong_reverse"]).optional(),
      repeats: z.number().int().min(0).optional(),
      x0: z.number().optional(), y0: z.number().optional(), x1: z.number().optional(), y1: z.number().optional(),
      cables: z.number().int().min(1).optional(), spread: z.number().optional(),
      sag: z.number().optional(), gravityAngle: z.number().optional(),
      anchorMode: z.enum(["both", "start"]).optional(),
      swing: z.number().optional(), cycles: z.number().int().optional(), phase: z.number().optional(),
      segments: z.number().int().optional(), thickness: z.number().optional(), thicknessEnd: z.number().optional(),
      color: z.string().optional(), outline: z.boolean().optional(), outlineColor: z.string().optional(),
      seed: z.number().int().optional(),
    },
    handler: async (args, ctx) => {
      optInt(args.frames, 1, 360);
      optInt(args.from, 1);
      optInt(args.cables, 1);
      const p: Record<string, unknown> = {};
      for (const k of ["x0", "y0", "x1", "y1", "cables", "spread", "sag", "gravityAngle", "anchorMode",
        "swing", "cycles", "phase", "segments", "thickness", "thicknessEnd", "color", "outline", "outlineColor", "seed"])
        if (args[k] !== undefined) p[k] = args[k];

      const file = spritePath(String(args.file));
      const outer: Record<string, unknown> = {
        frames: args.frames,
        from: args.from,
        layer: args.layer,
        overwrite: args.overwrite,
        tag: args.tagEnabled === undefined ? true : Boolean(args.tagEnabled),
        tagName: args.tagName,
        direction: args.direction,
        repeats: optInt(args.repeats, 0),
        params: p,
      };
      // tag accepts false to disable; luaTable handles booleans directly.
      const body = `
${luaOpen(file)}
local opts = ${luaTable(outer)}
local res = fxd_gen_bake_cable(spr, opts)
save(spr)
ok_result(res)
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
];
