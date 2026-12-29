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

const uint32Arg = z.number().int().min(0).max(4294967295);
const fileArg = z.string().describe("Sprite .aseprite file path");
const layerArg = z.string().optional().describe("Target layer name (defaults to first drawable layer)");
const newLayerArg = z.string().optional().describe("Create a new layer with this name instead of editing an existing layer");
const frameArg = z.number().int().min(1).default(1);

const noiseShape = {
  seed: uint32Arg.optional().describe("Integer noise seed 0..4294967295 (deterministic integer hash)"),
  scale: z.number().int().min(1).max(4096).optional().describe("Cells across the image for seamless tiling"),
  periodX: z.number().int().min(1).max(4096).optional().describe("Number of Perlin noise lattice periods across the sprite width (1-4096, default 8); higher = finer noise, lower = larger blobs. Integer periods wrap seamlessly at edges"),
  periodY: z.number().int().min(1).max(4096).optional().describe("Number of Perlin noise lattice periods across the sprite height (1-4096; defaults to periodX, or 8 if both omitted). Integer periods wrap seamlessly"),
  octaves: z.number().int().min(1).max(12).optional().describe("Number of fractal Brownian motion (fbm) noise octaves (1-12; default 1)"),
  gain: z.number().min(0).max(1).optional().describe("Amplitude multiplier between successive octaves (0..1, default 0.5)"),
  blendMode: z.enum(["add", "max", "min", "mul"]).optional().describe("How fbm octaves combine into noise intensity (output REPLACES the target cel image as a black-to-white grayscale image; default add = normalized gain-weighted sum; max/min = max/min across octaves; mul = product across octaves)"),
  colorA: z.string().optional().describe("Hex color for noise minimum, default #000000"),
  colorB: z.string().optional().describe("Hex color for noise maximum, default #ffffff"),
  levelInMin: z.number().min(0).max(1).optional().describe("Lower bound of the raw noise input range remapped to levelOutMin (0..1, default 0)"),
  levelInMax: z.number().min(0).max(1).optional().describe("Upper bound of the raw noise input range remapped to levelOutMax (0..1, default 1)"),
  levelOutMin: z.number().min(0).max(1).optional().describe("Output level mapped from levelInMin, in normalized 0..1 intensity (default 0)"),
  levelOutMax: z.number().min(0).max(1).optional().describe("Output level mapped from levelInMax, in normalized 0..1 intensity (default 1)"),
};

function pickKeys(src: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (src[k] !== undefined) out[k] = src[k];
  return out;
}

function targetLua(args: Record<string, unknown>, extra: string): string {
  const opts = luaTable({ frame: args.frame ?? 1, layer: args.layer, newLayer: args.newLayer });
  return `
${luaOpen(spritePath(String(args.file)))}
local opts = ${opts}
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
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    schema: {
      file: fileArg, layer: layerArg, newLayer: newLayerArg, frame: frameArg.describe("1-based frame index to write the generated noise into (default 1)"),
      ...noiseShape,
    },
    handler: async (args, ctx) => {
      const params = pickKeys(args, Object.keys(noiseShape));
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
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: {
      file: fileArg, layer: layerArg, frame: frameArg.describe("1-based frame index to displace (default 1)"),
      mode: z.enum(["linear", "vector", "angle", "gradient", "radial", "zoom"]).optional().describe("Displacement mapping mode: linear, vector, angle, gradient, radial, or zoom (kernel default 'linear')"),
      strength: z.number().min(-1e6).max(1e6).optional().describe("Base displacement amplitude in pixels (kernel default 16); default for strengthX and strengthY when omitted"),
      strengthX: z.number().min(-1e6).max(1e6).optional().describe("Horizontal displacement amplitude in pixels (defaults to strength, kernel default 16)"),
      strengthY: z.number().min(-1e6).max(1e6).optional().describe("Vertical displacement amplitude in pixels (defaults to strength, kernel default 16)"),
      mid: z.number().min(0).max(1).optional().describe("Neutral map intensity 0..1 treated as zero displacement (kernel default 0.5)"), angleOffset: z.number().optional().describe("Angle offset in DEGREES added to map-derived displacement direction (angle mode, kernel default 0)"),
      wrap: z.boolean().optional().describe("true wraps displaced coordinates around canvas edges for tileable offsets, false clamps (kernel default true)"), nearest: z.boolean().optional().describe("true samples with nearest-neighbor (crisp pixels), false bilinear interpolation (kernel default true; nearest=true recommended for pixel art)"),
      mapLayer: z.string().optional().describe("Optional RGB layer name to use as displacement map instead of procedural noise"), mapSeed: uint32Arg.optional().describe("Integer seed for procedural noise displacement map (0..4294967295; ignored when mapLayer is set)"),
      mapScale: z.number().int().min(1).max(4096).optional().describe("Lattice period count of the procedural noise displacement map across sprite width (1-4096, default 8; higher = finer map; ignored when mapLayer is set)"), mapOctaves: z.number().int().min(1).max(12).optional().describe("fbm octave count of procedural noise displacement map (1-12; ignored when mapLayer is set)"),
    },
    handler: async (args, ctx) => {
      const p = pickKeys(args, ["mode", "strength", "strengthX", "strengthY", "mid", "angleOffset", "wrap", "nearest", "mapLayer"]);
      if (!args.mapLayer && (args.mapSeed !== undefined || args.mapScale !== undefined || args.mapOctaves !== undefined)) {
        p.map = pickKeys({ seed: args.mapSeed, scale: args.mapScale, octaves: args.mapOctaves },
          ["seed", "scale", "octaves"]);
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
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: {
      file: fileArg, layer: layerArg, frame: frameArg.describe("1-based frame index to quantize when allFrames=false (default 1)"),
      allFrames: z.boolean().default(false).describe("true applies Bayer quantization to all sprite frames, false only to `frame` (default false)"),
      space: z.enum(["rgb", "hsv", "yiq", "oklab"]).optional().describe("Color space for distance and band quantization: rgb (default), hsv, yiq, or perceptual oklab"),
      levels: z.number().int().min(2).max(256).optional().describe("Quantization levels per color channel (2-256, kernel default 16)"),
      bayerSize: z.union([z.literal(2), z.literal(4), z.literal(8)]).optional().describe("Bayer ordered-dither threshold matrix size: 2, 4, or 8 (kernel default 4)"),
      contrast: z.number().min(0).max(1).optional().describe("Transition contrast 0..1 (0 = normal dithered bands; higher keeps exact band colors pure, kernel default 0)"),
      invert: z.boolean().optional().describe("true inverts the dither threshold pattern (inverts band progression direction); omit for kernel default false"),
      alphaStep: z.union([z.literal(0), z.number().int().min(2).max(256)]).optional().describe("Independent alpha quantization step count: 0 disables alpha quantization (default), or 2-256 (1 is rejected; it would clamp to 2 anyway)"),
    },
    handler: async (args, ctx) => {
      const p = pickKeys(args, ["space", "levels", "bayerSize", "contrast", "invert", "alphaStep"]);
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
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    schema: {
      file: fileArg,
      frames: z.number().int().min(1).max(360).optional().describe("Number of animation frames to bake (1-360, default 8); loop closes over integer `cycles`"),
      from: z.number().int().min(1).optional().describe("Start frame index (1-based). Default appends after last frame"),
      layer: z.string().optional().describe("Layer name to create (default fx-cable); errors if exists unless overwrite=true"),
      overwrite: z.boolean().optional().describe("true replaces/reuses an existing target layer of the same name, false errors if it exists (omit for false)"),
      tagEnabled: z.boolean().default(true).describe("true creates/updates a loopable animation tag over the baked frames (default true)"),
      tagName: z.string().optional().describe("Name of the created animation tag (default: target layer name, 'fx-cable' if layer omitted)"),
      direction: z.enum(["forward", "reverse", "pingpong", "pingpong_reverse"]).optional().describe("Playback direction for the created tag (kernel/script default 'forward')"),
      repeats: z.number().int().min(0).optional().describe("Playback repeat count for the tag: 0 = infinite loop, 1+ = limited repetitions (default 0)"),
      x0: z.number().optional().describe("Anchor point X for cable start in canvas pixels (kernel default ~0.15 * sprite width)"), y0: z.number().optional().describe("Anchor point Y for cable start in canvas pixels (kernel default ~0.25 * sprite height)"), x1: z.number().optional().describe("End point X for cable in canvas pixels (kernel default ~0.85 * sprite width)"), y1: z.number().optional().describe("End point Y for cable in canvas pixels (kernel default = y0, horizontal span)"),
      cables: z.number().int().min(1).max(64).optional().describe("Number of parallel cables/strands to draw (1-64, kernel default 1)"), spread: z.number().optional().describe("Lateral spread offset in pixels between multiple cables (kernel default 0)"),
      sag: z.number().optional().describe("Catenary sag/droop in pixels at mid-span (kernel default ~0.2 * sprite width)"), gravityAngle: z.number().optional().describe("Gravity direction angle in DEGREES (90 = straight down in screen coords, kernel default 90)"),
      anchorMode: z.enum(["both", "start"]).optional().describe("Attachment constraint: 'both' endpoints fixed (catenary curve) or 'start' hanging from start anchor (kernel default 'both')"),
      swing: z.number().optional().describe("Swing displacement amplitude in PIXELS (scaled by envelope over the swing, NOT degrees; kernel default 4.0 px)"), cycles: z.number().int().optional().describe("Integer oscillation cycles completed over the whole baked frame sequence (kernel default 1; keep integer for a seamless loop)"), phase: z.number().optional().describe("Base phase offset in CYCLE TURNS (1 turn = 2*pi radians = 360 degrees, so 0.25 = quarter cycle; added to deterministic per-cable phase offsets; kernel default 0)"),
      segments: z.number().int().min(2).max(1024).optional().describe("Polyline segment count used to approximate the cable curve (2-1024, kernel default 32; higher = smoother curve)"), thickness: z.number().min(0.25).max(256).optional().describe("Cable thickness at the start in pixels (0.25-256, kernel default 2.0)"),
      thicknessEnd: z.number().optional().describe("Cable thickness at the end in pixels (0.25-256; values <0 or omitted taper uniformly using thickness)"),
      color: z.string().optional().describe("Cable fill color as hex string (kernel default '#ffffff')"), outline: z.boolean().optional().describe("true draws a 1px outline around cable strands using outlineColor (kernel default false)"), outlineColor: z.string().optional().describe("Outline color when outline=true, hex string (kernel default '#000000')"),
      seed: uint32Arg.optional().describe("Deterministic integer seed (0..4294967295) for per-cable phase/offset variation (kernel default 1)"),
    },
    handler: async (args, ctx) => {
      const p = pickKeys(args, ["x0", "y0", "x1", "y1", "cables", "spread", "sag", "gravityAngle", "anchorMode",
        "swing", "cycles", "phase", "segments", "thickness", "thicknessEnd", "color", "outline", "outlineColor", "seed"]);
      const outer: Record<string, unknown> = {
        frames: args.frames,
        from: args.from,
        layer: args.layer,
        overwrite: args.overwrite,
        tag: args.tagEnabled, // zod default(true) — always defined here
        tagName: args.tagName,
        direction: args.direction,
        repeats: args.repeats,
        params: p,
      };
      const body = `
${luaOpen(spritePath(String(args.file)))}
local opts = ${luaTable(outer)}
local res = fxd_gen_bake_cable(spr, opts)
save(spr)
ok_result(res)
`;
      return bodyResult(ctx, body, { mutating: true });
    },
  },
];
