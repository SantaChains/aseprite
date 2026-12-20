# 游戏像素画工具与插件取舍指南

调研日期：2026-12-20。链接以官方域名/检索核实为准；标注 ✅ 为本次检索直接核实过页面，标 ◐ 为广泛通行的官方入口（未逐一打开验证）。

## 0. 结论速览（按需取舍）

| 需求 | 首选 | 理由 | 备选 |
|---|---|---|---|
| 主力像素编辑器 | Aseprite（$19.99 买断） | 动画/瓦片层/Lua 脚本/CLI 生态最全 | Pixelorama（免费 MIT） |
| 免费开源编辑器 | Pixelorama | Godot 4 构建，MIT，活跃开发，Win/Linux/macOS/Web | LibreSprite（Aseprite 老版 GPL 分支） |
| 瓦片地图/关卡 | LDtk（免费） | 自动绘制规则（autotile rules）现代化、JSON 对管线友好 | Tiled（老牌、插件多） |
| 调色板与教程库 | Lospec | 调色板数据库 + 586 篇教程一站 | — |
| AI 辅助出稿 | Retro Diffusion | 真像素网格输出、限定调色板、商用明确 | PixelLab |
| Unity 导入 | 官方 2D Aseprite Importer | Unity 官方包，直接吃 .aseprite | — |
| Godot 导入 | Aseprite Wizard（Asset Library） | 社区标准方案 | — |
| 命令行/自动化 | Aseprite CLI + Lua 脚本 | 本仓库 aseprite-mcp-unified 已封装 | — |

**避坑**：不要用通用 AI 图像模型（SD/MJ）直接出像素画——抗锯齿和伪像素网格清理成本高于重画；专业 AI 工具（Retro Diffusion/PixelLab）的核心价值正是约束在真网格与有限调色板上。

## 1. 核心编辑器

- **Aseprite** ◐ https://www.aseprite.org — 事实标准：帧动画、瓦片图层、RotSprite 旋转、调色板管理、Lua 脚本、CLI（`--batch` 无头模式）。2026 年评测公认通用工具面最深（Hexcalibur 对比 ✅ https://hexcalibur.io/blog/best-pixel-art-software ）。
- **Pixelorama** ✅ https://pixelorama.org （源码：https://github.com/Orama-Interactive/Pixelorama ）— 免费 MIT，Godot 引擎自举开发，含 tile 工具；Steam 版收费但官网/GitHub 免费。免费阵营的活跃首选。
- **LibreSprite** ✅ https://libresprite.github.io — Aseprite 收费化之前最后一个 GPLv2 提交的分支。功能停留在老版，适合零预算 + 离线场景。
- **Piskel** ◐ https://www.piskelapp.com — 浏览器端，适合快速草图/协作演示，不适合重度项目。
- **Pixilart** ◐ https://pixilart.com/draw — 浏览器端 + 社区分享，轻量。
- **Pro Motion NG** ◐ https://www.cosmigo.com/prompt — 业界老牌专业工具，帧动画与 sprite sheet 装配强，Steam 有免费版；团队向。
- **Pixaki** ◐ https://pixaki.com — macOS/iPadOS 最佳体验，苹果生态用户考虑。

**取舍**：全流程游戏开发选 Aseprite；预算敏感选 Pixelorama；iPad 手绘选 Pixaki；不要在浏览器工具里做主力生产。

## 2. Aseprite 生态（脚本与扩展）

- **官方扩展文档** ◐ https://www.aseprite.org/extensions/ ；Steam 创意工坊 ◐ https://steamcommunity.com/app/431530/workshop/ — 扩展分发主渠道。
- **官方 Lua API** ◐ https://github.com/aseprite/api — 写脚本前先查这里。
- **社区脚本合集（长帖持续更新）** ✅ https://community.aseprite.org/t/aseprite-scripts-collection/3599 — 收录：从文件夹批量导入图层、Auto Mirror 无缝贴图辅助、色板循环动画等几十个脚本。
- **Aseprite 社区论坛 Scripts & Extensions 版块** ◐ https://community.aseprite.org — 找扩展先搜这里再上 itch.io。
- **itch.io 扩展/工具分发** ◐ https://itch.io/tools/tag-aseprite — 付费精品扩展多集中于此（9-patch、文本框、调色板工具等）。

**取舍**：优先装三件套——自动镜像（无缝贴图）、批量导入/导出、调色板循环；其余按项目加。扩展是 Lua，可自己改——比装十个不合用的强。

## 3. 瓦片地图与关卡编辑

- **LDtk** ✅ https://ldtk.io （瓦片层文档 ✅ https://ldtk.io/docs/general/tile-layers/ ）— 现代关卡编辑器：基于规则的自动铺砖、IntGrid/实体层、JSON 输出。与 Aseprite 工作流衔接顺滑（实测案例 ✅ https://nixiegame.com/aseprite-ldtk-nixies-first-level/ ）。
- **Tiled** ◐ https://www.mapeditor.org — 老牌标准，引擎插件支持最广，isometric/六边形全覆盖；LDtk 更现代、Tiled 更普适。

**取舍**：新项目 + Godot/自研引擎 → LDtk；需要 isometric 或依赖 Tiled 生态插件 → Tiled。两者都直接消费 Aseprite 导出的 PNG tileset。

## 4. 引擎导入管线

- **Unity 官方 Aseprite Importer** ✅ https://docs.unity3d.com/Packages/com.unity.2d.aseprite@1.1/manual/index.html — 官方包 `com.unity.2d.aseprite`，直接导入 .ase/.aseprite，图层/帧/标签映射为 Unity 对象，保存即热更新。
- **Godot: Aseprite Wizard** ✅ https://godotengine.org/asset-library/asset/7277 — Godot Asset Library 收录的社区标准导入插件。

**取舍**：用引擎官方/收录插件，避免手工导 PNG 循环；sprite sheet 一次性导出用 Aseprite CLI `--sheet` 即可，不必装工具。

## 5. 调色板与配色

- **Lospec 调色板库** ✅ https://lospec.com/palette-list — 数千套社区调色板，一键下载 Aseprite 格式（.ase/gpl/text）。本仓库 MCP 的预设调色板（Sweetie 16、Endesga 32 等）即取自这里。
- 经典入门：PICO-8（16 色）、Endesga 系列、DawnBringer 系列——搜索即得，先限色再画。

**取舍**：新手强制用现成调色板练限色；成熟后自定义时用 HSL/OKLCH 色阶（Aseprite 脚本可自动化，见本项目 `color_ramp`）。

## 6. AI 辅助（谨慎使用）

- **Retro Diffusion** ✅ https://retrodiffusion.ai — 面向游戏的 AI 像素画：真像素网格、干净描边、限定调色板；按张计费（$0.10 起），商用授权明确；有 API 与 MCP server（✅ https://github.com/Retro-Diffusion/api-examples ）。
- **PixelLab** ◐ https://pixellab.ai — 专注游戏精灵动画的 AI 生成（多帧一致性方向），免费档可用。

**取舍**：定位是"出参考稿/批量变体"，不是替代手绘；商用前确认授权条款；务必人工清理网格伪影与调色板溢出。美术风格统一的商业项目慎用。

## 7. 学习资源

- **Lospec 教程库** ✅ https://lospec.com/pixel-art-tutorials — 586 篇，可按主题/作者/媒介过滤；含 Pedro Medeiros 全系列（描边、光影、1-bit 等动图教程）。
- **Pedro Medeiros（Saint11）中文翻译版** ✅ https://indienova.com/indie-game-development/saint11-making-pixel-art-1/ — 风农翻译的中文版入门系列。
- **Slynyrd 博客** ◐ https://www.slynyrd.com/blog/ — 深度色彩理论与渲染教程（像素画进阶公认最佳文本）。
- **PixelProspector** ◐ https://www.pixelprospector.com — 独立开发资源索引，含像素画板块。
- **PixelJoint** ◐ https://pixeljoint.com — 老牌像素画社区，看高手作品涨眼界。

## 8. 素材站（找现成资产）

- **Kenney** ◐ https://kenney.nl/assets — CC0 大量 2D/像素资产，可商用无署名。
- **OpenGameArt** ◐ https://opengameart.org — 开源游戏素材库，注意逐条看许可。
- **itch.io 游戏素材** ◐ https://itch.io/game-assets/tag-pixel-art — 付费精品与免费混合。

## 9. 本仓库自研：aseprite-mcp-unified

`aseprite-mcp-unified/`（见同目录 README）——把 Aseprite 封装成 MCP 服务器（batch 无头 + live 编辑器桥接双后端，56 工具）：像素绘制、调色板/量化/重映射、lint 质量检查、tween 动画、原生滤镜、slices、导出。供 AI 代理直接操作 .aseprite 文件，是本清单"命令行/自动化"档的本地实现，与 Retro Diffusion MCP 同属"让代理画像素画"路线，区别是完全本地、无生成模型。

## 10. 组合建议（最小可用集）

1. Aseprite（编辑器）+ Lospec（限色）+ 官方 Aseprite Importer / Aseprite Wizard（引擎直连）
2. 加 LDtk（关卡）+ Kenney（临时素材占位）
3. 需要提效时：社区脚本合集挑 2-3 个 + 本仓库 MCP（自动化）
4. AI 工具仅在缺美术/要参考时引入 Retro Diffusion，出稿人工重描
