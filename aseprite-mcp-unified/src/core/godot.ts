// Godot 4 SpriteFrames .tres builder for export_godot.
// Format: gd_resource type="SpriteFrames" format=3, one AtlasTexture sub-resource
// per sheet rect, animations array with per-frame duration multipliers. Variable
// frame timing is preserved: speed = 1000/min(durationMs) fps, each frame's
// duration multiplier = durationMs/min.

export interface GodotRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface GodotAnimation {
  name: string;
  /** Indices into the sheet rects array (0-based, sprite frame order). */
  frameIndices: number[];
  /** Duration in ms per frame, parallel to frameIndices. */
  durationMs: number[];
  loop: boolean;
}

function fmt(v: number): string {
  const s = v.toFixed(4).replace(/\.?0+$/, "");
  return s === "" || s === "-" ? "0" : s;
}

function escName(name: string): string {
  return name.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function buildGodotTres(sheetBasename: string, rects: GodotRect[], anims: GodotAnimation[]): string {
  if (rects.length === 0) throw new Error("no sheet frames");
  if (anims.length === 0) throw new Error("no animations");
  for (const a of anims) {
    if (a.frameIndices.length !== a.durationMs.length) {
      throw new Error(`animation '${a.name}': frameIndices/durationMs length mismatch`);
    }
    if (a.frameIndices.length === 0) throw new Error(`animation '${a.name}' is empty`);
    for (const i of a.frameIndices) {
      if (i < 0 || i >= rects.length) throw new Error(`animation '${a.name}': frame index ${i} out of range`);
    }
  }

  // Rect reuse across animations: one sub-resource per distinct rect index.
  const used = [...new Set(anims.flatMap((a) => a.frameIndices))].sort((a, b) => a - b);
  const loadSteps = used.length + 2; // ext resource + sub resources + [resource]

  const lines: string[] = [];
  lines.push(`[gd_resource type="SpriteFrames" load_steps=${loadSteps} format=3]`);
  lines.push("");
  lines.push(`[ext_resource type="Texture2D" path="res://${sheetBasename}" id="1"]`);
  lines.push("");
  for (const i of used) {
    const r = rects[i];
    lines.push(`[sub_resource type="AtlasTexture" id="AtlasTexture_${i}"]`);
    lines.push(`atlas = ExtResource("1")`);
    lines.push(`region = Rect2(${r.x}, ${r.y}, ${r.w}, ${r.h})`);
    lines.push("");
  }
  lines.push("[resource]");
  const animBlocks = anims.map((a) => {
    const base = Math.min(...a.durationMs);
    const frames = a.frameIndices
      .map((idx, k) => `{\n"duration": ${fmt(a.durationMs[k] / base)},\n"texture": SubResource("AtlasTexture_${idx}")\n}`)
      .join(", ");
    return `{\n"frames": [${frames}],\n"loop": ${a.loop},\n"name": &"${escName(a.name)}",\n"speed": ${fmt(1000 / base)}\n}`;
  });
  lines.push(`animations = [${animBlocks.join(", ")}]`);
  return lines.join("\n") + "\n";
}
