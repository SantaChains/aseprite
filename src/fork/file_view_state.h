// game-fx (2027-01-02): pure view-state (zoom + scroll) serialization & keying
// for remembering the last view of each opened file. Kept free of app/UI
// dependencies so it can be unit-tested standalone.
#ifndef FORK_FILE_VIEW_STATE_H_INCLUDED
#define FORK_FILE_VIEW_STATE_H_INCLUDED
#pragma once

#include <string>

namespace fxd {

struct SavedViewState {
  double scale = 1.0;
  int scrollX = 0;
  int scrollY = 0;
};

// Normalizes a file path for cache lookup: backslashes to forward slashes,
// collapses duplicate slashes (except UNC leading "//"), strips trailing '/',
// optionally lowercases ASCII (Windows case-insensitive paths).
std::string normalizeViewPath(const std::string& path, bool caseInsensitive);

// Stable 16-hex-char FNV-1a 64-bit hash of the normalized path (safe ini key).
std::string viewStateKeyHex(const std::string& normalizedPath);

// Serializes as "scale,scrollX,scrollY" with full precision.
std::string formatViewState(double scale, int scrollX, int scrollY);

// Parses text produced by formatViewState; rejects non-finite/out-of-range
// zoom scales (allowed range: [0.015625, 4096]) or malformed/trailing garbage.
bool parseViewState(const std::string& text, SavedViewState& out);

} // namespace fxd

#endif
