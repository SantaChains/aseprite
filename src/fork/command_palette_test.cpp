// game-fx (2027-01-01): unit tests for command palette matching/ranking core.

#include "fork/command_palette.h"

#include <algorithm>
#include <chrono>
#include <iostream>
#include <numeric>
#include <random>
#include <string>
#include <vector>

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

fxd::PaletteCandidate C(const std::string& id,
                        const std::string& title,
                        const std::string& path = "",
                        const std::string& shortcut = "",
                        const std::string& paramsKey = "")
{
  fxd::PaletteCandidate c;
  c.commandId = id;
  c.title = title;
  c.menuPath = path;
  c.shortcut = shortcut;
  c.paramsKey = paramsKey;
  return c;
}

std::vector<std::string> idsOf(const std::vector<fxd::PaletteCandidate>& cands,
                               const std::vector<fxd::PaletteMatch>& matches)
{
  std::vector<std::string> out;
  for (const auto& m : matches) {
    std::string s = cands[m.index].commandId;
    if (!cands[m.index].paramsKey.empty())
      s += "(" + cands[m.index].paramsKey + ")";
    out.push_back(s);
  }
  return out;
}

bool firstIdIs(const std::vector<fxd::PaletteCandidate>& cands,
               const std::vector<fxd::PaletteMatch>& matches,
               const std::string& expectedId)
{
  return !matches.empty() && cands[matches[0].index].commandId == expectedId;
}

void testCleanLabel()
{
  check(fxd::cleanPaletteLabel("&Save") == "Save", "mnemonic &Save");
  check(fxd::cleanPaletteLabel("Save &As...") == "Save As...", "mnemonic in middle");
  check(fxd::cleanPaletteLabel("A&&B") == "A&B", "escaped && becomes &");
  check(fxd::cleanPaletteLabel("Sprite Size\tCtrl+Alt+I") == "Sprite Size", "tab shortcut suffix cut");
  check(fxd::cleanPaletteLabel("  Brightness   /   Contrast  ") == "Brightness / Contrast", "spaces collapsed and trimmed");
  check(fxd::cleanPaletteLabel("Flag &  label") == "Flag & label", "lone ampersand before space kept");
  check(fxd::cleanPaletteLabel("Trailing&") == "Trailing&", "trailing ampersand kept");
  check(fxd::cleanPaletteLabel("   ") == "", "all spaces -> empty");
  check(fxd::cleanPaletteLabel("") == "", "empty string");
  check(fxd::cleanPaletteLabel("文件 (F)") == "文件", "Chinese menu trailing mnemonic (F) stripped");
  check(fxd::cleanPaletteLabel("180 度 (1)") == "180 度", "Chinese menu mnemonic digit (1) stripped");
  check(fxd::cleanPaletteLabel("编辑 (E) > 旋转 (O)") == "编辑 (E) > 旋转", "only very-end suffix stripped (breadcrumb segment handled per-item)");
  check(fxd::cleanPaletteLabel("View (128)") == "View (128)", "3-digit parenthetical is content, not mnemonic");
}

void testMruHelpers()
{
  std::vector<std::string> m = { "b", "a", "c" };
  m = fxd::pushPaletteMru(m, "a", 3);
  check(m.size() == 3 && m[0] == "a" && m[1] == "b" && m[2] == "c", "pushMru moves existing key to front without dup");

  m = fxd::pushPaletteMru(m, "d", 3);
  check(m.size() == 3 && m[0] == "d" && m[1] == "a" && m[2] == "b", "pushMru inserts new key and truncates to cap");

  m = fxd::pushPaletteMru(m, "x", 0);
  check(m.empty(), "pushMru cap=0 produces empty list");

  check(fxd::paletteItemKey("Flip", "dir=1") != fxd::paletteItemKey("Flip", "dir=2"),
        "paletteItemKey separates different params variants");
}

void testEmptyQueryMruAndAlpha()
{
  std::vector<fxd::PaletteCandidate> cands = {
    C("Save", "Save", "File", "Ctrl+S"),
    C("Open", "Open", "File", "Ctrl+O"),
    C("Undo", "Undo", "Edit", "Ctrl+Z"),
    C("SaveAs", "Save As...", "File", "Ctrl+Shift+S"),
    C("Flip", "Flip Horizontal", "Sprite", "", "dir=h"),
  };
  // mruKeys most-recent-first, includes duplicates and stale commands and over-cap entries.
  std::vector<std::string> mru = {
    fxd::paletteItemKey("Undo", ""),
    fxd::paletteItemKey("Flip", "dir=h"),
    fxd::paletteItemKey("Undo", ""), // dup ignored
    fxd::paletteItemKey("DeletedCommand", ""), // stale command not in cands
  };
  auto res = fxd::rankPaletteCandidates(cands, "   ", mru, 60, 12);
  auto ids = idsOf(cands, res);
  std::vector<std::string> expected = {
    "Undo", "Flip(dir=h)", "Open", "Save", "SaveAs"
  };
  check(ids == expected, "empty query puts MRU first then remaining alphabetically");

  // mruCap=1 only first MRU entry gets priority.
  res = fxd::rankPaletteCandidates(cands, "", { fxd::paletteItemKey("Undo", ""), fxd::paletteItemKey("SaveAs", "") }, 60, 1);
  check(firstIdIs(cands, res, "Undo"), "mruCap=1 restricts MRU block");
  check(res[1].index != 3 || cands[res[1].index].commandId != "SaveAs", "mruCap=1 pushes rank-1 MRU item into alpha section");

  res = fxd::rankPaletteCandidates(cands, "", mru, 2, 12);
  check(res.size() == 2, "maxResults=2 truncates empty-query results");

  check(fxd::rankPaletteCandidates({}, "", mru, 60, 12).empty(), "empty candidates -> empty results");
  check(fxd::rankPaletteCandidates(cands, "", mru, 0, 12).empty(), "maxResults=0 -> empty results");
}

bool candsStableOrder(const std::vector<fxd::PaletteCandidate>& cands,
                      const std::vector<fxd::PaletteMatch>& m)
{
  if (m.size() < 2)
    return true;
  return cands[m[0].index].paramsKey < cands[m[1].index].paramsKey;
}

void testMultiWordAndRanking()
{
  std::vector<fxd::PaletteCandidate> cands = {
    C("SpriteProperties", "Sprite Properties...", "Sprite"),
    C("SpriteSize", "Sprite Size...", "Sprite", "Ctrl+Alt+I"),
    C("CanvasSize", "Canvas Size...", "Sprite", "Ctrl+Alt+C"),
    C("SpriteSheet", "Export Sprite Sheet...", "File"),
    C("ColorBalance", "Color Balance...", "Sprite > Adjustments"),
    C("BrightnessContrast", "Brightness/Contrast...", "Sprite > Adjustments"),
    C("SaveAs", "Save As...", "File", "Ctrl+Shift+S"),
  };

  auto res = fxd::rankPaletteCandidates(cands, "sprite size", {});
  check(firstIdIs(cands, res, "SpriteSize"), "exact name query ranks SpriteSize first");
  // CanvasSize is also in the "Sprite" menu, so matching via menuPath + title is intended;
  // SaveAs (File menu, unrelated title/id) must be excluded by multi-term AND.
  bool hasSaveAs = false;
  for (const auto& m : res)
    if (cands[m.index].commandId == "SaveAs")
      hasSaveAs = true;
  check(!hasSaveAs && !res.empty(), "multi-word AND excludes candidates missing a term");

  auto zeroRes = fxd::rankPaletteCandidates(cands, "sprite zzznonexistent", {});
  check(zeroRes.empty(), "multi-word query with unmatched term returns empty");

  res = fxd::rankPaletteCandidates(cands, "size sprite", {});
  check(firstIdIs(cands, res, "SpriteSize"), "term order does not break matching");

  res = fxd::rankPaletteCandidates(cands, "sprite", {});
  for (const auto& m : res)
    check(cands[m.index].commandId != "SaveAs", "query 'sprite' never returns unrelated 'SaveAs'");

  // Menu path scope search: category word + title word.
  res = fxd::rankPaletteCandidates(cands, "adjustments contrast", {});
  check(firstIdIs(cands, res, "BrightnessContrast"), "menuPath + title combined terms match");

  // Command id search (camelCase concatenated id, and case-insensitive).
  res = fxd::rankPaletteCandidates(cands, "SPRITESIZE", {});
  check(firstIdIs(cands, res, "SpriteSize"), "uppercase query matches case-insensitively");

  res = fxd::rankPaletteCandidates(cands, "ColorBalance", {});
  check(firstIdIs(cands, res, "ColorBalance"), "raw commandId query works");

  // Exact id query with params variant distinguishes two entries of same command.
  std::vector<fxd::PaletteCandidate> flips = {
    C("Flip", "Flip", "Sprite", "", "horizontal=false"),
    C("Flip", "Flip", "Sprite", "", "horizontal=true"),
  };
  res = fxd::rankPaletteCandidates(flips, "flip", {});
  check(res.size() == 2, "two param variants of same command both returned");
  check(candsStableOrder(flips, res), "param variants deterministic tie-break by paramsKey");
}

void testAcronymSubsequenceAndTypos()
{
  std::vector<fxd::PaletteCandidate> cands = {
    C("SpriteSize", "Sprite Size...", "Sprite"),
    C("CanvasSize", "Canvas Size...", "Sprite"),
    C("SnapToGrid", "Snap to Grid", "View"),
    C("SaveAs", "Save As...", "File"),
    C("Save", "Save", "File"),
  };

  auto res = fxd::rankPaletteCandidates(cands, "ss", {});
  check(firstIdIs(cands, res, "SpriteSize"), "acronym 'ss' finds 'Sprite Size' first");

  res = fxd::rankPaletteCandidates(cands, "cs", {});
  check(firstIdIs(cands, res, "CanvasSize"), "acronym 'cs' finds 'Canvas Size'");

  res = fxd::rankPaletteCandidates(cands, "snpgd", {});
  check(!res.empty(), "subsequence 'snpgd' matches 'SnapToGrid' or title");
  check(firstIdIs(cands, res, "SnapToGrid"), "subsequence ranks SnapToGrid first");

  // Typo tolerance (Levenshtein 1-2 on words >=4 chars).
  res = fxd::rankPaletteCandidates(cands, "sprit siz", {});
  check(firstIdIs(cands, res, "SpriteSize"), "1-char typo 'sprit siz' still finds SpriteSize");

  // Very short queries must NOT fuzzy-match unrelated words.
  res = fxd::rankPaletteCandidates(cands, "xy", {});
  check(res.empty(), "2-char non-matching query returns empty (no noisy fuzzy/subsequence)");

  // Single-character query works via prefix/substring and caps noise.
  res = fxd::rankPaletteCandidates(cands, "s", {});
  check(firstIdIs(cands, res, "Save"), "1-char query ranks shortest 'S...' prefix title 'Save' first");
}

void testChineseUtf8()
{
  std::vector<fxd::PaletteCandidate> cands = {
    C("SpriteSize", "精灵尺寸...", "精灵", "Ctrl+Alt+I"),
    C("CanvasSize", "画布尺寸...", "精灵"),
    C("Undo", "撤销", "编辑", "Ctrl+Z"),
  };

  auto res = fxd::rankPaletteCandidates(cands, "尺寸", {});
  check(res.size() == 2, "Chinese substring '尺寸' matches two Chinese titles");

  res = fxd::rankPaletteCandidates(cands, "精灵 画布", {});
  check(firstIdIs(cands, res, "CanvasSize"), "Chinese multi-term matches title + menuPath");

  res = fxd::rankPaletteCandidates(cands, "撤销", {});
  check(firstIdIs(cands, res, "Undo"), "exact Chinese query matches");

  res = fxd::rankPaletteCandidates(cands, "精灵size", {});
  check(!res.empty() && firstIdIs(cands, res, "SpriteSize"), "mixed Chinese title + ASCII commandId query works");

  res = fxd::rankPaletteCandidates(cands, "画布size", {});
  check(firstIdIs(cands, res, "CanvasSize"), "mixed query '画布size' finds CanvasSize (title CN + id EN)");

  res = fxd::rankPaletteCandidates(cands, "Sprite尺寸", {});
  check(!res.empty() && firstIdIs(cands, res, "SpriteSize"), "mixed ASCII + Chinese 'Sprite尺寸' finds SpriteSize");

  // LowerAscii never corrupts high-bit UTF-8 bytes.
  const std::string utf8 = "精灵尺寸αβ😀";
  check(fxd::lowerAscii(utf8) == utf8, "lowerAscii leaves non-ASCII UTF-8 bytes untouched");
}

void testMruBonusOnlyAmongMatches()
{
  std::vector<fxd::PaletteCandidate> cands = {
    C("Open", "Open", "File"),
    C("OpenRecent", "Open Recent", "File"),
    C("CanvasSize", "Canvas Size", "Sprite"),
  };
  // CanvasSize is most-recent in MRU, but query "open" must NEVER return CanvasSize.
  std::vector<std::string> mru = { fxd::paletteItemKey("CanvasSize", "") };
  auto res = fxd::rankPaletteCandidates(cands, "open", mru);
  for (const auto& m : res)
    check(cands[m.index].commandId != "CanvasSize", "MRU never injects non-matching candidate");

  // Among exact/prefix ties, MRU breaks the tie.
  std::vector<fxd::PaletteCandidate> ties = {
    C("CmdAlpha", "Tool One", ""),
    C("CmdBeta", "Tool One B", ""),
    C("CmdGamma", "Tool One A", ""),
  };
  // Give a close score difference that MRU can break.
  std::vector<fxd::PaletteCandidate> nearTie = {
    C("BrightnessContrast", "Brightness/Contrast...", "Adjustments"),
    C("BrightnessContrastAlt", "Brightness/Contrast", "Adjustments"),
  };
  mru = { fxd::paletteItemKey("BrightnessContrastAlt", "") };
  res = fxd::rankPaletteCandidates(nearTie, "brightness/contrast", mru);
  check(firstIdIs(nearTie, res, "BrightnessContrastAlt"), "MRU breaks near-tie in favor of recently used variant");

  (void)ties;
}

void testDeterminismAndLimits()
{
  std::vector<fxd::PaletteCandidate> cands;
  for (int i = 0; i < 120; ++i) {
    cands.push_back(C("Cmd" + std::to_string(i),
                      (i % 3 == 0 ? "Filter" : "Effect") + std::to_string(120 - i),
                      i % 2 == 0 ? "Filters" : "Edit",
                      "",
                      (i % 5 == 0 ? "v=1" : "")));
  }

  std::mt19937 rng(12345);
  std::vector<fxd::PaletteCandidate> shuffled = cands;
  std::vector<std::string> mru = { fxd::paletteItemKey("Cmd17", ""), fxd::paletteItemKey("Cmd33", "") };

  auto baseEmpty = idsOf(cands, fxd::rankPaletteCandidates(cands, "", mru, 60, 12));
  auto baseQuery = idsOf(cands, fxd::rankPaletteCandidates(cands, "filter 5", mru, 15, 12));

  for (int round = 0; round < 8; ++round) {
    std::shuffle(shuffled.begin(), shuffled.end(), rng);
    auto rEmpty = idsOf(shuffled, fxd::rankPaletteCandidates(shuffled, "", mru, 60, 12));
    auto rQuery = idsOf(shuffled, fxd::rankPaletteCandidates(shuffled, "filter 5", mru, 15, 12));
    check(rEmpty == baseEmpty, "empty-query ranking invariant under input shuffle");
    check(rQuery == baseQuery, "query ranking invariant under input shuffle");
  }
  check(baseQuery.size() <= 15, "maxResults cap respected");

  // Big candidate set (e.g. thousands of commands) performance smoke (deterministic output).
  std::vector<fxd::PaletteCandidate> many;
  for (int i = 0; i < 5000; ++i)
    many.push_back(C("TestCommand" + std::to_string(i), "Test Command " + std::to_string(i), "Cat"));
  auto t0 = std::chrono::steady_clock::now();
  auto bigRes = fxd::rankPaletteCandidates(many, "test 123", {}, 60, 12);
  auto t1 = std::chrono::steady_clock::now();
  const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(t1 - t0).count();
  check(!bigRes.empty() && ms < 500, "5000 candidates ranked under 500ms (got " + std::to_string(ms) + "ms)");
}

} // namespace

int main()
{
  testCleanLabel();
  testMruHelpers();
  testEmptyQueryMruAndAlpha();
  testMultiWordAndRanking();
  testAcronymSubsequenceAndTypos();
  testChineseUtf8();
  testMruBonusOnlyAmongMatches();
  testDeterminismAndLimits();

  std::cout << "command-palette-tests: " << (g_checks - g_failures) << "/" << g_checks << " passed\n";
  return g_failures == 0 ? 0 : 1;
}
