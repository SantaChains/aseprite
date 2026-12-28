# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow>=10", "numpy>=1.26"]
# ///
"""pixel-mastery palette & quantization toolkit.

Usage examples:
  uv run pixel_palette.py presets [--filter db]
  uv run pixel_palette.py lospec resurrect-64 --out pal.hex
  uv run pixel_palette.py extract ref.png -n 16 --out-prefix out/pal
  uv run pixel_palette.py ramp "#df7126" --steps 5 --profile auto
  uv run pixel_palette.py ramp-check pal.hex
  uv run pixel_palette.py snap dirty.png --palette db32 --clean-orphans --out clean.png
  uv run pixel_palette.py swap src.png --from "#ff0000,#990000" --to "#0000ff,#000099" --out blue.png

Exit codes: 0 = ok, 1 = argument/IO error, 2 = quality check failed (ramp-check when --strict).
"""
from __future__ import annotations

import argparse
import json
import math
import os
import subprocess
import sys
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import numpy as np
from PIL import Image, ImageDraw

from pixel_common import (
    cache_dir, color_ids, delta_e_ok, hex_list_to_array, hex_to_rgb, hue_dist, load_palette,
    load_rgba, normalize_hex, oklab_to_rgb, oklch_to_rgb_gamut, parse_hex_string, rgb_to_hex,
    rgb_to_hsv, rgb_to_oklab, rgb_to_oklch, save_gpl, save_hex, save_rgba, unwrap_hues,
)


def emit(obj: dict, as_json: bool) -> None:
    if as_json:
        print(json.dumps(obj, ensure_ascii=False, indent=2))
    else:
        for k, v in obj.items():
            if isinstance(v, list) and v and isinstance(v[0], str) and v[0].startswith("#"):
                print(f"{k}: ({len(v)}) {' '.join(v)}")
            elif k != "colors":
                print(f"{k}: {v}")


def fail(msg: str, code: int = 1) -> None:
    print(json.dumps({"ok": False, "error": msg}, ensure_ascii=False), file=sys.stderr)
    sys.exit(code)


# ---------------------------------------------------------------------------
# Lospec fetching (urllib + curl fallback, proxy aware)
# ---------------------------------------------------------------------------

def extract_lospec_slug(text: str) -> str:
    s = text.strip()
    if "lospec.com/palette-list/" in s:
        s = s.split("lospec.com/palette-list/", 1)[1].split("?", 1)[0].split("#", 1)[0].strip("/")
    slug = s.lower()
    if not slug or any(c not in "abcdefghijklmnopqrstuvwxyz0123456789_-" for c in slug) or len(slug) > 64:
        raise ValueError(f"Invalid Lospec slug: {text!r}")
    return slug


def fetch_lospec(slug: str) -> dict:
    url = f"https://lospec.com/palette-list/{slug}.json"
    proxy_env = {k: v for k, v in os.environ.items() if k.lower() in ("https_proxy", "http_proxy")}
    if "HTTPS_PROXY" not in proxy_env and "HTTP_PROXY" not in proxy_env:
        proxy_env["HTTPS_PROXY"] = "http://127.0.0.1:6857"
    proxies = {}
    for k, v in proxy_env.items():
        proxies[k.lower()[:5].replace("https", "https") if k.lower().startswith("http") else k] = v
    opener = urllib.request.build_opener(urllib.request.ProxyHandler(proxies))
    raw = None
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "pixel-mastery/1.0"})
        with opener.open(req, timeout=12) as resp:
            raw = resp.read().decode("utf-8")
    except Exception:
        for proxy in [proxy_env.get("HTTPS_PROXY"), proxy_env.get("HTTP_PROXY"), None]:
            cmd = ["curl.exe", "-sS", "-f", "--max-time", "15"]
            if proxy:
                cmd += ["--proxy", proxy]
            cmd.append(url)
            try:
                res = subprocess.run(cmd, capture_output=True, text=True, timeout=20)
                if res.returncode == 0 and res.stdout.strip().startswith("{"):
                    raw = res.stdout
                    break
            except Exception:
                continue
    if raw is None:
        raise ValueError(f"Could not fetch Lospec palette '{slug}' (network/proxy unavailable)")
    data = json.loads(raw)
    colors = [normalize_hex(c) for c in data["colors"]]
    result = {
        "slug": slug,
        "name": data.get("name", slug),
        "author": (data.get("author") or "").strip() or "Lospec community",
        "source": url,
        "colors": colors,
    }
    (cache_dir() / f"{slug}.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    return result


# ---------------------------------------------------------------------------
# OKLab weighted k-means with medoid representatives (real input colors only)
# ---------------------------------------------------------------------------

def extract_medoid_palette(rgb: np.ndarray, n: int, seed: int = 0, exclude: list[str] | None = None) -> list[str]:
    if rgb.shape[0] == 0:
        raise ValueError("Image has no opaque pixels to extract from")
    uniq_rgb, counts = np.unique(rgb.reshape(-1, 3), axis=0, return_counts=True)
    if len(uniq_rgb) <= n:
        cols = [rgb_to_hex(c) for c in uniq_rgb]
        cols.sort(key=lambda h: float(rgb_to_oklab(hex_to_rgb(h))[0]))
        return cols
    labs = rgb_to_oklab(uniq_rgb)
    w = counts.astype(np.float64)
    rng = np.random.default_rng(seed)
    # Seed 1: darkest-median area anchor (weighted random with fixed seed for determinism)
    first = int(rng.choice(len(labs), p=w / w.sum()))
    centers = [labs[first]]
    for _ in range(1, n):
        d2 = np.min(((labs[:, None, :] - np.array(centers)[None, :, :]) ** 2).sum(-1), axis=1)
        centers.append(labs[int(np.argmax(d2 * w))])
    centers = np.array(centers, dtype=np.float64)
    assign = np.zeros(len(labs), dtype=np.int32)
    for _ in range(15):
        d2 = ((labs[:, None, :] - centers[None, :, :]) ** 2).sum(-1)
        new_assign = np.argmin(d2, axis=1)
        if np.array_equal(new_assign, assign):
            break
        assign = new_assign
        for c in range(n):
            mask = assign == c
            if mask.any():
                centers[c] = np.average(labs[mask], axis=0, weights=w[mask])
    palette_rgb = []
    for c in range(n):
        mask = assign == c
        if not mask.any():
            palette_rgb.append(rgb_to_hex(oklab_to_rgb(centers[c])[0]))
            continue
        sub = labs[mask]
        sub_w = w[mask]
        # Weighted medoid: minimize sum_j d(i,j) * w_j over unique cluster colors
        pd2 = ((sub[:, None, :] - sub[None, :, :]) ** 2).sum(-1)
        pdist = np.sqrt(np.maximum(pd2, 0.0))
        cost = pdist @ sub_w
        best = int(np.argmin(cost))
        palette_rgb.append(rgb_to_hex(uniq_rgb[mask][best]))
    palette_rgb = list(dict.fromkeys(palette_rgb))
    palette_rgb.sort(key=lambda h: float(rgb_to_oklab(hex_to_rgb(h))[0]))
    if exclude:
        ex_labs = rgb_to_oklab(hex_list_to_array(exclude))
        kept = []
        for h in palette_rgb:
            lab = rgb_to_oklab(hex_to_rgb(h))[None, :]
            if np.min(np.sqrt(((ex_labs - lab) ** 2).sum(-1))) > 0.03:
                kept.append(h)
        palette_rgb = kept
    return palette_rgb


def analyze_ramps(hexes: list[str]) -> dict:
    """Group palette colors into hue families and report hue travel & S hump metrics."""
    arr = hex_list_to_array(hexes)
    hsv = rgb_to_hsv(arr)
    lch = rgb_to_oklch(arr)
    # Family buckets in HSL degrees
    families = [
        ("red-warm", 345, 45), ("orange-skin", 15, 55), ("yellow", 45, 72),
        ("green", 72, 165), ("cyan-teal", 165, 198), ("blue", 198, 252),
        ("purple-magenta", 252, 345), ("neutral", -1, -1),
    ]
    assigned = [-1] * len(hexes)
    for i in range(len(hexes)):
        h, s, _ = hsv[i]
        if s < 0.10:
            assigned[i] = 7
            continue
        for fi, (_, lo, hi) in enumerate(families[:-1]):
            if fi == 0 and (h >= 345 or h < 15):
                assigned[i] = 0
                break
            if fi == 1 and 15 <= h < 55:
                assigned[i] = 1
                break
            if fi not in (0, 1) and lo <= h < hi:
                assigned[i] = fi
                break
    ramps = []
    for fi, fam in enumerate(families):
        idxs = [i for i, a in enumerate(assigned) if a == fi]
        if len(idxs) < 2:
            continue
        idxs.sort(key=lambda i: lch[i, 0])
        sub_h = lch[idxs][:, 2]
        sub_L = lch[idxs][:, 0]
        sub_s = hsv[idxs][:, 1]
        uh = unwrap_hues(sub_h)
        travel = float(uh[-1] - uh[0])
        dl = np.diff(sub_L)
        close_pairs = int(np.sum(np.abs(dl) < 0.035))
        peak_idx = int(np.argmax(sub_s))
        s_hump = bool(0 < peak_idx < len(sub_s) - 1 and sub_s[-1] < sub_s[peak_idx] * 0.9)
        ramps.append({
            "family": fam[0],
            "count": len(idxs),
            "hex": [hexes[i] for i in idxs],
            "L": [round(float(x), 4) for x in sub_L],
            "hsvS": [round(float(x), 3) for x in sub_s],
            "deltaL": [round(float(x), 4) for x in dl],
            "closeStepPairs": close_pairs,
            "oklchHueTravelDeg": round(travel, 1),
            "saturationHump": s_hump,
            "peakSatPosition": peak_idx,
            "pureBlackEnd": hexes[idxs[0]] == "#000000",
            "pureWhiteEnd": hexes[idxs[-1]] == "#ffffff",
        })
    return {"rampCount": len(ramps), "ramps": ramps}


# ---------------------------------------------------------------------------
# Hue travel & saturation hump ramp generator (OKLCH)
# ---------------------------------------------------------------------------

U_KNOTS = np.array([0.0, 0.25, 0.5, 0.75, 1.0])
# Lightness progress at 5 stops: wide dark steps, narrowing light steps (~23:19:15:10)
L_KNOT_POS = np.array([0.0, 0.40, 0.67, 0.86, 1.0])

RAMP_PROFILES = {
    # HSL family -> OKLCH anchors (calibrated: rose~10, crimson~20, orange~56, yellow~110, green~143, teal~195, sky~233, blue~264, indigo~300)
    "warm": {
        "darkAnchorH": 14.0, "darkMaxShift": 40.0, "lightAnchorH": 96.0, "lightMaxShift": 38.0,
        "darkLMinus": 0.36, "lightLPlus": 0.29, "minDarkL": 0.19, "maxLightL": 0.96,
        "chromaMult": 1.12, "minPeakC": 0.12, "maxPeakC": 0.20,
        "sEnv": [0.84, 0.91, 1.0, 0.86, 0.61],
    },
    "skin": {
        "darkAnchorH": 10.0, "darkMaxShift": 45.0, "lightAnchorH": 78.0, "lightMaxShift": 25.0,
        "darkLMinus": 0.33, "lightLPlus": 0.26, "minDarkL": 0.26, "maxLightL": 0.96,
        "chromaMult": 1.12, "minPeakC": 0.10, "maxPeakC": 0.16,
        "sEnv": [0.84, 1.00, 0.98, 0.85, 0.58],
    },
    "skin-deep": {
        "darkAnchorH": 28.0, "darkMaxShift": 18.0, "lightAnchorH": 52.0, "lightMaxShift": 16.0,
        "darkLMinus": 0.40, "lightLPlus": 0.26, "minDarkL": 0.17, "maxLightL": 0.90,
        "chromaMult": 1.05, "minPeakC": 0.07, "maxPeakC": 0.13,
        "sEnv": [0.86, 0.94, 1.0, 0.88, 0.66],
    },
    "green": {
        "darkAnchorH": 188.0, "darkMaxShift": 44.0, "lightAnchorH": 125.0, "lightMaxShift": 24.0,
        "darkLMinus": 0.36, "lightLPlus": 0.28, "minDarkL": 0.20, "maxLightL": 0.96,
        "chromaMult": 1.12, "minPeakC": 0.11, "maxPeakC": 0.22,
        "sEnv": [0.84, 0.91, 1.0, 0.86, 0.61],
    },
    "blue": {
        "darkAnchorH": 292.0, "darkMaxShift": 30.0, "lightAnchorH": 226.0, "lightMaxShift": 42.0,
        "darkLMinus": 0.34, "lightLPlus": 0.28, "minDarkL": 0.19, "maxLightL": 0.96,
        "chromaMult": 1.12, "minPeakC": 0.11, "maxPeakC": 0.24,
        "sEnv": [0.84, 0.91, 1.0, 0.86, 0.61],
    },
    "steel": {
        "darkAnchorH": 320.0, "darkMaxShift": 12.0, "lightAnchorH": 240.0, "lightMaxShift": 10.0,
        "darkLMinus": 0.40, "lightLPlus": 0.28, "minDarkL": 0.16, "maxLightL": 0.95,
        "chromaMult": 1.05, "minPeakC": 0.02, "maxPeakC": 0.045,
        "sEnv": [0.80, 0.92, 1.0, 0.85, 0.62],
    },
}


def classify_ramp_profile(base_hex: str) -> str:
    hsv = rgb_to_hsv(hex_to_rgb(base_hex))
    h, s, v = float(hsv[0]), float(hsv[1]), float(hsv[2])
    if s < 0.16:
        return "steel"
    if h < 18 or h >= 340:
        # Red/skin distinction: warm reds go crimson, orange-skin goes skin if orange-ish & bright
        return "warm"
    if h < 32:
        return "skin" if v > 0.55 else "warm"
    if h < 52:
        return "skin" if v > 0.62 else "warm"
    if 52 <= h < 75:
        return "warm"
    if 75 <= h < 168:
        return "green"
    if 168 <= h < 255:
        return "blue"
    if 255 <= h < 340:
        # Purple/magenta: dark end toward wine/indigo, light end toward lavender-pink
        return "blue" if h < 285 else "warm"
    return "warm"


def move_angle_toward(h0: float, anchor: float, max_deg: float) -> float:
    d = (anchor - h0 + 180.0) % 360.0 - 180.0
    step = max(-max_deg, min(max_deg, d))
    return (h0 + step) % 360.0


def generate_ramp(base_hex: str, steps: int = 5, profile: str = "auto", travel: float = 1.0) -> tuple[list[str], dict]:
    if steps < 2 or steps > 32:
        raise ValueError("steps must be between 2 and 32")
    prof_name = classify_ramp_profile(base_hex) if profile == "auto" else profile
    if prof_name not in RAMP_PROFILES:
        raise ValueError(f"Unknown profile '{prof_name}'. Choices: auto, {', '.join(RAMP_PROFILES)}")
    p = RAMP_PROFILES[prof_name]
    base_lch = rgb_to_oklch(hex_to_rgb(base_hex))
    h0, c0, l0 = float(base_lch[2]), float(base_lch[1]), float(base_lch[0])
    # Treat very dark base inputs gracefully: anchor baseL to midtone if it is near black
    base_mid_l = max(0.42, min(0.78, l0))
    L_dark = max(float(p["minDarkL"]), base_mid_l - float(p["darkLMinus"]))
    floor_light = min(0.92, float(p["maxLightL"])) if steps >= 4 else L_dark + 0.30
    L_light = min(float(p["maxLightL"]), max(base_mid_l + float(p["lightLPlus"]), L_dark + 0.40, floor_light))
    ts = np.linspace(0.0, 1.0, steps)
    knot_pos = np.interp(ts, U_KNOTS, L_KNOT_POS)
    Ls = L_dark + (L_light - L_dark) * knot_pos

    h_dark = move_angle_toward(h0, float(p["darkAnchorH"]), float(p["darkMaxShift"]) * travel)
    h_light = move_angle_toward(h0, float(p["lightAnchorH"]), float(p["lightMaxShift"]) * travel)
    dh = (h_light - h_dark + 180.0) % 360.0 - 180.0
    Hs = (h_dark + ts * dh) % 360.0

    c_peak = max(c0 * float(p["chromaMult"]), float(p["minPeakC"]))
    c_peak = min(c_peak, float(p["maxPeakC"]))
    s_env = np.interp(ts, U_KNOTS, np.array(p["sEnv"], dtype=np.float64))
    Cs = c_peak * s_env

    lch = np.stack([Ls, Cs, Hs], axis=-1)
    rgb = np.round(oklch_to_rgb_gamut(lch)).astype(np.uint8)
    hexes = [rgb_to_hex(c) for c in rgb]
    meta = {
        "base": normalize_hex(base_hex), "profile": prof_name, "requestedProfile": profile,
        "steps": steps, "hueDarkOklch": round(h_dark, 1), "hueLightOklch": round(h_light, 1),
        "oklchHueTravelDeg": round(float(dh), 1), "L": [round(float(x), 4) for x in Ls],
        "colors": hexes,
    }
    return hexes, meta


# ---------------------------------------------------------------------------
# Quantization, dithering & confetti cleanup (indexed space)
# ---------------------------------------------------------------------------

def bayer_matrix(n: int) -> np.ndarray:
    m = np.array([[0, 2], [3, 1]], dtype=np.float64)
    while m.shape[0] < n:
        m = np.block([[4 * m, 4 * m + 2], [4 * m + 3, 4 * m + 1]])
    return (m + 0.5) / (n * n) - 0.5


def nearest_palette_index(lab_mod: np.ndarray, pal_lab: np.ndarray, wL: float) -> np.ndarray:
    """lab_mod: (K,3). Returns (K,) nearest palette indices under OKLab with L weight wL."""
    a = lab_mod.copy()
    b = pal_lab.copy()
    a[:, 0] *= wL
    b[:, 0] *= wL
    d2 = ((a[:, None, :] - b[None, :, :]) ** 2).sum(-1)
    return np.argmin(d2, axis=1)


def clean_confetti_indexed(idx: np.ndarray, pal_L: np.ndarray, min_dom_neighbors: int = 4,
                           max_cluster: int = 2, exempt_top_bright: float = 0.15) -> tuple[np.ndarray, int, list]:
    """Replace embedded confetti pixels with surrounding majority palette color (never punches holes).

    A pixel is confetti iff: its 8-connected same-palette-color cluster has size <= max_cluster,
    >=7 of its 8 neighbors are inside (opaque), >= min_dom_neighbors of them share one other color,
    and its color is NOT in the top `exempt_top_bright` brightest palette colors.
    """
    h, w = idx.shape
    out = idx.copy()
    # Identify top-bright palette colors (only among colors present in image)
    present = np.unique(idx[idx >= 0])
    sorted_by_L = present[np.argsort(-pal_L[present])]
    n_ex = max(1, int(math.ceil(len(present) * exempt_top_bright)))
    bright_exempt = set(int(x) for x in sorted_by_L[:n_ex])
    to_change = []
    seen = np.zeros((h, w), dtype=bool)
    for y in range(h):
        for x in range(w):
            c = int(idx[y, x])
            if c < 0 or seen[y, x]:
                continue
            # BFS 8-connected same color
            q = [(y, x)]
            seen[y, x] = True
            comp = []
            while q and len(comp) <= max_cluster:
                cy, cx = q.pop()
                comp.append((cy, cx))
                for dy in (-1, 0, 1):
                    for dx in (-1, 0, 1):
                        if dy == 0 and dx == 0:
                            continue
                        ny, nx = cy + dy, cx + dx
                        if 0 <= ny < h and 0 <= nx < w and not seen[ny, nx] and int(idx[ny, nx]) == c:
                            seen[ny, nx] = True
                            q.append((ny, nx))
            if len(comp) > max_cluster or len(comp) == 0:
                continue
            if c in bright_exempt:
                continue
            # Check boundary neighborhood of all cluster pixels
            counts: dict[int, int] = {}
            opaque_nbrs = set()
            for cy, cx in comp:
                for dy in (-1, 0, 1):
                    for dx in (-1, 0, 1):
                        if dy == 0 and dx == 0:
                            continue
                        ny, nx = cy + dy, cx + dx
                        if 0 <= ny < h and 0 <= nx < w:
                            nc = int(idx[ny, nx])
                            if nc >= 0:
                                opaque_nbrs.add((ny, nx))
                                if nc != c:
                                    counts[nc] = counts.get(nc, 0) + 1
            if not counts or not opaque_nbrs:
                continue
            dom_c, dom_n = max(counts.items(), key=lambda kv: kv[1])
            if len(opaque_nbrs) >= 7 and dom_n >= min_dom_neighbors:
                for cy, cx in comp:
                    to_change.append((cy, cx, dom_c))
    for y, x, dom_c in to_change:
        out[y, x] = dom_c
    coords = [[x, y] for y, x, _ in to_change]
    return out, len(to_change), coords


def dedupe_input_colors(rgba: np.ndarray, threshold: float, alpha_min: int) -> np.ndarray:
    if threshold <= 0:
        return rgba
    op = rgba[..., 3] >= alpha_min
    colors = np.unique(rgba[op][:, :3], axis=0)
    if len(colors) < 2:
        return rgba
    labs = rgb_to_oklab(colors)
    reps: list[int] = []
    rep_labs: list[np.ndarray] = []
    map_to_rep = np.zeros(len(colors), dtype=np.int32)
    for idx in range(len(colors)):
        if rep_labs:
            rarr = np.array(rep_labs)
            dists = np.sqrt(((rarr - labs[idx]) ** 2).sum(-1))
            nearest = int(np.argmin(dists))
            if dists[nearest] < threshold:
                map_to_rep[idx] = reps[nearest]
                continue
        reps.append(idx)
        rep_labs.append(labs[idx])
        map_to_rep[idx] = idx
    mapping_rgb = colors[map_to_rep]
    out = rgba.copy()
    op_colors = out[op][:, :3]
    # Map each original unique color
    all_uniq, inv = np.unique(out[op][:, :3], axis=0, return_inverse=True)
    # Simpler robust remap: per unique color in whole image
    u_all, u_inv = np.unique(out[:, :3].reshape(-1, 3), axis=0, return_inverse=True)
    mapped = u_all.copy()
    for i, c in enumerate(u_all):
        d = np.sqrt(((colors - c) ** 2).sum(-1))
        # Only remap exact matches
        exact = np.where(d == 0)[0]
        if len(exact):
            mapped[i] = mapping_rgb[exact[0]]
    res = out[:, :3].copy()
    res_flat = mapped[u_inv].reshape(-1, 3)
    out[:, :, :3] = res_flat.reshape(out.shape[0], out.shape[1], 3)
    return out


def quantize_to_palette(rgba: np.ndarray, pal_hex: list[str], dither: str = "none",
                        strength: float = 1.0, alpha_threshold: int = 128,
                        clean_orphans: bool = False, lightness_weight: float = 1.0) -> tuple[np.ndarray, np.ndarray]:
    h, w = rgba.shape[:2]
    pal_rgb = hex_list_to_array(pal_hex)
    pal_lab = rgb_to_oklab(pal_rgb)
    pal_L = pal_lab[:, 0].copy()
    out = np.zeros_like(rgba)
    if dither in ("none", "bayer2", "bayer4", "bayer8"):
        for a_val in np.unique(rgba[..., 3]):
            if a_val >= alpha_threshold:
                mask = rgba[..., 3] == a_val
                lab = rgb_to_oklab(rgba[mask][:, :3])
                if dither.startswith("bayer"):
                    n = int(dither[5:])
                    bm = bayer_matrix(n)
                    ys, xs = np.nonzero(mask)
                    lab = lab.copy()
                    lab[:, 0] = np.clip(lab[:, 0] + strength * 0.055 * bm[ys % n, xs % n], 0.0, 1.0)
                ids = nearest_palette_index(lab, pal_lab, lightness_weight)
                out[mask] = np.concatenate([pal_rgb[ids], np.full((len(ids), 1), 255, np.uint8)], axis=-1)
        out[rgba[..., 3] < alpha_threshold] = [0, 0, 0, 0]
    else:
        # Error diffusion in OKLab space (serpentine scan)
        work = rgb_to_oklab(rgba[:, :, :3]).astype(np.float64)
        chosen = np.full((h, w), -1, dtype=np.int32)
        p_norm = (pal_lab ** 2).sum(-1)[None, :]
        pw = pal_lab.copy()
        pw[:, 0] *= lightness_weight
        p_norm_w = (pw ** 2).sum(-1)
        if dither == "floyd":
            offsets = [(0, 1, 7 / 16), (1, -1, 3 / 16), (1, 0, 5 / 16), (1, 1, 1 / 16)]
        elif dither == "atkinson":
            offsets = [(0, 1, 1 / 8), (0, 2, 1 / 8), (1, -1, 1 / 8), (1, 0, 1 / 8), (1, 1, 1 / 8), (2, 0, 1 / 8)]
        else:
            raise ValueError(f"Unknown dither mode '{dither}'")
        err = np.zeros_like(work)
        for y in range(h):
            xs_iter = range(w) if y % 2 == 0 else range(w - 1, -1, -1)
            dirsign = 1 if y % 2 == 0 else -1
            for x in xs_iter:
                if rgba[y, x, 3] < alpha_threshold:
                    continue
                target = work[y, x] + err[y, x] * strength
                t = target.copy()
                t[0] *= lightness_weight
                d2 = p_norm_w - 2.0 * (pw @ t)
                cid = int(np.argmin(d2))
                chosen[y, x] = cid
                e = (work[y, x] - pal_lab[cid]) * strength
                for dy, dx, weight in offsets:
                    ny, nx = y + dy, x + dx * dirsign
                    if 0 <= ny < h and 0 <= nx < w and rgba[ny, nx, 3] >= alpha_threshold:
                        err[ny, nx] += e * weight
        out[...] = [0, 0, 0, 0]
        valid = chosen >= 0
        out[valid] = np.concatenate([pal_rgb[chosen[valid]], np.full((int(valid.sum()), 1), 255, np.uint8)], axis=-1)

    if clean_orphans:
        # Derive index map from quantized palette-matched pixels
        cid_map, op = color_ids(out, alpha_threshold)
        # Map each cid to palette index
        rgb_vals = np.unique(out[op][:, :3], axis=0)
        # Recompute exact palette index per pixel directly
        q_lab = rgb_to_oklab(out[op][:, :3])
        pidx = nearest_palette_index(q_lab, pal_lab, 1.0)
        idx_img = np.full((h, w), -1, dtype=np.int32)
        idx_img[op] = pidx
        cleaned, n_changed, _ = clean_confetti_indexed(idx_img, pal_L)
        if n_changed:
            for pi in np.unique(cleaned[cleaned >= 0]):
                out[cleaned == pi] = np.concatenate([pal_rgb[pi], [255]])
    return out, pal_rgb


# ---------------------------------------------------------------------------
# Subcommands
# ---------------------------------------------------------------------------

def cmd_presets(args) -> None:
    from pixel_common import palette_db
    db = palette_db()
    items = []
    for k, v in db.items():
        if args.filter and args.filter.lower() not in (k + " " + v["name"]).lower():
            continue
        items.append({"id": k, "name": v["name"], "author": v["author"], "group": v["group"],
                      "count": len(v["colors"]), "colors": v["colors"]})
    res = {"count": len(items), "presets": items}
    if args.json:
        print(json.dumps(res, ensure_ascii=False, indent=2))
    else:
        for it in items:
            print(f"{it['id']:24s} ({it['count']:3d}) [{it['group']}] {it['name']} - {it['author']}")


def cmd_lospec(args) -> None:
    try:
        slug = extract_lospec_slug(args.slug)
        data = fetch_lospec(slug)
    except Exception as e:
        fail(str(e))
    saved = {}
    if args.out:
        saved["hex"] = save_hex(args.out, data["colors"])
        saved["gpl"] = save_gpl(str(Path(args.out).with_suffix(".gpl")), data["colors"], data["name"])
    if args.save is not None:
        name = slug if args.save is True or args.save == "" else str(args.save)
        dest = Path(args.out).parent if args.out else Path.cwd()
        saved["savedHex"] = save_hex(dest / f"{name}.hex", data["colors"])
        cached = cache_dir() / f"{name}.json"
        if name != slug:
            cached.write_text(json.dumps({**data, "slug": name}, indent=2), encoding="utf-8")
    data["ok"] = True
    data["files"] = saved
    emit(data, args.json)


def cmd_extract(args) -> None:
    try:
        rgba = load_rgba(args.image)
    except Exception as e:
        fail(f"Cannot load image: {e}")
    op = rgba[..., 3] >= args.alpha_threshold
    if args.strip_bg:
        # Remove checkerboard or dominant border background
        border = np.concatenate([rgba[0, :, :3], rgba[-1, :, :3], rgba[:, 0, :3], rgba[:, -1, :3]], axis=0)
        u, c = np.unique(border, axis=0, return_counts=True)
        bg = u[int(np.argmax(c))]
        dist_bg = np.sqrt(((rgba[:, :, :3].astype(float) - bg.astype(float)) ** 2).sum(-1))
        op &= dist_bg > 18.0
    exclude = parse_hex_string(args.exclude) if args.exclude else []
    pal = extract_medoid_palette(rgba[op][:, :3], args.n, args.seed, exclude)
    prefix = Path(args.out_prefix).resolve()
    hex_path = save_hex(str(prefix) + ".hex", pal)
    gpl_path = save_gpl(str(prefix) + ".gpl", pal, prefix.name)
    swatch_w = max(256, len(pal) * 48)
    im = Image.new("RGBA", (swatch_w, 96), (24, 25, 30, 255))
    draw = ImageDraw.Draw(im)
    cw = swatch_w / max(1, len(pal))
    for i, h in enumerate(pal):
        r, g, b = hex_to_rgb(h)
        x0 = int(i * cw)
        x1 = int((i + 1) * cw)
        draw.rectangle([x0, 0, x1 - 1, 64], fill=(r, g, b, 255))
        draw.text((x0 + 2, 68), f"{i}", fill=(230, 230, 235, 255))
        draw.text((x0 + 2, 82), h[1:], fill=(200, 200, 205, 255))
    swatch_path = str(prefix) + "_swatch.png"
    im.save(swatch_path)
    res = {
        "ok": True, "palette": pal, "colors": pal, "count": len(pal),
        "medoidRealColorsVerified": all(h in {rgb_to_hex(c) for c in np.unique(rgba[op][:, :3], axis=0)} for h in pal),
        "rampAnalysis": analyze_ramps(pal),
        "files": {"hex": hex_path, "gpl": gpl_path, "swatch": swatch_path},
    }
    emit(res, args.json)


def cmd_ramp(args) -> None:
    try:
        hexes, meta = generate_ramp(args.base, args.steps, args.profile, args.travel)
    except Exception as e:
        fail(str(e))
    files = {}
    if args.out:
        files["hex"] = save_hex(args.out, hexes)
        files["gpl"] = save_gpl(str(Path(args.out).with_suffix(".gpl")), hexes, Path(args.out).stem)
    res = {"ok": True, **meta, "files": files}
    if args.json:
        print(json.dumps(res, ensure_ascii=False, indent=2))
    else:
        print(" ".join(hexes))
        print(f"profile={prof_name if (prof_name:=meta['profile']) else ''} travel={meta['oklchHueTravelDeg']}deg L={[x for x in meta['L']]}")


def cmd_ramp_check(args) -> None:
    try:
        hexes = load_palette(args.palette)
    except Exception as e:
        fail(str(e))
    analysis = analyze_ramps(hexes)
    issues = []
    warnings = []
    seen_hex = {}
    for i, h in enumerate(hexes):
        if h in seen_hex:
            issues.append(f"exact duplicate color {h} at index {i} and {seen_hex[h]}")
        seen_hex[h] = i
    arr = hex_list_to_array(hexes)
    lch = rgb_to_oklch(arr)
    dups = []
    for i in range(len(hexes)):
        for j in range(i + 1, len(hexes)):
            if delta_e_ok(arr[i], arr[j]) < 0.03:
                dups.append((i, j))
    if dups:
        warnings.append(f"{len(dups)} near-duplicate color pairs (OKLab dE<0.03), first: {dups[:6]}")
    pure_black = sum(1 for h in hexes if h == "#000000")
    pure_white = sum(1 for h in hexes if h == "#ffffff")
    if pure_black > 1:
        warnings.append("multiple pure #000000 entries")
    for r in analysis["ramps"]:
        if r["closeStepPairs"] > 0:
            warnings.append(f"ramp {r['family']}: {r['closeStepPairs']} adjacent L steps too close (<0.035 OKLab L)")
        if r["pureWhiteEnd"] and r["family"] not in ("neutral",):
            warnings.append(f"ramp {r['family']} ends on pure #ffffff (consider tinted light)")
    ok = len(issues) == 0
    res = {
        "ok": ok, "paletteSize": len(hexes), "issues": issues, "warnings": warnings,
        "pureBlackCount": pure_black, "pureWhiteCount": pure_white, "analysis": analysis,
    }
    if args.json:
        print(json.dumps(res, ensure_ascii=False, indent=2))
    else:
        print(f"palette={args.palette} size={len(hexes)} ok={ok} issues={len(issues)} warnings={len(warnings)}")
        for w in warnings[:10]:
            print("  WARN:", w)
        for i in issues:
            print("  FAIL:", i)
    if args.strict and (not ok or warnings):
        sys.exit(2)


def cmd_snap(args) -> None:
    try:
        rgba = load_rgba(args.input)
        pal = load_palette(args.palette)
    except Exception as e:
        fail(str(e))
    # 1. Harden alpha (default behavior for pixel output unless disabled)
    out_in = rgba.copy()
    if not args.keep_alpha:
        thr = args.alpha_threshold
        out_in[..., 3] = np.where(out_in[..., 3] >= thr, 255, 0).astype(np.uint8)
    # 2. Dedupe near-identical source colors (optional pre-clean)
    if args.dedupe_oklab > 0:
        out_in = dedupe_input_colors(out_in, args.dedupe_oklab, thr)
    quantized, pal_rgb = quantize_to_palette(
        out_in, pal, dither=args.dither, strength=args.strength,
        alpha_threshold=thr, clean_orphans=args.clean_orphans, lightness_weight=args.lightness_weight,
    )
    out_path = args.out or str(Path(args.input).with_name(Path(args.input).stem + "_snapped.png"))
    p = Path(out_path).resolve()
    p.parent.mkdir(parents=True, exist_ok=True)
    im = Image.fromarray(quantized, "RGBA")
    if args.indexed:
        # Reserve index 0 for transparency (palette slot 0 = transparent black, tRNS marks only index 0 transparent).
        # Opaque palette colors live at indices 1..len(pal_rgb).
        q = Image.new("P", im.size, 0)
        pal_flat = [0, 0, 0]
        for r, g, b in pal_rgb:
            pal_flat.extend([int(r), int(g), int(b)])
        pal_flat.extend([0, 0, 0] * (256 - 1 - len(pal_rgb)))
        q.putpalette(pal_flat[:768])
        lut = {tuple(int(x) for x in pal_rgb[i]): i + 1 for i in range(len(pal_rgb))}
        arr_idx = np.zeros((im.height, im.width), dtype=np.uint8)
        for yy in range(im.height):
            for xx in range(im.width):
                rgba_px = tuple(int(v) for v in quantized[yy, xx])
                arr_idx[yy, xx] = lut.get(rgba_px[:3], 0) if rgba_px[3] >= 128 else 0
        q.putdata(arr_idx.flatten().tolist())
        if p.suffix.lower() != ".png":
            p = p.with_suffix(".png")
        q.save(p, transparency=0)
    else:
        im.save(p)
    # Comparison preview
    scale = max(1, min(8, 512 // max(1, max(im.size))))
    from pixel_common import on_background, make_checker_bg
    left = Image.fromarray(on_background(rgba)).resize((im.width * scale, im.height * scale), Image.Resampling.NEAREST)
    right = Image.fromarray(on_background(quantized)).resize((im.width * scale, im.height * scale), Image.Resampling.NEAREST)
    comp = Image.new("RGBA", (left.width * 2 + 12, left.height), (20, 21, 26, 255))
    comp.paste(left, (0, 0))
    comp.paste(right, (left.width + 12, 0))
    comp_path = str(p.with_name(p.stem + "_compare.png"))
    comp.save(comp_path)
    op_mask = quantized[..., 3] >= 128
    u_out = np.unique(quantized[op_mask][:, :3], axis=0)
    pal_set = {tuple(int(v) for v in c) for c in pal_rgb}
    off = sum(1 for c in u_out if tuple(int(v) for v in c) not in pal_set)
    res = {
        "ok": True, "out": str(p), "compare": comp_path,
        "usedColors": int(len(u_out)), "paletteSize": len(pal),
        "offPaletteColorCount": int(off), "dither": args.dither,
        "indexed": bool(args.indexed),
    }
    emit(res, args.json)


def cmd_swap(args) -> None:
    try:
        src = parse_hex_string(args.src_from)
        dst = parse_hex_string(args.to)
    except Exception as e:
        fail(str(e))
    if len(src) != len(dst):
        fail(f"--from ({len(src)}) and --to ({len(dst)}) lists must have equal length")
    if args.sort_by_lightness:
        src = [h for h in sorted(src, key=lambda h: float(rgb_to_oklab(hex_to_rgb(h))[0]))]
        dst = [h for h in sorted(dst, key=lambda h: float(rgb_to_oklab(hex_to_rgb(h))[0]))]
    rgba = load_rgba(args.input)
    out = rgba.copy()
    replaced = 0
    if args.tolerance <= 0:
        for s_hex, d_hex in zip(src, dst):
            sr, sg, sb = hex_to_rgb(s_hex)
            dr, dg, db = hex_to_rgb(d_hex)
            m = (rgba[..., 0] == sr) & (rgba[..., 1] == sg) & (rgba[..., 2] == sb) & (rgba[..., 3] > 0)
            replaced += int(m.sum())
            out[m, 0] = dr
            out[m, 1] = dg
            out[m, 2] = db
    else:
        src_arr = hex_list_to_array(src)
        src_lab = rgb_to_oklab(src_arr)
        op = rgba[..., 3] > 0
        px_lab = rgb_to_oklab(rgba[op][:, :3])
        d2 = ((px_lab[:, None, :] - src_lab[None, :, :]) ** 2).sum(-1)
        nearest = np.argmin(d2, axis=1)
        mind = np.sqrt(np.min(d2, axis=1))
        # OKLab tolerance: convert approx Euclidean RGB tolerance / 255 -> OKLab ~ tol/700
        ok_lab_tol = args.tolerance / 700.0
        chosen = np.where(mind <= ok_lab_tol, nearest, -1)
        rep = out[op]
        for i in range(len(src)):
            m = chosen == i
            rep[m, :3] = hex_to_rgb(dst[i])
        out[op] = rep
        replaced = int((chosen >= 0).sum())
    out_path = args.out or str(Path(args.input).with_name(Path(args.input).stem + "_swapped.png"))
    save_rgba(out, out_path)
    emit({"ok": True, "out": str(Path(out_path).resolve()), "replacedPixels": replaced}, args.json)


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="pixel_palette.py", description="Palette extraction, ramps, snap & swap for pixel art")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("presets", help="List built-in verified palettes")
    p.add_argument("--filter", default=None)
    p.add_argument("--json", action="store_true")
    p.set_defaults(fn=cmd_presets)

    p = sub.add_parser("lospec", help="Fetch palette from Lospec and cache offline")
    p.add_argument("slug", help="Lospec slug or https://lospec.com/palette-list/<slug>")
    p.add_argument("--save", nargs="?", const=True, default=None)
    p.add_argument("--out", default=None)
    p.add_argument("--json", action="store_true")
    p.set_defaults(fn=cmd_lospec)

    p = sub.add_parser("extract", help="Extract OKLab weighted k-means + medoid real-color palette")
    p.add_argument("image")
    p.add_argument("-n", type=int, default=16)
    p.add_argument("--seed", type=int, default=0)
    p.add_argument("--alpha-threshold", type=int, default=128)
    p.add_argument("--exclude", default=None, help="Comma-separated hex colors to exclude")
    p.add_argument("--strip-bg", action="store_true", help="Remove dominant border background color")
    p.add_argument("--out-prefix", default="palette")
    p.add_argument("--json", action="store_true")
    p.set_defaults(fn=cmd_extract)

    p = sub.add_parser("ramp", help="Generate color ramp with family hue travel and S hump in OKLCH")
    p.add_argument("base", help="Base hex color, e.g. #df7126")
    p.add_argument("--steps", type=int, default=5)
    p.add_argument("--profile", default="auto", choices=["auto", "warm", "skin", "skin-deep", "green", "blue", "steel"])
    p.add_argument("--travel", type=float, default=1.0)
    p.add_argument("--out", default=None)
    p.add_argument("--json", action="store_true")
    p.set_defaults(fn=cmd_ramp)

    p = sub.add_parser("ramp-check", help="Check palette ramps: L steps, near duplicates, hue travel, S hump")
    p.add_argument("palette", help=".hex/.gpl/.json path, preset name, or hex list")
    p.add_argument("--strict", action="store_true", help="Exit 2 if warnings or issues exist")
    p.add_argument("--json", action="store_true")
    p.set_defaults(fn=cmd_ramp_check)

    p = sub.add_parser("snap", help="Clean & snap image to palette (OKLab + ordered/error-diffusion dither)")
    p.add_argument("input")
    p.add_argument("--palette", required=True)
    p.add_argument("--dither", default="none", choices=["none", "bayer2", "bayer4", "bayer8", "floyd", "atkinson"])
    p.add_argument("--strength", type=float, default=1.0)
    p.add_argument("--alpha-threshold", type=int, default=128)
    p.add_argument("--keep-alpha", action="store_true", help="Do not harden alpha to 0/255")
    p.add_argument("--clean-orphans", action="store_true", help="Replace embedded confetti pixels with neighbor majority color")
    p.add_argument("--dedupe-oklab", type=float, default=0.0, help="Pre-merge input colors closer than this OKLab dE")
    p.add_argument("--lightness-weight", type=float, default=1.0)
    p.add_argument("--indexed", action="store_true", help="Save as indexed mode-P PNG with palette applied")
    p.add_argument("--out", default=None)
    p.add_argument("--json", action="store_true")
    p.set_defaults(fn=cmd_snap)

    p = sub.add_parser("swap", help="Palette-swap colors (exact or OKLab tolerance) preserving luminance order")
    p.add_argument("input")
    p.add_argument("--from", dest="src_from", required=True, help="Source hex list (sorted dark->light to preserve value structure)")
    p.add_argument("--to", dest="to", required=True, help="Target hex list (same count; sorted dark->light)")
    p.add_argument("--tolerance", type=float, default=0.0, help="RGB tolerance (0 = exact match; >0 uses OKLab match)")
    p.add_argument("--sort-by-lightness", action="store_true", help="Sort both lists by OKLab L before pairing")
    p.add_argument("--out", default=None)
    p.add_argument("--json", action="store_true")
    p.set_defaults(fn=cmd_swap)
    return ap


def main() -> None:
    args = build_parser().parse_args()
    try:
        args.fn(args)
    except SystemExit:
        raise
    except Exception as e:
        fail(str(e))


if __name__ == "__main__":
    main()
