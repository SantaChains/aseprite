import { z } from "zod";
import { CAP } from "../backend/types.js";
import { fail, json, type ToolDef } from "./registry.js";

// Live-only tools: they need an editor attached (undo stack, selection, artist
// watch state, autosave backups). Each is hidden from tools/list unless the
// active backend advertises the capability.

export const liveTools: ToolDef[] = [
  {
    name: "history",
    description: "Undo or redo the last change in the live editor (single undo step per MCP op).",
    schema: { action: z.enum(["undo", "redo"]) },
    capability: CAP.undo,
    handler: async (args, ctx) => {
      const call = args.action === "redo" ? "app.redo()" : "app.undo()";
      const body = `
${call}
local s = app.sprite
ok_result({ action = "${args.action}", sprite = s and app.fs.fileName(s.filename) or nil })
`;
      const r = await ctx.backend.exec(body, { mutating: true });
      if (!r.ok) return fail(r.error ?? "history failed");
      return json(r.data ?? { ok: true });
    },
  },
  {
    name: "select",
    domain: "live_ext",
    description:
      "Get or change the selection of the active sprite. mode=rect selects [x,y,w,h]; all selects the canvas; none deselects; get reports the current bounds.",
    schema: {
      mode: z.enum(["rect", "all", "none", "get"]).default("get"),
      x: z.number().int().optional(), y: z.number().int().optional(),
      w: z.number().int().min(1).optional(), h: z.number().int().min(1).optional(),
    },
    capability: CAP.selection,
    handler: async (args, ctx) => {
      let op = "local b = spr.selection.bounds\nok_result({ mode = \"get\", x = b.x, y = b.y, width = b.width, height = b.height })";
      if (args.mode === "rect") {
        if (args.x == null || args.y == null || args.w == null || args.h == null)
          return fail("mode=rect needs x, y, w, h");
        op = `spr.selection = Selection(Rectangle(${args.x}, ${args.y}, ${args.w}, ${args.h}))
local b = spr.selection.bounds
ok_result({ mode = "rect", x = b.x, y = b.y, width = b.width, height = b.height })`;
      } else if (args.mode === "all") {
        op = `spr.selection = Selection(Rectangle(0, 0, spr.width, spr.height))
ok_result({ mode = "all", width = spr.width, height = spr.height })`;
      } else if (args.mode === "none") {
        op = `app.command.Deselect{ ui = false }
ok_result({ mode = "none" })`;
      }
      const body = `
local spr = app.sprite
if not spr then error("No sprite is active in Aseprite.", 0) end
${op}
`;
      const r = await ctx.backend.exec(body);
      if (!r.ok) return fail(r.error ?? "select failed");
      return json(r.data ?? { ok: true });
    },
  },
  {
    name: "changes",
    domain: "live_ext",
    description:
      "Report what the artist changed since the last call (watch snapshot diff): changed pixel count, bounding rect and rgba rows. First call starts watching.",
    schema: {
      frame: z.number().int().min(1).optional(),
      reset: z.boolean().default(false).describe("Restart watching from the current state"),
      peek: z.boolean().default(false).describe("Do not advance the snapshot"),
    },
    capability: CAP.watch,
    handler: async (_args, ctx) => {
      if (typeof ctx.backend.changes !== "function")
        return fail("changes requires the live backend", ["Connect Aseprite via the MCP Unified Bridge extension"]);
      const r = await ctx.backend.changes(_args);
      if (!r.ok) return fail(r.error ?? "changes failed");
      return json(r.data ?? { ok: true });
    },
  },
  {
    name: "backups",
    domain: "live_ext",
    description: "List the autosave backup copies the live backend wrote (newest first). Open one with create/open tooling by path.",
    schema: { limit: z.number().int().min(1).max(100).default(20) },
    capability: CAP.watch,
    handler: async (args, ctx) => {
      if (typeof ctx.backend.listBackups !== "function")
        return fail("backups requires the live backend", ["Connect Aseprite via the MCP Unified Bridge extension"]);
      const all = await ctx.backend.listBackups();
      return json({ backups: all.slice(0, args.limit ?? 20), total: all.length });
    },
  },
];
