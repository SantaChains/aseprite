# Aseprite 各分支、竞品与像素软件细节特性普查及 game-fx 可添加清单

成文：2027-01-02。定位：与 `competitor-research.md`（概览与五维表）、`enhancement-proposals-2027-01.md`（API/引擎/UI 方案池）、`procedural-deepening-design.md`（F1–F15 算子方案）互补，**不重复抄已有清单**，专收：① 各 Aseprite 分支/上游 beta/未合并 PR/dacap 实验分支的可吸收项；② 竞品与像素软件的**具体机制细节**；③ 对照 `src/fork/` 当前真实代码核出来的新增缺口。

## 证据分级与去重标记

- **证据等级**：`A` = 本地源码或 git 对象实测（含只读 `git merge-tree --write-tree --merge-base=<c>^ game-fx <c>` 三方合并测算，未改工作区/索引）；`B` = GitHub API 实时查询或官方 changelog/release notes；`C` = 官方产品页/商店页说明（闭源软件，未逆向）。
- **提案状态**（防把旧方案当新点子）：
  - `[新]` 本文首次提出；
  - `[立项未实现]` 已在 `procedural-deepening-design.md`（F 系/V 系）或 `enhancement-proposals-2027-01.md`（A/E/U 系）或 `fork-roadmap.md` 列出，但经核对 `src/fork/fx_lua.cpp` 的 `kFunctions`（仅 12 个算子 + introspection）与 `fx_op.h` **尚未落地**，本文补竞品新证据与更细的参数设计；
  - `[上游已有]` 上游 main/beta 提交或开放 PR 已写代码，走 cherry-pick / 季度窗口 / 手动移植，不重复造轮子。

---

## 〇、结论先行（最值钱的十条）

1. **Aseprite 社区 fork 生态整体极弱，真正的高价值增量在「上游 beta 未发布提交 + 开放 PR + 付费扩展机制」三处。** GitHub 星数最高的社区 fork 仅 ⭐20（`yixiaco`），且其 5 个独有提交全是 `build.yml` 改动；`igarastudio/aseprite` 名字像等距功能的 `iso-test1/2/3` 分支实测只是测试 CI 报错的 1 个提交。别浪费时间扫大众 fork（B，已用 compare API 逐一验证）。
2. **上游 beta 有一批未打 tag（不属于任何 release tag）的功能提交，其中 4 个独立提交可零冲突 cherry-pick 进 `game-fx`**（A，`merge-tree` 以父提交为基实测 `rc=0`）：
   - `b58322e08` **`.aseprite` 原生存取空 cel**（42 行，改 `aseprite_decoder/encoder.cpp`）——根治空 cel 不存盘导致的跨帧锚点偏移；
   - `dad5b3981` **标签页右键菜单直接开 Sprite Properties**（3 行，改 `gui.xml`/`en.ini`）；
   - `5d19e84ef` **Lua `Dialog` canvas 增加 `onmouseenter` / `onmouseleave`**（32 行，改 `canvas_widget`/`dialog_class`）；
   - `28dfab739` **Preview 预览窗支持缩放工具**（7 行，改 `navigate_state.cpp`，落地前照常跑编译验证）。
3. **反面教材（A 实测）：`38d7ae531`（View > Zoom 菜单 + `FlipView`/`RotateView` 命令）对 `game-fx` 文本合并零冲突，但单独 cherry-pick 编译必挂。** 它的 `rotate_view.cpp` 写 `opts.angle += a`，而 `game-fx` 连 `src/app/ui/editor/view_options.h` 都不存在（依赖前置提交 `bdd47096d` ViewOptions 重构、`0c068f165` 视口翻转、`80cc2dc55` Viewport Angle）。**视口翻转/旋转/smooth zoom 必须成组评估或等上游 1.4/beta tag**，别单个 pick（且当前工作区有并行会话在改 `editor.cpp`）。
4. **上游大方向正在动，fork 策略应是「跟随吸收」而非自研对抗**：
   - 上游正在做 **tile-based 多线程渲染器 RASTER_V2**（`8f6654777` 563 行 + `a402ff5e3` 渲染瓦片缓存 + `0184831d6` 多线程渲染测试，均不在任何 tag 内）——直接关系 fork P2.3「512×512 大地图预算」，季度窗口优先吸收；
   - **DAP 协议 Lua 调试器**（`89e7588df`，+1434 行，可在 VSCode 断点调试脚本与扩展）与**脚本权限沙箱**（`ab8b22223` + PR `#6205`/`#6226`）——对 Lua 扩展生态与 MCP 桥安全极重要，但改 `engine.cpp` 冲突面大，等上游合并/tag；
   - **官方新图层类型 WIP（`#5347` → `#5683`）**：规划音频层、蒙版层、FX 层、文本层、矢量层、**事件/gizmo 纯数据层**、**外部子精灵引用层（#184/#593/#1321）**、Tween 层。**注意 `#5674` 作者正文确认：官方计划用 hitbox layer 取代 animated slice**——fork 做碰撞盒/挂点导出应按「数据层 / 普通图层 + userData」设计，不押宝动画 slice。
5. **LDtk 1.5.3 源码规则字段对照 `fxd.autotile`，最大缺口不是规则数量而是「拓扑模板生成 + 多层叠加 + 自然分布」**（A，源码逐字段核对）：
   - fork 已有 `chance`/`checker`/`modX`/`modY`，缺 **Blob 47 拓扑槽位向导（`WallFragment` → 自动生成 47 条带优先级的 3×3 规则）**、**多 tile 叠加输出与单条 `breakOnMatch` 开关**（现在写死 first-match 输出单 int）、**Perlin 概率场调制**（现在 `hash01` 纯随机出来是电视雪花，Perlin 场能让花草/苔藓成片分布）、**瓦片像素级随机偏移**（破网格对齐感）、pattern **「任意非空」与「排除某值」**编码。全部可做进 C++ `fxd` 纯内核，零上游冲突。
6. **老派 DPaint 血统（Pro Motion NG / GrafX2）有三件被现代像素软件丢掉、但极适合游戏美术的绝活**（C + B）：
   - **Color Cycling 调色板循环动画**：只转色板 ramp 不改像素索引，水/岩浆/霓虹零 cel 内存动起来，还能导出循环表给引擎 shader；
   - **Master Mockup 跨项目图层引用**（Pro Motion 把多个独立项目文件显示为当前画布图层，拼一整屏看角色+背景+UI 整体配色与视差）：不合并文档，做外链只读引用层即可，契合 `reference-window.md`；
   - **压感映射明暗 ramp 索引（Multi-shade / 硬件色约束）**：压感选色板 ramp 明暗档而非调 alpha（半透明叠色会脏），配合 **tile 级色数预算**（每 8×8 块最多 N 色，复古主机合规检查）构成差异化硬核卖点。
7. **2026-12 底 Aseprite 扩展圈冒出一组新付费插件，证明了一条绕过「改文档模型」的非破坏路线：`托管图层（managed layer）`**（B，社区发布帖）：
   - **SoftCel**（$5）：linked cel 各自保留位置/90°翻转/旋转，画一处全组同步、单次 undo，**存的是普通 cel（标准 `.aseprite` 不装插件也能开）**；
   - **Autoline**（$5）：独立描边/阴影/辉光层在抬笔后自动重绘、参数存进文件、可一键烘焙成普通图层、支持**邻近像素暗部取色的有色描边**与「裁剪到下方图层形状」（简易剪贴蒙版）。
   - 启示：fork 之前因「不动 `doc::Layer` 非破坏 FX 模型」放弃自动描边跟随，但 **用普通图层 + `userData` 配置 JSON + C++ 监听笔画提交（stroke commit）自动重算**就能实现 80% 体验，冲突面低、格式零分叉、MCP 可直接调用。
8. **Pixel Composer 1.22.x 非图层的 UI 与批处理设计可直接搬进 fork 面板**（B，本地 `releases/1.22.*.md`）：
   - **多图标 `.ico` 合并导出**（1.22.6：多尺寸合并成一个 `.ico`）——直接命中 Aseprite 17 票 issue `#1420`，而 Windows `.ico` 内嵌 PNG 字节流只需约 60 行 C++ 写容器；
   - **参数变体矩阵（Houdini Wedging）**（1.22.3：N 个参数的变体笛卡尔积一键批量生成与导出）——游戏皮肤/装备配色变体刚需，套在 `procedural-deepening-design.md` 已有的参数 schema（A2）上即可，**不需要节点图**；
   - **色板/渐变弹窗内部独立 undo、关闭时合并成外部单次 undo**（1.22.5）；**数字输入框 `#` 前缀直接算表达式**（1.22.3，`#w/2+8`）；**「Preview Original」一键切回原图对比**（1.22.5）。
9. **材质管线域（fork 四大定位域之一）当前算子几乎空白，竞品给了现成清单**：`fxd` 现在没有任何法线/高度图/光照算子，而 PC 1.22.x 有 `Heightmap Shadow`、`Normal to Direction`、`2D Extrude`（heightmap 挤出模式），Aseprite 扩展 Light Painter 证明手绘法线有市场。建议补 **`fxd.height_to_normal`（亮度/高度图 → 法线 RGB）+ `fxd.height_shadow`（定向投影阴影）**，配合 BTA 材质通道导出闭环。
10. **文档纠错两处（避免后续 AI 继续拿错参考对象）**：
    - `fork-roadmap.md` §二/§五写的「pixel-studio：取图层与调色板 UX」引用的 `ref/pixel-studio` **不是**移动端 Pixel Studio！它是 `pixel-studio.sh`（MIT，TypeScript，「AI 描述角色 → 参数化角色引擎按多档 LOD 重画 → `<pixel-sprite>` Web 组件播放」）。真正的移动端 Pixel Studio 是 **HippoGamesUnity（Farida Yarullina）** 的闭源 App（v5.67，App Store id 1404203859）。
    - `ref/animal-well-editor` 是 Redcrafter 逆向的 Animal Well 地图编辑器，不是 Billy 的 Aseprite fork；它真正值得借鉴的是 `history.hpp` 的**区域块级撤销**（`AreaChange`/`AreaMove` 只存变更矩形 `MapSlice` 而非整图快照），正好服务 P2.3 大地图预算。

---

## 一、Aseprite 分支版图逐项核查

### 1.1 上游 beta 已合并、但未进任何 tag 的提交（本地 git 对象实证）

以下提交均可从本地 `pr-*` 分支对象库访问，`git tag --contains <c>` 为空（不在 v1.3.18.7 等任何 tag），且不在 `game-fx` 祖先内（A）。冲突列为**以该提交父提交 `$c^` 为基**与 `game-fx` 三方合并的真实冲突文件（只列源码/配置文件，未解冲突不代表语义正确，见 `38d7ae531` 教训）。

| 功能 | commit | 规模 | 冲突文件（单提交 pick） | 建议 |
|---|---|---|---|---|
| `.aseprite` 存取空 cel | `b58322e08` | 3 文件 +42/-38 | **无（rc=0）** | **立即可 pick**（季度窗口外低风险净改动；同步跑 `test-fx-op`/格式往返测试） |
| 标签右键开 Sprite Properties | `dad5b3981` | 2 文件 +3/-1 | **无（rc=0）** | **立即可 pick**（补 `zh_Hans.ini` 对应字符串） |
| Lua canvas `onmouseenter`/`onmouseleave` | `5d19e84ef` | 3 文件 +32/-0 | **无（rc=0）** | **可 pick**：提升 MCP 桥/扩展 Dialog 画布交互 |
| Preview 窗口支持缩放工具 | `28dfab739` | 1 文件 +7/-8 | **无（rc=0）** | 可 pick（父提交是 smooth zoom，仅文本干净，pick 后必须编译+真机缩放 Preview 验证） |
| 视口水平/垂直翻转 | `0c068f165` | 3 文件 +34/-3 | `context_bar.cpp`、`editor.cpp/.h`（3 处） | 成组处理：改动只翻转最终渲染矩阵（作者注释明确「不改 undo/像素」），可手解，但需连带菜单/快捷键入口 |
| Viewport Angle 旋转画布 | `80cc2dc55` | 8 文件 +227/-112 | `editor.cpp`（1 文件） | 成组处理；与上面 `0c068f165` 同批 |
| View > Zoom 菜单 + FlipView/RotateView/ResetView 命令 | `38d7ae531` | 7 文件 +248/-2（新建 3 个命令 cpp） | **文本 rc=0，但语义依赖前置** | **禁止单独 pick**（缺 `view_options.h`/`opts.angle`/`viewOptions()`，编译必失败） |
| 平滑缩放 smooth zoom（issue #835） | `62cb008a4` | 14 文件 +111/-54 | `editor_class.cpp`、`brush_preview.cpp`、`zooming_state.cpp` | 与 fork `editor` 改动相交，建议等季度窗口或整组手工移植 |
| 触控板双指旋转画布 | `b6deae43c` | — | `laf` 子模块、`state_with_wheel_behavior.cpp` | 等上游合并（依赖 laf 手势更新） |
| 图层 `decorative` 装饰标签（导出 trim 不计尺寸） | `a54639618` | 5 文件 +24/-13 | `src/ui/style.h`（1 文件） | **高价值小改动**（游戏特效/辉光层不参与 trim 边界计算），可手解或等 tag |
| Recover Files 会话恢复命令 + UI 改进 | `dcb9d81c2`、`8679a6558`、`e7debd2a4` 等 | 61+ 行系列 | `closed_docs.cpp`、`cmd_options.cpp` | 对应社区崩溃恢复痛点，建议整组跟随 Data Recovery 重构，不单 pick |
| `.aseprite` 加载/保存空 cel 之外的保存安全：原子保存 | 开放 PR `#5782` | 7 文件 | 见 §1.2 | 防「取消保存写一半毁档」#5770，值得优先吸收 |
| tile-based 新渲染器 RASTER_V2 + 瓦片缓存 + 多线程 | `8f6654777`、`a402ff5e3`、`0184831d6` | 16 文件 +563/-251 起 | `editor.cpp`、`options.xml`、`shader_renderer.cpp` 等 | **重点战略跟随**：直接关系 fork 512×512 大地图渲染预算，季度窗口优先整批吸收并跑基准 |
| Lua DAP 调试器（VSCode 断点调试脚本/扩展） | `89e7588df` | 55 文件 +1434/-62 | `engine.cpp/.h`、`events.cpp/.h` 等 | 长期高价值，碰 Lua 引擎核心，等上游打 tag |
| 脚本权限沙箱（Permission system） | `ab8b22223` + PR `#6205`/`#6226` | 48 文件 +3159/-1023 | `engine.cpp`、`extensions.cpp` 等 | MCP 桥执行不可信脚本的安全底座，**跟随上游合并，不自行分叉实现** |
| 独立 Lua 引擎 + Lua 5.5.1 | `cf9921ee7`、`cbba0e28b` | 61 文件 +1920/-2665 | 大规模 | 跟随上游 |
| JPEG XL 编码/解码（灰度支持） | `fe18e8591`、`862626ac6`、`bf15de2a` 系列 | 多提交 | `third_party`/构建链 | 社区 17 票需求（#4682），但依赖外部编解码库，等上游 tag |
| 文本工具多行换行 | `0be78b265` | 4 文件 +524/-206 | 中 | 实用但非像素管线瓶颈，等上游 tag |
| 上下文工具栏 Angle 字段 | `7d62a4df6` | 6 文件 +104/-12 | `editor.cpp`、`status_bar.cpp` | 旋转选区常用，可与视口角度组一起评估 |

### 1.2 上游开放 PR（2027-01-02 实时拉取全部 91 个 open PR 筛选）

口径说明：`fork 文件重叠` = PR 改动文件与 `git diff --name-only v1.3.18.7 game-fx`（324 个 fork 触碰文件）的交集，是冲突面的下限参考（未拉 PR 对象本地测算，标 `B`）。

#### A. 高价值、fork 文件零重叠或近零重叠（推荐直接拉分支 pick）

| PR | 标题/机制 | 规模与 fork 文件重叠 | 对 game-fx 的价值 |
|---|---|---|---|
| `#5725` | 导出 JSON 时写入 sprite `userData`（关 #4094；另有 `#4294` 同类早期版） | 2 文件 +18/-1，**零重叠** | 游戏挂点、碰撞参数、动画事件元数据直接进 gab1/BTA 管线，与「标签/动画事件」路线互补 |
| `#6172` | Lua `*SiteChange` 事件携带额外信息（#6132） | 2 文件 +25/-2，**零重叠** | MCP 桥与「托管图层」同步器的核心事件信号（知道是哪类变更触发） |
| `#5474` | 修复 pixel-perfect 模式下交错（intertwine）瓦片绘制（#5394） | 1 文件，**零重叠** | 手绘像素完美笔画在 tilemap 上的正确性 |
| `#5184` | 跨 sprite 复制帧时一并复制 tag（#4979；dacap 同分支 `copy-tags`） | 3 文件 +66/-4，**零重叠** | 跨工程复用动画片段（角色动作库搬运）不丢标签分组 |
| `#5716` | 修复 `.gpl` 导入跳过未命名颜色导致色板错位 | 1 文件，**零重叠** | Lospec 下载的 `.gpl` 常有无名字色块，修完色板索引才对得上 |
| `#5779`（另有 `#5707`） | 修复空 palette 保存损坏 `.aseprite`（#5673） | 3 文件，**零重叠** | 数据损坏级 bug 防护 |
| `#4034` | 多边形/折线工具按住修饰键约束角度（#1933） | 5 文件 +99/-66，**零重叠** | 画斜 45°/30° 像素线与等距轮廓的直接手感提升 |

#### B. 高价值但建议「吸收思路到 `src/fork/`」或「季度窗口 pick」（避免上游文件冲突）

| PR | 机制与现状 | 与 fork 的关系及落地建议 |
|---|---|---|
| `#5224` | 新增 **Stucki、Burkes、Sierra**（加上已有 FS/JJN/Atkinson）误差扩散，并向用户暴露 **serpentine（zig-zag 蛇形扫描）** 开关；误差改定点数累加。+427/-110，重叠 `pref.xml`/`en.ini`/`new_params.cpp` | **不要 pick 上游 `src/render/error_diffusion`**。fork `fxd.errdiffuse` 目前只有 `fs/jjn/atkinson`（`fx_lua.cpp:479`），直接在 `fx_op.cpp` 给扩散表加 `stucki`/`burkes`/`sierra` 和 `serpentine=true` 参数——纯 C++ 数组定义，几十行，零上游冲突，还能被 `gradient_map`/调色板管线复用。 |
| `#5858` | **阴阳对称（Yin Yang symmetry）**：左上半画布画的像素同时出现在右下半（180° 点对称/中心旋转对称），15 文件含测试，重叠仅主题/`pref.xml` | 机制是 `(-x,-y)` 点对称而非镜像。可在 fork 笔刷对称选项里加 `point180` 模式（或在 `symmetry` 枚举加一个值），小改动；pick PR 亦可（含测试），建议季度窗口。 |
| `#6080` | **Tile Properties 对话框**：色栏瓦片视图双击瓦片 → 弹窗编辑 tile 的 `userData`，走 `cmd::SetTileData` 保证可撤销。+262 行，GitHub 标 `mergeable:true`，与 fork 重叠 `gui.xml`/`CMakeLists.txt`/`commands_list.h` | tile userData 上游模型已有但无 UI 编辑入口。对地图管线（瓦片存碰撞/伤害/材质属性再导出 LDtk/Godot）极有用。重叠 4 文件全是注册表机械冲突，**可 cherry-pick 手解**，或做成 Lua 对话框调 `fxd` 包装。 |
| `#5674` | **动画 slice 关键帧跟随插帧/删帧/移帧平移**（修 #1469）。4 文件 +284，仅与 fork `src/app/CMakeLists.txt` 重叠 | 作者正文明确：官方倾向用 hitbox layer 替代 animated slice。**短期可 pick 解决现有用户痛点，但新设计应以数据层/userData 为主**。 |
| `#5740` | 网格细分（grid subdivisions），11 文件 +310/-12 | 画大像素块再按子格对齐（如 2×2 子像素格）好用；重叠 `gui.xml`/`pref.xml`/`commands_list.h`，季度窗口候选。 |
| `#5782` | **原子文件保存（atomic save）**：写临时文件成功后替换原文件，杜绝 Save 中途取消把原 `.aseprite` 写成半空文件（#5770） | 工程资产安全底线。重叠 `pref.xml`/`en.ini`/`CMakeLists.txt` 属机械冲突，建议优先 pick 或核对当前 fork 保存路径是否已有原子替换。 |
| `#6022` | dacap 本人：**撤销历史持久化到 `.aseprite-undo` 外置文件**（#3718），未来可嵌入 `.aseprite` 新 chunk；文本/二进制两种格式。+2797 行 WIP | **观察不 pick**（作者自述当前仍会崩溃、有调试输出）。但其「撤销栈外置侧车文件、不进主工程格式」的思路，若 fork 以后做大型地图工程会话恢复可借鉴。 |
| `#6027` | 自定义工具箱可见工具项 + 工具集树右键菜单（#6001） | 已在 `fork-roadmap.md` §PR 审计标冲突（撞 `toolbar.cpp` 等），维持「待人工解冲突」，不重复列 P0。 |
| `#6158` | 平滑缩放 + Preview 缩放 + 触控板旋转 | 同上，`fork-roadmap.md` 已列冲突。本次新增发现已拆出其内部 4 个独立提交单独测算（见 §1.1）。 |
| `#4054` / `#5540` / `#4034` / `#5253` | 笔刷中心吸附网格中心（#723）/ 吸附线支持更多角度（#1641）/ 多边形角度约束（#1933）/ Lock Axis 替代方案 | 一组「网格与角度对齐」小 UX。`#4054` 重叠 `pref.xml` 等，`#5540` base beta 冲突较多；`#4034` 零重叠最优先。 |
| `#5961` / `#5855` | 鼠标滚轮速度可调（#5103）/ 鼠标侧键与滚轮动作自定义（含新动作） | 手感优化项，季度窗口顺手吸收。 |
| `#5860` | 时间轴「全部图层显示/隐藏切换」可撤销 | 与 Resprite R64 的多选图层批量显隐同需求，小改动可随季度吸收。 |
| `#5532` | 和弦式快捷键（Chord Command，多键序列触发命令） | fork 已有 Ctrl+Shift+P 命令面板（`cmd_command_palette.cpp`），快捷键党可后补，非刚需。 |
| `#5849` / `#5728` / `#5727` | 瓦片集导出 JSON 修复（#4474）/ CLI `--oneframe` 修复 / `ToggleConnectivity` 命令参数支持（#5719） | 导出/CLI 正确性修复，先检查 `game-fx` 是否已带这些 bug（低成本核验，命中即 pick）。 |

### 1.3 dacap 个人 GitHub 分支（作者未提 PR 的实验线，`gh compare aseprite:beta` 实测）

| 分支 | 领先 beta | 内容（A/B 核实） | 对 fork 的启示 |
|---|---|---|---|
| `alternative-timeline` | 8 提交 | **三种时间轴模式：fixed step（固定步长，当前 Aseprite）/ variable step（可变帧时长）/ time-based（基于真实时间）**；可变帧宽显示；同时缩放多个帧时长；时间轴内部时间缩放（time zoom）；精确绘制时间位置标记 | 对应专业动画软件（Harmony/After Effects）的「按时间轴缩放观看帧时长分布」。复杂度在 doc/undo 层，**观察其交互概念，等上游是否复活，fork 不自研改 timeline 模型**。 |
| `dock-handles` | 20 提交 | **可拖拽停靠面板 Dock widget（#518）** + 保存/恢复 color bar 与 timeline 分割条位置 + 布局选择器 UI 改进 + 自定义布局持久化到 `user.aseprite-layouts` + `View > Workspace Layout` 快捷键切换 | `fork-roadmap.md` P1 UI.2 写「面板 dock 化评估，若上游做则跟随」。实证：**dacap 在分支里做了整套但多年未合主线（behind 976）**。fork 若要 dock 面板（roadmap P3 程序化面板、`enhancement-proposals` U1），**不能无限期等上游合主线**；可借它的布局文件持久化格式（`user.aseprite-layouts`）做自有轻量 dock，或仅做参考窗固定侧栏。 |
| `tilemap-multiple-move` | 5 提交 | 修复多个 tilemap 图层选中移动损坏（#3144）；`PixelMovement` 变换期间锁 tilemap 模式；Lua `Site.tilemapMode` 读写；`makeAlignedMask` 网格对齐测试 | 5 个独立小提交、目标明确。检查 fork 是否有 #3144 多瓦片层移动 bug，若有优先单独 pick 前两个提交。 |
| `add-color-fit-criteria-squashed` | 1 提交 | 给 `RgbMaps` 加多种 best-fit 颜色匹配比较准则（#2787/#4416） | `fxd.color.nearest` 已有 `oklab/rgb/yiq` 三空间，比这个老分支超前；上游 `quantize` 转换命令仍可用，不必 pick，思路已被覆盖。 |
| `apng` / `apng2` | 32（对 main）/ WIP | APNG 导入导出实验（#246，23 票） | 对应开放 PR `#5472`（dacap APNG PR）。APNG 收益中等、改编码器，**等官方合并**；MCP/导出层有 GIF 与序列帧已够游戏用。 |
| `inhibit-undo` | 1 提交 | 实验 `[lua] app.inhibitUndo()`（作者标 `*TEST ONLY*`） | 对「实时预览/托管图层自动重算」避免污染 undo 栈很有用，但 API 太底层危险。**fork 应坚持 `app.transaction` 合并为单次 undo**，而不是关 undo。 |
| `new-layers` / `match-blenders` / `lua-checker` | 1 / 1 / 1（对 beta） | `new-layers` 即 PR `#5683` WIP（新图层类型基类重构）；`match-blenders` 给 `renderer_tests` 加 SimpleRenderer 与 ShaderRenderer 输出一致性比对；`lua-checker` 加 `LUA_FUNCTION()` 宏在返回时自动校验 Lua 栈平衡 | **测试基建值得立刻借鉴**（与 fork 无关代码冲突为零）：① `SimpleRenderer` vs `ShaderRenderer` 像素级一致性测试（fork 改主题/绘制路径时防渲染回归）；② `LUA_FUNCTION` 返回栈平衡断言宏（`fx_lua.cpp` 已 1695 行且仍在增长，加栈校验宏能防 Lua 栈泄漏类 bug）。 |

### 1.4 社区 fork 与移植分支（实测 compare 结果，破除望文生义）

| Fork / 分支 | 星/活跃度 | 实测相对上游 `main` 差异 | 可借鉴点 |
|---|---|---|---|
| `yixiaco/aseprite` | ⭐20，2025-03 | ahead 5：全部是 `Update build.yml` | 无功能可拿 |
| `VkusniySup/aseprite` | ⭐14，2024-05 | ahead 0 | 纯镜像 |
| `igarastudio/aseprite` `iso-test1/2/3` | ⭐13，2026-12 | 每个分支 ahead 1：「测试失败的 Lua/C++ 测试能正确报错」 | **名字像 isometric，实为 CI 测试验证**，无等距功能（等距看上游 PR `#5793`） |
| `cubeww/aseprite-android` `android-port` | 2026-06 活跃 | ahead 5 / behind 100：Android 移植 + 缩放档位扩展 + **三指手势撤销/重做** + About 入口 | Android 触控手势经验（三指撤销/重做）；桌面端不必投移动移植 |
| `LegoFighter/aseprite-wasm` `wasm-port` | 2026-12-09 | ahead 5 / behind 20：Emscripten WebAssembly 构建目标，含交叉编译修复、统一 `-fexceptions`、禁用线程化 news/updater 才能 boot，附 `WASM.md` | 若未来要「浏览器内打开资产预览/轻编辑」分发形态，可直接读它的 `WASM.md` 避坑；当前非主线任务 |
| `billybasso/aseprite` `bta-export` | Billy 个人工作台 | 11 个 BTA 提交（master 停在 2021） | 已有专文 `billybasso-analysis.md`；BTA 已进 fork 管线，不再重复 |
| LibreSprite | 免费 GPL 替代 | v1.3 仍在追平 2016 基线，缺描边/tilemap/gradient map | 详见 `competitor-research.md` §六；对 fork 无技术输入，只作价格锚点 |

**上游 PR `#5793`（dacap 本人：Isometric grid 等距网格，+800/-81，base beta）**：对应 `fork-roadmap.md` 拒绝清单「等距/六边形瓦片：等 Resprite 类需求验证」。现状更新：Resprite 与 Pixelorama 已验证市场、上游作者本人也提了等距网格 PR（含 context bar 角度等配置），因此建议把该条政策改为——**不自行实现等距网格/瓦片工具，改为跟踪并在季度窗口吸收上游 `#5793`（合并后）**。

---

## 二、竞品细节机制深挖（源码与最新 changelog 级）

### 2.1 LDtk 1.5.3 规则引擎 vs `fxd.autotile`（A，逐字段读源码）

源码：`ref/ldtk/src/electron.renderer/data/def/AutoLayerRuleDef.hx`、`AutoLayerRuleGroupDef.hx`、`ui/RulePatternEditor.hx`、`ui/modal/dialog/RulesWizard.hx`。
fork 现状：`src/fork/fx_op.h` 的 `AutoTileRule` 与 `fx_lua.cpp:577` 的 `readAutoTileRules`。

| 能力 | LDtk 源码字段/机制 | `fxd.autotile` 现状 | 可添加改造（全部 C++ 内核 `src/fork/`，零上游冲突） |
|---|---|---|---|
| **拓扑 Blob 47 一键模板生成** | `RulesWizard.hx` 定义 47 个 **`WallFragment` 语义拓扑槽位**：`Single`（孤岛）、`Cross`（十字）、`Full`（全填充）、`Wall_N/E/S/W`（四边直墙）、`ExtCorner_*`（外角）、`InCorner_*`（内角）、`Turn_*`（小拐角）、`TCross_*`（T 字口）、`TWall_*`（T 墙）、`Diagonal_*`（对角相邻）、`Corner_NW_to_N` 等过渡变体。`@at(x,y)` 注解位置**就是枚举声明顺序，用来决定规则优先级排序**！用户在向导里按拓扑位置摆瓦片，程序自动生成全部 3×3 pattern 并按 fragment 枚举顺序排规则（否则宽匹配规则会抢先命中窄匹配）。另有 `mainValue`/`otherValue` 支持两种 IntGrid 交界过渡。 | 规则全靠调用方手写 3×3 `pattern` 矩阵，手写 47 条极易漏角/顺序错导致接缝破图 | **【新·P0】`fxd.autotile_blob47(slotMap, opts)`** 纯函数：`slotMap` 为 `{ fragmentName -> tileIndex }`（槽位名用上面拓扑名），内部展开为标准 3×3 pattern 并按**特定度/拓扑优先级**排序返回标准 `AutoTileRule[]`（可直接喂给现有 `autotileApply` / `autotile_godot` / `autotile_ldtk`）。配套一个「按 8×6 tile 拓扑模板图摆位」的简易 Dialog 网格即可。 |
| pattern 匹配代数 | `RulePatternEditor.hx`：正数 `n` = 必须等于 IntGrid 值 `n`；**负数 `-n` = 排除该值（不等于 n）**；`0` = 通配任意（含空）；`AUTO_LAYER_ANYTHING = 1000001` = **任意非空值**。 | `0` = 通配（含空），`-1` = 必须为空，`n>0` = 等于 n。**没有「非空通配」和「排除 n」**（若写 `-2` 当前行为未定义/歧义）。 | **【新·P1】扩展 pattern 编码（向后兼容）**：保留 `0`（通配含空）、`-1`（空）、`n>0`（等于 n），约定 `-2` 及更小值或新前缀常量表示「非空」；或在 rule 加可选 `excludeValues = {…}` 数组（更显式、不与 `-1` 冲突，推荐）。 |
| 多 tile 叠加输出 | 规则字段 `tileRectsIds : Array<Array<Int>>` 可一次输出多个 tile rect（同一格叠加草地底层 + 小花装饰层），配合组内多个输出位置；`tileMode`（`Single` 等铺贴模式） | `outValue` 单个 int，`autotileApply` 返回一维格值数组 | **【新·P1】增加多层铺贴结果接口**：不改 `autotileApply` 旧签名（兼容现有 golden 测试），新增 `autotileApplyStacked(...) -> { layers = {intGrid1, intGrid2, ...} }` 或每规则 `outLayers = { {layerId=1, tile=n}, ... }` 结构，让一条地形规则同时产出「地面层 + 装饰层」两张 tilemap。 |
| 短路 vs 继续匹配 | 每条规则独立字段 **`breakOnMatch`（默认 true）**：false 时本条命中后继续匹配后续规则（叠图层规则的实现基础）；组级 `isOptional` 控制整组是否可选跳过 | 写死 per-cell first match wins（命中即停） | **【新·P1】给 `AutoTileRule` 加 `breakOnMatch`（默认 true 保持旧行为）**，`autotileApply` 内遇到 false 继续迭代并将结果累加到对应层。 |
| **Perlin 概率调制（自然成簇分布）** | `perlinActive`、`perlinSeed`、`perlinScale`（默认 0.2）、`perlinOctaves`（默认 2）：用空间 Perlin 噪声值决定该位置是否应用本规则 | 只有 `chance` 配 `hash01(seed, x, y, ruleId)` **逐像素独立白噪随机**——随机铺花出来是均匀撒盐/电视雪花，没有一簇一簇的自然感 | **【新·P0，小而惊艳】`fxd.autotile` 规则加 `noiseScale`、`noiseOctaves`、`noiseThreshold`（或 `noiseMode = "white"|"perlin"`）**：复用 `hash01` 插值或简单 value-noise 算 0..1 空间连续场，`field(x,y) < chance` 才命中。石缝苔斑、草丛聚落、矿石分布效果立刻质变。 |
| 瓦片像素随机偏移（破网格感） | `tileRandomXMin/XMax`、`tileRandomYMin/YMax`、`tileXOffset/YOffset`、`pivotX/Y`：放置 tile 时额外做像素级随机位移（手绘贴图故意不完全对齐格线） | 只输出格内 tile 索引，无偏移输出 | **【新·P2】**导出阶段才用到像素坐标（引擎内 tilemap 通常整格对齐，更适合在「烘成整张 IntGrid/贴图模式」或导出层支持），优先级靠后，仅在做「烘焙自然地面整张 PNG」时需要。 |
| 自动对称翻转 | `flipX`、`flipY`：pattern 匹配时同时考虑水平/垂直镜像变体，画一半对称模板自动生成对称位置规则 | 无，所有镜像方向要手写 | **【新·P1】规则选项 `mirrorX=true, mirrorY=true`**：在 `autotile` 预处理阶段把规则自动展开为 2/4 个翻转副本（用确定性规则 id/hash 顺序保持输出稳定），写规则工作量砍半以上。 |
| 地图越界语义 | `outOfBoundsValue : Null<Int>`：地图外圈邻居当作指定 IntGrid 值（例如把墙外当成「墙」，让最外圈墙也能连成平滑外沿而非被迫画转角） | `IntGrid::get` 越界**硬编码返回 0（空）** | **【新·P0，几行代码】`IntGrid` 加 `outsideValue = 0` 字段**，`get` 越界返回 `outsideValue`，Lua 绑定 `gridOutsideValue` 透传。画封闭边框地图立刻好用。 |
| 群系（Biome）条件 | `AutoLayerRuleGroupDef`：`requiredBiomeValues : Array<String>`、`biomeRequirementMode`——按关卡/区域群系标签决定启用哪组规则（同一草地 IntGrid，在雪原 biome 自动铺雪草） | 只有 `groupId` 分组字段，`autotileApply` 不使用它过滤 | **【新·P2】**规则组加 `tags = {...}`，调用时传 `activeTags` 过滤规则子集（纯前置 filter，10 行代码）。 |
| 批量编辑规则 | `ui/modal/panel/EditAllAutoLayerRules.hx`：批量平移/缩放所有规则 pattern、统一改 chance/breakOnMatch、换 tileset | 无面板 | 有了上面的 Lua 规则表结构，写一个 Lua 辅助函数 `fxdRules.transform(rules, fn)` 即可批量改表，成本低。 |

### 2.2 Pixel Composer（本地源码至 1.22.6，commit `c4f66ec5` 2026-12-29）

`procedural-deepening-design.md` 已覆盖引擎架构（N1–N4）与 F1–F15 算子（其中多数未落进 `kFunctions`）。下面补**该文未覆盖的新算子与非图交互设计**。

#### A. 可落到 `fxd` C++ 内核的新算法（均不碰节点图，纯函数 `(src, params) -> out`）

| 来源版本/算子 | 机制细节 | 对 game-fx 的价值与落地 | 状态/优先级 |
|---|---|---|---|
| **Content-Aware Scale（接缝裁剪 Seam Carving）** `Node_Scale_Content_Aware` | 按 Sobel 梯度能量图迭代找出能量最低的水平/垂直 seam（一像素宽折线）删除或插入，缩放画面时保护高对比主体轮廓、只拉伸平坦区域 | 游戏 UI 面板底纹、对话框边框、血条槽、背景横幅改尺寸不糊边角花纹。区别于九宫格（要求直角正交边），它能处理连续纹理。C++ DP 找 seam 约 100 行 | 【新·P2】（非像素零损变换，属于素材背景处理工具） |
| **Heightmap Shadow（高度图投影阴影）** `Node_Heightmap_Shadow` | 输入灰度当高度场，沿光源方向 ray-march 抬升高度比较遮挡，生成投射阴影（参数含方向、距离、软化） | **直接补 fork「材质管线」域空白**：手绘一张亮度高度图就能给地块/砖墙/浮雕生成受光投影，配合 BTA 导出 | 【新·P1】`fxd.height_shadow(img, {angle, length, softness, strength})`（S–M） |
| **高度图转法线 + 2D Extrude heightmap 模式**（1.22.6） | `2D Extrude` 支持把亮度直接当挤出距离；`Normal to Direction` 等法线算子；Aseprite 扩展 **Light Painter**（手绘法线贴图）证明法线创作需求 | 补 `fxd.height_to_normal(img, {strength, wrap, space="tangent"})`：中心差分 Sobel 求梯度 → 归一化映射 RGB，支持无缝 wrap（tile 法线贴图不接缝！） | 【新·P1】S–M，纯 C++ 内核 |
| **Crack Pattern 裂纹图案**（1.22.1 增强：Circular Ratio、Path Scatter 模式） | Voronoi 边距离 + 扰动/圆度控制生成龟裂纹理，1.22.1 加裂纹路径散布 | 石墙、干裂土地、冰面、龙鳞材质生成器；依赖 F1 Voronoi（`F14 Voronoi 边缘距离` 已在 F 系方案） | [立项未实现] 归并到 F1/F14 之后顺手加（P2） |
| **Pixel Connect / Corner Detection**（1.22.1 / 1.22.2） | `Corner Detection` 提取特征角点；`Pixel Connect` 处理像素邻接连通关系 | 与 PixiEditor `Jaggies Remover` 同族：自动识别并清理孤立噪点/单像素毛刺（orphan pixels）的「清理碎像素」内核最实用 | 【新·P2】`fxd.despeckle(img, {minCluster=2, preserveContrast})`：连通域小于 N 像素的非透明块合并到邻域主色（MCP 像素清理利器） |
| **Palette 分析五连节点**（1.22.4）：`Draw Palette`、`Visualize Palette`、`Palette Channel Sweep`、`Palette Filter`、`Multiply Alpha Palette` + 1.22.1 `Gradient from Surface` | 色板可视化、按通道扫描色板分布、按规则过滤色板、从色板/表面生成渐变 | 与 `fxd.color` / `fxd.palette` 方向一致：给参考窗色卡面板补「色板通道分布条（R/G/B 或色相/明度散布图）」与「从当前图像亮度范围生成 ramp」按钮 | 【新·P2】UI + 现有 kernel 组合 |
| 预览与画布平铺开关（1.22.6 `Graph Preview` tile 选项；`Region Fill` 全纹理类型可 tileable） | 预览面板一键切无缝平铺视图检查纹样 | Aseprite 主画布已有 Tiled Mode；fork 参考窗变化装置预览槽（`reference-window.md`）若还没开 3×3 平铺预览，应加一个 `tile` 复选框 | 【新·P2】S，纯 UI |

#### B. 非图 UI 与工作流机制（可直接搬进 fork laF/lui/Dialog，不与「拒绝节点图」冲突）

1. **多图标 `.ico` 导出（1.22.6 `[Export] merge multiple surfaces to one .ico file`）** — 【新·P1】
   - 上游 issue `#1420`（17 票）长期未做。Windows Vista+ 的 `.ico` 格式极简：`ICONDIR`（6 字节）+ N×`ICONDIRENTRY`（16 字节：宽高、色数、位深、偏移、长度）+ N 段 **PNG 原始字节流**。支持 16/32/48/64/128/256 多档尺寸直接取同一 sprite 的最近邻缩放结果写 PNG 即可。
   - 落点：`src/fork/fx_op.cpp` 写 `packIco(pngBuffers)` 纯字节拼接函数 + `fxd.export_ico(path, sizes)`，MCP 同步暴露一个导出参数。**约 60 行 C++ + 测试，性价比极高**。
2. **参数变体矩阵批处理（1.22.3 Randomizer Variant，基于 Houdini Wedging）** — 【新·P1】
   - 机制：一条轨道存某参数的多个候选值，Section 把多个轨道的候选做**笛卡尔积组合**，每个组合整体跑一次生成并导出（例：4 套色板 × 3 种抖动 × 2 种描边粗细 = 24 张资产一次出齐），比手写数组循环快且无图。
   - 落点：正好复用 `procedural-deepening-design.md` 已定的算子参数 schema（A2）。做一个 `fxd.sweepJobs(schema, tracks) -> jobs[]`（纯 Lua/JS 生成参数组合）+ 编辑器内「变体矩阵」对话框（勾几个参数填候选值 → 一键批量生成到新文档标签页或批量导出 PNG/gab1）+ MCP 批量工具。
3. **色板/渐变编辑器弹窗内部独立撤销栈（1.22.5）** — 【新·P2】
   - 痛点：在 Dialog 里拖色标/调色板试 20 次颜色，按 Ctrl+Z 一次就撤销一步微调，或者关掉弹窗想整体反悔却回不去。
   - 机制：弹窗打开期间内部维护自己的 before/after 快照栈；弹窗内 Ctrl+Z 在栈内回退；**点确认关闭时才把整个变更作为一个 `app.transaction` 提交到外层文档 undo**。GradientMap 面板、调色板面板都应照此做。
4. **数字输入框 `#` 表达式输入（1.22.3：数值框首字母输 `#` 转为表达式解析）** — 【新·P2】
   - 场景：在尺寸、偏移、圆角、缩放输入框敲 `#128/3`、`#w*2+8`、`#256-16` 直接算出结果。laF 的 NumberField 提交文本时若首字符为 `#` 就走一个小的安全四则表达式解析器（禁止调 Lua `load` 以防注入和权限弹窗，自写 30 行递归下降 parser 即可）。改 `src/ui` 或 `laf` 文本框一层，全域所有数值框受益。
5. **Preview Original（1.22.5）与 GrafX2 双图对照** — 【新·P1】
   - PC 加「Preview Original」一键切回输入 surface；GrafX2 有 `backup picture`（脚本运行前自动备份原图 `getbackuppixel`）和 `spare picture` 双图互拷。
   - fork 的参考窗变化装置与 `fxd` 滤镜面板应提供：**按住/切换查看处理前原图 + 1:1 拉帘分屏对比（curtain wipe）**。C++ 侧在 `PixelBuf` 上留个原图引用成本为零，UI 只需一个切换键/滑块。
6. **其他小而确定的交互**（均来自 PC 1.22.4–1.22.6，可作面板打磨清单）：
   - **Blender 式全局快捷键浮动提示**（1.22.5）：按住工具键或悬停时底部浮条实时列出当前模式可用键位（与 fork 新命令面板的 MRU/模糊搜索互补：命令面板管「找命令」，热键浮条管「当前模式怎么操作」）。
   - **按住左右方向键加速时间轴 scrub**（1.22.5）；**导出动画按最大计算速度渲染而非按帧延时等待**（1.22.4，批处理导出必须同步执行而非 `Timer` 等真实帧间隔——检查 fork CLI 导出路径是否已是同步，真机批处理若慢先查这里）。
   - **Inspector 参数 Pin 收藏**（1.22.0）+ **一键随机所选参数种子**（1.22.2）：参数很多的面板只 Pin 常用项；种子输入框旁统一放「🎲」重随机按钮（seed 纯参数纪律 A8 已写，UI 补骰子按钮即可）。

### 2.3 老派 DPaint 血统：Pro Motion NG 与 GrafX2（被低估的差异化细节）

| 软件 | 独门机制（B/C） | 细节与工作原理 | 对 game-fx 的可添加设计 |
|---|---|---|---|
| Pro Motion NG | **Color Cycling 色板循环动画** | 像素索引一个字节不改，只按时钟把色板某一段连续 ramp 循环移位（如 8 色水波 ramp 每 100ms 转 1 格），整屏水面/岩浆/能量罩瞬间流动 | 【新·P1】`fxd.colorCycle(paletteOrImage, ranges, step)` 纯函数 + 预览 Timer + **导出 `cycle` 描述 JSON（帧偏移表）** 给引擎 shader 用。游戏 sprite 用色板循环做水面特效极省显存，引擎侧接入比序列帧便宜得多 |
| Pro Motion NG | **Master Project 跨项目嵌套显示** | 一个主工程把另外几个独立项目文件直接显示为自己的图层，实时拼成一整屏游戏画面检查角色大小、配色协调和视差滚动（官方卖点原文："display contents of different projects as a layer... test backgrounds or parallax scrolling"） | 【新·P2】「外链只读参考层组」：加载其他 `.aseprite` 文件首帧/当前 tag 渲染成图层放进一个临时 mockup sprite（或做成不进 undo、不随主文件存盘的会话级叠加层），配合视差偏移预览。与 `reference-window.md` 的参考层理念一致，**不合并两个文档模型**，规避复杂度 |
| Pro Motion NG | **Multi-shade paint mode / 压感控制明暗档** | 压感笔压力映射到所选色板 ramp 的**色阶索引**（重压深、轻压浅）而非 alpha 透明度；另有 25+ 种笔刷 paint mode（translucent, brighten, darken, shade, soften, color cycle, halftone, tint 等）与 Formula paint mode | 【立项未实现·新证据加权】（对应 `enhancement-proposals` A4 `fxd.brush`）：第一阶段的 `fxd.brush` 参数先做 **`ramp` 墨迹模式**（笔刷在指定 ramp 区间里按压感/速度取色，像素始终不透明），这是画像素明暗体块不脏色的正确手法 |
| Pro Motion NG / GrafX2 | **硬件 GFX 约束引擎** | Pro Motion「Constraints engine for legit hardware GFX modes」、SNES 半透明合成模拟；GrafX2 内置 ZX Spectrum（属性块：每 8×8 块最多 2 色！）、TMS9918/MSX Screen 2、Amiga EHB（Extra Half Brite 半亮度色板）等原生绘制约束模式 | 【新·P1】**`fxd.tile_color_budget(img, {tileW=8, tileH=8, maxColors=4, palette?})`**：把图像按 8×8 切块，每块统计颜色频次，超出 N 色的像素映射到该块 top-N 最近色（OkLab 距离）。用 C++ 做是几毫秒级的事，输出即得 NES/Game Boy/PICO-8 合规画面，游戏复古美术极有辨识度 |
| Pro Motion NG | **AnimPainting（边画边翻帧）与修改历史生成动画** | 绘制时按节拍自动翻下一帧（落笔连续画跨帧 motion blur/拖影），或直接把 undo 修改历史转成回放动画 | 对应上游 21 票 issue `#1320`（Draw on animation playback）。不要做成复杂的播放线程改文档，可做「**定时步进帧 + 保持当前工具不中断落笔**」模式（走现有 `ToolLoop` 的帧切换钩子），或导出侧做「笔画轨迹回放 GIF」（好玩但优先级 P2，先记方案） |
| Pro Motion NG | **灵活网格与非方像素** | 除矩形/等距外支持 **Octagon（八角网格）**、任意 `2x1` 像素比网格 | fork 网格渲染处加 Octagon 连线模式成本低（画 45° 斜线组合），但优先级 P2；非方像素比跟随上游 `pixel aspect ratio` 即可 |
| GrafX2 | **Shading mode（自选渐变平滑明暗）+ Smearing/Smoothing** | 先定义一条色板渐变范围，开启 Shading mode 后填色/形状工具自动按曲率/位置给相邻像素选 ramp 中合适的过渡色做抗锯齿；Smoothing 对两色交界自动生成中间色阶过渡（经典手绘抗锯齿 G 键） | 【新·P1】**`fxd.smooth_aa(img, {paletteRange 或 ramp, threshold})`**：对像素交界处两色在调色板/自定义 ramp 里查最近中间色做受控 AA（只替换两色之间已有的色，不引入新色——与通用抗锯齿的本质区别！像素画师最爱的 clean AA）。纯 C++ kernel，确定性、无新色污染 |
| GrafX2 | **Palette Merge 合并色板自动 remap 全图** | 2.9 改进：`Palette merge automatically remaps the picture to the merged palette`——两张图合成一张时，色板合并去重后把所有像素索引重映射到新色板，保证颜色不走样 | 【新·P0】`fxd.palette.mergePalettes(pals) -> {merged, permMaps}`：合并多个色板 → 按色距去重合并到 ≤N 色（用现有 `fxd.color.nearest`）→ 返回每输入色板的旧索引→新索引映射表，配合已有的 `fxd.palette.remapIndexed` 一趟 C++ LUT 完成像素重映射。角色换装/多素材合色板刚需，代码量极小 |
| GrafX2 | **Brush Factory（脚本笔刷工厂）+ 双图缓冲区** | Lua 可直接 `setbrushsize/getbrushpixel/putbrushpixel` 改笔刷，且能读 `getbrushbackuppixel`（改前备份）和 `getsparepicturepixel`（第二块画布）；2.9 起随包内置 Dawnbringer 像素工具箱脚本 | fork 自定义笔刷靠保存 Image；可给 `fxd.brush`（或内置 Lua 扩展包）加「从脚本/选区生成抖动笔刷并保存到笔刷库」的便捷入口，配合 roadmap「内置扩展脚本集随构建附带」。优先级 P2 |

### 2.4 2026 年末最新竞品更新与移动端 UX（新证据）

| 来源 | 新功能/细节设计 | 可添加项 |
|---|---|---|
| **Resprite R64 / iOS 1.64**（2026-12-20 官方 changelog，B） | ① 色环支持 5 种配色规则（邻近色、互补色等）；② **矩形工具与矩形选区支持像素级圆角半径**；③ **多选图层后点任一已选图层的眼睛批量显隐**；④ **笔刷轮廓、吸色准星、瓦片光标随底色自动切换黑白**；⑤ 拼豆图纸支持左右镜像导出；⑥ **双击参数值重置默认值**（容差、圆角、橡皮不透明度） | 高价值小项（直接提升每天体感）：<br>• **`自动反色光标/笔刷轮廓`**【新·P0·S】：光标/笔刷预览画两条边（内黑外白或按当前笔刷覆盖像素亮度动态选黑/白），在任何颜色色块上都看得见，不再画深色时找不到笔刷头。改 cursor/brush_preview 绘制几行，冲突低。<br>• **双击数值参数恢复默认**【新·P0·S】：laf NumberField 加双击回调或 fork 对话框统一绑。<br>• **多选图层批量眼睛开关**【新·P2】：上游 `#5860` 也沾边，一起跟随上游。<br>• **色环配色规则**【新·P2】：前景色 HSV/OkLCh 按固定角度（±30°/180°/±120°/90°）出配色 swatch 条，`fxd.color` 加一个 `harmony(h, rule)` 纯函数 10 行。 |
| **拼豆（Perler Beads）图纸导出**（Resprite 独有细分功能，B） | 把像素色映射到实体拼豆标准色卡编号（Perler/Artkal 色号），按 29×29 标准拼豆板画分板粗网格线，输出可打印 PDF/PNG 图纸，支持镜像（翻面熨烫拼豆需要水平镜像看正面图案！） | 【新·P2】纯导出 kernel + 内置一张开源拼豆色卡 JSON：游戏像素角色转实体拼豆玩家是高付费意愿细分群体，开发者做小工具/引流极佳。成本仅「色卡匹配（复用 `nearest`）+ 画格线 + PNG 导出」，P2 记档即可。 |
| **移动端 Pixel Studio 正主**（HippoGamesUnity，v5.67，App Store 页，B/C） | ① **Dot Pen（点笔/准星笔）**：拖动时移动准星光标不画像素，确认位置才落点——解决手指遮挡笔尖画歪；② **Dithering Pen（抖动笔）**；③ 虚拟摇杆平移视图；④ **从图片提取调色板并一键应用到当前画作**；⑤ 内置 Lospec 色板下载与 **Aseprite 文件导入**；⑥ 无缝 tile 模式 | 桌面端值得拿的两个：<br>• **Dot Pen 精确放置模式**【新·P2】：做笔刷一个开关「准星模式」——鼠标移动只移预览十字准星，左键点击在准星处落 1px（或当前笔刷），配合网格放大画细线条手感独特。<br>• **从参考图提取色板并应用到当前画**【新·P1】：把「提取色板（F3 未实现的 k-means/top-K）」与「应用到当前画（`fxd.quantize` / `remapColorsExact`）」串成一条内置命令——内核大半已有，只差串联 Lua 脚本进内置扩展目录。 |
| **PixiEditor 2.2.0.x-dev**（2026-09~10 官方论坛 changelog，B） | ① 网络扩展 API；② 图层对齐选项（左/中/右/分布对齐多个图层）；③ **Action scheduling 绘制任务调度**（笔刷操作排队调度，宁可画笔稍后追上也不冻结 UI）；④ Pen 工具 **Shift 直线预览覆盖层与角度吸附 overlay**、直线绘制 undo/redo；⑤ 时间轴滚轮**朝当前活动帧滚动而非朝鼠标位置滚**（2.2.0.4）；⑥ **Delete 在有选区时永远删除选区内容而不是删图层**（2.2.0.4，防误删整层）；⑦ 2.1.2.2 修 **非预乘颜色与色彩泄漏（unpremultiplied colors and color leaking）** | • **Shift 直线实时预览覆盖层**【新·P2】：预览虚线/实线提示画完落哪，减少像素笔误（Aseprite 直线工具有基础预览，核对是否支持 Shift 锁定角度显示）。<br>• **Delete 优先删选区而非删层**【新·P0·核查】：检查 fork 当前 Delete 键行为——有活动选区时按 Delete 删像素是直觉，删错图层是事故。<br>• **预乘 alpha 缩放检查**【新·P0·核查】：半透明像素缩放若不做 premultiply→scale→unpremultiply 会产生黑边/脏色边缘（PixiEditor 刚踩过坑）。fork `fxd.pixelate` 的 box 模式已做 alpha 加权（V1 印证），但编辑器缩放/导出缩放与 blend 路径值得核一遍。<br>• **action scheduling 思路**：fork 批处理滤镜在 UI 线程跑大 image 若卡界面，优先走后台 worker 线程算纯 `PixelBuf`（fxd 纯函数天然无 UI 依赖，线程安全），完成回调写回 cel 做单次 undo。这比「画完冻结 2 秒」体验好得多。 |

### 2.5 Aseprite 扩展生态最新机制拆解（2026-12 末社区热帖实证）

| 扩展 | 定价/时间 | 核心机制（为什么值这个钱、怎么绕过核心限制） | 对 game-fx 的架构启示与落地建议 |
|---|---|---|---|
| **SoftCel** | $5，发布约 5 天（itch + 社区帖，B） | Aseprite 原生 linked cel 共享同一 `CelData`（连位置一起绑死），移动一格所有帧都动。SoftCel **只链接"画"不链接"位置"**：每个副本存为**独立普通 cel**，通过同步逻辑把对任一副本的绘制/擦除/90°翻转/90°旋转**逆变换广播到其余副本**，各副本保持自己的偏移位置；一次 Ctrl+Z 撤销全部副本改动；支持把现有相同画面的帧直接软链接；**存盘就是普通 `.aseprite`，没有插件的人也能正常打开导出** | **【新·P1·原生 Soft Link】这是「不动 `doc` 模型实现高级编辑」的范本。**<br>• 上游级实现要加新 Cel 引用模型，rebase 地狱；SoftCel 用 Lua 钩子就做到了。<br>• game-fx 可在 `src/fork/` 做一个原生 `softlink` 模块：用 `cel.userData` / `layer.userData` 存 `{ groupId, offsetX, offsetY, rot90, flipX }`（普通字符串，上游读盘忽略兼容），在工具笔画提交（ToolLoop 完成 / `sprite` 像素变更通知 + 防抖）时做 C++ 像素差分 → 逆变换写入组内其他 cel，整组包在**一个 `app.transaction`** 里，天然满足「一次 undo」。<br>• 游戏价值：角色头部/武器/手部跨帧保持细节一致但逐帧摆不同 pose，是逐帧动画最高频需求之一（论坛高票诉求「linked cel independent offset」）。<br>• MCP 可暴露 `softlink_set/get` 工具，AI 摆完关键帧后联动修改服装花纹。 |
| **Autoline** | $5，发布约 5 天（B） | 描边放**独立普通图层**，每次抬笔（stroke end）后自动重绘：1–8px 粗细、圆角/方角、内/外描边；单色或**「彩色描边」——取描边线相邻内部像素的暗部色**（暗红物体描边自动深红而非死黑）；外发光/投影围绕描边走；支持整个图层组共享一圈描边；**「Keep Inside Layer Below」= 笔迹裁剪在下方图层 alpha 轮廓内（即简易剪贴蒙版）**；一次 undo 同时撤销原笔迹和自动描边；参数存进文件、随时可「烘焙为普通图层」脱离插件 | **【新·P1·托管效果层（Managed FX Layer）】推翻/细化此前「不做非破坏描边」的绝对结论：**<br>• 此前 `competitor-research.md` §六结论 3 写「短期不做非破坏层效果系统」。SoftCel/Autoline 证明**不需要改 `doc::Layer` 类型也能做非破坏体验**：普通图层 + `userData` JSON 存配置 + 笔画提交后自动重算图层像素。<br>• C++ 重算描边比 Lua 逐像素快得多（1–8px 欧氏/切比雪夫距离变换，c++ 全图几毫秒）；重绘整个托管层像素放进同一 undo transaction，就不会出现描边和原稿不同步。<br>• 「邻近暗部取色描边」算法简单：每个描边像素找其 8 邻域内 alpha>0 的源像素，取其 OkLab L 乘 0.6 的颜色——效果远比纯黑描边专业。<br>• 剪贴蒙版平替：同理，图层 A 设 `clipToLayerBelow = true`，每次下方层或本层笔画结束后自动把 A 的 alpha 与下方层 alpha 相乘——普通图层导出，所有引擎直接可用，**不需要上游 FX/蒙版图层模型**。 |
| **GradientSprite** | 免费/付费档，2026-11（社区帖，B） | 拖动色标实时更新目标图层（实时预览）；**色带下方画亮度直方图**辅助判断色标位置；双击色带空白或向下拖色标删除来增/删 stop；插值预设 + 自定义插值曲线编辑（`Edit Curve`）；作用范围选「当前层/所选层/全部层」；预设管理；**渐变映射色标可直接导入/导出为 Aseprite 调色板**（导入时用 Shading ink 选中色） | `fxd.gradient_map` C++ 内核已就绪（OkLab 插值 + Bayer 硬切 + gamma 已领先它），**只差这块面板 UX**：<br>• 面板底部画**输入亮度直方图**（256 格统计当前 cel luma 分布，内核 C++ 一趟算，UI 画 256 根竖线）；<br>• 色标拖动实时预览（先离线作用于 `Image` 临时预览再 commit）；<br>• **「导出为调色板」按钮**【新·P0·S】：把当前 ramp 的 stops（或均匀采样 N 色）直接写进 `spr.palettes[1]`，方便像素画师把渐变映射当色板用。 |
| **Sprite Tree** | 免费，发布仅数小时（社区 7h 前新帖，B） | 管理同一角色的多个探索版本（基础火剑 → 分叉寒冰剑）：树状记录每个版本源自哪个草稿版本；每个版本保留独立图层与帧；支持星标收藏定稿、折叠中间草稿、按名字/tag 搜索；**并排对比两个版本（同倍率、按帧号或按流逝时间同步播放，方便比对 pose 与节奏）**；星标版本一键批量导出 PNG 序列/精灵表/GIF | 【新·P2】产品形态很适合 game-fx 的「AI 生成 + 美术挑选」工作流：<br>• 轻量落地不做复杂图：一个「变体树/变体对比墙」Lua 面板，按目录索引 `.aseprite` 文件（从文件名约定 `sword_base`, `sword_ice_a` 或 `sprite.userData` 记 `parentVariant` 构建分叉树），支持两个打开文档的 Preview 面板**同步帧播放**（已有 Preview 窗口，加个同步开关即可），星标批量导出走 fork 已有导出/gab1 管线。 |
| 其他信号 | — | `ToolBox`（浮动工具面板）、`SoftCel`/`Autoline` 作者用 AI 辅助写纯 Lua 扩展并明确「不联网、离线、不装插件可开标准格式」 | 印证市场：标准格式兼容 + 单 undo + 离线纯本地，是付费像素扩展用户最看重的三条信任底线。fork 做托管图层时必须全部满足。 |

### 2.6 `ref/` 本地仓库资产再定位（避免用错参考）

| 本地目录 | 真实身份（A 读 README/Cargo/src 核实） | 真正可挖的东西 |
|---|---|---|
| `ref/pixel-studio` | **`pixel-studio.sh`**（pavelpascari，MIT，`@pixel-studio/core` + `<pixel-sprite>` Web 组件，TS，零第三方运行时依赖），口号是「Agent 描述角色 → 引擎把角色按每个细节层级画成像素 → 网页一个标签播放」。含 `studio/`、`packages/pixel-studio`（`figure library` 角色参数库）、`docs/research/` | **不是**图层/调色板 UX 参考。它的独特思想是**参数化角色定义与多档 LOD（level of detail）**：角色不是一张像素网格，而是「头/躯干/四肢比例 + 五官颜色」参数，在 16×16 / 32×32 / 64×64 不同尺寸下**按 LOD 规则省略或重组五官细节**（低 LOD 省略鼻子，眼变 2 像素点），而非把大图粗暴 nearest/box 缩小。与 `fxd.pixelate` 互补：未来若做「同一 NPC 参数生成多尺寸 icon/头像」工具，读它的 figure library 设计很值（P2 观察）。 |
| `ref/animal-well-editor` | **Redcrafter** 逆向《Animal Well》的地图编辑器（C++ OpenGL，`aes.cpp` 解密游戏数据，`dos_parser.cpp` 解析资源段，2025-07 停更） | 与 Billy 无关。值得看两点：<br>1. `src/history.hpp` 撤销模型：`AreaChange(glm::ivec3 position, MapSlice tiles)`、`AreaMove(src, dest, src_data, dest_data)`、`SingleChange`——按 `(x, y, z层)` 矩形块存 diff，不整层克隆；`apply()` 执行后**反转内部状态**，undo/redo 调同一个 `apply()`（优雅的 toggle 式撤销）。<br>2. `src/windows/search.cpp` 与 `texture_importer.cpp`（外部贴图导入成瓦片并匹配 tileset 块）。适用于 fork P2.3 512×512 大地图编辑性能。 |
| `ref/photocraft` | ArtCraft / storytold 的**纯 Rust clean-room Photoshop 重实现**（MIT/Apache-2.0，crates 多包，宣称图层/蒙版/调整图层/图层样式/矢量/PSD 读写，early alpha，PR 编号到 26000+ 说明极高频迭代） | 非像素软件。唯一的战略印证：**PSD 全兼容与非破坏图层树是一个数万 PR 体量的独立巨型工程**——进一步坐实 fork-roadmap「不做 PSD 完整互操作、不动上游核心文档模型」的正确性，不值得为其分流人力。 |
| `ref/godot-ai` | Godot AI 插件（2026-12 更新） | 已在 `ecosystem-integration.md` 等评估过，不重复展开。 |

---

## 三、game-fx 可添加功能总清单（去重、定级、定落点）

优先级定义：**P0** = 低成本高体感/高确定性，两周内可闭环；**P1** = 本季度核心差异化或高频工作流；**P2** = 视需求与排期跟进；**核查** = 先验证是否已有 bug/已存在再决定改不改。
冲突面一律指对上游文件的触碰风险（代码全部优先放 `src/fork/` 并标 `// game-fx:`）。

### 3.1 上游吸收包（不改设计，直接吃上游成果）

| 编号 | 内容 | 类型 | 落地动作 | 冲突/风险 | 优先级 |
|---|---|---|---|---|---|
| U1 | 空 cel `.aseprite` 存取（`b58322e08`） | 上游 cherry-pick | `git cherry-pick -x b58322e08`，补格式往返测试（存含空 cel 文件重开，位置/大小不丢） | 零（merge-tree rc=0） | **P0** |
| U2 | 标签右键 Sprite Properties（`dad5b3981`）+ Lua canvas hover 事件（`5d19e84ef`） | 上游 cherry-pick | 同上；`dad5b3981` 同步补 `zh_Hans.ini` 翻译 | 零（rc=0） | **P0** |
| U3 | Preview 窗口缩放工具支持（`28dfab739`） | 上游 cherry-pick | pick 后编译 + 真机打开 Preview 用缩放工具验证（父提交是 smooth zoom） | 文本零，需编译验证 | **P0** |
| U4 | 导出 JSON 带 sprite userData（PR `#5725`）+ `*SiteChange` 额外信息（PR `#6172`）+ `.gpl` 未命名色（PR `#5716`）+ 空色板损坏修复（PR `#5779`）+ pixel-perfect 交错瓦片修复（PR `#5474`） | 开放 PR 拉取 pick | `git fetch https://github.com/aseprite/aseprite.git pull/N/head` 到临时分支，只 cherry-pick 各自专属提交（注意它们基于不同日期 main） | fork 文件零重叠 | **P0/P1** |
| U5 | 原子保存修复（PR `#5782`，#5770 取消保存毁原文件） | 开放 PR pick | 先查 fork 当前 `Save` 是否已原子写（GAB1 转换器已是原子写，编辑器内 Save 未确认），未原子则 pick | 重叠 3 个注册文件，易解 | **P1** |
| U6 | Tile Properties 编辑 tile userData（PR `#6080`）+ 多边形角度约束（PR `#4034`） | 开放 PR pick | 重叠分别是 4 个注册文件 / 零重叠 | 低–中 | **P1** |
| U7 | 图层 `decorative` 标签（`a54639618`）与 Recover Files 系列 | beta 提交/季度窗口 | `a54639618` 仅冲突 `style.h` 一处，想早拿可手解；否则进季度窗口包 | 低 / 中 | **P1** |
| U8 | 视口翻转（`0c068f165`）+ Viewport Angle（`80cc2dc55`）+ View>Zoom 菜单（`38d7ae531`）+ smooth zoom（`62cb008a4`） | **成组吸收或等上游 tag** | 严禁单 pick `38d7ae531`（缺 `view_options.h`）。季度窗口在干净分支按 `0c06 → 80cc → bdd4(ViewOptions) → 38d7` 拓扑序试合，解决 `editor.cpp`/`context_bar.cpp` 冲突后整组测；当前工作区并行会话在改 `editor.cpp`，**现在不动** | 高（editor/zooming/brush_preview） | **季度窗口** |
| U9 | RASTER_V2 tile 多线程渲染（`8f6654777` 系列）+ Lua DAP 调试器 + 权限沙箱（`#6205`/`#6226`）+ 等距网格（`#5793` 合并后） | 战略跟随 | 更新 `fork-roadmap.md`「上游观察」：RASTER_V2 落地后直接服务 512×512 tilemap 预算，不再自研平行渲染缓存 | 高 | **季度窗口跟踪** |

### 3.2 `fxd` C++ 内核新增算子（全部在 `src/fork/fx_op.{h,cpp}`，零上游冲突，自带 CTest）

| 编号 | 名称与签名要点 | 来源/状态 | 规模 | 优先级 | 验收要点 |
|---|---|---|---|---|---|
| K1 | **`autotile_blob47` Blob 47 拓扑模板展开器**：输入 `{fragmentName: tileIndex}` + `mainValue`/`otherValue`，按拓扑优先级（全匹配/Full 优先，外角/内角其次，直边再次，通配兜底）输出标准 `AutoTileRule[]`；支持 `mirrorX/mirrorY` 自动派生 | [新] LDtk `RulesWizard` | M | **P1**（LDtk 生态直接受益，威力巨大） | 对标准 47 块 blob 图自铺 47 种 3×3 邻域，零接缝错误；顺序稳定性测试；`autotile_godot` 可直接吃展开结果 |
| K2 | **`autotile` 规则语义增强**：`outsideValue`（越界值替代写死 0）、`excludeValues`（排除值集合）、`breakOnMatch`（默认 true 兼容）、`outLayers`/`autotileApplyStacked`（多 tile 分层叠加）、`noiseScale/noiseOctaves`（Perlin 空间概率场，替代纯撒盐） | [新] LDtk `AutoLayerRuleDef` | M | **P1**（`outsideValue` 单独提为 P0，仅几行） | 旧参数输出逐字节不变（回归测试）；Perlin 场确定性（同 seed 逐像素一致）；多规则分层不互相覆盖 |
| K3 | **`palette.mergePalettes`**：多色板合并去重 → 返回合并色板与每张色板的索引重映射 perm，配合已有 `remapIndexed` 全图换色 | [新] GrafX2 2.9 Palette Merge | S | **P0** | 合并后任意原色像素变化色距 ≤ 阈值；输入 4 个 32 色板合到 32 色无越界 |
| K4 | **`fxd.errdiffuse` 扩充**：新增 `stucki`/`burkes`/`sierra` 扩散核与 `serpentine`（zig-zag 往返扫描）开关；**`fxd.quantize`/`gradient_map` 统一支持自定义阈值矩阵 `ditherMap`（任意 N×M 灰度数组或图像）** | `#5224`（B）+ F2/V5 [立项未实现·新证据加权] | S–M | **P0**（先加 serpentine + stucki/burkes/sierra + ditherMap 参数） | serpentine 偶数行不翻转误差方向（防蚯蚓纹）；输出颜色仍 100% 属于目标调色板；ditherMap 平铺周期精确 |
| K5 | **`fxd.height_to_normal` 与 `fxd.height_shadow`**：亮度/高度图中心差分生成切线空间法线（支持 wrap 无缝）+ 沿光源角 ray-march 投影阴影 | [新] PC `Heightmap Shadow` / `2D Extrude` / Light Painter | M | **P1**（补材质管线域空白，接 BTA） | 平坦高度图法线恒为 `(0,0,255)`；wrap 下边界两侧梯度连续；零高度无阴影 |
| K6 | **`fxd.tile_color_budget`**：按 `tileW×tileH` 分块把每块颜色数压到 `maxColors` 以内（块内 top-K 频次种子 + OkLab 最近色分配，可加 Bayer 抖动过渡） | [新] Pro Motion/GrafX2 硬件约束引擎 | M | **P1**（复古硬件合规独特点） | 输出每个 8×8 块独立色数严格 ≤ N（全图不受限）；若给调色板则只用调色板色 |
| K7 | **`fxd.smooth_aa`（调色板内受控抗锯齿）**：对相邻两色在指定色板/ramp 中找色相/亮度居中的过渡色替换交界锯齿像素，不引入新颜色 | [新] GrafX2 Shading/Smoothing | M | **P1** | 输出颜色集合 ⊆ 原图色 ∪ 给定 ramp；确定性；不模糊内部大面积色块（只动角/阶梯边） |
| K8 | **多图标 `.ico` 打包导出**：`fxd.export_ico` 把多档最近邻缩放的 PNG 字节流包成 Windows 多尺寸 `.ico` | [新] PC 1.22.6 + 上游 `#1420`（17 票） | S | **P1**（60 行容器拼装，直接闭环高票需求） | 用系统资源管理器/读取器验证 16/32/48/256 各档图标正确显示，文件字节偏移校验通过 |
| K9 | **Hue-shifting 色板 ramp 生成 `fxd.ramp`**：给基础色与阶梯数，在 OkLab 空间对暗部向冷色（蓝紫 hue -15°~ -40°）偏移、亮部向暖色偏移并压暗部饱和/提中调，输出色板数组（可直接 `setColor` 进调色板并绑给 Shading ink） | [新] Pro Motion ramp + 像素画核心技法 + Aseprite `#1472`/palette 诉求 | S | **P0**（复用 `fxd.color.toOklab` 等已有函数，30 行） | 输出 ramp 单调亮度递增（或按 hue 路径单调 L）；全部色值在 0–255 合法范围 |
| K10 | **Color Cycling 色板循环** `fxd.colorCycle`：对指定色板区间按 step 循环移位（支持正反向、ping-pong、每区间独立周期）；静态应用返回新图，或导出每帧偏移描述表 | [新] Pro Motion/GrafX2 | S | **P1** | 周期 N 步后图像与初始逐像素一致；只改色板不改索引（索引图断言） |
| K11 | **`fxd.despeckle`（孤立像素/碎点清理）**：4/8 连通域面积 < `minSize` 的非透明块，替换为邻域主导色（保留轮廓尖刺选项 `keepSharpCorners`） | [新] PixiEditor Jaggies Remover + PC `Pixel Connect` | S–M | **P2** | 输出色集不新增；连通域统计验证碎点清零 |
| K12 | **蓝噪声抖动矩阵（void-and-cluster）+ 阈值纹理** | [立项未实现] F13 + PC 自定义 dither map | M | **P2**（先做 K4 的 `ditherMap` 参数接口，蓝噪声矩阵作为内置预设后补） | 阈值矩阵是 `[0..1]` 均匀分布（直方图均匀）；平铺无缝 |
| K13 | **方案库 F 系未落地项按原排期推进**：F6 Levels/曲线重映射、F1 Voronoi F1/F14 边缘距离（裂缝/龟裂材质的前置）、F3 调色板提取（补质心吸附真实色，支撑 Pixel Studio 式「提取色板并应用」）、F5 Pixel Sort、F4 可分离模糊 | [立项未实现] `procedural-deepening-design.md` C2–C4 | 各 S–M | **P1/P2**（维持原计划，不重复造新名） | 按原文 §5 性质测试与 golden sha256 验收 |
| K14 | **色彩硬件配色规则与简单四则表达式**：`fxd.color.harmony`（5 种色环规则）+ 数值框 `#expr` 安全 parser | [新] Resprite R64 / PC 1.22.3 | S | **P2**（harmony 可随 P1 顺手带） | 互补色色差 180°、邻近色 ±30°；`#expr` 拒绝任何函数/变量调用只算 `+-*/()` |

### 3.3 原生 UI、托管图层与工具手感（`src/fork/` + 最小钩子）

| 编号 | 项目 | 来源与机制 | 冲突面与约束 | 规模/优先级 |
|---|---|---|---|---|
| V1 | **笔刷/光标轮廓随底色自动黑白反色** | Resprite R64：光标/笔刷 outline/瓦片框按下方像素亮度自动黑白切换（或永远画「白芯黑边」双描边保证任何底色可见） | 只改 brush preview / cursor 绘制，不碰数据模型 | S，**P0** |
| V2 | **托管图层（Managed Layer）框架 + Soft Link 与 Auto Outline 两个杀手应用** | SoftCel + Autoline 模式：普通图层存像素，`layer.userData` JSON 存 `{kind:"softlink"|"outline"|"clipBelow", ...}`；C++ 在笔画提交（ToolLoop commit）后对受影响图层重算托管像素，整组塞进同一个 `app.transaction`（一次 undo）；提供「烘焙为普通图层」命令断开托管 | 冲突面只在 `tool_loop` / `editor` 的笔画结束通知处加 `// game-fx:` 钩子（约 5–15 行），不动 `doc::Layer` 结构。必须处理：手动改托管层时禁用同步或自动脱管、undo/redo 不触发二次重算死循环（用内部重入标志）、索引色模式下只在调色板色内取色 | M–L，**P1**（Soft Link 和彩色 Auto Outline 是已有人付 $5 验证过的刚需；剪贴蒙版 `clipBelow` 顺手可做，但放第二阶段） |
| V3 | **`fxd.gradient_map` 实时参数面板** | GradientSprite：亮度直方图背景 + 可拖色标 + 双击增删 + 插值曲线/gamma + 作用范围选择（当前层/所选层/全帧）+ 预设 JSON 保存 + **一键导出为当前调色板** | 参考窗变化装置若按 schema 驱动（`procedural-deepening` A1/A2）直接复用 schema 控件；导出调色板只需 `palette:setColor` | M，**P1**（内核早做完了，把 UX 补上立刻兑现价值） |
| V4 | **压感驱动明暗 ramp 墨迹（Multi-shade）与笔刷 dither 参数** | Pro Motion Multi-shade / Pen pressure for shading：压感在指定 ramp 索引范围取值而非调 alpha | 属于 `enhancement-proposals` A4 第一步「暴露笔刷参数」范围；走现有 `Ink` 层挂接 | M，**P1**（配合 roadmap P1.1/P1.2 色板与 dither 下沉） |
| V5 | **「处理前/后对比」开关与参考窗平铺预览** | PC Preview Original + GrafX2 backup picture：按住空格/特定键或点按钮查看未加算子的原图，或拉帘滑块对比 | 纯参考窗 Lua 状态切换，零上游冲突 | S，**P1** |
| V6 | **弹窗内独立 undo + 双击重置参数默认值 + 数值框 `#expr`** | PC 1.22.5 / Resprite R64 / PC 1.22.3 | 弹窗 undo 只动 Dialog Lua 逻辑；双击重置与 `#expr` 若改 `src/ui` 数值框会触上游文件，先核实 fork 是否已改这些控件；否则在 fork Dialog 基类封装一层 | S–M，**P1/P2** |
| V7 | **变体矩阵批渲染面板（Wedging）+ 变体对比墙** | PC Randomizer Variant：参数候选笛卡尔积一键批量出图到新文档标签/批量导出；Sprite Tree 星标批量导出 | 纯 `src/fork` 批处理命令（fork 已有 `cmd_batch_process.cpp` 470 行！先把变体矩阵接到**现有 batch_process 管线**上，别另起炉灶） | M，**P1** |
| V8 | **外链只读参考层（跨文件 Master Mockup）** | Pro Motion Master project：把多个 `.aseprite` 作为参考层并排拼成一屏看整体配色/视差 | 做成会话级、不写入 `.aseprite` 或写为普通已合并图层时由用户确认，避免外链路径失效打不开工程 | M，**P2**（与 `reference-window.md` 对齐后再做） |
| V9 | **动画时间轴细节** | PixiEditor 时间轴滚轮朝活动帧滚动、PC 按住方向键加速 scrub、上游可变帧宽时间轴（`alternative-timeline`）观察 | 只采纳前两个小交互；时间轴模型改动一律等上游 | S / 观察，**P2** |
| V10 | **测试与 Lua 栈安全基建** | dacap `renderer_tests`（Simple vs Shader 渲染器一致性）+ `LUA_FUNCTION` 栈平衡断言宏 | 放 `src/fork/` 测试与 `fx_lua` 内部宏，提升 `fx_lua.cpp` 继续膨胀时的安全性 | S，**P1** |

### 3.4 先核查后动手的疑似既有缺陷（核查清单）

1. **Delete 键行为**：有活动选区时按 Delete 是删像素还是误删图层（PixiEditor 2.2.0.4 专门修这个，顺手测 fork）。
2. **`--tag` 导出 JSON 过滤**：上游 issue `#5085` / PR `#5171` 指出指定 `--tag` 导出时 JSON 仍输出全部 tag 帧区间——用 `build-cli` 对多 tag 测试 `.aseprite` 跑一次 `--tag X --json` 即可验证 fork 是否中招。
3. **预乘 alpha 缩放**：对 RGBA 半透明红边+透明黑（RGB=0, alpha=0）区域做缩放/混合导出，检查透明边缘是否发黑边（PixiEditor 2.1.2.2 color leaking 教训）。
4. **多 tilemap 图层同时选中移动**：上游 `#3144`（dacap 分支 `tilemap-multiple-move`），fork 画布上选两个 tilemap 层拖动看是否错位/漏层。
5. **CLI 动画导出是否按帧延时等待**：核对 `--save-as` 导出多帧是否走同步循环（对应 PC 1.22.4 优化项）。

---

## 四、建议的两周落地批次与拒绝清单更新

### 两周批次建议（避开当前并行会话正在改动的 `editor.cpp` 等文件时，先做纯内核与独立模块）

> **落地进度（2027-01-02，「不影响主线最新功能」批次）**：本轮按用户要求跳过 U1/U2 等一切上游 cherry-pick，**上游 C++ 源码文件零修改**，全部改动限制在 `src/fork/`、`aseprite-docs/lua-api/` 与 `aseprite-mcp-unified` TS 工具层：
> - **已落地内核 + Lua**：K9 `fxd.ramp`（暗冷亮暖 hue-shift + OkLab L 严格单调）、K3 `fxd.palette.mergePalettes`（频次加权中位切分 + medoid 代表色 + `remaps`）、K2 的 `outsideValue`（`IntGrid.outsideValue` 与 `autotile` 第 4 参 `opts.outsideValue` 两种入口；其余 `excludeValues`/`breakOnMatch`/Perlin 未做）、K4（`stucki`/`burkes`/`sierra` 扩散核、`serpentine`、`quantize`/`gradient_map` 的 `ditherMap` 自定义阈值矩阵）、K5 纯内核（`fxd.height_to_normal` 与 `fxd.height_shadow`，含 `heightScale` 与 `softness`；**接 BTA 材质通道导出尚未做**）。
> - **额外落地 `fxd.map_palette` 并接入 MCP `quantize_palette`**：支持 `nearest`/`bayer`/`diffuse` 三模式、`space`（`oklab`/`rgb`）、`lweight`（OkLab 亮度权重，MCP 在 OkLab 下默认 0.35 防止亮饱和色被吸到灰/白，C++ 默认 1.0 保持经典 OkLab 契约）。MCP `quantize_palette` **默认参数仍走原 legacy 路径**（默认行为零变化）；新参数开启时走 `map_palette` 并兼容 INDEXED/RGB/GRAY 写回。
> - **验收**：`fx-op-tests` 全绿（含 Bayer 4×4 等价矩阵逐像素等于默认 Bayer、稀疏色板色相保持、穹顶投影）；Lua API 重导 + `check-luals` 0 告警；`npm run check`（含真机 e2e）全绿；Blender Cycles 渲染→Aseprite 64×64→PICO-8 抖动对比实测与真机目视见 `try/blender-aseprite-mcp/`（`lweight_sheet.png` 等，不入库）。
> - **Commit A「像素簇语义核心」（2027-01-02 落地，`pixel-tech-landscape-and-integration-2027.md` §16.2）**：**K11 正式以 G1 `fxd.despeckle` 落地**（精确同色 4/8 连通分量 + `minArea` + `keepSharpCorners` 斜线/护角判定 + 外圈 8 邻域投票平票按 OkLab 距离裁决 + `eraseOrphans` 孤立透明包围擦除且不误擦全不透明大图 + `pending` 快照统一替换防级联；严格保证输出色集 ⊆ 输入色集）；**G5a `fxd.pixelate` 新增 `algo="mode"`**（块内 OkLab 确定性 2-means 取多数簇 medoid 真实像素色，细黑线不被均值洗灰）与 **`algo="median"`**（块内亮度中位真实像素色抗离群亮斑），原 `box`/`nearest`/`kcentroid` 默认行为不变。MCP 新增可选域 `fx` 工具 `despeckle_pixels`（总内建工具 88 个，core 27 工具与字节预算不变）。顺带修复 `set_color_mode` 转 INDEXED 只跑 `ChangePixelFormat` 不提色导致像素被映射到默认色板而静默清色的老 bug（默认先 `ColorQuantization` 再转格式，见 `bugs.md`）。验收：`test-fx-op.bat` 全过、无头 Lua 真机集成测试全过、`check-luals` 0 告警、`npm run check` 42 文件 / 304 用例全绿（Luacheck 200 文件 0 告警）。
> - **Commit B–E 与 P0（G1–G6）整体收尾（2027-01-02 全部落地，未 push）**：Commit B（`f68dc3622`）G2 Riemersma + `clampError` 与 G3 `fxd.blue_noise_map`（void-and-cluster，Riemersma 50% 灰均值偏差 0.0136/255，蓝噪声低频能量比 0.0099）；Commit C（`b91ed7040`）G4 纯 `PixelBuf` `fxd.rotsprite` / `rotate_shear` / `rotate_nearest` 与 MCP `rotate_pixels`（任意角零混色旋转及 2..64 向、`mirror4` 精灵表烘焙）；Commit D（`2221d4a62`）G6 `map_palette` `space="ciede2000"`（默认 `ciedeShortlist=16` 两段式，256 色与暴力一致率 99.80%，Sharma 34 对最大误差 0.0000495）与 `fxd.color.deltaE2000` / `gamutMapOklch`、`ramp` `gamutMap`；Commit E（`8dbad456e`）G5b `fxd.extract_palette`（`varbox` 方差缩减最优切分保留 1% 亮红强调色，优于朴素 median-cut）与 MCP `extract_palette` 可选 `method`（默认 `native` 完全不变）。上游 C++ 零修改；最终内建工具 89（+opt-in 90）、参数 480，`npm run check` 42 文件 / 310 用例全绿（Luacheck 209 文件 0 告警）。详见 `pixel-tech-landscape-and-integration-2027.md` §16.2 落地记录。

- **第 1 批（零冲突上游捡漏 + 纯 C++ 小 kernel）**：
  1. U1（空 cel 存取）+ U2（tab 右键属性、Lua canvas hover）cherry-pick，build-cli/build-ui 编译 + `test-fx-op.bat` 全绿；
  2. K9 hue-shifting `fxd.ramp`、K3 `palette.mergePalettes`、K2 里的 `outsideValue`、K4 的 `serpentine` + 新扩散核 + `ditherMap` 参数（全在 `fx_op`/`fx_lua`，互不影响）；
  3. 3.4 五项核查跑一遍，确认是 bug 的记录进 `bugs.md`（遵守 AGENTS.md 纪律）。
- **第 2 批（地图与管线差异化）**：
  1. K1 `autotile_blob47`（含优先级测试 + 与 `autotile_godot` 联跑）；
  2. K5 `height_to_normal`/`height_shadow` 接 BTA 材质通道导出；
  3. K8 多尺寸 `.ico` 导出（一次闭环 17 票上游诉求）；
  4. V3 `gradient_map` 直方图实时面板（含「导出为调色板」）+ V1 光标自动黑白反色（光标改动若和并行会话冲突则顺延到其合入后）。
- **第 3 批（本季度中段攻坚，先写设计稿再动钩子）**：
  - V2 托管图层（先做 Soft Link，再做彩色 Auto Outline；设计稿重点写 undo transaction 合并与防重入）；
  - V7 变体矩阵批渲染接到现有 `cmd_batch_process.cpp`；
  - 季度窗口整批评估 U8（视口组）与 U9（RASTER_V2 渲染器 / DAP 调试器 / 权限沙箱）。

### 拒绝清单与边界更新（对 `fork-roadmap.md` 末尾拒绝清单的修订建议）

| 原条目 | 本次普查后的修订建议 |
|---|---|
| 等距/六边形瓦片（等 Resprite 类需求验证） | **改为「不自行实现，跟随上游 `#5793`」**：市场已被 Resprite/Pixelorama 验证，且 dacap 本人已写 `Isometric grid` PR（base beta），自写就是和上游撞车 |
| 通用节点图引擎 | **维持拒绝**（PC 1.22.x 的 Wedging 变体矩阵、schema 面板、算子 envelope 全部可以无图实现） |
| 蒙版/FX/非破坏效果层「完全不做」 | **细化为「不改 `doc::Layer` 类型体系，但允许做托管图层（普通图层 + userData + stroke-commit 重算）」**——用零格式分叉换 SoftCel/Autoline 级体验 |
| 碰撞盒 / 动画 slice | **优先用「数据图层 / 普通图层 + userData」建模**，不押宝 animated slice（官方 `#5347` 规划 hitbox layer 取代动画 slice） |
| 音频时间轴、PSD 完整互操作、3D 视口、流体模拟 | **维持拒绝**（`#5347` 音频层仍是纸面草案；`ref/photocraft` 证明 PSD 是巨型独立工程；PC 的 GrainSim/FLIP/WaveSim 模拟类节点明确不搬） |

---

## 附：主要证据出处

- 本地源码：`src/fork/fx_op.{h,cpp}`、`src/fork/fx_lua.cpp`（`kFunctions`/`readAutoTileRules`）；`ref/ldtk/`（v1.5.3，`AutoLayerRuleDef.hx`、`RulesWizard.hx`、`RulePatternEditor.hx`）；`ref/pixel-composer/`（`releases/1.21.9.md`–`1.22.6.md`）；`ref/pixel-studio/README.md`；`ref/animal-well-editor/src/history.hpp`；`ref/photocraft/README.md`。
- 本地 git 实证：`git merge-tree --write-tree --merge-base=<c>^ game-fx <c>`（Git 2.55）对 §1.1 全部提交逐个测算；`git log --branches='pr-*' --not game-fx v1.3.18.7` 挖掘上游 beta 未打 tag 提交。
- GitHub API（2027-01-02 实时）：`repos/aseprite/aseprite/pulls?state=open`（91 个 open PR）、issues reactions 排序、`compare/aseprite:main...`（`yixiaco`/`VkusniySup`/`igarastudio`/`cubeww`/`LegoFighter`）与 `compare/aseprite:beta...`（`dacap` 实验分支）。
- 官方与商店更新说明：Resprite iOS R64（2026-12-20）；PixiEditor 论坛 2.2.0.0–2.2.0.4-dev（2026-09~10）与 Steam 2.1.2.x；GrafX2 官网 features 与 2020s changelog（2.9 正式 / 2.10-dev 2026-04 更新，nightly 2.9.3264 2026-06）；Pro Motion NG 8.0 官网特性对比表与 Steam 页；Pixel Studio（HippoGamesUnity）App Store 描述（v5.67，2026-11-05）；Aseprite 社区扩展帖：Sprite Tree、Autoline、SoftCel（morningstar_deep，2026-12-28 前后）、GradientSprite（T4Kum / C3rilla）。
