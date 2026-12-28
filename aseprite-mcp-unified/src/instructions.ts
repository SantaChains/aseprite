// MCP instructions: a concise pixel-art workflow sent to the client on connect.
export const INSTRUCTIONS = `Tools for drawing and animating pixel art in Aseprite (live editor when connected via the bridge, otherwise headless batch backend; check live_status).

Efficient workflow:
1. create_sprite small (16x16, 24x24, 32x32 typical; bigger = more tokens).
2. Plan a limited palette first: color_ramp (OKLCH, hue-shifted) per material, 4-16 colors total.
3. Draw with pixel_map: a palette of single-char keys + one text string per row. '.' and space leave a pixel unchanged; map a key to '#00000000' to erase. This is far cheaper than draw_pixels. Repeated parts: define stamps once, place them with [name, x, y, flip].
4. Build coarse to fine: silhouette with draw_rectangle/draw_circle/fill_area, then refine details with pixel_map.
5. Look at your work: view_sprite after each pass. critique=true gives one review sheet (color/grayscale/silhouette/color-blind/1x) to judge value and readability. Fix only the rows that are wrong (pixel_map with x/y offset).
6. read_pixels returns the same palette+rows format — edit a few characters and send back with pixel_map.
7. Shade from one light (top-left); outline in a dark shade of the fill, not pure black. No dithering/anti-aliasing under 32px.
8. Animate: add_frame then redraw the moving part per frame; set_frame_duration. Export with export_image (.gif) or export_spritesheet.

Coordinates are 0-based, (0,0)=top-left, x right, y down. Layers/frames default to the first; names support group/child paths. get_sprite_info already returns layers and frames, so prefer it over separate list calls. Use live_status to check or claim live-editor attachment. Domains hidden from tools/list by default (quality, fx, slices, transform, tilemap, scene, text, advanced_export, palette_ext, anim_ext, live_ext — covering color_ramp/palettes, tween animations, sprite text, filters, tilemaps) still run normally when called directly by tool name. run_lua is the last resort and is off unless explicitly enabled; its helpers (ok_result, save, new_tag, pset, parse_color, ...) are globals so dofile()'d libraries can call them, on live edits stay in editor memory (view_sprite/live tools see them, autosave backs them up; save() is a no-op on live to preserve undo — press Ctrl+S in Aseprite to write the file), tag creation must use new_tag (newTag ignores the name argument here), and colors are Color{...}/parse_color — this build has no app.color.`;