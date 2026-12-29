import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Backend } from "./backend/types.js";
import { INSTRUCTIONS } from "./instructions.js";
import { PROMPTS } from "./prompts.js";
import { listResources, readResource } from "./resources.js";
import { canvasTools } from "./tools/canvas.js";
import { drawingTools } from "./tools/drawing.js";
import { frameTools, layerTools } from "./tools/layers.js";
import { liveTools } from "./tools/live.js";
import { paletteTools } from "./tools/palette.js";
import { qualityTools } from "./tools/quality.js";
import { animTools } from "./tools/anim.js";
import { fxTools } from "./tools/fx.js";
import { genTools } from "./tools/gen.js";
import { sliceTools } from "./tools/slices.js";
import { exportTools } from "./tools/export.js";
import { viewTools } from "./tools/view.js";
import { transformTools } from "./tools/transform.js";
import { tilemapTools } from "./tools/tilemap.js";
import { sceneTools } from "./tools/scene.js";
import { textTools } from "./tools/text.js";
import { ALLOW_LUA, runLuaTool } from "./tools/script.js";
import { statusTools } from "./tools/status.js";
import { fail, type ToolDef, type ToolResult } from "./tools/registry.js";
import { DOMAIN_LOCK, domainLockHint, initialDomains, OPTIONAL_DOMAINS } from "./tools/domains.js";

export const VERSION = "0.3.0";

export function allTools(): ToolDef[] {
  const inDomain = (domain: string, tools: ToolDef[]): ToolDef[] =>
    tools.map((t) => (t.domain ? t : { ...t, domain }));
  return [
    ...canvasTools,
    ...drawingTools,
    ...layerTools,
    ...frameTools,
    ...paletteTools,
    ...inDomain("quality", qualityTools),
    ...animTools,
    ...inDomain("fx", fxTools), // game-fx procedural operators
    ...inDomain("fx", genTools),
    ...inDomain("slices", sliceTools),
    ...exportTools, // bta/godot/ldtk carry domain "advanced_export" from export.ts
    ...inDomain("transform", transformTools),
    ...inDomain("tilemap", tilemapTools),
    ...inDomain("scene", sceneTools),
    ...inDomain("text", textTools),
    ...viewTools,
    ...liveTools, // history is domain-free (live capability); select/changes/backups carry live_ext
    ...statusTools, // live_status is core; reload_bridge carries live_ext
    ...(ALLOW_LUA ? [runLuaTool] : []),
  ];
}

const TOOLS = allTools();
const TOOL_MAP = new Map<string, ToolDef>(TOOLS.map((t) => [t.name, t]));
interface ToolValidator {
  schema: z.ZodTypeAny;
  jsonSchema: Record<string, unknown>;
  allowedKeys: string[];
}
const VALIDATORS = new Map<string, ToolValidator>();

// Build once and cache the compiled zod object (was rebuilt on every tools/call,
// B51). `.strict()` rejects unknown parameters instead of silently stripping
// them so a typo like frame_idx never runs with default frame=1.
function toolValidator(t: ToolDef): ToolValidator {
  let v = VALIDATORS.get(t.name);
  if (!v) {
    const obj = z.object(t.schema).strict();
    // io:"input" keeps .default() fields out of `required`; the "output" mode
    // marks them required and breaks client-side parameter validation.
    const js = z.toJSONSchema(obj, { io: "input" }) as Record<string, unknown>;
    v = { schema: obj, jsonSchema: js, allowedKeys: Object.keys(t.schema) };
    VALIDATORS.set(t.name, v);
  }
  return v;
}

function jsonSchema(t: ToolDef): Record<string, unknown> {
  return toolValidator(t).jsonSchema;
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

function formatIssues(t: ToolDef, issues: z.ZodIssue[]): string {
  const { allowedKeys } = toolValidator(t);
  return issues.map((i) => {
    if (i.code === "unrecognized_keys") {
      const keys = (i as { keys?: string[] }).keys ?? [];
      const hints = keys.map((k) => {
        let best: { name: string; d: number } | null = null;
        for (const name of allowedKeys) {
          const d = levenshtein(k, name);
          if (!best || d < best.d) best = { name, d };
        }
        return best && best.d <= Math.max(1, Math.floor(k.length / 4))
          ? `${JSON.stringify(k)} (did you mean ${JSON.stringify(best.name)}?)`
          : JSON.stringify(k);
      });
      return `unknown parameter(s) ${hints.join(", ")}; accepted parameters: ${allowedKeys.join(", ")}`;
    }
    return `${i.path.join(".")}: ${i.message}`;
  }).join("; ");
}

const asContent = (r: ToolResult) => ({ content: r.content, ...(r.isError ? { isError: true } : {}) });

// Build the MCP server. tools/list is computed per request so capability
// negotiation follows the active backend; clients are nudged with
// tools/list_changed when the router switches.
export function buildServer(backend: Backend): Server {
  const server = new Server(
    { name: "aseprite-mcp-unified", version: VERSION },
    { instructions: INSTRUCTIONS, capabilities: { tools: { listChanged: true }, resources: {}, prompts: {} } },
  );

  // Domain state lives per server instance (one per stdio session). Hidden
  // domains are revealed on first call (unless DOMAIN_LOCK); the listChanged
  // notification is best-effort — clients that ignore it still see correct
  // results because the triggering call executes either way.
  const enabledDomains = initialDomains();
  const domainVisible = (t: ToolDef) => !t.domain || enabledDomains.has(t.domain);
  const capabilityVisible = (t: ToolDef) => !t.capability || backend.capabilities.has(t.capability);

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS
      .filter((t) => capabilityVisible(t) && domainVisible(t))
      .map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: jsonSchema(t),
        ...(t.annotations ? { annotations: t.annotations } : {}),
      })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const name = req.params.name;
    const def = TOOL_MAP.get(name);
    if (!def) return asContent(fail(`Unknown tool: ${name}`));
    if (def.domain && !enabledDomains.has(def.domain)) {
      if (DOMAIN_LOCK) {
        return asContent(fail(
          `Tool '${name}' belongs to the disabled '${def.domain}' domain. Optional domains: ${OPTIONAL_DOMAINS.join(", ")}.`,
          domainLockHint(def.domain),
        ));
      }
      // Capability gate runs BEFORE the domain is enabled: a batch-only call
      // must not permanently light up a live_ext domain full of tools that
      // would then all fail with "requires the live backend".
      if (def.capability && !backend.capabilities.has(def.capability)) {
        return asContent(fail(
          `Tool '${name}' requires the live backend (an Aseprite editor connected via the MCP Unified Bridge extension). ` +
          `Active backend: ${backend.kind}.`,
          ["Launch Aseprite, open File > MCP Unified Bridge, paste the token from `aseprite-mcp-unified token` and Connect"],
        ));
      }
      enabledDomains.add(def.domain);
      notifyToolsChanged(server);
    } else if (def.capability && !backend.capabilities.has(def.capability)) {
      return asContent(fail(
        `Tool '${name}' requires the live backend (an Aseprite editor connected via the MCP Unified Bridge extension). ` +
        `Active backend: ${backend.kind}.`,
        ["Launch Aseprite, open File > MCP Unified Bridge, paste the token from `aseprite-mcp-unified token` and Connect"],
      ));
    }
    const parsed = toolValidator(def).schema.safeParse(req.params.arguments ?? {});
    if (!parsed.success) {
      return asContent(fail(`Invalid arguments for '${name}': ${formatIssues(def, parsed.error.issues)}`));
    }
    try {
      return asContent(await def.handler(parsed.data as Record<string, any>, { backend }));
    } catch (err) {
      return asContent(fail(`Tool '${name}' crashed: ${err instanceof Error ? err.message : String(err)}`));
    }
  });

  server.setRequestHandler(ListResourcesRequestSchema, async () => listResources());

  server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => ({ resourceTemplates: listResources().resourceTemplates }));

  server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
    // Unknown URIs are a client parameter error, not an internal failure.
    try {
      const item = readResource(req.params.uri);
      return { contents: [{ uri: item.uri, mimeType: item.mimeType, text: item.text }] };
    } catch (err) {
      throw new McpError(ErrorCode.InvalidParams, (err as Error).message);
    }
  });

  server.setRequestHandler(ListPromptsRequestSchema, async () => ({
    prompts: PROMPTS.map((p) => ({
      name: p.name,
      description: p.description,
      ...(p.args ? { arguments: p.args.map((a) => ({ name: a.name, description: a.description, ...(a.required ? { required: true } : {}) })) } : {}),
    })),
  }));

  server.setRequestHandler(GetPromptRequestSchema, async (req) => {
    const def = PROMPTS.find((p) => p.name === req.params.name);
    // isError on GetPromptResult is not in the schema; clients would render it
    // as a real prompt. Protocol-level parameter problems must be McpError.
    if (!def) throw new McpError(ErrorCode.InvalidParams, `Unknown prompt: ${req.params.name}`);
    const args = (req.params.arguments ?? {}) as Record<string, string>;
    const missing = (def.args ?? []).filter((a) => a.required && (args[a.name] == null || args[a.name] === "")).map((a) => a.name);
    if (missing.length) throw new McpError(ErrorCode.InvalidParams, `Missing required prompt arguments: ${missing.join(", ")}`);
    return { messages: def.render(args) };
  });

  return server;
}

// Notify connected MCP clients that the tool list changed (backend switch).
export function notifyToolsChanged(server: Server): void {
  server.sendToolListChanged?.().catch(() => {});
}
