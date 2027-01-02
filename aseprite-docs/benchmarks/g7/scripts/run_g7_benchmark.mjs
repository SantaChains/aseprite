import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";

import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
const HERE = dirname(fileURLToPath(import.meta.url));
const BENCH_DIR = join(HERE, "..");
const ROOT = process.env.G7_REPO_ROOT || join(HERE, "..", "..", "..", "..");
const EXE = process.env.G7_ASEPRITE_EXE || join(ROOT, "build-cli", "bin", "aseprite.exe");
const PROFILE = join(BENCH_DIR, "repro_profile");
const WORK = join(BENCH_DIR, "repro_output");
mkdirSync(PROFILE, { recursive: true });
mkdirSync(WORK, { recursive: true });

const manifest = JSON.parse(readFileSync(join(BENCH_DIR, "inputs/manifest.json"), "utf8"));

// Extract endesga32 preset hex list straight from palettes.ts (no manual copy drift).
const palTs = readFileSync(join(ROOT, "aseprite-mcp-unified/src/core/palettes.ts"), "utf8");
const mEnd = palTs.match(/endesga32:\s*\[([\s\S]*?)\]/);
if (!mEnd) throw new Error("endesga32 preset not found in palettes.ts");
const ENDESGA32 = [...mEnd[1].matchAll(/"#([0-9a-fA-F]{6})"/g)].map((m) => m[1].toLowerCase());
console.log("endesga32 colors:", ENDESGA32.length);

function hexRgb(hex) {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

function luaLiteral(v) {
  if (v === null || v === undefined) return "nil";
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (typeof v === "string") return `"${v.replace(/\\/g, "/").replace(/"/g, '\\"')}"`;
  if (Array.isArray(v)) return "{ " + v.map(luaLiteral).join(", ") + " }";
  if (typeof v === "object") {
    return "{ " + Object.entries(v).map(([k, val]) => `${k} = ${luaLiteral(val)}`).join(", ") + " }";
  }
  throw new Error("unsupported literal type");
}

function runG7(tag, inpAbs, fxdOpts, prevPath = null, scale = 4) {
  const dir = join(WORK, tag);
  mkdirSync(dir, { recursive: true });
  const outPng = join(dir, "g7_1x.png").replace(/\\/g, "/");
  const prevOut = prevPath ? prevPath.replace(/\\/g, "/") : null;
  const resJson = join(dir, "g7.json").replace(/\\/g, "/");
  const cfgPath = join(dir, "opts.lua");
  const cfgText = "return " + luaLiteral({
    inp: inpAbs.replace(/\\/g, "/"), out: outPng, prev: prevOut, scale, res: resJson, fxdOpts,
  });
  writeFileSync(cfgPath, cfgText);
  const env = { ...process.env, ASEPRITE_USER_FOLDER: PROFILE };
  const stdout = execFileSync(EXE, ["-b", "--script-param", `opts=${cfgPath.replace(/\\/g, "/")}`, "--script", join(HERE, "g7_runner.lua")], {
    env, encoding: "utf8", timeout: 120000, maxBuffer: 16 * 1024 * 1024,
  });
  if (!existsSync(outPng) || !existsSync(resJson)) {
    throw new Error(`G7 run failed for ${tag}: ${stdout}`);
  }
  return { outPng, res: JSON.parse(readFileSync(resJson, "utf8")) };
}

function writePalettePpm(palHex, ppmPath) {
  const hdr = Buffer.from(`P6\n${palHex.length} 1\n255\n`, "ascii");
  const body = Buffer.alloc(palHex.length * 3);
  palHex.forEach((h, i) => {
    const [r, g, b] = hexRgb(h);
    body[i * 3] = r; body[i * 3 + 1] = g; body[i * 3 + 2] = b;
  });
  writeFileSync(ppmPath, Buffer.concat([hdr, body]));
  return ppmPath;
}

function magickRawRgba(pngPath) {
  const dim = execFileSync("magick", ["identify", "-format", "%w %h", pngPath]).toString().trim().split(/\s+/).map(Number);
  const buf = execFileSync("magick", [pngPath, "-depth", "8", "rgba:-"], { maxBuffer: 64 * 1024 * 1024 });
  if (buf.length !== dim[0] * dim[1] * 4) throw new Error(`RGBA size mismatch on ${pngPath}`);
  return { w: dim[0], h: dim[1], buf };
}

function speckleMetrics(pngPath, palHex, gw, gh) {
  const { w, h, buf } = magickRawRgba(pngPath);
  if (w !== gw || h !== gh) throw new Error(`${pngPath} has size ${w}x${h}, expected ${gw}x${gh}`);
  const n = w * h;
  const allowed = new Set(palHex.map((hx) => {
    const [r, g, b] = hexRgb(hx);
    return (r << 16) | (g << 8) | b;
  }));
  let opaque = 0, subsetOk = true;
  const colKey = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const a = buf[i * 4 + 3];
    if (a >= 128) {
      opaque++;
      const k = (buf[i * 4] << 16) | (buf[i * 4 + 1] << 8) | buf[i * 4 + 2];
      colKey[i] = k;
      if (!allowed.has(k)) subsetOk = false;
    }
  }

  function ccl(conn8) {
    const nbOff = conn8 ? [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]] : [[1,0],[-1,0],[0,1],[0,-1]];
    const seen = new Uint8Array(n);
    const stack = new Int32Array(n);
    let comps = 0, speckComps = 0, speckPix = 0;
    for (let s = 0; s < n; s++) {
      if (seen[s] || colKey[s] < 0) continue;
      const key = colKey[s];
      let sp = 0, area = 0;
      stack[sp++] = s; seen[s] = 1;
      while (sp > 0) {
        const cur = stack[--sp];
        area++;
        const x = cur % w, y = (cur / w) | 0;
        for (const [dx, dy] of nbOff) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const ni = ny * w + nx;
          if (!seen[ni] && colKey[ni] === key) { seen[ni] = 1; stack[sp++] = ni; }
        }
      }
      comps++;
      if (area <= 2) { speckComps++; speckPix += area; }
    }
    return { comps, speckComps, speckPix };
  }

  const c4 = ccl(false), c8 = ccl(true);
  return {
    opaque,
    comps4: c4.comps, speckComps4: c4.speckComps, speckPix4: c4.speckPix,
    comps8: c8.comps, speckComps8: c8.speckComps, speckPix8: c8.speckPix,
    rPix4: c4.speckPix / Math.max(1, opaque),
    rComp4: c4.speckComps / Math.max(1, c4.comps),
    rPix8: c8.speckPix / Math.max(1, opaque),
    rComp8: c8.speckComps / Math.max(1, c8.comps),
    subsetOk,
  };
}

function assertExactNearest(basePng, prevPng, gw, gh, scale) {
  const b = magickRawRgba(basePng), p = magickRawRgba(prevPng);
  if (p.w !== gw * scale || p.h !== gh * scale) throw new Error("preview dimensions wrong");
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const bi = (y * gw + x) * 4;
      for (let dy = 0; dy < scale; dy++) {
        for (let dx = 0; dx < scale; dx++) {
          const pi = ((y * scale + dy) * p.w + (x * scale + dx)) * 4;
          if (p.buf[pi] !== b.buf[bi] || p.buf[pi + 1] !== b.buf[bi + 1] || p.buf[pi + 2] !== b.buf[bi + 2]) {
            throw new Error(`preview is NOT exact NEAREST at ${x},${y}`);
          }
        }
      }
    }
  }
}

// Deterministic PRNG for blind shuffle (seeded fixed).
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GW = 96, GH = 96, SCALE = 4, MAX_COLORS = 32;
const methods = ["g7", "im_fs", "im_nodither", "lospec_box"];
const methodLabels = {
  g7: "G7 pixelize_photo (full chain)",
  im_fs: "ImageMagick 2-step (Mitchell + FS remap)",
  im_nodither: "ImageMagick remap (-dither None)",
  lospec_box: "Lospec mean (box + no-dither remap)",
};

const results = [];
const blindKeys = [];

for (const cond of [
  { id: "auto32", label: `共享自动 varbox ${MAX_COLORS} 色色板` },
  { id: "endesga32", label: "固定预设 Endesga 32 色板" },
]) {
  for (const item of manifest) {
    const inpAbs = join(BENCH_DIR, "inputs", item.id + ".png");
    const baseTag = `${cond.id}_${item.id}`;
    const dir = join(WORK, baseTag);
    mkdirSync(dir, { recursive: true });

    // Primary G7 run using PIPELINE DEFAULTS for all processing stages
    // (only geometry and palette/maxColors are specified).
    const baseOpts = {
      gw: GW, gh: GH, fit: "crop", maxColors: MAX_COLORS, extractMethod: "varbox",
    };
    if (cond.id === "endesga32") {
      baseOpts.palette = ENDESGA32.map((h) => {
        const [r, g, b] = hexRgb(h);
        return { r, g, b, a: 255 };
      });
    }
    const prevPng = join(dir, "g7_4x_preview.png");
    const rG7 = runG7(baseTag, inpAbs, baseOpts, prevPng, SCALE);
    const P = cond.id === "endesga32" ? ENDESGA32 : rG7.res.palette;
    assertExactNearest(rG7.outPng, prevPng, GW, GH, SCALE);

    // Cross-process determinism re-run (separate aseprite.exe invocation, palette explicit lock).
    const repTag = `${baseTag}_repeat`;
    const repDir = join(WORK, repTag);
    const repOpts = { ...baseOpts };
    if (!repOpts.palette) {
      repOpts.palette = P.map((h) => {
        const [r, g, b] = hexRgb(h);
        return { r, g, b, a: 255 };
      });
    }
    const rRep = runG7(repTag, inpAbs, repOpts, null);
    const idemPix = magickRawRgba(rG7.outPng).buf.equals(magickRawRgba(rRep.outPng).buf);
    const idemPalette = JSON.stringify(rG7.res.palette) === JSON.stringify(rRep.res.palette);
    if (!idemPix || !idemPalette) throw new Error(`G7 determinism FAILED for ${baseTag}`);

    const { x: cx, y: cy, w: cw, h: ch } = rG7.res.crop;
    const ppm = writePalettePpm(P, join(dir, "palette.ppm"));

    // Baselines: identical crop window, identical P, 1x outputs.
    const imFs = join(dir, "im_fs_1x.png");
    const imNo = join(dir, "im_nodither_1x.png");
    const los = join(dir, "lospec_1x.png");
    const commonIn = [inpAbs, "-crop", `${cw}x${ch}+${cx}+${cy}`, "+repage"];
    execFileSync("magick", [...commonIn, "-filter", "Mitchell", "-resize", `${GW}x${GH}!`, "-remap", ppm, "-depth", "8", imFs]);
    execFileSync("magick", [...commonIn, "-filter", "Mitchell", "-resize", `${GW}x${GH}!`, "-dither", "None", "-remap", ppm, "-depth", "8", imNo]);
    execFileSync("magick", [...commonIn, "-filter", "box", "-resize", `${GW}x${GH}!`, "-dither", "None", "-remap", ppm, "-depth", "8", los]);

    const refLanczos1x = join(dir, "ref_lanczos_1x.png");
    execFileSync("magick", [inpAbs, "-crop", `${cw}x${ch}+${cx}+${cy}`, "+repage", "-filter", "Lanczos", "-resize", `${GW}x${GH}!`, refLanczos1x]);
    const meanOklabDE = (pngA, pngB) => {
      const a = magickRawRgba(pngA).buf, b = magickRawRgba(pngB).buf;
      const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
      const ok = (r, g, bl) => {
        const R = lin(r), G = lin(g), B = lin(bl);
        const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
        const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
        const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
        return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
                1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
                0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
      };
      let sum = 0; const n = a.length / 4;
      for (let i = 0; i < n; i++) {
        const la = ok(a[i * 4], a[i * 4 + 1], a[i * 4 + 2]);
        const lb = ok(b[i * 4], b[i * 4 + 1], b[i * 4 + 2]);
        sum += Math.hypot(la[0] - lb[0], la[1] - lb[1], la[2] - lb[2]);
      }
      return sum / n;
    };

    const outs = { g7: rG7.outPng, im_fs: imFs, im_nodither: imNo, lospec_box: los };
    const mets = {};
    const x4Paths = {};
    for (const m of methods) {
      mets[m] = speckleMetrics(outs[m], P, GW, GH);
      mets[m].meanOklabDEvsLanczos = meanOklabDE(outs[m], refLanczos1x);
      x4Paths[m] = join(dir, `${m}_x4.png`);
      execFileSync("magick", [outs[m], "-filter", "point", "-scale", `${SCALE * 100}%`, x4Paths[m]]);
      assertExactNearest(outs[m], x4Paths[m], GW, GH, SCALE);
    }

    // Labelled comparison sheet (reference + 4 methods, all x4 = 384px tiles).
    const refTile = join(dir, "ref_tile.png");
    execFileSync("magick", [inpAbs, "-crop", `${cw}x${ch}+${cx}+${cy}`, "+repage", "-filter", "Lanczos", "-resize", `${GW * SCALE}x${GH * SCALE}!`, refTile]);
    const labelTile = (label, img, out) =>
      execFileSync("magick", ["-size", `${GW * SCALE}x34`, "xc:#181a20", "-fill", "#f0f2f5", "-pointsize", "17", "-gravity", "center", "-annotate", "+0+0", label, img, "-append", out]);
    const labelledCols = [
      ["Reference crop (Lanczos)", refTile],
      ["G7 full chain (1x->x4)", x4Paths.g7],
      ["IM Mitchell+FS remap (x4)", x4Paths.im_fs],
      ["IM Mitchell -dither None (x4)", x4Paths.im_nodither],
      ["Box mean remap (Lospec, x4)", x4Paths.lospec_box],
    ];
    const labelledArgs = [];
    for (let i = 0; i < labelledCols.length; i++) {
      const colPng = join(dir, `labelled_col_${i}.png`);
      labelTile(labelledCols[i][0], labelledCols[i][1], colPng);
      labelledArgs.push(colPng);
    }
    const labelledSheet = join(dir, "labelled_sheet.png");
    execFileSync("magick", [...labelledArgs, "+append", labelledSheet]);

    // Blind A/B/C/D sheet: original crop thumbnail on far left (marked REF), 4 method columns in random order labelled only A/B/C/D.
    const blindOrder = [...methods];
    let seedHash = 0;
    for (let c = 0; c < item.id.length; c++) seedHash = (seedHash * 131 + item.id.charCodeAt(c)) >>> 0;
    const rng = mulberry32(20270113 + seedHash + (cond.id === "auto32" ? 7 : 999));
    for (let i = blindOrder.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [blindOrder[i], blindOrder[j]] = [blindOrder[j], blindOrder[i]];
    }
    const letters = ["A", "B", "C", "D"];
    const blindCols = [];
    for (let i = 0; i < blindOrder.length; i++) {
      const colPng = join(dir, `blind_col_${letters[i]}.png`);
      labelTile(`Sample ${letters[i]}`, x4Paths[blindOrder[i]], colPng);
      blindCols.push(colPng);
      blindKeys.push({ cond: cond.id, cat: item.id, letter: letters[i], method: blindOrder[i] });
    }
    const refBlindCol = join(dir, "blind_col_ref.png");
    labelTile("Reference (crop)", refTile, refBlindCol);
    const blindSheet = join(dir, "blind_sheet.png");
    execFileSync("magick", [refBlindCol, ...blindCols, "+append", blindSheet]);

    results.push({
      cond: cond.id, cat: item.id, cn: item.cn,
      palette: P, paletteSize: P.length,
      crop: { x: cx, y: cy, w: cw, h: ch },
      radiusUsed: rG7.res.radiusUsed, stages: rG7.res.stages,
      determinism: { pixelIdentical: idemPix, paletteIdentical: idemPalette },
      luaPreviewNearestVerified: true,
      allPreviewsNearestVerified: true,
      internalSpeck: {
        speckBefore: rG7.res.speckBefore, speckAfter: rG7.res.speckAfter,
        finalSpeck4: rG7.res.finalSpeck4, finalSpeck8: rG7.res.finalSpeck8,
      },
      metrics: mets,
      paths: { ...outs, refTile, labelledSheet, blindSheet, g7PrevLua: prevPng },
    });
    console.log(`${cond.id}/${item.id}: done; rPix4 g7=${mets.g7.rPix4.toFixed(4)} im_fs=${mets.im_fs.rPix4.toFixed(4)} im_no=${mets.im_nodither.rPix4.toFixed(4)} lospec=${mets.lospec_box.rPix4.toFixed(4)}`);
  }
}

writeFileSync(join(WORK, "results_raw.json"), JSON.stringify(results, null, 2));
writeFileSync(join(WORK, "blind_key.json"), JSON.stringify(blindKeys, null, 2));

// Summary table helper (used before unblinding too).
const pct = (a, b) => (b > 0 ? (100 * (a - b)) / b : 0);
console.log("\n=== auto32 summary (drop% vs baselines; positive = G7 fewer specks) ===");
for (const r of results.filter((x) => x.cond === "auto32")) {
  const m = r.metrics;
  console.log(`${r.cat.padEnd(14)} P4: G7=${m.g7.rPix4.toFixed(4)} IMfs=${m.im_fs.rPix4.toFixed(4)} (${pct(m.g7.rPix4, m.im_fs.rPix4).toFixed(1)}% drop) IMno=${m.im_nodither.rPix4.toFixed(4)} (${pct(m.g7.rPix4, m.im_nodither.rPix4).toFixed(1)}%) Lospec=${m.lospec_box.rPix4.toFixed(4)} (${pct(m.g7.rPix4, m.lospec_box.rPix4).toFixed(1)}%) | comps4 cnt drop vs IMfs=${pct(m.g7.speckComps4, m.im_fs.speckComps4).toFixed(1)}% Lospec=${pct(m.g7.speckComps4, m.lospec_box.speckComps4).toFixed(1)}% | rComp4 drop vs IMfs=${pct(m.g7.rComp4, m.im_fs.rComp4).toFixed(1)}% Lospec=${pct(m.g7.rComp4, m.lospec_box.rComp4).toFixed(1)}%`);
}
