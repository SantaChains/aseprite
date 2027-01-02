---@meta
-- Aseprite Lua API 完整 LuaCATS 类型定义（game-fx fork / Aseprite 1.3.18 同源绑定）。
-- 由 aseprite-docs/lua-api/scripts/build-lua-api.mjs 生成：字段与方法集合来自真机运行时元表快照
-- (api-runtime.json, debug.getregistry)，签名与类型经 C++ src/app/script/*.cpp 源码逐项核对。
-- 用法：在 .luarc.json 中设置 workspace.library = ["../aseprite-docs/lua-api"]（或包含本文件的目录）。
-- 注意：本文件描述原生 Aseprite 宿主 API，不含 MCP 桥/PRELUDE 注入的辅助全局。

--- `app.pixelColor` 像素编码函数库（普通 table，**只能用点号调用** `app.pixelColor.rgba(...)`，冒号会错位）
---@class PixelColorLib
---@field TILE_XFLIP integer # 瓦片翻转标志常量
---@field TILE_YFLIP integer # 瓦片翻转标志常量
---@field TILE_DFLIP integer # 瓦片翻转标志常量
--- 打包灰度+alpha 为 GRAYA pixel 值（a 默认 255）。
---@field graya fun(v: integer, a?: integer): integer
--- 取 GRAYA alpha 分量。
---@field grayaA fun(pv: integer): integer
--- 取 GRAYA 灰度分量。
---@field grayaV fun(pv: integer): integer
--- 打包为 RGBA 32-bit pixel 值（a 默认 255）。
---@field rgba fun(r: integer, g: integer, b: integer, a?: integer): integer
--- 取 RGBA 值的 A 分量（0..255）。
---@field rgbaA fun(v: integer): integer
--- 取 RGBA 值的 B 分量（0..255）。
---@field rgbaB fun(v: integer): integer
--- 取 RGBA 值的 G 分量（0..255）。
---@field rgbaG fun(v: integer): integer
--- 取 RGBA 值的 R 分量（0..255）。
---@field rgbaR fun(v: integer): integer
--- 打包瓦片索引与翻转标志（`TILE_XFLIP`/`TILE_YFLIP`/`TILE_DFLIP`）。
---@field tile fun(i: integer, flags?: integer): integer
--- 取瓦片值的翻转标志位。
---@field tileF fun(t: integer): integer
--- 取瓦片值的索引部分。
---@field tileI fun(t: integer): integer

--- 全局 `json` 模块（table + metatable）。**必须用点号 `json.decode` / `json.encode`，冒号调用会出错**（见 reference.md）
---@class JsonModule
--- 解析 JSON 字符串，返回 `JsonObject` userdata（对象/数组为 userdata，数字为 Lua float）。解析失败抛 Lua 错误。
---@field decode fun(text: string): JsonObject
--- 把 Lua table 或 `JsonObject` 编码为 JSON 字符串。空 Lua 表编码为 `'[]'`。
---@field encode fun(value: any): string

--- `fxd`：game-fx fork 内置程序化生成器命名空间（纯函数表，非官方上游 Aseprite API）
---@class FxdModule
--- **命名空间**（不是可调用函数）：T1「重复上一个命令 / 微调重跑」，复用 `fxd.macro` 的常驻结构化历史环（Word 重复上一个操作 + 可选覆盖参数）。因为 `repeat` 是 Lua 保留字，命名空间名为 `again`。原生命令对应 `Edit > Repeat Last Command`（`app.command.RepeatLastCommand{[overrides]}`，可绑 `Ctrl+Shift+Y`）。 - `last([overrides]) -> true | false, error`：以**当前**前景色/选区/图层/帧原地重放最后一条历史命令（**不做状态归一化**，这是微调用的意图）；覆盖表按参数 id 合并进原参数（如 `fxd.again.last{ width = 48 }`），其余参数保持录制值；新技术命令强制 `ui = false` 避免弹窗； - `lastN(n[, overrides]) -> true | false, error`：依次重放最后 n 条； - `info() -> commandId|nil`：最近一条历史命令 id，便于核对将重复什么； - `clear()`：清空历史环； **行为约定**：`ui = true` 的交互步骤显式返回 `false, "... requires interactive dialog input"`，不盲重放；每次重放产生独立 undo 步；重复动作本身不入历史环（避免连按自指递归）。
---@field again table
--- IntGrid 自动瓦片规则引擎（LDtk 式；返回输出后的 cells 数组）。grid = `{ w, h, cells = {...}, outsideValue? }`：w/h 1..8192 且 w·h ≤ 2^22，cells 长度必须等于 w·h（0=空）；`outsideValue`（整数默认 0，也可写在第 4 个参数 opts.outsideValue）指定越界格读取到的值，用于「地图外视为实心/泥土」自动包边。rules 数组每项 `{ matchValue, outValue, pattern, pw, ph, chance, checker, modX, modY, modOffsetX, modOffsetY, groupId }`：pattern 长度必须等于 pw·ph（pw/ph 1..31，乘积 ≤ 961；0=通配、-1=必须为空、n>0=必须等于 n，且中心格必须等于 matchValue；无 pattern 时默认 3×3 通配），chance 0..1。seed 0..4294967295 默认 1。规则按顺序逐格判定，首个匹配生效并写入 outValue。
---@field autotile fun(grid: table, rules: table, seed?: integer, opts?: table): table
--- 把 autotile 规则导出为 **Godot 4 TileSet `.tres` 文本 + terrain peering bits**（2027-01-01）。3×3 规则 pattern 直接映射 peering bit：0 通配=不写（无约束）、-1=空白空格、n>0=地形 n-1（terrain set 0；中心地形 = matchValue-1；outValue n → 图集索引 n-1，按 `columns` 排）。opts：`texture`（默认 `"res://tiles.png"`；**原样写入 `.tres` 的 ExtResource path，必须自带完整 `res://` 前缀**如 `"res://art/tiles.png"`——传 `"art/tiles.png"` 会被 Godot 按相对 `.tres` 所在目录解析成 `res://art/art/tiles.png` 导致 Parse Error）、`tileW`/`tileH`（16）、`columns`（8，≥1）、`margin`/`separation`（0，≥0）、`terrainNames`（数组，索引 0=值 1）；物理与自定义数据：`collision`（默认 false，每个瓦片写满格四边形碰撞多边形到 `physics_layer_0`）、`oneWay`（默认 false）、`oneWayMargin`（默认 1）、`collisionLayer`/`collisionMask`（默认 1）、`customData`（`{ name, type, values = { [outValue] = 字面量 }, default }` 数组，type 为 `int`/`bool`/`float`/`string`/`color`/`vector2i`）。返回 `{ tres = 完整 .tres 文本, warnings = {字符串...}, tiles = { { outValue, x, y, terrain, bits = { top_side/top_right_corner/right_side/bottom_right_corner/bottom_side/bottom_left_corner/left_side/top_left_corner } } } }`（bits 只含写入位，通配为 nil）。规则限制：非 3×3 跳过并警告；chance<1、checker、modX/modY 无法用 Godot 静态地形位表达，仍导出静态位并各出一条警告；同一 outValue 两条规则位型不同时首条生效并警告，完全相同的重复静默去重；输出按 outValue 升序。
---@field autotile_godot fun(rules: table, opts?: table): table
--- 把 autotile 规则导出为 **LDtk 1.5.3 `AutoRuleDef` JSON 数组**（以及可选的完整 `.ldtk` 工程骨架，已通过官方 JSON_SCHEMA 校验，2027-01-01）。pattern 映射：0 通配/忽略 → LDtk `0`、-1 要求空 → `-1000001`（`-AUTO_LAYER_ANYTHING`，常量值 1000001）、n>0 → `n`；`outValue` → `tileRectsIds`（行主序图集索引 `outValue-1`，按 columns 排）；`project=true` 时预计算 `autoLayerTiles[].d = [ruleUid, coordId]`（LDtk 1.5.3 据此建 `autoTilesCache`，缺失会在 Ctrl+S 时清空自动瓦片）；`chance`/`checker`/`modX`/`modY`/`modOffsetX`/`modOffsetY` 一一对应 `chance`/`checker`/`xModulo`/`yModulo`/`xOffset`/`yOffset`。opts：`groupName`("Rules")、`groupUid`/`firstRuleUid`(1)、`project`(false，true 时返回 `project` 字段)、`identifier`/`levelIdentifier`/`layerIdentifier`/`tilesetIdentifier`/`tilesetRelPath`、`gridSize`(16)、`tilesetUid`/`layerUid`/`levelUid`、`columns`/`rows`(8)、`levelW`/`levelH`(16)、`intGrid`(行主序数组)、`intGridNames`。返回 `{ rules = JSON 数组字符串, count = 规则数, warnings = {...}, project = 完整 .ldtk JSON（仅 project=true） }`。同一规则组按 uid 升序输出；冲突首条生效并警告；非 3×3/chance<1/checker/mod 警告但仍静态导出。
---@field autotile_ldtk fun(rules: table, opts?: table): table
--- Ulichney void-and-cluster 蓝噪声阈值矩阵生成器（C++ 纯内核，周期 toroidal 能量场，σ=1.5 高斯核 ±4σ 截断，固定 seed 完全确定）。opts：`w`（别名 `width`，1..256 默认 64）、`h`（别名 `height`，1..256 默认 = w）、`seed`（整数默认 12345）。返回 `{ w, h, values, ranks }`：`ranks` 是 1-based 整数数组，严格构成 `0..w*h-1` 的排列；`values` 是对应阈值 `(rank+0.5)/(w*h)`（∈(0,1)，1-based 行主序），整个返回表可直接作为 `fxd.map_palette(img, pal, { mode='bayer', ditherMap = bn, amount = 255, space = 'rgb' })` 或 `quantize`/`gradient_map` 的 `ditherMap` 使用（也可喂给溶解遮罩等程序化阈值场）。注意单位与均值契约：`map_palette` 的 bayer 模式是在 RGB 上加 `(thr-0.5)*amount` 线性偏移再最近色匹配，要复现精确的线性亮度阈值面积占比（如黑白 50% 灰全图均值 ≈ 128）须配 `space='rgb', amount=255`；若用默认 `space='oklab'`，阈值以调色板 OkLab L 中点为界（黑白 L=0.5 对应线性灰约 103），是感知亮度阈值效果而非线性 50% 面积。
---@field blue_noise_map fun(opts?: table): table
--- 解析式缆绳/摆动条带单帧生成（周期 totalFrames 无缝；frame 0-based，totalFrames ≥ 1）。opts: `width`/`height`（1..8192 默认 64）、`x0`/`y0`/`x1`/`y1`（默认 0.15·w、0.25·h、0.85·w、y0）、`cables`（1..64 默认 1）、`seed`、`spread`（端点垂直散布像素默认 0）、`sag`（沿重力方向垂度像素默认 0.2·w）、`gravityAngle`（重力方向角度，**度**，默认 90 = 向下）、`anchorMode`（`'both'` 默认或 `'start'`）、`swing`（**像素位移幅度**默认 4，不是角度！）、`cycles`（默认 1）、`phase`（**圈数 turns**，默认 0，0.25 = 1/4 周期）、`segments`（2..1024 默认 32）、`thickness`（0.25..256 默认 2）、`thicknessEnd`（<0 用 thickness）、`color`/`outlineColor`（`'＃rgb'`/`'＃rrggbb'`/`'＃rrggbbaa'` 或 `{r,g,b,a}` 表）、`outline`（默认 false）。
---@field cable fun(opts: table, frame: integer, totalFrames: integer): Image
--- CIELAB L* 通道对比度受限自适应直方图均衡 CLAHE（G7 阶段①独立算子，RGB Image → 同尺寸新 Image，不修改输入）。先把像素转 CIELAB（D65），只对 L*（0..100）做处理并保留 a*、b*，因此不会改变色相 hue 与色度方向（色域外经 sRGB gamut 截断到最近字节色）。先施加全局对比度增益 `L_g = clamp01(((L-meanL)*(1+contrast)+meanL)/100)*100`；`clipLimit > 0` 时再按 `tiles` 网格计算各 tile 256-bin L* 直方图，超过 `max(1, clipLimit*N/256)` 的柱削峰均摊后求累积分布 CDF（扣除首非空 bin 前的质量 cdfMin 做端点归一化），最后按像素位置对相邻 4 个 tile 中心的双线性插值映射值（消除 tile 网格接缝块效应）。**窄色域/平坦保护**：非空 bin 跨度 `bMax-bMin <= 1` 的平坦 tile 用恒等映射（返回实际 `L_g`），防止纯色块被直方图均衡拉到中间灰。`opts.clipLimit`（0..10 默认 1.8，0 = 关闭局部均衡只做全局对比度，甜区 1.5–2.0）；`opts.tiles`（1..64 默认 8，每轴 tile 数，内部钳到不超过宽高像素数）；`opts.contrast`（-0.9..2 默认 0.10，全局 L* 对比度增益偏移）。
---@field clahe fun(src: Image, opts?: table): Image
--- **命名空间**（不是可调用函数）：`fxd.color.*` 暴露内核色彩空间数学，与 `fxd.quantize` 内部使用的实现同源（OkLab 白点 L=1.000000、往返误差 ≤ 2/255；HSV 往返 ≤ 1/255）。颜色参数接受 Aseprite `Color` userdata **或** `{r,g,b,a}` 表（0..255；a 缺省 255）。子函数：`toOklab(c) -> {L,a,b}`；`fromOklab(L,a,b[,alpha]) -> {r,g,b,a}`；`toHsv(c) -> {h,s,v}`（h 为圈数 [0,1)）；`fromHsv(h,s,v[,alpha])`；`deltaE(c1,c2) -> number`（CIE76 over OkLab，红-绿 ≈ 0.520、红-暗红 ≈ 0.273）；`deltaE2000(c1,c2) -> number`（CIELAB CIEDE2000 色差，kL=kC=kH=1，通过 Sharma 34 对标准数据验证误差 <1e-4）；`gamutMapOklch(L, C, hDeg[, alpha]) -> {r,g,b,a}`（L 钳到 0..1、C 取 0..2、色相角单位为度，固定 L 与色相二分最大合法彩度以落入 sRGB 色域，不产生色偏）；`luminance(c) -> 0..1`（Rec.709）；`nearest(palette, c[,space[,skip]]) -> 1-based index|nil`（space `'oklab'` 默认/`'rgb'`/`'yiq'`/`'ciede2000'`，skip 为 1-based 排除索引，平局取最小索引）。
---@field color table
--- 查询命令当前是否可用（菜单灰置等价物）：返回 `boolean`；id 不存在或无 GUI 上下文返回 `nil`（区别于 false：`nil`=不存在，`false`=存在但禁用）。id 为数字时按 `luaL_checkstring` 语义转字符串（'5' 不存在 → nil）。
---@field commandEnabled fun(id: string): boolean|nil
--- 返回**全部已注册命令 id** 的字节数序数组（2027-01-02 实测 188 个，含滤镜/导出/变换/CommandPalette 等 `app.command` 可调用的一切）。`app.command` 的 `__index` 是函数，脚本无法枚举——本函数是唯一的发现途径。全部 id 均可经 `app.command[id]{params}` 调用。
---@field commands fun(): table
--- 连通域去孤岛/碎点清理（K11 / G1，RGB Image → 同尺寸新 RGBA Image，不修改输入图）。把**完全相同 RGBA** 的非透明像素聚成连通分量（`connectivity` = `4` 默认或 `8`，亦可用 `connectivity8` 布尔），面积严格 `< minArea`（1..4096 默认 2；`minArea=1` 原样返回）的分量作为候选：① 开启 `keepSharpCorners`（默认 true）时，45° 细斜线（含端点）与尖角凸点会被保护不被削平；② 其余候选替换为**周围 8 邻域外圈出现次数最多的已有颜色**（平票按与自身 OkLab 距离更近者取胜，仍平则按 RGBA 字典序），**所有替换统一基于原始快照计算，无顺序级联**；③ 完全被透明包围的孤立点（外圈无任何不透明邻居）在 `eraseOrphans=true`（默认）下擦为全透明，传 false 则保留。严格保证：**输出颜色集合 ⊆ 输入颜色集合**，且不透明输入永远不会产生透明像素，输入中的透明像素位置永不改动。常用于 `quantize`/`map_palette` 之后清理抖动碎点、照片转像素清理毛边、拼豆图纸去杂豆。
---@field despeckle fun(src: Image, opts?: table): Image
--- 置换扭曲：用 map 驱动 src 采样，返回 src 同尺寸新图（两张图都必须是 RGB 模式）。opts: `mode`（`'linear'` 默认、`'vector'`、`'angle'`、`'gradient'`、`'radial'`、`'zoom'`，或 `'0'`..`'5'`）、`strength`（像素默认 16，作为 strengthX/strengthY 缺省）、`strengthX`/`strengthY`（绝对值 ≤ 1e6；angle/radial/zoom 只用 strengthX；Linear/Vector/Gradient 用 strengthY）、`mid`（默认 0.5）、`angleOffset`（单位**度**，默认 0）、`centerX`/`centerY`（默认 0.5）、`wrap`（默认 true）、`nearest`（默认 true；false 为双线性采样）。
---@field displace fun(src: Image, map: Image, opts?: table): Image
--- 参数驱动曲线（严格以 totalFrames 为周期）。type = `'sine'` 或 `'wiggle'`；opts 可省略/表：`base`（默认 0）、`amplitude`（默认 1）、`cycles`（默认 1）、`phase`（默认 0）、`seed`（wiggle 用，默认 1）；frame 0-based，totalFrames ≥ 1。
---@field driver fun(type: string, opts?: table, frame: integer, totalFrames: integer): number
--- 误差扩散抖动到精确调色板（RGB Image 返回同尺寸新图）。palette：整数数组（1..1024 条），每项是 Aseprite 打包 RGBA 像素值，低字节为 R（即 `app.pixelColor.rgba(r,g,b,a)` / `palette:getColor(i)`，十六进制写作 `0xAABBGGRR`），范围 0..4294967295。opts: `kernel`（`'fs'` 默认 Floyd–Steinberg、`'jjn'`、`'atkinson'`、`'stucki'`（/42 保真误差、比 JJN 更锐）、`'burkes'`（/32 两行核）、`'sierra'`（/32 三行核））、`serpentine`（默认 true）、`noserpentine`（旧参数，true 关闭蛇形扫描，与 serpentine 取 AND）。Alpha 通道也参与扩散并与调色板 alpha 匹配。若需要 OkLab 感知最近色或 Bayer 调色板抖动，改用 `fxd.map_palette`。
---@field errdiffuse fun(src: Image, palette: table, opts?: table): Image
--- 确定性调色板提取（G5b，C++ 纯内核，不修改输入 RGB Image）。先把源像素聚合为按 packed RGBA 规范排序的带权重唯一色集合，再做初切与可选 K-means 精修。opts：`method`（`'varbox'` 默认：贪心选择精确三维簇心 SSD 减量（方差缩减收益）最大的盒子与最佳切点，只在真实坐标边界下刀——深暗纹理背景中 1% 面积的亮红强调色在 `maxColors=4` 下可被单独分出，即使 `kmeans=0` 不精修也不丢，而朴素像素频次中位切分 `'median'` 基线在同一用例会丢失该强调色；`'median'` 也是标准对照基线）、`space`（`'oklab'` 默认或 `'rgb'` 聚类距离空间）、`snapToSource`（默认 true：代表色取最接近簇重心的真实源像素色（centroid-nearest medoid），若撞车则顺延该簇次近未占用源色，保证每色都是源图真实像素；false 用簇重心四舍五入色）、`skipTransparent`（默认 true：忽略 alpha=0 像素）、`kmeans`（精修迭代数 0..32 默认 6，0 为纯初切）、`packed`（默认 false；true 时 `colors` 元素为打包 RGBA 整数）。返回 `{ colors = {...}, counts = {...} }`：`colors` 两两不重复、按覆盖像素频次降序排列，数量为 1..`maxColors`（若无有效像素则两个数组皆空）；`counts` 是把全部参与统计的像素重分配给最近返回色后的覆盖数，总和恒等于参与统计的像素总数。注意：K-means 迭代（默认 6 次）有时也能从 `'median'` 初切结果里救回小簇，做算法对比演示时设 `kmeans = 0` 可对比纯初切能力。
---@field extract_palette fun(src: Image, maxColors: integer, opts?: table): table
--- Godot 4 `SpriteFrames` `.tres` 文本生成（C++ kernel 版，与 TS `buildGodotTres` 输出字节一致；2027-01-01）。opts：`sheet`（默认 `"sheet.png"`；**传不含 `res://` 前缀、相对项目根的路径**如 `"art/slime_sheet.png"`，C++ 会自动拼 `"res://" + sheet`——传 `"res://art/..."` 会生成 `res://res://...` 双前缀，与 `autotile_godot.texture` 约定相反，真机已踩坑确认）、`rects = { { x=, y=, w=, h= }, ... }`、`anims = { { name=, frames={1-based 索引...}, durations={毫秒...}, loop=true }, ... }`（durations 省略时每帧 100ms，loop 默认 true；`frames` 为 1-based rect 序号，Lua 绑定层自动 -1 转 0-based）。每个被引用到的不同 rect 生成一个 `AtlasTexture_<rectIndex>` 子资源（按 rect 索引升序）；动画 fps = 1000 / min(durationMs)，每帧 duration 倍率 = durationMs / min(durationMs)；`load_steps` = 不同 rect 数 + 2。返回 `{ tres = "..." }`；输入非法时抛错。
---@field godot_sprites fun(opts: table): table
--- 亮度→色带映射（RGB Image 返回同尺寸新图）。六家竞品（Aseprite 核心/Resprite/Pro Motion/LibreSprite）均无原生 gradient map，本算子为差异化补充（见 competitor-research.md §2026H2）。stops：`{ pos = 0..1, color = 打包 RGBA 整数 }` 数组（1..1024 条，color 低字节 R 同 errdiffuse 约定，即 `app.pixelColor.rgba(r,g,b,a)`），内部按 pos 稳定排序（相等 pos = 硬边界，按声明序），空数组 = 原图恒等返回。opts: `space`（亮度来源：`'luma'` 默认 Rec.709、`'oklab'` OkLab L、`'value'` max(r,g,b)）、`interp`（段间插值：`'oklab'` 默认、`'rgb'`）、`alphaMode`（`'keep'` 默认保留源 alpha、`'opaque'` 用 ramp 的 alpha（段内线性插值）、`'multiply'` 源 alpha × ramp alpha）、`gamma`（输入曲线指数 0.01..100 默认 1，>1 变暗 <1 变亮）、`dither`（true 关闭插值，每像素按有序 Bayer 在相邻两色标间硬切——经典像素画 gradient map 抖动，输出只含色标色，默认 false）、`bayerSize`（2/4/8 默认 4，仅 dither 时生效）、`ditherMap`（可选自定义阈值矩阵：`{ w, h, values }` 或 RGB `Image`，周期平铺替代 Bayer）。低于首/高于尾 stop 钳制到端点色。确定性：同输入同输出。
---@field gradient_map fun(src: Image, stops: table, opts?: table): Image
--- 高度图沿光源方向 ray-march 投射阴影遮罩（K5，C++）。返回同尺寸不透明灰度 `Image`（255=全亮，0=全阴影）。`opts.angle`（别名 `angleDeg`）为屏幕空间**指向光源**的方向角（默认 135°；0=右、90=下），`opts.elevation`（别名 `elevationDeg`）光源仰角 0..90 默认 35°（≥89.9° 垂直顶光无阴影），`opts.heightScale`（别名 `scale`）为高度图全白（h=1）相对全黑（h=0）的世界高度（像素单位，默认 16，范围 (0..10000]——高度采样为 Rec.709 亮度 0..1，内部统一换算到像素高度后与 `tan(elevation)*t` 比较），`opts.softness` 半影宽度（占 `heightScale` 的比例，0..2 默认 0，0=硬阴影），`opts.wrap` 默认 false。平坦高度输出恒为全 255。可与 `fxd.height_to_normal` 配对用于 Blender 法线/材质通道。
---@field height_shadow fun(src: Image, opts?: table): Image
--- 高度图→切线空间法线贴图（K5，C++ 中心差分）。src 为 RGB Image（高度取 Rec.709 亮度 0..1），返回同尺寸不透明 RGBA `Image`：平坦高度严格等于 `(128,128,255,255)`。默认 OpenGL 法线约定（绿通道 +Y 向上；屏幕上方更陡时 g > 128），`opts.flipY = true` 切 DirectX 约定。opts：`strength`（梯度强度 0..256 默认 4）、`wrap`（默认 false；true 时边界跨缝采样无缝）、`flipY`。
---@field height_to_normal fun(src: Image, opts?: table): Image
--- 保边象限预平滑 Kuwahara（G7 阶段②独立算子，C++ 积分图 SAT 加速 O(w·h) 与半径无关，RGB Image → 同尺寸新 Image，不修改输入）。在每个像素处取四个重叠的 `(r+1)×(r+1)` 象限（左上/右上/左下/右下，共享中心像素，越界坐标钳制复制边界），计算三通道 R,G,B 方差的均值作为象限方差。`opts.radius`（0..32 默认 4，0 原样恒等返回，最大钳到 32）；`opts.mode`（`'classic'` 默认：直接选方差最小的象限均值，硬边界两侧绝不互相污染、不产生高斯灰带；`'generalized'`：广义 Kuwahara 加权均值，权重 `w = 1/(1+var255^q)`，`var255` 为 0..255 平方单位的三通道平均方差）；`opts.sharpness`（0.05..4 默认 1.0，即广义公式指数 `q`，越大越接近 classic 硬切）。输出 alpha 严格等于源像素 alpha。照片转像素推荐在缩小前先跑 `fxd.kuwahara`，半径甜区 `r ≈ 原图短边/(gw×3)` 常取 3–8（r>12 会抹平五官细节）。
---@field kuwahara fun(src: Image, opts?: table): Image
--- 返回 fxd 的子命名空间名数组（当前为 `{ 'color', 'palette', 'macro', 'again' }`）。命名空间下再有函数，如 `fxd.color.deltaE`、`fxd.palette.sortPermutation`、`fxd.macro.history`、`fxd.again.last`。
---@field listNamespaces fun(): table
--- 返回 fxd 已注册的全部**操作**名数组（从注册表派生，单一真源）：图像/生成类操作。不含内省函数（listOps/listNamespaces/commands/commandEnabled）与命名空间（见 listNamespaces）。
---@field listOps fun(): table
--- **命名空间**（不是可调用函数）：命令级宏录制器（Adobe Actions 等价物，2027-01-01；见 `aseprite-docs/ecosystem-integration.md` §五）。录制的是成功执行的 `app.command.*` 命令及**生效参数**，序列化的目标语言就是 Lua，可直接进 Scripts 菜单 / `-b --script` 批处理 / MCP `run_lua`。子函数： - `start()`：清空上次步骤并开始录制（同时在脚本头记录当前精灵尺寸/颜色模式/图层/帧/选区的上下文注释）；`stop()`：停止录制（保留步骤）；`clear()`：清空步骤（**不动 history 日志**）； - `isRecording() -> boolean`；`stepCount() -> integer`； - `history([n]) -> {"app.command.X{...}", ...}`：**常驻命令日志**（Blender Info 等价物），不按录制键也在记录最近 64 条成功命令，oldest→newest；可选 n 只取最后 n 条。复制其中一行即可当宏用； - `fromHistory(n) -> integer`：把 history 的最后 n 条复制进步骤表——没按录制键做的工作事后也能存成宏，返回追加数； - `generateLua([opts]) -> string`：生成带时间戳/上下文注释、`-- step N: id` 编号的可运行 Lua 脚本；`opts = { transaction = true }` 时整体包进 `app.transaction(function() ... end)`（整个回放=一个 undo 步，仅限单文档步骤序列）；GUI 对话框命令未捕获到参数时降级为带显式注释的 `ui = true` 交互步骤，回放时重开原对话框； - **回放状态归一化**（默认开启，`opts.restore = false` 关闭）：`start()` 抓取前景色/活动图层/活动帧/选区快照，`generateLua` 在步骤前发出可执行恢复代码（`app.fgColor = Color{...}`、按索引恢复图层帧、`Selection(Rectangle{...})` 或 `Selection()` 清除杂散选区），全部包在 `if app.activeSprite then` 守卫里，回放从录制时的状态起步； - **参数化**（`opts.parameterize = true`）：标量参数（bool/int/double，`ui` 除外）提到脚本顶部共享表 `local P = { ... }`（默认值 = 录制值），步骤里以 `P.<id>` 引用——改一个值重跑，所有引用该参数的步骤一起变；同 id 跨步骤共享一个条目；无标量参数时静默退化为普通脚本；legacy 命令（值是带引号字符串）与手工步骤不参与参数化； - **对话框回写**：SpriteSize / CanvasSize / ColorQuantization / Paste Text / New Layer / Change Pixel Format 的 GUI 对话框确认后把实际值写回参数，录制得到精确步骤（自动补 `ui = false`）而非 `ui = true` 交互步骤； - `save(filename[, opts]) -> boolean`：停止录制并写文件，I/O 失败返回 false；opts 同 generateLua； - `saveToScripts(name[, opts]) -> string|nil`：停止录制并把宏写入**用户 Scripts 目录**（File > Scripts 菜单，命令 `SaveMacroAsScript` 同款路径），同名自动加 `-2`/`-3` 后缀不覆盖，返回写入路径或 nil；GUI 另有 File > Scripts > Save Recording as Script... 对话框，保存后自动刷新 Scripts 菜单； - `recordManual(commandId[, paramsLua])`：手工追加一步（`paramsLua` 是不带花括号的表体，如 `'ui = false, place = "inside"'`）。 **范围边界**：只记录命令，不记录像素/笔刷轨迹、选区拖拽或直接 Lua `Image` 编辑；也不录制失败或被禁用的命令；`RepeatLastCommand`、`CommandPalette`、`Cancel`（Esc 瞬态手势）不进步骤也不进 history（避免污染重复目标）。事务回放仅对单文档步骤序列有效（含 `NewFile` 的宏不要包 transaction）。
---@field macro table
--- 把 RGB Image 精确吸附到给定调色板（输出 RGB 颜色 100% 属于 palette，alpha 保持源像素），支持感知 OkLab 匹配与四种模式。palette：颜色数组（1..1024 条），每项可以是打包 RGBA 整数（`app.pixelColor.rgba(r,g,b,a)` 约定，低字节 R）、`{r,g,b,a}` 表或 `Color` userdata。opts：`mode`（`'nearest'` 默认直接最近色、`'bayer'` 有序阈值扰动后匹配最近色、`'diffuse'` 误差扩散、`'riemersma'` Hilbert 曲线遍历平衡抖动——沿最小 2ⁿ 覆盖正方形 Hilbert 曲线走，非图像区域直接跳过不进误差环，q 槽几何衰减环权重严格按总和归一化，细线保结构且无色偏）、`space`（`'oklab'` 默认、`'rgb'`、`'ciede2000'`：CIELAB CIEDE2000 色差两段式匹配，先用 OkLab 距离筛出 `ciedeShortlist` 个候选再算精确 ΔE00，平局取最小色板下标，忽略 `lweight`；256 色随机色板实测 m=16 与全量暴力一致率 >99.5%）、`ciedeShortlist`（仅 `space='ciede2000'` 用：候选数 1..1024 默认 16，≥ 有效色板大小时等价全量暴力精确匹配）、`kernel`（diffuse 用：`'fs'` 默认、`'jjn'`、`'atkinson'`、`'stucki'`、`'burkes'`、`'sierra'`）、`serpentine`（默认 true）、`bayerSize`（bayer 用 2/4/8 默认 4）、`amount`（bayer 扰动幅度 0..255 默认 64，0 时等价 nearest；配蓝噪声/自定义阈值矩阵做精确线性二值阈值抖动时建议设 `space='rgb', amount=255`）、`riemersmaQueue`（riemersma 用环槽数 1..64 默认 16）、`riemersmaDecay`（riemersma 用每增一岁权重乘子 0..1 默认 0.85）、`clampError`（diffuse 用：扩散前把每通道量化误差钳制到 ±clampError，单位 0..255 RGB，默认 0=不钳制，典型 32..64 可防暗部误差暴走与蠕虫纹）、`skipTransparent`（默认 true：alpha=0 源像素保持不变且不选 alpha=0 色板项）、`ditherMap`（bayer 用自定义阈值矩阵 `{ w, h, values }` 或 RGB Image，可直接传 `fxd.blue_noise_map()` 的返回值）、`lweight`（别名 `lightnessWeight`，OkLab 空间亮度 L² 项权重 0..8 默认 1.0；小色板推荐 0.15..0.35，防止亮饱和色因 dL 平方项压过色相而被吸到灰/白色）。
---@field map_palette fun(src: Image, palette: table, opts?: table): Image
--- Perlin/fbm 噪声整图生成（返回新 RGB `Image`；`gen_noise` 工具再写回 `cel.image`）。opts: `width`/`height`（1..8192 默认 64，height 缺省 = width）、`periodX`/`periodY`（**横跨画布宽/高的 Perlin 晶格周期个数**，1..4096，默认 8 或取 `scale`，整数周期可无缝回绕，**不是像素波长**！）、`octaves`（1..12 默认 1）、`gain`（默认 0.5）、`blendMode`（**fbm octave 之间**的合并方式：`add` 默认归一化加权、`max`、`min`、`mul`，不是与原图层混合！）、`colorA`（低值颜色默认黑）、`colorB`（高值颜色默认白）——两者接受 `'＃rgb'`/`'＃rrggbb'`/`'＃rrggbbaa'` 或 `{r,g,b,a}`/`{red,green,blue,alpha}` 表；`levelInMin`/`levelInMax`（默认 0/1）与 `levelOutMin`/`levelOutMax`（默认 0/1）色阶重映射；`seed`（0..4294967295）。
---@field noise fun(opts: table): Image
--- **命名空间**（不是可调用函数）：调色板排序与像素重映射内核，供 sort_palette / remap_colors 类编排使用。 - `sortPermutation(colors, by[, reverse]) -> perm`：colors 为 Color/`{r,g,b,a}` 数组；by = `'lightness'`（HSL (max+min)/2）、`'hue'`（HSV 圈数）、`'saturation'`（HSL (mx-mn)/(2-|2L-1|)）、`'luminance'`（Rec.709）、`'rgb'`（r·65536+g·256+b）。返回 `perm[new(1-based)] = old(1-based)`；平局保持原调色板顺序（reverse 只翻转键序，不翻转平局）。 - `remapIndexed(img, perm) -> changed`：img 必须是 INDEXED `Image`；按 perm 建字节 LUT 逐行重映射（像素值 = 调色板索引），返回发生变化的像素数。perm 长度 1..256。 - `remapRgb(img, fromColors, toColors) -> changed`：img 必须是 RGB `Image`；逐像素精确 RGBA 匹配（含 alpha），首条命中的映射生效，未命中不动；from/to 长度必须相等。 - `mergePalettes(palettes, opts?) -> merged, remaps`（K3）：多色板合并去重。`palettes` 是色板数组（1..256 张，每张为 Color/`{r,g,b,a}`/打包整数数组）；`opts = { maxColors = 32 (1..256), space = 'oklab'|'rgb' (默认 oklab), packed = false }`。唯一色数 ≤ maxColors 时精确去重保留首见序；超出时按加权中位切分（权重=出现频次）合并，代表色取盒内 medoid（保证 merged 中每个颜色都是输入中真实存在的颜色，不发明浑浊新色）。返回 `merged`（1-based 颜色数组，默认 `{r,g,b,a}`，`packed=true` 时整数）和 `remaps`（`remaps[p][oldIdx] = newIdx`，**全部 1-based**：oldIdx 对应 `palettes[p]`、newIdx 对应 `merged`；要用于 `remapIndexed` 需自行转 0-based 逆映射）。
---@field palette table
--- 空间像素化降采样（RGB Image → 新 gw×gh Image；输出尺寸就是 gw×gh，不会放大回原尺寸）。opts: `gw`/`gh`（1..8192 默认 32）、`algo`（`'box'` 默认，alpha 加权平均且透明像素不参与、`'nearest'`、`'kcentroid'`（4 象限支持度加权）、`'mode'`（块内 OkLab 2-means 投票 + 胜出簇 medoid 吸附，**输出色严格是块内真实像素色**，主导色压过混色灰泥）、`'median'`（块内非透明像素 Rec.709 亮度中位像素，**也是块内真实像素色**，抗单个极亮/极暗离群点））。
---@field pixelate fun(src: Image, opts?: table): Image
--- 照片/渲染图转像素确定性管线（G7，C++ 纯线性黄金 8 阶段算子链（另含可选 Selout 后抛光），非节点 DAG，不修改输入 RGB Image；给定固定输入与参数 100% 幂等可复现）。黄金顺序（§12.1）：① `adjust`（全局 L* 对比度 + CIELAB L* CLAHE，`clipLimit` 在链内强制钳到 0..2）→ ② `kuwahara`（保边预平滑，`kuwaharaRadius=0` 自动取 `clamp(round(minDim/(min(gw,gh)*3)),2,8)`）→ ③ `saturation`（OKLCh C 乘 `1+satBoost` 后用 `gamutMapOklch` 二分降 C 保 L,h 色域映射）→ ④ `edge_mask`（DoG 在源图分辨率算梯度轮廓强度并按 p98 归一化到 0..1，再对同一 crop 窗口做 max-pooling 到目标网格，细线不被均值稀释）→ ⑤ `pixelate`（主导色众数等模式降到 gw×gh）→ ⑥ `quantize`（色板吸附 + 抖动）→ ⑦ `despeckle`（`eraseOrphans` 在链内强制 false 不擦透明洞；默认做多趟不动点迭代 `despecklePasses`=2（1..8），未收敛前最多跑满趟数）→ ⑧ `selout`（DoG 掩码 + 暗侧规则：只压暗至少一个 4 邻域 L 高出 `seloutMinContrast` 的暗侧像素，吸附到色板内亮度低一档且 OkLab ΔE ≤ `seloutMaxDeltaE` 的同色方向色，绝不写纯黑或色板外颜色；并带防孤点守卫：凡 Selout 改动像素落在面积 ≤2 精确色连通块内的一律还原原色，保证 Selout 改动自身不制造碎点）。⑧ 之后默认追加 `despecklePolish=true` 抛光（最多 2 趟 despeckle），清除 Selout 长链「切桥」造成的未改动像素孤立岛，触发时 `stages` 追加 `'despeckle_polish'`；置 `despecklePolish=false` 恢复严格 8 项 `stages`。几何红线：`fit='crop'`（默认）在原图宽高比 ≠ gw/gh 时先中心裁剪匹配目标比例，绝不非等比拉伸像素格；`fit='stretch'` 才整图缩放。色板锁死 `palette`（可选颜色数组，打包整数/`{r,g,b,a}` 表/Color 均可，最多 1024）或省略时从像素化后网格用 `extractMethod`（`'varbox'` 默认）自动提取 `maxColors`（1..256 默认 16）色并吸附源色，**非透明输出颜色严格 ⊆ P**。扁平 `opts`（括号内为管线专用默认值，与独立算子默认值无关；独立 `map_palette` 默认 `lweight=1.0` 保持不动）：`gw`/`width`（默认 64）、`gh`/`height`（默认 64）、`fit`（`'crop'`/`'stretch'`）、`adjust`（true）、`contrast`（0.05，六类基准调优）、`clipLimit`（0，默认关闭局部 CLAHE 防肤色/高光斑驳；传 1.5–1.6 开启局部 CDF 均衡）、`adjustTiles`（8）、`kuwahara`（true）、`kuwaharaRadius`（别名 `radius`，默认 4，传 0 自动按目标网格推算）、`kuwaharaMode`（`'classic'`/`'generalized'`）、`kuwaharaSharpness`（1.0）、`saturation`（true）、`satBoost`（0.15）、`edge`（true）、`dogSigma`（1.2）、`dogRatio`（1.6）、`dogThreshold`（0.50，Selout 最小 DoG 强度，避开肤色与瞳孔内部）、`pixelMode`（`'mode'`/`'kcentroid'`/`'median'`/`'box'`/`'nearest'`，管线默认 `'kcentroid'` 保色阶过渡与瞳孔细节；独立 `pixelate` 默认 `'box'` 不动）、`palette`（省略或空表自动提取）、`maxColors`（16）、`extractMethod`（`'varbox'`）、`quantize`（别名 `map`，true）、`space`（`'oklab'`/`'rgb'`/`'ciede2000'`）、`dither`（`'nearest'`/`'bayer'`/`'diffuse'`/`'riemersma'`）、`amount`（64）、`bayerSize`（4）、`lweight`（**管线默认 1.2**（平方距离中的 L² 权重系数），防跨色阶错吸到深色块；独立 `map_palette` 默认 1.0 不动）、`despeckle`（true）、`minArea`（3，清理面积 1–2 的连通块）、`connectivity8`（false）、`keepSharpCorners`（true）、`despecklePasses`（2，1..8）、`despecklePolish`（true）、`selout`（true）、`seloutStepL`（0.06）、`seloutMinContrast`（0.08）、`seloutMaxDeltaE`（0.24）。返回 table：`image`（gw×gh 新 RGB Image，用 `cel.image = result.image` 写回）、`palette`（实际生效的不透明色板数组，每项 `{r,g,b,a}`）、`width`/`height`、`cropX`/`cropY`/`cropW`/`cropH`、`radiusUsed`（实际 Kuwahara 半径）、`stages`（实际执行的阶段名字符串数组，按序）、`speckBefore`/`speckAfter`/`finalSpeck4`/`finalSpeck8`（各为 `{ components, speckComponents, speckPixels, opaquePixels }` 碎点统计表，`speckComponents` 面积 ≤2）。导出预览时自行对 `image` 做整数倍 `putPixel` NEAREST 放大即可，零插值。
---@field pixelize_photo fun(src: Image, opts?: table): table
--- 颜色量化与有序 Bayer 抖动（RGB Image 返回同尺寸新图）。opts: `space`（`'rgb'` 默认、`'hsv'`、`'yiq'`、`'oklab'`）、`levels`（每通道色阶数 2..256 默认 16）、`levelsR`/`levelsG`/`levelsB`（0 用 levels，否则 2..256）、`alphaStep`（0 保留 alpha，否则 2..256；1 非法）、`bayerSize`（2、4 或 8，默认 4）、`contrast`（0..1 默认 0=全 Bayer，1=无抖动）、`invert`（默认 false）、`ditherMap`（可选自定义阈值矩阵：`{ w, h, values = {0..1 共 w*h 个} }` 或 RGB `Image`（取亮度作阈值），按 w×h 精确周期平铺，覆盖 `bayerSize`）。不传 `ditherMap` 时与旧版 Bayer 输出逐字节一致。
---@field quantize fun(src: Image, opts?: table): Image
--- Hue-shifting 色板色带生成（K9）：在 OkLab 空间由 baseColor 生成从暗到亮共 steps 个颜色（steps 2..256）。亮度 L 从 `minL`（默认 0.14）严格单调递增到 `maxL`（默认 0.96，要求 0 ≤ minL < maxL ≤ 1，曲线指数 `gamma` 0.05..20 默认 1）；暗部色相沿最短弧向 `shadowHue`（默认 265° 蓝紫）牵引最多 `shadowShift` 度（默认 28°），亮部向 `highlightHue`（默认 50° 暖黄橙）牵引最多 `highlightShift` 度（默认 16°），暗部按 `shadowChromaLoss`（0..1 默认 0.3）降饱和，亮部轻微降饱和防荧光过曝。返回 1-based 颜色数组（默认每项 `{r,g,b,a}`；`opts.packed = true` 时返回打包 RGBA 整数）。可直接循环 `pal:setColor(i, Color(c.r, c.g, c.b, c.a))` 写入调色板。可选 `opts.gamutMap`（默认 false）：设 true 时每个色点经 `fxd.color.gamutMapOklch` 在固定 L 和色相下二分降彩度映射进 sRGB 色域，避免高饱和端逐通道截断导致的亮度平台与色相偏移，使输出 L 在鲜艳色基底下也保持单调。
---@field ramp fun(baseColor: table|Color, steps: integer, opts?: table): table
--- 纯最近邻逆映射任意角像素旋转（G4，纯 `fx_op`）：输出像素中心逆旋转到源图后取 `floor` 源像素，**只挑选源像素不混色**，出界填 `{0,0,0,0}` 透明。无 Scale2x 平滑，锯齿感最原始锐利，适合需要严格最近邻采样的场景或对照测试。`angleDeg` 屏幕顺时针，`opts.expand` 默认 false，true 输出外接包围盒尺寸；0° 精确恒等，expand=true 下 90°/180°/270° 为精确整数置换。
---@field rotate_nearest fun(src: Image, angleDeg: number, opts?: table): Image
--- Paeth 三剪切任意角像素旋转 `Sx(tan(θ/2)) · Sy(-sinθ) · Sx(tan(θ/2))`（G4，纯 `fx_op`）：用**整数行列位移平移**实现三趟剪切（tan 用 θ/2 弧度；90° 整数倍自动走精确整数置换避免 tan 发散）。纯整数平移保证**输出非透明颜色集合 ⊆ 输入颜色集合**，不混色。小角度（±12° 内）角色倾身、微倾道具边缘极干净；大角度精度不如 `fxd.rotsprite`。`angleDeg` 屏幕顺时针（正负 1e7 内有限数），`opts.expand` 默认 false，true 为外接包围盒尺寸（90° 整数倍精确交换宽高）。
---@field rotate_shear fun(src: Image, angleDeg: number, opts?: table): Image
--- 任意角像素旋转 RotSprite（G4，纯 `fx_op` 自包含内核，不改 doc-lib）：3 趟 Scale2x 像素艺术放大至 8× 后按逆旋转映射做最近子像素单像素直选缩回，**全程只挑选输入像素、绝不混合颜色**（非透明输出像素 100% 是输入中完全相等的 RGBA 颜色，无抗锯齿灰边/中间色；旋转出源边界外填 `{0,0,0,0}` 透明）。`angleDeg` 为屏幕顺时针角度（与 MCP `rotate_layer` 方向约定一致，负值逆时针），有限且在 ±1e7 内。`opts.expand`（默认 false 保持 `w×h` 画布，true 输出旋转矩形外接包围盒尺寸；0°/360° 恒等逐像素等于输入，90°/180°/270° 在 expand=true 下为精确整数置换且 90° 与 `rotate_layer` 完全一致）。保留 1px 线条与像素簇远优于双线性/普通最近邻旋转。若要清理旋转后的孤立碎点可链式调用 `fxd.despeckle`。
---@field rotsprite fun(src: Image, angleDeg: number, opts?: table): Image

--- Aseprite 应用全局对象 `app`（本 fork 为 Lua table + metatable）。`app.fs`/`app.os`/`app.command`/`app.preferences`/`app.pixelColor`/`app.params` 为自有字段，其余为 getter/setter 属性。注意：没有 `app.color`！
---@class App
---@field activeBrush Brush # 可读写
---@field activeCel Cel # 可读写
---@field activeFrame Frame # 可读写
---@field activeImage Image # 可读写
---@field activeLayer Layer # 可读写
---@field activeSprite Sprite # 可读写
---@field activeTag Tag? # 只读
---@field activeTool Tool # 可读写 — setter 也接受工具 id 字符串（如 `app.activeTool = 'pencil'`）
---@field apiVersion integer # 只读 — 整数脚本 API 版本号
---@field bgColor Color # 可读写
---@field bgTile integer # 可读写
---@field brush Brush # 可读写 — `activeBrush` 的短别名
---@field cel Cel # 可读写 — `activeCel` 的短别名
---@field clipboard Clipboard # 只读
---@field defaultPalette Palette # 可读写
---@field editor Editor? # 只读 — 仅 GUI 模式非 nil，headless `-b` 下为 nil
---@field events Events # 只读 — 应用级事件（`sitechange`/`fgcolorchange` 等）
---@field fgColor Color # 可读写
---@field fgTile integer # 可读写
---@field frame Frame # 可读写 — `activeFrame` 的短别名
---@field image Image? # 可读写 — `activeImage` 的短别名
---@field isUIAvailable boolean # 只读
---@field layer Layer # 可读写 — `activeLayer` 的短别名
---@field range Range # 只读
---@field site Site # 只读
---@field sprite Sprite # 可读写 — `activeSprite` 的短别名
---@field sprites Sprites # 只读 — 所有已打开精灵集合
---@field tag Tag? # 只读
---@field theme Theme # 只读
---@field tool Tool # 可读写 — `activeTool` 的短别名
---@field uiScale number # 只读
---@field version Version # 只读 — 返回 `Version` userdata（不是 string），`tostring(app.version)` 转字符串
---@field window Window? # 只读 — 仅 GUI 模式非 nil，headless `-b` 下为 nil
--- **点号调用** `app.alert(...)`（C++ 从栈位 1 读参，冒号 `app:alert` 会把 `app` 当表参数传错）。字符串弹出单按钮提示；表形式可设 `title`/`text`（字符串或字符串数组多行）/`buttons`，返回所点按钮的序号；无 UI（headless）返回 0 个值。
---@field alert fun(msgOrOpts: string|{ title?: string, text?: string|string[], buttons?: string|string[] }): integer
--- 退出 Aseprite 应用（立即结束进程）。
---@field exit fun()
--- 打开文件为活动 Sprite（FullAniAsSprite），返回新打开的 `Sprite`（仅传文件路径一个参数）。
---@field open fun(filename: string): Sprite?
--- 重做当前文档上一步撤销。
---@field redo fun()
--- 请求刷新 UI 视图（批量绘制循环中手动触发一次刷新）。
---@field refresh fun()
--- 本 fork 扩展热重载 API（F2）：按扩展 name/displayName/目录路径重载其 Lua 脚本与偏好（保留 token/`__pref.lua`）。
---@field reloadExtension fun(nameOrDisplayNameOrPath: string): boolean?
--- 在状态栏显示提示（duration 单位秒，内部默认 duration）。
---@field tip fun(text: string, duration?: number)
--- 事务包裹：`app.transaction(function() ... end)` 或 `app.transaction('label', function() ... end)`。注意：事务会吞掉原地像素编辑的 undo 记录（见 bridge/run_lua 设计）。
---@field transaction fun(fnOrLabel: fun()|string, fn?: fun())
--- 撤销当前文档上一步操作。
---@field undo fun()
--- **必须传表且必须含非空 `points` 数组**（C++ 只读 `points` 列表，**不支持 `from`/`to`**！每个点元素可为 `Point`、`{x=,y=}` 或 `{x,y}` 表）。点号调用 `app.useTool{ ... }`。`tool` 传工具 id 字符串或 `Tool` 对象（不传则用当前活动工具）；`color`/`bgColor` 不设则用当前前景/背景色；无 UI 时默认 1px 圆刷。普通工具返回 0 值；吸管工具返回吸取的 `Color`（只取 `points[1]`）。
---@field useTool fun(opts: { tool?: string|Tool, points: table[], button?: integer, ink?: integer, layer?: Layer, frame?: integer|Frame, cel?: Cel, color?: Color, bgColor?: Color, opacity?: integer, tolerance?: integer, brush?: Brush, contiguous?: boolean, tilemapMode?: integer, tilesetMode?: integer, freehandAlgorithm?: integer, selection?: integer })
--- `app.command` 命令对象（动态命令 ID 索引）
---@field command AppCommand
--- `app.fs` 文件系统 API（点号调用）
---@field fs AppFS
--- `app.os` 系统信息（只读属性，无方法；环境变量用标准库 `os.getenv`）
---@field os AppOS
--- 传给 `--script-param key=value` 的脚本参数表（动态键）
---@field params table<string, any>
--- `app.pixelColor` 像素值编解码表（点号调用）
---@field pixelColor PixelColorLib
--- `app.preferences` 用户偏好对象（动态键访问）
---@field preferences AppPreferences

--- `app.command` 动态命令对象：按 **命令 ID（区分大小写，如 `app.command.Outline` / `app.command.NewLayer`）** 索引返回 `Command` 对象。若命令不存在会直接**抛 Lua 错误** `command '...' not found`（不是返回 nil，所以 `app.command.X == nil` 判存无效，须用 `pcall` 包裹）。用 `cmd{...}` 调用命令返回 `boolean`（`CommandResult == kOk`）。
---@class AppCommand
--- 按命令 ID（区分大小写）返回 `Command`；不存在的命令抛 Lua 错误
---@field [string] Command

--- `app.fs` 文件系统工具。**官方惯例用点号调用** `app.fs.joinPath('a', 'b')`。写/建/删目录等操作受脚本权限检查（security.cpp）约束。
---@class AppFS
---@field appPath string # 只读
---@field currentPath string # 只读
---@field pathSeparator string # 只读
---@field tempPath string # 只读
---@field userConfigPath string # 只读
---@field userDocsPath string # 只读
--- 文件扩展名（不含点，如 `'png'`）。
---@field fileExtension fun(path: string): string
--- 带扩展名的文件名（`'a/b/c.png'` -> `'c.png'`）。
---@field fileName fun(path: string): string
--- 目录部分（`'a/b/c.png'` -> `'a/b'`），无目录时返回 `''`。
---@field filePath fun(path: string): string
--- 去掉扩展名后的路径（`'a/b/c.png'` -> `'a/b/c'`）。
---@field filePathAndTitle fun(path: string): string
--- 文件字节数（受读权限检查约束）。
---@field fileSize fun(path: string): integer
--- 不含目录和扩展名的主文件名（`'a/b/c.png'` -> `'c'`）。
---@field fileTitle fun(path: string): string
--- 路径是否存在且为目录。
---@field isDirectory fun(path: string): boolean
--- 路径是否存在且为文件。
---@field isFile fun(path: string): boolean
--- 拼接路径段（自动处理分隔符）。参数支持可变多个段（C++ 遍历全部参数）。
---@field joinPath fun(a: string, b?: string, ...: any): string
--- 列出目录内文件/子项名称列表（受权限检查约束）。
---@field listFiles fun(dirPath: string): string[]
--- 递归创建目录（类似 mkdir -p；受写权限约束）。
---@field makeAllDirectories fun(dirPath: string)
--- 创建单层目录（父目录须存在；受写权限约束）。
---@field makeDirectory fun(dirPath: string)
--- 规范化路径（处理 `./`、`../` 等）。
---@field normalizePath fun(path: string): string
--- 删除空目录（受写权限约束；非递归删除非空目录内容）。
---@field removeDirectory fun(dirPath: string)

--- `app.os` 只读系统信息对象。**没有任何方法**（`AppOS_methods` 为空），调用 `app.os.getenv` 会报 undefined field；读取环境变量用 Lua 标准库 `os.getenv()`。
---@class AppOS
---@field arm64 boolean # 只读
---@field fullName string # 只读
---@field linux boolean # 只读
---@field macos boolean # 只读
---@field name string # 只读
---@field version string # 只读
---@field windows boolean # 只读
---@field x64 boolean # 只读
---@field x86 boolean # 只读

--- `app.preferences` 动态偏好对象：`app.preferences.general.language` 按 `Section` 逐级访问/赋值。动态键不限制字段名。
---@class AppPreferences
--- 动态偏好节/键名
---@field [string] any

--- 画笔对象（`app.brush` / `app.activeBrush` 或 `Brush(...)`）。**本构建没有 `brush.color`/`brush.fgColor` 属性**，改颜色必须调用 `b:setFgColor(color)` / `b:setBgColor(color)`（返回 0 值）。
---@class Brush
---@field angle integer # 只读
---@field center Point # 只读
---@field image Image # 只读
---@field pattern integer # 只读 — `BrushPattern` 常量
---@field patternOrigin Point # 只读
---@field size integer # 只读
---@field type integer # 只读 — `BrushType` 常量
--- 设置背景色（按 brush 图像像素格式转换）。
---@field setBgColor fun(self: Brush, color: integer|Color)
--- 设置前景/主色（按 brush 图像像素格式转换）。
---@field setFgColor fun(self: Brush, color: integer|Color)

--- Cel（图层在某帧的画面实例）：包含 `image`、相对画布的 `position`、不透明度等。
---@class Cel
---@field bounds Rectangle # 只读 — 在精灵画布上的绝对包围盒（含 position 偏移）
---@field color Color # 可读写 — 用户数据颜色标签
---@field data string # 可读写 — 用户数据文本
---@field frame Frame # 可读写
---@field frameNumber integer # 可读写
---@field image Image # 可读写
---@field layer Layer # 只读
---@field opacity integer # 可读写 — 0..255
---@field position Point # 可读写 — cel 在画布中的左上角偏移
---@field properties Properties # 可读写
---@field sprite Sprite # 只读
---@field zIndex integer # 可读写 — cel 在 z 方向上的偏移索引

--- Cels 集合：`＃c` 为数量，`c[i]` 按 1..＃c 稠密索引（**不是帧号索引**；按帧号取 cel 请用 `layer:cel(frame)`）。
---@class Cels
---@operator len(): integer
---@field [integer] Cel

--- `app.clipboard` 剪贴板对象。
---@class Clipboard
---@field content string # 可读写
---@field hasImage boolean # 只读
---@field hasText boolean # 只读
---@field image Image? # 可读写
---@field text string? # 可读写
--- 清空剪贴板。
---@field clear fun(self: Clipboard)

--- 颜色对象（类型由内部类型区分 RGB/HSL/HSV/GRAY/INDEX/TILE 等）。建议用 `Color{r=...,g=...,b=...,a=...}` 或 `Color(r,g,b,a)`；**避免单整数 `Color(n)`**（按当前像素格式解释，INDEXED 下变成色板索引）。
---@class Color
---@field alpha integer # 可读写 — 0..255
---@field blue integer # 可读写 — 0..255
---@field gray number # 可读写 — 灰度值
---@field grayPixel integer # 只读 — GRAYA 像素编码整数
---@field green integer # 可读写 — 0..255
---@field hslHue number # 可读写
---@field hslLightness number # 可读写
---@field hslSaturation number # 可读写
---@field hsvHue number # 可读写
---@field hsvSaturation number # 可读写
---@field hsvValue number # 可读写
---@field hue number # 可读写
---@field index integer # 可读写 — 色板索引（index 类型颜色）
---@field lightness number # 可读写
---@field red integer # 可读写 — 0..255
---@field rgbaPixel integer # 只读 — RGBA 打包整数（同 `app.pixelColor.rgba(r,g,b,a)`）
---@field saturation number # 可读写
---@field value number # 可读写

--- 色彩空间对象（`ColorSpace()` 创建 sRGB，`ColorSpace{ fromFile = path }` 从 ICC 文件加载）。`name` 可读写。
---@class ColorSpace
---@field name string # 可读写

--- Aseprite 命令对象（由 `app.command.<Name>` 得到），可调用 `cmd{ 参数表 }` 或 `cmd()` 执行命令。
---@class Command
---@field enabled boolean # 只读
---@operator call(table?): boolean

--- 脚本对话框。所有控件添加方法（`button`/`entry`/...）均**返回 `self`（Dialog）可链式调用**；`show()` 返回 `self`，控件结果写入 `dlg.data`（表，按控件 `id` 读取）。无头 `-b` 模式无 GUI。
---@class Dialog
---@field autofit boolean # 可读写
---@field bounds Rectangle # 可读写
---@field data table # 可读写 — 控件值表：键为控件 `id`，值取决于控件类型（string/number/boolean/Color 等）
---@field sizeHint Size? # 只读
--- 按钮控件（text 显示文字，label 左侧标签）。返回 Dialog 以便链式添加下一个控件。
---@field button fun(self: Dialog, opts: { id?: string, text?: string, label?: string, selected?: boolean, onclick?: fun(), enabled?: boolean, focus?: boolean }): Dialog
--- 自定义画布控件。`onpaint` 事件表含 `context`（GraphicsContext）。
---@field canvas fun(self: Dialog, opts: { id?: string, width: integer, height: integer, autoscaling?: boolean, autoScaling?: boolean, onpaint?: fun(ev: table), onkeydown?: fun(ev: table), onkeyup?: fun(ev: table), onmousemove?: fun(ev: table), onmousedown?: fun(ev: table), onmouseup?: fun(ev: table), ondblclick?: fun(ev: table), onwheel?: fun(ev: table), ontouchmagnify?: fun(ev: table) }): Dialog
--- 复选框。选中状态读 `dlg.data[id]`（布尔）。
---@field check fun(self: Dialog, opts: { id?: string, text?: string, selected?: boolean, onclick?: fun(), label?: string }): Dialog
--- 关闭对话框窗口（不触发 onclose 取消语义以外的动作，返回 self）。
---@field close fun(self: Dialog): Dialog
--- 颜色选择控件。当前颜色读 `dlg.data[id]`（Color）。
---@field color fun(self: Dialog, opts: { id?: string, color?: Color, onchange?: fun(), label?: string }): Dialog
--- 下拉框。当前选中字符串读 `dlg.data[id]`。
---@field combobox fun(self: Dialog, opts: { id?: string, options?: string[], option?: string, onchange?: fun(), label?: string }): Dialog
--- 结束 `tab` 分页区域（`selected` 指定默认选中 tab 的 id/文字/1-based 序号，`align` 对齐方式，`onchange` 切页回调）。
---@field endtabs fun(self: Dialog, opts?: { selected?: string|integer, align?: integer, onchange?: fun() }): Dialog
--- 单行文本输入框。文本读 `dlg.data[id]`。
---@field entry fun(self: Dialog, opts: { id?: string, text?: string, onchange?: fun(), placeholder?: string, label?: string, focus?: boolean }): Dialog
--- 文件选择行（浏览按钮+可选输入框）。路径读 `dlg.data[id]`。
---@field file fun(self: Dialog, opts: { id?: string, filename?: string, save?: boolean, title?: string, entry?: boolean, filetypes?: string|string[], basepath?: string, onchange?: fun(), label?: string }): Dialog
--- 文本标签。
---@field label fun(self: Dialog, opts: string|{ id?: string, text?: string, label?: string }): Dialog
--- 菜单项按钮（供 `showMenu` 菜单使用）。
---@field menuItem fun(self: Dialog, opts: { id?: string, text?: string, selected?: boolean, onclick?: fun(), enabled?: boolean }): Dialog
--- 按 `id` 修改已添加控件的属性。
---@field modify fun(self: Dialog, opts: { id?: string, title?: string, text?: string, enabled?: boolean, selected?: boolean, visible?: boolean, label?: string, focus?: boolean, decimals?: integer, min?: number, max?: number, value?: number, options?: string[], option?: string, color?: Color, colors?: Color[], filename?: string, mouseCursor?: integer, mousecursor?: integer }): Dialog
--- 换行布局（开始新的一行控件）。
---@field newrow fun(self: Dialog, opts?: table): Dialog
--- 数值输入框。值读 `dlg.data[id]`（number）。
---@field number fun(self: Dialog, opts: { id?: string, text?: string|number, decimals?: integer, onchange?: fun(), label?: string, min?: number, max?: number }): Dialog
--- 单选按钮（同组用 radio 布局）。
---@field radio fun(self: Dialog, opts: { id?: string, label?: string, text?: string, selected?: boolean, onclick?: fun() }): Dialog
--- 立即重绘 dialog 内所有 canvas 控件（同步触发 `onpaint`）。
---@field repaint fun(self: Dialog)
--- 下一个控件与当前控件放在同一行。
---@field samerow fun(self: Dialog, opts?: table): Dialog
--- 分隔线（可带文字）。
---@field separator fun(self: Dialog, opts?: string|{ text?: string, id?: string }): Dialog
--- 色阶/色板选择控件（预设色阶条）。
---@field shades fun(self: Dialog, opts: { id?: string, mode?: integer, colors?: Color[], onclick?: fun() }): Dialog
--- 显示对话框。`wait=true` 模态阻塞直到关闭；默认非模态立即返回。结果读 `dlg.data`。
---@field show fun(self: Dialog, opts?: { wait?: boolean, hand?: boolean, bounds?: Rectangle, autoscrollbars?: boolean }): Dialog
--- 以弹出菜单方式显示 dialog 中的菜单项。
---@field showMenu fun(self: Dialog, opts?: { position?: Point }): Dialog
--- 滑块控件。值读 `dlg.data[id]`（number）。
---@field slider fun(self: Dialog, opts: { id?: string, min?: number, max?: number, value?: number, onchange?: fun(), onrelease?: fun(), label?: string }): Dialog
--- 开始一个 Tab 页（需配对 `endtabs`）。
---@field tab fun(self: Dialog, opts: { id?: string, text?: string, onclick?: fun() }): Dialog

--- `app.editor`（仅 GUI 模式存在，headless `-b` 下为 `nil`）编辑器视图对象。
---@class Editor
---@field mousePos Point # 只读
---@field scroll Point # 可读写
---@field sprite Sprite # 只读
---@field spritePos Point # 只读
---@field zoom number # 可读写
--- 在画布上交互拾取一个点（GUI 专用）。
---@field askPoint fun(self: Editor, opts: table)
--- 取消当前编辑器交互。
---@field cancel fun(self: Editor)

--- 事件订阅对象：`local ref = ev:on('change', fn)`，`ev:off(ref)` 或 `ev:off(fn)` 取消订阅。事件名拼错会抛 `invalid event name to listen`。
---@class Events
--- 取消订阅：传入 `on()` 返回的整数 listener ref 或原回调函数。
---@field off fun(self: Events, listenerOrFn: integer|function)
--- 订阅事件，返回整数 listener ref（用于 `off`）。事件名严格区分小写字符串（如 `change`、`sitechange`、`fgcolorchange`、`beforecommand`、`aftercommand`；SpriteEvents 另有 `resize`、`change`、`beforesave`、`save`、`filenamechange`、`afteraddtile`、`remaptileset`、`layerblendmode`、`layername`、`layeropacity`、`layervisibility` 等）。
---@field on fun(self: Events, eventName: string, callback: function): integer

--- 帧对象。`frame.duration` 单位为**秒**（默认 0.1）。
---@class Frame
---@field duration number # 可读写 — 帧时长，单位**秒**（默认 0.1）
---@field frameNumber integer # 只读 — 1-based 帧号
---@field next Frame? # 只读
---@field previous Frame? # 只读
---@field sprite Sprite # 只读

--- Frames 集合：`＃f` 为帧数，`f[i]` 为 1-based 帧索引（当来自 tag 子集时为该子集的 1..＃f）。
---@class Frames
---@operator len(): integer
---@field [integer] Frame

--- 绘图上下文（`img.context` 在 GUI 构建可用，headless 下可能为 `nil`）。修改状态后注意 `save`/`restore` 配对。
---@class GraphicsContext
---@field antialias boolean # 可读写
---@field blendMode integer # 可读写 — `BlendMode` 常量
---@field color Color # 可读写
---@field height integer # 只读
---@field opacity integer # 可读写 — 0..255
---@field palette Palette? # 可读写
---@field strokeWidth number # 可读写
---@field theme Theme # 只读
---@field width integer # 只读
--- 开始一条新路径。
---@field beginPath fun(self: GraphicsContext)
--- 以当前路径裁剪后续绘制。
---@field clip fun(self: GraphicsContext)
--- 闭合当前路径。
---@field closePath fun(self: GraphicsContext)
--- 三次贝塞尔曲线到点。
---@field cubicTo fun(self: GraphicsContext, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number)
--- 三种形式：`(img, x, y)`、`(img, srcRect, dstRect)`（源矩形→目标矩形缩放拷贝）或 `(img, x, y, w, h, dx, dy, dw, dh)`（`lua_gettop(L) >= 9` 走 8 个坐标宽高参数分支）。
---@field drawImage fun(self: GraphicsContext, img: Image, xOrSrcRect: integer|Rectangle, yOrDstRect?: integer|Rectangle, w?: integer, h?: integer, dx?: integer, dy?: integer, dw?: integer, dh?: integer)
--- 绘制主题图片。
---@field drawThemeImage fun(self: GraphicsContext, id: string, pos: Point)
--- 按主题边框绘制主题矩形。
---@field drawThemeRect fun(self: GraphicsContext, id: string, rect: Rectangle)
--- 填充当前路径。
---@field fill fun(self: GraphicsContext)
--- 填充矩形。
---@field fillRect fun(self: GraphicsContext, rect: Rectangle)
--- 绘制文本。
---@field fillText fun(self: GraphicsContext, text: string, x: number, y: number)
--- 直线连到点。
---@field lineTo fun(self: GraphicsContext, x: number, y: number)
--- 测量文本渲染尺寸。
---@field measureText fun(self: GraphicsContext, text: string): Size?
--- 移动画笔起点到点。
---@field moveTo fun(self: GraphicsContext, x: number, y: number)
--- 在矩形内添加椭圆路径。
---@field oval fun(self: GraphicsContext, rect: Rectangle)
--- 添加矩形路径。
---@field rect fun(self: GraphicsContext, rect: Rectangle)
--- 恢复 `save()` 保存的画布状态栈。
---@field restore fun(self: GraphicsContext)
--- 圆角矩形路径（ry 缺省取 rx）。
---@field roundedRect fun(self: GraphicsContext, rect: Rectangle, rx: number, ry?: number)
--- 保存画布状态到栈。
---@field save fun(self: GraphicsContext)
--- 描边当前路径。
---@field stroke fun(self: GraphicsContext)
--- 描边矩形。
---@field strokeRect fun(self: GraphicsContext, rect: Rectangle)

--- 瓦片网格：`Grid(Rectangle(0,0,tw,th))`。`origin` 与 `tileSize` 均只读。
---@class Grid
---@field origin Point # 只读
---@field tileSize Size # 只读

--- 像素图像对象（可变）。`putPixel`/`drawPixel`、`putImage`/`drawImage`、`putSprite`/`drawSprite` 均为同一实现（`put*` 为弃用别名），**均返回 0 个值不可链式调用**。颜色参数 `color` 接受 `Color` 或当前像素格式的整数 pixel value（推荐 `app.pixelColor.rgba(...)`）。
---@class Image
---@field bounds Rectangle # 只读
---@field bytes string # 可读写 — 原始像素字节字符串（长度约 `rowStride * height`）
---@field bytesPerPixel integer # 只读
---@field cel Cel? # 只读
---@field colorMode integer # 只读 — `ColorMode` 常量
---@field context GraphicsContext? # 只读 — GUI 构建可用，headless 下为 nil
---@field height integer # 只读
---@field id integer # 只读
---@field rowStride integer # 只读
---@field spec ImageSpec # 只读
---@field version integer # 只读
---@field width integer # 只读
--- 清空图像或指定区域。支持 `(color)` 或 `(color, rect)` 或 `(rect, color)`；无参时清空全图为透明。
---@field clear fun(self: Image, colorOrRect?: integer|Color|Rectangle, rect?: Rectangle)
--- 深拷贝一份独立图像（复制像素与颜色模式规格）。
---@field clone fun(self: Image): Image
--- 把 `src` 合成绘制到本图上。支持 `(src, x, y, opacity?, blendMode?)`、`(src, Point(x,y), opacity?, blendMode?)` 或 `(src, {x=,y=}, ...)`。**返回 0 个值（不可链式）**。
---@field drawImage fun(self: Image, src: Image, posOrX: Point|table|integer, yOrOpacity?: integer, opacityOrBlendMode?: integer, blendMode?: integer)
--- 设置单像素（图像自身坐标，0-based），越界忽略。`putPixel` 等价。返回 0 个值。
---@field drawPixel fun(self: Image, x: integer, y: integer, color: integer|Color)
--- 把 `spr` 指定帧的渲染结果画到本图（posOrX 为位置；支持 `(spr, frame, x, y)` 或 `(spr, frame, Point(x,y))`）。返回 0 个值。
---@field drawSprite fun(self: Image, spr: Sprite, frame: integer|Frame, posOrX: Point|table|integer, y?: integer)
--- 翻转图像（`FlipType.HORIZONTAL` 默认、`FlipType.VERTICAL`、`FlipType.DIAGONAL`）。若属于 cel 会走 undo 事务，否则直接改像素。返回 0 个值。
---@field flip fun(self: Image, flipType?: integer)
--- 读取像素值整数（按图像 colorMode 编码，用 `app.pixelColor.rgbaR` 等解码 RGB；越界行为取决于底层 get_pixel，调用前建议判界）。
---@field getPixel fun(self: Image, x: integer, y: integer): integer
--- 图像是否全透明（没有任何非透明像素）。
---@field isEmpty fun(self: Image): boolean
--- 两图像尺寸与像素内容是否完全一致。
---@field isEqual fun(self: Image, other: Image): boolean
--- 图像是否纯色（默认全透明，传 color 检查是否全为该颜色）。
---@field isPlain fun(self: Image, color?: integer|Color): boolean
--- 返回像素迭代步进闭包。标准用法 `for it in img:pixels() do ... end`，`it.x`/`it.y` 坐标，`it()` 读像素、`it(v)` 写像素；可选 bounds 限定遍历区域。
---@field pixels fun(self: Image, bounds?: Rectangle): fun(state?: any, ctrl?: any): ImageIterator?
--- `drawImage` 的弃用别名（同一 C++ 函数）。
---@field putImage fun(self: Image, src: Image, posOrX: Point|table|integer, yOrOpacity?: integer, opacityOrBlendMode?: integer, blendMode?: integer)
--- `drawPixel` 的别名。
---@field putPixel fun(self: Image, x: integer, y: integer, color: integer|Color)
--- `drawSprite` 的弃用别名。
---@field putSprite fun(self: Image, spr: Sprite, frame: integer|Frame, posOrX: Point|table|integer, y?: integer)
--- 调整图像尺寸。支持 `resize(w, h)`、`resize{ width=, height=, method=..., pivot=... }`（method 为 ResampleMethod 参数名字符串/整数，如 `'nearest'`/`'bilinear'`/`'lanczos'`，按 param 解析）。原地修改，返回 0 个值。
---@field resize fun(self: Image, wOrSpec: integer|table|ImageSpec, h?: integer, method?: string|integer)
--- 把当前图像导出为文件（png 等；索引图可传 `palette` 指定导出调色板）。返回保存是否成功布尔值。
---@field saveAs fun(self: Image, filenameOrOpts: string|{ filename: string, palette?: Palette }): boolean
--- 计算裁掉边缘同色区域后的包围矩形（默认参考色透明，找不到非参考像素时返回空矩形）。
---@field shrinkBounds fun(self: Image, refColor?: integer|Color): Rectangle

--- `for it in img:pixels() do ... end` 的循环变量 `it`（迭代器 userdata）：`.x`、`.y` 为当前像素坐标，`it()` 读取像素整数，`it(val)` 写入像素。注意 `img:pixels()` 直接返回的是步进函数而非迭代器本身，不要把步进函数赋给 `it` 后索引 `.x`。
---@class ImageIterator
---@field x integer # 只读 — 当前像素 X 坐标（只读，由自定义 `__index` 返回）
---@field y integer # 只读 — 当前像素 Y 坐标（只读）
---@operator call: integer

---@class ImageSpec
---@field colorMode integer # 可读写 — `ColorMode` 常量
---@field colorSpace ColorSpace # 可读写
---@field height integer # 可读写
---@field transparentColor integer # 可读写
---@field width integer # 可读写

--- Images 集合：`＃imgs` 数量，`imgs[i]` 返回 `Image`（1-based）。
---@class Images
---@operator len(): integer
---@field [integer] Image

--- `json.decode(str)` 的返回值是 **userdata（不是 Lua table）**：对象按键 `d.key`/`d['key']` 访问，数组按 1-based `d[i]` 访问；`＃d` 取长度（数字/布尔恒为 1）；`pairs(d)` 遍历对象（null 键也会以 `k, nil` 出现），`pairs(d.arr)` 遍历数组可用；`tostring(d)` 输出 JSON 文本。数字统一解码为 Lua float（如 `1.0`）。
---@class JsonObject
---@operator len(): integer
--- JSON 对象/数组动态键或 1-based 数字索引
---@field [string] any

--- 图层对象（`LayerImage`/`LayerGroup`/`LayerTilemap` 共用 `Layer` 元表，用 `isGroup`/`isImage`/`isTilemap` 区分）。
---@class Layer
---@field blendMode integer # 可读写 — `BlendMode` 常量（NORMAL=3）
---@field cels Cels # 只读 — 该层所有 cel 的稠密列表，`[1..＃cels]`，**不是按帧号索引**
---@field color Color # 可读写 — 用户数据颜色标签
---@field data string # 可读写 — 用户数据文本
---@field id integer # 只读
---@field isBackground boolean # 只读
---@field isCollapsed boolean # 可读写
---@field isContinuous boolean # 可读写
---@field isEditable boolean # 可读写
---@field isExpanded boolean # 可读写
---@field isGroup boolean # 只读
---@field isImage boolean # 只读
---@field isReference boolean # 可读写
---@field isTilemap boolean # 只读
---@field isTransparent boolean # 只读
---@field isVisible boolean # 可读写
---@field layers Layers? # 只读 — **仅图层组非 nil**（普通图像层/瓦片层返回 nil）
---@field name string # 可读写
---@field next Layer? # 只读
---@field opacity integer # 可读写 — 0..255
---@field parent Layer|Sprite # 可读写 — 父容器：顶层图层的 parent 是 `Sprite`，组内图层的 parent 是父 `Layer`（group）
---@field previous Layer? # 只读
---@field properties Properties # 可读写
---@field sprite Sprite # 只读
---@field stackIndex integer # 可读写 — **视觉层叠顺序索引：1 = 最底层**，同父容器内编号；`newLayer` 默认放到表尾（最顶层）
---@field tileset Tileset? # 可读写 — 仅 `isTilemap` 为 true 时非 nil，可写以切换瓦片集
---@field uuid Uuid # 只读
--- 取该图层在指定帧（1-based 或 Frame 对象）的 Cel；不存在返回 nil（不自动创建）。
---@field cel fun(self: Layer, frame: integer|Frame): Cel?

--- 图层栈集合。**顺序铁律：`layers[1]` 是视觉最底层（`stackIndex == 1`），`layers[＃layers]` 是最顶层**；`newLayer`/`newGroup` 默认追加到表尾（顶部）。除 1-based 整数外还支持 `layers['名称']` 字符串索引（**大小写不敏感**，`base::utf8_icmp`）。
---@class Layers
---@operator len(): integer
---@field [integer] Layer
---@field [string] Layer

--- 调色板。**颜色槽位是 0-based：`pal:getColor(i)` / `pal:setColor(i, c)` 的 `i` 范围 `0 .. ＃pal - 1`**（透明槽通常是 `spr.transparentColor`，默认 0）。`pal[i]` 不取颜色（`__index` 是通用方法查找），必须调用 `getColor`。`＃pal` 返回颜色数。
---@class Palette
---@operator len(): integer
---@field frame Frame? # 只读 — 所属帧（独立 `Palette()` 对象为 nil）
---@field frameNumber integer # 只读 — 所属帧号（独立对象为 0）
--- 读取色板槽颜色。**index 为 0-based：`0 .. ＃pal - 1`**，越界抛错（`palette_class.cpp` `luaL_error`）。
---@field getColor fun(self: Palette, index: integer): Color
--- 调整色板颜色数（同步写回精灵对应帧的色板）。
---@field resize fun(self: Palette, numColors: integer)
--- 把色板保存为 .gpl/.pal 等调色板文件（受写权限约束）。
---@field saveAs fun(self: Palette, filename: string)
--- 设置色板槽颜色（**0-based**）。传 Color 自动按色板类型转换。
---@field setColor fun(self: Palette, index: integer, color: integer|Color)

--- Palettes 集合：`＃p` 为色板数，`p[i]` 按 1-based 索引；**越界会抛 `index out of bounds` 错误而非返回 nil**。
---@class Palettes
---@operator len(): integer
---@field [integer] Palette

--- 扩展插件对象：仅在扩展 `init(plugin)` 回调参数中获得，不在普通脚本全局 `_G.plugin` 中出现。
---@class Plugin
---@field displayName string # 只读
---@field name string # 只读
---@field path string # 只读
---@field preferences PreferencesSection # 可读写
---@field version string # 只读
--- 注销扩展自定义命令。
---@field deleteCommand fun(self: Plugin, id: string|{ id: string })
--- 注销菜单组。
---@field deleteMenuGroup fun(self: Plugin, id: string|{ id: string })
--- 注册扩展命令。`id` 必填，可通过 `app.command[id]` 或 `app.command` 按 ID 调用（`onenabled`/`onchecked` 回调返回 boolean，`onclick` 执行命令体）。
---@field newCommand fun(self: Plugin, opts: { id: string, title?: string, group?: string, onenabled?: fun(), onchecked?: fun(), onclick?: fun() })
--- 注册自定义文件格式：`name` 显示名，`extensions`/`extension` 扩展名列表或单个字符串（源码遍历 format 键），`supports` 取 `FormatSupport` 位标志，`onload`/`onsave` 回调。
---@field newFileFormat fun(self: Plugin, opts: { name: string, extensions?: string|string[], extension?: string|string[], binary?: boolean, supports?: integer, onload?: function, onsave?: function })
--- 新建菜单组（group 指定父组 ID）。
---@field newMenuGroup fun(self: Plugin, opts: { id: string, title?: string, group?: string })
--- 在指定菜单组插入分隔线。
---@field newMenuSeparator fun(self: Plugin, opts: { group: string })

--- 二维点/坐标：`Point(x, y)`、`Point{ x=, y= }`、`Point{ x, y }` 或拷贝 `Point(other)`。支持 `+ - * / // % ^ -` 算术运算、`==` 与 `tostring`。
---@class Point
---@field x integer # 可读写
---@field y integer # 可读写
---@operator add(Point): Point
---@operator sub(Point): Point
---@operator mul(number): Point
---@operator div(number): Point
---@operator unm: Point

--- 偏好节对象：支持任意键读写（`other_fields` 动态字段）与嵌套子节访问。
---@class PreferencesSection
--- 动态偏好键
---@field [string] any

--- 用户数据扩展属性集合（`layer.properties` 等）。支持 `p.field`/`p.field = v`（或命名空间形式 `p["my.ext"]`），以及 `p("ext.id")` 获取/整体替换某扩展名下的属性子表（返回 scoped `Properties`）。`＃p` 为键数，`pairs(p)` 可遍历。
---@class Properties
---@operator len(): integer
--- 自定义属性键（值为布尔/数字/字符串等）
---@field [string] any
---@operator call(string): Properties

--- `app.range` 当前范围选择对象（帧/层/cel 范围或颜色/瓦片选择）。
---@class Range
---@field cels Cels # 只读
---@field colors integer[] # 可读写 — 颜色索引数组（0-based 色板槽）；setter 传 `integer[]`
---@field editableImages Images # 只读
---@field frames Frames # 可读写 — getter 返回 `Frames`；setter 接受帧/数字表
---@field images Images # 只读
---@field isEmpty boolean # 只读
---@field layers Layers # 可读写 — getter 返回 `Layers`；**setter 传 `Layer[]` 普通表**
---@field slices Slices # 可读写 — getter 返回 `Slices`；setter 传 `Slice[]` 表
---@field sprite Sprite # 只读
---@field tiles integer[] # 可读写 — 瓦片索引数组；setter 传 `integer[]`
---@field type integer # 只读 — `RangeType` 常量（EMPTY=0/CELS=1/FRAMES=2/LAYERS=4）
--- 清空当前范围选择（变为 RangeType.EMPTY）。
---@field clear fun(self: Range)
--- 检查对象是否包含在当前范围选择内。
---@field contains fun(self: Range, obj: Layer|Cel|Slice): boolean
--- 检查色板索引是否在选择的颜色范围内。
---@field containsColor fun(self: Range, index: integer): boolean
--- 检查瓦片索引是否在选择范围内。
---@field containsTile fun(self: Range, index: integer): boolean

--- 矩形区域：`Rectangle(x, y, w, h)`、`Rectangle(x, y, width, height)`、`Rectangle{ x=, y=, width=, height= }`（或 `w`/`h`）、`Rectangle{ x, y, w, h }`、`Rectangle(posPoint, sizeSize)`。`w`/`h` 与 `width`/`height` 等价，`origin` 为左上 `Point`，`size` 为 `Size`。位运算 `&`（`|`）交并集。
---@class Rectangle
---@field h integer # 可读写
---@field height integer # 可读写
---@field isEmpty boolean # 只读
---@field origin Point # 可读写
---@field size Size # 可读写
---@field w integer # 可读写
---@field width integer # 可读写
---@field x integer # 可读写
---@field y integer # 可读写
---@operator band(Rectangle): Rectangle
---@operator bor(Rectangle): Rectangle
--- 矩形或点是否完全包含在矩形内（仅接受 `Rectangle` 或 `Point` 对象，传 `(x,y)` 整数不匹配）。
---@field contains fun(self: Rectangle, other: Rectangle|Point): boolean
--- 计算两矩形交集（新矩形，不修改自身）。
---@field intersect fun(self: Rectangle, other: Rectangle): Rectangle
--- 两矩形是否相交。
---@field intersects fun(self: Rectangle, other: Rectangle): boolean
--- 计算包含两矩形的最小外接矩形（新矩形）。
---@field union fun(self: Rectangle, other: Rectangle): Rectangle

--- 选区对象（精灵蒙版），既可 `Selection(Rectangle(...))` 构造独立选区，也可通过 `spr.selection` 读写精灵选区。
---@class Selection
---@field bounds Rectangle # 只读
---@field isEmpty boolean # 只读
---@field origin Point # 可读写
--- 把另一个选区（`Selection`）或矩形区域（`Rectangle` 或 `{x,y,w,h}` 表）并入选区。
---@field add fun(self: Selection, shape: Selection|Rectangle|table)
--- 点是否在选区内（`convert_args_into_point`：支持 `(Point)`、`(x, y)` 或 `{x,y}` 表）。
---@field contains fun(self: Selection, pointOrX: Point|table|integer, y?: integer): boolean
--- 取消选区（清空蒙版）。
---@field deselect fun(self: Selection)
--- 与给定 `Selection` 或矩形区域求交。
---@field intersect fun(self: Selection, shape: Selection|Rectangle|table)
--- 用给定 `Selection` 或矩形区域替换当前选区。
---@field select fun(self: Selection, shape: Selection|Rectangle|table)
--- 全选整张精灵画布。
---@field selectAll fun(self: Selection)
--- 从选区减去给定 `Selection` 或矩形区域。
---@field subtract fun(self: Selection, shape: Selection|Rectangle|table)

--- `app.site` 当前上下文位置对象（只读）：活动 sprite/layer/cel/frame/image 等。
---@class Site
---@field cel Cel? # 只读
---@field frame Frame? # 只读
---@field frameNumber integer # 只读
---@field image Image? # 只读
---@field layer Layer? # 只读
---@field sprite Sprite # 只读
---@field tilemapMode integer # 只读
---@field tilesetMode integer # 只读

--- 尺寸：`Size(w, h)`、`Size{ width=, height= }`（或 `w`/`h`）、`Size{ w, h }`、`Size{ width=, height= }`。支持算术运算符与 `size:union(other)`。
---@class Size
---@field h integer # 可读写
---@field height integer # 可读写
---@field w integer # 可读写
---@field width integer # 可读写
---@operator add(Size): Size
---@operator sub(Size): Size
---@operator mul(number): Size
---@operator div(number): Size
---@operator unm: Size
--- 两尺寸取逐分量最大值的新 Size。
---@field union fun(self: Size, other: Size): Size

--- 切片。**`center` 与 `pivot` 均相对于 `bounds` 左上角，不是精灵绝对坐标**；未设置 9-patch 中心或 pivot 时读取返回 `nil`。
---@class Slice
---@field bounds Rectangle # 可读写
---@field center Rectangle? # 可读写 — 9-patch 可拉伸内部区域，**相对 `bounds` 左上角坐标**，未设置时为 nil；外部边框不拉伸
---@field color Color # 可读写
---@field data string # 可读写
---@field name string # 可读写
---@field pivot Point? # 可读写 — 切片锚点，**相对 `bounds` 左上角坐标**，未设置时为 nil
---@field properties Properties # 可读写
---@field sprite Sprite # 只读

--- Slices 集合：`＃s` 数量，`s[i]` 按 1-based 索引（仅支持数字索引，不支持按名字字符串索引）。
---@class Slices
---@operator len(): integer
---@field [integer] Slice

--- 精灵文档对象（运行时元表 `doc::Sprite`）。帧号 1-based；色板索引 0-based；层栈 1 为底层。保存注意 `saveAs` 会改绑文件名，`saveCopyAs` 不改绑。
---@class Sprite
---@field backgroundLayer Layer? # 只读
---@field bounds Rectangle # 只读
---@field cels Cels # 只读
---@field color Color # 可读写 — 用户数据颜色标签
---@field colorMode integer # 只读 — `ColorMode` 常量
---@field colorSpace ColorSpace # 可读写
---@field data string # 可读写 — 用户数据文本
---@field events Events # 只读 — 精灵级事件
---@field filename string # 可读写 — 关联文件路径（未保存新文档可能为空串）
---@field frames Frames # 只读
---@field gridBounds Rectangle # 可读写 — 网格范围（原点 + 瓦片尺寸网格矩形）
---@field hasAssociatedFile boolean # 只读
---@field height integer # 可读写
---@field id integer # 只读
---@field isModified boolean # 只读
---@field isValid boolean # 只读
---@field layers Layers # 只读 — **`layers[1]` 是最底层**
---@field palettes Palettes # 只读
---@field pixelRatio Size # 可读写
---@field properties Properties # 可读写
---@field selection Selection # 可读写
---@field slices Slices # 只读
---@field spec ImageSpec # 只读
---@field tags Tags # 只读
---@field tileManagementPlugin any # 可读写
---@field tilesets Tilesets # 只读
---@field transparentColor integer # 可读写 — INDEXED 模式下的透明色板槽位（0-based，通常 0）；`transparentColor` 像素在绘制/导出时视为全透明
---@field undoHistory table # 只读 — 撤销栈信息表
---@field useLayerUuids boolean # 可读写
---@field width integer # 可读写
--- 重新指定精灵色彩空间（仅改元数据标记，不重算像素值；重算像素用 `convertColorSpace`）。
---@field assignColorSpace fun(self: Sprite, cs: ColorSpace)
--- 关闭精灵文档（若已修改且未保存可能触发 GUI 确认弹窗，脚本内建议先保存或在事务中关闭；批量关闭需小心 `LockedDocException`）。
---@field close fun(self: Sprite)
--- 转换像素色彩空间到目标空间并更新 `colorSpace`。
---@field convertColorSpace fun(self: Sprite, cs: ColorSpace)
--- 裁剪精灵画布到指定矩形（`Rectangle(x, y, w, h)`）。
---@field crop fun(self: Sprite, rect: Rectangle)
--- 删除 cel：传 `(cel)` 或 `(layer, frame)`。注意 background 层实现里用 ClearCel 清空（见源码注释）。
---@field deleteCel fun(self: Sprite, layerOrCel: Layer|Cel, frame?: integer|Frame)
--- 删除指定帧（1-based 或 Frame）。
---@field deleteFrame fun(self: Sprite, frame: integer|Frame)
--- 按 Layer 对象或精确名称删除图层（不支持组内重名歧义时取首个匹配）。
---@field deleteLayer fun(self: Sprite, layerOrName: Layer|string)
--- 按 Slice 对象或名称删除切片。
---@field deleteSlice fun(self: Sprite, sliceOrName: Slice|string)
--- 按 Tag 对象或名称删除标签。
---@field deleteTag fun(self: Sprite, tagOrName: Tag|string)
--- 从瓦片集删除指定瓦片。
---@field deleteTile fun(self: Sprite, tileset: Tileset, index: integer)
--- 删除瓦片集；会把引用它的 tilemap 层 `tileset` 重置为 0 再移除。
---@field deleteTileset fun(self: Sprite, tilesetOrIndex: Tileset|integer)
--- 合并所有可见图层为一个图层并返回该图层（破坏性操作，建议包事务以便撤销）。
---@field flatten fun(self: Sprite): Layer
--- 从调色板文件（.gpl 等）加载并应用到精灵。
---@field loadPalette fun(self: Sprite, filename: string)
--- 在指定层和帧（1-based）创建 cel。`layer` 必须是能容纳 cel 的层（非 group 本身），帧必须已存在（`frame <= lastFrame`），否则抛错。未传 image 时创建空白图。
---@field newCel fun(self: Sprite, layer: Layer, frame: integer|Frame, image?: Image, posOrX?: Point|table|integer, y?: integer): Cel
--- 追加（或插入到指定 1-based 位置）一个空白帧（不复制前一帧像素），返回新 Frame。
---@field newEmptyFrame fun(self: Sprite, frame?: integer|Frame): Frame
--- 追加（默认）或在指定 1-based 位置插入新帧并**复制前一帧内容**，返回新 Frame。
---@field newFrame fun(self: Sprite, frame?: integer|Frame): Frame
--- 新建图层组并追加到当前容器**表尾（视觉最顶部）**，返回该 Layer（`isGroup == true`）。
---@field newGroup fun(self: Sprite): Layer
--- 新建普通像素图层（`LayerImage`）并追加到容器**表尾（视觉最顶部）**，返回该 Layer。**Lua API 无法直接 newTilemapLayer**，建 tilemap 层需 `app.command.NewLayer{ tilemap = true }`。
---@field newLayer fun(self: Sprite): Layer
--- 新建切片（bounds 非空时写入第 0 帧 key），返回 `Slice`（可用 `sl.name = '...'`、`sl.center = ...` 设置属性）。
---@field newSlice fun(self: Sprite, rect: Rectangle): Slice
--- 新建标签。注意 **Lua 方法只收 `(from, to)` 两个帧参数，名字默认是 `'Tag'`**（第三参数表/字符串被忽略），创建后自行 `tag.name = '...'`、`tag.aniDir = AniDir.FORWARD`。
---@field newTag fun(self: Sprite, from: integer|Frame, to: integer|Frame): Tag
--- 在 tileset 中插入新瓦片（默认追加末尾；指定 `index` 插入位置须 >=1），返回新 `Tile`。
---@field newTile fun(self: Sprite, tileset: Tileset, index?: integer): Tile
--- 新建瓦片集（默认用精灵 `gridBounds().size()`、1 个瓦片；可传 `Grid` 或 `Rectangle` 指定瓦片尺寸、`ntiles` 指定初始瓦片数；也可传已有 `Tileset` 克隆）。**瓦片集 origin 必须为 (0,0)，否则抛错**。若要建同名瓦片集不存在的 tilemap 层需先用命令。
---@field newTileset fun(self: Sprite, gridOrRectOrTilesetOrSpec?: Grid|Rectangle|table|Tileset, ntiles?: integer): Tileset
--- 调整精灵画布尺寸（调用 SpriteSize 命令）。
---@field resize fun(self: Sprite, sizeOrW: Size|table|integer, h?: integer)
--- 另存并**改绑精灵 `filename`**（若曾打开同名文件可能触发标签页切换），写盘后清除 modified 标记。需写权限。
---@field saveAs fun(self: Sprite, filename: string)
--- 导出副本到指定文件（支持 `.aseprite`、`.png`、`.gif` 等按扩展名），**不修改 `spr.filename` 绑定，也不改变 saved/modified 状态**（导出首选）。
---@field saveCopyAs fun(self: Sprite, filename: string)
--- 设置精灵当前帧调色板。
---@field setPalette fun(self: Sprite, palette: Palette)

--- `app.sprites` 打开的精灵列表：`＃s` 数量，`s[i]` 为 1-based `Sprite`（仅支持整数索引）。
---@class Sprites
---@operator len(): integer
---@field [integer] Sprite

--- 动画标签。`tag.frames` 是**帧数整数**（不是帧集合！）；`fromFrame`/`toFrame` getter 返回 `Frame` 对象，setter 接受 `Frame` 或 1-based 整数；`repeats` 中 `0` 表示无限循环（UI 显示 `∞`）。名字属性叫 `repeats` 因为 `repeat` 是 Lua 关键字。
---@class Tag
---@field aniDir integer # 可读写 — `AniDir` 常量（FORWARD=0, REVERSE=1, PING_PONG=2, PING_PONG_REVERSE=3）
---@field color Color # 可读写
---@field data string # 可读写
---@field frames integer # 只读 — **帧数（整数）**，不是 Frame 集合
---@field fromFrame Frame # 可读写 — getter 返回 `Frame`；**赋值 setter 接受 `Frame` 或 1-based 整数**
---@field name string # 可读写
---@field properties Properties # 可读写
---@field repeats integer # 可读写 — 循环重复次数，**0 = 无限循环**（UI 显示 ∞）
---@field sprite Sprite # 只读
---@field toFrame Frame # 可读写 — getter 返回 `Frame`；**赋值 setter 接受 `Frame` 或 1-based 整数**

--- Tags 集合：`＃t` 数量，`t[i]` 按 1-based 索引（仅支持数字索引，按名字查找需自行遍历比较 `t.name`）。
---@class Tags
---@operator len(): integer
---@field [integer] Tag

--- `app.theme` 皮肤主题对象。
---@class Theme
---@field color ThemeColor # 只读
---@field dimension ThemeDimension # 只读
--- 按样式指标 id 查询，返回 `{ left=, top=, right=, bottom= }` 边框宽度表（Border table）。
---@field styleMetrics fun(self: Theme, id: string): table

--- 主题颜色查询表：按颜色 ID 字符串索引返回 `Color`（如 `app.theme.color.bg`）。动态字段名。
---@class ThemeColor
--- 按主题颜色 ID 字符串索引返回 `Color`
---@field [string] Color

--- 主题尺寸查询表：按尺寸 ID 字符串索引返回像素 `integer`（如 `app.theme.dimension.font_size`）。动态字段名。
---@class ThemeDimension
--- 按主题尺寸 ID 字符串索引返回像素整数
---@field [string] integer

--- 瓦片对象：`index` 瓦片索引，`image` 读写瓦片图像（赋值会写回 tileset），`color`/`data`/`properties` 用户数据。
---@class Tile
---@field color Color # 可读写
---@field data string # 可读写
---@field image Image # 可读写 — 读取瓦片图像或写入图像更新瓦片内容
---@field index integer # 只读
---@field properties Properties # 可读写

--- 瓦片集（`＃ts` 返回瓦片数，含保留空瓦片 0）。`ts:tile(i)` 返回 `Tile?`（`Tile` 对象带 `.image`），`ts:getTile(i)` 直接返回瓦片的 `Image`。瓦片索引 `0` 是保留的空瓦片，真实瓦片从 `baseIndex`（默认 1）开始。
---@class Tileset
---@operator len(): integer
---@field baseIndex integer # 可读写 — 首个真实瓦片索引（默认 1，0 为保留透明瓦片）
---@field color Color # 可读写
---@field data string # 可读写
---@field grid Grid # 只读
---@field name string # 可读写
---@field properties Properties # 可读写
--- 直接返回指定瓦片图像 `Image`（注意与 `tile()` 返回 `Tile` 包装对象不同）。
---@field getTile fun(self: Tileset, index: integer): Image
--- 返回瓦片对象 `Tile`（含 `.index`/`.image` 可写回），越界返回 `nil`。
---@field tile fun(self: Tileset, index: integer): Tile?

--- Tilesets 集合：`＃ts` 数量，`ts[i]` 按 1-based 整数索引（不支持按名字字符串索引）。
---@class Tilesets
---@operator len(): integer
---@field [integer] Tileset

--- 定时器：`Timer{ interval = 0.1, ontick = function() ... end }`。**回调键名必须是小写 `ontick`**（写 `onTick` 不会触发）；`interval` 单位为**秒**（内部乘 1000 转毫秒，最小 1ms）。C++ 用 `lua_pcall(L, 0, 0, 0)` 零参数调用回调，回调形参（如 `function(t)` 的 `t`）恒为 `nil`——自停定时器必须闭包捕获局部变量 `local t; t = Timer{...}; t:start()` 后 `t:stop()`。
---@class Timer
---@field interval number # 可读写 — 触发间隔，单位**秒**（float，内部乘 1000 转 ms）
---@field isRunning boolean # 只读
--- 启动定时器（按 `interval` 秒周期触发 `ontick`）。
---@field start fun(self: Timer)
--- 停止定时器。
---@field stop fun(self: Timer)

--- 工具对象（`app.tool` / `app.activeTool`），含 `id` 字符串属性（如 `"pencil"`）。
---@class Tool
---@field id string # 只读

--- UUID 对象：构造函数全局名是 `Uuid`（**不是 `UUID`**），支持 `Uuid()`、`Uuid(str)`；`tostring(u)` 得到字符串，`==` 比较值。
---@class Uuid

--- 版本对象（`app.version` 返回 `Version` userdata 而非字符串）：`tostring(v)` 转字符串，`v.major/v.minor/v.patch` 取数字，支持 `<`、`<=`、`==` 比较。`app.apiVersion` 是整数。
---@class Version
---@field major integer # 只读
---@field minor integer # 只读
---@field patch integer # 只读
---@field prereleaseLabel string # 只读
---@field prereleaseNumber integer # 只读

--- WebSocket 客户端：`WebSocket{ url=..., onreceive=fn, deflate=false, ... }`；创建 URL 需 WebSocket 访问权限（`ask_access`）。
---@class WebSocket
---@field url string # 只读
--- 关闭 WebSocket 连接。
---@field close fun(self: WebSocket)
--- 发起异步连接（开始 IO 循环收发）。
---@field connect fun(self: WebSocket)
--- 发送二进制帧（Lua 字符串承载原始字节）。
---@field sendBinary fun(self: WebSocket, data: string)
--- 发送 Ping 帧。
---@field sendPing fun(self: WebSocket)
--- 发送文本帧（UTF-8 JSON 字符串等）。
---@field sendText fun(self: WebSocket, text: string)

--- `app.window`（仅 GUI 模式非 nil）主窗口对象：`width`、`height`、`events`。
---@class Window
---@field events Events # 只读
---@field height integer # 只读
---@field width integer # 只读

--- Aseprite 宿主全局对象（详见 App 类说明与坑点注释）
---@type App
app = app

---@type JsonModule
json = json

---@type FxdModule
fxd = fxd

--- 对齐常量（位掩码：LEFT/CENTER/RIGHT/TOP/BOTTOM）。
---@class Align
---@field BOTTOM integer # 值 = 8388608
---@field CENTER integer # 值 = 524288
---@field LEFT integer # 值 = 262144
---@field RIGHT integer # 值 = 1048576
---@field TOP integer # 值 = 2097152

---@type Align
Align = Align

--- 动画方向常量：FORWARD=0, REVERSE=1, PING_PONG=2, PING_PONG_REVERSE=3。
---@class AniDir
---@field FORWARD integer # 值 = 0
---@field PING_PONG integer # 值 = 2
---@field PING_PONG_REVERSE integer # 值 = 3
---@field REVERSE integer # 值 = 1

---@type AniDir
AniDir = AniDir

--- 图层/画布混合模式（NORMAL=3 为普通 Alpha 合成，PLUS=12、SRC_OVER=3、DST_OVER=4 等）。
---@class BlendMode
---@field ADDITION integer # 值 = 29
---@field CLEAR integer # 值 = 0
---@field COLOR integer # 值 = 27
---@field COLOR_BURN integer # 值 = 20
---@field COLOR_DODGE integer # 值 = 19
---@field DARKEN integer # 值 = 17
---@field DIFFERENCE integer # 值 = 23
---@field DIVIDE integer # 值 = 31
---@field DST integer # 值 = 2
---@field DST_ATOP integer # 值 = 10
---@field DST_IN integer # 值 = 6
---@field DST_OUT integer # 值 = 8
---@field DST_OVER integer # 值 = 4
---@field EXCLUSION integer # 值 = 24
---@field HARD_LIGHT integer # 值 = 21
---@field HSL_COLOR integer # 值 = 27
---@field HSL_HUE integer # 值 = 25
---@field HSL_LUMINOSITY integer # 值 = 28
---@field HSL_SATURATION integer # 值 = 26
---@field HUE integer # 值 = 25
---@field LIGHTEN integer # 值 = 18
---@field LUMINOSITY integer # 值 = 28
---@field MODULATE integer # 值 = 13
---@field MULTIPLY integer # 值 = 14
---@field NORMAL integer # 值 = 3
---@field OVERLAY integer # 值 = 16
---@field PLUS integer # 值 = 12
---@field SATURATION integer # 值 = 26
---@field SCREEN integer # 值 = 15
---@field SOFT_LIGHT integer # 值 = 22
---@field SRC integer # 值 = 1
---@field SRC_ATOP integer # 值 = 9
---@field SRC_IN integer # 值 = 5
---@field SRC_OUT integer # 值 = 7
---@field SRC_OVER integer # 值 = 3
---@field SUBTRACT integer # 值 = 30
---@field XOR integer # 值 = 11

---@type BlendMode
BlendMode = BlendMode

--- 笔刷图案对齐方式（ORIGIN=0, TARGET=1, NONE=2）。
---@class BrushPattern
---@field NONE integer # 值 = 2
---@field ORIGIN integer # 值 = 0
---@field TARGET integer # 值 = 1

---@type BrushPattern
BrushPattern = BrushPattern

--- 笔刷类型（CIRCLE=0, SQUARE=1, LINE=2, IMAGE=3）。
---@class BrushType
---@field CIRCLE integer # 值 = 0
---@field IMAGE integer # 值 = 3
---@field LINE integer # 值 = 2
---@field SQUARE integer # 值 = 1

---@type BrushType
BrushType = BrushType

--- 色彩模式（RGB=0, GRAY=1, GRAYSCALE=1（GRAY 的别名）, INDEXED=2, TILEMAP=4）。**没有 `ColorMode.RGBA`**！
---@class ColorMode
---@field GRAY integer # 值 = 1
---@field GRAYSCALE integer # 值 = 1
---@field INDEXED integer # 值 = 2
---@field RGB integer # 值 = 0
---@field TILEMAP integer # 值 = 4

---@type ColorMode
ColorMode = ColorMode

--- 卷积/通道滤波掩码（RED=1, GREEN=2, BLUE=4, ALPHA=8, RGB=7, RGBA=15 等位组合）。
---@class FilterChannels
---@field ALPHA integer # 值 = 8
---@field BLUE integer # 值 = 4
---@field GRAY integer # 值 = 16
---@field GRAYA integer # 值 = 24
---@field GREEN integer # 值 = 2
---@field INDEX integer # 值 = 32
---@field RED integer # 值 = 1
---@field RGB integer # 值 = 7
---@field RGBA integer # 值 = 15

---@type FilterChannels
FilterChannels = FilterChannels

--- 翻转类型（HORIZONTAL=0, VERTICAL=1, DIAGONAL=2）。
---@class FlipType
---@field DIAGONAL integer # 值 = 2
---@field HORIZONTAL integer # 值 = 0
---@field VERTICAL integer # 值 = 1

---@type FlipType
FlipType = FlipType

--- 文件格式支持特性位标志（RGB/RGBA/LAYER/FRAME 等位组合，PALETTE=8704 等预组合值）。
---@class FormatSupport
---@field FRAME integer # 值 = 256
---@field GRAY integer # 值 = 16
---@field GRAYA integer # 值 = 32
---@field INDEXED integer # 值 = 64
---@field LAYER integer # 值 = 128
---@field PALETTE integer # 值 = 8704
---@field PALETTE_ALPHA integer # 值 = 16384
---@field RGB integer # 值 = 4
---@field RGBA integer # 值 = 8

---@type FormatSupport
FormatSupport = FormatSupport

--- 墨迹混合类型（SIMPLE=0, ALPHA_COMPOSITING=1, COPY_COLOR=2, LOCK_ALPHA=3, SHADING=4）。
---@class Ink
---@field ALPHA_COMPOSITING integer # 值 = 1
---@field COPY_COLOR integer # 值 = 2
---@field LOCK_ALPHA integer # 值 = 3
---@field SHADING integer # 值 = 4
---@field SIMPLE integer # 值 = 0

---@type Ink
Ink = Ink

--- 鼠标按键（NONE=0, LEFT=1, RIGHT=2, MIDDLE=3, X1=4, X2=5）。
---@class MouseButton
---@field LEFT integer # 值 = 1
---@field MIDDLE integer # 值 = 3
---@field NONE integer # 值 = 0
---@field RIGHT integer # 值 = 2
---@field X1 integer # 值 = 4
---@field X2 integer # 值 = 5

---@type MouseButton
MouseButton = MouseButton

--- 鼠标光标样式常量。
---@class MouseCursor
---@field ARROW integer # 值 = 1
---@field CROSSHAIR integer # 值 = 3
---@field E_RESIZE integer # 值 = 12
---@field GRAB integer # 值 = 6
---@field GRABBING integer # 值 = 6
---@field MOVE integer # 值 = 7
---@field NE_RESIZE integer # 值 = 11
---@field NONE integer # 值 = 0
---@field NOT_ALLOWED integer # 值 = 4
---@field NS_RESIZE integer # 值 = 8
---@field NW_RESIZE integer # 值 = 17
---@field N_RESIZE integer # 值 = 10
---@field POINTER integer # 值 = 5
---@field SE_RESIZE integer # 值 = 13
---@field SW_RESIZE integer # 值 = 15
---@field S_RESIZE integer # 值 = 14
---@field WE_RESIZE integer # 值 = 9
---@field W_RESIZE integer # 值 = 16

---@type MouseCursor
MouseCursor = MouseCursor

--- 范围类型（EMPTY=0, CELS=1, FRAMES=2, LAYERS=4）。
---@class RangeType
---@field CELS integer # 值 = 1
---@field EMPTY integer # 值 = 0
---@field FRAMES integer # 值 = 2
---@field LAYERS integer # 值 = 4

---@type RangeType
RangeType = RangeType

--- 选区模式（REPLACE=0, ADD=1, SUBTRACT=2, INTERSECT=3）。
---@class SelectionMode
---@field ADD integer # 值 = 1
---@field INTERSECT integer # 值 = 3
---@field REPLACE integer # 值 = 0
---@field SUBTRACT integer # 值 = 2

---@type SelectionMode
SelectionMode = SelectionMode

--- 精灵表数据格式（JSON_HASH=0, JSON_ARRAY=1）。
---@class SpriteSheetDataFormat
---@field JSON_ARRAY integer # 值 = 1
---@field JSON_HASH integer # 值 = 0

---@type SpriteSheetDataFormat
SpriteSheetDataFormat = SpriteSheetDataFormat

--- 精灵表排布类型（ROWS=3, COLUMNS=4, HORIZONTAL=1, VERTICAL=2, PACKED=5）。
---@class SpriteSheetType
---@field COLUMNS integer # 值 = 4
---@field HORIZONTAL integer # 值 = 1
---@field PACKED integer # 值 = 5
---@field ROWS integer # 值 = 3
---@field VERTICAL integer # 值 = 2

---@type SpriteSheetType
SpriteSheetType = SpriteSheetType

--- 瓦片地图绘制模式（PIXELS=0, TILES=1）。
---@class TilemapMode
---@field PIXELS integer # 值 = 0
---@field TILES integer # 值 = 1

---@type TilemapMode
TilemapMode = TilemapMode

--- 瓦片集管理模式（MANUAL=0, AUTO=1, STACK=2）。
---@class TilesetMode
---@field AUTO integer # 值 = 1
---@field MANUAL integer # 值 = 0
---@field STACK integer # 值 = 2

---@type TilesetMode
TilesetMode = TilesetMode

--- WebSocket 消息类型（TEXT=0, OPEN=1, CLOSE=2, ERROR=3, PING=4, PONG=5, FRAGMENT=6, BINARY=16）。
---@class WebSocketMessageType
---@field BINARY integer # 值 = 16
---@field CLOSE integer # 值 = 2
---@field ERROR integer # 值 = 3
---@field FRAGMENT integer # 值 = 6
---@field OPEN integer # 值 = 1
---@field PING integer # 值 = 4
---@field PONG integer # 值 = 5
---@field TEXT integer # 值 = 0

---@type WebSocketMessageType
WebSocketMessageType = WebSocketMessageType

--- `Color{...}` 表构造规格（所有键可选；RGB / HSV / HSL / gray / index / tile 任选一组）
---@class ColorSpec
---@field r? integer
---@field g? integer
---@field b? integer
---@field a? integer
---@field red? integer
---@field green? integer
---@field blue? integer
---@field alpha? integer
---@field h? number
---@field s? number
---@field v? number
---@field hue? number
---@field saturation? number
---@field value? number
---@field l? number
---@field lightness? number
---@field gray? number
---@field index? integer
---@field tile? integer

--- 颜色不在构造器里设置；之后用 `b:setFgColor(...)` 设置主色（仅影响带 color 的笔刷图像如 `BrushType.IMAGE`）。
---@overload fun(size?: integer): Brush
---@overload fun(img: Image): Brush
---@overload fun(t: { image?: Image, type?: integer, size?: integer, angle?: integer, center?: Point, pattern?: integer, patternOrigin?: Point }): Brush
---@overload fun(b: Brush): Brush
---@param sizeOrTable? integer|table
---@return Brush
function Brush(sizeOrTable) end

--- table 支持 `{r,g,b,a}` / `{red,green,blue,alpha}` / `{h,s,v,a}` / `{hue,saturation,value,alpha}`（HSV）/ `{h,s,l,a}` / `{hue,saturation,lightness,alpha}`（HSL）/ `{gray,alpha}` / `{index}`（色板索引色）/ `{tile}`。
---@overload fun(r: integer, g: integer, b: integer, a?: integer): Color
---@overload fun(pixelOrIndex: integer): Color
---@overload fun(spec: ColorSpec): Color
---@overload fun(c: Color): Color
---@param specOrR? ColorSpec|integer
---@param g? integer
---@param b? integer
---@param a? integer
---@return Color
function Color(specOrR, g, b, a) end

--- `fromFile` 为 ICC 文件路径。
---@overload fun(): ColorSpace
---@overload fun(t: { fromFile?: string }): ColorSpace
---@param opts? { fromFile?: string }
---@return ColorSpace
function ColorSpace(opts) end

---@overload fun(opts?: { title?: string, notitlebar?: boolean, resizeable?: boolean, autofit?: boolean, parent?: Window, onclose?: fun(), onresize?: fun() }): Dialog
---@param opts? { title?: string, notitlebar?: boolean, resizeable?: boolean, autofit?: boolean, onclose?: fun(), onresize?: fun() }
---@return Dialog
function Dialog(opts) end

--- 常用 `Grid(Rectangle(0, 0, tileW, tileH))`。
---@overload fun(rect: Rectangle): Grid
---@overload fun(originOrX: Point|integer, tileSizeOrY?: Size|integer): Grid
---@param rectTable? table
---@param tileSizeOrY? integer
---@return Grid
function Grid(rectTable, tileSizeOrY) end

--- `colorMode` 取 `ColorMode.RGB`(0)/`GRAY`(1)/`INDEXED`(2)（默认跟随当前上下文，建议显式传）。`{ fromFile = '...' }` 或字符串路径从文件加载单帧图像。
---@overload fun(width: integer, height: integer, colorMode?: integer): Image
---@overload fun(spec: ImageSpec): Image
---@overload fun(t: { width: integer, height: integer, colorMode?: integer, fromFile?: string }): Image
---@overload fun(filename: string): Image
---@overload fun(other: Image): Image
---@param wOrTableOrFile? integer|string|table
---@param height? integer
---@param colorMode? integer
---@return Image
function Image(wOrTableOrFile, height, colorMode) end

---@overload fun(colorMode: integer, width: integer, height: integer): ImageSpec
---@overload fun(t: { colorMode?: integer, width: integer, height: integer, transparentColor?: integer }): ImageSpec
---@overload fun(s: ImageSpec): ImageSpec
---@param colorModeOrTable? integer|table
---@param width? integer
---@param height? integer
---@return ImageSpec
function ImageSpec(colorModeOrTable, width, height) end

--- `Palette()` 默认 256 色；`Palette(32)` 创建 32 色；`fromResource` 可传内建预设名（如 `"default"`）。
---@overload fun(numColors?: integer): Palette
---@overload fun(t: { fromFile?: string, fromResource?: string }): Palette
---@overload fun(p: Palette): Palette
---@param numColorsOrTable? integer|table
---@return Palette
function Palette(numColorsOrTable) end

--- 支持 `{x,y}`、`{x=,y=}` 与两个连续参数。作为其它方法的位置参数时，多数方法同时接受两个整数 `(x, y)`、`Point` 或表。
---@overload fun(x: integer, y: integer): Point
---@overload fun(t: Point): Point
---@overload fun(t: { [1]: integer, [2]: integer }|{ x: integer, y: integer }): Point
---@param xOrPointOrTable? integer|table
---@param y? integer
---@return Point
function Point(xOrPointOrTable, y) end

--- 表键支持 `{x,y,width,height}` 或 `{x,y,w,h}` 或 `{x,y,w0,h0}` 或 `{1,2,3,4}`。
---@overload fun(x: integer, y: integer, width: integer, height: integer): Rectangle
---@overload fun(pos: Point, size: Size): Rectangle
---@overload fun(r: Rectangle): Rectangle
---@overload fun(t: table): Rectangle
---@param xOrTable? integer|table
---@param y? integer
---@param width? integer
---@param height? integer
---@return Rectangle
function Rectangle(xOrTable, y, width, height) end

---@overload fun(): Selection
---@overload fun(rect: Rectangle): Selection
---@overload fun(t: { x: integer, y: integer, width?: integer, height?: integer, w?: integer, h?: integer }): Selection
---@overload fun(s: Selection): Selection
---@param rectOrTable? table
---@return Selection
function Selection(rectOrTable) end

--- 表键支持 `{width, height}` 或 `{w, h}` 或 `{w0, h0}` 位置索引 `{1, 2}`。
---@overload fun(w: integer, h: integer): Size
---@overload fun(t: Size): Size
---@overload fun(t: { width: integer, height: integer }): Size
---@param wOrTableOrSize? integer|table
---@param h? integer
---@return Size
function Size(wOrTableOrSize, h) end

--- 新建精灵初始含 1 个图层（透明层，非背景层）和 1 帧；`fromFile` 打开已存文件。
---@overload fun(width: integer, height: integer, colorMode?: integer): Sprite
---@overload fun(t: { width: integer, height: integer, colorMode?: integer, fromFile?: string }): Sprite
---@overload fun(filename: string): Sprite
---@param widthOrSpecOrFile? integer|string|table
---@param height? integer
---@param colorMode? integer
---@return Sprite
function Sprite(widthOrSpecOrFile, height, colorMode) end

--- `interval` 秒，`ontick` 小写键。
---@overload fun(t: { interval: number, ontick: fun() }): Timer
---@param opts { interval: number, ontick: fun() }
---@return Timer
function Timer(opts) end

--- 构造名是 `Uuid`（非全大写）。
---@overload fun(): Uuid
---@overload fun(str: string): Uuid
---@param str? string
---@return Uuid
function Uuid(str) end

---@overload fun(): Version
---@overload fun(major: integer, minor: integer, patch?: integer, prereleaseLabel?: string, prereleaseNumber?: integer): Version
---@overload fun(v: string): Version
---@param majorOrStr? integer|string
---@param minor? integer
---@param patch? integer
---@return Version
function Version(majorOrStr, minor, patch) end

--- `onreceive` 回调收到含 `type`（`WebSocketMessageType`）与数据字段的表；沙箱要求 WebSocket 权限。
---@overload fun(opts: { url: string, deflate?: boolean, minreconnectwait?: integer, maxreconnectwait?: integer, onreceive?: fun(ev: table) }): WebSocket
---@param opts { url: string, deflate?: boolean, minreconnectwait?: integer, maxreconnectwait?: integer, onreceive?: fun(ev: table) }
---@return WebSocket
function WebSocket(opts) end
