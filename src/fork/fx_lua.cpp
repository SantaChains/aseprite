// game-fx: Lua bridge for fxd procedural operators. Exposes global table
// `fxd`. Pixel math runs on new RGBA Image objects and never mutates input
// images in place, so callers write back via cel.image setter for one undo
// step.
#include "fork/fx_op.h"

#include "base/debug.h"
#include "app/script/engine.h"
#include "app/script/luacpp.h"
#include "doc/color_mode.h"
#include "doc/image.h"
#include "doc/primitives.h"

#include <string>
#include <vector>

namespace app { namespace script {

namespace {

int optInt(lua_State* L, int t, const char* key, int def)
{
  lua_getfield(L, t, key);
  int v = lua_isnil(L, -1) ? def : static_cast<int>(luaL_checkinteger(L, -1));
  lua_pop(L, 1);
  return v;
}

double optNum(lua_State* L, int t, const char* key, double def)
{
  lua_getfield(L, t, key);
  double v = lua_isnil(L, -1) ? def : luaL_checknumber(L, -1);
  lua_pop(L, 1);
  return v;
}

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
    auto ch = [&](const char* shortK, const char* longK, uint8_t dv) -> uint8_t {
      lua_getfield(L, -1, shortK);
      if (lua_isnil(L, -1)) {
        lua_pop(L, 1);
        lua_getfield(L, -1, longK);
      }
      const uint8_t v = lua_isnil(L, -1) ? dv : static_cast<uint8_t>(luaL_checkinteger(L, -1));
      lua_pop(L, 1);
      return v;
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

int Fx_noise(lua_State* L)
{
  requireTable(L, 1, "noise");
  fxd::NoiseParams p;
  p.width = optInt(L, 1, "width", 64);
  p.height = optInt(L, 1, "height", p.width);
  p.periodX = optInt(L, 1, "periodX", optInt(L, 1, "scale", 8));
  p.periodY = optInt(L, 1, "periodY", optInt(L, 1, "scale", 8));
  p.seed = static_cast<uint32_t>(optInt(L, 1, "seed", 1));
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
  if (!hasOpts && !lua_isnil(L, 3)) luaL_error(L, "fxd.displace opts must be a table");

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
  if (!hasOpts && !lua_isnil(L, 2)) luaL_error(L, "fxd.quantize opts must be a table");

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
  }
  if (p.levels < 2 || p.levels > 256)
    return luaL_error(L, "fxd.quantize: levels must be in 2..256");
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
  if (!hasOpts && !lua_isnil(L, 2)) luaL_error(L, "fxd.driver opts must be a table");
  const int frame = static_cast<int>(luaL_checkinteger(L, 3));
  const int total = static_cast<int>(luaL_checkinteger(L, 4));
  if (total < 1) return luaL_error(L, "fxd.driver: totalFrames must be >= 1");

  const double base = hasOpts ? optNum(L, 2, "base", 0.0) : 0.0;
  const double amp = hasOpts ? optNum(L, 2, "amplitude", 1.0) : 1.0;
  const int cycles = hasOpts ? optInt(L, 2, "cycles", 1) : 1;
  const double phase = hasOpts ? optNum(L, 2, "phase", 0.0) : 0.0;
  const uint32_t seed = static_cast<uint32_t>(hasOpts ? optInt(L, 2, "seed", 1) : 1);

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
  const int frame = static_cast<int>(luaL_checkinteger(L, 2));
  const int total = static_cast<int>(luaL_checkinteger(L, 3));
  if (total < 1) return luaL_error(L, "fxd.cable: totalFrames must be >= 1");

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
  p.seed = static_cast<uint32_t>(optInt(L, 1, "seed", 1));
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
  p.thickness = optNum(L, 1, "thickness", 2.0);
  p.thicknessEnd = optNum(L, 1, "thicknessEnd", -1.0);
  p.color = optColor(L, 1, "color", fxd::Color{255, 255, 255, 255});
  p.outlineColor = optColor(L, 1, "outlineColor", fxd::Color{0, 0, 0, 255});
  p.outline = optBool(L, 1, "outline", false);

  const fxd::PixelBuf out = fxd::cableFrameRgba(p, frame, total);
  pushRgbaImage(L, out, p.width, p.height);
  return 1;
}

int Fx_listOps(lua_State* L)
{
  const char* names[] = {"noise", "displace", "quantize", "driver", "cable"};
  lua_newtable(L);
  int i = 1;
  for (const char* n : names) {
    lua_pushstring(L, n);
    lua_rawseti(L, -2, i++);
  }
  return 1;
}

const luaL_Reg kFunctions[] = {
  { "noise",    Fx_noise    },
  { "displace", Fx_displace },
  { "quantize", Fx_quantize },
  { "driver",   Fx_driver   },
  { "cable",    Fx_cable    },
  { "listOps",  Fx_listOps  },
  { nullptr, nullptr },
};

} // namespace

void register_fxd_module(lua_State* L)
{
  lua_newtable(L);
  luaL_setfuncs(L, kFunctions, 0);
  lua_pushvalue(L, -1);
  lua_setglobal(L, "fxd");
  lua_pop(L, 1);
}

}} // namespace app::script
