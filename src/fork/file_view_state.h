// game-fx (2027-01-02): pure view-state (zoom + scroll) serialization & keying
// for remembering the last view of each opened file. Kept free of app/UI
// dependencies so it can be unit-tested standalone.
#ifndef FORK_FILE_VIEW_STATE_H_INCLUDED
#define FORK_FILE_VIEW_STATE_H_INCLUDED
#pragma once

#include <string>

namespace fxd {

// game-fx (2027-01-02, v2): stores the sprite-space coordinate currently at the
// center of the viewport (not raw scrollbar pixels, which depend on the window
// size, extra padding and layout stage). Serialized as "v2,scale,centerX,centerY";
// legacy 3-field "scale,scrollX,scrollY" strings are rejected on parse so stale
// polluted entries fall back to auto-fit centered.
struct SavedViewState {
  double scale = 1.0;
  double centerX = 0.0;
  double centerY = 0.0;
};

// Normalizes a file path for cache lookup: backslashes to forward slashes,
// collapses duplicate slashes (except UNC leading "//"), strips trailing '/',
// optionally lowercases ASCII (Windows case-insensitive paths).
std::string normalizeViewPath(const std::string& path, bool caseInsensitive);

// Stable 16-hex-char FNV-1a 64-bit hash of the normalized path (safe ini key).
std::string viewStateKeyHex(const std::string& normalizedPath);

// Serializes as "v2,scale,centerX,centerY" with precision.
std::string formatViewState(double scale, double centerX, double centerY);

// Parses "v2,scale,centerX,centerY" produced by formatViewState; rejects legacy
// v1 strings, non-finite/out-of-range zoom scales ([0.015625, 4096]), or garbage.
bool parseViewState(const std::string& text, SavedViewState& out);

} // namespace fxd

#endif
