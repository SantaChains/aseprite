// Aseprite Fork - game-fx
// Copyright (C) 2027 game-fx fork
//
// This program is distributed under the terms of
// the End-User License Agreement for Aseprite.

#ifdef HAVE_CONFIG_H
  #include "config.h"
#endif

// game-fx (2027-01-01): native Command Palette (VS Code Ctrl+Shift+P style).
//   Command: CommandPalette (optional `query` param to prefill search box)
//   UI:      Edit > Command Palette, default shortcut Ctrl+Shift+P
// Pure matching/ranking lives in src/fork/command_palette.{h,cpp} (unit tested
// in command_palette_test.cpp). Window lifetime is stack-scoped + modal loop
// (openWindowInForeground); the chosen command runs AFTER the palette closes
// via Context::executeCommand, so no nested command-execution guard or stale
// window pointer is ever involved.

#include "app/app_menus.h"
#include "app/commands/command.h"
#include "app/commands/command_factory.h"
#include "app/commands/commands.h"
#include "app/commands/params.h"
#include "app/context.h"
#include "app/ui/app_menuitem.h"
#include "app/ui/key.h"
#include "app/ui/keyboard_shortcuts.h"
#include "app/ui/search_entry.h"
#include "app/ui/skin/skin_theme.h"
#include "fork/command_palette.h"
#include "fork/macro_recorder.h"
#include "fmt/format.h"
#include "gfx/border.h"
#include "gfx/rect.h"
#include "gfx/size.h"
#include "ui/box.h"
#include "ui/graphics.h"
#include "ui/keys.h"
#include "ui/label.h"
#include "ui/listbox.h"
#include "ui/listitem.h"
#include "ui/manager.h"
#include "ui/menu.h"
#include "ui/message.h"
#include "ui/paint_event.h"
#include "ui/scale.h"
#include "ui/shortcut.h"
#include "ui/size_hint_event.h"
#include "ui/timer.h"
#include "ui/view.h"
#include "ui/widget.h"
#include "ui/window.h"

#include <algorithm>
#include <functional>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace {

using namespace gfx;
using namespace ui;

// ---------------------------------------------------------------------------
// Helpers

std::string paramsToKey(const app::Params& p)
{
  std::string out;
  for (const auto& kv : p) {
    out += kv.first;
    out += '=';
    out += std::to_string(kv.second.size());
    out += ':';
    out += kv.second;
    out += ';';
  }
  return out;
}

// Truncate at a byte budget without splitting a multi-byte UTF-8 sequence.
void truncateUtf8(std::string& s, size_t maxBytes)
{
  if (s.size() <= maxBytes)
    return;
  size_t cut = (maxBytes > 3) ? maxBytes - 3 : 0; // room for "..."
  while (cut > 0 && (static_cast<unsigned char>(s[cut]) & 0xC0) == 0x80)
    --cut;
  s.resize(cut);
  s += "...";
}

std::string paramsSummary(const app::Params& p)
{
  std::string out;
  for (const auto& kv : p) {
    if (!out.empty())
      out += "  ";
    std::string v = kv.second;
    truncateUtf8(v, 32);
    out += kv.first + "=" + v;
    if (out.size() > 120) {
      truncateUtf8(out, 120);
      break;
    }
  }
  return out;
}

std::string formatShortcut(app::KeyboardShortcuts* ks, const std::string& id,
                           const app::Params& params, const app::KeyPtr& menuKey)
{
  app::KeyPtr key = menuKey ? menuKey : ks->command(id.c_str(), params);
  if (!key || key->shortcuts().empty())
    return "";
  std::string out;
  const size_t n = std::min<size_t>(2, key->shortcuts().size());
  for (size_t i = 0; i < n; ++i) {
    if (i)
      out += ", ";
    out += key->shortcuts()[i].toString();
  }
  return out;
}

std::string fitText(const text::FontRef& font, const std::string& s, int maxW)
{
  if (maxW <= 0)
    return "";
  if (font->textLength(s) <= maxW)
    return s;
  const std::string ellipsis = "...";
  const float ellW = font->textLength(ellipsis);
  if (ellW >= maxW)
    return "";

  // Binary search on character boundary so multi-byte UTF-8 is never cut mid-codepoint.
  size_t lo = 0, hi = s.size();
  while (lo < hi) {
    size_t mid = lo + (hi - lo + 1) / 2;
    while (mid > 0 && mid < s.size() && (static_cast<unsigned char>(s[mid]) & 0xC0) == 0x80)
      --mid;
    if (font->textLength(s.substr(0, mid)) + ellW <= maxW)
      lo = mid;
    else
      hi = mid - 1;
  }
  return s.substr(0, lo) + ellipsis;
}

// Session-scoped MRU (most-recent-first paletteItemKey list), persisted across
// palette openings within the same Aseprite process.
std::vector<std::string> g_sessionMru;

// Process-wide re-entrancy guard so app.command.CommandPalette{} or a timer
// cannot open a second modal palette on top of the active one.
bool g_paletteOpen = false;

struct UiEntry {
  fxd::PaletteCandidate info;
  app::Params params; // exact preset params to pass to Context::executeCommand
};

// ---------------------------------------------------------------------------
// Candidate collection

void collectFromMenu(app::Context* context,
                     Menu* menu,
                     const std::string& parentPath,
                     app::KeyboardShortcuts* ks,
                     std::unordered_set<std::string>& seenExact,
                     std::vector<UiEntry>& out)
{
  if (!menu)
    return;

  for (Widget* child : menu->children()) {
    auto* item = dynamic_cast<app::AppMenuItem*>(child);
    if (!item || item->isRecentFileItem())
      continue;

    const std::string label = fxd::cleanPaletteLabel(item->text());
    if (item->getSubmenu()) {
      const std::string childPath = label.empty()
                                      ? parentPath
                                      : (parentPath.empty() ? label : parentPath + " > " + label);
      collectFromMenu(context, item->getSubmenu(), childPath, ks, seenExact, out);
      continue;
    }

    const std::string id = item->getCommandId();
    // Exclude self, and exclude per-script RunScript menu items (File > Scripts
    // can hold dozens of user scripts; users can search the script name via
    // RunScript's dialog if needed — flooding the palette hurts signal).
    if (id.empty() || id == "CommandPalette" || id == "RunScript")
      continue;

    app::Command* cmd = item->getCommand();
    if (!cmd)
      continue;

    const app::Params& params = item->getParams();
    const std::string pKey = paramsToKey(params);
    const std::string exactKey = fxd::paletteItemKey(id, pKey);
    if (seenExact.count(exactKey))
      continue;

    bool enabled = false;
    try {
      // loadParams runs arbitrary Command::onLoadParams (e.g. std::stoi), so
      // keep it guarded during enumeration and never fail the whole palette.
      cmd->loadParams(params);
      enabled = cmd->isEnabled(context);
    }
    catch (...) {
      continue;
    }
    if (!enabled)
      continue;

    seenExact.insert(exactKey);

    UiEntry entry;
    entry.info.commandId = id;
    entry.info.title = label.empty() ? fxd::cleanPaletteLabel(cmd->friendlyName()) : label;
    if (entry.info.title.empty())
      entry.info.title = id;
    entry.info.menuPath = parentPath;
    entry.info.shortcut = formatShortcut(ks, id, params, item->key());
    entry.info.paramsKey = pKey;
    entry.params = params;
    out.push_back(std::move(entry));
  }
}

std::vector<UiEntry> buildPaletteEntries(app::Context* context)
{
  std::vector<UiEntry> out;
  std::unordered_set<std::string> seenExact;
  auto* ks = app::KeyboardShortcuts::instance();

  if (app::AppMenus::instance())
    collectFromMenu(context, app::AppMenus::instance()->getRootMenu(), "", ks, seenExact, out);

  std::vector<std::string> allIds;
  app::Commands::instance()->getAllIds(allIds);
  std::sort(allIds.begin(), allIds.end());

  for (const std::string& id : allIds) {
    if (id.empty() || id == "CommandPalette")
      continue;
    const std::string key = fxd::paletteItemKey(id, "");
    if (seenExact.count(key))
      continue;

    app::Command* cmd = app::Commands::instance()->byId(id.c_str());
    if (!cmd)
      continue;

    // Skip commands that require parameters (GotoTabIndex etc.) or are
    // parameter-driven internal commands (Launch{path}, Screenshot{...}).
    const app::Params emptyParams;
    if (!cmd->isListed(emptyParams) || cmd->needsParams())
      continue;

    bool enabled = false;
    try {
      cmd->loadParams(emptyParams);
      enabled = cmd->isEnabled(context);
    }
    catch (...) {
      continue;
    }
    if (!enabled)
      continue;

    seenExact.insert(key);

    UiEntry entry;
    entry.info.commandId = id;
    std::string title = fxd::cleanPaletteLabel(cmd->friendlyName());
    if (title.empty())
      title = id;
    entry.info.title = title;
    entry.info.menuPath = "";
    entry.info.shortcut = formatShortcut(ks, id, emptyParams, app::KeyPtr());
    entry.info.paramsKey.clear();
    entry.params = emptyParams;
    out.push_back(std::move(entry));
  }

  std::sort(out.begin(), out.end(), [](const UiEntry& a, const UiEntry& b) {
    if (a.info.title != b.info.title)
      return fxd::lowerAscii(a.info.title) < fxd::lowerAscii(b.info.title);
    if (a.info.commandId != b.info.commandId)
      return a.info.commandId < b.info.commandId;
    return a.info.paramsKey < b.info.paramsKey;
  });
  return out;
}

std::vector<std::string> buildMruKeys()
{
  std::vector<std::string> mru = g_sessionMru;

  // Seed with recently executed commands (most-recent last in MacroRecorder::history()).
  std::unordered_set<std::string> coveredCommands;
  for (const std::string& k : mru) {
    const size_t pos = k.find('\x1f');
    coveredCommands.insert(k.substr(0, pos));
  }

  std::vector<std::string> histMru;
  const auto& hist = app::MacroRecorder::instance().history();
  for (auto it = hist.rbegin(); it != hist.rend(); ++it) {
    if (it->commandId == "CommandPalette" || it->commandId == "RepeatLastCommand")
      continue;
    if (!coveredCommands.insert(it->commandId).second)
      continue;
    const std::string key = fxd::paletteItemKey(it->commandId, "");
    histMru.push_back(key);
    if (histMru.size() >= 24)
      break;
  }
  mru.insert(mru.end(), histMru.begin(), histMru.end());
  return mru;
}

// ---------------------------------------------------------------------------
// Custom widgets

class PaletteListBox : public ListBox {
public:
  PaletteListBox() = default;

protected:
  // PaletteListBox receives Up/Down/PageUp/PageDown forwarded from the search
  // entry while the entry itself keeps keyboard focus.
  bool onAcceptKeyInput() override { return true; }
};

class PaletteRowItem : public ListItem {
public:
  explicit PaletteRowItem(int rowHeight)
    : ListItem("")
    , m_rowHeight(rowHeight)
    , m_placeholder(false)
  {
    setFocusStop(false);
  }

  void setContent(const std::string& title,
                  const std::string& menuPath,
                  const std::string& shortcut,
                  bool placeholder)
  {
    m_title = title;
    m_menuPath = menuPath;
    m_shortcut = shortcut;
    m_placeholder = placeholder;
    setSelected(false);
    resetSizeHint();
    invalidate();
  }

protected:
  void onSizeHint(SizeHintEvent& ev) override
  {
    int w = 240 * guiscale();
    if (!m_placeholder) {
      const float textW = font()->textLength(m_title) +
                          (m_shortcut.empty() ? 0 : font()->textLength(m_shortcut)) +
                          32.0f * guiscale();
      w = static_cast<int>(textW);
    }
    // Never force horizontal overflow: rows always fit the palette viewport width.
    w = std::min(w, 536 * guiscale());
    ev.setSizeHint(w, m_rowHeight);
  }

  void onPaint(PaintEvent& ev) override
  {
    // Base paints the native list-item style (background / selected highlight).
    ListItem::onPaint(ev);

    auto theme = app::skin::SkinTheme::get(this);
    auto* g = ev.graphics();
    g->setFont(font());

    const Rect rc = clientBounds();
    const int pad = 10 * guiscale();
    const int textY = rc.y + std::max(0, (rc.h - textHeight()) / 2);
    const bool selected = isSelected() && !m_placeholder;

    const gfx::Color mainColor = m_placeholder
                                   ? theme->colors.statusBarText()
                                   : (selected ? theme->colors.listitemSelectedText()
                                               : theme->colors.listitemNormalText());
    const gfx::Color hintColor = m_placeholder
                                   ? theme->colors.statusBarText()
                                   : (selected ? theme->colors.listitemSelectedText()
                                               : theme->colors.statusBarText());
    const gfx::Color bg = gfx::ColorNone; // keep row background painted by theme

    int x = rc.x + pad;
    const int rightEdge = rc.x + rc.w - pad;

    // Right-aligned shortcut column (fixed reservation so middle hint never collides).
    int shortcutW = 0;
    if (!m_shortcut.empty())
      shortcutW = int(font()->textLength(m_shortcut)) + 16 * guiscale();

    const int titleAvail = std::max(0, rightEdge - x - shortcutW);
    const std::string shownTitle = fitText(font(), m_title, titleAvail);
    g->drawText(shownTitle, mainColor, bg, gfx::Point(x, textY));
    const int afterTitleX = x + int(font()->textLength(shownTitle)) + 18 * guiscale();

    const int pathAvail = rightEdge - afterTitleX - shortcutW - 12 * guiscale();
    if (!m_menuPath.empty() && pathAvail > 24 * guiscale()) {
      const std::string shownPath = fitText(font(), m_menuPath, pathAvail);
      g->drawText(shownPath, hintColor, bg, gfx::Point(afterTitleX, textY));
    }

    if (!m_shortcut.empty() && shortcutW > 16 * guiscale()) {
      const int sx = rightEdge - int(font()->textLength(m_shortcut));
      g->drawText(m_shortcut, hintColor, bg, gfx::Point(sx, textY));
    }
  }

private:
  std::string m_title;
  std::string m_menuPath;
  std::string m_shortcut;
  int m_rowHeight;
  bool m_placeholder;
};

class PaletteSearchEntry : public app::SearchEntry {
public:
  using KeyCallback = std::function<bool(KeyMessage*)>;

  void setKeyHandler(KeyCallback cb) { m_keyHandler = std::move(cb); }

protected:
  bool onProcessMessage(Message* msg) override
  {
    if (msg->type() == kKeyDownMessage && m_keyHandler) {
      if (m_keyHandler(static_cast<KeyMessage*>(msg)))
        return true;
    }
    return SearchEntry::onProcessMessage(msg);
  }

private:
  KeyCallback m_keyHandler;
};

// ---------------------------------------------------------------------------
// Palette modal window

class CommandPaletteWindow : public Window {
public:
  CommandPaletteWindow(const std::string& initialQuery, std::vector<UiEntry> entries)
    : Window(Window::WithoutTitleBar)
    , m_entries(std::move(entries))
    , m_rowHeight(0)
  {
    // Keep default m_isAutoRemap = true: Window starts with bounds (0,0,0,0)
    // and _openWindow() only calls centerWindow()->remapWindow()->expandWindow(sizeHint())
    // when auto-remap is enabled. Disabling it produced a 0x0 invisible window
    // that still received keyboard focus!
    setMoveable(false);
    setSizeable(false);

    const int s = guiscale();
    setBorder(Border(10 * s, 8 * s, 10 * s, 8 * s));

    m_root = new VBox();
    m_root->setChildSpacing(4 * s);
    m_root->setExpansive(true);
    addChild(m_root);

    m_search = new PaletteSearchEntry();
    m_search->setClearOnEsc(false);
    m_search->setPlaceholder("Type a command name or menu path...");
    m_search->setText(initialQuery);
    m_search->setCaretToEnd();
    m_root->addChild(m_search);

    m_view = new View();
    m_view->setExpansive(true);
    m_view->horizontalBar()->setVisible(false);
    m_list = new PaletteListBox();
    m_list->setFocusStop(false);
    m_view->attachToView(m_list);
    m_root->addChild(m_view);

    m_footer = new Label("");
    m_footer->setFocusStop(false);
    m_root->addChild(m_footer);

    m_search->Change.connect([this] { onQueryChanged(false); });
    m_list->Change.connect([this] { onSelectionChanged(); });
    m_list->DoubleClickItem.connect([this] { executeSelected(); });

    m_search->setKeyHandler([this](KeyMessage* km) { return onSearchKeyDown(km); });

    // Compute row height from list font metrics and fixed window/list size.
    // Viewport height NEVER changes per keystroke: resizing a modal window via
    // setBoundsQuietly left stale paint regions and visual artifacts.
    m_rowHeight = m_list->textHeight() + 6 * s;
    const int contentWidth = 536 * s;
    const int listHeight = m_rowHeight * kMaxVisibleRows + 2 * s;

    m_search->setMinSize(Size(contentWidth, 0));
    m_view->setMinSize(Size(contentWidth, listHeight));

    // Initial fill before modal loop so layout & window size are settled.
    onQueryChanged(true);
    layout();
  }

  ~CommandPaletteWindow() override
  {
    // Every pool item is attached to m_list. Deleting directly invokes ~Widget()
    // with a valid manager() and detaches the item from m_list cleanly.
    for (PaletteRowItem* row : m_rowPool)
      delete row;
    m_rowPool.clear();
  }

  bool accepted() const { return m_accepted; }
  const std::string& chosenCommandId() const { return m_chosenCommandId; }
  const app::Params& chosenParams() const { return m_chosenParams; }
  const std::string& chosenMruKey() const { return m_chosenMruKey; }

protected:
  bool shouldProcessEscKeyToCloseWindow() const override { return true; }

  bool onProcessMessage(Message* msg) override
  {
    // Esc anywhere in the palette closes without executing.
    if (msg->type() == kKeyDownMessage) {
      auto* km = static_cast<KeyMessage*>(msg);
      if (km->scancode() == kKeyEsc && !km->ctrlPressed() && !km->altPressed()) {
        closeWindow(nullptr);
        return true;
      }
    }
    return Window::onProcessMessage(msg);
  }

  void onSizeHint(SizeHintEvent& ev) override
  {
    // Fix the width so window doesn't resize horizontally while typing; keep
    // height flexible so the list shrinks when only a few results match.
    Window::onSizeHint(ev);
    Size sz = ev.sizeHint();
    const int s = guiscale();
    sz.w = 536 * s + border().width();
    ev.setSizeHint(sz);
  }

private:
  static constexpr int kMaxVisibleRows = 12;
  static constexpr int kMaxDisplayResults = 200;

  std::vector<size_t> m_results; // candidate indices in current display order
  size_t m_totalMatches = 0;
  std::vector<UiEntry> m_entries;
  std::vector<PaletteRowItem*> m_rowPool; // always attached to m_list in order
  std::string m_lastQuery;

  VBox* m_root;
  PaletteSearchEntry* m_search;
  View* m_view;
  PaletteListBox* m_list;
  Label* m_footer;
  int m_rowHeight;

  bool m_accepted = false;
  std::string m_chosenCommandId;
  app::Params m_chosenParams;
  std::string m_chosenMruKey;

  void onQueryChanged(bool forceTop)
  {
    // Remember currently selected command so refining a query keeps it selected
    // if it is still in the filtered result set.
    std::string prevKey;
    const int prevIndex = m_list->getSelectedIndex();
    if (!forceTop && prevIndex >= 0 && size_t(prevIndex) < m_results.size()) {
      const UiEntry& prevEntry = m_entries[m_results[size_t(prevIndex)]];
      prevKey = fxd::paletteItemKey(prevEntry.info.commandId, prevEntry.info.paramsKey);
    }

    std::vector<fxd::PaletteCandidate> cands;
    cands.reserve(m_entries.size());
    for (const UiEntry& e : m_entries)
      cands.push_back(e.info);

    m_results.clear();
    const auto matches = fxd::rankPaletteCandidates(
      cands, m_search->text(), buildMruKeys(), cands.size(), 12);
    m_totalMatches = matches.size();
    const size_t displayCount = std::min(matches.size(), size_t(kMaxDisplayResults));
    m_results.reserve(displayCount);
    for (size_t i = 0; i < displayCount; ++i)
      m_results.push_back(matches[i].index);

    // Reconcile row pool WITHOUT detaching: reuse existing widgets in place,
    // append new ones at the tail, and delete surplus tail items directly.
    const size_t neededRows = m_results.empty() ? 1 : m_results.size();
    while (m_rowPool.size() < neededRows) {
      auto* row = new PaletteRowItem(m_rowHeight);
      m_list->addChild(row);
      m_rowPool.push_back(row);
    }
    while (m_rowPool.size() > neededRows) {
      PaletteRowItem* tail = m_rowPool.back();
      m_rowPool.pop_back();
      delete tail; // ~Widget() detaches itself from m_list
    }

    int selRow = -1;
    if (m_results.empty()) {
      m_rowPool[0]->setContent("No matching commands", "", "", true);
      // Leave placeholder unselected so it renders with normal background and
      // muted text instead of low-contrast selected bar.
    }
    else {
      for (size_t i = 0; i < m_results.size(); ++i) {
        const UiEntry& e = m_entries[m_results[i]];
        m_rowPool[i]->setContent(e.info.title, e.info.menuPath, e.info.shortcut, false);
        if (!prevKey.empty() && prevKey == fxd::paletteItemKey(e.info.commandId, e.info.paramsKey))
          selRow = int(i);
      }
      if (selRow < 0)
        selRow = 0;
    }

    // Layout pool children before scrolling/visibility calculations so child
    // bounds reflect the current row count and content.
    layout();
    if (!m_results.empty() && selRow >= 0)
      m_list->selectIndex(selRow);

    // Window & viewport geometry never change here: fixed outer height.
    const std::string queryNow = m_search->text();
    if (forceTop || queryNow != m_lastQuery)
      m_view->setViewScroll(gfx::Point(0, 0));
    m_lastQuery = queryNow;

    if (!m_results.empty()) {
      if (Widget* sel = m_list->getSelectedChild())
        m_list->makeChildVisible(sel);
    }

    m_list->invalidate();
    m_view->invalidate();
    m_footer->invalidate();
    invalidate();
    updateFooter();
  }

  void onSelectionChanged()
  {
    if (Widget* sel = m_list->getSelectedChild())
      m_list->makeChildVisible(sel);
    updateFooter();
  }

  void updateFooter()
  {
    const int idx = m_list->getSelectedIndex();
    if (m_results.empty() || idx < 0 || size_t(idx) >= m_results.size()) {
      m_footer->setText(m_results.empty() ? "0 matches" : "No command selected");
      return;
    }
    const UiEntry& e = m_entries[m_results[size_t(idx)]];
    std::string text = e.info.commandId;
    const std::string pSum = paramsSummary(e.params);
    if (!pSum.empty())
      text += "  (" + pSum + ")";
    text += "    |    " + std::to_string(m_totalMatches) + " match" + (m_totalMatches == 1 ? "" : "es");
    m_footer->setText(fitText(font(), text, 536 * guiscale()));
  }

  bool onSearchKeyDown(KeyMessage* km)
  {
    const bool plain = !km->ctrlPressed() && !km->altPressed() && !km->cmdPressed();

    if (km->scancode() == kKeyEsc) {
      closeWindow(nullptr);
      return true;
    }

    if (km->scancode() == kKeyEnter || km->scancode() == kKeyEnterPad) {
      if (plain || km->shiftPressed()) {
        executeSelected();
        return true;
      }
      return false;
    }

    if (plain &&
        (km->scancode() == kKeyUp || km->scancode() == kKeyDown ||
         km->scancode() == kKeyPageUp || km->scancode() == kKeyPageDown)) {
      if (!m_results.empty())
        m_list->sendMessage(km); // PaletteListBox handles Up/Down/PgUp/PgDn
      return true;
    }

    return false;
  }

  void executeSelected()
  {
    if (m_results.empty() || m_rowPool.empty())
      return;
    // Never execute the "No matching commands" placeholder.
    if (m_list->getSelectedIndex() < 0)
      return;

    int idx = m_list->getSelectedIndex();
    if (idx < 0)
      idx = 0;
    if (size_t(idx) >= m_results.size())
      return;

    const UiEntry& chosen = m_entries[m_results[size_t(idx)]];
    m_chosenCommandId = chosen.info.commandId;
    m_chosenParams = chosen.params;
    m_chosenMruKey = fxd::paletteItemKey(chosen.info.commandId, chosen.info.paramsKey);
    m_accepted = true;
    closeWindow(this);
  }
};

} // anonymous namespace

namespace app {

class CommandPaletteCommand : public Command {
public:
  CommandPaletteCommand() : Command("CommandPalette") {}

protected:
  bool onEnabled(Context* context) override
  {
    return !g_paletteOpen;
  }

  void onLoadParams(const app::Params& params) override
  {
    m_query = params.get("query");
  }

  void onExecute(app::Context* context) override
  {
    if (!context || !context->isUIAvailable()) {
      fmt::print("CommandPalette: GUI is not available (headless mode)\n");
      return;
    }
    if (g_paletteOpen)
      return;

    struct OpenGuard {
      bool& flag;
      explicit OpenGuard(bool& f) : flag(f) { flag = true; }
      ~OpenGuard() { flag = false; }
    } guard(g_paletteOpen);

    CommandPaletteWindow window(m_query, buildPaletteEntries(context));
    // openWindowInForeground() centers & sizes via sizeHint() on open; height
    // stays fixed because viewport min size never changes on query edits.
    window.openWindowInForeground();

    if (!window.accepted())
      return;

    const std::string id = window.chosenCommandId();
    const app::Params params = window.chosenParams();
    g_sessionMru = fxd::pushPaletteMru(g_sessionMru, window.chosenMruKey(), 32);

    app::Command* target = app::Commands::instance()->byId(id.c_str());
    if (!target)
      return;

    // Run AFTER the palette modal loop has exited: clean stack, clean undo step,
    // normal exception handling and MacroRecorder recording inside executeCommand.
    context->executeCommand(target, params);
  }

  std::string onGetFriendlyName() const override
  {
    return "Command Palette";
  }

private:
  std::string m_query;
};

Command* CommandFactory::createCommandPaletteCommand()
{
  return new CommandPaletteCommand;
}

} // namespace app
