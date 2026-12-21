// LDtk 1.5.3 project JSON builder for export_ldtk.
// Emits a minimal-but-complete .ldtk (MINIMAL_JSON_SCHEMA.json required set plus
// appBuildId/nextUid/identifier/world* which Project.fromJson expects): one
// external tileset PNG + one Tiles layer instance. Tile mapping is index-aligned:
// Aseprite tileset index N lands at tileset-PNG cell N, so LDtk tileId = index
// (cell 0 is Aseprite's reserved empty tile, empty in the PNG too).
// Flip bits follow the LDtk Tile spec: bit0 = X flip, bit1 = Y flip (Aseprite's
// diagonal flip has no LDtk equivalent in Tiles layers and is dropped).

import { randomUUID } from "node:crypto";

export interface LdtkTile {
  /** Tile grid column in the level. */
  cx: number;
  /** Tile grid row in the level. */
  cy: number;
  /** Aseprite tileset index (>= 1); equals the LDtk tileId. */
  tileId: number;
  /** LDtk flip bits: 1 = X, 2 = Y, 3 = both. */
  flips: 0 | 1 | 2 | 3;
}

export interface LdtkProjectInput {
  levelName: string;
  layerName: string;
  tilesetName: string;
  /** Relative path of the tileset PNG (LDtk relPath, relative to the .ldtk file). */
  tilesetRelPath: string;
  gridW: number;
  gridH: number;
  levelW: number;
  levelH: number;
  /** Level tile-grid dimensions. */
  cWid: number;
  cHei: number;
  /** Tileset PNG layout. */
  tilesetCols: number;
  tilesetRows: number;
  /** Layer display opacity 0..1. */
  opacity: number;
  tiles: LdtkTile[];
  /** Optional pre-generated iids [root, level, layer] (tests inject fixed ones). */
  iids?: [string, string, string];
}

function sanitizeIdentifier(name: string): string {
  const s = name.replace(/[^a-zA-Z0-9_]/g, "_");
  return /^[0-9]/.test(s) ? `_${s}` : s || "Unnamed";
}

export function buildLdtkProject(p: LdtkProjectInput): Record<string, unknown> {
  if (p.gridW < 1 || p.gridH < 1) throw new Error("invalid tile grid size");
  if (p.tilesetCols < 1 || p.tilesetRows < 1) throw new Error("invalid tileset layout");
  if (p.cWid < 1 || p.cHei < 1) throw new Error("invalid level grid size");
  for (const t of p.tiles) {
    if (t.tileId < 1 || t.tileId >= p.tilesetCols * p.tilesetRows) {
      throw new Error(`tileId ${t.tileId} outside tileset layout (${p.tilesetCols}x${p.tilesetRows})`);
    }
    if (t.cx < 0 || t.cy < 0 || t.cx >= p.cWid || t.cy >= p.cHei) {
      throw new Error(`tile at (${t.cx},${t.cy}) outside level grid ${p.cWid}x${p.cHei}`);
    }
    if (!Number.isInteger(t.flips) || t.flips < 0 || t.flips > 3) {
      throw new Error(`invalid flips ${t.flips} (0..3)`);
    }
  }

  const [rootIid, levelIid, layerIid] = p.iids ?? [randomUUID(), randomUUID(), randomUUID()];
  const tilesetName = sanitizeIdentifier(p.tilesetName);
  const layerName = sanitizeIdentifier(p.layerName);
  const levelName = sanitizeIdentifier(p.levelName);

  const gridTiles = p.tiles.map((t) => ({
    px: [t.cx * p.gridW, t.cy * p.gridH],
    src: [
      (t.tileId % p.tilesetCols) * p.gridW,
      Math.floor(t.tileId / p.tilesetCols) * p.gridH,
    ],
    f: t.flips,
    t: t.tileId,
    d: [t.cx + t.cy * p.cWid],
    a: 1,
  }));

  return {
    iid: rootIid,
    jsonVersion: "1.5.3",
    appBuildId: 0,
    nextUid: 3,
    identifier: "AsepriteExport",
    bgColor: "#404055",
    externalLevels: false,
    worldGridWidth: 256,
    worldGridHeight: 256,
    worldLayout: "Free",
    toc: [],
    worlds: [],
    defs: {
      entities: [],
      enums: [],
      externalEnums: [],
      levelFields: [],
      tilesets: [
        {
          __cWid: p.tilesetCols,
          __cHei: p.tilesetRows,
          customData: [],
          enumTags: [],
          identifier: tilesetName,
          padding: 0,
          pxHei: p.tilesetRows * p.gridH,
          pxWid: p.tilesetCols * p.gridW,
          spacing: 0,
          tags: [],
          tileGridSize: p.gridW,
          uid: 1,
          relPath: p.tilesetRelPath,
        },
      ],
      layers: [
        {
          __type: "Tiles",
          displayOpacity: p.opacity,
          gridSize: p.gridW,
          identifier: layerName,
          intGridValues: [],
          intGridValuesGroups: [],
          parallaxFactorX: 1,
          parallaxFactorY: 1,
          parallaxScaling: true,
          pxOffsetX: 0,
          pxOffsetY: 0,
          uid: 2,
          tilesetDefUid: 1,
        },
      ],
    },
    levels: [
      {
        __bgColor: "#404055",
        __neighbours: [],
        fieldInstances: [],
        identifier: levelName,
        iid: levelIid,
        pxHei: p.levelH,
        pxWid: p.levelW,
        uid: 1,
        worldDepth: 0,
        worldX: 0,
        worldY: 0,
        layerInstances: [
          {
            __cHei: p.cHei,
            __cWid: p.cWid,
            __gridSize: p.gridW,
            __identifier: layerName,
            __opacity: p.opacity,
            __pxTotalOffsetX: 0,
            __pxTotalOffsetY: 0,
            __tilesetDefUid: 1,
            __tilesetRelPath: p.tilesetRelPath,
            __type: "Tiles",
            autoLayerTiles: [],
            entityInstances: [],
            gridTiles,
            iid: layerIid,
            intGridCsv: [],
            layerDefUid: 2,
            levelId: 1,
            pxOffsetX: 0,
            pxOffsetY: 0,
            visible: true,
          },
        ],
      },
    ],
  };
}
