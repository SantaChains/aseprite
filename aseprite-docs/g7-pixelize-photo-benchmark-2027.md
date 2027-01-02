# G7 照片 / 渲染图转像素管线（`pixelize_photo` / MCP `pixelize_image`）六类基准与盲测目检报告

日期：2027-01-02 · 分支：`game-fx` · 基准对应内核提交：`a378262bc`（`fxd.pixelize_photo` 当前管线默认值） · 配套归档目录：`aseprite-docs/benchmarks/g7/`

## 0. 结论速览（先给结论，不粉饰）

1. **硬契约与数值验收全部通过**（以 `a378262bc` 的**管线默认参数**实测，基准脚本不覆盖任何算法阶段默认值）：
   - 12/12 组（6 类图像 × `auto32`/`endesga32` 两种色板）在三种碎点口径下，对 ImageMagick 两步法（`im_fs`）、ImageMagick 无抖动法（`im_nodither`）与 Lospec 式均值法（`lospec_box`）的下降率**全部 ≥ 70%**：
     - 孤立碎点**连通块数量**（面积 ≤2px）降幅：全 36 个对比格最小 **83.8%**；
     - 面积 ≤2 连通块**占比** `rComp4` 降幅：全 36 格最小 **72.0%**；
     - 碎点**像素占比** `rPix4` 降幅：全 36 格最小 **84.9%**。
   - 非透明输出颜色严格 `⊆ P`（12/12 `subsetOk=true`）；跨独立进程重跑像素与色板 100% 一致；Lua `putPixel` 4× 预览逐像素验证为精确 NEAREST（零插值）。
2. **盲测目检必须分两段如实汇报**：
   - **第一版默认参数（提交 `3ecce04b0`）曾触发典型 Goodhart 陷阱**：碎点指标领先基线 80–99%，但盲评综合均分只有 **2.875**，三家基线全部 **4.000**——CLAHE 把肤色弄斑驳、`despeckle(minArea=3)`+Selout 把 2px 红瞳和鼻影抹成黑洞。我们**没有拿那组「指标达标」的结果直接交差**。
   - 随后做逐阶段归因消融并调优 `pixelize_photo` 专属默认参数（独立算子默认不动）。调优后盲评均分升至 **3.583**（+24.6%），人像（4.00）与风景建筑（4.00）追平基线最佳值，静物（4.00）、Blender 晶体（4.00）持平主流水平。
   - **仍落后基线的 2 类不藏**：高反差动漫 G7 仅 **2.50**（默认 `minArea=3` 清小簇 + Selout 把 96×96 下细小的红瞳压成两条黑杠），低饱和室内 G7 **3.00**（桌垫出现白色色阶斑块）；六类均值 G7 **3.583** vs 三家基线 **3.875–3.958**。规避配方见 §6。
   - 所有「目检评分」的评分主体均为**本会话多模态视觉模型单人评审（非真人评审团）**，先写评分 JSON 落盘再读取 `blind_key.json` 揭晓，拆盲前原始分数文件一并归档在 `results/` 供审计。
3. **规模与提交纪律**：按 M+M 两阶段主体拆分后，因基准暴露默认参数问题追加了两笔独立修复/调优提交（`3ecce04b0`、`a378262bc`），本次报告与归档素材再独立提交一笔；全程未 push。

## 1. 硬契约红线验证

| 红线 / 契约 | 验证方法 | 结果 |
|---|---|---|
| 输出颜色严格 `⊆ P` | 独立解码输出 1× PNG（`magick -depth 8 rgba:-`）逐像素比对色板 RGB 集合 | 12/12 `subsetOk=true`（含 Selout 与 despeckle 后） |
| 固定输入与色板 100% 幂等 | 同一配置启动两次**独立 `aseprite.exe -b` 进程**（第二次显式锁定色板），比较 RGBA 字节与 palette 数组 | 12/12 像素逐字节相同、色板数组完全相同 |
| 预览零插值 | 校验 Lua `putPixel` 逐块写出的 4× 预览 PNG 每个源像素对应 4×4 同色方块 | 12/12 `assertExactNearest` 通过；MCP e2e 亦断言 4× NEAREST |
| 几何 `fit="crop"` 非等比不拉伸 | 960×720（4:3）输入到 96×96（1:1）目标时，G7 报告 `crop = {x:120, y:0, w:720, h:720}`；Blender 256×256 为 `{x:0,y:0,w:256,h:256}` | 三家基线用**完全相同的 `-crop 720x720+120+0 +repage`** 窗口 |
| 纯线性链、每阶段可独立关闭 | `fx_op_test.cpp` 关闭全部可选阶段后 `stages == {"pixelate"}`；`despecklePolish=false` 恢复严格 8 项 `stages` | C++ 单测通过 |
| CLAHE 链内 `clipLimit ≤ 2.0` | `pixelizePhoto` 内强制 clamp 到 0..2.0；Lua 入参 0..10 兼容 | 通过 |
| 不改既有接口默认行为 | `map_palette` 默认 `lweight=1.0` 未动；独立 `pixelate` 默认 `box` 未动；独立 `despeckle` 默认未动；仅新接口 `pixelize_photo` / `pixelize_image` 的管线默认值调整 | 通过（既有单测与契约测试全绿） |
| 质量门禁 | `test-fx-op.bat`（合成图 4 连通碎点像素比 0.1396 → 0.0000）、`check-luals`、`npm run check`、`check:lua` | 全绿：42 文件 / 312 用例；Luacheck 210 文件 0 告警 |

## 2. 测试素材、来源与许可证（诚实标注，不冒充素材性质）

归档输入位于 `aseprite-docs/benchmarks/g7/inputs/`（清单与 SHA-256 见 `inputs/manifest.json`）：

| 类别（`id`） | 文件与尺寸 | 来源与作者 | 许可证 / 说明 |
|---|---|---|---|
| 人像 `portrait` | `portrait.png` 960×720 | Lorem Picsum #1027，作者 **Roksolana Zasiadko**（[Unsplash 页](https://unsplash.com/photos/LyeduBb2Auk)，下载 `https://picsum.photos/id/1027/960/720`） | Unsplash License（经 Picsum CDN 分发）；真实摄影。CIELAB 平均彩度 C* ≈ 7.18（低饱和肤色暗调人像） |
| 风景建筑 `landscape` | `landscape.png` 960×720 | Lorem Picsum #188，作者 **Wojtek Witkowski**（[Unsplash 页](https://unsplash.com/photos/1fpyA_z2woY)） | Unsplash License；真实城市雪景屋顶摄影 |
| 静物 `still_life` | `still_life.png` 960×720 | Lorem Picsum #292，作者 **Webvilla**（[Unsplash 页](https://unsplash.com/photos/hv1MrBzGGNY)） | Unsplash License；红洋葱切面、香草与胡椒粒静物 |
| 高反差动漫 `anime` | `anime.png` 960×720 | **ImageGen 文生图模型生成的原创测试图**（白发红瞳赛璐璐少女、夕阳、刀，非任何既有版权角色） | 自建测试图，非真实摄影、非人工手绘像素画；生成时消耗约 5–10 平台积分（已告知用户） |
| 低饱和室内 `interior` | `interior.png` 960×720 | Lorem Picsum **#445**，作者 **Aleksi Tappura**（[Unsplash 页](https://unsplash.com/photos/mCg0ZgD7BgU)，下载 `https://picsum.photos/id/445/960/720`） | Unsplash License；木桌、灰色桌垫、米白墙面与百叶窗。CIELAB 平均彩度 C* ≈ 12.00（彩色低饱和室内，非灰度图） |
| Blender 3D 渲染帧 `blender_render` | `blender_render.png` 256×256 | 本仓库自渲 Cycles GI 帧（晶体簇场景，含路径追踪噪声），源自本地 `try/blender-aseprite-mcp/render_raw.png` | 本项目自渲产物；含真实 GI 蒙特卡洛噪点 |

> 素材筛选诚实记录：`interior` 曾试过 Picsum #192（实际是黑白灰度图）和 #201（HSV S≈0.319 但不算低饱和彩色室内），最终换为 #445；Wikimedia Commons API 搜索因限流与 `cirrussearch-too-busy-error` 不可用，改用稳定的 Picsum CDN 直链 + `/id/445/info` 元数据接口核实作者与链接。

## 3. 对比方法、指标定义与盲测流程

### 3.1 对比方法（四家共享完全相同的色板 P 与裁剪窗口）

目标网格统一为 **96×96**，放大预览为 **4× NEAREST（384×384）**。每家基线都拿到 G7 实际使用的**同一个色板 P**（不给 G7 独占调色板红利），且都在 G7 报告的同一裁剪框上先做中心裁剪再缩放到 96×96：

- **`im_fs`（ImageMagick 两步法·带抖动）**：`magick in -crop WxH+X+Y +repage -filter Mitchell -resize 96x96! -remap palette.ppm`（ImageMagick 默认 Floyd–Steinberg 抖动）。
- **`im_nodither`（ImageMagick 两步法·无抖动）**：同上，加 `-dither None`。
- **`lospec_box`（Lospec 式均值法）**：`-filter box -resize 96x96! -dither None -remap palette.ppm`（块均值降采样 + 直接色板吸附）。
- 色板条件：`auto32` = G7 默认 `varbox` 在自身像素化网格上自动提取 32 色（并吸附真实色），提取后 P 原样交给三家基线；`endesga32` = 固定预设 Endesga 32 色，四家共用。

### 3.2 指标定义（全部同时报告，不只挑好看的）

对 96×96 输出用 4 邻域精确 RGB 相等做连通域（CCL）标记：

- **`speckComps4`**：面积 ≤2 像素的连通块**数量**（对应「孤立碎点数量」字面义）。
- **`rComp4 = speckComps4 / 总连通块数`**：面积 ≤2 连通块在全部连通块中的**占比**（对应括号内「面积 ≤2 的连通块占比」字面义）。
- **`rPix4`**：属于面积 ≤2 连通块的像素数 ÷ 非透明像素总数（碎点像素占比）。
- 另测 8 连通 `rPix8` 与 **色彩保真误差**：输出与同一窗口 Lanczos 缩到 96×96 参考图之间的逐像素平均 OkLab 欧氏距离 `meanOklabDEvsLanczos`（越小越贴近原图明暗与色相）。
- 下降率统一按 `drop% = (基线 - G7) / 基线 × 100%` 计算（正数 = G7 碎点更少；`analyze` 打印时曾把分母写反产生过 937% 之类的假数字，正式报告全部用标准公式并由脚本直接从 JSON 生成，无手抄）。

### 3.3 盲测流程与评分主体

- 每张盲图（`images/auto32/<cat>_blind.png`）从左到右为 **Reference（原图裁剪 Lanczos 缩略）+ Sample A / B / C / D**（四种方法随机洗牌排列，种子 `20270113 + hash(cat) + ...`，与预调优轮种子不同），每个格子为 384×384 精确 4× NEAREST 像素块，标签只写 `Sample A`–`D`。
- **评分主体**：本会话多模态视觉模型（Kimi-K3.2-Flash）单人评审，**不是真人评审团，也不是人工统计显著实验**。评分分 4 个维度各 1–5 整数分：`cleanliness`（干净度、无碎点/脏斑块）、`structure`（关键结构可读性）、`color`（色相明度贴合 Reference）、`pixelArt`（像素画块面感）。
- **盲态保护**：评分与评语先完整写入 JSON 文件落盘（`final_blind_scores_pre_unblind.json` / 上一轮对应文件），之后才读取 `blind_key.json` 映射方法名计算均分。两轮拆盲前的原始评分均保存在 `results/blind_review_*.json` 中。

## 4. 最终默认参数定量结果（`a378262bc`）

管线默认参数：① `adjust=true, contrast=0.05, clipLimit=0`（全局 L* 对比度开启，局部 CLAHE 默认关闭，可传 `clipLimit` 1.5–2 开启）→ ② `kuwahara=true, kuwaharaRadius=4, kuwaharaMode="classic"` → ③ `saturation=true, satBoost=0.15`（OKLCh + `gamutMapOklch`）→ ④ `edge=true`（源分辨率 DoG 后 max-pool 到 96×96）→ ⑤ `pixelMode="kcentroid"` → ⑥ `quantize=true, space="oklab", lweight=1.2, dither="nearest"` → ⑦ `despeckle=true, minArea=3, despecklePasses=2, keepSharpCorners=true`（`eraseOrphans` 链内恒 false）→ ⑧ `selout=true, dogThreshold=0.5, seloutStepL=0.06, seloutMinContrast=0.08, seloutMaxDeltaE=0.24` + 默认 `despecklePolish=true` 收尾。

### 4.1 `auto32`（共享 varbox 32 色自动色板）

| 类别 | G7 碎块数 / 基线 IMfs·IMno·Lospec | `rComp4` G7 / IMfs·IMno·Lospec | G7 `rPix4` / IMfs·IMno·Lospec | 数量降幅最小值（三家） | `rComp4` 降幅最小值（三家） | `rPix4` 降幅最小值（三家） |
|---|---|---|---|---|---|---|
| 人像 | **129** / 1317·1326·1419 | **0.174** / 0.731·0.724·0.734 | **0.0164** / 0.1755·0.1755·0.1889 | **90.2%** | **76.0%** | **90.7%** |
| 风景建筑 | **33** / 2053·2065·2370 | **0.058** / 0.803·0.813·0.834 | **0.0038** / 0.2636·0.2638·0.3032 | **98.4%** | **92.8%** | **98.6%** |
| 静物 | **60** / 1921·1944·2032 | **0.085** / 0.758·0.768·0.772 | **0.0075** / 0.2502·0.2558·0.2641 | **96.9%** | **88.7%** | **97.0%** |
| 高反差动漫 | **84** / 1767·1722·1874 | **0.179** / 0.797·0.798·0.820 | **0.0095** / 0.2300·0.2242·0.2406 | **95.1%** | **77.5%** | **95.7%** |
| 低饱和室内 | **30** / 1225·1241·1330 | **0.070** / 0.740·0.749·0.763 | **0.0038** / 0.1631·0.1651·0.1731 | **97.5%** | **90.6%** | **97.7%** |
| Blender 3D 渲染帧 | **4** / 378·321·396 | **0.035** / 0.731·0.740·0.772 | **0.0004** / 0.0474·0.0391·0.0489 | **98.8%** | **95.2%** | **98.9%** |


### 4.2 `endesga32`（共享固定 Endesga 32 色板）

| 类别 | G7 碎块数 / 基线 IMfs·IMno·Lospec | `rComp4` G7 / IMfs·IMno·Lospec | G7 `rPix4` / IMfs·IMno·Lospec | 数量降幅最小值（三家） | `rComp4` 降幅最小值（三家） | `rPix4` 降幅最小值（三家） |
|---|---|---|---|---|---|---|
| 人像 | **32** / 231·197·245 | **0.142** / 0.509·0.566·0.606 | **0.0042** / 0.0317·0.0280·0.0328 | **83.8%** | **72.0%** | **84.9%** |
| 风景建筑 | **25** / 621·507·656 | **0.078** / 0.623·0.635·0.685 | **0.0030** / 0.0836·0.0667·0.0855 | **95.1%** | **87.4%** | **95.5%** |
| 静物 | **37** / 759·906·970 | **0.074** / 0.666·0.711·0.719 | **0.0046** / 0.1033·0.1220·0.1296 | **95.1%** | **88.9%** | **95.6%** |
| 高反差动漫 | **41** / 648·684·819 | **0.154** / 0.653·0.720·0.755 | **0.0047** / 0.0854·0.0880·0.1049 | **93.7%** | **76.4%** | **94.5%** |
| 低饱和室内 | **30** / 364·277·340 | **0.129** / 0.541·0.573·0.637 | **0.0034** / 0.0498·0.0400·0.0479 | **89.2%** | **76.1%** | **91.6%** |
| Blender 3D 渲染帧 | **11** / 193·119·127 | **0.131** / 0.578·0.773·0.738 | **0.0012** / 0.0270·0.0165·0.0167 | **90.8%** | **77.3%** | **92.8%** |


> 注：表格中「最小值（三家）」指对 `im_fs`、`im_nodither`、`lospec_box` 三家基线各自下降率三者中的最小值（因此通过它就保证三家全部 ≥70%）。三类色板下全部 36 格在三个口径上均超过 70% 阈值；其中余量最小的格子是 `endesga32/人像` 对 `im_fs` 的 `rComp4` 降幅 **72.0%**。8 连通口径（`rPix8`）在多数 G7 输出中已为 0.0000。

### 4.3 色彩保真误差（对 Lanczos 参考图的平均 OkLab ΔE，越低越像原图）

| 色板条件 | 类别 | G7 平均 OkLab ΔE ↓ | IM-FS ΔE | IM 无抖动 ΔE | Lospec ΔE |
|---|---|---|---|---|---|
| auto32 | 人像 | 0.0235 | 0.0141 | 0.0139 | 0.0138 |
| auto32 | 风景建筑 | 0.0613 | 0.0253 | 0.0252 | 0.0261 |
| auto32 | 静物 | 0.0603 | 0.0370 | 0.0365 | 0.0360 |
| auto32 | 高反差动漫 | 0.0497 | 0.0306 | 0.0306 | 0.0310 |
| auto32 | 低饱和室内 | 0.0345 | 0.0159 | 0.0159 | 0.0155 |
| auto32 | Blender 3D 渲染帧 | 0.0233 | 0.0196 | 0.0190 | 0.0190 |
| endesga32 | 人像 | 0.1013 | 0.1161 | 0.1103 | 0.1100 |
| endesga32 | 风景建筑 | 0.1819 | 0.1886 | 0.1893 | 0.1888 |
| endesga32 | 静物 | 0.1216 | 0.1176 | 0.1169 | 0.1165 |
| endesga32 | 高反差动漫 | 0.1530 | 0.1661 | 0.1671 | 0.1668 |
| endesga32 | 低饱和室内 | 0.1398 | 0.1485 | 0.1489 | 0.1490 |
| endesga32 | Blender 3D 渲染帧 | 0.1433 | 0.1560 | 0.1597 | 0.1598 |


解读：`auto32` 下 G7 的 OkLab ΔE 略高于纯缩放+吸附基线（Kuwahara 主动平滑纹理、换干净色块的代价，人像 ΔE 仅 0.0235 接近基线 0.014）；`endesga32` 下四家 ΔE 普遍偏大（0.10–0.19）是因为 Endesga 32 是偏饱和的游戏色板，缺少自然肤色/米灰调，**而在这个固定色板上 G7 有 5/6 类的色彩误差反而低于三家基线**（人像 0.1013 vs 0.1103–0.1161、动漫 0.1530 vs 0.1661–0.1671 等），说明其 OKLCh 保色域映射 + 较大 `lweight` 在固定色板下对明度/色相方向保持得更好。

## 5. 盲测目检评分表（拆盲前评分已锁定）

### 5.1 最终默认参数（`a378262bc`）盲评结果

评分对象：`images/auto32/<cat>_blind.png`（对应揭晓后的带方法名大图 `images/auto32/<cat>_labelled.png`，供复核）。带方法名大图的固定列顺序为：`Reference crop (Lanczos)`、`G7 full chain (1x->x4)`、`IM Mitchell+FS remap (x4)`、`IM Mitchell -dither None (x4)`、`Box mean remap (Lospec, x4)`。

| 类别 | G7 均分（4 维：干净/结构/色彩/像素感） | IM-FS 均分 | IM 无抖动均分 | Lospec 均分 |
|---|---|---|---|---|
| 人像 | 4.00（4/4/4/4） | 3.25（3/4/3/3） | 4.00（4/4/4/4） | 4.00（4/4/4/4） |
| 风景建筑 | 4.00（4/4/4/4） | 4.00（4/4/4/4） | 3.50（4/3/4/3） | 4.00（4/4/4/4） |
| 静物 | 4.00（4/4/4/4） | 4.00（4/4/4/4） | 4.25（4/5/4/4） | 3.25（3/3/4/3） |
| 高反差动漫 | 2.50（2/2/3/3） | 4.00（4/4/4/4） | 4.00（4/4/4/4） | 4.00（4/4/4/4） |
| 低饱和室内 | 3.00（3/3/3/3） | 4.00（4/4/4/4） | 4.00（4/4/4/4） | 4.00（4/4/4/4） |
| Blender 3D 渲染帧 | 4.00（4/4/4/4） | 4.25（5/4/4/4） | 4.00（4/4/4/4） | 4.00（4/4/4/4） |
| **六类均值** | **3.583**（3.50/3.50/3.67/3.67） | **3.917**（4.00/4.00/3.83/3.83） | **3.958**（4.00/4.00/4.00/3.83） | **3.875**（3.83/3.83/4.00/3.83） |


**G7 各类盲图位置、得分与拆盲前评语原文**：

| 类别 | G7 盲图字母 | 四维分（干净/结构/色彩/像素感） | 拆盲前评语（原文未改） |
|---|---|---|---|
| 人像 | Sample D | 4/4/4/4 | 与 A/B 接近 |
| 风景建筑 | Sample D | 4/4/4/4 | 与 B 同级，远处细节略柔 |
| 静物 | Sample C | 4/4/4/4 | 与 A 同级 |
| 高反差动漫 | Sample B | 2/2/3/3 | 双眼变成两条生硬的黑色粗横块，红色虹膜几乎消失，五官崩坏 |
| 低饱和室内 | Sample D | 3/3/3/3 | 桌垫出现几块孤立的纯白色斑块、笔筒边缘过硬，色阶断层明显 |
| Blender 3D 渲染帧 | Sample B | 4/4/4/4 | 青色主晶体内有轻微斑块，整体干净 |


### 5.2 调优前第一版默认（`3ecce04b0`）盲评结果（作为对照证据保留）

评分对象：`images/pre_tuning_round2/<cat>_blind.png`，原始拆盲前评分存于 `results/blind_review_pre_tuning_round2.json`。

| 类别 | G7 均分（4 维：干净/结构/色彩/像素感） | IM-FS 均分 | IM 无抖动均分 | Lospec 均分 |
|---|---|---|---|---|
| 人像 | 2.25（2/3/2/2） | 4.00（4/4/4/4） | 4.00（4/4/4/4） | 4.00（4/4/4/4） |
| 风景建筑 | 2.75（3/2/3/3） | 4.00（4/4/4/4） | 4.00（4/4/4/4） | 4.00（4/4/4/4） |
| 静物 | 4.25（4/5/4/4） | 4.00（4/4/4/4） | 4.00（4/4/4/4） | 4.00（4/4/4/4） |
| 高反差动漫 | 2.50（2/2/3/3） | 4.00（4/4/4/4） | 4.00（4/4/4/4） | 4.00（4/4/4/4） |
| 低饱和室内 | 2.00（2/2/2/2） | 4.00（4/4/4/4） | 4.00（4/4/4/4） | 4.00（4/4/4/4） |
| Blender 3D 渲染帧 | 3.50（3/4/4/3） | 4.00（4/4/4/4） | 4.00（4/4/4/4） | 4.00（4/4/4/4） |
| **六类均值** | **2.875**（2.67/3.00/3.00/2.83） | **4.000**（4.00/4.00/4.00/4.00） | **4.000**（4.00/4.00/4.00/4.00） | **4.000**（4.00/4.00/4.00/4.00） |


### 5.3 两轮对比的结论

- 人像从 **2.25 → 4.00**、风景从 **2.75 → 4.00**、Blender 从 **3.50 → 4.00**，证明第一轮低分确实来自默认参数（CLAHE 局部直方图拉伸 + `mode` 众数 + `lweight=0.35` + 3 趟面积≤2 清洗 + 激进 Selout）而非 C++ 内核不可用。
- 动漫从 **2.50 → 2.50**（第一轮 Sample C 红瞳变黑斑得 2.50；最终轮 G7 为 Sample B 得 2.50，双眼呈两条黑色横块）。后续用**单因子消融矩阵**（证据图：`images/anime_eye_ablation.png`）查清：红瞳丢失**不是某单一阶段独有，而是 `kuwahara(radius=4)` 源图预平滑与后段网格清理叠加的交互结果**——只保留 Kuwahara r=4 而仅把 `min_area` 降到 2、关掉 Selout，眼睛仍是黑杠；而关掉 Kuwahara 的配合配方能保住红瞳（见 §6.2），代价是 `rComp4` 降幅不再满足 ≥70% 的通用指标。

## 6. 已知局限、机理分析与推荐配方（诚实校准）

### 6.1 为什么 `rComp4` 与保五官存在结构性冲突

当源图 720×720 缩到 96×96（每格对应 7.5×7.5 原图像素）时，一颗红瞳的虹膜高光在目标网格上常常只有 **2–4 个像素**。基线方法（Mitchell/box + remap，无 despeckle）保留了这些 2px 色簇，所以人眼看五官清楚——但精确同色 CCL 同时把平滑色带的细碎边界也算成了大量「面积 ≤2 碎块」（基线 `rComp4` 高达 0.51–0.79）。要把 `rComp4` 压低 ≥70%，`minArea=2`（只清 1px 单点）实测只能把 `rComp4` 降幅推到 48–55%，必须上 `minArea=3`（清 1–2px 簇）才够 72–95%。

### 6.2 推荐的场景化配方（在 `pixelize_image` 参数上直接传；均已实跑出图核对）

- **角色脸部 / 高反差动漫立绘（保眼睛优先，亲测红瞳保留）**：传
  `kuwahara: false, adjust: false, pixel_mode: "box", lweight: 1.0, min_area: 2, despeckle_passes: 1, despeckle_polish: false, selout: false`（`max_colors` 按需，基准用 32）。
  该精确组合在 `images/anime_eye_ablation.png` 第 2 行最右列（标签 `kuwOff desp(m2,p1) selOff`）实拍确认：**红色虹膜与瞳孔层次完整保留、肤色均匀、无黑色横杠**，观感接近 IM 基线。代价是面积 ≤2 碎块指标不再追求 ≥70%——**五官细节和碎点指标在这类图上不可兼得，应按用途选参数**。
  - 反面教训（也实测过，别踩）：**只改** `min_area: 2, despeckle_passes: 1, selout: false` 而保留默认 `kuwahara_radius: 4`（Kuwahara 仍开），眼睛依然是两条黑杠——因为 Kuwahara 在 720px 原图上已把细红瞳线并入了周围低方差肤色象限，后段再温和清理也救不回来。
- **写实人像 / 静物 / 场景转像素插画（默认均衡档）**：直接用当前默认参数即可获得干净色块与 ≥72% 碎块下降。
- **想要 §12.1 设想的强局部对比 / CLAHE 风格化**：显式传 `clip_limit: 1.5`（链内上限 2.0）；暗部噪点重的图注意 `pixel_mode: "kcentroid"` 比 `"mode"` 更稳。
- **Blender / 3D 渲染帧去噪**：默认参数即可把晶体内部 GI 噪点簇清得很干净（`auto32` 下 Blender 类碎块数从 IM-FS 的 **378** 降到 **4**，降幅 **98.9%**，`rPix4` 仅 **0.0004**）。
### 6.3 其他目视局限

Kuwahara `radius=4` 在密集屋顶纹理上会形成较大的拼块式平面（盲评中 G7 风景虽得 4.00，但部分评审样本里涂抹感偏重）；室内浅色桌垫上的 1–2 级色阶断层会形成小片白斑。下游若更追求照片微细节还原而非像素画色块感，可显式传 `pixel_mode: "box"` 或降低 `kuwahara_radius`（如 2–3）。

## 7. 归档文件索引与复现步骤

`aseprite-docs/benchmarks/g7/` 内容：

- `inputs/`：6 张标准输入 PNG + `manifest.json`（含作者、许可证、链接、SHA-256）。
- `images/auto32/`、`images/endesga32/`：每类 `*_labelled.png`（Reference + G7 + IM-FS + IM 无抖动 + Lospec 带方法名对比图）、`*_g7_1x.png`（G7 原始 96×96 输出）；`auto32` 另有 `*_blind.png`（A/B/C/D 盲排图）。
- `images/pre_tuning_round2/`：调优前旧默认的 6 张盲排图（供复核 §5.2 旧评分表）。
- `images/anime_eye_ablation.png`：动漫红瞳单因子消融矩阵图（第 1 行：Ref / 干净基线 / +Kuwahara r4 / +Kuwahara r2 / +despeckle minArea=3；第 2 行：+minArea=2 / +adjust / +kcentroid / +lweight=1.2 / 关 Kuwahara 的保眼睛配方；第 3 行：G7 默认全链）。
- `results/metrics_final.json`：12 组完整色板、裁剪框、各方法碎点计数/比率/ΔE、四家共享下降率与确定性标志。
- `results/blind_review_final.json`、`results/blind_review_pre_tuning_round2.json`：两轮盲评四维分数、评语与字母→方法映射。
- `scripts/run_g7_benchmark.mjs` + `scripts/g7_runner.lua`：自包含可复现基准脚本（默认调用 `build-cli/bin/aseprite.exe` 与系统 `magick`，从归档 `inputs/` 读取图像，输出到 `repro_output/`，不会覆盖归档数据）。

复现命令（在仓库根执行）：

```bash
# 1. 确保 CLI 版已编译（包含 pixelize_photo 内核）
cmd //c 'aseprite-docs\scripts\build-headless.bat'
# 2. 确保系统可调用 magick（ImageMagick），然后直接跑（全部用管线默认值，无需改代码）
node aseprite-docs/benchmarks/g7/scripts/run_g7_benchmark.mjs
```

MCP 调用示例（给 AI 客户端）：

```json
{
  "name": "pixelize_image",
  "arguments": {
    "file": "photo.png",
    "width": 96, "height": 96,
    "palette_preset": "endesga32",
    "preview_scale": 4
  }
}
```

独立 `fxd` 算子亦全部可用：`fxd.kuwahara`、`fxd.clahe`、`fxd.pixelize_photo`（完整参数说明见 `aseprite-docs/lua-api/reference.md`）。
