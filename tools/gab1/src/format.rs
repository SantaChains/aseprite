//! GAB1 v1 binary layout, writer and reader.
//!
//! Layout (all integers little-endian):
//!
//! ```text
//! offset 0   magic "GAB1"
//! offset 4   u16 version
//! offset 6   u16 flags
//! offset 8   u32 crc32 (computed with this field set to zero)
//! offset 12  u32 section_count
//! offset 16  section table: { u32 id, u32 offset, u32 size } * count
//! ...        section payloads, each aligned to 4 bytes
//! ```
//!
//! Strings are encoded as u16 byte length followed by UTF-8 bytes.

use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::Path;

use crate::ase::{Gab, GabEvent, GabImage, GabLayer, GabSlice, GabSliceKey, GabTag};

pub const MAGIC: [u8; 4] = *b"GAB1";
pub const VERSION: u16 = 1;

pub const SEC_META: u32 = 1;
pub const SEC_LAYER: u32 = 2;
pub const SEC_IMG: u32 = 3;
pub const SEC_CEL: u32 = 4;
pub const SEC_TAG: u32 = 5;
pub const SEC_SLICE: u32 = 6;
pub const SEC_EVENT: u32 = 7;
pub const SEC_DUR: u32 = 9;

pub fn build(gab: &Gab) -> Result<Vec<u8>, String> {
    let mut sections: Vec<(u32, Vec<u8>)> = Vec::new();

    let mut meta = Vec::new();
    push_u16(&mut meta, gab.canvas_w);
    push_u16(&mut meta, gab.canvas_h);
    push_u16(&mut meta, gab.atlas_w);
    push_u16(&mut meta, gab.atlas_h);
    push_u16(&mut meta, gab.frame_count);
    push_u16(&mut meta, gab.default_duration);
    meta.push(gab.color_format);
    meta.push(0);
    push_str(&mut meta, &gab.atlas_name)?;
    sections.push((SEC_META, meta));

    let mut layers = Vec::new();
    push_u32(&mut layers, gab.layers.len() as u32);
    for (index, layer) in gab.layers.iter().enumerate() {
        push_u32(&mut layers, index as u32);
        push_str(&mut layers, &layer.name)?;
        push_str(&mut layers, &layer.group)?;
        push_str(&mut layers, &layer.role)?;
        layers.push(layer.opacity);
        layers.push(layer.blend);
        layers.push(u8::from(layer.visible));
    }
    sections.push((SEC_LAYER, layers));

    let mut images = Vec::new();
    push_u32(&mut images, gab.images.len() as u32);
    for image in &gab.images {
        push_u32(&mut images, image.id as u32);
        push_u16(&mut images, image.x);
        push_u16(&mut images, image.y);
        push_u16(&mut images, image.w);
        push_u16(&mut images, image.h);
        push_i16(&mut images, image.trim_x);
        push_i16(&mut images, image.trim_y);
        push_u16(&mut images, image.logical_w);
        push_u16(&mut images, image.logical_h);
    }
    sections.push((SEC_IMG, images));

    let mut cels = Vec::new();
    for id in &gab.cels {
        push_u16(&mut cels, *id);
    }
    sections.push((SEC_CEL, cels));

    let mut durations = Vec::new();
    for duration in &gab.durations {
        push_u16(&mut durations, *duration);
    }
    sections.push((SEC_DUR, durations));

    if !gab.tags.is_empty() {
        let mut tags = Vec::new();
        push_u32(&mut tags, gab.tags.len() as u32);
        for tag in &gab.tags {
            push_str(&mut tags, &tag.name)?;
            push_u16(&mut tags, tag.from);
            push_u16(&mut tags, tag.to);
            tags.push(tag.direction);
            tags.push(tag.repeat);
        }
        sections.push((SEC_TAG, tags));
    }

    if !gab.slices.is_empty() {
        let mut slices = Vec::new();
        push_u32(&mut slices, gab.slices.len() as u32);
        for slice in &gab.slices {
            push_str(&mut slices, &slice.name)?;
            push_u32(&mut slices, slice.keys.len() as u32);
            for key in &slice.keys {
                push_u16(&mut slices, key.frame);
                push_i16(&mut slices, key.x);
                push_i16(&mut slices, key.y);
                push_u16(&mut slices, key.w);
                push_u16(&mut slices, key.h);
                push_i16(&mut slices, key.pivot_x);
                push_i16(&mut slices, key.pivot_y);
                slices.push(u8::from(key.has_pivot));
                slices.extend_from_slice(&key.nine);
            }
        }
        sections.push((SEC_SLICE, slices));
    }

    if !gab.events.is_empty() {
        let mut events = Vec::new();
        push_u32(&mut events, gab.events.len() as u32);
        for event in &gab.events {
            push_u16(&mut events, event.frame);
            push_str(&mut events, &event.name)?;
            push_str(&mut events, &event.payload)?;
            push_i16(&mut events, event.x);
            push_i16(&mut events, event.y);
            push_u16(&mut events, event.w);
            push_u16(&mut events, event.h);
        }
        sections.push((SEC_EVENT, events));
    }

    sections.sort_by_key(|(id, _)| *id);

    let mut out = Vec::new();
    out.extend_from_slice(&MAGIC);
    push_u16(&mut out, VERSION);
    push_u16(&mut out, 0);
    push_u32(&mut out, 0); // crc placeholder
    push_u32(&mut out, sections.len() as u32);

    let table_start = out.len();
    out.resize(table_start + sections.len() * 12, 0);

    for (index, (id, payload)) in sections.iter().enumerate() {
        while out.len() % 4 != 0 {
            out.push(0);
        }
        let offset = out.len() as u32;
        out.extend_from_slice(payload);
        let entry = table_start + index * 12;
        out[entry..entry + 4].copy_from_slice(&id.to_le_bytes());
        out[entry + 4..entry + 8].copy_from_slice(&offset.to_le_bytes());
        out[entry + 8..entry + 12].copy_from_slice(&(payload.len() as u32).to_le_bytes());
    }

    let crc = crc32fast::hash(&out);
    out[8..12].copy_from_slice(&crc.to_le_bytes());
    Ok(out)
}

pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent).map_err(|e| format!("create {}: {e}", parent.display()))?;

    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| format!("invalid output path: {}", path.display()))?;
    let tmp = parent.join(format!(".{file_name}.tmp-{}", std::process::id()));

    {
        let mut file =
            fs::File::create(&tmp).map_err(|e| format!("create {}: {e}", tmp.display()))?;
        file.write_all(bytes)
            .map_err(|e| format!("write {}: {e}", tmp.display()))?;
        file.sync_all()
            .map_err(|e| format!("sync {}: {e}", tmp.display()))?;
    }

    match replace_file(&tmp, path) {
        Ok(()) => Ok(()),
        Err(e) => {
            let _ = fs::remove_file(&tmp);
            Err(e)
        }
    }
}

/// Rename over an existing file. Windows refuses to replace a destination, so
/// the old file is removed first and recreated only when the new one is ready.
pub fn replace_file(src: &Path, dst: &Path) -> Result<(), String> {
    match fs::rename(src, dst) {
        Ok(()) => Ok(()),
        Err(_) => {
            let _ = fs::remove_file(dst);
            fs::rename(src, dst).map_err(|e| format!("rename {} -> {}: {e}", src.display(), dst.display()))
        }
    }
}

pub fn read(bytes: &[u8]) -> Result<Gab, String> {
    if bytes.len() < 16 || bytes[0..4] != MAGIC {
        return Err("not a GAB1 file".into());
    }
    let version = u16_at(bytes, 4)?;
    if version != VERSION {
        return Err(format!("unsupported GAB1 version {version}"));
    }
    let stored_crc = u32_at(bytes, 8)?;
    let mut copy = bytes.to_vec();
    copy[8..12].fill(0);
    let actual_crc = crc32fast::hash(&copy);
    if stored_crc != actual_crc {
        return Err(format!(
            "crc mismatch: stored {stored_crc:#010x}, computed {actual_crc:#010x}"
        ));
    }

    let count = u32_at(bytes, 12)? as usize;
    let mut sections: BTreeMap<u32, &[u8]> = BTreeMap::new();
    for index in 0..count {
        let entry = 16 + index * 12;
        if entry + 12 > bytes.len() {
            return Err("truncated section table".into());
        }
        let id = u32_at(bytes, entry)?;
        let offset = u32_at(bytes, entry + 4)? as usize;
        let size = u32_at(bytes, entry + 8)? as usize;
        if offset + size > bytes.len() {
            return Err(format!("section {id} is out of bounds"));
        }
        sections.insert(id, &bytes[offset..offset + size]);
    }

    let meta = *sections.get(&SEC_META).ok_or("missing META section")?;
    let mut reader = Reader::new(meta);
    let canvas_w = reader.u16()?;
    let canvas_h = reader.u16()?;
    let atlas_w = reader.u16()?;
    let atlas_h = reader.u16()?;
    let frame_count = reader.u16()?;
    let default_duration = reader.u16()?;
    let color_format = reader.u8()?;
    let _reserved = reader.u8()?;
    let atlas_name = reader.string()?;

    let layers_data = *sections.get(&SEC_LAYER).ok_or("missing LAYER section")?;
    let mut reader = Reader::new(layers_data);
    let layer_count = reader.u32()? as usize;
    let mut layers = Vec::with_capacity(layer_count);
    for _ in 0..layer_count {
        let _id = reader.u32()?;
        let name = reader.string()?;
        let group = reader.string()?;
        let role = reader.string()?;
        let opacity = reader.u8()?;
        let blend = reader.u8()?;
        let visible = reader.u8()? != 0;
        layers.push(GabLayer {
            name,
            group,
            opacity,
            blend,
            role,
            visible,
        });
    }

    let images_data = *sections.get(&SEC_IMG).ok_or("missing IMG section")?;
    let mut reader = Reader::new(images_data);
    let image_count = reader.u32()? as usize;
    let mut images = Vec::with_capacity(image_count);
    for _ in 0..image_count {
        let id = reader.u32()? as u16;
        images.push(GabImage {
            id,
            x: reader.u16()?,
            y: reader.u16()?,
            w: reader.u16()?,
            h: reader.u16()?,
            trim_x: reader.i16()?,
            trim_y: reader.i16()?,
            logical_w: reader.u16()?,
            logical_h: reader.u16()?,
        });
    }

    let cels_data = *sections.get(&SEC_CEL).ok_or("missing CEL section")?;
    if cels_data.len() != frame_count as usize * layer_count * 2 {
        return Err("CEL section size does not match frame * layer grid".into());
    }
    let cels = cels_data
        .as_chunks::<2>()
        .0
        .iter()
        .map(|chunk| u16::from_le_bytes(*chunk))
        .collect::<Vec<_>>();

    let durations_data = *sections.get(&SEC_DUR).ok_or("missing DUR section")?;
    if durations_data.len() != frame_count as usize * 2 {
        return Err("DUR section size does not match frame count".into());
    }
    let durations = durations_data
        .as_chunks::<2>()
        .0
        .iter()
        .map(|chunk| u16::from_le_bytes(*chunk))
        .collect::<Vec<_>>();

    let mut tags = Vec::new();
    if let Some(data) = sections.get(&SEC_TAG) {
        let mut reader = Reader::new(data);
        let tag_count = reader.u32()? as usize;
        for _ in 0..tag_count {
            tags.push(GabTag {
                name: reader.string()?,
                from: reader.u16()?,
                to: reader.u16()?,
                direction: reader.u8()?,
                repeat: reader.u8()?,
            });
        }
    }

    let mut slices = Vec::new();
    if let Some(data) = sections.get(&SEC_SLICE) {
        let mut reader = Reader::new(data);
        let slice_count = reader.u32()? as usize;
        for _ in 0..slice_count {
            let name = reader.string()?;
            let key_count = reader.u32()? as usize;
            let mut keys = Vec::with_capacity(key_count);
            for _ in 0..key_count {
                keys.push(GabSliceKey {
                    frame: reader.u16()?,
                    x: reader.i16()?,
                    y: reader.i16()?,
                    w: reader.u16()?,
                    h: reader.u16()?,
                    pivot_x: reader.i16()?,
                    pivot_y: reader.i16()?,
                    has_pivot: reader.u8()? != 0,
                    nine: [reader.u8()?, reader.u8()?, reader.u8()?, reader.u8()?],
                });
            }
            slices.push(GabSlice { name, keys });
        }
    }

    if cels
        .iter()
        .any(|id| *id != u16::MAX && *id as usize >= images.len())
    {
        return Err("CEL section references an unknown image".into());
    }

    let mut events = Vec::new();
    if let Some(data) = sections.get(&SEC_EVENT) {
        let mut reader = Reader::new(data);
        let event_count = reader.u32()? as usize;
        for _ in 0..event_count {
            events.push(GabEvent {
                frame: reader.u16()?,
                name: reader.string()?,
                payload: reader.string()?,
                x: reader.i16()?,
                y: reader.i16()?,
                w: reader.u16()?,
                h: reader.u16()?,
            });
        }
    }

    Ok(Gab {
        canvas_w,
        canvas_h,
        atlas_w,
        atlas_h,
        frame_count,
        default_duration,
        color_format,
        atlas_name,
        layers,
        images,
        cels,
        durations,
        tags,
        slices,
        events,
    })
}

pub fn dump(gab: &Gab) -> String {
    let mut out = String::new();
    out.push_str(&format!(
        "gab1 v{VERSION}  canvas {}x{}  atlas {}x{}  {} frames  {} layers  {} images\n",
        gab.canvas_w,
        gab.canvas_h,
        gab.atlas_w,
        gab.atlas_h,
        gab.frame_count,
        gab.layers.len(),
        gab.images.len()
    ));
    out.push_str(&format!(
        "atlas name: {}\ncolor format: {}\n",
        if gab.atlas_name.is_empty() {
            "-"
        } else {
            &gab.atlas_name
        },
        match gab.color_format {
            0 => "RGBA8888",
            1 => "I8",
            other => return format!("{out}unknown color format {other}\n"),
        }
    ));
    for (index, layer) in gab.layers.iter().enumerate() {
        out.push_str(&format!(
            "layer {index}: {}  group={}  opacity={}  blend={}  role={}\n",
            layer.name,
            if layer.group.is_empty() {
                "-"
            } else {
                &layer.group
            },
            layer.opacity,
            layer.blend,
            if layer.role.is_empty() {
                "-"
            } else {
                &layer.role
            },
        ));
    }
    for tag in &gab.tags {
        out.push_str(&format!(
            "tag {}: {}..{}  dir={}  repeat={}\n",
            tag.name, tag.from, tag.to, tag.direction, tag.repeat
        ));
    }
    for slice in &gab.slices {
        out.push_str(&format!(
            "slice {}: {} keys\n",
            slice.name,
            slice.keys.len()
        ));
    }
    for event in &gab.events {
        out.push_str(&format!(
            "event {}: {}{} @{},{} {}x{}\n",
            event.frame,
            event.name,
            if event.payload.is_empty() {
                String::new()
            } else {
                format!(" ({})", event.payload)
            },
            event.x,
            event.y,
            event.w,
            event.h
        ));
    }
    out.push_str(&format!(
        "durations: {:?}\ncels: {:?}\n",
        gab.durations, gab.cels
    ));
    out
}

fn push_u16(out: &mut Vec<u8>, value: u16) {
    out.extend_from_slice(&value.to_le_bytes());
}

fn push_u32(out: &mut Vec<u8>, value: u32) {
    out.extend_from_slice(&value.to_le_bytes());
}

fn push_i16(out: &mut Vec<u8>, value: i16) {
    out.extend_from_slice(&value.to_le_bytes());
}

fn push_str(out: &mut Vec<u8>, value: &str) -> Result<(), String> {
    let len =
        u16::try_from(value.len()).map_err(|_| format!("string too long for GAB1 v1: {value}"))?;
    push_u16(out, len);
    out.extend_from_slice(value.as_bytes());
    Ok(())
}

fn u16_at(bytes: &[u8], offset: usize) -> Result<u16, String> {
    let slice = bytes
        .get(offset..offset + 2)
        .ok_or("unexpected end of file")?;
    Ok(u16::from_le_bytes([slice[0], slice[1]]))
}

fn u32_at(bytes: &[u8], offset: usize) -> Result<u32, String> {
    let slice = bytes
        .get(offset..offset + 4)
        .ok_or("unexpected end of file")?;
    Ok(u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

struct Reader<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn new(data: &'a [u8]) -> Self {
        Self { data, pos: 0 }
    }

    fn take(&mut self, len: usize) -> Result<&'a [u8], String> {
        let slice = self
            .data
            .get(self.pos..self.pos + len)
            .ok_or("truncated section")?;
        self.pos += len;
        Ok(slice)
    }

    fn u8(&mut self) -> Result<u8, String> {
        Ok(self.take(1)?[0])
    }

    fn u16(&mut self) -> Result<u16, String> {
        let bytes = self.take(2)?;
        Ok(u16::from_le_bytes([bytes[0], bytes[1]]))
    }

    fn u32(&mut self) -> Result<u32, String> {
        let bytes = self.take(4)?;
        Ok(u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]))
    }

    fn i16(&mut self) -> Result<i16, String> {
        let bytes = self.take(2)?;
        Ok(i16::from_le_bytes([bytes[0], bytes[1]]))
    }

    fn string(&mut self) -> Result<String, String> {
        let len = self.u16()? as usize;
        let bytes = self.take(len)?;
        String::from_utf8(bytes.to_vec()).map_err(|e| format!("invalid UTF-8 string: {e}"))
    }
}
