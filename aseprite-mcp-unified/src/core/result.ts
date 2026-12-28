// Result-marker protocol shared by both batch execution modes.
export const RESULT_MARKER = "__MCP_RESULT__";

// Worker completion sentinel: Aseprite's print is unbuffered, so a script that
// prints its result and THEN runs side effects (save=true tail) would have its
// output arrive before those side effects finish. The worker therefore prints
// DONE only after the whole op finished; the node side resolves on DONE, never
// on the marker line alone.
export const RESULT_DONE = "__MCP_JOB_DONE__";

export interface ScriptResult {
  ok: boolean;
  data?: Record<string, unknown>;
  error?: string;
  stdout?: string;
}

// Extract the structured result line from Aseprite stdout. Multiple marker
// lines can occur (e.g. the script's ok_result printed, then a post-script
// step like save=true failing inside the same wrapper). An error marker
// always wins: success-looking output must never mask a real failure —
// silent-loss bugs like I1/I4 are exactly what this guards against.
// `marker` defaults to RESULT_MARKER (used by the live bridge's captured lines);
// batch process/worker executions pass a per-job random marker so a script's own
// print("__MCP_RESULT__...") cannot forge or preempt a result (B52).
export function parseResult(stdout: string, marker: string = RESULT_MARKER): ScriptResult {
  const parsed: { ok?: boolean; error?: unknown; data?: unknown }[] = [];
  let parseError: string | undefined;
  for (const line of stdout.split("\n")) {
    const trimmed = line.trimStart();
    if (!trimmed.startsWith(marker)) continue;
    const payload = trimmed.slice(marker.length).trim();
    try {
      parsed.push(JSON.parse(payload));
    } catch {
      parseError ??= `Failed to parse result JSON: ${payload.slice(0, 200)}`;
    }
  }
  if (!parsed.length) {
    return parseError ? { ok: false, error: parseError } : { ok: true, data: { stdout: stdout.trim() } };
  }
  const failure = parsed.find((obj) => obj && obj.ok === false);
  if (failure || parseError) {
    return { ok: false, error: String(failure?.error ?? parseError), stdout };
  }
  const first = parsed[0];
  return { ok: true, data: (first as Record<string, unknown>), stdout };
}