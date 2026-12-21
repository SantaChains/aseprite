use gab1::ase::{Mode, convert};
use gab1::format::{build, read};

fn fixture() -> gab1::ase::RootJson {
    serde_json::from_str(include_str!("fixtures/hero.json")).expect("fixture parses")
}

#[test]
fn split_mode_rebuilds_the_layer_grid() {
    let gab = convert(&fixture(), Mode::Auto).expect("conversion succeeds");
    assert_eq!(gab.frame_count, 3);
    assert_eq!(gab.layers.len(), 2);
    assert_eq!(gab.layers[0].name, "Body");
    assert_eq!(gab.layers[1].name, "Eyes");
    assert_eq!(gab.layers[1].group, "Rig");
    assert_eq!(gab.layers[1].opacity, 200);
    assert_eq!(gab.layers[1].blend, 2);
    assert_eq!(gab.durations, vec![100, 120, 80]);
    assert_eq!(gab.cels.len(), 6);
    assert_eq!(gab.images.len(), 6);
    for frame in 0..3 {
        assert_ne!(gab.cels[frame * 2], gab.cels[frame * 2 + 1]);
    }
}

#[test]
fn tags_and_slices_keep_their_semantics() {
    let gab = convert(&fixture(), Mode::Auto).expect("conversion succeeds");
    assert_eq!(gab.tags.len(), 2);
    assert_eq!(gab.tags[0].name, "idle");
    assert_eq!((gab.tags[0].from, gab.tags[0].to), (0, 2));
    assert_eq!(gab.tags[1].direction, 1);
    assert_eq!(gab.tags[1].repeat, 2);

    let slice = &gab.slices[0];
    assert_eq!(slice.name, "hitbox");
    assert_eq!(slice.keys.len(), 1);
    let key = &slice.keys[0];
    assert_eq!((key.x, key.y, key.w, key.h), (2, 2, 8, 10));
    assert_eq!((key.pivot_x, key.pivot_y, key.has_pivot), (4, 8, true));
    assert_eq!(key.nine, [0, 0, 4, 4]);
}

#[test]
fn event_slices_become_sorted_events() {
    let gab = convert(&fixture(), Mode::Auto).expect("conversion succeeds");
    assert_eq!(gab.events.len(), 2);
    assert_eq!(gab.events[0].frame, 0);
    assert_eq!(gab.events[0].name, "land");
    assert_eq!(gab.events[0].payload, "");
    assert_eq!((gab.events[0].w, gab.events[0].h), (2, 2));
    assert_eq!(gab.events[1].frame, 1);
    assert_eq!(gab.events[1].name, "step");
    assert_eq!(gab.events[1].payload, "wood");
    assert_eq!((gab.events[1].x, gab.events[1].y), (4, 14));
}

#[test]
fn output_is_byte_stable_and_reads_back() {
    let gab = convert(&fixture(), Mode::Auto).expect("conversion succeeds");
    let first = build(&gab).expect("build succeeds");
    let second = build(&gab).expect("build succeeds");
    assert_eq!(first, second);

    let decoded = read(&first).expect("read succeeds");
    assert_eq!(decoded, gab);
}

#[test]
fn crc_rejects_corrupted_files() {
    let gab = convert(&fixture(), Mode::Auto).expect("conversion succeeds");
    let mut bytes = build(&gab).expect("build succeeds");
    let last = bytes.len() - 1;
    bytes[last] ^= 0xff;
    assert!(read(&bytes).is_err());
}

#[test]
fn flat_mode_treats_every_entry_as_a_frame() {
    let gab = convert(&fixture(), Mode::Flat).expect("conversion succeeds");
    assert_eq!(gab.layers.len(), 1);
    assert_eq!(gab.frame_count, 6);
}
