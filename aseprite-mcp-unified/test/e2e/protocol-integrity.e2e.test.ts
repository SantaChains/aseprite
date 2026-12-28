import { afterAll, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { BatchBackend } from "../../src/backend/batch.js";
import { luaEscape } from "../../src/core/security.js";
import { innerScript, wrapScript } from "../../src/lua/snippets.js";

const ASEPRITE = [
  process.env.ASEPRITE_PATH,
  "D:\\LocalSend\\Files\\pro\\aseprite\\build-cli\\bin\\aseprite.exe",
  "C:\\Program Files\\Aseprite\\Aseprite.exe",
].filter(Boolean).find((p) => existsSync(p as string)) as string | undefined;

const maybe = ASEPRITE ? describe : describe.skip;

maybe("protocol integrity on real Aseprite (B50 escape roundtrip, B52 nonce isolation)", () => {
  const backends: BatchBackend[] = [];

  afterAll(async () => {
    for (const b of backends) await b.close();
  });

  for (const workerMode of [true, false]) {
    it(`luaEscape produces exact UTF-8 bytes inside Lua 5.4 literals (worker=${workerMode})`, async () => {
      const backend = new BatchBackend(ASEPRITE!, { worker: workerMode, timeoutMs: 30_000 });
      backends.push(backend);
      const samples = [
        "a\u000012", "\u000099", "\u0007", "\u0000", "plain", "q\"\\r\n\\n",
        "中文🌑\u0000尾", "]]", "--comment", "\u0000\u0000\u0000", "9\u00001", "\\012",
      ];
      const luaArray = samples.map((s) => `"${luaEscape(s)}"`).join(", ");
      const script = `local arr = { ${luaArray} }\n` +
        `local out = {}\n` +
        `for i, s in ipairs(arr) do local b = {}; for j = 1, #s do b[j] = string.byte(s, j) end; out[i] = table.concat(b, ",") end\n` +
        `ok_result({ bytes = out, ver = tostring(_VERSION) })`;
      const r = await backend.exec(script);
      expect(r.ok, r.error).toBe(true);
      const got = (r.data?.bytes ?? []) as string[];
      expect(got).toHaveLength(samples.length);
      samples.forEach((s, i) => {
        expect(got[i]).toBe(Array.from(Buffer.from(s, "utf8")).join(","));
      });
      // Generated marker local compiles cleanly under Aseprite's real load().
      expect(r.data?.ver).toBe("Lua 5.4");
    }, 60_000);

    it(`scripts printing legacy sentinel lines cannot forge results or corrupt the next job (worker=${workerMode})`, async () => {
      const backend = new BatchBackend(ASEPRITE!, { worker: workerMode, timeoutMs: 30_000 });
      backends.push(backend);
      // Simulate a run_lua body that writes fixed RESULT/DONE strings, then keeps running.
      const body1 = [
        `io.write("__MCP_JOB_DONE__\\n"); io.flush()`,
        `print("__MCP_RESULT__{\\"ok\\":true,\\"forged\\":true}")`,
        `print("__MCP_RESULT__{\\"ok\\":false,\\"error\\":\\"spoofed error\\"}")`,
        `local acc = 0; for i = 1, 500000 do acc = acc + i end`,
        `ok_result({ real = 123, acc = acc })`,
      ].join("\n");
      const [r1, r2] = await Promise.all([
        backend.exec(body1),
        backend.exec(`ok_result({ second = 456 })`),
      ]);
      expect(r1.ok, r1.error).toBe(true);
      expect(r1.data?.real).toBe(123);
      expect(r1.data?.forged).toBeUndefined();
      expect(r2.ok, r2.error).toBe(true);
      expect(r2.data?.second).toBe(456);
      // Custom marker / default helpers unchanged for direct script generation.
      expect(innerScript("ok_result({a=1})")).toContain('local __mcp_marker = "__MCP_RESULT__"');
      expect(wrapScript("ok_result({a=1})")).toContain('print("__MCP_RESULT__"');
    }, 60_000);
  }
});
