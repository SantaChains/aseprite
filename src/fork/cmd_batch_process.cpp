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

// game-fx (2027-01-01): T3 batch processing command (ecosystem-integration.md
// section five). Runs a Lua script over every file matching a pattern in an
// input folder: open -> set active -> eval script -> save a copy as the
// chosen format -> close. GUI dialog when no params; headless-runnable when
// params are given (CLI: app.command.BatchProcess{ script=..., input=... }).

#include "app/app.h"
#include "app/commands/command.h"
#include "app/commands/commands.h"
#include "app/commands/params.h"
#include "app/context.h"
#include "app/doc.h"
#include "app/file/file.h"
#include "app/file_selector.h"
#include "app/resource_finder.h"
#include "app/script/engine.h"
#include "base/fs.h"
#include "fmt/format.h"
#include "ui/alert.h"
#include "ui/button.h"
#include "ui/combobox.h"
#include "ui/entry.h"
#include "ui/label.h"
#include "ui/manager.h"
#include "ui/system.h"
#include "ui/widget.h"
#include "ui/window.h"

#include <algorithm>
#include <cctype>
#include <exception>
#include <string>
#include <vector>

namespace app {

namespace {

struct BatchConfig {
  std::string script;
  std::string inputDir;
  std::string pattern = "*.aseprite";
  std::string outputDir; // empty = skip export, let the script save
  std::string format = "png";
};

using ReportFn = std::function<void(const std::string&)>;

std::string toLower(std::string s)
{
  std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) {
    return std::tolower(c);
  });
  return s;
}

// "stem" of a filename without the last extension.
std::string fileStem(const std::string& fn)
{
  std::string name = base::get_file_name(fn);
  const size_t dot = name.rfind('.');
  if (dot != std::string::npos && dot > 0)
    name.resize(dot);
  return name;
}

std::vector<std::string> splitPatterns(const std::string& patterns)
{
  std::vector<std::string> out;
  std::string cur;
  for (const char c : patterns) {
    if (c == ';' || c == '|') {
      if (!cur.empty())
        out.push_back(toLower(cur));
      cur.clear();
    }
    else {
      cur.push_back(c);
    }
  }
  if (!cur.empty())
    out.push_back(toLower(cur));
  return out;
}

bool matchesPatterns(const std::string& fn, const std::vector<std::string>& patterns)
{
  const std::string lfn = toLower(fn);
  for (const auto& p : patterns) {
    if (p.empty())
      continue;
    if (p[0] == '*' && p.size() > 1) {
      const std::string suffix = p.substr(1);
      if (lfn.size() >= suffix.size() &&
          lfn.compare(lfn.size() - suffix.size(), suffix.size(), suffix) == 0)
        return true;
    }
    else if (lfn == p) {
      return true;
    }
  }
  return false;
}

// Close a document opened by runBatch. Context::closeDocument() does NOT
// detach the doc from ctx->documents(): UIContext::onCloseDocument hands the
// Doc* to m_closedDocs for asynchronous deletion by ClosedDocs' background
// thread (its precondition is doc->context() == nullptr). Detaching first via
// setContext(nullptr) removes it from m_docs on the main thread so the
// background thread never races on m_docs and ~Docs() never double-deletes it.
void closeBatchDoc(Context* ctx, Doc* doc)
{
  if (!doc)
    return;
  if (doc->context())
    doc->setContext(nullptr);
  ctx->closeDocument(doc);
}

// Resolve a script path: absolute as-is; relative against the Scripts folder.
std::string resolveScriptPath(const std::string& script)
{
  if (script.empty())
    return script;
  if (base::is_file(script))
    return script;
  ResourceFinder rf;
  rf.includeDataDir(base::join_path("scripts", script).c_str());
  if (rf.findFirst())
    return rf.filename();
  return script;
}

struct BatchStats {
  int ok = 0;
  int skipped = 0;
  std::vector<std::string> errors; // "file: message"
};

BatchStats runBatch(Context* ctx, const BatchConfig& cfg, const ReportFn& report)
{
  BatchStats stats;
  const std::string script = resolveScriptPath(cfg.script);
  if (script.empty() || !base::is_file(script)) {
    stats.errors.push_back("script not found: " + cfg.script);
    return stats;
  }
  if (cfg.inputDir.empty() || !base::is_directory(cfg.inputDir)) {
    stats.errors.push_back("input folder not found: " + cfg.inputDir);
    return stats;
  }

  const auto patterns = splitPatterns(cfg.pattern);
  std::vector<std::string> files;
  try {
    // list_files returns bare names, join them with the input dir.
    for (const auto& name :
         base::list_files(cfg.inputDir, base::ItemType::Files, "*")) {
      if (matchesPatterns(name, patterns))
        files.push_back(base::join_path(cfg.inputDir, name));
    }
  }
  catch (const std::exception& ex) {
    stats.errors.push_back(std::string("cannot list folder: ") + ex.what());
    return stats;
  }
  std::sort(files.begin(), files.end());

  if (report)
    report(fmt::format("Found {} file(s) to process", files.size()));

  script::Engine* engine = App::instance()->scriptEngine();
  Doc* prevActive = ctx->activeDocument();

  for (const auto& f : files) {
    if (report)
      report(fmt::format("Processing {}", base::get_file_name(f)));
    try {
      Doc* doc = load_document(ctx, f);
      if (!doc) {
        stats.errors.push_back(f + ": cannot open");
        continue;
      }
      ctx->setActiveDocument(doc);

      bool scriptOk = false;
      try {
        scriptOk = engine->evalFile(script);
      }
      catch (const std::exception& ex) {
        stats.errors.push_back(f + ": script threw " + ex.what());
        scriptOk = false;
      }

      const bool docStillOpen =
        std::find(ctx->documents().begin(), ctx->documents().end(), doc) !=
        ctx->documents().end();

      if (cfg.outputDir.empty()) {
        if (docStillOpen) {
          // The script is expected to have saved/exported by itself.
          closeBatchDoc(ctx, doc);
        }
        ++stats.skipped; // no export requested; script handled saving
        continue;
      }

      if (!docStillOpen) {
        stats.errors.push_back(f + ": script closed the document, cannot export");
        continue;
      }
      if (!scriptOk) {
        stats.errors.push_back(f + ": script failed (see console)");
        // Still close the doc we opened.
        try {
          closeBatchDoc(ctx, doc);
        }
        catch (...) {
          // Document close best-effort on script failure; error already reported.
        }
        continue;
      }

      const std::string out = base::join_path(
        cfg.outputDir,
        fileStem(f) + "." + cfg.format);
      try {
        Params p;
        p.set("filename", out.c_str());
        p.set("useUI", "false");
        ctx->executeCommand(Commands::instance()->byId("SaveFileCopyAs"), p);
        ++stats.ok;
      }
      catch (const std::exception& ex) {
        stats.errors.push_back(out + ": save failed (" + ex.what() + ")");
      }

      closeBatchDoc(ctx, doc);
    }
    catch (const std::exception& ex) {
      stats.errors.push_back(f + ": " + ex.what());
    }
  }

  if (prevActive &&
      std::find(ctx->documents().begin(), ctx->documents().end(), prevActive) !=
        ctx->documents().end()) {
    ctx->setActiveDocument(prevActive);
  }
  return stats;
}

std::string summarize(const BatchStats& stats)
{
  std::string s = fmt::format("{} file(s) exported, {} passed to script",
                              stats.ok, stats.skipped);
  if (!stats.errors.empty()) {
    s += fmt::format("\n\n{} error(s):", stats.errors.size());
    for (const auto& e : stats.errors) {
      s += "\n- " + e;
    }
  }
  return s;
}

// ---------------------------------------------------------------------------

class BatchProcessDialog : public ui::Window {
public:
  BatchProcessDialog(Context* ctx) : ui::Window(ui::Window::WithTitleBar, "Batch Process"),
                                     m_ctx(ctx)
  {
    ui::Grid* grid = new ui::Grid(2, false);

    grid->addChildInCell(new ui::Label("Script:"), 1, 1, 0);
    m_script = new ui::Entry(4096, "");
    grid->addChildInCell(m_script, 1, 1, 0);
    ui::Button* scriptBtn = new ui::Button("...");
    grid->addChildInCell(scriptBtn, 1, 1, 0);
    scriptBtn->Click.connect([this] {
      base::paths out;
      if (show_file_selector("Select Script",
                             m_script->text(),
                             base::paths({ "lua" }),
                             FileSelectorType::Open,
                             out) &&
          !out.empty()) {
        m_script->setText(out.front());
      }
    });

    grid->addChildInCell(new ui::Label("Input folder:"), 1, 1, 0);
    m_input = new ui::Entry(4096, "");
    grid->addChildInCell(m_input, 1, 1, 0);
    ui::Button* inputBtn = new ui::Button("...");
    grid->addChildInCell(inputBtn, 1, 1, 0);
    inputBtn->Click.connect([this] {
      base::paths out;
      if (show_file_selector("Select Input Folder",
                             m_input->text(),
                             base::paths({ "png", "aseprite", "ase", "gif", "bmp", "jpg" }),
                             FileSelectorType::Open,
                             out) &&
          !out.empty()) {
        m_input->setText(base::get_file_path(out.front()));
      }
    });

    grid->addChildInCell(new ui::Label("Pattern(s):"), 1, 1, 0);
    m_pattern = new ui::Entry(4096, "*.aseprite;*.ase;*.png");
    grid->addChildInCell(m_pattern, 1, 1, 0);
    grid->addChildInCell(new ui::Label(""), 1, 1, 0);

    grid->addChildInCell(new ui::Label("Output folder:"), 1, 1, 0);
    m_output = new ui::Entry(4096, "");
    grid->addChildInCell(m_output, 1, 1, 0);
    ui::Button* outputBtn = new ui::Button("...");
    grid->addChildInCell(outputBtn, 1, 1, 0);
    outputBtn->Click.connect([this] {
      base::paths out;
      if (show_file_selector("Select Output Folder",
                             m_output->text(),
                             base::paths({ "png" }),
                             FileSelectorType::Open,
                             out) &&
          !out.empty()) {
        m_output->setText(base::get_file_path(out.front()));
      }
    });

    grid->addChildInCell(new ui::Label("Output format:"), 1, 1, 0);
    m_format = new ui::ComboBox();
    for (const char* ext : { "png", "jpg", "bmp", "gif", "aseprite", "webp" })
      m_format->addItem(ext);
    m_format->setSelectedItemIndex(0);
    grid->addChildInCell(m_format, 1, 1, 0);
    grid->addChildInCell(new ui::Label(""), 1, 1, 0);

    m_status = new ui::Label("");
    grid->addChildInCell(m_status, 1, 1, 0);
    grid->addChildInCell(new ui::Label(""), 1, 1, 0);

    ui::Box* buttons = new ui::HBox();
    ui::Button* run = new ui::Button("Run");
    run->Click.connect([this] { onRun(); });
    ui::Button* cancel = new ui::Button("Close");
    cancel->Click.connect([this] { closeWindow(nullptr); });
    buttons->addChild(run);
    buttons->addChild(cancel);
    grid->addChildInCell(buttons, 1, 1, 0);

    addChild(grid);
    m_run = run;
  }

private:
  void onRun()
  {
    BatchConfig cfg;
    cfg.script = m_script->text();
    cfg.inputDir = m_input->text();
    cfg.pattern = m_pattern->text();
    cfg.outputDir = m_output->text();
    cfg.format = m_format->getValue();

    if (cfg.script.empty()) {
      m_status->setText("Select a script first");
      return;
    }
    if (cfg.inputDir.empty()) {
      m_status->setText("Select an input folder first");
      return;
    }

    m_run->setEnabled(false);
    const BatchStats stats =
      runBatch(m_ctx, cfg, [this](const std::string& msg) {
        m_status->setText(msg);
        ui::Manager::getDefault()->invalidate();
      });
    m_run->setEnabled(true);

    ui::Alert::show(summarize(stats));
  }

  Context* m_ctx;
  ui::Entry* m_script;
  ui::Entry* m_input;
  ui::Entry* m_pattern;
  ui::Entry* m_output;
  ui::ComboBox* m_format;
  ui::Label* m_status;
  ui::Button* m_run;
};

} // anonymous namespace

class BatchProcessCommand : public Command {
public:
  BatchProcessCommand() : Command("BatchProcess")
  {
  }

protected:
  void onLoadParams(const Params& params) override
  {
    m_cfg.script = params.get("script");
    m_cfg.inputDir = params.get("input");
    m_cfg.pattern = params.get("pattern");
    m_cfg.outputDir = params.get("output");
    if (const std::string f = params.get("format"); !f.empty())
      m_cfg.format = f;
  }

  bool onEnabled(Context* context) override
  {
    // Headless runs need explicit params; GUI always offers the dialog.
    return context->isUIAvailable() || !m_cfg.script.empty();
  }

  void onExecute(Context* context) override
  {
    if (m_cfg.script.empty() && context->isUIAvailable()) {
      BatchProcessDialog dlg(context);
      dlg.centerWindow();
      dlg.openWindowInForeground();
      return;
    }

    const BatchStats stats = runBatch(context, m_cfg, nullptr);
    if (context->isUIAvailable())
      ui::Alert::show(summarize(stats));
    else {
      fmt::print("{}\n", summarize(stats));
      if (!stats.errors.empty())
        fmt::print("BATCH FAILED\n");
      else
        fmt::print("BATCH OK\n");
    }
  }

  std::string onGetFriendlyName() const override
  {
    return "Batch Process";
  }

private:
  BatchConfig m_cfg;
};

Command* CommandFactory::createBatchProcessCommand()
{
  return new BatchProcessCommand;
}

} // namespace app
