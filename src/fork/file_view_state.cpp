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

std::string formatViewState(double scale, int scrollX, int scrollY)
{
  char buf[64];
  std::snprintf(buf, sizeof(buf), "%.8g,%d,%d", scale, scrollX, scrollY);
  return std::string(buf);
}

bool parseViewState(const std::string& text, SavedViewState& out)
{
  const size_t c1 = text.find(',');
  if (c1 == std::string::npos)
    return false;
  const size_t c2 = text.find(',', c1 + 1);
  if (c2 == std::string::npos)
    return false;
  if (text.find(',', c2 + 1) != std::string::npos)
    return false;

  SavedViewState st;
  const char* b1 = text.data();
  const char* e1 = b1 + c1;
  auto r1 = std::from_chars(b1, e1, st.scale);
  if (r1.ec != std::errc() || r1.ptr != e1)
    return false;
  if (!std::isfinite(st.scale) || st.scale < 0.015625 || st.scale > 4096.0)
    return false;

  const char* b2 = e1 + 1;
  const char* e2 = b1 + c2;
  auto r2 = std::from_chars(b2, e2, st.scrollX);
  if (r2.ec != std::errc() || r2.ptr != e2)
    return false;

  const char* b3 = e2 + 1;
  const char* e3 = text.data() + text.size();
  auto r3 = std::from_chars(b3, e3, st.scrollY);
  if (r3.ec != std::errc() || r3.ptr != e3)
    return false;

  out = st;
  return true;
}

} // namespace fxd
