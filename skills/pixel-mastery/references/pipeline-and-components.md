# 资源管线、Aseprite 自动化与组件拆分（pipeline-and-components）

适用：搭图层组/Tags/Slices/Indexed 文档、批量导出序列帧、打图集、切图、瓦片无缝与 Blob47/Wang16、9-slice、换装与组件拆分、引擎导入。

## 1. Aseprite 对象模型与本仓库 Lua API 实证事实（真机 37/37 验证过，勿凭记忆猜）

- 结构层级：`Sprite` → `Layer`（普通图像层 `l.isImage == true` / 图层组 `l.isGroup == true` / Tilemap 层）→ `Cel`（`layer:cel(frameNumber)`，`cel.image` 是真实图像引用，`cel.position` 偏移）。Sprite 的 `sprite.layers` 是**顶层在前（Lua index 1 = 视觉最上层）**。
- **可见性属性是 `l.isVisible`（不是 `l.visible`）**；图像层判断是属性 **`l.isImage`（不是 `l:isImage()` 方法）**。判断组用 `l.isGroup`。
- **`Sprite.colorMode` 只读**：不能 `sprite.colorMode = ColorMode.INDEXED`！转换色深必须新建 `Sprite(w, h, ColorMode.INDEXED)` 逐像素映射或调 `apply_indexed.lua`。
- **Palette**：`Palette(n)` 建 n 槽位；`pal:setColor(i, color)` 的 `i` 是 **0-based**（槽 0 放 `Color({r=0,g=0,b=0,a=0})` 作透明色）；`sprite:setPalette(pal)`；`sprite.transparentColor = 0`。
- **`Sprite.colorMode` 枚举值**：RGB=0、GRAYSCALE=1、INDEXED=2（比较时用 `ColorMode.INDEXED` 常量，不要硬编码数字）。
- **Indexed 下 `img:getPixel(x,y)` 返回色板索引整数**（非 RGBA 打包值）；RGB 下返回打包色值，用 `app.pixelColor.rgbaR/G/B/A` 解包，`app.pixelColor.rgba(r,g,b,a)` 打包。`putPixel` 同理写原始值。
- **`frame.duration` 单位是秒**（读 `f.duration * 1000` 得毫秒）。
- **`tag.fromFrame` 返回 Frame userdata**：用 `.frameNumber` 取 1-based 帧号；`sprite:newTag(fromInt, toInt)` 传 1-based 整数。`aniDir` 整数 `0..3` 对应 `forward/reverse/pingpong/pingpong_reverse`。
- **Slice `center` 与 `pivot` 坐标均相对 slice 自身 `bounds` 左上角**（C++ `slice.h` 与 `doc_exporter.cpp` 已核实）：
  - 例：slice `bounds = {x=2,y=2,w=20,h=20}`，`center = Rectangle(4,4,12,12)`，`pivot = Point(10,10)`。
  - 无 center 时 `s.center` 返回 `nil`（`slice_class.cpp:63`）；写入时 `s.center = Rectangle(...)`、`s.pivot = Point(...)`。JSON 里 `center` 为 `{x,y,w,h}`，`pivot` 为 `{x,y}`，slice key 的 `"frame"` 为 **0-based**。
- **图层顺序（真机原生渲染实证，勿写反）**：`sprite.layers`（以及组内 `group.layers`）的 **index 1 / `stackIndex = 1` 是视觉最底层**，`stackIndex` 递增往上叠（索引 `#layers` 为顶层）。`sprite:newLayer()` / `newGroup()` 默认把新对象追加到顶部（表尾），所以按从底到顶的顺序依次创建即可，**不要画蛇添足设 `stackIndex = 1` 去“置顶”**。手动合成可见叶层时按 `1 → #layers` 正序绘制。`reorder_layer` 的 `position=1` 同理表示移到最底层。
- **`saveCopyAs` 与活动标签**：`saveAs`/`saveCopyAs` 可能切换 `app.activeSprite`；保存导出用 `saveCopyAs` 后恢复 `app.activeSprite` 并 `app.fs.isFile(path)` 复核文件落盘（`pixel_lib.safeSaveCopy` 已封装）。不改绑源 `filename`、不弄脏 saved 状态。
- **`app.fs.makeAllDirectories(path)` 收目录路径**（不要传文件路径）；`--script-param key=value` 只在第一个 `=` 处分割，值里逗号安全。

## 2. 自带原生 Lua 脚本（用 `aseprite.exe -b` 或 MCP `run_lua` 调用）

路径均相对技能根目录 `scripts/lua/`。无头 `-b` 模式 `security.cpp` 直接放行脚本权限（无弹窗）；隔离测试设环境变量 `ASEPRITE_USER_FOLDER` 指向临时目录避免读写真实 `aseprite.ini`。

### 2.1 `build_scaffold.lua` — 建原生文档骨架
```bash
aseprite -b \
  --script-param width=32 --script-param height=32 --script-param mode=indexed \
  --script-param palette=art/palette.hex \
  --script-param groups="body,fx" \
  --script-param layers="bg@body,body@body,outline@body,spark@fx" \
  --script-param frameCount=6 --script-param defaultDurationMs=100 \
  --script-param tags="idle:1:3:150:pingpong;walk:4:6:80:forward" \
  --script-param slices="panel:2:2:20:20:4,4,12,12:10,10:uiPanel" \
  --script-param out=art/knight.aseprite \
  --script scripts/lua/build_scaffold.lua
```
- `mode`：`indexed`（默认）或 `rgb`（RGB 模式若给 `palette` 也会装载色板供参考）。
- `groups` 与 `layers` 都是**从底到顶**的书写顺序（`bg` 在最底，`outline` 盖在 `body` 上）；`lname@group` 把层放进同名组，组不存在则放顶层。
- `tags` 格式：`name:from:to:durMs:dir`（1-based 帧号，多段用 `;` 分隔），该 Tag 范围内帧时长设为 `durMs`。
- `slices` 格式：`name:x:y:w:h:cx,cy,cw,ch:px,py:data`（center 和 pivot 均相对 slice 左上角；可省略后段）。
- 成功后 stdout 打印 `PIXEL_SCAFFOLD_OK ...`。可选 `closeAfter=true` 保存后干净关闭该文档。

### 2.2 `apply_indexed.lua` — 转成原生 Indexed 精确色板索引
```bash
# RGB/RGBA -> 新建原生 INDEXED 文档（保留图层组层级/可见性/不透明度/帧时长/Tags/Slices）
aseprite -b \
  --script-param input=art/knight_rgb.aseprite \
  --script-param palette=art/palette.hex \
  --script-param out=art/knight_indexed.aseprite \
  --script-param alphaThreshold=128 \
  --script scripts/lua/apply_indexed.lua
```
- `palette` 必填（hex 逗号串或 `.hex`/`.gpl` 路径，最多 255 个不透明色；槽 0 固定透明）。
- 映射方式：**OKLab 感知最近色**到槽 1..N；alpha < `alphaThreshold`（默认 128）的像素映射为索引 `0`。
- 若源已经是 INDEXED 且 `newSprite` 不为 `true`：原地重设色板并按**旧色板快照**重新映射每个像素索引（先快照旧色 RGB 再 `setPalette`，避免先改色板导致颜色读错）；结果通过 `saveCopyAs` 写到 `out`（除非 `out` 与输入相同，否则不覆盖源磁盘文件）。
- 输出后自检所有 cel 非透明像素索引合法性，打印 `PIXEL_INDEXED_OK`。
- 好处：Indexed 模式下像素存的是**色板槽位索引** → 改色板槽位颜色即可全帧瞬时换装（见 §6.3）。

### 2.3 `export_tags.lua` — 按 Tag 确定性导出 PNG + JSON
```bash
# 每个 Tag 一张图集 + 一份 JSON（推荐用于引擎按动作导入）
aseprite -b --script-param input=art/knight.aseprite --script-param outDir=out/tags \
  --script-param mode=per-tag --script-param jsonFormat=hash --script-param columns=4 \
  --script scripts/lua/export_tags.lua

# 合并成一张总图集（含 frameTags 区间），scale=2 整数最近邻放大
aseprite -b --script-param input=art/knight.aseprite --script-param outDir=out/sheet \
  --script-param mode=combined --script-param name=spritesheet --script-param columns=8 \
  --script-param scale=2 --script-param jsonFormat=array \
  --script scripts/lua/export_tags.lua
```
- `mode`：`per-tag`（默认，每个 Tag 输出 `<tag名>.png/.json`，局部帧号 0..n-1）或 `combined`（全帧按顺序平铺，JSON `meta.frameTags` 全局 0-based `from/to`）。
- 可选参数：`tags`（逗号分隔 Tag 名白名单）、`layers`（逗号分隔层名白名单）、`scale`（整数最近邻放大，默认 1）、`jsonFormat`（`hash` 默认 | `array`）。
- 输出 JSON 兼容 Aseprite 官方结构（`frames` 含 `frame/spriteSourceSize/sourceSize/duration`，`meta.frameTags`、`meta.slices`），另有 `export_manifest.json` 记录每个 sheet 的精确 `durationsMs`（供非均匀帧时引擎直接使用）。
- 实现保证：**不使用 `packed`**（顺序不稳定）、**不合并重复帧**（帧索引不错位）、只合成可见叶层（自底向上 alpha-over，父组隐藏整组跳过）、用完关闭临时 Sprite 并恢复活动标签。stdout 打印 `PIXEL_EXPORT_OK`。

## 3. MCP（aseprite-mcp-unified）优先通道与分工

当前会话若挂载了 `aseprite`（`aseprite-mcp-unified`）MCP，原生交互优先调 MCP，重计算审计/管线交给本技能脚本：

| 任务 | unified 工具名 | 关键参数与注意 |
|---|---|---|
| 建画布 | `create_sprite` | 显式指定宽高与 `colorMode`（如 `"indexed"`） |
| 高效画像素 | `pixel_map` | `palette`（单字符键→hex，`.`/空格不动，`#00000000` 擦除）+ `rows`；大图用 `rowsFile`/`jsonFile`；多帧用 `frames:[{frame,rows,palette?}]` 一次事务；`stamps`+`place` 复用部件。返回 `drawn/matrixRows/matrixCols` 核对没掉行，Indexed 下非色板色会吸附并报告 `snappedColors/paletteWarning` |
| 常规绘制 | `draw_pixels`, `draw_line`, `draw_rectangle`, `draw_circle`, `fill_area` | 直线/圆工具画完需按完美像素规则手修台阶 |
| 读像素/看画面 | `read_pixels`, `view_sprite` | `view_sprite` 可拿放大预览图；`read_pixels` 比对 hex 值，不比对返回键名（键名按频率重排） |
| 图层与帧 | `add_layer`, `set_layer_properties`, `list_layers`, `add_frames`, `copy_frame`, `set_frame_duration` | 时长参数用毫秒（`durationMs` / 参数名按 schema） |
| Tag 与动画 | `set_tag`（`name, from_frame, to_frame, direction`，帧号 1-based）, `compare_frames` | `set_tag` 不自动改帧时长，时长另用 `set_frame_duration` |
| 色板 | `get_palette`, `set_palette`, `lospec_import`, `color_ramp`, `list_palette_presets`, `apply_palette_preset`, `quantize_palette`, `remap_colors`, `set_color_mode`, `sort_palette` | `set_color_mode` 转 Indexed 后务必检查 `transparentIndex`/`warning`；`apply_indexed.lua` 对层级保留更可控 |
| 切片/瓦片 | `add_slice`, `list_slices`, `add_tilemap_layer`, `draw_on_tile`, `set_tiles`, `export_bta` | 注意引擎 tile index 0 空白约定 |
| 导出 | `export_image`, `export_spritesheet`, `export_tag`, `export_layer`, `export_godot`, `export_ldtk` | 后几个属 `advanced_export` 域，不在默认 `tools/list` 也可按名直调（自动启用） |
| 质量快检 | `lint_sprite`, `get_color_stats`, `get_bounds`, `outline` | `lint_sprite` 只查孤点/单连通，深度审计必须用本技能 `pixel_audit.py` |
| 任意脚本 / live | `run_lua`（MCP 内嵌脚本工具名是 `run_lua`） | 切活动标签页等期望操作需按后端规则传 `mutating:true`；live 下 `SAVE_FILE=false`（不自动存盘、保留撤销栈，用户 Ctrl+S 落盘） |
| 桥与连接状态 | `live_status`（`claim:true` 可让本客户端接管 GUI 画布）, `reload_bridge` | 多客户端共存用 `live_status` 查连接状态，不要互踢 |

## 4. 导出与图集铁律

1. **动画顺序**：绝不用 `packed`；用确定性行列顺序（`export_tags.lua` 或 `pixel_pipeline.py pack --layout rows --columns N`）。
2. **禁 `--merge-duplicates` 于动画**：合并相同帧会让代码按索引取帧错位（idle 第 4 帧与第 1 帧相同被删掉后整段错位）。
3. **防 GPU 渗色（bleeding）**：帧间距 `padding >= 2`；`--extrude 1` 把外圈像素向外复制 1px（含角部）消除线性采样溢出。
   - **extrude 只用于非动画/非裁剪对齐的静态 tile 图集**；动画帧或带 pivot 对齐的序列帧用 `padding` + 引擎 clamp-to-edge / Point 过滤，不要 extrude（否则 pivot 视觉偏移 1px）。
   - 若引擎开启线性过滤，UI 面板用 9-slice 或加大 padding，不要让相邻帧串色。
4. **Trim 裁透明边**：省空间但**必须读 JSON `spriteSourceSize` 和 `sourceSize`** 还原画布偏移，否则角色站姿乱跳。本技能 `export_tags.lua` 不裁边（全画布平铺，简单可靠）；`pixel_pipeline.py slice --trim` 会把偏移写进 `manifest.json`。
5. **POT（2 的幂）**：WebGL1/老主机用 `pack --pot`；现代 WebGL2/桌面不必强求。
6. **格式**：源文件 `.aseprite`（Git LFS），交换与引擎产物 PNG/GIF，**禁用 JPG**。

### 4.1 `pixel_pipeline.py` 命令速查（均 `uv run scripts/pixel_pipeline.py <sub>`）

| 子命令 | 用法与参数 | 输出与自检 |
|---|---|---|
| `slice` | `input --cell WxH [--margin N] [--spacing N] [--trim] [--out DIR] [--name "frame_{i:03d}"] [--allow-partial]` | 切出独立 PNG + `manifest.json`；默认画布不能被 cell 整除时报错退出 1，防静默丢边 |
| `pack` | `inputs... --out sheet.png [--layout rows\|columns\|maxrects] [--columns N] [--padding 2] [--extrude N] [--max-w N] [--json-format hash\|array] [--pot] [--manifest old_manifest.json] [--manifest-out manifest.json]` | 确定性排序（MaxRects-BSSF）打包；写后**重新读盘逐像素回证** `verified:true` 与 inner rect 无重叠；写同名 `.json`（Aseprite/TexturePacker 兼容） |
| `anim-check` | `input [--cols N --cell-w W --cell-h H] [--durations ms,...] [--churn-max 0.45] [--foot-drift-max 2] [--out-dir DIR] [--strict]` | 输出 `filmstrip.png` 与 `diff.png`（相邻帧差异红标），JSON 报色板 Jaccard/churn/脚漂/循环闭合 |
| `seam-check` | `tile.png [--grid 4] [--scale 2] [--ratio-max 1.5] [--strict] [--out preview_dir]` | OKLab 二阶差分曲率比（接缝/内部，+eps 防除零）+ 一阶差比值 + 左右/上下半区均值差；4×4 平铺、50% 偏移十字图 |
| `slice-9` | `panel.png --center x,y,w,h [--out-dir DIR]` | 切 9 块独立 PNG、生成 4 种目标尺寸平铺（角不拉伸）预览图、验证四角与源图逐像素一致（`cornerIntegrityVerified:true`），输出 Unity `border:[L,B,R,T]` 与 Godot `patch_margin_*`/`texture_margin_*` JSON |

## 5. 瓦片与地形：数学、无缝与自动图块

### 5.1 无缝基础砖（Seamless Tile）
1. 在 16×16 或 32×32（2 的幂）上先画内部，Aseprite GUI 开 `View > Tiled Mode > Tiled in Both Axes`（横版地面只开横向）。
2. 两轴偏移 50% 把接缝移到正中心十字，在**原调色板内**修掉接缝（禁模糊涂抹、禁新增中间色），偏移回去。
3. 露出网格的元凶：中心放一颗独特大石头、跨砖明暗渐变、强投影、细节堆一角。解法：**形状跨界延续**，变化只放内部。
4. **变体铁律**：16×16 做 3–4 个随机变体时，**外圈 1–2px（`x,y ∈ {0,1,14,15}`）必须与主砖完全一致**，保证任意两变体相邻无缝；运行时按权重随机（如 70/25/5）。草丛、碎石画在透明叠加层，不必烘每一对组合。
5. 验证命令：
   ```bash
   uv run scripts/pixel_pipeline.py seam-check tile.png --grid 4 --scale 2 --ratio-max 1.5 --strict --out seam_check
   ```
   二阶曲率比经验：正弦周期好砖实测 ~0.84，硬接缝坏砖 ~8.90。`--strict` 超阈值返回退出码 2。

### 5.2 地形过渡（Terrain Transition）
- 用**遮罩从两张完整地形砖 A、B 裁切合成**（遮罩为 A 取 A、为 B 取 B），再做一遍边界修饰 pass → 两侧天然与原砖无缝。
- 遮罩边界固定内缩（16px 砖对应约 2–3px），两端值相等（起止都在同一偏移）保证相邻格首尾一致，起伏 ±1px 且台阶 run ≥2。
- 边界 pass（左上光）：上地形外缘 1px 暗线、朝北/西内侧 1px 亮边、南/东侧下地形落 1px 投影。
- **翻转/旋转过渡砖会把受光边翻到背光面**——翻转后必须交换亮/暗边重做边界 pass，不能直接镜像。

### 5.3 自动图块数学与 `autotile` 工具
- **位权重**：
  - Blob47（8 邻）：`N=1, NE=2, E=4, SE=8, S=16, SW=32, W=64, NW=128`（0..255 共 256 原始掩码）。
  - **Canonical 规则**：角位仅当其两侧相邻边位同时为 1 时保留——NE 需 N&E、SE 需 E&S、SW 需 S&W、NW 需 W&N。映射后恰剩 **47 个规范掩码**。
  - Wang16（4 邻边）：`N=1, E=2, S=4, W=8` → 16 个掩码，适合道路、水管、墙线、UI 矩形。
  - **禁止旋转去重把 47 压成 14**：固定光源/固定边缘线方向下，旋转砖会把亮边转到暗边。
- **引擎对应**：Godot 4 `TerrainSet`（`Match Corners and Sides` = Blob47，`Match Sides` = 16，`Match Corners` = 13；用 `TileMapLayer` 而非弃用的 `TileMap`）；Tiled `wangsets`（Blob47 为 `mixed`、Wang16 为 `edge`）；LDtk `IntGrid` Auto-layer（3×3 规则）。RPG Maker MV/MZ A2 是 48px tile、quarter 24×24 拼 2×3 块（32→48 禁止 150% 缩放）。Dual-grid 用 4 角采样 16 格模拟平滑地形。

构建与验证命令：
```bash
# 目录模式：文件按 mask 编号映射（见 --numbering / --map-json），或传一张按规范掩码升序排列的 sheet PNG
uv run scripts/pixel_pipeline.py autotile tiles_dir --mode blob47 --tile 16x16 --out-dir out_autotile
# 文件名是 1..47 序号而非掩码值时：--numbering ordinal --one-based
# 显式映射（推荐最稳）：--map-json mask_map.json  （JSON 对象 {"0":"isolated.png","255":"full.png",...}，路径相对 --tiles 目录）
# 已知故意重复占位图时加 --allow-duplicates
```
- 校验失败条件：缺规范掩码或发现两掩码像素 SHA256 完全相同（复制粘贴顶替）→ **默认报错退出码 2**，同时在输出 JSON 的 `missingMasks` / `duplicateMaskGroups` 列出。
- 输出文件（均在 `--out-dir`）：
  - `autotile_blob47_<T>_8x6.png`：8 列 6 行图集，slot 0..46 按规范掩码**升序**放置，**第 48 格（slot 47）全透明**对应空白 tile。Wang16 输出 `autotile_wang16_<T>.png` 为 4×4。
  - `mask_lookup.json`：含 `byRawMask`（256 或 16 个原始掩码→`canonicalMask, slotIndex, col, row, pixelXY, asepriteTileIndex`）与 `byCanonicalMask` 字典。
    - `slotIndex` 是 **0-based 图集槽位 / Tiled `tileid`**；`asepriteTileIndex` 是 `slotIndex + 1`（**对应 Aseprite tile index，0 号留作空白 tile**；Wang16 同样偏移 1 以便统一约定）。
  - `autotile.tsj`：Tiled 1.10 格式，`wangsets` 中 `wangid` 顺序严格为 **`[N, NE, E, SE, S, SW, W, NW]`**（顶边、顶右角、右边……顺时针交替边与角；Wang16 的角位填 0）。
  - `test_scenes.png` 与 `test_scenes_grid.png`：8 种规范测试形状（孤立、1×5 横线、5×1 竖线、3×3 实心、L 内角、圆环内孔、十字四路交汇、固定种子随机地图）拼合预览 + 网格覆盖版，**必须读图目检内角/内孔/端头是否画对**。

## 6. 组件拆分（Component Decomposition）

### 6.1 静态道具、图标与 UI 组件
- 命名规范：`prop_<类别>_<材质>_<变体>`（`prop_crate_wood_a.png`）、`icon_<物品>_<属性>`（`icon_potion_red.png`），禁止 `新建图层2最终版.png`。
- 拆图流程：背景色键控或 Alpha 连通域切出物体（先查内嵌白/高光明细别误删）→ 去碎点 → 对齐项目 1× 逻辑网格 → 留 1–2px 安全边 → 标标准 pivot（道具底面中心 `bottom-center`、图标几何中心 `center`）→ `slice` 导出并写 manifest。
- **9-slice 九宫格**：四角不拉伸、四边单向平铺、中心平铺或纯色。
  - 角尺寸：16px 面板用 4×4 角（最小 12×12 用 3×3 角）；角放装饰母题，边与中心保持低细节且**边段自我平铺无缝**。
  - 血条/分割线用 **3-slice**（左帽 + 可平铺中段 + 右帽）。
  - Aseprite Slice `center` 已在本技能 `export_tags.lua` 导出 → 也可直接跑 `pixel_pipeline.py slice-9` 拿引擎参数。
- **Unity 与 Godot 参数差异（极易写反）**：
  - Unity `Image.type = Sliced/Tiled` 的 `sprite.border` 顺序是 **`[left, bottom, right, top]`**（L,B,R,T！不是 L,T,R,B），Mesh Type 必须 `Full Rect`，`Pixels Per Unit` 匹配像素尺度。
  - Godot `NinePatchRect` 用 `patch_margin_left/right/top/bottom`；`StyleBoxTexture` 用 `texture_margin_*`（注意 Godot 的 `texture_margin` 与内容边距区分）。
- **按钮四态共享同一 silhouette（绝不位移外框）**：normal（左上 1px 亮边、右下 1px 暗边）；hover（面明度 +1 阶）；pressed（倒角反转，面与文字向右下挪 1px）；disabled（去饱和去高光，明度仍可读）。
- **血条解剖**（16px 尺度）：1px 外框 + 3 行填充（高光行/固有色行/暗部行）+ 1px 暗槽 = 5px 高；变化加一条浅米白延迟条（damage trail）缓慢追赶。

### 6.2 角色模块化拆分（先选路线，别混着来）
- **路线 A：帧动画重绘/微改（像素质感最好，默认推荐）**
  - 图层命名：`body, head, hair, arm_front, arm_back, leg_front, leg_back, weapon, fx`（放进命名组或分层管理）。
  - 不变部件用 linked cel（共享 cel）或复制后只改局部帧；**绝不用骨骼把像素旋转 22°**（旋转必产生 mixel 与糊边，若必须转角度就重画该角度的像素簇）。
  - 各部件可在同一文档分层叠加导出（`export_tags.lua` 默认合成全部可见层；传 `layers` 参数可单独导某部件序列）。
- **路线 B：Paper-doll 部件换装 / 2D 骨骼（换装系统、Paper Doll 立绘）**
  - 按解剖部位切：Root → Torso → Head → Arm_L/Arm_R → Leg_L/Leg_R → Weapon_L → Cape。
  - **所有被遮挡区域必须补齐填满**：头发遮住的额头要画、披风遮住的背要画、腿并拢时被遮住的腿部要画全，否则摆姿势或换装立刻露洞。
  - 每部件独立 PNG（或逐帧 Slice）+ 关节旋转 pivot（Slice `pivot` 相对 slice 左上角，换算成画布绝对 pivot = `bounds.xy + pivot.xy`）。
  - 图层命名与父子关系严格固定，换装只替换同名部件 Sprite 或图集 region。

### 6.3 调色板替换（Palette Swap）——最快零误差的换装
三种路径按场景选：
1. **Indexed 色板槽位直接换色（首选，引擎内或 Aseprite 内）**：先用 `apply_indexed.lua` 把资产变成原生 Indexed（index 不动，槽 0 透明）。只替换衣服那条 ramp 所在的色板槽位颜色，**所有帧同时换装、零索引错位**。导出为 Indexed PNG（`snap --indexed` 或 Aseprite 导出 mode-P PNG）后，引擎 palette swap shader 用一张 1×N 的 LUT 纹理查表换色（批量精英怪/阵营色最佳）。本技能 `snap --indexed` 约定：**索引 0 = 透明槽**（色板第 0 槽 RGB(0,0,0) 且 PNG `transparency=0` 标记索引 0 透明），不透明色板颜色在**索引 1..N**，shader 查表时把索引 0 直通透明、索引 k（≥1）查 LUT 第 k 项。
2. **本技能 `swap` 子命令（RGB PNG 直接换）**：
   ```bash
   # 源红装 ramp（暗→亮）映射到目标蓝装 ramp（暗→亮），数量一一对应，保持明度结构
   uv run scripts/pixel_palette.py swap char.png \
     --from "#2b1420,#6e2434,#b83b45,#ef6a4c,#ffc078" \
     --to   "#142036,#223e6e,#2f6aa8,#4c9be0,#a4d8f8" \
     --sort-by-lightness --out char_blue.png
   ```
   默认精确 RGB 匹配（`--tolerance 0`）；`--tolerance >0` 时按 **OKLab 距离**容差匹配。`--sort-by-lightness` 把两个列表各自按 OKL L 升序配对，避免明度颠倒。
3. **精确 Replace Color（Aseprite GUI/Lua）**：tolerance=0 精确替换指定色，**禁用容差模糊替换**（差 1 就漏换或把皮肤一起换掉）。若源图被 JPG 压过或有几百种杂色，先 `snap` 对齐色板再换。

## 7. 引擎导入与 Git 协作

| 引擎 | 推荐路径 | 必配参数（漏一个必出事故） |
|---|---|---|
| Godot 4 | Aseprite Wizard 读 `.aseprite`，或导 PNG+JSON | Default Texture Filter = `Nearest`；纹理压缩 Lossless、Mipmaps Off；2D Snap Transforms/Vertices to Pixel；Stretch `canvas_items` + Aspect `integer`（或整数 viewport）；9-slice 用 `NinePatchRect` 或 `StyleBoxTexture`（像素风注意 `STRETCH`/`TILE` 行为差异）；地形 `TerrainSet` + `TileMapLayer` |
| Unity | 官方 `com.unity.2d.aseprite` Importer 或 PNG 导入 | Filter Mode `Point (no filter)`、Compression `None`、Mipmaps Off、Sprite Mode `Multiple`；9-slice 必须 Mesh Type `Full Rect`；Pivot 用 `Bottom` 对齐脚底或 Slice pivot；`border` 顺序 L,B,R,T；Sprite Atlas Padding ≥2–4；像素字体 UI Text 或 TextMeshPro 位图字体 |
| Phaser 3 / Web | PNG + `json-hash`/`json-array`（`export_tags.lua` 与 `pack` 直接兼容） | `pixelArt: true`、`roundPixels: true`、CSS `image-rendering: pixelated`；从 `meta.frameTags` 建 `this.anims.create({key, frames, duration/ frameRate, repeat})`，非均匀时长用每帧 `duration`；UI 用 BitmapText 像素字体 |
| LDtk | 直接读 `.aseprite` 或 spritesheet | `IntGrid` Auto-layer 用 3×3 规则生成 tile，变体用内置 `randomize` 权重；实体对齐 tile 尺寸倍数 |
| Git | `.aseprite` 与 `.png` 入 LFS | **第一天**写 `.gitattributes`：`*.png *.aseprite *.ase *.gif filter=lfs diff=lfs merge=lfs -text`；后补要 `git lfs migrate`。Godot 提交 `.import` 忽略 `.godot/`；Unity 提交 `.meta` 忽略 `Library/` |

**可重现构建纪律**：`.aseprite` 或参数化脚本是源码，导出 PNG/JSON 是编译产物。批量打包保留 `--manifest` / `--manifest-out` 记录输入与参数，CI 可随时重建验证；不要把手工改过的导出 PNG 当唯一源。
