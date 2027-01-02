# AI 味根因、像素大师方法论、色彩科学与下一代 AI 像素工具蓝图

- 日期：2027-01-02
- 分支：`game-fx`
- 定位：衔接 `pixel-art-mastery-and-ai-skill-design.md`（上一轮 `pixel-mastery` 技能总纲，12 项审计与 20 套契约已落地）与本轮 P0 C++ 色板/抖动/映射内核，回答四个问题：
  1. 一般 AI 美术与 AI 像素画的「AI 味」到底从哪来（科学机理而非口诀）？
  2. 顶级像素大师如何处理整体概括、纯色不杂乱、明暗与限色？
  3. 这些经验怎样与传统美术史、色彩科学（Itten / Albers / Bezold / Zorn / Purkinje / Retinex）互相印证？
  4. 本仓库（Aseprite `fxd` C++ 内核 + `aseprite-mcp-unified` + `pixel-mastery` 技能）下一步怎样打磨**工具、流程与指导**？

---

## 0. 核心结论（TL;DR）

1. **「AI 味」不是审美形容词，而是四层机制叠加的必然产物**：潜空间 8× 压缩与非线性纠缠抹掉 1px 离散硬边；CFG 平行分量与高引导把饱和度/对比推向过烧；LAION-Aesthetics 策展模型实质是「西方/日本摄影写实主义预测器」外加标签污染的「伪像素」训练图；L1/L2 均值损失与 RLHF/DPO 偏好共同奖励高饱和、戏剧光、甜脸对称、零风险的平均解。逐帧独立采样再把这一切放大成换手、部件增减与像素沸腾。
2. **扩散模型最弱的高频单像素离散决策，恰恰是像素画的全部本体**。正确分工是：**低频（构图、比例、姿势、大色块分布）可以交给生成模型；高频（1× 网格切点、色板索引、簇边界、台阶节奏、光位交界）必须交给 1× 网格上的确定性算法与人/Agent 的显式像素放置**。
3. **大师的「干净纯色」本质是三条纪律**：① 簇语言优先于像素语言（先大簇后小簇，孤立像素是例外不是默认）；② 明度先于色相（value > hue，先过灰度/Notan 关，再谈颜色好看）；③ 色板控制力与跨区凝聚力（知道色板里每个色的位置并复用，色带按亮度排、跨材质共享中和色，限制色数才能维护微关系）。
4. **色彩科学把大师经验从口诀升级为可计算几何**：Itten 面积/延展对比说明「用了几种色」不等于配色和谐（要审面积占比）；Albers 同时对比与 Bezold 同化是**两个尺度相反的现象**——前者解释外轮廓 AA 为什么换背景变脏，后者解释 1px 抖动为什么能光学混色、为什么也会把色带融脏，以及 palette swap 为什么有效；Zorn 四色与 Purkinje 位移分别给出「亮端慎用白」和「夜景不能只乘蓝 tint」的硬依据。
5. **工具打磨拒绝「一键 AI 味分数定罪」**（那是把 Goodhart 定律再犯一遍）。正确路线是**可解释逐项契约检查 + 像素级坐标 + 进程内实时审计 + 确定性网格/色板算子下沉 C++**。本轮已落地 `pixel_audit.py` 低明度差边界漏判修复与色集中度字段；下一步优先级最高的是 **MCP `quality` 域 `audit_sprite_craft`**（不碰 core 字节预算）与 **C++ `fxd.grid_snap` 变形伪像素网格恢复**（补上整数 run test 失败与直接临摹之间的中间档）。
6. **2026 末生成端已分化出三条路线**：Agent 1× 直绘、AI 概念图三档转译、原生像素生成（RD Flow 64 / SpriteForge）。原生像素生成减少了下采样糊边，但**不等于零 AI 味，也不自动等于商用合规**（RD Flow 64 模型权重为非商业许可 1.0），产出仍须过色板契约、簇与明暗审计。

---

## 1. AI 美术「AI 味」的四层科学根因

### 1.1 架构与表示层：1px 硬边不在潜空间的词汇表里

| 证据 | 来源与实验结论 | 对像素画的直接后果 |
|---|---|---|
| **VAE 8× 空间压缩** | *Pixel-Space Post-Training of Latent Diffusion Models*（Princeton + Meta GenAI，arXiv:2409.17565）：主流 LDM 在 VAE 下采样 8 倍的 latent 空间训练与去噪，高频细节在编码阶段已被不可逆压缩。作者把像素空间后训练接回 LDM，SFT 视觉吸引力 A/B 提升 **+18.2%**、视觉缺陷减少相关指标提升 **23.5%**。 | 模型看到的「一个 token」对应 8×8 像素块。它根本不知道什么是精确的 1px 转折；输出再放大到像素画尺寸时，1px 信息早已不存在。 |
| **潜空间非线性与空间纠缠** | *PELC: Pixel-Encoded Latent Composition*（CVPR 2026，arXiv:2512.05198）：VAE latent 非线性且空间上相互纠缠。对蒙版内外的 latent 做线性混合会产生接缝伪影、色偏，甚至**蒙版外的全局颜色漂移**。 | 「用 img2img 或蒙版 inpainting 局部修一块像素」在 latent 层不是局部操作：它既改不好边缘台阶，还可能把全图色温带偏。 |
| **DiT/Transformer 偏向低频** | *DiP: Diffusion in Pixel Space*（arXiv:2511.18822）与 *DeCo*（arXiv:2511.19365）分析：纯像素空间训练的主要障碍不是计算量，而是 DiT 擅长建模低频语义、不擅长直接处理高频像素信号（高频噪声会干扰低频语义建模）。 | 模型的舒适区是「大形与整体语义」。让它在 1× 网格上决定几千个离散像素开关，是在用它最弱的频带做最需要精确的工作。 |

**核心推论**：指望在扩散潜空间里「生成完美 1× 像素画」是逆架构而为。即便在像素空间直接训练的小模型（见 §6 路线 C），也只是把网格对齐做对了，**不自动解决色板凝聚力与结构稳定**。

### 1.2 采样与引导层：CFG 为什么会「烧色」和「加戏」

- **APG（Adaptive Projected Guidance）**：ETH Zürich & Disney Research（arXiv:2410.02416）将 CFG 更新方向分解为**平行于条件方向的分量**与**正交分量**。实验证明：造成过饱和、对比度过高与构图过度简化的主要是**平行分量**，而提升图像质量/对齐的是正交分量。APG 压低平行分量后，在高引导强度下也能保持颜色不过烧。
- **EP-CFG（能量视角）**：Adobe Research（arXiv:2412.09966）指出 CFG 的附加引导项会推高 latent 能量，引发过对比与过饱和（局部单色区能量过高时甚至出现噪点碎斑）；按能量重标定引导项可消除。
- **对后处理与提示词的直接教训**：
  1. 「AI 图永远特别艳、对比特别冲」不是艺术家刻意配色，而是 CFG 平行分量的物理副产物。所以**拿到 AI 图不要按原图饱和度去抄色板**——它的暗部饱和度与对比度被系统性抬高了。
  2. 用高 `denoise` 做图生图「像素化重绘」时，引导项会把画面重新拉回模型熟悉的「高饱和摄影/插画」分布，越修越像塑料插画。

### 1.3 数据与策展层：审美打分器有「摄影写实主义偏见」，像素标签被污染

- **LAION-Aesthetics Predictor（LAP）**（LAION 官方博客；FAccT 2026 审计论文 *The Algorithmic Gaze*，arXiv:2601.09896）：
  - SD1 系列用 LAP ≥ 5 筛出的约 600M 图像子集训练。LAP 基于 CLIP ViT-L/14 特征接线性头，训练标签约 **60% 来自 AVA**（摄影比赛网站打分）、**34% 来自 SAC**（AI 图像社区打分），外加少量 logo/设计数据。
  - 审计发现：LAP 实质更像一个**「照片写实主义预测器」**。在 ≥6.5 高分图中，写实/浪漫/印象派风格合计占 **73%**（而全集占比仅 **39%**）；偏爱西方与日本风景、城市景观、人像特写，毕加索、达利等现代主义低分。它还把人类打分者之间的分歧平均掉，压成单一均值——**平均分高的图 = 不冒犯任何人的甜图，而不是有个性的图**。
- **像素画训练集的特有污染**：
  - 大量被打上 `pixel art` 标签的图片其实是**矢量块面插画、Q 版平涂卡通、或把普通插画锐化放大后的假像素**。
  - 数据预处理常用的**随机 crop 与任意比例 resize** 会把原图若有若无的网格彻底切碎。模型从数据里学到的是「像素风 = 在物体表面撒一些小方块装饰」，而不是「所有色块共享同一个离散网格」。这就是 mixel（混像素尺度）泛滥的训练集根源。

### 1.4 损失、对齐与时空层：均值化抹掉生命，奖励黑客喂出甜图

- **像素重建损失（L1/L2）的均值解**：对不确定区域，L1 取中位数、L2 取条件均值。落到画面上就是微纹理被抹平（皮肤呈蜡感/塑料感）、次表面散射（SSS，皮肤逆光透红）表达薄弱；当训练图光源方向混杂时，模型学到的是**全向平均平光**（从四面八方均匀打光，导致明暗交界模糊、立体感弱）。
- **对称与构图先验**：大量训练图是证件照式居中对称肖像，模型默认输出左右高度对称的站姿、对称五官、正中主体——像素画最忌讳的「死板」由此而来。
- **RLHF / DPO 奖励黑客（Reward Hacking / Goodhart 定律）**：偏好对齐研究综述（*A survey on preference alignment / reward hacking in generative models*，ScienceDirect `S1574013726000092`）指出：人类标注者在几秒内更喜欢高饱和、戏剧化光影、细节多、中心突出的图。奖励模型学会这一捷径后，DPO/PPO 会把输出推向「高饱和甜图」——这正是 LAP 策展偏好的二次强化。堆叠 `8k, masterpiece, photorealistic, hyperdetailed` 质量词会进一步触发 asset-store 风格的高光塑料感。
- **时空无约束采样**：逐帧独立去噪没有跨帧身份绑定机制，直接产出：
  - 武器换手、手指数量增减、耳朵/角位置漂移；
  - 多光源互相矛盾（同一个角色身上出现两个高光核）；
  - 材质反光不讲物理逻辑（金属暗部比中间调还亮、玻璃出现随机斑块）；
  - 帧间像素沸腾（temporal shimmer）与抖动机理紊乱。

### 1.5 四层根因 → 症状 → 对策总表

| 根因层 | 一般 AI 美术「AI 味」 | AI 像素画专属变体 | 提示词能救多少 | 真正有效的解决层 |
|---|---|---|---|---|
| 表示层（VAE 8× / 潜空间纠缠 / DiT 高频弱） | 细节软、局部融边、材质蜡感 | 非整数网格、mixels、块内渐变糊、蒙版修边色漂 | 几乎救不了 | 1× 网格确定性算法 + 显式像素放置；禁 latent 局部精修 |
| 引导层（CFG 平行分量推能量） | 过饱和、过对比、暗部死黑亮部刺眼 | 色带脏艳、高饱和大红大绿对撞 | 降 CFG/改提示略缓，但牺牲语义对齐 | 不抄原图饱和度；用 OKLCH 色带重建 L/C/h 关系 |
| 数据策展层（LAP 写实偏见 + 伪像素标签 + 随机 crop） | 写实摄影脸、居中构图、平均甜图 | 把平涂插画当像素学，表面撒方块 | 换参考图/风格词仅微调 | 锁死风格契约与色板；用真像素预设锚定 |
| 损失与 RLHF（均值化 + Goodhart） | 塑料皮肤、平均平光、过度对称、戏剧光 | 枕形光（全向打光在球面上的像素投影）、1px 碎高光撒满全身 | 写「左上光、低饱和」只改表面 | 光向质心/明暗交界检查 + 人工指定光族影族 |
| 时空层（逐帧独立采样） | 视频物体变形、背景蠕动 | 武器换手、部件增减、帧间像素沸腾 | 提示词加「保持一致」基本无效 | 先画完美关键帧再复制改局部差分；部件分图层；程序锁板 |

---

## 2. AI 像素画与手工像素画的病理分野

### 2.1 定义：像素画不是「分辨率低的画」，而是「受约束的离散媒介」

三个必要条件缺一不可（缺一个就是伪像素 / 低分辨率插画）：
1. **统一网格**：所有同色色块对齐同一 1× 网格，不存在一部分 2×2、一部分 1×1、一部分 3×3 混排。
2. **有界且可维护的色板**：颜色数量受预算约束，每个色在色带里有明确位置，并跨区块复用。
3. **有语义的像素簇（cluster）与离散光影**：明暗由刻意安排的色块边界表达，而不是连续渐变平均后剩下的模糊边缘。

### 2.2 伪像素病理与量化代理指标（含实测对照）

| 病理 | 视觉表现 | 可量化代理指标 | 现状与实测基准 |
|---|---|---|---|
| Mixels / 尺度混杂 | 大色块是 4×4 格，头发丝或眼睛突然是 1px | `transitionGCD`、`mixelWindowRatio`；块尺寸分布熵 | 已有 `grid` 审计（GCD≥2 给 INFO） |
| 棋盘格碎斑（未授权 dither） | 本该纯色的区域出现密集 2×2 交错 | 2×2 棋盘窗口率、8×8 块内棋盘成片率 | **厂商自测对照（SpriteForge 页面，非独立第三方基准，需按此属性看待）**：扩散像素样例 51×63、29 色、**12%** 像素处于 2×2 棋盘格；对照小精灵 20×16、7 色、**2%** 棋盘格。本技能经验基线同为手工 ~2% / 扩散 ~12%。 |
| 彩纸屑与异色孤点 | 大色块内部嵌着 1–2px 异色点 | `orphan8Ratio`、`confettiRatio`（邻域主导色包埋判定 + 顶亮 15% 豁免） | 已有 `clusters`（实测注入 23 颗命中 23/23，清洗后归零） |
| 同明度异色糊（isoluminant hue soup） | 红/绿/蓝饱和度很高但亮度一样，灰度下糊成一团 | 相邻异色像素对 OKLab `|ΔL|<0.08` 占比 | **本轮已修复**：旧 `value` 只看 `p95-p5` 漏判；新增 `lowContrastBoundaryRatio`（默认 >0.35 WARN），实测干净角色 0.1863、等明度色带/四宫格 1.0。 |
| 枕形光 / 全向平均光 | 沿轮廓内侧一圈暗环，中间一个圆亮斑 | 明度与离边界距离的相关系数 `r(L,d)`、暗环闭合率、光质心余弦 | 已有 `lighting`（实测注入同心环 `r=0.954` WARN） |
| 描边粗细跳变与肘部（doubles） | 外轮廓在 1px 与 2px 间无节奏地跳，拐角鼓出 2×2 | **描边法向局部厚度序列的阶跃**（注意：不是静态 L 形三像素计数！） | 静态 L 角探针实测在干净球体上误报 **161** 处、干净角色 **34** 处，已否决；旧 `doubleCornerBlocks` 只计数不告警，已记入 `bugs.md`。 |
| 抖动相位跨帧漂移（屏闪） | 斜坡上抖动的棋盘格每帧爬动、像水在流 | 世界坐标（或屏幕固定坐标）固定像素在相邻帧的异色翻转率 | 现有 `animation` 只看色集合 Jaccard 与整体 churn，抓不到局部抖动爬动（列为工具蓝图指标） |
| 部件换手 / 左右归属漂移 | 剑从右手跑到左手，锤子在 4 帧里换边 | 部件连通块/图层锚点相对躯干质心的左右侧归属翻转 + 局部形心跳变 | Mopan 教程 HN 评论实证：连主打「AI 像素游戏」的文章示范图里也被读者抓出**剑描边 1px/2px 跳变**、**猫锤走路中换手**。说明通用 churn/色板指标抓不到结构性换手，需专用代理指标 + 目视复核。 |

### 2.3 「可自动修复」与「必须 1× 重画」的硬边界

| 问题类型 | 自动修复是否安全 | 方法 |
|---|---|---|
| 严格整数放大（run test 通过、`scaleConfidence=exact`、块内众数一致率 ≥98%） | **安全** | k×k 块内**众数投票**（禁均值）回 1×（`pixel_study.py` / 混合管线） |
| 变形伪像素（整体块宽有漂移，块宽在 `[0.75p, 1.25p]` 内波动，带轻微模糊/色噪） | **有条件安全**（需置信度门控） | `fxd.grid_snap` 网格切点优化 + 中心加权众数 + alpha 二值化（§5.4 规格；低置信仍走临摹） |
| 色数爆炸、近重复色、离板色、彩纸屑 | **安全**（先硬化 alpha 再锁板） | `pixel_palette.py snap --dither none --clean-orphans --dedupe-oklab 0.03` |
| 外轮廓半透明灰边、halo | **安全** | alpha 阈值 128 二值化 + 色板内中间色替换 halo（**不外轮廓自动 AA**） |
| 低对比等明度色块堆叠、枕形光、光向错误、比例/透视崩坏 | **不可纯自动** | 这些涉及形体语义，必须在 1× 画布按「剪影→光族影族→色带→闭塞高光」重画或定点改簇 |
| 扩散软块概念图（run test 失败，过渡位置无整数公因数） | **禁止硬 snap** | 放参考层 `opacity≈80`，在 1× 画布临摹重画 |

---

## 3. 顶级像素大师方法论：把经验拆成可执行纪律

> 出处原则：以下只写有公开一手教程/访谈可考的原则，不编造名人语录。出处见 §8。

### 3.1 整体概括（Abstraction / 簇优先 / Big–Medium–Small）

| 大师 / 团队 | 方法 | 可执行数字与操作 |
|---|---|---|
| **Pedro Medeiros（Saint11）** | **Cluster Sketching 大簇草图法**（Pixel Grimoire #5/#6） | 先用 DB32 在 **100×64**（或目标尺寸）画布用 **2–3px 大笔刷**直接铺大色块，不画细线稿；按**由远及近分层**叠色块细化；收尾修 jaggies 与补必要细节。细节是「在大色块关系成立后长出来的」，不是先描线再填色。 |
| **McCloud《理解漫画》× Eastward（Pixpil 洪墨染 / Tommo Zhou）** | **抽象—写实连续谱按信息职能分配** | 《理解漫画》指出抽象化是剥离非必要信息、放大核心识别特征。Eastward 做法：**角色偏抽象简约**（一眼读清动作与身份），**场景偏写实、信息密度高于普通像素游戏**（如比《猫头鹰男孩》更密），但整体色阶受控，密而不乱。 |
| **cure**（PixelJoint *The Pixel Art Tutorial*） | 簇互相定义边界 | 像素画的形体由**相邻色簇的交界线**共同塑造，而不是靠一根外轮廓线包打天下。看一块颜色时要看它跟旁边色的交界形，而不是孤立看它自己的边。 |
| **Slynyrd（Pixelblog）/ Tiny Pixels** | **刹车原则**（Paint less / 做减法） | 画乱、改脏时的本能反应是「再加一层颜色、再加细节盖住」，正确做法是**删像素**：删掉多余小簇、回到大色块，看还能不能读清。 |
| **大中小形比例（Big–Medium–Small）** | 大形 60% 定骨架、中形做节奏、小形只放焦点 | 非焦点区（靴子、远景、暗面内部）保留**平涂安静区**。安静区不是偷懒，是让焦点的高密度细节显得值钱的对比手段。 |

### 3.2 保持纯色不杂乱（Cluster Purity & Palette Cohesion）

1. **孤立像素是特例，不是默认单位**：Saint11 明确指出，1px 孤点只允许在四类语义下存在——**刻意高光、眼睛/眼神光、特定材质颗粒质感、过渡 AA**。其余想表达小体积的位置，应使用 **2×2 方块或 L 形小簇**替代碎点；斜向相连（对角连接）是弱连接，容易读成断线，主形尽量保持 4 邻域连通。
2. **台阶与锯齿纪律**：
   - 台阶 run 长度序列必须**单调递增/递减，或形成单峰周期交替**（如 `1,2,3,2,1`）。出现 `2,1,2` 就是局部锯齿（jaggie），用删/移 1 像素修回。
   - 删掉 **3–4 像素组成的非必要拐角/肘部（doubles/unnecessary corners）**。注意与「圆弧正常台阶的 L 形单元」区分：修的是**破坏线宽一致性的鼓包**，不是把所有 L 角消灭（否则圆全变八边形）。
   - 严格循环：`draw → 修角（corners）→ 修锯齿（jaggies）`，每轮缩小放大倍率看一次整体。
3. **Cohesion（凝聚力）与 Control（控制力）——cure 限色两大逻辑**：
   - **Cohesion**：让同一种颜色在不同材质/区块里重复出现（例如角色的皮带扣和靴带共用暗棕，暗部阴影跨衣料和墙面共用深紫），画面就被颜色「缝」成一个整体；反之每个物件各用一套专属色，颜色越多越像拼贴画。
   - **Control**：改 200 色里的 1 个颜色，只会微调它所在窄带的某几根细带；改 16 色里的 1 个颜色，会同时改变主角皮肤、墙面暗部和金属反光的整体关系。cure 的原话结论可概括为：**用 4 色画不好的结构，用 40 色照样救不回来**。
   - **DawnBringer 的「proper color palette control」**（PixelJoint TID=26679 原话）：*"Means that you know the individual colors in your palette, and reuse them rather than arbitrarily adding new similar 'indistinguishable' ones (that just inflate the color count and make things messy)"*——知道色板里每个颜色是谁、在哪，复用它，而不是随手加肉眼分不出来的「不可分辨色」（对比度仅约 1.1:1 的两色）把色板灌水。
4. **线重层级（Cyangmou）**：**外轮廓线 > 内部结构线 > 明暗交界线**。三级线在对比度/粗细上必须有层级，不能把明暗交界线画得像外轮廓一样黑重，否则形体内部会像碎玻璃一样割裂。

### 3.3 明暗分析（Value / Notan / 光向 / 少画线）

- **先灰度后色相（value > hue）**：cure 强调在黑白/灰度阶段先把相对明度（relative value）关系立住，再上颜色；上色后也要定期切灰度检查，因为高饱和彩色会欺骗眼睛（黄和紫饱和度都高时，容易忘了紫比黄暗得多）。这正是 Albers「明度是最难凭记忆判断的维度」的实操版。
- **色带按明度排列**：cure 对色带的定义——*"A color ramp is a group of colors that can be used together, arranged according to luminosity"*。一条 ramp 首先是一个亮度阶梯，其次才是一组好看的颜色；色相旅行是叠加在明度阶梯上的偏移，不能破坏 L 单调（相邻 ΔL 也不能小到不可分辨）。
- **明度跨度拉满 + 三值 Notan**：暗、中、亮三族分明；本仓库审计默认 OKLab `p95(L)-p5(L) ≥ 0.28`，并用 `audit_sheet.png` 第 2 格（OKLab L 灰度）与第 3 格（三值 Notan）直接看黑白大块。同时避开中间调泥潭（中间调像素 >85% 且暗部 <5%）。
- **少画线，用暗面代替线**：Saint11（Pixel Grimoire #2 等）强调与其用深线勾每一条褶皱，不如**用一块暗面色块（shadow cluster）直接切出背光面**。线是平面的边界，面才是体积的语言。
- **高光不只是「更亮」**：Saint11 举教堂内部照片的观察为例——现实高光常比固有色**更偏暖黄**，暗部更**偏冷蓝**。只做明度提高（加白）会粉白；正确的色带是「暗部偏冷紫蓝、亮部偏暖黄橙」的色相偏移（见 §3.4）。
- **Eastward 的暗层提灰降饱和法**：GameRes 对 Pixpil 的访谈整理（gameres.com/889890）记录了《风来之国》极重要的色彩控制手法——**「选择画面中颜色最深的色阶，通过调高灰度来减低饱和度，从而把更多的空间让给上层颜色」**。暗部色阶不跟中亮部抢饱和度与对比，视觉重心自然浮到上层受光色上。这比盲目「所有色都提饱和才鲜艳」高一个维度。

### 3.4 色彩选用与限制：具体怎么挑、怎么偏移

| 方法来源 | 色板/色带构造法 | 关键参数与适用边界 |
|---|---|---|
| **Slynyrd（Pixelblog #1）HSB 色带三律** | ① 亮度 B（或感知 L）稳定上升；② **饱和度 S 中段达峰、两端收敛**（暗端太艳则沉重发脏，亮端配高 B 高 S 刺眼）；③ 每一步色相偏移约 **20° 封顶** | 材质色相步幅经验参考（累加值要小）：皮肤/木头 **10–15°**；植被/水晶/魔法 **15–20°**；**>25°** 仅限强风格化表达。Slynyrd 的 **Mondo 128** = 9 条色带各做约 20° 偏移，再按 45° 绕色相环旋转复制，并在中段翻转去饱和造出一片中性色区——证明复杂色板可由「色带模板 × 色相环旋转」生成。 |
| **DawnBringer（DB16 / DB32 设计，PJ TID=12795）** | 按明度分段分配色相职能，并随明度做 **B-grading（色带分级偏移）** | DB16 暗段主导蓝紫（阴影/深水）→ 中低段绿棕（植被/木头）→ 中上段蓝与橙粉（天空/沙/肤色）→ 亮段单一黄配互补粉/青（互补色混入明度阶梯后调灰效果好）。红故意偏紫一点，以免与橙棕混成一团。**共享中和色（neutralizers）**让不同色相色带共用中间灰阶插值。 |
| **Mopan 8 原则（mopan.ai）** | 一个网格整数倍放大；一个 32–48 色 hue-shift 色板；**一种材质 4–6 色、暗偏紫亮偏黄**；左上统一光向 + 选择性描边（selout）；整像素运动；抖动随世界坐标走；直接用 Lospec 现成色板 | 这是「AI 做像素游戏」里最务实的一套下限规则。其中抖动随世界坐标走（不随物体屏幕位置每帧重算棋盘相位）借鉴了 **Lucas Pope《Obra Dinn》** 的做法，防止图案在屏幕上爬行。Derek Yu 的建议同样是**别自己从零发明色板，直接挑 Lospec 上验证过的色板**。 |

---

## 4. 美术史、色彩科学与设计理论：给大师经验装上原理引擎

### 4.1 Itten 七种色彩对比 × Goethe 面积比例（Contrast of Extension）

Johannes Itten（包豪斯，《The Art of Color》1961）归纳的七种色彩对比：
1. 色相对比（Hue）　2. 明度/明暗对比（Light-Dark）　3. 冷暖对比（Warm-Cool）　4. 互补对比（Complementary）　5. 同时对比（Simultaneous）　6. 纯度/饱和度对比（Saturation / Quality）　7. **面积/延展对比（Extension / Proportion，源自 Goethe 明度光度比例）**。

- **Goethe 明度比例**：颜色的视觉重量约与其明度（光度值）成反比——亮黄光度强（Goethe 给黄 ~9、橙 ~8、红/绿 ~6、蓝 ~4、紫 ~3），所以**小面积亮黄就能平衡大面积深紫**。
- **设计铁律**：互补色**绝不 50/50 高饱和平分**。大面积低饱和主色 + 小面积高饱和互补强调色，才是「稳中带跳」；50/50 对撞会让眼睛在两个焦点间不断拉锯。
- **对工具的启示**：现有审计只看「用了几种色 / 高饱像素占比」，没看**色相族面积分布**。`audit_sprite_craft`（§5.3）应报告主色相族覆盖面积（OKLCH hue bin 直方图），直接提示「互补色面积接近 1:1，是否把一方降饱和/缩面积」。

### 4.2 Albers《Interaction of Color》与「同时对比 vs Bezold 同化」的尺度分野

Josef Albers（1963）的核心命题是：**色彩是关系，同一种物理颜色在不同背景下看起来是两个颜色；面积比例改变色彩身份感知**。但在像素尺度上，必须区分两个方向**正好相反**的现象：

| 维度 | 同时对比（Simultaneous Contrast） | 同化 / Bezold 效应（Chromatic Assimilation） |
|---|---|---|
| 历史来源 | Chevreul 色彩同时对比定律、Albers 实验 | Wilhelm von Bezold（1874 纺织图案染色研究） |
| 触发空间尺度 | 色块**足够大、边界清晰可分辨**（高于视觉空间积分频率阈值） | 图案细密到**相邻色块间距落入视觉空间积分窗口内**（像素间距 ≪ 视网膜/观看距离可分辨视角） |
| 感知偏移方向 | 目标色向周围色的**补色方向排斥偏移**（灰放绿旁偏品红，放橙旁偏蓝青） | 目标色**向周围色的方向融合偏移**（细密黑线让红变暗，细密白线让红变亮变浅） |
| 解释的像素画现象 | **外轮廓 AA / 边缘色为什么换背景就废**：为深色底挑的浅灰紫 AA 色，放到浅色背景上不仅不柔边，反而因同时对比显得发绿/发脏 | **① 1px 抖动为什么能混色**：远看双色交错在视网膜上积分成中间明度，这就是点彩派 Divisionism（Seurat/Signac）的 *mélange optique*（光学混合，理论根基是 Chevreul 与 Ogden Rood 色彩光学）——比颜料物理预混更通透；**② 抖动为什么把色带染脏**：细密点阵不仅混亮度，还向邻色同化染色，导致整片偏色；**③ Palette swap 为什么能改全图氛围**：保持色板明度骨架 L 不变，只替换分散交织的暗部/中间色，等价于更换织物经纬线，整片颜色被 Bezold 同化成新色调 |
| 工具与流程对策 | **外轮廓检查必须在多背景上合成重看**（黑、白、中灰、互补色背景），禁止只在单一棋盘底或透明预览上挑 AA 色 | 抖动只允许用于**两条明度相邻（ΔL 0.05–0.15）且色温接近**的过渡带；跨大明度或冷暖对立色做棋盘抖动必脏。色板换色测试可用「锁定 L 只换 hue/C 映射」预览整体色调 |

> 仓库现成能力衔接：MCP `view_sprite` **已经内置 `critique: true`**（`src/tools/view.ts`），直接返回 5 联审查图 `["color", "gray", "silhouette", "deutan", "1x"]`（`src/core/raster.js` 的 `critiqueSheet`）。打磨流程时**不要重复发明灰度/剪影/色盲预览工具**，只需给它补一个多背景合成预览或在 SOP 里明确要求换背景检查。

### 4.3 Zorn 有限四色板：少色板为什么反而更有色彩感（含史料纠偏）

- **经典四色**（安德斯·佐恩 Anders Zorn 肖像调色板）：**黄赭（Yellow Ochre）、朱红（Vermilion，现代常用镉红替代）、象牙黑（Ivory Black）、铅白（Lead White）**。
- **为什么不用蓝管也能画出冷色阴影**：象牙黑本身偏冷蓝相，与铅白调和就得到**冷蓝灰**，恰好充当阴影冷色；黄赭 + 象牙黑调和出**橄榄绿**。肤色全靠黄赭 + 朱红 + 少量象牙黑/白调制，靠明度与冷暖比例变化而不是堆十几支颜料。
- **铅白使用纪律（对应像素画「慎用纯白」）**：铅白只留给**最终最高高光**；在中间调阶段提前加白，会产生无法挽回的**粉白/奶灰感（chalky / milky）**——颜料里掺白粉降低透明度的现象，在数字色板上等价于「色带亮部直接往纯白混」，导致皮肤/布料发粉笔灰。
- **史料纠偏（防止传讹）**：Zorn Collections 与研究者 Emma Jansson（2022）对佐恩画具与书信的研究显示，他的画室存货有 **17 管钴蓝（Cobalt Blue）**，水彩与风景画也使用钴蓝、翠绿（Viridian）、镉黄。所以**四色板是佐恩画特定肖像时的自我限制纪律，不是他一生只用四色**。
- **映射到像素限色**：
  - 一个基础小色板只需 1 个偏暖中性暗色 + 1 个偏冷染色暗色（充当「象牙黑式」阴影蓝灰基底）+ 2–3 个主材质色相族 + 1 个奶油亮端；不必在每个色带末尾都塞纯白。
  - 想练色彩控制力，用 **Zorn 式 4–6 色子集**（黄赭 + 朱红 + 偏蓝黑 + 暖白）画一张 32×32 头像：如果冷暖体积仍然成立，说明你的明度和冷暖关系真的懂了；不成立，换 32 色板也是脏的。

### 4.4 生理与物理光学：Purkinje、Weber-Fechner、Retinex

- **Purkinje 位移（浦肯野效应）**：从明视觉转向暗视觉（黄昏/夜晚）时，感光主力从锥状细胞转向对短波光更敏感的杆状细胞，**蓝绿色相对变亮、红色相对变暗**。所以像素夜景**不能只在白天图上整体乘一个蓝色半透明层**——那样红灯笼和暖窗会跟深蓝底一起变灰糊。正确做法是**重排夜景色带的明度关系**：压低红/黄暖色面积并提亮少数光源核心，让蓝青绿暗部占据环境主调，只保留 1–2 个暖色高亮焦点（对应 Low-key + 稀缺高光）。
- **Weber–Fechner 对数感知**：人对亮度的感知近似对数。同样 ΔL，暗部视觉上跨得比亮部大。这解释了 §3 引用的 23+ 套商用色板统计规律：**明度步距向亮端收窄**（暗部 ΔL 大、亮部 ΔL 小），等差亮度阶梯会在暗部看着跨度不足、亮部挤成一团。
- **Land Retinex 色彩恒常性**：人脑会根据场景「最白参照物」校准白点。在低饱和冷调场景里，一个中等亮度的奶油色会被大脑解读成「纯白的受光面」——**发光感来自周围环境的衬托，不是把高光涂成 `#ffffff`**（与 `aesthetics-and-color.md` 既有结论一致）。
- **OKLab / OKLCH 色域映射**：HSV 的 V 不是感知亮度；OKLab L 才接近均匀明度。色带插值与色板映射必须在 OKLCH 下做，超出 sRGB 色域时**保 L、H 不变，二分压缩彩度 C**（`gamutMapOklch`）。本仓库已在 P0 批次（commit `2221d4a62`、`8dbad456e`）把 **OKLCH gamut mapping、CIEDE2000 色距（`ciedeShortlist=16`，Sharma 34 对最大误差 4.95e-5，两段式一致率 99.80%）、确定性 `extract_palette`（`varbox` / `median` + k-means）**下沉为原生 C++ 内核——下一轮 `grid_snap` 与色票归并可直接调用，不再走 Lua 慢循环。

---

## 5. 打磨更好的 AI 绘画工具：原则、规格与优先级

### 5.1 反 Goodhart 第一原则

- **不做「AI 味一键评分然后自动漂白」**。LAP 的教训（§1.3）就是单一审美分数会把偏见当真理；RLHF 的教训（§1.4）是任何单一优化目标都会被钻空子。若设定「棋盘率必须 <2%」，模型/脚本会把该用抖动的过渡带也抹平。
- **坚持三件套**：`逐项可解释状态（PASS/WARN/FAIL） + 精确像素坐标 sampleCoords + 可视化证据面板`。`aiRiskScore` 仅作批量资产排序参考，永不当交付死刑判决。
- **审计必须在契约上下文里判**：同一棋盘格在 `clean-flat` 是缺陷，在 `pc98-dos` / `dither-heavy` 是核心风格语言。脱离契约的「绝对干净像素检测器」都是伪命题。

### 5.2 本轮已落地的工具与指导修补（已验证）

| 改动 | 位置 | 实测验证（本机 `uv run`） |
|---|---|---|
| `value` 新增 `lowContrastBoundaryRatio`：4 邻域异色不透明像素对中 OKLab `|ΔL| < minBoundaryDeltaL`（默认 0.08）占比，超过 `lowContrastBoundaryMax`（默认 0.35，且边界对数 ≥20）触发 WARN，返回最多 50 个边界坐标与针对性中文 hint | `skills/pixel-mastery/scripts/pixel_audit.py`、`pixel_common.py`（`DEFAULT_AUDIT_SPEC`） | 干净球体 `0.0`（0 FAIL/0 WARN）；干净角色 `0.1863`（0 FAIL/0 WARN）；等明度三色带 `1.0` WARN；四宫格 `1.0` WARN；隔离动态范围后单测低对比门控 `0.8209` WARN、放宽阈值 `0.99` 后 PASS。专项 **7/7** 通过，既有基线 **29/29** 通过。 |
| `palette.details` 新增 `rareColorCount`（≤ `max(2, int(0.004*n_op))` 像素的颜色种数）、`top8ColorCoverage`（前 8 高频色覆盖占比），纯信息字段不触发 WARN/FAIL | 同上 | 40×40 主色 + 3 个单像素稀有色的用例精确测得 `rareColorCount=3`、`rareColorThresholdPixels=6`、`top8ColorCoverage=1.0`。 |
| 记录 `edges.doubleCornerBlocks` 死指标缺陷与「朴素静态 L 角误报 161/34」实证；修复基线测试 `--save` 污染仓库 `learned/` 目录的副作用 | `aseprite-docs/bugs.md`、测试脚本（`try/` 下） | 复跑基线 29/29 后 `git status` 无 `learned/` 变更。 |

### 5.3 工具规格 A（优先级 P0-MCP）：`quality` 域新增 `audit_sprite_craft`

**为什么放在 Node TS / MCP 层，而不是每次都让用户导出 PNG 跑 Python**：
- 现状链路是「MCP 画图 → 导出 PNG 落盘 → `uv run` 外部 Python → 读 JSON 回来修像素」，单次闭环秒级起步，且 `run_lua` 多帧审计要手动拼 `--sheet` 参数。
- `aseprite-mcp-unified` 已有 `lint_sprite`（`src/tools/quality.ts`：Lua `hex_rows` 传 hex 行 → `src/core/analysis.ts` `lintPixels` 算连通块/孤点）和 `view_sprite({critique:true})` 5 联图。说明**像素行数据进 Node 算指标这条路已经完全打通**。
- **域与预算**：在 `server.ts` 的 `quality` 域注册（`inDomain("quality", qualityTools)`），**不增加 core 27 工具、不碰 34,435 B core 字节预算**（当前余量仅 565 B）。注意：会增加默认启用工具总数（89 → 90），需同步 `tool-contracts.test.ts`、README 工具计数、Luacheck 分母基线与 `npm run check`。

**工具契约（草案）**：
```jsonc
// audit_sprite_craft 输入
{
  "sprite_id": "optional, default active",
  "frames": "all | tag:idle | [1,2,3] (default all)",
  "palette_hex": ["#1a1c2c", ...],   // optional lock list; default derive from sprite palette or top N
  "max_colors": 32,
  "palette_lock": true,
  "light": "top-left",
  "outline": "full-dark | selout | none | any",
  "aa_policy": "none | internal-selective",
  "include_dither_metrics": true,     // off when style is dither-heavy
  "sample_limit": 30
}
```
- **计算项**（全部在 `src/core/` 新增 `craft.ts` 纯函数，复用 `analysis.ts` 的 `parseRows`；OKLab 用精确矩阵在 TS 实现并写单测对拍 Python `pixel_common.rgb_to_oklab`，误差容限 <1e-4）：
  1. `paletteBudget`（usedColors、离板像素坐标、nearDup ΔE/OKLab 距离对、rareColorCount、top8ColorCoverage）；
  2. `clusters`（8 连通同色簇、孤点比、彩纸屑包埋判定——直接扩展 `analysis.ts` 现有 `sameColor` 邻域逻辑）；
  3. `value`（OKLab p5/p95 动态范围、中间调泥潭、**`lowContrastBoundaryRatio`**）；
  4. `checkerboard`（2×2 棋盘像素占比、8×8 成片率——对应「12% vs 2%」伪像素证据）；
  5. `lightingCoarse`（高光/暗部质心方向与光向余弦）；
  6. **多帧专属代理指标**：
     - `paletteJaccard`（对第 1 帧色集合 Jaccard，锁板帧 FAIL）与局部区域 churn；
     - `temporalDitherFlicker`（棋盘 2×2 窗口覆盖的像素集合在相邻帧的位置不变但颜色 A↔B 交替翻转的比例，衡量抖动相位爬动）；
     - `componentSideFlip`（启发式：按非主躯干色或连通块粗分组，检查左右两侧小组件连通块相对躯干质心的 x 偏移符号是否在非镜像动作帧间发生翻转。**必须标注为 heuristic candidate 供人看图确认，不直接报 FAIL**——动作攻击换向时本来就会换边）。
- **返回与联动**：返回 `checks`（与 `pixel_audit.py` 同名结构，方便技能统一判读）+ `suggestedActions`（例如 `{"type":"select_pixels","coords":[...],"tool":"select","toolArgs":{"x":...}}` 或建议的 `pixel_map` 局部补丁坐标）。AI 拿到坐标后直接调 `select` / `pixel_map` 定点改，不改整张图。
- **配套小改 `view_sprite`**：给 `view_sprite` 增加可选参数 `backgrounds: boolean`（默认 false）——当为 true 时，在 5 联图之外（或复用 critique 参数并列）追加 **黑底 `#000000` / 白底 `#ffffff` / 中灰 `#808080` 三底合成条**，专门检验 Albers 同时对比下外轮廓与 AA 换背景是否发脏。这比新造一个预览工具更省工具面。

### 5.4 工具规格 B（优先级 P1-C++）：`fxd.grid_snap` 变形伪像素网格恢复算子

**补的缺口**：当前混合管线只有两档——「整数 run test 精确通过 → 块众数降采样」与「失败 → 全图 1× 临摹」。但大量 AI 图或外部缩放素材处于中间态：**原图确实画在规则网格上，只是被非整数倍率缩放/轻微模糊/压缩噪声污染了**（例如原 32×32 被缩到 100×100，理论格宽 p≈3.125，块宽在 2–4px 间漂移）。Gridize 等网格恢复研究的实证结论是：只要块宽漂移约束在约 **`[0.75p, 1.25p]`** 内、模糊核约 ≤1px 量级、噪声不过载，就能靠**边缘切点优化 + 格内投票**还原出 1× 像素网格。

**算法管线（放 C++ `fx` 内核，源码标 `// game-fx:`，Python 先写参考实现验证准确率再下沉）**：
1. **估周期 `p` 与相位**（仅在用户未指定 `pitch` 时）：
   - 先求不透明掩码与边缘强度图 `G`（OKLab ΔE 梯度幅值）；
   - 在合理区间 `p ∈ [2.0, 64.0]` 搜索使梳状周期能量最大的 `p`（自相关或投影剖面 Fourier 基频）；
   - **拒绝条件**：若切点处平均梯度能量 `E_grad` 仅比随机均匀切点基线高出很小比例（信噪比低），或估出的网格内部颜色方差/多色格比例极高且无主导众数，说明输入是**自然照片/无网格插画**，返回 `ok:false, reason:"no-grid-prior"`，绝不硬套网格。
2. **动态规划求最优切点序列**（X、Y 两轴独立做 1D DP）：
   - 目标：找切点序列 `0 = c_0 < c_1 < ... < c_K = W`；
   - 约束：每个格宽 `w_i = c_i - c_{i+1}`（注意符号为 `c_{i+1}-c_i`）满足 `w_i ∈ [floor(0.75*p), ceil(1.25*p)]`；
   - 状态转移分数：`score(c_prev, c_cur) = α * gradPeak(c_cur) - β * ((c_cur - c_prev) - p)^2`——既鼓励切在强颜色边界上，又惩罚格宽偏离 `p` 太远（防止全部切在 `0.75p` 下限）。
3. **格内还原（离散，禁均值）**：
   - 每个逻辑格 `(i, j)` 对应像素矩形 `[c_x[i]:c_x[i+1]] × [c_y[j]:c_y[j+1]]`：
   - **Alpha 多数投票**：格内 `alpha ≥ alphaThreshold`（默认 128）像素占比 ≥ `alphaFill`（默认 0.5）→ 不透明，否则透明；
   - **中心加权众数（center-weighted mode）**：把格内像素划分为中心子窗（例如去掉每边外圈 20% 或固定去外圈 1px 后的内核）与外圈；优先在内核统计众数颜色（用 CIEDE2000 或 OKLab ΔE 聚类同色票，避免把轻微色噪拆成几十种色），若内核单色票数占比 < `minCorePurity`（默认 0.5），说明该格骑在原始硬边上（切点没找准或原图有 AA），退回格内全像素众数并记一次 `boundaryDisagreement`。
4. **可选色板锁死**：传入 `palette` 或 `maxColors` 时，直接用本仓库已落地的 **C++ `extract_palette`（`varbox` 防小簇丢失）+ CIEDE2000 `map_palette`** 把众数颜色吸附到目标色板，避免还原后再冒出色票碎屑。
5. **输出与置信度门控**：
   - 输出 1× RGBA（或索引）图 + `gridConfidence ∈ [0,1]`，组成项：① 格内中心众数纯度均值；② 切点位置平均梯度能量 / 非切点平均梯度能量之比（越高说明切点越贴合真实边界）；③ `boundaryDisagreement` 格的占比（越低越好）；④ 相邻逻辑格完全相同的平滑块比例合理性。
   - 门控策略：**`gridConfidence ≥ 0.85`** 才允许自动进入后续 `snap --clean-orphans` 清洗；**`0.65–0.85`** 输出对比图并要求人工确认（不得直接当成品）；**`< 0.65`** 明确建议走参考层 1× 临摹。

**验收指标（下沉 C++ 前必须过的测试集）**：构造 8 组已知 1× ground truth（球体、角色、色带渐变、含 1px 细线图标），分别做非整数缩放（如 2.7×、3.33×、5.2×）+ σ∈{0.4, 0.8} 高斯模糊 + 轻色噪。要求：估 pitch 误差 <5%；还原后 1× 像素**精确一致率（exact-match）≥ 90%**（细线图标 ≥85%），且 `gridConfidence` 与 exact-match 单调正相关（高置信组实测一致率 >95%）；对纯风景照片测试图 100% 返回 `no-grid-prior` 拒绝硬套。

### 5.5 明确不做（或暂不自动做）的功能

1. **不做全自动外轮廓 AA 生成**：外轮廓 AA 依赖背景色（Albers 同时对比），且 45°/水平垂直线本来就不该 AA。自动 AA 极易把干净描边糊成软插画。只做 `aa_policy="none"` 时的超标检测与定点改色建议。
2. **不用 latent img2img 做像素图「局部精修」**：§1.1 PELC 已证潜空间蒙版混合会外溢色漂。修局部一律在 1× 像素域用 `pixel_map` / `select` + 填充做。
3. **不做无契约「AI 味归零」滤镜**：脱离子风格契约的自动滤镜必然破坏 PC-98 抖动、1-bit 网点或 hi-bit 高光。
4. **不把「描边厚度阶跃检测」做成未校准就上线的新 FAIL 项**：静态 L 角误报 161/34 的教训说明，几何启发式未经干净样本集校准前只能放 `details` 观察。

---

## 6. 打磨后的 AI 像素工作流程 SOP

### 6.1 三条生成路线决策树

```
开工：先定 PixelSpec 契约（尺寸、视角、色板 hex/preset、maxColors、光向、描边、AA/抖动策略）
│
├─ 路线 A：Agent 1× 原生直绘（≤64×64 精灵、图标、瓦片、小动画的首选）
│   适用：结构明确、色块规则、需要严格锁色板/多帧一致
│   做法：MCP create_sprite(indexed) + set_palette → pixel_map / fxd / 参数化脚本
│         按「剪影→光族影族→色带→闭塞高光→修台阶→选择性内AA」逐层落像素
│   优势：零潜空间损耗，色板与网格天然精确，可重复改脚本
│
├─ 路线 B：AI 概念图 → 三档转译（复杂场景构图、写实比例参考、材质灵感）
│   第一步：生成概念图时只向模型要「比例、剪影、大色块、明暗分布」（见 §7 提示词）
│   第二步：网格判定
│     档 1：整数 run test 通过（GCD=k, 一致率≥98%）→ 块众数降采样（pixel_study.py）
│     档 2：非整数倍率但网格清晰（grid_snap 上线后 gridConfidence≥0.85）→ 切点众数还原
│     档 3：run test 失败 / gridConfidence<0.65 → 禁硬 snap！
│             参考层 opacity≈80 垫底下，在 1× 画布临摹重画（借构图不借脏像素）
│   第三步：统一走色板 snap + 定点修簇，不保留 AI 原图任意色
│
└─ 路线 C：原生像素生成模型（需要快速出像素草图底子）
    子路线 C1：Retro Diffusion（Astropulse）—— RD Lite / Core / Pro（12–512px，84 风格，最多 9 参考图锁风格，
              支持 hex/.gpl/.pal 锁色板；官方托管 MCP `mcp.retrodiffusion.ai/mcp`）。
              开源权重 RD Flow 64（2026-11-24 发布）：271M 参数，直接在 64×64 网格生成、
              每个像素从随图色板挑选（官方披露平均约 37 色）、真 alpha，训练集 525,430 张 64×64
              （官方称约 2/3 自家模型生成 + 1/3 手绘及缩减图）。
              ★ 许可红线：代码 MIT、提示词读取器 Apache 2.0，但模型权重为
                「RD Flow 64 Model License 1.0（非商业）」。模型卡称生成图归用户可出售，
                但权重不得用于商业付费托管/转售服务；商用前必须核对官方最新许可条款，
                或直接使用官方付费 API。另注意训练集 2/3 是合成图，风格多样性仍受父模型分布约束。
    子路线 C2：SpriteForge 类 LLM 网格索引放置——LLM 直接输出色板索引 token 矩阵（8–64px，最佳 8–32px），
              无扩散无下采样、锁项目色板，支持 Wang 16-tile / 49-tile 地形。
              适用：极小精灵、图标、地形 tile；>64px 时 token 成本与空间注意力一致性急剧下降。
    ★ 共同纪律：原生像素生成只保证「画在网格上、色数受控」，不保证簇形好看、光向统一、无彩纸屑。
      生成后照样过 §6.2 审计闭环（尤其查棋盘碎斑、色带 cohesion、外轮廓 1/2px 跳变）。
```

### 6.2 统一验收闭环（任何路线殊途同归）

1. **锁板与硬化**：`pixel_palette.py snap`（`--dither none --clean-orphans --dedupe-oklab 0.03 --alpha-threshold 128`）把外源色统一进契约色板；刻意高饱和强调色 ≤15%。
2. **进程内/离线双轨审计**：
   - 当前可用：`uv run scripts/pixel_audit.py out.png --spec spec.json --strict --report-dir out/audit`（审 1× 图，退出码 `2` = 美术 FAIL，`1` = 脚本错）。
   - 未来进程内：MCP `audit_sprite_craft` 实时返回坐标 → `select`/`pixel_map` 改像素。
3. **视觉五查（工具已有，不要省）**：
   - 跑 MCP `view_sprite({critique: true})` 拿 5 联图（原色 / 灰度 / 剪影 / 绿色盲模拟 / 1× 原始大小），或看 `audit_sheet.png` 6 格；
   - **换背景测试**（Albers 同时对比）：把精灵分别放到深底、浅底、品红底上看外轮廓 AA 与暗边是否发脏；
   - **眯眼/缩小到 1× 冷读**：用一句白话回答「陌生人会觉得这是什么？前三个视觉重点是什么？」答错重画剪影与明暗，别加细节遮羞；
   - **部件与描边人工三查**（自动指标覆盖不全的地方）：外轮廓有没有 1px/2px 无节奏跳变？武器/手在每一帧是否都在同一侧？相邻大色块 ΔL 是否拉开（不再只有 p95-p5 达标）？
4. **反向补丁修复 ≥2 轮**：严格按 `anti-ai-and-debug.md` §2 的 8 步顺序（网格→alpha→色板→簇→明度光向→描边台阶→细节抖动→跨帧），**绝不为了修 `clusters` 告警去挖透明洞，也绝不在最后一步大改色板结构**。
5. **交付固化**：`.aseprite` 源文件 + 1× PNG（禁 JPG，缩放只整数最近邻）+ `audit.json`（`summary.fails == 0`）+ 冷读结论；动画按 Tag 导出（`export_tags.lua` / `export_tag`），禁 packed 乱序、禁合并重复帧。

### 6.3 动画与抖动专项 SOP（根治换手与屏闪）

- **部件分层而非整帧重画**：把 `body / weapon / head / fx` 拆独立图层或组件 Slice，武器绑定到手的锚点（pivot）运动。改动作时移动/旋转部件图层或改局部像素，而不是让 AI 重新生成整张含武器的角色帧——**换手问题在结构上直接消失**。
- **关键帧复制差分**：先画好 1 张完美关键帧（audit 0 FAIL），复制成其余帧后只改要动的簇（抬腿、压身、武器弧）。跨帧统一用同一张 `.hex` 色板，禁逐帧 `extract`。
- **抖动世界坐标锁定（Obra Dinn 原则）**：需要抖动的材质面，棋盘/Bayer 相位参照**世界/对象固定网格原点**（例如以角色躯干 pivot 为锚 `(0,0)` 起算奇偶性），不随每一帧外接框左上角 `trim` 后的偏移改变。否则角色一动、抖动格子相对身体位移半格，画面就像电视雪花。运行时若开启亚像素相机移动，像素艺术相机位置必须取整到整数像素。

---

## 7. 给 AI Agent 的提示词与指导模板

### 7.1 先分清「给生成模型的提示词」和「给绘画 Agent 的执行契约」

很多人失败是因为把两套提示词混成一锅。给文生图模型的自然语言写「32×32, 16 colors」，扩散模型**听不懂也无法保证**（它画的是 1024×1024 里的「像 32×32 风格」）；给 Agent 直绘写「复古有氛围感」，Agent 就会随手拉渐变加孤点。

- **反例（必产 AI 味的典型 prompt）**：
  `pixel art of a knight, masterpiece, best quality, 8k, ultra detailed, intricate details, photorealistic lighting, vibrant colors, sharp focus`
  → 触发的全是 LAP/RLHF 写实摄影先验 + 高频细节平均 + CFG 高饱和平行分量。
- **正例 A：给图像生成模型的「概念图参考」提示词**（目标只是借比例与明暗块，之后走路线 B 转译）：
  `Flat graphic illustration concept of a stocky dwarf blacksmith in side view, exaggerated silhouette, clear separation of large shadow mass on lower-right and warm light mass on upper-left, single top-left light source, muted earthy palette with one small orange accent, plain solid dark background, clean geometric shapes, minimal surface texture, no text`
  → 刻意不要 `pixel art / 8-bit` 标签（避免污染伪像素标签先验），直接把它当平涂构图参考，由我们在 1× 网格重画像素语言。
- **正例 B：给绘画 Agent（本仓库 MCP / 脚本）的执行契约**（写进任务 brief 或 spec）：
  ```text
  画布 32×32，INDEXED 模式，光源 top-left，描边 selout（深酒红 #3a1c2e，非纯黑），禁半透明，禁外轮廓 AA。
  色板仅用 [列出 12 个 hex]；maxColors=12（含透明），禁色板外颜色。
  结构顺序：先用深暗色画剪影（3–4 头身、头向左偏 3px 破对称、右手斧单独图层 weapon）→
  背光面大色块（占不透明面积 ~35%）→ 受光面 2 阶 → 核心闭塞 1 阶 → 高光 1 簇（≤6px，放左上额甲/肩甲交界）。
  色带纪律：每材质 3–4 阶，OKLab L 单调递增且相邻 ΔL≥0.06，暗端偏冷紫/酒红、亮端偏暖奶油（禁 #ffffff）。
  簇纪律：默认最小簇 2×2 或 L 形；1px 孤点只允许眼睛、斧刃最高光；台阶 run 单调无 2,1,2 回跳。
  禁止：枕形同心暗环、棋盘抖动（clean-flat）、全身撒碎高光、对称证件照站姿。
  完成后：导出 1× PNG 跑 pixel_audit.py --spec spec.json，用 view_sprite(critique=true) 查灰度/剪影/色盲，
  按 sampleCoords 定点修至少 2 轮，直到 summary.fails=0 且冷读一句话能认出「抡斧矮人铁匠」。
  ```

### 7.2 交付前 12 条自检清单（可直接贴给任何 AI Agent 当 system 补充）

1. 我有明确的 `PixelSpec`（尺寸、色板、光向、描边、AA、抖动），不是凭形容词开画。
2. 我画/改的是 **1× 逻辑图**，不是把放大预览图或 AI 原图当 1× 审。
3. 源文件是 `.aseprite` 或参数化脚本，PNG 只是导出产物，缩放只用整数最近邻。
4. 色板内没有肉眼不可分辨的近重复色，跨材质复用了公共暗色/中和色（cohesion）。
5. 灰度图下暗/中/亮三族分明，影族最亮值暗于光族最暗值，相邻大色块明度差 ≥0.08（不是只有色相不同）。
6. 小体积用 2×2 / L 簇表达，1px 孤点只属于眼睛、刻意高光或已声明质感。
7. 台阶 run 单调或单峰周期，无 `2,1,2` 锯齿；未把正常圆弧 L 台阶误当肘部删掉。
8. 光源只有一个方向，无沿轮廓等厚暗环（枕形光）；暗部偏冷/紫、亮部偏暖/奶油，未滥用 `#ffffff`。
9. 外轮廓已在深、浅、灰三种背景下检查过，无脏 AA 边、无半透明 halo。
10. 高光面积克制、强调色只占焦点 ~5–8%，非焦点区保留平涂安静区。
11. 动画帧间用同一张色板，武器/手部件归属未交换，抖动相位锚定躯干而非外接框左上角。
12. `pixel_audit.py` `summary.fails == 0`、已目视读 `audit_sheet.png` 与 `view_sprite` 5 联图、通过冷读一句话、完成 ≥2 轮定点修复。

---

## 8. 参考资料与出处

### 论文与模型机制
- *Pixel-Space Post-Training of Latent Diffusion Models*（Princeton + Meta GenAI）：arXiv:2409.17565
- *PELC: Pixel-Encoded Latent Composition*（CVPR 2026，latent 非线性与蒙版线性混合伪影）：arXiv:2512.05198
- *DiP: Diffusion in Pixel Space*：arXiv:2511.18822；*DeCo*（DiT 低频/高频分工）：arXiv:2511.19365
- *Adaptive Projected Guidance (APG)*（ETH Zürich & Disney Research，CFG 平行/正交分解）：arXiv:2410.02416
- *EP-CFG / Energy-Based CFG*（Adobe Research，latent 能量与过饱和/过对比）：arXiv:2412.09966
- *The Algorithmic Gaze*（FAccT 2026 对 LAION-Aesthetics Predictor 的审计）：arXiv:2601.09896；LAION-Aesthetics 官方发布博客（LAION 2022，AVA/SAC 训练集构成与 SD1 600M 过滤）
- 偏好对齐与奖励黑客综述（Goodhart 定律与视觉偏好偏移）：ScienceDirect 文章编号 `S1574013726000092`

### 色彩科学、艺术史与视觉生理
- Johannes Itten, *The Art of Color*（1961）——七种色彩对比（含 Contrast of Extension）。
- Josef Albers, *Interaction of Color*（1963）——色彩相对性与面积比例。
- Wilhelm von Bezold（1874 纺织染色图案研究）与后继色彩同化研究（chromatic assimilation）；Michel Eugène Chevreul（同时对比定律）与 Ogden Rood 色彩光学；点彩派 Divisionism / Seurat–Signac 的 *mélange optique*（光学混合）。注：「同时对比」与「Bezold 同化」在色彩同化文献（如蒙塞尔/现代色彩感知教材）中被明确按空间频率/刺激尺度区分。
- Johann Wolfgang von Goethe, *Zur Farbenlehre*（1810）——明度比例与面积平衡关系。
- Zorn 调色板史料：Zorn Collections（佐恩博物馆）藏品与画具记录；Emma Jansson (2022) 对佐恩颜料与调色实践的研究（钴蓝 17 管存货、水彩/风景多色使用，纠偏「只用四色」讹传）。
- Perceptual 与生理依据：Purkinje (1825) 暗视光谱敏感度位移；Weber–Fechner 对数感知律；Edwin H. Land 的 Retinex 色彩恒常理论。
- 感知均匀色彩空间：Björn Ottosson, *OKLab*（2020）矩阵定义（本仓库 `pixel_common.rgb_to_oklab` 同源）；CIEDE2000（Sharma, Wu & Dalal 2005 官方 34 对测试数据与 `deltaE2000.m` 原公式，本仓库 P0 已做交叉验证）。

### 像素大师与团队一手资料
- **cure**：PixelJoint *The Pixel Art Tutorial*（TID=11299）——簇边界、Cohesion/Control、色带按 luminosity 排列、灰度先行。
- **DawnBringer**：PixelJoint TID=26679（`proper color palette control` 原话）与 TID=12795（DB16 色板设计说明：明度段色相分配、互补混灰、红偏紫）。
- **Slynyrd**：Pixelblog #1（HSB 色带 S 驼峰与色相偏移步幅）、Mondo 128 色板构建说明、Tiny Pixels 刹车原则。
- **Pedro Medeiros（Saint11）**：Medium *Pixel Grimoire* 系列 #2（少画线用暗面）、#5/#6（Cluster Sketching 大色块草图流程、台阶/肘部/孤立像素白名单）、#7（AA 五律）；现实教堂照片高光偏暖观察（Pixel Grimoire / 其色彩教程系列）。
- **Cyangmou**：PixelJoint 教程与公开指导（三级线重层级：外轮廓 > 内结构 > 明暗交界）。
- **Eastward（风来之国）/ Pixpil（洪墨染 Moran、Tommo Zhou 周明伟）**：GameRes 游资网报道 `https://www.gameres.com/889890.html`（McCloud 抽象-写实对比《猫头鹰男孩》、暗层提灰降饱和手法、半年定风格与赛璐璐参照）；Pixpil Maoi 引擎分层与实时着色器昼夜光照访谈报道（>5 万帧手绘动画，部分光影交引擎处理）。McCloud, *Understanding Comics*（《理解漫画》抽象连续谱）。

### 生成端工具、案例与网格恢复（注意厂商自测属性）
- **Gridize**（AI 像素网格恢复项目/报告）：沿边缘强度放置切点、格宽约束 `[0.75p, 1.25p]`、格内中心加权投票与 alpha 二值化的方法描述（本文 §5.4 规格参考其约束思想，非本仓库已实现代码）。
- **Retro Diffusion / Astropulse**：官方产品页与文档（RD Lite/Core/Pro 12–512px、84 风格、9 参考图、hex/.gpl/.pal 锁色板、MCP `mcp.retrodiffusion.ai/mcp`）；**RD Flow 64** 模型卡与发布说明（2026-11-24，271M 参数、525,430 训练图构成披露、平均约 37 色、显存需求、RD Flow 64 Model License 1.0 非商业条款；第三方教程 Tutorial3D 对模型卡「生成图可出售」的引述——**商用前须以官方许可原文为准**）。
- **SpriteForge**：项目介绍页（LLM 直接放置 palette-indexed 像素、8–64px、Wang 16/49 地形，以及其与扩散样品的对比数据：29 色/12% 棋盘 vs 7 色/2% 棋盘——**该对比由 SpriteForge 方自测发布，非独立评测**，本文引用时保留此属性标注）。
- **Mopan**：《How to make real pixel art games with AI》（`mopan.ai`）——8 条像素纪律与 Lucas Pope《Obra Dinn》世界坐标抖动引用；该文 Hacker News 讨论帖中的读者评论（指出其示范图剑描边 1/2px 跳变、猫锤换手、序列帧闪烁，作为「结构换手逃过通用指标」的实证案例）。
- Derek Yu：公开像素艺术教程中关于直接选用 Lospec 现成色板的建议；Lucas Pope：《Return of the Obra Dinn》抖动渲染技术分享（固定网格抖动防屏幕爬行）。
