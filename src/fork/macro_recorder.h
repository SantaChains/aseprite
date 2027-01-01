// game-fx (2027-01-01): command-level macro recorder (T2).
// Captures each executed command as a Lua `app.command.<Id>{ ... }` step and
// generates a runnable script back. See aseprite-docs/ecosystem-integration.md
// §五 (T1 params serialization + T2 recorder).
//
// 2027-01-01 (deepening round): a always-on history ring of the last
// kMaxHistory executed commands (Blender Info-editor equivalent) plus replay
// hardening: context snapshot captured at start(), per-step numbering and an
// optional app.transaction() wrap in the generated script.
//
// 2027-01-01 (state normalization): start() captures a structured snapshot
// (fg color, active layer, active frame, selection) and generateLua() emits
// executable restore code for it, so replays start from the same state the
// recording started from (opt-out with restore=false).
#ifndef APP_FORK_MACRO_RECORDER_H_INCLUDED
#define APP_FORK_MACRO_RECORDER_H_INCLUDED
#pragma once

#include <cstddef>
#include <map>
#include <string>
#include <vector>

#include "gfx/rect.h"

namespace app {

class Command;
class Params;

class MacroRecorder {
public:
  // One structured param of a recorded step (macro parameterization needs
  // id/literal pairs; only scalar bool/int/double params are extracted into
  // the parameter table).
  struct StepParam {
    std::string id;
    std::string luaLiteral;
    bool scalar = false;
  };

  struct Step {
    std::string commandId;
    std::string paramsLua; // table body, e.g. `ui = false, place = "inside"`
    bool interactive = false;
    // Structured copy of the recorded params (NewParams commands only).
    // Empty for legacy/manual steps; parameterize() falls back to
    // `paramsLua` for those.
    std::vector<StepParam> params;
  };

  // State captured when start() was called; generateLua() turns it into
  // executable restore code (guarded so it no-ops without an active sprite).
  struct ContextSnapshot {
    bool hasSprite = false;
    std::string note;      // human-readable one-liner for the header comment
    int colorType = 0;     // 0 = rgb, 1 = gray, 2 = indexed (fg color)
    int r = 0, g = 0, b = 0, a = 0, gray = 0, index = 0;
    int layerIndex = 0;    // 1-based, bottom-first (Lua spr.layers[N]); 0 = none
    std::string layerName;
    int frameNumber = 0;   // 1-based (Lua spr.frames[N]); 0 = none
    bool hasSelection = false;
    gfx::Rect selBounds;
  };

  static MacroRecorder& instance();

  // start(): clears previous steps, captures the context snapshot (sprite /
  // layer / frame / selection / fg color) and begins recording. stop() keeps
  // the steps for generateLua/save.
  void start();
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

  // T1 "repeat last command" (with optional per-id overrides, id -> Lua
  // literal string). Runs the last n history commands directly through
  // Context::executeCommand in the CURRENT context (selection / fg color /
  // layer / frame are untouched - that is the point of a micro-adjustment).
  // Interactive steps fail explicitly instead of blindly reopening dialogs.
  // The repeat action itself is never appended to history (no self-recursion).
  struct RepeatResult {
    bool ok = false;
    std::string commandId;
    std::string error;
  };
  RepeatResult repeatFromHistory(
    int n, const std::map<std::string, std::string>& overrides = {});
  void clearHistory();

  // Generated Lua script (header comment + optional state-restore block +
  // recorded steps). When wrapTransaction, the body is wrapped in
  // app.transaction(function() ... end) so the whole replay becomes one undo
  // step (may fail for document-creating steps; caller decides). When
  // restore (default true), executable code restores the start() snapshot
  // (fg color, active layer/frame, selection) before the steps run. When
  // parameterize (default false), scalar params (bool/int/double) are
  // extracted into a shared `local P = { ... }` table at the top: edit one
  // value, re-run, all steps referencing it follow.
  std::string generateLua(bool wrapTransaction = false,
                          bool restore = true,
                          bool parameterize = false) const;
  // Generate and write `filename` (stops recording). False on I/O error.
  bool save(const std::string& filename,
            bool wrapTransaction = false,
            bool restore = true,
            bool parameterize = false);
  // Generate and write the macro into the user Scripts folder (File >
  // Scripts), auto-suffixing -2/-3... instead of overwriting. Returns the
  // written path; empty on failure. Stops recording; steps only.
  std::string saveToScriptsDir(const std::string& name,
                               bool wrapTransaction = false,
                               bool restore = true,
                               bool parameterize = false);
  // Steps only; the history ring is intentionally kept (always-on log).
  void clear();

  static constexpr size_t kMaxHistory = 64;

private:
  MacroRecorder() {}

  void pushHistory(Step&& st);
  ContextSnapshot captureSnapshot() const;
  std::string restoreLuaCode() const;

  ContextSnapshot m_snapshot;
  bool m_recording = false;
  std::vector<Step> m_steps;
  std::vector<Step> m_history; // ring, oldest first, <= kMaxHistory
};

} // namespace app

#endif
