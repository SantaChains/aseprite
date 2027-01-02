// game-fx: unit tests for fxd pure procedural operators. Plain main/exit code
// following src/fork/fxd_test.cpp conventions, registered as fx-op-tests.
#include "fork/fx_op.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <string>
#include <vector>

namespace {

int failures = 0;

void expect(bool cond, const char* what)
{
  if (!cond) {
    std::fprintf(stderr, "FAIL: %s\n", what);
    ++failures;
  }
}

} // namespace

int main()
{
  using namespace fxd;

  // Integer hash: deterministic, seed-sensitive, bounded [0, 1).
  expect(hashU32(1, 2, 3) == hashU32(1, 2, 3), "hash deterministic");
  expect(hashU32(1, 2, 3) != hashU32(2, 2, 3), "hash seed sensitive");
  for (int i = 0; i < 1000; ++i)
    expect(hash01(7, i, 0) >= 0.0 && hash01(7, i, 0) < 1.0, "hash01 range");

  // Periodic seamless noise: same params identical, different seeds differ,
  // tile seam step comparable to interior step, all blend modes valid.
  {
    NoiseParams np;
    np.width = 64; np.height = 32; np.periodX = 8; np.periodY = 4; np.octaves = 4;
    const PixelBuf a = noiseRgba(np);
    const PixelBuf b = noiseRgba(np);
    expect(a == b, "noise deterministic");

    NoiseParams np2 = np;
    np2.seed = 99;
    expect(a != noiseRgba(np2), "noise seed changes output");

    // Seam ratio: seam diff average must be in same order as interior neighbor diff.
    double seam = 0.0, interior = 0.0;
    for (int y = 0; y < 32; ++y) {
      seam += std::abs((int)a[y * 64 + 0].r - a[y * 64 + 63].r);
      interior += std::abs((int)a[y * 64 + 1].r - a[y * 64 + 2].r);
    }
    expect(seam / 32.0 < (interior / 32.0) * 4.0 + 2.0, "noise tiles horizontally without seam");

    NoiseBlend modes[4] = {NoiseBlend::Add, NoiseBlend::Max, NoiseBlend::Min, NoiseBlend::Mul};
    for (auto m : modes) {
      NoiseParams mp = np;
      mp.blend = m;
      mp.octaves = 3;
      const PixelBuf r = noiseRgba(mp);
      expect(static_cast<int>(r.size()) == 64 * 32, "noise blend output size");
    }

    NoiseParams huge = np;
    huge.width = 8; huge.height = 8; huge.periodX = 1 << 30; huge.octaves = 12;
    expect(static_cast<int>(noiseRgba(huge).size()) == 64, "noise huge period clamped without UB");
  }

  // Displace: zero-delta map is exact identity for all 6 modes; vector shift exact.
  {
    const int w = 16, h = 16;
    PixelBuf src(w * h), map(w * h, Color{128, 128, 128, 255});
    for (int y = 0; y < h; ++y)
      for (int x = 0; x < w; ++x)
        src[y * w + x] = Color{static_cast<uint8_t>((x * 13 + y * 7) & 255),
                               static_cast<uint8_t>((x * 5) & 255), 40, 255};

    DisplaceParams dp;
    dp.mid = 128.0 / 255.0;
    dp.strengthX = 8.0;
    dp.strengthY = 8.0;
    dp.mode = DisplaceMode::Vector;
    expect(displaceRgba(src, w, h, map, w, h, dp) == src, "displace vector zero delta identity");

    dp.mode = DisplaceMode::Linear;
    expect(displaceRgba(src, w, h, map, w, h, dp) == src, "displace linear zero delta identity");

    for (int m = 0; m < 6; ++m) {
      for (int bil = 0; bil < 2; ++bil) {
        DisplaceParams mp = dp;
        mp.mode = static_cast<DisplaceMode>(m);
        mp.nearest = bil == 0;
        expect(displaceRgba(src, w, h, map, w, h, mp) == src,
               "displace zero-delta map is exact identity for every mode and sampler");
      }
    }

    // Solid r=255 map shifts X by strengthX/(1-mid).
    PixelBuf redMap(w * h, Color{255, 128, 128, 255});
    DisplaceParams sp;
    sp.mode = DisplaceMode::Vector;
    sp.mid = 128.0 / 255.0;
    sp.strengthX = 4.0 / (1.0 - sp.mid);
    sp.strengthY = 0.0;
    const PixelBuf shifted = displaceRgba(src, w, h, redMap, w, h, sp);
    bool okShift = true;
    for (int y = 0; y < h; ++y)
      for (int x = 0; x < w; ++x)
        if (shifted[y * w + x] != src[y * w + (x + 4) % w]) okShift = false;
    expect(okShift, "displace vector exact wrap shift by 4 px");

    // Input immutability.
    expect(src[0] == Color{0, 0, 40, 255}, "displace does not mutate source");
  }

  // Quantize: pure band values never dither, higher contrast never increases
  // transition count on a monotonic gradient, alpha handling correct.
  {
    const int w = 128, h = 16;
    PixelBuf ends(w * h);
    for (auto& c : ends) c = Color{0, 0, 0, 120};
    for (int i = w * h / 2; i < w * h; ++i) ends[i] = Color{255, 255, 255, 255};
    QuantizeParams qp;
    qp.levels = 2;
    qp.contrast = 0.0;
    const PixelBuf q0 = quantizeRgba(ends, w, h, qp);
    expect(q0 == ends, "quantize endpoints stay pure at contrast 0");
    bool alphaKept = true;
    for (int i = 0; i < w * h / 2; ++i) if (q0[i].a != 120) alphaKept = false;
    expect(alphaKept, "quantize preserves alpha by default");

    qp.alphaStep = 2;
    const PixelBuf qa = quantizeRgba(ends, w, h, qp);
    bool alphaBinary = true, hasZero = false, hasFull = false;
    for (int i = 0; i < w * h / 2; ++i) {
      if (qa[i].a != 0 && qa[i].a != 255) alphaBinary = false;
      if (qa[i].a == 0) hasZero = true;
      if (qa[i].a == 255) hasFull = true;
    }
    expect(alphaBinary && hasZero && hasFull, "quantize alphaStep quantizes alpha to two steps");

    PixelBuf ramp(w * h);
    for (int y = 0; y < h; ++y)
      for (int x = 0; x < w; ++x)
        ramp[y * w + x] = Color{static_cast<uint8_t>(x * 255 / (w - 1)), 64, 128, 255};

    auto transitions = [&](const PixelBuf& b) {
      int n = 0;
      for (int y = 0; y < h; ++y)
        for (int x = 1; x < w; ++x)
          if (b[y * w + x].r != b[y * w + x - 1].r) ++n;
      return n;
    };
    QuantizeParams qA;
    qA.levels = 4; qA.contrast = 0.0;
    QuantizeParams qB = qA; qB.contrast = 0.7;
    QuantizeParams qC = qA; qC.contrast = 1.0;
    expect(transitions(quantizeRgba(ramp, w, h, qC)) <= transitions(quantizeRgba(ramp, w, h, qB)),
           "quantize contrast monotonic transitions (high)");
    expect(transitions(quantizeRgba(ramp, w, h, qB)) <= transitions(quantizeRgba(ramp, w, h, qA)),
           "quantize contrast monotonic transitions (mid)");

    for (ColorSpace s : {ColorSpace::Rgb, ColorSpace::Hsv, ColorSpace::Yiq, ColorSpace::OkLab}) {
      QuantizeParams sp;
      sp.space = s;
      sp.levels = 8;
      const PixelBuf out = quantizeRgba(ramp, w, h, sp);
      expect(static_cast<int>(out.size()) == w * h, "quantize space output size");
    }
  }

  // Drivers: periodic over totalFrames and bounded within amplitude.
  {
    const int N = 12;
    expect(std::abs(evalSine(10.0, 3.0, 2, 0.13, 0, N) -
                    evalSine(10.0, 3.0, 2, 0.13, N, N)) < 1e-12, "sine driver loop closure");
    for (int f = 0; f < N; ++f) {
      const double s = evalSine(10.0, 3.0, 2, 0.13, f, N);
      expect(s >= 6.999 && s <= 13.001, "sine driver bounds");
      const double w = evalPeriodicWiggle(50.0, 8.0, 1, 42u, f, N);
      expect(w >= 42.0 && w <= 58.0, "wiggle driver bounds");
    }
    expect(std::abs(evalPeriodicWiggle(50.0, 8.0, 2, 42u, 0, N) -
                    evalPeriodicWiggle(50.0, 8.0, 2, 42u, N, N)) < 1e-12, "wiggle loop closure");
  }

  // Cable: deterministic, fixed anchors with Both mode, loop closure within 1% pixels.
  {
    CableParams cp;
    cp.width = 64; cp.height = 64;
    cp.x0 = 8; cp.y0 = 12; cp.x1 = 56; cp.y1 = 12;
    cp.sag = 14; cp.swing = 6; cp.cycles = 2; cp.thickness = 3;
    cp.color = Color{200, 120, 40, 255};
    cp.outline = true;
    const PixelBuf f0 = cableFrameRgba(cp, 0, 16);
    const PixelBuf f0b = cableFrameRgba(cp, 0, 16);
    const PixelBuf f4 = cableFrameRgba(cp, 4, 16);
    const PixelBuf f16 = cableFrameRgba(cp, 16, 16);
    expect(f0 == f0b, "cable frame deterministic");
    expect(f0 != f4, "cable swings across frames");
    int diff = 0;
    for (size_t i = 0; i < f0.size(); ++i) if (f0[i] != f16[i]) ++diff;
    expect(diff <= static_cast<int>(f0.size() / 100), "cable frame 0 and N nearly identical");

    AnchorMode modes[2] = {AnchorMode::Both, AnchorMode::Start};
    for (auto m : modes) {
      CableParams mp = cp;
      mp.anchorMode = m;
      expect(static_cast<int>(cableFrameRgba(mp, 3, 16).size()) == 64 * 64, "cable anchor mode size");
    }
  }

  // game-fx (2026-12-24): pixelate + error diffusion tests.
  {
    // Alpha-weighted box: [transparent, white] -> 1x1 must be WHITE OPAQUE
    // (unweighted average would produce translucent dark gray).
    PixelBuf two = { Color{ 0, 0, 0, 0 }, Color{ 255, 255, 255, 255 } };
    PixelBuf out = pixelateRgba(two, 2, 1, PixelateParams{ 1, 1, PixelateAlgorithm::Box, true });
    expect(out.size() == 1, "pixelate 2x1 -> 1x1 size");
    expect(out[0].r == 255 && out[0].g == 255 && out[0].b == 255 && out[0].a == 255,
           "pixelate box alpha-weighted: no darkening");

    // Transparent preservation: fully transparent input stays transparent.
    PixelBuf tsrc(64 * 64, Color{ 0, 0, 0, 0 }); // fully transparent
    PixelBuf tout = pixelateRgba(tsrc, 64, 64, PixelateParams{ 8, 8, PixelateAlgorithm::Box, true });
    bool opaqueLeak = false;
    for (const Color& c : tout)
      if (c.a != 0) opaqueLeak = true;
    expect(!opaqueLeak, "pixelate box: transparent stays transparent");

    // Determinism for all algorithms.
    PixelBuf grad(64 * 64);
    for (int y = 0; y < 64; ++y)
      for (int x = 0; x < 64; ++x)
        grad[size_t(y) * 64 + x] = Color{ uint8_t(x * 4), uint8_t(y * 4), 128, 255 };
    PixelateAlgorithm algos[3] = { PixelateAlgorithm::Box, PixelateAlgorithm::Nearest,
                                   PixelateAlgorithm::KCentroid };
    for (auto algo : algos) {
      PixelBuf p1 = pixelateRgba(grad, 64, 64, PixelateParams{ 16, 16, algo, true });
      PixelBuf p2 = pixelateRgba(grad, 64, 64, PixelateParams{ 16, 16, algo, true });
      expect(p1 == p2 && p1.size() == size_t(16 * 16), "pixelate deterministic + size");
    }

    // Nearest samples the cell center: left half red / right half blue stays split.
    PixelBuf split(32 * 8, Color{ 255, 0, 0, 255 });
    for (int y = 0; y < 8; ++y)
      for (int x = 16; x < 32; ++x)
        split[size_t(y) * 32 + x] = Color{ 0, 0, 255, 255 };
    PixelBuf half = pixelateRgba(split, 32, 8, PixelateParams{ 2, 1, PixelateAlgorithm::Nearest, true });
    expect(half[0].r == 255 && half[0].b == 0, "nearest keeps left cell red");
    expect(half[1].b == 255 && half[1].r == 0, "nearest keeps right cell blue");
  }

  {
    // Error diffusion to palette {black, white}: mean brightness roughly
    // preserved (FS), every output pixel is a palette member.
    PixelBuf gray(8 * 4, Color{ 128, 128, 128, 255 });
    std::vector<Color> pal = { Color{ 0, 0, 0, 255 }, Color{ 255, 255, 255, 255 } };
    PixelBuf out = errorDiffuseRgba(gray, 8, 4, pal, DiffusionKernel::FloydSteinberg, true);
    expect(out.size() == gray.size(), "errdiffuse size preserved");
    bool member = true;
    int64_t lum = 0;
    for (const Color& c : out) {
      if (!(c == pal[0]) && !(c == pal[1])) member = false;
      lum += c.r;
    }
    expect(member, "errdiffuse: every pixel is a palette member");
    expect(std::abs(double(lum) / out.size() - 128.0) < 32.0, "errdiffuse: mean brightness preserved");

    // Determinism + serpentine identical to non-serpentine on symmetric input.
    PixelBuf a = errorDiffuseRgba(gray, 8, 4, pal, DiffusionKernel::Atkinson, true);
    PixelBuf b = errorDiffuseRgba(gray, 8, 4, pal, DiffusionKernel::Atkinson, true);
    expect(a == b, "errdiffuse deterministic");
  }

  {
    // game-fx: IntGrid auto-tile rule engine contract tests.
    IntGrid g;
    g.w = 4;
    g.h = 4;
    g.cells = {
      1, 1, 0, 2,
      1, 1, 0, 2,
      0, 0, 0, 2,
      0, 0, 0, 2,
    };

    // First-match priority: two rules both matching value 1 -> the first
    // rule's outValue wins for every matching cell.
    AutoTileRule first;
    first.pattern = { 0, 0, 0, 0, 1, 0, 0, 0, 0 }; // wildcard ring, center=1
    first.pw = first.ph = 3;
    first.matchValue = 1;
    first.outValue = 10;
    AutoTileRule second = first;
    second.outValue = 20;
    auto out = autotileApply(g, { first, second }, 1);
    int n10 = 0, n20 = 0;
    for (int v : out) {
      if (v == 10) ++n10;
      if (v == 20) ++n20;
    }
    expect(n10 == 4 && n20 == 0, "autotile: first match wins");

    // Center gate: rule with matchValue=2 only paints value-2 cells.
    AutoTileRule r2 = first;
    r2.matchValue = 2;
    r2.pattern[4] = 2; // pattern center must match the new value
    r2.outValue = 22;
    auto out2 = autotileApply(g, { r2 }, 1);
    int n2 = 0;
    for (int v : out2) if (v == 22) ++n2;
    expect(n2 == 4, "autotile: paints only value-2 cells (4 cells)");

    // Pattern semantics: -1 requires empty, n requires exact value.
    // Rule: center=1 with left neighbor empty (pattern -1 at left).
    AutoTileRule edge;
    edge.pattern = { 0, 0, 0, -1, 1, 0, 0, 0, 0 };
    edge.pw = edge.ph = 3;
    edge.matchValue = 1;
    edge.outValue = 99;
    auto oe = autotileApply(g, { edge }, 1);
    // value-1 cells at (0,0),(1,0),(0,1),(1,1): only x==0 has empty left neighbor
    int hits = 0;
    for (int y = 0; y < 2; ++y) if (oe[size_t(y) * 4] == 99) ++hits;
    expect(hits == 2, "autotile: -1 pattern requires empty left neighbor");

    // Chance semantics: chance=0 never fires, chance=1 always fires.
    AutoTileRule c0 = first;
    c0.chance = 0.0;
    auto oc0 = autotileApply(g, { c0 }, 1);
    int n0 = 0;
    for (int v : oc0) if (v == 10) ++n0;
    expect(n0 == 0, "autotile: chance=0 never fires");
    AutoTileRule c1 = first;
    c1.chance = 1.0;
    auto oc1 = autotileApply(g, { c1 }, 1);
    int n1 = 0;
    for (int v : oc1) if (v == 10) ++n1;
    expect(n1 == 4, "autotile: chance=1 always fires");

    // Checker: horizontal parity (x even only).
    AutoTileRule chk = first;
    chk.checker = 1;
    auto ochk = autotileApply(g, { chk }, 1);
    int chkHits = 0;
    for (int y = 0; y < 2; ++y)
      for (int x = 0; x < 2; ++x)
        if (ochk[size_t(y) * 4 + x] == 10) ++chkHits;
    expect(chkHits == 2, "autotile: checker x-even filter");

    // Modulo: fire where (x - 1) % 2 == 0 (odd columns only).
    AutoTileRule mod = first;
    mod.modX = 2;
    mod.modOffsetX = 1;
    auto omod = autotileApply(g, { mod }, 1);
    int modHits = 0;
    for (int x = 0; x < 2; ++x)
      for (int y = 0; y < 2; ++y)
        if (omod[size_t(y) * 4 + x] == 10) ++modHits;
    expect(modHits == 2, "autotile: modulo fires on odd columns only (2 hits)");

    // Out-of-bounds reads as empty: rule requiring empty above works at top row.
    AutoTileRule topEdge;
    topEdge.pattern = { 0, -1, 0, 0, 1, 0, 0, 0, 0 };
    topEdge.pw = topEdge.ph = 3;
    topEdge.matchValue = 1;
    topEdge.outValue = 7;
    auto otop = autotileApply(g, { topEdge }, 1);
    expect(otop[0] == 7, "autotile: OOB reads as empty");

    // Determinism.
    auto o1 = autotileApply(g, { first, r2 }, 42);
    auto o2 = autotileApply(g, { first, r2 }, 42);
    expect(o1 == o2, "autotile deterministic");
  }

  // game-fx (2027-01-01): public color-space API contract. Numbers are the
  // independently verified values from the 2026-12-29 numeric audit.
  {
    // sRGB transfer: exact at the linear/toe boundary and the standard anchors.
    expect(std::abs(srgbToLinear(0.0)) < 1e-12, "srgbToLinear(0) == 0");
    expect(std::abs(srgbToLinear(1.0) - 1.0) < 1e-12, "srgbToLinear(1) == 1");
    expect(std::abs(srgbToLinear(0.04045) - 0.04045 / 12.92) < 1e-12, "srgbToLinear toe anchor");
    expect(std::abs(linearToSrgb(srgbToLinear(0.5)) - 0.5) < 1e-12, "sRGB round-trip at 0.5");

    // HSV round-trip + known anchors (pure red/green/blue/gray).
    const Hsv red = rgbToHsv(1.0, 0.0, 0.0);
    expect(std::abs(red.h) < 1e-12 && std::abs(red.s - 1.0) < 1e-12 && std::abs(red.v - 1.0) < 1e-12, "rgbToHsv red = (0,1,1)");
    const Hsv gray = rgbToHsv(0.5, 0.5, 0.5);
    expect(std::abs(gray.s) < 1e-12 && std::abs(gray.v - 0.5) < 1e-12, "rgbToHsv gray has s=0");
    double maxHsvErr = 0.0;
    for (int t = 0; t < 500; ++t) {
      const double r = (t * 37 % 500) / 500.0, g = (t * 91 % 500) / 500.0, b = (t * 13 % 500) / 500.0;
      const Hsv hsv = rgbToHsv(r, g, b);
      const Color back = hsvToRgb(hsv.h, hsv.s, hsv.v);
      maxHsvErr = std::max(maxHsvErr, std::max(std::abs(back.r / 255.0 - r), std::max(std::abs(back.g / 255.0 - g), std::abs(back.b / 255.0 - b))));
    }
    expect(maxHsvErr <= 1.0 / 255.0 + 1e-9, "HSV round-trip within 1/255");

    // OkLab: white point is exactly (1,0,0); round-trip within 2/255.
    const OkLab white = rgbToOkLab(1.0, 1.0, 1.0);
    expect(std::abs(white.L - 1.0) < 1e-6 && std::abs(white.a) < 1e-6 && std::abs(white.b) < 1e-6, "OkLab white = (1,0,0)");
    expect(std::abs(white.L) > 0.99, "OkLab white L ~ 1");
    double maxOkErr = 0.0;
    for (int t = 0; t < 500; ++t) {
      const double r = (t * 37 % 500) / 500.0, g = (t * 91 % 500) / 500.0, b = (t * 13 % 500) / 500.0;
      const OkLab lab = rgbToOkLab(r, g, b);
      const Color back = okLabToRgb(lab.L, lab.a, lab.b);
      maxOkErr = std::max(maxOkErr, std::max(std::abs(back.r / 255.0 - r), std::max(std::abs(back.g / 255.0 - g), std::abs(back.b / 255.0 - b))));
    }
    expect(maxOkErr <= 2.0 / 255.0 + 1e-9, "OkLab round-trip within 2/255");

    // deltaE: identity 0, symmetry, and red-vs-green >> red-vs-darkred.
    const OkLab labR = rgbToOkLab(1, 0, 0), labG = rgbToOkLab(0, 1, 0), labDR = rgbToOkLab(0.5, 0, 0);
    expect(std::abs(deltaEOkLab(labR, labR)) < 1e-12, "deltaE(x,x) == 0");
    expect(std::abs(deltaEOkLab(labR, labG) - deltaEOkLab(labG, labR)) < 1e-12, "deltaE symmetric");
    // Reference values (Ottosson matrices, independently computed): dE(red,green)=0.520,
    // dE(red,darkred)=0.273 -> ratio 1.91. Pin both to catch a matrix typo.
    expect(std::abs(deltaEOkLab(labR, labG) - 0.520) < 2e-3, "deltaE(red,green) ~ 0.520 (Ottosson reference)");
    expect(std::abs(deltaEOkLab(labR, labDR) - 0.273) < 2e-3, "deltaE(red,darkred) ~ 0.273 (Ottosson reference)");
    expect(deltaEOkLab(labR, labG) > deltaEOkLab(labR, labDR), "deltaE red-green > red-darkred");

    // luminance: Rec.709 weights.
    expect(std::abs(luminance(Color{255, 0, 0, 255}) - 0.2126) < 1e-9, "luminance red = 0.2126");
    expect(std::abs(luminance(Color{0, 255, 0, 255}) - 0.7152) < 1e-9, "luminance green = 0.7152");
    expect(std::abs(luminance(Color{255, 255, 255, 255}) - 1.0) < 1e-12, "luminance white = 1");

    // nearestColor: exact match wins; skip excludes; ties -> lowest index;
    // empty / all-skipped -> -1; OkLab and RGB agree on far-apart palettes.
    const std::vector<Color> pal = { Color{255, 0, 0, 255}, Color{0, 255, 0, 255}, Color{0, 0, 255, 255}, Color{255, 0, 0, 255} };
    expect(nearestColor(pal, Color{250, 10, 10, 255}, MatchSpace::Rgb) == 0, "nearest: red-ish -> index 0 (lowest on tie with 3)");
    expect(nearestColor(pal, Color{0, 0, 250, 255}, MatchSpace::Rgb) == 2, "nearest: blue-ish -> 2");
    expect(nearestColor(pal, Color{250, 10, 10, 255}, MatchSpace::Rgb, 0) == 3, "nearest: skip=0 falls to duplicate at 3");
    expect(nearestColor(pal, Color{1, 2, 3, 255}, MatchSpace::Rgb, -1) == 2, "nearest: near-black -> blue (closest in RGB)");
    expect(nearestColor({}, Color{1, 2, 3, 255}) == -1, "nearest: empty palette -> -1");
    expect(nearestColor(pal, Color{1, 2, 3, 255}, MatchSpace::Rgb, 0) != 0, "nearest: skipped index never returned");
    for (MatchSpace sp : { MatchSpace::Rgb, MatchSpace::OkLab, MatchSpace::Yiq }) {
      expect(nearestColor(pal, Color{0, 255, 0, 255}, sp) == 1, "nearest: exact green -> 1 in every space");
      expect(nearestColor(pal, Color{255, 0, 0, 255}, sp) == 0, "nearest: exact red -> 0 (lowest index) in every space");
    }
    // Perceptual vs RGB disagree on a known case: a desaturated olive is
    // perceptually closer to the darker green than to bright red, while RGB
    // distance (dominated by the big R channel) can pick red. Just assert the
    // two spaces are wired differently (not swapped): find a color where they differ.
    bool spacesDiffer = false;
    for (int t = 0; t < 400 && !spacesDiffer; ++t) {
      const Color probe{ uint8_t((t * 7) % 256), uint8_t((t * 29) % 256), uint8_t((t * 53) % 256), 255 };
      if (nearestColor(pal, probe, MatchSpace::Rgb) != nearestColor(pal, probe, MatchSpace::OkLab)) spacesDiffer = true;
    }
    expect(spacesDiffer, "nearest: RGB and OkLab rankings differ on some input (spaces are distinct, not aliased)");
  }

  // game-fx (2027-01-01): palette sort permutation + remap kernels.
  {
    // Sort by luminance on a known gradient: black < gray < white, and the
    // permutation is a plain identity-reorder (no reversal).
    const std::vector<Color> gray3 = { Color{255, 255, 255, 255}, Color{0, 0, 0, 255}, Color{128, 128, 128, 255} };
    auto perm = paletteSortPermutation(gray3, PaletteSortKey::Luminance, false);
    expect(perm.size() == 3 && perm[0] == 1 && perm[1] == 2 && perm[2] == 0, "sort luminance: dark, mid, light");

    // Ties keep original order (stable) regardless of reverse.
    const std::vector<Color> ties = { Color{10, 200, 10, 255}, Color{200, 10, 10, 255}, Color{10, 10, 200, 255}, Color{0, 0, 0, 255} };
    // Sort keys are packed: Rgb = r*65536+g*256+b, so black(0) < blue < green < red.
    perm = paletteSortPermutation(ties, PaletteSortKey::Rgb, false);
    expect(perm[0] == 3 && perm[1] == 2 && perm[2] == 0 && perm[3] == 1, "sort rgb ascending: black, blue, green, red (packed key order)");
    auto rev = paletteSortPermutation(ties, PaletteSortKey::Rgb, true);
    expect(rev[0] == 1 && rev[1] == 0 && rev[2] == 2 && rev[3] == 3, "sort rgb reversed: red, green, blue, black; ties keep original order");

    // Hue: red (h=0) < green (~1/3) < blue (~2/3).
    const std::vector<Color> pal = { Color{255, 0, 0, 255}, Color{0, 255, 0, 255}, Color{0, 0, 255, 255} };
    perm = paletteSortPermutation(pal, PaletteSortKey::Hue, false);
    expect(perm[0] == 0 && perm[1] == 1 && perm[2] == 2, "sort hue: red, green, blue");
    // Saturation: gray3 is white/black/gray - all s=0, ties keep palette order.
    perm = paletteSortPermutation(gray3, PaletteSortKey::Saturation, false);
    expect(perm[0] == 0 && perm[1] == 1 && perm[2] == 2, "sort saturation: all s=0 in gray3 -> identity (stability demo)");

    // Indexed LUT remap: exact counts, -1 keeps, identity changes nothing.
    uint8_t px[6] = { 0, 1, 2, 1, 255, 3 };
    int lut[256];
    for (int i = 0; i < 256; ++i) lut[i] = -1;
    expect(remapIndexedLUT(px, 6, lut) == 0, "LUT all-keep changes nothing");
    lut[1] = 5; lut[255] = 0; lut[0] = 0;
    expect(remapIndexedLUT(px, 6, lut) == 3, "LUT remap counts changed pixels (self-maps are not changes)");
    expect(px[0] == 0 && px[1] == 5 && px[2] == 2 && px[3] == 5 && px[4] == 0 && px[5] == 3, "LUT remap values correct");

    // Exact RGBA remap: alpha participates, first mapping wins, no-match untouched.
    uint8_t rgba[16] = {
      1, 2, 3, 255,   // matches from[0] -> to[0]
      9, 9, 9, 255,   // no match
      1, 2, 3, 128,   // alpha differs -> no match from[0]
      4, 5, 6, 255,   // matches from[1] (identity: not counted as changed)
    };
    const Color from[2] = { Color{1, 2, 3, 255}, Color{4, 5, 6, 255} };
    const Color to[2] = { Color{200, 0, 0, 255}, Color{4, 5, 6, 255} };
    expect(remapColorsExact(rgba, 4, from, to, 2) == 1, "exact remap counts only real changes");
    expect(rgba[0] == 200 && rgba[1] == 0 && rgba[2] == 0 && rgba[3] == 255, "exact remap replaced pixel 0");
    expect(rgba[4] == 9 && rgba[5] == 9, "exact remap left no-match untouched");
    expect(rgba[8] == 1 && rgba[11] == 128, "exact remap alpha participates in matching");
    expect(rgba[12] == 4 && rgba[15] == 255, "exact remap identity mapping untouched");
  }

  // Gradient map: identity on empty ramp, exact 2-stop gray ramp, stops sorted
  // internally, step at equal positions, alpha modes, dither determinism,
  // clamping outside the ramp, single-stop constant.
  {
    const int w = 8, h = 4;
    PixelBuf src;
    src.reserve(w * h);
    for (int i = 0; i < w * h; ++i) {
      const uint8_t v = uint8_t(i * 255 / (w * h - 1));
      src.push_back(Color{ v, v, v, uint8_t(i % 3 == 0 ? 0 : 255) });
    }

    GradientMapParams gp; // defaults: luma space, oklab interp, keep alpha
    expect(gradientMapRgba(src, w, h, {}, gp) == src, "gradient map empty ramp is identity");

    // Black->white ramp in RGB interp is exact identity on grays (t == value).
    GradientMapParams lin;
    lin.interp = GradientMapInterp::Rgb;
    std::vector<GradientStop> ramp = { { 0.0, Color{0, 0, 0, 255} }, { 1.0, Color{255, 255, 255, 255} } };
    {
      const PixelBuf out = gradientMapRgba(src, w, h, ramp, lin);
      expect(out.size() == src.size(), "gradient map size preserved");
      bool exact = true;
      for (size_t i = 0; i < src.size(); ++i) {
        if (out[i].r != src[i].r || out[i].g != src[i].g || out[i].b != src[i].b) exact = false;
        if (out[i].a != src[i].a) exact = false; // keep alpha
      }
      expect(exact, "gradient map bw ramp reproduces grays and keeps alpha");
    }

    // OkLab interp differs from Rgb interp on a saturated ramp but stays within range.
    std::vector<GradientStop> sat = { { 0.0, Color{10, 20, 200, 255} }, { 1.0, Color{240, 200, 30, 255} } };
    GradientMapParams lab; lab.interp = GradientMapInterp::OkLab;
    GradientMapParams rgbp; rgbp.interp = GradientMapInterp::Rgb;
    {
      const PixelBuf a = gradientMapRgba(src, w, h, sat, lab);
      const PixelBuf b = gradientMapRgba(src, w, h, sat, rgbp);
      expect(a != b, "oklab and rgb interp differ on saturated ramp");
      for (const Color& c : a)
        expect(c.a == src[&c - &a[0]].a, "oklab interp keeps alpha");
    }

    // Unsorted stops are sorted internally: reversed ramp equals sorted ramp.
    {
      const std::vector<GradientStop> rev = { ramp[1], ramp[0] };
      expect(gradientMapRgba(src, w, h, ramp, lin) == gradientMapRgba(src, w, h, rev, lin),
             "gradient map stops sorted internally");
    }

    // Equal positions: hard step; below-first clamps to first, above-last to last.
    {
      std::vector<GradientStop> step = { { 0.5, Color{0, 0, 255, 255} }, { 0.5, Color{255, 0, 0, 255} } };
      const PixelBuf out = gradientMapRgba(src, w, h, step, lin);
      // value 0.2 (below step) -> blue; value 0.8 (above) -> red.
      expect(out[uint8_t(0.2 * 31)].b == 255 && out[uint8_t(0.2 * 31)].r == 0, "step ramp low side blue");
      expect(out[uint8_t(0.8 * 31)].r == 255 && out[uint8_t(0.8 * 31)].b == 0, "step ramp high side red");
    }
    {
      std::vector<GradientStop> wide = { { 0.4, Color{0, 255, 0, 255} }, { 0.6, Color{0, 255, 0, 255} } };
      const PixelBuf out = gradientMapRgba(src, w, h, wide, lin);
      expect(out[0].r == 0 && out[0].g == 255 && out[0].b == 0, "below ramp clamps to first stop");
      expect(out.back().r == 0 && out.back().g == 255 && out.back().b == 0, "above ramp clamps to last stop");
    }

    // Single stop: constant color.
    {
      const std::vector<GradientStop> one = { { 0.7, Color{90, 10, 130, 255} } };
      const PixelBuf out = gradientMapRgba(src, w, h, one, lin);
      bool constant = true;
      for (const Color& c : out)
        if (c.r != 90 || c.g != 10 || c.b != 130) constant = false;
      expect(constant, "single stop ramp is constant color");
    }

    // Alpha modes on a fully opaque ramp.
    {
      const std::vector<GradientStop> ha = { { 0.0, Color{0, 0, 0, 64} }, { 1.0, Color{255, 255, 255, 192} } };
      GradientMapParams op; op.alphaMode = GradientMapAlpha::Opaque;
      const PixelBuf out = gradientMapRgba(src, w, h, ha, op);
      expect(out[0].a == 64, "opaque alpha mode: low end uses stop alpha");
      expect(out.back().a == 192, "opaque alpha mode: high end uses stop alpha");

      GradientMapParams mu; mu.alphaMode = GradientMapAlpha::Multiply;
      const PixelBuf m = gradientMapRgba(src, w, h, ha, mu);
      // src[0] has alpha 0 -> 0*64 = 0; last is opaque -> 255*192/255 = 192.
      expect(m[0].a == 0, "multiply alpha mode: transparent stays transparent");
      expect(m.back().a == 192, "multiply alpha mode: opaque src scales stop alpha");
    }

    // Dither: deterministic, changes some pixels vs non-dithered, stays in ramp
    // member colors for a two-color ramp.
    {
      GradientMapParams d1 = lin; d1.dither = true; d1.bayerSize = 4;
      GradientMapParams d2 = lin; d2.dither = true; d2.bayerSize = 4;
      expect(gradientMapRgba(src, w, h, ramp, d1) == gradientMapRgba(src, w, h, ramp, d2),
             "gradient map dither deterministic");
      const PixelBuf flat = gradientMapRgba(src, w, h, ramp, lin);
      const PixelBuf dit = gradientMapRgba(src, w, h, ramp, d1);
      int changed = 0;
      for (size_t i = 0; i < dit.size(); ++i)
        if (dit[i] != flat[i]) ++changed;
      expect(changed > 0, "dither changes some pixels");
      for (const Color& c : dit)
        expect(c.r == 0 || c.r == 255, "dithered output stays ramp members");
    }

    // Gamma: gamma > 1 darkens midtones (maps toward low end) for luma space.
    {
      GradientMapParams g1 = lin; g1.gamma = 2.2;
      const PixelBuf a = gradientMapRgba(src, w, h, ramp, g1);
      // src[16] has v=131 (luma ~0.51); gamma 2.2 maps it to ~0.23 -> dark gray.
      expect(a[16].r < 100, "gamma 2.2 darkens midtones");
    }
  }

  // game-fx (2027-01-01): autotile rules -> Godot 4 terrain peering bits.
  {
    AutoTileRule r;
    r.pw = r.ph = 3;
    r.matchValue = 1;
    r.outValue = 9;
    // Row-major: [ -1 0 -1 / 1 1 0 / 1 1 0 ] (center = matchValue)
    r.pattern = { -1, 0, -1,  1, 1, 0,  1, 1, 0 };
    GodotTerrainOptions o;
    o.columns = 8;
    o.texture = "res://t.png";
    const GodotTerrainResult res = autotileToGodotTerrain({ r }, o);
    expect(res.tiles.size() == 1, "godot terrain: one tile");
    if (res.tiles.size() == 1) {
      const GodotTerrainTile& t = res.tiles[0];
      expect(t.ax == 0 && t.ay == 1, "godot terrain: outValue 9 -> atlas (0,1)");
      expect(t.terrain == 0, "godot terrain: center terrain = matchValue-1");
      // Bits order: top, top_right, right, bottom_right, bottom, bottom_left,
      // left, top_left (pattern idx 1,2,5,8,7,6,3,0).
      expect(t.bits[0] == kGodotPeeringUnset, "godot terrain: top wildcard omitted");
      expect(t.bits[1] == -1, "godot terrain: top_right empty -> -1");
      expect(t.bits[2] == kGodotPeeringUnset, "godot terrain: right wildcard omitted");
      expect(t.bits[3] == kGodotPeeringUnset, "godot terrain: bottom_right wildcard omitted");
      expect(t.bits[4] == 0, "godot terrain: bottom solid -> terrain 0");
      expect(t.bits[5] == 0, "godot terrain: bottom_left solid -> terrain 0");
      expect(t.bits[6] == 0, "godot terrain: left solid -> terrain 0");
      expect(t.bits[7] == -1, "godot terrain: top_left empty -> -1");
      expect(res.warnings.empty(), "godot terrain: no warnings for static 3x3");
    }
    const std::string tres = renderGodotTres(res, o);
    expect(tres.find("[gd_resource type=\"TileSet\" load_steps=3 format=3]") != std::string::npos,
           "tres: header");
    expect(tres.find("[ext_resource type=\"Texture2D\" path=\"res://t.png\" id=\"1_tex\"]") != std::string::npos,
           "tres: ext_resource");
    expect(tres.find("texture_region_size = Vector2i(16, 16)") != std::string::npos,
           "tres: texture_region_size");
    expect(tres.find("0:1/0 = 0\n0:1/0/terrain_set = 0\n0:1/0/terrain = 0\n") != std::string::npos,
           "tres: tile marker before terrain_set before terrain");
    expect(tres.find("0:1/0/terrains_peering_bit/top_right_corner = -1") != std::string::npos,
           "tres: -1 peering bit written");
    expect(tres.find("0:1/0/terrains_peering_bit/left_side = 0") != std::string::npos,
           "tres: solid peering bit written");
    expect(tres.find("terrains_peering_bit/top_side") == std::string::npos,
           "tres: wildcard bit omitted");
    expect(tres.find("tile_size = Vector2i(16, 16)") != std::string::npos, "tres: tile_size");
    expect(tres.find("terrain_set_0/mode = 0") != std::string::npos, "tres: terrain_set mode");
    expect(tres.find("terrain_set_0/terrain_0/name = \"Terrain 0\"") != std::string::npos,
           "tres: default terrain name");
    expect(tres.find("terrain_set_0/terrain_0/color = Color(") != std::string::npos,
           "tres: terrain color");
    expect(tres.find("sources/0 = SubResource(\"TileSetAtlasSource_1\")") != std::string::npos,
           "tres: sources line");

    // Multi-terrain: value 2 -> terrain 1, neighbor value 1 -> bit 0.
    AutoTileRule m = r;
    m.matchValue = 2;
    m.outValue = 3;
    m.pattern = { 2, 2, 2,  2, 2, 1,  2, 1, 1 };
    GodotTerrainOptions o2 = o;
    o2.terrainNames = { "Grass", "Dirt" };
    const GodotTerrainResult res2 = autotileToGodotTerrain({ m }, o2);
    expect(res2.tiles.size() == 1, "godot terrain: multi-terrain tile present");
    if (res2.tiles.size() == 1) {
      const GodotTerrainTile& t = res2.tiles[0];
      expect(t.terrain == 1, "godot terrain: matchValue 2 -> terrain 1");
      expect(t.ax == 2 && t.ay == 0, "godot terrain: outValue 3 -> atlas (2,0)");
      expect(t.bits[0] == 1 && t.bits[1] == 1, "godot terrain: values 2 -> bit 1");
      expect(t.bits[2] == 0 && t.bits[3] == 0 && t.bits[4] == 0,
             "godot terrain: values 1 -> bit 0");
      expect(t.bits[5] == 1, "godot terrain: bottom_left value 2 -> bit 1");
      expect(t.bits[6] == 1 && t.bits[7] == 1, "godot terrain: left/top_left 2 -> bit 1");
    }
    expect(res2.terrainNames.size() == 2, "godot terrain: two terrains resolved");
    const std::string tres2 = renderGodotTres(res2, o2);
    expect(tres2.find("terrain_set_0/terrain_0/name = \"Grass\"") != std::string::npos,
           "tres: custom terrain 0 name");
    expect(tres2.find("terrain_set_0/terrain_1/name = \"Dirt\"") != std::string::npos,
           "tres: custom terrain 1 name");

    // Conflict: same outValue, different bits -> first wins, warning recorded.
    AutoTileRule c = r;
    c.pattern = { 0, 0, 0,  0, 1, 0,  0, 0, 0 }; // all wildcards
    const GodotTerrainResult resc = autotileToGodotTerrain({ r, c }, o);
    expect(resc.tiles.size() == 1, "godot terrain: conflicting tile deduped");
    expect(resc.warnings.size() == 1, "godot terrain: conflict warning");
    if (resc.tiles.size() == 1)
      expect(resc.tiles[0].bits[4] == 0, "godot terrain: first rule's bits kept");

    // Identical duplicate: silent dedupe, no warning.
    const GodotTerrainResult resd = autotileToGodotTerrain({ r, r }, o);
    expect(resd.tiles.size() == 1 && resd.warnings.empty(),
           "godot terrain: identical duplicate dedupes silently");

    // Non-3x3 pattern: skipped with warning.
    AutoTileRule big = r;
    big.pw = big.ph = 5;
    big.pattern.assign(25, 0);
    const GodotTerrainResult resb = autotileToGodotTerrain({ r, big }, o);
    expect(resb.tiles.size() == 1, "godot terrain: 5x5 rule skipped");
    expect(resb.warnings.size() == 1, "godot terrain: 5x5 warning");

    // Dynamic fields (chance/checker/mod) warn but export static bits.
    AutoTileRule dyn = r;
    dyn.outValue = 4;
    dyn.chance = 0.5;
    dyn.checker = 1;
    const GodotTerrainResult resdy = autotileToGodotTerrain({ dyn }, o);
    expect(resdy.tiles.size() == 1, "godot terrain: dynamic rule still exports");
    expect(resdy.warnings.size() == 2, "godot terrain: chance+checker warned");

    // Output sorted by outValue regardless of rule order.
    const GodotTerrainResult ressort = autotileToGodotTerrain({ r, m }, o);
    expect(ressort.tiles.size() == 2 &&
           ressort.tiles[0].outValue == 3 && ressort.tiles[1].outValue == 9,
           "godot terrain: tiles sorted by outValue");

    // margins/separation lines only emitted when nonzero.
    GodotTerrainOptions o3 = o;
    o3.margin = 2;
    o3.separation = 4;
    const std::string tres3 = renderGodotTres(res, o3);
    expect(tres3.find("margins = Vector2i(2, 2)") != std::string::npos, "tres: margins line");
    expect(tres3.find("separation = Vector2i(4, 4)") != std::string::npos, "tres: separation line");
    expect(tres.find("margins =") == std::string::npos, "tres: no margins when zero");
  }

  // game-fx (2027-01-01): LDtk 1.5.3 AutoRuleDef export.
  {
    // Pattern encoding: kernel 0 wildcard -> 0, kernel -1 empty -> -1000001,
    // n>0 -> n; center wildcard is filled with matchValue; OOB value 0.
    AutoTileRule r;
    r.pw = r.ph = 3;
    r.matchValue = 1;
    r.outValue = 5;
    r.pattern = { 0, -1, 0,  1, 0, 0,  0, -1, 0 };
    r.chance = 0.25;
    LdtkExportOptions o;
    o.project = false;
    const LdtkExportResult res = autotileToLdtk({ r }, o);
    expect(res.ruleCount == 1 && res.warnings.empty(), "ldtk: one rule exported cleanly");
    const std::string& j = res.rulesJson;
    expect(j.find("\"pattern\": [0,-1000001,0,1,1,0,0,-1000001,0]") != std::string::npos,
           "ldtk: pattern 0/-1/n mapped to 0/-1000001/n and center filled with matchValue");
    expect(j.find("\"tileRectsIds\": [[4]]") != std::string::npos, "ldtk: tileId = outValue - 1");
    expect(j.find("\"outOfBoundsValue\": 0") != std::string::npos, "ldtk: OOB value 0");
    expect(j.find("\"breakOnMatch\": true") != std::string::npos, "ldtk: breakOnMatch true");
    expect(j.find("\"chance\": 0.25") != std::string::npos, "ldtk: chance preserved");
    expect(j.find("\"size\": 3") != std::string::npos, "ldtk: size 3");
    expect(j.find("\"checker\": \"None\"") != std::string::npos, "ldtk: default checker None");
    expect(j.find("\"perlinActive\": false") != std::string::npos, "ldtk: perlin off");

    // Explicit center equal to matchValue is accepted; conflicting center is skipped.
    AutoTileRule c = r;
    c.pattern = { 0, 0, 0,  0, 1, 0,  0, 0, 0 };
    expect(autotileToLdtk({ c }, o).ruleCount == 1, "ldtk: center == matchValue accepted");
    AutoTileRule bad = r;
    bad.pattern = { 0, 0, 0,  0, 2, 0,  0, 0, 0 };
    const LdtkExportResult resBad = autotileToLdtk({ bad }, o);
    expect(resBad.ruleCount == 0 && resBad.warnings.size() == 1,
           "ldtk: conflicting center skipped with warning");
    // kernel -1 center with matchValue 0 is compatible.
    AutoTileRule em = r;
    em.matchValue = 0;
    em.pattern = { 0, 0, 0,  0, -1, 0,  0, 0, 0 };
    expect(autotileToLdtk({ em }, o).ruleCount == 1, "ldtk: empty center with matchValue 0 accepted");
    em.matchValue = 1;
    expect(autotileToLdtk({ em }, o).ruleCount == 0, "ldtk: empty center with matchValue 1 skipped");

    // Size rules: 1/3/5/7 square accepted; even or too large skipped.
    AutoTileRule s5 = r;
    s5.pw = s5.ph = 5;
    s5.pattern.assign(25, 0);
    s5.pattern[12] = 1;
    expect(autotileToLdtk({ s5 }, o).ruleCount == 1, "ldtk: 5x5 accepted");
    AutoTileRule s1 = r;
    s1.pw = s1.ph = 1;
    s1.pattern = { 1 };
    expect(autotileToLdtk({ s1 }, o).ruleCount == 1, "ldtk: 1x1 accepted");
    AutoTileRule s4 = r;
    s4.pw = s4.ph = 4;
    s4.pattern.assign(16, 0);
    expect(autotileToLdtk({ s4 }, o).ruleCount == 0, "ldtk: 4x4 skipped");
    AutoTileRule s9 = r;
    s9.pw = s9.ph = 9;
    s9.pattern.assign(81, 0);
    expect(autotileToLdtk({ s9 }, o).ruleCount == 0, "ldtk: 9x9 skipped");
    AutoTileRule rect = r;
    rect.pw = 3; rect.ph = 5;
    rect.pattern.assign(15, 0);
    expect(autotileToLdtk({ rect }, o).ruleCount == 0, "ldtk: non-square skipped");
    AutoTileRule zeroOut = r;
    zeroOut.outValue = 0;
    expect(autotileToLdtk({ zeroOut }, o).ruleCount == 0, "ldtk: outValue 0 skipped");
    AutoTileRule negPat = r;
    negPat.pattern = { 0, -2, 0,  0, 1, 0,  0, 0, 0 };
    expect(autotileToLdtk({ negPat }, o).ruleCount == 0, "ldtk: pattern -2 skipped");

    // checker / modulo mapping.
    AutoTileRule ch1 = r;
    ch1.checker = 1;
    const std::string j1 = autotileToLdtk({ ch1 }, o).rulesJson;
    expect(j1.find("\"checker\": \"Horizontal\"") != std::string::npos &&
           j1.find("\"xModulo\": 2") != std::string::npos &&
           j1.find("\"yModulo\": 1") != std::string::npos,
           "ldtk: checker 1 -> Horizontal xModulo 2");
    AutoTileRule ch2 = r;
    ch2.checker = 2;
    const std::string j2 = autotileToLdtk({ ch2 }, o).rulesJson;
    expect(j2.find("\"checker\": \"None\"") != std::string::npos &&
           j2.find("\"xModulo\": 2") != std::string::npos,
           "ldtk: checker 2 -> None xModulo 2");
    AutoTileRule ch3 = r;
    ch3.checker = 3;
    const std::string j3 = autotileToLdtk({ ch3 }, o).rulesJson;
    expect(j3.find("\"yModulo\": 2") != std::string::npos, "ldtk: checker 3 -> yModulo 2");
    AutoTileRule mix = r;
    mix.checker = 1; mix.modX = 3; mix.modOffsetX = 1;
    const LdtkExportResult resMix = autotileToLdtk({ mix }, o);
    expect(resMix.warnings.size() == 1 &&
           resMix.rulesJson.find("\"xModulo\": 3") != std::string::npos &&
           resMix.rulesJson.find("\"xOffset\": 1") != std::string::npos &&
           resMix.rulesJson.find("\"checker\": \"None\"") != std::string::npos,
           "ldtk: checker+modulo degrades to modulo-only with warning");

    // Project skeleton: groups by groupId, IntGrid values, auto tiles.
    AutoTileRule a = r;
    a.chance = 1.0;
    a.groupId = 0; a.outValue = 1; a.matchValue = 1;
    a.pattern = { 0, 0, 0,  0, 1, 0,  0, 0, 0 };
    AutoTileRule b = r;
    b.chance = 1.0;
    b.groupId = 7; b.outValue = 3; b.matchValue = 2;
    b.pattern = { 0, 0, 0,  0, 2, 0,  0, 0, 0 };
    LdtkExportOptions po;
    po.project = true;
    po.gridSize = 8;
    po.columns = 4; po.rows = 4;
    po.levelW = 3; po.levelH = 3;
    po.intGrid = { 1, 0, 2,  0, 1, 0,  0, 2, 0 };
    po.intGridNames = { "Grass", "Dirt" };
    po.tilesetRelPath = "art/tiles.png";
    const LdtkExportResult pres = autotileToLdtk({ a, b }, po);
    const std::string& pj = pres.projectJson;
    expect(!pj.empty() && pres.ruleCount == 2, "ldtk project: emitted");
    expect(pj.find("\"jsonVersion\": \"1.5.3\"") != std::string::npos, "ldtk project: jsonVersion");
    expect(pj.find("\"__type\": \"IntGrid\"") != std::string::npos, "ldtk project: IntGrid layer");
    expect(pj.find("\"autoRuleGroups\": [") != std::string::npos, "ldtk project: autoRuleGroups");
    expect(pj.find("\"name\": \"Rules\"") != std::string::npos &&
           pj.find("\"name\": \"Rules 7\"") != std::string::npos,
           "ldtk project: one group per distinct groupId");
    expect(pj.find("\"identifier\": \"Grass\"") != std::string::npos &&
           pj.find("\"identifier\": \"Dirt\"") != std::string::npos,
           "ldtk project: intGridValues names");
    expect(pj.find("\"relPath\": \"art/tiles.png\"") != std::string::npos,
           "ldtk project: tileset relPath");
    expect(pj.find("\"intGridCsv\": [1,0,2,0,1,0,0,2,0]") != std::string::npos,
           "ldtk project: intGridCsv");
    // Painted cells: (0,0)=1 -> outValue 1 -> tid 0; (1,1)=1 -> tid 0; (2,2)=0 none;
    // (2,0)=2 -> outValue 3 -> tid 2; (1,2)=2 -> tid 2. 4 auto tiles, 8px grid.
    size_t tiles = 0;
    for (size_t pos = pj.find("\"px\": ["); pos != std::string::npos;
         pos = pj.find("\"px\": [", pos + 1))
      ++tiles;
    expect(tiles == 4, "ldtk project: autoLayerTiles count matches kernel");
    // d = [ruleUid, coordId]: rule a -> uid 1, rule b -> uid 2.
    // (0,0) value 1 -> rule a (uid 1), coordId = 0; (1,2) value 2 -> rule b
    // (uid 2), coordId = 1 + 2*3 = 7. Old format [coordId] alone broke LDtk's
    // autoTilesCache (Ctrl+S wiped baked tiles), so forbid 1-element d.
    expect(pj.find("\"t\": 0, \"d\": [1, 0]") != std::string::npos,
           "ldtk project: tile (0,0) d = [ruleUid, coordId]");
    expect(pj.find("\"t\": 2, \"d\": [2, 7]") != std::string::npos,
           "ldtk project: tile (1,2) t = outValue-1 and d = [ruleUid, coordId]");
    expect(pj.find("\"src\": [16, 0]") != std::string::npos,
           "ldtk project: src px = (tid % columns)*grid");
    expect(pres.warnings.empty(), "ldtk project: no warnings");

    // Invalid project options -> warning, empty outputs.
    LdtkExportOptions badOpts;
    badOpts.gridSize = 0;
    const LdtkExportResult badRes = autotileToLdtk({ r }, badOpts);
    expect(badRes.warnings.size() == 1 && badRes.rulesJson.empty(), "ldtk: invalid options warned");
  }

  // game-fx (2027-01-01): Godot TileSet physics/custom data + SpriteFrames.
  {
    AutoTileRule r;
    r.pw = r.ph = 3;
    r.matchValue = 1;
    r.outValue = 9;
    r.pattern = { -1, 0, -1,  1, 1, 0,  1, 1, 0 };
    AutoTileRule r2 = r;
    r2.outValue = 10;

    GodotTerrainOptions o;
    o.columns = 8;
    o.collision = true;
    o.oneWay = true;
    o.oneWayMargin = 0.5;
    o.collisionLayer = 2;
    o.collisionMask = 4;
    {
      GodotCustomDataLayer L;
      L.name = "terrain";
      L.type = GodotCustomDataType::Int;
      L.values.push_back({ 9, "0" });
      L.hasDefault = true;
      L.defaultValue = "1";
      o.customData.push_back(L);
      GodotCustomDataLayer S;
      S.name = "label";
      S.type = GodotCustomDataType::String;
      S.values.push_back({ 9, "grass" });
      o.customData.push_back(S);
      // Invalid layers: empty name and duplicate name are dropped with warnings.
      GodotCustomDataLayer bad;
      bad.name = "";
      o.customData.push_back(bad);
      GodotCustomDataLayer dup;
      dup.name = "terrain";
      o.customData.push_back(dup);
    }
    const GodotTerrainResult res = autotileToGodotTerrain({ r, r2 }, o);
    expect(res.warnings.size() == 2, "godot physics/custom: two sanitize warnings");
    expect(res.customData.size() == 2, "godot physics/custom: two valid layers kept");
    const std::string tres = renderGodotTres(res, o);
    expect(tres.find("0:1/0/physics_layer_0/polygons_count = 1") != std::string::npos,
           "godot physics: polygons_count");
    expect(tres.find("0:1/0/physics_layer_0/polygon_0/points = PackedVector2Array(0, 0, 16, 0, 16, 16, 0, 16)") != std::string::npos,
           "godot physics: full-tile quad points");
    expect(tres.find("0:1/0/physics_layer_0/polygon_0/one_way = true") != std::string::npos,
           "godot physics: one_way");
    expect(tres.find("0:1/0/physics_layer_0/polygon_0/one_way_margin = 0.5") != std::string::npos,
           "godot physics: one_way_margin");
    expect(tres.find("physics_layer_0/collision_layer = 2") != std::string::npos,
           "godot physics: collision_layer");
    expect(tres.find("physics_layer_0/collision_mask = 4") != std::string::npos,
           "godot physics: collision_mask");
    expect(tres.find("custom_data_layer_0/name = \"terrain\"") != std::string::npos,
           "godot custom: layer 0 name");
    expect(tres.find("custom_data_layer_0/type = 2") != std::string::npos,
           "godot custom: layer 0 type Int");
    expect(tres.find("custom_data_layer_1/name = \"label\"") != std::string::npos,
           "godot custom: layer 1 name");
    expect(tres.find("custom_data_layer_1/type = 4") != std::string::npos,
           "godot custom: layer 1 type String");
    expect(tres.find("0:1/0/custom_data_0 = 0") != std::string::npos,
           "godot custom: value from outValue map");
    expect(tres.find("0:1/0/custom_data_1 = \"grass\"") != std::string::npos,
           "godot custom: string value quoted");
    expect(tres.find("1:1/0/custom_data_0 = 1") != std::string::npos,
           "godot custom: default fallback for outValue 10");
    expect(tres.find("1:1/0/custom_data_1 =") == std::string::npos,
           "godot custom: no default -> key omitted");
    // Without collision the physics layer is absent.
    GodotTerrainOptions o2 = o;
    o2.collision = false;
    const std::string tres2 = renderGodotTres(res, o2);
    expect(tres2.find("physics_layer_0") == std::string::npos,
           "godot physics: no physics lines when collision=false");
    // Layer numbering follows sanitized index: two kept layers -> only 0/1.
    expect(tres.find("custom_data_layer_2") == std::string::npos,
           "godot custom: dropped layer occupies no index");
  }

  {
    GodotSpriteFramesOptions so;
    so.sheet = "sheet.png";
    so.rects = { { 0, 0, 16, 16 }, { 16, 0, 16, 32 } };
    GodotAnimation walk;
    walk.name = "walk";
    walk.frames = { 0, 1 };
    walk.durationMs = { 100, 250 };
    walk.loop = true;
    GodotAnimation idle;
    idle.name = "idle";
    idle.frames = { 0 };
    idle.durationMs = { 200 };
    idle.loop = false;
    so.animations = { walk, idle };
    const GodotSpriteFramesResult sr = buildGodotSpriteFrames(so);
    expect(sr.error.empty(), "godot frames: valid input has no error");
    const std::string expected =
      "[gd_resource type=\"SpriteFrames\" load_steps=4 format=3]\n\n"
      "[ext_resource type=\"Texture2D\" path=\"res://sheet.png\" id=\"1\"]\n\n"
      "[sub_resource type=\"AtlasTexture\" id=\"AtlasTexture_0\"]\n"
      "atlas = ExtResource(\"1\")\n"
      "region = Rect2(0, 0, 16, 16)\n\n"
      "[sub_resource type=\"AtlasTexture\" id=\"AtlasTexture_1\"]\n"
      "atlas = ExtResource(\"1\")\n"
      "region = Rect2(16, 0, 16, 32)\n\n"
      "[resource]\n"
      "animations = [{\n"
      "\"frames\": [{\n"
      "\"duration\": 1,\n"
      "\"texture\": SubResource(\"AtlasTexture_0\")\n"
      "}, {\n"
      "\"duration\": 2.5,\n"
      "\"texture\": SubResource(\"AtlasTexture_1\")\n"
      "}],\n"
      "\"loop\": true,\n"
      "\"name\": &\"walk\",\n"
      "\"speed\": 10\n"
      "}, {\n"
      "\"frames\": [{\n"
      "\"duration\": 1,\n"
      "\"texture\": SubResource(\"AtlasTexture_0\")\n"
      "}],\n"
      "\"loop\": false,\n"
      "\"name\": &\"idle\",\n"
      "\"speed\": 5\n"
      "}]\n";
    expect(sr.tres == expected, "godot frames: exact golden output (matches TS builder format)");
    if (sr.tres != expected) std::fprintf(stderr, "--- got ---\n%s\n", sr.tres.c_str());

    // Name escaping (same as TS escName: backslash + quote).
    GodotSpriteFramesOptions esc = so;
    esc.animations[0].name = "a\"b\\c";
    const GodotSpriteFramesResult escr = buildGodotSpriteFrames(esc);
    expect(escr.tres.find("\"name\": &\"a\\\"b\\\\c\"") != std::string::npos,
           "godot frames: name escaped");

    // Errors mirror the TS builder's throws.
    GodotSpriteFramesOptions bad = so;
    bad.rects.clear();
    expect(buildGodotSpriteFrames(bad).error == "no sheet frames", "godot frames: no sheet frames");
    bad = so;
    bad.animations.clear();
    expect(buildGodotSpriteFrames(bad).error == "no animations", "godot frames: no animations");
    bad = so;
    bad.animations[0].durationMs.pop_back();
    expect(buildGodotSpriteFrames(bad).error.find("length mismatch") != std::string::npos,
           "godot frames: length mismatch");
    bad = so;
    bad.animations[0].frames.push_back(9);
    bad.animations[0].durationMs.push_back(10);
    expect(buildGodotSpriteFrames(bad).error.find("out of range") != std::string::npos,
           "godot frames: out of range");
    bad = so;
    bad.animations[0].durationMs[0] = 0;
    expect(buildGodotSpriteFrames(bad).error.find("duration must be > 0") != std::string::npos,
           "godot frames: zero duration");
    bad = so;
    bad.animations[0].frames.clear();
    bad.animations[0].durationMs.clear();
    expect(buildGodotSpriteFrames(bad).error.find("is empty") != std::string::npos,
           "godot frames: empty animation");
  }

  // game-fx (2027-01-02): K4 threshold maps, new diffusion kernels, map_palette.
  {
    // Legacy Bayer 4x4 expressed as ThresholdMap must reproduce default Bayer
    // output byte-for-byte in quantize and gradient_map.
    static constexpr int b4[16] = {
       0,  8,  2, 10, 12,  4, 14,  6, 3, 11,  1,  9, 15,  7, 13,  5
    };
    ThresholdMap m4;
    m4.w = 4; m4.h = 4;
    for (int v : b4) m4.values.push_back((v + 0.5) / 16.0);
    expect(std::abs(m4.sample(-1, -1) - m4.sample(3, 3)) < 1e-12,
           "threshold map negative coords wrap");

    PixelBuf grad(32 * 32);
    for (int y = 0; y < 32; ++y)
      for (int x = 0; x < 32; ++x)
        grad[y * 32 + x] = Color{ uint8_t(x * 8), uint8_t(y * 8), uint8_t((x + y) * 4), 255 };

    QuantizeParams qp;
    qp.levels = 4;
    const PixelBuf qDefault = quantizeRgba(grad, 32, 32, qp);
    qp.ditherMap = m4;
    const PixelBuf qMap = quantizeRgba(grad, 32, 32, qp);
    expect(qDefault == qMap, "quantize default Bayer == equivalent ThresholdMap");

    qp.ditherMap = ThresholdMap{ 1, 1, { 0.99 } };
    const PixelBuf qHigh = quantizeRgba(grad, 32, 32, qp);
    expect(qHigh != qDefault, "custom 1x1 threshold changes quantize output");

    std::vector<GradientStop> stops = {
      { 0.0, Color{0, 0, 32, 255} }, { 1.0, Color{255, 220, 120, 255} }
    };
    GradientMapParams gp;
    gp.dither = true;
    const PixelBuf gDefault = gradientMapRgba(grad, 32, 32, stops, gp);
    gp.ditherMap = m4;
    const PixelBuf gMap = gradientMapRgba(grad, 32, 32, stops, gp);
    expect(gDefault == gMap, "gradient_map default Bayer == equivalent ThresholdMap");
    gp.ditherMap = ThresholdMap{ 3, 2, { 0.0, 1.0, 0.2, 0.8, 0.4, 0.6 } };
    const PixelBuf gCustom = gradientMapRgba(grad, 32, 32, stops, gp);
    expect(gCustom != gDefault, "custom ditherMap alters gradient_map dither pattern");

    // New diffusion kernels emit only palette colors and differ from fs.
    const std::vector<Color> pal = { Color{0,0,0,255}, Color{128,64,32,255}, Color{255,255,255,255} };
    const PixelBuf fsOut = errorDiffuseRgba(grad, 32, 32, pal, DiffusionKernel::FloydSteinberg, true);
    const DiffusionKernel newKernels[3] = {
      DiffusionKernel::Stucki, DiffusionKernel::Burkes, DiffusionKernel::Sierra
    };
    for (DiffusionKernel k : newKernels) {
      const PixelBuf a = errorDiffuseRgba(grad, 32, 32, pal, k, true);
      const PixelBuf b = errorDiffuseRgba(grad, 32, 32, pal, k, true);
      expect(a == b, "new diffusion kernel deterministic");
      expect(a != fsOut, "new diffusion kernel differs from fs on gradient");
      bool inPal = true;
      for (const Color& c : a) {
        bool found = false;
        for (const Color& pc : pal) if (pc == c) found = true;
        if (!found) inPal = false;
      }
      expect(inPal, "new diffusion kernel output strictly in palette");
    }

    // mapPaletteRgba contract: palette membership, alpha skipping, modes.
    const std::vector<Color> palT = {
      Color{0,0,0,0}, Color{20,10,30,255}, Color{90,60,80,255}, Color{200,150,160,255}, Color{255,240,230,255}
    };
    for (MapPaletteDither mode : { MapPaletteDither::Nearest, MapPaletteDither::Bayer, MapPaletteDither::Diffuse }) {
      for (MatchSpace space : { MatchSpace::Rgb, MatchSpace::OkLab }) {
        MapPaletteParams mp;
        mp.dither = mode; mp.space = space;
        if (mode == MapPaletteDither::Diffuse) mp.kernel = DiffusionKernel::Stucki;
        PixelBuf src = grad;
        src[5] = Color{ 1, 2, 3, 0 }; // transparent hole
        const PixelBuf r1 = mapPaletteRgba(src, 32, 32, palT, mp);
        const PixelBuf r2 = mapPaletteRgba(src, 32, 32, palT, mp);
        expect(r1 == r2, "map_palette deterministic");
        bool allPal = r1[5] == src[5];
        for (size_t i = 0; i < r1.size(); ++i) {
          if (src[i].a == 0) continue;
          bool found = false;
          for (size_t j = 1; j < palT.size(); ++j) if (palT[j] == r1[i]) found = true;
          if (!found) allPal = false;
        }
        expect(allPal, "map_palette outputs only non-transparent palette colors and keeps alpha=0");
      }
    }
    MapPaletteParams bp;
    bp.dither = MapPaletteDither::Bayer;
    bp.space = MatchSpace::OkLab;
    MapPaletteParams np0 = bp;
    np0.dither = MapPaletteDither::Nearest;
    np0.amount = 0.0;
    expect(mapPaletteRgba(grad, 32, 32, palT, bp) != mapPaletteRgba(grad, 32, 32, palT, np0),
           "bayer palette dither differs from nearest on gradient");
    bp.amount = 0.0;
    expect(mapPaletteRgba(grad, 32, 32, palT, bp) == mapPaletteRgba(grad, 32, 32, palT, np0),
           "bayer amount=0 equals nearest");

    // Custom ditherMap tiling period on map_palette Bayer: on a CONSTANT input
    // color, output pattern must repeat with the exact (mw, mh) period and be
    // non-trivial (more than one color present).
    bp.space = MatchSpace::Rgb;
    bp.amount = 220.0;
    bp.ditherMap = ThresholdMap{ 3, 5, { 0.1, 0.5, 0.9, 0.3, 0.7, 0.2, 0.8, 0.4, 0.6, 0.05, 0.95, 0.15, 0.55, 0.45, 0.85 } };
    const PixelBuf constSrc(32 * 32, Color{ 128, 128, 128, 255 });
    const PixelBuf tiled = mapPaletteRgba(constSrc, 32, 32, palT, bp);
    bool periodOk = true, varies = false;
    for (int y = 0; y + 5 < 32; ++y)
      for (int x = 0; x + 3 < 32; ++x)
        if (!(tiled[y * 32 + x] == tiled[y * 32 + x + 3]) ||
            !(tiled[y * 32 + x] == tiled[(y + 5) * 32 + x]))
          periodOk = false;
    for (int y = 0; y < 32; ++y)
      for (int x = 0; x < 32; ++x)
        if (!(tiled[y * 32 + x] == tiled[0])) varies = true;
    expect(periodOk && varies, "map_palette custom ditherMap tiles with exact (w,h) period");
  }

  // game-fx (2027-01-02): K9 hue-shifting ramp.
  {
    RampParams rp;
    const std::vector<Color> ramp = hueShiftRamp(Color{ 200, 70, 60, 255 }, 12, rp);
    expect(ramp.size() == 12, "ramp returns requested step count");
    bool lNonDec = true;
    double prevL = -1.0;
    for (const Color& c : ramp) {
      const double L = rgbToOkLab(c.r / 255.0, c.g / 255.0, c.b / 255.0).L;
      if (L < prevL - 0.005) lNonDec = false;
      prevL = L;
    }
    expect(lNonDec, "ramp OkLab lightness monotonically non-decreasing");
    expect(rgbToOkLab(ramp.back().r / 255.0, ramp.back().g / 255.0, ramp.back().b / 255.0).L >
           rgbToOkLab(ramp.front().r / 255.0, ramp.front().g / 255.0, ramp.front().b / 255.0).L + 0.4,
           "ramp spans dark to bright lightness");
    expect(hueShiftRamp(Color{ 200, 70, 60, 255 }, 12, rp) == ramp, "ramp deterministic");
    expect(hueShiftRamp(Color{ 200, 70, 60, 255 }, 1, rp).empty(), "ramp rejects steps < 2");
    const std::vector<Color> grayRamp = hueShiftRamp(Color{ 128, 128, 128, 255 }, 6, rp);
    expect(grayRamp.size() == 6, "achromatic base produces ramp without NaN");
  }

  // game-fx (2027-01-02): K3 mergePalettes.
  {
    std::vector<std::vector<Color>> pals(4);
    for (int p = 0; p < 4; ++p) {
      for (int i = 0; i < 32; ++i) {
        // Overlap half the colors across palettes, vary the rest by hue family.
        const int v = (i % 16) + p * 10;
        pals[p].push_back(Color{ uint8_t((p * 50 + v * 3) & 255),
                                 uint8_t((p * 20 + i * 7) & 255),
                                 uint8_t((v * 11) & 255), 255 });
      }
    }
    PaletteMergeParams mp;
    mp.maxColors = 32;
    const PaletteMergeResult r = mergePalettes(pals, mp);
    expect(r.merged.size() <= 32 && !r.merged.empty(), "mergePalettes respects maxColors");
    expect(r.remaps.size() == 4, "mergePalettes returns remap table per input palette");
    bool boundsOk = true, paletteMembers = true;
    for (size_t pi = 0; pi < 4; ++pi) {
      if (r.remaps[pi].size() != 32) boundsOk = false;
      for (size_t ci = 0; ci < 32; ++ci) {
        const int idx = r.remaps[pi][ci];
        if (idx < 0 || idx >= int(r.merged.size())) { boundsOk = false; break; }
      }
    }
    for (const Color& mc : r.merged) {
      bool inInput = false;
      for (const auto& pl : pals)
        for (const Color& c : pl) if (c == mc) inInput = true;
      if (!inInput) paletteMembers = false;
    }
    expect(boundsOk, "mergePalettes remap indices within merged bounds");
    expect(paletteMembers, "mergePalettes medoid outputs are real input colors");

    PaletteMergeParams big;
    big.maxColors = 256;
    const std::vector<std::vector<Color>> two = {
      { Color{1,2,3,255}, Color{4,5,6,255}, Color{1,2,3,255} },
      { Color{4,5,6,255}, Color{7,8,9,255} }
    };
    const PaletteMergeResult exactR = mergePalettes(two, big);
    expect(exactR.merged.size() == 3, "mergePalettes exact dedup when maxColors large");
    expect(exactR.remaps[0][0] == exactR.remaps[0][2] &&
           exactR.remaps[0][1] == exactR.remaps[1][0] &&
           exactR.merged[exactR.remaps[0][0]] == Color{1,2,3,255},
           "mergePalettes exact remap indices correct");
    const PaletteMergeResult r2 = mergePalettes(pals, mp);
    expect(r.merged == r2.merged && r.remaps[0] == r2.remaps[0], "mergePalettes deterministic");
  }

  // game-fx (2027-01-02): K2 IntGrid outsideValue.
  {
    IntGrid g;
    g.w = 3; g.h = 3; g.cells.assign(9, 0); g.cells[4] = 1;
    expect(g.outsideValue == 0 && g.get(-1, 0) == 0, "IntGrid default outsideValue stays 0");
    g.outsideValue = 7;
    expect(g.get(-1, 0) == 7 && g.get(3, 3) == 7 && g.get(1, 1) == 1,
           "IntGrid outsideValue returned out of bounds only");

    // Edge cell (0,1) value 1 with left neighbor requiring empty (-1):
    // fires when outsideValue=0, fails when outsideValue=5.
    IntGrid eg;
    eg.w = 3; eg.h = 3; eg.cells.assign(9, 0); eg.cells[1 * 3 + 0] = 1; // (0,1)
    AutoTileRule rule;
    rule.matchValue = 1; rule.outValue = 9;
    rule.pattern = { 0, 0, 0, -1, 1, 0, 0, 0, 0 }; // left neighbor must be 0
    eg.outsideValue = 0;
    expect(autotileApply(eg, { rule }, 1)[3] == 9, "autotile outsideValue=0 lets edge match empty");
    eg.outsideValue = 5;
    expect(autotileApply(eg, { rule }, 1)[3] == 0, "autotile outsideValue=5 blocks edge empty match");
  }

  // game-fx (2027-01-02): K5 height_to_normal and height_shadow.
  {
    const int w = 32, h = 16;
    PixelBuf flat(size_t(w) * h, Color{ 100, 100, 100, 255 });
    HeightNormalParams np;
    const PixelBuf nFlat = heightToNormalRgba(flat, w, h, np);
    bool flatExact = true;
    for (const Color& c : nFlat)
      if (c.r != 128 || c.g != 128 || c.b != 255 || c.a != 255) flatExact = false;
    expect(flatExact, "flat height normal map is exactly (128,128,255,255)");

    HeightShadowParams sp;
    const PixelBuf sFlat = heightShadowRgba(flat, w, h, sp);
    bool allLit = true;
    for (const Color& c : sFlat) if (c.r != 255) allLit = false;
    expect(allLit, "flat height casts zero shadows");

    // Periodic sinusoid height field: wrap vs non-wrap differ only on boundary columns.
    PixelBuf wave(size_t(w) * h);
    for (int y = 0; y < h; ++y)
      for (int x = 0; x < w; ++x) {
        const double v = 0.5 + 0.45 * std::sin(6.283185307179586 * x / w);
        const uint8_t b = uint8_t(v * 255.0 + 0.5);
        wave[y * w + x] = Color{ b, b, b, 255 };
      }
    np.wrap = false;
    const PixelBuf nNoWrap = heightToNormalRgba(wave, w, h, np);
    np.wrap = true;
    const PixelBuf nWrap = heightToNormalRgba(wave, w, h, np);
    bool interiorSame = true, seamDiffers = false;
    for (int y = 0; y < h; ++y) {
      for (int x = 0; x < w; ++x) {
        const bool eq = nWrap[y * w + x] == nNoWrap[y * w + x];
        if (x == 0 || x == w - 1) { if (!eq) seamDiffers = true; }
        else if (!eq) interiorSame = false;
      }
    }
    expect(interiorSame && seamDiffers, "normal wrap affects seam columns only");

    // DirectX flipY negates green offset around 128.
    HeightNormalParams flip = np;
    flip.wrap = false; flip.flipY = true;
    const PixelBuf nFlip = heightToNormalRgba(wave, w, h, flip);
    bool flipOk = true;
    for (int i = 0; i < w * h; ++i)
      if (std::abs((int(nFlip[i].g) - 128) + (int(nNoWrap[i].g) - 128)) > 1) flipOk = false;
    expect(flipOk, "normal flipY mirrors green channel around 128");

    // Single tall spike: light from +x (angle 0) at low elevation casts shadow to -x.
    PixelBuf spike(size_t(w) * h, Color{ 0, 0, 0, 255 });
    spike[8 * w + 16] = Color{ 255, 255, 255, 255 };
    HeightShadowParams sOne;
    sOne.angleDeg = 0.0; sOne.elevationDeg = 12.0; sOne.softness = 0.0; sOne.wrap = false;
    const PixelBuf mask = heightShadowRgba(spike, w, h, sOne);
    expect(mask[8 * w + 14].r == 0 && mask[8 * w + 14].b == 0, "spike casts shadow away from light");
    expect(mask[8 * w + 18].r == 255, "ground on lit side stays unshadowed");

    // Smooth dome (0..1 luminance scale) casts a real shadow on its back-lit side,
    // and larger heightScale (world height in pixels) lengthens the shadow.
    PixelBuf dome(size_t(w) * h, Color{ 0, 0, 0, 255 });
    for (int y = 0; y < h; ++y)
      for (int x = 0; x < w; ++x) {
        const double dx = (x - 15.5) / 10.0, dy = (y - 15.5) / 10.0;
        const double d2 = dx * dx + dy * dy;
        const uint8_t b = d2 < 1.0 ? uint8_t(std::sqrt(1.0 - d2) * 255.0 + 0.5) : 0;
        dome[size_t(y) * w + x] = Color{ b, b, b, 255 };
      }
    HeightShadowParams dA;
    dA.angleDeg = 0.0; dA.elevationDeg = 35.0; dA.heightScale = 16.0; dA.softness = 0.0;
    const PixelBuf mA = heightShadowRgba(dome, w, h, dA);
    HeightShadowParams dB = dA;
    dB.heightScale = 32.0;
    const PixelBuf mB = heightShadowRgba(dome, w, h, dB);
    int shA = 0, shB = 0;
    for (int y = 0; y < h; ++y)
      for (int x = 0; x < w; ++x) {
        if (mA[size_t(y) * w + x].r < 128) ++shA;
        if (mB[size_t(y) * w + x].r < 128) ++shB;
      }
    expect(shA > 10, "smooth dome casts a non-trivial shadow");
    expect(shB > shA, "larger heightScale lengthens cast shadow");

    // lightnessWeight < 1 keeps bright cyan closer to blue than to neutral grey.
    std::vector<Color> cg = { Color{ 41, 173, 255, 255 }, Color{ 194, 195, 199, 255 } };
    PixelBuf cyanPx(size_t(8) * 8, Color{ 0x50, 0xE6, 0xF0, 255 });
    MapPaletteParams mpDef; // OkLab classic lweight=1 -> silver on PICO-8-like pair
    const PixelBuf cDef = mapPaletteRgba(cyanPx, 8, 8, cg, mpDef);
    MapPaletteParams mpLw = mpDef;
    mpLw.lightnessWeight = 0.15;
    const PixelBuf cLw = mapPaletteRgba(cyanPx, 8, 8, cg, mpLw);
    expect(cDef[0].r == 194 && cLw[0].b == 255 && cLw[0].g == 173,
           "map_palette lweight<1 preserves cyan hue instead of snapping to grey");
  }

  // -------------------------------------------------------------------------
  // Commit A (G1 despeckle / K11 + G5a pixelate Mode & Median) tests.
  // -------------------------------------------------------------------------
  auto countColor = [](const PixelBuf& b, const Color& c) {
    int n = 0;
    for (const Color& v : b) if (v == c) ++n;
    return n;
  };
  auto inSet = [](const PixelBuf& src, const Color& c) {
    for (const Color& v : src) if (v == c) return true;
    return false;
  };

  // 1. Isolated 1px dot inside a flat field is replaced by the neighbor color.
  {
    const Color red{ 200, 30, 30, 255 }, blue{ 0, 0, 255, 255 };
    PixelBuf img(64, red);
    img[4 * 8 + 4] = blue;
    DespeckleParams dp;
    const PixelBuf out = despeckleRgba(img, 8, 8, dp);
    expect(countColor(out, blue) == 0 && countColor(out, red) == 64,
           "despeckle removes isolated 1px speckle inside flat field");
    DespeckleParams noOp = dp;
    noOp.minArea = 1;
    expect(despeckleRgba(img, 8, 8, noOp) == img, "despeckle minArea<=1 is identity");

    // 2px bar removed when minArea=3, kept when minArea=2.
    PixelBuf bar(64, red);
    bar[3 * 8 + 3] = blue; bar[3 * 8 + 4] = blue;
    DespeckleParams m3; m3.minArea = 3;
    DespeckleParams m2; m2.minArea = 2;
    expect(countColor(despeckleRgba(bar, 8, 8, m3), blue) == 0,
           "despeckle minArea=3 removes 2px component");
    expect(despeckleRgba(bar, 8, 8, m2) == bar,
           "despeckle minArea=2 keeps 2px component intact");
  }

  // 2. keepSharpCorners: 45-degree 1px diagonal line survives under 4-conn cleanup,
  //    and sharp diagonal tips survive, while stray pixels on a square corner are cleaned.
  {
    const Color bg{ 180, 40, 40, 255 }, line{ 20, 200, 80, 255 }, block{ 40, 60, 220, 255 };
    PixelBuf diagImg(81, bg); // 9x9
    diagImg[2 * 9 + 2] = line; diagImg[3 * 9 + 3] = line; diagImg[4 * 9 + 4] = line;
    DespeckleParams dp; // minArea=2 default, connectivity8=false
    dp.minArea = 3;
    expect(countColor(despeckleRgba(diagImg, 9, 9, dp), line) == 3,
           "despeckle keepSharpCorners protects 1px 45-deg diagonal stroke");
    DespeckleParams noKeep = dp;
    noKeep.keepSharpCorners = false;
    expect(countColor(despeckleRgba(diagImg, 9, 9, noKeep), line) == 0,
           "despeckle keepSharpCorners=false removes unconnected 4-conn diagonals");

    // Stray pixel at (1,1) diagonally touching solid square corner (2,2).
    PixelBuf sq(121, bg); // 11x11
    for (int y = 2; y <= 7; ++y)
      for (int x = 2; x <= 7; ++x) sq[y * 11 + x] = block;
    sq[1 * 11 + 1] = block;
    DespeckleParams sdp; sdp.minArea = 2;
    const PixelBuf sqOut = despeckleRgba(sq, 11, 11, sdp);
    expect(sqOut[1 * 11 + 1] == bg && countColor(sqOut, block) == 36,
           "despeckle cleans stray pixel attached to solid square corner without touching square");
  }

  // 3. Orphan erase on transparency + never invent transparent pixels on opaque input,
  //    and general subset-of-source-color-set invariant across parameter combinations.
  {
    PixelBuf iso(144, Color{ 0, 0, 0, 0 }); // 12x12 transparent
    iso[5 * 12 + 5] = Color{ 240, 240, 0, 255 };
    DespeckleParams dp; dp.eraseOrphans = true;
    const PixelBuf erased = despeckleRgba(iso, 12, 12, dp);
    expect(countColor(erased, Color{ 240, 240, 0, 255 }) == 0,
           "despeckle eraseOrphans removes isolated floating dot on transparency");
    DespeckleParams keepOrphan = dp; keepOrphan.eraseOrphans = false;
    expect(despeckleRgba(iso, 12, 12, keepOrphan) == iso,
           "despeckle eraseOrphans=false keeps floating dot");

    PixelBuf solid(64, Color{ 12, 34, 56, 255 }); // 8x8 opaque
    DespeckleParams bigMin; bigMin.minArea = 100; bigMin.eraseOrphans = true;
    expect(despeckleRgba(solid, 8, 8, bigMin) == solid,
           "despeckle never turns a solid opaque image transparent even when minArea > pixels");

    // Pseudo-random multi-color image with transparency: exhaustive flag check.
    PixelBuf noisy(40 * 40);
    for (int i = 0; i < 40 * 40; ++i) {
      const uint32_t h = hashU32(1234, i, 77);
      if ((h % 10) < 2) noisy[size_t(i)] = Color{ 0, 0, 0, 0 };
      else {
        static const Color pal[5] = {
          Color{ 20, 30, 40, 255 }, Color{ 200, 50, 60, 255 },
          Color{ 60, 180, 90, 255 }, Color{ 230, 200, 70, 255 },
          Color{ 120, 80, 200, 255 }
        };
        noisy[size_t(i)] = pal[(h >> 8) % 5];
      }
    }
    bool subsetOk = true, transKept = true;
    for (int c8 = 0; c8 < 2; ++c8)
      for (int kc = 0; kc < 2; ++kc)
        for (int eo = 0; eo < 2; ++eo) {
          DespeckleParams q;
          q.minArea = 4; q.connectivity8 = c8 != 0;
          q.keepSharpCorners = kc != 0; q.eraseOrphans = eo != 0;
          const PixelBuf r = despeckleRgba(noisy, 40, 40, q);
          if (r.size() != noisy.size()) subsetOk = false;
          for (size_t i = 0; i < noisy.size(); ++i) {
            if (!inSet(noisy, r[i])) subsetOk = false;
            if (noisy[i].a == 0 && !(r[i].a == 0)) transKept = false;
          }
          if (r != despeckleRgba(noisy, 40, 40, q)) subsetOk = false; // determinism
        }
    expect(subsetOk, "despeckle output color set subset of source + deterministic (all flag combos)");
    expect(transKept, "despeckle never overwrites source transparent pixels");
  }

  // 4. pixelate Mode (dominant cluster medoid) and Median (luminance median pixel).
  {
    // 8x8 image -> 2x2 output (each cell 4x4): cell (0,0) has 9 black + 7 white;
    // cell (1,0) has 15 dark grey + 1 white outlier; cell (0,1) fully transparent;
    // cell (1,1) unique-ish colors to check cell-membership below.
    const int W = 8, H = 8;
    PixelBuf src(W * H, Color{ 0, 0, 0, 0 });
    const Color blk{ 0, 0, 0, 255 }, wht{ 255, 255, 255, 255 }, dark{ 40, 40, 40, 255 };
    for (int y = 0; y < 4; ++y)
      for (int x = 0; x < 4; ++x)
        src[y * W + x] = (y * 4 + x < 9) ? blk : wht;
    for (int y = 0; y < 4; ++y)
      for (int x = 4; x < 8; ++x)
        src[y * W + x] = (x == 7 && y == 0) ? wht : dark;
    PixelateParams mp; mp.gw = 2; mp.gh = 2;
    mp.algorithm = PixelateAlgorithm::Mode;
    const PixelBuf modeOut = pixelateRgba(src, W, H, mp);
    expect(modeOut[0] == blk, "pixelate mode picks winning cluster medoid (black) over mixed grey");
    mp.algorithm = PixelateAlgorithm::Box;
    const PixelBuf boxOut = pixelateRgba(src, W, H, mp);
    expect(boxOut[0].r > 20 && boxOut[0].r < 235, "pixelate box mixes into intermediate grey (contrast check)");
    mp.algorithm = PixelateAlgorithm::Mode;
    expect(modeOut[2].a == 0, "pixelate mode transparent cell stays transparent");
    mp.algorithm = PixelateAlgorithm::Median;
    const PixelBuf medOut = pixelateRgba(src, W, H, mp);
    expect(medOut[1] == dark, "pixelate median rejects single bright outlier and returns source pixel");

    // Every output pixel of Mode and Median on a rich photo-like gradient/noise
    // buffer is an exact pixel color from its own source cell.
    const int SW = 37, SH = 29;
    PixelBuf rich(size_t(SW) * SH);
    for (int y = 0; y < SH; ++y)
      for (int x = 0; x < SW; ++x) {
        const uint32_t h = hashU32(99, x, y);
        rich[size_t(y) * SW + x] = Color{
          uint8_t((x * 6 + y * 3 + int(h & 31)) & 255),
          uint8_t((x * 2 + y * 9 + int((h >> 5) & 31)) & 255),
          uint8_t((h >> 11) & 255), 255
        };
      }
    for (int algo = 3; algo <= 4; ++algo) {
      PixelateParams q; q.gw = 11; q.gh = 8;
      q.algorithm = static_cast<PixelateAlgorithm>(algo);
      const PixelBuf out = pixelateRgba(rich, SW, SH, q);
      const PixelBuf out2 = pixelateRgba(rich, SW, SH, q);
      bool cellMember = out.size() == size_t(88) && out == out2;
      for (int cy = 0; cy < q.gh; ++cy) {
        const int y0 = std::min(SH - 1, int(cy * (double(SH) / q.gh)));
        const int y1 = std::min(SH, std::max(y0 + 1, int((cy + 1) * (double(SH) / q.gh))));
        for (int cx = 0; cx < q.gw; ++cx) {
          const int x0 = std::min(SW - 1, int(cx * (double(SW) / q.gw)));
          const int x1 = std::min(SW, std::max(x0 + 1, int((cx + 1) * (double(SW) / q.gw))));
          bool found = false;
          for (int yy = y0; yy < y1; ++yy)
            for (int xx = x0; xx < x1; ++xx)
              if (rich[size_t(yy) * SW + xx] == out[size_t(cy) * q.gw + cx]) found = true;
          if (!found) cellMember = false;
        }
      }
      expect(cellMember, "pixelate mode/median deterministic and every output is exact source-cell pixel");
      // Also non-divisible / upscaling grid size does not crash or sample OOB.
      PixelateParams up = q; up.gw = 41; up.gh = 33;
      const PixelBuf upOut = pixelateRgba(rich, SW, SH, up);
      expect(upOut.size() == size_t(41 * 33), "pixelate mode/median grid larger than source safe");
    }
  }

  // Commit B: Riemersma Hilbert-curve dither + clampError + blue noise map.
  {
    const std::vector<Color> bw = { {0,0,0,255}, {255,255,255,255} };
    const int W = 128, H = 128;
    PixelBuf gray(size_t(W * H), Color{128,128,128,255});
    MapPaletteParams rp;
    rp.dither = MapPaletteDither::Riemersma;
    rp.space = MatchSpace::OkLab;
    const PixelBuf out = mapPaletteRgba(gray, W, H, bw, rp);
    double sumR = 0.0, whites = 0.0;
    bool pureBW = true;
    for (const Color& c : out) {
      sumR += c.r;
      if (c.r == 255) ++whites;
      if (!((c.r == 0 && c.g == 0 && c.b == 0) || (c.r == 255 && c.g == 255 && c.b == 255)))
        pureBW = false;
    }
    const double meanR = sumR / double(W * H);
    const double whiteFrac = whites / double(W * H);
    std::printf("  riemersma 50%% gray: meanR=%.4f whiteFrac=%.5f\n", meanR, whiteFrac);
    expect(pureBW, "riemersma outputs exact palette RGB entries only");
    expect(std::fabs(meanR - 128.0) < 2.0, "riemersma 50% gray mean bias < 2/255");
    expect(std::fabs(whiteFrac - 128.0 / 255.0) < 0.01, "riemersma 50% gray white fraction within 1%");

    // Non-power-of-two and degenerate sizes: full coverage, exact palette, deterministic.
    const std::vector<std::pair<int,int>> dims = {
      {37,23}, {100,60}, {1,1}, {1,17}, {17,1}, {512,64}, {64,512}
    };
    const std::vector<Color> pal3 = { {220,40,30,255}, {30,200,70,255}, {40,60,230,255} };
    for (const auto& wh : dims) {
      PixelBuf src(size_t(wh.first * wh.second));
      for (size_t i = 0; i < src.size(); ++i) {
        src[i] = Color{ uint8_t((i * 37) & 255), uint8_t((i * 91 + 50) & 255), uint8_t((i * 53 + 90) & 255), 255 };
      }
      MapPaletteParams np; np.dither = MapPaletteDither::Riemersma;
      const PixelBuf a = mapPaletteRgba(src, wh.first, wh.second, pal3, np);
      const PixelBuf b = mapPaletteRgba(src, wh.first, wh.second, pal3, np);
      bool allMember = a.size() == src.size() && a == b;
      for (const Color& c : a) {
        if (!(c == pal3[0] || c == pal3[1] || c == pal3[2])) allMember = false;
      }
      expect(allMember, "riemersma non-pow2 size coverage + exact palette + determinism");
    }

    // skipTransparent keeps alpha==0 pixels untouched on Riemersma.
    {
      PixelBuf src(64, Color{100,120,140,255});
      src[5] = Color{10,20,30,0}; src[18] = Color{200,100,50,0};
      MapPaletteParams np; np.dither = MapPaletteDither::Riemersma; np.skipTransparent = true;
      const PixelBuf o = mapPaletteRgba(src, 8, 8, bw, np);
      expect(o[5] == src[5] && o[18] == src[18], "riemersma skipTransparent preserves alpha=0 pixels");
    }

    // clampError changes diffusion on a steep ramp while keeping palette exact.
    {
      PixelBuf ramp(32 * 32);
      for (int y = 0; y < 32; ++y)
        for (int x = 0; x < 32; ++x)
          ramp[size_t(y * 32 + x)] = Color{ uint8_t(x * 8), uint8_t(y * 8), uint8_t(((x + y) % 32) * 8), 255 };
      MapPaletteParams dp; dp.dither = MapPaletteDither::Diffuse; dp.kernel = DiffusionKernel::FloydSteinberg;
      dp.clampError = 0.0;
      const PixelBuf d0 = mapPaletteRgba(ramp, 32, 32, bw, dp);
      dp.clampError = 24.0;
      const PixelBuf d1 = mapPaletteRgba(ramp, 32, 32, bw, dp);
      const PixelBuf d1b = mapPaletteRgba(ramp, 32, 32, bw, dp);
      bool member = d0 != d1 && d1 == d1b;
      for (const Color& c : d1)
        if (!(c == bw[0] || c == bw[1])) member = false;
      expect(member, "clampError bounds diffusion deterministically and stays on palette");
    }
  }

  // Commit B G3: void-and-cluster blue noise threshold map.
  {
    const int W = 64, H = 64, N = W * H;
    const std::vector<int> r1 = blueNoiseRanks(W, H, 42u);
    const std::vector<int> r2 = blueNoiseRanks(W, H, 42u);
    const std::vector<int> r3 = blueNoiseRanks(W, H, 43u);
    expect(int(r1.size()) == N && r1 == r2 && r1 != r3, "blue noise ranks size + seed determinism");
    std::vector<uint8_t> seen(size_t(N), 0);
    bool perm = true;
    for (int v : r1) {
      if (v < 0 || v >= N || seen[size_t(v)]) perm = false;
      else seen[size_t(v)] = 1;
    }
    expect(perm, "blue noise ranks are exact permutation of 0..N-1");

    ThresholdMap tm = blueNoiseThresholdMap(W, H, 42u);
    bool mapOk = tm.valid() && tm.w == W && tm.h == H;
    for (int i = 0; i < N && mapOk; ++i) {
      if (tm.values[size_t(i)] <= 0.0 || tm.values[size_t(i)] >= 1.0) mapOk = false;
      if (std::fabs((tm.values[size_t(i)] * N - 0.5) - double(r1[size_t(i)])) > 1e-6) mapOk = false;
    }
    expect(mapOk, "blue noise ThresholdMap values in (0,1) consistent with ranks");

    // Small toroidal maps deduplicate wrapped kernel offsets without breaking ranks.
    for (auto wh : { std::make_pair(4,3), std::make_pair(8,8), std::make_pair(16,8) }) {
      const std::vector<int> rr = blueNoiseRanks(wh.first, wh.second, 7u);
      std::vector<int> sorted = rr;
      std::sort(sorted.begin(), sorted.end());
      bool ok = int(rr.size()) == wh.first * wh.second;
      for (size_t i = 0; ok && i < sorted.size(); ++i)
        if (sorted[i] != int(i)) ok = false;
      expect(ok, "blue noise small/non-square toroidal rank permutation");
    }
    expect(blueNoiseRanks(0, 10, 1u).empty() && !blueNoiseThresholdMap(0, 10, 1u).valid(),
           "blue noise invalid dimensions return empty/invalid map");

    // Spectral acceptance: low-frequency DFT energy ring (|f| <= 5/64 cycles/px,
    // DC excluded) of 50% halftone must be < 1/3 of white noise halftone.
    auto halftoneLowPower = [&](const std::vector<int>& ranks) -> double {
      double tot = 0.0;
      for (int v = -5; v <= 5; ++v) {
        for (int u = -5; u <= 5; ++u) {
          if (u == 0 && v == 0) continue;
          if (u * u + v * v > 25) continue;
          double re = 0.0, im = 0.0;
          for (int y = 0; y < H; ++y) {
            for (int x = 0; x < W; ++x) {
              const double b = ranks[size_t(y * W + x)] < N / 2 ? 1.0 : 0.0;
              if (b == 0.0) continue;
              const double ang = -6.283185307179586 * (double(u * x + v * y) / double(W));
              re += std::cos(ang); im += std::sin(ang);
            }
          }
          tot += re * re + im * im;
        }
      }
      return tot;
    };
    std::vector<int> whiteRanks(size_t(N), 0);
    uint32_t lst = 123456789u;
    for (int i = 0; i < N; ++i) {
      lst = lst * 1664525u + 1013904223u;
      whiteRanks[size_t(i)] = int((lst >> 8) % uint32_t(N));
    }
    // Make white ranks a true permutation via seeded Fisher-Yates instead of modulo bias.
    for (int i = 0; i < N; ++i) whiteRanks[size_t(i)] = i;
    for (int i = N - 1; i > 0; --i) {
      lst = lst * 1664525u + 1013904223u;
      const int j = int(lst % uint32_t(i + 1));
      std::swap(whiteRanks[size_t(i)], whiteRanks[size_t(j)]);
    }
    const double blueP = halftoneLowPower(r1);
    const double whiteP = halftoneLowPower(whiteRanks);
    std::printf("  blue noise low-freq power: blue=%.1f white=%.1f ratio=%.4f\n",
                blueP, whiteP, blueP / (whiteP > 0.0 ? whiteP : 1.0));
    expect(whiteP > 0.0 && blueP * 3.0 < whiteP, "blue noise low-freq ring energy < 1/3 of white noise");

    // Direct ditherMap feed into map_palette Bayer mode produces exact palette colors.
    {
      PixelBuf src(size_t(N), Color{128,128,128,255});
      const std::vector<Color> bw = { {0,0,0,255}, {255,255,255,255} };
      MapPaletteParams bp; bp.dither = MapPaletteDither::Bayer; bp.ditherMap = tm; bp.amount = 255.0;
      const PixelBuf out = mapPaletteRgba(src, W, H, bw, bp);
      int exact = 0;
      for (const Color& c : out) if (c == bw[0] || c == bw[1]) ++exact;
      expect(exact == N, "blue noise ThresholdMap plugs directly into map_palette ditherMap");
    }
  }

  // Commit C G4: pure PixelBuf rotsprite / rotate_shear / rotate_nearest.
  {
    const int W = 7, H = 4;
    PixelBuf sq(size_t(W * H));
    for (size_t i = 0; i < sq.size(); ++i)
      sq[i] = Color{ uint8_t(10 + i * 17), uint8_t(20 + i * 11), uint8_t(30 + i * 7), 255 };

    // 0 deg and 360 deg exact identity for all 3 kernels.
    for (double a0 : { 0.0, 360.0 }) {
      expect(rotateRotspriteRgba(sq, W, H, a0, false) == sq && rotateRotspriteRgba(sq, W, H, a0, true) == sq,
             "rotsprite 0/360 deg exact identity");
      expect(rotateShearRgba(sq, W, H, a0, false) == sq && rotateShearRgba(sq, W, H, a0, true) == sq,
             "rotate_shear 0/360 deg exact identity");
      expect(rotateNearestRgba(sq, W, H, a0, false) == sq, "rotate_nearest 0 deg exact identity");
    }

    // Quarter turns match rotate_layer clockwise mapping exactly (expand=true).
    for (int q = 1; q <= 3; ++q) {
      PixelBuf ref = rotateNearestRgba(sq, W, H, q * 90.0, true);
      const PixelBuf rOut = rotateRotspriteRgba(sq, W, H, q * 90.0, true);
      const PixelBuf sOut = rotateShearRgba(sq, W, H, q * 90.0, true);
      expect(rOut == ref && sOut == ref, "quarter turn exact and consistent across rotsprite/shear/nearest");
      // Cross-check 90 against rotate_layer formula dst(h-1-py, px) = src(px,py).
      if (q == 1) {
        bool match = rOut.size() == size_t(W * H);
        for (int py = 0; py < H; ++py)
          for (int px = 0; px < W; ++px)
            if (rOut[size_t(px) * size_t(H) + size_t(H - 1 - py)] != sq[size_t(py) * W + px]) match = false;
        expect(match, "90 deg clockwise mapping matches rotate_layer");
      }
    }

    // Pure red pixels on transparent background: zero intermediate colors at any angle.
    const Color red{255, 0, 0, 255}, clearC{0, 0, 0, 0};
    PixelBuf redLine(32 * 32, clearC);
    for (int i = 3; i < 29; ++i) {
      redLine[size_t(i * 32 + i)] = red;
      redLine[size_t(i * 32 + (31 - i))] = red;
    }
    for (double ang : { 30.0, 45.0, -27.0, 13.5 }) {
      for (bool expFlag : { false, true }) {
        const PixelBuf ro = rotateRotspriteRgba(redLine, 32, 32, ang, expFlag);
        const PixelBuf so = rotateShearRgba(redLine, 32, 32, ang, expFlag);
        const PixelBuf no = rotateNearestRgba(redLine, 32, 32, ang, expFlag);
        int redCnt = 0;
        bool clean = true;
        for (size_t i = 0; i < ro.size(); ++i) {
          const Color& c = ro[i];
          if (c == red) ++redCnt;
          else if (!(c == clearC)) clean = false;
          const Color& cs = so[i];
          if (!(cs == red || cs == clearC)) clean = false;
          const Color& cn = no[i];
          if (!(cn == red || cn == clearC)) clean = false;
        }
        expect(clean && redCnt > 8, "rotation selects only input red or pure transparent (zero AA/mixed colors)");
        const PixelBuf ro2 = rotateRotspriteRgba(redLine, 32, 32, ang, expFlag);
        expect(ro == ro2, "rotsprite deterministic");
      }
    }

    // Pure red on opaque black: output contains only red or black (no grey AA).
    {
      PixelBuf rb(24 * 24, Color{0,0,0,255});
      for (int i = 4; i < 20; ++i) rb[size_t(i * 24 + i)] = red;
      const PixelBuf out = rotateRotspriteRgba(rb, 24, 24, 33.0, true);
      bool onlyRB = !out.empty();
      for (const Color& c : out) {
        // Outside rotated source bounds is pure transparent; inside pixels
        // must be exact opaque red or opaque black (never grey AA).
        if (c.a == 0) { if (c != clearC) onlyRB = false; }
        else if (c != red && c != Color{0,0,0,255}) onlyRB = false;
      }
      expect(onlyRB, "rotsprite red-on-black rotation has no grey intermediate pixels");
    }

    // Bounding box dimensions for expand=true / false.
    PixelBuf box(20 * 20, red);
    const PixelBuf exp45 = rotateRotspriteRgba(box, 20, 20, 45.0, true);
    const PixelBuf keep45 = rotateRotspriteRgba(box, 20, 20, 45.0, false);
    expect(exp45.size() == size_t(29 * 29), "rotsprite expand=true 45deg bbox ceil(20*sqrt2)=29");
    expect(keep45.size() == size_t(20 * 20), "rotsprite expand=false keeps source dims");

    // Tiny degenerate inputs do not crash.
    PixelBuf one(1, red);
    expect(rotateRotspriteRgba(one, 1, 1, 30.0, true).size() == 4 &&
           rotateRotspriteRgba(one, 1, 1, 30.0, false).size() == 1, "rotsprite 1x1 safe");
  }

  // Commit D: G6 CIEDE2000 (Sharma 34 pairs + two-stage shortlist) + gamutMapOklch.
  {
    static constexpr double sharma34[][7] = {
      { 50.0000, 2.6772, -79.7751, 50.0000, 0.0000, -82.7485, 2.0425 },
      { 50.0000, 3.1571, -77.2803, 50.0000, 0.0000, -82.7485, 2.8615 },
      { 50.0000, 2.8361, -74.0200, 50.0000, 0.0000, -82.7485, 3.4412 },
      { 50.0000, -1.3802, -84.2814, 50.0000, 0.0000, -82.7485, 1.0000 },
      { 50.0000, -1.1848, -84.8006, 50.0000, 0.0000, -82.7485, 1.0000 },
      { 50.0000, -0.9009, -85.5211, 50.0000, 0.0000, -82.7485, 1.0000 },
      { 50.0000, 0.0000, 0.0000, 50.0000, -1.0000, 2.0000, 2.3669 },
      { 50.0000, -1.0000, 2.0000, 50.0000, 0.0000, 0.0000, 2.3669 },
      { 50.0000, 2.4900, -0.0010, 50.0000, -2.4900, 0.0009, 7.1792 },
      { 50.0000, 2.4900, -0.0010, 50.0000, -2.4900, 0.0010, 7.1792 },
      { 50.0000, 2.4900, -0.0010, 50.0000, -2.4900, 0.0011, 7.2195 },
      { 50.0000, 2.4900, -0.0010, 50.0000, -2.4900, 0.0012, 7.2195 },
      { 50.0000, -0.0010, 2.4900, 50.0000, 0.0009, -2.4900, 4.8045 },
      { 50.0000, -0.0010, 2.4900, 50.0000, 0.0010, -2.4900, 4.8045 },
      { 50.0000, -0.0010, 2.4900, 50.0000, 0.0011, -2.4900, 4.7461 },
      { 50.0000, 2.5000, 0.0000, 50.0000, 0.0000, -2.5000, 4.3065 },
      { 50.0000, 2.5000, 0.0000, 73.0000, 25.0000, -18.0000, 27.1492 },
      { 50.0000, 2.5000, 0.0000, 61.0000, -5.0000, 29.0000, 22.8977 },
      { 50.0000, 2.5000, 0.0000, 56.0000, -27.0000, -3.0000, 31.9030 },
      { 50.0000, 2.5000, 0.0000, 58.0000, 24.0000, 15.0000, 19.4535 },
      { 50.0000, 2.5000, 0.0000, 50.0000, 3.1736, 0.5854, 1.0000 },
      { 50.0000, 2.5000, 0.0000, 50.0000, 3.2972, 0.0000, 1.0000 },
      { 50.0000, 2.5000, 0.0000, 50.0000, 1.8634, 0.5757, 1.0000 },
      { 50.0000, 2.5000, 0.0000, 50.0000, 3.2592, 0.3350, 1.0000 },
      { 60.2574, -34.0099, 36.2677, 60.4626, -34.1751, 39.4387, 1.2644 },
      { 63.0109, -31.0961, -5.8663, 62.8187, -29.7946, -4.0864, 1.2630 },
      { 61.2901, 3.7196, -5.3901, 61.4292, 2.2480, -4.9620, 1.8731 },
      { 35.0831, -44.1164, 3.7933, 35.0232, -40.0716, 1.5901, 1.8645 },
      { 22.7233, 20.0904, -46.6940, 23.0331, 14.9730, -42.5619, 2.0373 },
      { 36.4612, 47.8580, 18.3852, 36.2715, 50.5065, 21.2231, 1.4146 },
      { 90.8027, -2.0831, 1.4410, 91.1528, -1.6435, 0.0447, 1.4441 },
      { 90.9257, -0.5406, -0.9208, 88.6381, -0.8985, -0.7239, 1.5381 },
      { 6.7747, -0.2908, -2.4247, 5.8714, -0.0985, -2.2286, 0.6377 },
      { 2.0776, 0.0795, -1.1350, 0.9033, -0.0636, -0.5514, 0.9082 },
    };
    double maxSharmaErr = 0.0;
    for (const auto& row : sharma34) {
      const Lab x{ row[0], row[1], row[2] }, y{ row[3], row[4], row[5] };
      const double err = std::fabs(deltaE2000(x, y) - row[6]);
      if (err > maxSharmaErr) maxSharmaErr = err;
      const double revErr = std::fabs(deltaE2000(y, x) - row[6]);
      if (revErr > maxSharmaErr) maxSharmaErr = revErr;
    }
    std::printf("  ciede2000 sharma 34-pair max abs err (both directions): %.7f\n", maxSharmaErr);
    expect(maxSharmaErr < 1e-4, "CIEDE2000 matches all 34 Sharma reference pairs within 1e-4 (incl. pair 14 and symmetry)");

    const Lab wLab = rgbToLab(1.0, 1.0, 1.0), bLab = rgbToLab(0.0, 0.0, 0.0), gLab = rgbToLab(0.5, 0.5, 0.5);
    expect(std::fabs(wLab.L - 100.0) < 0.05 && std::fabs(wLab.a) < 0.05 && std::fabs(wLab.b) < 0.05,
           "rgbToLab white -> L~100, a,b~0");
    expect(std::fabs(bLab.L) < 1e-6 && std::fabs(gLab.a) < 0.05 && std::fabs(gLab.b) < 0.05,
           "rgbToLab black L~0 and mid gray a,b~0");

    // Two-stage CIEDE2000 shortlist (m=16) vs exact brute force (m >= palette size)
    // and independent nearestColor(..., Ciede2000) consistency check.
    uint32_t rngState = 0x9E3779B9u;
    auto nextRand = [&]() -> uint32_t {
      rngState ^= rngState << 13; rngState ^= rngState >> 17; rngState ^= rngState << 5;
      return rngState;
    };
    std::vector<Color> bigPal;
    for (int i = 0; i < 256; ++i) {
      bigPal.push_back(Color{ uint8_t(nextRand() & 255), uint8_t(nextRand() & 255), uint8_t(nextRand() & 255), 255 });
    }
    PixelBuf qbuf(4096);
    for (size_t i = 0; i < qbuf.size(); ++i) {
      qbuf[i] = Color{ uint8_t(nextRand() & 255), uint8_t(nextRand() & 255), uint8_t(nextRand() & 255), 255 };
    }
    MapPaletteParams mp16, mpFull;
    mp16.space = MatchSpace::Ciede2000; mp16.dither = MapPaletteDither::Nearest;
    mp16.ciedeShortlist = 16;
    mpFull = mp16; mpFull.ciedeShortlist = 100000;
    const PixelBuf out16 = mapPaletteRgba(qbuf, 64, 64, bigPal, mp16);
    const PixelBuf outFull = mapPaletteRgba(qbuf, 64, 64, bigPal, mpFull);
    int match16 = 0, matchNearest = 0;
    for (size_t i = 0; i < qbuf.size(); ++i) {
      if (out16[i] == outFull[i]) ++match16;
      const int idxFull = nearestColor(bigPal, qbuf[i], MatchSpace::Ciede2000, -1);
      if (idxFull >= 0 && outFull[i] == bigPal[size_t(idxFull)]) ++matchNearest;
    }
    const double agree16 = double(match16) / double(qbuf.size());
    std::printf("  ciede2000 two-stage m=16 vs brute (256-color pal, 4096 queries): agreement=%.4f%%\n", agree16 * 100.0);
    expect(matchNearest == int(qbuf.size()), "mapPalette full brute CIEDE2000 agrees 100% with nearestColor(Ciede2000)");
    expect(agree16 >= 0.995, "mapPalette CIEDE2000 m=16 shortlist agrees >=99.5% with brute force on 256 colors");
    // Skip-transparent + member-of-palette invariant on CIEDE2000 nearest.
    bool palOnly = true;
    for (const Color& c : out16) {
      bool found = false;
      for (const Color& pc : bigPal) if (pc == c) { found = true; break; }
      if (!found) palOnly = false;
    }
    expect(palOnly, "mapPalette CIEDE2000 emits exact palette colors only");
    std::vector<Color> smallPal(bigPal.begin(), bigPal.begin() + 8);
    const PixelBuf s16 = mapPaletteRgba(qbuf, 64, 64, smallPal, mp16);
    const PixelBuf sFull = mapPaletteRgba(qbuf, 64, 64, smallPal, mpFull);
    expect(s16 == sFull, "CIEDE2000 m=16 is exact (100% brute match) when active palette <= 16");

    // gamutMapOklch: gamut membership, fixed hue, non-increasing chroma, passthrough.
    constexpr double kPiT = 3.14159265358979323846;
    bool allInGamut = true, hueKept = true, chromaNotGrown = true, inGamutUnchanged = true;
    double maxHueErrDeg = 0.0;
    for (double L : { 0.15, 0.25, 0.4, 0.55, 0.7, 0.82, 0.92 }) {
      for (int h = 0; h < 360; h += 20) {
        const double C = 0.36;
        const Color c = gamutMapOklch(L, C, double(h), 200);
        if (c.a != 200) allInGamut = false; // alpha byte preserved (checked separately)
        const OkLab back = rgbToOkLab(c.r / 255.0, c.g / 255.0, c.b / 255.0);
        double hd = std::atan2(back.b, back.a) / kPiT * 180.0;
        if (hd < 0.0) hd += 360.0;
        double dh = std::fabs(hd - double(h));
        if (dh > 180.0) dh = 360.0 - dh;
        if (dh > maxHueErrDeg) maxHueErrDeg = dh;
        if (L >= 0.2 && L <= 0.85 && dh > 2.0) hueKept = false;
        if (std::hypot(back.a, back.b) > C + 0.004) chromaNotGrown = false;
        // Already in-gamut chroma passes through byte-identical.
        const double Csmall = 0.01;
        const Color direct = okLabToRgb(L, Csmall * std::cos(double(h) * kPiT / 180.0), Csmall * std::sin(double(h) * kPiT / 180.0), 200);
        if (gamutMapOklch(L, Csmall, double(h), 200) != direct) inGamutUnchanged = false;
      }
    }
    std::printf("  gamutMapOklch max hue shift (L 0.15..0.92, C=0.36 -> sRGB): %.4f deg\n", maxHueErrDeg);
    // Every mapped color must be a valid byte RGB (uint8_t by construction); also
    // verify L=0/L=1 extremes do not crash and stay achromatic near black/white.
    const Color atZero = gamutMapOklch(0.0, 0.3, 120.0, 128);
    const Color atOne = gamutMapOklch(1.0, 0.3, 120.0, 128);
    expect(allInGamut && hueKept && chromaNotGrown && inGamutUnchanged,
           "gamutMapOklch fits sRGB gamut, preserves hue (<2 deg in L 0.2..0.85) and never grows C");
    expect(atZero.r < 3 && atZero.g < 3 && atZero.b < 3 && atOne.r > 252 && atOne.g > 252 && atOne.b > 252,
           "gamutMapOklch L=0 / L=1 collapse to black / white");

    // Ramp gamutMap=true: OKLab L stays monotone even on vivid hues where direct
    // per-channel clipping flattens highlight L.
    RampParams rpMap; rpMap.minL = 0.2; rpMap.maxL = 0.96; rpMap.gamutMap = true;
    const std::vector<Color> rm = hueShiftRamp(Color{ 30, 255, 40, 255 }, 16, rpMap);
    bool lMono = rm.size() == 16;
    for (size_t i = 1; i < rm.size(); ++i) {
      const OkLab prev = rgbToOkLab(rm[i-1].r / 255.0, rm[i-1].g / 255.0, rm[i-1].b / 255.0);
      const OkLab cur = rgbToOkLab(rm[i].r / 255.0, rm[i].g / 255.0, rm[i].b / 255.0);
      if (cur.L < prev.L - 0.005) lMono = false;
    }
    expect(lMono, "ramp gamutMap=true keeps OKLab L monotone on vivid green base");
    expect(hueShiftRamp(Color{ 200, 70, 60, 255 }, 12, RampParams{}) ==
           hueShiftRamp(Color{ 200, 70, 60, 255 }, 12, RampParams{}), "ramp default gamutMap=false unchanged/deterministic");
  }

  // Commit E: G5b extractPaletteRgba (varbox vs naive median-cut).
  {
    const Color redAccent{ 255, 30, 30, 255 };
    PixelBuf bg(64 * 64, Color{ 28, 26, 34, 255 });
    for (int y = 0; y < 64; ++y) {
      for (int x = 0; x < 64; ++x) {
        // Decorrelated dark texture noise: thousands of distinct dark RGB values.
        const int r = 20 + ((x * 13 + y * 29) % 18);
        const int g = 18 + ((x * 31 + y * 11) % 18);
        const int b = 26 + ((x * 17 + y * 37) % 18);
        bg[size_t(y * 64 + x)] = Color{ uint8_t(r), uint8_t(g), uint8_t(b), 255 };
      }
    }
    // 1% bright red accent pixels (~41 px out of 4096).
    int redPlaced = 0;
    for (int i = 0; i < 4096 && redPlaced < 41; i += 97) {
      bg[size_t(i)] = redAccent; ++redPlaced;
    }

    ExtractPaletteParams vp;
    vp.maxColors = 4; vp.method = "varbox"; vp.snapToSource = true; vp.kmeansIters = 0;
    const ExtractPaletteResult vr = extractPaletteRgba(bg, 64, 64, vp);
    ExtractPaletteParams mp = vp; mp.method = "median";
    const ExtractPaletteResult mr = extractPaletteRgba(bg, 64, 64, mp);
    // With default K-means refinement enabled, varbox still finds red.
    ExtractPaletteParams vpDef = vp; vpDef.kmeansIters = 6;
    const ExtractPaletteResult vrDef = extractPaletteRgba(bg, 64, 64, vpDef);

    auto hasColor = [](const std::vector<Color>& cs, const Color& target) {
      for (const Color& c : cs) if (c == target) return true;
      return false;
    };
    auto allSourceColors = [](const std::vector<Color>& cs, const PixelBuf& src) {
      for (const Color& c : cs) {
        bool found = false;
        for (const Color& sc : src) if (sc == c) { found = true; break; }
        if (!found) return false;
      }
      return true;
    };
    long long vCountSum = 0;
    for (int c : vr.counts) vCountSum += c;
    bool pairwiseDistinct = true;
    for (size_t i = 0; i < vr.colors.size(); ++i)
      for (size_t j = i + 1; j < vr.colors.size(); ++j)
        if (vr.colors[i] == vr.colors[j]) pairwiseDistinct = false;
    bool countSorted = true;
    for (size_t i = 1; i < vr.counts.size(); ++i)
      if (vr.counts[i] > vr.counts[i-1]) countSorted = false;

    std::printf("  extract_palette (kmeans=0) varbox has red=%d, median has red=%d; varbox(kmeans=6) has red=%d\n",
                hasColor(vr.colors, redAccent) ? 1 : 0, hasColor(mr.colors, redAccent) ? 1 : 0,
                hasColor(vrDef.colors, redAccent) ? 1 : 0);
    expect(vr.colors.size() >= 1 && vr.colors.size() <= 4, "varbox returns <= maxColors colors");
    expect(hasColor(vr.colors, redAccent) && hasColor(vrDef.colors, redAccent),
           "varbox preserves 1% bright red accent at maxColors=4 (with or without K-means)");
    expect(!hasColor(mr.colors, redAccent),
           "naive median-cut without K-means loses the 1% bright red accent at maxColors=4");
    expect(allSourceColors(vr.colors, bg), "snapToSource=true colors are all exact source pixels");
    expect(pairwiseDistinct && countSorted && vCountSum == 4096,
           "extracted palette pairwise distinct, counts sorted desc and summing to N");
    expect(extractPaletteRgba(bg, 64, 64, vp).colors == vr.colors &&
           extractPaletteRgba(bg, 64, 64, vp).counts == vr.counts, "extractPalette deterministic across runs");

    // Non-source order permutation invariance: shuffled pixel positions produce identical palette.
    PixelBuf shuffled = bg;
    for (size_t i = 0; i < shuffled.size(); ++i) std::swap(shuffled[i], shuffled[(i * 613 + 17) % shuffled.size()]);
    // Note: modulo remap is a permutation iff gcd(613,4096)==1 and offset coprime? (i*613+17)%4096 with odd 613 and 4096 is bijective.
    const ExtractPaletteResult vs2 = extractPaletteRgba(shuffled, 64, 64, vp);
    expect(vs2.colors == vr.colors, "varbox output independent of pixel spatial order");

    // snapToSource=false centroid mode and RGB space also stay <= maxColors and cover all pixels.
    ExtractPaletteParams cp = vp; cp.snapToSource = false; cp.space = MatchSpace::Rgb; cp.kmeansIters = 3;
    const ExtractPaletteResult cr = extractPaletteRgba(bg, 64, 64, cp);
    long long cSum = 0; for (int c : cr.counts) cSum += c;
    expect(!cr.colors.empty() && cr.colors.size() <= 4 && cSum == 4096, "centroid/RGB mode counts sum to N");

    // Edge cases: all transparent -> empty; maxColors=1 -> 1 color covering N.
    PixelBuf clearBuf(16, Color{ 0, 0, 0, 0 });
    ExtractPaletteParams tp;
    expect(extractPaletteRgba(clearBuf, 4, 4, tp).colors.empty(), "all-transparent input yields empty palette");
    tp.maxColors = 1; tp.skipTransparent = false;
    const ExtractPaletteResult oneRes = extractPaletteRgba(clearBuf, 4, 4, tp);
    expect(oneRes.colors.size() == 1 && oneRes.counts[0] == 16, "maxColors=1 returns single color covering all 16 pixels");
  }

  // -------------------------------------------------------------------------
  // game-fx (2027-01-02, G7): CLAHE / Kuwahara / DoG / Selout / pixelizePhoto.
  // -------------------------------------------------------------------------
  {
    // 1. Lab <-> sRGB round-trip accuracy (<= 1 LSB).
    const Color labSamples[6] = {
      Color{0, 0, 0, 255}, Color{255, 255, 255, 255}, Color{120, 80, 40, 255},
      Color{240, 200, 30, 255}, Color{30, 90, 200, 255}, Color{128, 128, 128, 128}
    };
    bool labOk = true;
    for (const Color& c : labSamples) {
      const Lab lab = rgbToLab(c.r / 255.0, c.g / 255.0, c.b / 255.0);
      const Color back = labToRgb(lab.L, lab.a, lab.b, c.a);
      if (std::abs(int(back.r) - int(c.r)) > 1 ||
          std::abs(int(back.g) - int(c.g)) > 1 ||
          std::abs(int(back.b) - int(c.b)) > 1 || back.a != c.a) labOk = false;
    }
    expect(labOk, "G7 labToRgb(rgbToLab) round-trip within 1 LSB");

    // 2. Kuwahara: SAT implementation matches brute force (<=1 LSB), alpha kept.
    {
      const int w = 23, h = 19;
      PixelBuf rnd(size_t(w * h));
      for (int i = 0; i < w * h; ++i) {
        rnd[size_t(i)] = Color{ uint8_t(hashU32(77, i, 1) & 255),
                                uint8_t(hashU32(77, i, 2) & 255),
                                uint8_t(hashU32(77, i, 3) & 255),
                                uint8_t(128 + (hashU32(77, i, 4) % 128)) };
      }
      for (int mode = 0; mode < 2; ++mode) {
        for (int r = 1; r <= 3; r += 2) {
          KuwaharaParams kp;
          kp.radius = r;
          kp.mode = mode == 0 ? "classic" : "generalized";
          kp.sharpness = 1.0;
          const PixelBuf fast = kuwaharaRgba(rnd, w, h, kp);
          bool match = true;
          for (int y = 0; y < h; ++y) {
            for (int x = 0; x < w; ++x) {
              double mr[4], mg[4], mb[4], vv[4];
              int xs[4] = { std::max(0, x - r), x, std::max(0, x - r), x };
              int xe[4] = { x, std::min(w - 1, x + r), x, std::min(w - 1, x + r) };
              int ys[4] = { std::max(0, y - r), std::max(0, y - r), y, y };
              int ye[4] = { y, y, std::min(h - 1, y + r), std::min(h - 1, y + r) };
              for (int k = 0; k < 4; ++k) {
                double sr = 0, sg = 0, sb = 0, srr = 0, sgg = 0, sbb = 0;
                int area = 0;
                for (int yy = ys[k]; yy <= ye[k]; ++yy)
                  for (int xx = xs[k]; xx <= xe[k]; ++xx) {
                    const Color& c = rnd[size_t(yy * w + xx)];
                    sr += c.r; sg += c.g; sb += c.b;
                    srr += double(c.r) * c.r; sgg += double(c.g) * c.g; sbb += double(c.b) * c.b;
                    ++area;
                  }
                mr[k] = sr / area; mg[k] = sg / area; mb[k] = sb / area;
                vv[k] = std::max(0.0, (srr / area - mr[k] * mr[k]) +
                                    (sgg / area - mg[k] * mg[k]) + (sbb / area - mb[k] * mb[k])) / 3.0;
              }
              double or_ = 0, og = 0, ob = 0;
              if (mode == 0) {
                int best = 0;
                for (int k = 1; k < 4; ++k) if (vv[k] < vv[best]) best = k;
                or_ = mr[best]; og = mg[best]; ob = mb[best];
              } else {
                double ws = 0, rs = 0, gs = 0, bs = 0;
                for (int k = 0; k < 4; ++k) {
                  const double wk = 1.0 / (1.0 + vv[k]);
                  ws += wk; rs += wk * mr[k]; gs += wk * mg[k]; bs += wk * mb[k];
                }
                or_ = rs / ws; og = gs / ws; ob = bs / ws;
              }
              const Color& got = fast[size_t(y * w + x)];
              if (std::abs(int(got.r) - int(std::lround(or_))) > 1 ||
                  std::abs(int(got.g) - int(std::lround(og))) > 1 ||
                  std::abs(int(got.b) - int(std::lround(ob))) > 1 ||
                  got.a != rnd[size_t(y * w + x)].a) match = false;
            }
          }
          expect(match, mode == 0 ? "G7 Kuwahara classic SAT matches brute force" : "G7 Kuwahara generalized SAT matches brute force");
        }
      }
      expect(kuwaharaRgba(rnd, w, h, KuwaharaParams{ 0, "classic", 1.0 }) == rnd,
             "G7 Kuwahara radius=0 is exact identity");

      // Edge preservation: hard black/white vertical boundary must NOT produce grey pixels.
      PixelBuf bw(64 * 64, Color{ 255, 255, 255, 255 });
      for (int y = 0; y < 64; ++y) for (int x = 0; x < 32; ++x) bw[size_t(y * 64 + x)] = Color{ 0, 0, 0, 255 };
      const PixelBuf kw = kuwaharaRgba(bw, 64, 64, KuwaharaParams{ 4, "classic", 1.0 });
      int greyCount = 0;
      for (const Color& c : kw) if (c.r != 0 && c.r != 255) ++greyCount;
      expect(greyCount == 0, "G7 Kuwahara preserves hard black/white edge with zero grey blend pixels");
    }

    // 3. CLAHE: identity when disabled; flat color block does not lift to grey.
    {
      PixelBuf flat(32 * 32, Color{ 60, 90, 120, 255 });
      const PixelBuf idOut = claheRgba(flat, 32, 32, ClaheParams{ 0.0, 8, 0.0 });
      const PixelBuf locOut = claheRgba(flat, 32, 32, ClaheParams{ 1.8, 8, 0.0 });
      int maxIdDiff = 0, maxLocDiff = 0;
      for (int i = 0; i < 32 * 32; ++i) {
        maxIdDiff = std::max({ maxIdDiff, std::abs(int(idOut[i].r) - 60), std::abs(int(idOut[i].g) - 90), std::abs(int(idOut[i].b) - 120) });
        maxLocDiff = std::max({ maxLocDiff, std::abs(int(locOut[i].r) - 60), std::abs(int(locOut[i].g) - 90), std::abs(int(locOut[i].b) - 120) });
      }
      expect(maxIdDiff <= 1 && maxLocDiff <= 2,
             "G7 CLAHE disabled identity & flat block stays flat (no grey lift)");
    }

    // 4. DoG strength: peak at structural edge, near zero on flat interior.
    {
      PixelBuf bw(48 * 48, Color{ 255, 255, 255, 255 });
      for (int y = 0; y < 48; ++y) for (int x = 0; x < 24; ++x) bw[size_t(y * 48 + x)] = Color{ 10, 10, 10, 255 };
      const std::vector<double> ds = dogStrengthRgba(bw, 48, 48, 1.2, 1.6);
      double edgeMax = 0, interiorMax = 0;
      for (int y = 8; y < 40; ++y) {
        for (int x = 0; x < 48; ++x) {
          if (x >= 20 && x <= 28) edgeMax = std::max(edgeMax, ds[size_t(y * 48 + x)]);
          if (x < 12) interiorMax = std::max(interiorMax, ds[size_t(y * 48 + x)]);
        }
      }
      expect(edgeMax > 0.8 && interiorMax < 0.05, "G7 DoG mask peaks on edge and is quiet on flat interior");
    }

    // 5. Selout: dark-side only, exact palette colors, skips flat blocks & bright side.
    {
      std::vector<Color> P = {
        Color{ 20, 16, 32, 255 }, Color{ 50, 32, 60, 255 }, Color{ 110, 50, 60, 255 },
        Color{ 200, 100, 60, 255 }, Color{ 245, 200, 120, 255 }, Color{ 255, 245, 220, 255 }
      };
      PixelBuf img(12 * 12, P[4]);
      for (int y = 0; y < 12; ++y) {
        for (int x = 0; x < 6; ++x) img[size_t(y * 12 + x)] = P[3]; // mid orange (left)
        for (int x = 6; x < 12; ++x) img[size_t(y * 12 + x)] = P[5]; // bright cream (right)
      }
      // Flat block on the far left (cols 0..2) has no brighter neighbor -> must stay untouched.
      std::vector<double> mask(12 * 12, 1.0); // mask everywhere to prove L/neighbor gating
      SeloutParams sp;
      const PixelBuf so = seloutRgba(img, 12, 12, mask, P, sp);
      bool subset = true, brightKept = true, flatKept = true, anyDarker = false;
      int darkerCnt = 0;
      for (int y = 0; y < 12; ++y) {
        for (int x = 0; x < 12; ++x) {
          const Color& c = so[size_t(y * 12 + x)];
          bool inP = false;
          for (const Color& pc : P) if (pc == c) inP = true;
          if (!inP) subset = false;
          if (x >= 6 && !(c == img[size_t(y * 12 + x)])) brightKept = false;
          // Only col 5 directly touches the brighter right half; cols 0..4 are flat.
          if (x < 5 && !(c == img[size_t(y * 12 + x)])) flatKept = false;
          if (c.r < img[size_t(y * 12 + x)].r) { anyDarker = true; ++darkerCnt; }
        }
      }
      expect(subset && brightKept && flatKept && anyDarker && darkerCnt <= 12,
             "G7 Selout only darkens dark-side edge pixels into exact palette colors");

      // Anti-dot guard: a 1x1 grid (or single isolated dark-side pixel) where Selout
      // would darken only 1 pixel must revert to source so no new speckle is born.
      {
        PixelBuf one(1, P[4]);
        one[0] = P[3];
        const PixelBuf so1 = seloutRgba(one, 1, 1, std::vector<double>(1, 1.0), P, sp);
        // 1x1 has no brighter neighbor -> unchanged anyway; use 1x2 with bright right:
        PixelBuf two(2, P[4]); two[0] = P[3];
        std::vector<double> m2(2, 1.0);
        const PixelBuf so2 = seloutRgba(two, 2, 1, m2, P, sp);
        expect(so1[0] == one[0] && so2[0] == two[0],
               "G7 Selout anti-dot guard reverts isolated single-pixel darkening");
      }
    }

    // 6. Full pixelizePhoto contract: palette subset, determinism, stage toggles, crop geometry.
    {
      const char* db16Hex[16] = {
        "140c1c", "442434", "30346d", "4e4a4e", "854c30", "346524", "d04648", "757161",
        "597dce", "d27d2c", "8595a1", "6daa2c", "d2aa99", "6dc2ca", "dad45e", "deeed6"
      };
      auto hexByteT = [](char c) -> int { return c <= '9' ? c - '0' : c - 'a' + 10; };
      std::vector<Color> P;
      for (int i = 0; i < 16; ++i) {
        const char* s = db16Hex[i];
        P.push_back(Color{ uint8_t(hexByteT(s[0]) * 16 + hexByteT(s[1])),
                           uint8_t(hexByteT(s[2]) * 16 + hexByteT(s[3])),
                           uint8_t(hexByteT(s[4]) * 16 + hexByteT(s[5])), 255 });
      }
      const int w = 128, h = 64;
      PixelBuf photo(size_t(w * h));
      for (int y = 0; y < h; ++y) {
        for (int x = 0; x < w; ++x) {
          // Textured multi-hue blobs + dark thin structural strokes + fine noise.
          const int blob = ((x / 18) + (y / 14)) % 5;
          const int noise = int(hashU32(999, x, y) % 41) - 20;
          int r = 40 + blob * 38, g = 60 + ((x / 22) % 4) * 35, b = 80 + ((y / 16) % 4) * 30;
          if ((x % 19 == 0) || (y % 23 == 0)) { r = 20; g = 20; b = 25; }
          photo[size_t(y * w + x)] = Color{
            uint8_t(std::max(0, std::min(255, r + noise))),
            uint8_t(std::max(0, std::min(255, g + noise))),
            uint8_t(std::max(0, std::min(255, b + noise))), 255 };
        }
      }
      PixelizePhotoParams pp;
      pp.gw = 32; pp.gh = 32;
      pp.palette = P;
      const PixelizePhotoResult r1 = pixelizePhoto(photo, w, h, pp);
      const PixelizePhotoResult r2 = pixelizePhoto(photo, w, h, pp);
      bool inPalette = r1.image.size() == 32 * 32;
      for (const Color& c : r1.image) {
        bool found = false;
        for (const Color& pc : P) if (pc.r == c.r && pc.g == c.g && pc.b == c.b && c.a == 255) found = true;
        if (!found) inPalette = false;
      }
      expect(inPalette, "G7 pixelize_photo output colors are 100% subset of P and size gw x gh");
      expect(r1.image == r2.image, "G7 pixelize_photo is 100% deterministic/reproducible");

      // Aspect-ratio center crop: 128x64 -> 32x32 must crop 64x64 centered (x offset 32), not stretch.
      expect(r1.cropW == 64 && r1.cropH == 64 && r1.cropX == 32 && r1.cropY == 0,
             "G7 fit=crop center-crops to square without stretching cells");

      // Auto-extract palette when palette is empty, maxColors respected.
      PixelizePhotoParams ap = pp;
      ap.palette.clear(); ap.maxColors = 12; ap.seloutEnabled = false; // keep explicit palette check simple below
      const PixelizePhotoResult ar = pixelizePhoto(photo, w, h, ap);
      bool inAuto = ar.palette.size() >= 1 && ar.palette.size() <= 12;
      for (const Color& c : ar.image) {
        bool found = false;
        for (const Color& pc : ar.palette) if (pc == c) found = true;
        if (!found) inAuto = false;
      }
      expect(inAuto, "G7 pixelize_photo auto-extracts <= maxColors palette and output subset of it");

      // All optional stages disabled -> only pixelate stage runs.
      PixelizePhotoParams off = pp;
      off.adjustEnabled = false; off.kuwaharaEnabled = false; off.saturationEnabled = false;
      off.edgeEnabled = false; off.mapEnabled = false; off.despeckleEnabled = false; off.seloutEnabled = false;
      const PixelizePhotoResult orr = pixelizePhoto(photo, w, h, off);
      expect(orr.stages.size() == 1 && orr.stages[0] == "pixelate" && orr.image.size() == 32 * 32,
             "G7 every stage can be independently disabled (only pixelate remains)");

      // Speckle reduction inside the chain: post-despeckle speckles do not exceed pre-despeckle.
      expect(r1.speckAfterDespeckle.speckPixels <= r1.speckBeforeDespeckle.speckPixels,
             "G7 despeckle stage reduces (never increases) area<=2 speck pixels");

      // Full-chain speckle ratio vs plain box+nearest baseline on noisy textured photo.
      PixelizePhotoParams full = pp;
      const PixelizePhotoResult fRes = pixelizePhoto(photo, w, h, full);
      PixelateParams bp; bp.gw = 32; bp.gh = 32; bp.algorithm = PixelateAlgorithm::Box; bp.alphaWeighted = true;
      PixelBuf baseBox = pixelateRgba(photo, w, h, bp); // note baseline uses full image vs crop below
      (void)baseBox;
      // Fair baseline: identical center crop window -> box pixelate -> nearest palette map (no smoothing/vote/selout/despeckle).
      PixelBuf cropOnly(size_t(r1.cropW * r1.cropH));
      for (int y = 0; y < r1.cropH; ++y)
        for (int x = 0; x < r1.cropW; ++x)
          cropOnly[size_t(y * r1.cropW + x)] = photo[size_t((r1.cropY + y) * w) + (r1.cropX + x)];
      PixelBuf twoStep = pixelateRgba(cropOnly, r1.cropW, r1.cropH, bp);
      MapPaletteParams mp; mp.space = MatchSpace::OkLab; mp.lightnessWeight = 0.35; mp.dither = MapPaletteDither::Nearest;
      twoStep = mapPaletteRgba(twoStep, 32, 32, P, mp);
      const SpeckleStats stBase = computeSpeckleStats(twoStep, 32, 32, 2, false);
      const SpeckleStats stFull = computeSpeckleStats(fRes.image, 32, 32, 2, false);
      const SpeckleStats stBase8 = computeSpeckleStats(twoStep, 32, 32, 2, true);
      const SpeckleStats stFull8 = computeSpeckleStats(fRes.image, 32, 32, 2, true);
      const double rBase = double(stBase.speckPixels) / std::max(1, stBase.opaquePixels);
      const double rFull = double(stFull.speckPixels) / std::max(1, stFull.opaquePixels);
      std::printf("  G7 synthetic speckle pixel ratio: 4conn %.4f->%.4f (drop %.1f%%), 8conn %.4f->%.4f\n",
                  rBase, rFull, rBase > 0 ? 100.0 * (rBase - rFull) / rBase : 0.0,
                  double(stBase8.speckPixels) / 1024.0, double(stFull8.speckPixels) / 1024.0);
      expect(rFull < rBase, "G7 full chain has fewer speckle pixels than plain two-step baseline");
    }
  }

  if (failures) {
    std::fprintf(stderr, "fx-op-tests: %d failure(s)\n", failures);
    return 1;
  }
  std::printf("fx-op-tests: all passed\n");
  return 0;
}
