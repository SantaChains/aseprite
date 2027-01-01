// game-fx (2027-01-02): unit tests for file view-state pure helpers.

#include "fork/file_view_state.h"

#include <iostream>
#include <string>

namespace {

int g_failures = 0;
int g_checks = 0;

void check(bool cond, const std::string& msg)
{
  ++g_checks;
  if (!cond) {
    ++g_failures;
    std::cerr << "FAIL: " << msg << "\n";
  }
}

} // namespace

int main()
{
  using namespace fxd;

  check(normalizeViewPath("D:\\Art\\Slime.PNG", true) == "d:/art/slime.png",
        "windows backslashes & case normalized");
  check(normalizeViewPath("D:/Art//Slime/", false) == "D:/Art/Slime",
        "duplicate slashes collapsed, trailing slash stripped");
  check(normalizeViewPath("/", false) == "/", "root slash preserved");
  check(normalizeViewPath("C:/", false) == "C:/", "drive root slash preserved");

  const std::string k1 = viewStateKeyHex("d:/art/a.ase");
  const std::string k2 = viewStateKeyHex("d:/art/b.ase");
  check(k1.size() == 16 && k1 == viewStateKeyHex("d:/art/a.ase") && k1 != k2,
        "viewStateKeyHex stable 16-hex and distinct for different paths");

  SavedViewState st;
  check(parseViewState(formatViewState(6.25, -12.5, 56.75), st), "round-trip valid state");
  check(st.scale == 6.25 && st.centerX == -12.5 && st.centerY == 56.75, "round-trip values exact");
  check(parseViewState(formatViewState(0.25, 0, 0), st) && st.scale == 0.25, "fractional zoom kept");

  check(!parseViewState("", st), "empty string rejected");
  // Legacy v1 scrollbar-pixel format must be rejected so polluted entries auto-fit.
  check(!parseViewState("12,707,384", st), "legacy 3-field scrollbar format rejected");
  check(!parseViewState("4,10", st), "missing fields rejected");
  check(!parseViewState("v2,4,10", st), "missing center field rejected");
  check(!parseViewState("v2,4,10,20,30", st), "extra field rejected");
  check(!parseViewState("v2,nan,10,20", st), "nan scale rejected");
  check(!parseViewState("v2,4,inf,20", st), "inf center rejected");
  check(!parseViewState("v2,0,10,20", st), "zero scale rejected");
  check(!parseViewState("v2,-4,10,20", st), "negative scale rejected");
  check(!parseViewState("v2,4,x,20", st), "non-numeric center rejected");
  check(!parseViewState("v2,4,10,20junk", st), "trailing garbage rejected");

  std::cout << "file-view-state-tests: " << (g_checks - g_failures) << "/" << g_checks
            << " passed\n";
  if (g_failures) {
    std::cerr << "file-view-state-tests: FAILED\n";
    return 1;
  }
  std::cout << "file-view-state-tests: all passed\n";
  return 0;
}
