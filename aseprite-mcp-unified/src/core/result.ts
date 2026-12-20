// Result-marker protocol shared by both batch execution modes.
export const RESULT_MARKER = "__MCP_RESULT__";

export interface ScriptResult {
  ok: boolean;
  data?: Record<string, unknown>;
  error?: string;
  stdout?: string;
}

// Extract the structured result line from Aseprite stdout.
export function parseResult(stdout: string): ScriptResult {
  const idx = stdout.indexOf(RESULT_MARKER);
  if (idx === -1) return { ok: true, data: { stdout: stdout.trim() } };
  const line = stdout.slice(idx + RESULT_MARKER.length).split("\n")[0].trim();
  try {
    const obj = JSON.parse(line);
    if (obj && obj.ok === false) return { ok: false, error: String(obj.error ?? "script error"), stdout };
    return { ok: true, data: obj, stdout };
  } catch {
    return { ok: false, error: `Failed to parse result JSON: ${line.slice(0, 200)}`, stdout };
  }
}