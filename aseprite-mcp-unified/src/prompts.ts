// MCP prompts: curated multi-step workflow templates that reference real tools.

export interface PromptMessage {
  role: "user" | "assistant";
  content: { type: "text"; text: string };
}

export interface PromptArg {
  name: string;
  description: string;
  required?: boolean;
}

export interface PromptDef {
  name: string;
  description: string;
  args?: PromptArg[];
  render(args: Record<string, string>): PromptMessage[];
}

const txt = (text: string): PromptMessage => ({ role: "user", content: { type: "text", text } });

export const PROMPTS: PromptDef[] = [
  {
    name: "pixel_art_critique",
    description: "Self-critique loop: render a five-panel review sheet, fix the failing rows, re-verify.",
    args: [
      { name: "file", description: "Sprite .aseprite path", required: true },
      { name: "focus", description: "Optional focus, e.g. 'silhouette' or 'shading'" },
    ],
    render: (a) => [
      txt(
        `Run the critique pass on ${a.file}:\n` +
        `1. view_sprite with critique=true. Study the five panels (color, grayscale, silhouette, color-blind, 1x actual size).\n` +
        `2. Judge value structure first: does the silhouette read? Is there one clear light direction (top-left)? Is the outline a dark shade of the fill rather than pure black?\n` +
        `${a.focus ? `Pay special attention to: ${a.focus}.\n` : ""}` +
        `3. read_pixels the failing rows, write the corrected rows, apply them with pixel_map (use x/y offsets - never redraw the whole sprite).\n` +
        `4. Re-run view_sprite critique=true and confirm the fix. Report what changed and why.`,
      ),
    ],
  },
  {
    name: "animation_pass",
    description: "Set up an animation: frames, per-frame deltas, timing, tag, preview and GIF export.",
    args: [
      { name: "file", description: "Sprite .aseprite path", required: true },
      { name: "frames", description: "Number of frames to create", required: true },
      { name: "tag", description: "Tag name for the animation" },
      { name: "motion", description: "What moves and how, e.g. 'idle bob: body up 1px on even frames'" },
    ],
    render: (a) => [
      txt(
        `Build a ${a.frames}-frame animation for ${a.file}:\n` +
        `1. add_frames({ count, empty: true/false, durationMs: 100 }) once to create all frames in one transaction (new frames copy the previous frame unless empty=true).\n` +
        `${a.motion ? `2. Motion plan: ${a.motion}. Draw all frames in one pixel_map({ frames: [{ frame, rows }, ...] }) call (or per-frame deltas with x/y offset).\n` : "2. Draw frames with one pixel_map({ frames: [...] }) call (or per-frame deltas with x/y offset).\n"}` +
        `3. Frame durations: use pixel_map/add_frame/add_frames/set_frame_duration with durationMs (MILLISECONDS, e.g. 100-120ms typical; set_frame_duration also accepts legacy alias duration in ms).\n` +
        `${a.tag ? `4. set_tag '${a.tag}' covering frames 1-${a.frames}.\n` : "4. set_tag covering frames 1-" + a.frames + ".\n"}` +
        `5. Preview: export_tag in sheet mode, view it, fix jarring frames.\n` +
        `6. export_image to .gif (keeps all frames) as the deliverable.`,
      ),
    ],
  },
  {
    name: "game_export",
    description: "Export a sprite for a game engine (Godot SpriteFrames or LDtk project) and verify the output.",
    args: [
      { name: "file", description: "Sprite .aseprite path", required: true },
      { name: "engine", description: "godot or ldtk", required: true },
      { name: "output", description: "Output file path (.tres for godot, .ldtk for ldtk)" },
    ],
    render: (a) => [
      txt(
        a.engine?.toLowerCase() === "ldtk"
          ? `Export ${a.file} for LDtk: call export_ldtk${a.output ? ` with output ${a.output}` : ""}. It writes a .ldtk project plus an index-aligned tileset PNG. Then report: level size, tile grid size, tileset layout, and the number of placed tiles. If the sprite has no tilemap layer, say so and suggest create_tilemap_layer first.`
          : `Export ${a.file} for Godot: call export_godot${a.output ? ` with output ${a.output}` : ""}. It writes a Godot 4 SpriteFrames .tres plus a horizontal spritesheet PNG (drop both into the Godot project root directory, or adjust res:// path if placed in a subdirectory). Then report: the animations (names, frame counts, fps) and remind that the .tres references the PNG as res://<basename> (resolved relative to the Godot project root). If tags are missing, suggest set_tag first.`,
      ),
    ],
  },
];
