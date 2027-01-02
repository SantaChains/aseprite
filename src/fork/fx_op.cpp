// game-fx: pure procedural operator implementations. See fx_op.h.
#include "fork/fx_op.h"

#include <algorithm>
#include <cmath>
#include <cstdio>

namespace fxd {
namespace {

constexpr double kPi = 3.14159265358979323846;
constexpr double kTwoPi = 6.28318530717958647692;
constexpr double kDegToRad = kPi / 180.0;

double clamp01(double v) { return v < 0.0 ? 0.0 : (v > 1.0 ? 1.0 : v); }

uint8_t toByte(double v)
{
  return static_cast<uint8_t>(std::lround(clamp01(v) * 255.0));
}

int wrapInt(int v, int n)
{
  const int r = v % n;
  return r < 0 ? r + n : r;
}

int clampInt(int v, int lo, int hi)
{
  return v < lo ? lo : (v > hi ? hi : v);
}

double hashDir(uint32_t h)
{
  return (h & 0x00ffffffu) * (1.0 / 16777216.0);
}

// 16 unit vectors for gradient noise lattice corners.
constexpr double kSqrt2 = 0.70710678118654752440;
const double kGrad[16][2] = {
  {1.0, 0.0}, {kSqrt2, kSqrt2}, {0.0, 1.0}, {-kSqrt2, kSqrt2},
  {-1.0, 0.0}, {-kSqrt2, -kSqrt2}, {0.0, -1.0}, {kSqrt2, -kSqrt2},
  {0.9238795325, 0.3826834324}, {0.3826834324, 0.9238795325},
  {-0.3826834324, 0.9238795325}, {-0.9238795325, 0.3826834324},
  {-0.9238795325, -0.3826834324}, {-0.3826834324, -0.9238795325},
  {0.3826834324, -0.9238795325}, {0.9238795325, -0.3826834324},
};

double gradDot(uint32_t seed, int gx, int gy, int periodX, int periodY,
               uint32_t salt, double dx, double dy)
{
  const uint32_t h = hashU32(seed, wrapInt(gx, periodX), wrapInt(gy, periodY), salt);
  const int idx = static_cast<int>(h & 15u);
  return kGrad[idx][0] * dx + kGrad[idx][1] * dy;
}

double perlinUnit(double u, double v, int periodX, int periodY, uint32_t seed, uint32_t salt)
{
  const double px = u * periodX;
  const double py = v * periodY;
  const int x0 = static_cast<int>(std::floor(px));
  const int y0 = static_cast<int>(std::floor(py));
  const double fx = px - x0;
  const double fy = py - y0;
  const double ux = fx * fx * fx * (fx * (fx * 6.0 - 15.0) + 10.0);
  const double uy = fy * fy * fy * (fy * (fy * 6.0 - 15.0) + 10.0);

  const double n00 = gradDot(seed, x0, y0, periodX, periodY, salt, fx, fy);
  const double n10 = gradDot(seed, x0 + 1, y0, periodX, periodY, salt, fx - 1.0, fy);
  const double n01 = gradDot(seed, x0, y0 + 1, periodX, periodY, salt, fx, fy - 1.0);
  const double n11 = gradDot(seed, x0 + 1, y0 + 1, periodX, periodY, salt, fx - 1.0, fy - 1.0);

  const double nx0 = n00 + (n10 - n00) * ux;
  const double nx1 = n01 + (n11 - n01) * ux;
  return clamp01(0.5 + (nx0 + (nx1 - nx0) * uy) * 0.85);
}

Color sampleTex(const PixelBuf& buf, int w, int h, double u, double v, bool wrap, bool nearest)
{
  auto coord = [&](double c, int n) -> int {
    return wrap ? wrapInt(c, n) : clampInt(c, 0, n - 1);
  };
  const double px = u * w - 0.5;
  const double py = v * h - 0.5;
  if (nearest) {
    const int ix = coord(static_cast<int>(std::floor(px + 0.5)), w);
    const int iy = coord(static_cast<int>(std::floor(py + 0.5)), h);
    return buf[iy * w + ix];
  }
  const int x0 = static_cast<int>(std::floor(px));
  const int y0 = static_cast<int>(std::floor(py));
  const double fx = px - x0;
  const double fy = py - y0;
  const Color c00 = buf[coord(y0, h) * w + coord(x0, w)];
  const Color c10 = buf[coord(y0, h) * w + coord(x0 + 1, w)];
  const Color c01 = buf[coord(y0 + 1, h) * w + coord(x0, w)];
  const Color c11 = buf[coord(y0 + 1, h) * w + coord(x0 + 1, w)];
  Color out;
  out.r = toByte((c00.r * (1 - fx) * (1 - fy) + c10.r * fx * (1 - fy) +
                  c01.r * (1 - fx) * fy + c11.r * fx * fy) / 255.0);
  out.g = toByte((c00.g * (1 - fx) * (1 - fy) + c10.g * fx * (1 - fy) +
                  c01.g * (1 - fx) * fy + c11.g * fx * fy) / 255.0);
  out.b = toByte((c00.b * (1 - fx) * (1 - fy) + c10.b * fx * (1 - fy) +
                  c01.b * (1 - fx) * fy + c11.b * fx * fy) / 255.0);
  out.a = toByte((c00.a * (1 - fx) * (1 - fy) + c10.a * fx * (1 - fy) +
                  c01.a * (1 - fx) * fy + c11.a * fx * fy) / 255.0);
  return out;
}

void rgbToHsvImpl(double r, double g, double b, double& h, double& s, double& v)
{
  const double mx = std::max({r, g, b});
  const double mn = std::min({r, g, b});
  const double d = mx - mn;
  v = mx;
  s = mx > 1e-12 ? d / mx : 0.0;
  h = 0.0;
  if (d < 1e-12) return;
  if (mx == r) h = (g - b) / d;
  else if (mx == g) h = 2.0 + (b - r) / d;
  else h = 4.0 + (r - g) / d;
  h /= 6.0;
  if (h < 0.0) h += 1.0;
}

Color hsvToRgbImpl(double h, double s, double v, uint8_t a)
{
  h = h - std::floor(h);
  const double c = v * s;
  const double x = c * (1.0 - std::abs(std::fmod(h * 6.0, 2.0) - 1.0));
  const double m = v - c;
  double r = 0, g = 0, b = 0;
  const int seg = static_cast<int>(h * 6.0) % 6;
  switch (seg) {
    case 0: r = c; g = x; break;
    case 1: r = x; g = c; break;
    case 2: g = c; b = x; break;
    case 3: g = x; b = c; break;
    case 4: r = x; b = c; break;
    default: r = c; b = x; break;
  }
  return Color{toByte(r + m), toByte(g + m), toByte(b + m), a};
}

double srgbToLinearImpl(double c)
{
  return c <= 0.04045 ? c / 12.92 : std::pow((c + 0.055) / 1.055, 2.4);
}

double linearToSrgbImpl(double c)
{
  c = std::max(0.0, c);
  return c <= 0.0031308 ? 12.92 * c : 1.055 * std::pow(c, 1.0 / 2.4) - 0.055;
}

void rgbToOkLabImpl(double r, double g, double b, double& L, double& A, double& B)
{
  r = srgbToLinearImpl(r);
  g = srgbToLinearImpl(g);
  b = srgbToLinearImpl(b);
  const double l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const double m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const double s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
  const double l_ = std::cbrt(l);
  const double m_ = std::cbrt(m);
  const double s_ = std::cbrt(s);
  L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_;
  A = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_;
  B = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_;
}

void okLabToLinearRgbImpl(double L, double A, double B, double& r, double& g, double& b)
{
  const double l_ = L + 0.3963377774 * A + 0.2158037573 * B;
  const double m_ = L - 0.1055613458 * A - 0.0638541728 * B;
  const double s_ = L - 0.0894841775 * A - 1.2914855480 * B;
  const double l = l_ * l_ * l_;
  const double m = m_ * m_ * m_;
  const double s = s_ * s_ * s_;
  r = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  b = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
}

Color okLabToRgbImpl(double L, double A, double B, uint8_t a)
{
  double r, g, b;
  okLabToLinearRgbImpl(L, A, B, r, g, b);
  return Color{toByte(linearToSrgbImpl(r)), toByte(linearToSrgbImpl(g)), toByte(linearToSrgbImpl(b)), a};
}

double bayerThreshold(int size, int x, int y, bool invert)
{
  static constexpr int b2[4] = {0, 2, 3, 1};
  static constexpr int b4[16] = {
     0,  8,  2, 10,
    12,  4, 14,  6,
     3, 11,  1,  9,
    15,  7, 13,  5,
  };
  static constexpr int b8[64] = {
     0, 32,  8, 40,  2, 34, 10, 42,
    48, 16, 56, 24, 50, 18, 58, 26,
    12, 44,  4, 36, 14, 46,  6, 38,
    60, 28, 52, 20, 62, 30, 54, 22,
     3, 35, 11, 43,  1, 33,  9, 41,
    51, 19, 59, 27, 49, 17, 57, 25,
    15, 47,  7, 39, 13, 45,  5, 37,
    63, 31, 55, 23, 61, 29, 53, 21,
  };
  const int n = size == 2 ? 2 : (size == 8 ? 8 : 4);
  const int* m = n == 2 ? b2 : (n == 8 ? b8 : b4);
  const double v = (m[(y % n) * n + (x % n)] + 0.5) / (n * n);
  return invert ? 1.0 - v : v;
}

double quantChannel(double n, int levels, double thr, double contrast)
{
  levels = std::max(2, levels);
  const double span = levels - 1.0;
  const double pos = clamp01(n) * span;
  const int lo = static_cast<int>(std::floor(pos));
  const double frac = pos - lo;
  if (frac < 1e-9 || 1.0 - frac < 1e-9) return std::round(pos) / span;
  const double threshold = 0.5 + (thr - 0.5) * (1.0 - clamp01(contrast));
  const int out = frac >= threshold ? lo + 1 : lo;
  return clampInt(out, 0, static_cast<int>(levels - 1)) / span;
}

Color quantizePixel(const Color& c, const QuantizeParams& p, double thr)
{
  const uint8_t a = p.alphaStep >= 2
    ? toByte(quantChannel(c.a / 255.0, p.alphaStep, thr, p.contrast))
    : c.a;
  const int lr = p.levelsR > 0 ? p.levelsR : p.levels;
  const int lg = p.levelsG > 0 ? p.levelsG : p.levels;
  const int lb = p.levelsB > 0 ? p.levelsB : p.levels;

  if (p.space == ColorSpace::Rgb) {
    return Color{
      toByte(quantChannel(c.r / 255.0, lr, thr, p.contrast)),
      toByte(quantChannel(c.g / 255.0, lg, thr, p.contrast)),
      toByte(quantChannel(c.b / 255.0, lb, thr, p.contrast)),
      a,
    };
  }
  if (p.space == ColorSpace::Hsv) {
    double h, s, v;
    rgbToHsvImpl(c.r / 255.0, c.g / 255.0, c.b / 255.0, h, s, v);
    h = quantChannel(h, lr, thr, p.contrast);
    s = quantChannel(s, lg, thr, p.contrast);
    v = quantChannel(v, lb, thr, p.contrast);
    return hsvToRgbImpl(h, s, v, a);
  }
  if (p.space == ColorSpace::Yiq) {
    const double r = c.r / 255.0, g = c.g / 255.0, b = c.b / 255.0;
    const double y = 0.299 * r + 0.587 * g + 0.114 * b;
    const double i = 0.596 * r - 0.274 * g - 0.322 * b;
    const double q = 0.211 * r - 0.523 * g + 0.312 * b;
    const double yq = quantChannel(y, lr, thr, p.contrast);
    const double iq = quantChannel((i + 0.595) / 1.19, lg, thr, p.contrast) * 1.19 - 0.595;
    const double qq = quantChannel((q + 0.523) / 1.046, lb, thr, p.contrast) * 1.046 - 0.523;
    return Color{
      toByte(yq + 0.956 * iq + 0.619 * qq),
      toByte(yq - 0.272 * iq - 0.647 * qq),
      toByte(yq - 1.106 * iq + 1.703 * qq),
      a,
    };
  }
  double L, A, B;
  rgbToOkLabImpl(c.r / 255.0, c.g / 255.0, c.b / 255.0, L, A, B);
  L = quantChannel(L, lr, thr, p.contrast);
  A = quantChannel((A + 0.3) / 0.6, lg, thr, p.contrast) * 0.6 - 0.3;
  B = quantChannel((B + 0.3) / 0.6, lb, thr, p.contrast) * 0.6 - 0.3;
  return okLabToRgbImpl(L, A, B, a);
}

void drawSegment(PixelBuf& buf, int w, int h, double ax, double ay, double bx, double by,
                 double thickness, const Color& col)
{
  const double r = std::max(0.5, thickness * 0.5);
  const double r2 = r * r;
  const double dx = bx - ax, dy = by - ay;
  const double len2 = dx * dx + dy * dy;
  const int xmin = std::max(0, static_cast<int>(std::floor(std::min(ax, bx) - r - 1)));
  const int xmax = std::min(w - 1, static_cast<int>(std::ceil(std::max(ax, bx) + r + 1)));
  const int ymin = std::max(0, static_cast<int>(std::floor(std::min(ay, by) - r - 1)));
  const int ymax = std::min(h - 1, static_cast<int>(std::ceil(std::max(ay, by) + r + 1)));

  for (int y = ymin; y <= ymax; ++y) {
    for (int x = xmin; x <= xmax; ++x) {
      const double px = x + 0.5, py = y + 0.5;
      double t = len2 > 1e-12 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0.0;
      t = std::max(0.0, std::min(1.0, t));
      const double cx = ax + t * dx - px;
      const double cy = ay + t * dy - py;
      if (cx * cx + cy * cy <= r2)
        buf[y * w + x] = col;
    }
  }
}

} // namespace

bool operator==(const Color& a, const Color& b)
{
  return a.r == b.r && a.g == b.g && a.b == b.b && a.a == b.a;
}

bool operator!=(const Color& a, const Color& b) { return !(a == b); }

uint32_t hashU32(uint32_t seed, int32_t a, int32_t b, uint32_t salt)
{
  uint32_t h = seed ^ 0x9e3779b9u;
  h = (h ^ static_cast<uint32_t>(a)) * 0x85ebca6bu;
  h ^= h >> 13;
  h = (h ^ (static_cast<uint32_t>(b) * 0xc2b2ae35u + salt)) * 0x27d4eb2fu;
  h ^= h >> 15;
  h *= 0x165667b1u;
  h ^= h >> 16;
  return h;
}

double hash01(uint32_t seed, int32_t a, int32_t b, uint32_t salt)
{
  return hashDir(hashU32(seed, a, b, salt));
}

PixelBuf noiseRgba(const NoiseParams& p)
{
  const int w = std::max(1, p.width);
  const int h = std::max(1, p.height);
  const int px0 = std::max(1, p.periodX);
  const int py0 = std::max(1, p.periodY);
  const int octaves = std::max(1, std::min(12, p.octaves));
  const double gain = std::max(0.0, std::min(1.0, p.gain));
  int perX[12], perY[12];
  for (int o = 0; o < octaves; ++o) {
    perX[o] = static_cast<int>(std::min<int64_t>(65536, static_cast<int64_t>(px0) << o));
    perY[o] = static_cast<int>(std::min<int64_t>(65536, static_cast<int64_t>(py0) << o));
  }

  PixelBuf out(w * h);
  for (int y = 0; y < h; ++y) {
    const double v = static_cast<double>(y) / h;
    for (int x = 0; x < w; ++x) {
      const double u = static_cast<double>(x) / w;
      double value = 0.0;
      double norm = 1.0;
      double amp = 1.0;
      for (int o = 0; o < octaves; ++o) {
        const double n = perlinUnit(u, v, perX[o], perY[o], p.seed, 0x100u * o);
        if (o == 0)
          value = n;
        else if (p.blend == NoiseBlend::Add) {
          value += n * amp;
          norm += amp;
        }
        else if (p.blend == NoiseBlend::Max)
          value = std::max(value, n);
        else if (p.blend == NoiseBlend::Min)
          value = std::min(value, n);
        else
          value *= n;
        amp *= gain;
      }
      if (p.blend == NoiseBlend::Add)
        value /= norm;

      const double inSpan = std::max(1e-9, p.levelInMax - p.levelInMin);
      value = p.levelOutMin + (p.levelOutMax - p.levelOutMin) *
              clamp01((value - p.levelInMin) / inSpan);
      value = clamp01(value);

      Color c{
        static_cast<uint8_t>(p.colorA.r + (p.colorB.r - p.colorA.r) * value + 0.5),
        static_cast<uint8_t>(p.colorA.g + (p.colorB.g - p.colorA.g) * value + 0.5),
        static_cast<uint8_t>(p.colorA.b + (p.colorB.b - p.colorA.b) * value + 0.5),
        static_cast<uint8_t>(p.colorA.a + (p.colorB.a - p.colorA.a) * value + 0.5),
      };
      out[y * w + x] = c;
    }
  }
  return out;
}

PixelBuf displaceRgba(const PixelBuf& src, int srcW, int srcH,
                      const PixelBuf& map, int mapW, int mapH,
                      const DisplaceParams& p)
{
  PixelBuf out(std::max(0, srcW) * std::max(0, srcH));
  if (srcW <= 0 || srcH <= 0 || mapW <= 0 || mapH <= 0)
    return out;

  const double angleOff = p.angleOffsetDeg * kDegToRad;
  const double ca = std::cos(angleOff), sa = std::sin(angleOff);
  const double cx = p.centerX * srcW;
  const double cy = p.centerY * srcH;

  for (int y = 0; y < srcH; ++y) {
    for (int x = 0; x < srcW; ++x) {
      const double u = (x + 0.5) / srcW;
      const double v = (y + 0.5) / srcH;
      const Color m = sampleTex(map, mapW, mapH, u, v, p.wrap, p.nearest);

      double fx = 0.0, fy = 0.0;

      switch (p.mode) {
        case DisplaceMode::Linear: {
          const double s = luminance(m) - p.mid;
          fx = x + s * p.strengthX;
          fy = y + s * p.strengthY;
          break;
        }
        case DisplaceMode::Vector:
          fx = x + (m.r / 255.0 - p.mid) * p.strengthX;
          fy = y + (m.g / 255.0 - p.mid) * p.strengthY;
          break;
        case DisplaceMode::Angle: {
          const double ang = (m.r / 255.0) * kTwoPi + angleOff;
          const double mag = (m.g / 255.0 - p.mid) * p.strengthX;
          fx = x + mag * std::cos(ang);
          fy = y + mag * std::sin(ang);
          break;
        }
        case DisplaceMode::Gradient: {
          const double du = 1.0 / mapW, dv = 1.0 / mapH;
          const double l = luminance(sampleTex(map, mapW, mapH, u - du, v, p.wrap, p.nearest));
          const double r = luminance(sampleTex(map, mapW, mapH, u + du, v, p.wrap, p.nearest));
          const double up = luminance(sampleTex(map, mapW, mapH, u, v - dv, p.wrap, p.nearest));
          const double dn = luminance(sampleTex(map, mapW, mapH, u, v + dv, p.wrap, p.nearest));
          const double gx = r - l, gy = dn - up;
          fx = x + (gx * ca - gy * sa) * p.strengthX * mapW * 0.25;
          fy = y + (gx * sa + gy * ca) * p.strengthY * mapH * 0.25;
          break;
        }
        case DisplaceMode::Radial: {
          const double ang = (luminance(m) - p.mid) * p.strengthX;
          const double c = std::cos(ang), s = std::sin(ang);
          const double rx = x - cx, ry = y - cy;
          fx = cx + rx * c - ry * s;
          fy = cy + rx * s + ry * c;
          break;
        }
        case DisplaceMode::Zoom: {
          const double scale = 1.0 + (luminance(m) - p.mid) * p.strengthX * 0.05;
          fx = cx + (x - cx) * scale;
          fy = cy + (y - cy) * scale;
          break;
        }
      }

      if (p.nearest) {
        const int ix = static_cast<int>(std::floor(fx + 0.5));
        const int iy = static_cast<int>(std::floor(fy + 0.5));
        const int tx = p.wrap ? wrapInt(ix, srcW) : clampInt(ix, 0, srcW - 1);
        const int ty = p.wrap ? wrapInt(iy, srcH) : clampInt(iy, 0, srcH - 1);
        out[y * srcW + x] = src[ty * srcW + tx];
      }
      else {
        out[y * srcW + x] = sampleTex(src, srcW, srcH, (fx + 0.5) / srcW, (fy + 0.5) / srcH,
                                      p.wrap, false);
      }
    }
  }
  return out;
}

double ThresholdMap::sample(int x, int y) const
{
  if (!valid()) return 0.5;
  const size_t idx = size_t(wrapInt(y, h)) * size_t(w) + size_t(wrapInt(x, w));
  return clamp01(values[idx]);
}

PixelBuf quantizeRgba(const PixelBuf& src, int w, int h, const QuantizeParams& p)
{
  const size_t n = w > 0 && h > 0
    ? std::min(src.size(), static_cast<size_t>(w) * static_cast<size_t>(h))
    : 0;
  PixelBuf out(src.begin(), src.begin() + n);
  const int bayer = p.bayerSize == 2 ? 2 : (p.bayerSize == 8 ? 8 : 4);
  const bool customMap = p.ditherMap.valid();
  for (int y = 0; y < h; ++y) {
    for (int x = 0; x < w; ++x) {
      const size_t idx = static_cast<size_t>(y) * w + x;
      if (idx >= n) return out;
      double thr = customMap ? p.ditherMap.sample(x, y) : bayerThreshold(bayer, x, y, false);
      if (p.invert) thr = 1.0 - thr;
      out[idx] = quantizePixel(src[idx], p, thr);
    }
  }
  return out;
}

namespace {

double gradientMapValue(const Color& c, GradientMapSpace space)
{
  switch (space) {
    case GradientMapSpace::OkLabL: {
      const OkLab lab = rgbToOkLab(c.r / 255.0, c.g / 255.0, c.b / 255.0);
      return lab.L;
    }
    case GradientMapSpace::Value:
      return std::max({ c.r / 255.0, c.g / 255.0, c.b / 255.0 });
    case GradientMapSpace::Luminance:
    default:
      return luminance(c);
  }
}

double gradientClamp01(double v)
{
  return v < 0.0 ? 0.0 : (v > 1.0 ? 1.0 : v);
}

// Containing segment for t: hi = first index with pos > t (k >= 2 guaranteed).
size_t gradientSegmentHi(const std::vector<GradientStop>& sorted, double t)
{
  size_t hi = 1;
  while (hi < sorted.size() && sorted[hi].pos < t)
    ++hi;
  return hi;
}

Color gradientRampAt(const std::vector<GradientStop>& sorted, double t,
                     GradientMapInterp interp, GradientMapAlpha alphaMode,
                     uint8_t srcAlpha)
{
  const size_t k = sorted.size();
  const GradientStop* a = nullptr;
  const GradientStop* b = nullptr;
  double f = 0.0;

  if (k == 1) {
    a = b = &sorted[0];
  }
  else if (t <= sorted.front().pos) {
    a = b = &sorted[0];
  }
  else if (t >= sorted.back().pos) {
    a = b = &sorted[k - 1];
  }
  else {
    const size_t hi = gradientSegmentHi(sorted, t);
    a = &sorted[hi - 1];
    b = &sorted[std::min(hi, k - 1)];
    const double span = b->pos - a->pos;
    f = span > 0.0 ? gradientClamp01((t - a->pos) / span) : 1.0;
  }

  Color out;
  if (interp == GradientMapInterp::OkLab && a != b) {
    const OkLab la = rgbToOkLab(a->color.r / 255.0, a->color.g / 255.0, a->color.b / 255.0);
    const OkLab lb = rgbToOkLab(b->color.r / 255.0, b->color.g / 255.0, b->color.b / 255.0);
    out = okLabToRgb(la.L + (lb.L - la.L) * f,
                     la.a + (lb.a - la.a) * f,
                     la.b + (lb.b - la.b) * f,
                     255);
  }
  else {
    // +0.5 round: truncation turns 255*(v/255) == v-epsilon into v-1.
    out = Color{
      uint8_t(a->color.r + (b->color.r - a->color.r) * f + 0.5),
      uint8_t(a->color.g + (b->color.g - a->color.g) * f + 0.5),
      uint8_t(a->color.b + (b->color.b - a->color.b) * f + 0.5),
      255 };
  }

  switch (alphaMode) {
    case GradientMapAlpha::Opaque:
      out.a = uint8_t(a->color.a + (b->color.a - a->color.a) * f + 0.5);
      break;
    case GradientMapAlpha::Multiply:
      out.a = uint8_t(srcAlpha * (a->color.a + (b->color.a - a->color.a) * f + 0.5) / 255);
      break;
    case GradientMapAlpha::Keep:
    default: out.a = srcAlpha; break;
  }
  return out;
}

} // namespace

PixelBuf gradientMapRgba(const PixelBuf& src, int w, int h,
                         const std::vector<GradientStop>& stops,
                         const GradientMapParams& p)
{
  const size_t n = w > 0 && h > 0
    ? std::min(src.size(), static_cast<size_t>(w) * static_cast<size_t>(h))
    : 0;
  PixelBuf out(src.begin(), src.begin() + n);
  if (stops.empty())
    return out; // identity: no ramp, no mapping

  // Stable sort by pos: ties keep input order so equal positions form a
  // deterministic hard step in declaration order.
  std::vector<GradientStop> sorted(stops);
  std::stable_sort(sorted.begin(), sorted.end(),
                   [](const GradientStop& a, const GradientStop& b) {
                     return a.pos < b.pos;
                   });

  const double gamma = p.gamma >= 0.01 ? p.gamma : 0.01;
  const int bayer = p.bayerSize == 2 ? 2 : (p.bayerSize == 8 ? 8 : 4);
  const size_t k = sorted.size();
  for (int y = 0; y < h; ++y) {
    for (int x = 0; x < w; ++x) {
      const size_t idx = static_cast<size_t>(y) * w + x;
      if (idx >= n) return out;
      double t = gradientClamp01(gradientMapValue(src[idx], p.space));
      if (gamma != 1.0)
        t = std::pow(t, gamma);

      if (p.dither && k >= 2) {
        // Pixel-art ordered dithering: no interpolation, the output is always
        // one of the two adjacent ramp stop colors. Inside the segment
        // [a,b] the mix fraction f decides via Bayer threshold, so f=0.25
        // paints ~25% of pixels with b's color in the classic Bayer pattern.
        const size_t hi = gradientSegmentHi(sorted, t);
        const GradientStop& a = sorted[hi - 1];
        const GradientStop& b = sorted[std::min(hi, k - 1)];
        const double span = b.pos - a.pos;
        const double f = span > 0.0 ? gradientClamp01((t - a.pos) / span) : 1.0;
        const double thr = p.ditherMap.valid() ? p.ditherMap.sample(x, y)
                                               : bayerThreshold(bayer, x, y, false);
        const GradientStop& s = thr < f ? b : a;
        Color c = s.color;
        switch (p.alphaMode) {
          case GradientMapAlpha::Keep: c.a = src[idx].a; break;
          case GradientMapAlpha::Multiply: c.a = uint8_t(src[idx].a * s.color.a / 255); break;
          case GradientMapAlpha::Opaque: break;
        }
        out[idx] = c;
      }
      else {
        out[idx] = gradientRampAt(sorted, t, p.interp, p.alphaMode, src[idx].a);
      }
    }
  }
  return out;
}

double evalSine(double base, double amplitude, int cycles, double phase,
                int frame, int totalFrames)
{
  const double t = totalFrames > 0 ? static_cast<double>(frame) / totalFrames : 0.0;
  return base + amplitude * std::sin(kTwoPi * (phase + t * cycles));
}

double evalPeriodicWiggle(double base, double amplitude, int cycles, uint32_t seed,
                          int frame, int totalFrames)
{
  const double t = totalFrames > 0 ? static_cast<double>(frame) / totalFrames : 0.0;
  const int h0 = std::max(1, cycles);
  const double p0 = hash01(seed, 0, 0, 11u);
  const double p1 = hash01(seed, 0, 0, 29u);
  const double p2 = hash01(seed, 0, 0, 47u);
  const double s0 = std::sin(kTwoPi * (h0 * t + p0));
  const double s1 = std::sin(kTwoPi * ((h0 + 1) * t + p1));
  const double s2 = std::sin(kTwoPi * ((h0 + 2) * t + p2));
  return base + amplitude * (s0 + 0.6 * s1 + 0.3 * s2) / 1.9;
}

PixelBuf cableFrameRgba(const CableParams& p, int frame, int totalFrames)
{
  const int w = std::max(1, p.width);
  const int h = std::max(1, p.height);
  PixelBuf out(w * h, Color{0, 0, 0, 0});
  const int cables = std::max(1, p.cables);
  const int segs = std::max(2, std::min(1024, p.segments));
  const double gravRad = p.gravityAngleDeg * kDegToRad;
  const double gx = std::cos(gravRad), gy = std::sin(gravRad);
  const double chx = p.x1 - p.x0, chy = p.y1 - p.y0;
  const double chordLen = std::sqrt(chx * chx + chy * chy);
  const double lx = chordLen > 1e-9 ? -chy / chordLen : 0.0;
  const double ly = chordLen > 1e-9 ? chx / chordLen : 1.0;
  const double phaseUnit = totalFrames > 0 ? static_cast<double>(frame) / totalFrames : 0.0;
  const double thStart = std::max(0.5, p.thickness);
  const double thEnd = p.thicknessEnd >= 0.0 ? std::max(0.5, p.thicknessEnd) : thStart;

  std::vector<double> vx(segs + 1), vy(segs + 1), vt(segs + 1);
  for (int c = 0; c < cables; ++c) {
    const double jitter0 = (hash01(p.seed, c, 0, 101u) - 0.5) * p.spread;
    const double jitter1 = (hash01(p.seed, c, 1, 103u) - 0.5) * p.spread;
    const double ax0 = p.x0 + lx * jitter0, ay0 = p.y0 + ly * jitter0;
    const double ax1 = p.x1 + lx * jitter1, ay1 = p.y1 + ly * jitter1;
    const double ph = p.phase + hash01(p.seed, c, 2, 107u);

    for (int j = 0; j <= segs; ++j) {
      const double t = static_cast<double>(j) / segs;
      const double env = p.anchorMode == AnchorMode::Both ? std::sin(kPi * t) : t;
      const double sagPx = p.sag * env;
      const double swingPx = p.swing * env * std::sin(kTwoPi * (p.cycles * phaseUnit + ph));
      vx[j] = ax0 + (ax1 - ax0) * t + gx * sagPx + lx * swingPx;
      vy[j] = ay0 + (ay1 - ay0) * t + gy * sagPx + ly * swingPx;
      vt[j] = thStart + (thEnd - thStart) * t;
    }

    if (p.outline && p.outlineColor.a > 0) {
      for (int j = 0; j < segs; ++j)
        drawSegment(out, w, h, vx[j], vy[j], vx[j + 1], vy[j + 1],
                    std::max(vt[j], vt[j + 1]) + 2.0, p.outlineColor);
    }
    for (int j = 0; j < segs; ++j) {
      drawSegment(out, w, h, vx[j], vy[j], vx[j + 1], vy[j + 1],
                  0.5 * (vt[j] + vt[j + 1]), p.color);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// game-fx (2026-12-24): pixelate + error diffusion. See fx_op.h.
// NOTE: keep this file pure ASCII (see C4819 note in fx_op.h).
// ---------------------------------------------------------------------------

PixelBuf pixelateRgba(const PixelBuf& src, int srcW, int srcH, const PixelateParams& p)
{
  const int gw = std::max(1, p.gw);
  const int gh = std::max(1, p.gh);
  PixelBuf out(static_cast<size_t>(gw) * gh, Color{});

  const double cw = double(srcW) / gw;
  const double ch = double(srcH) / gh;

  if (p.algorithm == PixelateAlgorithm::Nearest) {
    for (int y = 0; y < gh; ++y) {
      const int sy = std::min(srcH - 1, int((y + 0.5) * ch));
      for (int x = 0; x < gw; ++x) {
        const int sx = std::min(srcW - 1, int((x + 0.5) * cw));
        out[size_t(y) * gw + x] = src[size_t(sy) * srcW + sx];
      }
    }
    return out;
  }

  if (p.algorithm == PixelateAlgorithm::KCentroid) {
    // Per-cell dominant color: stride-sampled alpha-weighted quadrant
    // averages (deterministic, transparent samples excluded).
    const int cellW = std::max(1, int(std::floor(cw)));
    const int cellH = std::max(1, int(std::floor(ch)));
    const int strideX = std::max(1, cellW / 8);
    const int strideY = std::max(1, cellH / 8);
    for (int cy = 0; cy < gh; ++cy) {
      for (int cx = 0; cx < gw; ++cx) {
        const int x0 = int(cx * cw);
        const int y0 = int(cy * ch);
        Color best{ 0, 0, 0, 0 };
        int bestSupport = -1;
        for (int q = 0; q < 4; ++q) {
          const int qx = x0 + (q & 1) * (cellW / 2);
          const int qy = y0 + (q >> 1) * (cellH / 2);
          int64_t r = 0, g = 0, b = 0, a = 0, n = 0;
          for (int yy = qy; yy < y0 + cellH && yy < srcH; yy += strideY) {
            for (int xx = qx; xx < x0 + cellW && xx < srcW; xx += strideX) {
              const Color& c = src[size_t(yy) * srcW + xx];
              if (c.a > 16) {
                r += int64_t(c.r) * c.a;
                g += int64_t(c.g) * c.a;
                b += int64_t(c.b) * c.a;
                a += c.a;
                ++n;
              }
            }
          }
          if (n == 0 || a == 0) continue;
          const Color cand{ uint8_t(r / a), uint8_t(g / a), uint8_t(b / a),
                            uint8_t(a / n) };
          if (n > bestSupport) {
            bestSupport = int(n);
            best = cand;
          }
        }
        out[size_t(cy) * gw + cx] = best;
      }
    }
    return out;
  }

  if (p.algorithm == PixelateAlgorithm::Mode || p.algorithm == PixelateAlgorithm::Median) {
    std::vector<int> idxs;
    idxs.reserve(static_cast<size_t>(cw * ch) + 16);
    std::vector<OkLab> labs;
    std::vector<uint8_t> assign;
    for (int cy = 0; cy < gh; ++cy) {
      const int y0 = std::min(srcH - 1, int(cy * ch));
      const int y1 = std::min(srcH, std::max(y0 + 1, int((cy + 1) * ch)));
      for (int cx = 0; cx < gw; ++cx) {
        const int x0 = std::min(srcW - 1, int(cx * cw));
        const int x1 = std::min(srcW, std::max(x0 + 1, int((cx + 1) * cw)));
        idxs.clear();
        for (int yy = y0; yy < y1; ++yy)
          for (int xx = x0; xx < x1; ++xx) {
            const int i = yy * srcW + xx;
            if (src[size_t(i)].a > 0) idxs.push_back(i);
          }
        if (idxs.empty()) {
          out[size_t(cy) * gw + cx] = Color{ 0, 0, 0, 0 };
          continue;
        }
        const int n = int(idxs.size());
        if (p.algorithm == PixelateAlgorithm::Median) {
          std::sort(idxs.begin(), idxs.end(), [&](int a, int b) {
            const double la = luminance(src[size_t(a)]);
            const double lb = luminance(src[size_t(b)]);
            return la < lb || (la == lb && a < b);
          });
          out[size_t(cy) * gw + cx] = src[size_t(idxs[size_t(n / 2)])];
          continue;
        }
        // Mode: OkLab 2-means cluster vote, then return the exact medoid pixel
        // of the winning cluster (never a mixed intermediate color).
        bool allSame = true;
        labs.resize(size_t(n));
        for (int j = 0; j < n; ++j) {
          const Color& c = src[size_t(idxs[size_t(j)])];
          if (!(c == src[size_t(idxs[0])])) allSame = false;
          labs[size_t(j)] = rgbToOkLab(c.r / 255.0, c.g / 255.0, c.b / 255.0);
        }
        if (allSame) {
          out[size_t(cy) * gw + cx] = src[size_t(idxs[0])];
          continue;
        }
        auto d2 = [](const OkLab& a, const OkLab& b) {
          const double dl = a.L - b.L, da = a.a - b.a, db = a.b - b.b;
          return dl * dl + da * da + db * db;
        };
        OkLab c0 = labs[0];
        OkLab c1 = labs[0];
        double farD = -1.0;
        for (int j = 0; j < n; ++j) {
          const double dd = d2(labs[size_t(j)], c0);
          if (dd > farD) { farD = dd; c1 = labs[size_t(j)]; }
        }
        assign.resize(size_t(n));
        for (int it = 0; it < 8; ++it) {
          double s0[3] = { 0, 0, 0 }, s1[3] = { 0, 0, 0 };
          int n0 = 0, n1 = 0;
          for (int j = 0; j < n; ++j) {
            const int k = d2(labs[size_t(j)], c1) < d2(labs[size_t(j)], c0) ? 1 : 0;
            assign[size_t(j)] = uint8_t(k);
            const OkLab& L = labs[size_t(j)];
            if (k == 0) { s0[0] += L.L; s0[1] += L.a; s0[2] += L.b; ++n0; }
            else { s1[0] += L.L; s1[1] += L.a; s1[2] += L.b; ++n1; }
          }
          if (n0 > 0) c0 = OkLab{ s0[0] / n0, s0[1] / n0, s0[2] / n0 };
          if (n1 > 0) c1 = OkLab{ s1[0] / n1, s1[1] / n1, s1[2] / n1 };
        }
        int winN0 = 0, winN1 = 0;
        for (int j = 0; j < n; ++j) {
          const int k = d2(labs[size_t(j)], c1) < d2(labs[size_t(j)], c0) ? 1 : 0;
          assign[size_t(j)] = uint8_t(k);
          if (k == 0) ++winN0; else ++winN1;
        }
        const uint8_t win = winN1 > winN0 ? uint8_t(1) : uint8_t(0);
        OkLab m{ 0, 0, 0 };
        int winCnt = 0;
        for (int j = 0; j < n; ++j) {
          if (assign[size_t(j)] != win) continue;
          m.L += labs[size_t(j)].L; m.a += labs[size_t(j)].a; m.b += labs[size_t(j)].b;
          ++winCnt;
        }
        if (winCnt > 0) { m.L /= winCnt; m.a /= winCnt; m.b /= winCnt; }
        else m = labs[0];
        double bestD = 1e300;
        int bestIdx = idxs[0];
        for (int j = 0; j < n; ++j) {
          if (assign[size_t(j)] != win) continue;
          const double dd = d2(labs[size_t(j)], m);
          if (dd < bestD) { bestD = dd; bestIdx = idxs[size_t(j)]; }
        }
        out[size_t(cy) * gw + cx] = src[size_t(bestIdx)];
      }
    }
    return out;
  }

  // Box (alpha-weighted premultiplied average, transparent cells stay transparent)
  for (int cy = 0; cy < gh; ++cy) {
    const int y0 = int(cy * ch);
    const int y1 = std::min(srcH - 1, int((cy + 1) * ch) - 1);
    for (int cx = 0; cx < gw; ++cx) {
      const int x0 = int(cx * cw);
      const int x1 = std::min(srcW - 1, int((cx + 1) * cw) - 1);
      int64_t r = 0, g = 0, b = 0, a = 0, n = 0;
      for (int yy = y0; yy <= y1; ++yy) {
        for (int xx = x0; xx <= x1; ++xx) {
          const Color& c = src[size_t(yy) * srcW + xx];
          if (c.a == 0) continue; // alpha-weighted: transparent pixels excluded (no darkening)
          r += int64_t(c.r) * c.a;
          g += int64_t(c.g) * c.a;
          b += int64_t(c.b) * c.a;
          a += c.a;
          ++n;
        }
      }
      Color outC{ 0, 0, 0, 0 };
      if (n > 0 && a > 0) {
        outC = Color{ uint8_t(r / a + 0.5), uint8_t(g / a + 0.5), uint8_t(b / a + 0.5),
                      uint8_t(a / n + 0.5) };
      }
      out[size_t(cy) * gw + cx] = outC;
    }
  }
  return out;
}

PixelBuf despeckleRgba(const PixelBuf& src, int w, int h, const DespeckleParams& p)
{
  PixelBuf out(src);
  const int minArea = std::max(1, p.minArea);
  if (w < 1 || h < 1 || minArea <= 1) return out;

  const size_t total = size_t(w) * size_t(h);
  std::vector<size_t> mark(total, 0); // per-candidate membership stamp
  std::vector<uint8_t> done(total, 0);
  size_t stamp = 0;
  std::vector<int> queue;
  queue.reserve(total);
  std::vector<int> comp;
  comp.reserve(64);
  std::vector<std::pair<int, Color>> pending;
  pending.reserve(1024);

  const int dx4[4] = { 1, -1, 0, 0 };
  const int dy4[4] = { 0, 0, 1, -1 };
  const int dx8[8] = { 1, -1, 0, 0, 1, 1, -1, -1 };
  const int dy8[8] = { 0, 0, 1, -1, 1, -1, 1, -1 };

  auto diagSameCount = [&](int x, int y, const Color& col) {
    int n = 0;
    for (int k = 4; k < 8; ++k) {
      const int nx = x + dx8[k], ny = y + dy8[k];
      if (nx >= 0 && nx < w && ny >= 0 && ny < h)
        if (src[size_t(ny) * size_t(w) + size_t(nx)] == col) ++n;
    }
    return n;
  };

  auto orthoSameCount = [&](int x, int y, const Color& col) {
    int n = 0;
    for (int k = 0; k < 4; ++k) {
      const int nx = x + dx4[k], ny = y + dy4[k];
      if (nx >= 0 && nx < w && ny >= 0 && ny < h)
        if (src[size_t(ny) * size_t(w) + size_t(nx)] == col) ++n;
    }
    return n;
  };

  struct Vote { Color c; int count; double d2; };
  std::vector<Vote> votes;

  for (int sy = 0; sy < h; ++sy) {
    for (int sx = 0; sx < w; ++sx) {
      const int seed = sy * w + sx;
      if (done[size_t(seed)]) continue;
      const Color col = src[size_t(seed)];
      if (col.a == 0) { done[size_t(seed)] = 1; continue; }

      // BFS exact-color connected component.
      comp.clear();
      queue.clear();
      queue.push_back(seed);
      done[size_t(seed)] = 1;
      for (size_t qi = 0; qi < queue.size(); ++qi) {
        const int cur = queue[qi];
        comp.push_back(cur);
        const int cx = cur % w, cy = cur / w;
        for (int k = 0; k < (p.connectivity8 ? 8 : 4); ++k) {
          const int nx = cx + dx8[k], ny = cy + dy8[k];
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const int ni = ny * w + nx;
          if (done[size_t(ni)]) continue;
          if (!(src[size_t(ni)] == col)) continue;
          done[size_t(ni)] = 1;
          queue.push_back(ni);
        }
      }

      if (int(comp.size()) >= minArea) continue; // large enough: keep intact

      ++stamp;
      for (int idx : comp) mark[size_t(idx)] = stamp;

      // Sharp-corner / diagonal-stroke protection: evaluated per pixel of the
      // candidate component, non-cascading (reads source snapshot only).
      bool protect = false;
      if (p.keepSharpCorners) {
        for (int idx : comp) {
          const int x = idx % w, y = idx / w;
          const int diagSame = diagSameCount(x, y, col);
          bool pxProtect = diagSame >= 2;
          if (!pxProtect && diagSame == 1) {
            int orthoSameOutside = 0;
            for (int k = 0; k < 4; ++k) {
              const int nx = x + dx4[k], ny = y + dy4[k];
              if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
              const int ni = ny * w + nx;
              if (mark[size_t(ni)] != stamp && src[size_t(ni)] == col) ++orthoSameOutside;
            }
            if (orthoSameOutside == 0) {
              // Line-endpoint case: attached only diagonally to a neighbor
              // that is itself a thin-stroke interior point (>=2 diagonals,
              // 0 orthogonal same-color neighbors -- distinguishes a 1px line
              // from a corner pixel of a solid block).
              for (int k = 4; k < 8; ++k) {
                const int nx = x + dx8[k], ny = y + dy8[k];
                if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
                if (!(src[size_t(ny) * size_t(w) + size_t(nx)] == col)) continue;
                if (diagSameCount(nx, ny, col) >= 2 && orthoSameCount(nx, ny, col) == 0)
                  pxProtect = true;
              }
            }
          }
          if (pxProtect) { protect = true; break; }
        }
      }
      if (protect) continue;

      // Ring vote: 8-neighbors of component pixels, excluding the component
      // itself and transparent pixels; prefer frequent colors and tie-break by
      // OkLab closeness to the component color, then RGBA lexicographic order.
      votes.clear();
      bool hasTransparentRing = false;
      OkLab colLab{ 0, 0, 0 };
      bool colLabInit = false;
      for (int idx : comp) {
        const int x = idx % w, y = idx / w;
        for (int k = 0; k < 8; ++k) {
          const int nx = x + dx8[k], ny = y + dy8[k];
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          const int ni = ny * w + nx;
          if (mark[size_t(ni)] == stamp) continue;
          const Color& nc = src[size_t(ni)];
          if (nc.a == 0) { hasTransparentRing = true; continue; }
          if (nc == col) continue;
          bool found = false;
          for (Vote& v : votes) {
            if (v.c == nc) { ++v.count; found = true; break; }
          }
          if (!found) {
            if (!colLabInit) {
              colLab = rgbToOkLab(col.r / 255.0, col.g / 255.0, col.b / 255.0);
              colLabInit = true;
            }
            const OkLab nl = rgbToOkLab(nc.r / 255.0, nc.g / 255.0, nc.b / 255.0);
            const double dl = nl.L - colLab.L, da = nl.a - colLab.a, db = nl.b - colLab.b;
            votes.push_back(Vote{ nc, 1, dl * dl + da * da + db * db });
          }
        }
      }

      Color repl{ 0, 0, 0, 0 };
      bool replace = false;
      if (!votes.empty()) {
        int best = 0;
        for (size_t vi = 1; vi < votes.size(); ++vi) {
          const Vote& a = votes[vi];
          const Vote& b = votes[size_t(best)];
          bool better = a.count > b.count;
          if (a.count == b.count) {
            if (a.d2 < b.d2 - 1e-12) better = true;
            else if (std::abs(a.d2 - b.d2) <= 1e-12) {
              if (a.c.r != b.c.r) better = a.c.r < b.c.r;
              else if (a.c.g != b.c.g) better = a.c.g < b.c.g;
              else if (a.c.b != b.c.b) better = a.c.b < b.c.b;
              else better = a.c.a < b.c.a;
            }
          }
          if (better) best = int(vi);
        }
        repl = votes[size_t(best)].c;
        replace = true;
      }
      else if (p.eraseOrphans && hasTransparentRing) {
        // Fully isolated speckle floating on transparency: erase it. A solid
        // canvas without any transparent neighbor never reaches here, so its
        // alpha is preserved (no new transparent pixels on opaque inputs).
        repl = Color{ 0, 0, 0, 0 };
        replace = true;
      }

      if (replace)
        for (int idx : comp) pending.emplace_back(idx, repl);
    }
  }

  for (const auto& kv : pending) out[size_t(kv.first)] = kv.second;
  return out;
}

PixelBuf errorDiffuseRgba(const PixelBuf& src, int w, int h,
                          const std::vector<Color>& palette,
                          DiffusionKernel kernel, bool serpentine)
{
  PixelBuf out(src);
  if (palette.empty() || w < 1 || h < 1) return out;

  // Widened accumulators: repeated diffusion cannot wrap u8.
  std::vector<double> acc(size_t(w) * h * 4, 0.0);
  for (size_t i = 0; i < src.size(); ++i) {
    acc[i * 4 + 0] = src[i].r;
    acc[i * 4 + 1] = src[i].g;
    acc[i * 4 + 2] = src[i].b;
    acc[i * 4 + 3] = src[i].a;
  }

  struct Tap {
    int dx, dy;
    double w;
  };
  std::vector<Tap> taps;
  if (kernel == DiffusionKernel::FloydSteinberg) {
    taps = { { 1, 0, 7.0 / 16 }, { -1, 1, 3.0 / 16 }, { 0, 1, 5.0 / 16 },
             { 1, 1, 1.0 / 16 } };
  } else if (kernel == DiffusionKernel::JarvisJudiceNinke) {
    taps = { { 1, 0, 7.0 / 48 }, { 2, 0, 5.0 / 48 }, { -2, 1, 3.0 / 48 },
             { -1, 1, 5.0 / 48 }, { 0, 1, 6.0 / 48 }, { 1, 1, 7.0 / 48 },
             { 2, 1, 5.0 / 48 }, { -2, 2, 1.0 / 48 }, { -1, 2, 3.0 / 48 },
             { 0, 2, 5.0 / 48 }, { 1, 2, 3.0 / 48 }, { 2, 2, 1.0 / 48 } };
  } else if (kernel == DiffusionKernel::Atkinson) { // 1/8 per tap, 6/8 diffused (soft highlight protection)
    taps = { { 1, 0, 1.0 / 8 }, { 2, 0, 1.0 / 8 }, { -1, 1, 1.0 / 8 },
             { 0, 1, 1.0 / 8 }, { 1, 1, 1.0 / 8 }, { 0, 2, 1.0 / 8 } };
  } else if (kernel == DiffusionKernel::Stucki) { // /42, full error conservation, crisper than JJN
    taps = { { 1, 0, 8.0 / 42 }, { 2, 0, 4.0 / 42 },
             { -2, 1, 2.0 / 42 }, { -1, 1, 4.0 / 42 }, { 0, 1, 8.0 / 42 },
             { 1, 1, 4.0 / 42 }, { 2, 1, 2.0 / 42 },
             { -2, 2, 1.0 / 42 }, { -1, 2, 2.0 / 42 }, { 0, 2, 4.0 / 42 },
             { 1, 2, 2.0 / 42 }, { 2, 2, 1.0 / 42 } };
  } else if (kernel == DiffusionKernel::Burkes) { // /32, 2-row Stucki variant, warm midtones
    taps = { { 1, 0, 8.0 / 32 }, { 2, 0, 4.0 / 32 },
             { -2, 1, 2.0 / 32 }, { -1, 1, 4.0 / 32 }, { 0, 1, 8.0 / 32 },
             { 1, 1, 4.0 / 32 }, { 2, 1, 2.0 / 32 } };
  } else { // Sierra: /32, 3-row Sierras original kernel, clean detail retention
    taps = { { 1, 0, 5.0 / 32 }, { 2, 0, 3.0 / 32 },
             { -2, 1, 2.0 / 32 }, { -1, 1, 4.0 / 32 }, { 0, 1, 5.0 / 32 },
             { 1, 1, 4.0 / 32 }, { 2, 1, 2.0 / 32 },
             { -1, 2, 2.0 / 32 }, { 0, 2, 3.0 / 32 }, { 1, 2, 2.0 / 32 } };
  }

  for (int y = 0; y < h; ++y) {
    const bool leftToRight = (y % 2 == 0) || !serpentine;
    for (int xi = 0; xi < w; ++xi) {
      const int x = leftToRight ? xi : (w - 1 - xi);
      double* px = &acc[size_t(y) * w * 4 + size_t(x) * 4];
      const double ar = px[0], ag = px[1], ab = px[2], aa = px[3];
      if (aa <= 0.0) continue;

      // Nearest palette color (RGBA euclidean distance).
      int best = 0;
      double bd = 1e30;
      for (size_t i = 0; i < palette.size(); ++i) {
        const Color& pc = palette[i];
        const double dr = ar - pc.r, dg = ag - pc.g, db = ab - pc.b, da = aa - pc.a;
        const double d = dr * dr + dg * dg + db * db + da * da;
        if (d < bd) { bd = d; best = int(i); }
      }
      const Color& chosen = palette[size_t(best)];
      Color& dst = out[size_t(y) * w + x];
      dst = chosen;
      px[0] = ar - chosen.r;
      px[1] = ag - chosen.g;
      px[2] = ab - chosen.b;
      px[3] = aa - chosen.a;

      const double sign = leftToRight ? 1.0 : -1.0;
      for (const Tap& tap : taps) {
        const int nx = x + int(tap.dx * sign);
        const int ny = y + tap.dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        double* np = &acc[size_t(ny) * w * 4 + size_t(nx) * 4];
        np[0] += px[0] * tap.w;
        np[1] += px[1] * tap.w;
        np[2] += px[2] * tap.w;
        np[3] += px[3] * tap.w;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// game-fx (2026-12-25): IntGrid auto-tile rule engine (LDtk-style semantics).
// Rules are evaluated in order for every cell; the first match wins and
// writes outValue. Fully deterministic: chance uses hash01(seed, x, y,
// ruleIndex), never ambient RNG state.
// ---------------------------------------------------------------------------

namespace {

// Pattern cell test against the source grid. Pattern coordinates are
// centered: p(x,y) with pw/ph odd and the cell at the pattern center.
// Precondition: the caller already checked src.get(cx, cy) == r.matchValue
// (cheap center gate before this full neighborhood walk).
bool patternMatches(const IntGrid& src, int cx, int cy,
                    const AutoTileRule& r)
{
  if (r.pattern.size() < size_t(r.pw * r.ph)) return false; // defensive
  const int halfW = r.pw / 2;
  const int halfH = r.ph / 2;
  for (int py = 0; py < r.ph; ++py) {
    for (int px = 0; px < r.pw; ++px) {
      const int want = r.pattern[size_t(py) * r.pw + px];
      if (want == 0) continue; // wildcard
      const int sx = cx + (px - halfW);
      const int sy = cy + (py - halfH);
      const int actual = src.get(sx, sy); // OOB reads 0 (empty)
      if (want == -1) {
        if (actual != 0) return false;
      } else if (actual != want) {
        return false;
      }
    }
  }
  return true;
}

} // namespace

std::vector<int> autotileApply(const IntGrid& src,
                               const std::vector<AutoTileRule>& rules,
                               uint32_t seed,
                               std::vector<int>* outRuleIndex)
{
  std::vector<int> out(size_t(src.w) * src.h, 0);
  if (outRuleIndex)
    outRuleIndex->assign(size_t(src.w) * src.h, -1);

  for (int y = 0; y < src.h; ++y) {
    for (int x = 0; x < src.w; ++x) {
      for (size_t ri = 0; ri < rules.size(); ++ri) {
        const AutoTileRule& r = rules[ri];

        // Spatial modulo filter.
        if (r.modX > 1 && ((x - r.modOffsetX) % r.modX) != 0) continue;
        if (r.modY > 1 && ((y - r.modOffsetY) % r.modY) != 0) continue;

        // Checker filter: 1 = (x+y) even, 2 = x even, 3 = y even.
        if (r.checker == 1 && ((x + y) % 2) != 0) continue;
        if (r.checker == 2 && (x % 2) != 0) continue;
        if (r.checker == 3 && (y % 2) != 0) continue;

        // Center value must be what the rule paints.
        if (src.get(x, y) != r.matchValue) continue;

        // Pattern neighborhood match.
        if (!patternMatches(src, x, y, r)) continue;

        // Chance: deterministic per (seed, x, y, ruleIndex).
        if (r.chance < 1.0 && hash01(seed, x, y, uint32_t(ri)) >= r.chance) continue;

        out[size_t(y) * src.w + x] = r.outValue;
        if (outRuleIndex) (*outRuleIndex)[size_t(y) * src.w + x] = int(ri);
        break; // first match wins (LDtk top-to-bottom priority)
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// game-fx (2027-01-01): auto-tile rules -> Godot 4 TileSet terrain peering
// bits. See fx_op.h for the mapping contract.
// ---------------------------------------------------------------------------

namespace {

// Row-major 3x3 pattern cell feeding each peering bit:
// pattern [0 1 2 / 3 4 5 / 6 7 8].
const int kGodotPeeringPatternIdx[8] = { 1, 2, 5, 8, 7, 6, 3, 0 };

std::string godotQuote(const std::string& s)
{
  std::string out = "\"";
  for (char c : s) {
    if (c == '"' || c == '\\') out.push_back('\\');
    out.push_back(c);
  }
  out.push_back('"');
  return out;
}

// Compact Resource number: integral values without fraction, else <= 4 decimals.
std::string godotNum(double v)
{
  if (!std::isfinite(v)) return "0";
  if (v == std::floor(v) && std::fabs(v) < 1e15)
    return std::to_string(static_cast<long long>(v));
  char buf[64];
  std::snprintf(buf, sizeof(buf), "%.4f", v);
  std::string s(buf);
  while (!s.empty() && s.back() == '0') s.pop_back();
  if (!s.empty() && s.back() == '.') s.pop_back();
  return s;
}

} // namespace

GodotTerrainResult autotileToGodotTerrain(const std::vector<AutoTileRule>& rules,
                                          const GodotTerrainOptions& opts)
{
  GodotTerrainResult res;
  if (opts.columns <= 0) return res; // callers validate; defensive
  int maxTerrain = -1;

  // Sanitize custom data layers up front (renderer uses res.customData).
  for (size_t li = 0; li < opts.customData.size(); ++li) {
    const GodotCustomDataLayer& L = opts.customData[li];
    const std::string tag = "customData[" + std::to_string(li) + "]: ";
    if (L.name.empty()) {
      res.warnings.push_back(tag + "empty name; layer skipped");
      continue;
    }
    bool dup = false;
    for (const auto& e : res.customData)
      if (e.name == L.name) { dup = true; break; }
    if (dup) {
      res.warnings.push_back(tag + "duplicate layer name '" + L.name + "'; layer skipped");
      continue;
    }
    res.customData.push_back(L);
  }
  if (opts.collision && (opts.collisionLayer < 1 || opts.collisionMask < 1))
    res.warnings.push_back("collisionLayer/collisionMask must be >= 1; using 1");

  for (size_t ri = 0; ri < rules.size(); ++ri) {
    const AutoTileRule& r = rules[ri];
    const std::string tag = "rules[" + std::to_string(ri) + "]: ";
    if (r.pw != 3 || r.ph != 3 || r.pattern.size() < 9) {
      res.warnings.push_back(tag + "skipped: pattern must be 3x3 for Godot terrain bits");
      continue;
    }
    if (r.outValue <= 0) {
      res.warnings.push_back(tag + "skipped: outValue must be > 0 (1-based tile index)");
      continue;
    }
    if (r.chance < 1.0)
      res.warnings.push_back(tag + "chance<1 is not expressible in Godot terrains; exported as static bits");
    if (r.checker != 0 || r.modX > 1 || r.modY > 1)
      res.warnings.push_back(tag + "checker/modulo filter is not expressible in Godot terrains; exported as static bits");

    GodotTerrainTile t;
    t.outValue = r.outValue;
    const int idx = r.outValue - 1;
    t.ax = idx % opts.columns;
    t.ay = idx / opts.columns;
    t.terrain = r.matchValue - 1;
    for (int d = 0; d < 8; ++d) {
      const int pv = r.pattern[size_t(kGodotPeeringPatternIdx[d])];
      t.bits[d] = pv == 0 ? kGodotPeeringUnset : (pv == -1 ? -1 : pv - 1);
    }

    // Conflict / dedupe against earlier rules claiming the same outValue.
    const GodotTerrainTile* existing = nullptr;
    for (const auto& e : res.tiles)
      if (e.outValue == t.outValue) { existing = &e; break; }
    if (existing) {
      bool same = existing->terrain == t.terrain;
      for (int d = 0; d < 8 && same; ++d) same = existing->bits[d] == t.bits[d];
      if (!same)
        res.warnings.push_back(tag + "conflict: outValue " + std::to_string(r.outValue) +
                               " already claimed by an earlier rule with different bits; keeping the first");
      continue;
    }
    res.tiles.push_back(t);
    maxTerrain = std::max(maxTerrain, t.terrain);
    for (int d = 0; d < 8; ++d)
      if (t.bits[d] >= 0) maxTerrain = std::max(maxTerrain, t.bits[d]);
  }

  std::sort(res.tiles.begin(), res.tiles.end(),
            [](const GodotTerrainTile& a, const GodotTerrainTile& b) {
              return a.outValue < b.outValue;
            });

  // Resolve terrain names: terrain index i corresponds to grid value i+1.
  for (int i = 0; i <= maxTerrain; ++i) {
    if (size_t(i) < opts.terrainNames.size() && !opts.terrainNames[size_t(i)].empty())
      res.terrainNames.push_back(opts.terrainNames[size_t(i)]);
    else
      res.terrainNames.push_back("Terrain " + std::to_string(i));
  }
  return res;
}

std::string renderGodotTres(const GodotTerrainResult& r,
                            const GodotTerrainOptions& opts)
{
  std::string s;
  s += "[gd_resource type=\"TileSet\" load_steps=3 format=3]\n\n";
  s += "[ext_resource type=\"Texture2D\" path=" + godotQuote(opts.texture) +
       " id=\"1_tex\"]\n\n";
  s += "[sub_resource type=\"TileSetAtlasSource\" id=\"TileSetAtlasSource_1\"]\n";
  s += "texture = ExtResource(\"1_tex\")\n";
  s += "texture_region_size = Vector2i(" + std::to_string(opts.tileWidth) + ", " +
       std::to_string(opts.tileHeight) + ")\n";
  if (opts.margin > 0)
    s += "margins = Vector2i(" + std::to_string(opts.margin) + ", " +
         std::to_string(opts.margin) + ")\n";
  if (opts.separation > 0)
    s += "separation = Vector2i(" + std::to_string(opts.separation) + ", " +
         std::to_string(opts.separation) + ")\n";

  for (const auto& t : r.tiles) {
    const std::string key = std::to_string(t.ax) + ":" + std::to_string(t.ay) + "/0";
    s += key + " = 0\n";
    s += key + "/terrain_set = 0\n";
    s += key + "/terrain = " + std::to_string(t.terrain) + "\n";
    for (int d = 0; d < 8; ++d) {
      if (t.bits[d] == kGodotPeeringUnset) continue;
      s += key + "/terrains_peering_bit/" + kGodotPeeringKeys[d] + " = " +
           std::to_string(t.bits[d]) + "\n";
    }
    if (opts.collision) {
      const std::string tw = std::to_string(opts.tileWidth);
      const std::string th = std::to_string(opts.tileHeight);
      s += key + "/physics_layer_0/polygons_count = 1\n";
      s += key + "/physics_layer_0/polygon_0/points = PackedVector2Array(0, 0, " +
           tw + ", 0, " + tw + ", " + th + ", 0, " + th + ")\n";
      if (opts.oneWay) {
        s += key + "/physics_layer_0/polygon_0/one_way = true\n";
        s += key + "/physics_layer_0/polygon_0/one_way_margin = " +
             godotNum(opts.oneWayMargin) + "\n";
      }
    }
    for (size_t i = 0; i < r.customData.size(); ++i) {
      const GodotCustomDataLayer& L = r.customData[i];
      const std::string* lit = nullptr;
      for (const auto& kv : L.values)
        if (kv.first == t.outValue) { lit = &kv.second; break; }
      if (!lit && L.hasDefault) lit = &L.defaultValue;
      if (!lit) continue;
      s += key + "/custom_data_" + std::to_string(i) + " = " +
           (L.type == GodotCustomDataType::String ? godotQuote(*lit) : *lit) + "\n";
    }
  }

  s += "\n[resource]\n";
  s += "tile_size = Vector2i(" + std::to_string(opts.tileWidth) + ", " +
       std::to_string(opts.tileHeight) + ")\n";
  s += "terrain_set_0/mode = 0\n";
  if (opts.collision) {
    s += "physics_layer_0/collision_layer = " +
         std::to_string(std::max(1, opts.collisionLayer)) + "\n";
    s += "physics_layer_0/collision_mask = " +
         std::to_string(std::max(1, opts.collisionMask)) + "\n";
  }
  for (size_t i = 0; i < r.customData.size(); ++i) {
    s += "custom_data_layer_" + std::to_string(i) + "/name = " +
         godotQuote(r.customData[i].name) + "\n";
    s += "custom_data_layer_" + std::to_string(i) + "/type = " +
         std::to_string(int(r.customData[i].type)) + "\n";
  }
  char buf[128];
  for (size_t i = 0; i < r.terrainNames.size(); ++i) {
    s += "terrain_set_0/terrain_" + std::to_string(i) + "/name = " +
         godotQuote(r.terrainNames[i]) + "\n";
    // Deterministic display color (golden-angle hue wheel, fixed S/V).
    const double hue = std::fmod(double(i) * 0.6180339887498949, 1.0);
    const Color c = hsvToRgb(hue, 0.55, 0.85, 255);
    std::snprintf(buf, sizeof(buf), "terrain_set_0/terrain_%zu/color = Color(%.3f, %.3f, %.3f, 1)\n",
                  i, c.r / 255.0, c.g / 255.0, c.b / 255.0);
    s += buf;
  }
  s += "sources/0 = SubResource(\"TileSetAtlasSource_1\")\n";
  return s;
}

// ---------------------------------------------------------------------------
// game-fx (2027-01-01): LDtk 1.5.3 auto-layer rule export. See fx_op.h for
// the semantics contract (verified against ref/ldtk AutoLayerRuleDef.hx).
// ---------------------------------------------------------------------------

namespace {

std::string jsonQuote(const std::string& s)
{
  std::string out = "\"";
  for (unsigned char c : s) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20) {
          char buf[8];
          std::snprintf(buf, sizeof(buf), "\\u%04x", c);
          out += buf;
        } else {
          out.push_back(char(c));
        }
    }
  }
  out.push_back('"');
  return out;
}

// Compact JSON number: integers stay integral, fractions up to 6 decimals with
// trailing zeros trimmed (1.0 -> 1, 0.25 -> 0.25).
std::string jsonNum(double v)
{
  if (!std::isfinite(v)) return "0";
  if (v == std::floor(v) && std::fabs(v) < 1e15)
    return std::to_string(static_cast<long long>(v));
  char buf[64];
  std::snprintf(buf, sizeof(buf), "%.6f", v);
  std::string s(buf);
  while (!s.empty() && s.back() == '0') s.pop_back();
  if (!s.empty() && s.back() == '.') s.pop_back();
  return s;
}

std::string ldtkIdent(const std::string& raw, const std::string& fallback)
{
  std::string s;
  for (unsigned char c : raw) {
    if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_')
      s.push_back(char(c));
    else
      s.push_back('_');
  }
  if (s.empty()) return fallback;
  if (s[0] >= '0' && s[0] <= '9') s = "_" + s;
  return s;
}

struct LdtkConvertedRule {
  int uid = 0;
  int groupId = 0;
  int size = 3;
  std::vector<int> pattern; // LDtk encoding: 0 skip, +n equal, -1000001 empty
  int outTileId = 0;        // outValue - 1
  double chance = 1.0;
  int xModulo = 1, yModulo = 1, xOffset = 0, yOffset = 0;
  std::string checker = "None"; // None | Horizontal | Vertical
};

// Convert one kernel rule. Empty return = skipped (warning already recorded).
bool convertRuleForLdtk(const AutoTileRule& r, size_t ri, int uid,
                        LdtkConvertedRule& out, std::vector<std::string>& warns)
{
  const std::string tag = "rules[" + std::to_string(ri) + "]: ";
  if (r.pw != r.ph || (r.pw != 1 && r.pw != 3 && r.pw != 5 && r.pw != 7)) {
    warns.push_back(tag + "skipped: LDtk patterns must be square with size 1, 3, 5 or 7");
    return false;
  }
  if (r.pattern.size() < size_t(r.pw) * r.ph) {
    warns.push_back(tag + "skipped: pattern has fewer than size*size cells");
    return false;
  }
  if (r.outValue <= 0) {
    warns.push_back(tag + "skipped: outValue must be > 0 (tileId = outValue - 1)");
    return false;
  }
  if (r.matchValue < 0) {
    warns.push_back(tag + "skipped: matchValue must be >= 0");
    return false;
  }

  const int size = r.pw;
  std::vector<int> pat(size_t(size) * size);
  for (size_t i = 0; i < pat.size(); ++i) {
    const int v = r.pattern[i];
    if (v == 0) pat[i] = 0;
    else if (v == -1) pat[i] = -kLdtkPatternAnything;
    else if (v > 0) pat[i] = v;
    else {
      warns.push_back(tag + "skipped: unsupported pattern value " + std::to_string(v) +
                      " (LDtk: 0=any, -1=empty only in kernel form, positive=equal)");
      return false;
    }
  }

  // Center gate: matchValue becomes the LDtk center pattern cell.
  const size_t ci = size_t(size / 2) * size + size / 2;
  const int centerLdtk = (r.matchValue == 0 ? -kLdtkPatternAnything : r.matchValue);
  if (pat[ci] == 0) {
    pat[ci] = centerLdtk;
  } else if (pat[ci] != centerLdtk) {
    const bool centerAllows = (pat[ci] == -kLdtkPatternAnything && r.matchValue == 0);
    if (!centerAllows) {
      warns.push_back(tag + "skipped: pattern center conflicts with matchValue");
      return false;
    }
  }

  // checker / modulo mapping.
  int xMod = r.modX >= 1 ? r.modX : 1;
  int yMod = r.modY >= 1 ? r.modY : 1;
  int xOff = r.modOffsetX, yOff = r.modOffsetY;
  std::string checker = "None";
  if (r.checker == 1) {
    if (xMod == 1 && yMod == 1) {
      xMod = 2; yMod = 1; xOff = 0; yOff = 0;
      checker = "Horizontal";
    } else {
      warns.push_back(tag + "checker 1 combined with modulo cannot be expressed exactly; exported modulo-only");
    }
  } else if (r.checker == 2) {
    if (xMod == 1 && yMod == 1) {
      xMod = 2; yMod = 1; xOff = 0; yOff = 0;
    } else {
      warns.push_back(tag + "checker 2 combined with modulo cannot be expressed exactly; exported modulo-only");
    }
  } else if (r.checker == 3) {
    if (xMod == 1 && yMod == 1) {
      xMod = 1; yMod = 2; xOff = 0; yOff = 0;
    } else {
      warns.push_back(tag + "checker 3 combined with modulo cannot be expressed exactly; exported modulo-only");
    }
  } else if (r.checker != 0) {
    warns.push_back(tag + "unknown checker mode " + std::to_string(r.checker) + " ignored");
  }

  out.uid = uid;
  out.groupId = r.groupId;
  out.size = size;
  out.pattern = std::move(pat);
  out.outTileId = r.outValue - 1;
  out.chance = r.chance < 0.0 ? 0.0 : (r.chance > 1.0 ? 1.0 : r.chance);
  out.xModulo = xMod; out.yModulo = yMod;
  out.xOffset = xOff; out.yOffset = yOff;
  out.checker = checker;
  return true;
}

std::string renderLdtkRuleJson(const LdtkConvertedRule& r)
{
  std::string s = "{\n";
  s += "  \"uid\": " + std::to_string(r.uid) + ",\n";
  s += "  \"active\": true,\n";
  s += "  \"size\": " + std::to_string(r.size) + ",\n";
  s += "  \"tileRectsIds\": [[" + std::to_string(r.outTileId) + "]],\n";
  s += "  \"alpha\": 1,\n";
  s += "  \"chance\": " + jsonNum(r.chance) + ",\n";
  s += "  \"breakOnMatch\": true,\n";
  s += "  \"pattern\": [";
  for (size_t i = 0; i < r.pattern.size(); ++i) {
    if (i) s += ",";
    s += std::to_string(r.pattern[i]);
  }
  s += "],\n";
  s += "  \"flipX\": false,\n";
  s += "  \"flipY\": false,\n";
  s += "  \"xModulo\": " + std::to_string(r.xModulo) + ",\n";
  s += "  \"yModulo\": " + std::to_string(r.yModulo) + ",\n";
  s += "  \"xOffset\": " + std::to_string(r.xOffset) + ",\n";
  s += "  \"yOffset\": " + std::to_string(r.yOffset) + ",\n";
  s += "  \"tileXOffset\": 0,\n";
  s += "  \"tileYOffset\": 0,\n";
  s += "  \"tileRandomXMin\": 0,\n";
  s += "  \"tileRandomXMax\": 0,\n";
  s += "  \"tileRandomYMin\": 0,\n";
  s += "  \"tileRandomYMax\": 0,\n";
  s += "  \"checker\": " + jsonQuote(r.checker) + ",\n";
  s += "  \"tileMode\": \"Single\",\n";
  s += "  \"pivotX\": 0,\n";
  s += "  \"pivotY\": 0,\n";
  s += "  \"outOfBoundsValue\": 0,\n";
  s += "  \"invalidated\": false,\n";
  s += "  \"perlinActive\": false,\n";
  s += "  \"perlinSeed\": " + std::to_string(r.uid) + ",\n";
  s += "  \"perlinScale\": 0.2,\n";
  s += "  \"perlinOctaves\": 2\n";
  s += "}";
  return s;
}

std::string ldtkColorForIndex(int i)
{
  const double hue = std::fmod(double(i) * 0.6180339887498949, 1.0);
  const Color c = hsvToRgb(hue, 0.55, 0.85, 255);
  char buf[16];
  std::snprintf(buf, sizeof(buf), "#%02X%02X%02X", int(c.r), int(c.g), int(c.b));
  return buf;
}

} // namespace

LdtkExportResult autotileToLdtk(const std::vector<AutoTileRule>& rules,
                                const LdtkExportOptions& opts)
{
  LdtkExportResult res;
  if (opts.gridSize <= 0 || opts.columns <= 0 || opts.rows <= 0 || opts.levelW <= 0 || opts.levelH <= 0) {
    res.warnings.push_back("invalid options: gridSize, columns, rows, levelW and levelH must be > 0");
    return res;
  }

  // ---- Convert rules ----
  std::vector<LdtkConvertedRule> conv;
  conv.reserve(rules.size());
  std::vector<int> ruleToConv(rules.size(), -1);
  for (size_t i = 0; i < rules.size(); ++i) {
    LdtkConvertedRule c;
    if (convertRuleForLdtk(rules[i], i, opts.firstRuleUid + int(conv.size()), c, res.warnings)) {
      ruleToConv[i] = int(conv.size());
      conv.push_back(std::move(c));
    }
  }
  res.ruleCount = int(conv.size());

  // ---- Rules JSON (flat AutoRuleDef array) ----
  {
    std::string s = "[";
    for (size_t i = 0; i < conv.size(); ++i) {
      s += (i ? ",\n" : "\n");
      std::string one = renderLdtkRuleJson(conv[i]);
      // Indent nested object by 2 spaces.
      std::string ind = "  ";
      for (char ch : one) {
        ind.push_back(ch);
        if (ch == '\n') ind += "  ";
      }
      s += ind;
    }
    s += (conv.empty() ? "]" : "\n]");
    res.rulesJson = s;
  }

  if (!opts.project) return res;

  // ---- Full .ldtk project skeleton ----
  const int g = opts.gridSize;
  std::vector<int> grid;
  if (int(opts.intGrid.size()) == opts.levelW * opts.levelH) {
    grid = opts.intGrid;
  } else {
    if (!opts.intGrid.empty())
      res.warnings.push_back("intGrid size mismatch: expected levelW*levelH cells, using zeros");
    grid.assign(size_t(opts.levelW) * opts.levelH, 0);
  }

  // Positive IntGrid values referenced anywhere (matchValue, pattern, intGrid data).
  std::vector<int> values;
  auto addValue = [&](int v) {
    if (v <= 0) return;
    for (int e : values) if (e == v) return;
    values.push_back(v);
  };
  for (int v : grid) addValue(v);
  for (const auto& r : rules) {
    addValue(r.matchValue);
    for (int p : r.pattern) addValue(p);
  }
  std::sort(values.begin(), values.end());

  // Distinct rule groups (for uid allocation) and next-uid bound.
  int groupCount = 0;
  {
    std::vector<int> gids;
    for (const auto& r : conv)
      if (std::find(gids.begin(), gids.end(), r.groupId) == gids.end())
        gids.push_back(r.groupId);
    groupCount = int(gids.size());
  }
  int maxUid = std::max({ opts.tilesetUid, opts.layerUid, opts.levelUid,
                          opts.firstRuleUid + std::max(0, res.ruleCount - 1),
                          opts.groupUid + std::max(0, groupCount - 1) });
  const int nextUid = maxUid + 1;

  std::string p;
  p += "{\n";
  p += "  \"__header__\": {\n";
  p += "    \"fileType\": \"LDtk Project JSON\",\n";
  p += "    \"app\": \"LDtk\",\n";
  p += "    \"doc\": \"https://ldtk.io/json\",\n";
  p += "    \"schema\": \"https://ldtk.io/files/JSON_SCHEMA.json\",\n";
  p += "    \"appAuthor\": \"Sebastien 'deepnight' Benard\",\n";
  p += "    \"appVersion\": \"1.5.3\",\n";
  p += "    \"url\": \"https://ldtk.io\"\n";
  p += "  },\n";
  p += "  \"iid\": \"00000000-0000-4000-8000-000000000001\",\n";
  p += "  \"jsonVersion\": \"1.5.3\",\n";
  p += "  \"appBuildId\": 0,\n";
  p += "  \"nextUid\": " + std::to_string(nextUid) + ",\n";
  p += "  \"identifierStyle\": \"Capitalize\",\n";
  p += "  \"toc\": [],\n";
  p += "  \"worlds\": [],\n";
  p += "  \"dummyWorldIid\": \"00000000-0000-4000-8000-000000000004\",\n";
  p += "  \"worldLayout\": \"Free\",\n";
  p += "  \"worldGridWidth\": " + std::to_string(g) + ",\n";
  p += "  \"worldGridHeight\": " + std::to_string(g) + ",\n";
  p += "  \"defaultLevelWidth\": " + std::to_string(opts.levelW * g) + ",\n";
  p += "  \"defaultLevelHeight\": " + std::to_string(opts.levelH * g) + ",\n";
  p += "  \"defaultPivotX\": 0,\n";
  p += "  \"defaultPivotY\": 0,\n";
  p += "  \"defaultGridSize\": " + std::to_string(g) + ",\n";
  p += "  \"defaultEntityWidth\": 16,\n";
  p += "  \"defaultEntityHeight\": 16,\n";
  p += "  \"bgColor\": \"#404055\",\n";
  p += "  \"defaultLevelBgColor\": \"#474B67\",\n";
  p += "  \"minifyJson\": false,\n";
  p += "  \"externalLevels\": false,\n";
  p += "  \"exportTiled\": false,\n";
  p += "  \"simplifiedExport\": false,\n";
  p += "  \"imageExportMode\": \"None\",\n";
  p += "  \"exportLevelBg\": true,\n";
  p += "  \"pngFilePattern\": null,\n";
  p += "  \"backupOnSave\": false,\n";
  p += "  \"backupLimit\": 10,\n";
  p += "  \"backupRelPath\": null,\n";
  p += "  \"levelNamePattern\": \"%world_Level_%idx\",\n";
  p += "  \"tutorialDesc\": null,\n";
  p += "  \"customCommands\": [],\n";
  p += "  \"flags\": [],\n";

  // defs
  p += "  \"defs\": {\n";
  p += "    \"layers\": [\n      {\n";
  p += "        \"__type\": \"IntGrid\",\n";
  p += "        \"identifier\": " + jsonQuote(opts.layerIdentifier) + ",\n";
  p += "        \"type\": \"IntGrid\",\n";
  p += "        \"uid\": " + std::to_string(opts.layerUid) + ",\n";
  p += "        \"doc\": null,\n";
  p += "        \"uiColor\": null,\n";
  p += "        \"gridSize\": " + std::to_string(g) + ",\n";
  p += "        \"guideGridWid\": 0,\n";
  p += "        \"guideGridHei\": 0,\n";
  p += "        \"displayOpacity\": 1,\n";
  p += "        \"inactiveOpacity\": 1,\n";
  p += "        \"hideInList\": false,\n";
  p += "        \"hideFieldsWhenInactive\": true,\n";
  p += "        \"canSelectWhenInactive\": true,\n";
  p += "        \"renderInWorldView\": true,\n";
  p += "        \"pxOffsetX\": 0,\n";
  p += "        \"pxOffsetY\": 0,\n";
  p += "        \"parallaxFactorX\": 0,\n";
  p += "        \"parallaxFactorY\": 0,\n";
  p += "        \"parallaxScaling\": true,\n";
  p += "        \"requiredTags\": [],\n";
  p += "        \"excludedTags\": [],\n";
  p += "        \"autoTilesKilledByOtherLayerUid\": null,\n";
  p += "        \"uiFilterTags\": [],\n";
  p += "        \"useAsyncRender\": false,\n";
  p += "        \"intGridValues\": [";
  for (size_t i = 0; i < values.size(); ++i) {
    const int v = values[i];
    const std::string fallback = "Value" + std::to_string(v);
    const std::string name =
      (size_t(v - 1) < opts.intGridNames.size() && !opts.intGridNames[size_t(v - 1)].empty())
        ? ldtkIdent(opts.intGridNames[size_t(v - 1)], fallback)
        : fallback;
    if (i) p += ",";
    p += "\n          {\"value\": " + std::to_string(v) + ", \"identifier\": " + jsonQuote(name) +
         ", \"color\": " + jsonQuote(ldtkColorForIndex(int(i))) + ", \"tile\": null, \"groupUid\": 0}";
  }
  p += (values.empty() ? "],\n" : "\n        ],\n");
  p += "        \"intGridValuesGroups\": [],\n";

  // Rule groups: one LDtk AutoLayerRuleGroup per distinct kernel groupId,
  // ordered by first appearance.
  struct Group { int id; std::vector<const LdtkConvertedRule*> rules; };
  std::vector<Group> groups;
  for (const auto& r : conv) {
    Group* gp = nullptr;
    for (auto& e : groups) if (e.id == r.groupId) { gp = &e; break; }
    if (!gp) { groups.push_back(Group{ r.groupId, {} }); gp = &groups.back(); }
    gp->rules.push_back(&r);
  }
  p += "        \"autoRuleGroups\": [";
  for (size_t gi = 0; gi < groups.size(); ++gi) {
    const Group& gr = groups[gi];
    const std::string gname = gr.id == 0 ? opts.groupName
                                          : opts.groupName + " " + std::to_string(gr.id);
    p += gi ? ",\n          {\n" : "\n          {\n";
    p += "            \"uid\": " + std::to_string(opts.groupUid + int(gi)) + ",\n";
    p += "            \"name\": " + jsonQuote(gname) + ",\n";
    p += "            \"color\": null,\n";
    p += "            \"icon\": null,\n";
    p += "            \"active\": true,\n";
    p += "            \"isOptional\": false,\n";
    p += "            \"rules\": [";
    for (size_t ri = 0; ri < gr.rules.size(); ++ri) {
      p += ri ? ",\n" : "\n";
      std::string one = renderLdtkRuleJson(*gr.rules[ri]);
      std::string ind = "              ";
      for (char ch : one) {
        ind.push_back(ch);
        if (ch == '\n') ind += "              ";
      }
      p += ind;
    }
    p += gr.rules.empty() ? "],\n" : "\n            ],\n";
    p += "            \"usesWizard\": false,\n";
    p += "            \"requiredBiomeValues\": [],\n";
    p += "            \"biomeRequirementMode\": 0\n";
    p += "          }";
  }
  p += groups.empty() ? "],\n" : "\n        ],\n";
  p += "        \"autoSourceLayerDefUid\": null,\n";
  p += "        \"tilesetDefUid\": " + std::to_string(opts.tilesetUid) + ",\n";
  p += "        \"tilePivotX\": 0,\n";
  p += "        \"tilePivotY\": 0,\n";
  p += "        \"biomeFieldUid\": null\n";
  p += "      }\n    ],\n";

  p += "    \"entities\": [],\n";
  p += "    \"tilesets\": [\n      {\n";
  p += "        \"__cWid\": " + std::to_string(opts.columns) + ",\n";
  p += "        \"__cHei\": " + std::to_string(opts.rows) + ",\n";
  p += "        \"identifier\": " + jsonQuote(opts.tilesetIdentifier) + ",\n";
  p += "        \"uid\": " + std::to_string(opts.tilesetUid) + ",\n";
  p += "        \"relPath\": " + jsonQuote(opts.tilesetRelPath) + ",\n";
  p += "        \"embedAtlas\": null,\n";
  p += "        \"pxWid\": " + std::to_string(opts.columns * g) + ",\n";
  p += "        \"pxHei\": " + std::to_string(opts.rows * g) + ",\n";
  p += "        \"tileGridSize\": " + std::to_string(g) + ",\n";
  p += "        \"spacing\": 0,\n";
  p += "        \"padding\": 0,\n";
  p += "        \"tags\": [],\n";
  p += "        \"tagsSourceEnumUid\": null,\n";
  p += "        \"enumTags\": [],\n";
  p += "        \"customData\": [],\n";
  p += "        \"savedSelections\": []\n";
  p += "      }\n    ],\n";
  p += "    \"enums\": [],\n";
  p += "    \"externalEnums\": [],\n";
  p += "    \"levelFields\": []\n";
  p += "  },\n";

  // levels
  p += "  \"levels\": [\n    {\n";
  p += "      \"identifier\": " + jsonQuote(opts.levelIdentifier) + ",\n";
  p += "      \"iid\": \"00000000-0000-4000-8000-000000000002\",\n";
  p += "      \"uid\": " + std::to_string(opts.levelUid) + ",\n";
  p += "      \"worldX\": 0,\n";
  p += "      \"worldY\": 0,\n";
  p += "      \"worldDepth\": 0,\n";
  p += "      \"pxWid\": " + std::to_string(opts.levelW * g) + ",\n";
  p += "      \"pxHei\": " + std::to_string(opts.levelH * g) + ",\n";
  p += "      \"__bgColor\": \"#474B67\",\n";
  p += "      \"bgColor\": null,\n";
  p += "      \"useAutoIdentifier\": false,\n";
  p += "      \"bgRelPath\": null,\n";
  p += "      \"bgPos\": null,\n";
  p += "      \"bgPivotX\": 0.5,\n";
  p += "      \"bgPivotY\": 0.5,\n";
  p += "      \"__smartColor\": \"#9A9CAB\",\n";
  p += "      \"__bgPos\": null,\n";
  p += "      \"externalRelPath\": null,\n";
  p += "      \"fieldInstances\": [],\n";
  p += "      \"layerInstances\": [\n        {\n";
  p += "          \"__identifier\": " + jsonQuote(opts.layerIdentifier) + ",\n";
  p += "          \"__type\": \"IntGrid\",\n";
  p += "          \"__cWid\": " + std::to_string(opts.levelW) + ",\n";
  p += "          \"__cHei\": " + std::to_string(opts.levelH) + ",\n";
  p += "          \"__gridSize\": " + std::to_string(g) + ",\n";
  p += "          \"__opacity\": 1,\n";
  p += "          \"__pxTotalOffsetX\": 0,\n";
  p += "          \"__pxTotalOffsetY\": 0,\n";
  p += "          \"__tilesetDefUid\": " + std::to_string(opts.tilesetUid) + ",\n";
  p += "          \"__tilesetRelPath\": " + jsonQuote(opts.tilesetRelPath) + ",\n";
  p += "          \"iid\": \"00000000-0000-4000-8000-000000000003\",\n";
  p += "          \"levelId\": " + std::to_string(opts.levelUid) + ",\n";
  p += "          \"layerDefUid\": " + std::to_string(opts.layerUid) + ",\n";
  p += "          \"pxOffsetX\": 0,\n";
  p += "          \"pxOffsetY\": 0,\n";
  p += "          \"visible\": true,\n";
  p += "          \"optionalRules\": [],\n";
  p += "          \"seed\": 1,\n";
  p += "          \"intGridCsv\": [";
  for (size_t i = 0; i < grid.size(); ++i) {
    if (i) p += ",";
    p += std::to_string(grid[i]);
  }
  p += "],\n";

  // Pre-baked autoLayerTiles from the kernel (same result LDtk recomputes).
  // LDtk 1.5.3 parses each tile's `d` as [ruleUid, coordId] when loading
  // autoTilesCache (data_inst_LayerInstance.fromJson), and writes autoLayerTiles
  // straight from that cache on save. Emitting only [coordId] orphaned the
  // cache under bogus rule IDs, so Ctrl+S wiped all pre-baked tiles.
  IntGrid ig;
  ig.w = opts.levelW; ig.h = opts.levelH; ig.cells = grid;
  std::vector<int> hitRule;
  const std::vector<int> painted = autotileApply(ig, rules, 1, &hitRule);
  p += "          \"autoLayerTiles\": [";
  bool firstTile = true;
  for (int y = 0; y < opts.levelH; ++y) {
    for (int x = 0; x < opts.levelW; ++x) {
      const size_t idx = size_t(y) * opts.levelW + x;
      const int outV = painted[idx];
      if (outV <= 0) continue;
      const int ci = (hitRule[idx] >= 0 && size_t(hitRule[idx]) < ruleToConv.size())
                       ? ruleToConv[size_t(hitRule[idx])] : -1;
      if (ci < 0) continue; // rule was rejected by convertRuleForLdtk
      const int tid = outV - 1;
      if (tid >= opts.columns * opts.rows) {
        res.warnings.push_back("intGrid cell (" + std::to_string(x) + "," + std::to_string(y) +
                               "): outValue " + std::to_string(outV) + " outside tileset (" +
                               std::to_string(opts.columns * opts.rows) + " tiles), skipped");
        continue;
      }
      const int sx = (tid % opts.columns) * g;
      const int sy = (tid / opts.columns) * g;
      if (!firstTile) p += ",";
      firstTile = false;
      p += "\n            {\"px\": [" + std::to_string(x * g) + ", " + std::to_string(y * g) +
           "], \"src\": [" + std::to_string(sx) + ", " + std::to_string(sy) +
           "], \"f\": 0, \"t\": " + std::to_string(tid) +
           ", \"d\": [" + std::to_string(conv[size_t(ci)].uid) + ", " +
           std::to_string(x + y * opts.levelW) + "], \"a\": 1}";
    }
  }
  p += firstTile ? "],\n" : "\n          ],\n";
  p += "          \"entityInstances\": [],\n";
  p += "          \"gridTiles\": []\n";
  p += "        }\n      ],\n";
  p += "      \"__neighbours\": []\n";
  p += "    }\n  ]\n";
  p += "}\n";
  res.projectJson = std::move(p);
  return res;
}

GodotSpriteFramesResult buildGodotSpriteFrames(const GodotSpriteFramesOptions& opts)
{
  GodotSpriteFramesResult res;
  if (opts.rects.empty()) {
    res.error = "no sheet frames";
    return res;
  }
  if (opts.animations.empty()) {
    res.error = "no animations";
    return res;
  }
  for (const auto& a : opts.animations) {
    if (a.frames.size() != a.durationMs.size()) {
      res.error = "animation '" + a.name + "': frames/durations length mismatch";
      return res;
    }
    if (a.frames.empty()) {
      res.error = "animation '" + a.name + "' is empty";
      return res;
    }
    for (int i : a.frames) {
      if (i < 0 || i >= int(opts.rects.size())) {
        res.error = "animation '" + a.name + "': frame index " + std::to_string(i) + " out of range";
        return res;
      }
    }
    for (double d : a.durationMs) {
      if (!(d > 0.0)) {
        res.error = "animation '" + a.name + "': duration must be > 0";
        return res;
      }
    }
  }

  // Rect reuse across animations: one sub-resource per distinct rect index.
  std::vector<int> used;
  for (const auto& a : opts.animations)
    for (int i : a.frames)
      if (std::find(used.begin(), used.end(), i) == used.end()) used.push_back(i);
  std::sort(used.begin(), used.end());

  std::string s;
  s += "[gd_resource type=\"SpriteFrames\" load_steps=" + std::to_string(used.size() + 2) +
       " format=3]\n\n";
  s += "[ext_resource type=\"Texture2D\" path=\"res://" + opts.sheet + "\" id=\"1\"]\n\n";
  for (int idx : used) {
    const GodotRect& r = opts.rects[size_t(idx)];
    s += "[sub_resource type=\"AtlasTexture\" id=\"AtlasTexture_" + std::to_string(idx) + "\"]\n";
    s += "atlas = ExtResource(\"1\")\n";
    s += "region = Rect2(" + std::to_string(r.x) + ", " + std::to_string(r.y) + ", " +
         std::to_string(r.w) + ", " + std::to_string(r.h) + ")\n\n";
  }
  s += "[resource]\n";
  s += "animations = [";
  for (size_t ai = 0; ai < opts.animations.size(); ++ai) {
    const GodotAnimation& a = opts.animations[ai];
    const double base = *std::min_element(a.durationMs.begin(), a.durationMs.end());
    if (ai) s += ", ";
    s += "{\n\"frames\": [";
    for (size_t k = 0; k < a.frames.size(); ++k) {
      if (k) s += ", ";
      s += "{\n\"duration\": " + godotNum(a.durationMs[k] / base) +
           ",\n\"texture\": SubResource(\"AtlasTexture_" + std::to_string(a.frames[k]) + "\")\n}";
    }
    s += "],\n\"loop\": ";
    s += a.loop ? "true" : "false";
    s += ",\n\"name\": &" + godotQuote(a.name);
    s += ",\n\"speed\": " + godotNum(1000.0 / base);
    s += "\n}";
  }
  s += "]\n";
  res.tres = std::move(s);
  return res;
}

// ---------------------------------------------------------------------------
// game-fx (2027-01-01): public color-space API. Thin wrappers over the exact
// internal routines the quantizer uses, so Lua/MCP and the kernel can never
// drift apart. See fx_op.h for the contract.
// ---------------------------------------------------------------------------

double srgbToLinear(double c) { return ::fxd::srgbToLinearImpl(c); }

double linearToSrgb(double c) { return ::fxd::linearToSrgbImpl(c); }

Hsv rgbToHsv(double r, double g, double b)
{
  Hsv out;
  ::fxd::rgbToHsvImpl(r, g, b, out.h, out.s, out.v);
  return out;
}

Color hsvToRgb(double h, double s, double v, uint8_t a) { return ::fxd::hsvToRgbImpl(h, s, v, a); }

OkLab rgbToOkLab(double r, double g, double b)
{
  OkLab out;
  ::fxd::rgbToOkLabImpl(r, g, b, out.L, out.a, out.b);
  return out;
}

Color okLabToRgb(double L, double a, double b, uint8_t alpha) { return ::fxd::okLabToRgbImpl(L, a, b, alpha); }

double luminance(const Color& c)
{
  return (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255.0;
}

double deltaEOkLab(const OkLab& x, const OkLab& y)
{
  const double dl = x.L - y.L, da = x.a - y.a, db = x.b - y.b;
  return std::sqrt(dl * dl + da * da + db * db);
}

Lab rgbToLab(double r, double g, double b)
{
  const double rl = srgbToLinearImpl(clamp01(r));
  const double gl = srgbToLinearImpl(clamp01(g));
  const double bl = srgbToLinearImpl(clamp01(b));
  const double x = 0.4124564 * rl + 0.3575761 * gl + 0.1804375 * bl;
  const double y = 0.2126729 * rl + 0.7151522 * gl + 0.0721750 * bl;
  const double z = 0.0193339 * rl + 0.1191920 * gl + 0.9503041 * bl;
  const double xn = x / 0.95047, yn = y, zn = z / 1.08883;
  const double d = (6.0 / 29.0) * (6.0 / 29.0) * (6.0 / 29.0);
  auto f = [&](double t) {
    return t > d ? std::cbrt(t) : (841.0 / 108.0) * t + 4.0 / 29.0;
  };
  const double fx = f(xn), fy = f(yn), fz = f(zn);
  return Lab{ 116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz) };
}

// CIEDE2000 per Sharma, Wu & Dalal (2005) reference MATLAB code (deltaE2000.m).
// Radians internally; strict `>` / `<` for the 180-degree wrap branches.
double deltaE2000(const Lab& x, const Lab& y)
{
  const double pi = kPi;
  const double Cabstd = std::hypot(x.a, x.b);
  const double Cabsample = std::hypot(y.a, y.b);
  const double Cabmean = (Cabstd + Cabsample) * 0.5;
  const double c7 = Cabmean * Cabmean * Cabmean * Cabmean * Cabmean * Cabmean * Cabmean;
  const double G = 0.5 * (1.0 - std::sqrt(c7 / (c7 + 6103515625.0))); // 25^7
  const double apstd = (1.0 + G) * x.a, apsample = (1.0 + G) * y.a;
  const double Cpstd = std::hypot(apstd, x.b), Cpsample = std::hypot(apsample, y.b);
  const double Cpprod = Cpsample * Cpstd;
  const bool zcidx = (Cpprod == 0.0);

  double hpstd = std::atan2(x.b, apstd);
  if (hpstd < 0.0) hpstd += 2.0 * pi;
  if (std::abs(apstd) + std::abs(x.b) == 0.0) hpstd = 0.0;
  double hpsample = std::atan2(y.b, apsample);
  if (hpsample < 0.0) hpsample += 2.0 * pi;
  if (std::abs(apsample) + std::abs(y.b) == 0.0) hpsample = 0.0;

  const double dL = y.L - x.L;
  const double dC = Cpsample - Cpstd;
  double dhp = hpsample - hpstd;
  if (dhp > pi) dhp -= 2.0 * pi;
  if (dhp < -pi) dhp += 2.0 * pi;
  if (zcidx) dhp = 0.0;

  const double dH = 2.0 * std::sqrt(Cpprod) * std::sin(dhp * 0.5);
  const double Lp = (y.L + x.L) * 0.5;
  const double Cp = (Cpstd + Cpsample) * 0.5;
  double hp = (hpstd + hpsample) * 0.5;
  if (std::abs(hpstd - hpsample) > pi) hp -= pi;
  if (hp < 0.0) hp += 2.0 * pi;
  if (zcidx) hp = hpsample + hpstd;

  const double Lpm502 = (Lp - 50.0) * (Lp - 50.0);
  const double Sl = 1.0 + 0.015 * Lpm502 / std::sqrt(20.0 + Lpm502);
  const double Sc = 1.0 + 0.045 * Cp;
  const double T = 1.0 - 0.17 * std::cos(hp - pi / 6.0) + 0.24 * std::cos(2.0 * hp)
    + 0.32 * std::cos(3.0 * hp + pi / 30.0) - 0.20 * std::cos(4.0 * hp - 63.0 * pi / 180.0);
  const double Sh = 1.0 + 0.015 * Cp * T;
  const double dthetaDeg = (180.0 / pi * hp - 275.0) / 25.0;
  const double delthetarad = (30.0 * pi / 180.0) * std::exp(-(dthetaDeg * dthetaDeg));
  const double cp7 = Cp * Cp * Cp * Cp * Cp * Cp * Cp;
  const double Rc = 2.0 * std::sqrt(cp7 / (cp7 + 6103515625.0));
  const double RT = -std::sin(2.0 * delthetarad) * Rc;

  const double tL = dL / Sl, tC = dC / Sc, tH = dH / Sh;
  return std::sqrt(tL * tL + tC * tC + tH * tH + RT * tC * tH);
}

int nearestColor(const std::vector<Color>& palette, const Color& c,
                 MatchSpace space, int skip)
{
  int best = -1;
  double bd = 1e30;
  const Lab qLab = space == MatchSpace::Ciede2000
    ? rgbToLab(c.r / 255.0, c.g / 255.0, c.b / 255.0) : Lab{0, 0, 0};
  for (int i = 0; i < int(palette.size()); ++i) {
    if (i == skip) continue;
    const Color& pc = palette[size_t(i)];
    double d;
    if (space == MatchSpace::Rgb) {
      const double dr = c.r - pc.r, dg = c.g - pc.g, db = c.b - pc.b;
      d = dr * dr + dg * dg + db * db;
    }
    else if (space == MatchSpace::OkLab) {
      d = deltaEOkLab(rgbToOkLab(c.r / 255.0, c.g / 255.0, c.b / 255.0),
                      rgbToOkLab(pc.r / 255.0, pc.g / 255.0, pc.b / 255.0));
    }
    else if (space == MatchSpace::Ciede2000) {
      d = deltaE2000(qLab, rgbToLab(pc.r / 255.0, pc.g / 255.0, pc.b / 255.0));
    }
    else { // Yiq
      const double r = c.r / 255.0, g = c.g / 255.0, b = c.b / 255.0;
      const double pr = pc.r / 255.0, pg = pc.g / 255.0, pb = pc.b / 255.0;
      const double y = 0.299 * r + 0.587 * g + 0.114 * b, i_ = 0.596 * r - 0.274 * g - 0.322 * b, q = 0.211 * r - 0.523 * g + 0.312 * b;
      const double py = 0.299 * pr + 0.587 * pg + 0.114 * pb, pi = 0.596 * pr - 0.274 * pg - 0.322 * pb, pq = 0.211 * pr - 0.523 * pg + 0.312 * pb;
      const double dy = y - py, di = i_ - pi, dq = q - pq;
      d = dy * dy + di * di + dq * dq;
    }
    // Strict '<' keeps the lowest index on ties.
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

// ---------------------------------------------------------------------------
// game-fx (2027-01-01): palette sort + pixel remap kernels. See fx_op.h.
// ---------------------------------------------------------------------------

std::vector<int> paletteSortPermutation(const std::vector<Color>& palette,
                                        PaletteSortKey key, bool reverse)
{
  const int n = int(palette.size());
  std::vector<int> order(static_cast<size_t>(n));
  for (int i = 0; i < n; ++i) order[size_t(i)] = i;

  auto keyOf = [&](const Color& c) -> double {
    switch (key) {
      case PaletteSortKey::Lightness: {
        const int mx = std::max({ c.r, c.g, c.b }), mn = std::min({ c.r, c.g, c.b });
        return (mx + mn) / 510.0;
      }
      case PaletteSortKey::Saturation: {
        const int mx = std::max({ c.r, c.g, c.b }), mn = std::min({ c.r, c.g, c.b });
        const double light = (mx + mn) / 510.0;
        const double denom = 1.0 - std::abs(2.0 * light - 1.0);
        return (mx == mn || denom <= 0.0) ? 0.0 : (mx - mn) / 255.0 / denom;
      }
      case PaletteSortKey::Hue: {
        const Hsv hsv = rgbToHsv(c.r / 255.0, c.g / 255.0, c.b / 255.0);
        return hsv.h;
      }
      case PaletteSortKey::Luminance:
        return 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
      case PaletteSortKey::Rgb:
      default:
        return c.r * 65536.0 + c.g * 256.0 + c.b;
    }
  };

  std::stable_sort(order.begin(), order.end(), [&](int a, int b) {
    const double ka = keyOf(palette[size_t(a)]), kb = keyOf(palette[size_t(b)]);
    if (ka != kb) return reverse ? (kb < ka) : (ka < kb);
    return a < b; // ties keep the original palette order
  });

  // order[newIndex] = oldIndex is what stable_sort produced; the contract is
  // exactly out[newIndex] = oldIndex, no inversion needed.
  return order;
}

int remapIndexedLUT(uint8_t* pixels, size_t count, const int* lut)
{
  int changed = 0;
  for (size_t i = 0; i < count; ++i) {
    const int nv = lut[pixels[i]];
    if (nv >= 0 && nv != int(pixels[i])) {
      pixels[i] = static_cast<uint8_t>(nv);
      ++changed;
    }
  }
  return changed;
}

int remapColorsExact(uint8_t* rgba, size_t count,
                     const Color* from, const Color* to, size_t n)
{
  int changed = 0;
  for (size_t i = 0; i < count; ++i) {
    uint8_t* p = rgba + i * 4;
    for (size_t m = 0; m < n; ++m) {
      const Color& f = from[m];
      if (p[0] == f.r && p[1] == f.g && p[2] == f.b && p[3] == f.a) {
        const Color& t = to[m];
        if (p[0] != t.r || p[1] != t.g || p[2] != t.b || p[3] != t.a) {
          p[0] = t.r; p[1] = t.g; p[2] = t.b; p[3] = t.a;
          ++changed;
        }
        break; // first matching mapping wins
      }
    }
  }
  return changed;
}

// ---------------------------------------------------------------------------
// game-fx (2027-01-02): mapPaletteRgba, hueShiftRamp, mergePalettes,
// heightToNormalRgba, heightShadowRgba. Pure ASCII comments (codepage 936).
// ---------------------------------------------------------------------------

namespace {

double okLabDistSq(const OkLab& x, const OkLab& y)
{
  const double dl = x.L - y.L, da = x.a - y.a, db = x.b - y.b;
  return dl * dl + da * da + db * db;
}

double colorDistSq(const Color& x, const Color& y, MatchSpace space)
{
  if (space == MatchSpace::Rgb) {
    const double dr = x.r - y.r, dg = x.g - y.g, db = x.b - y.b;
    return dr * dr + dg * dg + db * db;
  }
  return okLabDistSq(rgbToOkLab(x.r / 255.0, x.g / 255.0, x.b / 255.0),
                     rgbToOkLab(y.r / 255.0, y.g / 255.0, y.b / 255.0));
}

// Shortest-arc hue pull: moves h toward target by at most maxPull degrees.
double pullHueDeg(double h, double target, double maxPull)
{
  if (maxPull <= 0.0) return h;
  double diff = std::fmod(target - h, 360.0);
  if (diff > 180.0) diff -= 360.0;
  if (diff < -180.0) diff += 360.0;
  const double step = diff > maxPull ? maxPull : (diff < -maxPull ? -maxPull : diff);
  double out = std::fmod(h + step, 360.0);
  if (out < 0.0) out += 360.0;
  return out;
}

double sampleHeight(const PixelBuf& src, int w, int h, int x, int y, bool wrap)
{
  const int sx = wrap ? wrapInt(x, w) : clampInt(x, 0, w - 1);
  const int sy = wrap ? wrapInt(y, h) : clampInt(y, 0, h - 1);
  return luminance(src[size_t(sy) * size_t(w) + size_t(sx)]);
}

} // namespace

PixelBuf mapPaletteRgba(const PixelBuf& src, int w, int h,
                        const std::vector<Color>& palette,
                        const MapPaletteParams& p)
{
  const size_t n = w > 0 && h > 0
    ? std::min(src.size(), static_cast<size_t>(w) * static_cast<size_t>(h))
    : 0;
  PixelBuf out(src.begin(), src.begin() + n);
  if (palette.empty() || n == 0) return out;

  std::vector<int> active;
  active.reserve(palette.size());
  if (p.skipTransparent) {
    for (size_t i = 0; i < palette.size(); ++i)
      if (palette[i].a > 0) active.push_back(int(i));
  }
  if (active.empty())
    for (size_t i = 0; i < palette.size(); ++i) active.push_back(int(i));

  // Precompute OkLab (and CIELAB for CIEDE2000) coordinates once per call.
  std::vector<OkLab> palLab;
  if (p.space == MatchSpace::OkLab || p.space == MatchSpace::Ciede2000) {
    palLab.reserve(palette.size());
    for (const Color& c : palette)
      palLab.push_back(rgbToOkLab(c.r / 255.0, c.g / 255.0, c.b / 255.0));
  }
  std::vector<Lab> palCieLab;
  if (p.space == MatchSpace::Ciede2000) {
    palCieLab.reserve(palette.size());
    for (const Color& c : palette)
      palCieLab.push_back(rgbToLab(c.r / 255.0, c.g / 255.0, c.b / 255.0));
  }
  std::vector<std::pair<double, int>> candBuf;

  auto nearestToRgb = [&](double r, double g, double b) -> int {
    int best = active[0];
    double bd = 1e30;
    if (p.space == MatchSpace::Rgb) {
      for (int idx : active) {
        const double dr = r - palette[idx].r, dg = g - palette[idx].g, db = b - palette[idx].b;
        const double d = dr * dr + dg * dg + db * db;
        if (d < bd) { bd = d; best = idx; }
      }
    } else if (p.space == MatchSpace::Ciede2000) {
      const double cr = clamp01(r / 255.0), cg = clamp01(g / 255.0), cb = clamp01(b / 255.0);
      const OkLab ql = rgbToOkLab(cr, cg, cb);
      const Lab qLab = rgbToLab(cr, cg, cb);
      int m = p.ciedeShortlist;
      if (m < 1) m = 1;
      if (m > int(active.size())) m = int(active.size());
      candBuf.clear();
      candBuf.reserve(active.size());
      for (int idx : active) {
        const double dl = ql.L - palLab[idx].L;
        const double da = ql.a - palLab[idx].a;
        const double db = ql.b - palLab[idx].b;
        candBuf.emplace_back(dl * dl + da * da + db * db, idx);
      }
      // Shortlist m nearest in squared OkLab; ties broken by palette index so
      // strict '<' on deltaE2000 below keeps the lowest palette index.
      std::partial_sort(candBuf.begin(), candBuf.begin() + m, candBuf.end(),
                        [](const std::pair<double, int>& a, const std::pair<double, int>& b) {
                          return a.first != b.first ? a.first < b.first : a.second < b.second;
                        });
      for (int i = 0; i < m; ++i) {
        const double d = deltaE2000(qLab, palCieLab[size_t(candBuf[size_t(i)].second)]);
        if (d < bd) { bd = d; best = candBuf[size_t(i)].second; }
      }
    } else {
      const OkLab lab = rgbToOkLab(clamp01(r / 255.0), clamp01(g / 255.0), clamp01(b / 255.0));
      const double lw = p.lightnessWeight >= 0.0 ? p.lightnessWeight : 0.0;
      for (int idx : active) {
        const double dl = lab.L - palLab[idx].L;
        const double da = lab.a - palLab[idx].a;
        const double db = lab.b - palLab[idx].b;
        const double d = lw * dl * dl + da * da + db * db;
        if (d < bd) { bd = d; best = idx; }
      }
    }
    return best;
  };

  const size_t stride = static_cast<size_t>(w);
  if (p.dither == MapPaletteDither::Nearest) {
    for (size_t i = 0; i < n; ++i) {
      const Color& c = src[i];
      if (p.skipTransparent && c.a == 0) continue;
      out[i] = palette[size_t(nearestToRgb(c.r, c.g, c.b))];
    }
    return out;
  }

  if (p.dither == MapPaletteDither::Bayer) {
    const int bayer = p.bayerSize == 2 ? 2 : (p.bayerSize == 8 ? 8 : 4);
    const bool customMap = p.ditherMap.valid();
    for (int y = 0; y < h; ++y) {
      for (int x = 0; x < w; ++x) {
        const size_t i = size_t(y) * stride + size_t(x);
        if (i >= n) return out;
        const Color& c = src[i];
        if (p.skipTransparent && c.a == 0) continue;
        const double thr = customMap ? p.ditherMap.sample(x, y) : bayerThreshold(bayer, x, y, false);
        const double off = (thr - 0.5) * p.amount;
        const int pr = clampInt(int(std::lround(c.r + off)), 0, 255);
        const int pg = clampInt(int(std::lround(c.g + off)), 0, 255);
        const int pb = clampInt(int(std::lround(c.b + off)), 0, 255);
        out[i] = palette[size_t(nearestToRgb(pr, pg, pb))];
      }
    }
    return out;
  }

  if (p.dither == MapPaletteDither::Riemersma) {
    // Riemersma balanced dithering: traverse Hilbert curve of the smallest
    // power-of-two square covering w x h; skip points outside the image so
    // padded cells never feed the error queue. Ring weights are normalized.
    int side = 1;
    while ((side < w || side < h) && side < 32768) side <<= 1;
    if (side > 32768) side = 32768;
    int q = p.riemersmaQueue;
    if (q < 1) q = 1;
    if (q > 64) q = 64;
    const double decay = p.riemersmaDecay < 0.0 ? 0.0 : (p.riemersmaDecay > 1.0 ? 1.0 : p.riemersmaDecay);
    std::vector<double> weights(size_t(q), 1.0);
    double wSum = 0.0;
    for (int k = 0; k < q; ++k) {
      weights[size_t(k)] = std::pow(decay, k);
      wSum += weights[size_t(k)];
    }
    if (wSum <= 0.0) wSum = 1.0;
    std::vector<double> er(size_t(q), 0.0), eg(size_t(q), 0.0), eb(size_t(q), 0.0);
    int head = 0; // write cursor; newest entry lives at (head - 1 + q) % q
    const uint64_t total = uint64_t(side) * uint64_t(side);
    for (uint64_t d = 0; d < total; ++d) {
      int x = 0, y = 0;
      uint64_t t = d;
      for (int s = 1; s < side; s <<= 1) {
        const int rx = int((t >> 1) & 1ULL);
        const int ry = int((t ^ uint64_t(rx)) & 1ULL);
        if (ry == 0) {
          if (rx == 1) { x = s - 1 - x; y = s - 1 - y; }
          std::swap(x, y);
        }
        x += s * rx;
        y += s * ry;
        t >>= 2;
      }
      if (x >= w || y >= h) continue;
      const size_t i = size_t(y) * stride + size_t(x);
      if (i >= n) continue;
      const Color& c = src[i];
      if (p.skipTransparent && c.a == 0) continue;
      double ar = 0.0, ag = 0.0, ab = 0.0;
      for (int k = 0; k < q; ++k) {
        const int slot = (head - 1 - k + 2 * q) % q;
        const double wk = weights[size_t(k)];
        ar += er[size_t(slot)] * wk;
        ag += eg[size_t(slot)] * wk;
        ab += eb[size_t(slot)] * wk;
      }
      const double pr = std::min(255.0, std::max(0.0, double(c.r) + ar / wSum));
      const double pg = std::min(255.0, std::max(0.0, double(c.g) + ag / wSum));
      const double pb = std::min(255.0, std::max(0.0, double(c.b) + ab / wSum));
      const int idx = nearestToRgb(pr, pg, pb);
      const Color& chosen = palette[size_t(idx)];
      er[size_t(head)] = pr - chosen.r;
      eg[size_t(head)] = pg - chosen.g;
      eb[size_t(head)] = pb - chosen.b;
      head = (head + 1) % q;
      out[i] = chosen;
      out[i].a = src[i].a;
    }
    return out;
  }

  // Diffuse mode: error accumulators in 0..255 RGBA, palette matched by `space`.
  std::vector<double> acc(n * 4, 0.0);
  for (size_t i = 0; i < n; ++i) {
    acc[i * 4 + 0] = src[i].r;
    acc[i * 4 + 1] = src[i].g;
    acc[i * 4 + 2] = src[i].b;
    acc[i * 4 + 3] = src[i].a;
  }
  struct Tap { int dx, dy; double w; };
  std::vector<Tap> taps;
  switch (p.kernel) {
    case DiffusionKernel::FloydSteinberg:
      taps = { { 1, 0, 7.0 / 16 }, { -1, 1, 3.0 / 16 }, { 0, 1, 5.0 / 16 }, { 1, 1, 1.0 / 16 } };
      break;
    case DiffusionKernel::JarvisJudiceNinke:
      taps = { { 1, 0, 7.0 / 48 }, { 2, 0, 5.0 / 48 }, { -2, 1, 3.0 / 48 },
               { -1, 1, 5.0 / 48 }, { 0, 1, 6.0 / 48 }, { 1, 1, 7.0 / 48 },
               { 2, 1, 5.0 / 48 }, { -2, 2, 1.0 / 48 }, { -1, 2, 3.0 / 48 },
               { 0, 2, 5.0 / 48 }, { 1, 2, 3.0 / 48 }, { 2, 2, 1.0 / 48 } };
      break;
    case DiffusionKernel::Atkinson:
      taps = { { 1, 0, 1.0 / 8 }, { 2, 0, 1.0 / 8 }, { -1, 1, 1.0 / 8 },
               { 0, 1, 1.0 / 8 }, { 1, 1, 1.0 / 8 }, { 0, 2, 1.0 / 8 } };
      break;
    case DiffusionKernel::Stucki:
      taps = { { 1, 0, 8.0 / 42 }, { 2, 0, 4.0 / 42 },
               { -2, 1, 2.0 / 42 }, { -1, 1, 4.0 / 42 }, { 0, 1, 8.0 / 42 },
               { 1, 1, 4.0 / 42 }, { 2, 1, 2.0 / 42 },
               { -2, 2, 1.0 / 42 }, { -1, 2, 2.0 / 42 }, { 0, 2, 4.0 / 42 },
               { 1, 2, 2.0 / 42 }, { 2, 2, 1.0 / 42 } };
      break;
    case DiffusionKernel::Burkes:
      taps = { { 1, 0, 8.0 / 32 }, { 2, 0, 4.0 / 32 },
               { -2, 1, 2.0 / 32 }, { -1, 1, 4.0 / 32 }, { 0, 1, 8.0 / 32 },
               { 1, 1, 4.0 / 32 }, { 2, 1, 2.0 / 32 } };
      break;
    case DiffusionKernel::Sierra:
      taps = { { 1, 0, 5.0 / 32 }, { 2, 0, 3.0 / 32 },
               { -2, 1, 2.0 / 32 }, { -1, 1, 4.0 / 32 }, { 0, 1, 5.0 / 32 },
               { 1, 1, 4.0 / 32 }, { 2, 1, 2.0 / 32 },
               { -1, 2, 2.0 / 32 }, { 0, 2, 3.0 / 32 }, { 1, 2, 2.0 / 32 } };
      break;
  }

  for (int y = 0; y < h; ++y) {
    const bool ltr = (y % 2 == 0) || !p.serpentine;
    for (int xi = 0; xi < w; ++xi) {
      const int x = ltr ? xi : (w - 1 - xi);
      const size_t i = size_t(y) * stride + size_t(x);
      if (i >= n) return out;
      double* px = &acc[i * 4];
      if (p.skipTransparent && (px[3] <= 0.0 || src[i].a == 0)) {
        out[i] = src[i];
        continue;
      }
      const int ar = clampInt(int(std::lround(px[0])), 0, 255);
      const int ag = clampInt(int(std::lround(px[1])), 0, 255);
      const int ab = clampInt(int(std::lround(px[2])), 0, 255);
      const Color chosen = palette[size_t(nearestToRgb(ar, ag, ab))];
      out[i] = chosen;
      px[0] = px[0] - chosen.r;
      px[1] = px[1] - chosen.g;
      px[2] = px[2] - chosen.b;
      px[3] = 0.0; // alpha not diffused in perceptual mode (source alpha kept below)
      out[i].a = src[i].a;
      const double sign = ltr ? 1.0 : -1.0;
      double dr = px[0], dg = px[1], db = px[2];
      if (p.clampError > 0.0) {
        const double ce = p.clampError;
        dr = std::min(ce, std::max(-ce, dr));
        dg = std::min(ce, std::max(-ce, dg));
        db = std::min(ce, std::max(-ce, db));
      }
      for (const Tap& tap : taps) {
        const int nx = x + int(tap.dx * sign), ny = y + tap.dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        double* np = &acc[(size_t(ny) * stride + size_t(nx)) * 4];
        np[0] += dr * tap.w;
        np[1] += dg * tap.w;
        np[2] += db * tap.w;
      }
    }
  }
  return out;
}

std::vector<int> blueNoiseRanks(int w, int h, uint32_t seed)
{
  if (w < 1 || h < 1 || w > 1024 || h > 1024) return {};
  const size_t N = size_t(w) * size_t(h);
  const int maxR = 6; // Gaussian sigma = 1.5 truncated at +/-4 sigma

  // Build deduplicated toroidal kernel offsets: on small maps multiple raw
  // (dx,dy) pairs wrap to the same target and their weights are summed.
  struct KOff { int ox, oy; double g; };
  std::vector<KOff> offs;
  std::vector<int> slotOf(N, -1);
  for (int dy = -maxR; dy <= maxR; ++dy) {
    for (int dx = -maxR; dx <= maxR; ++dx) {
      if (dx * dx + dy * dy > maxR * maxR) continue;
      const int wx = wrapInt(dx, w), wy = wrapInt(dy, h);
      const size_t slot = size_t(wy) * size_t(w) + size_t(wx);
      const double g = std::exp(-double(dx * dx + dy * dy) / (2.0 * 1.5 * 1.5));
      if (slotOf[slot] >= 0) {
        offs[size_t(slotOf[slot])].g += g;
      } else {
        slotOf[slot] = int(offs.size());
        offs.push_back({ dx, dy, g });
      }
    }
  }

  uint32_t st = seed ? seed : 0x9E3779B9u;
  auto nextU32 = [&]() -> uint32_t {
    st ^= st << 13; st ^= st >> 17; st ^= st << 5; return st;
  };

  std::vector<uint8_t> B(N, 0);
  std::vector<double> E(N, 0.0);
  auto addEnergy = [&](size_t idx, double sign) {
    const int x = int(idx % size_t(w)), y = int(idx / size_t(w));
    for (const KOff& o : offs) {
      const int nx = wrapInt(x + o.ox, w), ny = wrapInt(y + o.oy, h);
      E[size_t(ny) * size_t(w) + size_t(nx)] += sign * o.g;
    }
  };
  auto fillEnergy = [&]() {
    std::fill(E.begin(), E.end(), 0.0);
    for (size_t i = 0; i < N; ++i)
      if (B[i]) addEnergy(i, 1.0);
  };
  auto tightestCluster = [&]() -> size_t {
    size_t best = N;
    double bestE = -1.0;
    for (size_t i = 0; i < N; ++i) {
      if (!B[i]) continue;
      if (best == N || E[i] > bestE) { best = i; bestE = E[i]; }
    }
    return best;
  };
  auto largestVoid = [&]() -> size_t {
    size_t best = N;
    double bestE = 0.0;
    for (size_t i = 0; i < N; ++i) {
      if (B[i]) continue;
      if (best == N || E[i] < bestE) { best = i; bestE = E[i]; }
    }
    return best;
  };

  int ones = 0;
  for (size_t i = 0; i < N; ++i) {
    if (double(nextU32() & 0xFFFFFFu) / 16777216.0 < 0.1) {
      B[i] = 1; addEnergy(i, 1.0); ++ones;
    }
  }
  if (ones == 0) { size_t p = nextU32() % N; B[p] = 1; addEnergy(p, 1.0); ones = 1; }
  if (ones == int(N) && N > 1) { B[0] = 0; addEnergy(0, -1.0); ones = 0; }

  // Phase 0: relax initial random pattern to a well-distributed prototype.
  for (size_t iter = 0; iter < N * 8 + 64; ++iter) {
    const size_t c = tightestCluster();
    B[c] = 0; addEnergy(c, -1.0);
    const size_t v = largestVoid();
    if (v == c || v == N) {
      B[c] = 1; addEnergy(c, 1.0);
      break;
    }
    B[v] = 1; addEnergy(v, 1.0);
  }

  const std::vector<uint8_t> proto = B;
  ones = 0;
  for (size_t i = 0; i < N; ++i) if (B[i]) ++ones;

  std::vector<int> rank(N, -1);
  // Phase 1: remove tightest clusters of prototype 1s, ranks ones-1 down to 0.
  fillEnergy();
  for (int r = ones - 1; r >= 0; --r) {
    const size_t c = tightestCluster();
    if (c >= N) break;
    B[c] = 0; addEnergy(c, -1.0);
    rank[c] = r;
  }

  // Phase 2: refill largest voids from prototype up to half of all pixels.
  B = proto;
  fillEnergy();
  for (int r = ones; r < int(N / 2); ++r) {
    const size_t v = largestVoid();
    if (v >= N) break;
    B[v] = 1; addEnergy(v, 1.0);
    rank[v] = r;
  }

  // Phase 3: past half-full, complement roles: tightest cluster of 0s is the
  // maximum of E0 = const - E1, i.e. minimum E1 among current 0-pixels.
  for (int r = int(N / 2); r < int(N); ++r) {
    size_t best = N;
    double bestE = 0.0;
    for (size_t i = 0; i < N; ++i) {
      if (B[i]) continue;
      if (best == N || E[i] < bestE) { best = i; bestE = E[i]; }
    }
    if (best >= N) break;
    B[best] = 1; addEnergy(best, 1.0);
    rank[best] = r;
  }
  return rank;
}

ThresholdMap blueNoiseThresholdMap(int w, int h, uint32_t seed)
{
  ThresholdMap tm;
  const std::vector<int> r = blueNoiseRanks(w, h, seed);
  if (r.empty()) return tm;
  tm.w = w; tm.h = h;
  const double inv = 1.0 / double(w * h);
  tm.values.resize(r.size());
  for (size_t i = 0; i < r.size(); ++i)
    tm.values[i] = (double(r[i]) + 0.5) * inv;
  return tm;
}

std::vector<Color> hueShiftRamp(const Color& base, int steps, const RampParams& p)
{
  std::vector<Color> out;
  if (steps < 2 || steps > 4096) return out;

  double minL = clamp01(p.minL), maxL = clamp01(p.maxL);
  if (maxL - minL < 0.02) maxL = minL + 0.02 < 1.0 ? minL + 0.02 : 1.0;
  if (maxL <= minL) { minL = 0.1; maxL = 0.9; }
  const double gamma = p.gamma >= 0.05 ? p.gamma : 0.05;
  const double shadowLoss = clamp01(p.shadowChromaLoss);
  const double shadowHue = std::fmod(p.shadowHueDeg, 360.0);
  const double highlightHue = std::fmod(p.highlightHueDeg, 360.0);
  const double shadowShift = std::max(0.0, p.shadowShiftDeg);
  const double highlightShift = std::max(0.0, p.highlightShiftDeg);

  const OkLab lab = rgbToOkLab(base.r / 255.0, base.g / 255.0, base.b / 255.0);
  double baseC = std::hypot(lab.a, lab.b);
  double baseHue = 230.0;
  if (baseC >= 0.005) {
    baseHue = std::atan2(lab.b, lab.a) / kDegToRad;
    if (baseHue < 0.0) baseHue += 360.0;
  } else {
    baseC = 0.04; // achromatic base gets a gentle cool tint so hue shifting is visible
  }

  out.reserve(size_t(steps));
  for (int i = 0; i < steps; ++i) {
    const double t = static_cast<double>(i) / static_cast<double>(steps - 1);
    const double L = minL + (maxL - minL) * std::pow(t, gamma);
    double hue = pullHueDeg(baseHue, shadowHue, shadowShift * (1.0 - t) * (1.0 - t));
    hue = pullHueDeg(hue, highlightHue, highlightShift * t * t);
    const double chromaScale = (1.0 - shadowLoss * (1.0 - t) * (1.0 - t)) * (1.0 - 0.15 * t * t);
    const double C = baseC * chromaScale;
    const double hr = hue * kDegToRad;
    if (p.gamutMap) out.push_back(gamutMapOklch(L, C, hue, base.a));
    else out.push_back(okLabToRgb(L, C * std::cos(hr), C * std::sin(hr), base.a));
  }
  return out;
}

Color gamutMapOklch(double L, double C, double hDeg, uint8_t alpha)
{
  L = clamp01(L);
  if (!(C > 0.0)) C = 0.0;
  double h = std::fmod(hDeg, 360.0);
  if (h < 0.0) h += 360.0;
  const double hr = h * kDegToRad;
  const double cosH = std::cos(hr), sinH = std::sin(hr);
  auto fits = [&](double c) {
    double r, g, b;
    okLabToLinearRgbImpl(L, c * cosH, c * sinH, r, g, b);
    const double eps = 1e-7;
    return r >= -eps && r <= 1.0 + eps && g >= -eps && g <= 1.0 + eps && b >= -eps && b <= 1.0 + eps;
  };
  if (fits(C)) return okLabToRgbImpl(L, C * cosH, C * sinH, alpha);
  double lo = 0.0, hi = C;
  for (int i = 0; i < 24; ++i) {
    const double mid = 0.5 * (lo + hi);
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return okLabToRgbImpl(L, lo * cosH, lo * sinH, alpha);
}

PaletteMergeResult mergePalettes(const std::vector<std::vector<Color>>& palettes,
                                 const PaletteMergeParams& p)
{
  PaletteMergeResult res;
  res.remaps.resize(palettes.size());

  struct Entry { Color c; double weight; int firstOrder; };
  std::vector<Entry> entries;
  std::vector<std::vector<int>> localIdx(palettes.size());
  for (size_t pi = 0; pi < palettes.size(); ++pi) {
    localIdx[pi].resize(palettes[pi].size());
    for (size_t ci = 0; ci < palettes[pi].size(); ++ci) {
      const Color& c = palettes[pi][ci];
      int found = -1;
      for (size_t e = 0; e < entries.size(); ++e) {
        if (entries[e].c == c) { found = int(e); break; }
      }
      if (found < 0) {
        found = int(entries.size());
        entries.push_back(Entry{ c, 0.0, int(entries.size()) });
      }
      entries[size_t(found)].weight += 1.0;
      localIdx[pi][ci] = found;
    }
  }

  const int cap = std::max(1, std::min(256, p.maxColors));
  if (entries.empty()) {
    for (size_t pi = 0; pi < palettes.size(); ++pi)
      res.remaps[pi].assign(palettes[pi].size(), 0);
    return res;
  }

  if (int(entries.size()) <= cap) {
    for (const Entry& e : entries) res.merged.push_back(e.c);
  } else {
    // 3D coordinates per entry (OkLab L,a,b or RGB r,g,b).
    std::vector<std::vector<double>> coords(entries.size(), std::vector<double>(3, 0.0));
    for (size_t e = 0; e < entries.size(); ++e) {
      const Color& c = entries[e].c;
      if (p.space == MatchSpace::Rgb) {
        coords[e][0] = c.r; coords[e][1] = c.g; coords[e][2] = c.b;
      } else {
        const OkLab l = rgbToOkLab(c.r / 255.0, c.g / 255.0, c.b / 255.0);
        coords[e][0] = l.L; coords[e][1] = l.a; coords[e][2] = l.b;
      }
    }

    struct Box { std::vector<int> idx; double score = 0.0; int order = 0; };
    std::vector<Box> boxes(1);
    for (size_t e = 0; e < entries.size(); ++e) boxes[0].idx.push_back(int(e));
    int nextOrder = 1;

    auto computeScore = [&](Box& b) {
      double mn[3] = { 1e30, 1e30, 1e30 }, mx[3] = { -1e30, -1e30, -1e30 };
      for (int ei : b.idx) {
        for (int k = 0; k < 3; ++k) {
          const double v = coords[size_t(ei)][k];
          if (v < mn[k]) mn[k] = v;
          if (v > mx[k]) mx[k] = v;
        }
      }
      double s = 0.0;
      for (int k = 0; k < 3; ++k) {
        const double r = mx[k] - mn[k];
        s += r * r;
      }
      b.score = s;
    };
    computeScore(boxes[0]);

    while (int(boxes.size()) < cap) {
      // Pick the splittable box with the largest geometric spread (ties: more
      // entries, then earliest box in the array -> fully deterministic).
      int pick = -1;
      for (size_t bi = 0; bi < boxes.size(); ++bi) {
        if (boxes[bi].idx.size() < 2) continue;
        if (pick < 0 || boxes[bi].score > boxes[size_t(pick)].score * (1.0 + 1e-12) ||
            (std::abs(boxes[bi].score - boxes[size_t(pick)].score) <= boxes[size_t(pick)].score * 1e-12 &&
             (boxes[bi].idx.size() > boxes[size_t(pick)].idx.size()))) {
          pick = int(bi);
        }
      }
      if (pick < 0) break; // all remaining boxes are single unique colors

      Box& b = boxes[size_t(pick)];
      double mn[3] = { 1e30, 1e30, 1e30 }, mx[3] = { -1e30, -1e30, -1e30 };
      for (int ei : b.idx) {
        for (int k = 0; k < 3; ++k) {
          const double v = coords[size_t(ei)][k];
          if (v < mn[k]) mn[k] = v;
          if (v > mx[k]) mx[k] = v;
        }
      }
      int axis = 0;
      double bestRange = mx[0] - mn[0];
      for (int k = 1; k < 3; ++k) {
        if (mx[k] - mn[k] > bestRange * (1.0 + 1e-12)) {
          bestRange = mx[k] - mn[k];
          axis = k;
        }
      }

      std::vector<int> sorted = b.idx;
      std::stable_sort(sorted.begin(), sorted.end(), [&](int a, int bb) {
        if (coords[size_t(a)][axis] != coords[size_t(bb)][axis])
          return coords[size_t(a)][axis] < coords[size_t(bb)][axis];
        return entries[size_t(a)].firstOrder < entries[size_t(bb)].firstOrder;
      });
      double totalW = 0.0;
      for (int ei : sorted) totalW += entries[size_t(ei)].weight;
      double accW = 0.0;
      size_t cut = 0;
      for (size_t si = 0; si < sorted.size(); ++si) {
        accW += entries[size_t(sorted[si])].weight;
        cut = si + 1;
        if (accW >= totalW * 0.5) break;
      }
      cut = std::max<size_t>(1, std::min<size_t>(sorted.size() - 1, cut));

      Box right;
      right.order = nextOrder++;
      right.idx.assign(sorted.begin() + cut, sorted.end());
      b.idx.assign(sorted.begin(), sorted.begin() + cut);
      computeScore(b);
      computeScore(right);
      boxes.push_back(std::move(right));
    }

    // Stable palette order: boxes ordered by earliest original entry inside them.
    std::vector<int> boxFirst(boxes.size(), 0);
    for (size_t bi = 0; bi < boxes.size(); ++bi) {
      int f = entries.size();
      for (int ei : boxes[bi].idx) f = std::min(f, entries[size_t(ei)].firstOrder);
      boxFirst[bi] = f;
    }
    std::vector<size_t> boxOrder(boxes.size());
    for (size_t i = 0; i < boxes.size(); ++i) boxOrder[i] = i;
    std::stable_sort(boxOrder.begin(), boxOrder.end(),
                     [&](size_t a, size_t b) { return boxFirst[a] < boxFirst[b]; });

    for (size_t bi : boxOrder) {
      const std::vector<int>& idx = boxes[bi].idx;
      int bestMedoid = idx[0];
      double bestCost = 1e30;
      for (int m : idx) {
        double cost = 0.0;
        for (int e : idx) {
          const double d0 = coords[size_t(m)][0] - coords[size_t(e)][0];
          const double d1 = coords[size_t(m)][1] - coords[size_t(e)][1];
          const double d2 = coords[size_t(m)][2] - coords[size_t(e)][2];
          cost += entries[size_t(e)].weight * (d0 * d0 + d1 * d1 + d2 * d2);
        }
        if (cost < bestCost - 1e-9 ||
            (std::abs(cost - bestCost) <= 1e-9 &&
             entries[size_t(m)].firstOrder < entries[size_t(bestMedoid)].firstOrder)) {
          bestCost = cost;
          bestMedoid = m;
        }
      }
      res.merged.push_back(entries[size_t(bestMedoid)].c);
    }
  }

  for (size_t pi = 0; pi < palettes.size(); ++pi) {
    res.remaps[pi].resize(palettes[pi].size(), 0);
    for (size_t ci = 0; ci < palettes[pi].size(); ++ci) {
      const int idx = nearestColor(res.merged, palettes[pi][ci], p.space, -1);
      res.remaps[pi][ci] = idx < 0 ? 0 : idx;
    }
  }
  return res;
}

PixelBuf heightToNormalRgba(const PixelBuf& src, int w, int h,
                            const HeightNormalParams& p)
{
  const size_t n = w > 0 && h > 0
    ? std::min(src.size(), static_cast<size_t>(w) * static_cast<size_t>(h))
    : 0;
  PixelBuf out(size_t(w) * size_t(h), Color{ 128, 128, 255, 255 });
  if (n == 0) return out;

  for (int y = 0; y < h; ++y) {
    for (int x = 0; x < w; ++x) {
      const double dx = (sampleHeight(src, w, h, x + 1, y, p.wrap) -
                         sampleHeight(src, w, h, x - 1, y, p.wrap)) * p.strength;
      const double dy = (sampleHeight(src, w, h, x, y + 1, p.wrap) -
                         sampleHeight(src, w, h, x, y - 1, p.wrap)) * p.strength;
      double nx = -dx;
      double ny = p.flipY ? dy : -dy;
      const double nz = 1.0;
      const double len = std::sqrt(nx * nx + ny * ny + nz * nz);
      nx /= len; ny /= len;
      out[size_t(y) * size_t(w) + size_t(x)] = Color{
        toByte(nx * 0.5 + 0.5), toByte(ny * 0.5 + 0.5), toByte(nz / len * 0.5 + 0.5), 255
      };
    }
  }
  return out;
}

PixelBuf heightShadowRgba(const PixelBuf& src, int w, int h,
                          const HeightShadowParams& p)
{
  const size_t n = w > 0 && h > 0
    ? std::min(src.size(), static_cast<size_t>(w) * static_cast<size_t>(h))
    : 0;
  PixelBuf out(size_t(w) * size_t(h), Color{ 255, 255, 255, 255 });
  if (n == 0 || p.elevationDeg >= 89.9 || p.elevationDeg <= 0.0) return out;

  const double ar = p.angleDeg * kDegToRad;
  const double lx = std::cos(ar), ly = std::sin(ar);
  const double tanEl = std::tan(p.elevationDeg * kDegToRad);
  if (tanEl <= 1e-6) return out;

  // Heights from sampleHeight are in 0..1 (luminance). Convert to pixel units
  // via heightScale so ray slope (tan(elevation) pixels per pixel) matches.
  const double scale = p.heightScale > 0.0 ? p.heightScale : 16.0;
  const double softPx = p.softness * scale;
  const double maxT = std::min<double>(std::max(w, h), 256.0);
  const int steps = std::max(1, int(std::ceil(maxT)));

  for (int y = 0; y < h; ++y) {
    for (int x = 0; x < w; ++x) {
      const double h0 = sampleHeight(src, w, h, x, y, p.wrap) * scale;
      double maxExcess = 0.0;
      for (int s = 1; s <= steps; ++s) {
        const double t = double(s);
        const int sx = int(std::floor(x + lx * t));
        const int sy = int(std::floor(y + ly * t));
        if (!p.wrap && (sx < 0 || sy < 0 || sx >= w || sy >= h)) break;
        const double hs = sampleHeight(src, w, h, sx, sy, p.wrap) * scale;
        const double excess = hs - (h0 + t * tanEl);
        if (excess > maxExcess) maxExcess = excess;
        if (p.softness <= 0.0 && maxExcess > 1e-6) break;
      }
      double vis = 1.0;
      if (maxExcess > 1e-6) {
        vis = softPx > 0.0 ? clamp01(1.0 - maxExcess / softPx) : 0.0;
      }
      const uint8_t b = toByte(vis);
      out[size_t(y) * size_t(w) + size_t(x)] = Color{ b, b, b, 255 };
    }
  }
  return out;
}

namespace {

const Color kRotTransparent{0, 0, 0, 0};

void rotOutputGeometry(int w, int h, double angleDeg, bool expand,
                       int& outW, int& outH, double& normDeg, int& quarter)
{
  double a = std::fmod(angleDeg, 360.0);
  if (a < 0.0) a += 360.0;
  const double q = std::floor(a / 90.0 + 0.5);
  quarter = -1;
  if (std::fabs(a - q * 90.0) < 1e-7) {
    int qi = int(q) % 4;
    if (qi < 0) qi += 4;
    quarter = qi;
    a = qi * 90.0;
  }
  normDeg = a;
  if (!expand) { outW = w; outH = h; return; }
  if (quarter == 0 || quarter == 2) { outW = w; outH = h; }
  else if (quarter == 1 || quarter == 3) { outW = h; outH = w; }
  else {
    const double rad = a * kPi / 180.0;
    const double c = std::fabs(std::cos(rad)), s = std::fabs(std::sin(rad));
    outW = std::max(1, int(std::ceil(w * c + h * s - 1e-7)));
    outH = std::max(1, int(std::ceil(w * s + h * c - 1e-7)));
  }
}

// Exact integer quarter turns matching rotate_layer clockwise convention.
// Returns true when handled without supersampling.
bool exactQuarterTurn(const PixelBuf& src, int w, int h, int quarter,
                      int outW, int outH, PixelBuf& out)
{
  if (w <= 0 || h <= 0 || src.size() < size_t(w) * size_t(h)) return false;
  if (quarter == 0) {
    if (outW == w && outH == h) { out = src; return true; }
    out.assign(size_t(outW) * size_t(outH), kRotTransparent);
    for (int y = 0; y < std::min(h, outH); ++y)
      for (int x = 0; x < std::min(w, outW); ++x)
        out[size_t(y) * size_t(outW) + size_t(x)] = src[size_t(y) * size_t(w) + size_t(x)];
    return true;
  }
  if (quarter == 1 && outW == h && outH == w) {
    out.assign(size_t(outW) * size_t(outH), kRotTransparent);
    for (int dy = 0; dy < outH; ++dy)
      for (int dx = 0; dx < outW; ++dx)
        out[size_t(dy) * size_t(outW) + size_t(dx)] = src[size_t(h - 1 - dx) * size_t(w) + size_t(dy)];
    return true;
  }
  if (quarter == 2 && outW == w && outH == h) {
    out.assign(size_t(outW) * size_t(outH), kRotTransparent);
    for (int dy = 0; dy < outH; ++dy)
      for (int dx = 0; dx < outW; ++dx)
        out[size_t(dy) * size_t(outW) + size_t(dx)] = src[size_t(h - 1 - dy) * size_t(w) + size_t(w - 1 - dx)];
    return true;
  }
  if (quarter == 3 && outW == h && outH == w) {
    out.assign(size_t(outW) * size_t(outH), kRotTransparent);
    for (int dy = 0; dy < outH; ++dy)
      for (int dx = 0; dx < outW; ++dx)
        out[size_t(dy) * size_t(outW) + size_t(dx)] = src[size_t(w - 1 - dy) * size_t(w) + size_t(dx)];
    return true;
  }
  return false;
}

void inverseRotPoint(int dx, int dy, int outW, int outH, int w, int h,
                     double c, double s, double& sx, double& sy)
{
  const double rx = (double(dx) + 0.5) - double(outW) * 0.5;
  const double ry = (double(dy) + 0.5) - double(outH) * 0.5;
  // Forward screen-clockwise map is xd = c*xs - s*ys, yd = s*xs + c*ys.
  sx = c * rx + s * ry + double(w) * 0.5;
  sy = -s * rx + c * ry + double(h) * 0.5;
}

} // namespace

void rotOutputSize(int w, int h, double angleDeg, bool expand, int& outW, int& outH)
{
  int quarter;
  double normDeg;
  rotOutputGeometry(w, h, angleDeg, expand, outW, outH, normDeg, quarter);
}

PixelBuf rotateNearestRgba(const PixelBuf& src, int w, int h,
                           double angleDeg, bool expand)
{
  int outW, outH, quarter;
  double normDeg;
  rotOutputGeometry(w, h, angleDeg, expand, outW, outH, normDeg, quarter);
  PixelBuf out;
  if (exactQuarterTurn(src, w, h, quarter, outW, outH, out)) return out;
  out.assign(size_t(outW) * size_t(outH), kRotTransparent);
  if (w <= 0 || h <= 0 || src.empty()) return out;
  const double rad = normDeg * kPi / 180.0;
  const double c = std::cos(rad), s = std::sin(rad);
  for (int dy = 0; dy < outH; ++dy) {
    for (int dx = 0; dx < outW; ++dx) {
      double sx, sy;
      inverseRotPoint(dx, dy, outW, outH, w, h, c, s, sx, sy);
      const int ix = int(std::floor(sx)), iy = int(std::floor(sy));
      if (ix >= 0 && ix < w && iy >= 0 && iy < h)
        out[size_t(dy) * size_t(outW) + size_t(dx)] = src[size_t(iy) * size_t(w) + size_t(ix)];
    }
  }
  return out;
}

PixelBuf rotateRotspriteRgba(const PixelBuf& src, int w, int h,
                             double angleDeg, bool expand)
{
  int outW, outH, quarter;
  double normDeg;
  rotOutputGeometry(w, h, angleDeg, expand, outW, outH, normDeg, quarter);
  PixelBuf out;
  if (exactQuarterTurn(src, w, h, quarter, outW, outH, out)) return out;
  out.assign(size_t(outW) * size_t(outH), kRotTransparent);
  if (w <= 0 || h <= 0 || src.size() < size_t(w) * size_t(h)) return out;

  // 3 passes of Scale2x (2x three times = 8x pixel-art supersampling).
  // Only ever copies existing source colors; alpha=0 normalized to (0,0,0,0).
  int cw = w, ch = h;
  PixelBuf cur(size_t(w) * size_t(h));
  for (size_t i = 0; i < cur.size(); ++i)
    cur[i] = src[i].a == 0 ? kRotTransparent : src[i];
  for (int pass = 0; pass < 3; ++pass) {
    const int nw = cw * 2, nh = ch * 2;
    PixelBuf next(size_t(nw) * size_t(nh), kRotTransparent);
    for (int y = 0; y < ch; ++y) {
      for (int x = 0; x < cw; ++x) {
        const Color P = cur[size_t(y) * size_t(cw) + size_t(x)];
        const Color A = y > 0 ? cur[size_t(y - 1) * size_t(cw) + size_t(x)] : P;
        const Color B = x < cw - 1 ? cur[size_t(y) * size_t(cw) + size_t(x + 1)] : P;
        const Color C = x > 0 ? cur[size_t(y) * size_t(cw) + size_t(x - 1)] : P;
        const Color D = y < ch - 1 ? cur[size_t(y + 1) * size_t(cw) + size_t(x)] : P;
        next[size_t(2 * y) * size_t(nw) + size_t(2 * x)] = (C == A && C != D && A != B) ? A : P;
        next[size_t(2 * y) * size_t(nw) + size_t(2 * x + 1)] = (A == B && A != C && B != D) ? B : P;
        next[size_t(2 * y + 1) * size_t(nw) + size_t(2 * x)] = (D == C && D != B && C != A) ? C : P;
        next[size_t(2 * y + 1) * size_t(nw) + size_t(2 * x + 1)] = (B == D && B != A && D != C) ? D : P;
      }
    }
    cur.swap(next);
    cw = nw; ch = nh;
  }

  const double rad = normDeg * kPi / 180.0;
  const double c = std::cos(rad), s = std::sin(rad);
  for (int dy = 0; dy < outH; ++dy) {
    for (int dx = 0; dx < outW; ++dx) {
      double sx, sy;
      inverseRotPoint(dx, dy, outW, outH, w, h, c, s, sx, sy);
      const int u8 = int(std::floor(sx * 8.0));
      const int v8 = int(std::floor(sy * 8.0));
      if (u8 >= 0 && u8 < cw && v8 >= 0 && v8 < ch)
        out[size_t(dy) * size_t(outW) + size_t(dx)] = cur[size_t(v8) * size_t(cw) + size_t(u8)];
    }
  }
  return out;
}

PixelBuf rotateShearRgba(const PixelBuf& src, int w, int h,
                         double angleDeg, bool expand)
{
  int outW, outH, quarter;
  double normDeg;
  rotOutputGeometry(w, h, angleDeg, expand, outW, outH, normDeg, quarter);
  // Quarter turns via exact integer permutation/nearest path (tan would diverge).
  if (quarter >= 0) return rotateNearestRgba(src, w, h, angleDeg, expand);

  PixelBuf cur(size_t(outW) * size_t(outH), kRotTransparent);
  if (w <= 0 || h <= 0 || src.size() < size_t(w) * size_t(h)) return cur;
  const int offX = (outW - w) / 2, offY = (outH - h) / 2;
  for (int y = 0; y < h; ++y) {
    for (int x = 0; x < w; ++x) {
      const int dx = x + offX, dy = y + offY;
      if (dx < 0 || dy < 0 || dx >= outW || dy >= outH) continue;
      const Color& c = src[size_t(y) * size_t(w) + size_t(x)];
      cur[size_t(dy) * size_t(outW) + size_t(dx)] = c.a == 0 ? kRotTransparent : c;
    }
  }

  const double rad = normDeg * kPi / 180.0;
  const double tanHalf = std::tan(rad * 0.5), sinA = std::sin(rad);
  const double cx = double(outW) * 0.5, cy = double(outH) * 0.5;
  PixelBuf next(cur.size(), kRotTransparent);

  auto shearX = [&]() {
    std::fill(next.begin(), next.end(), kRotTransparent);
    for (int y = 0; y < outH; ++y) {
      const int sh = int(std::lround(tanHalf * ((double(y) + 0.5) - cy)));
      for (int x = 0; x < outW; ++x) {
        const int nx = x + sh;
        if (nx >= 0 && nx < outW)
          next[size_t(y) * size_t(outW) + size_t(nx)] = cur[size_t(y) * size_t(outW) + size_t(x)];
      }
    }
    cur.swap(next);
  };
  auto shearY = [&]() {
    std::fill(next.begin(), next.end(), kRotTransparent);
    for (int x = 0; x < outW; ++x) {
      const int sh = int(std::lround(-sinA * ((double(x) + 0.5) - cx)));
      for (int y = 0; y < outH; ++y) {
        const int ny = y + sh;
        if (ny >= 0 && ny < outH)
          next[size_t(ny) * size_t(outW) + size_t(x)] = cur[size_t(y) * size_t(outW) + size_t(x)];
      }
    }
    cur.swap(next);
  };

  shearX();
  shearY();
  shearX();
  return cur;
}

// ---------------------------------------------------------------------------
// game-fx (2027-01-02): G5b extractPaletteRgba. Pure ASCII comments.
// ---------------------------------------------------------------------------
namespace {

struct ExtP3 { double v[3]; };

double extDist2(const ExtP3& a, const ExtP3& b)
{
  const double d0 = a.v[0] - b.v[0], d1 = a.v[1] - b.v[1], d2 = a.v[2] - b.v[2];
  return d0 * d0 + d1 * d1 + d2 * d2;
}

struct ExtEntry {
  uint32_t key;
  Color col;
  ExtP3 pos;
  int weight;
};

ExtP3 centroidOfEntries(const std::vector<ExtEntry>& es, const std::vector<int>& ids)
{
  double wsum = 0.0;
  ExtP3 m{ 0.0, 0.0, 0.0 };
  for (int id : ids) {
    const ExtEntry& e = es[size_t(id)];
    wsum += double(e.weight);
    m.v[0] += e.pos.v[0] * e.weight;
    m.v[1] += e.pos.v[1] * e.weight;
    m.v[2] += e.pos.v[2] * e.weight;
  }
  if (wsum > 0.0) { m.v[0] /= wsum; m.v[1] /= wsum; m.v[2] /= wsum; }
  return m;
}

uint32_t packColorKey(const Color& c)
{
  return uint32_t(c.r) | (uint32_t(c.g) << 8) | (uint32_t(c.b) << 16) | (uint32_t(c.a) << 24);
}

// Best variance-reduction split for a box: scans all 3 axes sorted by coordinate
// and evaluates every genuine coordinate boundary using exact 3D SSD reduction
// (wL*wR/W) * |mL - mR|^2. Returns best gain and cut coordinate on axis.
struct VarSplitBest {
  double gain = 0.0;
  int axis = -1;
  double cutCoord = 0.0;
};

VarSplitBest bestVarSplit(const std::vector<ExtEntry>& es, const std::vector<int>& ids)
{
  VarSplitBest best;
  if (ids.size() < 2) return best;

  double W = 0.0, tx = 0.0, ty = 0.0, tz = 0.0;
  for (int id : ids) {
    const ExtEntry& e = es[size_t(id)];
    W += double(e.weight);
    tx += e.pos.v[0] * e.weight;
    ty += e.pos.v[1] * e.weight;
    tz += e.pos.v[2] * e.weight;
  }
  if (W <= 0.0) return best;

  std::vector<int> sorted;
  for (int ax = 0; ax < 3; ++ax) {
    sorted = ids;
    std::sort(sorted.begin(), sorted.end(), [&](int a, int b) {
      if (es[size_t(a)].pos.v[ax] != es[size_t(b)].pos.v[ax])
        return es[size_t(a)].pos.v[ax] < es[size_t(b)].pos.v[ax];
      return es[size_t(a)].key < es[size_t(b)].key;
    });
    double wL = 0.0, lxL = 0.0, lyL = 0.0, lzL = 0.0;
    double axBestGain = -1.0, axBestCut = 0.0;
    for (size_t k = 0; k + 1 < sorted.size(); ++k) {
      const ExtEntry& e = es[size_t(sorted[k])];
      wL += double(e.weight);
      lxL += e.pos.v[0] * e.weight;
      lyL += e.pos.v[1] * e.weight;
      lzL += e.pos.v[2] * e.weight;
      const double cNext = es[size_t(sorted[k + 1])].pos.v[ax];
      if (cNext - e.pos.v[ax] <= 1e-12) continue; // never cut inside tied coordinate
      const double wR = W - wL;
      if (wR <= 0.0) continue;
      const ExtP3 mL{ lxL / wL, lyL / wL, lzL / wL };
      const ExtP3 mR{ (tx - lxL) / wR, (ty - lyL) / wR, (tz - lzL) / wR };
      const double gain = (wL * wR / W) * extDist2(mL, mR);
      // Strict improvement keeps smaller cutCoord on exact ties within axis.
      if (gain > axBestGain + 1e-15) {
        axBestGain = gain;
        axBestCut = 0.5 * (e.pos.v[ax] + cNext);
      }
    }
    // Strict improvement across axes keeps lower axis index on exact ties.
    if (axBestGain > best.gain + 1e-15) {
      best.gain = axBestGain; best.axis = ax; best.cutCoord = axBestCut;
    }
  }
  return best;
}

} // namespace

ExtractPaletteResult extractPaletteRgba(const PixelBuf& src, int w, int h,
                                        const ExtractPaletteParams& p)
{
  ExtractPaletteResult res;
  if (w <= 0 || h <= 0 || p.maxColors < 1) return res;
  const size_t n = std::min(src.size(), static_cast<size_t>(w) * static_cast<size_t>(h));
  if (n == 0) return res;

  // Aggregate weighted unique RGBA colors in canonical ascending key order.
  std::vector<uint32_t> keys;
  keys.reserve(n);
  std::vector<int> weights;
  for (size_t i = 0; i < n; ++i) {
    const Color& c = src[i];
    if (p.skipTransparent && c.a == 0) continue;
    keys.push_back(packColorKey(c));
  }
  std::sort(keys.begin(), keys.end());
  std::vector<uint32_t> uniqKeys;
  for (uint32_t k : keys) {
    if (uniqKeys.empty() || uniqKeys.back() != k) { uniqKeys.push_back(k); weights.push_back(1); }
    else ++weights.back();
  }
  const int U = int(uniqKeys.size());
  if (U == 0) return res;

  const bool isRgb = (p.space == MatchSpace::Rgb);
  const size_t uCount = static_cast<size_t>(U);
  std::vector<ExtEntry> es(uCount);
  for (int i = 0; i < U; ++i) {
    const uint32_t k = uniqKeys[size_t(i)];
    const Color c{ uint8_t(k & 255), uint8_t((k >> 8) & 255), uint8_t((k >> 16) & 255), uint8_t((k >> 24) & 255) };
    ExtP3 pos;
    if (isRgb) pos = ExtP3{ double(c.r), double(c.g), double(c.b) };
    else {
      const OkLab l = rgbToOkLab(c.r / 255.0, c.g / 255.0, c.b / 255.0);
      pos = ExtP3{ l.L, l.a, l.b };
    }
    es[size_t(i)] = ExtEntry{ k, c, pos, weights[size_t(i)] };
  }

  const int cap = std::max(1, std::min(256, p.maxColors));
  std::vector<std::vector<int>> boxes(1);
  for (int i = 0; i < U; ++i) boxes[0].push_back(i);

  const bool useVarbox = (p.method != "median");
  while (int(boxes.size()) < cap) {
    int chosen = -1;
    VarSplitBest chosenSplit;
    if (useVarbox) {
      double bestGain = 0.0;
      for (size_t b = 0; b < boxes.size(); ++b) {
        const VarSplitBest vs = bestVarSplit(es, boxes[b]);
        if (vs.axis >= 0 && vs.gain > bestGain + 1e-15) {
          bestGain = vs.gain; chosen = int(b); chosenSplit = vs;
        }
      }
      if (chosen < 0 || bestGain <= 1e-14) break;
    } else {
      // Naive Heer/Heckbert median-cut: largest pixel population W, then most
      // unique entries (only boxes with >= 2 distinct colors are splittable).
      double bestW = -1.0;
      size_t bestSize = 0;
      for (size_t b = 0; b < boxes.size(); ++b) {
        const size_t sz = boxes[b].size();
        if (sz < 2) continue;
        double w = 0.0;
        for (int id : boxes[b]) w += es[size_t(id)].weight;
        if (w > bestW + 1e-9 || (std::abs(w - bestW) <= 1e-9 && sz > bestSize)) {
          bestSize = sz; bestW = w; chosen = int(b);
        }
      }
      if (chosen < 0) break;
    }

    std::vector<int> leftIds;
    if (useVarbox) {
      for (int id : boxes[size_t(chosen)])
        if (es[size_t(id)].pos.v[chosenSplit.axis] <= chosenSplit.cutCoord) leftIds.push_back(id);
      if (leftIds.empty() || leftIds.size() == boxes[size_t(chosen)].size()) break;
    } else {
      const std::vector<int>& bIds = boxes[size_t(chosen)];
      int rgbAx = 0;
      int mn[3] = { 255, 255, 255 }, mx[3] = { 0, 0, 0 };
      for (int id : bIds) {
        const Color& c = es[size_t(id)].col;
        const int v[3] = { c.r, c.g, c.b };
        for (int a = 0; a < 3; ++a) { mn[a] = std::min(mn[a], v[a]); mx[a] = std::max(mx[a], v[a]); }
      }
      int bestSpan = -1;
      for (int a = 0; a < 3; ++a) {
        const int span = mx[a] - mn[a];
        if (span > bestSpan) { bestSpan = span; rgbAx = a; }
      }
      std::vector<int> sorted = bIds;
      std::sort(sorted.begin(), sorted.end(), [&](int a, int b) {
        const int va = rgbAx == 0 ? es[size_t(a)].col.r : (rgbAx == 1 ? es[size_t(a)].col.g : es[size_t(a)].col.b);
        const int vb = rgbAx == 0 ? es[size_t(b)].col.r : (rgbAx == 1 ? es[size_t(b)].col.g : es[size_t(b)].col.b);
        if (va != vb) return va < vb;
        return es[size_t(a)].key < es[size_t(b)].key;
      });
      // Cut at pixel-frequency median on the longest RGB axis at a coordinate
      // boundary (never splits pixels of one exact color across two boxes).
      double totalW = 0.0;
      for (int id : sorted) totalW += es[size_t(id)].weight;
      double accW = 0.0;
      size_t cutK = sorted.size() / 2;
      for (size_t k = 0; k + 1 < sorted.size(); ++k) {
        accW += es[size_t(sorted[k])].weight;
        const int v0 = rgbAx == 0 ? es[size_t(sorted[k])].col.r : (rgbAx == 1 ? es[size_t(sorted[k])].col.g : es[size_t(sorted[k])].col.b);
        const int v1 = rgbAx == 0 ? es[size_t(sorted[k+1])].col.r : (rgbAx == 1 ? es[size_t(sorted[k+1])].col.g : es[size_t(sorted[k+1])].col.b);
        if (accW >= totalW * 0.5 && v1 > v0) { cutK = k + 1; break; }
      }
      leftIds.assign(sorted.begin(), sorted.begin() + cutK);
      std::sort(leftIds.begin(), leftIds.end()); // restore canonical index order
    }

    std::vector<uint8_t> isLeft(es.size(), 0);
    for (int id : leftIds) isLeft[size_t(id)] = 1;
    std::vector<int> rightIds;
    for (int id : boxes[size_t(chosen)])
      if (!isLeft[size_t(id)]) rightIds.push_back(id);
    if (rightIds.empty()) break;
    boxes[size_t(chosen)] = leftIds;
    boxes.push_back(rightIds);
  }

  // K-means refinement in the chosen space.
  int K = int(boxes.size());
  std::vector<ExtP3> cent(static_cast<size_t>(K));
  for (int c = 0; c < K; ++c) cent[size_t(c)] = centroidOfEntries(es, boxes[size_t(c)]);
  int iters = p.kmeansIters;
  if (iters < 0) iters = 0;
  if (iters > 32) iters = 32;

  auto assignGroups = [&](std::vector<std::vector<int>>& out) {
    out.assign(size_t(K), {});
    for (int i = 0; i < U; ++i) {
      int best = 0;
      double bd = extDist2(es[size_t(i)].pos, cent[0]);
      for (int c = 1; c < K; ++c) {
        const double d = extDist2(es[size_t(i)].pos, cent[size_t(c)]);
        if (d < bd) { bd = d; best = c; }
      }
      out[size_t(best)].push_back(i);
    }
  };

  std::vector<std::vector<int>> groups;
  for (int it = 0; it < iters; ++it) {
    assignGroups(groups);
    for (int c = 0; c < K; ++c) {
      if (!groups[size_t(c)].empty()) cent[size_t(c)] = centroidOfEntries(es, groups[size_t(c)]);
    }
  }
  assignGroups(groups);

  // Final coverage counts per cluster.
  std::vector<int64_t> gCount(size_t(K), 0);
  for (int c = 0; c < K; ++c)
    for (int id : groups[size_t(c)]) gCount[size_t(c)] += es[size_t(id)].weight;

  std::vector<int> order;
  for (int c = 0; c < K; ++c) if (!groups[size_t(c)].empty()) order.push_back(c);
  std::stable_sort(order.begin(), order.end(), [&](int a, int b) {
    return gCount[size_t(a)] > gCount[size_t(b)];
  });

  std::vector<Color> picked;
  std::vector<uint32_t> usedKeys;
  for (int c : order) {
    const std::vector<int>& ids = groups[size_t(c)];
    if (ids.empty()) continue;
    Color chosen{};
    bool have = false;
    if (p.snapToSource) {
      // Centroid-nearest medoid (ties -> smaller canonical entry index), next
      // unused source color if this cluster's best medoid was already claimed.
      std::vector<int> sorted = ids;
      const ExtP3 cm = centroidOfEntries(es, ids);
      std::sort(sorted.begin(), sorted.end(), [&](int a, int b) {
        const double da = extDist2(es[size_t(a)].pos, cm);
        const double db = extDist2(es[size_t(b)].pos, cm);
        if (da != db) return da < db;
        return a < b;
      });
      for (int id : sorted) {
        const uint32_t k = es[size_t(id)].key;
        if (std::find(usedKeys.begin(), usedKeys.end(), k) == usedKeys.end()) {
          chosen = es[size_t(id)].col; have = true; break;
        }
      }
    } else {
      const ExtP3 m = centroidOfEntries(es, ids);
      double asum = 0.0, wsum = 0.0;
      for (int id : ids) { asum += es[size_t(id)].col.a * es[size_t(id)].weight; wsum += es[size_t(id)].weight; }
      const uint8_t alphaB = wsum > 0.0 ? uint8_t(clampInt(int(std::lround(asum / wsum)), 0, 255)) : uint8_t(255);
      if (isRgb) {
        chosen = Color{ uint8_t(clampInt(int(std::lround(m.v[0])), 0, 255)),
                        uint8_t(clampInt(int(std::lround(m.v[1])), 0, 255)),
                        uint8_t(clampInt(int(std::lround(m.v[2])), 0, 255)), alphaB };
      } else {
        chosen = okLabToRgbImpl(m.v[0], m.v[1], m.v[2], alphaB);
      }
      const uint32_t k = packColorKey(chosen);
      if (std::find(usedKeys.begin(), usedKeys.end(), k) == usedKeys.end()) have = true;
    }
    if (have) {
      usedKeys.push_back(packColorKey(chosen));
      picked.push_back(chosen);
    }
  }
  if (picked.empty()) return res;

  // Reassign every weighted entry to nearest returned color for exact coverage
  // counts (sum of counts == total counted pixels), then sort by count desc.
  const int P = int(picked.size());
  const size_t pCount = static_cast<size_t>(P);
  std::vector<ExtP3> colPos(pCount);
  for (int j = 0; j < P; ++j) {
    const Color& c = picked[size_t(j)];
    if (isRgb) colPos[size_t(j)] = ExtP3{ double(c.r), double(c.g), double(c.b) };
    else {
      const OkLab l = rgbToOkLab(c.r / 255.0, c.g / 255.0, c.b / 255.0);
      colPos[size_t(j)] = ExtP3{ l.L, l.a, l.b };
    }
  }
  std::vector<int64_t> counts64(size_t(P), 0);
  for (int i = 0; i < U; ++i) {
    int best = 0;
    double bd = extDist2(es[size_t(i)].pos, colPos[0]);
    for (int j = 1; j < P; ++j) {
      const double d = extDist2(es[size_t(i)].pos, colPos[size_t(j)]);
      if (d < bd) { bd = d; best = j; }
    }
    counts64[size_t(best)] += es[size_t(i)].weight;
  }
  std::vector<int> idx(static_cast<size_t>(P));
  for (int j = 0; j < P; ++j) idx[size_t(j)] = j;
  std::stable_sort(idx.begin(), idx.end(), [&](int a, int b) { return counts64[size_t(a)] > counts64[size_t(b)]; });
  res.colors.reserve(size_t(P));
  res.counts.reserve(size_t(P));
  for (int j : idx) {
    res.colors.push_back(picked[size_t(j)]);
    res.counts.push_back(int(counts64[size_t(j)]));
  }
  return res;
}

// ===========================================================================
// game-fx (2027-01-02, G7): photo/render -> pixel art pipeline operators.
// Pure ASCII comments only (MSVC C4819 under codepage 936).
// ===========================================================================
namespace {

struct Sat6 {
  double r = 0, g = 0, b = 0, rr = 0, gg = 0, bb = 0;
};

Sat6 satOperator(const Sat6& a, const Sat6& b, double sign)
{
  return Sat6{ a.r + sign * b.r, a.g + sign * b.g, a.b + sign * b.b,
               a.rr + sign * b.rr, a.gg + sign * b.gg, a.bb + sign * b.bb };
}

Sat6 satAdd(const Sat6& a, const Sat6& b)
{
  return Sat6{ a.r + b.r, a.g + b.g, a.b + b.b,
               a.rr + b.rr, a.gg + b.gg, a.bb + b.bb };
}

Sat6 satRectSum(const std::vector<Sat6>& sat, int stride,
                int x0, int y0, int x1, int y1)
{
  const Sat6& A = sat[size_t(y1 + 1) * stride + (x1 + 1)];
  const Sat6& B = sat[size_t(y1 + 1) * stride + x0];
  const Sat6& C = sat[size_t(y0) * stride + (x1 + 1)];
  const Sat6& D = sat[size_t(y0) * stride + x0];
  return Sat6{ A.r - B.r - C.r + D.r, A.g - B.g - C.g + D.g, A.b - B.b - C.b + D.b,
               A.rr - B.rr - C.rr + D.rr, A.gg - B.gg - C.gg + D.gg, A.bb - B.bb - C.bb + D.bb };
}

// Inverse CIELAB f(t) piecewise inverse (D65 reference white 0.95047/1/1.08883).
double labFInv(double t)
{
  return (t > (6.0 / 29.0)) ? (t * t * t) : ((108.0 / 841.0) * (t - (4.0 / 29.0)));
}

Color labToRgbImpl(double L, double a, double b, uint8_t alpha)
{
  const double fy = (L + 16.0) / 116.0;
  const double fx = fy + a / 500.0;
  const double fz = fy - b / 200.0;
  const double X = 0.95047 * labFInv(fx);
  const double Y = 1.0 * labFInv(fy);
  const double Z = 1.08883 * labFInv(fz);
  const double rl = +3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z;
  const double gl = -0.9692660 * X + 1.8760108 * Y + 0.0415560 * Z;
  const double bl = +0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z;
  return Color{ toByte(linearToSrgbImpl(rl)), toByte(linearToSrgbImpl(gl)),
                toByte(linearToSrgbImpl(bl)), alpha };
}

std::vector<double> gaussianBlur1Channel(const std::vector<double>& src,
                                         int w, int h, double sigma)
{
  sigma = std::max(0.1, sigma);
  const int rad = std::max(1, static_cast<int>(std::ceil(3.0 * sigma)));
  std::vector<double> k(static_cast<size_t>(2 * rad + 1), 0.0);
  double sum = 0.0;
  for (int d = -rad; d <= rad; ++d) {
    const double v = std::exp(-(double(d * d)) / (2.0 * sigma * sigma));
    k[size_t(d + rad)] = v;
    sum += v;
  }
  for (double& v : k) v /= sum;

  std::vector<double> tmp(size_t(w) * size_t(h), 0.0);
  std::vector<double> out(size_t(w) * size_t(h), 0.0);
  for (int y = 0; y < h; ++y) {
    for (int x = 0; x < w; ++x) {
      double acc = 0.0;
      for (int d = -rad; d <= rad; ++d) {
        const int xx = clampInt(x + d, 0, w - 1);
        acc += src[size_t(y) * w + xx] * k[size_t(d + rad)];
      }
      tmp[size_t(y) * w + x] = acc;
    }
  }
  for (int y = 0; y < h; ++y) {
    for (int x = 0; x < w; ++x) {
      double acc = 0.0;
      for (int d = -rad; d <= rad; ++d) {
        const int yy = clampInt(y + d, 0, h - 1);
        acc += tmp[size_t(yy) * w + x] * k[size_t(d + rad)];
      }
      out[size_t(y) * w + x] = acc;
    }
  }
  return out;
}

} // namespace

Color labToRgb(double L, double a, double b, uint8_t alpha)
{
  return labToRgbImpl(L, a, b, alpha);
}

PixelBuf kuwaharaRgba(const PixelBuf& src, int w, int h, const KuwaharaParams& p)
{
  PixelBuf out(size_t(w) * size_t(h));
  if (w <= 0 || h <= 0 || src.size() < out.size()) return PixelBuf();
  const int r = clampInt(p.radius, 0, 32);
  if (r == 0) return src;

  // Summed-area tables over sRGB 0..255 values (and their squares). Cost is
  // O(w*h) and independent of quadrant radius r.
  const int stride = w + 1;
  std::vector<Sat6> sat(size_t(w + 1) * size_t(h + 1));
  for (int y = 0; y < h; ++y) {
    Sat6 rowAcc;
    for (int x = 0; x < w; ++x) {
      const Color& c = src[size_t(y) * w + x];
      const double dr = c.r, dg = c.g, db = c.b;
      const Sat6 v{ dr, dg, db, dr * dr, dg * dg, db * db };
      rowAcc = satAdd(rowAcc, v);
      sat[size_t(y + 1) * stride + (x + 1)] = satAdd(sat[size_t(y) * stride + (x + 1)], rowAcc);
    }
  }

  const bool generalized = (p.mode == "generalized");
  const double q = std::max(0.05, std::min(4.0, p.sharpness));

  struct QuadStat { double mr, mg, mb, var255; };
  for (int y = 0; y < h; ++y) {
    for (int x = 0; x < w; ++x) {
      // Four overlapping (r+1)x(r+1) quadrants sharing (x, y), replicate border.
      const int xs[4] = { clampInt(x - r, 0, w - 1), x, clampInt(x - r, 0, w - 1), x };
      const int xe[4] = { x, clampInt(x + r, 0, w - 1), x, clampInt(x + r, 0, w - 1) };
      const int ys[4] = { clampInt(y - r, 0, h - 1), clampInt(y - r, 0, h - 1), y, y };
      const int ye[4] = { y, y, clampInt(y + r, 0, h - 1), clampInt(y + r, 0, h - 1) };
      QuadStat qs[4];
      for (int k = 0; k < 4; ++k) {
        const double area = double((xe[k] - xs[k] + 1)) * double((ye[k] - ys[k] + 1));
        const Sat6 s = satRectSum(sat, stride, xs[k], ys[k], xe[k], ye[k]);
        const double mr = s.r / area, mg = s.g / area, mb = s.b / area;
        const double vr = std::max(0.0, s.rr / area - mr * mr);
        const double vg = std::max(0.0, s.gg / area - mg * mg);
        const double vb = std::max(0.0, s.bb / area - mb * mb);
        qs[k] = QuadStat{ mr, mg, mb, (vr + vg + vb) / 3.0 };
      }
      double or_, og, ob;
      if (!generalized) {
        int best = 0;
        for (int k = 1; k < 4; ++k) if (qs[k].var255 < qs[best].var255) best = k;
        or_ = qs[best].mr; og = qs[best].mg; ob = qs[best].mb;
      }
      else {
        double wsum = 0.0, rsum = 0.0, gsum = 0.0, bsum = 0.0;
        for (int k = 0; k < 4; ++k) {
          const double wk = 1.0 / (1.0 + std::pow(qs[k].var255, q));
          wsum += wk;
          rsum += wk * qs[k].mr;
          gsum += wk * qs[k].mg;
          bsum += wk * qs[k].mb;
        }
        or_ = rsum / wsum; og = gsum / wsum; ob = bsum / wsum;
      }
      out[size_t(y) * w + x] = Color{
        static_cast<uint8_t>(std::lround(std::max(0.0, std::min(255.0, or_)))),
        static_cast<uint8_t>(std::lround(std::max(0.0, std::min(255.0, og)))),
        static_cast<uint8_t>(std::lround(std::max(0.0, std::min(255.0, ob)))),
        src[size_t(y) * w + x].a };
    }
  }
  return out;
}

PixelBuf claheRgba(const PixelBuf& src, int w, int h, const ClaheParams& p)
{
  if (w <= 0 || h <= 0 || src.size() < size_t(w) * size_t(h)) return PixelBuf();
  const size_t n = size_t(w) * size_t(h);
  const bool doLocal = (p.clipLimit > 0.0);
  const double contrast = std::max(-0.9, std::min(2.0, p.contrast));

  std::vector<Lab> labs(n);
  std::vector<double> Lbase(n);
  double meanL = 0.0;
  for (size_t i = 0; i < n; ++i) {
    const Color& c = src[i];
    labs[i] = rgbToLab(c.r / 255.0, c.g / 255.0, c.b / 255.0);
    Lbase[i] = labs[i].L;
    meanL += Lbase[i];
  }
  meanL /= double(n);
  std::vector<double> Lad(n);
  for (size_t i = 0; i < n; ++i) {
    Lad[i] = clamp01(((Lbase[i] - meanL) * (1.0 + contrast) + meanL) / 100.0) * 100.0;
  }
  if (!doLocal && contrast == 0.0) {
    // Pure identity path (still converts L*a*b* back, within 1 LSB round-trip).
    PixelBuf id(n);
    for (size_t i = 0; i < n; ++i) id[i] = labToRgbImpl(Lbase[i], labs[i].a, labs[i].b, src[i].a);
    return id;
  }

  const int nt = std::max(1, std::min({ clampInt(p.tiles, 1, 64), w, h }));
  std::vector<int> xe(size_t(nt) + 1), ye(size_t(nt) + 1);
  std::vector<double> tileCx(static_cast<size_t>(nt)), tileCy(static_cast<size_t>(nt));
  for (int i = 0; i <= nt; ++i) {
    xe[size_t(i)] = int((long long(i) * w) / nt);
    ye[size_t(i)] = int((long long(i) * h) / nt);
  }
  for (int i = 0; i < nt; ++i) {
    tileCx[size_t(i)] = 0.5 * double(xe[size_t(i)] + xe[size_t(i + 1)]) - 0.5;
    tileCy[size_t(i)] = 0.5 * double(ye[size_t(i)] + ye[size_t(i + 1)]) - 0.5;
  }

  const int BINS = 256;
  const double binW = 100.0 / 256.0;
  auto binOf = [](double L) -> int {
    return clampInt(static_cast<int>(std::floor(L * 2.56)), 0, 255);
  };

  // Per-tile lookup table mapping L* bin -> mapped L*.
  std::vector<std::vector<double>> T(size_t(nt * nt), std::vector<double>(256, 0.0));
  std::vector<std::vector<bool>> TisId(size_t(nt * nt), std::vector<bool>(256, false));

  for (int ty = 0; ty < nt; ++ty) {
    for (int tx = 0; tx < nt; ++tx) {
      std::vector<double> hist(BINS, 0.0);
      double N = 0.0;
      int bMin = BINS, bMax = -1;
      for (int y = ye[size_t(ty)]; y < ye[size_t(ty + 1)]; ++y) {
        for (int x = xe[size_t(tx)]; x < xe[size_t(tx + 1)]; ++x) {
          const int b = binOf(Lad[size_t(y) * w + x]);
          hist[size_t(b)] += 1.0;
          N += 1.0;
          bMin = std::min(bMin, b);
          bMax = std::max(bMax, b);
        }
      }
      const size_t ti = size_t(ty * nt + tx);
      auto idAt = [&](int k) { return (k + 0.5) * binW; };
      // Narrow/flat tiles: identity mapping so flat pixel clusters stay flat
      // (never stretched or lifted to mid-grey by histogram equalization).
      if (!doLocal || N <= 0.0 || bMax < 0 || (bMax - bMin) <= 1) {
        for (int k = 0; k < BINS; ++k) {
          // Map through global-contrast-adjusted Lad reference center, so
          // global contrast still applies while local CDF is identity.
          T[ti][size_t(k)] = idAt(k);
          TisId[ti][size_t(k)] = true;
        }
        continue;
      }
      const double clipCount = std::max(1.0, (p.clipLimit * N) / double(BINS));
      double excess = 0.0;
      for (double& v : hist) {
        if (v > clipCount) { excess += (v - clipCount); v = clipCount; }
      }
      const double addEach = excess / double(BINS);
      for (double& v : hist) v += addEach;

      double cdfMin = 0.0;
      bool foundFirst = false;
      double cum = 0.0;
      std::vector<double> cdf(BINS, 0.0);
      for (int k = 0; k < BINS; ++k) {
        if (!foundFirst && hist[size_t(k)] > 0.0) {
          foundFirst = true;
          cdfMin = cum; // cumulative mass strictly before first non-empty bin
        }
        cum += hist[size_t(k)];
        cdf[size_t(k)] = cum;
      }
      const double denom = cum - cdfMin;
      for (int k = 0; k < BINS; ++k) {
        if (denom < 1e-6) T[ti][size_t(k)] = idAt(k);
        else T[ti][size_t(k)] = clamp01((cdf[size_t(k)] - cdfMin) / denom) * 100.0;
        TisId[ti][size_t(k)] = false;
      }
    }
  }

  auto pickL = [&](int tx, int ty, int bin, double actualL) -> double {
    const size_t ti = size_t(ty * nt + tx);
    return TisId[ti][size_t(bin)] ? actualL : T[ti][size_t(bin)];
  };

  PixelBuf out(n);
  for (int y = 0; y < h; ++y) {
    for (int x = 0; x < w; ++x) {
      const double Lq = Lad[size_t(y) * w + x];
      if (!doLocal) {
        // Global contrast only, no local CDF lookup.
        out[size_t(y) * w + x] = labToRgbImpl(Lq, labs[size_t(y) * w + x].a,
                                              labs[size_t(y) * w + x].b, src[size_t(y) * w + x].a);
        continue;
      }
      const int bin = binOf(Lq);
      const double fx = std::max(tileCx.front(), std::min(tileCx.back(), double(x)));
      const double fy = std::max(tileCy.front(), std::min(tileCy.back(), double(y)));
      int tx1 = 1, ty1 = 1;
      while (tx1 < nt - 1 && tileCx[size_t(tx1)] < fx) ++tx1;
      while (ty1 < nt - 1 && tileCy[size_t(ty1)] < fy) ++ty1;
      const int tx0 = tx1 - 1, ty0 = ty1 - 1;
      const double dx = (tileCx[size_t(tx1)] > tileCx[size_t(tx0)]) ? (fx - tileCx[size_t(tx0)]) / (tileCx[size_t(tx1)] - tileCx[size_t(tx0)]) : 0.0;
      const double dy = (tileCy[size_t(ty1)] > tileCy[size_t(ty0)]) ? (fy - tileCy[size_t(ty0)]) / (tileCy[size_t(ty1)] - tileCy[size_t(ty0)]) : 0.0;
      const double wx = std::max(0.0, std::min(1.0, dx));
      const double wy = std::max(0.0, std::min(1.0, dy));
      const double L00 = pickL(tx0, ty0, bin, Lq);
      const double L10 = pickL(tx1, ty0, bin, Lq);
      const double L01 = pickL(tx0, ty1, bin, Lq);
      const double L11 = pickL(tx1, ty1, bin, Lq);
      const double Lnew = (L00 * (1 - wx) + L10 * wx) * (1 - wy) +
                          (L01 * (1 - wx) + L11 * wx) * wy;
      out[size_t(y) * w + x] = labToRgbImpl(Lnew, labs[size_t(y) * w + x].a,
                                            labs[size_t(y) * w + x].b, src[size_t(y) * w + x].a);
    }
  }
  return out;
}

std::vector<double> dogStrengthRgba(const PixelBuf& src, int w, int h,
                                    double sigma, double ratio)
{
  std::vector<double> y(size_t(std::max(0, w)) * size_t(std::max(0, h)), 0.0);
  for (size_t i = 0; i < y.size(); ++i) y[i] = luminance(src[i]);
  if (w <= 0 || h <= 0) return y;
  const double s1 = std::max(0.1, sigma);
  const double s2 = std::max(s1 * 1.01, s1 * std::max(1.05, ratio));
  const std::vector<double> b1 = gaussianBlur1Channel(y, w, h, s1);
  const std::vector<double> b2 = gaussianBlur1Channel(y, w, h, s2);
  std::vector<double> raw(y.size(), 0.0);
  for (size_t i = 0; i < y.size(); ++i) raw[i] = std::fabs(b1[i] - b2[i]);
  std::vector<double> sorted = raw;
  std::sort(sorted.begin(), sorted.end());
  const double p98 = sorted[std::min(sorted.size() - 1, size_t(double(sorted.size() - 1) * 0.98))];
  const double denom = std::max(1e-5, p98);
  std::vector<double> out(raw.size(), 0.0);
  for (size_t i = 0; i < raw.size(); ++i) out[i] = clamp01(raw[i] / denom);
  return out;
}

PixelBuf seloutRgba(const PixelBuf& src, int w, int h,
                    const std::vector<double>& edgeStrength,
                    const std::vector<Color>& palette,
                    const SeloutParams& p)
{
  PixelBuf out = src;
  if (w <= 0 || h <= 0 || palette.empty() || edgeStrength.size() < size_t(w) * size_t(h)) return out;
  struct PalLab { Color c; OkLab lab; };
  std::vector<PalLab> pal;
  for (const Color& c : palette) {
    if (c.a > 0) pal.push_back(PalLab{ c, rgbToOkLab(c.r / 255.0, c.g / 255.0, c.b / 255.0) });
  }
  if (pal.empty()) return out;

  const double stepL = std::max(0.01, p.stepL);
  const double thresh = p.threshold;
  const double minCon = std::max(0.0, p.minContrast);
  const double maxDE = std::max(0.01, p.maxDeltaE);

  auto opaqueL = [&](int x, int y) -> double {
    if (x < 0 || y < 0 || x >= w || y >= h) return -1.0;
    const Color& c = src[size_t(y) * w + x];
    if (c.a < 128) return -1.0;
    return rgbToOkLab(c.r / 255.0, c.g / 255.0, c.b / 255.0).L;
  };

  for (int y = 0; y < h; ++y) {
    for (int x = 0; x < w; ++x) {
      const size_t i = size_t(y) * w + x;
      const Color& cur = src[i];
      if (cur.a < 128 || edgeStrength[i] < thresh) continue;
      const OkLab lc = rgbToOkLab(cur.r / 255.0, cur.g / 255.0, cur.b / 255.0);
      double maxNb = -1.0;
      maxNb = std::max(maxNb, opaqueL(x - 1, y));
      maxNb = std::max(maxNb, opaqueL(x + 1, y));
      maxNb = std::max(maxNb, opaqueL(x, y - 1));
      maxNb = std::max(maxNb, opaqueL(x, y + 1));
      if (maxNb - lc.L < minCon) continue; // dark-side-only rule: skip bright side / flat areas

      const double targetL = std::max(0.05, lc.L - stepL);
      double bestCost = 1e30;
      int bestIdx = -1;
      for (size_t k = 0; k < pal.size(); ++k) {
        const OkLab& lp = pal[k].lab;
        if (lp.L > lc.L - 0.35 * stepL || lp.L < 0.05) continue;
        const double dl = lp.L - targetL, da = lp.a - lc.a, db = lp.b - lc.b;
        const double de2 = (lc.L - lp.L) * (lc.L - lp.L) + da * da + db * db;
        if (de2 > maxDE * maxDE) continue;
        const double cost = (dl * dl) / (stepL * stepL) + (da * da + db * db) / (0.06 * 0.06);
        if (cost < bestCost) { bestCost = cost; bestIdx = static_cast<int>(k); }
      }
      if (bestIdx >= 0) {
        out[i] = Color{ pal[size_t(bestIdx)].c.r, pal[size_t(bestIdx)].c.g,
                        pal[size_t(bestIdx)].c.b, cur.a };
      }
    }
  }

  // Anti-speckle guard: Selout runs AFTER despeckle in the golden chain, so
  // leaving a darkened pixel in an area<=2 exact-color component would create
  // a brand-new speckle. Revert Selout edits inside small exact-color
  // components (checked under both 4- and 8-connectivity) back to the already
  // despeckled source color. Long straight and diagonal outlines stay intact.
  const int minStroke = std::max(1, p.minStroke);
  const size_t n = size_t(w) * size_t(h);
  if (minStroke > 1) {
    std::vector<uint8_t> changed(n, 0), done(n, 0);
    for (size_t i = 0; i < n; ++i) changed[i] = (out[i] != src[i]) ? 1 : 0;
    const int dx8[8] = { 1, -1, 0, 0, 1, 1, -1, -1 };
    const int dy8[8] = { 0, 0, 1, -1, 1, -1, 1, -1 };
    std::vector<int> stack, group;
    for (int pass = 0; pass < 4; ++pass) {
      bool revertedAny = false;
      for (int conn = 0; conn < 2; ++conn) {
        const int nk = conn == 0 ? 4 : 8;
        std::fill(done.begin(), done.end(), 0);
        for (size_t s = 0; s < n; ++s) {
          if (done[s]) continue;
          stack.clear(); group.clear();
          stack.push_back(static_cast<int>(s)); done[s] = 1;
          bool hasChanged = false;
          while (!stack.empty()) {
            const int cur = stack.back(); stack.pop_back();
            group.push_back(cur);
            if (changed[size_t(cur)]) hasChanged = true;
            const int x = cur % w, y = cur / w;
            for (int k = 0; k < nk; ++k) {
              const int nx = x + dx8[k], ny = y + dy8[k];
              if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
              const size_t ni = size_t(ny) * size_t(w) + size_t(nx);
              if (done[ni] || !(out[ni] == out[s])) continue;
              done[ni] = 1; stack.push_back(static_cast<int>(ni));
            }
          }
          if (hasChanged && static_cast<int>(group.size()) < minStroke) {
            for (int idx : group) {
              const size_t ii = size_t(idx);
              if (changed[ii]) { out[ii] = src[ii]; changed[ii] = 0; revertedAny = true; }
            }
          }
        }
      }
      if (!revertedAny) break;
    }
  }
  return out;
}

SpeckleStats computeSpeckleStats(const PixelBuf& src, int w, int h,
                                 int maxArea, bool connectivity8)
{
  SpeckleStats st;
  if (w <= 0 || h <= 0) return st;
  const size_t n = size_t(w) * size_t(h);
  std::vector<int8_t> seen(n, 0);
  std::vector<int> stack;
  stack.reserve(256);
  const int dxs[8] = { 1, -1, 0, 0, 1, 1, -1, -1 };
  const int dys[8] = { 0, 0, 1, -1, 1, -1, 1, -1 };
  const int dirs = connectivity8 ? 8 : 4;
  for (size_t i = 0; i < n; ++i) {
    if (src[i].a < 128) continue;
    ++st.opaquePixels;
  }
  for (size_t i = 0; i < n; ++i) {
    if (src[i].a < 128 || seen[i]) continue;
    const Color target = src[i];
    int area = 0;
    stack.clear();
    stack.push_back(static_cast<int>(i));
    seen[i] = 1;
    while (!stack.empty()) {
      const int cur = stack.back();
      stack.pop_back();
      ++area;
      const int cx = cur % w, cy = cur / w;
      for (int d = 0; d < dirs; ++d) {
        const int nx = cx + dxs[d], ny = cy + dys[d];
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const size_t ni = size_t(ny) * w + nx;
        if (seen[ni] || src[ni].a < 128 || src[ni] != target) continue;
        seen[ni] = 1;
        stack.push_back(static_cast<int>(ni));
      }
    }
    ++st.components;
    if (area <= maxArea) {
      ++st.speckComponents;
      st.speckPixels += area;
    }
  }
  return st;
}

PixelizePhotoResult pixelizePhoto(const PixelBuf& src, int srcW, int srcH,
                                  const PixelizePhotoParams& p)
{
  PixelizePhotoResult res;
  if (srcW <= 0 || srcH <= 0 || src.size() < size_t(srcW) * size_t(srcH) || p.gw <= 0 || p.gh <= 0) {
    return res;
  }
  const int gw = p.gw, gh = p.gh;

  // Geometry window (determined up front; pure geometry crop never stretches
  // pixel cells unless fit == "stretch" is explicitly requested).
  int cx = 0, cy = 0, cw = srcW, ch = srcH;
  if (p.fit != "stretch") {
    const double targetAspect = double(gw) / double(gh);
    const double srcAspect = double(srcW) / double(srcH);
    if (srcAspect > targetAspect) {
      cw = std::max(1, std::min(srcW, static_cast<int>(std::lround(srcH * targetAspect))));
      ch = srcH;
    }
    else {
      cw = srcW;
      ch = std::max(1, std::min(srcH, static_cast<int>(std::lround(srcW / targetAspect))));
    }
    cx = (srcW - cw) / 2;
    cy = (srcH - ch) / 2;
  }
  res.cropX = cx; res.cropY = cy; res.cropW = cw; res.cropH = ch;

  PixelBuf cur = src;
  // Stage 1: global contrast + CIELAB L* CLAHE (clipLimit <= 2.0 in this chain).
  if (p.adjustEnabled) {
    ClaheParams cp;
    cp.clipLimit = std::max(0.0, std::min(2.0, p.clipLimit));
    cp.tiles = p.adjustTiles;
    cp.contrast = p.contrast;
    cur = claheRgba(cur, srcW, srcH, cp);
    res.stages.push_back("adjust");
  }

  // Stage 2: Kuwahara edge-preserving pre-smoothing (before downsampling).
  if (p.kuwaharaEnabled) {
    int r = p.kuwaharaRadius;
    if (r <= 0) {
      const int minDim = std::min(cw, ch);
      const int denom = std::max(1, std::min(gw, gh) * 3);
      r = static_cast<int>(std::lround(double(minDim) / double(denom)));
      r = clampInt(r, 2, 8);
    }
    r = std::max(1, std::min(r, std::max(1, std::min(cw, ch) / 3)));
    KuwaharaParams kp;
    kp.radius = r;
    kp.mode = p.kuwaharaMode;
    kp.sharpness = p.kuwaharaSharpness;
    cur = kuwaharaRgba(cur, srcW, srcH, kp);
    res.radiusUsed = r;
    res.stages.push_back("kuwahara");
  }

  // Stage 3: OKLCh chroma boost with binary gamut mapping at fixed L and hue.
  if (p.saturationEnabled && p.satBoost != 0.0) {
    for (Color& c : cur) {
      if (c.a == 0) continue;
      const OkLab ok = rgbToOkLab(c.r / 255.0, c.g / 255.0, c.b / 255.0);
      const double C = std::hypot(ok.a, ok.b);
      if (C < 1e-6) continue;
      const double hDeg = std::atan2(ok.b, ok.a) * 180.0 / kPi;
      c = gamutMapOklch(ok.L, C * (1.0 + p.satBoost), hDeg, c.a);
    }
    res.stages.push_back("saturation");
  }

  // Stage 4: DoG structural edge mask computed at source resolution, then
  // max-pooled over the SAME crop window onto the gw x gh target grid so fine
  // 1px lines are not averaged away and coordinates stay aligned.
  std::vector<double> pooledEdge(size_t(gw * gh), 0.0);
  if (p.edgeEnabled) {
    const std::vector<double> dog = dogStrengthRgba(cur, srcW, srcH, p.dogSigma, p.dogRatio);
    for (int gy = 0; gy < gh; ++gy) {
      int y0 = cy + static_cast<int>((long long(gy) * ch) / gh);
      int y1 = cy + static_cast<int>((long long(gy + 1) * ch) / gh);
      y1 = std::max(y0 + 1, y1);
      y1 = std::min(srcH, y1);
      for (int gx = 0; gx < gw; ++gx) {
        int x0 = cx + static_cast<int>((long long(gx) * cw) / gw);
        int x1 = cx + static_cast<int>((long long(gx + 1) * cw) / gw);
        x1 = std::max(x0 + 1, x1);
        x1 = std::min(srcW, x1);
        double m = 0.0;
        for (int yy = y0; yy < y1; ++yy)
          for (int xx = x0; xx < x1; ++xx)
            m = std::max(m, dog[size_t(yy) * srcW + xx]);
        pooledEdge[size_t(gy) * gw + gx] = m;
      }
    }
    res.stages.push_back("edge_mask");
  }
  res.edgeStrength = pooledEdge;

  // Stage 5: geometry crop + pixelate to target grid.
  PixelBuf cropped(size_t(cw) * size_t(ch));
  for (int y = 0; y < ch; ++y)
    for (int x = 0; x < cw; ++x)
      cropped[size_t(y) * cw + x] = cur[size_t(cy + y) * srcW + (cx + x)];

  PixelateParams pp;
  pp.gw = gw; pp.gh = gh;
  pp.alphaWeighted = true;
  if (p.pixelAlgo == "box") pp.algorithm = PixelateAlgorithm::Box;
  else if (p.pixelAlgo == "nearest") pp.algorithm = PixelateAlgorithm::Nearest;
  else if (p.pixelAlgo == "kcentroid") pp.algorithm = PixelateAlgorithm::KCentroid;
  else if (p.pixelAlgo == "median") pp.algorithm = PixelateAlgorithm::Median;
  else pp.algorithm = PixelateAlgorithm::Mode;
  cur = pixelateRgba(cropped, cw, ch, pp);
  res.stages.push_back("pixelate");

  // Palette P: explicit lock or deterministic varbox extraction from the grid.
  std::vector<Color> P;
  if (!p.palette.empty()) {
    for (const Color& c : p.palette) if (c.a > 0) P.push_back(c);
    if (P.empty()) P = p.palette;
  }
  else {
    ExtractPaletteParams ep;
    ep.maxColors = std::max(1, std::min(256, p.maxColors));
    ep.method = (p.extractMethod == "median") ? "median" : "varbox";
    ep.snapToSource = true;
    ep.skipTransparent = true;
    ep.space = MatchSpace::OkLab;
    ep.kmeansIters = 6;
    P = extractPaletteRgba(cur, gw, gh, ep).colors;
  }
  res.palette = P;

  // Stage 6: palette quantize + dither in ONE binding pass (pipeline-local
  // lweight default 0.35; standalone map_palette default stays 1.0).
  if (p.mapEnabled && !P.empty()) {
    MapPaletteParams mp;
    if (p.mapSpace == "rgb") mp.space = MatchSpace::Rgb;
    else if (p.mapSpace == "ciede2000") mp.space = MatchSpace::Ciede2000;
    else mp.space = MatchSpace::OkLab;
    if (p.dither == "bayer") mp.dither = MapPaletteDither::Bayer;
    else if (p.dither == "diffuse") mp.dither = MapPaletteDither::Diffuse;
    else if (p.dither == "riemersma") mp.dither = MapPaletteDither::Riemersma;
    else mp.dither = MapPaletteDither::Nearest;
    mp.amount = std::max(0.0, std::min(255.0, p.amount));
    mp.bayerSize = (p.bayerSize == 2 || p.bayerSize == 4 || p.bayerSize == 8) ? p.bayerSize : 4;
    mp.lightnessWeight = p.lweight;
    mp.skipTransparent = true;
    cur = mapPaletteRgba(cur, gw, gh, P, mp);
    res.stages.push_back("quantize");
  }

  res.speckBeforeDespeckle = computeSpeckleStats(cur, gw, gh, 2, false);

  // Stage 7: despeckle to local fixed point (up to despecklePasses). Replacement
  // colors come from neighbors only; orphans are NEVER erased to transparency
  // inside this chain so color set stays in P.
  if (p.despeckleEnabled) {
    DespeckleParams dp;
    dp.minArea = std::max(1, p.despeckleMinArea);
    dp.connectivity8 = p.despeckleConn8;
    dp.keepSharpCorners = p.keepSharpCorners;
    dp.eraseOrphans = false;
    const int passes = clampInt(p.despecklePasses, 1, 8);
    for (int k = 0; k < passes; ++k) {
      PixelBuf nxt = despeckleRgba(cur, gw, gh, dp);
      if (nxt == cur) break;
      cur = std::move(nxt);
    }
    res.stages.push_back("despeckle");
  }

  res.speckAfterDespeckle = computeSpeckleStats(cur, gw, gh, 2, false);

  // Stage 8: Selout selective outline on dark-side edge pixels, using only P.
  if (p.seloutEnabled && p.edgeEnabled && !P.empty()) {
    SeloutParams sp;
    sp.threshold = p.dogThreshold;
    sp.stepL = p.seloutStepL;
    sp.minContrast = p.seloutMinContrast;
    sp.maxDeltaE = p.seloutMaxDeltaE;
    cur = seloutRgba(cur, gw, gh, pooledEdge, P, sp);
    res.stages.push_back("selout");
  }

  // Optional post-Selout polish: Selout outlines can cut bridge pixels and
  // isolate unchanged pixels into fresh area<=2 islands (and Selout runs after
  // despeckle). A light despeckle pass with eraseOrphans=false cleans those
  // fragments using only neighbor palette colors (output still subset of P).
  // Set despecklePolish=false to keep the strict 8-stage sequence untouched.
  if (p.despeckleEnabled && p.despecklePolish && p.seloutEnabled && p.edgeEnabled && !P.empty()) {
    DespeckleParams dp;
    dp.minArea = std::max(1, p.despeckleMinArea);
    dp.connectivity8 = p.despeckleConn8;
    dp.keepSharpCorners = p.keepSharpCorners;
    dp.eraseOrphans = false;
    for (int k = 0; k < 2; ++k) {
      PixelBuf nxt = despeckleRgba(cur, gw, gh, dp);
      if (nxt == cur) break;
      cur = std::move(nxt);
    }
    res.stages.push_back("despeckle_polish");
  }

  res.image = cur;
  return res;
}

} // namespace fxd
