# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow>=10", "numpy>=1.26"]
# ///
"""pixel-mastery shared library: OKLab/OKLCH math, palette IO, clusters, BFS, diagnostics."""
from __future__ import annotations

import json
import math
import os
from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

SCRIPT_DIR = Path(__file__).resolve().parent
SKILL_DIR = SCRIPT_DIR.parent
PRESET_DIR = SKILL_DIR / "references" / "styles" / "presets"
LEARNED_DIR = SKILL_DIR / "references" / "styles" / "learned"
PALETTE_DB_PATH = SCRIPT_DIR / "palettes_data.json"

_CACHE: dict = {}


def palette_db() -> dict:
    if "db" not in _CACHE:
        _CACHE["db"] = json.loads(PALETTE_DB_PATH.read_text(encoding="utf-8"))
    return _CACHE["db"]


# ---------------------------------------------------------------------------
# Color math
# ---------------------------------------------------------------------------

_M1 = np.array([
    [0.4122214708, 0.5363325363, 0.0514459929],
    [0.2119034982, 0.6806995451, 0.1073969566],
    [0.0883024619, 0.2817188376, 0.6299787005],
], dtype=np.float64)
_M2 = np.array([
    [0.2104542553, 0.7936177850, -0.0040720468],
    [1.9779984951, -2.4285922050, 0.4505937099],
    [0.0259040371, 0.7827717662, -0.8086757660],
], dtype=np.float64)
_M1_INV = np.linalg.inv(_M1)
_M2_INV = np.linalg.inv(_M2)


def _srgb_to_linear(c: np.ndarray) -> np.ndarray:
    c = c / 255.0
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def _linear_to_srgb(c: np.ndarray) -> np.ndarray:
    c = np.maximum(c, 0.0)
    v = np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1.0 / 2.4) - 0.055)
    return np.clip(v * 255.0, 0.0, 255.0)


def rgb_to_oklab(rgb) -> np.ndarray:
    arr = np.asarray(rgb, dtype=np.float64).reshape(-1, 3)
    lin = _srgb_to_linear(arr)
    lms = lin @ _M1.T
    lms = np.cbrt(np.maximum(lms, 0.0))
    lab = lms @ _M2.T
    return lab.reshape(np.asarray(rgb).shape[:-1] + (3,))


def oklab_to_linear(lab: np.ndarray) -> np.ndarray:
    a = np.asarray(lab, dtype=np.float64).reshape(-1, 3)
    lms = a @ _M2_INV.T
    lms = lms ** 3
    return (lms @ _M1_INV.T).reshape(np.asarray(lab).shape[:-1] + (3,))


def oklab_to_rgb(lab: np.ndarray) -> np.ndarray:
    return _linear_to_srgb(oklab_to_linear(lab))


def in_srgb_gamut(lab: np.ndarray) -> np.ndarray:
    a = np.asarray(lab, dtype=np.float64).reshape(-1, 3)
    lms = a @ _M2_INV.T
    lms = lms ** 3
    lin = lms @ _M1_INV.T
    ok = np.all((lin >= -1e-6) & (lin <= 1.0 + 1e-6), axis=-1)
    return ok.reshape(np.asarray(lab).shape[:-1])


def rgb_to_oklch(rgb) -> np.ndarray:
    lab = rgb_to_oklab(rgb)
    L = lab[..., 0]
    C = np.hypot(lab[..., 1], lab[..., 2])
    h = (np.degrees(np.arctan2(lab[..., 2], lab[..., 1])) + 360.0) % 360.0
    return np.stack([L, C, h], axis=-1)


def oklch_to_rgb_gamut(lch) -> np.ndarray:
    """OKLCH -> sRGB with chroma-reduction gamut mapping (preserves L and H)."""
    arr = np.asarray(lch, dtype=np.float64).reshape(-1, 3)
    L = np.clip(arr[:, 0], 0.0, 1.0)
    C = np.clip(arr[:, 1], 0.0, 0.5)
    h_rad = np.radians(arr[:, 2] % 360.0)
    ca = np.cos(h_rad)
    cb = np.sin(h_rad)
    lo = np.zeros_like(C)
    hi = C.copy()
    for _ in range(26):
        mid = 0.5 * (lo + hi)
        lab = np.stack([L, mid * ca, mid * cb], axis=-1)
        inside = in_srgb_gamut(lab)
        lo = np.where(inside, mid, lo)
        hi = np.where(inside, hi, mid)
    lab = np.stack([L, np.maximum(0.0, lo - 1e-4) * ca, np.maximum(0.0, lo - 1e-4) * cb], axis=-1)
    out = oklab_to_rgb(lab)
    return out.reshape(np.asarray(lch).shape[:-1] + (3,))


def delta_e_ok(a, b) -> np.ndarray:
    a_lab = rgb_to_oklab(a)
    b_lab = rgb_to_oklab(b)
    return np.sqrt(np.sum((a_lab - b_lab) ** 2, axis=-1))


def rgb_to_hsv(rgb) -> np.ndarray:
    """Vectorized RGB [0..255] -> HSV [0..360, 0..1, 0..1]."""
    arr = np.asarray(rgb, dtype=np.float64).reshape(-1, 3) / 255.0
    r, g, b = arr[:, 0], arr[:, 1], arr[:, 2]
    mx = np.max(arr, axis=1)
    mn = np.min(arr, axis=1)
    d = mx - mn
    h = np.zeros_like(mx)
    nz = d > 1e-9
    rr = nz & (mx == r)
    gg = nz & (mx == g) & ~rr
    bb = nz & (mx == b) & ~rr & ~gg
    h[rr] = (60.0 * ((g[rr] - b[rr]) / d[rr])) % 360.0
    h[gg] = 60.0 * ((b[gg] - r[gg]) / d[gg]) + 120.0
    h[bb] = 60.0 * ((r[bb] - g[bb]) / d[bb]) + 240.0
    s = np.where(mx > 1e-9, d / np.maximum(mx, 1e-9), 0.0)
    out = np.stack([h, s, mx], axis=-1)
    return out.reshape(np.asarray(rgb).shape[:-1] + (3,))


def hsv_to_rgb(hsv) -> np.ndarray:
    a = np.asarray(hsv, dtype=np.float64).reshape(-1, 3)
    h = (a[:, 0] % 360.0) / 60.0
    s = np.clip(a[:, 1], 0.0, 1.0)
    v = np.clip(a[:, 2], 0.0, 1.0)
    i = np.floor(h).astype(int) % 6
    f = h - np.floor(h)
    p = v * (1.0 - s)
    q = v * (1.0 - f * s)
    t = v * (1.0 - (1.0 - f) * s)
    r = np.choose(i, [v, q, p, p, t, v])
    g = np.choose(i, [t, v, v, q, p, p])
    b = np.choose(i, [p, p, t, v, v, q])
    return np.round(np.stack([r, g, b], axis=-1) * 255.0).clip(0, 255).reshape(np.asarray(hsv).shape[:-1] + (3,)).astype(np.uint8)


def hue_dist(a: float, b: float) -> float:
    d = abs((a - b) % 360.0)
    return min(d, 360.0 - d)


def unwrap_hues(hues) -> np.ndarray:
    """Unwrap a sequence of angles in degrees so consecutive jumps are shortest-path."""
    out = []
    prev = None
    for h in hues:
        h = float(h) % 360.0
        if prev is None:
            out.append(h)
        else:
            d = (h - prev + 180.0) % 360.0 - 180.0
            out.append(prev + d)
        prev = out[-1]
    return np.array(out)


# ---------------------------------------------------------------------------
# Hex & palette IO
# ---------------------------------------------------------------------------

def normalize_hex(s: str) -> str:
    s = str(s).strip()
    if s.startswith("#"):
        s = s[1:]
    if len(s) == 3:
        s = "".join(ch * 2 for ch in s)
    if len(s) != 6 or any(c not in "0123456789abcdefABCDEF" for c in s):
        raise ValueError(f"Invalid hex color: {s!r}")
    return "#" + s.lower()


def hex_to_rgb(h: str) -> tuple[int, int, int]:
    h = normalize_hex(h)[1:]
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def rgb_to_hex(rgb) -> str:
    r, g, b = [int(round(float(v))) for v in np.asarray(rgb).reshape(-1)[:3]]
    return f"#{max(0, min(255, r)):02x}{max(0, min(255, g)):02x}{max(0, min(255, b)):02x}"


def hex_list_to_array(hexes: list[str]) -> np.ndarray:
    return np.array([hex_to_rgb(h) for h in hexes], dtype=np.uint8)


def load_palette_db_entry(key: str) -> dict | None:
    db = palette_db()
    if key in db:
        return db[key]
    lk = key.lower().replace("_", "-")
    for k, v in db.items():
        if k.lower() == lk:
            return v
    return None


def parse_hex_string(s: str) -> list[str]:
    tokens = [t for t in s.replace(",", " ").split() if t.strip()]
    return [normalize_hex(t) for t in tokens]


def load_palette(source: str | list[str]) -> list[str]:
    """Resolve palette from preset name, .hex/.gpl/.txt/.json path, inline hex list, or cached:<slug>."""
    if isinstance(source, list):
        return [normalize_hex(h) for h in source]
    source = str(source).strip()
    entry = load_palette_db_entry(source)
    if entry:
        return list(entry["colors"])
    if source.lower().startswith("cached:"):
        slug = source.split(":", 1)[1]
        p = cache_dir() / f"{slug}.json"
        if p.is_file():
            j = json.loads(p.read_text(encoding="utf-8"))
            return [normalize_hex(c) for c in j["colors"]]
        raise ValueError(f"Cached Lospec palette not found: {source}")
    p = Path(source)
    if p.is_file():
        text = p.read_text(encoding="utf-8-sig")
        if p.suffix.lower() == ".json":
            j = json.loads(text)
            colors = j["colors"] if isinstance(j, dict) else j
            return [normalize_hex(c) for c in colors]
        if p.suffix.lower() == ".gpl":
            hexes = []
            for line in text.splitlines():
                line = line.strip()
                if not line or line.startswith("#") or ":" in line and not line[0].isdigit():
                    continue
                parts = line.split()
                if len(parts) >= 3 and parts[0].isdigit() and parts[1].isdigit() and parts[2].isdigit():
                    hexes.append(rgb_to_hex((int(parts[0]), int(parts[1]), int(parts[2]))))
            if hexes:
                return hexes
        hexes = []
        for tok in text.replace(",", " ").split():
            t = tok.strip()
            if t.startswith("#"):
                t = t[1:]
            if len(t) in (3, 6) and all(c in "0123456789abcdefABCDEF" for c in t):
                hexes.append(normalize_hex(t))
        if hexes:
            return hexes
        raise ValueError(f"No colors found in palette file: {source}")
    # Try comma/space separated hex list
    try:
        return parse_hex_string(source)
    except ValueError:
        raise ValueError(f"Unknown palette '{source}'. Use a preset key, .hex/.gpl/.json path, or hex list.") from None


def save_hex(path: str | Path, hexes: list[str]) -> str:
    p = Path(path).resolve()
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text("\n".join(normalize_hex(h) for h in hexes) + "\n", encoding="utf-8")
    return str(p)


def save_gpl(path: str | Path, hexes: list[str], name: str = "pixel-mastery palette") -> str:
    p = Path(path).resolve()
    p.parent.mkdir(parents=True, exist_ok=True)
    lines = ["GIMP Palette", f"Name: {name}", "Columns: 16", "# Generated by pixel-mastery"]
    for i, h in enumerate(hexes):
        r, g, b = hex_to_rgb(h)
        lines.append(f"{r:3d} {g:3d} {b:3d}\t{i:02d}_{h[1:]}")
    p.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return str(p)


def cache_dir() -> Path:
    p = Path(os.environ.get("PIXEL_MASTERY_CACHE", str(Path.home() / ".pixel-mastery" / "cache" / "palettes")))
    p.mkdir(parents=True, exist_ok=True)
    return p


# ---------------------------------------------------------------------------
# Image loading & frames
# ---------------------------------------------------------------------------

def load_rgba(path: str | Path, frame_index: int | None = None) -> np.ndarray:
    im = Image.open(path)
    if im.format == "GIF" and frame_index is not None:
        im.seek(frame_index)
    return np.array(im.convert("RGBA"), dtype=np.uint8)


def extract_frames(path: str | Path, sheet: bool = False, cols: int = 1,
                   cell_w: int | None = None, cell_h: int | None = None,
                   durations: list[int] | None = None):
    """Return (list of HxWx4 uint8 frames, list of int durations_ms, info dict)."""
    p = Path(path)
    im = Image.open(p)
    info = {"source": str(p.resolve()), "mode": "single"}
    if im.format == "GIF" and not sheet:
        from PIL import ImageSequence
        frames, durs = [], []
        for fr in ImageSequence.Iterator(im):
            frames.append(np.array(fr.convert("RGBA"), dtype=np.uint8))
            durs.append(int(fr.info.get("duration", 100) or 100))
        info["mode"] = "gif"
        return frames, (durations if durations else durs), info
    arr = np.array(im.convert("RGBA"), dtype=np.uint8)
    h, w = arr.shape[:2]
    if sheet or (cols and cols > 1):
        cw = cell_w or (w // max(1, cols))
        ch = cell_h or cw
        ncols = max(1, w // cw)
        nrows = max(1, h // ch)
        if (w % cw != 0) or (h % ch != 0):
            raise ValueError(f"Image {w}x{h} is not divisible by cell {cw}x{ch}")
        frames = []
        for ry in range(nrows):
            for rx in range(ncols):
                frames.append(arr[ry * ch:(ry + 1) * ch, rx * cw:(rx + 1) * cw].copy())
        info.update({"mode": "sheet", "cols": ncols, "rows": nrows, "cell": [cw, ch]})
    else:
        frames = [arr]
    info["frameCount"] = len(frames)
    info["size"] = [int(frames[0].shape[1]), int(frames[0].shape[0])]
    durs = durations if durations else [100] * len(frames)
    if len(durs) == 1 and len(frames) > 1:
        durs = durs * len(frames)
    return frames, durs[:len(frames)], info


def frames_count_from_dims(w, h, cw, cols):
    return max(1, (w // cw) * max(1, (h // (cw)) if cw else 1))


def save_rgba(arr: np.ndarray, path: str | Path, scale: int = 1) -> str:
    p = Path(path).resolve()
    p.parent.mkdir(parents=True, exist_ok=True)
    im = Image.fromarray(np.asarray(arr, dtype=np.uint8), "RGBA")
    if scale != 1:
        im = im.resize((im.width * scale, im.height * scale), Image.Resampling.NEAREST)
    im.save(p)
    return str(p)


def on_background(rgba: np.ndarray, bg=(28, 30, 36, 255)) -> np.ndarray:
    a = rgba[..., 3:4].astype(np.float64) / 255.0
    bg_arr = np.array(bg, dtype=np.float64).reshape(1, 1, 4)
    out = rgba.astype(np.float64) * a + bg_arr * (1.0 - a)
    out[..., 3] = 255
    return out.astype(np.uint8)


def nearest_resize(arr: np.ndarray, scale: int) -> np.ndarray:
    im = Image.fromarray(arr, "RGBA")
    return np.array(im.resize((im.width * scale, im.height * scale), Image.Resampling.NEAREST))


# ---------------------------------------------------------------------------
# Clusters, topology, BFS
# ---------------------------------------------------------------------------

def pack_rgb(rgb: np.ndarray) -> np.ndarray:
    r = rgb[..., 0].astype(np.int64)
    g = rgb[..., 1].astype(np.int64)
    b = rgb[..., 2].astype(np.int64)
    return (r << 16) | (g << 8) | b


def color_ids(rgba: np.ndarray, alpha_min: int = 128):
    """Map opaque pixels to dense exact-RGB color ids (0 reserved for non-opaque)."""
    op = rgba[..., 3] >= alpha_min
    packed = np.where(op, pack_rgb(rgba[..., :3]) + 1, 0)
    vals, inv = np.unique(packed, return_inverse=True)
    return inv.reshape(rgba.shape[:2]).astype(np.int32), op


_NBR8 = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]
_NBR4 = [(-1, 0), (0, -1), (0, 1), (1, 0)]


def label_mask(mask: np.ndarray, connectivity: int = 8):
    """Connected components of boolean mask -> (labels HxW int32 [0=bg], sizes list, pixel_lists)."""
    h, w = mask.shape
    labels = np.zeros((h, w), dtype=np.int32)
    nbrs = _NBR8 if connectivity == 8 else _NBR4
    coords = np.argwhere(mask)
    current = 0
    sizes: list[int] = []
    members: list[list[tuple[int, int]]] = []
    for y0, x0 in coords:
        y0, x0 = int(y0), int(x0)
        if labels[y0, x0] != 0 or not mask[y0, x0]:
            continue
        current += 1
        q = deque([(y0, x0)])
        labels[y0, x0] = current
        pts = []
        while q:
            y, x = q.popleft()
            pts.append((y, x))
            for dy, dx in nbrs:
                ny, nx = y + dy, x + dx
                if 0 <= ny < h and 0 <= nx < w and labels[ny, nx] == 0 and mask[ny, nx]:
                    labels[ny, nx] = current
                    q.append((ny, nx))
        sizes.append(len(pts))
        members.append(pts)
    return labels, sizes, members


def same_color_clusters(rgba: np.ndarray, connectivity: int = 8, alpha_min: int = 128):
    """Label connected components of identical RGB color. Returns (labels, sizes, members, color_of_label)."""
    cid, op = color_ids(rgba, alpha_min)
    h, w = cid.shape
    labels = np.zeros((h, w), dtype=np.int32)
    sizes: list[int] = []
    members: list[list[tuple[int, int]]] = []
    colors: list[int] = []
    nbrs = _NBR8 if connectivity == 8 else _NBR4
    current = 0
    for y0, x0 in np.argwhere(op):
        y0, x0 = int(y0), int(x0)
        if labels[y0, x0] != 0:
            continue
        current += 1
        cval = cid[y0, x0]
        q = deque([(y0, x0)])
        labels[y0, x0] = current
        pts = []
        while q:
            y, x = q.popleft()
            pts.append((y, x))
            for dy, dx in nbrs:
                ny, nx = y + dy, x + dx
                if 0 <= ny < h and 0 <= nx < w and labels[ny, nx] == 0 and cid[ny, nx] == cval:
                    labels[ny, nx] = current
                    q.append((ny, nx))
        sizes.append(len(pts))
        members.append(pts)
        colors.append(int(cval))
    return labels, sizes, members, colors


def boundary_distance(op_mask: np.ndarray) -> np.ndarray:
    """BFS Chebyshev distance from outside/transparent pixels for every pixel inside op_mask."""
    h, w = op_mask.shape
    dist = np.full((h, w), -1, dtype=np.int32)
    q = deque()
    ys, xs = np.nonzero(op_mask)
    for y, x in zip(ys.tolist(), xs.tolist()):
        is_edge = (x == 0 or y == 0 or x == w - 1 or y == h - 1)
        if not is_edge:
            for dy, dx in _NBR8:
                if not op_mask[y + dy, x + dx]:
                    is_edge = True
                    break
        else:
            is_edge = True
        if is_edge:
            dist[y, x] = 1
            q.append((y, x))
    while q:
        y, x = q.popleft()
        nd = dist[y, x] + 1
        for dy, dx in _NBR4:
            ny, nx = y + dy, x + dx
            if 0 <= ny < h and 0 <= nx < w and op_mask[ny, nx] and dist[ny, nx] == -1:
                dist[ny, nx] = nd
                q.append((ny, nx))
    return dist


def pearson(x: np.ndarray, y: np.ndarray) -> float:
    if x.size < 3:
        return 0.0
    xs = x.astype(np.float64) - float(np.mean(x))
    ys = y.astype(np.float64) - float(np.mean(y))
    denom = float(np.sqrt(np.sum(xs * xs) * np.sum(ys * ys)))
    if denom < 1e-9:
        return 0.0
    return float(np.sum(xs * ys) / denom)


# ---------------------------------------------------------------------------
# Spec & preset resolution
# ---------------------------------------------------------------------------

DEFAULT_AUDIT_SPEC = {
    "id": "default",
    "mode": "INSPIRED",
    "palette": None,
    "paletteLock": False,
    "maxColors": 16,
    "hardColorBudget": False,
    "dupDeltaE": 0.02,
    "semiAlphaAllowed": False,
    "hardAlpha": True,
    "orphan8Warn": 0.05,
    "orphan8Fail": 0.10,
    "confettiWarn": 3,
    "confettiFailRatio": 0.04,
    "minDynamicRange": 0.28,
    "midtoneMudRatio": 0.85,
    "minBoundaryDeltaL": 0.08,
    "lowContrastBoundaryMax": 0.35,
    "light": "top-left",
    "pillowR": 0.38,
    "pillowRing": 0.60,
    "bandingCheck": True,
    "jaggieRatioMax": 0.025,
    "aa": "internal-selective",
    "aaRatioMax": 0.20,
    "dither": "none",
    "ditherPatchMax": 0.12,
    "detailCVMin": 0.30,
    "detailMeanMax": 0.95,
    "outline": "any",
    "paletteJaccardWarn": 0.85,
    "lockAnimationPalette": False,
    "churnMax": 0.45,
    "footDriftMax": 2,
    "forbidUniformDurations": False,
}


def load_spec_file(path: str | Path) -> dict:
    j = json.loads(Path(path).read_text(encoding="utf-8"))
    if isinstance(j, dict) and "spec" in j and isinstance(j["spec"], dict):
        j = j["spec"]
    return j


SUBSTYLE_ALIASES = {
    "1bit": "bit-1", "1-bit": "bit-1", "monochrome": "bit-1", "mono-1bit": "bit-1",
    "gb": "gameboy-dmg", "dmg": "gameboy-dmg", "gbm": "gameboy-dmg", "gbm-4color": "gameboy-dmg",
    "game-boy": "gameboy-dmg", "gameboy": "gameboy-dmg", "pocket": "gameboy-dmg",
    "nes": "nes-8bit", "8bit": "nes-8bit", "8-bit": "nes-8bit", "famicom": "nes-8bit",
    "snes": "snes-16bit", "16bit": "snes-16bit", "16-bit": "snes-16bit", "super-nes": "snes-16bit",
    "genesis": "genesis-md", "megadrive": "genesis-md", "mega-drive": "genesis-md", "md": "genesis-md",
    "pc-98": "pc98-dos", "pc98": "pc98-dos", "dos": "pc98-dos", "vga": "pc98-dos",
    "cga": "cga-retro", "cga4": "cga-retro",
    "pico-8": "pico8", "lexaloffle": "pico8",
    "dither": "dither-heavy", "sudden-forest": "dither-heavy",
    "isometric": "isometric-eboy", "iso": "isometric-eboy", "eboy": "isometric-eboy", "iso-2to1": "isometric-eboy",
    "noir": "pixel-noir", "sin-city": "pixel-noir", "high-contrast": "pixel-noir",
    "luminous": "luminous-hd", "fantasy-hd": "luminous-hd",
    "hi-bit": "hi-bit-modern", "hibbit": "hi-bit-modern", "dead-cells": "hi-bit-modern",
    "flat": "clean-flat", "clean": "clean-flat", "flat-color": "clean-flat",
    "roguelike": "roguelike-tiles", "dungeon": "roguelike-tiles", "tiled-dungeon": "roguelike-tiles",
    "mono-noir": "handheld-dither-noir", "downwell-like": "handheld-dither-noir",
    "pastel": "pastel-dream", "dream": "pastel-dream", "cozy": "pastel-dream",
    "arcade": "arcade-90s", "cps2": "arcade-90s", "neogeo": "arcade-90s", "90s": "arcade-90s",
    "mono-ramp": "monochrome-ramp", "grayscale-ramp": "monochrome-ramp",
    "hd2d": "hd2d-sprite", "octopath": "hd2d-sprite", "octopath-like": "hd2d-sprite",
}


def resolve_substyle(name: str) -> dict:
    raw = name.strip().lower()
    safe = SUBSTYLE_ALIASES.get(raw, raw)
    p = PRESET_DIR / f"{safe}.json"
    if p.is_file():
        j = load_spec_file(p)
        j["_specFile"] = str(p.resolve())
        return j
    lp = LEARNED_DIR / safe / "style-profile.json"
    if lp.is_file():
        j = load_spec_file(lp)
        j["_specFile"] = str(lp.resolve())
        return j
    lpj = LEARNED_DIR / f"{safe}.json"
    if lpj.is_file():
        return load_spec_file(lpj)
    avail = sorted(x.stem for x in PRESET_DIR.glob("*.json"))
    raise ValueError(f"Unknown substyle '{name}'. Available presets: {', '.join(avail)} (plus aliases like gb, snes, pico-8, isometric, hi-bit)")


def build_effective_spec(spec_path: str | None = None, substyle: str | None = None,
                         overrides: dict | None = None) -> dict:
    eff = dict(DEFAULT_AUDIT_SPEC)
    if substyle:
        eff.update(resolve_substyle(substyle))
        eff.setdefault("_substyleSource", substyle)
    if spec_path:
        sp = Path(spec_path)
        if sp.is_dir():
            sp = sp / "style-profile.json"
        if not sp.is_file() and not sp.suffix:
            sp = resolve_substyle_or_learned_file(spec_path)
        eff.update(load_spec_file(sp))
        eff["_specFile"] = str(Path(sp).resolve())
    if overrides:
        for k, v in overrides.items():
            if v is not None:
                eff[k] = v
    # Alias harmonization from PixelSpec / learned style-profile (paletteFile, paletteHexFile)
    pf = eff.get("paletteFile") or eff.get("paletteHexFile")
    if pf and not eff.get("palette"):
        cand = Path(pf)
        if not cand.is_absolute() and eff.get("_specFile"):
            rel = Path(eff["_specFile"]).resolve().parent / pf
            if rel.is_file():
                cand = rel
        eff["palette"] = str(cand)
    if "aa" in eff and eff["aa"] == "none" and not (overrides and overrides.get("aaRatioMax")) and not (spec_path or substyle):
        eff["aaRatioMax"] = 0.015
    return eff


def resolve_substyle_or_learned_file(name: str) -> Path:
    p = PRESET_DIR / f"{name.lower()}.json"
    if p.is_file():
        return p
    p2 = LEARNED_DIR / name.lower() / "style-profile.json"
    if p2.is_file():
        return p2
    return Path(name)


LIGHT_VECTORS = {
    "top-left": (-1.0, -1.0),
    "top-right": (1.0, -1.0),
    "top": (0.0, -1.0),
    "bottom-left": (-1.0, 1.0),
    "bottom-right": (1.0, 1.0),
    "left": (-1.0, 0.0),
    "right": (1.0, 0.0),
}


# ---------------------------------------------------------------------------
# Diagnostic drawing helpers
# ---------------------------------------------------------------------------

def make_checker_bg(w: int, h: int, cell: int = 4) -> np.ndarray:
    yy, xx = np.indices((h, w))
    c = ((xx // cell) + (yy // cell)) % 2
    bg = np.where(c[..., None] == 0, np.array([42, 45, 54], np.uint8), np.array([58, 62, 74], np.uint8))
    out = np.concatenate([bg, np.full((h, w, 1), 255, np.uint8)], axis=-1)
    return out


def draw_panel_labels(canvas: Image.Image, positions: list[tuple[int, int]], labels: list[str]) -> None:
    draw = ImageDraw.Draw(canvas)
    for (x, y), text in zip(positions, labels):
        draw.rectangle([x, y, x + canvas.width, y + 15], fill=(20, 21, 26, 255))
        draw.text((x + 4, y + 2), text, fill=(235, 235, 240, 255))


def marker_square(draw: ImageDraw.ImageDraw, cx: float, cy: float, r: int, color, fill=False) -> None:
    box = [int(cx - r), int(cy - r), int(cx + r), int(cy + r)]
    if fill:
        draw.rectangle(box, fill=color)
    else:
        draw.rectangle(box, outline=color, width=2)
