// game-fx (2027-01-02): per-file remembered editor view (zoom + scroll).
// Backed by an in-memory map plus the [view_states] section in aseprite.ini
// (persisted on Preferences::save() at app exit).
#ifndef FORK_FILE_VIEW_CACHE_H_INCLUDED
#define FORK_FILE_VIEW_CACHE_H_INCLUDED
#pragma once

#include "fork/file_view_state.h"

#include <string>

namespace app {
namespace fileview {

bool lookupViewState(const std::string& filename, fxd::SavedViewState& out);
void storeViewState(const std::string& filename, const fxd::SavedViewState& state);

} // namespace fileview
} // namespace app

#endif
