// game-fx (2027-01-01): command palette matching/ranking core.

#include "command_palette.h"

#include <algorithm>
#include <cctype>
#include <cstring>
#include <cstdlib>
#include <unordered_map>

namespace fxd {
namespace {

char asciiLower(char c)
{
  if (c >= 'A' && c <= 'Z')
    return char(c - 'A' + 'a');
  return c;
}

bool isAsciiSpace(char c)
{
  return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\v' || c == '\f';
}

bool isCjkCodepoint(uint32_t cp)
{
  return (cp >= 0x2E80 && cp <= 0x9FFF) || (cp >= 0xAC00 && cp <= 0xD7A3) ||
         (cp >= 0xF900 && cp <= 0xFAFF) || (cp >= 0x3000 && cp <= 0x303F);
}

std::vector<std::string> splitQueryTerms(const std::string& query)
{
  // Split on ASCII whitespace AND on CJK <-> non-CJK script boundaries so
  // mixed queries like "精灵size" / "图层opacity" work without spaces.
  std::vector<std::string> terms;
  std::string cur;
  bool curIsCjk = false;

  size_t i = 0;
  while (i < query.size()) {
    unsigned char lead = static_cast<unsigned char>(query[i]);
    if (isAsciiSpace(query[i])) {
      if (!cur.empty()) {
        terms.push_back(lowerAscii(cur));
        cur.clear();
      }
      ++i;
      continue;
    }

    uint32_t cp = lead;
    size_t len = 1;
    if ((lead & 0xE0) == 0xC0 && i + 1 < query.size()) {
      cp = ((lead & 0x1F) << 6) | (static_cast<unsigned char>(query[i + 1]) & 0x3F);
      len = 2;
    }
    else if ((lead & 0xF0) == 0xE0 && i + 2 < query.size()) {
      cp = ((lead & 0x0F) << 12) | ((static_cast<unsigned char>(query[i + 1]) & 0x3F) << 6) |
           (static_cast<unsigned char>(query[i + 2]) & 0x3F);
      len = 3;
    }
    else if ((lead & 0xF8) == 0xF0 && i + 3 < query.size()) {
      cp = ((lead & 0x07) << 18) | ((static_cast<unsigned char>(query[i + 1]) & 0x3F) << 12) |
           ((static_cast<unsigned char>(query[i + 2]) & 0x3F) << 6) |
           (static_cast<unsigned char>(query[i + 3]) & 0x3F);
      len = 4;
    }

    const bool cjk = isCjkCodepoint(cp);
    if (!cur.empty() && cjk != curIsCjk) {
      terms.push_back(lowerAscii(cur));
      cur.clear();
    }
    curIsCjk = cjk;
    cur.append(query, i, len);
    i += len;
  }
  if (!cur.empty())
    terms.push_back(lowerAscii(cur));
  return terms;
}

// Lowercase initial letters at word/camelCase boundaries, plus the first char
// of each word (so "Sprite Size" and "SpriteSize" both give "ss").
std::string acronymOf(const std::string& original)
{
  std::string out;
  bool atWordStart = true;
  for (size_t i = 0; i < original.size(); ++i) {
    unsigned char uc = static_cast<unsigned char>(original[i]);
    if (std::isalnum(uc)) {
      bool camelStart = (i > 0 &&
                         std::isupper(uc) &&
                         (original[i - 1] >= 'a' && original[i - 1] <= 'z' ||
                          original[i - 1] >= 'A' && original[i - 1] <= 'Z' &&
                          i + 1 < original.size() && std::islower(static_cast<unsigned char>(original[i + 1]))));
      if (atWordStart || camelStart)
        out.push_back(asciiLower(original[i]));
      atWordStart = false;
    }
    else {
      atWordStart = true;
    }
  }
  return out;
}

bool isWordBoundary(const std::string& hay, size_t pos)
{
  if (pos == 0)
    return true;
  unsigned char prev = static_cast<unsigned char>(hay[pos - 1]);
  return !std::isalnum(prev);
}

// Small Levenshtein on short words (banded, early-exit bound).
int boundedLevenshtein(const std::string& a, const std::string& b, int maxDist)
{
  const int n = int(a.size()), m = int(b.size());
  if (std::abs(n - m) > maxDist)
    return maxDist + 1;
  std::vector<int> prev(m + 1), cur(m + 1);
  for (int j = 0; j <= m; ++j)
    prev[j] = j;
  for (int i = 1; i <= n; ++i) {
    cur[0] = i;
    int rowMin = cur[0];
    const int lo = std::max(1, i - maxDist);
    const int hi = std::min(m, i + maxDist);
    for (int j = 1; j <= m; ++j) {
      if (j < lo || j > hi) {
        cur[j] = maxDist + 1;
      }
      else {
        const int cost = (a[i - 1] == b[j - 1]) ? 0 : 1;
        cur[j] = std::min({ prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost });
      }
      rowMin = std::min(rowMin, cur[j]);
    }
    if (rowMin > maxDist)
      return maxDist + 1;
    std::swap(prev, cur);
  }
  return prev[m];
}

int editDistanceOnWords(const std::string& term, const std::string& hay)
{
  if (term.size() < 4)
    return -1;
  const int maxDist = (term.size() < 6 ? 1 : 2);
  int best = maxDist + 1;
  size_t start = 0;
  while (start < hay.size()) {
    while (start < hay.size() && !std::isalnum(static_cast<unsigned char>(hay[start])))
      ++start;
    size_t end = start;
    while (end < hay.size() && std::isalnum(static_cast<unsigned char>(hay[end])))
      ++end;
    if (end > start) {
      const int dist = boundedLevenshtein(term, hay.substr(start, end - start), maxDist);
      if (dist <= maxDist && dist < best)
        best = dist;
    }
    start = end + 1;
  }
  return best <= maxDist ? best : -1;
}

int matchSingleTerm(const std::string& term,
                    const std::string& hay,
                    const std::string& acronym)
{
  if (term.empty() || hay.empty())
    return -1;

  if (hay == term)
    return 1200;

  if (hay.compare(0, term.size(), term) == 0)
    return 900 - std::min(100, int(hay.size() - term.size()));

  if (!acronym.empty() && term.size() >= 2) {
    if (acronym == term)
      return 780;
    if (acronym.compare(0, term.size(), term) == 0)
      return 640 - std::min(40, int(acronym.size() - term.size()));
  }

  size_t pos = hay.find(term);
  if (pos != std::string::npos) {
    int score = 680 - std::min(150, int(pos));
    if (isWordBoundary(hay, pos))
      score += 30;
    return score;
  }

  // Subsequence (>= 2 chars to keep 1-char queries precise).
  if (term.size() >= 2) {
    size_t hi = 0;
    int gaps = 0;
    size_t firstPos = std::string::npos, prevPos = 0;
    bool matched = true;
    for (char tc : term) {
      size_t found = hay.find(tc, hi);
      if (found == std::string::npos) {
        matched = false;
        break;
      }
      if (firstPos == std::string::npos)
        firstPos = found;
      if (hi != 0)
        gaps += int(found - hi);
      prevPos = found;
      hi = found + 1;
    }
    (void)prevPos;
    if (matched)
      return 350 - std::min(120, gaps * 8 + int(firstPos));
  }

  const int dist = editDistanceOnWords(term, hay);
  if (dist >= 0)
    return 260 - dist * 60;

  return -1;
}

bool titleLess(const PaletteCandidate& a, const PaletteCandidate& b)
{
  const std::string la = lowerAscii(a.title), lb = lowerAscii(b.title);
  if (la != lb)
    return la < lb;
  if (a.commandId != b.commandId)
    return a.commandId < b.commandId;
  return a.paramsKey < b.paramsKey;
}

} // namespace

std::string lowerAscii(const std::string& s)
{
  std::string out;
  out.reserve(s.size());
  for (char c : s)
    out.push_back(asciiLower(c));
  return out;
}

std::string cleanPaletteLabel(const std::string& raw)
{
  const size_t tabPos = raw.find('\t');
  const std::string s = (tabPos == std::string::npos ? raw : raw.substr(0, tabPos));

  std::string out;
  out.reserve(s.size());
  for (size_t i = 0; i < s.size(); ++i) {
    char c = s[i];
    if (c == '&') {
      if (i + 1 >= s.size()) {
        out.push_back('&');
        break;
      }
      char next = s[i + 1];
      if (next == '&') {
        out.push_back('&');
        ++i;
        continue;
      }
      if (isAsciiSpace(next)) {
        out.push_back('&');
        continue;
      }
      // Single mnemonic marker: drop '&', keep following char next iteration.
      continue;
    }
    out.push_back(c);
  }

  // Trim & collapse runs of ASCII spaces.
  std::string collapsed;
  collapsed.reserve(out.size());
  bool prevSpace = true; // also strips leading spaces
  for (char c : out) {
    if (isAsciiSpace(c)) {
      if (!prevSpace)
        collapsed.push_back(' ');
      prevSpace = true;
    }
    else {
      collapsed.push_back(c);
      prevSpace = false;
    }
  }
  while (!collapsed.empty() && collapsed.back() == ' ')
    collapsed.pop_back();

  // Strip trailing accelerator hint left after removing '&' in strings such as
  // "文件 (&F)" -> "文件 (F)" or "180 度 (&1)" -> "180 度 (1)". Only removes a
  // single-letter/digit parenthetical separated by a space at the very end.
  auto stripAccelSuffix = [](std::string& s) {
    // U+FF08 = EF BC 88, U+FF09 = EF BC 89 (hex escapes avoid source-charset issues).
    const char* pairs[][2] = { { " (", ")" }, { " \xEF\xBC\x88", "\xEF\xBC\x89" }, { "\xEF\xBC\x88", "\xEF\xBC\x89" } };
    for (auto& pr : pairs) {
      const size_t openLen = std::strlen(pr[0]);
      const size_t closeLen = std::strlen(pr[1]);
      if (s.size() < openLen + closeLen + 1)
        continue;
      const size_t openPos = s.size() - closeLen - openLen - 1;
      if (s.compare(s.size() - closeLen, closeLen, pr[1]) != 0 ||
          s.compare(openPos, openLen, pr[0]) != 0)
        continue;
      // Single ASCII letter/digit inside the parentheses, immediately before close.
      const unsigned char mid = static_cast<unsigned char>(s[s.size() - closeLen - 1]);
      if (mid < 0x80 && std::isalnum(mid)) {
        s.erase(openPos);
        while (!s.empty() && s.back() == ' ')
          s.pop_back();
        return;
      }
    }
  };
  stripAccelSuffix(collapsed);
  return collapsed;
}

std::string paletteItemKey(const std::string& commandId, const std::string& paramsKey)
{
  std::string k = commandId;
  k.push_back('\x1f');
  k += paramsKey;
  return k;
}

std::vector<std::string> pushPaletteMru(std::vector<std::string> mru,
                                        const std::string& key,
                                        size_t cap)
{
  mru.erase(std::remove(mru.begin(), mru.end(), key), mru.end());
  if (cap > 0)
    mru.insert(mru.begin(), key);
  if (mru.size() > cap)
    mru.resize(cap);
  return mru;
}

std::vector<PaletteMatch> rankPaletteCandidates(const std::vector<PaletteCandidate>& candidates,
                                                const std::string& query,
                                                const std::vector<std::string>& mruKeys,
                                                size_t maxResults,
                                                size_t mruCap)
{
  std::vector<PaletteMatch> out;
  if (maxResults == 0 || candidates.empty())
    return out;

  std::unordered_map<std::string, int> mruRank;
  for (size_t i = 0; i < mruKeys.size(); ++i) {
    // First occurrence wins (mruKeys is most-recent-first).
    mruRank.emplace(mruKeys[i], int(i));
  }

  const std::vector<std::string> terms = splitQueryTerms(query);

  if (terms.empty()) {
    struct Item { size_t idx; int mru; };
    std::vector<Item> recent, rest;
    recent.reserve(std::min(candidates.size(), mruCap));
    rest.reserve(candidates.size());

    for (size_t i = 0; i < candidates.size(); ++i) {
      const std::string key = paletteItemKey(candidates[i].commandId, candidates[i].paramsKey);
      auto it = mruRank.find(key);
      if (it != mruRank.end() && size_t(it->second) < mruCap)
        recent.push_back({ i, it->second });
      else
        rest.push_back({ i, -1 });
    }

    std::sort(recent.begin(), recent.end(), [](const Item& a, const Item& b) {
      if (a.mru != b.mru)
        return a.mru < b.mru;
      return a.idx < b.idx;
    });
    std::sort(rest.begin(), rest.end(), [&candidates](const Item& a, const Item& b) {
      return titleLess(candidates[a.idx], candidates[b.idx]);
    });

    for (const Item& it : recent) {
      if (out.size() >= maxResults)
        break;
      out.push_back({ it.idx, 0 });
    }
    for (const Item& it : rest) {
      if (out.size() >= maxResults)
        break;
      out.push_back({ it.idx, 0 });
    }
    return out;
  }

  // Precompute haystacks once per candidate.
  struct Scored { size_t idx; int score; };
  std::vector<Scored> matched;
  matched.reserve(candidates.size() / 2);

  for (size_t i = 0; i < candidates.size(); ++i) {
    const PaletteCandidate& c = candidates[i];
    const std::string titleHay = lowerAscii(c.title);
    const std::string idHay = lowerAscii(c.commandId);
    const std::string pathHay = lowerAscii(c.menuPath);
    const std::string titleAcro = acronymOf(c.title);

    int total = 0;
    int titleHits = 0;
    bool ok = true;
    for (const std::string& term : terms) {
      int sTitle = matchSingleTerm(term, titleHay, titleAcro);
      int sId = matchSingleTerm(term, idHay, "");
      int sPath = matchSingleTerm(term, pathHay, "");

      if (sId > 0)
        sId = sId * 92 / 100;
      if (sPath > 0)
        sPath = sPath * 70 / 100;

      const int best = std::max({ sTitle, sId, sPath });
      if (best < 0) {
        ok = false;
        break;
      }
      total += best;
      if (sTitle >= best && sTitle > 0)
        ++titleHits;
    }
    if (!ok)
      continue;

    total += titleHits * 15;

    const std::string key = paletteItemKey(c.commandId, c.paramsKey);
    auto it = mruRank.find(key);
    if (it != mruRank.end() && size_t(it->second) < mruCap) {
      const int bonus = std::max(0, 150 - it->second * 10);
      total += bonus;
    }
    matched.push_back({ i, total });
  }

  std::sort(matched.begin(), matched.end(), [&candidates](const Scored& a, const Scored& b) {
    if (a.score != b.score)
      return a.score > b.score;
    return titleLess(candidates[a.idx], candidates[b.idx]);
  });

  const size_t n = std::min(maxResults, matched.size());
  out.reserve(n);
  for (size_t i = 0; i < n; ++i)
    out.push_back({ matched[i].idx, matched[i].score });
  return out;
}

} // namespace fxd
