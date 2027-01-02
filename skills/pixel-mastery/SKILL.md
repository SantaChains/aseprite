---
name: pixel-mastery
display_name: "像素工坊"
display_name_en: "Pixel Mastery"
description: "This skill should be used for pixel art creation, tuning, asset production, style unification, anti-AI-slop cleanup, animation timing, and game sprite/tile pipeline work — drawing or editing pixel art in Aseprite (via aseprite MCP or CLI/Lua), designing or locking palettes/color ramps, auditing AI-generated or downscaled pixel images, fixing mixels/banding/pillow shading/confetti, building seamless tiles/Blob47/Wang16/9-slice/UI panels/character components, or reverse-engineering a reference image into a reusable style contract. 触发关键词：像素画、像素风、完美像素、pixel art、aseprite、调色板、色带、反AI味、AI味清洗、完美像素、像素资产、序列帧、精灵图、图集打包、自动图块、瓦片、九宫格、组件拆分、像素动画、等距像素、GameBoy/PICO-8/NES/SNES/PC-98 风格。"
description_zh: "像素工坊 Pixel Mastery：科学体系化的像素画绘制、调优、反AI味量化审计、色板色带生成、多风格契约（20套内置+参考图逆向）、Aseprite原生图层/Tag/Slice/Indexed自动化与瓦片/图集/组件资源管线"
description_en: "Quantitative, multi-style pixel art creation, tuning, anti-AI-slop auditing, palette/ramp math, Aseprite native automation, and tile/atlas/component asset pipelines"
version: "1.0.0"
author: "pixel-mastery contributors (game-fx project)"
category: "设计创意"
agent_created: true
---

# 像素工坊 Pixel Mastery

以**量化风格契约 + 像素簇语言 + 原生 Aseprite 结构 + 脚本化验收**绘制、调优与生产像素资产。目标是**风格科学独特、跨风格熟稔、零废话零歧义**。

本文件只做路由与硬门禁；详细技法按需读 `references/`，不要把整本参考一次塞进上下文。
所有路径默认相对**本技能根目录**（`SKILL.md` 所在目录）。

## 0. 十条不可违反的硬铁律

1. **先契约后动笔**：开工前必须有画布尺寸、子风格/风格契约、色板（`.hex` 或内置 preset 名）、`maxColors`、光源方向、描边策略（`full-dark`/`selout`/`none`）、AA 策略、抖动策略。禁止只凭“复古一点、干净一点”这类形容词开画。
2. **PNG 是编译产物，不是源文件**：源文件是 `.aseprite` 或可重跑的参数化脚本（Python/Lua/pixel_map JSON）。迭代改脚本重跑，不在导出 PNG 上手改。禁用 JPG；缩放只用**整数倍最近邻**。
3. **Python 一律 `uv run`**：所有 Python 脚本自带 PEP 723 依赖头（`pillow>=10, numpy>=1.26`），直接 `uv run scripts/xxx.py ...`。**严禁裸 `python`/`pip`，严禁用 stdin heredoc 或 bash 内联复杂引号喂 Python**（写 `.py` 文件再执行）。管道加 `set -o pipefail`。
4. **AI 概念图绝不直接 LANCZOS/双线性缩小当成品**：概念图只借比例、姿势、明暗块分布。三档分流：能过整数 run test 的用**块内众数**还原 1×；非整数倍变形网格只在高置信切点众数恢复（`fxd.grid_snap` 落地前谨慎用 Python 原型且 `gridConfidence≥0.85`）时采用；run test 失败/无网格先验必须在 1× 画布临摹重画。**禁用 latent/img2img 局部修像素**。
5. **审计审 1× 逻辑图**：审计器不会按 `scale` 自动降采样。拿放大预览图去审必然误报；先拿到 1× 图再跑 `pixel_audit.py`。
6. **交付硬门槛**：① `pixel_audit.py` `summary.fails == 0`；② 读 `audit_sheet.png` 与放大预览图人工复核关键特征（眼/手/武器/轮廓）没糊；③ **冷读一句话**（陌生人会认为它是什么？前三个视觉重点是什么？答错重画）；④ **至少 2 轮修复循环**，禁止一轮出图直接交。
7. **清彩纸屑绝不挖透明洞**：把噪点改为其周围主导邻色（众数回填），绝不删成透明破洞；绝不用“删所有小连通块”杀掉眼睛或高光。刻意高光/眼睛被误报时用 `--keep-points` 豁免。
8. **描边/光源/像素尺度全项目统一**：默认左上光 `top-left`（对应契约 `light`），同一项目不中途换光向；外轮廓对未知背景**不做外部 AA**；不用半透明 alpha 做阴影、光晕或景深（默认 `hardAlpha` 下直接 FAIL，光晕用离散色环）。
9. **引擎与 Aseprite 基础约定**：动画导出禁 `packed` 乱序、禁合并重复帧；Tags 按动作组织，引擎按 Tag 名索引而非裸帧号；Indexed 下槽 0 = 透明；Aseprite Lua 的 `frame.duration` 单位是秒、`l.isVisible`/`l.isImage` 是属性、`Sprite.colorMode` 只读、`slice.center/pivot` 相对 slice 左上角。
10. **产物目录收纳**：测试草稿、研究报告、中间产物统一放仓库 `try/` 下（已 gitignore）；只有正式 Skill 资产放 `skills/pixel-mastery/`，逆向学习的正式风格才 `--save` 进 `references/styles/learned/`。

## 1. 任务路由（先看这张表决定读哪个文件、跑哪个工具）

| 用户意图 / 当前任务 | 必读参考（按需读，不要全读） | 主力工具与命令 |
|---|---|---|
| 定配色、起色带、画脏/灰/刺眼、调明度 Notan、选色板、限色/Zorn/冷暖面积/夜景调色、抖动混色 | `references/aesthetics-and-color.md`（含 §3.1 Itten 面积、§3.2 同时对比 vs Bezold 同化、§3.3 Zorn、§3.4 Purkinje 夜景） | `pixel_palette.py ramp` / `ramp-check` / `extract` / `presets` / `lospec`；`pixel_audit.py` 的 `value`（含 `lowContrastBoundaryRatio`）/`palette` |
| 线条锯齿、圆/曲线台阶、肘部、banding、hugging、AA、描边、簇与大师笔法 | `references/craft-and-masters.md` | `pixel_audit.py`（`clusters`/`banding`/`edges`/`outline`）+ `audit_sheet.png` 定点修 |
| 材质质感（钢/金/石/木/玻璃/皮肤/头发等）、打光、枕形光、火/水/烟/魔法/命中特效 | `references/materials-and-lighting.md` | `pixel_palette.py ramp --profile <色系>`；`pixel_pipeline.py anim-check`；`pixel_audit.py`（`lighting`） |
| 做动画 idle/walk/run/attack/jump、时序、缓动、打击感、防帧间闪烁、Tag/时长 | `references/animation-and-motion.md` | MCP `pixel_map`(frames) / `add_frames` / `set_frame_duration` / `set_tag`；`pixel_pipeline.py anim-check`；`pixel_audit.py --sheet --durations` |
| 风格不统一、建 Art Bible、选子风格、创造独特风格、临摹/学习某参考图风格 | `references/styles-and-unified-art.md` | 20 个 `references/styles/presets/*.json`（`--substyle`）；`pixel_study.py`（参考图逆向） |
| 建 `.aseprite` 图层组/Tag/Slice/色板、转原生 Indexed、按 Tag 导出、打包/切图、无缝砖/Autotile/9-slice、换装、组件拆分、引擎导入 | `references/pipeline-and-components.md` | `scripts/lua/*.lua`（Aseprite `-b`）；`pixel_pipeline.py slice/pack/autotile/seam-check/slice-9`；`pixel_palette.py snap --indexed / swap` |
| 图有“AI 味”、色彩爆炸、mixels、等明度色汤、糊边、清洗外部/AI 图、原生像素模型（RD Flow 64 / LLM 直出）验收、看审计结果、联调报错 | `references/anti-ai-and-debug.md`（§1 含 AI 味四层生成根因，§5 含三档转译与原生生成许可红线） | `pixel_audit.py`（12 项 + `--strict`）+ MCP `view_sprite({critique:true})` → 按 §2 反向修复顺序逐层修；`pixel_palette.py snap --clean-orphans` |

## 2. 主工作流（像素资产渐进式 8 阶段）

按顺序走，可跳过明显不适用阶段，但不要打乱核心顺序：

1. **Brief & 定契约**（缺信息最多一次性问 1 轮，能合理默认就直接定并写明）：
   - 确定用途（游戏精灵/图标/瓦片/UI/立绘/特效/场景）、视角（正交侧视/3-4 俯视/2:1 等距/正面）、目标逻辑尺寸（角色像素高、tile 尺寸）、运行引擎、风格卡。
   - 在资产目录写 `spec.json`（契约模板见 `references/styles-and-unified-art.md` §2B；注意给审计器的顶层 `light` 用字符串如 `"top-left"`）。
2. **定色板与色带**：
   - 直接选内置色板（`uv run scripts/pixel_palette.py presets` 查 32 套），或从参考图 `extract -n N` 后用 `ramp-check` 体检，或用 `ramp` 补齐材质色带。
   - 导出 `palette.hex` 与 `palette.gpl`，写进 spec 的 `palette`（或 `paletteHexFile`），锁 `paletteLock: true`。
3. **搭 Aseprite 原生骨架**：
   - 有 MCP：用 `create_sprite`（指定 `colorMode: "indexed"`）+ `set_palette` / `apply_palette_preset` + `add_layer` / `set_tag` / `add_slice`。
   - 无 MCP 或需复杂层级/精确 Slice center/pivot/多时长 Tag：用 `build_scaffold.lua`（见 §4 Lua 命令模板）。组件拆分的命名图层（`body,head,weapon` 等）在此步建好。
4. **1× 绘制像素（主路径：AI 在 1× 网格直接落像素）**：
   - 优先用 MCP `pixel_map` 批量画：用单字符键映射色板 hex，`rows` 给行字符串（小矩阵）或写文件后传 `rowsFile` / `jsonFile`；多帧传 `frames: [{frame, rows}, ...]` 一次事务画完。**不要把大矩阵反复手抄进工具调用**。
   - 或写参数化 Python/Lua 脚本按像素簇、几何色块、轮廓、明暗步骤直接生成/绘制（Python 生成 PNG 时纯整数像素数组，禁抗锯齿）。
   - 顺序：`剪影（纯深色大形）` → `受光/背光大色块` → `中间调与色带` → `核心暗部与闭塞` → `高光与少量材质纹理` → `修台阶/删肘部` → **最后**选择性内部 AA。
5. **硬指标审计**：
   ```bash
   uv run scripts/pixel_audit.py path/to/sprite.png --spec path/to/spec.json --strict \
     --json-out path/to/audit.json --report-dir path/to/audit_report
   ```
   若 spec 中 `palette` 是内置 preset 名或 `.hex` 文件会自动加载；若 `--strict` 返回退出码 `2` 表示美术不合格（`1` 是脚本错误，先看 stderr 修参数）。多帧 GIF 直接传路径；网格序列帧 PNG 加 `--sheet --cols N --cell-w W --cell-h H --durations ...`。
6. **看图 + 冷读 + 反向补丁修复（至少 2 轮）**：
   - 用视觉工具读 `audit_report/audit_sheet.png` 与 `view_sprite`/导出预览图。按 JSON 的 `sampleCoords` 坐标精准改像素（`pixel_map` 局部改或 Lua `putPixel`），不要凭感觉全图重涂。
   - 修复顺序严格按 `references/anti-ai-and-debug.md` §2：网格/尺寸 → alpha/光晕 → 色板量化/彩纸屑回填 → Notan/光源方向 → 描边/台阶/AA/banding → 细节节奏/抖动 → 跨帧锁色板与帧时。
7. **原生结构、Indexed 化与导出**：
   - 若需调色板换装或引擎 LUT 查表：用 `apply_indexed.lua` 转原生 INDEXED（index 0 透明，层级/Tag/Slice 保留）。
   - 用 `export_tags.lua`（按 Tag per-tag 或 combined）或 MCP `export_tag` / `export_spritesheet` 导出 PNG + JSON；静态集合用 `pixel_pipeline.py pack` 打无损图集。
8. **交付与清单**：
   - 交付 `.aseprite` 源文件 + 导出 PNG（或图集+JSON）+ `audit.json` 结果摘要 + 冷读一句话结论。
   - 瓦片/自动图块类额外交付 `seam-check` 与 `autotile` 的 `test_scenes.png` 验证结论；UI 面板额外交付 `slice-9` 的四角无损验证与引擎参数 JSON。

## 3. Python 脚本速查（全部 `uv run`，均带 PEP 723 头）

### 3.1 `pixel_audit.py` — 12 项量化审计
```bash
# 基础审计（--strict 时有 FAIL 返回 exit 2）
uv run scripts/pixel_audit.py <img.png|gif> [--spec file.json | --substyle <风格id>] \
  [--palette <preset|.hex|.gpl|hex列表>] [--no-palette-lock] [--max-colors N] \
  [--light top-left|top-right|top|bottom-left|bottom-right|left|right] \
  [--sheet --cols N --cell-w W --cell-h H] [--durations 100,83,50] \
  [--keep-points x1,y1,x2,y2] [--strict] [--json-out report.json] [--report-dir outdir]
```
12 个检查项：`palette`, `alpha`, `clusters`, `value`, `lighting`, `banding`, `edges`, `dither`, `detail`, `outline`, `grid`, 跨帧 `animation`（外加汇总 `aiRiskScore` 与 `grade`，仅排序参考不定罪）。
- `value` 除 `dynamicRangeL`（`p95(L)-p5(L)` ≥ `minDynamicRange` 0.28）与中间调泥潭外，还查相邻异色像素对 `|ΔL|<0.08` 占比 `lowContrastBoundaryRatio`（默认上限 `lowContrastBoundaryMax` 0.35），抓「高饱异色明度挤一起的等明度色汤」并给 `sampleCoords`；`palette.details` 含信息字段 `rareColorCount` / `top8ColorCoverage`（不单独触发告警）。
- 有 MCP 时配合 `view_sprite({critique:true})` 拿原色/灰度/剪影/绿色盲/1× 5 联审查图（无需新造灰度预览脚本）；外轮廓与 AA 另做深/浅/灰三背景合成检查。深度理论与工具蓝图（AI 味四层根因、Itten/Albers/Bezold/Zorn、MCP `audit_sprite_craft` 与 C++ `fxd.grid_snap` 规格）见仓库 `aseprite-docs/pixel-aesthetics-ai-slop-and-craft-tools-2027.md`。
- 传 `--palette` 而不传 spec/substyle 时默认开启 `paletteLock`（离板像素 >0 即 FAIL）；加 `--no-palette-lock` 可只报比例不 FAIL。
- 20 个子风格 id 与别名表见 `references/styles-and-unified-art.md` §4 或查看 `references/styles/presets/` 下的 JSON 文件。

### 3.2 `pixel_palette.py` — 色板与色带
```bash
uv run scripts/pixel_palette.py presets [--filter pico] [--json]
uv run scripts/pixel_palette.py lospec <slug或URL> [--out pal.hex] [--json]
uv run scripts/pixel_palette.py extract <img> -n 16 [--strip-bg] [--exclude "#hex,#hex"] [--seed 0] [--out-prefix pal] [--json]
uv run scripts/pixel_palette.py ramp <baseHex> [--steps 5] [--profile auto|warm|skin|skin-deep|green|blue|steel] [--travel 1.0] [--out ramp.hex] [--json]
uv run scripts/pixel_palette.py ramp-check <palette或文件> [--strict] [--json]
uv run scripts/pixel_palette.py snap <img> --palette <preset|.hex|.gpl|hex列表> \
  [--dither none|bayer2|bayer4|bayer8|floyd|atkinson] [--strength 1.0] [--alpha-threshold 128] \
  [--keep-alpha] [--clean-orphans] [--dedupe-oklab 0.0] [--indexed] [--out out.png] [--json]
uv run scripts/pixel_palette.py swap <img> --from <hex,hex,...> --to <hex,hex,...> \
  [--tolerance 0.0] [--sort-by-lightness] [--out out.png] [--json]
```
- `extract` 用 OKLab 加权 k-means + **簇内加权 medoid**（全部是原图真实颜色，非均值泥浆），按 L 排序输出 `.hex/.gpl/swatch.png`。
- `snap` 清洗顺序：默认硬化 alpha（除非 `--keep-alpha`）→ 可选去近色 → OKLab 最近色/抖动映射 → 可选 `--clean-orphans` 在离散色板索引里做彩纸屑众数回填 → 保证离板色 = 0。输出 `<name>_snapped.png`（默认）与 `<name>_compare.png`。
- `snap --indexed`：输出 mode-P PNG，**索引 0 = 透明（PNG transparency=0）**，色板颜色在索引 1..N。

### 3.3 `pixel_pipeline.py` — 资源与瓦片管线
```bash
uv run scripts/pixel_pipeline.py slice <img> --cell WxH [--margin N] [--spacing N] [--trim] [--out DIR] [--allow-partial]
uv run scripts/pixel_pipeline.py pack <PNG/目录/glob...> --out sheet.png [--layout maxrects|rows|columns] \
  [--columns N] [--padding 2] [--extrude N] [--pot] [--json-format hash|array] [--manifest m.json] [--manifest-out m.json]
uv run scripts/pixel_pipeline.py anim-check <img> [--cols N --cell-w W --cell-h H] [--durations ...] [--out-dir DIR] [--strict]
uv run scripts/pixel_pipeline.py autotile <tiles_dir或升序sheet.png> --mode blob47|wang16 --tile WxH --out-dir DIR \
  [--numbering auto|ordinal|mask] [--one-based] [--map-json map.json] [--allow-duplicates]
uv run scripts/pixel_pipeline.py seam-check <tile.png> [--grid 4] [--scale 2] [--ratio-max 1.5] [--strict] [--out DIR]
uv run scripts/pixel_pipeline.py slice-9 <panel.png> --center x,y,w,h [--out-dir DIR]
```
- `pack`：确定性 MaxRects-BSSF（或网格行列）+ 写后**逐像素回读校验**（`verified: true`）与 inner rect 不重叠。`--extrude N` 接收整数像素数（仅非动画 tile 图集用）。
- `autotile`：缺规范掩码或不同掩码像素完全重复 → **exit 2**（`--allow-duplicates` 可豁免重复）；输出 8×6（slot 47 透明）或 4×4 图集、`mask_lookup.json`（原始 256 掩码全映射 + 1-based `asepriteTileIndex`）、Tiled `autotile.tsj`（wangid 顺序 `[N,NE,E,SE,S,SW,W,NW]`）和 `test_scenes*.png`。
- `seam-check --strict` 超阈值 exit 2；`slice-9` 验证四角无损并输出 Unity `border`（**L,B,R,T 顺序**）与 Godot margin 参数。

### 3.4 `pixel_study.py` — 参考图逆向风格
```bash
uv run scripts/pixel_study.py <reference.png> [--name my-style] [--palette-size 16] \
  [--scale auto|N] [--strip-checker] [--out DIR] [--save]
```
输出 `style-profile.json`（可直接喂 `--spec` 或 `--substyle`）、`palette.hex/.gpl`、**`logical_1x.png`（块众数还原的 1× 图）**、`study_sheet.png`。加 `--save` 存入 `references/styles/learned/<slug>/` 并更新 `index.json`。

## 4. Aseprite 原生 Lua 脚本（批量、无头、原生结构）

二进制优先用本仓库 `build-cli/bin/aseprite.exe`（或 `build-ui/bin/aseprite.exe`）；运行加 `-b`，测试/CI 设 `ASEPRITE_USER_FOLDER` 指向临时目录。`--script-param` 放在 `--script` 前。

```bash
# 1) 建原生骨架（groups/layers 顺序 = 从底到顶；tags = name:from:to:durMs:dir，1-based）
aseprite -b --script-param width=32 --script-param height=32 --script-param mode=indexed \
  --script-param palette=path/palette.hex --script-param groups="body,fx" \
  --script-param layers="base@body,highlight@body,spark@fx" --script-param frameCount=6 \
  --script-param tags="idle:1:3:150:pingpong;walk:4:6:80:forward" \
  --script-param slices="panel:2:2:20:20:4,4,12,12:10,10:uiPanel" \
  --script-param out=path/scaffold.aseprite --script scripts/lua/build_scaffold.lua

# 2) 转原生 INDEXED（槽 0 透明；RGB→新 Indexed 文档，保留层级/Tag/Slice；Indexed 原地则快照旧色板重映射）
aseprite -b --script-param input=path/scaffold.aseprite --script-param palette=path/palette.hex \
  --script-param out=path/indexed.aseprite --script scripts/lua/apply_indexed.lua

# 3) 按 Tag 导出（mode=per-tag 或 combined；禁 packed、不合并重复帧；输出 JSON 含 0-based frameTags/slices 和 manifest 精确时长）
aseprite -b --script-param input=path/indexed.aseprite --script-param outDir=out/tags \
  --script-param mode=per-tag --script-param jsonFormat=hash --script scripts/lua/export_tags.lua
```
- 像素填充/细修可用 MCP `pixel_map`（live 或 file 模式），或无头 `-b` 自写小 Lua（用 `img:putPixel(x,y,...)` 后在内存 `Image` 上算完再赋 `cel.image`）。详细参数与 Lua API 实证事实见 `references/pipeline-and-components.md` §1–2。

## 5. 多风格与参考图学习入口（快速选择风格卡）

- 硬件 STRICT（默认锁硬件色板与零 AA）：`bit-1`（1-bit）、`gameboy-dmg`（GB 橄榄绿）、`nes-8bit`（单精灵 4 色预算）、`genesis-md`（MD 16 色硬黑边）、`pc98-dos`（PC-98 16 色重棋盘）、`cga-retro`（CGA 4 色）、`pico8`（全屏 16 色 128×128）、`snes-16bit`（16 色 selout，色板借 R64）。
- 艺术 INSPIRED：`dither-heavy`（受控大抖动）、`isometric-eboy`（2:1 等距城市）、`pixel-noir`（黑白猩红 noir）、`luminous-hd`（深暗底发光色环）、`hi-bit-modern`（现代动作 hi-bit）、`clean-flat`（干净平涂簇）、`roguelike-tiles`（地牢瓦片）、`handheld-dither-noir`（4 灰网点叙事）、`pastel-dream`（粉彩治愈）、`arcade-90s`（CPS-2/街霸硬切高光）、`monochrome-ramp`（单色相 6 阶）、`hd2d-sprite`（HD-2D 干净精灵本体）。
- 用户给了一张参考图说“照这个风格画”：先 `uv run scripts/pixel_study.py ref.png --name <slug> --palette-size N --save`，再让新资产在 1× 下用 `--substyle <slug>` 审计，并同时读参考图的 `references/styles-and-unified-art.md` §3 母题与色彩规则。

## 6. 许可与署名

自有代码与文档采用 MIT（见 `LICENSE`）。借鉴/参考的开源项目归属与艺术家色板署名见 `THIRD_PARTY_NOTICES.md`：使用具名艺术家色板（DB16/DB32、Endesga、Sweetie16、Resurrect64、AAP-64、Apollo 等）分发游戏时，请在游戏 Credits 标注色板名与作者。
