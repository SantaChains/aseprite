# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow>=10", "numpy>=1.26"]
# ///
"""pixel-mastery asset pipeline: slice, lossless pack, anim-check, autotile, seam-check, slice-9.

Subcommands:
  slice <img> --cell WxH [--margin N] [--spacing N] [--trim] [--out DIR] [--name pattern] [--allow-partial]
  pack <inputs...> --out sheet.png [--layout rows|columns|maxrects] [--columns N] [--padding 2]
      [--extrude] [--max-w N] [--json-format hash|array] [--pot]
  anim-check <img|dir> [--cols N --cell-w W --cell-h H] [--out-dir DIR] [--strict]
  autotile <tiles.png|dir> --mode blob47|wang16 --tile T [--one-based] [--numbering ordinal|mask]
      --out-dir DIR [--allow-duplicates]
  seam-check <tile.png> [--grid 4 --scale 2 --out preview.png]
  slice-9 <panel.png> --center x,y,w,h [--out-dir DIR]

Exit codes: 0 = ok, 1 = argument/IO error, 2 = validation check failed (duplicates, missing masks, anim FAIL).
"""
from __future__ import annotations

import argparse
import glob
import hashlib
import json
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import numpy as np
from PIL import Image, ImageDraw

from pixel_common import delta_e_ok, on_background, rgb_to_oklab, save_rgba

# Blob47 bits: N=1, NE=2, E=4, SE=8, S=16, SW=32, W=64, NW=128
BLOB_BITS = {"N": 1, "NE": 2, "E": 4, "SE": 8, "S": 16, "SW": 32, "W": 64, "NW": 128}
WANG16_BITS = {"N": 1, "E": 2, "S": 4, "W": 8}
# Tiled wangid order: [top, top-right, right, bottom-right, bottom, bottom-left, left, top-left]
TILED_WANG_ORDER = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]


def natural_key(s: str):
    import re
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", s)]


def next_pow2(v: int) -> int:
    return 1 if v <= 1 else 1 << (v - 1).bit_length()


def canonicalize_blob(mask: int) -> int:
    b = int(mask) & 255
    if not ((b & 1) and (b & 4)):      # NE needs N and E
        b &= ~2
    if not ((b & 4) and (b & 16)):     # SE needs E and S
        b &= ~8
    if not ((b & 16) and (b & 64)):    # SW needs S and W
        b &= ~32
    if not ((b & 64) and (b & 1)):     # NW needs W and N
        b &= ~128
    return b


BLOB47_LIST = sorted({canonicalize_blob(m) for m in range(256)})
WANG16_LIST = list(range(16))


def fail(msg: str, code: int = 1) -> None:
    print(json.dumps({"ok": False, "error": msg}, ensure_ascii=False), file=sys.stderr)
    sys.exit(code)


def parse_wh(s: str) -> tuple[int, int]:
    parts = s.lower().replace("×", "x").split("x")
    if len(parts) != 2:
        raise ValueError(f"Expected WxH format, got {s!r}")
    return int(parts[0]), int(parts[1])


# ---------------------------------------------------------------------------
# slice
# ---------------------------------------------------------------------------

def cmd_slice(args) -> None:
    im = Image.open(args.input).convert("RGBA")
    arr = np.array(im, dtype=np.uint8)
    cw, ch = parse_wh(args.cell)
    m = args.margin
    usable_w = im.width - 2 * m
    usable_h = im.height - 2 * m
    if (usable_w - cw) % (cw + args.spacing) != 0 or (usable_h - ch) % (ch + args.spacing) != 0:
        if not args.allow_partial:
            fail(f"Image {im.width}x{im.height} (margin {m}, spacing {args.spacing}) is not divisible by cell {cw}x{ch}. Pass --allow-partial to keep full cells only.")
    ncols = (usable_w + args.spacing) // (cw + args.spacing)
    nrows = (usable_h + args.spacing) // (ch + args.spacing)
    out_dir = Path(args.out).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    manifest = {"source": str(Path(args.input).resolve()), "cell": [cw, ch], "frames": [], "skippedEmpty": 0}
    for ry in range(nrows):
        for rx in range(ncols):
            x = m + rx * (cw + args.spacing)
            y = m + ry * (ch + args.spacing)
            cell = arr[y:y + ch, x:x + cw].copy()
            if cell.shape[0] < ch or cell.shape[1] < cw:
                continue
            op = cell[..., 3] >= 1
            if not op.any():
                manifest["skippedEmpty"] += 1
                continue
            t_x, t_y, t_w, t_h = 0, 0, cw, ch
            if args.trim:
                ys, xs = np.nonzero(op)
                t_x, t_y = int(xs.min()), int(ys.min())
                t_w, t_h = int(xs.max()) - t_x + 1, int(ys.max()) - t_y + 1
                cell = cell[t_y:t_y + t_h, t_x:t_x + t_w]
            fname = args.name.format(i=len(manifest["frames"]), col=rx, row=ry, x=x, y=y) + ".png"
            save_rgba(cell, out_dir / fname)
            manifest["frames"].append({
                "file": fname, "gridCol": rx, "gridRow": ry, "sourcePos": [x, y],
                "spriteSourceSize": {"x": t_x, "y": t_y, "w": t_w, "h": t_h},
                "sourceSize": {"w": cw, "h": ch},
            })
    mpath = out_dir / "manifest.json"
    mpath.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(json.dumps({"ok": True, "outDir": str(out_dir), "saved": len(manifest["frames"]),
                      "skippedEmpty": manifest["skippedEmpty"], "manifest": str(mpath)}, ensure_ascii=False, indent=2))


# ---------------------------------------------------------------------------
# pack (rows / columns / MaxRects-BSSF + lossless readback verification)
# ---------------------------------------------------------------------------

class MaxRects:
    def __init__(self, w: int, h: int):
        self.w, self.h = w, h
        self.free = [(0, 0, w, h)]

    def insert_bssf(self, rw: int, rh: int):
        best_score = (10**12, 10**12)
        best_node = None
        best_idx = -1
        for idx, (fx, fy, fw, fh) in enumerate(self.free):
            if rw <= fw and rh <= fh:
                leftover_h = fh - rh
                leftover_v = fw - rw
                short_side = min(leftover_h, leftover_v)
                long_side = max(leftover_h, leftover_v)
                if (short_side, long_side) < best_score:
                    best_score = (short_side, long_side)
                    best_node = (fx, fy, rw, rh)
                    best_idx = idx
        if best_node is None:
            return None
        nx, ny, nw, nh = best_node
        self._split_free(nx, ny, nw, nh)
        self._prune_free()
        return best_node

    def _split_free(self, ux: int, uy: int, uw: int, uh: int) -> None:
        new_free = []
        for fx, fy, fw, fh in self.free:
            if ux >= fx + fw or ux + uw <= fx or uy >= fy + fh or uy + uh <= fy:
                new_free.append((fx, fy, fw, fh))
                continue
            if ux > fx:
                new_free.append((fx, fy, ux - fx, fh))
            if ux + uw < fx + fw:
                new_free.append((ux + uw, fy, fx + fw - (ux + uw), fh))
            if uy > fy:
                new_free.append((fx, fy, fw, uy - fy))
            if uy + uh < fy + fh:
                new_free.append((fx, uy + uh, fw, fy + fh - (uy + uh)))
        self.free = new_free

    def _prune_free(self) -> None:
        pruned = []
        for i, (x1, y1, w1, h1) in enumerate(self.free):
            contained = False
            for j, (x2, y2, w2, h2) in enumerate(self.free):
                if i != j and x1 >= x2 and y1 >= y2 and x1 + w1 <= x2 + w2 and y1 + h1 <= y2 + h2:
                    contained = True
                    break
            if not contained:
                pruned.append((x1, y1, w1, h1))
        # Deduplicate identical free rects
        seen = set()
        out = []
        for r in pruned:
            if r not in seen:
                seen.add(r)
                out.append(r)
        self.free = out


def collect_input_files(patterns: list[str]) -> list[Path]:
    files: list[Path] = []
    for pat in patterns:
        p = Path(pat)
        if p.is_dir():
            files.extend(sorted(p.glob("*.png"), key=lambda x: natural_key(x.name)))
        elif p.is_file():
            files.append(p.resolve())
        else:
            matches = [Path(m) for m in glob.glob(pat, recursive=True) if m.lower().endswith(".png")]
            files.extend(sorted(matches, key=lambda x: natural_key(x.name)))
    # Deduplicate preserving deterministic natural name sort (by resolved path)
    uniq = {str(f.resolve()): f.resolve() for f in files}
    return sorted(uniq.values(), key=lambda x: natural_key(x.name))


def cmd_pack(args) -> None:
    files = collect_input_files(args.inputs)
    if not files:
        fail("No input PNG files found")
    imgs = []
    for f in files:
        arr = np.array(Image.open(f).convert("RGBA"), dtype=np.uint8)
        imgs.append((f.stem, f, arr))
    pad = max(0, args.padding)
    extrude = max(0, args.extrude_px)
    if extrude > 0:
        pad = max(pad, 2 * extrude + 1)

    placements: list[tuple[int, int, str, np.ndarray]] = []
    sheet_w = sheet_h = 0

    if args.layout in ("rows", "columns"):
        cols = args.columns
        if not cols:
            cols = 1 if args.layout == "columns" else max(1, math.ceil(math.sqrt(len(imgs))))
        max_cw = max(arr.shape[1] for _, _, arr in imgs) + pad
        max_ch = max(arr.shape[0] for _, _, arr in imgs) + pad
        if args.layout == "columns":
            cols = 1 if not args.columns else args.columns
            # column-major order fill (fixed columns -> rows)
            ncols = cols
            nrows = math.ceil(len(imgs) / ncols)
            for idx, (name, _, arr) in enumerate(imgs):
                c = idx // nrows
                r = idx % nrows
                placements.append((c * max_cw, r * max_ch, name, arr))
        else:
            ncols = cols
            for idx, (name, _, arr) in enumerate(imgs):
                c = idx % ncols
                r = idx // ncols
                placements.append((c * max_cw, r * max_ch, name, arr))
        max_x = max(x + a.shape[1] for x, _, _, a in placements)
        max_y = max(y + a.shape[0] for _, y, _, a in placements)
        sheet_w, sheet_h = max_x + pad, max_y + pad
    else:
        # Deterministic MaxRects-BSSF: sort by max side desc, area desc, name asc
        order = sorted(imgs, key=lambda it: (-max(it[2].shape[:2]), -(it[2].shape[0] * it[2].shape[1]), it[0]))
        total_area = sum(a.shape[0] * a.shape[1] for _, _, a in order)
        max_item_w = max(a.shape[1] for _, _, a in order) + 2 * pad
        start_w = args.max_w or max(max_item_w, next_pow2(int(math.sqrt(total_area))))
        chosen = None
        for mult in (1, 2, 4, 8):
            W_try = max(max_item_w, start_w * mult)
            packer = MaxRects(W_try, max(W_try * 4, 256))
            placed_try = []
            ok_all = True
            for name, _, arr in order:
                aw, ah = arr.shape[1] + 2 * extrude, arr.shape[0] + 2 * extrude
                res = packer.insert_bssf(aw + pad - 2 * extrude, ah + pad - 2 * extrude)
                if res is None:
                    ok_all = False
                    break
                # Inner image offset accounts for extrude border outside frame rect
                ix, iy = res[0] + extrude, res[1] + extrude
                placed_try.append((ix, iy, name, arr, res[2] - 2 * extrude, res[3] - 2 * extrude))
            if ok_all:
                max_right = max(x + a.shape[1] for x, y, _, a, _, _ in placed_try) + pad
                max_bot = max(y + a.shape[0] for x, y, _, a, _, _ in placed_try) + pad
                # Compact height into packer area
                sheet_w, sheet_h = max(max_item_w, max_right), max(1, max_bot)
                placements = [(x, y, nm, ar) for (x, y, nm, ar, _, _) in placed_try]
                chosen = True
                break
        if not chosen:
            fail("MaxRects packing failed")

    # Align placements to integer grid (maxrects pads already baked into placement gaps)
    if args.pot:
        sheet_w = next_pow2(sheet_w)
        sheet_h = next_pow2(sheet_h)
    sheet_arr = np.zeros((sheet_h, sheet_w, 4), dtype=np.uint8)

    for x, y, name, arr in placements:
        h, w = arr.shape[:2]
        if x + w > sheet_w or y + h > sheet_h:
            fail(f"Frame {name} exceeds computed sheet bounds ({sheet_w}x{sheet_h})")
        sheet_arr[y:y + h, x:x + w] = arr
        if extrude > 0:
            # Clamped coordinate lookup fills frame interior and extruded border/corners exactly
            x0, y0 = max(0, x - extrude), max(0, y - extrude)
            x1, y1 = min(sheet_w, x + w + extrude), min(sheet_h, y + h + extrude)
            yy_idx = np.clip(np.arange(y0, y1) - y, 0, h - 1)
            xx_idx = np.clip(np.arange(x0, x1) - x, 0, w - 1)
            sheet_arr[y0:y1, x0:x1] = arr[yy_idx[:, None], xx_idx[None, :]]

    out_png = Path(args.out).resolve()
    out_png.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(sheet_arr, "RGBA").save(out_png)

    # Build TexturePacker / Aseprite compatible JSON
    hash_frames = {}
    array_frames = []
    for x, y, name, arr in placements:
        h, w = arr.shape[:2]
        entry = {
            "frame": {"x": int(x), "y": int(y), "w": int(w), "h": int(h)},
            "rotated": False, "trimmed": False,
            "spriteSourceSize": {"x": 0, "y": 0, "w": int(w), "h": int(h)},
            "sourceSize": {"w": int(w), "h": int(h)},
            "duration": 100,
        }
        hash_frames[name] = entry
        array_frames.append({"filename": name, **entry})

    frame_tags = []
    manifest_in = Path(args.manifest).resolve() if args.manifest else None
    slices_meta = []
    if manifest_in and manifest_in.is_file():
        mj = json.loads(manifest_in.read_text(encoding="utf-8"))
        if isinstance(mj, dict) and "frameTags" in mj:
            frame_tags = mj["frameTags"]

    meta = {
        "app": "pixel-mastery/pixel_pipeline.py", "version": "1.0.0",
        "image": out_png.name, "format": "RGBA8888",
        "size": {"w": int(sheet_w), "h": int(sheet_h)}, "scale": "1",
        "frameTags": frame_tags, "slices": slices_meta,
    }
    if args.json_format == "array":
        json_doc = {"frames": array_frames, "meta": meta}
    else:
        json_doc = {"frames": hash_frames, "meta": meta}
    json_path = out_png.with_suffix(".json")
    json_path.write_text(json.dumps(json_doc, indent=2), encoding="utf-8")

    # SELF-CHECK: reload saved PNG from disk, verify pixel-exact roundtrip and non-overlap
    reloaded = np.array(Image.open(out_png).convert("RGBA"), dtype=np.uint8)
    all_exact = True
    mismatches = []
    for x, y, name, arr in placements:
        w, h = arr.shape[1], arr.shape[0]
        sub = reloaded[y:y + h, x:x + w]
        if sub.shape != arr.shape or not np.array_equal(sub, arr):
            all_exact = False
            mismatches.append(name)
    overlap_free = True
    rects = [(x, y, x + a.shape[1], y + a.shape[0]) for x, y, _, a in placements]
    for i in range(len(rects)):
        for j in range(i + 1, len(rects)):
            ax0, ay0, ax1, ay1 = rects[i]
            bx0, by0, bx1, by1 = rects[j]
            if ax0 < bx1 and ax1 > bx0 and ay0 < by1 and ay1 > by0:
                overlap_free = False

    manifest_out = {
        "verified": bool(all_exact and overlap_free), "overlapFree": overlap_free,
        "mismatches": mismatches, "layout": args.layout, "padding": pad, "extrude": extrude,
        "sheet": str(out_png), "json": str(json_path),
        "size": [int(sheet_w), int(sheet_h)], "frameCount": len(placements),
        "inputs": [{"file": str(f), "sha256": hashlib.sha256(f.read_bytes()).hexdigest()} for f in files],
    }
    manifest_out_path = Path(args.manifest_out).resolve() if args.manifest_out else out_png.with_name(out_png.stem + "_manifest.json")
    manifest_out_path.write_text(json.dumps(manifest_out, indent=2), encoding="utf-8")
    print(json.dumps(manifest_out, ensure_ascii=False, indent=2))
    if not manifest_out["verified"]:
        sys.exit(2)


# ---------------------------------------------------------------------------
# anim-check
# ---------------------------------------------------------------------------

def cmd_anim_check(args) -> None:
    from pixel_audit import run_animation_check
    p = Path(args.input)
    if p.is_dir():
        files = sorted(p.glob("*.png"), key=lambda x: natural_key(x.name))
        frames = [np.array(Image.open(f).convert("RGBA"), dtype=np.uint8) for f in files]
        names = [f.stem for f in files]
        durs = [100] * len(frames)
    else:
        from pixel_common import extract_frames
        dlist = [int(x) for x in args.durations.split(",")] if args.durations else None
        frames, durs, info = extract_frames(p, sheet=bool(args.cols and args.cols > 1), cols=args.cols,
                                            cell_w=args.cell_w, cell_h=args.cell_h, durations=dlist)
        names = [f"frame_{i}" for i in range(len(frames))]
    if not frames:
        fail("No frames found")
    spec = {"paletteJaccardWarn": 0.85, "churnMax": args.churn_max, "footDriftMax": args.foot_drift_max}
    chk = run_animation_check(frames, durs, spec)
    out_dir = Path(args.out_dir).resolve() if args.out_dir else (p.parent if p.is_file() else p) / "anim_check"
    out_dir.mkdir(parents=True, exist_ok=True)

    fh, fw = frames[0].shape[:2]
    scale = max(1, min(6, 128 // max(1, max(fw, fh))))
    # Filmstrip
    n = len(frames)
    strip = Image.new("RGBA", (n * (fw * scale + 8) + 8, fh * scale + 34), (20, 21, 26, 255))
    d = ImageDraw.Draw(strip)
    for i, fr in enumerate(frames):
        im = Image.fromarray(on_background(fr)).resize((fw * scale, fh * scale), Image.Resampling.NEAREST)
        x0 = 8 + i * (fw * scale + 8)
        strip.paste(im, (x0, 8))
        d.text((x0 + 2, fh * scale + 12), f"{i} ({durs[i]}ms)" if i < len(durs) else str(i), fill=(225, 225, 230, 255))
    strip_path = out_dir / "filmstrip.png"
    strip.save(strip_path)

    # Diff sheet: per transition show current frame dimmed + changed pixels in red
    if n >= 2:
        tw = n * 2 * (fw * scale + 4)
        dimg = Image.new("RGBA", (tw + 8, fh * scale + 30), (16, 17, 22, 255))
        dd = ImageDraw.Draw(dimg)
        for i in range(n - 1):
            a, b = frames[i], frames[i + 1]
            union = (a[..., 3] >= 128) | (b[..., 3] >= 128)
            changed = np.any(a != b, axis=-1) & union
            vis = (on_background(b).astype(np.float32) * 0.55).astype(np.uint8)
            vis[changed] = [255, 60, 60, 255]
            vis[..., 3] = 255
            im_a = Image.fromarray(on_background(a)).resize((fw * scale, fh * scale), Image.Resampling.NEAREST)
            im_b = Image.fromarray(vis).resize((fw * scale, fh * scale), Image.Resampling.NEAREST)
            x0 = 8 + i * 2 * (fw * scale + 4)
            dimg.paste(im_a, (x0, 6))
            dimg.paste(im_b, (x0 + fw * scale + 4, 6))
            dd.text((x0 + 2, fh * scale + 10), f"{i}->{i+1}: {int(changed.sum())}px changed", fill=(230, 230, 235, 255))
        diff_path = out_dir / "diff.png"
        dimg.save(diff_path)
    else:
        diff_path = None

    res = {
        "ok": chk["status"] != "FAIL" and (chk["status"] != "WARN" or not args.strict),
        "status": chk["status"], "details": chk["details"], "hint": chk["hint"],
        "filmstrip": str(strip_path.resolve()), "diffSheet": str(diff_path.resolve()) if diff_path else None,
    }
    print(json.dumps(res, ensure_ascii=False, indent=2))
    if not res["ok"] and args.strict:
        sys.exit(2)


# ---------------------------------------------------------------------------
# autotile (Blob47 / Wang16)
# ---------------------------------------------------------------------------

def neighbor_mask_at(grid: list[list[int]], x: int, y: int, mode: str) -> int:
    """grid[y][x] truthy = terrain present. 8-neighbor raw mask (or 4-neighbor for wang16)."""
    h = len(grid)
    w = len(grid[0]) if h else 0

    def has(nx: int, ny: int) -> bool:
        return 0 <= ny < h and 0 <= nx < w and bool(grid[ny][nx])

    m = 0
    if has(x, y - 1): m |= 1
    if mode == "blob47":
        if has(x + 1, y - 1): m |= 2
    if has(x + 1, y): m |= 4 if mode == "blob47" else 2
    if mode == "blob47":
        if has(x + 1, y + 1): m |= 8
    if has(x, y + 1): m |= 16 if mode == "blob47" else 4
    if mode == "blob47":
        if has(x - 1, y + 1): m |= 32
    if has(x - 1, y): m |= 64 if mode == "blob47" else 8
    if mode == "blob47":
        if has(x - 1, y - 1): m |= 128
    return m


def cmd_autotile(args) -> None:
    is_blob = args.mode == "blob47"
    canon_list = BLOB47_LIST if is_blob else WANG16_LIST
    n_expected = len(canon_list)
    cw, ch = parse_wh(args.tile)

    mask_to_arr: dict[int, np.ndarray] = {}
    source = Path(args.tiles)
    if source.is_dir():
        files = sorted(source.glob("*.png"), key=lambda x: natural_key(x.name))
        for idx, f in enumerate(files):
            if args.map_json:
                continue
            import re
            m_mask = re.search(r"mask[_-]?(\d+)", f.stem, re.I)
            m_num = re.match(r"0*(\d+)", f.stem)
            if args.numbering == "mask" or (args.numbering == "auto" and m_mask):
                num = int(m_mask.group(1) if m_mask else m_num.group(1) if m_num else idx)
                msk = num & (255 if is_blob else 15)
                if is_blob:
                    msk = canonicalize_blob(msk)
            else:
                off = 1 if args.one_based else 0
                ord_i = int(m_num.group(1)) - off if m_num else idx
                msk = canon_list[ord_i] if 0 <= ord_i < len(canon_list) else -1
            if msk >= 0 and msk not in mask_to_arr:
                arr = np.array(Image.open(f).convert("RGBA"), dtype=np.uint8)
                if arr.shape[:2] != (ch, cw):
                    fail(f"Tile {f} size {arr.shape[1]}x{arr.shape[0]} != expected {cw}x{ch}")
                mask_to_arr[msk] = arr
        if args.map_json:
            mapping = json.loads(Path(args.map_json).read_text(encoding="utf-8"))
            for k, v in mapping.items():
                msk = int(k)
                if is_blob:
                    msk = canonicalize_blob(msk)
                mask_to_arr[msk] = np.array(Image.open(source / v).convert("RGBA"), dtype=np.uint8)
    else:
        if not source.is_file():
            fail(f"Input not found: {source}")
        sheet = np.array(Image.open(source).convert("RGBA"), dtype=np.uint8)
        scols = sheet.shape[1] // cw
        srows = sheet.shape[0] // ch
        cells = []
        for r in range(srows):
            for c in range(scols):
                sub = sheet[r * ch:(r + 1) * ch, c * cw:(c + 1) * cw]
                cells.append(sub)
        if len(cells) < n_expected:
            fail(f"Sheet {sheet.shape[1]}x{sheet.shape[0]} provides only {len(cells)} cells of {cw}x{ch}, need {n_expected}")
        for i in range(n_expected):
            mask_to_arr[canon_list[i]] = cells[i]

    missing = [m for m in canon_list if m not in mask_to_arr]
    # Duplicate pixel-content hashes
    hashes: dict[str, list[int]] = {}
    for m in canon_list:
        if m in mask_to_arr:
            hh = hashlib.sha256(mask_to_arr[m].tobytes()).hexdigest()
            hashes.setdefault(hh, []).append(m)
    duplicate_groups = [ms for ms in hashes.values() if len(ms) > 1]

    # Build canonical 8x6 (blob47) or 4x4 (wang16) atlas, last blob slot transparent (empty tile)
    cols = 8 if is_blob else 4
    rows = 6 if is_blob else 4
    atlas = np.zeros((rows * ch, cols * cw, 4), dtype=np.uint8)
    slot_of_mask = {}
    for i, m in enumerate(canon_list):
        c, r = i % cols, i // cols
        slot_of_mask[m] = i
        if m in mask_to_arr:
            atlas[r * ch:(r + 1) * ch, c * cw:(c + 1) * cw] = mask_to_arr[m]

    out_dir = Path(args.out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    atlas_path = out_dir / f"autotile_{args.mode}_{cw}x{ch}_8x{rows}.png" if is_blob else out_dir / f"autotile_{args.mode}_{cw}x{ch}.png"
    Image.fromarray(atlas, "RGBA").save(atlas_path)

    def lookup_entry(raw_mask: int) -> dict:
        cm = canonicalize_blob(raw_mask) if is_blob else (raw_mask & 15)
        slot = slot_of_mask.get(cm, -1)
        col, row = (slot % cols, slot // cols) if slot >= 0 else (-1, -1)
        return {
            "rawMask": raw_mask, "canonicalMask": cm, "slotIndex": slot,
            "col": col, "row": row, "pixelXY": [col * cw, row * ch],
            "asepriteTileIndex": (slot + 1) if slot >= 0 else 0,
        }

    lookup = {
        "mode": args.mode, "tileSize": [cw, ch], "atlasCols": cols, "atlasRows": rows,
        "emptySlotIndex": (n_expected if is_blob else None),
        "bitOrderBlob47": BLOB_BITS, "bitOrderWang16": WANG16_BITS,
        "canonicalMasksAscending": canon_list,
        "byRawMask": [lookup_entry(m) for m in (range(256) if is_blob else range(16))],
        "byCanonicalMask": {str(m): lookup_entry(m) for m in canon_list},
        "duplicateMaskGroups": duplicate_groups, "missingMasks": missing,
    }
    lookup_path = out_dir / "mask_lookup.json"
    lookup_path.write_text(json.dumps(lookup, indent=2), encoding="utf-8")

    # Tiled .tsj with proper wangid order [N, NE, E, SE, S, SW, W, NW]
    wangtiles = []
    for m in canon_list:
        slot = slot_of_mask[m]
        if is_blob:
            wid = [1 if (m & BLOB_BITS[k]) else 0 for k in TILED_WANG_ORDER]
        else:
            bmap = {"N": 1 if m & 1 else 0, "E": 1 if m & 2 else 0, "S": 1 if m & 4 else 0, "W": 1 if m & 8 else 0}
            wid = [bmap[k] if k in bmap else 0 for k in TILED_WANG_ORDER]
        wangtiles.append({"tileid": slot, "wangid": wid})
    tsj = {
        "type": "tileset", "version": "1.10", "tiledversion": "1.10.2",
        "name": f"pixel_mastery_{args.mode}", "tilewidth": cw, "tileheight": ch,
        "tilecount": n_expected, "columns": cols,
        "image": atlas_path.name, "imagewidth": cols * cw, "imageheight": rows * ch,
        "margin": 0, "spacing": 0,
        "wangsets": [{
            "name": "terrain", "type": "mixed" if is_blob else "edge",
            "colors": [{"name": "Terrain", "color": "#38b764"}],
            "wangtiles": wangtiles,
        }],
    }
    tsj_path = out_dir / "autotile.tsj"
    tsj_path.write_text(json.dumps(tsj, indent=2), encoding="utf-8")

    # Test scenes: 6 canonical shapes + random walk
    def render_map(grid: list[list[int]]) -> np.ndarray:
        gh = len(grid)
        gw = len(grid[0])
        canvas = np.zeros((gh * ch, gw * cw, 4), dtype=np.uint8)
        for y in range(gh):
            for x in range(gw):
                if not grid[y][x]:
                    continue
                raw = neighbor_mask_at(grid, x, y, args.mode)
                e = lookup_entry(raw)
                if e["col"] < 0:
                    continue
                px, py = e["pixelXY"]
                tile = atlas[py:py + ch, px:px + cw]
                canvas[y * ch:(y + 1) * ch, x * cw:(x + 1) * cw] = tile
        return canvas

    shapes: list[tuple[str, list[list[int]]]] = [
        ("isolated", [[1]]),
        ("hline1x5", [[1, 1, 1, 1, 1]]),
        ("vline5x1", [[1], [1], [1], [1], [1]]),
        ("solid3x3", [[1, 1, 1], [1, 1, 1], [1, 1, 1]]),
        ("L-inner-corners", [[1, 0, 0], [1, 1, 1], [1, 1, 1]]),
        ("ring-hole", [[1, 1, 1, 1, 1], [1, 0, 0, 0, 1], [1, 0, 0, 0, 1], [1, 1, 1, 1, 1]]),
        ("cross-junction", [[0, 1, 0, 0], [1, 1, 1, 1], [0, 1, 0, 0], [0, 1, 0, 0]]),
    ]
    import random
    rng = random.Random(42)
    rand_grid = [[1 if rng.random() < 0.48 else 0 for _ in range(24)] for _ in range(14)]
    shapes.append(("random-blob-coverage", rand_grid))

    sc_scale = max(1, min(3, 192 // max(cw, ch)))
    label_h = 18
    pad_px = 12
    row_blocks = []
    for name, grid in shapes:
        im = Image.fromarray(render_map(grid), "RGBA")
        im = im.resize((im.width * sc_scale, im.height * sc_scale), Image.Resampling.NEAREST)
        blk = Image.new("RGBA", (max(im.width, 280), im.height + label_h + 6), (28, 30, 38, 255))
        bd = ImageDraw.Draw(blk)
        bd.text((4, 3), f"{name} ({grid[0].__len__()}x{len(grid)})", fill=(225, 228, 235, 255))
        blk.paste(im, (2, label_h + 2))
        # Grid overlay copy
        gcopy = blk.copy()
        gd = ImageDraw.Draw(gcopy)
        gw_cells = len(grid[0])
        gh_cells = len(grid)
        for gx in range(gw_cells + 1):
            xx = 2 + gx * cw * sc_scale
            gd.line([xx, label_h + 2, xx, label_h + 2 + im.height], fill=(90, 200, 255, 140), width=1)
        for gy in range(gh_cells + 1):
            yy = label_h + 2 + gy * ch * sc_scale
            gd.line([2, yy, 2 + im.width, yy], fill=(90, 200, 255, 140), width=1)
        row_blocks.append((blk, gcopy))

    def layout_cards(pick_grid: bool) -> Image.Image:
        blocks = [b[1 if pick_grid else 0] for b in row_blocks]
        col_h = [10, 10]
        positions = []
        for b in blocks:
            c = 0 if col_h[0] <= col_h[1] else 1
            positions.append((c, col_h[c], b))
            col_h[c] += b.height + pad_px
        total_h = max(col_h) + 10
        wcol = [0, 0]
        for c, y, b in positions:
            wcol[c] = max(wcol[c], b.width)
        out_im = Image.new("RGBA", (sum(wcol) + 30, total_h), (16, 17, 22, 255))
        xoff = [10, 20 + wcol[0]]
        for c, y, b in positions:
            out_im.paste(b, (xoff[c], y))
        return out_im

    clean_card_path = out_dir / "test_scenes.png"
    grid_card_path = out_dir / "test_scenes_grid.png"
    layout_cards(False).save(clean_card_path)
    layout_cards(True).save(grid_card_path)

    ok = not missing and (not duplicate_groups or args.allow_duplicates)
    res = {
        "ok": ok, "mode": args.mode, "tileSize": [cw, ch],
        "expectedMasks": n_expected, "providedMasks": len(mask_to_arr),
        "missingMasks": missing, "duplicateMaskGroups": duplicate_groups,
        "allowedDuplicates": bool(args.allow_duplicates),
        "files": {
            "atlas": str(atlas_path), "lookup": str(lookup_path), "tiledTsj": str(tsj_path),
            "testScenes": str(clean_card_path), "testScenesGrid": str(grid_card_path),
        },
    }
    print(json.dumps(res, ensure_ascii=False, indent=2))
    if not ok:
        sys.exit(2)


# ---------------------------------------------------------------------------
# seam-check
# ---------------------------------------------------------------------------

def cmd_seam_check(args) -> None:
    rgba = np.array(Image.open(args.tile).convert("RGBA"), dtype=np.uint8)
    h, w = rgba.shape[:2]
    if w < 4 or h < 4:
        fail("Tile too small for seam analysis (need >=4px)")
    lab = rgb_to_oklab(rgba[:, :, :3])  # (H,W,3)
    # First-difference seam jump (reported for transparency)
    sh_d1 = np.sqrt(((lab[:, 0, :] - lab[:, w - 1, :]) ** 2).sum(-1)).mean()
    ih_d1 = np.sqrt(((lab[:, 1:, :] - lab[:, :-1, :]) ** 2).sum(-1)).mean()
    sv_d1 = np.sqrt(((lab[0, :, :] - lab[h - 1, :, :]) ** 2).sum(-1)).mean()
    iv_d1 = np.sqrt(((lab[1:, :, :] - lab[:-1, :, :]) ** 2).sum(-1)).mean()
    # Second-difference (Laplacian) curvature at wrap boundary vs interior:
    # A truly periodic function has identical smooth curvature at the wrap, while a hard seam spikes.
    eps = 0.006
    curv_h_seam = np.sqrt(((lab[:, 0, :] - 2 * lab[:, w - 1, :] + lab[:, w - 2, :]) ** 2).sum(-1)).mean() + eps
    curv_h_in = np.sqrt(((lab[:, 2:, :] - 2 * lab[:, 1:-1, :] + lab[:, :-2, :]) ** 2).sum(-1)).mean() + eps
    curv_v_seam = np.sqrt(((lab[0, :, :] - 2 * lab[h - 1, :, :] + lab[h - 2, :, :]) ** 2).sum(-1)).mean() + eps
    curv_v_in = np.sqrt(((lab[2:, :, :] - 2 * lab[1:-1, :, :] + lab[:-2, :, :]) ** 2).sum(-1)).mean() + eps
    ratio_h = float(curv_h_seam / curv_h_in)
    ratio_v = float(curv_v_seam / curv_v_in)
    L = lab[:, :, 0]
    grad_lr = abs(float(L[:, :w // 2].mean()) - float(L[:, w - w // 2:].mean()))
    grad_tb = abs(float(L[:h // 2, :].mean()) - float(L[h - h // 2:, :].mean()))
    seamless = ratio_h <= args.ratio_max and ratio_v <= args.ratio_max and max(grad_lr, grad_tb) <= 0.06

    # Build preview: top = NxN tiled, bottom = 50% offset cross view (roll by W//2, H//2) + offset variant
    g = max(2, args.grid)
    s = max(1, args.scale)
    tiled = np.tile(rgba, (g, g, 1))
    rolled = np.roll(np.roll(rgba, w // 2, axis=1), h // 2, axis=0)
    rolled_tiled = np.tile(rolled, (g, g, 1))
    t_im = Image.fromarray(tiled, "RGBA").resize((w * g * s, h * g * s), Image.Resampling.NEAREST)
    r_im = Image.fromarray(rolled_tiled, "RGBA").resize((w * g * s, h * g * s), Image.Resampling.NEAREST)
    canvas = Image.new("RGBA", (t_im.width * 2 + 24, t_im.height + 36), (20, 21, 26, 255))
    canvas.paste(t_im, (8, 24))
    canvas.paste(r_im, (t_im.width + 16, 24))
    d = ImageDraw.Draw(canvas)
    d.text((10, 5), f"{g}x{g} tiled (ratioH={ratio_h:.2f}, ratioV={ratio_v:.2f})", fill=(235, 235, 240, 255))
    d.text((t_im.width + 18, 5), "50% offset (seams moved to center cross)", fill=(235, 235, 240, 255))
    # Draw cross lines on rolled preview at center seam positions
    cx0 = t_im.width + 16 + (w * g * s) // 2
    cy0 = 24 + (h * g * s) // 2
    d.line([cx0, 24, cx0, 24 + t_im.height], fill=(255, 220, 60, 180), width=1)
    d.line([t_im.width + 16, cy0, t_im.width + 16 + t_im.width, cy0], fill=(255, 220, 60, 180), width=1)
    out_path = Path(args.out).resolve() if args.out else Path(args.tile).with_name(Path(args.tile).stem + "_seam_preview.png")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path)

    print(json.dumps({
        "ok": True, "seamless": seamless,
        "horizontalSeamCurvatureRatio": round(ratio_h, 3), "verticalSeamCurvatureRatio": round(ratio_v, 3),
        "horizontalFirstDiffRatio": round(float(sh_d1) / max(1e-4, float(ih_d1)), 3),
        "verticalFirstDiffRatio": round(float(sv_d1) / max(1e-4, float(iv_d1)), 3),
        "leftRightMeanLDiff": round(grad_lr, 4), "topBottomMeanLDiff": round(grad_tb, 4),
        "thresholdRatio": args.ratio_max, "preview": str(out_path),
        "hint": "" if seamless else "接缝色差大于砖内自然色差，或存在跨砖全局明暗渐变。把画布偏移 50% 后在中心十字手工修簇（禁模糊），变体外圈 1-2px 与主砖保持一致。",
    }, ensure_ascii=False, indent=2))
    if args.strict and not seamless:
        sys.exit(2)


# ---------------------------------------------------------------------------
# slice-9
# ---------------------------------------------------------------------------

def cmd_slice_9(args) -> None:
    rgba = np.array(Image.open(args.panel).convert("RGBA"), dtype=np.uint8)
    H, W = rgba.shape[:2]
    cx, cy, cw, ch = [int(v) for v in args.center.split(",")]
    if not (0 < cx < W and 0 < cy < H and cx + cw < W and cy + ch < H):
        fail(f"center rect {cx},{cy},{cw},{ch} must lie strictly inside {W}x{H} panel")
    L = cx
    R = W - cx - cw
    T = cy
    B = H - cy - ch
    out_dir = Path(args.out_dir).resolve() if args.out_dir else Path(args.panel).with_suffix("").parent / (Path(args.panel).stem + "_9slice")
    out_dir.mkdir(parents=True, exist_ok=True)

    boxes = {
        "top-left": (0, 0, L, T),
        "top": (L, 0, cx + cw, T),
        "top-right": (cx + cw, 0, W, T),
        "left": (0, T, L, cy + ch),
        "center": (L, T, cx + cw, cy + ch),
        "right": (cx + cw, T, W, cy + ch),
        "bottom-left": (0, cy + ch, L, H),
        "bottom": (L, cy + ch, cx + cw, H),
        "bottom-right": (cx + cw, cy + ch, W, H),
    }
    for name, (x0, y0, x1, y1) in boxes.items():
        save_rgba(rgba[y0:y1, x0:x1], out_dir / f"{name}.png")

    def tile_region(region: np.ndarray, tw: int, th: int) -> np.ndarray:
        rh, rw = region.shape[:2]
        if tw <= 0 or th <= 0:
            return np.zeros((max(0, th), max(0, tw), 4), np.uint8)
        reps_y = math.ceil(th / max(1, rh))
        reps_x = math.ceil(tw / max(1, rw))
        tiled = np.tile(region, (reps_y, reps_x, 1))
        return tiled[:th, :tw]

    def render_9(target_w: int, target_h: int) -> np.ndarray:
        tw_t = max(target_w, L + R + 1)
        th_t = max(target_h, T + B + 1)
        canvas = np.zeros((th_t, tw_t, 4), dtype=np.uint8)
        # Corners (never stretched)
        canvas[0:T, 0:L] = rgba[0:T, 0:L]
        canvas[0:T, tw_t - R:tw_t] = rgba[0:T, W - R:W]
        canvas[th_t - B:th_t, 0:L] = rgba[H - B:H, 0:L]
        canvas[th_t - B:th_t, tw_t - R:tw_t] = rgba[H - B:H, W - R:W]
        # Edges (self-tiled)
        canvas[0:T, L:tw_t - R] = tile_region(rgba[0:T, L:cx + cw], tw_t - L - R, T)
        canvas[th_t - B:th_t, L:tw_t - R] = tile_region(rgba[H - B:H, L:cx + cw], tw_t - L - R, B)
        canvas[T:th_t - B, 0:L] = tile_region(rgba[T:cy + ch, 0:L], L, th_t - T - B)
        canvas[T:th_t - B, tw_t - R:tw_t] = tile_region(rgba[T:cy + ch, W - R:W], R, th_t - T - B)
        # Center (tiled)
        canvas[T:th_t - B, L:tw_t - R] = tile_region(rgba[T:cy + ch, L:cx + cw], tw_t - L - R, th_t - T - B)
        return canvas

    targets = [(W, H), (W * 2, H), (W, H * 3), (W * 3, H * 2)]
    renders = [render_9(w_t, h_t) for w_t, h_t in targets]
    # Verify corner integrity pixel-for-pixel on all renders
    corners_ok = True
    for r in renders:
        th_r, tw_r = r.shape[:2]
        checks_c = [
            np.array_equal(r[0:T, 0:L], rgba[0:T, 0:L]),
            np.array_equal(r[0:T, tw_r - R:tw_r], rgba[0:T, W - R:W]),
            np.array_equal(r[th_r - B:th_r, 0:L], rgba[H - B:H, 0:L]),
            np.array_equal(r[th_r - B:th_r, tw_r - R:tw_r], rgba[H - B:H, W - R:W]),
        ]
        corners_ok = corners_ok and all(checks_c)

    # Edge self-tiling seam ratios
    def edge_ratio_h(strip: np.ndarray) -> float:
        lab = rgb_to_oklab(strip[:, :, :3])
        ew = lab.shape[1]
        if ew < 2:
            return 1.0
        seam = float(np.sqrt(((lab[:, 0] - lab[:, ew - 1]) ** 2).sum(-1)).mean())
        inner = float(np.sqrt(((lab[:, 1:] - lab[:, :-1]) ** 2).sum(-1)).mean())
        return seam / max(1e-4, inner)

    edge_ratios = {
        "topHorizontalTileRatio": round(edge_ratio_h(rgba[0:T, L:cx + cw]), 3),
        "bottomHorizontalTileRatio": round(edge_ratio_h(rgba[H - B:H, L:cx + cw]), 3),
    }
    # Vertical edge tiling ratio (transpose so horizontal ratio applies)
    def edge_ratio_v(strip: np.ndarray) -> float:
        return edge_ratio_h(np.ascontiguousarray(strip.transpose(1, 0, 2)))
    edge_ratios["leftVerticalTileRatio"] = round(edge_ratio_v(rgba[T:cy + ch, 0:L]), 3)
    edge_ratios["rightVerticalTileRatio"] = round(edge_ratio_v(rgba[T:cy + ch, W - R:W]), 3)

    # Stitch 4 previews on one sheet
    pw = max(r.shape[1] for r in renders) + 20
    ph_sum = sum(r.shape[0] + 24 for r in renders) + 10
    sheet = Image.new("RGBA", (pw * 2 + 20, max(ph_sum, (renders[1].shape[0] + 30) * 2 + 10)), (20, 21, 26, 255))
    positions = [(10, 10), (pw + 10, 10), (10, renders[0].shape[0] + 40), (pw + 10, renders[0].shape[0] + 40)]
    for idx, (r, pos) in enumerate(zip(renders, positions)):
        d = ImageDraw.Draw(sheet)
        d.text((pos[0], pos[1] - 14), f"{targets[idx][0]}x{targets[idx][1]} -> rendered {r.shape[1]}x{r.shape[0]}", fill=(230, 232, 240, 255))
        sheet.paste(Image.fromarray(r, "RGBA"), pos)
    preview_path = out_dir / "nine_slice_preview.png"
    sheet.save(preview_path)

    params = {
        "sourcePanel": [int(W), int(H)],
        "centerRect": {"x": cx, "y": cy, "w": cw, "h": h_int(ch)},
        "unity": {"borderOrder": "L,B,R,T", "border": [L, B, R, T], "spriteMeshType": "Full Rect", "textureFilter": "Point"},
        "godot": {
            "patch_margin_left": L, "patch_margin_right": R, "patch_margin_top": T, "patch_margin_bottom": B,
            "texture_margin_left": L, "texture_margin_right": R, "texture_margin_top": T, "texture_margin_bottom": B,
        },
        "asepriteSliceCenter": {"x": L, "y": T, "w": cw, "h": ch},
        "cornerIntegrityVerified": corners_ok,
        "edgeTileRatios": edge_ratios,
        "piecesDir": str(out_dir),
        "preview": str(preview_path.resolve()),
        "paramsFile": str((out_dir / "nine_slice.json").resolve()),
    }
    (out_dir / "nine_slice.json").write_text(json.dumps(params, indent=2), encoding="utf-8")
    print(json.dumps({"ok": corners_ok, **params}, ensure_ascii=False, indent=2))
    if not corners_ok:
        sys.exit(2)


def h_int(v: int) -> int:
    return int(v)


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="pixel_pipeline.py", description="Deterministic pixel asset slicing, packing, autotile and component tools")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("slice", help="Slice sprite sheet into cell PNGs + manifest.json")
    p.add_argument("input")
    p.add_argument("--cell", required=True, help="Cell size WxH, e.g. 32x32")
    p.add_argument("--margin", type=int, default=0)
    p.add_argument("--spacing", type=int, default=0)
    p.add_argument("--trim", action="store_true")
    p.add_argument("--out", default="sliced")
    p.add_argument("--name", default="frame_{i:03d}", help="Python format pattern with {i},{col},{row},{x},{y}")
    p.add_argument("--allow-partial", action="store_true")
    p.set_defaults(fn=cmd_slice)

    p = sub.add_parser("pack", help="Pack PNGs into lossless atlas + TexturePacker JSON (self-verified)")
    p.add_argument("inputs", nargs="+", help="PNG files, directories, or glob patterns")
    p.add_argument("--out", required=True)
    p.add_argument("--layout", default="maxrects", choices=["rows", "columns", "maxrects"])
    p.add_argument("--columns", type=int, default=None)
    p.add_argument("--padding", type=int, default=2)
    p.add_argument("--extrude", dest="extrude_px", type=int, default=0, help="Extrude edge pixels by N px (non-animated tile atlases only)")
    p.add_argument("--max-w", type=int, default=None)
    p.add_argument("--json-format", default="hash", choices=["hash", "array"])
    p.add_argument("--pot", action="store_true")
    p.add_argument("--manifest", default=None, help="Optional source manifest.json carrying frameTags")
    p.add_argument("--manifest-out", default=None)
    p.set_defaults(fn=cmd_pack)

    p = sub.add_parser("anim-check", help="Cross-frame palette drift, churn, foot drift & filmstrip/diff sheets")
    p.add_argument("input")
    p.add_argument("--cols", type=int, default=1)
    p.add_argument("--cell-w", type=int, default=None)
    p.add_argument("--cell-h", type=int, default=None)
    p.add_argument("--durations", default=None)
    p.add_argument("--churn-max", type=float, default=0.45)
    p.add_argument("--foot-drift-max", type=int, default=2)
    p.add_argument("--out-dir", default=None)
    p.add_argument("--strict", action="store_true")
    p.set_defaults(fn=cmd_anim_check)

    p = sub.add_parser("autotile", help="Validate & build Blob47 or Wang16 autotile atlas, lookup JSON, Tiled .tsj and test scenes")
    p.add_argument("tiles", help="Input directory of tile PNGs or a spritesheet PNG ordered by ascending canonical mask")
    p.add_argument("--mode", default="blob47", choices=["blob47", "wang16"])
    p.add_argument("--tile", required=True, help="Tile size WxH, e.g. 16x16")
    p.add_argument("--numbering", default="auto", choices=["auto", "ordinal", "mask"])
    p.add_argument("--one-based", action="store_true", help="File numbers 1..47 are ordinal indices (1-based)")
    p.add_argument("--map-json", default=None, help="Explicit JSON map {mask: filename.png} relative to tiles dir")
    p.add_argument("--allow-duplicates", action="store_true")
    p.add_argument("--out-dir", required=True)
    p.set_defaults(fn=cmd_autotile)

    p = sub.add_parser("seam-check", help="Seamless tile diagnostic (seam jump ratio vs interior jumps, gradient, 50-percent cross view)")
    p.add_argument("tile")
    p.add_argument("--grid", type=int, default=4)
    p.add_argument("--scale", type=int, default=2)
    p.add_argument("--ratio-max", type=float, default=1.5)
    p.add_argument("--strict", action="store_true")
    p.add_argument("--out", default=None)
    p.set_defaults(fn=cmd_seam_check)

    p = sub.add_parser("slice-9", help="Slice 9-slice panel, verify unstretched corners & edge tiling, emit Unity/Godot params")
    p.add_argument("panel")
    p.add_argument("--center", required=True, help="Inner rect x,y,w,h relative to panel top-left, e.g. 4,4,8,8")
    p.add_argument("--out-dir", default=None)
    p.set_defaults(fn=cmd_slice_9)
    return ap


def main() -> int:
    ap = build_parser()
    args = ap.parse_args()
    try:
        args.fn(args)
    except SystemExit:
        raise
    except Exception as e:
        print(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
