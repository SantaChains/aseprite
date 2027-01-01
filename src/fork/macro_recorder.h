// game-fx (2027-01-01): command-level macro recorder (T2).
// Captures each executed command as a Lua `app.command.<Id>{ ... }` step and
// generates a runnable script back. See aseprite-docs/ecosystem-integration.md
// §五 (T1 params serialization + T2 recorder).
#ifndef APP_FORK_MACRO_RECORDER_H_INCLUDED
#define APP_FORK_MACRO_RECORDER_H_INCLUDED
#pragma once

#include <string>
#include <vector>

namespace app {

class Command;
class Params;

class MacroRecorder {
public:
  static MacroRecorder& instance();

  // start(): clears previous steps and begins recording.
  // stop(): stops recording (recorded steps are kept for generateLua/save).
  void start();
  void stop();
  bool isRecording() const { return m_recording; }

  // Hook called by Context::executeCommand after a command ran successfully.
  void onCommandExecuted(const Command* command,
                         const Params& params,
                         bool uiAvailable);

  // Append a manual step; `paramsLua` is the table body (without braces).
  void recordManual(const std::string& commandId, const std::string& paramsLua);

  int stepCount() const { return int(m_steps.size()); }
  bool anyInteractive() const;

  // Generated Lua script (header comment + recorded steps).
  std::string generateLua() const;
  // Generate and write `filename` (stops recording). False on I/O error.
  bool save(const std::string& filename);
  void clear();

private:
  MacroRecorder() {}

  struct Step {
    std::string commandId;
    std::string paramsLua; // table body, e.g. `ui = false, place = "inside"`
    bool interactive = false;
  };

  bool m_recording = false;
  std::vector<Step> m_steps;
};

} // namespace app

#endif
