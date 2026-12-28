// OKLCH color engine.
// Ported from sloplink/aseprite-mcp (MIT) — perceptually uniform lightness so
// dark/light variants of pale colors stay natural; hue-shifted shading ramps.

export type RGBA = [number, number, number, number];

export const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

export function normHex(c: string): string {
  let h = c.replace(/^#/, "").toLowerCase();
  if (h.length === 3 || h.length === 4) h = h.split("").map((x) => x + x).join("");
  if (h.length === 6) h += "ff";
  if (!/^[0-9a-f]{8}$/.test(h)) throw new Error(`Invalid color: ${c}`);
  return h;
}

export function hexToRgba(c: string): RGBA {
  const h = normHex(c);
  return [0, 2, 4, 6].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGBA;
}

export function rgbaToHex([r = 0, g = 0, b = 0, a = 255]: number[]): string {
  const hex = (v: number) => Math.round(clamp01(v / 255) * 255).toString(16).padStart(2, "0");
  return "#" + [r, g, b].map(hex).join("") + (a === 255 ? "" : hex(a));
}

const toLinear = (c: number): number => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number): number => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

export function rgbToOklch(r: number, g: number, b: number): [number, number, number] {
  r = toLinear(r); g = toLinear(g); b = toLinear(b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), (Math.atan2(B, A) * 180) / Math.PI];
}

function oklchToLinear(L: number, C: number, h: number): number[] {
  const A = C * Math.cos((h * Math.PI) / 180);
  const B = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

// Out-of-gamut colors keep lightness and hue, lose chroma (binary search).
export function oklchToRgb(L: number, C: number, h: number): number[] {
  L = clamp01(L);
  const inGamut = (c: number) => oklchToLinear(L, c, h).every((v) => v >= -1e-4 && v <= 1 + 1e-4);
  if (!inGamut(C)) {
    let lo = 0, hi = C;
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(mid)) lo = mid;
      else hi = mid;
    }
    C = lo;
  }
  return oklchToLinear(L, C, h).map((v) => Math.round(toSrgb(clamp01(v))));
}

// Turn hue h towards target by at most deg degrees (shortest arc).
export function hueToward(h: number, target: number, deg: number): number {
  const diff = ((target - h + 540) % 360) - 180;
  return h + Math.sign(diff) * Math.min(Math.abs(diff), deg);
}

export const SHADOW_HUE = 290; // cool violet shadows (yellow/orange turn via red, never green)
export const LIGHT_HUE = 100; // warm yellow highlights

// Hue-shifted ramp, dark -> light, base color in the middle.
export function rampColors(base: string, n: number, shift = 20): string[] {
  if (n < 1) throw new Error("ramp needs at least 1 step");
  const [r, g, b] = hexToRgba(base);
  const [L, C, h] = rgbToOklch(r, g, b);
  const mid = Math.floor((n - 1) / 2);
  return Array.from({ length: n }, (_, i) => {
    if (i === mid || n === 1) return rgbaToHex([r, g, b]);
    if (i < mid) {
      const k = mid === 0 ? 1 : (mid - i) / mid;
      return rgbaToHex(oklchToRgb(L - (L - 0.2) * 0.9 * k, C * (1 + 0.1 * k), hueToward(h, SHADOW_HUE, shift * k)));
    }
    const k = (i - mid) / (n - 1 - mid);
    return rgbaToHex(oklchToRgb(L + (0.98 - L) * 0.8 * k, C * (1 - 0.6 * k), hueToward(h, LIGHT_HUE, shift * k)));
  });
}