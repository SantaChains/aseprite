// game-fx (2027-01-02): implementation of pure file view-state helpers.

#include "fork/file_view_state.h"

#include <charconv>
#include <cmath>
#include <cstdint>
#include <cstdio>

namespace fxd {

std::string normalizeViewPath(const std::string& path, bool caseInsensitive)
{
  std::string out;
  out.reserve(path.size());
  for (char c : path) {
    if (c == '\\')
      c = '/';
    if (c == '/' && !out.empty() && out.back() == '/') {
      // Keep exactly one leading slash unless the path starts with UNC "//".
      if (out.size() > 1 || path.empty() || (out.size() == 1 && out[0] != '/'))
        continue;
    }
    out.push_back(c);
  }
  // Strip trailing '/' except root "/", UNC "//", or drive root "X:/".
  while (out.size() > 1 && out.back() == '/' &&
         !(out.size() == 2 && out[0] == '/' && out[1] == '/') &&
         !(out.size() == 3 && out[1] == ':'))
    out.pop_back();
  if (caseInsensitive) {
    for (char& c : out) {
      if (c >= 'A' && c <= 'Z')
        c = char(c - 'A' + 'a');
    }
  }
  return out;
}

std::string viewStateKeyHex(const std::string& normalizedPath)
{
  uint64_t hash = 14695981039346656037ULL; // FNV-1a 64 offset basis
  for (unsigned char ch : normalizedPath) {
    hash ^= uint64_t(ch);
    hash *= 1099511628211ULL; // FNV prime
  }
  char buf[17];
  std::snprintf(buf, sizeof(buf), "%016llx", static_cast<unsigned long long>(hash));
  return std::string(buf, 16);
}

std::string formatViewState(double scale, double centerX, double centerY)
{
  char buf[96];
  std::snprintf(buf, sizeof(buf), "v2,%.8g,%.2f,%.2f", scale, centerX, centerY);
  return std::string(buf);
}

namespace {
bool parseDoubleStrict(const std::string& text, size_t begin, size_t end, double& value)
{
  if (begin >= end || end > text.size())
    return false;
  const char* b = text.data() + begin;
  const char* e = text.data() + end;
  auto r = std::from_chars(b, e, value);
  return r.ec == std::errc() && r.ptr == e && std::isfinite(value);
}
} // namespace

bool parseViewState(const std::string& text, SavedViewState& out)
{
  if (text.compare(0, 3, "v2,") != 0)
    return false;

  const size_t c2 = text.find(',', 3);
  if (c2 == std::string::npos)
    return false;
  const size_t c3 = text.find(',', c2 + 1);
  if (c3 == std::string::npos || text.find(',', c3 + 1) != std::string::npos)
    return false;

  SavedViewState st;
  if (!parseDoubleStrict(text, 3, c2, st.scale))
    return false;
  if (st.scale < 0.015625 || st.scale > 4096.0)
    return false;

  if (!parseDoubleStrict(text, c2 + 1, c3, st.centerX))
    return false;
  if (!parseDoubleStrict(text, c3 + 1, text.size(), st.centerY))
    return false;

  out = st;
  return true;
}

} // namespace fxd
