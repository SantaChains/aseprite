use std::path::PathBuf;
use std::process::ExitCode;

use clap::{Args, Parser, Subcommand, ValueEnum};
use gab1::ase::{Mode, convert};
use gab1::pack::{PackOptions, pack};
use gab1::pipeline::{ExportOptions, export, watch};

#[derive(Parser)]
#[command(
    name = "gab1",
    version,
    about = "Aseprite sprite sheet JSON to GAB1 animation binary"
)]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Convert an Aseprite json-array data file into GAB1
    Convert {
        /// Sprite sheet JSON produced by: aseprite -b --data sheet.json --format json-array
        json: PathBuf,
        /// Output .gab1 file
        #[arg(short, long)]
        out: PathBuf,
        /// How frames are laid out in the JSON: auto, split (one block per layer), flat (composite)
        #[arg(long, value_enum, default_value_t = ModeArg::Auto)]
        mode: ModeArg,
    },
    /// Print the contents of a GAB1 file
    Dump { file: PathBuf },
    /// Export a .aseprite file through the Aseprite CLI and convert it to GAB1
    Export(ExportArgs),
    /// Export once, then re-export whenever the .aseprite file changes
    Watch(ExportArgs),
    /// Pack several sprites into one shared atlas, keeping one GAB1 per sprite
    Pack(PackArgs),
}

#[derive(Args)]
struct ExportArgs {
    /// Source .aseprite file
    input: PathBuf,
    /// GAB1 output, defaults to the source path with a .gab1 extension
    #[arg(short, long)]
    out: Option<PathBuf>,
    /// Atlas PNG output, defaults to the GAB1 stem
    #[arg(long)]
    png: Option<PathBuf>,
    /// Intermediate Aseprite JSON, defaults to the GAB1 stem
    #[arg(long)]
    data: Option<PathBuf>,
    /// Aseprite executable, defaults to $ASEPRITE or "aseprite" from PATH
    #[arg(long)]
    aseprite: Option<PathBuf>,
    /// How frames are laid out: auto, split (one block per layer), flat (composite)
    #[arg(long, value_enum, default_value_t = ModeArg::Auto)]
    mode: ModeArg,
    /// Re-export even when the source hash matches the stamp
    #[arg(long)]
    force: bool,
}

impl ExportArgs {
    fn resolve(self) -> ExportOptions {
        let out = self
            .out
            .unwrap_or_else(|| self.input.with_extension("gab1"));
        let png = self.png.unwrap_or_else(|| out.with_extension("png"));
        let json = self.data.unwrap_or_else(|| out.with_extension("json"));
        let aseprite = self
            .aseprite
            .or_else(|| std::env::var_os("ASEPRITE").map(PathBuf::from))
            .unwrap_or_else(|| PathBuf::from("aseprite"));
        ExportOptions {
            input: self.input,
            out,
            png,
            json,
            aseprite,
            mode: self.mode.into(),
        }
    }
}

#[derive(Args)]
struct PackArgs {
    /// Source .aseprite files, each one becomes <stem>.gab1 in the output directory
    #[arg(required = true)]
    inputs: Vec<PathBuf>,
    /// Directory that receives the atlas and all GAB1 files
    #[arg(short, long)]
    out_dir: PathBuf,
    /// Atlas PNG path, defaults to <out-dir>/atlas.png
    #[arg(long)]
    atlas: Option<PathBuf>,
    /// Padding in pixels around every packed image
    #[arg(long, default_value_t = 2)]
    padding: u32,
    /// Aseprite executable, defaults to $ASEPRITE or "aseprite" from PATH
    #[arg(long)]
    aseprite: Option<PathBuf>,
    /// How frames are laid out: auto, split (one block per layer), flat (composite)
    #[arg(long, value_enum, default_value_t = ModeArg::Auto)]
    mode: ModeArg,
    /// Repack even when the source hashes match the stamp
    #[arg(long)]
    force: bool,
    /// Also emit a Godot 4 SpriteFrames .tres per sprite (flat exports only)
    #[arg(long)]
    godot: bool,
}

impl PackArgs {
    fn resolve(self) -> PackOptions {
        let atlas = self
            .atlas
            .unwrap_or_else(|| self.out_dir.join("atlas.png"));
        let aseprite = self
            .aseprite
            .or_else(|| std::env::var_os("ASEPRITE").map(PathBuf::from))
            .unwrap_or_else(|| PathBuf::from("aseprite"));
        PackOptions {
            inputs: self.inputs,
            out_dir: self.out_dir,
            atlas,
            aseprite,
            mode: self.mode.into(),
            padding: self.padding,
            force: self.force,
            godot: self.godot,
        }
    }
}

#[derive(Clone, Copy, ValueEnum)]
enum ModeArg {
    Auto,
    Split,
    Flat,
}

impl From<ModeArg> for Mode {
    fn from(value: ModeArg) -> Self {
        match value {
            ModeArg::Auto => Mode::Auto,
            ModeArg::Split => Mode::Split,
            ModeArg::Flat => Mode::Flat,
        }
    }
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("error: {message}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> Result<(), String> {
    let cli = Cli::parse();
    match cli.command {
        Command::Convert { json, out, mode } => {
            let text = std::fs::read_to_string(&json)
                .map_err(|e| format!("read {}: {e}", json.display()))?;
            let root = serde_json::from_str(&text)
                .map_err(|e| format!("parse {}: {e}", json.display()))?;
            let gab = convert(&root, mode.into())?;
            let bytes = gab1::format::build(&gab)?;
            gab1::format::write_atomic(&out, &bytes)?;
            let crc = u32::from_le_bytes([bytes[8], bytes[9], bytes[10], bytes[11]]);
            println!(
                "{}: {} bytes, {} frames, {} layers, {} images, {} tags, {} slices, {} events, crc {:#010x}",
                out.display(),
                bytes.len(),
                gab.frame_count,
                gab.layers.len(),
                gab.images.len(),
                gab.tags.len(),
                gab.slices.len(),
                gab.events.len(),
                crc
            );
            Ok(())
        }
        Command::Dump { file } => {
            let bytes =
                std::fs::read(&file).map_err(|e| format!("read {}: {e}", file.display()))?;
            let gab = gab1::format::read(&bytes)?;
            print!("{}", gab1::format::dump(&gab));
            Ok(())
        }
        Command::Export(args) => {
            let force = args.force;
            let opts = args.resolve();
            let outcome = export(&opts, force)?;
            println!("{}: {outcome}", opts.out.display());
            Ok(())
        }
        Command::Watch(args) => {
            let force = args.force;
            let opts = args.resolve();
            watch(&opts, force)
        }
        Command::Pack(args) => {
            let opts = args.resolve();
            let outcome = pack(&opts)?;
            if outcome.up_to_date {
                println!("{}: up to date", outcome.atlas.display());
            } else {
                println!(
                    "{}: {}x{}, {} sprites, {} images",
                    outcome.atlas.display(),
                    outcome.width,
                    outcome.height,
                    outcome.sprites,
                    outcome.images
                );
            }
            Ok(())
        }
    }
}
