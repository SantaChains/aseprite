// game-fx (2027-01-01): command-level macro recorder implementation (T2).
// 2027-01-01: always-on history ring + replay hardening (context note,
// numbered steps, optional app.transaction wrap).
// 2027-01-01: state normalization - start() captures a structured snapshot
// (fg color / active layer / frame / selection) and generateLua() emits
// executable restore code for deterministic replays.
#include "fork/macro_recorder.h"

#include "app/app.h"
#include "app/color.h"
#include "app/context.h"
#include "app/doc.h"
#include "app/commands/command.h"
#include "app/commands/commands.h"
#include "app/commands/new_params.h"
#include "app/commands/params.h"
#include "app/ini_file.h"
#include "app/pref/preferences.h"
#include "app/site.h"
#include "doc/document.h"
#include "doc/layer.h"
#include "doc/layer_list.h"
#include "doc/mask.h"
#include "doc/sprite.h"

#include "base/fs.h"

#include <algorithm>
#include <cctype>
#include <cstdio>
#include <ctime>
#include <fstream>
#include <map>

namespace app {

namespace {

std::string luaQuote(const std::string& s)
{
  std::string out = "\"";
  for (unsigned char c : s) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20) {
          char buf[8];
          std::snprintf(buf, sizeof(buf), "\\%03d", int(c));
          out += buf;
        }
        else
          out.push_back(char(c));
    }
  }
  out.push_back('"');
  return out;
}

std::string timestampNow()
{
  const std::time_t t = std::time(nullptr);
  std::tm tm{};
#if defined(_MSC_VER)
  localtime_s(&tm, &t);
#else
  localtime_r(&t, &tm);
#endif
  char buf[32];
  std::snprintf(buf, sizeof(buf), "%04d-%02d-%02d %02d:%02d:%02d",
                tm.tm_year + 1900, tm.tm_mon + 1, tm.tm_mday,
                tm.tm_hour, tm.tm_min, tm.tm_sec);
  return buf;
}

// Convert a Lua literal (as stored in StepParam / paramsLua) into the string
// form expected by ParamBase::fromString / legacy Params::set.
std::string luaLiteralToParamString(const std::string& lit)
{
  if (lit.size() >= 2 && lit.front() == '"' && lit.back() == '"') {
    std::string out;
    for (size_t i = 1; i + 1 < lit.size(); ++i) {
      if (lit[i] == '\\' && i + 2 < lit.size()) {
        const char c = lit[++i];
        switch (c) {
          case 'n': out += '\n'; break;
          case 'r': out += '\r'; break;
          case 't': out += '\t'; break;
          default: out += c; break;
        }
      }
      else {
        out += lit[i];
      }
    }
    return out;
  }
  return lit;
}

// Minimal `key = literal, ...` splitter for legacy/manual steps (NewParams
// steps carry structured Step.params and never need this).
std::vector<std::pair<std::string, std::string>> parseParamsLua(
  const std::string& body)
{
  std::vector<std::pair<std::string, std::string>> out;
  size_t i = 0;
  const auto skipSpace = [&] {
    while (i < body.size() && std::isspace((unsigned char)body[i])) ++i;
  };
  while (i < body.size()) {
    skipSpace();
    if (i >= body.size()) break;
    const size_t ks = i;
    while (i < body.size() &&
           (std::isalnum((unsigned char)body[i]) || body[i] == '_')) ++i;
    const std::string key = body.substr(ks, i - ks);
    skipSpace();
    if (i >= body.size() || body[i] != '=' || key.empty()) break;
    ++i;
    skipSpace();
    const size_t vs = i;
    int depth = 0;
    bool inStr = false;
    while (i < body.size()) {
      const char c = body[i];
      if (inStr) {
        if (c == '\\' && i + 1 < body.size()) { i += 2; continue; }
        if (c == '"') inStr = false;
      }
      else if (c == '"') inStr = true;
      else if (c == '{' || c == '[' || c == '(') ++depth;
      else if (c == '}' || c == ']' || c == ')') --depth;
      else if (c == ',' && depth == 0) break;
      ++i;
    }
    out.push_back({ key, body.substr(vs, i - vs) });
    if (i < body.size() && body[i] == ',') ++i;
  }
  return out;
}

} // namespace

MacroRecorder& MacroRecorder::instance()
{
  static MacroRecorder recorder;
  return recorder;
}

void MacroRecorder::start()
{
  m_steps.clear();
  m_snapshot = captureSnapshot();
  m_recording = true;
}

void MacroRecorder::stop()
{
  m_recording = false;
}

void MacroRecorder::clear()
{
  m_steps.clear();
}

void MacroRecorder::pushHistory(Step&& st)
{
  if (m_history.size() >= kMaxHistory)
    m_history.erase(m_history.begin());
  m_history.push_back(std::move(st));
}

void MacroRecorder::recordManual(const std::string& commandId, const std::string& paramsLua)
{
  Step st;
  st.commandId = commandId;
  st.paramsLua = paramsLua;
  pushHistory(Step(st)); // copy into history too: manual steps are commands
  if (!m_recording)
    return;
  m_steps.push_back(std::move(st));
}

int MacroRecorder::recordFromHistory(int n)
{
  if (n <= 0 || m_history.empty())
    return 0;
  const int first = std::max(0, int(m_history.size()) - n);
  int appended = 0;
  for (size_t i = size_t(first); i < m_history.size(); ++i)
    m_steps.push_back(m_history[i]), ++appended;
  return appended;
}

MacroRecorder::ContextSnapshot MacroRecorder::captureSnapshot() const
{
  ContextSnapshot cs;
  app::Context* ctx = App::instance() ? App::instance()->context() : nullptr;
  if (!ctx) {
    cs.note = "no app context";
    return cs;
  }

  // Foreground color is captured even without a sprite (it is app-global).
  const app::Color fg = Preferences::instance().colorBar.fgColor();
  cs.a = fg.getAlpha();
  switch (fg.getType()) {
    case app::Color::GrayType:
      cs.colorType = 1;
      cs.gray = fg.getGray();
      break;
    case app::Color::IndexType:
      cs.colorType = 2;
      cs.index = fg.getIndex();
      break;
    default: // RGB / HSV / HSL: getRed/Green/Blue convert on demand
      cs.colorType = 0;
      cs.r = fg.getRed();
      cs.g = fg.getGreen();
      cs.b = fg.getBlue();
      break;
  }

  const Site site = ctx->activeSite();
  doc::Sprite* spr = site.sprite();
  if (!spr) {
    cs.note = "no active sprite";
    return cs;
  }
  cs.hasSprite = true;
  cs.note = "sprite " + std::to_string(spr->width()) + "x" +
            std::to_string(spr->height());
  switch (spr->colorMode()) {
    case doc::ColorMode::RGB: cs.note += " rgb"; break;
    case doc::ColorMode::GRAYSCALE: cs.note += " gray"; break;
    case doc::ColorMode::INDEXED: cs.note += " indexed"; break;
    default: break;
  }
  if (site.layer()) {
    // Lua spr.layers[N] maps to root()->layers() (direct children of the
    // root group, bottom-first) - match that indexing exactly.
    const LayerList& layers = spr->root()->layers();
    for (size_t i = 0; i < layers.size(); ++i) {
      if (layers[i] == site.layer()) {
        cs.layerIndex = int(i) + 1; // 1-based, bottom-first (Lua layers[N])
        cs.layerName = layers[i]->name();
        break;
      }
    }
    if (!cs.layerName.empty())
      cs.note += ", layer \"" + cs.layerName + "\"";
  }
  cs.frameNumber = int(site.frame()) + 1;
  cs.note += ", frame " + std::to_string(cs.frameNumber);
  if (site.document() && site.document()->isMaskVisible() &&
      site.document()->mask()) {
    cs.hasSelection = true;
    cs.selBounds = site.document()->mask()->bounds();
    cs.note += ", sel (" + std::to_string(cs.selBounds.x) + "," +
               std::to_string(cs.selBounds.y) + " " +
               std::to_string(cs.selBounds.w) + "x" +
               std::to_string(cs.selBounds.h) + ")";
  }
  return cs;
}

std::string MacroRecorder::restoreLuaCode() const
{
  if (!m_snapshot.hasSprite)
    return std::string(); // snapshot taken without a sprite: nothing to restore

  std::string out;
  out += "-- restore state captured when recording started\n";
  out += "do\n";
  out += "  local spr = app.activeSprite\n";
  out += "  if spr then\n";

  switch (m_snapshot.colorType) {
    case 1: // gray
      out += "    app.fgColor = Color{ gray = " +
             std::to_string(m_snapshot.gray) + ", a = " +
             std::to_string(m_snapshot.a) + " }\n";
      break;
    case 2: // indexed
      out += "    app.fgColor = Color{ index = " +
             std::to_string(m_snapshot.index) + ", a = " +
             std::to_string(m_snapshot.a) + " }\n";
      break;
    default: // rgb
      out += "    app.fgColor = Color{ r = " + std::to_string(m_snapshot.r) +
             ", g = " + std::to_string(m_snapshot.g) + ", b = " +
             std::to_string(m_snapshot.b) + ", a = " +
             std::to_string(m_snapshot.a) + " }\n";
      break;
  }

  if (m_snapshot.layerIndex > 0) {
    out += "    if #spr.layers >= " + std::to_string(m_snapshot.layerIndex) +
           " then app.activeLayer = spr.layers[" +
           std::to_string(m_snapshot.layerIndex) + "] end" +
           (m_snapshot.layerName.empty()
              ? "\n"
              : " -- \"" + m_snapshot.layerName + "\"\n");
  }
  if (m_snapshot.frameNumber > 0) {
    out += "    if #spr.frames >= " + std::to_string(m_snapshot.frameNumber) +
           " then app.activeFrame = spr.frames[" +
           std::to_string(m_snapshot.frameNumber) + "] end\n";
  }
  if (m_snapshot.hasSelection) {
    // Note: `Selection{ bounds = Rectangle{...} }` silently produces an
    // empty selection (the constructor only converts {x,y,w,h} tables), so
    // emit the working positional form Selection(Rectangle{...}).
    out += "    spr.selection = Selection(Rectangle{ " +
           std::to_string(m_snapshot.selBounds.x) + ", " +
           std::to_string(m_snapshot.selBounds.y) + ", " +
           std::to_string(m_snapshot.selBounds.w) + ", " +
           std::to_string(m_snapshot.selBounds.h) + " })\n";
  }
  else {
    // Deterministic replay: the recording started with no selection, so a
    // stray selection at replay time would change what the commands hit.
    out += "    spr.selection = Selection()\n";
  }

  out += "  end\n";
  out += "end\n";
  return out;
}

bool MacroRecorder::anyInteractive() const
{
  for (const auto& st : m_steps)
    if (st.interactive)
      return true;
  return false;
}

void MacroRecorder::onCommandExecuted(const Command* command,
                                      const Params& params,
                                      bool uiAvailable)
{
  if (!command)
    return;
  // T1: never log the repeat action itself - otherwise pressing Repeat Last
  // Command repeatedly would re-run RepeatLastCommand in a loop.
  // Cancel (Esc) is a transient UI gesture; logging it would turn Repeat Last
  // Command into a no-op/brush-discard after the user presses Esc once.
  if (command->id() == "RepeatLastCommand" || command->id() == "CommandPalette" ||
      command->id() == "Cancel")
    return;

  Step st;
  st.commandId = command->id();

  if (const auto* cnp = dynamic_cast<const CommandWithNewParamsBase*>(command)) {
    bool any = false;
    const std::string body = cnp->serializeParamsLua(&any);
    if (any) {
      // Effective values were provided programmatically (Lua table, CLI, or
      // dialog write-back) -> exact replay with ui as recorded.
      st.paramsLua = body;
      for (const auto& sp : cnp->serializedParamsList())
        st.params.push_back(StepParam{ sp.id, sp.luaLiteral, sp.scalar });
      // Dialog-recorded step (values captured via dialog write-back after a
      // bare menu/shortcut invocation): the replay must not reopen the
      // dialog, so force ui = false.
      if (!cnp->lastLoadWasProgrammatic() && cnp->hasParamId("ui")) {
        st.paramsLua += ", ui = false";
        st.params.push_back(StepParam{ "ui", "false", true });
      }
    }
    else if (uiAvailable && !cnp->lastLoadWasProgrammatic() && cnp->hasParamId("ui")) {
      // Dialog-style command invoked from the UI with no captured values:
      // replay must reopen the dialog (interactive step, commented in script).
      st.interactive = true;
      st.paramsLua = "ui = true";
    }
    else {
      // Programmatic call without explicit params: force ui=false on replay
      // when the command accepts it, so the macro stays non-interactive.
      st.paramsLua = cnp->hasParamId("ui") ? "ui = false" : "";
    }
    Step hist = st;
    pushHistory(std::move(st)); // st moved-from; hist keeps the values
    if (!m_recording)
      return;
    m_steps.push_back(std::move(hist));
    return;
  }

  // Legacy commands: Params is a string map; quote all values (Lua call path
  // forwards them the same way).
  std::string body;
  for (const auto& kv : params) {
    if (!body.empty())
      body += ", ";
    body += kv.first + " = " + luaQuote(kv.second);
  }
  st.paramsLua = body;
  Step hist = st;
  pushHistory(std::move(st));
  if (m_recording)
    m_steps.push_back(std::move(hist));
}

void MacroRecorder::clearHistory()
{
  m_history.clear();
}

MacroRecorder::RepeatResult MacroRecorder::repeatFromHistory(
  int n, const std::map<std::string, std::string>& overrides)
{
  RepeatResult res;
  if (n < 1) {
    res.error = "n must be >= 1";
    return res;
  }

  // Defensive: ignore RepeatLastCommand itself even if an old build logged one.
  std::vector<Step> pool;
  pool.reserve(m_history.size());
  for (const auto& st : m_history)
    if (st.commandId != "RepeatLastCommand")
      pool.push_back(st);

  if (int(pool.size()) < n) {
    res.error = "history has fewer than " + std::to_string(n) + " commands";
    return res;
  }

  Context* ctx = App::instance() ? App::instance()->context() : nullptr;
  if (!ctx) {
    res.error = "no app context";
    return res;
  }

  const size_t first = pool.size() - size_t(n);
  for (size_t hi = first; hi < pool.size(); ++hi) {
    const Step& st = pool[hi];
    res.commandId = st.commandId;
    if (st.interactive) {
      res.error = st.commandId + " requires interactive dialog input";
      return res;
    }
    Command* cmd = Commands::instance()->byId(st.commandId.c_str());
    if (!cmd) {
      res.error = "unknown command " + st.commandId;
      return res;
    }
    if (!cmd->isEnabled(ctx)) {
      res.error = st.commandId + " is disabled";
      return res;
    }

    std::map<std::string, std::string> merged;
    if (st.params.empty()) {
      for (const auto& kv : parseParamsLua(st.paramsLua))
        merged[kv.first] = kv.second;
    }
    else {
      for (const auto& p : st.params)
        merged[p.id] = p.luaLiteral;
    }
    for (const auto& kv : overrides)
      merged[kv.first] = kv.second;

    // Explicit ui = true (from a manual/legacy interactive step) cannot be
    // repeated blindly: fail with a clear reason instead of opening a dialog.
    if (merged["ui"] == "true") {
      res.error = st.commandId + " requires interactive dialog input";
      return res;
    }

    // Force the programmatic path for NewParams commands so a repeat never
    // pops up a dialog unless the recorded step was explicitly interactive.
    if (const auto* cnp = dynamic_cast<const CommandWithNewParamsBase*>(cmd);
        cnp && cnp->hasParamId("ui") && !merged.count("ui"))
      merged["ui"] = "false";

    Params p;
    for (const auto& kv : merged) {
      const std::string val = luaLiteralToParamString(kv.second);
      p.set(kv.first.c_str(), val.c_str());
    }

    ctx->executeCommand(cmd, p);
    if (ctx->commandResult().type() != CommandResult::kOk) {
      res.error = st.commandId + " failed";
      return res;
    }
  }
  res.ok = true;
  return res;
}

std::string MacroRecorder::generateLua(bool wrapTransaction,
                                       bool restore,
                                       bool parameterize) const
{
  // Collect scalar params for the shared P table (first occurrence wins;
  // same id across steps intentionally references the same entry).
  std::map<std::string, std::string> P;
  if (parameterize) {
    for (const auto& st : m_steps)
      for (const auto& p : st.params)
        if (p.scalar && p.id != "ui" && !P.count(p.id))
          P[p.id] = p.luaLiteral;
    if (P.empty())
      parameterize = false;
  }

  auto bodyOf = [&](const Step& st) -> std::string {
    if (st.params.empty())
      return st.paramsLua; // legacy/manual steps: recorded string verbatim
    std::string b;
    for (const auto& p : st.params) {
      if (!b.empty())
        b += ", ";
      if (parameterize && p.scalar && p.id != "ui")
        b += p.id + " = P." + p.id;
      else
        b += p.id + " = " + p.luaLiteral;
    }
    return b;
  };

  std::string out;
  out += "-- game-fx macro: recorded " + timestampNow() + " (" +
         std::to_string(m_steps.size()) +
         (m_steps.size() == 1 ? " step" : " steps") + ")\n";
  if (!m_snapshot.note.empty())
    out += "-- context when recording started: " + m_snapshot.note + "\n";
  out += "-- Replay: Scripts menu, `aseprite -b --script macro.lua [--save-as out.png]`, "
         "or MCP run_lua.\n";
  if (restore) {
    const std::string code = restoreLuaCode();
    if (!code.empty()) {
      out += "\n" + code;
    }
  }
  if (parameterize) {
    out += "\n-- parameters recorded with this macro (edit values, re-run)\n";
    out += "local P = {\n";
    for (const auto& kv : P)
      out += "  " + kv.first + " = " + kv.second + ",\n";
    out += "}\n";
  }
  if (anyInteractive())
    out += "-- Interactive steps (ui = true) reopen the original dialog when replayed in the GUI.\n";
  out += "\n";
  for (size_t i = 0; i < m_steps.size(); ++i) {
    const auto& st = m_steps[i];
    if (st.interactive)
      out += "-- interactive step: values were edited in the dialog; replay reopens it\n";
    out += "-- step " + std::to_string(i + 1) + ": " + st.commandId + "\n";
  }
  if (wrapTransaction && !m_steps.empty()) {
    out += "app.transaction(function()\n";
    for (const auto& st : m_steps) {
      const std::string body = bodyOf(st);
      if (body.empty())
        out += "  app.command." + st.commandId + "{}\n";
      else
        out += "  app.command." + st.commandId + "{ " + body + " }\n";
    }
    out += "end)\n";
  }
  else {
    for (const auto& st : m_steps) {
      const std::string body = bodyOf(st);
      if (body.empty())
        out += "app.command." + st.commandId + "{}\n";
      else
        out += "app.command." + st.commandId + "{ " + body + " }\n";
    }
  }
  return out;
}

bool MacroRecorder::save(const std::string& filename,
                         bool wrapTransaction,
                         bool restore,
                         bool parameterize)
{
  stop();
  const std::string src = generateLua(wrapTransaction, restore, parameterize);
  std::ofstream f(filename, std::ios::binary | std::ios::trunc);
  if (!f)
    return false;
  f.write(src.data(), std::streamsize(src.size()));
  return f.good();
}

std::string MacroRecorder::saveToScriptsDir(const std::string& name,
                                            bool wrapTransaction,
                                            bool restore,
                                            bool parameterize)
{
  // Same folder the OpenScriptFolder command uses: <config dir>/scripts.
  std::string dir = app::main_config_filename();
  dir = base::get_file_path(dir);
  dir = base::join_path(dir, "scripts");
  if (!base::is_directory(dir)) {
    try {
      base::make_directory(dir);
    }
    catch (...) {
      return std::string();
    }
  }

  // Sanitize: strip any path, drop .lua, keep filename-safe characters.
  std::string stem = base::get_file_title(name);
  std::string clean;
  for (unsigned char c : stem) {
    if (std::isalnum(c) || c == '_' || c == '-' || c == ' ')
      clean.push_back(char(c));
    else
      clean.push_back('-');
  }
  while (!clean.empty() && clean.back() == ' ')
    clean.pop_back();
  if (clean.empty())
    clean = "macro";

  // Unique path: never overwrite an existing script.
  std::string candidate;
  for (int i = 1;; ++i) {
    candidate = base::join_path(
      dir,
      clean + (i > 1 ? "-" + std::to_string(i) : "") + ".lua");
    if (!base::is_file(candidate))
      break;
  }

  if (!save(candidate, wrapTransaction, restore, parameterize))
    return std::string();
  return candidate;
}

} // namespace app
