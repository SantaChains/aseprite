// Aseprite Fork - game-fx
// Copyright (C) 2027 game-fx fork
//
// This program is distributed under the terms of
// the End-User License Agreement for Aseprite.

#ifdef HAVE_CONFIG_H
  #include "config.h"
#endif

#ifndef ENABLE_SCRIPTING
  #error ENABLE_SCRIPTING must be defined
#endif

// game-fx (2027-01-01): T1 "repeat last command" (Word F4/Ctrl+Y equivalent,
// with optional parameter overrides). Edit > Repeat Last Command, can be bound
// to Ctrl+Shift+Y. Reuses the structured history ring from MacroRecorder;
// no state normalization so repeats apply to the current selection / fg color
// / layer / frame. RepeatLastCommand itself is never logged (no recursion).

#include "app/app.h"
#include "app/commands/command.h"
#include "app/commands/command_factory.h"
#include "app/commands/params.h"
#include "app/context.h"
#include "fork/macro_recorder.h"
#include "fmt/format.h"
#include "ui/alert.h"

#include <map>
#include <string>

namespace app {

class RepeatLastCommand : public Command {
public:
  RepeatLastCommand() : Command("RepeatLastCommand")
  {
  }

protected:
  void onLoadParams(const Params& params) override
  {
    m_overrides.clear();
    for (const auto& kv : params)
      m_overrides[kv.first] = kv.second;
  }

  bool onEnabled(Context* context) override
  {
    return !MacroRecorder::instance().history().empty();
  }

  void onExecute(Context* context) override
  {
    const auto res = MacroRecorder::instance().repeatFromHistory(1, m_overrides);
    if (!res.ok) {
      if (context->isUIAvailable())
        ui::Alert::show(fmt::format("Cannot repeat last command:\n{}", res.error));
      else
        fmt::print("REPEAT FAILED: {}\n", res.error);
      return;
    }
    if (!context->isUIAvailable())
      fmt::print("REPEATED: {}\n", res.commandId);
  }

  std::string onGetFriendlyName() const override
  {
    return "Repeat Last Command";
  }

private:
  std::map<std::string, std::string> m_overrides;
};

Command* CommandFactory::createRepeatLastCommandCommand()
{
  return new RepeatLastCommand;
}

} // namespace app
