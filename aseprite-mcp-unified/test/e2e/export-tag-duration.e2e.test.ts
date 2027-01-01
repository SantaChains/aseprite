import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BatchBackend } from "../../src/backend/batch.js";
import { allTools } from "../../src/server.js";
import type { ToolDef } from "../../src/tools/registry.js";
import { luaOpen } from "../../src/tools/common.js";
import { REPO_CLI, SYSTEM_ASEPRITE, findAseprite } from "../helpers/aseprite-paths.js";

// Real-binary regression coverage for fixes that previously only had mock or
// unit coverage:
//   U26  export_tag frames mode: CLI numbers sequence files 1..N over the tag
//        range (NOT by frame number), and a single-frame tag writes the bare path.
//   U27  export_tag frames mode: --scale must precede --save-as (the CLI runs
//        --save-as immediately inside its option loop) or scaling is silently 1x.
//   B67  frame.duration seconds->ms conversion rounds instead of truncating
//        (1001ms used to come back as 1000 on ~0.74% of values).
const ASEPRITE = findAseprite(process.env.ASEPRITE_PATH, REPO_CLI, SYSTEM_ASEPRITE);
const maybe = ASEPRITE ? describe : describe.skip;

const tools = new Map<string, ToolDef>(allTools().map((t) => [t.name, t]));

maybe("export_tag / frame duration regressions (real Aseprite CLI, U26/U27/B67)", () => {
  let dir: string;
  let backend: BatchBackend;
  let file: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "mcp-export-tag-e2e-"));
    backend = new BatchBackend(ASEPRITE!, { worker: true, timeoutMs: 30000, profileDir: join(dir, "profile") });
    file = join(dir, "anim.aseprite");
    const create = await call("create_sprite", { file, width: 8, height: 8 });
    expect(create.isError, create.text).toBe(false);
    const r = await backend.exec(`
${luaOpen(file)}
while #spr.frames < 6 do spr:newEmptyFrame() end
new_tag(spr, 3, 5, "walk")
new_tag(spr, 2, 2, "one")
ok_result({ frames = #spr.frames })
`);
    expect(r.ok, String(r.error)).toBe(true);
  });

  afterAll(async () => {
    await backend?.close();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  });

  async function call(name: string, args: Record<string, unknown>): Promise<{ data: any; isError: boolean; text: string }> {
    const tool = tools.get(name);
    if (!tool) throw new Error(`tool ${name} does not exist`);
    const r = await tool.handler(args, { backend });
    const text = r.content.find((c) => c.type === "text")?.text ?? "";
    let data: any;
    try { data = JSON.parse(text); } catch { data = { text }; }
    return { data, isError: Boolean(r.isError), text };
  }

  it("U26: a 3-frame tag not starting at frame 1 exports as base1..base3 and reports success", async () => {
    const output = join(dir, "walk.png");
    const r = await call("export_tag", { file, tag: "walk", output, mode: "frames" });
    expect(r.isError, r.text).toBe(false);
    expect(r.data.frames).toBe(3);
    expect(r.data.output).toBe(join(dir, "walk1.png"));
    for (const n of [1, 2, 3]) expect(existsSync(join(dir, `walk${n}.png`)), `walk${n}.png`).toBe(true);
    // The OLD (wrong) logic looked for walk{from}.png = walk3.png only and
    // reported "produced no output" for single-frame tags; make sure the bare
    // path is not written for a multi-frame tag.
    expect(existsSync(output)).toBe(false);
  });

  it("U26: a single-frame tag writes the bare output path (no sequence suffix)", async () => {
    const output = join(dir, "one.png");
    const r = await call("export_tag", { file, tag: "one", output, mode: "frames" });
    expect(r.isError, r.text).toBe(false);
    expect(r.data.frames).toBe(1);
    expect(existsSync(output)).toBe(true);
    expect(existsSync(join(dir, "one1.png"))).toBe(false);
  });

  it("U27: frames mode honours scale (PNG is 8*scale wide, not silently 1x)", async () => {
    const output = join(dir, "walk2x.png");
    const r = await call("export_tag", { file, tag: "walk", output, mode: "frames", scale: 2 });
    expect(r.isError, r.text).toBe(false);
    const png = readFileSync(join(dir, "walk2x1.png"));
    expect(png.readUInt32BE(16)).toBe(16);
    expect(png.readUInt32BE(20)).toBe(16);
  });

  it("B67: set_frame_duration(1001ms) round-trips as 1001ms, not 1000", async () => {
    const r = await call("set_frame_duration", { file, frame: 1, durationMs: 1001 });
    expect(r.isError, r.text).toBe(false);
    expect(r.data.durationMs).toBe(1001);
    const listed = await call("list_frames", { file });
    expect(listed.data.frames[0].durationMs).toBe(1001);
    // Also cover add_frames (same seconds->ms path) with a truncation-prone value.
    const a = await call("add_frames", { file, count: 1, durationMs: 1003 });
    expect(a.isError, a.text).toBe(false);
    expect(a.data.durationMs).toBe(1003);
  });

  it("export_tag writes exactly the expected files (sequence numbering, no stray bare path)", async () => {
    const pngs = readdirSync(dir).filter((f) => f.endsWith(".png")).sort();
    // walk -> walk1..3, one -> one.png (bare), walk2x -> walk2x1..3 (scaled)
    expect(pngs).toEqual(["one.png", "walk1.png", "walk2.png", "walk2x1.png", "walk2x2.png", "walk2x3.png", "walk3.png"]);
  });
});
