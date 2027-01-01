// game-fx (2027-01-01): command-level macro recorder implementation (T2).
#include "fork/macro_recorder.h"

#include "app/commands/command.h"
#include "app/commands/new_params.h"
#include "app/commands/params.h"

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

void MacroRecorder::start()
{
  m_steps.clear();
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

void MacroRecorder::recordManual(const std::string& commandId, const std::string& paramsLua)
{
  if (!m_recording)
    return;
  Step st;
  st.commandId = commandId;
  st.paramsLua = paramsLua;
  m_steps.push_back(std::move(st));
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
  if (!m_recording || !command)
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
    m_steps.push_back(std::move(st));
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
  m_steps.push_back(std::move(st));
}

std::string MacroRecorder::generateLua() const
{
  std::string out;
  out += "-- game-fx macro: recorded " + timestampNow() + " (" +
         std::to_string(m_steps.size()) +
         (m_steps.size() == 1 ? " step" : " steps") + ")\n";
  out += "-- Replay: Scripts menu, `aseprite -b --script macro.lua [--save-as out.png]`, "
         "or MCP run_lua.\n";
  if (anyInteractive())
    out += "-- Interactive steps (ui = true) reopen the original dialog when replayed in the GUI.\n";
  out += "\n";
  for (const auto& st : m_steps) {
    if (st.interactive) {
      out += "-- interactive step: values were edited in the dialog; replay reopens it\n";
      out += "app.command." + st.commandId + "{ " + st.paramsLua + " }\n";
    }
    else if (st.paramsLua.empty()) {
      out += "app.command." + st.commandId + "{}\n";
    }
    else {
      out += "app.command." + st.commandId + "{ " + st.paramsLua + " }\n";
    }
  }
  return out;
}

bool MacroRecorder::save(const std::string& filename)
{
  stop();
  const std::string src = generateLua();
  std::ofstream f(filename, std::ios::binary | std::ios::trunc);
  if (!f)
    return false;
  f.write(src.data(), std::streamsize(src.size()));
  return f.good();
}

} // namespace app
