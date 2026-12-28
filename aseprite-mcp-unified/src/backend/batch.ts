// Headless batch backend. Two execution modes share one script generator:
//  - process: spawn `aseprite -b --script tmp.lua` per call (reliable fallback)
//  - worker:  one persistent `aseprite -b --script worker.lua` fed JSON commands
//             over stdin (eliminates per-call cold start). Validated on 1.3.18.
// execFile argument arrays only — never a shell string (avoids ts-mcp injection).

import { execFile, spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from "node:child_process";
import { writeFile, unlink, mkdtemp, rm } from "node:fs/promises";
import { mkdirSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { RESULT_MARKER, RESULT_DONE, parseResult, type ScriptResult } from "../core/result.js";
import { logDebug } from "../core/security.js";
import { innerScript, wrapScript, WORKER_SCRIPT } from "../lua/snippets.js";
import { CAP, type Backend } from "./types.js";

export interface BatchOptions {
  worker?: boolean;
  timeoutMs?: number;
  /** Injectable spawn for unit tests (fake worker process). */
  spawnFn?: typeof spawn;
  /** Isolated user profile dir for headless children (ASEPRITE_USER_FOLDER). */
  profileDir?: string;
}

interface Job {
  script: string;
  lines: string[];
  resolve: (r: ScriptResult) => void;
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
  private readonly spawnFn: typeof spawn;
  private readonly profileDir: string;

  private worker: ChildProcessWithoutNullStreams | null = null;
  private inFlight: ChildProcess | null = null;
  private workerScriptPath: string | null = null;
  private queue: Job[] = [];
  private current: Job | null = null;
  private buf = "";
  private closed = false;

  constructor(asepritePath: string, opts: BatchOptions = {}) {
    this.aseprite = asepritePath;
    this.useWorker = opts.worker ?? true;
    this.timeoutMs = opts.timeoutMs ?? 60000;
    this.spawnFn = opts.spawnFn ?? spawn;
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

  async exec(body: string, _opts?: import("./types.js").ExecOpts): Promise<ScriptResult> {
    if (this.closed) return { ok: false, error: "backend closed" };
    if (this.useWorker) {
      try {
        return await this.execWorker(innerScript(body));
      } catch (err) {
        const e = err as Error & { preDispatch?: boolean };
        // Only jobs proven never dispatched to the worker may be replayed in a
        // fresh process. Replaying an in-flight mutating script after an
        // ambiguous failure duplicates add_frame/add_layer writes on disk.
        if (!e.preDispatch) {
          return { ok: false, error: `${e.message} (refusing automatic process replay of a dispatched job to avoid duplicate edits)` };
        }
        logDebug(`worker pre-dispatch failure (${e.message}); falling back to process`);
        this.teardownWorker();
      }
    }
    return this.execProcess(wrapScript(body));
  }

  // ---- per-call process mode ----------------------------------------------

  private async execProcess(script: string): Promise<ScriptResult> {
    const tmp = join(tmpdir(), `aseprite-mcp-${randomUUID()}.lua`);
    try {
      await writeFile(tmp, script, "utf-8");
      const { stdout } = await this.run([...["-b"], "--script", tmp]);
      return parseResult(stdout);
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    } finally {
      await unlink(tmp).catch(() => {});
    }
  }

  private run(args: string[]): Promise<{ stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const child = execFile(this.aseprite, args, { timeout: this.timeoutMs, maxBuffer: 64 * 1024 * 1024, env: this.childEnv() }, (err, stdout, stderr) => {
        this.inFlight = null;
        if (err && !stdout.includes(RESULT_MARKER)) return reject(new Error(`${err.message}\n${stderr}`.trim()));
        resolve({ stdout: stdout ?? "", stderr: stderr ?? "" });
      });
      // Tracked so close() can terminate a long export instead of orphaning it.
      this.inFlight = child;
    });
  }

  async cli(args: string[]): Promise<{ stdout: string; stderr: string }> {
    return this.run(args);
  }

  // ---- persistent worker mode ---------------------------------------------

  private async ensureWorker(): Promise<void> {
    if (this.worker) return;
    const dir = await mkdtemp(join(tmpdir(), "aseprite-mcp-worker-"));
    this.workerScriptPath = join(dir, "worker.lua");
    await writeFile(this.workerScriptPath, WORKER_SCRIPT, "utf-8");
    const child = this.spawnFn(this.aseprite, ["-b", "--script", this.workerScriptPath], {
      stdio: ["pipe", "pipe", "pipe"],
      env: this.childEnv(),
    }) as ChildProcessWithoutNullStreams;
    this.worker = child;
    this.buf = "";
    // A worker crash mid-write emits EPIPE on stdin; without a listener that
    // surfaces as an uncaught 'error' event and kills the whole MCP process.
    child.stdin.on("error", (err) => logDebug(`worker stdin: ${err.message}`));
    child.stdout.setEncoding("utf-8");
    child.stdout.on("data", (chunk: string) => this.onData(chunk));
    child.stderr.on("data", (d: Buffer) => logDebug(`worker stderr: ${d.toString().slice(0, 300)}`));
    child.on("exit", (code) => {
      logDebug(`worker exited (${code})`);
      // Drop the worker first: failCurrent pumps the next queued job, which
      // must not be written into a dead worker's stdin.
      this.worker = null;
      this.failCurrent(`worker exited (${code})`);
    });
    child.on("error", (err) => {
      this.worker = null;
      this.failCurrent(`worker error: ${err.message}`);
    });
  }

  private onData(chunk: string): void {
    this.buf += chunk;
    let nl: number;
    while ((nl = this.buf.indexOf("\n")) !== -1) {
      const line = this.buf.slice(0, nl).trim();
      this.buf = this.buf.slice(nl + 1);
      if (!this.current) continue;
      // Marker lines are buffered; the job resolves only on the DONE sentinel
      // the worker prints after the op fully finishes. Resolving on the first
      // marker raced with post-result side effects (save=true tail) and let
      // the next queued op run concurrently with a still-executing op.
      if (line === RESULT_DONE) {
        const job = this.current;
        this.current = null;
        clearTimeout(job.timer);
        job.resolve(parseResult(job.lines.join("\n")));
        this.pump();
      } else if (line.startsWith(RESULT_MARKER)) {
        this.current.lines.push(line);
      }
    }
  }

  private execWorker(script: string): Promise<ScriptResult> {
    return new Promise<ScriptResult>((resolve, reject) => {
      // job is declared before the timer so the callback never touches a TDZ binding.
      const job: Job = { script, lines: [], resolve, timer: undefined as unknown as NodeJS.Timeout };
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
    if (this.current || !this.worker || this.queue.length === 0) return;
    const job = this.queue.shift()!;
    this.current = job;
    job.dispatched = true;
    this.worker.stdin.write(JSON.stringify({ script: job.script }) + "\n");
  }

  private failCurrent(reason: string): void {
    if (this.current) {
      const job = this.current;
      this.current = null;
      clearTimeout(job.timer);
      job.resolve({ ok: false, error: reason });
      this.pump();
    }
  }

  private teardownWorker(): void {
    if (this.worker) {
      this.worker.kill();
      this.worker = null;
    }
    if (this.workerScriptPath) {
      const dir = join(this.workerScriptPath, "..");
      rm(dir, { recursive: true, force: true }).catch(() => {});
      this.workerScriptPath = null;
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    this.teardownWorker();
    this.inFlight?.kill();
    this.inFlight = null;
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