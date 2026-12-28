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
function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function parseResult(stdout: string, marker: string = RESULT_MARKER): ScriptResult {
  const parsed: Record<string, unknown>[] = [];
  let parseError: string | undefined;
  for (const line of stdout.split("\n")) {
    const trimmed = line.trimStart();
    if (!trimmed.startsWith(marker)) continue;
    const payload = trimmed.slice(marker.length).trim();
    try {
      const v: unknown = JSON.parse(payload);
      if (isRecord(v)) parsed.push(v);
      else parseError ??= `Result payload is not a JSON object: ${payload.slice(0, 120)}`;
    } catch {
      parseError ??= `Failed to parse result JSON: ${payload.slice(0, 200)}`;
    }
  }
  if (!parsed.length) {
    return parseError ? { ok: false, error: parseError } : { ok: true, data: { stdout: stdout.trim() } };
  }
  const failure = parsed.find((obj) => obj.ok === false);
  if (failure || parseError) {
    return { ok: false, error: String(failure?.error ?? parseError), stdout };
  }
  const first = parsed[0] ?? {};
  return { ok: true, data: first, stdout };
}

// Map a Lua chunk error (which counts lines including the shared PRELUDE) back
// to the tool body line, attaching the failing source line and inner body callers.
// Returns non-script errors (timeouts, LIVE_NOT_CONNECTED, etc.) unchanged.
export function mapLuaError(rawError: string, body: string, bodyStartLine: number): string {
  if (!rawError || !body || !Number.isFinite(bodyStartLine)) return rawError;
  const lines = body.split(/\r?\n/);
  const fmt = (bodyLine: number, chunkLine: number | null, msgText: string): string => {
    if (bodyLine < 1 || bodyLine > lines.length) return rawError;
    const src = (lines[bodyLine - 1] ?? "").trim();
    let out = `body line ${bodyLine}${chunkLine ? ` (chunk line ${chunkLine})` : ""}: ${msgText}`;
    if (src) out += `\n  > ${src.length > 160 ? src.slice(0, 157) + "..." : src}`;
    const callers: number[] = [];
    for (const m of rawError.matchAll(/:(\d+):\s+in\s/g)) {
      const bl = Number(m[1]) - bodyStartLine + 1;
      if (bl >= 1 && bl <= lines.length && bl !== bodyLine && !callers.includes(bl)) callers.push(bl);
    }
    if (callers.length) out += `\n  called from body line(s): ${callers.slice(0, 4).join(", ")}`;
    return out;
  };

  const mLive = /^mcp body line (\d+):\s*([^\n]*)/m.exec(rawError);
  if (mLive) return fmt(Number(mLive[1]), null, (mLive[2] ?? "").trim());

  const firstLine = rawError.split("\n", 1)[0] ?? "";
  const hm = /^([^\n]+?):(\d+):\s*([\s\S]*)$/.exec(firstLine);
  const msgText = (hm ? hm[3] ?? "" : firstLine).trim();
  for (const m of rawError.matchAll(/:(\d+):/g)) {
    const ln = Number(m[1]);
    if (ln >= bodyStartLine && ln < bodyStartLine + lines.length) {
      return fmt(ln - bodyStartLine + 1, ln, msgText);
    }
  }
  return rawError;
}