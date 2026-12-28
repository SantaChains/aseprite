#!/usr/bin/env node
// Sync the repository's canonical pixel-mastery skill to a WorkBuddy user skill directory.
// Usage:
//   node skills/pixel-mastery/scripts/install_skill.mjs
//   node skills/pixel-mastery/scripts/install_skill.mjs --target <dir> [--clean] [--json]
// Default target: %USERPROFILE%/.workbuddy/skills/pixel-mastery (cross-platform os.homedir()).
// No external dependencies. Never touches .workbuddy project memory or other skills.

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.resolve(__dirname, "..");
const SKILL_NAME = "pixel-mastery";

function parseArgs(argv) {
  const out = { target: path.join(os.homedir(), ".workbuddy", "skills", SKILL_NAME), clean: false, json: false, dryRun: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--target") {
      if (!argv[i + 1]) throw new Error("--target requires a directory path");
      out.target = path.resolve(argv[++i]);
    } else if (a === "--clean") {
      out.clean = true;
    } else if (a === "--json") {
      out.json = true;
    } else if (a === "--dry-run") {
      out.dryRun = true;
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  if (path.basename(out.target) !== SKILL_NAME) {
    throw new Error(`Target directory basename must be "${SKILL_NAME}" to satisfy WorkBuddy skill discovery, got: ${out.target}`);
  }
  if (path.resolve(out.target) === SRC) {
    throw new Error("Target directory equals source directory; refusing self-copy.");
  }
  return out;
}

const EXCLUDE_DIRS = new Set(["__pycache__", ".pytest_cache", ".mypy_cache", ".git", "node_modules", "out", "dist"]);
const EXCLUDE_EXT = new Set([".pyc", ".pyo", ".tmp", ".log"]);

function listFiles(root) {
  const result = [];
  function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (!EXCLUDE_DIRS.has(ent.name)) walk(full);
      } else if (ent.isFile()) {
        if (EXCLUDE_EXT.has(path.extname(ent.name).toLowerCase())) continue;
        if (ent.name === " Thumbs.db" || ent.name === "Thumbs.db" || ent.name === ".DS_Store") continue;
        result.push(path.relative(root, full).split(path.sep).join("/"));
      }
    }
  }
  walk(root);
  return result.sort();
}

function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function validateSource() {
  const required = [
    "SKILL.md", "LICENSE", "THIRD_PARTY_NOTICES.md",
    "references/aesthetics-and-color.md", "references/craft-and-masters.md",
    "references/materials-and-lighting.md", "references/animation-and-motion.md",
    "references/styles-and-unified-art.md", "references/pipeline-and-components.md",
    "references/anti-ai-and-debug.md",
    "scripts/pixel_common.py", "scripts/pixel_audit.py", "scripts/pixel_palette.py",
    "scripts/pixel_pipeline.py", "scripts/pixel_study.py", "scripts/palettes_data.json",
    "scripts/lua/pixel_lib.lua", "scripts/lua/build_scaffold.lua",
    "scripts/lua/apply_indexed.lua", "scripts/lua/export_tags.lua",
  ];
  for (const rel of required) {
    const p = path.join(SRC, rel);
    if (!fs.existsSync(p)) throw new Error(`Source missing required file: ${rel}`);
  }
  const skillMd = fs.readFileSync(path.join(SRC, "SKILL.md"), "utf8");
  if (!/^---\r?\n[\s\S]*?name:\s*pixel-mastery[\s\S]*?\r?\n---/.test(skillMd)) {
    throw new Error("SKILL.md frontmatter missing or name != pixel-mastery");
  }
  const presets = fs.readdirSync(path.join(SRC, "references", "styles", "presets")).filter((f) => f.endsWith(".json") && f !== "index.json");
  if (presets.length !== 20) throw new Error(`Expected 20 style presets in source, found ${presets.length}`);
}

function main() {
  const opts = parseArgs(process.argv);
  validateSource();
  const files = listFiles(SRC);
  const target = opts.target;

  if (!opts.dryRun) {
    fs.mkdirSync(target, { recursive: true });
    if (opts.clean && fs.existsSync(target)) {
      // Remove only files in target that are no longer in source (safe mirror clean, no recursive rm of arbitrary dirs)
      const srcSet = new Set(files);
      const existing = listFiles(target);
      for (const rel of existing) {
        if (!srcSet.has(rel)) fs.rmSync(path.join(target, rel), { force: true });
      }
      // Clean now-empty directories bottom-up
      const dirs = [];
      const collectDirs = (d) => {
        for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
          if (ent.isDirectory()) {
            const full = path.join(d, ent.name);
            collectDirs(full);
            dirs.push(full);
          }
        }
      };
      collectDirs(target);
      for (const d of dirs.reverse()) {
        try { if (fs.readdirSync(d).length === 0) fs.rmdirSync(d); } catch { /* ignore */ }
      }
    }

    for (const rel of files) {
      const dst = path.join(target, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(path.join(SRC, rel), dst);
    }
  }

  // Verify byte-identical hashes on all copied files
  let verifiedCount = 0;
  const mismatches = [];
  for (const rel of files) {
    const sHash = sha256(path.join(SRC, rel));
    const dstFile = path.join(target, rel);
    const dHash = opts.dryRun || !fs.existsSync(dstFile) ? null : sha256(dstFile);
    if (opts.dryRun || sHash === dHash) verifiedCount++;
    else mismatches.push(rel);
  }
  if (mismatches.length) throw new Error(`Hash mismatch after copy: ${mismatches.join(", ")}`);

  const report = {
    ok: true,
    dryRun: opts.dryRun,
    skillName: SKILL_NAME,
    source: SRC,
    target,
    filesCopied: opts.dryRun ? 0 : files.length,
    verifiedIdentical: verifiedCount,
    presetCount: 20,
    pythonEntry: path.join(target, "scripts", "pixel_audit.py"),
  };
  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`pixel-mastery ${opts.dryRun ? "dry-run check" : "installed"} -> ${target}`);
    console.log(`  files: ${files.length}, hash-verified: ${verifiedCount}, style presets: ${report.presetCount}`);
  }
}

try {
  main();
} catch (err) {
  console.error(JSON.stringify({ ok: false, error: String(err && err.message ? err.message : err) }));
  process.exit(1);
}
