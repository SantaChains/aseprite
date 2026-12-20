# 程序化生成美术与美术算法：研究脉络与头脑风暴

调研日期：2026-12-21。主题：以 Animal Well 为起点的程序化动画/程序化美术算法全景（不限于 2D）。
链接标注：✅ 本次检索直接核实；◐ 广泛通行的官方/经典入口（未逐一打开验证）。

## 0. Animal Well 的技术本质：先破题

Billy Basso 的"画头和脚、身体自动生成"不是黑科技，是**程序化动画（procedural animation）**：
关键帧只摆**骨架端点**（头、脚），中段骨骼由求解器每帧实时重算——IK（逆向运动学）+ 链式物理。蜘蛛在不平地形的落脚计算 = 足部 IK + 落脚点探测 + 步态相位；毛毛虫蜷缩/爬杆 = 链约束 + 曲率控制。

一手来源（Basso 本人）：
- Noclip 纪录片/播客访谈 ✅ https://share.snipd.com/episode/077f1fe2-66fb-4e99-8b15-111ee181e89c （自研 C++ 引擎七年、从 sprite atlas 迁到 Aseprite 并 fork 导出器做二进制动画格式、白狗是第一个多状态动画生物）
- PAX West 2023 访谈 ✅ https://bossrush.net/2023/09/03/pax-2023-boss-rush-interview-with-animal-well-developer-billy-basso/
- 自研引擎动机 ✅ https://www.techradar.com/news/how-animal-well-uses-the-ps5-hardware-for-its-new-beautiful-metroidvania-world
- GDC 2025 中文报道 ✅ https://www.cgames.com/contents/2/6696.html

**取舍提醒**：访谈讲的是工具链与动机，具体的 IK 求解细节 Basso 未写技术博客——真正的方法论在 Rain World 的 GDC 演讲和下面的算法族论文里。

## 1. 前辈标杆（游戏案例）

- **Rain World《雨世界》——程序化动画的开山案例**。GDC 2016 Animation Bootcamp《The Rain World Animation Process》（Joar Jakobsson & James Therrien）✅ YouTube：https://youtu.be/sVntwsrjNe4 （中文翻译：https://m.bilibili.com/video/BV13x411n7YW ）
  - 生物不用传统骨骼动画：多个刚体 + hinge joint 串成链，动画从物理模拟中"长出来"。学术分析可见学位论文 ✅ https://dhha.dev/PALibraryDissertation.pdf （§2.1 专门拆解 Rain World）
  - 触手/链条的"抓点滑移"机制逐帧解析 ✅ https://candlesign.github.io/Rain-World-Devlog/Pages/080 （当前抓点落后身体太远就释放、重新抓取——这就是爬杆/蜷缩的核心 trick）
- **Motion Matching（For Honor, GDC 2016, Simon Clavet）** ◐ ——3D 侧的标杆：从动画片段库里每帧选最匹配的一帧，与程序化动画互补。
- **Active Ragdoll（Gang Beasts / Human Fall Flat）** ◐ ——肌肉驱动的物理角色，全程序化姿态控制的极端路线。
- **Spore** ◐ ——自动装配：任意拼装的生物自动生成骨架/步态，程序化美术+程序化动画的合体。

## 2. 核心算法族（论文级）

### 2.1 逆向运动学（IK）——"脚放哪里"
- **FABRIK**（Aristidou & Lasenby, Graphical Models 2011）✅ 作者页 https://andreasaristidou.com/FABRIK ；论文 https://dl.acm.org/doi/abs/10.1016/j.gmod.2011.05.003 ；约束扩展版 PDF ✅ https://www.andreasaristidou.com/publications/papers/Extending_FABRIK_with_Model_C%ce%bfnstraints.pdf
  - 不用旋转角/矩阵，只做"点到线的收缩"，几次迭代收敛、实现十行代码——**做 2D 腿/触手/蜘蛛足首选**。带模型约束扩展（关节角度限制）。
- CCD（循环坐标下降）与解析二骨 IK ◐ ——教科书方法，2D 两段腿可直接用余弦定理闭式解。

### 2.2 链与软体——"身体怎么动"
- **Thomas Jakobsen《Advanced Character Physics》**（GDC 2001，Hitman 布料/链条）◐ ——Verlet 积分 + 约束松弛，链条/触手/布料的十行级实现祖源。
- **Position Based Dynamics**（Müller et al. 2007）◐ https://matthias-mueller-fischer.github.io/publications/posBasedDyn.pdf ——Verlet 的严格化。
- **XPBD**（Macklin et al. 2016）◐ ——合规约束， stiffness 独立于迭代次数，现代实现标准。
- **取舍**：2D 像素游戏里用 Verlet 就够（像素分辨率下刚度差异不可见）；需要精确控制刚度才上 XPBD。

### 2.3 足部放置与步态——"蜘蛛在不平地面"
配方（游戏工业通行做法）：落脚点 = 身体速度方向前方的**静态最佳点**（对地形做 raycast/高度采样），足端用 2 骨 IK 到该点；落脚点落后超过阈值就"跨步"（抛物线插值），步态按**相位表**交错（蜘蛛 8 足分 4 相位组）。Rain World 的抓点滑移（§1 devlog）是同一思想的爪版。

### 2.4 沿杆/沿曲线爬行——"旋转爬杆"
- 曲线参数化 + **Frenet 标架**（切向/法向/副法向）定位每个链节 ◐ ——把杆离散成样条，链节约束在曲线上滑动，身体朝向取切线方向。爬杆旋转 = 相位沿弧长推进。
- Rain World 触手的"释放-重抓"（§1）解决弧长耗尽问题。

### 2.5 蠕动/蜷缩——"毛毛虫"
- 蛇行/蠕动的生物学原型是**侧向波动（lateral undulation）**：波沿体长传播、波幅沿节渐变 ◐ 。
- 工程配方：N 节链，第 i 节偏移 = `sin(phase + i·k)·amp(i)`，amp 沿链从 0 渐增到最大——蠕动；蜷缩 = 沿链**曲率**线性增大（每节转角累加）+ 端点固定；爬行前进 = 相位推进 + 各节沿身体轴回缩补偿（"虹吸"式推进）。**无权威单篇论文，属于多源配方**——Verlet 链 + 正弦驱动即可在 16×16 像素级实现。

### 2.6 程序化生成美术本体（画面内容）
- **Wave Function Collapse（Max Gumin）** ✅ https://github.com/mxgmn/WaveFunctionCollapse ——从单张样图生成局部相似的位图/瓦片图；学术化梳理 ✅ https://records.sigmm.org/?open-source-item=procedural-content-generation-the-open-source-success-story-of-wave-function-collapse ；层级语义扩展 HSWFC ✅ https://dl.acm.org/doi/fullHtml/10.1145/3649921.3659852
- **L-systems /《The Algorithmic Beauty of Plants》**（Prusinkiewicz & Lindenmayer）◐ https://algorithmicbotany.org/papers/abop.pdf ——植物/分支结构的生成文法（免费全书 PDF）。
- **反应扩散（图灵斑图）**——Turing 1952《The Chemical Basis of Morphogenesis》◐ ——斑点/条纹的程序化来源。
- **Marching Squares** ◐ ——等高线提取，像素画描边/洞穴连通轮廓的标准武器。
- **SDF（有向距离场）2D 艺术**——Inigo Quilez 文章集 ◐ https://iquilezles.org/articles/distfunctions2d/ ——代码画画的完整数学工具箱（圆角/混合/变形）。
- **Perlin/Simplex 噪声**——《Improving Noise》(Perlin 2002) ◐ ——一切自然感的基础。
- **Boids / Steering Behaviors**（Reynolds）◐ https://www.red3d.com/cwr/boids/ ；https://www.red3d.com/cwr/steer/ ——群体与转向力的行为算法（虫群/鱼群的"活"感）。
- **PCG 学术总纲**：《Procedural Content Generation in Games》（Togelius/Shaker/Nelson，免费全书）◐ https://www.pcgbook.com/ ；年度 FDG PCG Workshop ◐ ——方法论全景。

## 3. 头脑风暴：把三个 case 拆成可写代码的配方

**A. 画头画脚、身体自动生成（Animal Well 式）**
1. 只做关键帧端点：头（1 点）+ 足（2-4 点）逐帧手摆
2. 脊椎 = 头到骨盆的 Catmull-Rom 样条，沿样条按体宽画像素列
3. 足到髋 = 2 骨 FABRIK/余弦定理；足接地时髋随身体
4. 挤压拉伸从骨架算：身体长度变化率 → 缩放系数（12 原则的机械化）

**B. 蜘蛛不平地行走**
1. 8 足锚点绕身体椭圆分布；每足维护"当前落脚点"
2. 落脚点探测：身体前方 45° 扇区采样地形高度，取"最佳距离"点
3. 触发跨步：落脚点距理想位置 > 阈值；同相位组的足不同时跨步
4. 跨步轨迹 = 平面插值 + 抬脚高度抛物线；足 IK 收敛到轨迹

**C. 毛毛虫蜷缩爬行 / 爬杆**
1. 蜷缩：链节曲率从尾到头线性增加，头部锚定，N 节卷成螺线（极坐标 r 递减）
2. 蠕动前进：`sin(phase + i·k)` 沿链波 + 头部锚点步进（每波峰前进 1px）
3. 爬杆：杆离散为参数曲线，链节约束到曲线上（弧长参数），朝向 = 切向；旋转 = 弧长参数随时间推进，尾节追进头部释放的弧长

**在本仓库的落地路径**：以上配方都可以进 `aseprite-mcp-unified` 的 snippets 单源做成新工具（如 `draw_chain`、`procedural_walk_frames`），逐帧生成 → `export_tag` 输出 GIF/spritesheet——程序化动画与现有 56 工具链天然衔接。

## 4. 阅读顺序

1. Rain World GDC 演讲（建立"物理即动画"直觉）→ 2. Jakobsen Verlet（十行实现链条）→ 3. FABRIK（腿/足）→ 4. pcgbook（PCG 全景）→ 5. WFC/abop/iq SDF（按需专项）
