# 反 AI 味、审计器判读与故障排查（anti-ai-and-debug）

适用：图有“AI 味”说不清哪里怪、审计报 FAIL/WARN 看不懂、清洗参考图、排查脚本或 MCP/Aseprite 联调报错时阅读。

## 1. AI 味的根因与六类痕迹目录

AI 味不是“画得不够细”，而是**模型替你做错了决定**：连续空间扩散 → 下采样平均，天然产生像素尺度混杂、色板膨胀、边缘平均糊、色块内彩纸屑和均匀细节密度。提示词加“像素风、干净、8-bit”救不了平均误差——**只有规格数字化 + 脚本测量 + 定点修像素有效**。

**四层生成机理根因（证据链见仓库 `aseprite-docs/pixel-aesthetics-ai-slop-and-craft-tools-2027.md`）**：
1. **表示层**：主流 LDM 在 VAE 8× 压缩潜空间训练/去噪（arXiv:2409.17565），1px 硬边不在潜空间词汇表里；latent 非线性且空间纠缠（PELC，arXiv:2512.05198），**蒙版/img2img 局部潜空间混合会外溢色漂**，所以修像素只在 1× 像素域改；DiT 擅长低频语义、弱于高频像素信号（DiP/DeCo），故「低频构图交模型、高频 1px 离散决策交人与确定性算法」。
2. **引导层**：CFG 更新项的平行分量与高能量推高饱和度/对比（APG arXiv:2410.02416、EP-CFG arXiv:2412.09966）——AI 图天生「烧色」，**不要照抄它的饱和度起色板**。
3. **策展层**：LAION-Aesthetics 打分器训练标签 ~60% 摄影比赛 AVA + 34% AI 社区 SAC，被 FAccT 审计（arXiv:2601.09896）证实偏向西方/日本摄影写实与甜图；叠加 `pixel art` 标签混入大量矢量平涂伪像素、随机 crop/resize 切碎网格——模型学到的是「往插画表面撒小方块」，不是统一网格。
4. **对齐与时空层**：L1/L2 均值化抹平微纹理与 SSS、混杂光源退化成全向平光（像素上就是枕形光）；RLHF/DPO 奖励黑客（Goodhart 定律）奖励高饱戏剧光甜图，`8k masterpiece photorealistic` 质量词反而强化塑料 asset 感；逐帧独立采样直接造成武器换手与像素沸腾（提示词写「保持一致」基本无效，须靠部件分层与关键帧差分解决）。

| 类别 | AI 痕迹（现象） | 对应审计项 | 量化信号（默认契约下） | 正确修法 |
|---|---|---|---|---|
| G 网格/尺度 | 混像素尺度（mixels）、非整数缩放、2×2 块与 1px 细节混排 | `grid` | `transitionGCD`（所有过渡位置 GCD）≥2 时给 **INFO**（疑似整体 k 倍放大，先用众数块降采样）；混尺度参考 `mixelWindowRatio` | 能过 run test（过渡 GCD=k 且块内众数一致率 ≥98%）→ 块众数降采样回 1×；不能过 → **禁止硬 snap，按 1× 临摹重画** |
| C 颜色/色板 | 色数爆炸、离板脏色、近重复色成堆、明度-only 色带（只压暗不换色相）、亮部惨白、等明度异色糊汤 | `palette`, `value` | 传 `--palette` 默认 `paletteLock=true`：离板（OKLab 最近色距 >0.004）比例 >0 → **FAIL**；`usedColors > maxColors` 且 `hardColorBudget` → FAIL；近重复色对（ΔE<0.02）超 15% → WARN；`dynamicRangeL < minDynamicRange` 或中间调占比 >0.85 → WARN；相邻异色像素对 `|ΔL|<0.08` 占比 `lowContrastBoundaryRatio > 0.35`（`lowContrastBoundaryMax`）→ `value` WARN 并给边界坐标 | 先砍色到预算 → 锁色板 `snap` → 用 `ramp` 按色系方向重做色相旅行；等明度异色块拉开 ΔL≥0.08 |
| C 色彩光晕 | 外圈灰白/灰黑边（半透明底或缩放抗锯齿边）、灰边饱和度低于内部 | `alpha` | `hardAlpha:true` 时任何半透明像素 → **FAIL**；外圈 S<0.12 且比内部亮 >0.22 的 halo 像素 >4 → WARN | 硬化 alpha（阈值 128）→ 用色板内中间色替换 halo 边像素 |
| X 笔触/簇 | 彩纸屑（色块里孤立异色点）、簇碎成一地孤点 | `clusters` | 8 邻域同色孤点比例 `orphan8Ratio` >0.05 WARN / >0.10 FAIL；彩纸屑（同色 8 连通簇 ≤2px、≥7 非透明邻、主导邻色 ≥4、非顶亮 15% 高光色、不在 `--keep-points` 中）比例 `confettiRatio` >0.04 → **FAIL** | `snap --clean-orphans` 用邻域众数回填（**绝不挖透明洞**）；手工把独立高光/眼睛确认后传 `--keep-points` 豁免 |
| E 边缘/光影 | 枕形光（同心环）、色带平行梯田（banding）、hugging、乱 AA、jaggie、错描边 | `lighting`, `banding`, `edges`, `outline` | 光质心余弦 `< -0.25` → 光方向反 WARN；枕形光 `r(L,d) ≥ pillowR(0.38)` 且暗环覆盖 `≥0.60` → WARN；长共线平行边界 ≥4 对或内环暗占比 ≥0.70 → banding WARN；`aa:none` 时 AA 桥像素比 >0.015 → `edges` WARN；`outline` 契约不符 → WARN | 先修明暗交界斜切方向 → 删多余内暗圈 → 去肘部修 run 单调 → 最后只在非 45° 内部台阶补 AA |
| S 结构/细节 | 均匀细节密度（处处精雕细琢无安静区）、滥用棋盘抖动、无意义对称 | `detail`, `dither` | 自适应块边缘密度 `CV < detailCVMin(0.30)` 且 `mean > detailMeanMax(0.95)` → WARN；`ditherPatchRatio > ditherPatchMax`（`none` 时 0.12，`selective` 0.25，`heavy` 1.0）且棋盘块 ≥2 → WARN | 删掉背景/非焦点 50% 的纹理像素，把细节集中到视觉焦点；抖动缩回过渡带 |
| D 动画/帧间 | 跨帧色板漂移、像素沸腾、全身同步起伏、节拍器帧时、脚底下陷上浮 | `animation`（跨帧） | 色集合对第 1 帧 Jaccard `<0.85`（锁色板契约 `<1.0` → **FAIL**）；相邻帧 churn `>0.45` → WARN；脚底 y 极差 `>2px` → WARN；`forbidUniformDurations` 且帧时全相等 → WARN | 锁同一调色板再逐帧映射；先定 1 张完美关键帧再复制改局部差分；重排非均匀 durations |

### 1.1 为什么“一个指标不定罪”与“用风格契约判阈值”是铁律
- **顶亮 15% 色豁免**：刻意高光/眼神光往往就是 1px 高亮像素，若一刀切删孤点会先杀死高光，所以彩纸屑规则豁免色板最亮 15% 的色，也支持 `--keep-points x1,y1,x2,y2`。
- **风格阈值不同**：手工铜版 1-bit 和 PC-98 就是要大面积棋盘抖动（契约 `ditherPatchMax` 0.6–1.0）；`clean-flat` 才用 0.12。拿 `clean-flat` 去审 `dither-heavy` 是使用者用错了尺子。
- **`aiRiskScore`（0–100）只是排序参考分**，决定 PASS/FAIL 的是 `checks[*].status`（`summary.fails`）。交付硬门槛：`summary.fails == 0`，并尽量把 `summary.warns` 压到 ≤1–3 且每个 WARN 都能解释原因。

## 2. 反向补丁式修复顺序（从根到叶，不要反着修）

修一张“AI 味”图严格按以下 8 步执行，每步只解决对应层的问题，避免后一步破坏前一步：

1. **还原网格与逻辑尺寸**：若图是放大图，先确认整数倍率并用众数块降采样到 1×（或 `pixel_study.py` 读 `scale` 后用块众数）。非整数倍率或 run 散乱 → 把图当参考在 1× 画布重画，不硬 snap。
2. **硬化透明通道与去 halo**：`alpha` 阈值 128 转纯 0/255（除非用户明确要求保留半透明），清理边缘白/灰边像素。MCP/工具里用 `pixel_palette.py snap`（默认硬化 alpha）或 `fill_area` 点改。
3. **定色板并量化锁板**：先确定目标色板（`.hex` 或内置 preset），用 `pixel_palette.py extract` 看现图色板分布，再 `snap --palette ... --clean-orphans --dedupe-oklab 0.03 --out clean.png`。默认 `dither=none`（**清洗 AI 图不要顺手开 Floyd-Steinberg**，否则把脏扩散进每个像素）。
4. **清彩纸屑与碎簇（回填，不挖洞）**：`--clean-orphans` 已在离散色板索引上把 ≤2px 被包埋彩纸屑回填为邻域众数色；剩下的孤点看 `audit_sheet.png` 红/黄标注，逐个人工判断“删它还是给它扩成 2×2/L 簇”。独立眼睛/高光用 `--keep-points` 豁免。
5. **修 Notan 明度与光源方向**：去色看三值 Notan → 拉大明暗跨度（暗部压到暗 ramp、亮部集中）→ 高光/暗部质心方向对准契约 `light` → 把沿轮廓等厚一圈的暗部改成斜切明暗交界线，消灭枕形光与 hugging。
6. **修描边、台阶与 AA**：按契约 `outline` 统一外轮廓策略与描边色 → 删 1px 线上的 2×2 肘部、把回跳 run（`2,1,2`）修成单调或周期交替 → 消灭长直平行的 banding → 最后只在 >1px 非 45° 内部台阶补 AA（外轮廓贴透明处不 AA）。
7. **调细节节奏与抖动**：删掉背景与非焦点区的碎点，把高频小簇集中到焦点；抖动只留在允许区域和过渡带。嫌乱时执行 Slynyrd 刹车原则：**删像素，不加像素**。
8. **动画跨帧收口**：所有帧统一用第 1 步的同一张 `.hex` 色板 `snap`（绝不逐帧各自 `extract`），再跑 `anim-check` 与 `pixel_audit --sheet` 看 `animation` 项；修脚底漂移与均匀帧时，补 pass 关键姿。

### 2.1 一键清洗命令模板（对“准像素图/缩小图”，已过 run test）
```bash
# 1) 色板提取（仅用于探索色板，--exclude 可排除背景色；--strip-bg 去主边框底色）
uv run scripts/pixel_palette.py extract ref.png -n 16 --strip-bg --out-prefix out/pal --json

# 2) 量化到目标色板 + 硬化 alpha + 彩纸屑邻域回填 + 轻度去重（不加扩散抖动）
uv run scripts/pixel_palette.py snap ref.png \
  --palette dawnbringer-32 --dither none --clean-orphans --dedupe-oklab 0.03 \
  --alpha-threshold 128 --indexed --out out/clean.png --json
# 默认输出文件（不写 --out 时）：ref_snapped.png，外加 ref_compare.png（左原图右清洗对比图）
# --indexed 额外存为 mode-P 的索引 PNG（色板槽 0 透明）

# 3) 12 项审计 + 诊断面板（--strict 时有 FAIL 退出码 = 2）
uv run scripts/pixel_audit.py out/clean.png --substyle clean-flat --strict \
  --json-out out/audit.json --report-dir out/audit
```

## 3. `pixel_audit.py` 输出与 `audit_sheet.png` 判读指南

### 3.1 JSON 关键字段
- 顶层：`ok`（无 FAIL 即 true）、`grade`（A/B/C/D 参考评级）、`aiRiskScore`、`specId`、`size`、`frames`。
- `checks.<id>`：`status`（`PASS` / `WARN` / `FAIL` / `INFO`）、`value`（主测量值）、`threshold`、`details`（该指标细分测量）、`sampleCoords`（最多 50 个代表问题像素 `[x, y]` 坐标，合并了各帧问题点）、`hint`（中文修复提示）、`perFrameStatuses` / `worstFrameIndex`（多帧时）。
- `checks.animation`：单帧输入时 status 为 `INFO`（正常，不算警告失败），`details.frames: 1`。
- `summary`：`fails`、`warns`、`text`（中文一句话总结）、`priorities`（优先修的最多 3 项）。
- 退出码：默认审计只打印报告，退出码 `0`；加 `--strict` 且 `fails > 0` → 退出码 **`2`**；脚本自身参数/IO/未捕获异常 → 退出码 **`1`** 并在 stderr 输出 JSON `{"ok": false, "error": "..."}`。
  - CI 判定规则：**`rc == 2` = 美术检查不通过；`rc == 1` = 脚本/参数错误（先修命令或路径，别去改画）**。

### 3.2 `audit_sheet.png` 6 格面板（用 Read/视觉工具直接看这张图）
1. **原图**（最近邻放大）
2. **OKLab L 明度灰度图**：看受光/背光是否分离、有没有枕形同心环
3. **三值 Notan 海报化**：看黑白大块是否成型
4. **簇诊断图**：黄标 8 邻域孤点、红标彩纸屑
5. **问题坐标覆盖层**：红 = 对应 FAIL 项坐标，橙 = WARN 坐标（对照坐标精准修像素）
6. **光照质心图**：高光质心、暗部质心与声明光向箭头（箭头方向反了立刻可见）

### 3.3 常见误报场景与正确处理（不要乱改阈值掩盖真问题，也不要硬吃误报）
- **刻意留的 1px 眼睛/星光被报孤点**：眼睛与背景对比大通常落在顶亮 15% 高光豁免内；若仍报，用 `--keep-points x,y` 豁免并在交付说明里写明是刻意高光。
- **12× 放大预览图被审出“像素块内像素数翻倍 / 颜色怪”**：你拿放大图审了！审计器永远审 **1× 逻辑图**。若只有放大图，`transitionGCD` 会给 INFO 提示 k 倍放大，先降采样回 1×。
- **用 `clean-flat` 去审 PC-98 或 1-bit 大图，报一堆 dither WARN**：传对应的 `--substyle pc98-dos` / `bit-1`。
- **NES 整屏背景色数超过 4 报 `maxColors`**：`nes-8bit` 预设 `maxColors:4` 是给**单精灵资产**的预算；整屏场景按 16×16 属性块拆成单块审计，或自定义 spec 把 `maxColors` 改到屏幕预算。
- **跳跃帧报脚底线漂移**：`footDriftMax` 只对“脚底不离开地面”的 idle/walk 有意义；跳跃/飞行/击倒动画在自定义 spec 中把 `footDriftMax` 调到最大允许跳跃高度（如 16）或忽略该项。

## 4. 双向实测校准记录（2026-12-28，本机实测数据，非理论值）

本技能阈值经过“干净样本不误报 + 注入缺陷必命中”双向测试调准：
- **干净球体**（6 色暖色带 + 深酒红描边 + 左上高光簇）与**干净骑士角色**（DB32 子集、0 半透明）：均为 **0 FAIL / 0 WARN，aiRiskScore = 0**。
- **注入 23 个中低明度彩纸屑**：审计报 `clusters` FAIL，`confettiCount = 23`（命中 **23/23**），`sampleCoords` 命中率 1.0，`confettiRatio` 5.13% > 4%；`pixel_palette.py snap --clean-orphans` 清理后 **23 → 0** 且离板色为 0。
- **注入 50% 离板色**：`palette` FAIL 且给出精确 `sampleCoords`。
- **注入半透明像素**：`alpha` FAIL。
- **注入同心环枕形光**：`lighting` WARN，`r(L,d)=0.954`、暗环覆盖率 `1.0`。
- **注入包裹暗环**：`banding` WARN，`innerRingDarkRatio = 1.0`。
- **注入重棋盘抖动**：`ditherPatchRatio` 0.395 触发 WARN。
- **Python 工具箱回归**：`29/29` 项通过；**Aseprite 真机 `-b` Lua 测试**：`37/37` 项通过（原生 Indexed、槽 0 透明、层级/Tag/Slice center/pivot 持久化、导出像素逐点相等、原地 Indexed 重映射、导出 sheet 接审计）。
- **2027-01-02 增补校准（`lowContrastBoundaryRatio` 与色集中度字段）**：干净球体 `lowContrastBoundaryRatio=0.0`、干净角色 `0.1863`（两者均保持 **0 FAIL / 0 WARN**，证明阈值 `0.35` 不误伤合法相邻色阶）；等明度三色带与等明度四宫格（OKLCH `L=0.62` 色相 25/145/265/205）`ratio=1.0` 均触发 `value` WARN；隔离动态范围/中间调后低对比单门控实测 `ratio=0.8209` WARN、放宽阈值 `lowContrastBoundaryMax=0.99` 后 PASS。专项测试 `7/7` + 基线 `29/29` 通过。同时实测否决「静态 L 形三像素角尖计数」做 doubles 告警（干净球体 161 处、干净角色 34 处正常台阶天然是 L 角），详见 `aseprite-docs/bugs.md`。
- 20 个内置子风格契约全部通过“别名解析 + 色板加载 + 色板 snap 后离板色=0 + 审计跑通”冒烟。

## 5. 混合管线：AI 概念图 / 外部素材 → 干净像素资产（边界要写死）

1. 先写 PixelSpec 与锁定色板（16–32 色），定目标逻辑画布（如 48×48）。
2. 用 ImageGen 生成概念图时提示词只追求：**比例、剪影姿势、明暗分布、色块位置**——概念图绝不用 LANCZOS/双线性直接缩成 32×32 当成品（出来必糊 + 色爆）。
3. 对预缩放/准像素图先做 **run test**（抽若干水平/垂直行，检查同色 run 长度是否都是同一整数 `k` 的倍数或过渡位置 GCD = `k`）：
   - **通过（档 1：整数精确网格）**（且 `pixel_study.py` 报 `scaleConfidence: exact`，k×k 块内众数一致率 ≥98%）：按 k×k **块内众数投票**还原 1×（直接取 `pixel_study.py` 输出的 **`logical_1x.png`**，或自行用 numpy reshape+众数块抽样——**禁用块均值**，均值会吃掉 1px 描边）。然后走 §2.1 `snap` → `audit`。
   - **档 2（非整数倍率的变形伪像素，规划算子 `fxd.grid_snap`）**：若图明显画在规则网格上但整体被非整数倍缩放（块宽在 `[0.75p, 1.25p]` 漂移）并带轻模糊，整数 GCD 会失败。**完整 `fxd.grid_snap` C++ 算子规格**（自相关/梳状谱估 pitch → DP 切点约束 `[0.75p, 1.25p]` 最大化切点梯度能量 → 中心加权众数禁均值 + alpha 阈值多数二值化 → 可选 `extract_palette`/`map_palette` 锁板 → 输出 `gridConfidence`）见仓库研究长文 `aseprite-docs/pixel-aesthetics-ai-slop-and-craft-tools-2027.md` §5.4。**在 C++ 算子落地前，当前仓库手工处理只有两档可走**：跑通整数块众数或走档 3 临摹；若自行用 Python 实现 DP 切点恢复，必须 `gridConfidence ≥ 0.85`（格内中心众数纯度 + 切点/非切点梯度比综合）才允许自动采用，且对无网格照片须拒绝硬套。
   - **不通过（档 3：无可用规则网格）**（扩散软块缩放边缘过渡无公因数，检测器常对同一图给出 2× 分歧结果）：**停止自动量化**，把概念图放进 Aseprite 当低不透明度参考层（`opacity = 80` 左右的参考层或并排对照图），在 1× 目标画布上按 **剪影 → 大色块平涂 → 簇修形 → 闭塞与高光 → 选择性内 AA** 重新画一遍。重画后用 `pixel_audit.py` 验收。

### 5.1 原生像素生成路线（Retro Diffusion / RD Flow 64 / SpriteForge）的位置与红线
- 除「高分辨率扩散 + 转译」外，2026 末已有**直接在 1× 像素网格与色板索引上生成**的路线：
  - **Retro Diffusion（Astropulse）**：RD Lite/Core/Pro（12–512px、支持 hex/.gpl/.pal 锁色板、官方 MCP `mcp.retrodiffusion.ai/mcp`）；开源权重 **RD Flow 64** 直接在 64×64 生成、每像素从随图色板挑（平均约 37 色）、真 alpha。**许可红线**：代码 MIT，但模型权重为 **RD Flow 64 Model License 1.0（非商业）**——权重不可用于商业付费托管服务，商用前必须核对官方最新许可条款或改用官方付费 API。
  - **LLM 网格索引放置（如 SpriteForge 路线）**：LLM 直接输出色板索引矩阵（最佳 8–32px，上限 64px），无扩散无下采样、锁色板，适合小图标/小精灵/Wang 地形；>64px token 成本与注意力一致性下降。其页面对比扩散样品的「29 色 12% 棋盘 vs 7 色 2% 棋盘」为**厂商自测数据**，引用须注明属性。
- **铁律不变**：原生像素生成只解决「对齐网格 + 控制色数」，**不保证无彩纸屑、簇形干净、光向统一、无枕形光，也不解决跨帧换手**。产出仍须锁色板 `snap` 并过 `pixel_audit.py` + `view_sprite({critique:true})`（5 联审查图）与换背景人工复核。

## 6. 本机环境与 Aseprite / MCP 联调坑（源码与实测结论）

- **Python 必须用 `uv run`**：本机无裸 `python`/`pip`；脚本已带 PEP 723 依赖头（`pillow>=10, numpy>=1.26`），直接 `uv run scripts/xxx.py ...`。若用 `uv run python -c` 临时脚本必须加 `--with pillow --with numpy`。
- **不要用 Bash heredoc / 复杂内联引号喂 Python 或长中文文本**：易引号断裂或挂死；写临时 `.py`/`.json`/`.lua` 文件再执行。管道前加 `set -o pipefail` 防 `| tail` 吞非零退出码。
- **Python 3.14 `argparse`**：`help=` 字符串里不能出现未转义的 `%`（如 `50%` 会抛 `ValueError: badly formed help string`）；写 `50-percent` 或 `50 percent`。
- **本仓库 Aseprite 二进制路径与便携目录**：
  - 无头批处理推荐 `build-cli/bin/aseprite.exe -b`；GUI 便携模式为 `build-ui/bin/aseprite.exe`（因 `build-ui/bin/data/` 存在，它的 `aseprite.ini`、`extensions/`、`sessions/` 都在 `build-ui/bin/` 下，**不是 `%APPDATA%\aseprite`**）。
  - 批处理脚本始终注入 `ASEPRITE_USER_FOLDER` 指向临时目录，避免污染用户真实配置与触发权限弹窗。`-b` 下 `security.cpp` 不弹权限框。
- **Aseprite Lua 陷阱清单（已在源码 `security.cpp` / Timer 宿主验证）**：
  - `Timer` 回调键是小写 **`ontick`**，不是 `onTick`。
  - Timer 回调由 C++ 以 `lua_pcall(L, 0, 0, 0)` **零参数**调用：`function(t) t:stop() end` 里的 `t` 是 `nil`！一次性停止必须用 upvalue 捕获 timer 引用再 `:stop()`。
  - **禁止裸 `pcall(io.open, ...)`**：会让 `security.cpp` 的 `ask_access` 取到 `source="=[C]"` 当作脚本路径，导致权限 SHA1 不命中并弹窗；必须写 `pcall(function() return io.open(path, "r") end)`。
  - `io.open` 写 JSON 必须自己正确转义双引号/反斜杠/控制字符（参考 `pixel_lib.jsonEscape`）。
  - `l.isImage` / `l.isVisible` 是属性不是方法；`l.parent` 对顶层图层返回 `nil`（不是 root group）；`Sprite.colorMode` 无 setter。
  - `run_lua` 内包 `app.transaction` 在本版本（1.3.18）有吞原地像素编辑撤销记录的问题——普通像素批改用 MCP `pixel_map`/`draw_pixels` 或直接在 `Image` 内存对象画完一次性赋 `cel.image`。
- **多客户端共享 GUI 画布（双桥已分离端口）**：`unified` 桥默认端口 9123，`gamefx` 桥 9124，绝不能改回同一端口。多个 MCP 客户端连同一 GUI 时，`LiveBackend` 自动回退临时端口，桥 3s 轮询自动选主；另一客户端要接管画布调 `live_status({claim:true})`（约 3s 内切换），不要写 `pinPort=true` 死磕固定端口。stdio 会话默认 `repin:false`，画师手动切换标签页会触发 `ACTIVE_SPRITE_CHANGED` 保护（切标签页的 `exec`/`run_lua` 传 `{mutating:true}`）。
- **Windows 重编锁文件（EPERM）**：运行中的 MCP server / GUI 会锁住 `.exe`。重编 `aseprite-mcp.exe` 前先确认并结束对应路径残留进程（不要强杀当前正在对话的会话进程），或改好 `dist/` 后提示用户重连连接器再编译。C++ 增量重编用 PowerShell DevShell（`Microsoft.VisualStudio.DevShell.dll` + `Enter-VsDevShell`），不用沙箱禁调的 `cmd.exe`。
