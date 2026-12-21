// game-fx fork extension point.
//
// All fork-added engine logic lives under this directory in the fxd::
// namespace. Upstream files reference it through small marked call sites
// ("// game-fx:"), keeping the rebase conflict surface inside src/fork/
// wherever the logic itself is self-contained.
#ifndef FXD_H_INCLUDED
#define FXD_H_INCLUDED

#include <string>
#include <text/font_hinting.h>

namespace fxd {

// Preferred HiDPI theme sheet for a device scale, e.g. "sheet@2x.png".
// Returns an empty string when scale is 1 or no scaled sheet exists on disk,
// so the caller falls back to the 1x sheet.
std::string scaledSheetFilename(const std::string& dir, int scale);

// Parses a theme.xml "hinting" attribute. Accepts the same vocabulary as
// app::FontInfo ("none/slight/normal/full") plus the legacy bool values
// ("true"=Normal, "false"=None) so old themes keep working; missing or
// unknown values fall back to Normal.
text::FontHinting fontHinting(const char* value);

} // namespace fxd

#endif
