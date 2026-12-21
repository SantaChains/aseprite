import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { BatchBackend } from "../../src/backend/batch.js";
import { startHttpServer } from "../../src/http.js";

const CANDIDATES = [
  process.env.ASEPRITE_PATH,
  "D:\\LocalSend\\Files\\pro\\aseprite\\build-cli\\bin\\aseprite.exe",
].filter(Boolean) as string[];
const ASEPRITE = CANDIDATES.find((p) => existsSync(p));
const maybe = ASEPRITE ? describe : describe.skip;

maybe("http e2e (StreamableHTTP, per-session backends)", () => {
  let dir: string;
  let base: { port: number; sessionCount(): number; close(): Promise<void> };
  const cleanup: (() => Promise<void>)[] = [];

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "aseprite-mcp-http-"));
    base = await startHttpServer({
      port: 0,
      createBackend: () => new BatchBackend(ASEPRITE!, { worker: true, timeoutMs: 30000 }),
    });
  });

  afterAll(async () => {
    for (const c of cleanup) await c().catch(() => {});
    await base.close();
  });

  async function connectClient(name: string): Promise<Client> {
    const client = new Client({ name, version: "0.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${base.port}/mcp`));
    await client.connect(transport);
    cleanup.push(() => client.close());
    return client;
  }

  it("serves tools over HTTP with session isolation", async () => {
    const a = await connectClient("client-a");
    const tools = await a.listTools();
    expect(tools.tools.length).toBeGreaterThan(70);
    expect(tools.tools.some((t) => t.name === "export_bta")).toBe(true);
  });

  it("runs a real create_sprite through an HTTP session", async () => {
    const a = await connectClient("client-b");
    const file = join(dir, "http.aseprite");
    const r = await a.callTool({ name: "create_sprite", arguments: { file, width: 16, height: 16 } });
    expect(r.isError).toBeFalsy();
    expect(existsSync(file)).toBe(true);
  });

  it("keeps two concurrent sessions independent", async () => {
    const a = await connectClient("client-c");
    const b = await connectClient("client-d");
    const fa = join(dir, "a.aseprite");
    const fb = join(dir, "b.aseprite");
    await a.callTool({ name: "create_sprite", arguments: { file: fa, width: 8, height: 8 } });
    await b.callTool({ name: "create_sprite", arguments: { file: fb, width: 24, height: 24 } });
    expect(existsSync(fa)).toBe(true);
    expect(existsSync(fb)).toBe(true);
    // the two sessions must not share state: read back each file's own size
    const size = async (client: Client, file: string): Promise<{ width: number; height: number }> => {
      const r = await client.callTool({ name: "get_sprite_info", arguments: { file } });
      return JSON.parse((r.content as { type: string; text: string }[])[0].text);
    };
    expect(await size(a, fa)).toMatchObject({ width: 8, height: 8 });
    expect(await size(b, fb)).toMatchObject({ width: 24, height: 24 });
  });

  it("tracks session lifecycle", async () => {
    expect(base.sessionCount()).toBeGreaterThanOrEqual(2);
    const before = base.sessionCount();
    const c = new Client({ name: "client-e", version: "0.0.0" });
    const t = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${base.port}/mcp`));
    await c.connect(t);
    expect(base.sessionCount()).toBe(before + 1);
    await t.terminateSession(); // DELETE -> server-side session teardown
    await new Promise((r) => setTimeout(r, 150));
    expect(base.sessionCount()).toBe(before);
    await c.close();
  });
});
