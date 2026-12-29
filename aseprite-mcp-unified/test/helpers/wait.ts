// Poll a condition instead of sleeping a fixed duration, so async settle tests
// stay deterministic on slow or loaded machines.
export async function waitFor(
  cond: () => boolean,
  opts: { timeoutMs?: number; intervalMs?: number; label?: string } = {},
): Promise<void> {
  const timeoutMs = opts.timeoutMs ?? 3000;
  const intervalMs = opts.intervalMs ?? 10;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (cond()) return;
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${opts.label ?? "condition"}`);
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}
