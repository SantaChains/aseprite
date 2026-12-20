import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Backend } from "./backend/types.js";
import { INSTRUCTIONS } from "./instructions.js";
import { canvasTools } from "./tools/canvas.js";
import { drawingTools } from "./tools/drawing.js";
import { frameTools, layerTools } from "./tools/layers.js";
import { paletteTools } from "./tools/palette.js";
import { exportTools } from "./tools/export.js";
import { viewTools } from "./tools/view.js";
import { ALLOW_LUA, runLuaTool } from "./tools/script.js";
import type { ToolDef } from "./tools/registry.js";

export const VERSION = "0.1.0";

export function allTools(): ToolDef[] {
  return [
    ...canvasTools,
    ...drawingTools,
    ...layerTools,
    ...frameTools,
    ...paletteTools,
    ...exportTools,
    ...viewTools,
    ...(ALLOW_LUA ? [runLuaTool] : []),
  ];
}

// Build the MCP server and register every tool the active backend supports.
export function buildServer(backend: Backend): McpServer {
  const server = new McpServer({ name: "aseprite-mcp-unified", version: VERSION }, { instructions: INSTRUCTIONS });
  for (const tool of allTools()) {
    if (tool.capability && !backend.capabilities.has(tool.capability)) continue;
    server.registerTool(
      tool.name,
      { description: tool.description, inputSchema: tool.schema },
      async (args: Record<string, unknown>) => tool.handler(args ?? {}, { backend }) as any
    );
  }
  return server;
}