# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow>=10", "numpy>=1.26"]
# ///
"""pixel-mastery 12-axis quantitative pixel-art auditor.

Usage:
  uv run pixel_audit.py sprite.png [--spec spec.json | --substyle snes-16bit]
      [--palette db32] [--max-colors 16] [--light top-left] [--sheet --cols 4 --cell-w 32 --cell-h 32]
      [--durations 300,100,100,100] [--keep-points x,y,...] [--strict]
      [--json-out report.json] [--report-dir dir]

Exit codes:
  0 = ran (or passed when --strict)
  1 = argument / IO error
  2 = --strict given and at least one check FAILed
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import numpy as np
from PIL import Image, ImageDraw

from pixel_common import (
    DEFAULT_AUDIT_SPEC, LIGHT_VECTORS, boundary_distance, build_effective_spec, color_ids,
    delta_e_ok, extract_frames, hex_list_to_array, load_palette, make_checker_bg, nearest_resize,
    on_background, pearson, rgb_to_hex, rgb_to_hsv, rgb_to_oklab, save_rgba, same_color_clusters,
)

SEV = {"INFO": 0, "PASS": 1, "WARN": 2, "FAIL": 3}


def worse(a: str, b: str) -> str:
    return a if SEV[a] >= SEV[b] else b


def check_obj(status: str, value, threshold, details: dict | None = None,
              sample_coords: list | None = None, hint: str = "") -> dict:
    return {
        "status": status,
        "value": value,
        "threshold": threshold,
        "details": details or {},
        "sampleCoords": (sample_coords or [])[:50],
        "hint": hint,
    }


def parse_keep_points(s: str | None) -> set[tuple[int, int]]:
    if not s:
        return set()
    nums = [int(float(x)) for x in s.replace(";", ",").split(",") if x.strip()]
    return {(nums[i], nums[i + 1]) for i in range(0, len(nums) - 1, 2)}


# ---------------------------------------------------------------------------
# Individual checks (single frame RGBA)
# ---------------------------------------------------------------------------

def run_spatial_checks(rgba: np.ndarray, spec: dict, palette_hex: list[str] | None,
                       keep_points: set[tuple[int, int]]) -> tuple[dict, dict]:
    h, w = rgba.shape[:2]
    op = rgba[..., 3] >= 128
    n_op = int(op.sum())
    checks: dict = {}
    aux: dict = {"opMask": op}

    # ---------------- 1. grid ----------------
    runs_h, runs_v, trans_x, trans_y = [], [], [], []
    for y in range(h):
        row = rgba[y]
        run_len = 1
        for x in range(1, w):
            if tuple(row[x]) == tuple(row[x - 1]):
                run_len += 1
            else:
                if op[y, x] and op[y, x - 1]:
                    runs_h.append(run_len)
                    trans_x.append(x)
                run_len = 1
    for x in range(w):
        col = rgba[:, x]
        run_len = 1
        for y in range(1, h):
            if tuple(col[y]) == tuple(col[y - 1]):
                run_len += 1
            else:
                if op[y, x] and op[y - 1, x]:
                    runs_v.append(run_len)
                    trans_y.append(y)
                run_len = 1
    all_trans = trans_x + trans_y
    tgcd = 0
    for t in all_trans:
        tgcd = math.gcd(tgcd, int(t))
    # Mixel detector: local 6x6 windows containing BOTH high 2x2-block uniformity and many 1px runs
    mixed_windows = 0
    total_windows = 0
    win_size = min(6, max(4, min(w, h) // 4))
    step = max(2, win_size // 2)
    for wy in range(0, max(1, h - win_size + 1), step):
        for wx in range(0, max(1, w - win_size + 1), step):
            sub = rgba[wy:wy + win_size, wx:wx + win_size]
            sub_op = op[wy:wy + win_size, wx:wx + win_size]
            if sub_op.mean() < 0.85 or win_size < 4:
                continue
            total_windows += 1
            # 2x2 uniformity among interior 2x2 windows
            u2 = 0
            for yy in range(sub.shape[0] - 1):
                for xx in range(sub.shape[1] - 1):
                    b = sub[yy:yy + 2, xx:xx + 2]
                    if np.array_equal(b[0, 0], b[0, 1]) and np.array_equal(b[0, 0], b[1, 0]) and np.array_equal(b[0, 0], b[1, 1]):
                        u2 += 1
            u2_ratio = u2 / max(1, (sub.shape[0] - 1) * (sub.shape[1] - 1))
            # 1px run ratio among horizontal runs in subwindow
            r1 = 0
            rtot = 0
            for yy in range(sub.shape[0]):
                rl = 1
                for xx in range(1, sub.shape[1]):
                    if np.array_equal(sub[yy, xx], sub[yy, xx - 1]):
                        rl += 1
                    else:
                        rtot += 1
                        if rl == 1:
                            r1 += 1
                        rl = 1
                rtot += 1
                if rl == 1:
                    r1 += 1
            r1_ratio = r1 / max(1, rtot)
            if u2_ratio > 0.42 and r1_ratio > 0.34:
                mixed_windows += 1
    mixel_ratio = mixed_windows / max(1, total_windows)
    mixed_scale = mixel_ratio > 0.22 and total_windows >= 4
    grid_status = "INFO" if tgcd >= 2 else "PASS"
    grid_details = {
        "transitionGCD": tgcd, "suspectedIntegerScale": tgcd if tgcd >= 2 else 1,
        "medianRunLengthH": float(np.median(runs_h)) if runs_h else 0,
        "medianRunLengthV": float(np.median(runs_v)) if runs_v else 0,
        "mixelWindowRatio": round(mixel_ratio, 4), "mixelsSuspected": mixed_scale,
    }
    checks["grid"] = check_obj(
        grid_status, grid_details,
        {"mixelWindowRatio": 0.22}, grid_details,
        hint=(f"检测到整体约 {tgcd} 倍整数放大。若审计目标是 1× 像素本体，请用块众数降采样还原（pixel_study.py --scale）后再审。" if tgcd >= 2 else ""),
    )

    # ---------------- 2. palette ----------------
    op_rgb = rgba[op][:, :3]
    uniq, counts = np.unique(op_rgb, axis=0, return_counts=True) if n_op else (np.zeros((0, 3), np.uint8), np.zeros(0))
    used_colors = int(len(uniq))
    max_colors = int(spec.get("maxColors") or 16)
    palette_lock = bool(spec.get("paletteLock", False))
    off_ratio = 0.0
    off_count = 0
    off_coords: list = []
    off_unique_rgb = np.zeros((0, 3), dtype=np.uint8)
    if palette_hex:
        pal_arr = hex_list_to_array(palette_hex)
        pal_lab = rgb_to_oklab(pal_arr)
        if used_colors:
            u_lab = rgb_to_oklab(uniq)
            d2 = ((u_lab[:, None, :] - pal_lab[None, :, :]) ** 2).sum(-1)
            nearest_idx = np.argmin(d2, axis=1)
            min_dist = np.sqrt(np.min(d2, axis=1))
            is_off_u = min_dist > 0.004
            off_unique_rgb = uniq[is_off_u]
            off_unique_set = {tuple(int(v) for v in row) for row in off_unique_rgb}
            off_mask = np.zeros((h, w), dtype=bool)
            for row_c in off_unique_rgb:
                off_mask |= np.all(rgba[:, :, :3] == row_c, axis=-1) & op
            off_count = int(off_mask.sum())
            off_ratio = off_count / max(1, n_op)
            ys, xs = np.nonzero(off_mask)
            off_coords = [[int(x), int(y)] for y, x in zip(ys[:200].tolist(), xs[:200].tolist())]
    near_dup_pairs = 0
    near_dup_colors = set()
    dup_de = float(spec.get("dupDeltaE", 0.02))
    if used_colors > 1 and used_colors <= 256:
        u_lab = rgb_to_oklab(uniq)
        dd = np.sqrt(np.maximum(0.0, ((u_lab[:, None, :] - u_lab[None, :, :]) ** 2).sum(-1)))
        ii, jj = np.where(np.triu(dd < dup_de, 1))
        near_dup_pairs = len(ii)
        near_dup_colors = set(ii.tolist()) | set(jj.tolist())
    budget_exceeded = used_colors > max_colors
    hard_budget = bool(spec.get("hardColorBudget", False))
    pal_fail = palette_lock and off_ratio > 0.0
    pal_warn = (not pal_fail) and (off_ratio > 0.10 or budget_exceeded or len(near_dup_colors) > max(2, used_colors * 0.15))
    pal_status = "FAIL" if pal_fail else ("WARN" if pal_warn else "PASS")
    rare_cutoff_px = max(2, int(0.004 * n_op))
    top8_cov = float(np.sort(counts)[::-1][:8].sum() / max(1, n_op)) if used_colors else 0.0
    pal_details = {
        "usedColors": used_colors, "maxColors": max_colors, "budgetExceeded": budget_exceeded,
        "hardColorBudget": hard_budget, "offPalettePixels": off_count,
        "offPaletteRatio": round(off_ratio, 4), "offPaletteUniqueColors": int(len(off_unique_rgb)),
        "paletteLock": palette_lock, "nearDupPairs": near_dup_pairs, "dupDeltaE": dup_de,
        "rareColorThresholdPixels": rare_cutoff_px, "rareColorCount": int(np.sum(counts <= rare_cutoff_px)),
        "top8ColorCoverage": round(top8_cov, 4),
        "topColors": [{"hex": rgb_to_hex(uniq[i]), "pixels": int(counts[i])} for i in np.argsort(-counts)[:16]],
    }
    if hard_budget and budget_exceeded:
        pal_status = "FAIL" if palette_lock else worse(pal_status, "WARN")
    checks["palette"] = check_obj(
        pal_status, {"usedColors": used_colors, "offPaletteRatio": round(off_ratio, 4)},
        {"maxColors": max_colors, "offPaletteRatio": 0 if palette_lock else None},
        pal_details, off_coords[:50],
        hint=("存在色板外颜色。用 pixel_palette.py snap --palette <板> --clean-orphans 量化对齐。" if pal_fail else
              (f"色数 {used_colors} 超预算 {max_colors}。合并 ΔE 相近色阶，遵循最小色带阶数。" if budget_exceeded else "")),
    )
    aux["uniq"] = uniq
    aux["counts"] = counts

    # ---------------- 3. alpha ----------------
    semi = (rgba[..., 3] > 0) & (rgba[..., 3] < 255)
    semi_count = int(semi.sum())
    semi_ratio = semi_count / max(1, h * w)
    # White/grey fringe halo near silhouette edge
    halo_coords = []
    from pixel_common import boundary_distance
    dist_b = boundary_distance(op)
    op_hsv = rgb_to_hsv(rgba[:, :, :3])
    for y in range(1, h - 1):
        for x in range(1, w - 1):
            if dist_b[y, x] != 1:
                continue
            # interior sample at 3px inward via nearest interior neighbor
            best_l = None
            for dy, dx in ((0, 2), (0, -2), (2, 0), (-2, 0), (1, 1), (-1, -1), (1, -1), (-1, 1)):
                ny, nx = y + 3 * dy if abs(dy) == 1 and abs(dx) == 1 else y + dy, x + 3 * dx if abs(dy) == 1 and abs(dx) == 1 else x + dx
                if 0 <= ny < h and 0 <= nx < w and dist_b[ny, nx] >= 3:
                    best_l = rgb_to_oklab(rgba[ny, nx, :3])[0]
                    break
            if best_l is not None and op_hsv[y, x, 1] < 0.12:
                Lp = rgb_to_oklab(rgba[y, x, :3])[0]
                if Lp - best_l > 0.22:
                    halo_coords.append([x, y])
    semi_allowed = bool(spec.get("semiAlphaAllowed", False))
    hard_alpha = bool(spec.get("hardAlpha", True)) and not semi_allowed
    alpha_status = "FAIL" if (semi_count > 0 and hard_alpha) else ("WARN" if (semi_count > 0 or len(halo_coords) > 4) else "PASS")
    alpha_details = {"semiAlphaPixels": semi_count, "semiAlphaRatio": round(semi_ratio, 5), "haloCandidateCount": len(halo_coords)}
    ys, xs = np.nonzero(semi)
    alpha_coords = [[int(x), int(y)] for y, x in zip(ys[:40].tolist(), xs[:40].tolist())] or halo_coords
    checks["alpha"] = check_obj(
        alpha_status, round(semi_ratio, 5), {"semiAlphaRatio": 0 if hard_alpha else "allowed"},
        alpha_details, alpha_coords,
        hint="存在半透明像素（导出透明背景会产生黑边/灰边）。用 pixel_palette.py snap 默认硬化 alpha。" if semi_count and hard_alpha else "",
    )

    # ---------------- 4. clusters ----------------
    labels8, sizes8, members8, colors8 = same_color_clusters(rgba, 8)
    orphan8_mask = np.zeros((h, w), dtype=bool)
    for s, pts in zip(sizes8, members8):
        if s == 1:
            y, x = pts[0]
            orphan8_mask[y, x] = True
    orphan8_count = int(orphan8_mask.sum())
    orphan8_ratio = orphan8_count / max(1, n_op)

    uniq_l_sorted = []
    if used_colors:
        u_lab = rgb_to_oklab(uniq)
        sorted_l = np.sort(u_lab[:, 0])
        bright_cutoff = float(np.percentile(sorted_l, 85)) if len(sorted_l) >= 8 else float(np.max(sorted_l) - 0.08)
    else:
        bright_cutoff = 0.85
    confetti_coords = []
    for s, pts in zip(sizes8, members8):
        if s > 2:
            continue
        y0, x0 = pts[0]
        c_lab = rgb_to_oklab(rgba[y0, x0, :3])[0]
        if c_lab >= bright_cutoff:
            continue  # bright highlight sparkle exemption
        if any((xx, yy) in keep_points for (yy, xx) in pts):
            continue
        opaque_nbrs = set()
        counts_nb: Counter = Counter()
        for cy, cx in pts:
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    if dy == 0 and dx == 0:
                        continue
                    ny, nx = cy + dy, cx + dx
                    if 0 <= ny < h and 0 <= nx < w and op[ny, nx]:
                        opaque_nbrs.add((ny, nx))
                        key = tuple(int(v) for v in rgba[ny, nx, :3])
                        counts_nb[key] += 1
        if len(opaque_nbrs) >= 7 and counts_nb:
            dom_rgb, dom_n = counts_nb.most_common(1)[0]
            min_dom = int(spec.get("confettiDomMinNeighbors", 4))
            if dom_n >= min_dom:
                for yy, xx in pts:
                    confetti_coords.append([xx, yy])
    confetti_coords = sorted({(x, y) for x, y in confetti_coords})
    confetti_list = [[x, y] for x, y in confetti_coords]
    confetti_count = len(confetti_list)
    confetti_ratio = confetti_count / max(1, n_op)
    o_warn = float(spec.get("orphan8Warn", 0.05))
    o_fail = float(spec.get("orphan8Fail", 0.10))
    c_warn_n = int(spec.get("confettiWarn", 3))
    c_fail_r = float(spec.get("confettiFailRatio", 0.04))
    cl_fail = orphan8_ratio > o_fail or confetti_ratio > c_fail_r
    cl_warn = (not cl_fail) and (orphan8_ratio > o_warn or confetti_count > max(c_warn_n, int(n_op * 0.004)))
    cl_status = "FAIL" if cl_fail else ("WARN" if cl_warn else "PASS")
    sizes_arr = np.array(sizes8) if sizes8 else np.array([0])
    cl_details = {
        "clusterCount8": len(sizes8), "clusterMedianSize": float(np.median(sizes_arr)),
        "size1Clusters": int(np.sum(sizes_arr == 1)), "size2Clusters": int(np.sum(sizes_arr == 2)),
        "clustersLE4": int(np.sum(sizes_arr <= 4)), "clustersGE5": int(np.sum(sizes_arr >= 5)),
        "orphan8Count": orphan8_count, "orphan8Ratio": round(orphan8_ratio, 4),
        "confettiCount": confetti_count, "confettiRatio": round(confetti_ratio, 4),
    }
    sample_c = confetti_list if confetti_list else [[x, y] for y, x in np.argwhere(orphan8_mask)[:50].tolist()]
    sample_c = [[int(p[0]), int(p[1])] for p in sample_c[:50]]
    checks["clusters"] = check_obj(
        cl_status, {"orphan8Ratio": round(orphan8_ratio, 4), "confettiCount": confetti_count},
        {"orphan8Warn": o_warn, "orphan8Fail": o_fail, "confettiFailRatio": c_fail_r},
        cl_details, sample_c,
        hint="孤点/包埋彩纸屑超标。清理纪律：用周围邻域众数色回填（pixel_palette.py snap --clean-orphans），绝不挖透明洞，保留高光豁免。" if cl_status != "PASS" else "",
    )
    aux["orphan8Mask"] = orphan8_mask
    aux["confettiCoords"] = confetti_list

    # ---------------- 5. value ----------------
    min_b_dl = float(spec.get("minBoundaryDeltaL", 0.08))
    low_b_max = float(spec.get("lowContrastBoundaryMax", 0.35))
    low_b_coords: list = []
    if n_op:
        L_vals = rgb_to_oklab(op_rgb)[:, 0]
        p5, p95 = float(np.percentile(L_vals, 5)), float(np.percentile(L_vals, 95))
        dyn = p95 - p5
        dark_r = float(np.mean(L_vals < 0.35))
        mid_r = float(np.mean((L_vals >= 0.35) & (L_vals <= 0.70)))
        hi_r = float(np.mean(L_vals > 0.70))
        mid_mud = mid_r > float(spec.get("midtoneMudRatio", 0.85)) and dark_r < 0.05
        min_dyn = float(spec.get("minDynamicRange", 0.28))

        # Isoluminant hue soup: adjacent opaque pixels with different RGB but near-identical OKLab L.
        # p95-p5 alone can be fooled by 1% highlight sparkle while large color fields share L.
        L_img = np.zeros((h, w), dtype=np.float64)
        L_img[op] = L_vals
        boundary_pairs = 0
        low_b_pairs = 0
        low_b_mask = np.zeros((h, w), dtype=bool)
        for dy, dx in ((0, 1), (1, 0)):
            ys0, xs0 = (slice(0, h), slice(0, w - 1)) if dx else (slice(0, h - 1), slice(0, w))
            ys1, xs1 = (slice(0, h), slice(1, w)) if dx else (slice(1, h), slice(0, w))
            both = op[ys0, xs0] & op[ys1, xs1]
            diff_c = np.any(rgba[ys0, xs0, :3] != rgba[ys1, xs1, :3], axis=-1)
            pair = both & diff_c
            low_pair = pair & (np.abs(L_img[ys0, xs0] - L_img[ys1, xs1]) < min_b_dl)
            boundary_pairs += int(pair.sum())
            low_b_pairs += int(low_pair.sum())
            low_b_mask[ys0, xs0] |= low_pair
        low_b_ratio = low_b_pairs / max(1, boundary_pairs)
        low_b_bad = low_b_ratio > low_b_max and boundary_pairs >= 20
        if low_b_bad:
            ys_l, xs_l = np.nonzero(low_b_mask)
            low_b_coords = [[int(x), int(y)] for y, x in zip(ys_l[:50].tolist(), xs_l[:50].tolist())]
        val_warn = dyn < min_dyn or mid_mud or low_b_bad
        val_details = {
            "p5L": round(p5, 4), "p95L": round(p95, 4), "dynamicRangeL": round(dyn, 4),
            "darkRatio": round(dark_r, 3), "midtoneRatio": round(mid_r, 3), "highlightRatio": round(hi_r, 3),
            "midtoneMud": mid_mud, "meanL": round(float(np.mean(L_vals)), 4),
            "boundaryPairs": boundary_pairs, "lowContrastBoundaryPairs": low_b_pairs,
            "lowContrastBoundaryRatio": round(low_b_ratio, 4), "minBoundaryDeltaL": min_b_dl,
        }
    else:
        dyn = 0.0
        val_warn = False
        val_details = {"empty": True}
    if val_warn:
        reasons = []
        if val_details.get("dynamicRangeL", 1.0) < min_dyn:
            reasons.append("明度动态范围过窄")
        if val_details.get("midtoneMud"):
            reasons.append("中间调泥潭")
        if low_b_coords:
            reasons.append(f"等明度异色边界占比 {val_details['lowContrastBoundaryRatio']} 超 {low_b_max}（色相堆叠但明度未分层）")
        val_hint = "；".join(reasons) + "。拉大光/影族差距、拉开相邻色块 OKLab ΔL（≥0.08）并用灰度/Notan 图复检。"
    else:
        val_hint = ""
    checks["value"] = check_obj(
        "WARN" if val_warn else "PASS", round(dyn, 4),
        {"minDynamicRange": spec.get("minDynamicRange", 0.28), "lowContrastBoundaryMax": low_b_max},
        val_details, low_b_coords, val_hint,
    )

    # ---------------- 6. lighting ----------------
    light_name = spec.get("light") or "top-left"
    light_vec = LIGHT_VECTORS.get(str(light_name).lower(), (-1.0, -1.0))
    if n_op:
        ys_op, xs_op = np.nonzero(op)
        L_img = np.zeros((h, w), dtype=np.float64)
        L_img[op] = rgb_to_oklab(op_rgb)[:, 0]
        L_op = L_img[op]
        hi_cut = np.percentile(L_op, 80)
        lo_cut = np.percentile(L_op, 25)
        hi_sel = L_img >= hi_cut
        lo_sel = L_img <= lo_cut
        c_hi = (float(np.mean(np.nonzero(hi_sel & op)[1])), float(np.mean(np.nonzero(hi_sel & op)[0])))
        c_lo = (float(np.mean(np.nonzero(lo_sel & op)[1])), float(np.mean(np.nonzero(lo_sel & op)[0])))
        vx, vy = c_hi[0] - c_lo[0], c_hi[1] - c_lo[1]
        vlen = math.hypot(vx, vy)
        lx, ly = light_vec
        llen = math.hypot(lx, ly)
        align = float((vx * lx + vy * ly) / (vlen * llen)) if vlen > 1e-6 else 0.0
        interior = (dist_b >= 3) & op
        if interior.sum() >= 20:
            r_ld = pearson(L_img[interior], dist_b[interior])
        else:
            r_ld = pearson(L_img[op], dist_b[op]) if n_op >= 10 else 0.0
        ring_sel = (dist_b <= 2) & (dist_b >= 1) & op
        med_L = float(np.median(L_op))
        ring_dark = float(np.mean(L_img[ring_sel] <= med_L)) if ring_sel.sum() > 0 else 0.0
        pillow_r = float(spec.get("pillowR", 0.38))
        pillow_ring = float(spec.get("pillowRing", 0.60))
        pillow_sus = r_ld > pillow_r and ring_dark >= pillow_ring and n_op >= 40
        align_bad = vlen >= 1.5 and align < -0.25
        l_status = "WARN" if (pillow_sus or align_bad) else "PASS"
        l_details = {
            "lightDirection": light_name, "lightAlignCosine": round(align, 4),
            "r_L_boundaryDistance": round(r_ld, 4), "darkRingCoverage": round(ring_dark, 3),
            "pillowSuspected": pillow_sus, "lightDirectionInverted": align_bad,
            "highlightCentroid": [round(c_hi[0], 1), round(c_hi[1], 1)],
            "shadowCentroid": [round(c_lo[0], 1), round(c_lo[1], 1)],
        }
    else:
        l_status = "INFO"
        l_details = {"empty": True}
        c_hi = c_lo = (w / 2, h / 2)
    aux["cHi"] = c_hi
    aux["cLo"] = c_lo
    aux["L_img"] = L_img if n_op else np.zeros((h, w))
    checks["lighting"] = check_obj(
        l_status, l_details.get("r_L_boundaryDistance"), {"pillowR": spec.get("pillowR", 0.38), "lightAlignCosine": -0.25},
        l_details, [], "疑似枕形光（边缘一圈暗中心亮、r(L,d)高）或受光方向与契约相反。改成单侧主光并明确明暗交界线。" if l_status == "WARN" else "",
    )

    # ---------------- 7. banding ----------------
    banding_sus = False
    band_details = {"disabled": True}
    band_coords = []
    if spec.get("bandingCheck", True) and n_op:
        # Collinear boundary runs along 4 directions (h, v, diag /, \)
        bmask = np.zeros((h, w), dtype=bool)
        for y in range(h):
            for x in range(w):
                if not op[y, x]:
                    continue
                c = rgba[y, x, :3]
                if (x + 1 < w and op[y, x + 1] and np.any(rgba[y, x + 1, :3] != c)) or \
                   (y + 1 < h and op[y + 1, x] and np.any(rgba[y + 1, x, :3] != c)):
                    bmask[y, x] = True
        long_runs: list[tuple[tuple[int, int], list[tuple[int, int]]]] = []
        dirs = [(0, 1), (1, 0), (1, 1), (1, -1)]
        min_len = max(12, min(w, h) // 3)
        for dy, dx in dirs:
            visited = np.zeros((h, w), dtype=bool)
            for y in range(h):
                for x in range(w):
                    if not bmask[y, x] or visited[y, x]:
                        continue
                    py, px = y - dy, x - dx
                    if 0 <= py < h and 0 <= px < w and bmask[py, px]:
                        continue  # only start of maximal run
                    run = []
                    cy, cx = y, x
                    while 0 <= cy < h and 0 <= cx < w and bmask[cy, cx]:
                        visited[cy, cx] = True
                        run.append((cx, cy))
                        cy += dy
                        cx += dx
                    if len(run) >= min_len:
                        long_runs.append(((dy, dx), run))
        # Count runs on same direction & perpendicular offset 2..6px with overlapping span
        parallel_pairs = 0
        for i in range(len(long_runs)):
            d1, r1 = long_runs[i]
            for j in range(i + 1, len(long_runs)):
                d2, r2 = long_runs[j]
                if d1 != d2:
                    continue
                # distance between lines (approx by normal offset of first points)
                nx, ny = (-d1[1], d1[0])
                off = abs((r2[0][0] - r1[0][0]) * nx + (r2[0][1] - r1[0][1]) * ny) / math.hypot(nx, ny)
                if 2.0 <= off <= 7.0:
                    parallel_pairs += 1
        # Hugging: ring at distance d==2 dominated by dark inner band (within 0.12 L of darkest outline-ish tone)
        ring2 = (dist_b == 2) & op
        ring1 = (dist_b == 1) & op
        hug_ratio = 0.0
        hug_color = None
        if ring2.sum() >= 16:
            ring2_rgb = rgba[ring2][:, :3]
            ring2_L = rgb_to_oklab(ring2_rgb)[:, 0]
            darkest_l = float(np.percentile(L_img[op], 12))
            inner_dark = ring2_L < darkest_l + 0.13
            hug_ratio = float(inner_dark.sum()) / int(ring2.sum())
        hug_sus = hug_ratio >= 0.70 and bool(spec.get("outline", "any") in ("none", "any", "selout"))
        # If explicit full-dark outline, inner dark ring 2px in may be outline + shadow; require hug_ratio>=0.85 then
        if spec.get("outline") == "full-dark":
            hug_sus = hug_ratio >= 0.85
        banding_sus = parallel_pairs >= 4 or hug_sus
        band_details = {
            "maxCollinearBoundaryRun": max([len(r) for _, r in long_runs], default=0),
            "longParallelRunPairs": parallel_pairs, "innerRingDarkRatio": round(hug_ratio, 3),
            "huggingSuspected": hug_sus,
        }
        if parallel_pairs >= 4:
            band_coords = [[x, y] for _, r in long_runs[:4] for (x, y) in r[:3]]
        banding_sus = banding_sus or parallel_pairs >= 4
    checks["banding"] = check_obj(
        "WARN" if banding_sus else "PASS",
        band_details.get("maxCollinearBoundaryRun", 0),
        {"parallelRunPairs": 4, "innerRingDarkRatio": 0.70}, band_details, band_coords[:50],
        hint="色带条纹/内环包裹（banding/hugging）：破坏直线平行对齐，让明暗交界随体积转折，缓坡换方向。" if banding_sus else "",
    )

    # ---------------- 8. edges (jaggies, doubles, AA bridges) ----------------
    # AA bridge = pixel belonging to a small cluster (<=6px) whose L lies strictly between
    # neighboring cluster L values (span >= 0.12). Excludes wide midtone bands & triple junctions.
    L_full = np.zeros((h, w), dtype=np.float64)
    if n_op:
        L_full[op] = rgb_to_oklab(op_rgb)[:, 0]
    aa_bridge = np.zeros((h, w), dtype=bool)
    lab_a, sz_a, mem_a, _ = same_color_clusters(rgba, 8)
    for lid, pts in enumerate(mem_a, 1):
        if sz_a[lid - 1] > 6:
            continue
        for y, x in pts:
            if not (0 < x < w - 1 and 0 < y < h - 1):
                continue
            diff_ls = []
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    ny, nx = y + dy, x + dx
                    if 0 <= ny < h and 0 <= nx < w and op[ny, nx] and lab_a[ny, nx] != lid:
                        diff_ls.append(L_full[ny, nx])
            if diff_ls:
                lmin, lmax = min(diff_ls), max(diff_ls)
                if lmax - lmin >= 0.12 and lmin + 0.03 < L_full[y, x] < lmax - 0.03:
                    aa_bridge[y, x] = True
    aa_count = int(aa_bridge.sum())
    aa_ratio = aa_count / max(1, n_op)
    aa_mode = spec.get("aa", "internal-selective")
    aa_max = float(spec.get("aaRatioMax", 0.015 if aa_mode == "none" else 0.20))

    # Boundary jaggies: local protrusion in horizontal color-edge positions across 3 consecutive rows
    jaggie_pts = []
    edge_cols = np.zeros((h, w), dtype=bool)
    for y in range(h):
        for x in range(w - 1):
            if op[y, x] and op[y, x + 1] and np.any(rgba[y, x, :3] != rgba[y, x + 1, :3]):
                edge_cols[y, x] = True
    row_edge_pos = {y: sorted(np.where(edge_cols[y])[0].tolist()) for y in range(h)}
    for y in range(1, h - 2):
        p0, p1, p2 = row_edge_pos[y], row_edge_pos[y + 1], row_edge_pos[y + 2]
        for x1 in p1:
            u_hits = [x for x in p0 if abs(x - x1) <= 1]
            d_hits = [x for x in p2 if abs(x - x1) <= 1]
            if u_hits and d_hits:
                # center row run shifts by 2px opposite to surrounding shift -> local protrusion
                near_u = min(u_hits, key=lambda x: abs(x - x1))
                near_d = min(d_hits, key=lambda x: abs(x - x1))
                if near_u == near_d and abs(x1 - near_u) >= 2:
                    jaggie_pts.append([int(x1), int(y + 1)])
    jaggie_ratio = len(jaggie_pts) / max(1, len(np.argwhere(edge_cols)))
    # Doubles: 2x2 blocks touching diagonal-only neighbor on silhouette perimeter
    perim = (dist_b == 1) & op
    perim_cnt = max(1, int(perim.sum()))
    double_pts = []
    for y in range(h - 1):
        for x in range(w - 1):
            if perim[y, x] and op[y, x + 1] and op[y + 1, x] and op[y + 1, x + 1]:
                c = rgba[y, x, :3]
                if np.array_equal(rgba[y, x + 1, :3], c) and np.array_equal(rgba[y + 1, x, :3], c) and np.array_equal(rgba[y + 1, x + 1, :3], c):
                    # protruding block: at least one corner has 2 transparent neighbors (elbow corner)
                    t_ul = int(not op[y - 1, x]) + int(not op[y, x - 1]) if 0 < x and 0 < y else 0
                    if t_ul == 2:
                        double_pts.append([x, y])
    aa_bad = aa_ratio > aa_max
    e_status = "WARN" if (aa_bad or jaggie_ratio > float(spec.get("jaggieRatioMax", 0.025))) else "PASS"
    e_details = {
        "aaBridgePixels": aa_count, "aaBridgeRatio": round(aa_ratio, 4), "aaPolicy": aa_mode, "aaMax": aa_max,
        "jaggieCandidates": len(jaggie_pts), "jaggieRatio": round(jaggie_ratio, 4),
        "doubleCornerBlocks": len(double_pts),
    }
    e_coords = aa_bridge.nonzero()
    e_sample = [[int(x), int(y)] for y, x in zip(e_coords[0][:30].tolist(), e_coords[1][:30].tolist())] or jaggie_pts[:30]
    checks["edges"] = check_obj(
        e_status, round(aa_ratio, 4), {"aaRatioMax": aa_max}, e_details, e_sample,
        hint="阶梯节奏跳跃或过度 AA。AA 五铁律：45° 与水平垂直线不 AA、只对 >1px 台阶、长度正比台阶、AA 只插值明度、外轮廓不对透明 AA。" if e_status == "WARN" else "",
    )

    # ---------------- 9. dither ----------------
    op255 = rgba[..., 3] == 255
    checker_win = np.zeros((max(0, h - 1), max(0, w - 1)), dtype=bool)
    if h >= 2 and w >= 2:
        c00 = rgba[:-1, :-1]
        c01 = rgba[:-1, 1:]
        c10 = rgba[1:, :-1]
        c11 = rgba[1:, 1:]
        all_o = op255[:-1, :-1] & op255[:-1, 1:] & op255[1:, :-1] & op255[1:, 1:]
        checker_win = all_o & np.all(c00 == c11, axis=-1) & np.all(c01 == c10, axis=-1) & ~np.all(c00 == c01, axis=-1)
    checker_ratio = float(checker_win.sum()) / max(1, int((op255[:-1, :-1] & op255[1:, 1:]).sum())) if h >= 2 and w >= 2 else 0.0
    patch_area = 0
    checker_patches = 0
    tile = 8
    for ty in range(0, h, tile):
        for tx in range(0, w, tile):
            sub_o = op255[ty:ty + tile, tx:tx + tile]
            sub_w = checker_win[ty:min(ty + tile - 1, checker_win.shape[0]), tx:min(tx + tile - 1, checker_win.shape[1])] if ty < checker_win.shape[0] and tx < checker_win.shape[1] else np.zeros((1, 1), bool)
            n_sub_o = int(sub_o.sum())
            if n_sub_o >= 16 and sub_w.size > 0:
                frac = float(sub_w.sum()) / max(1, min(sub_o.shape[0] - 1, sub_w.shape[0]) * min(sub_o.shape[1] - 1, sub_w.shape[1]) or 1)
                if frac > 0.45:
                    checker_patches += 1
                    patch_area += int(sub_o.sum())
    dither_patch_ratio = patch_area / max(1, n_op)
    d_pol = spec.get("dither", "none")
    if d_pol == "heavy":
        d_max = 1.0
    elif d_pol in ("selective", "ordered", "hand"):
        d_max = max(0.25, float(spec.get("ditherPatchMax", 0.25)))
    else:
        d_max = float(spec.get("ditherPatchMax", 0.12))
    d_warn = dither_patch_ratio > d_max and checker_patches >= 2
    d_details = {
        "checker2x2Ratio": round(checker_ratio, 4), "ditherPatchRatio": round(dither_patch_ratio, 4),
        "checkerPatchCount8x8": checker_patches, "ditherPolicy": d_pol, "maxAllowed": d_max,
    }
    checks["dither"] = check_obj(
        "WARN" if d_warn else "PASS", round(dither_patch_ratio, 4), {"ditherPatchMax": d_max}, d_details, [],
        hint="棋盘抖动覆盖过高（手工像素约 2%，扩散 AI 约 12%）。减少无谓抖动，小精灵用簇或纯色阶过渡。" if d_warn else "",
    )

    # ---------------- 10. detail ----------------
    ys_o, xs_o = np.nonzero(op)
    if len(xs_o) > 0:
        x0, x1, y0, y1 = int(xs_o.min()), int(xs_o.max()) + 1, int(ys_o.min()), int(ys_o.max()) + 1
    else:
        x0, x1, y0, y1 = 0, w, 0, h
    bw, bh = max(1, x1 - x0), max(1, y1 - y0)
    block_sz = max(6, int(min(bw, bh) // 5)) if min(bw, bh) >= 20 else max(4, min(bw, bh) // 3 or 1)
    block_sz = max(4, min(block_sz, 16))
    densities = []
    for by in range(y0, y1, block_sz):
        for bx in range(x0, x1, block_sz):
            sub = rgba[by:min(by + block_sz, y1), bx:min(bx + block_sz, x1)]
            sop = op[by:min(by + block_sz, y1), bx:min(bx + block_sz, x1)]
            nop = int(sop.sum())
            if nop < max(6, sub.shape[0] * sub.shape[1] * 0.3):
                continue
            he = np.sum(np.any(sub[:, 1:, :3] != sub[:, :-1, :3], axis=-1) & sop[:, 1:] & sop[:, :-1])
            ve = np.sum(np.any(sub[1:, :, :3] != sub[:-1, :, :3], axis=-1) & sop[1:, :] & sop[:-1, :])
            densities.append(float(he + ve) / nop)
    if len(densities) >= 6:
        d_mean = float(np.mean(densities))
        d_cv = float(np.std(densities) / d_mean) if d_mean > 1e-6 else 0.0
    else:
        d_mean, d_cv = 0.0, 1.0
    cv_min = float(spec.get("detailCVMin", 0.22))
    mean_max = float(spec.get("detailMeanMax", 0.85))
    uniform_detail = len(densities) >= 6 and d_cv < cv_min and d_mean > mean_max
    det_details = {
        "blockSizePx": block_sz, "nonEmptyBlocks": len(densities),
        "edgeDensityMean": round(d_mean, 3), "edgeDensityCV": round(d_cv, 3),
        "uniformDetailSuspected": uniform_detail,
    }
    checks["detail"] = check_obj(
        "WARN" if uniform_detail else "PASS", round(d_cv, 3), {"detailCVMin": cv_min}, det_details, [],
        hint="细节密度过度均匀（处处精雕细琢、没有安静区）。按 Big-Medium-Small 与焦点预算砍非焦点纹理。" if uniform_detail else "",
    )

    # ---------------- 11. outline ----------------
    perim_L = aux["L_img"][perim] if perim.sum() else np.zeros(1)
    L_thresh = float(np.percentile(aux["L_img"][op], 35)) if n_op else 0.35
    dark_perim = perim & (aux["L_img"] <= L_thresh)
    dark_edge_ratio = float(dark_perim.sum()) / perim_cnt if perim.sum() else 0.0
    outline_policy = spec.get("outline", "any")
    o_warn_flag = (outline_policy == "full-dark" and dark_edge_ratio < 0.45) or \
                  (outline_policy == "none" and dark_edge_ratio > 0.65)
    o_details = {
        "outlinePolicy": outline_policy, "perimeterPixels": int(perim.sum()),
        "darkEdgeRatio": round(dark_edge_ratio, 3), "perimeterThresholdL": round(L_thresh, 3),
    }
    checks["outline"] = check_obj(
        "WARN" if o_warn_flag else ("INFO" if outline_policy == "any" else "PASS"),
        round(dark_edge_ratio, 3), {"fullDarkMin": 0.45, "noneMax": 0.65}, o_details, [],
        "外轮廓暗色占比与契约 outline 策略不符。" if o_warn_flag else "",
    )

    return checks, aux


# ---------------------------------------------------------------------------
# Animation check across frames
# ---------------------------------------------------------------------------

def run_animation_check(frames: list[np.ndarray], durations: list[int], spec: dict) -> dict:
    if len(frames) <= 1:
        return check_obj("INFO", None, None, {"frames": len(frames)}, hint="单帧输入，跳过动画检查。")
    sets = []
    bottoms = []
    for f in frames:
        op = f[..., 3] >= 128
        if op.any():
            ys = np.nonzero(op)[0]
            bottoms.append(int(ys.max()))
            cols = {tuple(int(v) for v in row) for row in np.unique(f[op][:, :3], axis=0)}
        else:
            bottoms.append(-1)
            cols = set()
        sets.append(cols)
    c0 = sets[0]
    jaccards = [len(c & c0) / max(1, len(c | c0)) for c in sets]
    churns = []
    changed_masks = []
    for i in range(len(frames) - 1):
        a, b = frames[i], frames[i + 1]
        union = (a[..., 3] >= 128) | (b[..., 3] >= 128)
        nu = max(1, int(union.sum()))
        diff = np.any(a != b, axis=-1) & union
        churns.append(float(diff.sum()) / nu)
        changed_masks.append(diff)
    loop_diff = None
    if len(frames) >= 3:
        a, b = frames[-1], frames[0]
        union = (a[..., 3] >= 128) | (b[..., 3] >= 128)
        loop_diff = float((np.any(a != b, axis=-1) & union).sum()) / max(1, int(union.sum()))
    foot_drift = (max(bottoms) - min(bottoms)) if bottoms and max(bottoms) >= 0 else 0
    min_j = min(jaccards)
    mean_churn = float(np.mean(churns)) if churns else 0.0
    max_churn = max(churns) if churns else 0.0
    j_warn = float(spec.get("paletteJaccardWarn", 0.85))
    c_max = float(spec.get("churnMax", 0.45))
    f_max = int(spec.get("footDriftMax", 2))
    lock_pal = bool(spec.get("lockAnimationPalette", False) or spec.get("paletteLock", False))
    pal_fail = lock_pal and min_j < 1.0 - 1e-6
    anim_warn = min_j < j_warn or max_churn > c_max or foot_drift > f_max
    uniform_dur = len(set(durations[:len(frames)])) == 1 and len(frames) >= 3
    if uniform_dur and spec.get("forbidUniformDurations", False):
        anim_warn = True
    status = "FAIL" if pal_fail else ("WARN" if anim_warn else "PASS")
    # Coordinates of worst frame churn (relative to frame 0 local coords)
    worst_i = int(np.argmax(churns)) if churns else 0
    sample = [[int(x), int(y)] for y, x in np.argwhere(changed_masks[worst_i])[:50]] if changed_masks else []
    details = {
        "frames": len(frames), "minPaletteJaccardVsFrame0": round(min_j, 4),
        "paletteJaccardPerFrame": [round(x, 4) for x in jaccards],
        "meanChurn": round(mean_churn, 4), "maxChurn": round(max_churn, 4),
        "churnPerStep": [round(x, 4) for x in churns],
        "footBottomY": bottoms, "footDriftPx": int(foot_drift),
        "loopClosureDiff": round(loop_diff, 4) if loop_diff is not None else None,
        "durationsMs": durations[:len(frames)], "uniformDurations": uniform_dur,
        "worstTransitionIndex": worst_i, "sampleCoordsFrameIndex": worst_i,
    }
    hint_parts = []
    if min_j < j_warn:
        hint_parts.append(f"跨帧色板 Jaccard={min_j:.2f}（色板漂移导致闪烁；每帧独立量化是元凶）")
    if max_churn > c_max:
        hint_parts.append(f"最大相邻帧变化率 {max_churn:.1%} 超契约 {c_max:.0%}（疑似像素沸腾）")
    if foot_drift > f_max:
        hint_parts.append(f"脚底/最低点跨帧漂移 {foot_drift}px 超 {f_max}px")
    return check_obj(status, {"minJaccard": round(min_j, 4), "maxChurn": round(max_churn, 4), "footDrift": foot_drift},
                     {"paletteJaccardWarn": j_warn, "churnMax": c_max, "footDriftMax": f_max},
                     details, sample, "；".join(hint_parts))


# ---------------------------------------------------------------------------
# Diagnostic sheet image
# ---------------------------------------------------------------------------

def build_audit_sheet(frames: list[np.ndarray], results: dict, aux: dict, out_path: Path) -> str:
    f0 = frames[0]
    h, w = f0.shape[:2]
    scale = max(2, min(10, 320 // max(1, max(w, h))))
    op = f0[..., 3] >= 128
    L_img = aux.get("L_img", np.zeros((h, w)))

    # 1 original on checker
    p1 = on_background(f0)
    # 2 grayscale L
    g = np.clip(L_img * 255, 0, 255).astype(np.uint8)
    p2 = np.stack([g, g, g, np.full_like(g, 255)], axis=-1)
    # 3 Notan 3-value
    p3 = np.zeros_like(f0)
    p3[:] = [20, 22, 28, 255]
    p3[op & (L_img >= 0.35) & (L_img < 0.70)] = [135, 140, 150, 255]
    p3[op & (L_img >= 0.70)] = [242, 242, 236, 255]
    p3[~op] = on_background(f0)[~op]
    # 4 clusters highlight
    p4 = (on_background(f0).astype(np.float32) * 0.55).astype(np.uint8)
    p4[..., 3] = 255
    om = aux.get("orphan8Mask")
    if om is not None:
        p4[om] = [255, 214, 64, 255]
    for x, y in aux.get("confettiCoords", []):
        if 0 <= y < h and 0 <= x < w:
            p4[y, x] = [255, 40, 40, 255]
    # 5 issue coords
    p5 = (on_background(f0).astype(np.float32) * 0.75).astype(np.uint8)
    p5[..., 3] = 255
    for cid, c in results["checks"].items():
        if c["status"] in ("FAIL", "WARN"):
            for x, y in c.get("sampleCoords", [])[:25]:
                if 0 <= x < w and 0 <= y < h:
                    for dy, dx in ((0, 0), (0, 1), (1, 0), (0, -1), (-1, 0)):
                        if 0 <= y + dy < h and 0 <= x + dx < w:
                            p5[y + dy, x + dx] = [255, 60, 60, 255] if c["status"] == "FAIL" else [255, 160, 40, 255]

    panels = [p1, p2, p3, p4, p5]
    labels = [
        f"1 Original ({w}x{h})",
        "2 Value (OKLab L)",
        "3 Notan 3-value",
        "4 Clusters (yel=orphan, red=confetti)",
        f"5 Issues ({results['summary']['fails']}F / {results['summary']['warns']}W)",
    ]
    pw, ph = w * scale, h * scale
    header = 20
    cols = 3
    rows = math.ceil(len(panels) / cols)
    cw, chh = pw + 10, ph + header + 10
    canvas = Image.new("RGBA", (cols * cw + 10, rows * chh + 10), (16, 17, 22, 255))
    for i, (p, lbl) in enumerate(zip(panels, labels)):
        im = Image.fromarray(nearest_resize(p, scale), "RGBA")
        cx = 10 + (i % cols) * cw
        cy = 10 + (i // cols) * chh
        canvas.paste(im, (cx, cy + header))
        d = ImageDraw.Draw(canvas)
        d.text((cx + 2, cy + 4), lbl, fill=(230, 232, 238, 255))
        if i == 4 and aux.get("cHi"):
            # centroid markers scaled
            d6x = cx + aux["cHi"][0] * scale
            d6y = cy + header + aux["cHi"][1] * scale
            d.rectangle([d6x - 4, d6y - 4, d6x + 4, d6y + 4], outline=(80, 255, 120, 255), width=2)
            d6lx = cx + aux["cLo"][0] * scale
            d6ly = cy + header + aux["cLo"][1] * scale
            d.rectangle([d6lx - 4, d6ly - 4, d6lx + 4, d6ly + 4], outline=(100, 160, 255, 255), width=2)
    # Lighting panel in slot 5 (index 5)
    lpanel = Image.fromarray(nearest_resize((on_background(f0).astype(np.float32) * 0.8).astype(np.uint8), scale), "RGBA")
    d = ImageDraw.Draw(canvas)
    lcx = 10 + (5 % cols) * cw
    lcy = 10 + (5 // cols) * chh
    canvas.paste(lpanel, (lcx, lcy + header))
    d.text((lcx + 2, lcy + 4), "6 Lighting (green=hi, blue=lo)", fill=(230, 232, 238, 255))
    hx, hy = lcx + aux.get("cHi", (w / 2, h / 2))[0] * scale, lcy + header + aux.get("cHi", (w / 2, h / 2))[1] * scale
    lx, ly = lcx + aux.get("cLo", (w / 2, h / 2))[0] * scale, lcy + header + aux.get("cLo", (w / 2, h / 2))[1] * scale
    d.ellipse([hx - 5, hy - 5, hx + 5, hy + 5], outline=(80, 255, 120, 255), width=2)
    d.ellipse([lx - 5, ly - 5, lx + 5, ly + 5], outline=(90, 160, 255, 255), width=2)
    d.line([lx, ly, hx, hy], fill=(255, 240, 120, 255), width=2)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path)
    return str(out_path.resolve())


# ---------------------------------------------------------------------------
# Main audit
# ---------------------------------------------------------------------------

def run_audit(args) -> dict:
    durations = [int(x) for x in args.durations.split(",")] if args.durations else None
    frames, durs, info = extract_frames(
        args.input, sheet=args.sheet, cols=args.cols,
        cell_w=args.cell_w, cell_h=args.cell_h, durations=durations,
    )
    palette_hex = None
    overrides = {}
    if args.palette:
        palette_hex = load_palette(args.palette)
        overrides["palette"] = args.palette
        # If palette specified explicitly and no spec overrides paletteLock, lock to palette by default
        if not args.spec and not args.substyle:
            overrides["paletteLock"] = True
    if args.max_colors is not None:
        overrides["maxColors"] = args.max_colors
    if args.light:
        overrides["light"] = args.light
    if palette_hex is not None and args.palette_lock is not None:
        overrides["paletteLock"] = args.palette_lock

    spec = build_effective_spec(args.spec, args.substyle, overrides)
    if not palette_hex and spec.get("palette"):
        pal_src = str(spec["palette"])
        candidates = [Path(pal_src)]
        if not Path(pal_src).is_absolute():
            base_dirs = []
            if spec.get("_specFile"):
                base_dirs.append(Path(spec["_specFile"]).resolve().parent)
            if args.spec:
                base_dirs.append(Path(args.spec).resolve().parent)
            for bd in base_dirs:
                candidates.insert(0, bd / pal_src)
        for cand in candidates:
            if cand.is_file():
                palette_hex = load_palette(str(cand))
                break
        if palette_hex is None:
            try:
                palette_hex = load_palette(pal_src)
            except Exception:
                palette_hex = None
    keep = parse_keep_points(args.keep_points)

    per_frame_checks = []
    frame_summaries = []
    for fi, fr in enumerate(frames):
        c, aux = run_spatial_checks(fr, spec, palette_hex, keep)
        per_frame_checks.append(c)
        nf = sum(1 for v in c.values() if v["status"] == "FAIL")
        nw = sum(1 for v in c.values() if v["status"] == "WARN")
        frame_summaries.append({"frame": fi, "fails": nf, "warns": nw, "status": "FAIL" if nf else ("WARN" if nw else "PASS")})
        if fi == 0:
            first_aux = aux

    spatial_ids = list(per_frame_checks[0].keys())
    checks = {}
    for cid in spatial_ids:
        statuses = [fc[cid]["status"] for fc in per_frame_checks]
        worst_status = max(statuses, key=lambda s: SEV[s])
        best_idx = statuses.index(worst_status)
        # Merge coords across worst-status frames (avoid duplicates)
        merged_coords = []
        seen = set()
        for fi, fc in enumerate(per_frame_checks):
            if SEV[fc[cid]["status"]] >= SEV[per_frame_checks[best_idx][cid]["status"]]:
                for p in fc[cid]["sampleCoords"]:
                    key = (p[0], p[1])
                    if key not in seen:
                        seen.add(key)
                        merged_coords.append(p)
        entry = dict(per_frame_checks[best_idx][cid])
        entry["sampleCoords"] = merged_coords[:50]
        entry["worstFrameIndex"] = best_idx
        entry["perFrameStatuses"] = statuses
        checks[cid] = entry

    checks["animation"] = run_animation_check(frames, durs, spec)

    # AI risk score (0-100): heuristic aggregation for prioritization only
    cd = checks["clusters"]["details"]
    pd = checks["palette"]["details"]
    dd = checks["dither"]["details"]
    ad = checks["alpha"]["details"]
    ld = checks["lighting"]["details"]
    ai = 0.0
    ai += min(35.0, cd.get("orphan8Ratio", 0) / 0.42 * 35.0)
    ai += min(25.0, cd.get("confettiRatio", 0) / 0.08 * 25.0)
    if pd.get("budgetExceeded"):
        ai += min(12.0, (pd["usedColors"] / max(1, pd["maxColors"]) - 1.0) * 20.0)
    ai += min(10.0, pd.get("offPaletteRatio", 0) * 20.0)
    ai += min(8.0, ad.get("semiAlphaPixels", 0) / max(1, frames[0].shape[0] * frames[0].shape[1]) * 40.0)
    ai += min(8.0, dd.get("ditherPatchRatio", 0) / 0.3 * 8.0)
    if ld.get("pillowSuspected"):
        ai += 8.0
    ai_risk = int(round(min(100.0, ai)))

    fails = sum(1 for c in checks.values() if c["status"] == "FAIL")
    warns = sum(1 for c in checks.values() if c["status"] == "WARN")
    ok = fails == 0
    if fails == 0 and warns == 0 and ai_risk < 20:
        grade = "A"
    elif fails == 0 and warns <= 3:
        grade = "B"
    elif fails == 0 and ai_risk < 45:
        grade = "C"
    else:
        grade = "D"

    priority = []
    sev_order = sorted(checks.items(), key=lambda kv: -SEV[kv[1]["status"]])
    for cid, c in sev_order:
        if c["status"] in ("FAIL", "WARN") and len(priority) < 3:
            priority.append(f"[{c['status']}] {cid}: {c['hint'] or json.dumps(c['details'], ensure_ascii=False)[:120]}")

    summary_text = (f"{len(frames)} 帧 {info['size'][0]}×{info['size'][1]} 审计：{fails} FAIL / {warns} WARN，"
                    f"评级 {grade}，AI 风险参考分 {ai_risk}/100（仅排序参考，不定罪）。")
    result = {
        "ok": ok,
        "grade": grade,
        "aiRiskScore": ai_risk,
        "size": info["size"],
        "frames": len(frames),
        "specId": spec.get("id", "default"),
        "mode": info["mode"],
        "checks": checks,
        "frameSummaries": frame_summaries,
        "summary": {"fails": fails, "warns": warns, "text": summary_text, "priorities": priority},
        "input": str(Path(args.input).resolve()),
    }
    report_dir = Path(args.report_dir) if args.report_dir else Path(args.json_out).resolve().parent if args.json_out else None
    sheet_path = None
    if report_dir:
        report_dir = report_dir.resolve()
        report_dir.mkdir(parents=True, exist_ok=True)
        sheet_path = build_audit_sheet(frames, result, first_aux, report_dir / "audit_sheet.png")
        result["auditSheet"] = sheet_path
    if args.json_out:
        jpath = Path(args.json_out).resolve()
        jpath.parent.mkdir(parents=True, exist_ok=True)
        jpath.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
        result["jsonOut"] = str(jpath)
    return result


def main() -> int:
    ap = argparse.ArgumentParser(prog="pixel_audit.py", description="12-axis quantitative pixel art & anti-AI-slop auditor")
    ap.add_argument("input", help="PNG or GIF path")
    ap.add_argument("--spec", default=None, help="Style spec / PixelSpec / style-profile.json path or learned name")
    ap.add_argument("--substyle", default=None, help="Built-in style card id (references/styles/presets/<id>.json)")
    ap.add_argument("--palette", default=None, help="Palette preset key, .hex/.gpl path, or hex list (locks palette by default)")
    ap.add_argument("--palette-lock", dest="palette_lock", action="store_true", default=None, help="Force paletteLock=true")
    ap.add_argument("--no-palette-lock", dest="palette_lock", action="store_false", help="Only report off-palette ratio without FAIL")
    ap.add_argument("--max-colors", type=int, default=None)
    ap.add_argument("--light", default=None, help="top-left|top-right|top|bottom-left|bottom-right|left|right")
    ap.add_argument("--sheet", action="store_true", help="Input PNG is a sprite sheet grid of frames")
    ap.add_argument("--cols", type=int, default=1)
    ap.add_argument("--cell-w", type=int, default=None)
    ap.add_argument("--cell-h", type=int, default=None)
    ap.add_argument("--durations", default=None, help="Comma-separated frame durations in ms, e.g. 300,100,100,100")
    ap.add_argument("--keep-points", default=None, help="Exempt pixel coords x1,y1,x2,y2,... from confetti check")
    ap.add_argument("--strict", action="store_true", help="Exit 2 if any check FAILs")
    ap.add_argument("--json-out", default=None, help="Write full JSON report to path")
    ap.add_argument("--report-dir", default=None, help="Directory for audit_sheet.png")
    args = ap.parse_args()
    try:
        result = run_audit(args)
    except Exception as e:
        print(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False), file=sys.stderr)
        return 1
    print(json.dumps(result, ensure_ascii=False, indent=2))
    if args.strict and not result["ok"]:
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
