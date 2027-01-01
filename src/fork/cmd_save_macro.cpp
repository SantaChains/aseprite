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

// game-fx (2027-01-01): T3 companion of the macro recorder (T2). Saves the
// current recording (or the last steps via recordFromHistory flows) as a
// .lua file inside the user Scripts folder so it appears under File >
// Scripts immediately (triggers the Refresh/rescan command).

#include "app/app.h"
#include "app/commands/command.h"
#include "app/commands/commands.h"
#include "app/commands/params.h"
#include "app/context.h"
#include "fork/macro_recorder.h"
#include "fmt/format.h"
#include "ui/alert.h"
#include "ui/box.h"
#include "ui/button.h"
#include "ui/entry.h"
#include "ui/grid.h"
#include "ui/label.h"
#include "ui/window.h"

#include <string>
#include <utility>

namespace app {

namespace {

// Shared execution: save + rescan + user feedback.
void saveAndNotify(Context* context, const std::string& name, bool wrapTx)
{
  std::string path =
    MacroRecorder::instance().saveToScriptsDir(name, wrapTx);
  if (path.empty()) {
    if (context->isUIAvailable())
      ui::Alert::show("Could not write the macro script (I/O error).");
    else
      fmt::print("MACRO SAVE FAILED\n");
    return;
  }

  // Rescan so the new script appears in File > Scripts without restart.
  if (context->isUIAvailable()) {
    if (Command* refresh = Commands::instance()->byId("Refresh")) {
      context->executeCommand(refresh);
    }
    ui::Alert::show(fmt::format(
      "Macro saved as:\n{}\n\nIt is now available under File > Scripts.",
      path));
  }
  else {
    fmt::print("MACRO SAVED: {}\n", path);
  }
}

class SaveMacroDialog : public ui::Window {
public:
  SaveMacroDialog()
    : ui::Window(ui::Window::WithTitleBar, "Save Recording as Script")
  {
    ui::Grid* grid = new ui::Grid(2, false);

    grid->addChildInCell(new ui::Label("Macro name:"), 1, 1, 0);
    m_name = new ui::Entry(256, "");
    grid->addChildInCell(m_name, 1, 1, 0);

    m_wrapTx = new ui::CheckBox("Wrap replay in app.transaction (one undo step)");
    grid->addChildInCell(m_wrapTx, 1, 1, 0);

    ui::Box* buttons = new ui::HBox();
    ui::Button* saveBtn = new ui::Button("Save");
    saveBtn->Click.connect([this, saveBtn] { closeWindow(saveBtn); });
    ui::Button* cancelBtn = new ui::Button("Cancel");
    cancelBtn->Click.connect([this] { closeWindow(nullptr); });
    buttons->addChild(saveBtn);
    buttons->addChild(cancelBtn);
    grid->addChildInCell(buttons, 1, 1, 0);

    addChild(grid);
    m_save = saveBtn;
  }

  void setName(const std::string& name) { m_name->setText(name); }
  std::string name() const { return m_name->text(); }
  bool wrapTransaction() const { return m_wrapTx->isSelected(); }

  // Save button pressed? (closer == nullptr means Cancel / closed)
  bool saved() const { return closer() == m_save; }

private:
  ui::Entry* m_name;
  ui::CheckBox* m_wrapTx;
  ui::Button* m_save;
};

} // anonymous namespace

class SaveMacroAsScriptCommand : public Command {
public:
  SaveMacroAsScriptCommand() : Command("SaveMacroAsScript")
  {
  }

protected:
  void onLoadParams(const Params& params) override
  {
    m_name = params.get("name");
    m_wrapTx = (params.get("transaction") == "true");
  }

  bool onEnabled(Context* context) override
  {
    // Headless: needs the name param. GUI: needs something recorded.
    return !m_name.empty() || MacroRecorder::instance().stepCount() > 0;
  }

  void onExecute(Context* context) override
  {
    if (m_name.empty()) {
      if (!context->isUIAvailable()) {
        fmt::print("SaveMacroAsScript: missing name param\n");
        return;
      }
      SaveMacroDialog dlg;
      dlg.setName("macro");
      dlg.centerWindow();
      dlg.openWindowInForeground();
      if (!dlg.saved())
        return;
      const std::string name = dlg.name();
      if (name.empty())
        return;
      saveAndNotify(context, name, dlg.wrapTransaction());
      return;
    }

    saveAndNotify(context, m_name, m_wrapTx);
  }

  std::string onGetFriendlyName() const override
  {
    return "Save Recording as Script";
  }

private:
  std::string m_name;
  bool m_wrapTx = false;
};

Command* CommandFactory::createSaveMacroAsScriptCommand()
{
  return new SaveMacroAsScriptCommand;
}

} // namespace app
