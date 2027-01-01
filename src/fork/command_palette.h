// game-fx (2027-01-01): pure matching/ranking core for the Command Palette
// (VS Code Ctrl+Shift+P equivalent). Kept free of UI/app dependencies so it can
// be unit-tested standalone and kept deterministic.
#ifndef FORK_COMMAND_PALETTE_H_INCLUDED
#define FORK_COMMAND_PALETTE_H_INCLUDED
#pragma once

#include <cstddef>
#include <string>
#include <vector>

namespace fxd {

struct PaletteCandidate {
  std::string commandId;
  std::string title;      // cleaned display label (menu item text or friendlyName)
  std::string menuPath;   // parent menu breadcrumb ("Image > Adjustments") or ""
  std::string shortcut;   // display shortcut ("Ctrl+S") or ""
  std::string paramsKey;  // stable serialization of preset params ("" when none)
};

struct PaletteMatch {
  size_t index = 0; // index into the candidates vector passed to rankPaletteCandidates
  int score = 0;
};

// Cleans a menu label: cuts off a trailing "\t<shortcut>" suffix, resolves
// "&" mnemonics ("&Save" -> "Save", "A&&B" -> "A&B", lone "& " kept), trims
// surrounding ASCII whitespace and collapses runs of internal ASCII spaces.
std::string cleanPaletteLabel(const std::string& raw);

std::string lowerAscii(const std::string& s);

// MRU map key uniquely identifying one palette entry (command + preset params).
std::string paletteItemKey(const std::string& commandId, const std::string& paramsKey);

// Moves `key` to the front of `mru` (deduplicating existing copies) and
// truncates the list to `cap`. Returns the updated list.
std::vector<std::string> pushPaletteMru(std::vector<std::string> mru,
                                        const std::string& key,
                                        size_t cap);

// Ranks candidates deterministically.
//
// query empty:
//   1. Items found in mruKeys (most-recent first, deduped) up to mruCap;
//   2. Every remaining candidate in (titleLower, commandId, paramsKey) order.
//
// query non-empty:
//   Every whitespace-separated term must match title, commandId, or menuPath
//   (prefix > word-boundary substring > acronym > substring > subsequence >
//   small edit-distance on words). MRU only adds a bounded tie-break bonus to
//   candidates that already match; non-matching items never enter the result.
//   Results are sorted by (score desc, titleLower asc, commandId asc, paramsKey asc).
//
// In both modes the output size never exceeds maxResults.
std::vector<PaletteMatch> rankPaletteCandidates(
  const std::vector<PaletteCandidate>& candidates,
  const std::string& query,
  const std::vector<std::string>& mruKeys,
  size_t maxResults = 60,
  size_t mruCap = 12);

} // namespace fxd

#endif
