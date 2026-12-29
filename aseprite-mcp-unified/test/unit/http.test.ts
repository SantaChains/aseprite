import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CAP, type Backend, type ExecOpts } from "../../src/backend/types.js";
import { startHttpServer } from "../../src/http.js";import type { ScriptResult } from "../../src/core/result.js";
import { waitFor } from "../helpers/wait.js";

// HTTP transport unit tests with a stub backend: full MCP protocol over real
// HTTP, no Aseprite required. Covers session lifecycle and the local-only
// request filters (content type + origin).

class StubBackend implements Backend {
  readonly kind = "batch" as const;
  readonly capabilities = new Set<string>([CAP.draw, CAP.export, CAP.inspect]);
  closedCount = 0;
  lastBody = "";
  async exec(body: string, _opts?: ExecOpts): Promise<ScriptResult> {
    this.lastBody = body;
    return { ok: true, data: { ok: true, palette: [], size: 0 } };
  }
  async cli(): Promise<{ stdout: string; stderr: string }> {
    return { stdout: "", stderr: "" };
  }
  async close(): Promise<void> {
    this.closedCount++;
  }
}

const INIT = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "unit", version: "0" } },
};

describe("http transport", () => {
  let base: { port: number; sessionCount(): number; close(): Promise<void> };
  const created: StubBackend[] = [];

  beforeAll(async () => {
    base = await startHttpServer({
      port: 0,
      createBackend: () => { const b = new StubBackend(); created.push(b); return b; },
    });
  });

  afterAll(async () => {
    await base.close();
  });

  async function post(body: unknown, headers: Record<string, string> = {}): Promise<Response> {
    return fetch(`http://127.0.0.1:${base.port}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
      body: JSON.stringify(body),
    });
  }

  // The transport may answer JSON or SSE depending on negotiation; unwrap both.
  async function jsonOf(res: Response): Promise<any> {
    const text = await res.text();
    if ((res.headers.get("content-type") ?? "").includes("text/event-stream")) {
      const data = text.split("\n").filter((l) => l.startsWith("data:")).pop() ?? "";
      return JSON.parse(data.slice(5).trim());
    }
    return JSON.parse(text);
  }

  async function openSession(): Promise<string> {
    const res = await post(INIT);
    expect(res.status).toBe(200);
    const sid = res.headers.get("mcp-session-id")!;
    expect(sid).toBeTruthy();
    await post({ jsonrpc: "2.0", method: "notifications/initialized" }, { "mcp-session-id": sid });
    return sid;
  }

  it("rejects non-JSON content types and cross-origin posts", async () => {
    const badType = await fetch(`http://127.0.0.1:${base.port}/mcp`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify(INIT),
    });
    expect(badType.status).toBe(415);

    const evilOrigin = await post(INIT, { origin: "https://evil.example" });
    expect(evilOrigin.status).toBe(403);

    const loopbackOrigin = await post(INIT, { origin: "http://127.0.0.1:5173" });
    expect(loopbackOrigin.status).toBe(200);
    // clean up that session so later tests see a fresh session table
    await fetch(`http://127.0.0.1:${base.port}/mcp`, {
      method: "DELETE",
      headers: { "mcp-session-id": loopbackOrigin.headers.get("mcp-session-id") ?? "" },
    });
await waitFor(() => base.sessionCount() === 0, { label: "loopback session teardown" });
    expect(base.sessionCount()).toBe(0);
  });

  it("opens a session, serves tools/list and tools/call, then closes on DELETE", async () => {
    const sidCount = base.sessionCount();
    const before = created.length;
    const sid = await openSession();
    expect(created.length).toBe(before + 1);
    expect(base.sessionCount()).toBe(sidCount + 1);

    const list = await post({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { "mcp-session-id": sid });
    const listBody = await jsonOf(list);
    // Default tool surface: core domains only — optional domains are hidden
    // until first call (or ASEPRITE_MCP_TOOLS). Assert the core range, and that
    // the hidden domains are indeed absent.
    const listed = listBody.result.tools.map((t: { name: string }) => t.name) as string[];
    expect(listed.length).toBeGreaterThanOrEqual(20);
    expect(listed.length).toBeLessThan(32);
    expect(listed).toContain("live_status");
    expect(listed).not.toContain("tween_cel_position");
    expect(listed).not.toContain("apply_palette_preset");
    expect(listed).not.toContain("list_text_fonts");
    expect(listed).not.toContain("export_bta");
    expect(listed).toContain("create_sprite");
    expect(listed).toContain("export_image");

    const call = await post(
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_palette", arguments: { file: "x.aseprite" } } },
      { "mcp-session-id": sid },
    );
    const callBody = await jsonOf(call);
    const data = JSON.parse(callBody.result.content[0].text) as { size: number };
    expect(data.size).toBe(0);
    expect(created[created.length - 1].lastBody).toContain("get_palette(spr)");

    const del = await fetch(`http://127.0.0.1:${base.port}/mcp`, {
      method: "DELETE",
      headers: { "mcp-session-id": sid },
    });
    expect(del.status).toBeLessThan(500);
await waitFor(() => base.sessionCount() === sidCount, { label: "session teardown" });
    expect(base.sessionCount()).toBe(sidCount);
    expect(created[created.length - 1].closedCount).toBe(1);
  });

  it("rejects requests without or with unknown session ids", async () => {
    const noSid = await post({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(noSid.status).toBe(400);

    const unknownSid = await post(
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      { "mcp-session-id": "does-not-exist" },
    );
    expect(unknownSid.status).toBe(404);
  });

  it("answers 405 for unsupported methods", async () => {
    const res = await fetch(`http://127.0.0.1:${base.port}/mcp`, { method: "PUT" });
    expect(res.status).toBe(405);
  });

  it("enforces the auth token when one is configured", async () => {
    const authed = await startHttpServer({
      port: 0,
      authToken: "unit-secret",
      createBackend: () => new StubBackend(),
    });
    try {
      const url = `http://127.0.0.1:${authed.port}/mcp`;
      const body = JSON.stringify(INIT);
      const noAuth = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body,
      });
      expect(noAuth.status).toBe(401);
      const badAuth = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer wrong" },
        body,
      });
      expect(badAuth.status).toBe(401);
      const okAuth = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer unit-secret" },
        body,
      });
      expect(okAuth.status).toBe(200);
      const altHeader = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "x-mcp-token": "unit-secret" },
        body,
      });
      expect(altHeader.status).toBe(200);
    } finally {
      await authed.close();
    }
  });

  it("rejects a non-loopback bind without an auth token", async () => {
    await expect(
      startHttpServer({ port: 0, host: "0.0.0.0", createBackend: () => new StubBackend() }),
    ).rejects.toThrow(/requires an auth token/);
  });
});
