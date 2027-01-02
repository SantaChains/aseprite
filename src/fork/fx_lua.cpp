// game-fx: Lua bridge for fxd procedural operators. Exposes global table
// `fxd`. Pixel math runs on new RGBA Image objects and never mutates input
// images in place, so callers write back via cel.image setter for one undo
// step.
#include "fork/fx_op.h"
#include "fork/macro_recorder.h"

#include "app/app.h"
#include "app/commands/command.h"
#include "app/commands/commands.h"
#include "app/context.h"
#include "app/doc.h"
#include "app/site.h"
#include "doc/layer.h"
#include "doc/mask.h"
#include "base/debug.h"
#include "app/script/engine.h"
#include "app/script/luacpp.h"
#include "doc/color_mode.h"
#include "doc/image.h"
#include "doc/primitives.h"

#include <algorithm>
#include <cmath>
#include <climits>
#include <map>
#include <string>
#include <cstdio>
#include <vector>

namespace app { namespace script {

namespace {

// Defined after kFunctions (they enumerate it); declared here so the table
// can reference them.
int Fx_listOps(lua_State* L);
int Fx_listNamespaces(lua_State* L);

int optInt(lua_State* L, int t, const char* key, int def)
{
  lua_getfield(L, t, key);
  int v = def;
  if (!lua_isnil(L, -1)) {
    const lua_Integer iv = luaL_checkinteger(L, -1);
    if (iv < INT_MIN || iv > INT_MAX) {
      lua_pop(L, 1);
      luaL_error(L, "fxd: %s integer out of range", key);
    }
    v = static_cast<int>(iv);
  }
  lua_pop(L, 1);
  return v;
}

uint32_t optSeed(lua_State* L, int t, const char* key, uint32_t def)
{
  lua_getfield(L, t, key);
  uint32_t v = def;
  if (!lua_isnil(L, -1)) {
    const lua_Integer iv = luaL_checkinteger(L, -1);
    if (iv < 0 || static_cast<lua_Unsigned>(iv) > 4294967295u) {
      lua_pop(L, 1);
      luaL_error(L, "fxd: %s must be in 0..4294967295", key);
    }
    v = static_cast<uint32_t>(iv);
  }
  lua_pop(L, 1);
  return v;
}

double optNum(lua_State* L, int t, const char* key, double def)
{
  lua_getfield(L, t, key);
  double v = lua_isnil(L, -1) ? def : luaL_checknumber(L, -1);
  lua_pop(L, 1);
  if (!std::isfinite(v))
    luaL_error(L, "fxd: %s must be a finite number", key);
  return v;
}

bool inRange(int v, int lo, int hi) { return v >= lo && v <= hi; }

bool optBool(lua_State* L, int t, const char* key, bool def)
{
  lua_getfield(L, t, key);
  bool v = lua_isnil(L, -1) ? def : (lua_toboolean(L, -1) != 0);
  lua_pop(L, 1);
  return v;
}

std::string optStr(lua_State* L, int t, const char* key, const char* def)
{
  lua_getfield(L, t, key);
  std::string v = lua_isnil(L, -1) ? std::string(def) : std::string(luaL_checkstring(L, -1));
  lua_pop(L, 1);
  return v;
}

uint8_t hexByte(const char* s, size_t pos)
{
  auto nib = [](char c) -> int {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
  };
  const int hi = nib(s[pos]), lo = nib(s[pos + 1]);
  return hi < 0 || lo < 0 ? 0 : static_cast<uint8_t>((hi << 4) | lo);
}

fxd::Color optColor(lua_State* L, int t, const char* key, fxd::Color def)
{
  lua_getfield(L, t, key);
  fxd::Color c = def;
  if (lua_isstring(L, -1)) {
    std::string s = lua_tostring(L, -1);
    if (!s.empty() && s[0] == '#') s.erase(0, 1);
    if (s.size() == 3 || s.size() == 4) {
      std::string full;
      for (char ch : s) { full += ch; full += ch; }
      s = full;
    }
    const bool lenOk = s.size() == 6 || s.size() == 8;
    const bool hexOk = s.find_first_not_of("0123456789abcdefABCDEF") == std::string::npos;
    if (!lenOk || !hexOk) {
      lua_pop(L, 1);
      luaL_argerror(L, t, "color hex string must be #rgb, #rrggbb, or #rrggbbaa");
    }
    c.r = hexByte(s.c_str(), 0);
    c.g = hexByte(s.c_str(), 2);
    c.b = hexByte(s.c_str(), 4);
    c.a = s.size() == 8 ? hexByte(s.c_str(), 6) : 255;
  }
  else if (!lua_isnil(L, -1)) {
    if (!lua_istable(L, -1)) {
      lua_pop(L, 1);
      luaL_argerror(L, t, "color must be a hex string or a {r,g,b,a} table");
    }
    auto ch = [&](const char* shortK, const char* longK, uint8_t dv) -> uint8_t {
      lua_getfield(L, -1, shortK);
      if (lua_isnil(L, -1)) {
        lua_pop(L, 1);
        lua_getfield(L, -1, longK);
      }
      lua_Integer v = dv;
      if (!lua_isnil(L, -1)) {
        v = luaL_checkinteger(L, -1);
        if (v < 0 || v > 255) {
          lua_pop(L, 1);
          lua_pop(L, 1);
          luaL_error(L, "fxd: color channel %s must be an integer in 0..255", shortK);
        }
      }
      lua_pop(L, 1);
      return static_cast<uint8_t>(v);
    };
    c.r = ch("r", "red", c.r);
    c.g = ch("g", "green", c.g);
    c.b = ch("b", "blue", c.b);
    c.a = ch("a", "alpha", c.a);
  }
  lua_pop(L, 1);
  return c;
}

fxd::PixelBuf readRgbImage(lua_State* L, doc::Image* img, int& w, int& h)
{
  if (img->colorMode() != doc::ColorMode::RGB)
    luaL_error(L, "fxd expects an RGB image (convert colorMode to RGB first)");
  w = img->width();
  h = img->height();
  fxd::PixelBuf out(static_cast<size_t>(w) * h);
  for (int y = 0; y < h; ++y) {
    for (int x = 0; x < w; ++x) {
      const doc::color_t p = img->getPixel(x, y);
      out[static_cast<size_t>(y) * w + x] = fxd::Color{
        doc::rgba_getr(p), doc::rgba_getg(p), doc::rgba_getb(p), doc::rgba_geta(p)};
    }
  }
  return out;
}

void pushRgbaImage(lua_State* L, const fxd::PixelBuf& buf, int w, int h)
{
  doc::Image* img = doc::Image::create(doc::IMAGE_RGB, w, h);
  for (int y = 0; y < h; ++y) {
    for (int x = 0; x < w; ++x) {
      const fxd::Color& c = buf[static_cast<size_t>(y) * w + x];
      doc::put_pixel(img, x, y, doc::rgba(c.r, c.g, c.b, c.a));
    }
  }
  push_image(L, img);
}

void requireTable(lua_State* L, int idx, const char* what)
{
  if (!lua_istable(L, idx))
    luaL_error(L, "fxd %s expects a table options argument", what);
}

// game-fx (2027-01-02): optional custom ordered-dither threshold matrix.
// Accepted opts.ditherMap forms:
//   { w = N, h = M, values = { v1..vNM } }  (values in 0..1, row-major)
//   RGB Image                                (height = Rec.709 luminance 0..1)
// Missing/nil returns an invalid ThresholdMap (caller uses Bayer default).
fxd::ThresholdMap readDitherMapOpt(lua_State* L, int t, const char* fn)
{
  fxd::ThresholdMap m;
  if (!lua_istable(L, t)) return m;
  lua_getfield(L, t, "ditherMap");
  if (lua_isnil(L, -1)) {
    lua_pop(L, 1);
    return m;
  }
  if (lua_istable(L, -1)) {
    const int tblIdx = lua_gettop(L);
    m.w = optInt(L, tblIdx, "w", 0);
    m.h = optInt(L, tblIdx, "h", 0);
    if (m.w < 1 || m.h < 1 || m.w > 1024 || m.h > 1024) {
      lua_pop(L, 1);
      luaL_error(L, "%s: ditherMap w and h must be in 1..1024", fn);
      return m;
    }
    lua_getfield(L, tblIdx, "values");
    if (!lua_istable(L, -1)) {
      lua_pop(L, 2);
      luaL_error(L, "%s: ditherMap expects a values array of length w*h", fn);
      return m;
    }
    const lua_Integer n = lua_rawlen(L, -1);
    if (n != lua_Integer(m.w) * m.h) {
      lua_pop(L, 3);
      luaL_error(L, "%s: ditherMap values length (%d) must equal w*h (%d)",
                 fn, int(n), m.w * m.h);
      return m;
    }
    m.values.reserve(size_t(n));
    for (lua_Integer i = 1; i <= n; ++i) {
      lua_rawgeti(L, -1, i);
      const double v = luaL_checknumber(L, -1);
      lua_pop(L, 1);
      if (!std::isfinite(v) || v < 0.0 || v > 1.0) {
        lua_pop(L, 2);
        luaL_error(L, "%s: ditherMap values must be finite numbers in 0..1", fn);
        return m;
      }
      m.values.push_back(v);
    }
    lua_pop(L, 1); // values
    lua_pop(L, 1); // ditherMap table
    return m;
  }
  if (lua_isuserdata(L, -1)) {
    doc::Image* img = get_image_from_arg(L, lua_gettop(L));
    if (img->colorMode() != doc::ColorMode::RGB) {
      lua_pop(L, 1);
      luaL_error(L, "%s: ditherMap Image must be an RGB image", fn);
      return m;
    }
    m.w = img->width();
    m.h = img->height();
    m.values.reserve(size_t(m.w) * size_t(m.h));
    for (int y = 0; y < m.h; ++y) {
      for (int x = 0; x < m.w; ++x) {
        const doc::color_t p = img->getPixel(x, y);
        const double lum = (0.2126 * doc::rgba_getr(p) + 0.7152 * doc::rgba_getg(p) +
                            0.0722 * doc::rgba_getb(p)) / 255.0;
        m.values.push_back(lum);
      }
    }
    lua_pop(L, 1);
    return m;
  }
  lua_pop(L, 1);
  luaL_error(L, "%s: ditherMap must be a table { w, h, values } or an RGB Image", fn);
  return m;
}

int Fx_noise(lua_State* L)
{
  requireTable(L, 1, "noise");
  fxd::NoiseParams p;
  p.width = optInt(L, 1, "width", 64);
  p.height = optInt(L, 1, "height", p.width);
  const int scale = optInt(L, 1, "scale", 8);
  p.periodX = optInt(L, 1, "periodX", scale);
  p.periodY = optInt(L, 1, "periodY", scale);
  p.seed = optSeed(L, 1, "seed", 1);
  p.octaves = optInt(L, 1, "octaves", 1);
  p.gain = optNum(L, 1, "gain", 0.5);
  p.levelInMin = optNum(L, 1, "levelInMin", 0.0);
  p.levelInMax = optNum(L, 1, "levelInMax", 1.0);
  p.levelOutMin = optNum(L, 1, "levelOutMin", 0.0);
  p.levelOutMax = optNum(L, 1, "levelOutMax", 1.0);
  p.colorA = optColor(L, 1, "colorA", fxd::Color{0, 0, 0, 255});
  p.colorB = optColor(L, 1, "colorB", fxd::Color{255, 255, 255, 255});

  const std::string blend = optStr(L, 1, "blendMode", "add");
  if (blend == "add") p.blend = fxd::NoiseBlend::Add;
  else if (blend == "max") p.blend = fxd::NoiseBlend::Max;
  else if (blend == "min") p.blend = fxd::NoiseBlend::Min;
  else if (blend == "mul") p.blend = fxd::NoiseBlend::Mul;
  else return luaL_error(L, "fxd.noise: unknown blendMode '%s'", blend.c_str());

  if (p.width < 1 || p.width > 8192 || p.height < 1 || p.height > 8192)
    return luaL_error(L, "fxd.noise: width and height must be in 1..8192");
  if (!inRange(p.periodX, 1, 4096) || !inRange(p.periodY, 1, 4096))
    return luaL_error(L, "fxd.noise: periodX and periodY must be in 1..4096");
  if (!inRange(p.octaves, 1, 12))
    return luaL_error(L, "fxd.noise: octaves must be in 1..12");

  const fxd::PixelBuf out = fxd::noiseRgba(p);
  pushRgbaImage(L, out, p.width, p.height);
  return 1;
}

int Fx_displace(lua_State* L)
{
  const int srcIdx = 1, mapIdx = 2;
  doc::Image* srcImg = get_image_from_arg(L, srcIdx);
  doc::Image* mapImg = get_image_from_arg(L, mapIdx);
  int optIdx = 3;
  const bool hasOpts = lua_istable(L, 3);
  if (!hasOpts && !lua_isnoneornil(L, 3)) luaL_error(L, "fxd.displace opts must be a table");

  fxd::DisplaceParams p;
  if (hasOpts) {
    const std::string mode = optStr(L, optIdx, "mode", "linear");
    if (mode == "linear" || mode == "0") p.mode = fxd::DisplaceMode::Linear;
    else if (mode == "vector" || mode == "1") p.mode = fxd::DisplaceMode::Vector;
    else if (mode == "angle" || mode == "2") p.mode = fxd::DisplaceMode::Angle;
    else if (mode == "gradient" || mode == "3") p.mode = fxd::DisplaceMode::Gradient;
    else if (mode == "radial" || mode == "4") p.mode = fxd::DisplaceMode::Radial;
    else if (mode == "zoom" || mode == "5") p.mode = fxd::DisplaceMode::Zoom;
    else return luaL_error(L, "fxd.displace: unknown mode '%s'", mode.c_str());

    const double strength = optNum(L, optIdx, "strength", 16.0);
    p.strengthX = optNum(L, optIdx, "strengthX", strength);
    p.strengthY = optNum(L, optIdx, "strengthY", strength);
    p.mid = optNum(L, optIdx, "mid", 0.5);
    p.angleOffsetDeg = optNum(L, optIdx, "angleOffset", 0.0);
    p.centerX = optNum(L, optIdx, "centerX", 0.5);
    p.centerY = optNum(L, optIdx, "centerY", 0.5);
    p.wrap = optBool(L, optIdx, "wrap", true);
    p.nearest = optBool(L, optIdx, "nearest", true);
  }

  if (std::abs(p.strengthX) > 1e6 || std::abs(p.strengthY) > 1e6)
    return luaL_error(L, "fxd.displace: strengthX and strengthY must be in -1000000..1000000");

  int sw, sh, mw, mh;
  const fxd::PixelBuf src = readRgbImage(L, srcImg, sw, sh);
  const fxd::PixelBuf map = readRgbImage(L, mapImg, mw, mh);
  const fxd::PixelBuf out = fxd::displaceRgba(src, sw, sh, map, mw, mh, p);
  pushRgbaImage(L, out, sw, sh);
  return 1;
}

int Fx_quantize(lua_State* L)
{
  doc::Image* srcImg = get_image_from_arg(L, 1);
  const bool hasOpts = lua_istable(L, 2);
  if (!hasOpts && !lua_isnoneornil(L, 2)) luaL_error(L, "fxd.quantize opts must be a table");

  fxd::QuantizeParams p;
  if (hasOpts) {
    const std::string space = optStr(L, 2, "space", "rgb");
    if (space == "rgb") p.space = fxd::ColorSpace::Rgb;
    else if (space == "hsv") p.space = fxd::ColorSpace::Hsv;
    else if (space == "yiq") p.space = fxd::ColorSpace::Yiq;
    else if (space == "oklab") p.space = fxd::ColorSpace::OkLab;
    else return luaL_error(L, "fxd.quantize: unknown space '%s'", space.c_str());

    p.levels = optInt(L, 2, "levels", 16);
    p.levelsR = optInt(L, 2, "levelsR", 0);
    p.levelsG = optInt(L, 2, "levelsG", 0);
    p.levelsB = optInt(L, 2, "levelsB", 0);
    p.alphaStep = optInt(L, 2, "alphaStep", 0);
    p.bayerSize = optInt(L, 2, "bayerSize", 4);
    p.contrast = optNum(L, 2, "contrast", 0.0);
    p.invert = optBool(L, 2, "invert", false);
    p.ditherMap = readDitherMapOpt(L, 2, "fxd.quantize");
  }
  if (p.levels < 2 || p.levels > 256)
    return luaL_error(L, "fxd.quantize: levels must be in 2..256");
  if (!inRange(p.levelsR, 0, 256) || p.levelsR == 1 ||
      !inRange(p.levelsG, 0, 256) || p.levelsG == 1 ||
      !inRange(p.levelsB, 0, 256) || p.levelsB == 1)
    return luaL_error(L, "fxd.quantize: levelsR/G/B must be 0 or in 2..256");
  if (!inRange(p.alphaStep, 0, 256) || p.alphaStep == 1)
    return luaL_error(L, "fxd.quantize: alphaStep must be 0 or in 2..256");
  if (p.contrast < 0.0 || p.contrast > 1.0)
    return luaL_error(L, "fxd.quantize: contrast must be in 0..1");
  if (p.bayerSize != 2 && p.bayerSize != 4 && p.bayerSize != 8)
    return luaL_error(L, "fxd.quantize: bayerSize must be 2, 4, or 8");

  int sw, sh;
  const fxd::PixelBuf src = readRgbImage(L, srcImg, sw, sh);
  const fxd::PixelBuf out = fxd::quantizeRgba(src, sw, sh, p);
  pushRgbaImage(L, out, sw, sh);
  return 1;
}

int Fx_driver(lua_State* L)
{
  const std::string type = luaL_checkstring(L, 1);
  const bool hasOpts = lua_istable(L, 2);
  if (!hasOpts && !lua_isnoneornil(L, 2)) luaL_error(L, "fxd.driver opts must be a table");
  lua_Integer fi = luaL_checkinteger(L, 3), ti = luaL_checkinteger(L, 4);
  if (fi < INT_MIN || fi > INT_MAX || ti < 1 || ti > INT_MAX)
    return luaL_error(L, "fxd.driver: frame and totalFrames must be integers in int32 range with totalFrames >= 1");
  const int frame = static_cast<int>(fi);
  const int total = static_cast<int>(ti);

  const double base = hasOpts ? optNum(L, 2, "base", 0.0) : 0.0;
  const double amp = hasOpts ? optNum(L, 2, "amplitude", 1.0) : 1.0;
  const int cycles = hasOpts ? optInt(L, 2, "cycles", 1) : 1;
  const double phase = hasOpts ? optNum(L, 2, "phase", 0.0) : 0.0;
  const uint32_t seed = hasOpts ? optSeed(L, 2, "seed", 1) : 1;

  double v = 0.0;
  if (type == "sine")
    v = fxd::evalSine(base, amp, cycles, phase, frame, total);
  else if (type == "wiggle")
    v = fxd::evalPeriodicWiggle(base, amp, cycles, seed, frame, total);
  else
    return luaL_error(L, "fxd.driver: unknown type '%s' (expected sine or wiggle)", type.c_str());

  lua_pushnumber(L, v);
  return 1;
}

int Fx_cable(lua_State* L)
{
  requireTable(L, 1, "cable");
  const lua_Integer fi = luaL_checkinteger(L, 2), ti = luaL_checkinteger(L, 3);
  if (fi < INT_MIN || fi > INT_MAX || ti < 1 || ti > INT_MAX)
    return luaL_error(L, "fxd.cable: frame and totalFrames must be integers in int32 range with totalFrames >= 1");
  const int frame = static_cast<int>(fi);
  const int total = static_cast<int>(ti);

  fxd::CableParams p;
  p.width = optInt(L, 1, "width", 64);
  p.height = optInt(L, 1, "height", p.width);
  if (p.width < 1 || p.width > 8192 || p.height < 1 || p.height > 8192)
    return luaL_error(L, "fxd.cable: width and height must be in 1..8192");
  p.x0 = optNum(L, 1, "x0", p.width * 0.15);
  p.y0 = optNum(L, 1, "y0", p.height * 0.25);
  p.x1 = optNum(L, 1, "x1", p.width * 0.85);
  p.y1 = optNum(L, 1, "y1", p.y0);
  p.cables = optInt(L, 1, "cables", 1);
  if (!inRange(p.cables, 1, 64))
    return luaL_error(L, "fxd.cable: cables must be in 1..64");
  p.seed = optSeed(L, 1, "seed", 1);
  p.spread = optNum(L, 1, "spread", 0.0);
  p.sag = optNum(L, 1, "sag", p.width * 0.2);
  p.gravityAngleDeg = optNum(L, 1, "gravityAngle", 90.0);
  const std::string am = optStr(L, 1, "anchorMode", "both");
  if (am == "both") p.anchorMode = fxd::AnchorMode::Both;
  else if (am == "start") p.anchorMode = fxd::AnchorMode::Start;
  else return luaL_error(L, "fxd.cable: anchorMode must be 'both' or 'start'");
  p.swing = optNum(L, 1, "swing", 4.0);
  p.cycles = optInt(L, 1, "cycles", 1);
  p.phase = optNum(L, 1, "phase", 0.0);
  p.segments = optInt(L, 1, "segments", 32);
  if (!inRange(p.segments, 2, 1024))
    return luaL_error(L, "fxd.cable: segments must be in 2..1024");
  p.thickness = optNum(L, 1, "thickness", 2.0);
  p.thicknessEnd = optNum(L, 1, "thicknessEnd", -1.0);
  if (p.thickness < 0.25 || p.thickness > 256.0 ||
      (p.thicknessEnd >= 0.0 && (p.thicknessEnd < 0.25 || p.thicknessEnd > 256.0)))
    return luaL_error(L, "fxd.cable: thickness and thicknessEnd must be in 0.25..256 (thicknessEnd < 0 uses thickness)");
  p.color = optColor(L, 1, "color", fxd::Color{255, 255, 255, 255});
  p.outlineColor = optColor(L, 1, "outlineColor", fxd::Color{0, 0, 0, 255});
  p.outline = optBool(L, 1, "outline", false);

  const fxd::PixelBuf out = fxd::cableFrameRgba(p, frame, total);
  pushRgbaImage(L, out, p.width, p.height);
  return 1;
}

// alpha-weighted by default so transparent pixels cannot darken edges.
int Fx_pixelate(lua_State* L)
{
  doc::Image* srcImg = get_image_from_arg(L, 1);
  const bool hasOpts = lua_istable(L, 2);
  if (!hasOpts && !lua_isnoneornil(L, 2)) luaL_error(L, "fxd.pixelate opts must be a table");

  fxd::PixelateParams p;
  if (hasOpts) {
    p.gw = optInt(L, 2, "gw", 32);
    p.gh = optInt(L, 2, "gh", 32);
    const std::string algo = optStr(L, 2, "algo", "box");
    if (algo == "box") p.algorithm = fxd::PixelateAlgorithm::Box;
    else if (algo == "nearest") p.algorithm = fxd::PixelateAlgorithm::Nearest;
    else if (algo == "kcentroid") p.algorithm = fxd::PixelateAlgorithm::KCentroid;
    else if (algo == "mode") p.algorithm = fxd::PixelateAlgorithm::Mode;
    else if (algo == "median") p.algorithm = fxd::PixelateAlgorithm::Median;
    else return luaL_error(L, "fxd.pixelate: unknown algo '%s' (expected box, nearest, kcentroid, mode, or median)", algo.c_str());
  }
  if (p.gw < 1 || p.gw > 8192 || p.gh < 1 || p.gh > 8192)
    return luaL_error(L, "fxd.pixelate: gw and gh must be in 1..8192");

  int sw, sh;
  const fxd::PixelBuf src = readRgbImage(L, srcImg, sw, sh);
  const fxd::PixelBuf out = fxd::pixelateRgba(src, sw, sh, p);
  pushRgbaImage(L, out, p.gw, p.gh);
  return 1;
}

// game-fx (2027-01-02, Commit A): connected-component speckle cleanup.
// fxd.despeckle(image, opts) -> new same-size RGBA Image. Only existing source
// colors are emitted; alpha==0 source pixels are never overwritten.
int Fx_despeckle(lua_State* L)
{
  doc::Image* srcImg = get_image_from_arg(L, 1);
  int w, h;
  const fxd::PixelBuf src = readRgbImage(L, srcImg, w, h);

  fxd::DespeckleParams p;
  if (lua_istable(L, 2)) {
    p.minArea = optInt(L, 2, "minArea", optInt(L, 2, "min_area", 2));
    p.connectivity8 = optBool(L, 2, "connectivity8", false);
    lua_getfield(L, 2, "connectivity");
    if (!lua_isnil(L, -1)) {
      const std::string conn = luaL_checkstring(L, -1);
      if (conn != "4" && conn != "8") {
        lua_pop(L, 1);
        return luaL_error(L, "fxd.despeckle: connectivity must be 4 or 8 (or use connectivity8 bool)");
      }
      p.connectivity8 = (conn == "8");
    }
    lua_pop(L, 1);
    p.keepSharpCorners = optBool(L, 2, "keepSharpCorners", true);
    p.eraseOrphans = optBool(L, 2, "eraseOrphans", true);
  }
  else if (!lua_isnoneornil(L, 2)) {
    return luaL_error(L, "fxd.despeckle: opts must be a table");
  }
  if (p.minArea < 1 || p.minArea > 4096)
    return luaL_error(L, "fxd.despeckle: minArea must be in 1..4096");

  const fxd::PixelBuf out = fxd::despeckleRgba(src, w, h, p);
  pushRgbaImage(L, out, w, h);
  return 1;
}

// fxd.rotsprite(src, angleDeg, opts) / fxd.rotate_shear / fxd.rotate_nearest
// -> new RGB Image. angleDeg positive = clockwise on screen; opts.expand
// (default false) expands to the rotated bounding box. Zero blended colors.
int runRotationOp(lua_State* L, int kind)
{
  const char* fn = kind == 0 ? "fxd.rotsprite" : (kind == 1 ? "fxd.rotate_shear" : "fxd.rotate_nearest");
  doc::Image* srcImg = get_image_from_arg(L, 1);
  int w, h;
  const fxd::PixelBuf src = readRgbImage(L, srcImg, w, h);
  const double angleDeg = luaL_checknumber(L, 2);
  if (!std::isfinite(angleDeg) || std::fabs(angleDeg) > 1e7)
    return luaL_error(L, "%s: angleDeg must be finite and within +/-1e7", fn);
  bool expand = false;
  if (lua_istable(L, 3)) {
    expand = optBool(L, 3, "expand", false);
  }
  else if (!lua_isnoneornil(L, 3)) {
    return luaL_error(L, "%s: opts must be a table or omitted", fn);
  }
  fxd::PixelBuf out;
  if (kind == 0) out = fxd::rotateRotspriteRgba(src, w, h, angleDeg, expand);
  else if (kind == 1) out = fxd::rotateShearRgba(src, w, h, angleDeg, expand);
  else out = fxd::rotateNearestRgba(src, w, h, angleDeg, expand);
  int outW = w, outH = h;
  fxd::rotOutputSize(w, h, angleDeg, expand, outW, outH);
  if (out.size() != size_t(outW) * size_t(outH))
    return luaL_error(L, "%s: internal rotation buffer size mismatch", fn);
  pushRgbaImage(L, out, outW, outH);
  return 1;
}

int Fx_rotsprite(lua_State* L)     { return runRotationOp(L, 0); }
int Fx_rotateShear(lua_State* L)    { return runRotationOp(L, 1); }
int Fx_rotateNearest(lua_State* L) { return runRotationOp(L, 2); }

// game-fx (2026-12-24): error-diffusion dithering to an exact palette.
// fxd.errdiffuse(image, palette, opts) where palette is an array of
// Aseprite packed RGBA integers as returned by app.pixelColor.rgba(r,g,b,a)
// or palette:getColor(i) (low byte R, i.e. hex 0xAABBGGRR), and
// opts = { kernel = "fs"|"jjn"|"atkinson", noserpentine = bool }.
int Fx_errdiffuse(lua_State* L)
{
  doc::Image* srcImg = get_image_from_arg(L, 1);
  int w, h;
  const fxd::PixelBuf src = readRgbImage(L, srcImg, w, h);

  std::vector<fxd::Color> palette;
  if (lua_istable(L, 2)) {
    for (lua_Integer i = 1;; ++i) {
      lua_rawgeti(L, 2, i);
      if (lua_isnil(L, -1)) {
        lua_pop(L, 1);
        break;
      }
      if (!lua_isinteger(L, -1)) {
        lua_pop(L, 1);
        return luaL_error(L,
                          "fxd.errdiffuse: palette entries must be 0xRRGGBBAA integers (entry %d)",
                          int(i));
      }
      const lua_Integer iv = luaL_checkinteger(L, -1);
      if (iv < 0 || static_cast<lua_Unsigned>(iv) > 4294967295u) {
        lua_pop(L, 1);
        return luaL_error(L, "fxd.errdiffuse: palette entries must be in 0..4294967295");
      }
      const uint32_t v = static_cast<uint32_t>(iv);
      palette.push_back(fxd::Color{ uint8_t(v & 0xff), uint8_t((v >> 8) & 0xff),
                                    uint8_t((v >> 16) & 0xff), uint8_t((v >> 24) & 0xff) });
      lua_pop(L, 1);
    }
  }
  if (palette.empty())
    return luaL_error(L, "fxd.errdiffuse: palette must not be empty");
  if (palette.size() > 1024)
    return luaL_error(L, "fxd.errdiffuse: palette must hold at most 1024 entries");

  fxd::DiffusionKernel kernel = fxd::DiffusionKernel::FloydSteinberg;
  bool serpentine = true;
  if (lua_istable(L, 3)) {
    const std::string k = optStr(L, 3, "kernel", "fs");
    if (k == "fs") kernel = fxd::DiffusionKernel::FloydSteinberg;
    else if (k == "jjn") kernel = fxd::DiffusionKernel::JarvisJudiceNinke;
    else if (k == "atkinson") kernel = fxd::DiffusionKernel::Atkinson;
    else if (k == "stucki") kernel = fxd::DiffusionKernel::Stucki;
    else if (k == "burkes") kernel = fxd::DiffusionKernel::Burkes;
    else if (k == "sierra") kernel = fxd::DiffusionKernel::Sierra;
    else return luaL_error(L, "fxd.errdiffuse: unknown kernel '%s' (expected fs, jjn, atkinson, stucki, burkes, or sierra)", k.c_str());
    serpentine = optBool(L, 3, "serpentine", true) && !optBool(L, 3, "noserpentine", false);
  }

  const fxd::PixelBuf out = fxd::errorDiffuseRgba(src, w, h, palette, kernel, serpentine);
  pushRgbaImage(L, out, w, h);
  return 1;
}

// game-fx (2027-01-02): luminance -> color ramp mapping. Competitive gap fill:
// Aseprite core has no gradient map (community extension GradientSprite only),
// see aseprite-docs/competitor-research.md. fxd.gradient_map(image, stops, opts)
// where stops is an array of { pos = 0..1, color = packed RGBA int }
// (0xAABBGGRR, low byte R, same convention as errdiffuse), and opts =
// { space = "luma"|"oklab"|"value", interp = "oklab"|"rgb",
//   alphaMode = "keep"|"opaque"|"multiply", gamma = 0.01..100,
//   dither = bool, bayerSize = 2|4|8 }.
int Fx_gradientmap(lua_State* L)
{
  doc::Image* srcImg = get_image_from_arg(L, 1);
  std::vector<fxd::GradientStop> stops;
  if (lua_istable(L, 2)) {
    for (lua_Integer i = 1;; ++i) {
      lua_rawgeti(L, 2, i);
      if (lua_isnil(L, -1)) {
        lua_pop(L, 1);
        break;
      }
      if (!lua_istable(L, -1)) {
        lua_pop(L, 1);
        return luaL_error(L, "fxd.gradient_map: stop %d must be a table { pos, color }", int(i));
      }
      fxd::GradientStop st;
      st.pos = optNum(L, -1, "pos", 0.0);
      if (st.pos < 0.0 || st.pos > 1.0) {
        lua_pop(L, 1);
        return luaL_error(L, "fxd.gradient_map: stop %d pos must be in 0..1", int(i));
      }
      lua_getfield(L, -1, "color");
      if (!lua_isinteger(L, -1)) {
        lua_pop(L, 2);
        return luaL_error(L,
                          "fxd.gradient_map: stop %d color must be a 0xRRGGBBAA integer"
                          " (low byte R, i.e. app.pixelColor.rgba(r,g,b,a))",
                          int(i));
      }
      const lua_Integer iv = luaL_checkinteger(L, -1);
      lua_pop(L, 1);
      if (iv < 0 || static_cast<lua_Unsigned>(iv) > 4294967295u) {
        lua_pop(L, 1);
        return luaL_error(L, "fxd.gradient_map: stop %d color must be in 0..4294967295", int(i));
      }
      const uint32_t v = static_cast<uint32_t>(iv);
      st.color = fxd::Color{ uint8_t(v & 0xff), uint8_t((v >> 8) & 0xff),
                             uint8_t((v >> 16) & 0xff), uint8_t((v >> 24) & 0xff) };
      lua_pop(L, 1);
      stops.push_back(st);
    }
  }
  if (stops.size() > 1024)
    return luaL_error(L, "fxd.gradient_map: ramp must hold at most 1024 stops");

  fxd::GradientMapParams p;
  if (lua_istable(L, 3)) {
    const std::string space = optStr(L, 3, "space", "luma");
    if (space == "luma") p.space = fxd::GradientMapSpace::Luminance;
    else if (space == "oklab") p.space = fxd::GradientMapSpace::OkLabL;
    else if (space == "value") p.space = fxd::GradientMapSpace::Value;
    else return luaL_error(L, "fxd.gradient_map: unknown space '%s' (expected luma, oklab, or value)", space.c_str());

    const std::string interp = optStr(L, 3, "interp", "oklab");
    if (interp == "oklab") p.interp = fxd::GradientMapInterp::OkLab;
    else if (interp == "rgb") p.interp = fxd::GradientMapInterp::Rgb;
    else return luaL_error(L, "fxd.gradient_map: unknown interp '%s' (expected oklab or rgb)", interp.c_str());

    const std::string am = optStr(L, 3, "alphaMode", "keep");
    if (am == "keep") p.alphaMode = fxd::GradientMapAlpha::Keep;
    else if (am == "opaque") p.alphaMode = fxd::GradientMapAlpha::Opaque;
    else if (am == "multiply") p.alphaMode = fxd::GradientMapAlpha::Multiply;
    else return luaL_error(L, "fxd.gradient_map: unknown alphaMode '%s' (expected keep, opaque, or multiply)", am.c_str());

    p.gamma = optNum(L, 3, "gamma", 1.0);
    p.dither = optBool(L, 3, "dither", false);
    p.bayerSize = optInt(L, 3, "bayerSize", 4);
  }
  if (p.gamma < 0.01 || p.gamma > 100.0)
    return luaL_error(L, "fxd.gradient_map: gamma must be in 0.01..100");
  if (p.bayerSize != 2 && p.bayerSize != 4 && p.bayerSize != 8)
    return luaL_error(L, "fxd.gradient_map: bayerSize must be 2, 4, or 8");

  p.ditherMap = readDitherMapOpt(L, 3, "fxd.gradient_map");

  int w, h;
  const fxd::PixelBuf src = readRgbImage(L, srcImg, w, h);
  const fxd::PixelBuf out = fxd::gradientMapRgba(src, w, h, stops, p);
  pushRgbaImage(L, out, w, h);
  return 1;
}

// game-fx (2027-01-01): shared rule-table parser (fxd.autotile + godot export).
std::vector<fxd::AutoTileRule> readAutoTileRules(lua_State* L, int t,
                                                 const char* fn)
{
  std::vector<fxd::AutoTileRule> rules;
  const lua_Integer nr = lua_rawlen(L, t);
  rules.reserve(size_t(nr));
  for (lua_Integer i = 1; i <= nr; ++i) {
    lua_rawgeti(L, t, i);
    if (!lua_istable(L, -1)) {
      lua_pop(L, 1);
      luaL_error(L, "%s: rules[%d] must be a table", fn, int(i));
      return rules; // unreachable after luaL_error
    }
    fxd::AutoTileRule r;
    r.pw = optInt(L, -1, "pw", 3);
    r.ph = optInt(L, -1, "ph", 3);
    r.matchValue = optInt(L, -1, "matchValue", 1);
    r.outValue = optInt(L, -1, "outValue", 1);
    r.chance = optNum(L, -1, "chance", 1.0);
    r.checker = optInt(L, -1, "checker", 0);
    r.modX = optInt(L, -1, "modX", 1);
    r.modY = optInt(L, -1, "modY", 1);
    r.modOffsetX = optInt(L, -1, "modOffsetX", 0);
    r.modOffsetY = optInt(L, -1, "modOffsetY", 0);
    r.groupId = optInt(L, -1, "groupId", 0);
    if (r.chance < 0.0 || r.chance > 1.0) {
      lua_pop(L, 1);
      luaL_error(L, "%s: chance must be in 0..1", fn);
      return rules;
    }
    if (r.pw < 1 || r.pw > 31 || r.ph < 1 || r.ph > 31 ||
        int64_t(r.pw) * r.ph > 961) {
      lua_pop(L, 1);
      luaL_error(L, "%s: pw and ph must be in 1..31 (pattern at most 31x31)", fn);
      return rules;
    }
    lua_getfield(L, -1, "pattern");
    if (lua_istable(L, -1)) {
      const lua_Integer np = lua_rawlen(L, -1);
      if (np != lua_Integer(r.pw) * r.ph) {
        lua_pop(L, 2);
        luaL_error(L, "%s: rules[%d] pattern length (%d) must equal pw*ph (%d)",
                   fn, int(i), int(np), r.pw * r.ph);
        return rules;
      }
      r.pattern.reserve(size_t(np));
      for (lua_Integer j = 1; j <= np; ++j) {
        lua_rawgeti(L, -1, j);
        r.pattern.push_back(int(luaL_optinteger(L, -1, 0)));
        lua_pop(L, 1);
      }
    } else {
      // Rule without a pattern: default wildcard 3x3 ring (center gate only).
      r.pattern.assign(9, 0);
      r.pw = 3;
      r.ph = 3;
    }
    lua_pop(L, 1);
    rules.push_back(r); // game-fx: B8 lesson - push only after every field is read
    lua_pop(L, 1);
  }
  return rules;
}

// game-fx (2026-12-25): IntGrid auto-tile rule engine binding.
// fxd.autotile(grid, rules, seed) ->
//   grid  = { w=, h=, cells={...} }          (0 = empty)
//   rules = array of { matchValue=, outValue=, pattern={...}, pw=, ph=,
//                      chance=, checker=, modX=, modY=, modOffsetX=, modOffsetY= }
// returns the painted IntGrid cells as an array.
int Fx_autotile(lua_State* L)
{
  luaL_checktype(L, 1, LUA_TTABLE);
  luaL_checktype(L, 2, LUA_TTABLE);
  fxd::IntGrid g;
  g.w = optInt(L, 1, "w", 0);
  g.h = optInt(L, 1, "h", 0);
  g.outsideValue = optInt(L, 1, "outsideValue", 0);
  if (lua_istable(L, 4))
    g.outsideValue = optInt(L, 4, "outsideValue", g.outsideValue);
  if (g.w < 1 || g.w > 8192 || g.h < 1 || g.h > 8192)
    return luaL_error(L, "fxd.autotile: w and h must be in 1..8192");
  if (int64_t(g.w) * int64_t(g.h) > (1 << 22))
    return luaL_error(L, "fxd.autotile: w*h must be at most %d cells", (1 << 22));
  lua_getfield(L, 1, "cells");
  if (!lua_istable(L, -1)) {
    lua_pop(L, 1);
    return luaL_error(L, "fxd.autotile: grid expects a cells array");
  }
  {
    const lua_Integer n = lua_rawlen(L, -1);
    if (n != lua_Integer(g.w) * lua_Integer(g.h))
      return luaL_error(L,
                        "fxd.autotile: cells length (%d) must equal w*h (%d)",
                        int(n), g.w * g.h);
    g.cells.reserve(size_t(n));
    for (lua_Integer i = 1; i <= n; ++i) {
      lua_rawgeti(L, -1, i);
      g.cells.push_back(int(luaL_optinteger(L, -1, 0)));
      lua_pop(L, 1);
    }
  }
  lua_pop(L, 1);

  std::vector<fxd::AutoTileRule> rules = readAutoTileRules(L, 2, "fxd.autotile");

  // arg 3 is a plain number (seed), not a table - read positionally.
  uint32_t seed = 1;
  if (!lua_isnoneornil(L, 3)) {
    const lua_Integer iv = luaL_checkinteger(L, 3);
    if (iv < 0 || static_cast<lua_Unsigned>(iv) > 4294967295u)
      return luaL_error(L, "fxd.autotile: seed must be in 0..4294967295");
    seed = static_cast<uint32_t>(iv);
  }
  const std::vector<int> out = fxd::autotileApply(g, rules, seed);

  lua_newtable(L);
  for (size_t i = 0; i < out.size(); ++i) {
    lua_pushinteger(L, out[i]);
    lua_rawseti(L, -2, lua_Integer(i + 1));
  }
  return 1;
}

// game-fx (2027-01-01): fxd.autotile_godot(rules, opts?) -> result table
// Exports autotile rules as a Godot 4 TileSet with terrain peering bits.
//   opts = { texture="res://tiles.png", tileW=16, tileH=16, columns=8,
//            margin=0, separation=0, terrainNames={"Grass", ...} }
// result = { tres = "...", warnings = {...},
//            tiles = { { outValue=, x=, y=, terrain=, bits={top_side=..., ...} } } }
// bits only contains written peering bits (wildcards are omitted).
int Fx_autotile_godot(lua_State* L)
{
  luaL_checktype(L, 1, LUA_TTABLE);
  const std::vector<fxd::AutoTileRule> rules =
      readAutoTileRules(L, 1, "fxd.autotile_godot");

  fxd::GodotTerrainOptions o;
  if (lua_istable(L, 2)) {
    lua_getfield(L, 2, "texture");
    if (lua_isstring(L, -1)) o.texture = lua_tostring(L, -1);
    lua_pop(L, 1);
    o.tileWidth = optInt(L, 2, "tileW", o.tileWidth);
    o.tileHeight = optInt(L, 2, "tileH", o.tileHeight);
    o.columns = optInt(L, 2, "columns", o.columns);
    o.margin = optInt(L, 2, "margin", o.margin);
    o.separation = optInt(L, 2, "separation", o.separation);
    lua_getfield(L, 2, "terrainNames");
    if (lua_istable(L, -1)) {
      const lua_Integer n = lua_rawlen(L, -1);
      for (lua_Integer i = 1; i <= n; ++i) {
        lua_rawgeti(L, -1, i);
        o.terrainNames.push_back(lua_isstring(L, -1) ? lua_tostring(L, -1) : "");
        lua_pop(L, 1);
      }
    }
    lua_pop(L, 1);
    // game-fx (2027-01-01): physics + custom data.
    lua_getfield(L, 2, "collision");
    o.collision = lua_toboolean(L, -1) != 0;
    lua_pop(L, 1);
    lua_getfield(L, 2, "oneWay");
    o.oneWay = lua_toboolean(L, -1) != 0;
    lua_pop(L, 1);
    o.oneWayMargin = optNum(L, 2, "oneWayMargin", o.oneWayMargin);
    o.collisionLayer = optInt(L, 2, "collisionLayer", o.collisionLayer);
    o.collisionMask = optInt(L, 2, "collisionMask", o.collisionMask);
    lua_getfield(L, 2, "customData");
    if (lua_istable(L, -1)) {
      const lua_Integer nl = lua_rawlen(L, -1);
      for (lua_Integer li = 1; li <= nl; ++li) {
        lua_rawgeti(L, -1, li);
        if (lua_istable(L, -1)) {
          fxd::GodotCustomDataLayer layer;
          lua_getfield(L, -1, "name");
          if (lua_isstring(L, -1)) layer.name = lua_tostring(L, -1);
          lua_pop(L, 1);
          lua_getfield(L, -1, "type");
          const std::string ts = lua_isstring(L, -1) ? lua_tostring(L, -1) : "int";
          lua_pop(L, 1);
          if (ts == "int") layer.type = fxd::GodotCustomDataType::Int;
          else if (ts == "bool") layer.type = fxd::GodotCustomDataType::Bool;
          else if (ts == "float") layer.type = fxd::GodotCustomDataType::Float;
          else if (ts == "string") layer.type = fxd::GodotCustomDataType::String;
          else if (ts == "color") layer.type = fxd::GodotCustomDataType::Color;
          else if (ts == "vector2i") layer.type = fxd::GodotCustomDataType::Vector2i;
          else {
            lua_pop(L, 2);
            luaL_error(L, "fxd.autotile_godot: customData[%d].type must be int, bool, float, string, color or vector2i", int(li));
            return 0;
          }
          lua_getfield(L, -1, "values");
          if (lua_istable(L, -1)) {
            lua_pushnil(L);
            while (lua_next(L, -2) != 0) {
              if (lua_type(L, -2) == LUA_TNUMBER) {
                const int outV = int(lua_tointeger(L, -2));
                std::string lit;
                if (lua_isboolean(L, -1)) lit = lua_toboolean(L, -1) ? "true" : "false";
                else if (lua_isstring(L, -1) || lua_isnumber(L, -1)) lit = lua_tostring(L, -1);
                layer.values.push_back(std::make_pair(outV, lit));
              }
              lua_pop(L, 1);
            }
          }
          lua_pop(L, 1);
          lua_getfield(L, -1, "default");
          if (!lua_isnil(L, -1)) {
            layer.hasDefault = true;
            if (lua_isboolean(L, -1)) layer.defaultValue = lua_toboolean(L, -1) ? "true" : "false";
            else if (lua_isstring(L, -1) || lua_isnumber(L, -1)) layer.defaultValue = lua_tostring(L, -1);
          }
          lua_pop(L, 1);
          std::sort(layer.values.begin(), layer.values.end(),
                    [](const std::pair<int, std::string>& a, const std::pair<int, std::string>& b) {
                      return a.first < b.first;
                    });
          o.customData.push_back(layer);
        }
        lua_pop(L, 1);
      }
    }
    lua_pop(L, 1);
  }
  if (o.tileWidth < 1 || o.tileHeight < 1)
    return luaL_error(L, "fxd.autotile_godot: tileW and tileH must be >= 1");
  if (o.columns < 1)
    return luaL_error(L, "fxd.autotile_godot: columns must be >= 1");
  if (o.margin < 0 || o.separation < 0)
    return luaL_error(L, "fxd.autotile_godot: margin and separation must be >= 0");

  const fxd::GodotTerrainResult res = fxd::autotileToGodotTerrain(rules, o);
  const std::string tres = fxd::renderGodotTres(res, o);

  lua_newtable(L);
  lua_pushlstring(L, tres.data(), tres.size());
  lua_setfield(L, -2, "tres");

  lua_newtable(L);
  for (size_t i = 0; i < res.warnings.size(); ++i) {
    lua_pushlstring(L, res.warnings[i].data(), res.warnings[i].size());
    lua_rawseti(L, -2, lua_Integer(i + 1));
  }
  lua_setfield(L, -2, "warnings");

  lua_newtable(L);
  for (size_t i = 0; i < res.tiles.size(); ++i) {
    const fxd::GodotTerrainTile& tile = res.tiles[i];
    lua_newtable(L);
    lua_pushinteger(L, tile.outValue);
    lua_setfield(L, -2, "outValue");
    lua_pushinteger(L, tile.ax);
    lua_setfield(L, -2, "x");
    lua_pushinteger(L, tile.ay);
    lua_setfield(L, -2, "y");
    lua_pushinteger(L, tile.terrain);
    lua_setfield(L, -2, "terrain");
    lua_newtable(L);
    for (int d = 0; d < 8; ++d) {
      if (tile.bits[d] == fxd::kGodotPeeringUnset) continue;
      lua_pushinteger(L, tile.bits[d]);
      lua_setfield(L, -2, fxd::kGodotPeeringKeys[d]);
    }
    lua_setfield(L, -2, "bits");
    lua_rawseti(L, -2, lua_Integer(i + 1));
  }
  lua_setfield(L, -2, "tiles");
  return 1;
}

// game-fx (2027-01-01): fxd.autotile_ldtk(rules, opts?) -> result table
// Exports autotile rules as LDtk 1.5.3 AutoRuleDef JSON (and optionally a
// full .ldtk project skeleton).
//   opts = { groupName="Rules", groupUid=1, firstRuleUid=1,
//            project=false, identifier="AsepriteExport",
//            levelIdentifier="Level_0", layerIdentifier="AutoLayer",
//            tilesetIdentifier="Tiles", tilesetRelPath="tiles.png",
//            gridSize=16, tilesetUid=1, layerUid=2, levelUid=1,
//            columns=8, rows=8, levelW=16, levelH=16,
//            intGrid={...} (levelW*levelH cells), intGridNames={"Grass",...} }
// result = { rules = "<JSON array>", count = n, warnings = {...},
//            project = "<full .ldtk JSON>" }  -- project only when opts.project
int Fx_autotile_ldtk(lua_State* L)
{
  luaL_checktype(L, 1, LUA_TTABLE);
  const std::vector<fxd::AutoTileRule> rules =
      readAutoTileRules(L, 1, "fxd.autotile_ldtk");

  fxd::LdtkExportOptions o;
  if (lua_istable(L, 2)) {
    o.groupName = optStr(L, 2, "groupName", o.groupName.c_str());
    o.groupUid = optInt(L, 2, "groupUid", o.groupUid);
    o.firstRuleUid = optInt(L, 2, "firstRuleUid", o.firstRuleUid);
    lua_getfield(L, 2, "project");
    o.project = lua_toboolean(L, -1) != 0;
    lua_pop(L, 1);
    o.identifier = optStr(L, 2, "identifier", o.identifier.c_str());
    o.levelIdentifier = optStr(L, 2, "levelIdentifier", o.levelIdentifier.c_str());
    o.layerIdentifier = optStr(L, 2, "layerIdentifier", o.layerIdentifier.c_str());
    o.tilesetIdentifier = optStr(L, 2, "tilesetIdentifier", o.tilesetIdentifier.c_str());
    o.tilesetRelPath = optStr(L, 2, "tilesetRelPath", o.tilesetRelPath.c_str());
    o.gridSize = optInt(L, 2, "gridSize", o.gridSize);
    o.tilesetUid = optInt(L, 2, "tilesetUid", o.tilesetUid);
    o.layerUid = optInt(L, 2, "layerUid", o.layerUid);
    o.levelUid = optInt(L, 2, "levelUid", o.levelUid);
    o.columns = optInt(L, 2, "columns", o.columns);
    o.rows = optInt(L, 2, "rows", o.rows);
    o.levelW = optInt(L, 2, "levelW", o.levelW);
    o.levelH = optInt(L, 2, "levelH", o.levelH);
    lua_getfield(L, 2, "intGrid");
    if (lua_istable(L, -1)) {
      const lua_Integer n = lua_rawlen(L, -1);
      o.intGrid.reserve(size_t(n));
      for (lua_Integer i = 1; i <= n; ++i) {
        lua_rawgeti(L, -1, i);
        o.intGrid.push_back(int(luaL_optinteger(L, -1, 0)));
        lua_pop(L, 1);
      }
    }
    lua_pop(L, 1);
    lua_getfield(L, 2, "intGridNames");
    if (lua_istable(L, -1)) {
      const lua_Integer n = lua_rawlen(L, -1);
      for (lua_Integer i = 1; i <= n; ++i) {
        lua_rawgeti(L, -1, i);
        o.intGridNames.push_back(lua_isstring(L, -1) ? lua_tostring(L, -1) : "");
        lua_pop(L, 1);
      }
    }
    lua_pop(L, 1);
  }
  if (o.gridSize < 1 || o.columns < 1 || o.rows < 1 || o.levelW < 1 || o.levelH < 1)
    return luaL_error(L, "fxd.autotile_ldtk: gridSize, columns, rows, levelW and levelH must be >= 1");
  if (o.groupUid < 1 || o.firstRuleUid < 1 || o.tilesetUid < 1 || o.layerUid < 1 || o.levelUid < 1)
    return luaL_error(L, "fxd.autotile_ldtk: uid values must be >= 1");

  const fxd::LdtkExportResult res = fxd::autotileToLdtk(rules, o);

  lua_newtable(L);
  lua_pushlstring(L, res.rulesJson.data(), res.rulesJson.size());
  lua_setfield(L, -2, "rules");
  lua_pushinteger(L, res.ruleCount);
  lua_setfield(L, -2, "count");
  lua_newtable(L);
  for (size_t i = 0; i < res.warnings.size(); ++i) {
    lua_pushlstring(L, res.warnings[i].data(), res.warnings[i].size());
    lua_rawseti(L, -2, lua_Integer(i + 1));
  }
  lua_setfield(L, -2, "warnings");
  if (o.project) {
    lua_pushlstring(L, res.projectJson.data(), res.projectJson.size());
    lua_setfield(L, -2, "project");
  }
  return 1;
}

// game-fx (2027-01-01): fxd.godot_sprites(opts) -> { tres = "..." }
// Godot 4 SpriteFrames .tres (kernel port of the TS buildGodotTres).
//   opts = { sheet="sheet.png",
//            rects = { {x=, y=, w=, h=}, ... },
//            anims = { { name="walk", frames={1, 2}, durations={100, 150},
//                        loop=true }, ... } }
// frames are 1-based indices into rects (converted to 0-based AtlasTexture ids
// AtlasTexture_<rectIndex>, same as the TS builder). durations default to 100
// ms per frame when omitted; loop defaults to true.
int Fx_godot_sprites(lua_State* L)
{
  luaL_checktype(L, 1, LUA_TTABLE);
  fxd::GodotSpriteFramesOptions o;
  o.sheet = optStr(L, 1, "sheet", o.sheet.c_str());

  lua_getfield(L, 1, "rects");
  if (lua_istable(L, -1)) {
    const lua_Integer n = lua_rawlen(L, -1);
    for (lua_Integer i = 1; i <= n; ++i) {
      lua_rawgeti(L, -1, i);
      if (!lua_istable(L, -1)) {
        lua_pop(L, 2);
        return luaL_error(L, "fxd.godot_sprites: rects[%d] must be a table", int(i));
      }
      fxd::GodotRect r;
      r.x = optInt(L, -1, "x", 0);
      r.y = optInt(L, -1, "y", 0);
      r.w = optInt(L, -1, "w", 0);
      r.h = optInt(L, -1, "h", 0);
      lua_pop(L, 1);
      o.rects.push_back(r);
    }
  }
  lua_pop(L, 1);

  lua_getfield(L, 1, "anims");
  if (lua_istable(L, -1)) {
    const lua_Integer na = lua_rawlen(L, -1);
    for (lua_Integer ai = 1; ai <= na; ++ai) {
      lua_rawgeti(L, -1, ai);
      if (!lua_istable(L, -1)) {
        lua_pop(L, 2);
        return luaL_error(L, "fxd.godot_sprites: anims[%d] must be a table", int(ai));
      }
      fxd::GodotAnimation a;
      a.name = optStr(L, -1, "name", "default");
      lua_getfield(L, -1, "loop");
      a.loop = lua_isnil(L, -1) ? true : (lua_toboolean(L, -1) != 0);
      lua_pop(L, 1);
      lua_getfield(L, -1, "frames");
      if (lua_istable(L, -1)) {
        const lua_Integer nf = lua_rawlen(L, -1);
        for (lua_Integer k = 1; k <= nf; ++k) {
          lua_rawgeti(L, -1, k);
          a.frames.push_back(int(luaL_checkinteger(L, -1)) - 1); // Lua 1-based -> rect index
          lua_pop(L, 1);
        }
      }
      lua_pop(L, 1);
      lua_getfield(L, -1, "durations");
      if (lua_istable(L, -1)) {
        const lua_Integer nd = lua_rawlen(L, -1);
        for (lua_Integer k = 1; k <= nd; ++k) {
          lua_rawgeti(L, -1, k);
          a.durationMs.push_back(luaL_checknumber(L, -1));
          lua_pop(L, 1);
        }
      } else {
        a.durationMs.assign(a.frames.size(), 100.0);
      }
      lua_pop(L, 1);
      lua_pop(L, 1); // anim table
      o.animations.push_back(a);
    }
  }
  lua_pop(L, 1);

  const fxd::GodotSpriteFramesResult res = fxd::buildGodotSpriteFrames(o);
  if (!res.error.empty())
    return luaL_error(L, "fxd.godot_sprites: %s", res.error.c_str());

  lua_newtable(L);
  lua_pushlstring(L, res.tres.data(), res.tres.size());
  lua_setfield(L, -2, "tres");
  return 1;
}

// ---------------------------------------------------------------------------
// game-fx (2027-01-01): fxd.color - the kernel's color-space math as a Lua
// sub-table, so scripts and MCP stop carrying their own drifting copies.
// All color args are Aseprite `Color` userdata OR {r,g,b,a} tables (0..255).
// ---------------------------------------------------------------------------

// Read a Color userdata or {r,g,b,a} table at stack index `idx` into fxd::Color.
fxd::Color colorArg(lua_State* L, int idx)
{
  if (lua_istable(L, idx)) {
    fxd::Color c{0, 0, 0, 255};
    auto ch = [&](const char* k, uint8_t dv) -> uint8_t {
      lua_getfield(L, idx, k);
      uint8_t v = dv;
      if (!lua_isnil(L, -1)) {
        const lua_Integer iv = luaL_checkinteger(L, -1);
        if (iv < 0 || iv > 255) { lua_pop(L, 1); luaL_error(L, "fxd.color: channel %s must be 0..255", k); }
        v = static_cast<uint8_t>(iv);
      }
      lua_pop(L, 1);
      return v;
    };
    c.r = ch("r", 0); c.g = ch("g", 0); c.b = ch("b", 0); c.a = ch("a", 255);
    return c;
  }
  if (lua_isuserdata(L, idx)) {
    // Aseprite Color: has .red .green .blue .alpha integer getters.
    fxd::Color c{0, 0, 0, 255};
    auto ch = [&](const char* k) -> uint8_t {
      lua_getfield(L, idx, k);
      const lua_Integer v = luaL_checkinteger(L, -1);
      lua_pop(L, 1);
      if (v < 0 || v > 255) luaL_error(L, "fxd.color: channel %s must be 0..255", k);
      return static_cast<uint8_t>(v);
    };
    c.r = ch("red"); c.g = ch("green"); c.b = ch("blue"); c.a = ch("alpha");
    return c;
  }
  luaL_argerror(L, idx, "expected a Color or a {r,g,b,a} table");
  return fxd::Color{};
}

void pushColorTable(lua_State* L, const fxd::Color& c)
{
  lua_newtable(L);
  lua_pushinteger(L, c.r); lua_setfield(L, -2, "r");
  lua_pushinteger(L, c.g); lua_setfield(L, -2, "g");
  lua_pushinteger(L, c.b); lua_setfield(L, -2, "b");
  lua_pushinteger(L, c.a); lua_setfield(L, -2, "a");
}

// game-fx (2027-01-02): shared color-array readers/writers. Palette arguments
// accept packed RGBA integers (app.pixelColor.rgba packing: low byte R),
// {r,g,b,a} tables, or Color userdata.
std::vector<fxd::Color> readColorList(lua_State* L, int idx, const char* fn, size_t maxCount)
{
  idx = lua_absindex(L, idx);
  luaL_checktype(L, idx, LUA_TTABLE);
  std::vector<fxd::Color> out;
  for (lua_Integer i = 1;; ++i) {
    lua_rawgeti(L, idx, i);
    if (lua_isnil(L, -1)) { lua_pop(L, 1); break; }
    if (out.size() >= maxCount) {
      lua_pop(L, 1);
      luaL_error(L, "%s: color list must hold at most %d entries", fn, int(maxCount));
      return out;
    }
    if (lua_isinteger(L, -1)) {
      const lua_Integer iv = luaL_checkinteger(L, -1);
      if (iv < 0 || static_cast<lua_Unsigned>(iv) > 4294967295u) {
        lua_pop(L, 1);
        luaL_error(L, "%s: packed color integers must be in 0..4294967295", fn);
        return out;
      }
      const uint32_t v = static_cast<uint32_t>(iv);
      out.push_back(fxd::Color{ uint8_t(v & 0xff), uint8_t((v >> 8) & 0xff),
                                uint8_t((v >> 16) & 0xff), uint8_t((v >> 24) & 0xff) });
    } else {
      out.push_back(colorArg(L, -1));
    }
    lua_pop(L, 1);
  }
  return out;
}

void pushColorEntry(lua_State* L, const fxd::Color& c, bool packed)
{
  if (packed) {
    const uint32_t v = uint32_t(c.r) | (uint32_t(c.g) << 8) |
                       (uint32_t(c.b) << 16) | (uint32_t(c.a) << 24);
    lua_pushinteger(L, lua_Integer(v));
  } else {
    pushColorTable(L, c);
  }
}

fxd::DiffusionKernel parseKernelOpt(lua_State* L, int t, const char* fn)
{
  const std::string k = optStr(L, t, "kernel", "fs");
  if (k == "fs") return fxd::DiffusionKernel::FloydSteinberg;
  if (k == "jjn") return fxd::DiffusionKernel::JarvisJudiceNinke;
  if (k == "atkinson") return fxd::DiffusionKernel::Atkinson;
  if (k == "stucki") return fxd::DiffusionKernel::Stucki;
  if (k == "burkes") return fxd::DiffusionKernel::Burkes;
  if (k == "sierra") return fxd::DiffusionKernel::Sierra;
  luaL_error(L, "%s: unknown kernel '%s' (expected fs, jjn, atkinson, stucki, burkes, or sierra)",
             fn, k.c_str());
  return fxd::DiffusionKernel::FloydSteinberg;
}

// fxd.extract_palette(src, maxColors, opts) -> { colors = {...}, counts = {...} }
// G5b deterministic palette extraction on an RGB Image (input not mutated).
// opts: { method = "varbox"|"median" (default "varbox": greedy variance-reduction
//         box + cut; "median": classic pixel-frequency median-cut baseline),
//         space = "oklab"|"rgb" (default "oklab"), snapToSource = true (exact
//         source-color medoids; false = cluster centroids), skipTransparent = true,
//         kmeans = 6 (0..32 refinement iterations), packed = false }.
// colors are unique and sorted by covered pixel count descending; counts sum to
// the number of counted pixels (or all-transparent empty arrays when none).
int Fx_extractPalette(lua_State* L)
{
  doc::Image* srcImg = get_image_from_arg(L, 1);
  int w, h;
  const fxd::PixelBuf src = readRgbImage(L, srcImg, w, h);
  const lua_Integer maxColors = luaL_checkinteger(L, 2);
  if (maxColors < 1 || maxColors > 256)
    return luaL_error(L, "fxd.extract_palette: maxColors must be an integer in 1..256");

  fxd::ExtractPaletteParams p;
  p.maxColors = int(maxColors);
  bool packed = false;
  if (lua_istable(L, 3)) {
    const std::string method = optStr(L, 3, "method", "varbox");
    if (method != "varbox" && method != "median")
      return luaL_error(L, "fxd.extract_palette: method must be varbox or median (got '%s')", method.c_str());
    p.method = method;
    const std::string space = optStr(L, 3, "space", "oklab");
    if (space == "oklab") p.space = fxd::MatchSpace::OkLab;
    else if (space == "rgb") p.space = fxd::MatchSpace::Rgb;
    else return luaL_error(L, "fxd.extract_palette: space must be oklab or rgb (got '%s')", space.c_str());
    p.snapToSource = optBool(L, 3, "snapToSource", true);
    p.skipTransparent = optBool(L, 3, "skipTransparent", true);
    p.kmeansIters = optInt(L, 3, "kmeans", 6);
    packed = optBool(L, 3, "packed", false);
  } else if (!lua_isnoneornil(L, 3)) {
    return luaL_error(L, "fxd.extract_palette: opts must be a table");
  }
  if (p.kmeansIters < 0 || p.kmeansIters > 32)
    return luaL_error(L, "fxd.extract_palette: kmeans must be an integer in 0..32");

  const fxd::ExtractPaletteResult r = fxd::extractPaletteRgba(src, w, h, p);
  lua_newtable(L);
  lua_newtable(L);
  for (size_t i = 0; i < r.colors.size(); ++i) {
    pushColorEntry(L, r.colors[i], packed);
    lua_rawseti(L, -2, lua_Integer(i) + 1);
  }
  lua_setfield(L, -2, "colors");
  lua_newtable(L);
  for (size_t i = 0; i < r.counts.size(); ++i) {
    lua_pushinteger(L, lua_Integer(r.counts[i]));
    lua_rawseti(L, -2, lua_Integer(i) + 1);
  }
  lua_setfield(L, -2, "counts");
  return 1;
}

// fxd.ramp(baseColor, steps [, opts]) -> array of {r,g,b,a} (or packed ints with
// opts.packed = true), ordered dark -> bright.
int Fx_ramp(lua_State* L)
{
  const fxd::Color base = colorArg(L, 1);
  const lua_Integer steps = luaL_checkinteger(L, 2);
  if (steps < 2 || steps > 256)
    return luaL_error(L, "fxd.ramp: steps must be an integer in 2..256");

  fxd::RampParams p;
  bool packed = false;
  if (lua_istable(L, 3)) {
    p.minL = optNum(L, 3, "minL", 0.14);
    p.maxL = optNum(L, 3, "maxL", 0.96);
    p.shadowHueDeg = optNum(L, 3, "shadowHue", 265.0);
    p.shadowShiftDeg = optNum(L, 3, "shadowShift", 28.0);
    p.highlightHueDeg = optNum(L, 3, "highlightHue", 50.0);
    p.highlightShiftDeg = optNum(L, 3, "highlightShift", 16.0);
    p.shadowChromaLoss = optNum(L, 3, "shadowChromaLoss", 0.30);
    p.gamma = optNum(L, 3, "gamma", 1.0);
    p.gamutMap = optBool(L, 3, "gamutMap", false);
    packed = optBool(L, 3, "packed", false);
  }
  else if (!lua_isnoneornil(L, 3)) {
    return luaL_error(L, "fxd.ramp: opts must be a table");
  }
  if (p.minL < 0.0 || p.maxL > 1.0 || p.minL >= p.maxL)
    return luaL_error(L, "fxd.ramp: minL and maxL must satisfy 0 <= minL < maxL <= 1");
  if (p.shadowShiftDeg < 0.0 || p.shadowShiftDeg > 180.0 ||
      p.highlightShiftDeg < 0.0 || p.highlightShiftDeg > 180.0)
    return luaL_error(L, "fxd.ramp: shadowShift and highlightShift must be in 0..180");
  if (p.shadowChromaLoss < 0.0 || p.shadowChromaLoss > 1.0)
    return luaL_error(L, "fxd.ramp: shadowChromaLoss must be in 0..1");
  if (p.gamma < 0.05 || p.gamma > 20.0)
    return luaL_error(L, "fxd.ramp: gamma must be in 0.05..20");

  const std::vector<fxd::Color> ramp = fxd::hueShiftRamp(base, int(steps), p);
  lua_newtable(L);
  for (size_t i = 0; i < ramp.size(); ++i) {
    pushColorEntry(L, ramp[i], packed);
    lua_rawseti(L, -2, lua_Integer(i) + 1);
  }
  return 1;
}

// fxd.map_palette(image, palette, opts) -> new RGB Image snapped to palette.
// palette entries: packed RGBA int (low byte R), {r,g,b,a} table, or Color.
// opts: { mode = "nearest"|"bayer"|"diffuse"|"riemersma" (default "nearest"),
//         space = "oklab"|"rgb"|"ciede2000" (default "oklab"),
//         kernel = "fs"|"jjn"|"atkinson"|"stucki"|"burkes"|"sierra" (default "fs"),
//         serpentine = true, bayerSize = 4, amount = 64 (0..255), skipTransparent = true,
//         riemersmaQueue = 16 (1..64), riemersmaDecay = 0.85 (0..1),
//         clampError = 0 (0..255 RGB units, diffuse mode only, 0 = off),
//         ciedeShortlist = 16 (1..1024, only space="ciede2000"; >= palette size
//           gives exact brute-force CIEDE2000, default 16 measured >=99.5% agreement),
//         ditherMap = { w, h, values } | RGB Image }
int Fx_mapPalette(lua_State* L)
{
  doc::Image* srcImg = get_image_from_arg(L, 1);
  int w, h;
  const fxd::PixelBuf src = readRgbImage(L, srcImg, w, h);
  const std::vector<fxd::Color> palette = readColorList(L, 2, "fxd.map_palette", 1024);
  if (palette.empty())
    return luaL_error(L, "fxd.map_palette: palette must not be empty");

  fxd::MapPaletteParams p;
  if (lua_istable(L, 3)) {
    const std::string mode = optStr(L, 3, "mode", "nearest");
    if (mode == "nearest") p.dither = fxd::MapPaletteDither::Nearest;
    else if (mode == "bayer") p.dither = fxd::MapPaletteDither::Bayer;
    else if (mode == "diffuse") p.dither = fxd::MapPaletteDither::Diffuse;
    else if (mode == "riemersma") p.dither = fxd::MapPaletteDither::Riemersma;
    else return luaL_error(L, "fxd.map_palette: mode must be nearest, bayer, diffuse, or riemersma (got '%s')", mode.c_str());

    const std::string space = optStr(L, 3, "space", "oklab");
    if (space == "oklab") p.space = fxd::MatchSpace::OkLab;
    else if (space == "rgb") p.space = fxd::MatchSpace::Rgb;
    else if (space == "ciede2000") p.space = fxd::MatchSpace::Ciede2000;
    else return luaL_error(L, "fxd.map_palette: space must be oklab, rgb, or ciede2000 (got '%s')", space.c_str());

    p.kernel = parseKernelOpt(L, 3, "fxd.map_palette");
    p.serpentine = optBool(L, 3, "serpentine", true) && !optBool(L, 3, "noserpentine", false);
    p.bayerSize = optInt(L, 3, "bayerSize", 4);
    p.amount = optNum(L, 3, "amount", 64.0);
    p.skipTransparent = optBool(L, 3, "skipTransparent", true);
    p.lightnessWeight = optNum(L, 3, "lweight", optNum(L, 3, "lightnessWeight", 1.0));
    p.ditherMap = readDitherMapOpt(L, 3, "fxd.map_palette");
    p.riemersmaQueue = optInt(L, 3, "riemersmaQueue", 16);
    p.riemersmaDecay = optNum(L, 3, "riemersmaDecay", 0.85);
    p.clampError = optNum(L, 3, "clampError", 0.0);
    p.ciedeShortlist = optInt(L, 3, "ciedeShortlist", 16);
  }
  else if (!lua_isnoneornil(L, 3)) {
    return luaL_error(L, "fxd.map_palette: opts must be a table");
  }
  if (p.ciedeShortlist < 1 || p.ciedeShortlist > 1024)
    return luaL_error(L, "fxd.map_palette: ciedeShortlist must be in 1..1024");
  if (p.bayerSize != 2 && p.bayerSize != 4 && p.bayerSize != 8)
    return luaL_error(L, "fxd.map_palette: bayerSize must be 2, 4, or 8");
  if (p.amount < 0.0 || p.amount > 255.0)
    return luaL_error(L, "fxd.map_palette: amount must be in 0..255");
  if (p.lightnessWeight < 0.0 || p.lightnessWeight > 8.0)
    return luaL_error(L, "fxd.map_palette: lweight must be in 0..8");
  if (p.riemersmaQueue < 1 || p.riemersmaQueue > 64)
    return luaL_error(L, "fxd.map_palette: riemersmaQueue must be in 1..64");
  if (p.riemersmaDecay < 0.0 || p.riemersmaDecay > 1.0)
    return luaL_error(L, "fxd.map_palette: riemersmaDecay must be in 0..1");
  if (p.clampError < 0.0 || p.clampError > 255.0)
    return luaL_error(L, "fxd.map_palette: clampError must be in 0..255");

  const fxd::PixelBuf out = fxd::mapPaletteRgba(src, w, h, palette, p);
  pushRgbaImage(L, out, w, h);
  return 1;
}

// fxd.kuwahara(image, opts) -> new RGB Image (G7 stage 2 standalone op).
// opts: { radius = 4 (0..32, 0 = identity), mode = "classic"|"generalized",
//         sharpness = 1.0 (0.05..4, generalized exponent q) }.
int Fx_kuwahara(lua_State* L)
{
  doc::Image* srcImg = get_image_from_arg(L, 1);
  int w, h;
  const fxd::PixelBuf src = readRgbImage(L, srcImg, w, h);
  fxd::KuwaharaParams p;
  if (lua_istable(L, 2)) {
    p.radius = optInt(L, 2, "radius", 4);
    p.mode = optStr(L, 2, "mode", "classic");
    p.sharpness = optNum(L, 2, "sharpness", 1.0);
  }
  else if (!lua_isnoneornil(L, 2)) {
    return luaL_error(L, "fxd.kuwahara: opts must be a table");
  }
  if (p.mode != "classic" && p.mode != "generalized")
    return luaL_error(L, "fxd.kuwahara: mode must be classic or generalized (got '%s')", p.mode.c_str());
  if (p.radius < 0 || p.radius > 32)
    return luaL_error(L, "fxd.kuwahara: radius must be an integer in 0..32");
  if (p.sharpness < 0.05 || p.sharpness > 4.0)
    return luaL_error(L, "fxd.kuwahara: sharpness must be in 0.05..4");
  pushRgbaImage(L, fxd::kuwaharaRgba(src, w, h, p), w, h);
  return 1;
}

// fxd.clahe(image, opts) -> new RGB Image (G7 stage 1 standalone op).
// opts: { clipLimit = 1.8 (0..10, 0 disables local CDF, sweet spot 1.5..2),
//         tiles = 8 (1..64 per axis), contrast = 0.10 (-0.9..2 global L* gain) }.
int Fx_clahe(lua_State* L)
{
  doc::Image* srcImg = get_image_from_arg(L, 1);
  int w, h;
  const fxd::PixelBuf src = readRgbImage(L, srcImg, w, h);
  fxd::ClaheParams p;
  if (lua_istable(L, 2)) {
    p.clipLimit = optNum(L, 2, "clipLimit", 1.8);
    p.tiles = optInt(L, 2, "tiles", 8);
    p.contrast = optNum(L, 2, "contrast", 0.10);
  }
  else if (!lua_isnoneornil(L, 2)) {
    return luaL_error(L, "fxd.clahe: opts must be a table");
  }
  if (p.clipLimit < 0.0 || p.clipLimit > 10.0)
    return luaL_error(L, "fxd.clahe: clipLimit must be in 0..10");
  if (p.tiles < 1 || p.tiles > 64)
    return luaL_error(L, "fxd.clahe: tiles must be an integer in 1..64");
  if (p.contrast < -0.9 || p.contrast > 2.0)
    return luaL_error(L, "fxd.clahe: contrast must be in -0.9..2");
  pushRgbaImage(L, fxd::claheRgba(src, w, h, p), w, h);
  return 1;
}

void pushSpeckleStatsTable(lua_State* L, const fxd::SpeckleStats& s)
{
  lua_newtable(L);
  lua_pushinteger(L, s.components); lua_setfield(L, -2, "components");
  lua_pushinteger(L, s.speckComponents); lua_setfield(L, -2, "speckComponents");
  lua_pushinteger(L, s.speckPixels); lua_setfield(L, -2, "speckPixels");
  lua_pushinteger(L, s.opaquePixels); lua_setfield(L, -2, "opaquePixels");
}

// fxd.pixelize_photo(image, opts) -> table { image, palette, width, height,
//   cropX, cropY, cropW, cropH, radiusUsed, stages, speckBefore, speckAfter,
//   finalSpeck4, finalSpeck8 }.
// G7 deterministic photo/render-to-pixel linear chain (9 golden stages, every
// optional stage can be disabled). Input RGB Image is never mutated.
// Flat opts (defaults are pipeline-local; map_palette standalone default
// lweight=1.0 is unchanged):
//   gw = 64, gh = 64 (or width/height), fit = "crop"|"stretch" ("crop")
//   adjust = true, contrast = 0.10, clipLimit = 1.6 (clamped 0..2), adjustTiles = 8
//   kuwahara = true, kuwaharaRadius = 0 (0=auto), kuwaharaMode = "classic", kuwaharaSharpness = 1.0
//   saturation = true, satBoost = 0.15
//   edge = true, dogSigma = 1.2, dogRatio = 1.6, dogThreshold = 0.30
//   pixelMode = "mode" ("mode"|"kcentroid"|"median"|"box"|"nearest")
//   palette = { ... } (optional lock P; empty/omitted -> auto varbox extract)
//   maxColors = 16, extractMethod = "varbox"|"median"
//   quantize = true (alias map), space = "oklab"|"rgb"|"ciede2000",
//   dither = "nearest"|"bayer"|"diffuse"|"riemersma", amount = 64, bayerSize = 4, lweight = 0.35
//   despeckle = true, minArea = 3, connectivity8 = false, keepSharpCorners = true
//   selout = true, seloutStepL = 0.09, seloutMinContrast = 0.06, seloutMaxDeltaE = 0.24
int Fx_pixelizePhoto(lua_State* L)
{
  doc::Image* srcImg = get_image_from_arg(L, 1);
  int sw, sh;
  const fxd::PixelBuf src = readRgbImage(L, srcImg, sw, sh);

  fxd::PixelizePhotoParams p;
  const fxd::PixelizePhotoParams def; // single source of truth for pipeline defaults
  if (lua_istable(L, 2)) {
    const int t = 2;
    p.gw = optInt(L, t, "gw", optInt(L, t, "width", def.gw));
    p.gh = optInt(L, t, "gh", optInt(L, t, "height", def.gh));
    p.fit = optStr(L, t, "fit", def.fit.c_str());
    p.adjustEnabled = optBool(L, t, "adjust", def.adjustEnabled);
    p.contrast = optNum(L, t, "contrast", def.contrast);
    p.clipLimit = optNum(L, t, "clipLimit", def.clipLimit);
    p.adjustTiles = optInt(L, t, "adjustTiles", def.adjustTiles);
    p.kuwaharaEnabled = optBool(L, t, "kuwahara", def.kuwaharaEnabled);
    p.kuwaharaRadius = optInt(L, t, "kuwaharaRadius", optInt(L, t, "radius", def.kuwaharaRadius));
    p.kuwaharaMode = optStr(L, t, "kuwaharaMode", def.kuwaharaMode.c_str());
    p.kuwaharaSharpness = optNum(L, t, "kuwaharaSharpness", def.kuwaharaSharpness);
    p.saturationEnabled = optBool(L, t, "saturation", def.saturationEnabled);
    p.satBoost = optNum(L, t, "satBoost", def.satBoost);
    p.edgeEnabled = optBool(L, t, "edge", def.edgeEnabled);
    p.dogSigma = optNum(L, t, "dogSigma", def.dogSigma);
    p.dogRatio = optNum(L, t, "dogRatio", def.dogRatio);
    p.dogThreshold = optNum(L, t, "dogThreshold", def.dogThreshold);
    const std::string defPixelAlgo = optStr(L, t, "pixelAlgo", def.pixelAlgo.c_str());
    p.pixelAlgo = optStr(L, t, "pixelMode", defPixelAlgo.c_str());
    p.maxColors = optInt(L, t, "maxColors", def.maxColors);
    p.extractMethod = optStr(L, t, "extractMethod", def.extractMethod.c_str());
    p.mapEnabled = optBool(L, t, "quantize", optBool(L, t, "map", def.mapEnabled));
    p.mapSpace = optStr(L, t, "space", def.mapSpace.c_str());
    p.dither = optStr(L, t, "dither", def.dither.c_str());
    p.amount = optNum(L, t, "amount", def.amount);
    p.bayerSize = optInt(L, t, "bayerSize", def.bayerSize);
    p.lweight = optNum(L, t, "lweight", def.lweight);
    p.despeckleEnabled = optBool(L, t, "despeckle", def.despeckleEnabled);
    p.despeckleMinArea = optInt(L, t, "minArea", def.despeckleMinArea);
    p.despeckleConn8 = optBool(L, t, "connectivity8", def.despeckleConn8);
    p.keepSharpCorners = optBool(L, t, "keepSharpCorners", def.keepSharpCorners);
    p.despecklePasses = optInt(L, t, "despecklePasses", def.despecklePasses);
    p.despecklePolish = optBool(L, t, "despecklePolish", def.despecklePolish);
    p.seloutEnabled = optBool(L, t, "selout", def.seloutEnabled);
    p.seloutStepL = optNum(L, t, "seloutStepL", def.seloutStepL);
    p.seloutMinContrast = optNum(L, t, "seloutMinContrast", def.seloutMinContrast);
    p.seloutMaxDeltaE = optNum(L, t, "seloutMaxDeltaE", def.seloutMaxDeltaE);

    lua_getfield(L, t, "palette");
    if (lua_istable(L, -1))
      p.palette = readColorList(L, -1, "fxd.pixelize_photo", 1024);
    lua_pop(L, 1);
  }
  else if (!lua_isnoneornil(L, 2)) {
    return luaL_error(L, "fxd.pixelize_photo: opts must be a table");
  }

  if (p.gw < 1 || p.gw > 8192 || p.gh < 1 || p.gh > 8192)
    return luaL_error(L, "fxd.pixelize_photo: gw and gh must be integers in 1..8192");
  if (p.fit != "crop" && p.fit != "stretch")
    return luaL_error(L, "fxd.pixelize_photo: fit must be crop or stretch (got '%s')", p.fit.c_str());
  if (p.clipLimit < 0.0 || p.clipLimit > 10.0)
    return luaL_error(L, "fxd.pixelize_photo: clipLimit must be in 0..10");
  if (p.kuwaharaMode != "classic" && p.kuwaharaMode != "generalized")
    return luaL_error(L, "fxd.pixelize_photo: kuwaharaMode must be classic or generalized");
  if (p.kuwaharaRadius < 0 || p.kuwaharaRadius > 32)
    return luaL_error(L, "fxd.pixelize_photo: kuwaharaRadius must be an integer in 0..32");
  if (p.kuwaharaSharpness < 0.05 || p.kuwaharaSharpness > 4.0)
    return luaL_error(L, "fxd.pixelize_photo: kuwaharaSharpness must be in 0.05..4");
  if (p.pixelAlgo != "mode" && p.pixelAlgo != "kcentroid" && p.pixelAlgo != "median" &&
      p.pixelAlgo != "box" && p.pixelAlgo != "nearest")
    return luaL_error(L, "fxd.pixelize_photo: pixelMode must be mode, kcentroid, median, box, or nearest");
  if (p.maxColors < 1 || p.maxColors > 256)
    return luaL_error(L, "fxd.pixelize_photo: maxColors must be an integer in 1..256");
  if (p.extractMethod != "varbox" && p.extractMethod != "median")
    return luaL_error(L, "fxd.pixelize_photo: extractMethod must be varbox or median");
  if (p.mapSpace != "oklab" && p.mapSpace != "rgb" && p.mapSpace != "ciede2000")
    return luaL_error(L, "fxd.pixelize_photo: space must be oklab, rgb, or ciede2000");
  if (p.dither != "nearest" && p.dither != "bayer" && p.dither != "diffuse" && p.dither != "riemersma")
    return luaL_error(L, "fxd.pixelize_photo: dither must be nearest, bayer, diffuse, or riemersma");
  if (p.bayerSize != 2 && p.bayerSize != 4 && p.bayerSize != 8)
    return luaL_error(L, "fxd.pixelize_photo: bayerSize must be 2, 4, or 8");
  if (p.lweight < 0.0 || p.lweight > 8.0)
    return luaL_error(L, "fxd.pixelize_photo: lweight must be in 0..8");
  if (p.despeckleMinArea < 1 || p.despeckleMinArea > 1024)
    return luaL_error(L, "fxd.pixelize_photo: minArea must be an integer in 1..1024");
  if (p.despecklePasses < 1 || p.despecklePasses > 8)
    return luaL_error(L, "fxd.pixelize_photo: despecklePasses must be an integer in 1..8");

  const fxd::PixelizePhotoResult r = fxd::pixelizePhoto(src, sw, sh, p);
  if (r.image.size() != size_t(p.gw) * size_t(p.gh))
    return luaL_error(L, "fxd.pixelize_photo: kernel failed on input image");

  lua_newtable(L);
  pushRgbaImage(L, r.image, p.gw, p.gh);
  lua_setfield(L, -2, "image");
  lua_newtable(L);
  for (size_t i = 0; i < r.palette.size(); ++i) {
    pushColorTable(L, r.palette[i]);
    lua_rawseti(L, -2, lua_Integer(i) + 1);
  }
  lua_setfield(L, -2, "palette");
  lua_pushinteger(L, p.gw); lua_setfield(L, -2, "width");
  lua_pushinteger(L, p.gh); lua_setfield(L, -2, "height");
  lua_pushinteger(L, r.cropX); lua_setfield(L, -2, "cropX");
  lua_pushinteger(L, r.cropY); lua_setfield(L, -2, "cropY");
  lua_pushinteger(L, r.cropW); lua_setfield(L, -2, "cropW");
  lua_pushinteger(L, r.cropH); lua_setfield(L, -2, "cropH");
  lua_pushinteger(L, r.radiusUsed); lua_setfield(L, -2, "radiusUsed");

  lua_newtable(L);
  for (size_t i = 0; i < r.stages.size(); ++i) {
    lua_pushstring(L, r.stages[i].c_str());
    lua_rawseti(L, -2, lua_Integer(i) + 1);
  }
  lua_setfield(L, -2, "stages");

  pushSpeckleStatsTable(L, r.speckBeforeDespeckle); lua_setfield(L, -2, "speckBefore");
  pushSpeckleStatsTable(L, r.speckAfterDespeckle); lua_setfield(L, -2, "speckAfter");
  pushSpeckleStatsTable(L, fxd::computeSpeckleStats(r.image, p.gw, p.gh, 2, false));
  lua_setfield(L, -2, "finalSpeck4");
  pushSpeckleStatsTable(L, fxd::computeSpeckleStats(r.image, p.gw, p.gh, 2, true));
  lua_setfield(L, -2, "finalSpeck8");
  return 1;
}

// fxd.blue_noise_map(opts) -> { w, h, values, ranks }
// Ulichney void-and-cluster blue-noise threshold map (toroidal wrap). opts:
// { w|width = 64 (1..256), h|height = w (1..256), seed = 12345 }.
// values[i] = (rank[i] + 0.5)/(w*h) in (0,1) (1-based row-major Lua array),
// directly usable as ditherMap; ranks[i] is the exact 0..w*h-1 integer rank.
// Tip: for exact linear binary threshold dithering in map_palette pass
// mode="bayer", space="rgb", amount=255 and ditherMap = blue_noise_map(...).
int Fx_blueNoiseMap(lua_State* L)
{
  if (!lua_isnoneornil(L, 1) && !lua_istable(L, 1))
    return luaL_error(L, "fxd.blue_noise_map: opts must be a table or omitted");
  int w = 64, h = 0;
  if (lua_istable(L, 1)) {
    w = optInt(L, 1, "w", optInt(L, 1, "width", 64));
    h = optInt(L, 1, "h", optInt(L, 1, "height", w));
  }
  const int seedInt = lua_istable(L, 1) ? optInt(L, 1, "seed", 12345) : 12345;
  if (w < 1 || w > 256)
    return luaL_error(L, "fxd.blue_noise_map: w must be in 1..256");
  if (h < 1 || h > 256)
    return luaL_error(L, "fxd.blue_noise_map: h must be in 1..256");
  const std::vector<int> ranks = fxd::blueNoiseRanks(w, h, static_cast<uint32_t>(seedInt));
  const double inv = 1.0 / double(w * h);
  lua_newtable(L); // result table
  lua_pushinteger(L, w); lua_setfield(L, -2, "w");
  lua_pushinteger(L, h); lua_setfield(L, -2, "h");
  lua_newtable(L); // values array
  for (size_t i = 0; i < ranks.size(); ++i) {
    lua_pushnumber(L, (double(ranks[i]) + 0.5) * inv);
    lua_rawseti(L, -2, lua_Integer(i + 1));
  }
  lua_setfield(L, -2, "values");
  lua_newtable(L); // ranks array
  for (size_t i = 0; i < ranks.size(); ++i) {
    lua_pushinteger(L, ranks[i]);
    lua_rawseti(L, -2, lua_Integer(i + 1));
  }
  lua_setfield(L, -2, "ranks");
  return 1;
}

// fxd.palette.mergePalettes(palettes, opts) -> merged, remaps
// palettes: array of color arrays (each entry Color / {r,g,b,a} / packed int).
// opts: { maxColors = 32 (1..256), space = "oklab"|"rgb", packed = false }.
// merged: 1-based array of merged colors ({r,g,b,a} or packed int).
// remaps: remaps[p][oldIdx] = newIdx, all 1-based (oldIdx indexes palettes[p],
// newIdx indexes merged).
int FxPalette_mergePalettes(lua_State* L)
{
  luaL_checktype(L, 1, LUA_TTABLE);
  const lua_Integer np = lua_rawlen(L, 1);
  if (np < 1 || np > 256)
    return luaL_error(L, "fxd.palette.mergePalettes: palettes must hold 1..256 palettes");

  const size_t paletteCount = static_cast<size_t>(np);
  std::vector<std::vector<fxd::Color>> palettes(paletteCount);
  for (lua_Integer pi = 1; pi <= np; ++pi) {
    lua_rawgeti(L, 1, pi);
    if (!lua_istable(L, -1)) {
      lua_pop(L, 1);
      return luaL_error(L, "fxd.palette.mergePalettes: palettes[%d] must be a table", int(pi));
    }
    palettes[size_t(pi - 1)] = readColorList(L, lua_gettop(L), "fxd.palette.mergePalettes", 1024);
    lua_pop(L, 1);
  }

  fxd::PaletteMergeParams mp;
  bool packed = false;
  if (lua_istable(L, 2)) {
    mp.maxColors = optInt(L, 2, "maxColors", 32);
    const std::string space = optStr(L, 2, "space", "oklab");
    if (space == "oklab") mp.space = fxd::MatchSpace::OkLab;
    else if (space == "rgb") mp.space = fxd::MatchSpace::Rgb;
    else return luaL_error(L, "fxd.palette.mergePalettes: space must be oklab or rgb");
    lua_getfield(L, 2, "packed");
    packed = lua_toboolean(L, -1) != 0;
    lua_pop(L, 1);
  }
  else if (!lua_isnoneornil(L, 2)) {
    return luaL_error(L, "fxd.palette.mergePalettes: opts must be a table");
  }
  if (mp.maxColors < 1 || mp.maxColors > 256)
    return luaL_error(L, "fxd.palette.mergePalettes: maxColors must be in 1..256");

  const fxd::PaletteMergeResult r = fxd::mergePalettes(palettes, mp);

  lua_newtable(L);
  for (size_t i = 0; i < r.merged.size(); ++i) {
    pushColorEntry(L, r.merged[i], packed);
    lua_rawseti(L, -2, lua_Integer(i) + 1);
  }
  lua_newtable(L);
  for (size_t pi = 0; pi < r.remaps.size(); ++pi) {
    lua_newtable(L);
    for (size_t ci = 0; ci < r.remaps[pi].size(); ++ci) {
      lua_pushinteger(L, lua_Integer(r.remaps[pi][ci]) + 1);
      lua_rawseti(L, -2, lua_Integer(ci) + 1);
    }
    lua_rawseti(L, -2, lua_Integer(pi) + 1);
  }
  return 2;
}

// fxd.height_to_normal(image, opts) -> RGBA normal map Image.
// opts: { strength = 4 (0..256), wrap = false, flipY = false }
int Fx_heightToNormal(lua_State* L)
{
  doc::Image* srcImg = get_image_from_arg(L, 1);
  int w, h;
  const fxd::PixelBuf src = readRgbImage(L, srcImg, w, h);

  fxd::HeightNormalParams p;
  if (lua_istable(L, 2)) {
    p.strength = optNum(L, 2, "strength", 4.0);
    p.wrap = optBool(L, 2, "wrap", false);
    p.flipY = optBool(L, 2, "flipY", false);
  }
  else if (!lua_isnoneornil(L, 2)) {
    return luaL_error(L, "fxd.height_to_normal: opts must be a table");
  }
  if (p.strength < 0.0 || p.strength > 256.0)
    return luaL_error(L, "fxd.height_to_normal: strength must be in 0..256");

  const fxd::PixelBuf out = fxd::heightToNormalRgba(src, w, h, p);
  pushRgbaImage(L, out, w, h);
  return 1;
}

// fxd.height_shadow(image, opts) -> opaque grayscale shadow mask (255 lit, 0 shadow).
// opts: { angle = 135 (deg, screen direction toward light: 0 right, 90 down),
//         elevation = 35 (deg 0..90), softness = 0 (0..2), wrap = false }
int Fx_heightShadow(lua_State* L)
{
  doc::Image* srcImg = get_image_from_arg(L, 1);
  int w, h;
  const fxd::PixelBuf src = readRgbImage(L, srcImg, w, h);

  fxd::HeightShadowParams p;
  if (lua_istable(L, 2)) {
    p.angleDeg = optNum(L, 2, "angle", optNum(L, 2, "angleDeg", 135.0));
    p.elevationDeg = optNum(L, 2, "elevation", optNum(L, 2, "elevationDeg", 35.0));
    p.heightScale = optNum(L, 2, "heightScale", optNum(L, 2, "scale", 16.0));
    p.softness = optNum(L, 2, "softness", 0.0);
    p.wrap = optBool(L, 2, "wrap", false);
  }
  else if (!lua_isnoneornil(L, 2)) {
    return luaL_error(L, "fxd.height_shadow: opts must be a table");
  }
  if (p.elevationDeg < 0.0 || p.elevationDeg > 90.0)
    return luaL_error(L, "fxd.height_shadow: elevation must be in 0..90");
  if (p.heightScale <= 0.0 || p.heightScale > 10000.0)
    return luaL_error(L, "fxd.height_shadow: heightScale must be in (0..10000]");
  if (p.softness < 0.0 || p.softness > 2.0)
    return luaL_error(L, "fxd.height_shadow: softness must be in 0..2");

  const fxd::PixelBuf out = fxd::heightShadowRgba(src, w, h, p);
  pushRgbaImage(L, out, w, h);
  return 1;
}

// fxd.color.toOklab(c) -> {L=, a=, b=} in 0..1 / -0.4..0.4
int FxColor_toOklab(lua_State* L)
{
  const fxd::Color c = colorArg(L, 1);
  const fxd::OkLab lab = fxd::rgbToOkLab(c.r / 255.0, c.g / 255.0, c.b / 255.0);
  lua_newtable(L);
  lua_pushnumber(L, lab.L); lua_setfield(L, -2, "L");
  lua_pushnumber(L, lab.a); lua_setfield(L, -2, "a");
  lua_pushnumber(L, lab.b); lua_setfield(L, -2, "b");
  return 1;
}

// fxd.color.fromOklab(L, a, b [, alpha]) -> {r,g,b,a}
int FxColor_fromOklab(lua_State* L)
{
  const double Lv = luaL_checknumber(L, 1), a = luaL_checknumber(L, 2), b = luaL_checknumber(L, 3);
  if (!std::isfinite(Lv) || !std::isfinite(a) || !std::isfinite(b))
    return luaL_error(L, "fxd.color.fromOklab: L, a, b must be finite numbers");
  const lua_Integer alpha = luaL_optinteger(L, 4, 255);
  if (alpha < 0 || alpha > 255) return luaL_error(L, "fxd.color.fromOklab: alpha must be 0..255");
  pushColorTable(L, fxd::okLabToRgb(Lv, a, b, static_cast<uint8_t>(alpha)));
  return 1;
}

// fxd.color.toHsv(c) -> {h=, s=, v=} with h in turns [0,1)
int FxColor_toHsv(lua_State* L)
{
  const fxd::Color c = colorArg(L, 1);
  const fxd::Hsv hsv = fxd::rgbToHsv(c.r / 255.0, c.g / 255.0, c.b / 255.0);
  lua_newtable(L);
  lua_pushnumber(L, hsv.h); lua_setfield(L, -2, "h");
  lua_pushnumber(L, hsv.s); lua_setfield(L, -2, "s");
  lua_pushnumber(L, hsv.v); lua_setfield(L, -2, "v");
  return 1;
}

// fxd.color.fromHsv(h, s, v [, alpha]) -> {r,g,b,a}; h in turns
int FxColor_fromHsv(lua_State* L)
{
  const double h = luaL_checknumber(L, 1), s = luaL_checknumber(L, 2), v = luaL_checknumber(L, 3);
  if (!std::isfinite(h) || !std::isfinite(s) || !std::isfinite(v))
    return luaL_error(L, "fxd.color.fromHsv: h, s, v must be finite numbers");
  const lua_Integer alpha = luaL_optinteger(L, 4, 255);
  if (alpha < 0 || alpha > 255) return luaL_error(L, "fxd.color.fromHsv: alpha must be 0..255");
  pushColorTable(L, fxd::hsvToRgb(h, s, v, static_cast<uint8_t>(alpha)));
  return 1;
}

// fxd.color.deltaE(c1, c2) -> CIE76 Delta E over OkLab
int FxColor_deltaE(lua_State* L)
{
  const fxd::Color c1 = colorArg(L, 1), c2 = colorArg(L, 2);
  const fxd::OkLab l1 = fxd::rgbToOkLab(c1.r / 255.0, c1.g / 255.0, c1.b / 255.0);
  const fxd::OkLab l2 = fxd::rgbToOkLab(c2.r / 255.0, c2.g / 255.0, c2.b / 255.0);
  lua_pushnumber(L, fxd::deltaEOkLab(l1, l2));
  return 1;
}

// fxd.color.deltaE2000(c1, c2) -> CIEDE2000 color difference in CIELAB (kL=kC=kH=1)
int FxColor_deltaE2000(lua_State* L)
{
  const fxd::Color c1 = colorArg(L, 1), c2 = colorArg(L, 2);
  const fxd::Lab l1 = fxd::rgbToLab(c1.r / 255.0, c1.g / 255.0, c1.b / 255.0);
  const fxd::Lab l2 = fxd::rgbToLab(c2.r / 255.0, c2.g / 255.0, c2.b / 255.0);
  lua_pushnumber(L, fxd::deltaE2000(l1, l2));
  return 1;
}

// fxd.color.gamutMapOklch(L, C, hDeg [, alpha]) -> {r,g,b,a} in sRGB gamut
// Fits OKLCh into sRGB by reducing chroma at fixed L and hue (no hue shift).
int FxColor_gamutMapOklch(lua_State* L)
{
  const double Lv = luaL_checknumber(L, 1), c = luaL_checknumber(L, 2), h = luaL_checknumber(L, 3);
  if (!std::isfinite(Lv) || !std::isfinite(c) || !std::isfinite(h))
    return luaL_error(L, "fxd.color.gamutMapOklch: L, C, hDeg must be finite numbers");
  if (c < 0.0 || c > 2.0)
    return luaL_error(L, "fxd.color.gamutMapOklch: C must be in 0..2");
  const lua_Integer alpha = luaL_optinteger(L, 4, 255);
  if (alpha < 0 || alpha > 255) return luaL_error(L, "fxd.color.gamutMapOklch: alpha must be 0..255");
  pushColorTable(L, fxd::gamutMapOklch(Lv, c, h, static_cast<uint8_t>(alpha)));
  return 1;
}

// fxd.color.luminance(c) -> Rec.709 luma in 0..1
int FxColor_luminance(lua_State* L)
{
  lua_pushnumber(L, fxd::luminance(colorArg(L, 1)));
  return 1;
}

// fxd.color.nearest(palette, c [, space]) -> index (1-based) or nil
//   palette: array of Color or {r,g,b,a}; space: "oklab" (default) | "rgb" | "yiq" | "ciede2000"
//   skip: optional 1-based index to exclude (e.g. transparent slot)
int FxColor_nearest(lua_State* L)
{
  luaL_checktype(L, 1, LUA_TTABLE);
  std::vector<fxd::Color> pal;
  pal.reserve(size_t(lua_rawlen(L, 1)));
  for (lua_Integer i = 1;; ++i) {
    lua_rawgeti(L, 1, i);
    if (lua_isnil(L, -1)) { lua_pop(L, 1); break; }
    pal.push_back(colorArg(L, -1));
    lua_pop(L, 1);
  }
  const fxd::Color c = colorArg(L, 2);
  fxd::MatchSpace space = fxd::MatchSpace::OkLab;
  if (!lua_isnoneornil(L, 3)) {
    const std::string sp = luaL_checkstring(L, 3);
    if (sp == "oklab") space = fxd::MatchSpace::OkLab;
    else if (sp == "rgb") space = fxd::MatchSpace::Rgb;
    else if (sp == "yiq") space = fxd::MatchSpace::Yiq;
    else if (sp == "ciede2000") space = fxd::MatchSpace::Ciede2000;
    else return luaL_error(L, "fxd.color.nearest: space must be oklab, rgb, yiq, or ciede2000 (got '%s')", sp.c_str());
  }
  int skip = -1;
  if (!lua_isnoneornil(L, 4)) {
    const lua_Integer s = luaL_checkinteger(L, 4);
    if (s < 1 || s > lua_Integer(pal.size())) return luaL_error(L, "fxd.color.nearest: skip must be a 1-based palette index");
    skip = int(s) - 1;
  }
  const int idx = fxd::nearestColor(pal, c, space, skip);
  if (idx < 0) return 0; // nil: nothing selectable
  lua_pushinteger(L, lua_Integer(idx) + 1);
  return 1;
}

// ---------------------------------------------------------------------------
// game-fx (2027-01-01): command discovery. app.command.X resolves ids one by
// one (its __index is a function), so a script cannot enumerate what exists;
// 48 of the ids probed in the 2027-01-01 audit were unreachable simply because
// nobody knows their names. These use only the public Commands API
// (getAllIds / byId / Command::isEnabled) - zero upstream intrusion.
// ---------------------------------------------------------------------------

// fxd.commands() -> sorted array of every registered command id.
int Fx_commands(lua_State* L)
{
  std::vector<std::string> ids;
  Commands::instance()->getAllIds(ids);
  std::sort(ids.begin(), ids.end());
  lua_newtable(L);
  int i = 1;
  for (const std::string& id : ids) {
    lua_pushstring(L, id.c_str());
    lua_rawseti(L, -2, i++);
  }
  return 1;
}

// fxd.commandEnabled(id) -> boolean (or nil for an unknown id, so callers can
// distinguish "exists and disabled" from "does not exist").
int Fx_commandEnabled(lua_State* L)
{
  const char* id = luaL_checkstring(L, 1);
  Command* cmd = Commands::instance()->byId(id);
  if (!cmd) return 0;
  app::Context* ctx = App::instance() ? App::instance()->context() : nullptr;
  if (!ctx) return 0;
  lua_pushboolean(L, cmd->isEnabled(ctx));
  return 1;
}

// ---------------------------------------------------------------------------
// game-fx (2027-01-01): fxd.macro - command-level macro recorder (T2).
// start() clears previous steps and begins capturing executed commands;
// save(path) stops and writes a runnable Lua script. GUI dialog steps whose
// values were not captured are emitted as `ui = true` with an explanatory
// comment so replay is honest about needing user input.
// 2027-01-01 (deepening): always-on history ring (fxd.macro.history /
// fromHistory, Blender Info-log equivalent) + replay hardening (context note
// captured at start(), numbered steps, optional app.transaction wrap).
// ---------------------------------------------------------------------------

// game-fx (2027-01-01): fxd.macro - command-level macro recorder. Snapshot
// (fg color / active layer / frame / selection) is captured inside
// MacroRecorder::start() itself and turned into executable restore code by
// generateLua() (state normalization).
// ---------------------------------------------------------------------------

int FxMacro_start(lua_State* L)
{
  app::MacroRecorder::instance().start();
  return 0;
}

int FxMacro_stop(lua_State* L)
{
  app::MacroRecorder::instance().stop();
  return 0;
}

int FxMacro_isRecording(lua_State* L)
{
  lua_pushboolean(L, app::MacroRecorder::instance().isRecording());
  return 1;
}

int FxMacro_stepCount(lua_State* L)
{
  lua_pushinteger(L, app::MacroRecorder::instance().stepCount());
  return 1;
}

int FxMacro_history(lua_State* L)
{
  const auto& hist = app::MacroRecorder::instance().history();
  // Optional n: only the last n entries (still oldest -> newest).
  lua_Integer first = 1;
  if (!lua_isnoneornil(L, 1)) {
    const lua_Integer n = luaL_checkinteger(L, 1);
    if (n < 0)
      return luaL_error(L, "fxd.macro.history: n must be >= 0");
    if (n < lua_Integer(hist.size()))
      first = lua_Integer(hist.size()) - n + 1;
  }
  lua_newtable(L);
  int i = 1;
  for (lua_Integer k = first; k <= lua_Integer(hist.size()); ++k) {
    const auto& st = hist[size_t(k - 1)];
    std::string line = "app.command." + st.commandId + "{ " + st.paramsLua + " }";
    lua_pushlstring(L, line.data(), line.size());
    lua_rawseti(L, -2, i++);
  }
  return 1;
}

// fxd.macro.fromHistory(n) -> count. Copy the last n history entries into the
// step list: work done without recording can still become a macro.
int FxMacro_fromHistory(lua_State* L)
{
  const lua_Integer n = luaL_checkinteger(L, 1);
  if (n < 0)
    return luaL_error(L, "fxd.macro.fromHistory: n must be >= 0");
  lua_pushinteger(L, app::MacroRecorder::instance().recordFromHistory(int(n)));
  return 1;
}

int FxMacro_generateLua(lua_State* L)
{
  bool wrapTransaction = false;
  bool restore = true;
  bool parameterize = false;
  if (lua_istable(L, 1)) {
    lua_getfield(L, 1, "transaction");
    wrapTransaction = lua_toboolean(L, -1) != 0;
    lua_getfield(L, 1, "restore");
    restore = lua_isnoneornil(L, -1) ? true : lua_toboolean(L, -1) != 0;
    lua_getfield(L, 1, "parameterize");
    parameterize = lua_toboolean(L, -1) != 0;
    lua_pop(L, 3);
  }
  lua_pushstring(L,
                 app::MacroRecorder::instance()
                   .generateLua(wrapTransaction, restore, parameterize)
                   .c_str());
  return 1;
}

int FxMacro_save(lua_State* L)
{
  const char* filename = luaL_checkstring(L, 1);
  bool wrapTransaction = false;
  bool restore = true;
  bool parameterize = false;
  if (lua_istable(L, 2)) {
    lua_getfield(L, 2, "transaction");
    wrapTransaction = lua_toboolean(L, -1) != 0;
    lua_getfield(L, 2, "restore");
    restore = lua_isnoneornil(L, -1) ? true : lua_toboolean(L, -1) != 0;
    lua_getfield(L, 2, "parameterize");
    parameterize = lua_toboolean(L, -1) != 0;
    lua_pop(L, 3);
  }
  lua_pushboolean(
    L,
    app::MacroRecorder::instance().save(filename, wrapTransaction, restore, parameterize));
  return 1;
}

// fxd.macro.saveToScripts(name, [opts]) -> path|nil
// Writes the macro into the user Scripts folder (File > Scripts menu),
// auto-suffixing -2/-3... instead of overwriting. opts.transaction wraps
// the replay in app.transaction; opts.restore (default true) emits the
// state-restore block; opts.parameterize extracts scalar params into a
// `local P = { ... }` table. Returns the written path or nil.
int FxMacro_saveToScripts(lua_State* L)
{
  const char* name = luaL_checkstring(L, 1);
  bool wrapTransaction = false;
  bool restore = true;
  bool parameterize = false;
  if (lua_istable(L, 2)) {
    lua_getfield(L, 2, "transaction");
    wrapTransaction = lua_toboolean(L, -1) != 0;
    lua_getfield(L, 2, "restore");
    restore = lua_isnoneornil(L, -1) ? true : lua_toboolean(L, -1) != 0;
    lua_getfield(L, 2, "parameterize");
    parameterize = lua_toboolean(L, -1) != 0;
    lua_pop(L, 3);
  }
  const std::string path =
    app::MacroRecorder::instance().saveToScriptsDir(name, wrapTransaction, restore, parameterize);
  if (path.empty())
    lua_pushnil(L);
  else
    lua_pushstring(L, path.c_str());
  return 1;
}

int FxMacro_clear(lua_State* L)
{
  app::MacroRecorder::instance().clear();
  return 0;
}

int FxMacro_recordManual(lua_State* L)
{
  const char* commandId = luaL_checkstring(L, 1);
  const char* paramsLua = luaL_optstring(L, 2, "");
  app::MacroRecorder::instance().recordManual(commandId, paramsLua);
  return 0;
}

const luaL_Reg kMacroFunctions[] = {
  { "start",        FxMacro_start        },
  { "stop",         FxMacro_stop         },
  { "isRecording",  FxMacro_isRecording  },
  { "stepCount",    FxMacro_stepCount    },
  { "history",      FxMacro_history      },
  { "fromHistory",  FxMacro_fromHistory  },
  { "generateLua",  FxMacro_generateLua  },
  { "save",         FxMacro_save         },
  { "saveToScripts", FxMacro_saveToScripts },
  { "clear",        FxMacro_clear        },
  { "recordManual", FxMacro_recordManual },
  { nullptr, nullptr },
};

// ---------------------------------------------------------------------------
// game-fx (2027-01-01): fxd.again - T1 "repeat last command, with optional
// overrides". Reuses the structured history ring; no state normalization so
// micro-adjustments apply to the current selection / fg color / layer / frame.
// (`repeat` is a Lua reserved word, so `fxd.repeat.last` is not valid Lua.)
// ---------------------------------------------------------------------------

std::string repeatLuaQuote(const std::string& s)
{
  std::string out = "\"";
  for (unsigned char c : s) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20) {
          char buf[8];
          std::snprintf(buf, sizeof(buf), "\\%03d", int(c));
          out += buf;
        }
        else out.push_back(char(c));
    }
  }
  out.push_back('"');
  return out;
}

std::map<std::string, std::string> repeatOverridesFromLua(lua_State* L, int idx)
{
  std::map<std::string, std::string> out;
  if (!lua_istable(L, idx))
    return out;
  lua_pushnil(L);
  while (lua_next(L, idx) != 0) {
    if (const char* k = lua_tostring(L, -2)) {
      std::string lit;
      if (lua_type(L, -1) == LUA_TSTRING) {
        size_t len = 0;
        const char* s = lua_tolstring(L, -1, &len);
        lit = repeatLuaQuote(std::string(s ? s : "", len));
      }
      else {
        const char* s = luaL_tolstring(L, -1, nullptr);
        lit = s ? s : "";
        lua_pop(L, 1);
      }
      out[k] = lit;
    }
    lua_pop(L, 1);
  }
  return out;
}

int FxRepeat_run(lua_State* L, int n, int overridesIdx)
{
  const auto ov = repeatOverridesFromLua(L, overridesIdx);
  const auto res = app::MacroRecorder::instance().repeatFromHistory(n, ov);
  lua_pushboolean(L, res.ok);
  if (!res.ok)
    lua_pushstring(L, res.error.c_str());
  return res.ok ? 1 : 2;
}

// fxd.again.last([overrides]) -> true | false, error
int FxRepeat_last(lua_State* L)
{
  return FxRepeat_run(L, 1, 1);
}

// fxd.again.lastN(n, [overrides]) -> true | false, error
int FxRepeat_lastN(lua_State* L)
{
  const lua_Integer n = luaL_checkinteger(L, 1);
  return FxRepeat_run(L, int(n), 2);
}

// fxd.again.info() -> commandId|nil (last history entry for verification)
int FxRepeat_info(lua_State* L)
{
  const auto& hist = app::MacroRecorder::instance().history();
  if (hist.empty())
    lua_pushnil(L);
  else
    lua_pushstring(L, hist.back().commandId.c_str());
  return 1;
}

int FxRepeat_clear(lua_State* L)
{
  app::MacroRecorder::instance().clearHistory();
  return 0;
}

const luaL_Reg kRepeatFunctions[] = {
  { "last",  FxRepeat_last  },
  { "lastN", FxRepeat_lastN },
  { "info",  FxRepeat_info  },
  { "clear", FxRepeat_clear },
  { nullptr, nullptr },
};

// ---------------------------------------------------------------------------
// game-fx (2027-01-01): fxd.palette - palette sort permutation + fast pixel
// remap. These walk the image buffer row-by-row (getPixelAddress) so indexed
// remaps are a byte LUT per pixel and RGB remaps a per-pixel compare, instead
// of per-pixel Lua calls (~200ms/1024^2 measured for the Lua loop).
// ---------------------------------------------------------------------------

// fxd.palette.sortPermutation(colors, by[, reverse]) -> perm
//   colors: array of Color/{r,g,b,a}; by: "lightness"|"hue"|"saturation"|
//   "luminance"|"rgb"; perm[newIndex(1-based)] = oldIndex(1-based); ties keep
//   the original palette order regardless of reverse.
int FxPalette_sortPermutation(lua_State* L)
{
  luaL_checktype(L, 1, LUA_TTABLE);
  std::vector<fxd::Color> pal;
  pal.reserve(size_t(lua_rawlen(L, 1)));
  for (lua_Integer i = 1;; ++i) {
    lua_rawgeti(L, 1, i);
    if (lua_isnil(L, -1)) { lua_pop(L, 1); break; }
    pal.push_back(colorArg(L, -1));
    lua_pop(L, 1);
  }
  const std::string by = luaL_optstring(L, 2, "lightness");
  fxd::PaletteSortKey key;
  if (by == "lightness") key = fxd::PaletteSortKey::Lightness;
  else if (by == "hue") key = fxd::PaletteSortKey::Hue;
  else if (by == "saturation") key = fxd::PaletteSortKey::Saturation;
  else if (by == "luminance") key = fxd::PaletteSortKey::Luminance;
  else if (by == "rgb") key = fxd::PaletteSortKey::Rgb;
  else return luaL_error(L, "fxd.palette.sortPermutation: by must be lightness, hue, saturation, luminance, or rgb (got '%s')", by.c_str());
  const bool reverse = lua_toboolean(L, 3) != 0;

  const std::vector<int> perm = fxd::paletteSortPermutation(pal, key, reverse);
  lua_newtable(L);
  for (size_t i = 0; i < perm.size(); ++i) {
    lua_pushinteger(L, lua_Integer(perm[i]) + 1);
    lua_rawseti(L, -2, lua_Integer(i) + 1);
  }
  return 1;
}

// Shared row-walker: calls fn(rowPtr, pixelCount) for each row.
template <typename Fn>
void walkImageRows(doc::Image* img, Fn fn)
{
  const int w = img->width(), h = img->height();
  if (w <= 0 || h <= 0) return;
  const size_t bpp = img->colorMode() == doc::ColorMode::INDEXED ? 1 : 4;
  const size_t rowBytes = size_t(w) * bpp;
  auto* base = img->getPixelAddress(0, 0);
  const size_t stride = h > 1
    ? reinterpret_cast<uintptr_t>(img->getPixelAddress(0, 1)) - reinterpret_cast<uintptr_t>(base)
    : rowBytes;
  for (int y = 0; y < h; ++y)
    fn(reinterpret_cast<uint8_t*>(base) + size_t(y) * stride, size_t(w));
}

// fxd.palette.remapIndexed(img, perm) -> changedCount
//   img: INDEXED Image; perm 1-based array where perm[new] = old (from
//   sortPermutation). Transparent slot 0 is never touched by a permutation
//   that leaves it in place.
int FxPalette_remapIndexed(lua_State* L)
{
  doc::Image* img = get_image_from_arg(L, 1);
  if (img->colorMode() != doc::ColorMode::INDEXED)
    luaL_error(L, "fxd.palette.remapIndexed expects an INDEXED image");
  luaL_checktype(L, 2, LUA_TTABLE);
  const lua_Integer n = lua_rawlen(L, 2);
  if (n < 1 || n > 256) return luaL_error(L, "fxd.palette.remapIndexed: perm must hold 1..256 entries");
  int lut[256];
  for (int i = 0; i < 256; ++i) lut[i] = -1;
  for (lua_Integer newI = 1; newI <= n; ++newI) {
    lua_rawgeti(L, 2, newI);
    const lua_Integer oldI = luaL_checkinteger(L, -1);
    lua_pop(L, 1);
    if (oldI < 1 || oldI > 256) return luaL_error(L, "fxd.palette.remapIndexed: perm entries must be 1..256");
    lut[int(oldI) - 1] = int(newI) - 1;
  }
  int changed = 0;
  walkImageRows(img, [&](uint8_t* row, size_t count) {
    changed += fxd::remapIndexedLUT(row, count, lut);
  });
  lua_pushinteger(L, changed);
  return 1;
}

// fxd.palette.remapRgb(img, fromColors, toColors) -> changedCount
//   img: RGB Image; from/to arrays of equal length; exact RGBA match including
//   alpha; first matching mapping wins.
int FxPalette_remapRgb(lua_State* L)
{
  doc::Image* img = get_image_from_arg(L, 1);
  if (img->colorMode() != doc::ColorMode::RGB)
    luaL_error(L, "fxd.palette.remapRgb expects an RGB image");
  luaL_checktype(L, 2, LUA_TTABLE);
  luaL_checktype(L, 3, LUA_TTABLE);
  const lua_Integer n = lua_rawlen(L, 2);
  if (n != lua_rawlen(L, 3)) return luaL_error(L, "fxd.palette.remapRgb: from and to must have the same length");
  std::vector<fxd::Color> from, to;
  from.reserve(size_t(n)); to.reserve(size_t(n));
  for (lua_Integer i = 1; i <= n; ++i) {
    lua_rawgeti(L, 2, i); from.push_back(colorArg(L, -1)); lua_pop(L, 1);
    lua_rawgeti(L, 3, i); to.push_back(colorArg(L, -1)); lua_pop(L, 1);
  }
  int changed = 0;
  walkImageRows(img, [&](uint8_t* row, size_t count) {
    changed += fxd::remapColorsExact(row, count, from.data(), to.data(), from.size());
  });
  lua_pushinteger(L, changed);
  return 1;
}

const luaL_Reg kColorFunctions[] = {
  { "toOklab",   FxColor_toOklab   },
  { "fromOklab", FxColor_fromOklab },
  { "toHsv",     FxColor_toHsv     },
  { "fromHsv",   FxColor_fromHsv   },
  { "deltaE",    FxColor_deltaE    },
  { "deltaE2000", FxColor_deltaE2000 },
  { "gamutMapOklch", FxColor_gamutMapOklch },
  { "luminance", FxColor_luminance },
  { "nearest",   FxColor_nearest   },
  { nullptr, nullptr },
};

const luaL_Reg kFunctions[] = {
  { "noise",    Fx_noise    },
  { "displace", Fx_displace },
  { "quantize", Fx_quantize },
  { "driver",   Fx_driver   },
  { "cable",    Fx_cable    },
  { "pixelate", Fx_pixelate },
  { "despeckle", Fx_despeckle },
  { "kuwahara", Fx_kuwahara },
  { "clahe", Fx_clahe },
  { "pixelize_photo", Fx_pixelizePhoto },
  { "rotsprite", Fx_rotsprite },
  { "rotate_shear", Fx_rotateShear },
  { "rotate_nearest", Fx_rotateNearest },
  { "errdiffuse", Fx_errdiffuse },
  { "map_palette", Fx_mapPalette },
  { "blue_noise_map", Fx_blueNoiseMap },
  { "extract_palette", Fx_extractPalette },
  { "ramp",     Fx_ramp     },
  { "height_to_normal", Fx_heightToNormal },
  { "height_shadow", Fx_heightShadow },
  { "gradient_map", Fx_gradientmap },
  { "autotile", Fx_autotile },
  { "autotile_godot", Fx_autotile_godot },
  { "autotile_ldtk", Fx_autotile_ldtk },
  { "godot_sprites", Fx_godot_sprites },
  { "listOps",  Fx_listOps  },
  { "listNamespaces", Fx_listNamespaces },
  { "commands", Fx_commands },
  { "commandEnabled", Fx_commandEnabled },
  { "color",    nullptr     }, // namespace placeholder; replaced by the sub-table in register_fxd_module
  { "palette",  nullptr     }, // namespace placeholder; replaced by the sub-table in register_fxd_module
  { "macro",    nullptr     }, // namespace placeholder; replaced by the sub-table in register_fxd_module
  { "again",    nullptr     }, // namespace placeholder; replaced by the sub-table in register_fxd_module
  { nullptr, nullptr },
};

// game-fx (2027-01-01): enumerate the fxd table from kFunctions itself (single
// source of truth). B66 was a hard-coded copy that silently missed new ops.
// listOps returns the OPERATIONS only (pure array, stable contract): image/
// generation ops. Introspection functions (listOps, listNamespaces, commands,
// commandEnabled) and namespaces are excluded - they are discovery surface,
// not operations. Keep this exclusion list in sync with kFunctions.
int Fx_listOps(lua_State* L)
{
  lua_newtable(L);
  int i = 1;
  for (const luaL_Reg* f = kFunctions; f->name; ++f) {
    if (f->func == nullptr) continue;                                      // namespace
    if (f->func == Fx_listOps || f->func == Fx_listNamespaces ||
        f->func == Fx_commands || f->func == Fx_commandEnabled) continue;  // introspection
    lua_pushstring(L, f->name);
    lua_rawseti(L, -2, i++);
  }
  return 1;
}

int Fx_listNamespaces(lua_State* L)
{
  lua_newtable(L);
  int i = 1;
  for (const luaL_Reg* f = kFunctions; f->name; ++f) {
    if (f->func != nullptr) continue;
    lua_pushstring(L, f->name);
    lua_rawseti(L, -2, i++);
  }
  return 1;
}

} // namespace

const luaL_Reg kPaletteFunctions[] = {
  { "sortPermutation", FxPalette_sortPermutation },
  { "mergePalettes",   FxPalette_mergePalettes   },
  { "remapIndexed",    FxPalette_remapIndexed    },
  { "remapRgb",        FxPalette_remapRgb        },
  { nullptr, nullptr },
};

void register_fxd_module(lua_State* L)
{
  lua_newtable(L);
  luaL_setfuncs(L, kFunctions, 0);
  // Namespace sub-tables ("color"/"palette" entries in kFunctions are nil
  // placeholders so listOps/listNamespaces stay in sync; replaced here).
  lua_newtable(L);
  luaL_setfuncs(L, kColorFunctions, 0);
  lua_setfield(L, -2, "color");
  lua_newtable(L);
  luaL_setfuncs(L, kPaletteFunctions, 0);
  lua_setfield(L, -2, "palette");
  lua_newtable(L);
  luaL_setfuncs(L, kMacroFunctions, 0);
  lua_setfield(L, -2, "macro");
  lua_newtable(L);
  luaL_setfuncs(L, kRepeatFunctions, 0);
  lua_setfield(L, -2, "again");
  lua_pushvalue(L, -1);
  lua_setglobal(L, "fxd");
  lua_pop(L, 1);
}

}} // namespace app::script
