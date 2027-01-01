import { WebSocket } from "ws";
import { PROTOCOL, hmac } from "../../src/backend/live.js";
import { RESULT_MARKER } from "../../src/core/result.js";

// Fake extension: speaks the bridge protocol like the Aseprite side, but
// answers _eval with canned result lines (no real Lua here — that is e2e).
// Records eval codes and _changes args so tests can assert what was sent.
export class FakeExtension {
  ws: WebSocket | null = null;
  sent: Array<{ id: number; cmd?: string; args?: any; result?: any; error?: string }> = [];
  evalCodes: string[] = [];
  lastChangesArgs: any = null;
  private open!: Promise<void>;
  private handlers = new Map<string, (args: any) => any>();

  constructor(private port: number, private token: string, private spriteId = "s1") {
    this.on("_info", () => ({ spriteId: this.spriteId, name: "fake", version: "1.3.18", extension: "fake" }));
    this.on("_eval", (args) => {
      this.evalCodes.push(String(args.code ?? ""));
      if (this.evalFailOnce) {
        const e = this.evalFailOnce;
        this.evalFailOnce = null;
        throw new Error(e);
      }
      // Mirror the real ok_result contract: the sent code declares the per-call
      // __mcp_marker on its first line (B52 parity now covers live too), and
      // result lines are prefixed with THAT marker, not a fixed sentinel.
      const declared = /^local __mcp_marker = "([^"]+)"/m.exec(String(args.code ?? ""));
      const marker = declared ? declared[1] : RESULT_MARKER;
      return {
        lines: [marker + JSON.stringify({ ok: true, fake: true, expect: args.expect ?? null })],
      };
    });
    this.on("_backup", (args) => ({ saved: args.path, name: "fake", spriteId: this.spriteId }));
    this.on("_changes", (args) => {
      this.lastChangesArgs = args;
      return { watching: true, frames: 1, spriteId: this.spriteId };
    });
  }

  on(cmd: string, fn: (args: any) => any): void {
    this.handlers.set(cmd, fn);
  }

  connect(): Promise<void> {
    this.open = new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${this.port}`);
      this.ws = ws;
      let settled = false;
      const settle = () => { if (!settled) { settled = true; resolve(); } };
      ws.on("open", () => { /* wait for welcome/denied before resolving */ });
      ws.on("error", (e) => { if (!settled) { settled = true; reject(e); } });
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === "challenge") {
          const nonce = "a1b2c3d4e5f60718";
          ws.send(JSON.stringify({
            type: "hello", v: PROTOCOL, nonce,
            mac: hmac(this.token, `client|${msg.nonce}|${nonce}`),
            version: "1.3.18", extension: "fake",
          }));
        } else if (msg.type === "welcome") {
          settle(); // authenticated; server will now send commands
        } else if (msg.type === "denied") {
          settle();
          this.sent.push({ id: -1, error: "denied" });
        } else if (msg.cmd) {
          const entry: { id: number; cmd: string; args: any; result: any; error?: string } =
            { id: msg.id, cmd: msg.cmd, args: msg.args, result: undefined, error: undefined };
          this.sent.push(entry);
          try {
            const result = this.handlers.get(msg.cmd)?.(msg.args ?? {});
            const replyOk = (r: unknown) => {
              entry.result = r;
              ws.send(JSON.stringify({ id: msg.id, ok: true, result: r }));
            };
            const replyErr = (err: unknown) => {
              const msgText = (err as Error)?.message ?? String(err);
              entry.error = msgText;
              ws.send(JSON.stringify({ id: msg.id, ok: false, error: msgText }));
            };
            // Async handlers must settle before replying: serializing a pending
            // Promise sent `{ ok: true, result: {} }` and left a rejected promise
            // unhandled. Capture `entry` too so concurrent replies don't write
            // into whichever entry happens to be last in this.sent.
            if (result && typeof result.then === "function") {
              Promise.resolve(result).then(replyOk, replyErr);
            } else {
              replyOk(result);
            }
          } catch (err) {
            entry.error = (err as Error).message;
            ws.send(JSON.stringify({ id: msg.id, ok: false, error: (err as Error).message }));
          }
        }
      });
    });
    return this.open;
  }

  async waitFor(pred: (m: any) => boolean, ms = 3000): Promise<any> {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const hit = this.sent.find(pred);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("waitFor timeout");
  }

  failEval(error: string): void {
    this.evalFailOnce = error;
  }

  close(): void {
    this.ws?.close();
  }

  private evalFailOnce: string | null = null;
}
