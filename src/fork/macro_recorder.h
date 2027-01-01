// game-fx (2027-01-01): command-level macro recorder (T2).
// Captures each executed command as a Lua `app.command.<Id>{ ... }` step and
// generates a runnable script back. See aseprite-docs/ecosystem-integration.md
// §五 (T1 params serialization + T2 recorder).
//
// 2027-01-01 (deepening round): a always-on history ring of the last
// kMaxHistory executed commands (Blender Info-editor equivalent) plus replay
// hardening: context note captured at start(), per-step numbering and an
// optional app.transaction() wrap in the generated script.
#ifndef APP_FORK_MACRO_RECORDER_H_INCLUDED
#define APP_FORK_MACRO_RECORDER_H_INCLUDED
#pragma once

#include <cstddef>
#include <string>
#include <vector>

namespace app {

class Command;
class Params;

class MacroRecorder {
public:
  struct Step {
    std::string commandId;
    std::string paramsLua; // table body, e.g. `ui = false, place = "inside"`
    bool interactive = false;
  };

  static MacroRecorder& instance();

  // start(): clears previous steps, stores `contextNote` (a human-readable
  // snapshot of the sprite/layer/frame/selection when recording began) and
  // begins recording. stop() keeps the steps for generateLua/save.
  void start(const std::string& contextNote = std::string());
  void stop();
  bool isRecording() const { return m_recording; }

  // Hook called by Context::executeCommand after a command ran successfully.
  // Always appends to the history ring; appends a step only while recording.
  void onCommandExecuted(const Command* command,
                         const Params& params,
                         bool uiAvailable);

  // Append a manual step; `paramsLua` is the table body (without braces).
  void recordManual(const std::string& commandId, const std::string& paramsLua);

  int stepCount() const { return int(m_steps.size()); }
  bool anyInteractive() const;

  // Always-on command log (oldest -> newest), independent of recording.
  const std::vector<Step>& history() const { return m_history; }
  // Copy the last `n` history entries into the step list (so work done
  // without recording can still become a macro). Returns how many appended.
  int recordFromHistory(int n);

  // Generated Lua script (header comment + recorded steps). When
  // wrapTransaction, the body is wrapped in app.transaction(function() ... end)
  // so the whole replay becomes one undo step (may fail for document-creating
  // steps; caller decides).
  std::string generateLua(bool wrapTransaction = false) const;
  // Generate and write `filename` (stops recording). False on I/O error.
  bool save(const std::string& filename, bool wrapTransaction = false);
  // Generate and write the macro into the user Scripts folder (File >
  // Scripts), auto-suffixing -2/-3... instead of overwriting. Returns the
  // written path; empty on failure. Stops recording; steps only.
  std::string saveToScriptsDir(const std::string& name,
                               bool wrapTransaction = false);
  // Steps only; the history ring is intentionally kept (always-on log).
  void clear();

  static constexpr size_t kMaxHistory = 64;

private:
  MacroRecorder() {}

  void pushHistory(Step&& st);

  std::string m_context;
  bool m_recording = false;
  std::vector<Step> m_steps;
  std::vector<Step> m_history; // ring, oldest first, <= kMaxHistory
};

} // namespace app

#endif
