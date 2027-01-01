# godot-terrain-verify — 真机验证 fxd.autotile_godot 产出的 TileSet .tres

`fxd.autotile_godot`（C++ kernel）生成 Godot 4 TileSet `.tres`（terrain set + peering bits）。
契约测试（`test-fx-op.bat`）只比字符串；本目录用**真 Godot 4.8 运行时**验证：

1. `.tres` 能被 `load()` 成 `TileSet`（字段、terrain 名字/颜色、tile data 全部落地）；
2. 每个 peering bit 读回来与 kernel 写入一致；
3. `TileMapLayer.set_cells_terrain_connect()` 真的能选中我们生成的瓦片；
4. 语义探针 `probe.gd`：证明 Godot 的 `-1` / 省略 peering bit 是**通配**（不约束邻居），
   所以 kernel 的 `pattern 0 -> 省略 bit` 映射是对的；
5. `tiles_physics.tres`：物理层、满格四边形碰撞多边形、单向属性与两层自定义数据（`int` / `string`）读回一致；
6. `sprites.tres`：`fxd.godot_sprites` 产出的 SpriteFrames 能被 `load()` 成 `SpriteFrames`，动画/帧/AtlasTexture 全部落地。

## 文件

| 文件 | 作用 |
|---|---|
| `generate-tres.lua` | 用真 aseprite 跑 `fxd.autotile_godot` / `fxd.godot_sprites`，写三个 `.tres`（顺带断言 kernel 输出） |
| `art/tiles.tres` | 生成的样例 TileSet（2 瓦片：草 terrain 0 / 泥 terrain 1） |
| `art/tiles_physics.tres` | 带碰撞多边形 + 自定义数据层的 TileSet |
| `art/sprites.tres` | `fxd.godot_sprites` 生成的 SpriteFrames |
| `art/tiles.png` | 64x16 四格测试贴图（`res://art/tiles.png` 被 tres 引用） |
| `verify.gd` | `SceneTree` 脚本：加载 tres + 位检查 + terrain 连接测试，失败退出码 1 |
| `probe.gd` | `SceneTree` 脚本：合成 TileSet 探针，验证 -1/省略 = 通配 |
| `project.godot` | 最小 Godot 4.8 工程 |

## 跑法（在仓库根目录）

```bat
build-ui\bin\aseprite.exe -b --script aseprite-docs\scripts\godot-terrain-verify\generate-tres.lua
set GODOT=D:\Steam\steamapps\common\Godot Engine\godot.windows.opt.tools.64_console.exe
%GODOT% --headless --path aseprite-docs\scripts\godot-terrain-verify --import
%GODOT% --headless --path aseprite-docs\scripts\godot-terrain-verify --script res://verify.gd
%GODOT% --headless --path aseprite-docs\scripts\godot-terrain-verify --script res://probe.gd
```

期望最后两行：`VERIFY OK`、`PROBE OK: -1 / omitted peering bit behaves as wildcard`。

## 踩过的坑（2027-01-01，Godot 4.8.stable.steam）

- **用 `*_console.exe`**：`godot.windows.opt.tools.64.exe` 在 Git Bash 里跑 `--script` 会挂住且无输出；console 版才有 stdout 并正常退出。
- **脚本必须自己 `quit()`**：`extends SceneTree` 的 `_init()` 里没 `quit()` 就一直循环（第一次跑没退出码，只能 kill）。
- **全新工程要先 `--import`**：否则 `res://art/tiles.png` 还没导入，`load()` 失败。
- **4.8 GDScript 没有 `TileSet.TERRAIN_MODE_CORNERS_AND_SIDES` 常量**（`set_terrain_set_mode` 在 GDScript 不可见）；mode 默认就是 0（角+边），`.tres` 写 `terrain_set_0/mode = 0` 即可。
- **`TileMapLayer` 没有 `get_cell_terrain()`**；用 `get_cell_tile_data(c).terrain`。
- 进程退出时会刷一堆 `ERROR: BUG: Unreferenced static string` / `RID allocations ... leaked at exit` —— headless + `--script` 的已知噪音，不影响结果，看 `VERIFY OK` / 退出码即可。
- **夹具限制**：`verify.gd` 没做多地形连通用例——夹具只有 1 个 terrain-0 瓦片（它要求自己的左/下/左下也是 terrain 0），
  terrain-1 瓦片的 terrain-0 邻居没法被这个瓦片表示。是夹具问题，不是导出缺陷。
