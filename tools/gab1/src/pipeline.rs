//! Deterministic export pipeline.
//!
//! Runs the Aseprite CLI, converts the resulting JSON into GAB1 and replaces
//! both the atlas PNG and the binary atomically. A stamp file next to the
//! binary records the content hash of the source so unchanged sprites are not
//! exported again.

use std::fmt;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread::sleep;
use std::time::{Duration, SystemTime};

use crate::ase::{Mode, RootJson, convert};
use crate::format;

const POLL: Duration = Duration::from_millis(250);

pub struct ExportOptions {
    pub input: PathBuf,
    pub out: PathBuf,
    pub png: PathBuf,
    pub json: PathBuf,
    pub aseprite: PathBuf,
    pub mode: Mode,
}

pub enum Outcome {
    UpToDate,
    Built {
        frames: u16,
        layers: usize,
        images: usize,
        bytes: usize,
        crc: u32,
    },
}

impl fmt::Display for Outcome {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Outcome::UpToDate => write!(f, "up to date"),
            Outcome::Built {
                frames,
                layers,
                images,
                bytes,
                crc,
            } => write!(
                f,
                "{bytes} bytes, {frames} frames, {layers} layers, {images} images, crc {crc:#010x}"
            ),
        }
    }
}

pub fn export(opts: &ExportOptions, force: bool) -> Result<Outcome, String> {
    let source = fs::read(&opts.input).map_err(|e| format!("read {}: {e}", opts.input.display()))?;
    let stamp = Stamp {
        hash: content_hash(&source),
        signature: signature(opts),
    };
    let stamp_path = stamp_path(&opts.out);

    if !force
        && opts.out.exists()
        && opts.png.exists()
        && fs::read_to_string(&stamp_path).ok().as_deref() == Some(stamp.render().as_str())
    {
        return Ok(Outcome::UpToDate);
    }

    let tmp_png = tmp_path(&opts.png);
    let tmp_json = tmp_path(&opts.json);
    let tmp_gab = tmp_path(&opts.out);

    match run_aseprite(&opts.input, &opts.aseprite, opts.mode, &tmp_png, &tmp_json)
        .and_then(|()| convert_json(opts, &tmp_json, &tmp_gab)) {
        Ok(outcome) => {
            // PNG first, binary last: the binary is the commit point for the engine.
            format::replace_file(&tmp_png, &opts.png)?;
            format::replace_file(&tmp_gab, &opts.out)?;
            let _ = fs::remove_file(&tmp_json);
            format::write_atomic(&stamp_path, stamp.render().as_bytes())?;
            Ok(outcome)
        }
        Err(message) => {
            for path in [&tmp_png, &tmp_json, &tmp_gab] {
                let _ = fs::remove_file(path);
            }
            Err(message)
        }
    }
}

/// Re-export whenever the source file changes. The first export runs
/// immediately and then the loop polls the file state.
pub fn watch(opts: &ExportOptions, force: bool) -> Result<(), String> {
    let mut exported = state(&opts.input)?;
    let outcome = export(opts, force)?;
    println!("{}: {outcome}", opts.out.display());

    let mut pending: Option<FileState> = None;
    loop {
        let current = match state(&opts.input) {
            Ok(state) => state,
            Err(e) => {
                eprintln!("warning: {e}");
                sleep(POLL);
                continue;
            }
        };
        if current == exported {
            pending = None;
            sleep(POLL);
            continue;
        }
        // Wait until the file stops changing so half-written saves are skipped.
        if pending != Some(current) {
            pending = Some(current);
            sleep(POLL);
            continue;
        }
        pending = None;
        match export(opts, false) {
            Ok(outcome) => println!("{}: {outcome}", opts.out.display()),
            Err(message) => eprintln!("error: {message}"),
        }
        exported = current;
    }
}

pub(crate) fn run_aseprite(
    input: &Path,
    aseprite: &Path,
    mode: Mode,
    png: &Path,
    json: &Path,
) -> Result<(), String> {
    let mut command = Command::new(aseprite);
    command.arg("-b");
    if mode != Mode::Flat {
        command.args(["--split-layers", "--all-layers"]);
    }
    command
        .args(["--list-layers", "--list-tags", "--list-slices"])
        .arg("--sheet")
        .arg(png)
        .arg("--data")
        .arg(json)
        .args(["--format", "json-array", "--sheet-type", "packed"])
        .arg(input);

    let output = command
        .output()
        .map_err(|e| format!("run {}: {e}", aseprite.display()))?;
    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr);
    let stdout = String::from_utf8_lossy(&output.stdout);
    let detail = if stderr.trim().is_empty() {
        stdout.trim()
    } else {
        stderr.trim()
    };
    Err(format!(
        "{} exited with {}: {detail}",
        aseprite.display(),
        output.status
    ))
}

fn convert_json(opts: &ExportOptions, json: &Path, out: &Path) -> Result<Outcome, String> {
    let text =
        fs::read_to_string(json).map_err(|e| format!("read {}: {e}", json.display()))?;
    let root: RootJson =
        serde_json::from_str(&text).map_err(|e| format!("parse {}: {e}", json.display()))?;
    let mut gab = convert(&root, opts.mode)?;
    // The exporter records the sheet path as given; keep only the file name so
    // the binary stays identical across machines and build directories.
    if let Some(name) = opts.png.file_name().and_then(|name| name.to_str()) {
        gab.atlas_name = name.to_string();
    }
    let bytes = format::build(&gab)?;
    format::read(&bytes)?;
    write_synced(out, &bytes)?;
    let crc = u32::from_le_bytes([bytes[8], bytes[9], bytes[10], bytes[11]]);
    Ok(Outcome::Built {
        frames: gab.frame_count,
        layers: gab.layers.len(),
        images: gab.images.len(),
        bytes: bytes.len(),
        crc,
    })
}

pub(crate) fn write_synced(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut file = fs::File::create(path).map_err(|e| format!("create {}: {e}", path.display()))?;
    file.write_all(bytes)
        .map_err(|e| format!("write {}: {e}", path.display()))?;
    file.sync_all()
        .map_err(|e| format!("sync {}: {e}", path.display()))
}

fn stamp_path(out: &Path) -> PathBuf {
    let mut name = out.file_name().map(|name| name.to_os_string()).unwrap_or_default();
    name.push(".stamp");
    out.with_file_name(name)
}

pub(crate) fn tmp_path(path: &Path) -> PathBuf {
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    let stem = path
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or("out");
    let extension = path
        .extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or("");
    parent.join(format!(
        ".{stem}.tmp-{}.{extension}",
        std::process::id()
    ))
}

fn signature(opts: &ExportOptions) -> String {
    let mode = match opts.mode {
        Mode::Auto => "auto",
        Mode::Split => "split",
        Mode::Flat => "flat",
    };
    format!("v{}|{mode}|packed", env!("CARGO_PKG_VERSION"))
}

pub(crate) fn content_hash(bytes: &[u8]) -> u64 {
    let mut hash = 0xcbf2_9ce4_8422_2325u64;
    for byte in bytes {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    hash ^= bytes.len() as u64;
    hash.wrapping_mul(0x0000_0100_0000_01b3)
}

struct Stamp {
    hash: u64,
    signature: String,
}

impl Stamp {
    fn render(&self) -> String {
        format!("hash={:016x}\nsig={}\n", self.hash, self.signature)
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct FileState {
    len: u64,
    modified: Option<SystemTime>,
}

fn state(path: &Path) -> Result<FileState, String> {
    let meta = fs::metadata(path).map_err(|e| format!("stat {}: {e}", path.display()))?;
    Ok(FileState {
        len: meta.len(),
        modified: meta.modified().ok(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn content_hash_is_stable_and_length_aware() {
        assert_eq!(content_hash(b"abc"), content_hash(b"abc"));
        assert_ne!(content_hash(b"abc"), content_hash(b"ab"));
        assert_ne!(content_hash(b"abc"), content_hash(b"abd"));
    }

    #[test]
    fn temporary_names_keep_their_extension() {
        let tmp = tmp_path(Path::new("build/hero.png"));
        assert_eq!(tmp.extension().and_then(|e| e.to_str()), Some("png"));
        assert!(tmp.file_name().unwrap().to_str().unwrap().starts_with(".hero.tmp-"));
    }

    #[test]
    fn stamp_path_appends_to_the_full_name() {
        assert_eq!(
            stamp_path(Path::new("build/hero.gab1")),
            PathBuf::from("build/hero.gab1.stamp")
        );
    }
}
