// Tool-domain gating: keeping rarely-used domains hidden by default keeps the
// tool schemas light (core only); hidden domains still execute on first direct
// call and reveal themselves on demand. Protocol basis (researched 2026-12-22):
//  - 2025-06-18/2025-11-25 spec: listChanged + notifications/tools/list_changed
//    is the sanctioned mechanism; this server already uses it for backend
//    capability switches. A list that "MAY change over time" is compliant.
//  - 2026-07-28 spec tightens this (lists MUST NOT vary per-connection, no
//    side-effect changes), so ASEPRITE_MCP_TOOLS_LOCK=1 opts into the strict
//    behaviour: disabled domains are hard errors until the process restarts.
//  - Client reality: Cursor ignores list_changed entirely, several clients
//    snapshot the list per session. Therefore the on-demand path does not rely
//    on the client refreshing: the call that triggers the domain executes
//    normally regardless, and list_changed is best-effort.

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

// Always-on: the core draw/animate/inspect/export loop.
const CORE_DOMAINS = new Set(["canvas", "drawing", "layers", "palette", "anim", "export", "view", "script"]);

// ASEPRITE_MCP_TOOLS: unset/"core" = core only; "all" = everything; otherwise a
// comma list of optional domains to enable from the start.
export function initialDomains(): Set<string> {
  const enabled = new Set(CORE_DOMAINS);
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

// Lock mode: 2026-07-28-style strict lists — a disabled domain stays an error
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
