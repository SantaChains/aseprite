# Aseprite 插件与脚本取舍指南

调研日期：2026-12-21。聚焦 Aseprite 本体的扩展/脚本生态（通用工具链见同目录 `PIXEL-ART-TOOLBOX.md`）。
链接标注：✅ 本次检索直接核实过页面；◐ 广泛通行的官方入口（未逐一打开验证）。

## 0. 渠道总览（先知道去哪找）

| 渠道 | 链接 | 特点 |
|---|---|---|
| 官方 Steam 创意工坊 | ◐ https://steamcommunity.com/app/431530/workshop/ | Steam 版一键安装/更新 |
| itch.io 扩展分发 | ◐ https://itch.io/tools/tag-aseprite | 付费精品与免费混合 |
| **官方论坛 Scripts & Extensions 版块** | ✅ https://community.aseprite.org/c/scripts/13 | **最活跃的一手渠道**，作者本人发帖附下载/截图 |
| 社区长帖脚本合集 | ✅ https://community.aseprite.org/t/aseprite-scripts-collection/3599 | 数十年来持续更新的脚本索引 |
| GitHub | ✅ https://awesomeopensource.com/projects/aseprite 等聚合页 | 开源脚本仓库 |

**取舍**：装扩展之前先逛论坛版块——Aseprite 插件生态的中心是社区论坛而不是某个应用商店；几乎所有 itch.io/Steam 上的扩展都能在这里找到原帖（含更新日志与作者答疑）。

## 1. 第一梯队：建议直接装（免费）

| 插件 | 链接 | 解决什么 |
|---|---|---|
| **Micro Extensions 微扩合集** | ✅ https://community.aseprite.org/t/extension-collection-of-micro-extensions-for-aseprite/14600 | Go To（Ctrl+G 搜索跳转到层/标签/帧）、Center Image（内容精确居中）、Extend Cel 等，全是高频小痛点 |
| **export-layers**（quantumsheep） | ✅ https://github.com/quantumsheep/aseprite-export-layers | 按层批量导出 PNG，调 ExportSpriteSheet 的薄封装，开源可改 |
| **aseprite-scripts**（Tsukina-7mochi） | ✅ https://github.com/Tsukina-7mochi/aseprite-scripts | 导出 .ico/.cur/.ani（做软件图标/光标必需） |
| **aseprite-scripts**（tomas-marny） | ✅ https://github.com/tomas-marny/aseprite-scripts | 色板循环（palette shifting/color cycling）动画 |
| **Aseprite Export Tooling**（emscape） | ✅ https://community.aseprite.org/t/aseprite-scripts-collection/3599 （帖内 Patreon 免费下载） | spritesheet/帧/层组合导出；同作者还有 Paint Drip 动画、Emphasise Layers（复杂文件里高亮当前工作层） |
| **Spine 导出脚本** | ✅ https://es.esotericsoftware.com/forum/d/24339-aseprite-spine-script/2 | 层 → Spine 骨骼数据/皮肤，做骨骼动画管线的跳板 |

**取舍**：导出类脚本优先自装（它们是管线的胶水）；单功能生成器类先不装，用到再装。

## 2. 第二梯队：按场景从论坛原帖装

以下均为社区论坛可查的活跃扩展原帖（含截图、下载、更新日志）：

**动画**
- Morpher（帧间变形）✅ https://community.aseprite.org/top?page=1&per_page=50 检索可见原帖
- GhostFrames（由两端关键帧估算中间帧，非 AI 生成）✅ https://community.aseprite.org/c/scripts/13
- Shift Cel（选中 cel 范围内平移/循环/反转/洗牌）✅ https://community.aseprite.org/t/extension-shift-cel-shift-cycle-reverse-or-shuffle-selected-cels/28272
- FastFX（粒子系统 FFX）✅ https://community.aseprite.org/top?page=1&per_page=50

**瓦片 / 自动拼接（做 tileset 的核心增益）**
- AutoBlob（6 块模板 → 完整 47 块 blob autotile 集）✅ https://community.aseprite.org/top?page=3
- Dual Grid Autotile ✅ https://community.aseprite.org/top?page=3
- Asetile（整理 tileset、复制/旋转/翻转不产生新条目）✅ https://community.aseprite.org/latest?page=1
- IsoBuilder（等距像素画辅助）✅ https://community.aseprite.org/c/scripts/13
- Auto Mirror（无缝贴图镜像预览）✅ https://community.aseprite.org/t/aseprite-scripts-collection/3599

**程序化生成**
- Gentree（程序化树木生成，v1.1 支持自定义叶片/预设）✅ https://community.aseprite.org/t/extension-gentree-procedural-tree-generator-for-aseprite/27983/2
- Rock Generator / Grass Generator ✅ https://community.aseprite.org/top?page=3

**效率 / 其他**
- Magic Pencil（社区高热度，12.8k 浏览）✅ https://community.aseprite.org/c/scripts/13
- Time Tracking（工时统计）✅ 同上
- Insert Text With Bitmap Fonts（位图字体排字）✅ 同上
- CRT Retro Filter（12 种 CRT 效果，**免费且中英双语**）✅ 同上
- PixMold UI Crafter（在 Aseprite 里复用像素 UI 组件）✅ https://community.aseprite.org/top?page=1&per_page=50
- VeSprite（矢量扩展）✅ https://community.aseprite.org/top?page=3

**取舍**：这梯队全部"按项目需要再装"——每个扩展都是 Lua，装多了菜单与快捷键冲突反而降效。做 tileset 优先 AutoBlob/Dual Grid；做动画优先 Morpher/Shift Cel。

## 3. 引擎管线方向（不属于编辑器内插件但同生态）

- **Godot: Aseprite Wizard** ✅ https://github.com/viniciusgerevini/godot-aseprite-wizard — Godot 编辑器插件（547+ star），把 Aseprite 动画导入 AnimationPlayer/SpriteFrames。
- **Unity** 用官方包：✅ https://docs.unity3d.com/Packages/com.unity.2d.aseprite@1.1/manual/index.html （无需第三方）。

## 4. 自己写：API 与起点

- **官方 Lua API 仓库** ◐ https://github.com/aseprite/api — 全部绑定文档。
- **官方扩展格式文档** ◐ https://www.aseprite.org/extensions/ — `.aseprite-extension` 即 zip + `package.json`（本仓库 `aseprite-mcp-unified/extension/` 就是一个可参考的薄壳实例）。
- 参考：拿第一梯队任一开源脚本改，比从零写快；复杂 UI 脚本可复用 ✅ https://community.aseprite.org/t/script-apply-modify-colour-channels-on-selected-pixels/24202/2 里作者开源的自定义控件模块（MIT）。

## 5. 安装方法与取舍原则

1. 安装：拖 `.aseprite-extension` 进窗口，或 Edit > Extensions > Add Extension；散装 `.lua` 放 File > Scripts > Open Scripts Folder。
2. **装前三问**：是否已有原生功能（Aseprite 1.3 自带 tilemap/RotSprite/ExportSpriteSheet，别装重复轮子）？作者是否还在维护（论坛原帖看最后回复时间）？是否与现有快捷键冲突？
3. **版本要求**：多数扩展要求 1.3+；Steam 版自动更新扩展，直装版要手动替换文件。
4. 少而精：装 3-5 个真正融入工作流的，胜过装 20 个试试看。
