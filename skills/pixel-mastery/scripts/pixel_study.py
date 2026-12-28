# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow>=10", "numpy>=1.26"]
# ///
"""Reverse-engineer a reference pixel artwork into a machine-readable style-profile.json.

Usage:
  uv run pixel_study.py ref.png [--name my-style] [--palette-size 16] [--strip-checker]
      [--scale auto|N] [--save] [--out DIR]

Produces style-profile.json (directly usable via `pixel_audit.py --spec style-profile.json`
or `--substyle <name>` after `--save`), palette .hex/.gpl, and study_sheet.png.
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import numpy as np
from PIL import Image, ImageDraw

from pixel_common import (
    LEARNED_DIR, boundary_distance, on_background, rgb_to_hex, rgb_to_hsv, rgb_to_oklab,
    rgb_to_oklch, save_gpl, save_hex, same_color_clusters, unwrap_hues,
)
from pixel_palette import analyze_ramps, extract_medoid_palette


def detect_native_scale(rgba: np.ndarray, scale_arg: str) -> tuple[int, str, dict]:
    h, w = rgba.shape[:2]
    if scale_arg != "auto":
        s = int(scale_arg)
        if s < 1:
            raise ValueError("--scale must be >=1 or auto")
        return s, "explicit", {"requested": s}
    # Transition positions along rows and columns (alpha or color change)
    packed = rgba[..., 0].astype(np.int64) << 24 | rgba[..., 1].astype(np.int64) << 16 | rgba[..., 2].astype(np.int64) << 8 | rgba[..., 3].astype(np.int64)
    tx = []
    for y in range(0, h, max(1, h // 64)):
        diff = np.nonzero(packed[y, 1:] != packed[y, :-1])[0] + 1
        tx.extend(diff.tolist())
    ty = []
    for x in range(0, w, max(1, w // 64)):
        diff = np.nonzero(packed[1:, x] != packed[:-1, x])[0] + 1
        ty.extend(diff.tolist())
    info = {}
    # 1. Exact integer-block test for k = 2..16
    for k in range(16, 1, -1):
        if w % k != 0 or h % k != 0:
            continue
        # Verify kxk block uniformity and transition alignment
        align_x = np.mean([t % k == 0 for t in tx]) if tx else 1.0
        align_y = np.mean([t % k == 0 for t in ty]) if ty else 1.0
        if align_x < 0.97 or align_y < 0.97:
            continue
        # Block exactness
        blocks_h, blocks_w = h // k, w // k
        reshaped = rgba[:blocks_h * k, :blocks_w * k].reshape(blocks_h, k, blocks_w, k, 4)
        # Sample check
        sample = reshaped[::max(1, blocks_h // 32), ::max(1, blocks_w // 32)]
        uniform = np.all(np.all(sample == sample[:, :1, :, :1, :], axis=-1), axis=(-1, -2))
        exactness = float(uniform.mean())
        info[f"scale_{k}"] = {"transitionAlign": round(align_x, 4), "blockExactness": round(exactness, 4)}
        if exactness >= 0.98 and k > 1:
            return k, "exact", info
    # 2. Run length median heuristic (if lots of runs are multiples of small base)
    run_lengths = []
    for y in range(0, h, max(1, h // 48)):
        rl = 1
        for x in range(1, w):
            if packed[y, x] == packed[y, x - 1]:
                rl += 1
            else:
                run_lengths.append(rl)
                rl = 1
        run_lengths.append(rl)
    if run_lengths:
        arr = np.array(run_lengths)
        # Check whether a candidate pitch p explains run lengths as multiples (with staircase +/-1 allowed)
        best_p = 1
        best_score = -1.0
        for p in (2, 3, 4):
            ratio = arr / p
            frac_off = np.abs(ratio - np.round(ratio))
            score = float(np.mean(frac_off <= 0.12))
            info[f"pitch_{p}_fit"] = round(score, 3)
            if score >= 0.85 and score > best_score:
                best_score = score
                best_p = p
        if best_p > 1:
            # Run test passed only partially -> low confidence; report estimated
            return best_p, "estimated", info
    return 1, "native-1x", info


def block_mode_downsample(rgba: np.ndarray, scale: int) -> np.ndarray:
    """Downsample kx by mode vote per kxk block (never mean blur)."""
    h, w = rgba.shape[:2]
    nh, nw = h // scale, w // scale
    out = np.zeros((nh, nw, 4), dtype=np.uint8)
    for by in range(nh):
        for bx in range(nw):
            sub = rgba[by * scale:(by + 1) * scale, bx * scale:(bx + 1) * scale].reshape(-1, 4)
            u, c = np.unique(sub, axis=0, return_counts=True)
            out[by, bx] = u[int(np.argmax(c))]
    return out


def estimate_light_and_outline(rgba: np.ndarray) -> dict:
    op = rgba[..., 3] >= 128
    n_op = int(op.sum())
    h, w = rgba.shape[:2]
    if n_op < 10:
        return {"lightDirection": "top-left", "lightConfidence": 0.0, "outlineStyle": "none", "darkEdgeRatio": 0}
    L_img = np.zeros((h, w), dtype=np.float64)
    L_img[op] = rgb_to_oklab(rgba[op][:, :3])[:, 0]
    hi = L_img >= np.percentile(L_img[op], 80)
    lo = L_img <= np.percentile(L_img[op], 25)
    cx, cy = np.mean(np.nonzero(op)[1]), np.mean(np.nonzero(op)[0])
    hx, hy = np.mean(np.nonzero(hi & op)[1]), np.mean(np.nonzero(hi & op)[0])
    lx, ly = np.mean(np.nonzero(lo & op)[1]), np.mean(np.nonzero(lo & op)[0])
    vx, vy = (hx + lx) / 2 - cx + (hx - lx) * 0.0, 0.0
    # Use high-low centroid vector for direction, separate sign per axis
    dx_hl, dy_hl = hx - lx, hy - ly
    norm = math.hypot(dx_hl, dy_hl)
    candidates = {
        "top-left": (-1, -1), "top-right": (1, -1), "top": (0, -1),
        "bottom-left": (-1, 1), "bottom-right": (1, 1), "left": (-1, 0), "right": (1, 0),
    }
    best_name, best_cos = "top-left", -2.0
    for name, (vx_c, vy_c) in candidates.items():
        c = (dx_hl * vx_c + dy_hl * vy_c) / (norm * math.hypot(vx_c, vy_c)) if norm > 1e-6 else 0.0
        if c > best_cos:
            best_cos, best_name = c, name
    # Outline detection: perimeter pixels darker than inner neighbors
    perim = (boundary_distance(op) == 1) & op
    dark_l = float(np.percentile(L_img[op], 20))
    dark_ratio = float(np.mean(L_img[perim] <= dark_l + 0.04)) if perim.sum() else 0.0
    # Compare outline pixel L with inward neighbor L (distance 2)
    inner_ring = (boundary_distance(op) == 2) & op
    diff_ratio = 0.0
    if perim.sum() and inner_ring.sum():
        # Fraction of perimeter pixels adjacent to a brighter pixel by >= 0.08 L
        brighter_adj = 0
        pcount = 0
        ys, xs = np.nonzero(perim)
        for y, x in zip(ys.tolist(), xs.tolist()):
            pcount += 1
            for dy in (-1, 0, 1):
                for dx_ in (-1, 0, 1):
                    ny, nx = y + dy, x + dx_
                    if 0 <= ny < h and 0 <= nx < w and op[ny, nx] and L_img[ny, nx] - L_img[y, x] > 0.07:
                        brighter_adj += 1
                        break
        diff_ratio = brighter_adj / max(1, pcount)
    if dark_ratio < 0.30 or diff_ratio < 0.35:
        o_style = "none"
    elif dark_ratio > 0.78 and diff_ratio > 0.65:
        o_style = "full-dark"
    else:
        o_style = "selout"
    return {
        "lightDirection": best_name, "lightConfidence": round(max(0.0, best_cos), 3),
        "outlineStyle": o_style, "darkEdgeRatio": round(dark_ratio, 3),
    }


def build_study_sheet(orig: np.ndarray, logical: np.ndarray, scale: int, pal: list[str],
                      profile: dict, out_path: Path) -> str:
    pw, ph = logical.shape[1], logical.shape[0]
    s = max(2, min(10, 256 // max(1, max(pw, ph))))
    lw, lh = pw * s, ph * s
    op = logical[..., 3] >= 128
    L = np.zeros((ph, pw), dtype=np.float64)
    L[op] = rgb_to_oklab(logical[op][:, :3])[:, 0]
    sil = np.zeros_like(logical)
    sil[op] = [24, 24, 32, 255]
    sil[~op] = on_background(logical)[~op]
    notan = on_background(logical).copy()
    notan[:] = [20, 22, 28, 255]
    notan[op & (L >= 0.35) & (L < 0.7)] = [138, 142, 150, 255]
    notan[op & (L >= 0.7)] = [242, 242, 236, 255]
    notan[~op] = on_background(logical)[~op]

    header = 20
    sw = max(lw, len(pal) * 34)
    canvas = Image.new("RGBA", (lw * 3 + 40, lh + header + 110 + 30), (18, 19, 24, 255))
    d = ImageDraw.Draw(canvas)
    panels = [
        (on_background(orig), f"Original ({orig.shape[1]}x{orig.shape[0]}, scale x{scale})"),
        (sil, f"Silhouette -> 1x {pw}x{ph}"),
        (notan, "Notan 3-value"),
    ]
    for i, (arr, lbl) in enumerate(panels):
        im = Image.fromarray(arr, "RGBA")
        r_fit = min(lw / max(1, im.width), lh / max(1, im.height))
        im = im.resize((max(1, int(im.width * r_fit)), max(1, int(im.height * r_fit))), Image.Resampling.NEAREST)
        x = 10 + i * (lw + 10)
        canvas.paste(im, (x + (lw - im.width) // 2, header + (lh - im.height) // 2))
        d.text((x + 2, 4), lbl, fill=(230, 232, 240, 255))
    # Palette chips
    y_pal = lh + header + 10
    d.text((10, y_pal - 14), f"Palette ({len(pal)} colors, OKLab L sorted)", fill=(230, 232, 240, 255))
    for i, hx in enumerate(pal):
        r, g, b = int(hx[1:3], 16), int(hx[3:5], 16), int(hx[5:7], 16)
        x0 = 10 + i * 34
        d.rectangle([x0, y_pal, x0 + 30, y_pal + 42], fill=(r, g, b, 255), outline=(80, 80, 90, 255))
        d.text((x0, y_pal + 46), str(i), fill=(200, 200, 210, 255))
    d.text((10, y_pal + 66),
           f"outline={profile.get('outline')}  light={profile.get('light')}  AA={profile.get('aa')}  dither={profile.get('dither')}  orphan8={profile.get('measured', {}).get('orphan8Ratio')}",
           fill=(210, 214, 224, 255))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path)
    return str(out_path.resolve())


def run_study(args) -> dict:
    im = Image.open(args.input).convert("RGBA")
    orig = np.array(im, dtype=np.uint8)
    if args.strip_checker:
        # Remove checkerboard background by border-color keying (2 most common border colors)
        border = np.concatenate([orig[0, :, :3], orig[-1, :, :3], orig[:, 0, :3], orig[:, -1, :3]], axis=0)
        u, c = np.unique(border, axis=0, return_counts=True)
        top2 = u[np.argsort(-c)[:2]]
        kill = np.zeros(orig.shape[:2], dtype=bool)
        for col in top2:
            kill |= np.all(np.abs(orig[:, :, :3].astype(int) - col.astype(int)) <= 16, axis=-1)
        orig[kill] = [0, 0, 0, 0]

    scale, conf, scale_info = detect_native_scale(orig, args.scale)
    if scale > 1:
        if orig.shape[0] % scale or orig.shape[1] % scale:
            # Pad to multiple of scale if small remainder, else report
            nh = (orig.shape[0] // scale) * scale
            nw = (orig.shape[1] // scale) * scale
            orig_crop = orig[:nh, :nw]
        else:
            orig_crop = orig
        logical = block_mode_downsample(orig_crop, scale)
    else:
        logical = orig

    op = logical[..., 3] >= 128
    pal = extract_medoid_palette(logical[op][:, :3], min(args.palette_size, max(2, int(len(np.unique(logical[op][:, :3], axis=0))))), 0)
    pal_arr = np.array([[int(h[1:3], 16), int(h[3:5], 16), int(h[5:7], 16)] for h in pal], dtype=np.uint8)
    pal_L = rgb_to_oklab(pal_arr)[:, 0]

    # Palette snap for clean structural measurement (ignore tiny AA pixels when measuring clusters if they are minor)
    # Measure directly on logical colors and on palette-snapped view
    labels8, sizes8, _, _ = same_color_clusters(logical, 8)
    orphan8 = int(np.sum(np.array(sizes8) == 1))
    orphan8_ratio = orphan8 / max(1, int(op.sum()))
    cl_median = float(np.median(sizes8)) if sizes8 else 1.0
    small_ratio = float(np.mean(np.array(sizes8) <= 2)) if sizes8 else 0.0

    # Dither
    op255 = logical[..., 3] == 255
    h, w = op.shape
    if h >= 2 and w >= 2:
        c00, c01, c10, c11 = logical[:-1, :-1], logical[:-1, 1:], logical[1:, :-1], logical[1:, 1:]
        chk = op255[:-1, :-1] & op255[:-1, 1:] & op255[1:, :-1] & op255[1:, 1:] & np.all(c00 == c11, -1) & np.all(c01 == c10, -1) & ~np.all(c00 == c01, -1)
        patch_cnt = 0
        for ty in range(0, h - 1, 8):
            for tx in range(0, w - 1, 8):
                sub = chk[ty:min(ty + 7, chk.shape[0]), tx:min(tx + 7, chk.shape[1])]
                if sub.size and sub.mean() > 0.4:
                    patch_cnt += 1
        dither_patch_ratio = (patch_cnt * 64) / max(1, int(op.sum()))
    else:
        dither_patch_ratio = 0.0

    # AA estimate: bridge pixels between two different L neighbors
    from pixel_audit import run_spatial_checks
    base_spec = {"outline": "any", "aa": "internal-selective"}
    sp_checks, _ = run_spatial_checks(logical, base_spec, None, set())
    aa_ratio = sp_checks["edges"]["details"]["aaBridgeRatio"]
    pal_used = int(len(np.unique(logical[op][:, :3], axis=0)))
    # Color budget recommendation (P85 of what a clean version should hold)
    used_colors_rounded = max(2, int(math.ceil(pal_used)))
    max_colors_rec = max(args.palette_size, min(64, int(math.ceil(pal_used / 4.0)) * 4)) if pal_used > args.palette_size * 2 else max(args.palette_size, used_colors_rounded)
    outline_info = estimate_light_and_outline(logical)
    # Symmetry check
    flip = logical[:, ::-1]
    sym_score = float(np.mean(np.all(flip == logical, axis=-1)))

    slug = args.name or Path(args.input).stem.lower().replace(" ", "-")
    safe_slug = "".join(ch for ch in slug.lower() if ch.isalnum() or ch in "-_") or "learned-style"
    profile = {
        "id": safe_slug,
        "name": f"Learned: {Path(args.input).name}",
        "mode": "LEARNED",
        "sourceReference": str(Path(args.input).resolve()),
        "palette": "palette.hex",
        "paletteFile": "palette.hex",
        "paletteLock": False,
        "maxColors": max_colors_rec,
        "hardColorBudget": False,
        "semiAlphaAllowed": False,
        "hardAlpha": aa_ratio < 0.02,
        "outline": outline_info["outlineStyle"],
        "aa": "none" if aa_ratio < 0.015 else "internal-selective",
        "aaRatioMax": max(0.04, min(0.25, round(aa_ratio * 1.5, 3))),
        "dither": "heavy" if dither_patch_ratio > 0.25 else ("selective" if dither_patch_ratio > 0.06 else "none"),
        "ditherPatchMax": max(0.12, round(dither_patch_ratio * 1.4, 3)),
        "orphan8Warn": max(0.05, round(orphan8_ratio * 1.5 + 0.01, 3)),
        "orphan8Fail": max(0.10, round(orphan8_ratio * 2.5 + 0.05, 3)),
        "confettiWarn": 4,
        "confettiFailRatio": 0.05,
        "light": outline_info["lightDirection"],
        "minDynamicRange": max(0.20, round(sp_checks["value"]["details"].get("dynamicRangeL", 0.4) * 0.7, 3)),
        "scale": scale,
        "scaleConfidence": conf,
        "measured": {
            "nativeScale": scale, "scaleConfidence": conf, "scaleInfo": scale_info,
            "logicalSize": [int(pw) for pw in logical.shape[1::-1]],
            "sourceUniqueColors": int(len(np.unique(orig[orig[..., 3] >= 128][:, :3], axis=0))),
            "logicalUniqueColors": pal_used,
            "suggestedPaletteSize": len(pal), "suggestedMaxColors": max_colors_rec,
            "clusterMedianSize": cl_median, "smallClusterRatioLE2": round(small_ratio, 3),
            "orphan8Ratio": round(orphan8_ratio, 4), "aaBridgeRatio": aa_ratio,
            "ditherPatchRatio": round(dither_patch_ratio, 4),
            "symmetryScoreLR": round(sym_score, 3),
            **outline_info,
        },
        "rampAnalysis": analyze_ramps(pal),
        "hint": "从参考图逆向得到的风格契约（阈值已放宽到参考图实测值附近）。用 pixel_audit.py --spec <本文件> 检查新资产。",
    }

    out_dir = Path(args.out).resolve() if args.out else Path.cwd() / f"style_study_{safe_slug}"
    out_dir.mkdir(parents=True, exist_ok=True)
    prof_path = out_dir / "style-profile.json"
    prof_path.write_text(json.dumps(profile, ensure_ascii=False, indent=2), encoding="utf-8")
    hex_path = save_hex(out_dir / "palette.hex", pal)
    gpl_path = save_gpl(out_dir / "palette.gpl", pal, safe_slug)
    sheet_path = build_study_sheet(orig, logical, scale, pal, profile, out_dir / "study_sheet.png")
    logical_path = out_dir / "logical_1x.png"
    Image.fromarray(logical, "RGBA").save(logical_path)

    learned_dir = None
    if args.save:
        learned_dir = LEARNED_DIR / safe_slug
        learned_dir.mkdir(parents=True, exist_ok=True)
        (learned_dir / "style-profile.json").write_text(json.dumps(profile, ensure_ascii=False, indent=2), encoding="utf-8")
        save_hex(learned_dir / "palette.hex", pal)
        save_gpl(learned_dir / "palette.gpl", pal, safe_slug)
        Image.fromarray(logical, "RGBA").save(learned_dir / "logical_1x.png")
        index_path = LEARNED_DIR / "index.json"
        idx = json.loads(index_path.read_text(encoding="utf-8")) if index_path.is_file() else {"styles": []}
        styles = [s for s in idx.get("styles", []) if s.get("id") != safe_slug]
        styles.append({"id": safe_slug, "name": profile["name"], "source": str(Path(args.input).resolve()),
                       "profile": f"{safe_slug}/style-profile.json", "paletteSize": len(pal)})
        idx["styles"] = sorted(styles, key=lambda s: s["id"])
        index_path.write_text(json.dumps(idx, ensure_ascii=False, indent=2), encoding="utf-8")

    return {
        "ok": True, "name": safe_slug, "scale": scale, "scaleConfidence": conf,
        "logicalSize": [int(x) for x in logical.shape[1::-1]],
        "palette": pal, "profile": profile,
        "files": {"profile": str(prof_path), "hex": str(hex_path), "gpl": str(gpl_path), "sheet": sheet_path, "logical1x": str(logical_path.resolve())},
        "savedLearnedDir": str(learned_dir.resolve()) if learned_dir else None,
        "usage": f"uv run scripts/pixel_audit.py <new.png> --spec \"{prof_path}\"" + (f"  OR  --substyle {safe_slug}" if learned_dir else ""),
    }


def main() -> int:
    ap = argparse.ArgumentParser(prog="pixel_study.py", description="Reverse-engineer a reference image into a reusable style-profile.json")
    ap.add_argument("input", metavar="reference", help="Reference PNG image path")
    ap.add_argument("--name", default=None)
    ap.add_argument("--palette-size", type=int, default=16)
    ap.add_argument("--strip-checker", action="store_true")
    ap.add_argument("--scale", default="auto", help="auto or integer N")
    ap.add_argument("--save", action="store_true", help="Save into references/styles/learned/<slug>/ and update index.json")
    ap.add_argument("--out", default=None)
    args = ap.parse_args()
    try:
        res = run_study(args)
    except Exception as e:
        print(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False), file=sys.stderr)
        return 1
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
