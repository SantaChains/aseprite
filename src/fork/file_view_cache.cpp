// game-fx (2027-01-02): per-file remembered editor view cache implementation.

#include "fork/file_view_cache.h"

#include "app/ini_file.h"
#include "base/fs.h"

#include <unordered_map>

namespace app {
namespace fileview {
namespace {

constexpr const char* kIniSection = "view_states";

struct CacheEntry {
  std::string hexKey;
  fxd::SavedViewState state;
};

std::unordered_map<std::string, CacheEntry>& cacheMap()
{
  static std::unordered_map<std::string, CacheEntry> s_cache;
  return s_cache;
}

std::string canonicalPath(const std::string& filename)
{
#ifdef _WIN32
  constexpr bool kCaseInsensitive = true;
#else
  constexpr bool kCaseInsensitive = false;
#endif
  return fxd::normalizeViewPath(base::get_absolute_path(filename), kCaseInsensitive);
}

} // namespace

bool lookupViewState(const std::string& filename, fxd::SavedViewState& out)
{
  if (filename.empty())
    return false;
  const std::string key = canonicalPath(filename);
  auto& map = cacheMap();
  auto it = map.find(key);
  if (it != map.end()) {
    out = it->second.state;
    return true;
  }

  const std::string hex = fxd::viewStateKeyHex(key);
  const char* raw = get_config_string(kIniSection, hex.c_str(), nullptr);
  if (!raw)
    return false;

  fxd::SavedViewState st;
  if (!fxd::parseViewState(raw, st))
    return false;

  map.emplace(key, CacheEntry{ hex, st });
  out = st;
  return true;
}

void storeViewState(const std::string& filename, const fxd::SavedViewState& state)
{
  if (filename.empty())
    return;
  const std::string key = canonicalPath(filename);
  const std::string hex = fxd::viewStateKeyHex(key);
  const std::string text = fxd::formatViewState(state.scale, state.centerX, state.centerY);
  cacheMap()[key] = CacheEntry{ hex, state };
  // Updates the in-memory ini model; flushed by Preferences::save() on exit.
  set_config_string(kIniSection, hex.c_str(), text.c_str());
}

} // namespace fileview
} // namespace app
