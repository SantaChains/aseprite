//! Aseprite JSON parsing and conversion into GAB1 structures.

use std::collections::{BTreeMap, HashMap};

use serde::Deserialize;
use serde_json::Value;

#[derive(Debug, Deserialize)]
pub struct RootJson {
    pub frames: Vec<FrameJson>,
    pub meta: MetaJson,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameJson {
    pub filename: String,
    pub frame: RectJson,
    #[serde(default)]
    pub rotated: bool,
    #[serde(default)]
    pub trimmed: bool,
    pub sprite_source_size: RectJson,
    pub source_size: SizeJson,
    #[serde(default = "default_frame_duration")]
    pub duration: u32,
}

fn default_frame_duration() -> u32 {
    100
}

#[derive(Debug, Clone, Copy, Deserialize)]
pub struct RectJson {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
}

#[derive(Debug, Clone, Copy, Deserialize)]
pub struct SizeJson {
    pub w: u32,
    pub h: u32,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetaJson {
    #[serde(default)]
    pub image: Option<String>,
    #[serde(default)]
    pub format: String,
    pub size: SizeJson,
    #[serde(default)]
    pub frame_tags: Option<Vec<TagJson>>,
    #[serde(default)]
    pub layers: Option<Vec<LayerJson>>,
    #[serde(default)]
    pub slices: Option<Vec<SliceJson>>,
}

#[derive(Debug, Deserialize)]
pub struct TagJson {
    pub name: String,
    pub from: u32,
    pub to: u32,
    #[serde(default)]
    pub direction: String,
    #[serde(default)]
    pub repeat: Option<Value>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayerJson {
    pub name: String,
    #[serde(default)]
    pub group: Option<String>,
    #[serde(default)]
    pub opacity: Option<u16>,
    #[serde(default)]
    pub blend_mode: Option<String>,
    #[serde(default)]
    pub cels: Option<Vec<Value>>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

#[derive(Debug, Deserialize)]
pub struct SliceJson {
    pub name: String,
    #[serde(default)]
    pub keys: Option<Vec<SliceKeyJson>>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

#[derive(Debug, Deserialize)]
pub struct SliceKeyJson {
    pub frame: u32,
    pub bounds: RectJson,
    #[serde(default)]
    pub center: Option<RectJson>,
    #[serde(default)]
    pub pivot: Option<PivotJson>,
}

#[derive(Debug, Deserialize)]
pub struct PivotJson {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Auto,
    Split,
    Flat,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GabLayer {
    pub name: String,
    pub group: String,
    pub opacity: u8,
    pub blend: u8,
    pub role: String,
    pub visible: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GabImage {
    pub id: u16,
    pub x: u16,
    pub y: u16,
    pub w: u16,
    pub h: u16,
    pub trim_x: i16,
    pub trim_y: i16,
    pub logical_w: u16,
    pub logical_h: u16,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GabTag {
    pub name: String,
    pub from: u16,
    pub to: u16,
    pub direction: u8,
    pub repeat: u8,
}

type ImageKey = (i32, i32, u32, u32, i32, i32, u32, u32);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GabSliceKey {
    pub frame: u16,
    pub x: i16,
    pub y: i16,
    pub w: u16,
    pub h: u16,
    pub pivot_x: i16,
    pub pivot_y: i16,
    pub has_pivot: bool,
    pub nine: [u8; 4],
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GabSlice {
    pub name: String,
    pub keys: Vec<GabSliceKey>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GabEvent {
    pub frame: u16,
    pub name: String,
    pub payload: String,
    pub x: i16,
    pub y: i16,
    pub w: u16,
    pub h: u16,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Gab {
    pub canvas_w: u16,
    pub canvas_h: u16,
    pub atlas_w: u16,
    pub atlas_h: u16,
    pub frame_count: u16,
    pub default_duration: u16,
    pub color_format: u8,
    pub atlas_name: String,
    pub layers: Vec<GabLayer>,
    pub images: Vec<GabImage>,
    /// Frame-major grid: index = frame * layer_count + layer.
    pub cels: Vec<u16>,
    pub durations: Vec<u16>,
    pub tags: Vec<GabTag>,
    pub slices: Vec<GabSlice>,
    /// Slices named `evt:name` or `evt:name:payload`, flattened per frame.
    pub events: Vec<GabEvent>,
}

pub fn convert(root: &RootJson, mode: Mode) -> Result<Gab, String> {
    let frames = &root.frames;
    if frames.is_empty() {
        return Err("sprite sheet JSON contains no frames".into());
    }

    let image_layers: Vec<&LayerJson> = root
        .meta
        .layers
        .as_deref()
        .unwrap_or(&[])
        .iter()
        .filter(|layer| layer.opacity.is_some())
        .collect();

    let split = match mode {
        Mode::Flat => false,
        Mode::Split => true,
        Mode::Auto => detect_split(frames, image_layers.len())?,
    };

    let (layer_count, frame_count) = if split {
        let layers = image_layers.len();
        if layers == 0 {
            return Err("--split-layers output is missing meta.layers".into());
        }
        if !frames.len().is_multiple_of(layers) {
            return Err(format!(
                "frame count {} is not a multiple of layer count {}",
                frames.len(),
                layers
            ));
        }
        (layers, frames.len() / layers)
    } else {
        (1, frames.len())
    };

    if layer_count > u16::MAX as usize || frame_count > u16::MAX as usize {
        return Err("sprite is too large for GAB1 v1 (u16 frame or layer count)".into());
    }

    let durations = collect_durations(frames, split, layer_count, frame_count)?;

    let canvas = frames[0].source_size;
    let atlas = root.meta.size;

    for (name, value) in [
        ("canvas width", canvas.w),
        ("canvas height", canvas.h),
        ("atlas width", atlas.w),
        ("atlas height", atlas.h),
    ] {
        if value > u16::MAX as u32 {
            return Err(format!("{name} {value} exceeds u16 range"));
        }
    }

    let mut image_ids: HashMap<ImageKey, u16> = HashMap::new();
    let mut images: Vec<GabImage> = Vec::new();
    let mut cels = vec![0u16; frame_count * layer_count];

    for layer in 0..layer_count {
        for frame in 0..frame_count {
            let sample = if split {
                layer * frame_count + frame
            } else {
                frame
            };
            let entry = &frames[sample];
            let key = (
                entry.frame.x,
                entry.frame.y,
                entry.frame.w,
                entry.frame.h,
                entry.sprite_source_size.x,
                entry.sprite_source_size.y,
                entry.source_size.w,
                entry.source_size.h,
            );
            let id = match image_ids.get(&key) {
                Some(id) => *id,
                None => {
                    let id = u16::try_from(images.len())
                        .map_err(|_| "too many unique images for GAB1 v1".to_string())?;
                    if id == u16::MAX {
                        return Err("too many unique images for GAB1 v1".into());
                    }
                    check_u16_signed("texture x", entry.frame.x)?;
                    check_u16_signed("texture y", entry.frame.y)?;
                    check_u16("texture width", entry.frame.w)?;
                    check_u16("texture height", entry.frame.h)?;
                    check_i16("trim x", entry.sprite_source_size.x)?;
                    check_i16("trim y", entry.sprite_source_size.y)?;
                    check_u16("logical width", entry.source_size.w)?;
                    check_u16("logical height", entry.source_size.h)?;
                    images.push(GabImage {
                        id,
                        x: entry.frame.x as u16,
                        y: entry.frame.y as u16,
                        w: entry.frame.w as u16,
                        h: entry.frame.h as u16,
                        trim_x: entry.sprite_source_size.x as i16,
                        trim_y: entry.sprite_source_size.y as i16,
                        logical_w: entry.source_size.w as u16,
                        logical_h: entry.source_size.h as u16,
                    });
                    image_ids.insert(key, id);
                    id
                }
            };
            cels[frame * layer_count + layer] = id;
        }
    }

    let layers = if split {
        if image_layers.len() != layer_count {
            return Err(format!(
                "meta.layers has {} image layers but the sheet expects {}",
                image_layers.len(),
                layer_count
            ));
        }
        image_layers
            .iter()
            .map(|layer| build_layer(layer))
            .collect()
    } else {
        vec![GabLayer {
            name: "composite".into(),
            group: String::new(),
            opacity: 255,
            blend: 0,
            role: String::new(),
            visible: true,
        }]
    };

    let mut tags = Vec::new();
    for tag in root.meta.frame_tags.as_deref().unwrap_or(&[]) {
        let last = (frame_count - 1) as u32;
        let from = tag.from.min(last);
        let to = tag.to.min(last).max(from);
        tags.push(GabTag {
            name: tag.name.clone(),
            from: from as u16,
            to: to as u16,
            direction: direction_code(&tag.direction),
            repeat: repeat_value(tag.repeat.as_ref()),
        });
    }

    let mut slices = Vec::new();
    for slice in root.meta.slices.as_deref().unwrap_or(&[]) {
        let mut keys = Vec::new();
        for key in slice.keys.as_deref().unwrap_or(&[]) {
            let frame = key.frame.min((frame_count - 1) as u32) as u16;
            check_i16("slice x", key.bounds.x)?;
            check_i16("slice y", key.bounds.y)?;
            check_u16("slice width", key.bounds.w)?;
            check_u16("slice height", key.bounds.h)?;
            let nine = nine_patch(&key.bounds, key.center.as_ref())?;
            let (pivot_x, pivot_y, has_pivot) = match &key.pivot {
                Some(p) => {
                    check_i16("pivot x", p.x.round() as i32)?;
                    check_i16("pivot y", p.y.round() as i32)?;
                    (p.x.round() as i16, p.y.round() as i16, true)
                }
                None => (0, 0, false),
            };
            keys.push(GabSliceKey {
                frame,
                x: key.bounds.x as i16,
                y: key.bounds.y as i16,
                w: key.bounds.w as u16,
                h: key.bounds.h as u16,
                pivot_x,
                pivot_y,
                has_pivot,
                nine,
            });
        }
        slices.push(GabSlice {
            name: slice.name.clone(),
            keys,
        });
    }

    let mut events = Vec::new();
    for slice in &slices {
        let Some(rest) = slice.name.strip_prefix("evt:") else {
            continue;
        };
        let (name, payload) = match rest.split_once(':') {
            Some((name, payload)) => (name, payload),
            None => (rest, ""),
        };
        if name.is_empty() {
            return Err(format!("slice \"{}\" has an empty event name", slice.name));
        }
        for key in &slice.keys {
            events.push(GabEvent {
                frame: key.frame,
                name: name.to_string(),
                payload: payload.to_string(),
                x: key.x,
                y: key.y,
                w: key.w,
                h: key.h,
            });
        }
    }
    events.sort_by(|a, b| {
        (a.frame, &a.name, &a.payload).cmp(&(b.frame, &b.name, &b.payload))
    });

    Ok(Gab {
        canvas_w: canvas.w as u16,
        canvas_h: canvas.h as u16,
        atlas_w: atlas.w as u16,
        atlas_h: atlas.h as u16,
        frame_count: frame_count as u16,
        default_duration: durations.first().copied().unwrap_or(100),
        color_format: color_format_code(&root.meta.format)?,
        atlas_name: root.meta.image.clone().unwrap_or_default(),
        layers,
        images,
        cels,
        durations,
        tags,
        slices,
        events,
    })
}

fn detect_split(frames: &[FrameJson], layer_count: usize) -> Result<bool, String> {
    if layer_count <= 1 {
        return Ok(false);
    }
    if !frames.len().is_multiple_of(layer_count) {
        return Ok(false);
    }
    let frame_count = frames.len() / layer_count;
    if frame_count == 0 {
        return Ok(false);
    }

    // Split-layer exports repeat the same frame number once per layer.
    // Compare the trailing numeric token of the filename inside each block.
    for frame in 0..frame_count {
        let a = trailing_int(&frames[frame].filename);
        let b = trailing_int(&frames[frame_count + frame].filename);
        match (a, b) {
            (Some(a), Some(b)) if a == b => {}
            _ => return Ok(false),
        }
    }

    Ok(true)
}

fn trailing_int(name: &str) -> Option<i64> {
    let base = match name.rfind('.') {
        Some(dot) => &name[..dot],
        None => name,
    };
    let digits: String = base
        .chars()
        .rev()
        .take_while(|c| c.is_ascii_digit())
        .collect();
    if digits.is_empty() {
        None
    } else {
        digits.chars().rev().collect::<String>().parse().ok()
    }
}

fn collect_durations(
    frames: &[FrameJson],
    split: bool,
    layer_count: usize,
    frame_count: usize,
) -> Result<Vec<u16>, String> {
    let mut durations = Vec::with_capacity(frame_count);
    for entry in frames.iter().take(frame_count) {
        let value = entry.duration;
        if value > u16::MAX as u32 {
            return Err(format!("frame duration {value} exceeds u16 range"));
        }
        durations.push(value as u16);
    }
    if split {
        for layer in 1..layer_count {
            for frame in 0..frame_count {
                if frames[layer * frame_count + frame].duration != frames[frame].duration {
                    return Err("frame durations differ between layers".into());
                }
            }
        }
    }
    Ok(durations)
}

fn build_layer(layer: &LayerJson) -> GabLayer {
    let role = layer
        .extra
        .get("role")
        .and_then(Value::as_str)
        .or_else(|| {
            layer
                .extra
                .get("userData")
                .and_then(|data| data.get("role"))
                .and_then(Value::as_str)
        })
        .unwrap_or("")
        .to_string();
    GabLayer {
        name: layer.name.clone(),
        group: layer.group.clone().unwrap_or_default(),
        opacity: layer.opacity.unwrap_or(255).min(255) as u8,
        blend: blend_code(layer.blend_mode.as_deref().unwrap_or("normal")),
        role,
        visible: true,
    }
}

fn blend_code(name: &str) -> u8 {
    match name {
        "normal" => 0,
        "multiply" => 1,
        "screen" => 2,
        "overlay" => 3,
        "darken" => 4,
        "lighten" => 5,
        "color_dodge" => 6,
        "color_burn" => 7,
        "hard_light" => 8,
        "soft_light" => 9,
        "difference" => 10,
        "exclusion" => 11,
        "hsl_hue" => 12,
        "hsl_saturation" => 13,
        "hsl_color" => 14,
        "hsl_luminosity" => 15,
        "addition" => 16,
        "subtract" => 17,
        "divide" => 18,
        _ => 255,
    }
}

fn direction_code(name: &str) -> u8 {
    match name {
        "forward" => 0,
        "reverse" => 1,
        "pingpong" => 2,
        "pingpong_reverse" => 3,
        _ => 0,
    }
}

fn repeat_value(value: Option<&Value>) -> u8 {
    let parsed = match value {
        Some(Value::String(s)) => s.parse::<u32>().ok(),
        Some(Value::Number(n)) => n.as_u64().map(|n| n as u32),
        _ => None,
    };
    parsed.unwrap_or(0).min(255) as u8
}

fn color_format_code(name: &str) -> Result<u8, String> {
    match name {
        "RGBA8888" => Ok(0),
        "" => Ok(0),
        "I8" => Ok(1),
        other => Err(format!("unsupported pixel format: {other}")),
    }
}

fn nine_patch(bounds: &RectJson, center: Option<&RectJson>) -> Result<[u8; 4], String> {
    let Some(center) = center else {
        return Ok([0; 4]);
    };
    if center.w == 0 || center.h == 0 {
        return Ok([0; 4]);
    }
    let left = center.x - bounds.x;
    let top = center.y - bounds.y;
    let right = (bounds.x + bounds.w as i32) - (center.x + center.w as i32);
    let bottom = (bounds.y + bounds.h as i32) - (center.y + center.h as i32);
    Ok([
        left.clamp(0, 255) as u8,
        top.clamp(0, 255) as u8,
        right.clamp(0, 255) as u8,
        bottom.clamp(0, 255) as u8,
    ])
}

fn check_u16(name: &str, value: u32) -> Result<(), String> {
    if value <= u16::MAX as u32 {
        Ok(())
    } else {
        Err(format!("{name} {value} is out of u16 range"))
    }
}

fn check_u16_signed(name: &str, value: i32) -> Result<(), String> {
    if (0..=u16::MAX as i32).contains(&value) {
        Ok(())
    } else {
        Err(format!("{name} {value} is out of u16 range"))
    }
}

fn check_i16(name: &str, value: i32) -> Result<(), String> {
    if (i16::MIN as i32..=i16::MAX as i32).contains(&value) {
        Ok(())
    } else {
        Err(format!("{name} {value} is out of i16 range"))
    }
}
