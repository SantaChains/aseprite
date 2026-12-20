import type { ScriptResult } from "../core/result.js";

export type BackendKind = "batch" | "live";

// Capability flags let the server filter tools per active backend (M2 live adds
// undo/watch/selection/guard; batch covers headless drawing/export).
export const CAP = {
  draw: "draw",
  export: "export",
  inspect: "inspect",
  undo: "undo",
  watch: "watch",
  selection: "selection",
} as const;

export interface Backend {
  readonly kind: BackendKind;
  readonly capabilities: ReadonlySet<string>;
  // Run an operation body (helpers are injected by the backend).
  exec(body: string): Promise<ScriptResult>;
  // Run a raw Aseprite CLI command (export, --version, ...).
  cli(args: string[]): Promise<{ stdout: string; stderr: string }>;
  close(): Promise<void>;
}