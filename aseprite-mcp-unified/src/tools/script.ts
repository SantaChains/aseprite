import { z } from "zod";
import { json, fail, type ToolDef } from "./registry.js";
import { luaPath } from "../core/security.js";

// Arbitrary Lua escape hatch. Double opt-in: registered only when
// ASEPRITE_MCP_ALLOW_LUA=1 (server side); clients should also confirm intent.
export const ALLOW_LUA = process.env.ASEPRITE_MCP_ALLOW_LUA === "1";

export const runLuaTool: ToolDef = {
  name: "run_lua",
  description:
    "Execute arbitrary Aseprite Lua (batch). The last resort for what no dedicated tool covers. " +
    "Helpers (find_layer, target_cel, pset, ok_result, save) are available. Call ok_result{...} to return data. " +
    "WARNING: runs unrestricted code on the host — only pass scripts you trust.",
  schema: {
    script: z.string().describe("Lua script body"),
    file: z.string().optional().describe("Optional sprite to open first (sets app.activeSprite)"),
  },
  handler: async (args, ctx) => {
    const open = args.file ? `local spr = assert(app.open("${luaPath(args.file)}"), "Cannot open sprite")\n` : "";
    const r = await ctx.backend.exec(open + args.script, { lua: true });
    if (!r.ok) return fail(r.error ?? "script failed");
    return json(r.data ?? { stdout: r.stdout ?? "" });
  },
};