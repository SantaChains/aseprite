import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildServer } from "../../src/server.js";
import { packBta, parseBta } from "../../src/core/bta.js";

function crc32(buf: Buffer): number {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c;
  }
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function patchAndCrc(buf: Buffer, fn: (b: Buffer) => void): Buffer {
  const copy = Buffer.from(buf);
  fn(copy);
  if (copy.length >= 4) copy.writeUInt32LE(crc32(copy.subarray(0, copy.length - 4)), copy.length - 4);
  return copy;
}

function expectControlledError(fn: () => unknown, pattern?: RegExp): void {
  let caught: unknown;
  try { fn(); } catch (e) { caught = e; }
  expect(caught, "expected parseBta to reject").toBeDefined();
  expect(caught).toBeInstanceOf(Error);
  expect((caught as Error).constructor).toBe(Error);
  if (pattern) expect(String((caught as Error).message)).toMatch(pattern);
}

describe("B53: parseBta strict validation against hostile headers and sections", () => {
  const base = packBta({
    width: 8, height: 8,
    images: [{ width: 2, height: 2, rgba: Buffer.alloc(16, 7) }],
    layers: [{ name: "L0", visible: true, blendMode: 0, opacity: 255 }],
    frames: [{ durationMs: 100, imageIndex: [0] }],
    tags: [{ name: "idle", from: 1, to: 1, direction: 0 }],
  });

  it("rejects u32-max layerCount / tagCount / imageCount instantly without OOM or RangeError", () => {
    for (const [off, label] of [[20, /layerCount/], [24, /tagCount/], [28, /imageCount/]] as const) {
      const t0 = performance.now();
      const evil = patchAndCrc(base, (b) => b.writeUInt32LE(0xffffffff, off));
      expectControlledError(() => parseBta(evil), label);
      expect(performance.now() - t0).toBeLessThan(200);
    }
  });

  it("rejects tiny buffers with valid magic+CRC, missing sections, out-of-bounds or overlapping ranges", () => {
    // 8-byte magic+crc file -> controlled error, not readUInt32LE RangeError.
    const tiny = Buffer.alloc(8, 0x41);
    tiny.write("BTA2", 0, "ascii");
    expectControlledError(() => parseBta(tiny), /magic|truncated/);

    // Missing required section: zero out slot 0 (images section).
    expectControlledError(() => parseBta(patchAndCrc(base, (b) => b.writeUInt32LE(0, 32))), /missing required section/);

    // Section offset pointing inside header/table -> rejected.
    expectControlledError(() => parseBta(patchAndCrc(base, (b) => b.writeUInt32LE(16, 36))), /out of bounds/);

    // Section size extending past CRC trailer -> rejected.
    expectControlledError(() => parseBta(patchAndCrc(base, (b) => b.writeUInt32LE(0xfffffff0, 40))), /out of bounds/);

    // Overlapping ranges: point slot 1 (layers) at slot 0's offset with size 1 so bounds pass and overlap triggers.
    const off0 = base.readUInt32LE(36);
    expectControlledError(() => parseBta(patchAndCrc(base, (b) => {
      b.writeUInt32LE(off0, 48);
      b.writeUInt32LE(1, 52);
    })), /overlapping sections/);

    // Duplicate section id: make slot 1 repeat slot 0's id (1).
    expectControlledError(() => parseBta(patchAndCrc(base, (b) => b.writeUInt32LE(1, 44))), /duplicate section id/);
  });

  it("rejects out-of-range imageIndex and decompression size mismatch with plain Error", () => {
    // Frames section offset for base: find slot with id===3
    let framesOff = 0, framesSize = 0;
    for (let i = 0; i < 8; i++) {
      const id = base.readUInt32LE(32 + i * 12);
      if (id === 3) { framesOff = base.readUInt32LE(36 + i * 12); framesSize = base.readUInt32LE(40 + i * 12); }
    }
    expect(framesOff).toBeGreaterThan(0);
    // imageIndex for layer 0 is at framesOff + 4*frameCount (frameCount=1 -> +4)
    expectControlledError(() => parseBta(patchAndCrc(base, (b) => b.writeUInt32LE(999, framesOff + 4))), /imageIndex/);
    // frameCount inflated so exact frames byte count mismatches
    expectControlledError(() => parseBta(patchAndCrc(base, (b) => b.writeUInt32LE(0xfffffff0, 16))), /frames section size/);
    expect(framesSize).toBeGreaterThan(0);
  });
});

describe("B51: cached strict tool argument validation", () => {
  it("rejects unknown parameters with actionable hint and advertises additionalProperties:false", async () => {
    let executed = 0;
    const stub = {
      kind: "batch",
      capabilities: new Set(["draw", "export", "inspect"]),
      exec: async () => { executed++; return { ok: true, data: { ok: true } }; },
      cli: async () => ({ stdout: "", stderr: "" }),
      close: async () => {},
    };
    const server = buildServer(stub as never);
    const [c, s] = InMemoryTransport.createLinkedPair();
    await server.connect(s);
    const client = new Client({ name: "strict-test", version: "1" });
    await client.connect(c);
    try {
      const list = (await client.listTools()).tools;
      const info = list.find((t) => t.name === "get_sprite_info")!;
      expect((info.inputSchema as Record<string, unknown>).additionalProperties).toBe(false);

      const r = await client.callTool({ name: "get_sprite_info", arguments: { file: "x.aseprite", frame_idx: 5 } });
      expect(r.isError).toBe(true);
      const text = (r.content as Array<{ type: string; text?: string }>).map((x) => x.text ?? "").join("\n");
      expect(text).toContain("Invalid arguments for 'get_sprite_info'");
      expect(text).toContain("unknown parameter");
      expect(text).toContain("frame");
      expect(executed).toBe(0); // never reached backend with stripped params

      // Totally unrelated key still gives clean error listing accepted parameters.
      const r2 = await client.callTool({ name: "get_sprite_info", arguments: { file: "x.aseprite", totally_bogus_key_zzz: true } });
      expect(r2.isError).toBe(true);
      const text2 = (r2.content as Array<{ type: string; text?: string }>).map((x) => x.text ?? "").join("\n");
      expect(text2).toContain("accepted parameters:");
    } finally {
      await client.close();
      await server.close();
    }
  });
});
