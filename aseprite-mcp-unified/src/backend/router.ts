// Capability negotiation + routing: prefer the live backend when an editor is
// connected, fall back to the headless batch backend otherwise. Raw CLI work
// (exports, --version) always goes to batch — it operates on files on disk.

import type { Backend, BackendKind, ExecOpts, LiveOnly } from "./types.js";
import type { ScriptResult } from "../core/result.js";
import type { BatchBackend } from "./batch.js";
import type { LiveBackend } from "./live.js";

export class BackendRouter implements Backend, LiveOnly {
  constructor(
    private readonly live: LiveBackend,
    private readonly batch: BatchBackend,
  ) {}

  get active(): Backend {
    return this.live.isConnected ? this.live : this.batch;
  }

  get kind(): BackendKind {
    return this.active.kind;
  }

  get capabilities(): ReadonlySet<string> {
    return this.active.capabilities;
  }

  async exec(body: string, opts?: ExecOpts): Promise<ScriptResult> {
    if (this.live.isConnected) {
      const r = await this.live.exec(body, opts);
      // Editor disconnected mid-flight (or never really usable) → batch fallback.
      if (!r.ok && r.error?.startsWith("LIVE_NOT_CONNECTED")) return this.batch.exec(body, opts);
      return r;
    }
    return this.batch.exec(body, opts);
  }

  cli(args: string[]): Promise<{ stdout: string; stderr: string }> {
    return this.batch.cli(args);
  }

  changes(args: { frame?: number; reset?: boolean; peek?: boolean }): Promise<ScriptResult> {
    return this.live.changes(args);
  }

  listBackups(): Promise<Array<{ dir: string; file: string; path: string; mtime: string }>> {
    return this.live.listBackups();
  }

  async close(): Promise<void> {
    await Promise.allSettled([this.live.close(), this.batch.close()]);
  }
}
