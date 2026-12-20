#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { BatchBackend } from "./backend/batch.js";
import { detectAsepritePath, logDebug } from "./core/security.js";
import { buildServer, VERSION } from "./server.js";

async function main(): Promise<void> {
  const aseprite = detectAsepritePath();
  const worker = process.env.ASEPRITE_MCP_WORKER !== "0";
  const timeoutMs = Number(process.env.ASEPRITE_MCP_TIMEOUT ?? 60000);
  const backend = new BatchBackend(aseprite, { worker, timeoutMs });
  const server = buildServer(backend);

  console.error(`[aseprite-mcp-unified ${VERSION}] pid=${process.pid} backend=batch worker=${worker} aseprite=${aseprite}`);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  logDebug("connected via stdio");

  const shutdown = async () => {
    await backend.close();
    await server.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("[aseprite-mcp-unified] fatal:", err);
  process.exit(1);
});