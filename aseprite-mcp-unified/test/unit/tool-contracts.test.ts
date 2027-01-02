import { describe, expect, it } from "vitest";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { allTools, buildServer } from "../../src/server.js";
import { runLuaTool, ALLOW_LUA } from "../../src/tools/script.js";
import { CAP } from "../../src/backend/types.js";
import type { ToolDef } from "../../src/tools/registry.js";

// Contract gate for tool metadata exposed to MCP clients:
// 1. 100% non-empty parameter descriptions on all 90 default tools (+ run_lua).
// 2. Explicit 4-boolean MCP annotations on every tool, mutually consistent.
// 3. Correct semantic classification of read-only / destructive / open-world tools.
// 4. Annotations and parameter descriptions survive buildServer -> tools/list.

const HINT_KEYS = ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"] as const;

function toolByName(tools: ToolDef[], name: string): ToolDef {
  const t = tools.find((x) => x.name === name);
  expect(t, `tool ${name} registered`).toBeTruthy();
  return t!;
}

function checkAnnotations(t: ToolDef): void {
  expect(t.annotations, `${t.name} annotations`).toBeTypeOf("object");
  for (const k of HINT_KEYS) {
    expect(typeof t.annotations?.[k], `${t.name}.annotations.${k} must be boolean`).toBe("boolean");
  }
  expect(
    Boolean(t.annotations?.readOnlyHint && t.annotations?.destructiveHint),
    `${t.name} cannot be both readOnlyHint and destructiveHint`,
  ).toBe(false);
}

describe("tool contracts (descriptions + MCP annotations)", () => {
  const allDefault = allTools();
  const definitions = [...allDefault, ...(allDefault.some((t) => t.name === runLuaTool.name) ? [] : [runLuaTool])];

  it("registers 90 default tools (91 when ASEPRITE_MCP_ALLOW_LUA=1) with unique names", () => {
    expect(new Set(allDefault.map((t) => t.name)).size).toBe(allDefault.length);
    if (!ALLOW_LUA) {
      expect(allDefault).toHaveLength(90);
      expect(allDefault.some((t) => t.name === "run_lua")).toBe(false);
    } else {
      expect(allDefault).toHaveLength(91);
    }
    expect(definitions).toHaveLength(91);
  });

  it("has a non-empty .describe() on 100% of parameter schemas (hard 0-missing gate)", () => {
    const missing: string[] = [];
    let paramCount = 0;
    for (const t of definitions) {
      expect(typeof t.description === "string" && t.description.trim().length > 0, `${t.name} description`).toBe(true);
      const js = z.toJSONSchema(z.object(t.schema).strict(), { io: "input" }) as {
        properties?: Record<string, { description?: string }>;
      };
      for (const [pname, pschema] of Object.entries(t.schema)) {
        paramCount++;
        const desc = js.properties?.[pname]?.description ?? (pschema as unknown as { description?: string }).description;
        if (typeof desc !== "string" || !desc.trim()) missing.push(`${t.name}.${pname}`);
      }
    }
    expect(paramCount).toBeGreaterThan(400);
    expect(missing, `parameters missing description:\n${missing.join("\n")}`).toEqual([]);
  });

  it("declares all 4 boolean MCP annotation hints on every default + opt-in tool", () => {
    for (const t of definitions) checkAnnotations(t);
  });

  it("classifies read-only, destructive and open-world tools accurately", () => {
    const readOnlyNames = [
      "get_sprite_info", "read_pixels", "get_palette", "view_sprite", "list_layers", "list_frames",
      "list_slices", "get_slice_pixels", "lint_sprite", "get_bounds", "compare_frames", "get_color_stats",
      "measure_text", "aseprite_version", "backups", "changes",
    ];
    for (const name of readOnlyNames) {
      const t = toolByName(definitions, name);
      expect(t.annotations?.readOnlyHint, `${name}.readOnlyHint`).toBe(true);
      expect(t.annotations?.destructiveHint, `${name}.destructiveHint`).toBe(false);
    }
    // watch snapshot mutates internal baseline -> repeated calls are NOT idempotent.
    expect(toolByName(definitions, "changes").annotations?.idempotentHint).toBe(false);

    // Exports write output files: readOnlyHint must be false, destructiveHint false.
    for (const t of definitions.filter((x) => x.name.startsWith("export_"))) {
      expect(t.annotations?.readOnlyHint, `${t.name}.readOnlyHint`).toBe(false);
      expect(t.annotations?.destructiveHint, `${t.name}.destructiveHint`).toBe(false);
    }

    for (const name of ["create_sprite", "remove_layer", "remove_frame", "delete_tag", "delete_slice", "run_lua"]) {
      expect(toolByName(definitions, name).annotations?.destructiveHint, `${name}.destructiveHint`).toBe(true);
    }

    expect(toolByName(definitions, "lospec_import").annotations?.openWorldHint).toBe(true);
    expect(toolByName(definitions, "run_lua").annotations?.openWorldHint).toBe(true);
    expect(toolByName(definitions, "pixel_map").annotations?.openWorldHint).toBe(false);
  });

  it("passes annotations and parameter descriptions through buildServer tools/list (all domains enabled)", async () => {
    const stub = {
      kind: "batch" as const,
      capabilities: new Set<string>(Object.values(CAP)),
      exec: async () => ({ ok: true, data: { ok: true } }),
      cli: async () => ({ stdout: "", stderr: "" }),
      close: async () => {},
    };
    const server = buildServer(stub);
    const [c, s] = InMemoryTransport.createLinkedPair();
    await server.connect(s);
    const client = new Client({ name: "tool-contracts", version: "1" });
    await client.connect(c);
    try {
      const initial = (await client.listTools()).tools;
      expect(initial.length).toBeGreaterThan(20);
      for (const t of initial) {
        for (const k of HINT_KEYS) expect(typeof (t.annotations as Record<string, unknown> | undefined)?.[k]).toBe("boolean");
      }

      // Reveal every optional domain (CallTool adds the domain before arg validation).
      const domains = new Set(allDefault.map((t) => t.domain).filter((d): d is string => Boolean(d)));
      for (const d of domains) {
        const rep = allDefault.find((t) => t.domain === d)!;
        await client.callTool({ name: rep.name, arguments: {} });
      }
      const listed = (await client.listTools()).tools;
      if (process.env.ASEPRITE_MCP_TOOLS_LOCK !== "1") {
        const visibleCount = allDefault.filter((t) => !t.capability || stub.capabilities.has(t.capability)).length;
        expect(listed).toHaveLength(visibleCount);
      }
      const seen = new Set<string>();
      for (const t of listed) {
        seen.add(t.name);
        for (const k of HINT_KEYS) {
          expect(typeof (t.annotations as Record<string, unknown> | undefined)?.[k], `${t.name} tools/list ${k}`).toBe("boolean");
        }
        const props = (t.inputSchema.properties ?? {}) as Record<string, { description?: string }>;
        for (const [pname, ps] of Object.entries(props)) {
          expect(typeof ps.description === "string" && ps.description.trim().length > 0, `${t.name}.${pname} tools/list description`).toBe(true);
        }
      }
      if (process.env.ASEPRITE_MCP_TOOLS_LOCK !== "1" && process.env.ASEPRITE_MCP_TOOLS !== "core") {
        for (const t of allDefault) expect(seen.has(t.name), `${t.name} listed after revealing domains`).toBe(true);
      }
    } finally {
      await client.close();
      await server.close();
    }
  });
});
