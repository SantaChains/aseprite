// game-fx: unit tests for fork extension modules. Plain asserts, no test
// framework dependency; registered with ctest as fxd-tests.
#include "fork/fxd.h"

#include "base/fs.h"
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <string>

namespace {

int failures = 0;

void expect(bool cond, const char* what)
{
  if (!cond) {
    std::fprintf(stderr, "FAIL: %s\n", what);
    ++failures;
  }
}

} // namespace

int main()
{
  // scaledSheetFilename: 1x never asks for a scaled sheet.
  expect(fxd::scaledSheetFilename("whatever", 1).empty(), "scale 1 returns empty");
  expect(fxd::scaledSheetFilename("whatever", 0).empty(), "scale 0 returns empty");
  expect(fxd::scaledSheetFilename("whatever", -2).empty(), "negative scale returns empty");
  // Non-existent directory: no file, no scaled sheet.
  expect(fxd::scaledSheetFilename("nonexistent-dir-xyz", 2).empty(),
         "missing sheet@2x returns empty");

  // Positive path: an existing sheet@Nx.png returns the joined path for any
  // device scale. This is the branch the HiDPI theme selection depends on.
  {
    const auto dir = std::filesystem::temp_directory_path() /
                     "fxd-tests-sheet-fixture";
    std::filesystem::create_directories(dir);
    {
      std::ofstream f(dir / "sheet@2x.png");
      f << "x";
    }
    const std::string want =
      base::join_path(dir.generic_string(), "sheet@2x.png");
    expect(fxd::scaledSheetFilename(dir.generic_string(), 2) == want,
           "existing sheet@2x returns its full path");
    std::filesystem::remove_all(dir);
  }

  // fontHinting: full vocabulary plus legacy bool compatibility.
  expect(fxd::fontHinting(nullptr) == text::FontHinting::Normal, "missing attr defaults Normal");
  expect(fxd::fontHinting("") == text::FontHinting::Normal, "empty attr defaults Normal");
  expect(fxd::fontHinting("none") == text::FontHinting::None, "none parses");
  expect(fxd::fontHinting("slight") == text::FontHinting::Slight, "slight parses");
  expect(fxd::fontHinting("normal") == text::FontHinting::Normal, "normal parses");
  expect(fxd::fontHinting("full") == text::FontHinting::Full, "full parses");
  expect(fxd::fontHinting("true") == text::FontHinting::Normal, "legacy true = Normal");
  expect(fxd::fontHinting("false") == text::FontHinting::None, "legacy false = None");
  expect(fxd::fontHinting("bogus") == text::FontHinting::Normal, "unknown falls back Normal");

  if (failures) {
    std::fprintf(stderr, "%d failure(s)\n", failures);
    return 1;
  }
  std::puts("fxd-tests: all passed");
  return 0;
}
