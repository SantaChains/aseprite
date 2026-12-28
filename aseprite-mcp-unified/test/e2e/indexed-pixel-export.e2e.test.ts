import { afterAll, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { buildServer } from "../../src/server.js";
import { BatchBackend } from "../../src/backend/batch.js";

const ASEPRITE = [
  process.env.ASEPRITE_PATH,
  "D:\\LocalSend\\Files\\pro\\aseprite\\build-cli\\bin\\aseprite.exe",
].filter(Boolean).find((p) => existsSync(p as string)) as string | undefined;

const maybe = ASEPRITE ? describe : describe.skip;

function textOf(r: unknown): string {
  return ((r as { content: Array<{ type: string; text?: string }> }).content ?? [])
    .map((c) => c.text ?? "").join("\n");
}

maybe("indexed pixel_map + export_image scale on real Aseprite (B54/B55)", () => {
  const dir = mkdtempSync(join(tmpdir(), "indexed-e2e-"));
  const file = join(dir, "pal.aseprite");
  const backend = new BatchBackend(ASEPRITE!, { worker: true, timeoutMs: 30_000 });
  const server = buildServer(backend);
  let client: Client | undefined;

  afterAll(async () => {
    if (client) await client.close();
    await server.close();
    await backend.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("draws exact palette hex colors on an opened indexed sprite and erases with #00000000", async () => {
    client = new Client({ name: "indexed-e2e", version: "1" });
    const [c, s] = InMemoryTransport.createLinkedPair();
    await server.connect(s);
    await client.connect(c);

    const colors = [
      "#000000", // slot 0 reserved transparent
      "#141019", "#262132", "#3c354e", "#625a78", "#991c30", "#d33449", "#963316",
      "#d05922", "#f28a3c", "#f2e3c2", "#fff9ec", "#4d1d14", "#2b3550", "#536687", "#d4a246",
    ];
    let r = await client.callTool({ name: "create_sprite", arguments: { file, width: 16, height: 16, colorMode: "indexed" } });
    expect(r.isError).toBeFalsy();
    r = await client.callTool({ name: "set_palette", arguments: { file, colors } });
    expect(r.isError).toBeFalsy();

    // Fill first 4x4 with ink k, overwrite middle with orange f and cream e, then erase two back to transparent.
    r = await client.callTool({
      name: "pixel_map",
      arguments: { file, palette: { k: "#141019" }, rows: ["kkkk", "kkkk", "kkkk", "kkkk"], x: 2, y: 2 },
    });
    expect(r.isError).toBeFalsy();
    r = await client.callTool({
      name: "pixel_map",
      arguments: { file, palette: { f: "#d05922", e: "#f2e3c2" }, rows: ["ffee", "ffee"], x: 2, y: 2 },
    });
    expect(r.isError).toBeFalsy();
    r = await client.callTool({
      name: "pixel_map",
      arguments: { file, palette: { x: "#00000000" }, rows: ["xx"], x: 2, y: 2 },
    });
    expect(r.isError).toBeFalsy();

    const read = await client.callTool({
      name: "read_pixels",
      arguments: { file, x: 2, y: 2, width: 4, height: 4, frame: 1 },
    });
    const data = JSON.parse(textOf(read));
    const grid = (data.rows as string[]).map((row) => [...row].map((ch) => ch === "." ? "." : data.palette[ch]));
    expect(grid).toEqual([
      [".", ".", "#f2e3c2ff", "#f2e3c2ff"],
      ["#d05922ff", "#d05922ff", "#f2e3c2ff", "#f2e3c2ff"],
      ["#141019ff", "#141019ff", "#141019ff", "#141019ff"],
      ["#141019ff", "#141019ff", "#141019ff", "#141019ff"],
    ]);
    const vals = Object.values(data.palette) as string[];
    expect(vals.sort()).toEqual(["#141019ff", "#d05922ff", "#f2e3c2ff"]);

    // B54: scale=4 must produce a 64x64 PNG and a 64x64 GIF, not 16x16.
    const png = join(dir, "out4x.png");
    r = await client.callTool({ name: "export_image", arguments: { file, output: png, scale: 4, frame: 1 } });
    expect(r.isError).toBeFalsy();
    const pb = readFileSync(png);
    expect(pb.readUInt32BE(16)).toBe(64);
    expect(pb.readUInt32BE(20)).toBe(64);

    const gif = join(dir, "out4x.gif");
    r = await client.callTool({ name: "export_image", arguments: { file, output: gif, scale: 4 } });
    expect(r.isError).toBeFalsy();
    const gb = readFileSync(gif);
    expect(gb.readUInt16LE(6)).toBe(64);
    expect(gb.readUInt16LE(8)).toBe(64);
  }, 60_000);
});
