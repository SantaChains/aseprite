//! Godot 4 `SpriteFrames` sidecar for packed atlases.
//!
//! Aseprite tags become animations, tag directions are expanded into frame
//! order, and per-frame durations become a speed plus relative multipliers.
//! Only flat exports can be mapped, because a Godot frame is a single texture
//! region and cannot be composed from several GAB1 cels.

use std::path::{Path, PathBuf};

use crate::ase::{Gab, GabImage};

/// Build a `SpriteFrames` resource that points at `atlas` (a `res://` path).
pub fn sprite_frames(gab: &Gab, atlas: &str) -> Result<String, String> {
    if gab.layers.len() != 1 {
        return Err("Godot SpriteFrames need a flat export, pass --mode flat".into());
    }

    let mut used: Vec<u16> = Vec::new();
    for frame in 0..gab.frame_count {
        let image = frame_image(gab, frame)?;
        if image.trim_x != 0 || image.trim_y != 0 {
            return Err(format!(
                "frame {frame} is trimmed at {},{}; SpriteFrames cannot offset trimmed cels",
                image.trim_x, image.trim_y
            ));
        }
        if !used.contains(&image.id) {
            used.push(image.id);
        }
    }

    let animations = animations(gab);
    let mut out = String::new();
    out.push_str(&format!(
        "[gd_resource type=\"SpriteFrames\" load_steps={} format=3]\n\n",
        used.len() + 2
    ));
    out.push_str(&format!(
        "[ext_resource type=\"Texture2D\" path=\"{}\" id=\"1_atlas\"]\n\n",
        atlas.replace('\\', "/")
    ));

    for image in used.iter().filter_map(|id| find_image(gab, *id)) {
        out.push_str(&format!(
            "[sub_resource type=\"AtlasTexture\" id=\"AtlasTexture_{}\"]\n\
             atlas = ExtResource(\"1_atlas\")\n\
             region = Rect2({}, {}, {}, {})\n\n",
            image.id, image.x, image.y, image.w, image.h
        ));
    }

    out.push_str("[resource]\nanimations = [");
    for (index, animation) in animations.iter().enumerate() {
        if index > 0 {
            out.push_str(", ");
        }
        out.push_str("{\n\"frames\": [");
        let base = duration_of(gab, animation.frames[0]).max(1);
        for (slot, frame) in animation.frames.iter().enumerate() {
            if slot > 0 {
                out.push_str(", ");
            }
            let image = frame_image(gab, *frame)?;
            let relative = duration_of(gab, *frame) as f32 / base as f32;
            out.push_str(&format!(
                "{{\n\"duration\": {},\n\"texture\": SubResource(\"AtlasTexture_{}\")\n}}",
                number(relative),
                image.id
            ));
        }
        out.push_str(&format!(
            "],\n\"loop\": {},\n\"name\": &\"{}\",\n\"speed\": {}\n}}",
            animation.looping,
            escape(&animation.name),
            number(1000.0 / base as f32)
        ));
    }
    out.push_str("]\n");

    Ok(out)
}

/// `res://` path of the atlas, detected from the nearest `project.godot`
/// above `out_dir`. Falls back to the atlas file name when the output lives
/// outside a Godot project.
pub fn atlas_res_path(out_dir: &Path, atlas: &Path) -> String {
    let fallback = || {
        format!(
            "res://{}",
            atlas
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("atlas.png")
        )
    };
    let (Ok(dir), Ok(file)) = (out_dir.canonicalize(), atlas.canonicalize()) else {
        return fallback();
    };
    let mut root: Option<PathBuf> = None;
    for ancestor in dir.ancestors() {
        if ancestor.join("project.godot").is_file() {
            root = Some(ancestor.to_path_buf());
            break;
        }
    }
    let Some(root) = root else {
        return fallback();
    };
    let Ok(relative) = file.strip_prefix(&root) else {
        return fallback();
    };
    format!(
        "res://{}",
        relative
            .components()
            .map(|part| part.as_os_str().to_string_lossy())
            .collect::<Vec<_>>()
            .join("/")
    )
}

struct Animation {
    name: String,
    frames: Vec<u16>,
    looping: bool,
}

fn animations(gab: &Gab) -> Vec<Animation> {
    if gab.tags.is_empty() {
        return vec![Animation {
            name: "default".into(),
            frames: (0..gab.frame_count).collect(),
            looping: true,
        }];
    }

    let mut result: Vec<Animation> = Vec::with_capacity(gab.tags.len());
    for tag in &gab.tags {
        let frames = frame_order(tag.from, tag.to, tag.direction);
        if frames.is_empty() {
            continue;
        }
        let mut name = tag.name.clone();
        let mut suffix = 2;
        while result.iter().any(|other| other.name == name) {
            name = format!("{}_{}", tag.name, suffix);
            suffix += 1;
        }
        result.push(Animation {
            name,
            frames,
            looping: tag.repeat == 0,
        });
    }
    if result.is_empty() {
        result.push(Animation {
            name: "default".into(),
            frames: (0..gab.frame_count).collect(),
            looping: true,
        });
    }
    result
}

/// Expand an Aseprite tag direction into the frame sequence Godot plays.
fn frame_order(from: u16, to: u16, direction: u8) -> Vec<u16> {
    let forward: Vec<u16> = (from..=to).collect();
    if forward.is_empty() {
        return forward;
    }
    match direction {
        1 => forward.iter().rev().copied().collect(),
        2 => {
            let mut frames = forward.clone();
            frames.extend(forward.iter().rev().skip(1).take(forward.len().saturating_sub(2)));
            frames
        }
        3 => {
            let mut frames: Vec<u16> = forward.iter().rev().copied().collect();
            frames.extend(forward.iter().skip(1).take(forward.len().saturating_sub(2)));
            frames
        }
        _ => forward,
    }
}

fn frame_image(gab: &Gab, frame: u16) -> Result<&GabImage, String> {
    let id = *gab
        .cels
        .get(frame as usize)
        .ok_or_else(|| format!("frame {frame} is missing from the cel grid"))?;
    find_image(gab, id).ok_or_else(|| format!("frame {frame} references image {id} that is not packed"))
}

fn find_image(gab: &Gab, id: u16) -> Option<&GabImage> {
    gab.images.iter().find(|image| image.id == id)
}

fn duration_of(gab: &Gab, frame: u16) -> u16 {
    gab.durations
        .get(frame as usize)
        .copied()
        .unwrap_or(gab.default_duration)
        .max(1)
}

fn number(value: f32) -> String {
    let mut text = format!("{value:.3}");
    while text.ends_with('0') && !text.ends_with(".0") {
        text.pop();
    }
    text
}

fn escape(text: &str) -> String {
    text.replace('\\', "\\\\").replace('"', "\\\"")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ase::{GabImage, GabLayer, GabTag};

    fn sample() -> Gab {
        Gab {
            canvas_w: 8,
            canvas_h: 8,
            atlas_w: 64,
            atlas_h: 8,
            frame_count: 4,
            default_duration: 100,
            color_format: 0,
            atlas_name: "atlas.png".into(),
            layers: vec![GabLayer {
                name: "composite".into(),
                group: String::new(),
                opacity: 255,
                blend: 0,
                role: String::new(),
                visible: true,
            }],
            images: (0..4)
                .map(|id| GabImage {
                    id,
                    x: id * 8,
                    y: 0,
                    w: 8,
                    h: 8,
                    trim_x: 0,
                    trim_y: 0,
                    logical_w: 8,
                    logical_h: 8,
                })
                .collect(),
            cels: vec![0, 1, 2, 3],
            durations: vec![100, 100, 100, 100],
            tags: vec![
                GabTag { name: "walk".into(), from: 0, to: 3, direction: 0, repeat: 0 },
                GabTag { name: "back".into(), from: 0, to: 2, direction: 1, repeat: 1 },
                GabTag { name: "sway".into(), from: 0, to: 2, direction: 2, repeat: 0 },
            ],
            slices: Vec::new(),
            events: Vec::new(),
        }
    }

    #[test]
    fn directions_expand_into_playable_order() {
        assert_eq!(frame_order(0, 4, 0), vec![0, 1, 2, 3, 4]);
        assert_eq!(frame_order(0, 2, 1), vec![2, 1, 0]);
        assert_eq!(frame_order(0, 2, 2), vec![0, 1, 2, 1]);
        assert_eq!(frame_order(0, 2, 3), vec![2, 1, 0, 1]);
        assert_eq!(frame_order(3, 3, 2), vec![3]);
    }

    #[test]
    fn resource_carries_regions_animations_and_loops() {
        let tres = sprite_frames(&sample(), "res://art/atlas.png").expect("resource is generated");
        assert!(tres.contains("[gd_resource type=\"SpriteFrames\""));
        assert!(tres.contains("path=\"res://art/atlas.png\""));
        assert!(tres.contains("region = Rect2(16, 0, 8, 8)"));
        assert!(tres.contains("name\": &\"walk\""));
        assert!(tres.contains("name\": &\"back\""));
        assert!(tres.contains("\"loop\": true"));
        assert!(tres.contains("\"loop\": false"));
        assert!(tres.contains("\"speed\": 10.0"));
        assert!(tres.contains("\"duration\": 1.0"));
    }

    #[test]
    fn relative_durations_follow_the_frame_times() {
        let mut gab = sample();
        gab.durations = vec![100, 120, 80, 100];
        let tres = sprite_frames(&gab, "res://atlas.png").expect("resource is generated");
        assert!(tres.contains("\"speed\": 10.0"));
        assert!(tres.contains("\"duration\": 1.2"));
        assert!(tres.contains("\"duration\": 0.8"));
    }

    #[test]
    fn layered_exports_are_rejected() {
        let mut gab = sample();
        gab.layers.push(gab.layers[0].clone());
        assert!(sprite_frames(&gab, "res://atlas.png").is_err());
    }

    #[test]
    fn trimmed_frames_are_rejected() {
        let mut gab = sample();
        gab.images[0].trim_x = 2;
        assert!(sprite_frames(&gab, "res://atlas.png").is_err());
    }
}
