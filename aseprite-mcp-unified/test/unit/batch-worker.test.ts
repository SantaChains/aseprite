import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EventEmitter } from "node:events";
import { BatchBackend } from "../../src/backend/batch.js";
import { innerScript, wrapScript } from "../../src/lua/snippets.js";
import { RESULT_MARKER, RESULT_DONE } from "../../src/core/result.js";
import type { ScriptResult } from "../../src/core/result.js";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { waitFor } from "../helpers/wait.js";

// Worker-mode unit tests without a real Aseprite: a fake child process whose
// stdout emits RESULT_MARKER lines followed by a RESULT_DONE sentinel, like
// the real worker.lua does (the job resolves on DONE, never on the marker).

interface FakeWorker extends ChildProcessWithoutNullStreams {
  reply(line: string): void;
  crash(): void;
}

function replyCurrent(worker: FakeWorker, payload: Record<string, unknown>): void {
  const writes = writesOf(worker);
  const last = JSON.parse(writes[writes.length - 1]) as { marker: string; done: string };
  worker.reply(`${last.marker}${JSON.stringify(payload)}`);
  worker.reply(last.done);
}

function makeFakeWorker(): FakeWorker {
  const child = new EventEmitter() as FakeWorker;
  const stdinWrites: string[] = [];
  (child as unknown as { stdin: object }).stdin = {
    write: (s: string) => { stdinWrites.push(s); return true; },
    on: () => {},
  };
  (child as unknown as { stdout: object }).stdout = {
    setEncoding: () => {},
    on: (_: string, fn: (c: string) => void) => { child.reply = (line) => fn(line + "\n"); },
  };
  (child as unknown as { stderr: object }).stderr = { on: () => {} };
  child.kill = () => {
    child.emit("exit", 1);
    return true;
  };
  child.crash = () => { child.emit("exit", 1); };
  Object.defineProperty(child, "stdinWrites", { get: () => stdinWrites });
  return child;
}

function writesOf(worker: FakeWorker): string[] {
  return (worker as unknown as { stdinWrites: string[] }).stdinWrites;
}

describe("batch worker mode", () => {
  let worker: FakeWorker;
  let spawnCalls = 0;

  beforeEach(() => {
    worker = makeFakeWorker();
    spawnCalls = 0;
  });

  afterEach(async () => {
    // nothing persistent; backend closed per test
  });

  function backendWith(timeoutMs = 2000): BatchBackend {
    return new BatchBackend("fake-aseprite", {
      worker: true,
      timeoutMs,
      spawnFn: () => {
        spawnCalls++;
        return worker;
      },
    });
  }

  it("routes exec through the worker and resolves structured results", async () => {
    const backend = backendWith();
    const pending = backend.exec(`ok_result({ value = 42 })`);
    await waitFor(() => writesOf(worker).length >= 1, { label: "job dispatch" });
    expect(spawnCalls).toBe(1);
    const writes = writesOf(worker);
    expect(writes).toHaveLength(1);
    expect(JSON.parse(writes[0]).script).toContain("ok_result({ value = 42 })");
    replyCurrent(worker, { ok: true, value: 42 });
    const r: ScriptResult = await pending;
    expect(r.ok).toBe(true);
    expect(r.data?.value).toBe(42);
    await backend.close();
  });

  it("serializes concurrent execs one at a time", async () => {
    const backend = backendWith();
    const results: number[] = [];
    const p1 = backend.exec(`ok_result({ n = 1 })`).then((r) => { results.push(r.data!.n as number); return r; });
    const p2 = backend.exec(`ok_result({ n = 2 })`).then((r) => { results.push(r.data!.n as number); return r; });
    await waitFor(() => writesOf(worker).length >= 1, { label: "first dispatch" });
    expect(writesOf(worker)).toHaveLength(1);
    replyCurrent(worker, { ok: true, n: 1 });
    await waitFor(() => writesOf(worker).length >= 2, { label: "second dispatch" });
    expect(writesOf(worker)).toHaveLength(2);
    replyCurrent(worker, { ok: true, n: 2 });
    const [a, b] = await Promise.all([p1, p2]);
    expect(results).toEqual([1, 2]);
    expect(a.ok && b.ok).toBe(true);
    await backend.close();
  });

  it("times out a stuck worker and falls back to process mode", async () => {
    const backend = new BatchBackend("nonexistent-aseprite-binary", {
      worker: true,
      timeoutMs: 120,
      spawnFn: () => {
        spawnCalls++;
        return worker;
      },
    });
    const r = await backend.exec(`ok_result({ n = 1 })`);
    // timeout -> worker torn down -> process fallback fails (no binary) -> structured failure
    expect(r.ok).toBe(false);
    expect(String(r.error)).toMatch(/timeout|spawn|ENOENT|nonexistent/i);
    expect(spawnCalls).toBe(1);
    await backend.close();
  });

  it("fails the in-flight job when the worker crashes, next exec spawns a fresh worker", async () => {
    let currentWorker = worker;
    const backend = new BatchBackend("fake-aseprite", {
      worker: true,
      timeoutMs: 3000,
      spawnFn: () => {
        spawnCalls++;
        if (spawnCalls > 1) { currentWorker = makeFakeWorker(); worker = currentWorker; }
        return currentWorker;
      },
    });
    const p1 = backend.exec(`ok_result({ n = 1 })`);
    await waitFor(() => writesOf(currentWorker).length >= 1, { label: "dispatched job before crash" });
    currentWorker.crash();
    const r1 = await p1;
    expect(r1.ok).toBe(false);
    expect(String(r1.error)).toMatch(/worker exited/);
    const p2 = backend.exec(`ok_result({ n = 2 })`);
    const crashedWorker = currentWorker;
    await waitFor(() => currentWorker !== crashedWorker && writesOf(currentWorker).length >= 1, { label: "fresh worker dispatch" });
    replyCurrent(currentWorker, { ok: true, n: 2 });
    const r2 = await p2;
    expect(r2.ok).toBe(true);
    expect(r2.data?.n).toBe(2);
    await backend.close();
  });

  it("ignores spoofed legacy/wrong-nonce marker and DONE lines until the job's own sentinels arrive (B52)", async () => {
    const backend = backendWith();
    let settled = false;
    const p1 = backend.exec(`ok_result({ n = 1 })`).then((r) => { settled = true; return r; });
    await waitFor(() => writesOf(worker).length >= 1, { label: "job dispatch" });
    const writes = writesOf(worker);
    expect(writes).toHaveLength(1);
    const cmd1 = JSON.parse(writes[0]) as { marker: string; done: string };
    // Fixed-string spoofing (what used to end the job early and steal job 2's result).
    worker.reply(`${RESULT_MARKER}{"ok":true,"forged":true}`);
    worker.reply(RESULT_DONE);
    worker.reply(`${RESULT_MARKER}{"ok":false,"error":"spoof error"}`);
    // Wrong random nonce from an older/later job.
    worker.reply(`__MCP_R_${"0".repeat(32)}__{"ok":true,"n":999}`);
    worker.reply(`__MCP_D_${"0".repeat(32)}__`);
    await new Promise((r) => setTimeout(r, 40));
    expect(settled).toBe(false);
    expect(writes).toHaveLength(1);
    // Real sentinels arrive -> resolves with real payload only (forged ok lines never matched).
    replyCurrent(worker, { ok: true, n: 1 });
    const r1 = await p1;
    expect(r1.ok && r1.data?.n === 1).toBe(true);
    expect(cmd1.marker).not.toBe(RESULT_MARKER);
    await backend.close();
  });

  it("rejects queued jobs on close", async () => {
    const backend = backendWith();
    const p1 = backend.exec(`ok_result({ n = 1 })`);
    const p2 = backend.exec(`ok_result({ n = 2 })`);
    await waitFor(() => writesOf(worker).length >= 1, { label: "first job in flight before close" });
    await backend.close();
    const r2 = await p2;
    expect(r2.ok).toBe(false);
    expect(r2.error).toBe("backend closed");
    const r1 = await p1;
    expect(r1.ok).toBe(false);
  });

  it("wraps bodies: innerScript feeds the worker, wrapScript adds the pcall tail", () => {
    const body = `ok_result({ a = 1 })`;
    expect(innerScript(body)).toContain("local function find_layer");
    expect(innerScript(body)).toContain(body);
    const wrapped = wrapScript(body);
    expect(wrapped).toContain("pcall(function()");
    expect(wrapped).toContain(RESULT_MARKER);
  });
});
