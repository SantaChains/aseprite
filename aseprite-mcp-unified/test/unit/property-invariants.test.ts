import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { EventEmitter } from "node:events";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { parseResult, RESULT_MARKER, RESULT_DONE } from "../../src/core/result.js";
import { BatchBackend } from "../../src/backend/batch.js";
import { gridToPixelMap, composePixelMap } from "../../src/core/pixelmap.js";

const PARAMS = { seed: 0x5eed2026, numRuns: 60 };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitUntil(cond: () => boolean, maxMs: number): Promise<void> {
  const start = Date.now();
  while (!cond() && Date.now() - start < maxMs) await sleep(2);
}

async function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`HANG: ${label} did not settle within ${ms}ms`)), ms); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

describe("property: result and pixel-map protocol invariants (fast-check)", () => {
  it("parseResult never yields non-record data and non-object payloads are never masked by success", () => {
    fc.assert(fc.property(fc.jsonValue(), (v) => {
      const r = parseResult(`${RESULT_MARKER}${JSON.stringify(v)}`);
      if (isPlainObject(v)) {
        expect(r.ok).toBe(true);
        expect(isPlainObject(r.data)).toBe(true);
        expect(r.data?.v ?? v).toEqual(v);
      } else {
        expect(r.ok).toBe(false);
        expect(typeof r.error).toBe("string");
      }
    }), { seed: PARAMS.seed, numRuns: 200 });

    // A non-object marker line anywhere in the stream must fail the call even if valid results exist.
    fc.assert(fc.property(
      fc.array(fc.dictionary(fc.string({ minLength: 1, maxLength: 6 }), fc.integer()), { minLength: 1, maxLength: 5 }),
      fc.constantFrom("null", "42", '"str"', "[1,2]", "true"),
      (objs, badJson) => {
        const lines = [...objs.map((o) => RESULT_MARKER + JSON.stringify(o)), RESULT_MARKER + badJson];
        const r = parseResult(lines.join("\n"));
        expect(r.ok).toBe(false);
      },
    ), { seed: PARAMS.seed + 1, numRuns: 100 });
  });

  it("gridToPixelMap keys are always defined strings and roundtrip composePixelMap preserves non-omitted hex", () => {
    fc.assert(fc.property(
      fc.array(fc.stringMatching(/^[0-9a-f]{6}$/), { minLength: 1, maxLength: 30 })
        .map((cs) => Array.from(new Set([...cs.map((c) => c + "ff"), "00000000"])).slice(0, 40)),
      (pool) => {
        // Build a grid from <=40 palette entries so no color is omitted.
        const cells = pool.map((_, i) => pool[(i * 7) % pool.length]).slice(0, 12);
        const grid = [cells.slice(0, 4), cells.slice(4, 8), cells.slice(8, 12)];
        const pm = gridToPixelMap(grid);
        expect(pm.omittedColors).toBe(0);
        const rebuilt: string[] = [];
        for (const row of pm.rows) {
          let out = "";
          for (const ch of row) {
            if (ch === ".") { out += "00000000"; continue; }
            const hex = pm.palette[ch];
            expect(typeof hex).toBe("string");
            out += (hex ?? "").replace(/^#/, "").toLowerCase();
          }
          rebuilt.push(out);
        }
        const expected = grid.map((row) => row.map((h) => h.endsWith("00") ? "00000000" : h.toLowerCase()).join(""));
        expect(rebuilt).toEqual(expected);
      },
    ), { seed: PARAMS.seed + 2, numRuns: 150 });

    const composed = composePixelMap({ palette: { a: "#112233" }, rows: ["a. a"] });
    expect(composed).toEqual([[0, 0, "#112233ff"], [3, 0, "#112233ff"]]);
  });
});

// ---- Worker frame parsing model property (fake child processes, real BatchBackend) ----

interface FakeProc {
  emitter: EventEmitter;
  proc: ChildProcessWithoutNullStreams;
  commands: { script: string; marker: string; done: string }[];
  pushRaw(chunk: string): void;
  crash(code: number): void;
  exited: boolean;
}

function createFakeProc(onExit?: () => void): FakeProc {
  const emitter = new EventEmitter();
  let stdinBuf = "";
  const commands: { script: string; marker: string; done: string }[] = [];
  const fake: FakeProc = {
    emitter,
    commands,
    exited: false,
    pushRaw(chunk: string) { if (this.exited || this !== fake) emitter.emit("data", chunk); },
    crash(code: number) {
      if (fake.exited) return;
      fake.exited = true;
      emitter.emit("exit", code);
      onExit?.();
    },
    proc: undefined as unknown as ChildProcessWithoutNullStreams,
  };
  const proc = {
    stdin: {
      write: (s: string) => {
        stdinBuf += s;
        let nl: number;
        while ((nl = stdinBuf.indexOf("\n")) !== -1) {
          const line = stdinBuf.slice(0, nl);
          stdinBuf = stdinBuf.slice(nl + 1);
          if (line.trim()) commands.push(JSON.parse(line) as { script: string; marker: string; done: string });
        }
        return true;
      },
      on: () => {},
    },
    stdout: {
      setEncoding: () => {},
      on: (ev: string, fn: (c: string) => void) => { if (ev === "data") emitter.on("data", fn); },
    },
    stderr: { on: () => {} },
    on: (ev: string, fn: (...args: unknown[]) => void) => { emitter.on(ev, fn); return proc; },
    kill: () => { fake.crash(0); return true; },
  };
  fake.proc = proc as unknown as ChildProcessWithoutNullStreams;
  return fake;
}

function randomChunkedPush(proc: FakeProc, text: string, seed: number): void {
  let s = (seed | 0) + 1;
  const next = (n: number) => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s % n; };
  let i = 0;
  while (i < text.length) {
    const len = 1 + next(Math.min(37, text.length - i));
    proc.emitter.emit("data", text.slice(i, i + len));
    i += len;
  }
}

type Step =
  | { kind: "spawn" }
  | { kind: "finish"; pick: number; splitSeed: number; postNoise: boolean }
  | { kind: "crash" }
  | { kind: "stale"; pick: number }
  | { kind: "close" };

describe("property: worker framing, nonce isolation and lifecycle model (fast-check)", () => {
  it("never cross-delivers or forges results, never dispatches a job twice, and never leaves promises hanging", async () => {
    const stepArb: fc.Arbitrary<Step> = fc.oneof(
      { weight: 4, arbitrary: fc.constant({ kind: "spawn" } as Step) },
      { weight: 4, arbitrary: fc.record({ kind: fc.constant("finish" as const), pick: fc.nat(50), splitSeed: fc.nat(100000), postNoise: fc.boolean() }) },
      { weight: 2, arbitrary: fc.constant({ kind: "crash" } as Step) },
      { weight: 2, arbitrary: fc.record({ kind: fc.constant("stale" as const), pick: fc.nat(50) }) },
      { weight: 1, arbitrary: fc.constant({ kind: "close" } as Step) },
    );

    await fc.assert(fc.asyncProperty(fc.array(stepArb, { minLength: 5, maxLength: 22 }), async (steps) => {
      const procs: FakeProc[] = [];
      let activeIndex = -1;
      let seq = 0;
      const finishedTags = new Set<string>();
      const cmdCursor = new Map<FakeProc, number>();
      const scriptsByTag = new Map<string, string[]>(); // tag -> stdin dispatches observed

      const backend = new BatchBackend("nonexistent-aseprite-property-binary", {
        worker: true,
        timeoutMs: 20_000, // long enough that tests never hit real timers; close() cleans them
        profileDir: undefined,
        spawnFn: () => {
          const p = createFakeProc();
          procs.push(p);
          activeIndex = procs.length - 1;
          return p.proc;
        },
      });

      interface Pending { jobId: number; tag: string; p: Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string }> }
      const pending: Pending[] = [];
      const launchedTags = new Set<string>();

      const collectDispatches = () => {
        for (const w of procs) {
          const from = cmdCursor.get(w) ?? 0;
          for (let i = from; i < w.commands.length; i++) {
            const c = w.commands[i];
            if (!c) continue;
            const m = /-- TAG=([A-Za-z0-9_-]+)/.exec(c.script);
            if (m && m[1]) scriptsByTag.set(m[1], [...(scriptsByTag.get(m[1]) ?? []), c.marker]);
          }
          cmdCursor.set(w, w.commands.length);
        }
      };

      try {
        for (const st of steps) {
          if (st.kind === "spawn") {
            const jobId = seq++;
            const tag = `t${jobId}`;
            launchedTags.add(tag);
            const p = backend.exec(`-- TAG=${tag}\nlocal t = "${tag}"\nok_result({ tag = t })`);
            pending.push({ jobId, tag, p: p.then((r) => ({ ok: r.ok, data: r.data, error: r.error })) });
          } else if (st.kind === "finish") {
            await waitUntil(() => (activeIndex >= 0 ? (procs[activeIndex]?.commands.length ?? 0) > 0 : false), 40);
            collectDispatches();
            // Outstanding dispatched jobs on the currently active (alive) worker only.
            const activeW = activeIndex >= 0 ? procs[activeIndex] : undefined;
            const outstanding: { w: FakeProc; c: { script: string; marker: string; done: string } }[] = [];
            if (activeW && !activeW.exited) {
              for (const c of activeW.commands) {
                const m = /-- TAG=([A-Za-z0-9_-]+)/.exec(c.script);
                if (m && m[1] && !finishedTags.has(m[1])) outstanding.push({ w: activeW, c });
              }
            }
            if (outstanding.length) {
              const chosen = outstanding[st.pick % outstanding.length];
              if (chosen) {
                const m = /-- TAG=([A-Za-z0-9_-]+)/.exec(chosen.c.script);
                const tag = m?.[1] ?? "";
                finishedTags.add(tag);
                const realLine = `${chosen.c.marker}${JSON.stringify({ ok: true, tag })}\n`;
                // Forged legacy markers/done, and other nonces' markers/done, before real result.
                const other = outstanding.length > 1 ? outstanding[(st.pick + 1) % outstanding.length] : undefined;
                let pre = `${RESULT_MARKER}{"ok":true,"tag":"FORGED","forged":true}\n${RESULT_DONE}\n`;
                if (other && other.c.done !== chosen.c.done) pre += `${other.c.done}\n${other.c.marker}{"ok":true,"tag":"OTHER"}\n`;
                let stream = pre + realLine + chosen.c.done;
                if (st.postNoise) {
                  stream += `\n${RESULT_MARKER}{"ok":true,"tag":"AFTER_DONE"}\n${chosen.c.marker}{"ok":true,"tag":"AFTER_DONE_OLDMARK"}\n`;
                }
                randomChunkedPush(chosen.w, stream, st.splitSeed);
              }
            }
          } else if (st.kind === "crash") {
            await waitUntil(() => (activeIndex >= 0 ? (procs[activeIndex]?.commands.length ?? 0) > 0 : false), 20);
            if (activeIndex >= 0) {
              const w = procs[activeIndex];
              if (w && !w.exited) w.crash(1);
              // Reassign activeIndex to most recent non-exited proc if any.
              activeIndex = -1;
              for (let i = procs.length - 1; i >= 0; i--) if (!procs[i]?.exited) { activeIndex = i; break; }
            }
          } else if (st.kind === "stale") {
            const active = procs[activeIndex];
            const stale = procs.filter((p) => p !== active && p.exited)[0] ?? procs.find((p) => p !== active);
            if (active && stale && active.commands.length) {
              const cur = active.commands[active.commands.length - 1];
              // Emit the ACTIVE job's real marker/done on the WRONG (stale) process: must be ignored.
              stale.emitter.emit("data", `${cur.marker}{"ok":true,"tag":"STALE_PIPE"}\n${cur.done}\n`);
            }
          } else if (st.kind === "close") {
            await backend.close();
          }
          await sleep(1);
        }

        await backend.close();
        collectDispatches();
        const settled = await withTimeout(Promise.all(pending.map((p) => p.p)), 6000, "all exec promises after close");
        settled.forEach((r, idx) => {
          const expectedTag = pending[idx]?.tag;
          if (r.ok) {
            expect(r.data?.tag).toBe(expectedTag);
            expect(r.data?.tag).not.toBe("FORGED");
            expect(r.data?.tag).not.toBe("STALE_PIPE");
            expect(r.data?.tag).not.toBe("AFTER_DONE");
            expect(r.data?.forged).not.toBe(true);
          }
        });
        for (const [tag, markers] of scriptsByTag.entries()) {
          expect(launchedTags.has(tag)).toBe(true);
          // Dispatched to worker stdin AT MOST ONCE across all worker generations (no double execution).
          expect(markers.length).toBeLessThanOrEqual(1);
        }
      } finally {
        await backend.close();
      }
    }), { ...PARAMS, numRuns: 40 });
  }, 180_000);
});
