# FORK-ROADMAP

game-fx 自维护 fork 路线图。定稿 2026-12-21。本文件更新 RUNTIME-ARCH 的项目定位：从"修改基于现有代码库之上"升级为"自维护定制 fork"，并确立长期基调。

## 一、定位

定位：面向游戏资产创作的 Aseprite 定制版，代号 game-fx。不做通用图像编辑器，专注四个领域：像素绘图、动画、瓦片地图、材质管线。最终形态是一个与自研 C++ 引擎配套的资产创作软件，编辑器、管线、引擎、AI 四环节各归其位。

工程基调：一切增强优先设计为上游可接受的通用形态，通用部分贡献上游回流，专用部分留 fork。这既降低 rebase 成本，也为能力上游化留门。

## 二、现状盘点

已有资产，全部直接服务于本路线图：

1. fork 骨架：monorepo 基于 v1.3.18.7，game-fx 分支已含两个引擎级提交，即 HiDPI 文字修复 5ee0af7 与 game-fx UI 改造、Modern Dark 主题、中文本地化 dbe763c。build-ui 与 build-cli 双构建已跑通。
2. MCP（aseprite-mcp-unified）：71 工具、165 测试、单核双后端。定位重置：从独立项目变为 fork 的远程控制面，协议不变，AI 通过它驱动 fork。
3. 算法库存：OKLCH 色彩、tween 的 shrinkBounds 锚点插值、Bayer dither、调色板排序、BTA 材质通道导出、LDtk 与 Godot 导出，全部在 MCP TS 侧验证过，是下沉 C++/Lua 的蓝本。
4. 参考仓库：ref/ 下 ldtk、pixel-studio、pixel-composer、aseprite2 已 shallow clone，其中 aseprite2 含未收编的 UI 改造文件，待架构评审。
5. 文档：pixel-docs 程序化美术研究、aseprite-docs 理论与格式指南，为特性设计提供依据。
6. 工具生态与自动化：`ecosystem-integration.md`（2027-01-01，Godot/LDtk/Blender 评估 + 宏/录制/批处理三层设计）；Godot 真机验证夹具 `scripts/godot-terrain-verify/`。

## 三、分支与升级纪律

1. 远端模型：origin 保持 aseprite/aseprite 上游；fetch 上游 main 作为升级源。game-fx 为长期主线，禁止 force push。
2. 升级节奏：按上游 tag 季度跟进。步骤：fetch 上游 tag、rebase game-fx、跑构建与测试、记录冲突面。上游作者单人维护，v1.3.x 处于稳定期，升级风险可控；watch releases 页面。
3. 冲突面纪律，即生存底线：新增代码一律进 src/fork/，命名空间 fxd::，禁止散落上游文件；对上游文件的原位修改必须打 `// game-fx:` 注释标记。每次升级后统计冲突文件数，预算为 fork 全部引擎提交触及文件的 5% 以内，超标即重构收敛。
4. 提交规范：引擎定制提交与资产提交，含 MCP、文档、构建产物，分区提交，保持引擎史干净可 rebase。

### 上游观察（2027-01-01，基线 v1.3.18.7+/2026-12-14 之后 14 个提交）

- 分叉基 = `a6667e23b`（Lua API v42，2026-12-14）。未吸收 14 提交全部为小改动（2~83 行），**与 fork 冲突面五文件（skin_theme/tabs/timeline/toolbar/window）零交集**，可整批干净 cherry-pick。
- **2027-01-01 晚已整批吸收 11 个（`-x` 保留来源）**：`9ab6a62` 光标-画笔一点偏移(#6074)、`5297baa` TextEdit 计时器崩溃(#6222)、`5eff5ee` 缩放中松鼠标崩溃(#5857)、`46c0b88` 画布尺寸崩溃(#4312)、`7a2e5d1` RunCommand 外执行(#5982)、`8074b69` Esc 关最后弹出菜单、`84cbc8c` FilenameField 直接开文件选择器(#5395)、`1cbe868` 图标 ButtonSet 空格键、`c1da012` clipboard.content 调色板参数(#6208)、`9c8b682` 删 --version 测试、`a0f930f` CI ccache 全平台。零冲突；build-ui 307 步重链、build-cli 313 步重库、`fx-op-tests: all passed`、`try/smoke-gradient-map.lua` 冒烟通过、两 exe `--version` 正常。**仅剩 `a42748c`（laf 子模块）未动，随季度窗口**。官方 CI `d961cbb`（2026-12-17）与我们 2026-12-31 的 /Zi→/Z7 ccache 修复完全一致，独立验证了 build-pipeline §2.2。
- 值得盯的 PR：#6226+#6205（ckaiser，Lua require/load/command 权限沙箱——MCP 桥跑脚本的加固参照）；#6158（dacap 平滑缩放，v1.4-beta1）；#6218（integration_tests 进 CTest——fork 门禁可借）；#6167/#6190（3vorp 对话框外观一致性+Outline 对话框重整——与 fork UI 表达性工作同病同类，合并后可整组吸收）；#6224 Wayland（Linux 优先级低）。
- 社区信号：Auto-outline 图层设置（28 票最高需求，Autoline 扩展商业变现）→ fork 维持破坏性 Outline 但需求真实；Linked cel 独立偏移（SoftCel 扩展）→ 动文档模型，季度窗口再看；导出按锁定图层过滤（fork MCP 导出侧已有等价能力）；索引色模糊限所选颜色 → 可作 fxd kernel 选项；扩展生态活跃：Light Painter（手绘法线贴图）、Sprite Tree（分支对比）、ToolBox（浮动面板）均为 fork 可借鉴方向。

### PR 可合并性审计（2027-01-01，本地分支 `pr-<号>` 已拉取，按「专属提交」测试 cherry-pick 到 game-fx）

- **注意**：上游 PR 多数从 `beta` 分出（含 #5965 Scripting permission system、Skia m151 等 beta 独有提交），整支 `git merge` 会撞 `cmake/FindJpegTurbo.cmake`、`src/app/extensions.{cpp,h}`；正确方式只 pick PR 自己的提交。
- **干净可 pick（12）**：#5607（Export 按钮禁用修复）、#6068（Contour 工具 dynamics 不一致）、#6100（标签页切换快捷键）、#6169（Invert Color 对话框缩放）、#6176（时间轴右键菜单缺项）、#6187（mini button 焦点图）、#6190（Outline 对话框外观重整）、#6191（New Sprite 像素比标签样式）、#6198（fillText 无字体崩溃）、#6212（工具弹窗移出关闭）、#6216（lua dialog:file 参数校验）、#6218（integration_tests 进 CTest）。
- **冲突（11）**：#6027（工具集配置，撞 fork toolbar.cpp 等）、#6158（平滑缩放，撞 editor_class/zooming_state/brush_preview）、#6164（首页暗色，撞 dark theme.xml）、#6167（对话框一致性，撞 data/widgets/*.xml）、#6188（亮色游离像素，撞 sheet.png）、#6199（Lua 引擎残留，撞 engine_manager）、#6204（扩展初始化错误，撞 extensions.cpp）、#6205/#6226（Lua 权限沙箱，依赖 beta 的 permission system 基础，撞 engine.{cpp,h} 等）、#6217（Cmd 断言）、#6224（Wayland 拉子模块 laf）。
- **2027-01-01 晚：12 个干净 PR 全部吸收（`-x` 保留来源，17 提交，零冲突）**：#5607 `cd1837ff2`、#6068 `674e3b0ec`、#6100 `2309a0d3f`+`51c9bd9ee`（标签快捷键 + clang-format）、#6169 `ad6862d0a`、#6176 `c2b37a1a0`、#6187 `22e033f77`、#6190 `3bb7a95db`、#6191 `d96a0123b`、#6198 `224b82135`+`d39e4abc9`+`c05c08271`+`0aec018eb`（fillText/measureText 空字体崩溃）、#6212 `de95dd9c9`、#6216 `576c08110`、#6218 `42cbc727d`+`b367510d8`（integration_tests 进 CTest + 删 CI 重复步骤）。验证：build-ui 546 步 / build-cli 499 步 RC=0，`fx-op-tests all passed`，两条真机冒烟通过。**真机 Godot 4.8 验证 .tres 也通过**（见下）。
- 结论：待人工解冲突的大项只剩 #6158（平滑缩放）与 #6167（对话框一致性）；#6205/#6226 Lua 权限沙箱等上游合并/季度窗口。

## 四、阶段路线

### P0 地基，收尾期

产出：可复现的 fork 构建手册、升级手册、定制规范落地。

1. 已完成：rebase 演练零冲突，流程与数据见 UPGRADE.md。
2. 已完成：ref/aseprite2 UI 改造与 gab1 转换器收编进 game-fx，源工作树已清理。
3. 建立 src/fork/ 目录骨架与 fxd:: 命名空间，迁移现有定制逻辑，当前两提交的散点改造收敛进模块。
4. 消化三个参考仓库的架构评审，输出各取所用的清单，见第五节。

### P1 绘图与动画增强，基调第一锤

原则：Lua 层先行验证手感，高频与性能敏感项下沉 C++。fork 内置自己的扩展脚本集，随构建附带。

绘图增强清单：
1. OKLCH 调色板工具下沉：色板 ramp、gamut 映射、按色相与亮度排序，MTS 实现已验算法。
2. dither 工具下沉：Bayer 阈值、笔刷级 dither 模式。
3. 对称与重复绘制模式、图案印章对齐，MCP 印章偏移修复的经验迁移。
4. 材质通道画布概念：albedo、depth、roughness 三通道联动编辑，导出走 BTA，与 MCP 实现用 golden file 锁一致。

动画增强清单：
1. shrinkBounds 锚点 tween 下沉为原生命令，对齐 trimmed cel，算法已验证。
2. 洋葱皮参数化：帧距、透明度曲线、色相偏移。
3. 帧标签颜色与分组、easing 曲线库，四条基础曲线已验证。
4. 标签驱动的 sprite sheet 导出，对照 MCP export_tag 语义。

UI 增强，laF/lui 层，不动 Skia 本体：
1. 主题系统扩展：Modern Dark 迭代，令牌化配色。
2. 工作区布局持久化增强、面板 dock 化评估，观察上游动向，若上游做则跟随，避免对抗。
3. HiDPI 渲染修复的后续：文字渲染质量持续打磨。

### P2 瓦片与地图增强

1. auto-tile 规则引擎：wang tiling 与 47 规则集，规则以 JSON 定义，借鉴 LDtk 自动分层思想，实现自研。
2. tile 变体与翻转语义：位掩码 0x80000000 与 0x40000000 全链路打通，MCP 已验证读写，支持变体随机化。
3. 大地图性能：tilemap 渲染与编辑性能预算，目标 512x512 tile 级别流畅。
4. LDtk 双向格式：导出已验证，补导入回路与增量同步。
5. 地图连续编辑：多 tileset 关卡拼合的世界视图概念验证，取 LDtk 世界层思想。

### P3 程序化与系统自研深化，长期

1. 节点式程序化生成：借鉴 pixel-composer 的 surface 概念，先做 noise、置换、blur 三个核心节点连到画布与 tileset 变体，验证后再扩节点库。
2. 渲染管线增强：canvas 绘制路径的自定义，含瓦片预渲染与动画实时预览，在 Skia 之上做，不替换 Skia。
3. 引擎合流：C++ 引擎 asset watcher 消费 fork 导出产物，覆盖图集、BTA、LDtk，热重载闭环。MCP 保持 AI 通道，驱动 fork 完成资产迭代。

### 每阶段验收

每阶段末产出带该阶段特性与配套 Lua 扩展的 build-ui 构建；MCP e2e 全绿；冲突面统计达标。

## 五、三方吸收清单，P0 评审输出，此处先立方向

LDtk：取思想不取码，覆盖 auto-tile 规则模型、IntGrid 与实体层分离、世界多关卡组织、JSON schema 兼容性。
pixel-studio：【2027-01-02 勘误：本地 ref/pixel-studio 实为 pixel-studio.sh（MIT TS 引擎：参数化角色多档 LOD + `<pixel-sprite>` Web 组件），并非移动端 Pixel Studio，不能当图层/调色板 UX 参考；移动端 Pixel Studio 正主是 HippoGamesUnity 闭源 App。详见 branch-and-competitor-features-2027.md §2.6。】其 figure library 的多 LOD 角色重画思想可作像素 LOD 参考（P2 观察）。
pixel-composer：取程序化模型，覆盖 surface 节点图、blend 链、参数化特效，映射到 P3 节点引擎设计。
吸收纪律：三方许可各不相同，评审时逐仓确认可引用边界；代码级复用仅限许可兼容项，思想级借鉴不受限但需在提交信息注明出处。

## 六、关键架构决策

1. Lua API 是第一扩展面。新增能力尽量以新 Lua 命令与新 API 暴露，上游升级冲突最小，且与 MCP 协议天然互通。
2. 双实现一致性。编辑器内导出与 MCP 导出并存期间，用 golden file 测试锁定产物字节级一致；管线能力最终收敛到 fork 内实现，MCP 退化为协议桥。
3. 渲染修改边界：laF/lui 与绘制管线可改，Skia 本体不改；上游若推进 GPU 渲染则跟随。
4. 一切增强优先设计为上游可接受的通用形态，通用部分贡献上游回流，专用部分留 fork，这也是降低 rebase 成本的关键手段。

## 七、风险与对策

1. 上游单点：作者单人，节奏不可控。对策：季度窗口跟进，v1.3.x 稳定期内低频升级足够。
2. 双实现漂移：golden file 测试加收敛时间表。
3. 工作量现实：以季度计的小步闭环，每阶段有可用产物再进下一阶段；任何阶段都可停在可用状态。

## 八、下一步动作，P0 清单

1. 已完成：升级手册 UPGRADE.md，含首次演练记录。
2. 已完成：src/fork/ 骨架与 fxd:: 命名空间落地，首个模块迁移见 c16fcf9；后续新能力一律进 src/fork/。
3. 三仓架构评审，各一天，输出清单。
4. 已完成：ref/aseprite2 改造收编。

## 拒绝清单(写下来防摇摆)

以下方向明确不做, 除非需求发生本质变化: 通用节点图引擎(Pixel Composer 护城河, 只借参数化与可复用思想做生成器面板); 矢量与通用图像编辑(保持像素纯粹); 等距/六边形瓦片(等 Resprite 类需求验证); 流体烟雾等模拟类生成; 应用内 3D 视口(用 Blender 三渲二管线替代, 见 build-pipeline 的 3D 转 2D 段)。
