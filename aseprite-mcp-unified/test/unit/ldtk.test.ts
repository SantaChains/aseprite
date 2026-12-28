import { describe, expect, it } from "vitest";
import { buildLdtkProject, type LdtkProjectInput } from "../../src/core/ldtk.js";

const IID: [string, string, string] = ["i-root", "i-level", "i-layer"];

function base(p: Partial<LdtkProjectInput> = {}): LdtkProjectInput {
  return {
    levelName: "Level 1",
    layerName: "main map",
    tilesetName: "tiles!",
    tilesetRelPath: "tiles.png",
    gridW: 8,
    gridH: 8,
    levelW: 32,
    levelH: 32,
    cWid: 4,
    cHei: 4,
    tilesetCols: 2,
    tilesetRows: 2,
    opacity: 1,
    tiles: [
      { cx: 0, cy: 0, tileId: 1, flips: 0 },
      { cx: 1, cy: 1, tileId: 2, flips: 3 },
    ],
    iids: IID,
    ...p,
  };
}

describe("buildLdtkProject", () => {
  it("satisfies the minimal LDtk 1.5.3 schema required set", () => {
    const j = buildLdtkProject(base());
    for (const k of ["bgColor", "defs", "externalLevels", "iid", "jsonVersion", "levels", "toc", "worlds"]) {
      expect(j, k).toHaveProperty(k);
    }
    expect(j.jsonVersion).toBe("1.5.3");
    expect(j.externalLevels).toBe(false);
  });

  it("emits index-aligned tiles with LDtk flip bits and coordIds", () => {
    const j = buildLdtkProject(base()) as any;
    const li = j.levels[0].layerInstances[0];
    const ts = j.defs.tilesets[0];
    expect(ts).toMatchObject({ pxWid: 16, pxHei: 16, tileGridSize: 8, __cWid: 2, uid: 1, relPath: "tiles.png" });
    expect(li.gridTiles).toHaveLength(2);
    expect(li.gridTiles[0]).toMatchObject({ px: [0, 0], src: [8, 0], f: 0, t: 1, d: [0] });
    expect(li.gridTiles[1]).toMatchObject({ px: [8, 8], src: [0, 8], f: 3, t: 2, d: [1 + 1 * 4] });
    expect(li).toMatchObject({ __cWid: 4, __cHei: 4, __type: "Tiles", layerDefUid: 2, levelId: 1 });
    expect(li.__tilesetDefUid).toBe(1);
  });

  it("sanitizes identifiers but keeps relPath verbatim", () => {
    const j = buildLdtkProject(base()) as any;
    expect(j.defs.tilesets[0].identifier).toBe("tiles_");
    expect(j.levels[0].layerInstances[0].__identifier).toBe("main_map");
    expect(j.levels[0].identifier).toBe("Level_1");
    expect(j.defs.tilesets[0].relPath).toBe("tiles.png");
  });

  it("generates iids when not injected", () => {
    const j = buildLdtkProject(base({ iids: undefined })) as any;
    expect(j.iid).not.toBe("i-root");
    expect(j.levels[0].iid).not.toBe("i-level");
  });

  it("rejects out-of-layout tiles", () => {
    expect(() => buildLdtkProject(base({ tiles: [{ cx: 0, cy: 0, tileId: 4, flips: 0 }] }))).toThrow(/outside tileset/);
    expect(() => buildLdtkProject(base({ tiles: [{ cx: 9, cy: 0, tileId: 1, flips: 0 }] }))).toThrow(/outside level grid/);
    expect(() => buildLdtkProject(base({ tiles: [{ cx: 0, cy: 0, tileId: 1, flips: 7 as 0 }] }))).toThrow(/flips/);
  });
});
