import type { ScriptResult } from "../core/result.js";

export type BackendKind = "batch" | "live";

// Capability flags let the server filter tools per active backend.
// live adds undo/watch/selection; batch covers headless drawing/export.
export const CAP = {
  draw: "draw",
  export: "export",
  inspect: "inspect",
  undo: "undo",
  watch: "watch",
  selection: "selection",
} as const;

// Options attached to an exec call by the tool layer.
// - mutating: the op may change the sprite (drives live autosave backups)
// - lua: body originates from run_lua (extension enforces its own opt-in)
// Note: bodies deliberately run outside app.transaction — a transaction
// swallows undo records for in-place pixel edits (verified on 1.3.18).
export interface ExecOpts {
  mutating?: boolean;
  lua?: boolean;
  /** Restore the pre-run active sprite after a non-mutating live script. Defaults to !mutating. */
  preserveActive?: boolean;
}

export interface LiveOnly {
  // Artist-edit diff vs. the last snapshot (extension-side watch state).
  changes(args: { frame?: number; reset?: boolean; peek?: boolean }): Promise<ScriptResult>;
  // Backup copies written by the live autosave, newest first.
  listBackups(): Promise<Array<{ dir: string; file: string; path: string; mtime: string }>>;
}

export interface Backend {
  readonly kind: BackendKind;
  readonly capabilities: ReadonlySet<string>;
  // Run an operation body (helpers are injected by the backend).
  exec(body: string, opts?: ExecOpts): Promise<ScriptResult>;
  // Run a raw Aseprite CLI command (export, --version, ...).
  cli(args: string[]): Promise<{ stdout: string; stderr: string }>;
  // Self-diagnosis and live-control handoff (live_status tool); optional so
  // plain batch stubs in tests stay minimal.
  liveStatus?(opts?: { claim?: boolean }): Promise<Record<string, unknown>>;
  reloadBridge?(): Promise<ScriptResult>;
  close(): Promise<void>;
}
