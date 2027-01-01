// Aseprite
// Copyright (C) 2019-2025  Igara Studio S.A.
//
// This program is distributed under the terms of
// the End-User License Agreement for Aseprite.

#ifdef HAVE_CONFIG_H
  #include "config.h"
#endif

#include "app/commands/new_params.h"

#include "app/app.h"
#include "app/color.h"
#include "app/console.h"
#include "app/doc_exporter.h"
#include "app/load_matrix.h"
#include "app/pref/preferences.h"
#include "app/sprite_sheet_type.h"
#include "app/tools/ink_type.h"
#include "base/convert_to.h"
#include "base/split_string.h"
#include "base/string.h"
#include "doc/algorithm/resize_image.h"
#include "doc/anidir.h"
#include "doc/color_mode.h"
#include "doc/fit_criteria.h"
#include "doc/rgbmap_algorithm.h"
#include "filters/color_curve.h"
#include "filters/hue_saturation_filter.h"
#include "filters/outline_filter.h"
#include "filters/tiled_mode.h"
#include "gfx/rect.h"
#include "gfx/size.h"
#include "render/dithering_algorithm.h"

#include <charconv>
#include <cstdio>

#ifdef ENABLE_SCRIPTING
  #include "app/script/engine.h"
  #include "app/script/luacpp.h"
  #include "app/script/values.h"
#endif

namespace app {

//////////////////////////////////////////////////////////////////////
// game-fx (2027-01-01): canonical value serialization (toString /
// toLuaLiteral) so command params can be recorded and introspected.
//////////////////////////////////////////////////////////////////////

namespace {

std::string luaQuoteString(const std::string& s)
{
  std::string out = "\"";
  for (unsigned char c : s) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      case '\0': out += "\\0"; break;
      default:
        if (c < 0x20) {
          char buf[8];
          std::snprintf(buf, sizeof(buf), "\\%03d", int(c));
          out += buf;
        }
        else
          out.push_back(char(c));
    }
  }
  out.push_back('"');
  return out;
}

std::string doubleToStr(double v)
{
  char buf[64];
  const auto res = std::to_chars(buf, buf + sizeof(buf), v);
  if (res.ec != std::errc()) {
    std::snprintf(buf, sizeof(buf), "%.17g", v);
    return std::string(buf);
  }
  return std::string(buf, res.ptr);
}

std::string quoted(const char* s) { return luaQuoteString(s); }

} // anonymous namespace

template<>
std::string Param<bool>::toString() const
{
  return m_value ? "true" : "false";
}

template<>
std::string Param<bool>::toLuaLiteral() const
{
  return m_value ? "true" : "false";
}

template<>
std::string Param<int>::toString() const
{
  return std::to_string(m_value);
}

template<>
std::string Param<int>::toLuaLiteral() const
{
  return std::to_string(m_value);
}

template<>
std::string Param<double>::toString() const
{
  return doubleToStr(m_value);
}

template<>
std::string Param<double>::toLuaLiteral() const
{
  return doubleToStr(m_value);
}

template<>
std::string Param<std::string>::toString() const
{
  return m_value;
}

template<>
std::string Param<std::string>::toLuaLiteral() const
{
  return luaQuoteString(m_value);
}

template<>
std::string Param<gfx::Size>::toString() const
{
  return std::to_string(m_value.w) + "," + std::to_string(m_value.h);
}

template<>
std::string Param<gfx::Size>::toLuaLiteral() const
{
  return "{ w = " + std::to_string(m_value.w) + ", h = " + std::to_string(m_value.h) + " }";
}

template<>
std::string Param<gfx::Rect>::toString() const
{
  return std::to_string(m_value.x) + "," + std::to_string(m_value.y) + "," +
         std::to_string(m_value.w) + "," + std::to_string(m_value.h);
}

template<>
std::string Param<gfx::Rect>::toLuaLiteral() const
{
  return "{ x = " + std::to_string(m_value.x) + ", y = " + std::to_string(m_value.y) +
         ", w = " + std::to_string(m_value.w) + ", h = " + std::to_string(m_value.h) + " }";
}

template<>
std::string Param<doc::algorithm::ResizeMethod>::toString() const
{
  switch (m_value) {
    case doc::algorithm::RESIZE_METHOD_BILINEAR: return "bilinear";
    case doc::algorithm::RESIZE_METHOD_ROTSPRITE: return "rotsprite";
    default: return "nearest";
  }
}

template<>
std::string Param<doc::algorithm::ResizeMethod>::toLuaLiteral() const
{
  return quoted(toString().c_str());
}

template<>
std::string Param<app::SpriteSheetType>::toString() const
{
  switch (m_value) {
    case app::SpriteSheetType::Horizontal: return "horizontal";
    case app::SpriteSheetType::Vertical: return "vertical";
    case app::SpriteSheetType::Rows: return "rows";
    case app::SpriteSheetType::Columns: return "columns";
    case app::SpriteSheetType::Packed: return "packed";
    default: return "none";
  }
}

template<>
std::string Param<app::SpriteSheetType>::toLuaLiteral() const
{
  return quoted(toString().c_str());
}

template<>
std::string Param<app::SpriteSheetDataFormat>::toString() const
{
  return m_value == app::SpriteSheetDataFormat::JsonArray ? "json-array" : "json-hash";
}

template<>
std::string Param<app::SpriteSheetDataFormat>::toLuaLiteral() const
{
  return quoted(toString().c_str());
}

template<>
std::string Param<doc::ColorMode>::toString() const
{
  switch (m_value) {
    case doc::ColorMode::GRAYSCALE: return "grayscale";
    case doc::ColorMode::INDEXED: return "indexed";
    default: return "rgb";
  }
}

template<>
std::string Param<doc::ColorMode>::toLuaLiteral() const
{
  return quoted(toString().c_str());
}

template<>
std::string Param<doc::AniDir>::toString() const
{
  return doc::convert_anidir_to_string(m_value);
}

template<>
std::string Param<doc::AniDir>::toLuaLiteral() const
{
  return quoted(doc::convert_anidir_to_string(m_value).c_str());
}

template<>
std::string Param<app::Color>::toString() const
{
  return m_value.toString();
}

template<>
std::string Param<app::Color>::toLuaLiteral() const
{
  const app::Color& c = m_value;
  switch (c.getType()) {
    case Color::MaskType:
      return "Color()";
    case Color::RgbType:
      return "Color(" + std::to_string(c.getRed()) + ", " + std::to_string(c.getGreen()) +
             ", " + std::to_string(c.getBlue()) + ", " + std::to_string(c.getAlpha()) + ")";
    case Color::GrayType:
      return "{ gray = " + std::to_string(c.getGray()) + ", alpha = " +
             std::to_string(c.getAlpha()) + " }";
    case Color::IndexType:
      return "{ index = " + std::to_string(c.getIndex()) + " }";
    case Color::HsvType:
      return "{ h = " + doubleToStr(c.getHsvHue()) + ", s = " + doubleToStr(c.getHsvSaturation()) +
             ", v = " + doubleToStr(c.getHsvValue()) + ", a = " + std::to_string(c.getAlpha()) + " }";
    case Color::HslType:
      return "{ h = " + doubleToStr(c.getHslHue()) + ", s = " + doubleToStr(c.getHslSaturation()) +
             ", l = " + doubleToStr(c.getHslLightness()) + ", a = " + std::to_string(c.getAlpha()) +
             " }";
    case Color::TileType:
      return "{ tile = " + std::to_string(c.getTile()) + " }";
  }
  return "Color()";
}

template<>
std::string Param<filters::TiledMode>::toString() const
{
  switch (m_value) {
    case filters::TiledMode::BOTH: return "both";
    case filters::TiledMode::X_AXIS: return "x";
    case filters::TiledMode::Y_AXIS: return "y";
    default: return "none";
  }
}

template<>
std::string Param<filters::TiledMode>::toLuaLiteral() const
{
  return quoted(toString().c_str());
}

template<>
std::string Param<filters::OutlineFilter::Place>::toString() const
{
  return m_value == filters::OutlineFilter::Place::Inside ? "inside" : "outside";
}

template<>
std::string Param<filters::OutlineFilter::Place>::toLuaLiteral() const
{
  return quoted(toString().c_str());
}

template<>
std::string Param<filters::OutlineFilter::Matrix>::toString() const
{
  switch (m_value) {
    case filters::OutlineFilter::Matrix::Circle: return "circle";
    case filters::OutlineFilter::Matrix::Square: return "square";
    case filters::OutlineFilter::Matrix::Horizontal: return "horizontal";
    case filters::OutlineFilter::Matrix::Vertical: return "vertical";
    default: return "none";
  }
}

template<>
std::string Param<filters::OutlineFilter::Matrix>::toLuaLiteral() const
{
  return quoted(toString().c_str());
}

template<>
std::string Param<filters::HueSaturationFilter::Mode>::toString() const
{
  switch (m_value) {
    case filters::HueSaturationFilter::Mode::HSV_MUL: return "hsv";
    case filters::HueSaturationFilter::Mode::HSV_ADD: return "hsv_add";
    case filters::HueSaturationFilter::Mode::HSL_ADD: return "hsl_add";
    default: return "hsl_mul";
  }
}

template<>
std::string Param<filters::HueSaturationFilter::Mode>::toLuaLiteral() const
{
  return quoted(toString().c_str());
}

template<>
std::string Param<filters::ColorCurve>::toString() const
{
  std::string out;
  for (const gfx::Point& pt : m_value) {
    if (!out.empty()) out += ",";
    out += std::to_string(pt.x) + "," + std::to_string(pt.y);
  }
  return out;
}

template<>
std::string Param<filters::ColorCurve>::toLuaLiteral() const
{
  std::string out = "{";
  bool first = true;
  for (const gfx::Point& pt : m_value) {
    if (!first) out += ", ";
    first = false;
    out += "{ x = " + std::to_string(pt.x) + ", y = " + std::to_string(pt.y) + " }";
  }
  out += "}";
  return out;
}

template<>
std::string Param<tools::InkType>::toString() const
{
  return tools::ink_type_to_string_id(m_value);
}

template<>
std::string Param<tools::InkType>::toLuaLiteral() const
{
  return quoted(tools::ink_type_to_string_id(m_value).c_str());
}

template<>
std::string Param<doc::RgbMapAlgorithm>::toString() const
{
  switch (m_value) {
    case doc::RgbMapAlgorithm::OCTREE: return "octree";
    case doc::RgbMapAlgorithm::RGB5A3: return "rgb5a3";
    default: return "default";
  }
}

template<>
std::string Param<doc::RgbMapAlgorithm>::toLuaLiteral() const
{
  return quoted(toString().c_str());
}

template<>
std::string Param<gen::SelectionMode>::toString() const
{
  switch (m_value) {
    case gen::SelectionMode::REPLACE: return "replace";
    case gen::SelectionMode::ADD: return "add";
    case gen::SelectionMode::SUBTRACT: return "subtract";
    case gen::SelectionMode::INTERSECT: return "intersect";
    default: return "default";
  }
}

template<>
std::string Param<gen::SelectionMode>::toLuaLiteral() const
{
  return quoted(toString().c_str());
}

template<>
std::string Param<doc::FitCriteria>::toString() const
{
  switch (m_value) {
    case doc::FitCriteria::RGB: return "rgb";
    case doc::FitCriteria::linearizedRGB: return "linearizedRGB";
    case doc::FitCriteria::CIEXYZ: return "ciexyz";
    case doc::FitCriteria::CIELAB: return "cielab";
    default: return "default";
  }
}

template<>
std::string Param<doc::FitCriteria>::toLuaLiteral() const
{
  return quoted(toString().c_str());
}

template<>
std::string Param<render::DitheringAlgorithm>::toString() const
{
  switch (m_value) {
    case render::DitheringAlgorithm::Ordered: return "ordered";
    case render::DitheringAlgorithm::Old: return "old";
    case render::DitheringAlgorithm::ErrorDiffusion: return "error-diffusion";
    default: return "none";
  }
}

template<>
std::string Param<render::DitheringAlgorithm>::toLuaLiteral() const
{
  return quoted(toString().c_str());
}

template<>
std::string Param<app::gen::ToGrayAlgorithm>::toString() const
{
  switch (m_value) {
    case gen::ToGrayAlgorithm::LUMA: return "luma";
    case gen::ToGrayAlgorithm::HSV: return "hsv";
    case gen::ToGrayAlgorithm::HSL: return "hsl";
    default: return "default";
  }
}

template<>
std::string Param<app::gen::ToGrayAlgorithm>::toLuaLiteral() const
{
  return quoted(toString().c_str());
}


//////////////////////////////////////////////////////////////////////
// Convert values from strings (e.g. useful for values from gui.xml)
//////////////////////////////////////////////////////////////////////

template<>
void Param<bool>::fromString(const std::string& value)
{
  setValue(value == "1" || value == "true");
}

template<>
void Param<int>::fromString(const std::string& value)
{
  setValue(base::convert_to<int>(value));
}

template<>
void Param<double>::fromString(const std::string& value)
{
  setValue(base::convert_to<double>(value));
}

template<>
void Param<std::string>::fromString(const std::string& value)
{
  setValue(value);
}

template<>
void Param<gfx::Size>::fromString(const std::string& value)
{
  gfx::Size size;
  std::vector<std::string> parts;
  base::split_string(value, parts, ",");
  if (parts.size() == 2) {
    size.w = base::convert_to<int>(parts[0]);
    size.h = base::convert_to<int>(parts[1]);
  }
  setValue(size);
}

template<>
void Param<gfx::Rect>::fromString(const std::string& value)
{
  gfx::Rect rect;
  std::vector<std::string> parts;
  base::split_string(value, parts, ",");
  if (parts.size() == 4) {
    rect.x = base::convert_to<int>(parts[0]);
    rect.y = base::convert_to<int>(parts[1]);
    rect.w = base::convert_to<int>(parts[2]);
    rect.h = base::convert_to<int>(parts[3]);
  }
  setValue(rect);
}

template<>
void Param<doc::algorithm::ResizeMethod>::fromString(const std::string& value)
{
  if (base::utf8_icmp(value, "bilinear") == 0)
    setValue(doc::algorithm::RESIZE_METHOD_BILINEAR);
  else if (base::utf8_icmp(value, "rotsprite") == 0)
    setValue(doc::algorithm::RESIZE_METHOD_ROTSPRITE);
  else
    setValue(doc::algorithm::ResizeMethod::RESIZE_METHOD_NEAREST_NEIGHBOR);
}

template<>
void Param<app::SpriteSheetType>::fromString(const std::string& value)
{
  if (value == "horizontal")
    setValue(app::SpriteSheetType::Horizontal);
  else if (value == "vertical")
    setValue(app::SpriteSheetType::Vertical);
  else if (value == "rows")
    setValue(app::SpriteSheetType::Rows);
  else if (value == "columns")
    setValue(app::SpriteSheetType::Columns);
  else if (value == "packed")
    setValue(app::SpriteSheetType::Packed);
  else
    setValue(app::SpriteSheetType::None);
}

template<>
void Param<app::SpriteSheetDataFormat>::fromString(const std::string& value)
{
  // JsonArray, json-array, json_array, etc.
  if (base::utf8_icmp(value, "JsonArray") == 0 || base::utf8_icmp(value, "json-array") == 0 ||
      base::utf8_icmp(value, "json_array") == 0)
    setValue(app::SpriteSheetDataFormat::JsonArray);
  else
    setValue(app::SpriteSheetDataFormat::JsonHash);
}

template<>
void Param<doc::ColorMode>::fromString(const std::string& value)
{
  if (base::utf8_icmp(value, "rgb") == 0)
    setValue(doc::ColorMode::RGB);
  else if (base::utf8_icmp(value, "gray") == 0 || base::utf8_icmp(value, "grayscale") == 0)
    setValue(doc::ColorMode::GRAYSCALE);
  else if (base::utf8_icmp(value, "indexed") == 0)
    setValue(doc::ColorMode::INDEXED);
  else
    setValue(doc::ColorMode::RGB);
}

template<>
void Param<doc::AniDir>::fromString(const std::string& value)
{
  setValue(doc::convert_string_to_anidir(value));
}

template<>
void Param<app::Color>::fromString(const std::string& value)
{
  setValue(app::Color::fromString(value));
}

template<>
void Param<filters::TiledMode>::fromString(const std::string& value)
{
  if (base::utf8_icmp(value, "both") == 0)
    setValue(filters::TiledMode::BOTH);
  else if (base::utf8_icmp(value, "x") == 0)
    setValue(filters::TiledMode::X_AXIS);
  else if (base::utf8_icmp(value, "y") == 0)
    setValue(filters::TiledMode::Y_AXIS);
  else
    setValue(filters::TiledMode::NONE);
}

template<>
void Param<filters::OutlineFilter::Place>::fromString(const std::string& value)
{
  if (base::utf8_icmp(value, "inside") == 0)
    setValue(filters::OutlineFilter::Place::Inside);
  else
    setValue(filters::OutlineFilter::Place::Outside);
}

template<>
void Param<filters::OutlineFilter::Matrix>::fromString(const std::string& value)
{
  if (base::utf8_icmp(value, "circle") == 0)
    setValue(filters::OutlineFilter::Matrix::Circle);
  else if (base::utf8_icmp(value, "square") == 0)
    setValue(filters::OutlineFilter::Matrix::Square);
  else if (base::utf8_icmp(value, "horizontal") == 0)
    setValue(filters::OutlineFilter::Matrix::Horizontal);
  else if (base::utf8_icmp(value, "vertical") == 0)
    setValue(filters::OutlineFilter::Matrix::Vertical);
  else
    setValue((filters::OutlineFilter::Matrix)0);
}

template<>
void Param<filters::HueSaturationFilter::Mode>::fromString(const std::string& value)
{
  if (base::utf8_icmp(value, "hsv") == 0 || base::utf8_icmp(value, "hsv_mul") == 0)
    setValue(filters::HueSaturationFilter::Mode::HSV_MUL);
  else if (base::utf8_icmp(value, "hsv_add") == 0)
    setValue(filters::HueSaturationFilter::Mode::HSV_ADD);
  else if (base::utf8_icmp(value, "hsl_add") == 0)
    setValue(filters::HueSaturationFilter::Mode::HSL_ADD);
  else
    setValue(filters::HueSaturationFilter::Mode::HSL_MUL);
}

template<>
void Param<filters::ColorCurve>::fromString(const std::string& value)
{
  filters::ColorCurve curve;
  std::vector<std::string> parts;
  base::split_string(value, parts, ",");
  for (int i = 0; i + 1 < int(parts.size()); i += 2) {
    curve.addPoint(
      gfx::Point(base::convert_to<int>(parts[i]), base::convert_to<int>(parts[i + 1])));
  }
  setValue(curve);
}

template<>
void Param<tools::InkType>::fromString(const std::string& value)
{
  setValue(tools::string_id_to_ink_type(value));
}

template<>
void Param<doc::RgbMapAlgorithm>::fromString(const std::string& value)
{
  if (base::utf8_icmp(value, "octree") == 0)
    setValue(doc::RgbMapAlgorithm::OCTREE);
  else if (base::utf8_icmp(value, "rgb5a3") == 0)
    setValue(doc::RgbMapAlgorithm::RGB5A3);
  else
    setValue(doc::RgbMapAlgorithm::DEFAULT);
}

template<>
void Param<gen::SelectionMode>::fromString(const std::string& value)
{
  if (base::utf8_icmp(value, "replace") == 0)
    setValue(gen::SelectionMode::REPLACE);
  else if (base::utf8_icmp(value, "add") == 0)
    setValue(gen::SelectionMode::ADD);
  else if (base::utf8_icmp(value, "subtract") == 0)
    setValue(gen::SelectionMode::SUBTRACT);
  else if (base::utf8_icmp(value, "intersect") == 0)
    setValue(gen::SelectionMode::INTERSECT);
  else
    setValue(gen::SelectionMode::DEFAULT);
}

template<>
void Param<doc::FitCriteria>::fromString(const std::string& value)
{
  if (base::utf8_icmp(value, "rgb") == 0)
    setValue(doc::FitCriteria::RGB);
  else if (base::utf8_icmp(value, "linearizedRGB") == 0)
    setValue(doc::FitCriteria::linearizedRGB);
  else if (base::utf8_icmp(value, "ciexyz") == 0)
    setValue(doc::FitCriteria::CIEXYZ);
  else if (base::utf8_icmp(value, "cielab") == 0)
    setValue(doc::FitCriteria::CIELAB);
  else
    setValue(doc::FitCriteria::DEFAULT);
}

template<>
void Param<render::DitheringAlgorithm>::fromString(const std::string& value)
{
  if (base::utf8_icmp(value, "ordered") == 0)
    setValue(render::DitheringAlgorithm::Ordered);
  else if (base::utf8_icmp(value, "old") == 0)
    setValue(render::DitheringAlgorithm::Old);
  else if (base::utf8_icmp(value, "error-diffusion") == 0)
    setValue(render::DitheringAlgorithm::ErrorDiffusion);
  else
    setValue(render::DitheringAlgorithm::None);
}

template<>
void Param<app::gen::ToGrayAlgorithm>::fromString(const std::string& value)
{
  if (base::utf8_icmp(value, "luma") == 0)
    setValue(gen::ToGrayAlgorithm::LUMA);
  else if (base::utf8_icmp(value, "hsv") == 0)
    setValue(gen::ToGrayAlgorithm::HSV);
  else if (base::utf8_icmp(value, "hsl") == 0)
    setValue(gen::ToGrayAlgorithm::HSL);
  else
    setValue(gen::ToGrayAlgorithm::DEFAULT);
}

//////////////////////////////////////////////////////////////////////
// Convert values from Lua
//////////////////////////////////////////////////////////////////////

#ifdef ENABLE_SCRIPTING

template<>
void Param<bool>::fromLua(lua_State* L, int index)
{
  setValue(lua_toboolean(L, index));
}

template<>
void Param<int>::fromLua(lua_State* L, int index)
{
  setValue(lua_tointeger(L, index));
}

template<>
void Param<double>::fromLua(lua_State* L, int index)
{
  setValue(lua_tonumber(L, index));
}

template<>
void Param<std::string>::fromLua(lua_State* L, int index)
{
  if (const char* s = lua_tostring(L, index))
    setValue(s);
  else
    setValue(std::string());
}

template<>
void Param<gfx::Size>::fromLua(lua_State* L, int index)
{
  setValue(script::convert_args_into_size(L, index));
}

template<>
void Param<gfx::Rect>::fromLua(lua_State* L, int index)
{
  setValue(script::convert_args_into_rect(L, index));
}

template<>
void Param<doc::algorithm::ResizeMethod>::fromLua(lua_State* L, int index)
{
  if (lua_type(L, index) == LUA_TSTRING)
    fromString(lua_tostring(L, index));
  else
    setValue((doc::algorithm::ResizeMethod)lua_tointeger(L, index));
}

template<>
void Param<app::SpriteSheetType>::fromLua(lua_State* L, int index)
{
  if (lua_type(L, index) == LUA_TSTRING)
    fromString(lua_tostring(L, index));
  else
    setValue((app::SpriteSheetType)lua_tointeger(L, index));
}

template<>
void Param<app::SpriteSheetDataFormat>::fromLua(lua_State* L, int index)
{
  if (lua_type(L, index) == LUA_TSTRING)
    fromString(lua_tostring(L, index));
  else
    setValue((app::SpriteSheetDataFormat)lua_tointeger(L, index));
}

template<>
void Param<doc::ColorMode>::fromLua(lua_State* L, int index)
{
  if (lua_type(L, index) == LUA_TSTRING)
    fromString(lua_tostring(L, index));
  else
    setValue((doc::ColorMode)lua_tointeger(L, index));
}

template<>
void Param<doc::AniDir>::fromLua(lua_State* L, int index)
{
  if (lua_type(L, index) == LUA_TSTRING)
    fromString(lua_tostring(L, index));
  else
    setValue((doc::AniDir)lua_tointeger(L, index));
}

template<>
void Param<app::Color>::fromLua(lua_State* L, int index)
{
  setValue(script::convert_args_into_color(L, index));
}

template<>
void Param<filters::TiledMode>::fromLua(lua_State* L, int index)
{
  if (lua_type(L, index) == LUA_TSTRING)
    fromString(lua_tostring(L, index));
  else
    setValue((filters::TiledMode)lua_tointeger(L, index));
}

template<>
void Param<filters::OutlineFilter::Place>::fromLua(lua_State* L, int index)
{
  if (lua_type(L, index) == LUA_TSTRING)
    fromString(lua_tostring(L, index));
  else
    setValue((filters::OutlineFilter::Place)lua_tointeger(L, index));
}

template<>
void Param<filters::OutlineFilter::Matrix>::fromLua(lua_State* L, int index)
{
  if (lua_type(L, index) == LUA_TSTRING)
    fromString(lua_tostring(L, index));
  else
    setValue((filters::OutlineFilter::Matrix)lua_tointeger(L, index));
}

template<>
void Param<filters::HueSaturationFilter::Mode>::fromLua(lua_State* L, int index)
{
  if (lua_type(L, index) == LUA_TSTRING)
    fromString(lua_tostring(L, index));
  else
    setValue((filters::HueSaturationFilter::Mode)lua_tointeger(L, index));
}

template<>
void Param<filters::ColorCurve>::fromLua(lua_State* L, int index)
{
  if (lua_type(L, index) == LUA_TSTRING)
    fromString(lua_tostring(L, index));
  else if (lua_type(L, index) == LUA_TTABLE) {
    filters::ColorCurve curve;
    lua_pushnil(L);
    while (lua_next(L, -2) != 0) {
      gfx::Point pt = script::convert_args_into_point(L, -1);
      curve.addPoint(pt);
      lua_pop(L, 1);
    }
    setValue(curve);
  }
}

template<>
void Param<tools::InkType>::fromLua(lua_State* L, int index)
{
  setValue(script::get_value_from_lua<tools::InkType>(L, index));
}

template<>
void Param<doc::RgbMapAlgorithm>::fromLua(lua_State* L, int index)
{
  if (lua_type(L, index) == LUA_TSTRING)
    fromString(lua_tostring(L, index));
  else
    setValue((doc::RgbMapAlgorithm)lua_tointeger(L, index));
}

template<>
void Param<gen::SelectionMode>::fromLua(lua_State* L, int index)
{
  if (lua_type(L, index) == LUA_TSTRING)
    fromString(lua_tostring(L, index));
  else
    setValue((gen::SelectionMode)lua_tointeger(L, index));
}

template<>
void Param<doc::FitCriteria>::fromLua(lua_State* L, int index)
{
  if (lua_type(L, index) == LUA_TSTRING)
    fromString(lua_tostring(L, index));
  else
    setValue((doc::FitCriteria)lua_tointeger(L, index));
}

template<>
void Param<render::DitheringAlgorithm>::fromLua(lua_State* L, int index)
{
  if (lua_type(L, index) == LUA_TSTRING)
    fromString(lua_tostring(L, index));
  else
    setValue((render::DitheringAlgorithm)lua_tointeger(L, index));
}

template<>
void Param<app::gen::ToGrayAlgorithm>::fromLua(lua_State* L, int index)
{
  if (lua_type(L, index) == LUA_TSTRING)
    fromString(lua_tostring(L, index));
  else
    setValue((app::gen::ToGrayAlgorithm)lua_tointeger(L, index));
}

void CommandWithNewParamsBase::loadParamsFromLuaTable(lua_State* L, int index)
{
  onResetValues();
  if (lua_istable(L, index)) {
    lua_pushnil(L);
    while (lua_next(L, index) != 0) {
      if (const char* k = lua_tostring(L, -2)) {
        if (ParamBase* p = onGetParam(k))
          p->fromLua(L, -1);
      }
      lua_pop(L, 1); // Pop the value, leave the key
    }
  }
  m_skipLoadParams = true;
}

#endif // ENABLE_SCRIPTING

std::vector<SerializedParamLua>
CommandWithNewParamsBase::serializedParamsList(bool* anySet) const
{
  std::vector<SerializedParamLua> out;
  forEachParam([&](const std::string& id, const ParamBase& p) {
    if (!p.isSet())
      return;
    out.push_back(
      SerializedParamLua{ id, p.toLuaLiteral(), p.isScalarValue() });
  });
  if (anySet)
    *anySet = !out.empty();
  return out;
}

std::string CommandWithNewParamsBase::serializeParamsLua(bool* anySet) const
{
  std::string out;
  bool any = false;
  forEachParam([&](const std::string& id, const ParamBase& p) {
    if (!p.isSet())
      return;
    if (any)
      out += ", ";
    out += id + " = " + p.toLuaLiteral();
    any = true;
  });
  if (anySet)
    *anySet = any;
  return out;
}

bool CommandWithNewParamsBase::anyParamSet() const
{
  bool any = false;
  forEachParam([&](const std::string&, const ParamBase& p) {
    if (p.isSet())
      any = true;
  });
  return any;
}

void CommandWithNewParamsBase::onLoadParams(const Params& params)
{
#ifdef ENABLE_SCRIPTING
  if (m_skipLoadParams) {
    m_skipLoadParams = false;
    m_lastLoadProgrammatic = true;
    return;
  }
#endif // ENABLE_SCRIPTING
  onResetValues();
  for (const auto& pair : params) {
    if (ParamBase* p = onGetParam(pair.first))
      p->fromString(pair.second);
  }
  m_lastLoadProgrammatic = !params.empty();
}

} // namespace app
