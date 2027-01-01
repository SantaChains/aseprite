import { z } from "zod";
import { json, fail, type ToolDef } from "./registry.js";
import { luaOpen, spritePath } from "./common.js";

// Arbitrary Lua escape hatch. Double opt-in: registered only when
// ASEPRITE_MCP_ALLOW_LUA=1 (server side); clients should also confirm intent.
export const ALLOW_LUA = process.env.ASEPRITE_MCP_ALLOW_LUA === "1";

export const runLuaTool: ToolDef = {
  name: "run_lua",
  description:
    "Execute arbitrary Aseprite Lua on the active backend (live editor when connected, otherwise headless batch). " +
    "The last resort for what no dedicated tool covers. " +
    "Helpers are exported as globals, so dofile()'d library chunks can call them: find_layer, normalize_cel, cel_img, pset, " +
    "target_cel, resolve_layer, ok_result, save, get_palette, new_tag, parse_color, pixel_value, pixel_rgba, hex_rows, " +
    "render_layers, ease. Call ok_result{...} to return data. " +
    "Persistence: batch save(spr) / save=true writes to disk. On the LIVE editor SAVE_FILE=false by design (saving would clear undo), " +
    "so save()/save=true are no-ops in live: edits stay in the editor's memory (visible to view_sprite and other live tools, backed up by autosave; press Ctrl+S in Aseprite to write the .aseprite file). " +
    "Tag quirk (this build): spr:newTag(from, to) takes frames only and defaults the name to 'Tag' — use " +
    "new_tag(spr, from, to, name, direction) or assign tag.name yourself; tags ending on the last frame grow when you add frames. " +
    "Colors: build with Color{r=,g=,b=,a=} or parse_color('#hex') — this build has no app.color. " +
    "Cel image contract: `local img, wb = cel_img(cel)` returns a COPY plus a writeback closure — draw with pset(img, ...) then CALL wb() (`cel.image = img`) or every pixel lands in the discarded copy and nothing commits. " +
    "WARNING: runs unrestricted code on the host — only pass scripts you trust.",
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  schema: {
    script: z.string().min(1).max(200_000).describe("Lua script body"),
    file: z.string().optional().describe("Optional sprite to open/reuse and activate first"),
    save: z.boolean().optional()
      .describe("Batch only: save the sprite to its file after the script succeeds. No-op on live (SAVE_FILE=false preserves undo)."),
  },
  handler: async (args, ctx) => {
    // Reuse a resident sprite with the same filename instead of piling up a
    // fresh app.open() copy per call. app.activeSprite is backed by
    // ctx->activeDocument() and works headless too (verified in app_object.cpp).
    const open = args.file
      ? luaOpen(spritePath(args.file)) + "\n"
      // No file given: refresh the PSET color-mode sprite (_G.__mcp_spr, see
      // common.ts luaOpen) to the CURRENT active tab. Without this it would
      // keep pointing at whatever sprite an earlier file tool opened, and
      // INDEXED helpers would convert pixels against the wrong palette.
      : "_G.__mcp_spr = app.activeSprite\n";
    const tail = args.save
      ? `\nif type(spr) == "userdata" or type(spr) == "table" then save(spr) elseif app.activeSprite then save(app.activeSprite) end\n`
      : "";
    // mutating:true makes BackendRouter refuse a mid-flight fallback to batch
    // (arbitrary live-intended Lua must never run against a stale disk file),
    // enables autosave and refreshes the bridge watch snapshot. lua:true enforces
    // the bridge's allowLua preference. preserveActive:false keeps the script's
    // own intentional tab switches.
    const r = await ctx.backend.exec(open + args.script + tail, { lua: true, mutating: true, preserveActive: false });
    if (!r.ok) return fail(r.error ?? "script failed");
    return json(r.data ?? { stdout: r.stdout ?? "" });
  },
};