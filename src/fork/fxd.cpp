// game-fx: fork extension modules. See fxd.h for the extraction policy.
#include "fork/fxd.h"

#include "base/convert_to.h"
#include "base/fs.h"
#include <cstring>

namespace fxd {

std::string scaledSheetFilename(const std::string& dir, int scale)
{
  if (scale <= 1)
    return std::string();
  const std::string filename =
    base::join_path(dir, "sheet@" + base::convert_to<std::string>(scale) + "x.png");
  if (!base::is_file(filename))
    return std::string();
  return filename;
}

text::FontHinting fontHinting(const char* value)
{
  if (!value)
    return text::FontHinting::Normal;
  if (!strcmp(value, "none") || !strcmp(value, "false"))
    return text::FontHinting::None;
  if (!strcmp(value, "slight"))
    return text::FontHinting::Slight;
  if (!strcmp(value, "full"))
    return text::FontHinting::Full;
  return text::FontHinting::Normal; // "true" / "normal"
}

} // namespace fxd
