import { z } from "zod";
import { json, fail, type ToolDef } from "./registry.js";
import { luaOpen } from "./common.js";

// Arbitrary Lua escape hatch. Double opt-in: registered only when
// ASEPRITE_MCP_ALLOW_LUA=1 (server side); clients should also confirm intent.
export const ALLOW_LUA = process.env.ASEPRITE_MCP_ALLOW_LUA === "1";

export const runLuaTool: ToolDef = {
  name: "run_lua",
  description:
    "Execute arbitrary Aseprite Lua (batch). The last resort for what no dedicated tool covers. " +
    "Helpers are exported as globals, so dofile()'d library chunks can call them: find_layer, normalize_cel, cel_img, pset, " +
    "target_cel, resolve_layer, ok_result, save, get_palette, new_tag, parse_color, pixel_value, pixel_rgba, hex_rows, " +
    "render_layers, ease. Call ok_result{...} to return data. " +
    "Persistence: edits stay in memory only — view_sprite/export read the saved file, so run save(app.activeSprite) " +
    "at the end (or pass save=true) or the work is invisible to every other tool. " +
    "Tag quirk (this build): spr:newTag(from, to) takes frames only and defaults the name to 'Tag' — use " +
    "new_tag(spr, from, to, name, direction) or assign tag.name yourself; tags ending on the last frame grow when you add frames. " +
    "Colors: build with Color{r=,g=,b=,a=} or parse_color('#hex') — this build has no app.color. " +
    "WARNING: runs unrestricted code on the host — only pass scripts you trust.",
  schema: {
    script: z.string().describe("Lua script body"),
    file: z.string().optional().describe("Optional sprite to open first (sets app.activeSprite)"),
    save: z.boolean().optional()
      .describe("Save the active sprite to its file after the script succeeds (default false; script failures never save)"),
  },
  handler: async (args, ctx) => {
    // Reuse a resident sprite with the same filename instead of piling up a
    // fresh app.open() copy per call: batch edits would otherwise land on
    // throwaway copies (a tag added by one call silently vanished in the
    // next call's copy), and workers accumulate sprites forever.
    const open = args.file ? luaOpen(args.file) + "\n" : "";
    // The whole wrapper is one pcall closure, so the `spr` local declared by
    // the open line (or by the user's script) is visible here. app.activeSprite
    // is unreliable headless — the batch backend has no UI to make sprites active.
    const tail = args.save
      ? `\nif type(spr) == "userdata" or type(spr) == "table" then save(spr) elseif app.activeSprite then save(app.activeSprite) end\n`
      : "";
    const r = await ctx.backend.exec(open + args.script + tail, { lua: true });
    if (!r.ok) return fail(r.error ?? "script failed");
    return json(r.data ?? { stdout: r.stdout ?? "" });
  },
};