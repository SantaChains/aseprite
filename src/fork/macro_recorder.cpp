// game-fx (2027-01-01): command-level macro recorder implementation (T2).
// 2027-01-01: always-on history ring + replay hardening (context note,
// numbered steps, optional app.transaction wrap).
#include "fork/macro_recorder.h"

#include "app/commands/command.h"
#include "app/commands/new_params.h"
#include "app/commands/params.h"
#include "app/ini_file.h"

#include "base/fs.h"

#include <algorithm>
#include <cctype>
#include <cstdio>
#include <ctime>
#include <fstream>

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

} // namespace

MacroRecorder& MacroRecorder::instance()
{
  static MacroRecorder recorder;
  return recorder;
}

void MacroRecorder::start(const std::string& contextNote)
{
  m_steps.clear();
  m_context = contextNote;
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

  Step st;
  st.commandId = command->id();

  if (const auto* cnp = dynamic_cast<const CommandWithNewParamsBase*>(command)) {
    bool any = false;
    const std::string body = cnp->serializeParamsLua(&any);
    if (any) {
      // Effective values were provided programmatically (Lua table, CLI, or
      // dialog write-back) -> exact replay with ui as recorded.
      st.paramsLua = body;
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

std::string MacroRecorder::generateLua(bool wrapTransaction) const
{
  std::string out;
  out += "-- game-fx macro: recorded " + timestampNow() + " (" +
         std::to_string(m_steps.size()) +
         (m_steps.size() == 1 ? " step" : " steps") + ")\n";
  if (!m_context.empty())
    out += "-- context when recording started: " + m_context + "\n";
  out += "-- Replay: Scripts menu, `aseprite -b --script macro.lua [--save-as out.png]`, "
         "or MCP run_lua.\n";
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
      out += "  app.command." + st.commandId + "{ " + st.paramsLua + " }\n";
    }
    out += "end)\n";
  }
  else {
    for (const auto& st : m_steps) {
      if (st.paramsLua.empty())
        out += "app.command." + st.commandId + "{}\n";
      else
        out += "app.command." + st.commandId + "{ " + st.paramsLua + " }\n";
    }
  }
  return out;
}

bool MacroRecorder::save(const std::string& filename, bool wrapTransaction)
{
  stop();
  const std::string src = generateLua(wrapTransaction);
  std::ofstream f(filename, std::ios::binary | std::ios::trunc);
  if (!f)
    return false;
  f.write(src.data(), std::streamsize(src.size()));
  return f.good();
}

std::string MacroRecorder::saveToScriptsDir(const std::string& name,
                                            bool wrapTransaction)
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

  if (!save(candidate, wrapTransaction))
    return std::string();
  return candidate;
}

} // namespace app
