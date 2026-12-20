# 像素画理论指南：学术与实战脉络

调研日期：2026-12-21。取舍标准：只收"理论密度高且对游戏像素画有直接落地价值"的来源，泛泛教程不入列。
链接标注：✅ 本次检索直接核实；◐ 广泛通行的官方入口（未逐一打开验证）。

## 0. 一页速览

| 主题 | 必读 | 定位 |
|---|---|---|
| 像素连通性/放大理论 | Kopf & Lischinski《Depixelizing Pixel Art》(SIGGRAPH 2011) | 图形学经典，"像素即特征"的形式化 |
| 色彩科学 | Ottosson《Oklab》+ CSS Color 4 | 感知均匀色空间的源头，本项目色阶引擎的理论依据 |
| 限色/复古审美 | 《Fake Bit: Imitation and Limitation》 | "真像素 vs 假像素"的文化研究定调之作 |
| 抖动理论 | Floyd–Steinberg 误差扩散 + 有序抖动讲义 | 限色下表现中间色的两条数学路线 |
| 动画理论 | 迪士尼 12 原则 + 像素画适配 | 小分辨率下哪些原则真正重要 |
| 实战总纲 | Derek Yu / Arne / Slynyrd / Lospec | 把上述理论变成手法的四座高峰 |

## 1. 图形学经典（学术）

- **Depixelizing Pixel Art** — Kopf & Lischinski, ACM SIGGRAPH 2011 ✅
  - ACM 页：https://dl.acm.org/doi/abs/10.1145/1964921.1964994 ；全文 PDF：https://www.cs.jhu.edu/~misha/ReadingSeminar/Papers/Kopf11.pdf ；作者项目页：◐ https://johanneskopf.de/publications/pixelart/
  - 为什么重要：把"像素画每个像素都是特征"形式化为像素图（pixel graph）的连通性/分离性歧义消解问题，再拟合样条矢量放大。**它也是像素画 lint 类工具的理论祖源**——本仓库 `lint_sprite` 的 8 连通分块检测就是它的简化版。
- **Geometric Total Variation for Image Vectorization, Zooming and Pixel Art Depixelizing** — arXiv 2020 ✅ https://arxiv.org/pdf/2007.15933 — 无学习的矢量化/去像素化替代路线（全变分三角剖分），带在线演示器。
- **SD-πXL: Generating Low-Resolution Quantized Imagery via Score Distillation** — arXiv 2024 ✅ https://arxiv.org/html/2410.06236 — 学术界对"AI 生成真像素画"的正解：在生成过程强制量化与低分辨率，而非事后降采样。可对照商用工具（Retro Diffusion）理解其原理。
- 泛超分综述（arXiv 1904.07523 ✅ https://arxiv.org/pdf/1904.07523 、2509.22692 ✅ https://arxiv.org/abs/2509.22692 ）——**取舍：仅作背景阅读**。通用超分以"看起来像高分辨率图"为目标，与像素画"保持像素网格"的目标正交，直接套用会糊掉网格。

## 2. 色彩科学（本仓库色阶引擎的理论源头）

- **A perceptual color space for image processing（Oklab）** — Björn Ottosson, 2020 ✅ https://bottosson.github.io/posts/oklab/ — 感知均匀色空间，对 CAM16 光度数据与 IPT 色相均匀性拟合；**本仓库 `src/core/color.ts` 的 OKLCH 引擎即移植自此**。像素画画阴影/高光色阶时感知均匀的 L 通道是关键。
- **CSS Color Module Level 4** ✅ https://drafts.csswg.org/css-color-4/ — oklab/oklch 入 Web 标准；内含 CIEDE2000 公式与 [Sharma] 测试集引用，是色差计算的工程基准。
- **Oklch+（Oklab 的色差预测扩展）** — arXiv 2026 ✅ https://arxiv.org/pdf/2606.05255v1 — 关键取舍信息：Oklab 优化的是"外观均匀"，在色差判别数据（COMBVD）上 STRESS=47.35，劣于 CIEDE2000 的 29.13。**结论：做色阶/插值用 Oklab，做"最近色匹配"量化应考虑 CIEDE2000**——本仓库 `quantize_palette` 目前用平方 RGB 距离，升级路径即 CIEDE2000。
- **抖动的两条数学路线**（限色下表现中间色的理论根基）：
  - 有序抖动（Bayer 矩阵，利用人眼空间积分）讲义 ✅ http://www-cs.engr.ccny.cuny.edu/~wolberg/cs470/pdf/CSc470-06-Halftoning.pdf
  - Floyd–Steinberg 误差扩散讲义 ✅ http://research.cs.wisc.edu/graphics/Courses/559-f2004/docs/floyd-steinberg.pdf （原始论文：Floyd & Steinberg 1976, SID）
  - **取舍**：像素画用有序抖动（Bayer），不用误差扩散——误差扩散产生的噪点在游戏缩放下会闪烁。本仓库 `apply_dither` 类工具即按此设计。

## 3. 游戏研究 / 文化研究（"为什么像素画长这样"）

- **Fake Bit: Imitation and Limitation and Its Use in the Visual Language of Retro Games** — UC eScholarship 学术论文 ✅ https://escholarship.org/content/qt3s67474h/qt3s67474h.pdf
  - 以 La-Mulana 为案例剖析"遵守平台硬限制"（16 色板、每 8 像素段仅 2 色、单色精灵）如何构成复古视觉语言，区分"真 bit"与"fake bit"。
  - 落地价值：**美术方向决策工具**——做"复古风"游戏时，约束越具体风格越可信；乱加现代高光/渐变反而变成 fake bit。限色与抖动不是技术妥协而是风格本体。

## 4. 动画理论（12 原则的像素画适配）

- **迪士尼 12 原则原始讲义**（华盛顿大学 CSEP557 课件）✅ https://courses.cs.washington.edu/courses/csep557/14au/lectures/animation-principles.pdf
- **像素画适配版**：Voidless.dev ✅ https://voidless.dev/tutorials/guides/animation-principles-for-sprites 、Sprite AI 指南 ✅ https://www.sprite-ai.art/guides/animation-principles
- **取舍结论（两源一致）**：小分辨率下真正有效的是 **timing（时序第一）、anticipation（预备动作）、squash & stretch（1-2 像素的压缩就足够）、follow-through（收尾 1-2 帧）**；其余原则（secondary action、appeal 等）在 16×16 上几乎不可表达。本仓库 `tween_cel_position/opacity/scale` 的 easing 参数正是 timing/slow-in-out 的机械化，预备与收尾帧仍需人摆。

## 5. 实战理论（把上面一切变成手法的大师文）

- **Derek Yu《The Pixel Tutorial》**（Spelunky 作者，2005 初版、近年重写）✅ https://derekyu.com/makegames/pixelart.html ；旧版存档 ✅ http://makegames.tumblr.com/post/42648699708/pixel-art-tutorial — 从轮廓到光影的完整流程，像素画入门第一文。
- **Arne Niklas Jansson《Pixel Art Tutorial》** ◐ https://androidarts.com/pixelart_tutorial.htm — 单页巨著，风格/透视/描边/调色板理论密度最高的实战文。
- **Slynyrd（Raymond Schlitter）博客** ◐ https://www.slynyrd.com/blog/ — 色彩理论与渲染的进阶深度文，OKLCH/限色方向的实战对应。
- **Lospec 教程库** ✅ https://lospec.com/pixel-art-tutorials — 586 篇可检索（Pedro Medeiros 全系列动图教程在此）。
- **PixelJoint 教程页** ◐ http://www.pixeljoint.com/pixels/tutorials.asp — 老社区沉淀。

## 6. 理论 → 本项目落地映射

| 理论 | 在 aseprite-mcp-unified 中的落地 |
|---|---|
| Oklab 感知均匀性 | `core/color.ts` OKLCH 引擎、`color_ramp` 色相偏移色阶 |
| 色差度量（CIEDE2000） | `quantize_palette`/`remap_colors` 的最近色匹配（现为平方 RGB，升级路径明确） |
| 有序抖动理论 | 抖动渐变/图案工具（Bayer 矩阵） |
| 像素图连通性（Kopf11） | `lint_sprite` 的 8 连通分块/孤像素/孤儿像素检测 |
| 12 原则的 timing | `tween_*` 的 easing、帧时长控制 |
| Fake Bit 限色理论 | 10 内置预设调色板 + `apply_palette_preset`/`quantize_palette` 的限色工作流 |
| 依赖包内理论资源 | `PIXEL-ART-TOOLBOX.md`（工具）、`ASEPRITE-PLUGINS.md`（插件） |

## 7. 阅读顺序建议

1. 动手前：Derek Yu → Arne → Slynyrd 色彩篇（实战理论三层）
2. 做风格决策时：Fake Bit（限色是风格还是妥协）
3. 做动画时：12 原则讲义 + 像素适配版
4. 工程向：Oklah → CSS Color 4 → Oklch+（决定色差算法）；Kopf11（连通性/lint）
