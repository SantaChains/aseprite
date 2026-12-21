// Built-in retro / pixel-art palette presets.
// gameboy..dawnbringer32 from diivi/aseprite-mcp (MIT); endesga32 and
// sweetie16 verified against the canonical Lospec palette-list JSON endpoints.

export const PALETTE_PRESETS: Record<string, string[]> = {
  gameboy: ["#0f380f", "#306230", "#8bac0f", "#9bbc0f"],
  monochrome: ["#000000", "#ffffff"],
  grayscale_4: ["#000000", "#555555", "#aaaaaa", "#ffffff"],
  cga: ["#000000", "#55ffff", "#ff55ff", "#ffffff"],
  pico8: [
    "#000000", "#1d2b53", "#7e2553", "#008751",
    "#ab5236", "#5f574f", "#c2c3c7", "#fff1e8",
    "#ff004d", "#ffa300", "#ffec27", "#00e436",
    "#29adff", "#83769c", "#ff77a8", "#ffccaa",
  ],
  c64: [
    "#000000", "#ffffff", "#880000", "#aaffee",
    "#cc44cc", "#00cc55", "#0000aa", "#eeee77",
    "#dd8855", "#664400", "#ff7777", "#333333",
    "#777777", "#aaff66", "#0088ff", "#bbbbbb",
  ],
  dawnbringer16: [
    "#140c1c", "#442434", "#30346d", "#4e4a4e",
    "#854c30", "#346524", "#d04648", "#757161",
    "#597dce", "#d27d2c", "#8595a1", "#6daa2c",
    "#d2aa99", "#6dc2ca", "#dad45e", "#deeed6",
  ],
  dawnbringer32: [
    "#000000", "#222034", "#45283c", "#663931",
    "#8f563b", "#df7126", "#d9a066", "#eec39a",
    "#fbf236", "#99e550", "#6abe30", "#37946e",
    "#4b692f", "#524b24", "#323c39", "#3f3f74",
    "#306082", "#5b6ee1", "#639bff", "#5fcde4",
    "#cbdbfc", "#ffffff", "#9badb7", "#847e87",
    "#696a6a", "#595652", "#76428a", "#ac3232",
    "#d95763", "#d77bba", "#8f974a", "#8a6f30",
  ],
  endesga32: [
    "#be4a2f", "#d77643", "#ead4aa", "#e4a672",
    "#b86f50", "#733e39", "#3e2731", "#a22633",
    "#e43b44", "#f77622", "#feae34", "#fee761",
    "#63c74d", "#3e8948", "#265c42", "#193c3e",
    "#124e89", "#0099db", "#2ce8f5", "#ffffff",
    "#c0cbdc", "#8b9bb4", "#5a6988", "#3a4466",
    "#262b44", "#181425", "#ff0044", "#68386c",
    "#b55088", "#f6757a", "#e8b796", "#c28569",
  ],
  sweetie16: [
    "#1a1c2c", "#5d275d", "#b13e53", "#ef7d57",
    "#ffcd75", "#a7f070", "#38b764", "#257179",
    "#29366f", "#3b5dc9", "#41a6f6", "#73eff7",
    "#f4f4f4", "#94b0c2", "#566c86", "#333c57",
  ],
};

// ---- Lospec palette-list import (M4) ---------------------------------------

export interface LospecPalette {
  slug: string;
  name: string;
  author: string;
  colors: string[];
}

/** Extract and validate a palette slug from a bare slug or a palette-list URL. */
export function lospecSlug(input: string): string {
  let slug = input.trim();
  const url = slug.match(/lospec\.com\/palette-list\/([a-z0-9_-]+)/i);
  if (url) slug = url[1];
  if (!/^[a-z0-9_-]{1,64}$/i.test(slug)) {
    throw new Error(`Invalid Lospec palette slug: ${input}`);
  }
  return slug.toLowerCase();
}

/** Parse a palette-list JSON ({name, author, colors: ["#hex"...]}). */
export function parseLospec(data: unknown): Omit<LospecPalette, "slug"> {
  const d = data as { name?: unknown; author?: unknown; colors?: unknown };
  if (!d || typeof d !== "object" || !Array.isArray(d.colors) || d.colors.length === 0) {
    throw new Error("Invalid Lospec palette JSON: missing colors array");
  }
  const colors = d.colors.map((c) => {
    const s = String(c);
    const m = s.match(/^#?([0-9a-f]{6})$/i) ?? s.match(/^#?([0-9a-f]{3})$/i);
    if (!m) throw new Error(`Invalid color in Lospec palette: ${s}`);
    const h = m[1];
    return "#" + (h.length === 3 ? [...h].map((ch) => ch + ch).join("") : h).toLowerCase();
  });
  return { name: String(d.name ?? ""), author: String(d.author ?? ""), colors };
}

/** Fetch a palette from lospec.com (host-locked, 10s timeout). */
export async function fetchLospec(input: string): Promise<LospecPalette> {
  const slug = lospecSlug(input);
  const res = await fetch(`https://lospec.com/palette-list/${slug}.json`, {
    signal: AbortSignal.timeout(10000),
    headers: { "user-agent": "aseprite-mcp-unified" },
  });
  if (!res.ok) throw new Error(`Lospec request failed: HTTP ${res.status} for '${slug}'`);
  return { slug, ...parseLospec(await res.json()) };
}
