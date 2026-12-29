// Headless batch backend. Two execution modes share one script generator:
//  - process: spawn `aseprite -b --script tmp.lua` per call (reliable fallback)
//  - worker:  one persistent `aseprite -b --script worker.lua` fed JSON commands
//             over stdin (eliminates per-call cold start). Validated on 1.3.18.
// execFile argument arrays only — never a shell string (avoids ts-mcp injection).

import { execFile, spawn, type ChildProcess, type ChildProcessWithoutNullStreams, type SpawnOptions } from "node:child_process";
import { writeFile, unlink, mkdtemp, rm } from "node:fs/promises";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { RESULT_MARKER, parseResult, mapLuaError, type ScriptResult } from "../core/result.js";
import { logDebug } from "../core/security.js";
import { INNER_BODY_START_LINE, innerScript, PROCESS_BODY_START_LINE, wrapScript, WORKER_SCRIPT } from "../lua/snippets.js";
import { CAP, type Backend, type ExecOpts } from "./types.js";

export type SpawnLike = (command: string, args: readonly string[], options?: SpawnOptions) => ChildProcessWithoutNullStreams;

export interface BatchOptions {
  worker?: boolean;
  timeoutMs?: number;
  /** Injectable spawn for unit tests (fake worker process). Non-overloaded minimal signature. */
  spawnFn?: SpawnLike;
  /** Isolated user profile dir for headless children (ASEPRITE_USER_FOLDER). */
  profileDir?: string;
}

function newMarker(prefix: string): string {
  return `${prefix}${randomUUID().replace(/-/g, "")}__`;
}

interface Job {
  script: string;
  marker: string;
  done: string;
  lines: string[];
  resolve: (r: ScriptResult) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
  // Set true in pump() right when handed to the worker's stdin. Used to decide
  // whether a failure is safe to replay in a fresh process without double-execution.
  dispatched?: boolean;
}

export class BatchBackend implements Backend {
  readonly kind = "batch" as const;
  readonly capabilities = new Set<string>([CAP.draw, CAP.export, CAP.inspect]);
  private readonly aseprite: string;
  private readonly useWorker: boolean;
  private readonly timeoutMs: number;
  private readonly spawnFn: SpawnLike;
  private readonly profileDir: string;

  private worker: ChildProcessWithoutNullStreams | null = null;
  private workerInit: Promise<void> | null = null;
  private readonly inFlight = new Set<ChildProcess>();
  private workerScriptPath: string | null = null;
  private queue: Job[] = [];
  private current: Job | null = null;
  private buf = "";
  private closed = false;

  constructor(asepritePath: string, opts: BatchOptions = {}) {
    this.aseprite = asepritePath;
    this.useWorker = opts.worker ?? true;
    this.timeoutMs = opts.timeoutMs ?? 60000;
    this.spawnFn = opts.spawnFn ?? (spawn as SpawnLike);
    this.profileDir = opts.profileDir || process.env.ASEPRITE_MCP_HEADLESS_PROFILE
      || join(homedir(), ".aseprite-mcp-unified", "headless-profile");
  }

  // game-fx note: build-cli has no bin/aseprite.ini (not portable), so without
  // ASEPRITE_USER_FOLDER all headless workers write aseprite.ini, files/*.ini and
  // recovery sessions/ into the user's GUI AppData profile. Isolate them.
  private childEnv(): NodeJS.ProcessEnv {
    try { mkdirSync(this.profileDir, { recursive: true }); } catch { /* ignore */ }
    return { ...process.env, ASEPRITE_USER_FOLDER: this.profileDir };
  }

  // Opt-in failed-script dump (ASEPRITE_MCP_DUMP_LUA=1) so a failure can be
  // replayed directly with `aseprite -b --script <file>` outside MCP.
  private withDump(r: ScriptResult, body: string): ScriptResult {
    if (r.ok || !r.error || process.env.ASEPRITE_MCP_DUMP_LUA !== "1") return r;
    try {
      const p = join(tmpdir(), `aseprite-mcp-dump-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.lua`);
      writeFileSync(p, wrapScript(body, RESULT_MARKER), "utf-8");
      return { ...r, error: `${r.error}\n (script dump: ${p})` };
    } catch {
      return r;
    }
  }

  async exec(body: string, _opts?: ExecOpts): Promise<ScriptResult> {
    if (this.closed) return { ok: false, error: "backend closed" };
    if (this.useWorker) {
      try {
        const rw = await this.execWorker(body);
        return this.withDump(rw.ok || !rw.error ? rw : { ...rw, error: mapLuaError(rw.error, body, INNER_BODY_START_LINE) }, body);
      } catch (err) {
        const e = err as Error & { preDispatch?: boolean };
        // Only jobs proven never dispatched to the worker may be replayed in a
        // fresh process. Replaying an in-flight mutating script after an
        // ambiguous failure duplicates add_frame/add_layer writes on disk.
        if (!e.preDispatch) {
          return { ok: false, error: `${e.message} (refusing automatic process replay of a dispatched job to avoid duplicate edits)` };
        }
        // Do NOT kill this.worker here: a pre-dispatch failure can be a single
        // queued job timing out while the worker is healthy on another script.
        // Dead workers already cleared this.worker in their exit handler.
        logDebug(`worker pre-dispatch failure (${e.message}); falling back to process`);
      }
    }
    const marker = newMarker("__MCP_R_");
    const rp = await this.execProcess(wrapScript(body, marker), marker);
    return this.withDump(rp.ok || !rp.error ? rp : { ...rp, error: mapLuaError(rp.error, body, PROCESS_BODY_START_LINE) }, body);
  }

  // ---- per-call process mode ----------------------------------------------

  private async execProcess(script: string, marker: string): Promise<ScriptResult> {
    if (this.closed) return { ok: false, error: "backend closed" };
    const tmp = join(tmpdir(), `aseprite-mcp-${randomUUID()}.lua`);
    try {
      await writeFile(tmp, script, "utf-8");
      const { stdout } = await this.run(["-b", "--script", tmp], marker);
      return parseResult(stdout, marker);
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    } finally {
      await unlink(tmp).catch(() => {});
    }
  }

  private run(args: string[], marker: string = RESULT_MARKER): Promise<{ stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const child = execFile(this.aseprite, args, { timeout: this.timeoutMs, maxBuffer: 64 * 1024 * 1024, env: this.childEnv() }, (err, stdout, stderr) => {
        this.inFlight.delete(child);
        if (err && !(stdout ?? "").includes(marker)) return reject(new Error(`${err.message}\n${stderr}`.trim()));
        resolve({ stdout: stdout ?? "", stderr: stderr ?? "" });
      });
      // Tracked so close() can terminate long exports (multiple concurrent
      // CLI calls each keep their own handle instead of overwriting one slot).
      this.inFlight.add(child);
    });
  }

  async cli(args: string[]): Promise<{ stdout: string; stderr: string }> {
    return this.run(args);
  }

  // ---- persistent worker mode ---------------------------------------------

  private ensureWorker(): Promise<void> {
    if (this.worker) return Promise.resolve();
    // Single-flight initialization: concurrent exec() calls during mkdtemp /
    // writeFile must share ONE worker spawn instead of leaking extra processes.
    if (!this.workerInit) {
      this.workerInit = this.spawnWorker().finally(() => { this.workerInit = null; });
    }
    return this.workerInit;
  }

  private async spawnWorker(): Promise<void> {
    const dir = await mkdtemp(join(tmpdir(), "aseprite-mcp-worker-"));
    const scriptPath = join(dir, "worker.lua");
    try {
      await writeFile(scriptPath, WORKER_SCRIPT, "utf-8");
      if (this.closed) throw new Error("backend closed");
      const child = this.spawnFn(this.aseprite, ["-b", "--script", scriptPath], {
        stdio: ["pipe", "pipe", "pipe"],
        env: this.childEnv(),
      }) as ChildProcessWithoutNullStreams;
      this.worker = child;
      this.workerScriptPath = scriptPath;
      this.buf = "";
      // A worker crash mid-write emits EPIPE on stdin; without a listener that
      // surfaces as an uncaught 'error' event and kills the whole MCP process.
      child.stdin.on("error", (err) => logDebug(`worker stdin: ${err.message}`));
      child.stdout.setEncoding("utf-8");
      child.stdout.on("data", (chunk: string) => { if (this.worker === child) this.onData(chunk); });
      child.stderr.on("data", (d: Buffer) => logDebug(`worker stderr: ${d.toString().slice(0, 300)}`));
      child.on("exit", (code) => {
        logDebug(`worker exited (${code})`);
        if (this.worker !== child) return;
        // Drop the worker first so failCurrent never writes into a dead stdin.
        this.worker = null;
        this.disposeWorkerDir();
        this.failCurrent(`worker exited (${code})`);
      });
      child.on("error", (err) => {
        if (this.worker !== child) return;
        this.worker = null;
        this.disposeWorkerDir();
        this.failCurrent(`worker error: ${err.message}`);
      });
    } catch (err) {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
      throw err;
    }
  }

  private onData(chunk: string): void {
    this.buf += chunk;
    let nl: number;
    while ((nl = this.buf.indexOf("\n")) !== -1) {
      const line = this.buf.slice(0, nl).trim();
      this.buf = this.buf.slice(nl + 1);
      const cur = this.current;
      if (!cur) continue;
      // Only this job's random nonce marker/done lines are accepted: fixed strings
      // printed by user Lua (or left in stdout) cannot forge a result or end a job.
      if (line === cur.done) {
        this.current = null;
        clearTimeout(cur.timer);
        cur.resolve(parseResult(cur.lines.join("\n"), cur.marker));
        this.pump();
      } else if (line.startsWith(cur.marker)) {
        cur.lines.push(line);
      }
    }
  }

  private execWorker(body: string): Promise<ScriptResult> {
    return new Promise<ScriptResult>((resolve, reject) => {
      const nonce = randomUUID().replace(/-/g, "");
      const marker = `__MCP_R_${nonce}__`;
      const done = `__MCP_D_${nonce}__`;
      const script = innerScript(body, marker);
      // job is declared before the timer so the callback never touches a TDZ binding.
      const job: Job = { script, marker, done, lines: [], resolve, reject, timer: undefined as unknown as NodeJS.Timeout };
      job.timer = setTimeout(() => {
        clearTimeout(job.timer);
        // A queued (not yet started) job timing out only means the caller gave
        // up waiting — the worker itself may be healthy on another op. Tear it
        // down only when the timed-out job is the one being executed.
        const i = this.queue.indexOf(job);
        if (i !== -1) {
          this.queue.splice(i, 1);
          reject(Object.assign(new Error(`timeout after ${this.timeoutMs}ms (still queued)`), { preDispatch: true }));
          return;
        }
        if (this.current === job) {
          // Detach current WITHOUT failCurrent pumping the next queued job into
          // the worker we are about to kill. Never replay a dispatched job.
          this.current = null;
          clearTimeout(job.timer);
          this.teardownWorker();
          reject(Object.assign(new Error(`worker timeout after ${this.timeoutMs}ms`), { preDispatch: false }));
        }
        // else: already settled via DONE/failCurrent — nothing to do.
      }, this.timeoutMs);
      this.queue.push(job);
      this.ensureWorker().then(() => this.pump()).catch((err) => {
        clearTimeout(job.timer);
        const i = this.queue.indexOf(job);
        if (i !== -1) this.queue.splice(i, 1);
        const preDispatch = !job.dispatched;
        reject(Object.assign(err instanceof Error ? err : new Error(String(err)), { preDispatch }));
      });
    });
  }

  private pump(): void {
    if (this.closed || this.current || !this.worker || this.queue.length === 0) return;
    const job = this.queue.shift()!;
    this.current = job;
    job.dispatched = true;
    this.worker.stdin.write(JSON.stringify({ script: job.script, marker: job.marker, done: job.done }) + "\n");
  }

  private failCurrent(reason: string): void {
    if (this.current) {
      const job = this.current;
      this.current = null;
      clearTimeout(job.timer);
      job.resolve({ ok: false, error: reason });
    }
    // Queued jobs were never dispatched to the dead worker. Settle them now
    // (instead of stranding them in this.queue until each per-job timeout
    // fires) and mark them pre-dispatch so exec()'s documented process replay
    // re-runs them on a fresh worker — the same treatment the spawn-failure
    // path gives never-dispatched jobs.
    for (const job of this.queue) {
      clearTimeout(job.timer);
      job.reject(Object.assign(new Error(`${reason} (queued, not executed)`), { preDispatch: true }));
    }
    this.queue = [];
  }

  // Remove the dead worker's temp dir. teardownWorker covers kill/close paths;
  // the exit/error handlers call this for natural crashes so mkdtemp dirs
  // (holding worker.lua) don't leak in tmpdir on every crash.
  private disposeWorkerDir(): void {
    const script = this.workerScriptPath;
    this.workerScriptPath = null;
    if (script) {
      rm(dirname(script), { recursive: true, force: true }).catch(() => {});
    }
  }

  private teardownWorker(): void {
    const child = this.worker;
    this.worker = null;
    if (child) child.kill();
    if (this.workerScriptPath) {
      const dir = dirname(this.workerScriptPath);
      rm(dir, { recursive: true, force: true }).catch(() => {});
      this.workerScriptPath = null;
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    this.teardownWorker();
    for (const child of this.inFlight) child.kill();
    this.inFlight.clear();
    for (const j of this.queue) {
      clearTimeout(j.timer);
      j.resolve({ ok: false, error: "backend closed" });
    }
    this.queue = [];
    // The executing job also gets settled — otherwise its caller hangs until
    // the per-call timeout fires after close().
    this.failCurrent("backend closed");
  }
}