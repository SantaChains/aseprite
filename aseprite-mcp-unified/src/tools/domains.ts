// Tool-domain gating: keeping rarely-used domains hidden by default keeps the
// tool schemas light (core tools have no `domain` field and are always listed);
// hidden optional domains still execute on first direct call and reveal
// themselves on demand via notifications/tools/list_changed (listChanged
// capability). Because some clients ignore list_changed or snapshot the tool
// list per session, the triggering call executes normally regardless of whether
// the client refreshes its list. ASEPRITE_MCP_TOOLS_LOCK=1 opts into strict
// static lists: disabled domains are hard errors until the process restarts.
// Protocol note: on MCP 2025-11-25 (our SDK's LATEST_PROTOCOL_VERSION) per-session
// lists + listChanged are legal; the 2026-07-28 spec (SEP-2567) tightens this so
// tools/list MUST NOT vary per connection, which TOOLS_LOCK satisfies.

export const OPTIONAL_DOMAINS = [
  "quality",          // lint / bounds / frame diff / histogram
  "fx",               // native filters: outline, HSL, convolve, ...
  "slices",           // slice CRUD + 9-patch
  "transform",        // flip / rotate / wrap / layer reorder
  "tilemap",          // tilemap layers + tilesets
  "scene",            // cross-sprite copy
  "text",             // bitmap-font text rendering
  "advanced_export",  // tag/layer export & BTA / Godot / LDtk export
  "palette_ext",      // palette presets, ramps, quantize, remap, sort, lospec
  "anim_ext",         // cel position tweens, oscillate, scale/opacity, interpolate
  "live_ext",         // selection, artist watch diff, backup listing, bridge hot reload
] as const;

export type OptionalDomain = (typeof OPTIONAL_DOMAINS)[number];

// ASEPRITE_MCP_TOOLS: unset/"core" = core only (domain-free tools); "all" =
// everything; otherwise a comma list of optional domains to enable at start.
export function initialDomains(): Set<string> {
  const enabled = new Set<string>();
  const spec = process.env.ASEPRITE_MCP_TOOLS?.trim();
  if (!spec || spec === "core") return enabled;
  if (spec === "all") {
    for (const d of OPTIONAL_DOMAINS) enabled.add(d);
    return enabled;
  }
  for (const part of spec.split(",")) {
    const p = part.trim().toLowerCase();
    if (!p || p === "core") continue;
    if ((OPTIONAL_DOMAINS as readonly string[]).includes(p)) enabled.add(p);
    else console.error(`[aseprite-mcp-unified] unknown ASEPRITE_MCP_TOOLS domain '${p}' (optional domains: ${OPTIONAL_DOMAINS.join(", ")})`);
  }
  return enabled;
}

// Lock mode: strict static tool lists — a disabled domain stays an error
// for the life of the process instead of auto-enabling on first call.
export const DOMAIN_LOCK = process.env.ASEPRITE_MCP_TOOLS_LOCK === "1";

// Error guidance for lock mode only. Without the lock, a first call into a
// hidden domain enables it and executes normally — no retry needed.
export function domainLockHint(domain: string): string[] {
  return [
    `Set ASEPRITE_MCP_TOOLS to '${domain}' (a comma list containing it, or 'all') and restart the server`,
    "Or remove ASEPRITE_MCP_TOOLS_LOCK=1 to let domains enable themselves on first use",
  ];
}
