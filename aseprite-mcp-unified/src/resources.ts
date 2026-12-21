// MCP resources: static reference data exposed for clients that support
// resources/list + resources/read. URIs: aseprite-mcp://rules/pixel-art and
// aseprite-mcp://palettes/{preset}.

import { PALETTE_PRESETS } from "./core/palettes.js";
import { INSTRUCTIONS } from "./instructions.js";

export const RULES_URI = "aseprite-mcp://rules/pixel-art";
const PALETTE_SCHEME = "aseprite-mcp://palettes/";

export interface ResourceItem {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
  text: string;
}

export function listResources(): { resources: Omit<ResourceItem, "text">[]; resourceTemplates: { uriTemplate: string; name: string; description: string; mimeType: string }[] } {
  return {
    resources: [
      {
        uri: RULES_URI,
        name: "Pixel-art workflow rules",
        description: "The MCP instructions: efficient drawing workflow and pixel-art principles",
        mimeType: "text/markdown",
      },
    ],
    resourceTemplates: [
      {
        uriTemplate: `${PALETTE_SCHEME}{preset}`,
        name: "Palette preset",
        description: `Built-in palette hex lists (${Object.keys(PALETTE_PRESETS).join(", ")})`,
        mimeType: "text/plain",
      },
    ],
  };
}

export function readResource(uri: string): ResourceItem {
  if (uri === RULES_URI) {
    return { uri, name: "Pixel-art workflow rules", description: "MCP instructions", mimeType: "text/markdown", text: INSTRUCTIONS };
  }
  if (uri.startsWith(PALETTE_SCHEME)) {
    const preset = uri.slice(PALETTE_SCHEME.length).toLowerCase();
    const colors = PALETTE_PRESETS[preset];
    if (!colors) {
      throw new Error(`Unknown palette preset '${preset}'. Available: ${Object.keys(PALETTE_PRESETS).join(", ")}`);
    }
    return {
      uri,
      name: `Palette preset: ${preset}`,
      description: `${colors.length} hex colors`,
      mimeType: "text/plain",
      text: colors.join("\n") + "\n",
    };
  }
  throw new Error(`Unknown resource: ${uri}`);
}
