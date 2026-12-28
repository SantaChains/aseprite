# Third-Party Notices（第三方许可与出处声明）

`pixel-mastery` 的自有代码（Python 脚本、Lua 脚本、Node 安装脚本、`SKILL.md`、子风格 JSON 结构、参考文档原创表述）按本目录 `LICENSE`（MIT）发布。

本技能在调研与设计阶段参考、研读或改编了以下开源项目的思想与部分方法论结构。**未逐字复制其代码文件**；所有 Python/Lua/JS 代码均为本项目独立实现。对于受 MIT 保护项目的概念与规则结构借鉴，依据 MIT 许可证要求在此完整保留其版权声明与许可文本；艺术家色板的色值与署名权归原作者，遵循 Lospec 及各艺术家发布约定。

---

## 1. MIT 许可项目（概念与结构参考）

### 1.1 with-pebbly / aseprite-ai-artist
- 来源：https://github.com/with-pebbly/aseprite-ai-artist
- 借鉴范围：阶段化渐进披露工作流（Brief → Spec → Rig → Draw → Shade → Animate → Export → Review → Fix）、风格契约先于绘制、AI 生成痕迹分类法（G/C/X/E/S/D 分类启发）、平台风格 `STRICT` vs `INSPIRED` 契约区分、“冷读一句话”验收纪律。具体阈值与审计数学由本项目基于实测重新校准。
- 版权与许可：

```
MIT License

Copyright (c) 2026 with-pebbly

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### 1.2 Gamezxz / pixel-art-studio
- 来源：https://github.com/Gamezxz/pixel-art-studio
- 借鉴范围：“PNG 是编译产物，脚本/源文件才是源代码”原则；AI 图清洗顺序（flatten → harden_alpha → despeckle/dedupe/dehalo → palette_lock）启发；`study` 从样图逆向提取色板/ramp/描边生成风格档案的闭环。本项目修正了其 ramp 硬编码暗端方向、按连通块删孤点误杀高光、RGB 差去重漂移明度等问题，改用 OKLab/OKLCH 与色板真实色 medoid。
- 版权与许可：

```
MIT License

Copyright (c) 2026 Gamezxz

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## 2. 算法思想参考（仅研读思想，未复制源码）

| 项目 | 来源 | 参考算法思想 | 本项目实现差异 |
|---|---|---|---|
| `HappyOnigiri/PixelRefiner` | https://github.com/HappyOnigiri/PixelRefiner | 原生像素倍率的过渡位置 GCD 检测（`native-scale`）、OKLab 聚类量化 | 增加 `k×k` 块内众数一致率 ≥98% 复核与 estimated 回退；仅在精确时自动还原 |
| `Hessel-It-Solutions/claude-game-factory` | https://github.com/Hessel-It-Solutions/claude-game-factory | 块内**众数投票**优于均值（均值吃 1px 描边）、`--exclude` 禁色表、Style Tile 三方向先行 | 独立 Python 实现 `block_mode_downsample` 与 `extract --exclude`；Style Tile 写入风格指南 |
| `MericKarabulut/aseprite-reduce-colors` | https://github.com/MericKarabulut/aseprite-reduce-colors | OKLab 加权 k-means 聚类后取真实颜色代表簇，拒绝均值泥浆 | 代表色从“簇内众数”升级为**加权 medoid**（簇内加权总 OKLab 距离最小的真实色），固定种子确定性播种 |
| `WangleLine/OKShift` | https://github.com/WangleLine/OKShift | 在 OKLab 空间做色相偏移而不破坏感知亮度结构 | 按分色系（warm/skin/skin-deep/green/blue/steel）预设差异化旅行方向，非统一偏移 |
| `emreozogul/skills`（pixel-pipeline） | https://github.com/emreozogul/skills | 小工具正交组合（scale/snap/dither/pack）、承认 Skill 只保证一致约束与正确管线 | 补齐 12 项深度美术审计、Autotile/Wang 数学与 Tiled 输出、Aseprite 原生 Tag/Slice/Indexed 工具链 |

---

## 3. 色板数据与艺术家署名

`scripts/palettes_data.json` 包含 32 套内置色板，每条记录均带 `name / author / source / license` 元数据（`uv run scripts/pixel_palette.py presets --json` 可查询）：

1. **硬件/标准色值**（Game Boy DMG/Pocket、CGA、EGA、1-bit、PICO-8 硬件标准、灰度等）：
   - 色值事实数据核对来源：`comficker/pixel-art-palettes`（https://github.com/comficker/pixel-art-palettes），仓库编译数据声明 **CC BY 4.0**。PICO-8 调色板著作权归 Lexaloffle Games 所有，硬件/事实色值按各硬件标准列出。
2. **艺术家调色板**（均来自 Lospec https://lospec.com ，精确元数据记录在 `scripts/palettes_data.json`）：

| 内置 key | 作者（author） | 出处 URL（source） | 许可/署名约定（license 元数据） |
|---|---|---|---|
| `dawnbringer-16` / `dawnbringer-32` | DawnBringer（Richard Fhager） | https://lospec.com/palette-list/dawnbringer-16 及 `dawnbringer-32` | Palette free to use (credit artist on distribution) |
| `endesga-16` / `endesga-32` / `endesga-64` | ENDESGA | https://lospec.com/palette-list/endesga-16 及 `endesga-32`、`endesga-64` | Palette free to use / See Lospec palette page（分发时给作者署名） |
| `sweetie-16` | GrafxKid | https://lospec.com/palette-list/sweetie-16 | Palette free to use (credit artist on distribution) |
| `resurrect-64` | Kerrie Lake | https://lospec.com/palette-list/resurrect-64 | See Lospec palette page (credit artist on distribution) |
| `aap-64` | Adigun A. Polack | https://lospec.com/palette-list/aap-64 | See Lospec palette page (credit artist on distribution) |
| `apollo` | AdamCYounis | https://lospec.com/palette-list/apollo | See Lospec palette page (credit artist on distribution) |
| `oil-6` | Lospec community (see source page) | https://lospec.com/palette-list/oil-6 | See Lospec palette page (credit artist on distribution) |
| `slso8` | Luis Miguel Maldonado | https://lospec.com/palette-list/slso8 | See Lospec palette page (credit artist on distribution) |
| `blk-36` | BurakoIRL | https://lospec.com/palette-list/blk-36 | See Lospec palette page (credit artist on distribution) |

   - 使用说明：色板色值本身在许多司法辖区不构成版权作品，但**艺术家色板的名称与署名归原作者**。上述 Lospec 色板的公共约定均为“免费使用、分发时给作者署名（credit artist on distribution）”——商用游戏中使用具名艺术家色板时，在 Credits 中保留色板名与作者名即可满足署名要求。通过 `pixel_palette.py lospec <slug>` 拉取的其他 Lospec 色板，请在商用前核对其 Lospec 页面许可说明。

---

## 4. 公共文献与教程（规则与理论出处，文本均为独立撰写）

- cure：《The Pixel Art Tutorial》（Pixel Joint TID 11299, 2010）与《Ramblethread》（TID 8110）。
- Pedro Medeiros (Saint11)：《Pixel Logic》、“How to start making pixel art” 系列 1–7（部分中译社区整理）。
- Derek Yu：Make Games 像素教程与 Common Mistakes。
- DawnBringer (Richard Fhager)：DB32 v1.0 发布帖（Pixel Joint TID 16247, 2013-04-30）。
- Cyangmou (Thomas Fleichtmeir)：Pixel Joint 公开教程与美术演讲（关于线重、材质步骤、意图与感知）。
- Gas13 / Gunstar Red：等距像素画教程（2:1 投影、Type 1/Type 2 角、4 重明度）。
- eBoy、Paul Robertson、Toyoi Yuuta (1041uuu)、Slynyrd（Pixelblog 系列）、Dan Fessler（HD Index Painting）：公开访谈、教程与作品分析中总结的技术原则。
- Björn Ottosson：**OKLab** 感知色彩空间（https://bottosson.github.io/posts/oklab/，矩阵系数为公开数学常数）。

以上资料仅作为方法论与数学公式来源引用，不包含其受版权保护的长篇原文复制。
