import type { z } from "zod";
import type { Backend, ExecOpts, LiveOnly } from "../backend/types.js";
import type { ScriptResult } from "../core/result.js";

export interface ToolContext { backend: Backend & Partial<LiveOnly> }

export type Content =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string };

export interface ToolResult { content: Content[]; isError?: boolean }

export interface ToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface ToolDef {
  name: string;
  description: string;
  schema: z.ZodRawShape;
  annotations?: ToolAnnotations;
  capability?: string;
  /** Optional feature domain (quality/fx/slices/...): hidden from tools/list unless enabled. Core tools have no domain. */
  domain?: string;
  handler: (args: Record<string, any>, ctx: ToolContext) => Promise<ToolResult>;
}

export const text = (s: string): ToolResult => ({ content: [{ type: "text", text: s }] });
export const json = (o: unknown): ToolResult => text(JSON.stringify(o, null, 2));

export function fail(message: string, solutions: string[] = []): ToolResult {
  const content: Content[] = [{ type: "text", text: message }];
  if (solutions.length) content.push({ type: "text", text: "Possible solutions:\n- " + solutions.join("\n- ") });
  return { content, isError: true };
}

export function image(png: Buffer, note?: string): ToolResult {
  const content: Content[] = [{ type: "image", data: png.toString("base64"), mimeType: "image/png" }];
  if (note) content.push({ type: "text", text: note });
  return { content };
}

// Run a Lua operation body and map the structured result to a tool result.
export async function runBody(ctx: ToolContext, body: string, opts?: ExecOpts): Promise<ScriptResult> {
  return ctx.backend.exec(body, opts);
}

export async function bodyResult(ctx: ToolContext, body: string, opts?: ExecOpts): Promise<ToolResult> {
  const r = await runBody(ctx, body, opts);
  if (!r.ok) return fail(r.error ?? "script failed");
  return json(r.data ?? { ok: true });
}