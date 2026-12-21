//! Multi-sprite atlas packing.
//!
//! Every input sprite keeps its own GAB1 so layers, canvas size and animation
//! semantics stay untouched; only the texture rectangles are rewritten to point
//! into one shared RGBA atlas.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::ase::{Gab, Mode, RootJson, convert};
use crate::format;
use crate::pipeline::{content_hash, run_aseprite, tmp_path, write_synced};

pub struct PackOptions {
    pub inputs: Vec<PathBuf>,
    pub out_dir: PathBuf,
    pub atlas: PathBuf,
    pub aseprite: PathBuf,
    pub mode: Mode,
    pub padding: u32,
    pub force: bool,
    /// Also emit a Godot 4 SpriteFrames .tres per sprite.
    pub godot: bool,
}

pub struct PackOutcome {
    pub atlas: PathBuf,
    pub width: u32,
    pub height: u32,
    pub sprites: usize,
    pub images: usize,
    pub up_to_date: bool,
}

pub fn pack(opts: &PackOptions) -> Result<PackOutcome, String> {
    if opts.inputs.is_empty() {
        return Err("no input sprites".into());
    }
    if opts.padding > 16 {
        return Err("padding must be 0..=16".into());
    }

    let mut names = Vec::with_capacity(opts.inputs.len());
    let mut hashed = Vec::new();
    for input in &opts.inputs {
        let bytes = fs::read(input).map_err(|e| format!("read {}: {e}", input.display()))?;
        hashed.extend_from_slice(&(bytes.len() as u64).to_le_bytes());
        hashed.extend_from_slice(&bytes);
        let name = input
            .file_stem()
            .and_then(|name| name.to_str())
            .ok_or_else(|| format!("invalid sprite name: {}", input.display()))?
            .to_string();
        if names.contains(&name) {
            return Err(format!("duplicate sprite name: {name}"));
        }
        names.push(name);
    }

    let atlas_name = opts
        .atlas
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| format!("invalid atlas path: {}", opts.atlas.display()))?
        .to_string();
    let signature = format!(
        "v{}|{}|pad{}|{}|{}{}",
        env!("CARGO_PKG_VERSION"),
        mode_name(opts.mode),
        opts.padding,
        atlas_name,
        names.join(","),
        if opts.godot { "|godot" } else { "" }
    );
    let stamp = Stamp {
        hash: content_hash(&hashed),
        signature,
    };
    let stamp_path = stamp_path(&opts.atlas);
    let mut outputs: Vec<PathBuf> = names
        .iter()
        .map(|name| opts.out_dir.join(format!("{name}.gab1")))
        .collect();
    if opts.godot {
        outputs.extend(
            names
                .iter()
                .map(|name| opts.out_dir.join(format!("{name}.tres"))),
        );
    }

    if !opts.force
        && opts.atlas.exists()
        && outputs.iter().all(|path| path.exists())
        && fs::read_to_string(&stamp_path).ok().as_deref() == Some(stamp.render().as_str())
    {
        let (width, height) = png_size(&opts.atlas)?;
        return Ok(PackOutcome {
            atlas: opts.atlas.clone(),
            width,
            height,
            sprites: names.len(),
            images: 0,
            up_to_date: true,
        });
    }

    fs::create_dir_all(&opts.out_dir)
        .map_err(|e| format!("create {}: {e}", opts.out_dir.display()))?;
    let work_dir = opts.out_dir.join(format!(".pack-tmp-{}", std::process::id()));
    fs::create_dir_all(&work_dir).map_err(|e| format!("create {}: {e}", work_dir.display()))?;
    let result = pack_inner(opts, &names, &atlas_name, &stamp, &work_dir);
    let _ = fs::remove_dir_all(&work_dir);
    result
}

struct Sprite {
    name: String,
    gab: Gab,
    pixels: Pixels,
}

struct Pixels {
    w: u32,
    h: u32,
    data: Vec<u8>,
}

#[derive(Clone, Copy, Default)]
struct Placement {
    x: u32,
    y: u32,
    w: u32,
    h: u32,
}

fn pack_inner(
    opts: &PackOptions,
    names: &[String],
    atlas_name: &str,
    stamp: &Stamp,
    work_dir: &Path,
) -> Result<PackOutcome, String> {
    let mut sprites = Vec::with_capacity(opts.inputs.len());
    for (index, (input, name)) in opts.inputs.iter().zip(names).enumerate() {
        let png = work_dir.join(format!("{index}.png"));
        let json = work_dir.join(format!("{index}.json"));
        run_aseprite(input, &opts.aseprite, opts.mode, &png, &json)?;
        let text = fs::read_to_string(&json).map_err(|e| format!("read {}: {e}", json.display()))?;
        let root: RootJson =
            serde_json::from_str(&text).map_err(|e| format!("parse {}: {e}", json.display()))?;
        let gab = convert(&root, opts.mode)?;
        if opts.godot && gab.layers.len() != 1 {
            return Err(format!(
                "{name}: Godot SpriteFrames need a flat export, pass --mode flat"
            ));
        }
        let pixels = decode_rgba(&png)?;
        for image in &gab.images {
            if image.x as u32 + image.w as u32 > pixels.w
                || image.y as u32 + image.h as u32 > pixels.h
            {
                return Err(format!(
                    "{name}: frame {}x{} at {},{} is outside the exported {}x{} sheet",
                    image.w, image.h, image.x, image.y, pixels.w, pixels.h
                ));
            }
        }
        sprites.push(Sprite {
            name: name.clone(),
            gab,
            pixels,
        });
    }

    struct Item {
        sprite: usize,
        image: usize,
        w: u32,
        h: u32,
    }
    let mut items: Vec<Item> = Vec::new();
    for (sprite_index, sprite) in sprites.iter().enumerate() {
        for image in &sprite.gab.images {
            let (w, h) = (image.w as u32, image.h as u32);
            if w == 0 || h == 0 {
                continue;
            }
            items.push(Item {
                sprite: sprite_index,
                image: image.id as usize,
                w,
                h,
            });
        }
    }
    if items.is_empty() {
        return Err("every sprite is empty, nothing to pack".into());
    }
    items.sort_by_key(|item| {
        (
            std::cmp::Reverse(item.h),
            std::cmp::Reverse(item.w),
            item.sprite,
            item.image,
        )
    });

    let pad = opts.padding;
    let widest = items.iter().map(|item| item.w).max().unwrap_or(1);
    let area: u64 = items
        .iter()
        .map(|item| (item.w as u64 + u64::from(pad)) * (item.h as u64 + u64::from(pad)))
        .sum();
    let width = next_pow2(widest.max(isqrt(area) as u32));
    let (width, height, placements) = shelf(items.iter().map(|item| (item.w, item.h)), width, pad)?;
    let (width, height) = (width as u32, height as u32);

    let mut atlas = vec![0u8; (width * height * 4) as usize];
    for (item, place) in items.iter().zip(placements.iter()) {
        let image = &sprites[item.sprite].gab.images[item.image];
        blit(
            &mut atlas,
            width,
            height,
            *place,
            &sprites[item.sprite].pixels,
            (image.x as u32, image.y as u32),
            pad,
        );
    }

    let atlas_tmp = tmp_path(&opts.atlas);
    let encoded = encode_rgba(width, height, &atlas)?;
    write_synced(&atlas_tmp, &encoded)?;
    format::replace_file(&atlas_tmp, &opts.atlas)?;

    let mut slots: Vec<Vec<Placement>> = sprites
        .iter()
        .map(|sprite| vec![Placement::default(); sprite.gab.images.len()])
        .collect();
    for (item, place) in items.iter().zip(placements.iter()) {
        slots[item.sprite][item.image] = *place;
    }

    let mut written: Vec<PathBuf> = Vec::new();
    let godot_atlas = opts
        .godot
        .then(|| crate::godot::atlas_res_path(&opts.out_dir, &opts.atlas));
    for (sprite_index, sprite) in sprites.iter_mut().enumerate() {
        for (index, image) in sprite.gab.images.iter_mut().enumerate() {
            let place = slots[sprite_index][index];
            image.x = place.x as u16;
            image.y = place.y as u16;
        }
        sprite.gab.atlas_w = width as u16;
        sprite.gab.atlas_h = height as u16;
        sprite.gab.color_format = 0;
        sprite.gab.atlas_name = atlas_name.to_string();

        let bytes = format::build(&sprite.gab)?;
        format::read(&bytes)?;
        let out = opts.out_dir.join(format!("{}.gab1", sprite.name));
        let tmp = tmp_path(&out);
        written.push(tmp.clone());
        write_synced(&tmp, &bytes)?;
        format::replace_file(&tmp, &out)?;
        written.pop();

        if let Some(atlas) = &godot_atlas {
            let tres = crate::godot::sprite_frames(&sprite.gab, atlas)?;
            let path = opts.out_dir.join(format!("{}.tres", sprite.name));
            format::write_atomic(&path, tres.as_bytes())?;
        }
    }

    let manifest_path = opts.atlas.with_extension("json");
    let manifest = Manifest {
        image: atlas_name.to_string(),
        width,
        height,
        padding: pad,
        sprites: sprites
            .iter()
            .map(|sprite| ManifestSprite {
                name: sprite.name.clone(),
                gab1: format!("{}.gab1", sprite.name),
                frames: sprite.gab.frame_count,
                layers: sprite.gab.layers.len(),
                images: sprite.gab.images.len(),
            })
            .collect(),
    };
    let mut text = serde_json::to_string_pretty(&manifest)
        .map_err(|e| format!("serialize manifest: {e}"))?;
    text.push('\n');
    format::write_atomic(&manifest_path, text.as_bytes())?;
    format::write_atomic(&stamp_path(&opts.atlas), stamp.render().as_bytes())?;

    Ok(PackOutcome {
        atlas: opts.atlas.clone(),
        width,
        height,
        sprites: sprites.len(),
        images: items.len(),
        up_to_date: false,
    })
}

/// Shelf packer. Items are placed top-down within rows of a fixed width and
/// every rectangle gets `pad` pixels of margin on all four sides.
fn shelf(
    sizes: impl Iterator<Item = (u32, u32)>,
    width: u32,
    pad: u32,
) -> Result<(u32, u32, Vec<Placement>), String> {
    let mut placements = Vec::new();
    let mut x = pad;
    let mut y = pad;
    let mut row_height = 0u32;
    for (w, h) in sizes {
        if x > pad && x + w + pad > width {
            x = pad;
            y += row_height + pad;
            row_height = 0;
        }
        placements.push(Placement { x, y, w, h });
        x += w + pad;
        row_height = row_height.max(h);
    }
    let used = placements.iter().map(|p| p.y + p.h).max().unwrap_or(0) + pad;
    if width > u16::MAX as u32 || used > u16::MAX as u32 {
        return Err(format!(
            "atlas {width}x{used} exceeds the u16 range of GAB1 v1, split the inputs"
        ));
    }
    Ok((width, used, placements))
}

fn blit(
    atlas: &mut [u8],
    atlas_w: u32,
    atlas_h: u32,
    place: Placement,
    src: &Pixels,
    source: (u32, u32),
    pad: u32,
) {
    let x0 = place.x.saturating_sub(pad);
    let y0 = place.y.saturating_sub(pad);
    let x1 = (place.x + place.w + pad).min(atlas_w);
    let y1 = (place.y + place.h + pad).min(atlas_h);
    for dy in y0..y1 {
        let sy = source.1 + dy.saturating_sub(place.y).min(place.h - 1);
        for dx in x0..x1 {
            let sx = source.0 + dx.saturating_sub(place.x).min(place.w - 1);
            let from = ((sy * src.w + sx) * 4) as usize;
            let to = ((dy * atlas_w + dx) * 4) as usize;
            atlas[to..to + 4].copy_from_slice(&src.data[from..from + 4]);
        }
    }
}

fn next_pow2(value: u32) -> u32 {
    value.max(1).next_power_of_two()
}

fn isqrt(value: u64) -> u64 {
    let mut root = 0u64;
    while (root + 1) * (root + 1) <= value {
        root += 1;
        if root > 0xffff {
            break;
        }
    }
    root
}

fn mode_name(mode: Mode) -> &'static str {
    match mode {
        Mode::Auto => "auto",
        Mode::Split => "split",
        Mode::Flat => "flat",
    }
}

fn decode_rgba(path: &Path) -> Result<Pixels, String> {
    let file = fs::File::open(path).map_err(|e| format!("open {}: {e}", path.display()))?;
    let mut decoder = png::Decoder::new(std::io::BufReader::new(file));
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder
        .read_info()
        .map_err(|e| format!("decode {}: {e}", path.display()))?;
    let buffer_len = reader
        .output_buffer_size()
        .ok_or_else(|| format!("png buffer too large: {}", path.display()))?;
    let mut buffer = vec![0u8; buffer_len];
    let info = reader
        .next_frame(&mut buffer)
        .map_err(|e| format!("decode {}: {e}", path.display()))?;
    let pixels = (info.width * info.height) as usize;
    let data = match info.color_type {
        png::ColorType::Rgba => buffer[..pixels * 4].to_vec(),
        png::ColorType::Rgb => buffer[..pixels * 3]
            .chunks_exact(3)
            .flat_map(|pixel| [pixel[0], pixel[1], pixel[2], 255])
            .collect(),
        png::ColorType::GrayscaleAlpha => buffer[..pixels * 2]
            .chunks_exact(2)
            .flat_map(|pixel| [pixel[0], pixel[0], pixel[0], pixel[1]])
            .collect(),
        png::ColorType::Grayscale => buffer[..pixels]
            .iter()
            .flat_map(|value| [*value, *value, *value, 255])
            .collect(),
        png::ColorType::Indexed => {
            return Err(format!(
                "indexed png was not expanded: {}",
                path.display()
            ));
        }
    };
    Ok(Pixels {
        w: info.width,
        h: info.height,
        data,
    })
}

fn encode_rgba(width: u32, height: u32, data: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut out, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder
            .write_header()
            .map_err(|e| format!("encode png: {e}"))?;
        writer
            .write_image_data(data)
            .map_err(|e| format!("encode png: {e}"))?;
    }
    Ok(out)
}

fn png_size(path: &Path) -> Result<(u32, u32), String> {
    let file = fs::File::open(path).map_err(|e| format!("open {}: {e}", path.display()))?;
    let decoder = png::Decoder::new(std::io::BufReader::new(file));
    let reader = decoder
        .read_info()
        .map_err(|e| format!("decode {}: {e}", path.display()))?;
    Ok((reader.info().width, reader.info().height))
}

#[derive(Serialize)]
struct Manifest {
    image: String,
    width: u32,
    height: u32,
    padding: u32,
    sprites: Vec<ManifestSprite>,
}

#[derive(Serialize)]
struct ManifestSprite {
    name: String,
    gab1: String,
    frames: u16,
    layers: usize,
    images: usize,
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

fn stamp_path(atlas: &Path) -> PathBuf {
    let mut name = atlas
        .file_name()
        .map(|name| name.to_os_string())
        .unwrap_or_default();
    name.push(".pack.stamp");
    atlas.with_file_name(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shelf_packs_without_overlap() {
        let sizes = [(10u32, 20u32), (30, 10), (16, 16), (8, 8)];
        let (width, height, placements) = shelf(sizes.into_iter(), 64, 2).unwrap();
        assert!(placements.iter().all(|p| p.x + p.w <= width));
        assert!(placements.iter().all(|p| p.y + p.h <= height));
        for (index, a) in placements.iter().enumerate() {
            for b in placements.iter().skip(index + 1) {
                let overlap = a.x < b.x + b.w + 2
                    && b.x < a.x + a.w + 2
                    && a.y < b.y + b.h + 2
                    && b.y < a.y + a.h + 2;
                assert!(!overlap, "rectangles overlap");
            }
        }
    }

    #[test]
    fn shelf_is_deterministic() {
        let sizes = [(5u32, 5u32), (7, 3), (2, 9)];
        let first = shelf(sizes.into_iter(), 32, 2).unwrap();
        let second = shelf(sizes.into_iter(), 32, 2).unwrap();
        assert_eq!(first.0, second.0);
        assert_eq!(first.1, second.1);
        for (a, b) in first.2.iter().zip(second.2.iter()) {
            assert_eq!((a.x, a.y), (b.x, b.y));
        }
    }

    #[test]
    fn isqrt_matches_known_values() {
        assert_eq!(isqrt(0), 0);
        assert_eq!(isqrt(1), 1);
        assert_eq!(isqrt(15), 3);
        assert_eq!(isqrt(16), 4);
        assert_eq!(isqrt(10_000), 100);
    }

    fn pixel(atlas: &[u8], width: u32, x: u32, y: u32) -> [u8; 4] {
        let offset = ((y * width + x) * 4) as usize;
        [
            atlas[offset],
            atlas[offset + 1],
            atlas[offset + 2],
            atlas[offset + 3],
        ]
    }

    #[test]
    fn blit_respects_the_source_rect_and_extrudes_edges() {
        let mut data = Vec::new();
        for y in 0..4u8 {
            for x in 0..4u8 {
                data.extend_from_slice(&[x * 10, y * 10, 7, 255]);
            }
        }
        let src = Pixels {
            w: 4,
            h: 4,
            data,
        };
        let (width, height) = (6u32, 6u32);
        let mut atlas = vec![0u8; (width * height * 4) as usize];
        blit(
            &mut atlas,
            width,
            height,
            Placement {
                x: 2,
                y: 2,
                w: 2,
                h: 2,
            },
            &src,
            (1, 1),
            1,
        );

        assert_eq!(pixel(&atlas, width, 2, 2), [10, 10, 7, 255]);
        assert_eq!(pixel(&atlas, width, 3, 3), [20, 20, 7, 255]);
        // The one-pixel ring repeats the edge row and column of the source rect.
        assert_eq!(pixel(&atlas, width, 1, 2), [10, 10, 7, 255]);
        assert_eq!(pixel(&atlas, width, 4, 3), [20, 20, 7, 255]);
        assert_eq!(pixel(&atlas, width, 2, 1), [10, 10, 7, 255]);
        assert_eq!(pixel(&atlas, width, 3, 4), [20, 20, 7, 255]);
        // Outside the padded block nothing is written.
        assert_eq!(pixel(&atlas, width, 0, 0), [0, 0, 0, 0]);
    }
}
