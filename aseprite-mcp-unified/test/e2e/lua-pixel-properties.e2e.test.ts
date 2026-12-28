import { afterAll, describe, expect, it } from "vitest";
import * as fc from "fast-check";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BatchBackend } from "../../src/backend/batch.js";
import { luaEscape } from "../../src/core/security.js";
import { normHex } from "../../src/core/color.js";
import { allTools } from "../../src/server.js";
import type { ToolDef } from "../../src/tools/registry.js";

const ASEPRITE = [
  process.env.ASEPRITE_PATH,
  path.resolve(process.cwd(), "..", "build-cli", "bin", "aseprite.exe"),
  path.resolve(process.cwd(), "..", "build-ui", "bin", "aseprite.exe"),
].filter((p): p is string => Boolean(p)).find((p) => fs.existsSync(p));

const maybe = ASEPRITE ? describe : describe.skip;

function unwrap(res: { content: { type: string; text?: string }[]; isError?: boolean }): Record<string, unknown> {
  const text = res.content.map((c) => (c.type === "text" ? c.text ?? "" : "")).join("");
  if (res.isError) throw new Error("tool failed: " + text);
  return JSON.parse(text) as Record<string, unknown>;
}

// Full-scalar-value unicode arbitrary (surrogates excluded: Node UTF-8 encoding replaces
// lone surrogates with U+FFFD; valid scalar values must roundtrip byte-for-byte).
const codePointArb = fc.oneof(
  { weight: 6, arbitrary: fc.constantFrom(0, 1, 7, 9, 10, 13, 0x30, 0x39, 0x22, 0x5c, 0x7f, 0x80, 0xd7ff, 0xe000, 0xfffd, 0xfffe, 0xffff, 0x10000, 0x1f319, 0x10ffff, 0x4e2d, 0x6587) },
  { weight: 1, arbitrary: fc.integer({ min: 1, max: 0x10ffff }).filter((c) => c < 0xd800 || c > 0xdfff) },
);

maybe("real-Aseprite property invariants: pixel roundtrip, INDEXED palette math, luaEscape/load()", () => {
  let backend: BatchBackend | null = null;
  let tmpRoot = "";

  function ctx() {
    if (!backend) {
      tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-lua-prop-e2e-"));
      backend = new BatchBackend(ASEPRITE as string, {
        worker: true,
        timeoutMs: 60_000,
        profileDir: path.join(tmpRoot, "profile"),
      });
    }
    return { backend: backend! };
  }

  function tool(name: string): ToolDef {
    const t = allTools().find((x) => x.name === name);
    if (!t) throw new Error(`tool ${name} missing`);
    return t;
  }

  afterAll(async () => {
    if (backend) await backend.close();
    if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("invariant 1: pixel_map -> read_pixels roundtrips by hex value, never by key name", async () => {
    const keysPool = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".split("");
    const colorArb = fc.tuple(
      fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }),
      fc.constantFrom(1, 64, 128, 255),
    ).map(([r, g, b, a]) => `#${[r, g, b, a].map((n) => n.toString(16).padStart(2, "0")).join("")}`);

    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 2, max: 20 }), fc.integer({ min: 2, max: 20 }),
      fc.array(colorArb, { minLength: 1, maxLength: 14 }).map((cs) => Array.from(new Set(cs))),
      fc.array(fc.integer(), { minLength: 1, maxLength: 400 }),
      fc.integer({ min: 0, max: 100 }),
      async (w, h, colors, ints, seedOffset) => {
        const c = ctx();
        const dir = path.join(tmpRoot, `pm_${seedOffset}_${w}_${h}`);
        fs.mkdirSync(dir, { recursive: true });
        const file = path.join(dir, `s_${colors.length}.aseprite`).replace(/\\/g, "/");
        const init = await c.backend.exec(`local spr = Sprite(${w}, ${h}, ColorMode.RGB)\nspr:saveAs("${luaEscape(file)}")\nspr:close()\nok_result({})`);
        expect(init.ok, init.error).toBe(true);

        // Map chars (shuffled differently from key order on read) + '.' and ' ' skip chars.
        const chosenKeys = keysPool.slice(0, colors.length).reverse();
        const palette: Record<string, string> = {};
        const expected = Array.from({ length: h }, () => Array.from({ length: w }, () => "00000000"));
        chosenKeys.forEach((k, i) => { palette[k] = normHex(colors[i]!); });

        const rows: string[] = [];
        let cursor = 0;
        for (let y = 0; y < h; y++) {
          let row = "";
          for (let x = 0; x < w; x++) {
            const n = Math.abs(ints[cursor % ints.length] ?? 0);
            cursor++;
            const pick = n % (colors.length + 4);
            if (pick >= colors.length) {
              row += pick === colors.length ? "." : " "; // leave unchanged (fresh canvas = transparent)
            } else {
              row += chosenKeys[pick]!;
              expected[y]![x] = normHex(colors[pick]!).replace(/^#/, "");
            }
          }
          rows.push(row);
        }

        const pmTool = tool("pixel_map");
        const rpTool = tool("read_pixels");
        const drawn = unwrap(await pmTool.handler({ file, palette, rows }, c));
        expect(drawn.drawn).toBeGreaterThanOrEqual(0);

        const read = unwrap(await rpTool.handler({ file, x: 0, y: 0, width: w, height: h }, c));
        expect(read.omittedColors).toBe(0);
        const outPalette = (read.palette ?? {}) as Record<string, string>;
        const outRows = (read.rows ?? []) as string[];
        expect(outRows.length).toBe(h);

        for (let y = 0; y < h; y++) {
          const chars = Array.from(outRows[y] ?? "");
          expect(chars.length).toBe(w);
          for (let x = 0; x < w; x++) {
            const ch = chars[x]!;
            const hex = ch === "." ? "00000000" : (outPalette[ch] ?? "MISSING").replace(/^#/, "").toLowerCase();
            expect(hex).toBe(expected[y]![x]);
          }
        }

        // Second leg: replay the READ result onto a fresh sprite; hex values must survive key re-assignment.
        const file2 = path.join(dir, `s2_${colors.length}.aseprite`).replace(/\\/g, "/");
        const init2 = await c.backend.exec(`local spr = Sprite(${w}, ${h}, ColorMode.RGB)\nspr:saveAs("${luaEscape(file2)}")\nspr:close()\nok_result({})`);
        expect(init2.ok, init2.error).toBe(true);
        // read_pixels rows use '.' for transparent (leave unchanged on fresh sprite = transparent, so replay is lossless here).
        unwrap(await pmTool.handler({ file: file2, palette: outPalette, rows: outRows }, c));
        const read2 = unwrap(await rpTool.handler({ file: file2, x: 0, y: 0, width: w, height: h }, c));
        const pal2 = (read2.palette ?? {}) as Record<string, string>;
        const rows2 = (read2.rows ?? []) as string[];
        for (let y = 0; y < h; y++) {
          const chars = Array.from(rows2[y] ?? "");
          for (let x = 0; x < w; x++) {
            const ch = chars[x]!;
            const hex = ch === "." ? "00000000" : (pal2[ch] ?? "MISSING").replace(/^#/, "").toLowerCase();
            expect(hex).toBe(expected[y]![x]);
          }
        }
      },
    ), { seed: 0x1234abcd, numRuns: 6 });
  }, 120_000);

  it("invariant 2: INDEXED pixel_value / parse_color mapping is in-range, skips transparent index, and converges in <=2 steps", async () => {
    const hex8 = (n: number) => n.toString(16).padStart(2, "0");
    const palColorArb = fc.tuple(fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }), fc.integer({ min: 0, max: 255 }));
    const caseArb = fc.record({
      n: fc.integer({ min: 2, max: 20 }),
      tcol: fc.nat(19),
      pool: fc.array(palColorArb, { minLength: 1, maxLength: 6 }).map((ps) => ps.map(([r, g, b]) => [r, g, b] as [number, number, number])),
      samples: fc.array(fc.record({
        r: fc.integer({ min: 0, max: 255 }), g: fc.integer({ min: 0, max: 255 }), b: fc.integer({ min: 0, max: 255 }),
        a: fc.constantFrom(0, 1, 128, 255),
      }), { minLength: 1, maxLength: 18 }),
      hexInputs: fc.array(fc.record({
        r: fc.integer({ min: 0, max: 255 }), g: fc.integer({ min: 0, max: 255 }), b: fc.integer({ min: 0, max: 255 }),
        a: fc.integer({ min: 0, max: 255 }), short: fc.boolean(), hash: fc.boolean(), upper: fc.boolean(),
      }), { minLength: 1, maxLength: 10 }),
    });

    await fc.assert(fc.asyncProperty(caseArb, async (cs) => {
      const palEntries: string[] = [];
      for (let i = 0; i < cs.n; i++) {
        // Pick from pool (can repeat -> duplicate RGB entries stress tie-breaking).
        const rgb = cs.pool[i % cs.pool.length]!;
        palEntries.push(`pal:setColor(${i}, Color{r=${rgb[0]}, g=${rgb[1]}, b=${rgb[2]}, a=255})`);
      }
      const tcol = cs.tcol % cs.n;
      const sampleLua = cs.samples.map((s) => `Color{r=${s.r}, g=${s.g}, b=${s.b}, a=${s.a}}`).join(", ");
      const hexLua = cs.hexInputs.map((h) => {
        let s = h.short ? hex8(h.r)[0]! + hex8(h.g)[0]! + hex8(h.b)[0]! + (h.a !== 255 ? hex8(h.a)[0]! : "") : hex8(h.r) + hex8(h.g) + hex8(h.b) + (h.a !== 255 ? hex8(h.a) : "");
        if (h.upper) s = s.toUpperCase();
        if (h.hash) s = "#" + s;
        // Expected channel values for short form are duplicated nibbles.
        const expR = h.short ? parseInt(s.replace(/^#/, "").slice(0, 1), 16) * 17 : h.r;
        const expG = h.short ? parseInt(s.replace(/^#/, "").slice(1, 2), 16) * 17 : h.g;
        const expB = h.short ? parseInt(s.replace(/^#/, "").slice(2, 3), 16) * 17 : h.b;
        const expA = h.a === 255 ? 255 : (h.short ? parseInt(s.replace(/^#/, "").slice(3, 4), 16) * 17 : h.a);
        return `{ s = "${luaEscape(s)}", r = ${expR}, g = ${expG}, b = ${expB}, a = ${expA} }`;
      }).join(", ");

      const lua = `
local n = ${cs.n}
local pal = Palette(n)
${palEntries.join("\n")}
local spr = Sprite(8, 8, ColorMode.INDEXED)
spr:setPalette(pal)
spr.transparentColor = ${tcol}
local palRef = spr.palettes[1]
local skip = spr.transparentColor
local fails = {}
local function chk(cond, msg)
  if not cond and #fails < 12 then fails[#fails + 1] = msg end
end
local samples = { ${sampleLua} }
for si, c in ipairs(samples) do
  local v1 = pixel_value(spr, c)
  if c.alpha == 0 then
    chk(v1 == skip, "alpha=0 must map to transparentColor, got " .. tostring(v1) .. " vs " .. tostring(skip))
  else
    chk(type(v1) == "number" and v1 >= 0 and v1 < n, "index out of range: " .. tostring(v1))
    chk(v1 ~= skip, "non-transparent color mapped to transparent index: " .. tostring(v1))
    local c1 = palRef:getColor(v1)
    local v2 = pixel_value(spr, c1)
    local c2 = palRef:getColor(v2)
    local v3 = pixel_value(spr, c2)
    chk(c1.red == c2.red and c1.green == c2.green and c1.blue == c2.blue, "hex/RGB changed after 2nd mapping")
    chk(v3 == v2, "index did not converge to fixed point at step 2: v2=" .. tostring(v2) .. " v3=" .. tostring(v3))
  end
end
local hexCases = { ${hexLua} }
for _, h in ipairs(hexCases) do
  local c = parse_color(h.s)
  chk(c.red == h.r and c.green == h.g and c.blue == h.b and c.alpha == h.a,
    "parse_color mismatch for " .. h.s .. ": got " .. tostring(c.red) .. "," .. tostring(c.green) .. "," .. tostring(c.blue) .. "," .. tostring(c.alpha))
end
spr:close()
ok_result({ fails = fails })
`;
      const r = await ctx().backend.exec(lua);
      expect(r.ok, r.error).toBe(true);
      expect(r.data?.fails).toEqual([]);
    }), { seed: 0x77aa11, numRuns: 18 });
  }, 120_000);

  it("invariant 3: luaEscape survives both inline Lua literals and Lua load() for NUL+digits, control chars, and boundary codepoints", async () => {
    const strArb = fc.array(codePointArb, { maxLength: 28 }).map((cps) => cps.map((c) => String.fromCodePoint(c)).join(""));
    await fc.assert(fc.asyncProperty(
      fc.array(strArb, { minLength: 1, maxLength: 10 }),
      fc.nat(99999),
      async (strs, runIdx) => {
        // Extra adversarial fixed boundary strings on every run.
        const all = [...strs, "\u0000123456789\u0000", "0\u00001\u00002\u00003", "\\000" + "7", "\"\\\n\r\u0000\u0000", "🌑\u0000中\ud7ff\ue000\uffff\u{10000}"];
        const sourceTable = all.map((s) => `"${luaEscape(s)}"`).join(", ");
        // Test both inline chunk literals AND Lua's own load() on a source string containing the literals.
        const luaSrc = [
          "local arr = { " + sourceTable + " }",
          "local source = \"return { " + sourceTable.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + " }\"",
          "local fn, lerr = load(source)",
          "assert(fn, lerr)",
          "local arr2 = fn()",
          "local function hexOf(s)",
          "  local out = {}",
          "  for j = 1, #s do out[j] = string.format(\"%02x\", string.byte(s, j)) end",
          "  return table.concat(out)",
          "end",
          "local h1, h2 = {}, {}",
          "for i = 1, #arr do h1[i] = hexOf(arr[i]) end",
          "for i = 1, #arr2 do h2[i] = hexOf(arr2[i]) end",
          "ok_result({ inline = h1, loaded = h2 })",
        ].join("\n");
        const r = await ctx().backend.exec(luaSrc);
        expect(r.ok, r.error).toBe(true);
        const expected = all.map((s) => Buffer.from(s, "utf8").toString("hex"));
        expect(r.data?.inline).toEqual(expected);
        expect(r.data?.loaded).toEqual(expected);
        void runIdx;
      },
    ), { seed: 0x55aa99, numRuns: 15 });
  }, 120_000);
});
