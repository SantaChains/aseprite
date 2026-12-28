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
      // Editor disconnected mid-flight (or never really usable) → batch fallback
      // for READ-ONLY ops only. Silently running a mutating script on the disk
      // file while the artist has unsaved live edits causes GUI↔disk divergence
      // (the artist's next Ctrl+S overwrites the batch-written disk file).
      if (!r.ok && r.error?.startsWith("LIVE_NOT_CONNECTED")) {
        if (opts?.mutating) return { ok: false, error: r.error + " Refusing to silently run a mutating script on the on-disk file while the live editor is disconnected; reconnect the bridge first." };
        return this.batch.exec(body, opts);
      }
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

  liveStatus(opts?: { claim?: boolean }): Promise<Record<string, unknown>> {
    return this.live.liveStatus(opts);
  }

  reloadBridge(): Promise<ScriptResult> {
    return this.live.reloadBridge();
  }

  async close(): Promise<void> {
    await Promise.allSettled([this.live.close(), this.batch.close()]);
  }
}
