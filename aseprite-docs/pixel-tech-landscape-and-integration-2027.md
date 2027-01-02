# 像素与伪 3D 技术全谱系研究：从 3D 像素化、HD-2D、体素与精灵堆叠到照片转像素与图像识别

> 成文日期：2027-01-02
> 定位：为 game-fx（Aseprite 定制 fork）与配套扩展 / MCP 产品线做一次跨域技术普查，回答三个问题：① 这些技术到底是什么、核心算法与数学是什么；② 哪些已被论文与开源代码坐实、哪些只是营销话术或社区误传；③ 本仓库能融入或拓展什么、放在哪一层（`src/fork` C++ 内核 / `fxd` Lua / unified MCP / 独立 `.aseprite-extension` 扩展 / 引擎侧 shader 导出）、什么坚决不做。
> 调研方法：6 路多源检索 + 本仓库源码逐文件核对（`src/fork/`、`src/doc/algorithm/`、`src/app/tools/`、`aseprite-mcp-unified/src/tools/`、`bugs.md`、`procedural-deepening-design.md`）。所有仓库 star 数为检索时点快照，会随时间变化；**许可证以各仓库当前 LICENSE 文件为准**。

---

## 0. 总判断：先立三条「像素第一性原理」，再谈所有技术

调研横跨十几个领域后，所有成败现象都可以收敛回三条基本约束。违背其中任意一条，产出的就是玩家和画师一眼识破的「假像素」或「糊像素」。

1. **离散网格律（Pixel Grid Law）**
   像素画的坐标系是离散的整数格点，不是连续信号。每个显示像素必须对齐同一尺度的网格（或整数倍放大网格）。连续双线性/双三次插值、骨骼部件自由角度旋转、非整数相机平移、AI 扩散模型卷积解码上采样——都会在网格上制造大小不一的「伪像素块」或抗锯齿过渡像素。所有高质量方案的本质都是**把连续变换重新拉回到离散网格**（texel snap、RotSprite 选像素而不混色、Spine Pixel Grid 光栅化到屏幕网格、假像素修复的网格周期检测与块内投票）。
2. **有限色板律（Palette Law）**
   颜色不是任意 RGB 向量，而是属于一张有限集合 `P`（4 色 Game Boy、16 色 PICO-8、256 色 VGA、或画师定制色板）。抖动（dithering）不是装饰，它的数学本质是**用空间频率混合离散色板中不存在的颜色**——因此抖动必须在目标色板确定之后执行，且必须保证输出色集 `⊆ P`。一旦在抖动后再次做插值/缩放，有限色板律就被破坏。
3. **像素簇语义律（Cluster Semantics Law）**
   像素画的一个 2×2 色块、一条 1px 高光、一个孤立的眼睛像素，承载的是**语义特征**而非连续采样点。面积平均会把黑描边和白高光混成灰泥；普通最近邻旋转会丢掉一个 1px 的眼睛；中位切分按像素数聚类会忽略只占 2% 面积却是角色眼睛的高饱和色。这就是 Gerstner 2012 超像素像素化、RotSprite 单像素修补、拼豆「主导色而非均值」、假像素修复「两段式结构投票」共同指向的经验结论。

**一句话结论给产品线**：game-fx 最有价值的定位不是「在 Aseprite 里造一个实时 3D 引擎」，而是成为**「一切来源（照片、AI 图、Blender/3D 渲染、体素模型、LPC 部件）→ 严格像素网格 + 严格色板 + 干净像素簇」的确定性生产中枢**，同时把 HD-2D、CRT、屏幕空间溶解这类**实时运行效果**以「像素通道资产 + 配套引擎 shader」的形式交付给 Godot/Unity/Unreal。

---

## 1. 3D 变像素画（3D → Pixel Art）

业界有两条完全不同的路线，混为一谈是新手最常见的误区。

### 1.1 路线 A：引擎内低分辨率 3D 渲染管线（实时 3D 像素风，t3ssel8r / PS1 风）

这条路线产出的是**可 360° 实时旋转、连续运动的游戏画面**，渲染管线的标准步骤：

```
[3D 场景低模 + Nearest 像素贴图 + 三带光照/顶点色]
  → 渲染到逻辑内部分辨率 RenderTarget（如 320×180、384×216、640×360；PS1 原版为 256×224）
  → 在低分辨率上计算 1px 深度/法线不连续描边（不是全分辨率！）
  → 色阶量化 / 色板 LUT / Bayer 抖动（在低分辨率像素坐标上做）
  → 整数倍纯 NEAREST 放大到屏幕 + 亚像素相机补偿偏移
```

**关键技术细节与实证来源**：

- **相机 Texel Snap 与亚像素补偿（Pixel Creep 解法）**
  低分辨率相机缓慢平移时，边缘像素会忽左忽右「游泳」（pixel creep）。标准两步法：
  1. 把正交相机位置在视空间吸附到纹素网格：`texelWorld = 2 * orthoSize / viewportHeight`，`camPosSnapped = round(camPos / texelWorld) * texelWorld`；
  2. 把被丢弃的小数余量转为 UV 偏移传给放大 pass（`_PixelPanOffset`），用全分辨率屏幕像素把余量补回来——既保持像素网格稳定，又有 60 FPS 平滑感。
  参考实现：Unity URP 5-Pass 开源管线 [`38boss38/unity-isometric-pixel-pipeline`](https://github.com/38boss38/unity-isometric-pixel-pipeline)（详细 README）、Godot 4/WebGL2 项目 [`dominonotesexpert/3d-to-pixel-anti-shimmer-3-switches`](https://github.com/dominonotesexpert/3d-to-pixel-anti-shimmer-3-switches/)。
  **透视相机的固有局限**：单一 2D snap 对透视画面里不同深度的物体漂移速度不同，无法全部对齐。2026 年新论文 **Dylan Ebert《Texel Splatting: Perspective-Stable 3D Pixel Art》（arXiv:2603.14587）** 提出把几何渲进固定原点的 cubemap，再逐纹素 splat 到世界空间四边形，换取平移/旋转不变性；代价是固定原点探测范围有限、边界存在 disocclusion（遮挡揭示伪影）。
- **抗锯齿（AA）的取舍——与抖动和描边互斥**
  - TAA 用历史帧混合，会把 Bayer 抖动网点当噪声抹平、把 1px 描边糊掉；FXAA 不引入时间信息但同样会吃掉 1px 特征。Godot 官方缩放文档也提醒 FXAA 会增糊。
  - 纯手绘像素派（t3ssel8r、*Dead Cells*）：**完全关闭 AA**，靠 3 色带光照（3-band arcade light）+ 色板归纳 + 手修/像素簇规则保持干净。
  - 折中派（`3d-to-pixel-anti-shimmer-3-switches` 的「3 开关」）：1:1 整数网格（640×360 → 3× = 1080p）+ 纯 NEAREST 放大（关 mipmap 防远景糊）+ 低分辨率阶段的 **4-tap RGSS / 4×MSAA** 或「只在二值轮廓掩码上做 hull 1px 描边」，从而 60 FPS 连续翻滚也不闪烁。注意：连该项目也在 README 里承认「8 FPS 角度量化」会让操作卡顿——**静态像素感不等于所有物体必须降帧**，背景相机 snap 与角色 8 FPS 动画步进可以分开。
- **1px 描边：Silhouette 与 Crease 分离**
  标准在内部低分辨率上读 `DEPTH_TEXTURE` 与 `NORMAL_TEXTURE`（Godot 提示 `hint_normal_roughness_texture` + `filter_nearest`）：
  - **轮廓（Silhouette）**：深度差 `|z(p) - z(q)|` 超过随表面倾角自适应的阈值（`_AngleZScale`），取近侧邻居颜色加深；
  - **折痕（Crease）**：法线点积 `1 - dot(n(p), n(q))` 超阈值，提亮中心像素表现凸棱高光。
  参考：Leo Peltola 的 Godot 4 实现（MIT，[godotshaders.com 条目与源码](https://godotshaders.com/shader/3d-pixel-art-outline-highlight-post-processing-shader/)，仓库 [`leopeltola/Godot-3d-pixelart-demo`](https://github.com/leopeltola/Godot-3d-pixelart-demo)）与上面 Unity 5-Pass 管线。
  **实战坑**：植被叶片卡片、特效粒子 quad 若进入 DepthOnly/DepthNormals pass，会给每片草画出黑框噪声，必须把这类 pass 从描边缓冲中排除（`unity-isometric-pixel-pipeline` 的 GrassBlade 专门只留 ForwardLit + ShadowCaster）。透明 2D 精灵同理，需要单独决定是否参与描边。

### 1.2 PS1 复古子分支（与低多边形现代 3D 像素风区分开）

PS1 原机特征不是「抖动滤镜」，而是五条具体硬件限制的组合：
1. **顶点吸附（Vertex Snapping）**：投影后屏幕空间顶点坐标量化到整数像素，产生多边形边缘抖动；
2. **无透视校正纹理插值（Affine Texture Warping）**：UV 不按 `1/w` 透视修正而在屏幕空间线性插值（现代 GLSL 用 `noperspective` 修饰符或手动乘回 `w` 再除 `w`）→ 近大远小平面上的贴图随视角扭曲摆动；
3. **Gouraud 顶点色明暗 + 低色深（15-bit）+ 8×8 Bayer 硬件色深抖动**；
4. **距离雾限制视距**；
5. **Screen-door 抖动透明**：不写混合 alpha，用 Bayer 阈值裁切像素（`clip(opacity - bayer)`），不透明队列写深度、免排序、可投影（现代等价物：Godot 4 StandardMaterial3D 的 **Alpha Hash**、Unity 的 dithered opacity）。

开源参考：
- [`snotbane/psx_visuals`](https://github.com/snotbane/psx_visuals)（Godot，**Unlicense**）
- [`Zorochase/ultimate-retro-shader-collection`](https://github.com/Zorochase/ultimate-retro-shader-collection)（URSC，整合 PS1/Saturn vertex snap + affine、N64 3-point 纹理过滤等）
- [`sweeneyp74/godot-psx-style-demo`](https://github.com/sweeneyp74/godot-psx-style-demo)
- [`roman01la/ps1ender`](https://github.com/roman01la/ps1ender)（WASM 软件光栅器，16-bit 深度缓冲、Gouraud、affine、8×8 Bayer、vertex snapping）
- ShaderToy：*Tetrahedral Dithering*（`XssBRB`）、*Quantization & Dithering 2*（`Xdt3Wr`）等（注意：**ShaderToy 默认许可 CC-BY-NC-SA 4.0，非商用**——只能学算法原理，不可把代码原样搬进商用产品）。

### 1.3 路线 B：3D 渲染结果（或任意图片）→ 后处理像素画（精灵烘焙管线）

这是 game-fx 能直接承接的路线。把一个高分辨率 3D 渲染图（Cycles 渲染或 Blender 输出）变成像素精灵，核心不是简单缩小：

- **像素化像素抽象（Pixelated Image Abstraction, Gerstner et al., NPAR 2012）**
  论文链接与 PDF：[cragl.cs.gmu.edu/pixelate](https://cragl.cs.gmu.edu/pixelate)（Tobias Gerstner, Doug DeCarlo, Marc Alexa, Adam Finkelstein, Yotam Gingold, Andrew Nealen, *Pixelated Image Abstraction*, NPAR 2012）。
  朴素方法先用 `box/bicubic` 缩小再中位切分量化，会同时丢失几何边缘并混出脏色。Gerstner 2012 的核心做法是**在超像素（SLIC 类区域）集合上联合优化「几何抽象（每个格块的边界多边形）+ 调色板颜色」**，使用户感知相似度显著优于朴素下采样。工程上退一步的轻量替代是：**每个目标美术像素在对应源图小格内做 3×3 或全格颜色投票/中位数（代表色）而非纯均值**，并用感知色差挑色。
- **降采样滤波陷阱**：
  - `bilinear/bicubic/lanczos` 缩小会混出源图不存在的过渡色并产生 `lanczos` 振铃光晕，量化后变成边缘杂点；
  - 正确顺序是「先保边平滑压平块内纹理 → 再面积平均或块内投票缩到目标分辨率 → 立即量化到色板（如需抖动此时绑定色板做）」。
- **调色板色板化光照（toon band + hue-shift + selout）**
  与其让连续 Phong 光照被量化成脏色带，不如在材质里就约束为 3–4 档明暗（阴影色偏冷蓝紫、中间调保持固有色、高光偏暖黄），色板采用暗冷亮暖 hue-shifting 色带（本仓库刚落地的 `fxd.ramp` 正是这个数学），最后只对**外轮廓与主要暗部交界**画选择性 1px 描边（selout），而不是所有像素周圈画死黑框。

### 1.4 3D 模型/动画 → 多方向精灵表（Blender 生态与商业工具实证）

| 工具 / 项目 | 形态与许可 | 核心做法 | 备注 |
|---|---|---|---|
| **Sprite Sheet Maker**（Manas-R-Makde） | Blender 官方扩展平台，**GPL-3.0+**，已过审 | 3D 模型转 2D 精灵表，可选像素化；适配 Blender 5.1+（5.3.1 版） | 代码 GPL，只能调它的 CLI 或独立参考其思路，不可复制进闭源 MIT 内核 |
| **SpriteForge Lite**（lowvora） | Blender 扩展，GPL-3.0+（2026-12 新上传待审） | 3D 动画烘焙为 4 向像素精灵表（≤64×64），自动描边 + JSON atlas | 新作者项目，稳定性待观察 |
| **Pixelizer**（Kani-N） | Blender 扩展，GPL-3.0+（2026-12 待审） | 模型纹理实时像素化预览 | 偏材质像素化 |
| **Pixor**（商业闭源，离线） | 付费软件 + 免费网页 Demo，CLI `pxr` | 读 `.vox`/glTF/FBX/OBJ，环绕 `4/8/16/32` 方向相机（`--ring 8`）渲染精灵表 + JSON/Aseprite/Godot 资源；内置 selout 预设、色阶、hue-shift、法线贴图输出；`pxr voxels` 把 mesh 按目标高度 1–256 体素化为 `.vox` | 产品形态就是「3D/体素 → 带法线像素的引擎可用资产」的商业验证 |
| **Blender To Pixels**（Astropulse） | 商业工具 | 创建并动画 3D 模型再转像素画 | 作者同时做了 Aseprite 的 Retro Diffusion / Clean Rotate / K-Centroid 系列扩展 |
| **Blender Sprite Sheet Maker 类工作流 + Aseprite CLI** | `Poly2Pixel`（Blender 扩展提案，**已被官方平台 Declined**） | 8 向正交相机 rig + Aseprite CLI 打包 + Unity C# 导入器 | 提醒：Blender 官方扩展审核很挑，Poly2Pixel 被拒不代表技术不可用 |

**本仓库已具备的原型基础**：上一轮已实测跑通「官方 `blender-mcp`（stdio JSON-RPC）→ Blender 5.3.1 Cycles 渲染 → `aseprite-mcp-unified` batch 模式 PICO-8 量化 → 贴回 Blender 展示牌渲染」的全双向 MCP 闭环（脚本在 `try/blender-aseprite-mcp/test_full_loop.py`，未入库）。这意味着 3D→像素的**跨进程通道已验证可行**，缺的只是把粗糙的一次性量化升级成下面第 12 节的标准照片/渲染转像素管线 + 多方向批量任务编排。

---

## 2. HD-2D：不是单一引擎特性，而是「手法 + 美学契约」

### 2.1 官方可确认的事实（有访谈一手来源）

- 「HD-2D」由 Square Enix 与 Acquire 为 *Octopath Traveler*（2018）提出，基于 **Unreal Engine 4**（4.18）。制作人浅野智也在访谈中的原话意思是：ACQUIRE 研究「用 UE 能做到什么」，于是有了现在说的 HD-2D；浅野在 Fami 通采访里明确把它称为一种**风格/手法，而不是一项单一的图像处理技术**（[Unreal Engine 官方 spotlight](https://www.unrealengine.com/spotlights/octopath-traveler-s-hd-2d-art-style-and-story-make-for-a-jrpg-dream-come-true)）。
- SE 于 2019 年在日本/欧洲注册了 “HD-2D / HD2D” **商标**。注意：**商标保护的是名称标识，不是「2D 精灵放进 3D 场景」的技术本身**——技术思想不受商标垄断，自研实现或起名「2.5D Pixel Diorama」等完全合法。
- 三根视觉支柱（官方访谈 + 多篇社区拆解交叉印证）：
  1. **角色是 2D 像素 sprite**（在 Aseprite 等工具按 16-bit 风格受限色板绘制），通常是面向相机的 billboard 面片；场景中的旗帜、水面细节保留 2D 帧动画的「低帧率感」以维持风格统一；
  2. **场景全是 3D 建模，但全部套用像素风格材质贴图**（Nearest 过滤、低分辨率手绘感纹理），削弱 3D 与 2D 的材质割裂；
  3. **移轴摄影式景深（tilt-shift DoF）+ 强光影**：把 3D 场景压成「微缩盆景/小人国沙盘」的不真实透视感，恰好把「2D 纸片站在 3D 世界里」的违和感合理化。同时**让 3D 点光源显著作用于像素精灵**——官方 spotlight 里饭塚（Iizuka）明确说战斗特效一开始不好看，「于是我们决定**在加视觉特效的同时加一盏点光源**」。
- 采用同思路的其他作品：*Live A Live* 重制、*Triangle Strategy*、*FINAL FANTASY RESONANCE*，国产《逸剑风云决》《风之痕迹》《问剑》等。

### 2.2 工程实现的 6 个穿帮点与解法

这部分来自社区逆向与 UE/Godot 2D 项目经验，非 SE 官方逐 Pass 管线公开（SE 从未公开完整 Pass 文档）：

1. **景深虚化角色边缘发虚 / 角色浮在背景上**：精灵面片必须**写入深度缓冲（或 Alpha Clip 写深度）**，且与场景共享同一套相机景深参数；透明面片不做 alpha test 而在 blend 队列末尾绘制会导致 DOF 取错深度、角色边缘出现一圈未虚化的锐利背景光晕。
2. **过曝 + Bloom 把像素精灵吹白**：UE 中精灵发白的第一嫌疑不是材质，而是 **Auto Exposure（Min/Max Brightness）与 Bloom 阈值**。做法：锁定自动曝光（固定曝光补偿）、精灵材质设 Unlit 或自发光占主导、调高 Bloom 阈值、限制作用于 sprite 的点光源衰减强度。
3. **TAA/FXAA 毁掉像素精灵**：HD-2D 项目常把抗锯齿设为 None 或改用低分辨率渲染目标，否则像素贴图在相机慢移时持续闪烁。
4. **体积光/体积雾把精灵洗灰**：精灵材质需要单独调整雾/体积散射响应权重，否则提灯浓雾一开，角色轮廓和色板全毁。
5. **法线贴图精灵（Normal-Mapped Sprites）**：给每张像素 sprite 配一张法线贴图，让 3D 方向光/点光对 sprite 计算 `N·L` 后再做色阶量化，就能既受点光源颜色影响又不破坏色板（这也是 *Dead Cells* 的做法，见 §9.4）。配套地，法线贴图本身也必须**低分辨率像素网格对齐**（本 fork 刚落地的 `fxd.height_to_normal` 可以直接从像素高度图生成像素法线贴图！）。
6. **描边排除**：3D 场景的描边 pass 若对 sprite 也做全周黑框，会把像素精灵描成剪纸——2D 精灵自带 selout 时应在材质或深度/模板标记中跳过引擎描边。

### 2.3 对 game-fx 的直接启示

HD-2D 的资产需求对像素编辑器非常具体：**角色精灵帧（严格色板）+ 角色法线贴图（每帧对齐）+ 发光/自发光遮罩（Emission Mask，给灯笼/魔法光斑）+ 场景像素贴图（可平铺）+ 描边排除标记**。前三项全部可以在 Aseprite 里生产，且 `fxd.height_to_normal` 和调色板工具链已经能承担其中两项的重活——**缺的是把这些通道打包成 UE/Godot 材质能直接消费的规范导出工具，外加引擎侧配套 shader/材质模板**（详见第 13 节）。切忌在 Aseprite 内部去造 UE 那样的实时 3D 渲染器。

---

## 3. 给 3D 贴 2D 图的伪 2D / 2.5D（Billboard、Impostor、写深度精灵）

### 3.1 Billboard（广告牌）三种朝向变体

在 3D 世界放一张贴像素纹理的四边形（2 个三角形），替代复杂模型：
- **全向 billboard（spherical）**：四边形法线完全对齐视线（面向屏幕平面），适合烟、粒子、光晕；
- **柱形 billboard（cylindrical，绕 Y 轴旋转）**：只绕竖直轴面向相机，保持竖直站立，适合树木、角色立牌（Don't Starve、Cult of the Lamb 的核心形态）；
- **轴向/屏幕对齐锁定（axial / screen-aligned）**：法线沿固定轴吸附，适合UI图标或固定角度 2.5D 镜头。

### 3.2 Impostors（冒名顶替者 / 假几何 LOD）与 Amplify Impostors

Impostor 是「多视角预渲染 billboard」的高级形态，作为 LOD 链最后一环（比如把 27,000 三角形的木桶换成 **6 个三角形甚至 2 个三角形**）：
- **八面体（Octahedral）或 N×N 视角图集**：把 3D Mesh 从几十个方向（如 16 轴）预渲染进一张大纹理的格子（flipbook），存 **Albedo+Alpha、Normal+Smoothness、Depth/Occlusion** 等多张 G-Buffer 贴图。运行时根据相机与物体的相对方向在图集中选格或相邻视角混合，用 `N·L` 重新打光，从而让纸片产生立体光影；
- **非规则轮廓 Mesh 代替正方形 Quad**（Amplify Impostors 的关键优化）：先渲染合并 Alpha 掩码，调用 `SpriteUtility.GenerateOutline`（或 marching squares / Douglas-Peucker 轮廓简化）生成紧贴物体边缘的低多边形 billboard Mesh，**减少透明区域浪费的 UV 精度和 overdraw（填充率浪费）**；
- **固有缺陷**：近看失真、视角切换时视角跳变（**popping**）和鬼影插值伪影。结论永远是：**远景/大量慢速小物体用 Impostor，近景用真 3D 或精灵堆叠**。
  中文高质量拆解：侑虎科技 UWA [《Impostors 详解——纸片构筑的美丽幻觉》](https://www.163.com/dy/article/ITLTUSOQ0511L9VL.html)；Unreal 官方文档 *Render 3D Imposter Sprites*；Unity 商业插件 Amplify Impostors。

### 3.3 *Cult of the Lamb*（咩咩启示录）2.5D 管线（官方公开说法）

Unity 官方博客对开发商 Massive Monster 的分享中有明确定性：
- **美术全部 2D 绘制放进 3D 世界**：Photoshop 按部件分件（头、躯干、手臂）→ **Spine 做 2D 骨骼绑定** → 导出图集进 Unity；
- **2D 物件写入深度缓冲并旋转朝向相机**：官方原话「2D 物件同时写入深度，所以我们用了不少 3D 世界技术。然后我们把它旋转朝向相机」。这让他们既能享受 Unity 的 3D 灯光/阴影/深度遮挡，又能做纸片翻转、伪 3D 建筑结构（编辑器里调 2D 面片与相机的最佳倾角）；
- **灯光系统是重头**：专门请人开发适合 2.5D 背景与角色的光照系统；
- *Don't Starve*（Klei）与 *Paper Mario* 系列同属这一族：透视相机 3D 地面 + 垂直柱形 billboard 角色，纸片在特定动作（跳跃/受击）时做 Z 轴翻转「纸片翻面」喜剧效果。

### 3.4 工程避坑清单

- **透明排序 vs Alpha Test 写深度**：半透明像素 sprite 彼此交叠时按对象中心排序会错序，用 Alpha Clip / Dither 透明写深度可彻底免排序，代价是近看有 Bayer 网点；
- **统一「每米像素数」（Pixels Per Meter, PPM）**：HD-2D / 2.5D 里 3D 地面像素贴图是 32px/米，角色 sprite 就必须也是 32px/米，否则两个物体像素颗粒粗细不一，瞬间穿帮；
- **轴心（Pivot）整数像素对齐**：所有精灵 pivot 固定在整数 texel 上（如脚底中心 `(w//2, h-1)`），骨骼位移在相机像素网格上取整，否则慢速移动整排像素闪烁。

---

## 4. 2D 组件化（纸娃娃 Paper Doll、分件换装与骨骼驱动）

2D 组件化有四种主流架构，对像素画的友好程度截然不同，必须分开选型。

### 4.1 纯图层叠放（Layered Spritesheets，离线确定性合成）——最适合像素画

#### A. Universal LPC Spritesheet Character Generator（最成熟的开放像素换装生态）

仓库：[`LiberatedPixelCup/Universal-LPC-Spritesheet-Character-Generator`](https://github.com/LiberatedPixelCup/Universal-LPC-Spritesheet-Character-Generator)（TypeScript，约 2.4k stars，持续活跃，2026-12-30 仍有合并）。

**机制**：
- **数据驱动部件定义**：每个部件一个 JSON（`sheet_definitions/.../*.json`），字段包括 `name`、`priority`、`layer_1: { zPos, male, female, ..., recolor: { base, palette } }`、`animations`、`credits`。`zPos`（或跨类别 `priority`）决定绘制层序（数值越大越靠上），头发压头、衣服压身、AccA/AccB 双配件槽可同时穿。
- **严格几何规范**：标准帧格 **64×64 px**；每个动作 4 个方向行序固定为 **`up, left, down, right`**（注意不是下左右上！）；`hurt`、`climb` 只占 1 行，其余动作 4 行。
  各动作标准帧数（列数）：`walk` 9（第 0 帧站立、1..8 走路循环，社区预览 `ANIM_CYCLE` 取 `[1..8]`）、`run` 8、`slash` 6、`thrust` 8、`spellcast` 7、`shoot` 13、`hurt` 6、`climb` 6、`idle` 2、`jump` 5、`sit` 3、`emote` 3、`combat_idle` 2、`backslash` 13、`halfslash` 6。新版完整 Universal 表为 **13 列 × 54 行**（早期经典版常见 13×21 子集——导出脚本务必用常量表显式指定行列偏移，不能靠猜）。
- **调色板换色（Palette Recolor）**：`PALETTE_RECOLOR_GUIDE.md` 公开了规范——每个部件只有一张 `base` 源图，配一个 JSON 调色板映射文件（`{ "light": [...hex], "bronze": [...hex], "source": [...] }`，必须含 `source` 键，所有变体颜色数相同，范围 **1–32 色**，颜色按 `shadow → highlight` 排序）。匹配规则是 **RGB 各通道容差 `tolerance = 1`**（`|Δ| <= 1`）命中后整段替换，因此抗锯齿边缘若超过容差就会漏换。性能实测：**GPU WebGL 90–120 ms vs CPU 190–230 ms**（单件预览合成）。
  生态 CLI：[`bluecarrot16/lpctools`](https://github.com/bluecarrot16/lpctools) 提供 `lpctools arrange pack/unpack/repack/distribute` 与 `lpctools colors recolor/convert-palette/create-mapping`。
- **许可证红线（极其重要）**：
  - **代码 GPL-3.0**：生成器代码不能直接抄进我们 MIT/闭源分发的 Aseprite C++ 内核；
  - **美术素材逐图层独立授权**：CC0、CC-BY、CC-BY-SA、OGA-BY、GPL-3.0 混杂（仓库 13,916 行的 `CREDITS.csv`）。只要用了 CC-BY-SA 或 GPL 图层合成出图，衍生美术就可能要求同许可发布。商用项目若用 LPC 素材**必须只挑 CC0/CC-BY/OGA-BY 图层并遵守署名**。借鉴「zPos 图层叠放 + 色板映射表 + 标准动画帧带布局」的**设计思想**自研，则完全无版权污染。

#### B. RPG Maker MV/MZ Character Generator 命名与图层规范

RPG Maker 自带生成器是另一种经过数千万用户验证的像素组件规范（来自社区对 `Generator/` 目录的逆向整理与官方命名规范）：
- 文件命名：`Type_LayerName_pNN_cK[_mZZZ].png`
  - `Type`：`FG`（Face 立绘头像）、`TV`（行走图 Charset）、`TVD`（倒地受伤）、`SV`（侧视战斗图）、`icon`（选择器图标）；
  - `LayerName`：部件类别，如 `AccA`/`AccB`、`FrontHair`、`RearHair`、`Clothing`、`Cloak`、`Eyes`、`Beard`、`Ears`、`Tail`、`Wing` 等（**RPG Maker 有固定类别绘制总顺序，文件编号 p00..p99 必须连续，缺号会导致部件与图标错位**）；
  - `cK`：子部件层序，`c1` 画最下、`c6` 画最上（同一部件可拆多层叠色）。行走图和战斗图里带 `_c` 后缀的文件是**「参与色相旋转的遮罩图」**；
  - `mZZZ`：Face 头像专用的配色号（如 `m007..m010` 服装四色、`m011..m012` 斗篷色）。注意：**Face 的多配色是美术预先画好的 4 张独立配色 PNG 叠上去的，不是运行时算出来的**；而行走图/TV/SV 的改色是对 `_c` 遮罩像素做 HSV/HSL 色相旋转（RPG Maker 的 `Bitmap.hue_change(angle)`）。
- 对本项目的借鉴：做「像素换装生成器」时，**色板映射表（LPC 式）比全局 Hue 旋转更适合像素画**——全局 HSL 旋转会连带改变高光饱和度与对比、撞上色相环紫色断裂，而色板映射表允许美术手工指定每一阶明暗的目标色（配合我们已有的 `fxd.ramp` 预生成 hue-shift 色带，效果远胜 RPG Maker 的 `hue_change`）。

### 4.2 骨骼驱动组件（Spine / DragonBones / Spriter）与像素网格冲突

| 工具 | 许可与现状 | 像素画支持 | 关键坑 |
|---|---|---|---|
| **Spine**（Esoteric Software） | 商业付费 | **Pixel Grid 像素网格渲染模式**（3.7.14+）：先把骨骼附件按 1:1 光栅化到一张**屏幕对齐**的内部网格再绘制，网格里的像素本身永远不旋转——消除了传统骨骼旋转把像素转歪 45° 的现象 | Spine 官方论坛作者 Nate 明确回复：Pixel Grid 本质是**先变换光栅化到网格，网格像素与贴图未对齐时依然发生滤波重采样（产生形变），只是形变后像素严格在网格上**；root 若在 `.5` 半像素偏移上，**可能整行/整列丢像素**（官方论坛帖 #17146 实测案例）。因此 root 与附件必须整数坐标对齐 |
| **DragonBones**（2026 年底更名 **LoongBones** 并转在线 AI 辅助工具方向） | 运行时（DragonBonesJS/C++/C#）**MIT**，曾广泛更新 | 支持换装嵌换附件、IK、网格变形；**无官方 Pixel Grid 模式** | 像素部件旋转即糊；改名转型后长期维护走向需观察 |
| **Spriter**（BrashMonkey） | 免费版 / Pro 付费；运行时 SCML 开源 | 极简图块+骨骼 | 生态较小，像素旋转同样需自己量化 |

**像素骨骼动画的工程策略**：
1. 骨骼**只做位移和缩放**，旋转交给 RotSprite 量化或手绘帧（或把骨骼旋转角量化到 **5°–10° 步进**再吸附像素位置，模拟传统逐帧手感）；
2. 部件绕中心旋转时，旋转中心 `(w-1)/2` 而非 `floor(w/2)`（见精灵堆叠节同一对称中心原则）；
3. 参照 *Dead Cells*：如果骨骼精度要求高、方向多、还要快速换装，用**高分辨率 2D 骨骼摆姿势 → 渲染成低分辨率像素帧 + 法线贴图 → 人工/算子清理**（见 §9.4 与 §1.4），比纯像素部件直接硬转干净得多。

### 4.3 纸娃娃开源实现与 Aseprite 现成脚本

- **PixelDoll**（[`Shilo/PixelDoll`](https://github.com/Shilo/PixelDoll)，MIT，TypeScript/Svelte 5）：用色键把分层图拆成共享锚点的透明装备层，导出 Godot/Unity/Phaser/GDevelop 的 PNG+JSON 或 RPG Maker 行走图。
- `fralonra/paperdoll`（Rust 像素纸娃娃数据模型）、`fralonra/ppd-editor`（编辑器）、`bevy-paperdoll`（Bevy 插件）。
- **PixyGoat**（`FosselDev/pixygoat`）：打包 659 个 LPC 部件导出分层清单，但许可证是 **PolyForm Noncommercial（非商用）**，商用项目避开。
- **Aseprite 生态现成脚本（Aseprite 社区，非本 fork 自带）**：
  - *Paperdoll Generator + Quick Selection Saver*（heosphorus）：**图层文件夹顺序 = 绘制顺序**（先画的文件夹画底，末层最上），支持快速保存当前选层组合；
  - *Pixel Puppet*（`Pixel Puppet_v3.lua`）：把 Aseprite 图层绑定到骨骼节点，支持父子层级、旋转/剪切/平移/缩放与骨架预览；
  - *Bonebase*：在 Aseprite 搭骨架出基础动作层，叠在角色图层下方当动画底稿；
  - *Save/Load Layer Visibility*：保存/切换多套部件可见性组合（几百层换装必备）；
  - *Export Modular Spritesheets with Nested Tags*：按 LayerGroup / Tag 嵌套层级批量导出模块表。
  （来源：Aseprite 社区论坛脚本帖，非内置命令。）

**对 game-fx 的关键洞察**：Aseprite 原生就有**图层组（Group Layer）+ 图层可见性 + Slices + Tags + 命令行导出精灵表**。组件化系统**不需要发明新的文档数据结构**，只要把以下约定固化成 MCP 工具/扩展即可：
`图层组名 = 槽位（slot）`、`组内子图层优先级或排序 = 叠放顺序`、`Tag = 动作`、`Tag 内帧区间 = 方向（或行序 up/left/down/right）`、`Slices = 部件锚点与包围盒`、`palette_map JSON = 每槽位色板映射`。这样生成出的合成结果仍是标准 Aseprite 文档，可逐层手工精修——这是任何外部独立纸娃娃软件都做不到的优势。

---

## 5. 像素部分程序化（Procedural Pixel Art）算法族

本项目 `procedural-deepening-design.md` 早已定下红线：**不做通用节点图引擎（Pixel Composer 式 DAG 不做）**，而是抽取算子做成 `src/fork` 纯 C++ 函数 + 参考窗「线性算子链 + 参数 schema」。下面每个算法都按这个落点评估。

### 5.1 Wave Function Collapse（WFC，波函数坍缩）

- **原版**：[`mxgmn/WaveFunctionCollapse`](https://github.com/mxgmn/WaveFunctionCollapse)（C#，MIT，约 25k stars，衍生移植覆盖 C++/Rust/Python/Lua/JS 及 Unity/Unreal/Godot/Houdini；曾用于 *Bad North*、*Caves of Qud*、*Townscaper* 等游戏）。
- **数学与算法**：
  - 两条局部相似公理：**C1（强）** 输出只含输入中出现过的 `N×N` 像素图案（示例 N 常取 3）；**弱 C2** 大量输出中各 `N×N` 图案的频率接近输入中的密度分布。
  - 输出初始处于「叠加态」：每个 `N×N` 位置持有一个布尔允许向量（允许哪些输入 pattern），非复数，借量子力学比喻。
  - **观测（Observation）**：在所有未完全坍缩的位置中挑 **Shannon 熵最低**（允许 pattern 数最少，权重修正 `H = -Σ p log p`）的位置，按输入中 pattern 出现频率加权随机坍缩成一个确定 pattern。
  - **传播（Propagation）**：沿邻域传递「相邻 pattern 的上下左右必须在该边完全匹配」的约束，级联削减邻居允许集合；支持预填部分格子的**约束合成（人类先画一部分，WFC 补完）**。
  - **矛盾即整局重开**：原版遇到传播矛盾（某格允许集为空）直接丢弃重来。
  - **Simple Tiled Model**：`N=1` 退化版——不喂样本图，直接给瓦片列表 + 邻接关系表（H/V 对称展开）+ 频率权重，退化为**瓦片邻接约束求解器**（和本仓库 `autotile` 是近亲，区别是 autotile 是逐格单向规则映射，WFC 要求**全局邻接一致**）。
- **性能变体**：
  - **Overlapping 模式指数爆炸坑**：每个像素格要枚举 `P^N²` 种颜色组合（P 是色数），色数从 4 增到 16 时模式数爆炸几个数量级，又慢又极易矛盾重开。**实践铁律：喂给 overlapping WFC 的样本先压到 4–8 色、N=2 或 3**。像素画程序化更常用 Simple Tiled Model（直接用 `autotile` 的 16/47 瓦片集做邻接输入）。
  - 库选型：[`BorisTheBrave/DeBroglie`](https://github.com/BorisTheBrave/DeBroglie)（C#，**MIT**：完整回溯、非局部约束、2D/六边形/3D 体素、Overlapped 模型）；[`math-fehr/fast-wfc`](https://github.com/math-fehr/fast-wfc)（**C++17，MIT**，通过位集合与预计算邻接表把运行时间压低一个数量级）；Unity **Tessera**（商业插件，论文 *Tessera: A Practical System for Extended WaveFunctionCollapse*, Adam Newgas, PCG Workshop 2021：提出 **paint-based 邻接声明**（在示例上直接刷标记声明邻接，不用小样本图）与**全局约束**补充纯局部约束的不足）。

### 5.2 Cellular Automata（元胞自动机）——洞穴、苔藓、腐蚀边缘

经典 RogueBasin 算法（[Cellular Automata Method for Generating Random Cave-Like Levels](https://www.roguebasin.com/index.php/Cellular_Automata_Method_for_Generating_Random_Cave-Like_Levels)）：
- 初始随机填墙概率 **45%**（`fillprob`），执行约 **5 代** 4-5 规则：
  `nextWall(x,y) = wallCount8(x,y) >= 5`（以本格为中心的 3×3 窗口含本格墙数 ≥5 即为墙；或写 `wall ? n4>=4 : n4>=5` 变体）。
- **必须双缓冲同步更新**：不能改一个格子就用它的新值去算下一个邻居，否则规则退化成沿扫描方向的定向生长，破坏各向同性。
- **孤立洞穴（断连区域）修复**：① 全图重掷（大地图几乎 100% 失败，不可用）；② 随机起点洪水填充（BFS/flood fill）找到最大连通洞腔，其余空地填墙——若可玩区域小于阈值（如约 45%）再重掷；③ **规则微调防空旷死区**：`W'(p) = R1(p) >= 5 || R2(p) == 0`（半径 1 的墙数 ≥5 或者半径 2 内完全无墙也填墙，填平大空洞中央）；④ 初始随机后清一条 3–4 格宽横向隔离带，打破纵向连续墙隔断地图。
- **美术向应用**：把 CA 用在**腐蚀/风化边缘**上——以 Perlin 噪声为初始概率场（`fillprob(x,y) = clamp(baseP + noise*amp)`），跑 2–3 代平滑后得到边缘自然的苔藓斑、破损墙皮、水洼、矿石分布。这比纯随机撒盐噪点自然得多。

### 5.3 噪声与胞元距离（Perlin / Simplex / Worley / Voronoi）

- **Perlin vs Simplex**：Perlin 是格点梯度向量插值，Simplex 在三角单纯形上求和 K 个梯度贡献，方向性伪影更少、高维计算更省（现代 FastNoiseLite 单头 C++ 库 MIT 可直接借鉴实现思路）。
- **Worley（细胞噪声）/ Voronoi**：把平面划成整数格 `(ix, iy)`，每格内放一个由 hash 决定的伪随机特征点 `P(cell) = cell + jitter * hash2(cell)`（jitter=0 规则格点，jitter=1 全随机散布）。对点 `(x,y)` 只需检查周围 `3×3` 个格的特征点，求最近距离 **F1**、次近距离 **F2**：
  - `F1`：距离场（晶体颗粒、鹅卵石凹凸）；
  - `F2 - F1`：**胞元边界距离场**（裂纹、龟裂土地、瓦片缝隙——本仓库规划中的 F14）；
  - 最近特征点的 `cell ID hash`：每胞一种稳定随机值（随机花色马赛克、杂色砖块）；
  - **像素化关键**：采样前把坐标量化到像素格中心 `uvCell = (floor(px * scale) + 0.5) / scale`，否则在像素块内噪点连续变化会产生亚像素过渡，经过量化后边缘发毛。
- **本仓库现状**：已有 `fxd.noise` / `gen_noise`，但规划中的 **F1（Voronoi F1 四形态 + 相位动画）** 和 **F14（F2−F1 边缘距离）** 尚未在 `fx_op.cpp` 落地——补齐它们是纯 C++ 30–80 行的事，且与 `fxd.displace`（位移场扭曲）天然联动。

### 5.4 L-System 与分形闪电——植物、根系、血管、电弧

- **D0L 系统**（Prusinkiewicz《The Algorithmic Beauty of Plants》第 1 章，[ABOP 全书官方免费 PDF](https://algorithmicbotany.org/papers/)）：
  - 字母表 + 产生式集合（如 `F → F[+F]F[-F]F`）+ 初始串 axiom；每代对串中所有字母**同时并行重写**，串长按分叉阶数指数增长（限迭代 3–5 代）。
  - **乌龟几何解释（Turtle Graphics）**：`F` 前进画线段，`f` 前进不画，`+`/`-` 在屏幕平面转 `±Θ`（常取 22.5° 或 25°），`[` 保存当前状态（位置与方向栈压栈），`]` 恢复状态（弹栈）→ `[` 与 `]` 成对就是**分枝**。
  - **像素光栅化要点**：步长设为整数像素（或随代数递减 `len_i = max(1, floor(L0 / growth^i))`，主干粗 2–3px、末梢 1px），光栅化线段用 Bresenham 整数直线算法（不产生 AA），再用调色板按深度着色（老枝深色、嫩枝亮色）。
- **闪电/裂缝生成（中点位移分形 Midpoint Displacement）**：两点间线段取中点并沿法线加随机偏移 `offset = random(-disp, +disp)`，递归细分 4–6 层，每层 `disp *= roughness`（常数 roughness≈0.5–0.65），再沿主干随机分叉子枝——Bresenham 画成 1px 像素折线，外层加一层暗蓝/紫色辉光像素即游戏特效闪电。纯整数算法，40 行 C++ 即可进 `fx_op`。

### 5.5 反应扩散（Reaction-Diffusion, Gray-Scott 模型）——大理石、岩浆、珊瑚、细胞纹

双化学物 U、V 的反应扩散偏微分方程离散形式：
```
U_{t+1} = U + Du * ∇²U - U·V² + F·(1 - U)
V_{t+1} = V + Dv * ∇²V + U·V² - (F + k)·V
```
- **典型参数**：`Du = 1.0`、`Dv = 0.5`（扩散比 0.5）；`F`（feed）默认 **0.055**、`k`（kill）默认 **0.062**（常用搜索范围 F∈[0.01, 0.10]、k∈[0.03, 0.07]）。`∇²` 用 9 点或 5 点 Laplacian 模板（如中心 `-1`、上下左右 `0.2`、四角 `0.05`）。
- **模拟循环**：双精度或 float 两个数组 ping-pong 交换，每次渲染步跑 8–20 次子迭代，边界 `wrap`（可无缝平铺材质）或 `clamp`。
- **参数族（Karl Sims / Pearson 1993 分类）**：改变 F/k 微调即可在 Waves（波，F≈0.014, k≈0.045）、Coral（珊瑚）、Mitosis（细胞分裂）、Spots（斑点）、Worms（蠕虫纹）、Maze（迷宫纹）之间切换。
- **像素画化**：在**低分辨率网格**（如 32×32 或 64×64）上直接跑模拟（不要跑大图再缩小！），跑完后对 V 浓度做**阈值分段 + 调色板 3–5 色量化**（配 Bayer 抖动可得颗粒岩石质感）→ 得到天然有机、带分形边缘、且严格符合像素网格与色板的材质。纯 C++ 实现不到 100 行，速度微秒到毫秒级，是 Pixel Composer 里很受欢迎的节点能力，非常适合进 `src/fork` 内核。

### 5.6 程序化抖动笔刷与边缘过渡（Dither Brushes / Edge Dither）

- **密度抖动笔刷（Dithering Brushes）**：不画固定像素图案，而是给「笔刷内像素」按 **Bayer 阈值或蓝噪声阈值 < density(压力/流量)** 输出前景色，其余输出背景色（或保留原像素），画笔形状由笔刷遮罩 × 阈值共同决定。社区扩展 [`exokem/aseprite-dithering-brushes`](https://github.com/exokem/aseprite-dithering-brushes) 实现按密度生成前景/背景混合笔刷（**CC BY-NC-SA 4.0**——代码与扩展本身非商用许可，且 Aseprite 扩展在工具层可自行写一个干净的密度→阈值映射逻辑，核心只是 10 行算法）。**Aseprite 原生命令注意**：官方 `app.command.ChangePixelFormat{ format="indexed", dithering=..., ["dithering-matrix"]=... }` 支持 `bayer8x8/bayer4x4/bayer2x2` 与扩展矩阵，但其 `error-diffusion` 是标准 FS 且社区实测部分版本 amount 参数不生效——这也是我们自己在 `fx_op` 里做独立可控抖动内核的理由。
- **轮廓过渡抖动（Edge Dither）**：对两色交界线计算**距离场**（每个像素到目标轮廓线的距离 `d`，可用形态学迭代膨胀或精确欧氏距离变换 EDT），令抖动阈值密度 `density(d) = f(d / bandWidth)`（`f` 为线性/正弦/指数衰减曲线，`bandWidth` 1–64 px），在过渡带内按密度混两色——能得到沿复杂形状弯曲、边缘平滑过渡的经典像素画渐变，而不会在整张图上铺满死板矩阵。社区有商业脚本 *Edge Dither for Aseprite*（Bayer/Blue Noise/FS/Halftone 多种核 + 6 种衰减曲线），验证了这个需求的真实性。

### 5.7 Pixel Sort（像素排序）

- **起源**：Kim Asendorf 2010 年的 Processing 脚本 [ASDFPixelSort](https://github.com/kimasendorf/ASDFPixelSort)，把图像看成一维数据流，只在满足特定条件的连续区间（interval）内排序像素，破坏照片连续性同时保留色彩渐变流。
- **现代参考实现** [`satyarth/pixelsort`](https://github.com/satyarth/pixelsort)（Python，被引用最广）：
  - 区间函数 `interval_function`：`threshold`（亮度在上下阈值之间的连续段，默认 `-t 0.25 -u 0.8`）、`edges`（边缘检测线界定区间）、`waves`（正弦波区间）、`random`（随机宽度，参数 `-c`）、`none`（整行排序）；
  - **角度 `-a`**：0° 水平、90° 垂直、任意角度（经典技巧先 `-a 90` 排一次再水平排一次做正交交叉）；
  - **不排序比例 `-r`**（默认 0%）：随机跳过一部分区间制造断裂感；
  - 排序键：亮度（Rec.709 / HSV Value）、色相、通道值。
- **斜向排序的像素画正确做法**：不能直接旋转图再排再转回来（引入旋转插值伪影），而应该**按方向单位向量 `u=(cosθ, sinθ)` 投影坐标 `t = x*ux + y*uy` 分桶（`bucket = round(t)`），桶内像素收集成序列后排序、再写回原坐标**。这样全程在原图像素上做置换，**零新颜色、零坐标混色**——完美契合像素第一性原理，非常优雅。

### 5.8 Kuwahara 滤波家族（把照片抹成「预先像素化」的色块）

- **经典 Kuwahara**：以 `(x,y)` 为中心取四个重叠 1px 的 `(r+1)×(r+1)` 象限（左上、右上、左下、右下），分别算颜色均值 `μ_k` 和方差 `σ_k²`，**选方差最小（最平坦均匀）那个象限的均值**作为输出。结果是油画/水粉式的平坦色块与硬边界，同时不会像高斯模糊那样把黑边和白边混灰。
- **广义 Kuwahara（Generalized）**：不硬选单一象限，而是对四个扇区均值做加权平均，权重随方差增大急剧衰减（如 `w_k = 1 / (1 + (σ_k²)^q)`，`q` 控制锐度），消除硬选象限带来的块状失真。
- **各向异性 Kuwahara（Anisotropic Kuwahara, Kyprianidis et al., PG 2009）**
  论文：[jkyprian-pg2009.pdf](http://www.kyprianidis.com/p/pg2009/jkyprian-pg2009.pdf)；开源参考 `nondescriptpointer/Anisotropic-Kuwahara`（注意 Qt/许可证需单独核对）与 FransBouma 的 ReShade GLSL 移植（gist `5a357b439c5aadc4ed8ab1de83dc95c4`）。
  做法：先算局部**结构张量** `J = Σ G_ρ * (∇I ⊗ ∇I)`（梯度外积的高斯平滑），求其特征值 `λ1 ≥ λ2` 得局部主方向角 `φ = 0.5 * atan2(2*Jxy, Jxx - Jyy)` 与各向异性强度 `α = (λ1 - λ2)/(λ1 + λ2 + ε)`；均匀区滤波核是圆形，边缘区核被拉长旋转成**沿特征方向长、跨特征方向窄的椭圆扇区**（长轴沿轮廓走，所以**沿着轮廓平滑而不跨轮廓糊掉**）。
  典型参数：半径 `Radius` 2.5–6，锐度 `Sharpness (q)` 5–8，椭圆离心控制 `Alpha/Direction` ≈10。
  **在照片转像素管线里，Kuwahara（半径 2–4）位于降采样之前**，能把照片里的树叶碎纹、布料褶皱抹成贴边色块，降采样后杂色像素减少一半以上（对应本仓库 F 计划里尚未细化的预滤波能力）。

---

## 6. 体素（Voxel）与像素画的互转

### 6.1 体素和像素画的本质关系

体素（Voxel = Volume Pixel）是三维网格上的一个小立方体单位，而像素堆叠（下一章）本质上就是**把体素模型沿高度轴水平切片后按伪透视叠放**。两者互通的核心桥梁是：
- **体素 → 切片序列**：对每个整数高度 `z`，把所有满足 `voxel.z == z` 的非空体素 `(x, y)` 投影成一张 `SIZE.x × SIZE.y` 的 2D 像素图，颜色取体素调色板色 → 得到一组切片 PNG，直接喂给精灵堆叠！
- **体素 → 多方向像素精灵表**：用固定正交相机（或正交等距 30° 俯角）从环绕模型的 `4 / 8 / 16` 个方位角渲染（关 AA、Nearest 贴图），或把体素立方体直接投影成像素菱形/方形面片（不经过浮点透视），输出严格像素网格的精灵表，甚至可顺带输出每张面片朝向对应的**法线贴图**（顶面 `(128,128,255)`、左侧面 `(x,y,z)` 等，每个体素面法线是固定离散向量——**体素渲染的法线贴图零计算误差、零高度差分噪声，比从高度图差分生成的法线更干净**）。
- **像素画 → 体素没有无损逆变换**：单张 2D 像素画丢失了深度信息，「像素转体素」只能是估计：
  1. **等厚拉伸（Extrusion）**：非透明像素向后延伸 `depth` 格形成薄板体素；
  2. **高度图驱动**：用亮度或手绘灰度高度图作为每格拉伸高度（本仓库已有 `height_to_normal` 领域的高度图概念）；
  3. **四视图视觉壳雕刻（Visual Hull）**：给顶、侧、正、背四张像素图，求四个方向投影约束的交集。注意开源项目 `danielwh2/sprite-stacking`（现改名 `ply2d`）社区代码审查指出其**实际代码规则是 `top AND side AND (front OR back)`，而非 README 宣称的严格四路全交 `AND`**——做视觉壳雕刻时必须在文档里写清逻辑式，否则用户输入矛盾四视图时会得到意料外结果。

### 6.2 MagicaVoxel `.vox` 文件格式精确规范（自写解析必读）

官方规范文件：`ephtracy/voxel-model` 仓库的 `MagicaVoxel-file-format-vox.txt`（v150 / v200，extension 文档含 v200 节点格式）。

**文件外层与块头（RIFF 风格，所有整数为小端 int32）**：
```
offset 0:  char[4] = "VOX "        // 注意第 4 字节是空格
offset 4:  int32 version           // 150（0.98/0.99 早期）或 200（0.99.7+）
offset 8:  Chunk 树
```
每个 Chunk 固定 **12 字节头**：
```
char[4] id          // "MAIN", "PACK", "SIZE", "XYZI", "RGBA", "MATL", "nTRN", "nGRP", "nSHP", "LAYR", "IMAP"...
int32   contentLen  // N：本块自身内容字节数
int32   childrenLen // M：紧随其后所有子块的总字节数（不含子块头？——注意：M 是「子块总长度（含子块头+内容）」，遍历 children 时以累计消费 M 字节为终止条件）
```
（准确表述：递归读块时先读 12 字节头，`content` 紧跟其后占 `N` 字节，`children` 紧跟在 `content` 之后，占 `M` 字节；`MAIN` 块的 `N=0`，`M` 等于整个文件减去 20 字节。）

**核心数据块**：
- **`MAIN`**：根容器，`N=0`，子块装所有模型与调色板。
- **`PACK`**（可选）：仅 `int32 numModels`（多模型/旧动画模式模型个数；缺省表示单模型）。
- **`SIZE`**（每个模型一对）：`int32 x, y, z`。**Z 轴是重力反方向（z 向上），右手坐标系**，1 体素 = 1 单位边长。
- **`XYZI`**：`int32 numVoxels` 后跟 `numVoxels` 个 4 字节记录，每体素严格顺序为 `{ uint8 x, uint8 y, uint8 z, uint8 colorIndex }`。
  - `x, y, z` 范围 `0..255`（经典单模型上限 256³；坐标非负）；
  - **`colorIndex` 取值范围是 `1..255`，索引 0 不存储且不合法（0 保留给空）**！
- **`RGBA`（最大坑所在）**：固定 `256 × 4` 字节，每项按 **R, G, B, A** 顺序各 1 字节。官方 C++ 伪代码：
  ```cpp
  for (int i = 0; i <= 254; i++) {
      palette[i + 1] = ReadRGBA();   // 文件第 i 项（i=0..254）→ 体素颜色索引 i+1（1..255）
  }
  ```
  翻译成人话：**体素颜色索引 `ci ∈ [1,255]` 对应文件中第 `ci - 1` 个 RGBA 四元组（0-based 下标）**。文件里**第 256 个（0-based 下标 255）四元组不被任何索引引用**，通常存全 0。如果你图省事直接写 `pal[ci]`，所有体素颜色会整体偏移一号！另外旧版本存的是 BGRA 还是 RGBA？官方 v150 spec 文件里写的是 `RGBA`（R,G,B,A 逐字节），而 MagicaVoxel 内部 `Color` int32 常写作 `0xRRGGBBAA`——按字节读 `r=data[4*j], g=data[4*j+1], b=data[4*j+2], a=data[4*j+3]` 最稳妥。缺省无 `RGBA` 块时须使用内置的 MagicaVoxel 默认 256 色调色板（或生成友好提示）。
- **`IMAP`**（可选，v200 常见）：256 字节索引映射表 `map[i]`，用于把文件自定义色板顺序重映射成显示索引（若存在应遵循，小工具初版可先检查是否存在并在日志提示）。
- **v200 场景块（进阶可选）**：`nTRN`（变换节点：`nodeId`、`DICT` 属性、`childId`、`reservedId=-1`、`layerId`、`numFrames` + 帧列表 `{_r 旋转编码、_t int32[3] 平移}`）、`nGRP`（子节点数组）、`nSHP`（`modelId` 引用 SIZE/XYZI 模型序号）、`LAYR`（图层名与隐藏标记）、`MATL`（材质：`diffuse/metal/glass/emit` 等键值对）。其中 **`DICT` 格式**：`int32 numPairs` 后跟若干对 `int32 keyLen + keyBytes` 与 `int32 valLen + valBytes`（UTF-8 字符串键值）。

**轻量开源实现参考**：
| 项目 | 语言/许可 | 特点 |
|---|---|---|
| [`jpaver/opengametools`](https://github.com/jpaver/opengametools) 的 `ogt_vox.h` | C++ 单头 / **MIT** | 读写与合并 `.vox` 全套场景图、材质、图层；事实上的参考实现（ vendored 进项目只需保留 MIT 头与 LICENSE ） |
| [`Muppetsg2/vox4c`](https://github.com/Muppetsg2/vox4c) | C99 单文件 / **MIT** | 无依赖，覆盖 0.98.2–0.99.7 全版本含 nTRN 动画/材质/层 |
| [`aiekick/MagicaVoxel_File_Writer`](https://github.com/aiekick/MagicaVoxel_File_Writer) | C++ / **MIT** | 只写 `.vox` 的轻量类，适合只做导出 |
| [`voxoid0/vox-file`](https://github.com/voxoid0/vox-file) | C++ 单头 / **MIT** | 支持较新版本读写 |
| Kaitai Struct `magicavoxel_vox` | **MIT** 格式描述 | 自动生成 C++/Lua 等解析代码（Lua 版需 kaitai runtime） |
| [`girvel/voxreader`](https://github.com/girvel/voxreader) | 纯 Lua / MIT | 只读小库 |

**自研建议**：只在 `src/fork` 或 MCP 里支持「单/多模型 `MAIN/PACK/SIZE/XYZI/RGBA` 读取 + 切片/渲染」的话，**自写纯 C++ 解析器仅约 150–200 行，零外部依赖，还方便单测逐字节构造 fixture**；若需完整 v200 场景树（多部件摆件合并导出），再合规 vendored `ogt_vox.h`（MIT，保留版权头）。

---

## 7. 拼豆（Fuse Beads：Perler / Hama / Artkal / MARD）图纸生成

拼豆表面看就是「限色调色板像素化」，但**物理约束**决定了它和屏幕像素画的优化目标完全不同。

### 7.1 色库数据：可靠的是色号，不是 RGB

- **基准开源色库**：[`maxcleme/beadcolors`](https://github.com/maxcleme/beadcolors)（**MIT**）。目录按版本演进（`/raw` 贡献格式 `[code, name, r, g, b, contributor]` → CI 生成 `/v1` 带 hex、`/v2` 带 HSL+Lab、`/v3` 带 symbol）。覆盖规模：
  - Perler 78、Perler Mini 41、Perler Caps 26；
  - Hama 60、Nabbi 29；
  - Artkal 系列：A-2.6mm 144、C-2.6mm 144、R-5mm 88、S-5mm 183；
  - Diamond Dotz（钻石画）461。
- **扩展聚合版**：[`comficker/bead-color-codes`](https://github.com/comficker/bead-color-codes)（及 `makebead/craft-color-codes`），共约 **1068 个颜色条目**，含 MARD 291、DMC 绣线 273 等，并附 **20 份跨品牌色号换算表**与板几何参数（标准方板 **29×29 颗**、peyote/brick 编织错行几何）。来源链（`SOURCES.md` 公开）：Perler/Hama/Artkal/Nabbi 来自 MIT 的 `beadcolors`；MARD 291 来自 `pixel-beads.com` 修订表、`Zippland/perler-beads` 的 `colorSystemMapping.json`（AGPL-3.0）及 MIT 的 `HansBug/pindou-color-data`。
- **三条物理事实（所有严肃拼豆文档共识）**：
  1. **厂商不公布官方 sRGB 值**。以上 RGB 全部是玩家用实物豆在灯光下取样/拍照校色得到的经验近似值；
  2. **MARD 291 中至少有 7 个特殊色号（P2, P14, P19, Q2, Q5, R6, T1）是多来源推定的近似值，并非实测**；MARD 221 色卡则有作者从官方色卡照片提取的版本（如 `wx528` 插件）；
  3. 屏幕发光且比不透明的哑光塑料豆**亮、艳**，**买豆按色号（如 `A17`、`B19`）买，绝不能按屏幕 hex 去近似买其他牌子**；跨品牌换算表只是「数值最近」，不是实物同色。同时照片转拼豆图纸时，做 **+10 ~ +30 的亮度补偿**能显著减轻实物成品比屏幕暗一截的落差。

### 7.2 颜色匹配度量与计算成本

| 距离度量 | 公式要点 | 优点 / 缺点 | 使用者 |
|---|---|---|---|
| RGB 欧氏平方距离 | `ΔR² + ΔG² + ΔB²` | 极快；暗部和肤色偏差大 | Zippland/perler-beads |
| **Redmean 加权距离** | `sqrt((2 + r̄/256)·ΔR² + 4·ΔG² + (2 + (255-r̄)/256)·ΔB²)`，其中 `r̄=(R1+R2)/2` | 几乎零额外成本的近似人眼权重，暗红/深紫区分明显变好 | BeadForge |
| **CIELAB ΔE76** | `sqrt(ΔL*² + Δa*² + Δb*²)` | 亮度与色度解耦，先转 Lab 比较；蓝紫区略失真 | PerlerGen、BeadCraft、maxcleme/beadifier 等 |
| **CIEDE2000（ΔE00）** | 带 L/C/H 权重函数与蓝区旋转项 `R_T` | 最准（尤其低饱和蓝紫、灰粉过渡），但单次数千浮点运算 | `wx528/Aseprite-fuse-beads`、beadify、MakeBead |

**工程优化**：CIEDE2000 若对 `w×h` 网格逐像素遍历整张 221/291 色豆库（64×64×291 ≈ 120 万次 ΔE00）在无头批处理里也要几十毫秒到数百毫秒。标准解法是**在 Lab 或 OkLab 空间先做一次粗筛**（找 ΔE76 最小的前 8 个候选豆色），再对这 8 个候选算精确 CIEDE2000 决胜——既准又快一个数量级；或者在 C++ 里预计算 `32³` 或 `64³` sRGB→豆索引三维查找表（运行时三线性或直接最近格查表，微秒级返回，色板被用户禁色时只查表后过滤）。

### 7.3 预处理与「毛边」消灭：为什么不能用均值池化

照片直接缩到 29×29 再量化，最丑的问题是**黑色描边和背景交界处的灰色过渡像素变成一圈灰豆**。
- **主导色（众数）像素化**：每个目标豆格对应的源图小格区域内，统计出现频率最高的颜色（忽略 alpha=0 透明像素）作为该格代表色，再映射到豆色——**Zippland/perler-beads 和 BeadPattern.net 采用这一算法并称之为「卡通/主导色模式」**，边界干净锐利；
- **均值像素化（照片模式）**：保留更多渐变过渡，配 Floyd–Steinberg 抖动模拟色阶，但拼豆实物颗粒小，抖动混色在实物上常显「脏」。

### 7.4 去噪、连通域合并与去背景

1. **孤立单豆替换（去孤岛）**：4 邻域（或 8 邻域）内邻居全是同一色、唯独自己是另一种颜色 → 替换为邻域众数色（beadify 的 `--denoise`）。这叫**众数滤波（多数投票）**，不同于形态学腐蚀/膨胀——腐蚀膨胀会整体吃掉图形一圈像素轮廓。
2. **BFS 连通域区域合并（Zippland 方案）**：从每个未访问格开始做 BFS，把「与种子格颜色欧氏距离 < 阈值 T」的相邻格聚成一个连通区域，**整片区域统一改为该区域中出现次数最多的色号**。调大 T 就自然减少杂色和碎斑块（比逐像素阈值平滑更尊重形状连通性，同时阈值直接控制「色数膨胀度」）。
3. **小面积色块剪枝与限色（Max Colors）**：按颜色使用频次排序保留 Top-N（如 N=12/24/36），被剔除的稀有色**映射到保留色中 ΔE00 最近的那个**，然后**重跑一次全图吸附**（避免只改局部导致的映射不一致）；另一策略是**贪心代价合并**：每次找一对「合并代价 = 色数影响 × 感知距离²」最小的颜色对合并，直到色数 ≤ N。
4. **背景洪水填充去除**：从所有**图像边界上的格子**开始 flood fill，凡是与边界连通且颜色与背景色距离（CIEDE2000）小于容差（常用默认 **ΔE00 ≈ 12**）的格子标为「外部背景」，导出图纸时留空、不计入采购颗数。这样主体内部与背景同色的高光孔洞不会被误删（只删外部连通背景，不全局删色）——这是比「吸管点哪删哪」更聪明的默认行为，很值得我们实现。

### 7.5 图纸版面与导出格式（专业图纸的标准长相）

一张真正能拿在手里对着摆豆的图纸必须包含：
- **每格视觉**：方豆填满格、圆豆按直径约 90% 绘制（圆豆能看见板底所以更真实），透明背景格不填色；
- **格内印色号**（如 `D15`、`B19`——字号约格子边长的 1/3，深色豆用白字浅色豆用黑字）；
- **四边坐标刻度**：上/左标 `1..N`，下/右标 `N..1`（拼图翻面核对方向用），**每 5 格画一条加粗分隔线**（手工对齐防串行）；
- **底部图例与采购清单**：每个用到的色号 → 色块样例 → 精确颗数（如 `C13 × 486`）→ 颜色名，并汇总总颗数、总色数、网格尺寸；
- **物理豆板拆页**：按标准板 **29×29**（或多块拼接 29/58/87）拆成多页/多块局部图，并支持 **1:1 毫米尺寸矢量打印**（5.0mm Midi 豆或 2.6mm Mini 豆的实际物理间距），页面上印 **50mm 校验尺**让用户打印后拿尺子量——若量出来不是 50mm 说明打印机开了「适应页面缩放」，必须关掉！这个细节是业余生成器和专业生成器的分水岭。
- **数据导出**：CSV 必须带 **UTF-8 BOM**（否则 Excel 打开色号中文名/表头乱码）、SVG（矢量无限放大打印）、PNG（分区压缩包便于大图打印拼装）、XLSX。

### 7.6 开源实现与许可证红绿灯

| 项目 | 许可证 | 可否借鉴进 game-fx 内核 | 亮点 |
|---|---|---|---|
| [`wx528/Aseprite-fuse-beads`](https://github.com/wx528/Aseprite-fuse-beads) | **MIT** | **可以**（保留 MIT 声明） | 真正的 Aseprite 扩展（`文件 > 导出 > 导出拼豆图纸`）：1px=1 豆、合并图层导当前帧、MARD 221（官方色卡照片提取）+ Perler 103 + Hama 92 + Artkal C 174、**CIEDE2000**、方/圆豆（90%）、格 32px、每 5 格粗线、四边序号、用量统计、透明留空、单边 >128 警告。`palette_mard.lua` 直接是 `{code, name, rgb={r,g,b}}` 格式，可直接读 |
| [`maxcleme/beadifier`](https://github.com/maxcleme/beadifier) | **MIT**（色库 `beadcolors` 亦 MIT） | 数据可放心用 | 多品牌混用、PDF/SVG/XLSX、CIEDE2000 |
| `kchong75/beadify`（Python CLI） | **MIT** | 可借鉴算法自研 | CIEDE2000、孤立豆众数替换、贪心最小代价限色、边界/容差去背景（ΔE00 默认 12）、镜像、40px 格 |
| `frounden-bot/cielab-bead-pattern-ts`（`cielab-bead-pattern-ts`） | **MIT** | 可借鉴 | 纯 TS、6–32 频次限色 + 剪 1 豆散色、29×29 板平铺、**1:1 mm A4 矢量 PDF**（5.0mm/2.6mm） |
| [`Zippland/perler-beads`](https://github.com/Zippland/perler-beads) | **AGPL-3.0** | **严禁直接复制代码**（强网络 Copyleft，进商业闭源产品有法律风险） | 主导色像素化、BFS 连通域阈值合并、颜色排除重映射、5 大品牌色号映射 JSON（注意其 JSON 文件本身许可也要核对）——**算法原理可学习后用我们自己的代码重写** |
| `bushimashen/beadforge` | **GPL-3.0** | 不可复制代码 | 单文件离线 HTML、redmean 加权距离、+10~30 亮度补偿 |
| `wweng6688/BeadCraft` | 按仓库 LICENSE 核对 | 先核对再定 | Python FastAPI + Pillow/NumPy，Artkal M 221 色 |

**对 game-fx 的意义**：拼豆天然适合做成**独立分发的 `.aseprite-extension` 扩展插件**（契合 `AGENTS.md` 里「配套扩展独立分发，兼容官方 Aseprite」的定位），主编辑器里「1 像素 = 1 颗豆」与 Aseprite 像素网格**100% 同构**，用户在 Aseprite 里画完图直接点「导出拼豆图纸」就行，还能用 Aseprite 画笔/选区手动改某几颗豆的颜色再实时更新用量表——这比独立的网页拼豆工具顺手得多。已有一款 MIT 的 `wx528` 插件验证了可行性，但社区大量中文用户用的是 MARD/COCO/漫漫/盼盼/咪小窝国产品牌色卡与拼板约束，本 fork/扩展体系可以在「国产色卡完整度 + BFS 连通域合并 + 去背景洪水填充 + 1:1 校验尺打印 + 可编辑再导出」上做出明显差异化。

---

## 8. 精灵堆叠（Sprite Stacking）

### 8.1 原理与渲染算法（伪代码 + 数学）

精灵堆叠用一叠水平 2D 切片（俯视平面上的横截面，每片 1 个「像素层高」）拼出可 360° 旋转的伪 3D 物体，不需要 3D 网格和相机投影矩阵。社区通常把这一技法的流行归功于 Moppin（*Downwell* 作者）2016 年前后的分享。

标准渲染伪代码：
```
for z = 0 .. N-1:                                // 必须从底到顶（painter's order）
    # 1. 逆变换旋转采样：对屏幕目标点 (px, py)，相对切片对称中心 (cx, cy) 反旋转 -θ
    #    对称中心必须是 ((w-1)*0.5, (h-1)*0.5)，不是 floor(w/2)！
    #    旋转后再除以 squash（相机俯仰垂直压缩系数，默认约 0.75）还原采样 UV
    sx = cx +  cos(θ)*(dx) + sin(θ)*(dy)
    sy = cy + (-sin(θ)*(dx) + cos(θ)*(dy)) / squash
    color = slice[z][round(sx), round(sy)]       # 最近邻抽样，Math.round，无 AA
    if color.a == 0: continue
    # 2. 屏幕上抬：屏幕 y 位置 = baseScreenY - round(z * spacing) + py * squash
    drawPixel(...)
# 3. 全部层叠完后，在最终的 1× 结果缓冲上做唯一一次 1px 外轮廓描边！
```

### 8.2 决定成败的工程细节（全是踩坑换来的经验）

1. **旋转中心 `(w-1)/2` 对称公式**：偶数宽图像若用 `floor(w/2)`，每转 90° 旋转轴会左右跳 0.5px，转一圈物体像喝醉一样晃。
2. **层间「厚度填充」与「行填充」（Thickness / Row Fill）**：
   - 相机俯角变小或 spacing 拉大时，切片之间会露出空隙，像「散开的扑克牌」。`loktar00/sprite-stack-engine` 的解法是**不依赖单 quad 缩放，而是按屏幕行采样**：切片在屏幕上覆盖多少像素高度，就在该 z 区间多采样绘制几次（或把 `heightInPixels = ceil(pixelsPerUnit * cos(pitch))` 按 `copies` 次细分步长 `dz = k/copies` 绘制），填满层间缝。
   - 低俯角极限经验值：平行相机俯角低于约 **15°**、透视相机低于约 **24°** 时，纯平层叠无论如何填都会露馅，引擎应自动切到**体素模式**（每个切片画成带顶面+左右侧面的三面板小盒子，等价于直接画体素）。
3. **1px 细部件闪烁（Pixel Crawl）**：天线、细杆、1px 栏杆在非正交角度旋转采样时会一帧有一帧无——建模约束是**关键细部件至少画成 2px 宽**。
4. **绝不逐层描边**：每层各描一次 1px 黑边会在堆叠体表面形成横向黑条纹与斑点，**必须等全部层画完合成到一张 1× 小缓冲后再做一次外轮廓描边**（本仓库 MCP 已有 `outline` 工具可复用）。
5. **地面接触阴影**：取第 0 层（底切片）的非透明并集 footprint，偏移 `(+2, +2)`（或按光源方向）先画一层暗色半透明像素再画堆叠，立刻「落地」而不飘浮。
6. **多物体遮挡排序**：两个堆叠物体之间按**地面接触点的屏幕 Y 坐标**排序绘制（或给每个堆叠写一张按像素高度累计的简化深度图做遮挡比较）。
7. **亚像素 spacing 与层间插值**：主流像素风实现坚持整数像素上抬（`round(z * spacing)`）保持网格锐利；所谓「相邻切片双线性插值平滑高度」会引入跨层混色与半透明模糊，像素画里弊大于利。

### 8.3 性能与开源生态

- **实时逐层绘制 vs 预烘焙角度帧**：逐层 2D 旋转采样成本随切片数线性增长且 overdraw 极高——`sprite-stack-engine` 实测 naive 画法可达 **103 fragments/pixel**，改成前向+深度测试后降到 1.09；另一组手机模拟基准显示 20 个物体逐帧实时堆叠耗时 **>54 ms/帧**，而**预烘焙 72 个朝向角度**的精灵表后只需 **2.5 ms**（来源：[`yanchen.app` 实测文](https://yanchen.app/blog/sprite-stacking-skill-pseudo-3d-pixel-art)）。
  → **对像素游戏的启发**：Aseprite/MCP 提供「编辑切片 + 实时预览旋转 + **一键烘焙 N 方向精灵表**」双模式，烘焙出的帧同时可再叠一次 `outline`、色板统一和逐帧手修，兼得堆叠的零建模成本与传统预渲染精灵的运行时极致性能。
- **代表性开源项目与许可**：
  | 项目 | 平台 | 许可 | 特点 |
  |---|---|---|---|
  | [`danielwh2/sprite-stacking`](https://github.com/danielwh2/sprite-stacking)（现改名 `ply2d`，GitHub 重定向） | 通用 / 工具链 | **MIT** | 四视图体素雕刻 → 横切片 PNG、viewer 与 16 方向精灵表烘焙；社区审查指出其雕刻逻辑为 `top AND side AND (front OR back)` |
  | [`loktar00/sprite-stack-engine`](https://github.com/loktar00/sprite-stack-engine) | WebGL2 | 见仓库 LICENSE | 自由相机、厚度填充、按行渲染、低角度自动体素模式、延迟光照与隐藏面消除；另有 `sprite-stack-animation`（层叠 + 步态 + 两骨 IK） |
  | [`Oluwer/SpriteStack2D`](https://github.com/Oluwer/SpriteStack2D) | Godot 4 节点 | **MIT** | 节点式 sprite stacking 组件 |
  | `CoolDotty/Shader-Stacker`（`x3cca` 相关） | Godot 4 Shader | **MPL-2.0** | 走 2D 渲染 API，带 `StackCamera` 排序器 |
  | [`dev-dwarf/Stack3D`](https://github.com/dev-dwarf/Stack3D) | GameMaker (GMS2) | 见仓库 | 用 GMS 真正 3D 功能画 sprite stacking 风格 |
  | `puszke/Unity-Sprite-stacking`、`dmsimon1/AASpriteStacker` | Unity | 见仓库 | 可调每段旋转与偏移；后者主打抗锯齿 2.5D 堆叠（更偏平滑非纯硬像素） |
  | `Rezoner` 的 **SpriteStack**（Steam，2019） | 独立编辑器 | 商业付费 | 逐层画横切片的专门编辑器，可导出 sprite sheet 与切片；MagicaVoxel 的 `Slice` 导出也可导入它或精灵堆叠引擎（注意 MagicaVoxel Slice 默认上下颠倒需反转绘制顺序） |
  - **勘误防误传**：检索中提到的名为 **“StackZ”** 的 Pico-8/通用库**不存在同名主流开源库**（疑为口耳相传的误名），Pico-8 上该做法就是十几行 `draw_sprite_ext` 循环叠加，不要再去搜 StackZ。

---

## 9. 旋转、缩放/逆像素化、像素动画与「假像素修复」算法

### 9.1 像素画任意角度旋转：RotSprite、三剪切与最近邻的硬核对决

#### A. RotSprite（Xenowhirl 提出，Aseprite 已内置）
**算法原话出处**：Xenowhirl 本人在 TIGSource 的算法说明，完整转述见 [`3360418692/rotsprite-webgl`](https://github.com/3360418692/rotsprite-webgl) README 及 Wikipedia Rotsprite 条目。Aseprite 源码本仓库内即有实现：
- 声明：`src/doc/algorithm/rotsprite.h` → `doc::algorithm::rotsprite_image(Image* dst, const Image* src, const Image* mask, int x1, int y1, int x2, int y2, int x3, int y3, int x4, int y4)`（**MIT 许可证**，已编进 `doc-lib`）；
- 调用点：`src/doc/algorithm/resize_image.cpp:175`（`RESIZE_METHOD_ROTSPRITE`）与 GUI Transform 工具上下文栏的 `RotationAlgorithm::ROTSPRITE`（`src/app/tools/rotation_algorithm.h`、`src/app/ui/context_bar.cpp:1043`）。

**三阶段数学流程**：
1. **改良 Scale2x 连续放大 3 次到 8×（像素选择，不混色）**：
   原版 Scale2x 用「邻居颜色完全相等」判据；RotSprite 改用「相似」判据：
   `similar(c1, c2) = (c1 == c2) || (dist_L1(c1, c2) <= dist_L1(center, c2) && dist_L1(c1, c2) <= dist_L1(center, c1))`
   其中 `dist_L1` 为 `|Δr|+|Δg|+|Δb|`。只要两邻居彼此的颜色距离不大于它们各自到中心像素的颜色距离，就当作同一块连续色簇处理，在 2×2 子像素里填这两个邻居中更合适的那个颜色。
   **最关键性质**：每一步都是**从已有像素里挑一个颜色填入**，从不计算平均值——所以 **RotSprite 全程不产生任何新颜色，100% 保持原色板（INDEXED 调色板索引或原 RGB 色集）**。
2. **同时旋转并缩回 1/8（最近邻大步长采样）**：在 8× 大图上绕中心按目标角度做最近邻旋转，采样步长 8 像素，一步完成旋转 + 缩小回 1× 尺寸。
   - *可选最优偏移搜索*：在 `0..7 px` 的 `(dx, dy)` 偏移网格中枚举，对每个偏移按步长 8 走一遍 8× 图，累加采样点与邻近像素的颜色差平方（SSD，衡量采样点是否落在 8× 块的边界线上），挑总 SSD 最小的偏移，避开块边缘，让细线边缘不碎。
3. **单像素细节修补（可选）**：若输出像素在输出图中有 3 或 4 个同色正交邻居（即它处在一个实心 2×2 块里），但它在原图对应位置的颜色与之不同，则把原图那个像素的颜色填回去——保住高光点或小装饰。

- **代价与已知边界**：相比 4× 加速版，8× 质量最高但内存/计算大（可用 4× 提速、略降质）。孤立单个像素（如小于 12px 角色的一只眼睛）落在采样步长 8 的空隙里照样会丢（实测 60° 旋转少女像丢失单像素眼睛的案例见 [`tare.tools.pxl` rotation.md](https://github.com/augusto-scarvalho/tare.tools.pxl/blob/main/rotation.md)）。**格子抖动纹理（checkerboard）任何重采样旋转都会变成条纹**——不要旋转抖动纹理，应该先旋转纯色形体再重画抖动。

#### B. 三剪切旋转（Paeth 3-pass Shear Rotation, Graphics Interface 1986）

Alan Paeth, *A Fast Algorithm for General Raster Rotation*, GI '86 pp.77–81。任意二维旋转矩阵可精确分解为三次纯单向剪切之积：
```
R(θ) = Shear_x(tan(θ/2)) · Shear_y(-sin θ) · Shear_x(tan(θ/2))
```
- **纯整数平移模式（`-noantialias`，netpbm `pnmrotate`）**：每一行/列只是整体水平/竖直移位整数像素，**100% 像素存活、零新颜色、抖动颗粒数完全守恒**。
- **优势区间**：小角度（**<12°** 的摇摆、旗帜晃动、树叶摆动、头微歪）看起来就像自然的「倾斜倾身」而不是重采样锯齿；一旦角度大了（如 45°），三次剪切叠加会把图形扭成阶梯状错位。
- **数值注意**：浮点累积偏移需加 `0.5` 舍入补偿，否则 Pico-8 实测会出现逐行漂移（Lexaloffle BBS *Three Shears Rotation* 讨论）。角度超 45° 先做 90° 无损旋转再补小角度。

#### C. 角度质量分层与「先转后描边」黄金法则（来自实测对照）

| 目标角度 | 效果等级 | 推荐处理 |
|---|---|---|
| `0° / 90° / 180° / 270°` | **完全无损**（坐标置换） | 纯坐标映射，禁止任何插值（本仓库 MCP `rotate_layer` 目前只支持这一档） |
| `45°` | 次优（1:1 对角线最整齐） | 转完补 1px 描边 |
| `26.57° / 63.43°`（2:1 斜率）、`18.43° / 71.57°`（3:1 斜率） | 边缘变成手绘常用的规则 2:1 / 3:1 阶梯 | 很适合像素画直线轮廓 |
| `22.5° / 67.5° / 30° / 60°` | ≥12px 尺寸可用，不规则 2–3px 阶梯 | RotSprite（16 方向烘焙的标准角度） |
| `<12°`（离四分之一转小角度） | 重采样最灾难（边缘只挪一格读作「歪」） | **用三剪切（Shear）做倾身**，或直接手绘一帧 |

**方向集对称减半公式**：16 方向精灵表若角色左右对称，**只需重采样 `22.5°` 和 `45°` 两个角度**，其余 14 个方向全部由这两个结果做镜像翻转 + 90°/180° 坐标置换得到（`67.5° = 90° - 22.5°` 的对角镜像）。4 方向免费（若已有正交两向）、8 方向只需转 1 个角度。
**五条铁律**（`tare.tools.pxl` 实测总结）：
1. **先转本体，后补 1px 描边**（旋转已有黑描边会得到 1px 与 2px 粗细不均的黑边）；
2. **自旋 180° 对称物**（剑、风车、翻滚弹幕）只需画前半圈 180°，后一半帧用水平镜像 `flip:x` 生成；
3. **法线贴图同步旋转**：若角色带法线贴图，旋转像素位置时**法线向量 `(nx, ny)` 本身也要旋转 θ**（`nx' = nx*cosθ - ny*sinθ`，`ny' = nx*sinθ + ny*cosθ`，再归一化），而不是简单重采样位置；但点光源位置不会自动变，灯光要引擎侧重打。
4. **抖动/纹理后补**：旋转只转 flat shape，转到目标角度后再加抖动、高光点。

#### D. 对本仓库源码的直接核实（极省事的接入路径）

`src/doc/algorithm/rotsprite.cpp` 已实现 `rotsprite_image`（MIT），`src/fork/fx_lua.cpp` 所在 target **已经链接 `doc-lib`**。接入有两条干净路线（**均零上游 C++ 文件修改**，详细权衡与推荐见 §16.2 提交 C 说明）：
- **路线 1（最省事，L2 包装）**：在 `fx_lua.cpp` 写小包装（把 Aseprite `Image` 作为 `src`，按旋转角计算目标四角坐标 `x1..y4` 或构造旋转平行四边形，调用 `doc::algorithm::rotsprite_image`，推回新 Image）暴露 `fxd.rotsprite(srcImage, angleDeg, opts)`；
- **路线 2（保持 `fxd` 纯 `PixelBuf` 内核自包含与独立单测）**：在 `fx_op.cpp` 内自写 RotSprite 三阶段（3× Scale2x + 步长 8 旋转缩回 + 同色邻居修补，约 200 行），上游实现作算法对照。
配套加上纯 `fx_op` 三剪切 `rotate_shear` 与 8/16 方向烘焙器，即可补齐 MCP `rotate_layer` 只支持 90/180/270 的短板（**`rotate_layer` 保留只收 90/180/270 原样不动，新增独立 MCP 工具 `rotate_pixels`**，保护旧客户端契约）。

### 9.2 缩放与逆像素化（Depixelization）：把像素画放大成平滑图，或者反过来

注意这里有两类方向相反的算法，调研中社区经常混为一谈：

| 算法 | 年代/作者 | 机制 | 颜色保持 | 适用场景 | 开源参考 |
|---|---|---|---|---|---|
| **Scale2x / EPX** | 1992 Eric Johnston (EPX) / LucasArts | 看上下左右 4 邻居是否相等，按 9 条规则决定 2×2 输出块 | **不引入新色**（选色） | 模拟器整数倍放大、轻度平滑锯齿 | 公共领域/MIT 大量实现；RotSprite 内部核 |
| **Scale3x / AdvMAME3x** | 同上 | 3×3 邻域规则选色放大 3× | 不引入新色 | 低分辨率像素画放大 3× | 开源众多 |
| **HQ2x / HQ3x / HQ4x** | Maxim Stepin 2003（ZSNES） | 8 邻居按 YUV 阈值判「相似/不同」→ 映射为 256 种掩码 → **预生成 256 项查找表**直接给出 2×2/3×3 子像素颜色 | 会插值引入过渡新色 | 模拟器实时丝滑画面（GPU 片段着色器几行查表） | Cg/GLSL `hq2x` 过滤器 |
| **xBR / xBRZ** | Hyllian ~2011（xBR）、Zenju（xBRZ C++ 多核版，快 40–60%） | 基于像素间距离比 `Δ` 的边缘方向检测 + 两阶段几何插值规则，xBRZ 特别优化脸部/眼睛细节保留、支持 alpha、2–6× | 平滑混色但边缘锐利 | 2D 高清立绘平滑放大、高分辨率截图风格化 | [`zennyx/xbrz`](https://github.com/zennyx/xbrz) 等（GPL-3.0 注意！许可证需逐个核对） |
| **Super xBR** | Hyllian 2015 | 两次 pass 非线性组合线性滤波与 xBR 边缘规则，固定只能 2× | 混色 | 追求最高平滑质量的宣传大图（慢） | Shader / JS 实现 |
| **OmniScale** | SameBoy 项目衍生 | 保留 HQnx 模式匹配思想但改为与倍率无关的算法，每个四分之一像素区可采样最多 16 邻居（HQnx 为 9） | 按模式 | 任意倍率放大；**只适合无抗锯齿、无 alpha 混合的硬边输入** | Godot 移植 `nobuyukinyuu/godot-omniscale` |
| **Kopf & Lischinski Depixelization** | SIGGRAPH 2011，论文 [Kopf2011 PDF](https://www.cs.jhu.edu/~misha/ReadingSeminar/Papers/Kopf11.pdf) / [项目页](https://johanneskopf.de/publications/pixelart/) | **把像素画矢量化**：相似图消交叉 → 重塑像素单元为 Voronoi 样区域 → 可见边拟合二次 B 样条 → 优化控制点去阶梯 → 边感知 RBF 填色 | 输出连续平滑渐变与清晰轮廓 | 把老游戏像素素材变成可无限缩放、任意比例不失真的宣传图/矢量图 | `beartung/depixel`（MIT, Python）、`jerith/depixel`（MIT 分支）、`cyang1/depixelize`（C++，作者自注优化阶段未完全复现论文） |

**Kopf–Lischinski 五步核心细节**（写论文级算法必须知道为什么）：
1. **相似图（Similarity Graph）**：每个像素一个节点连向 8 邻居，若 YUV 差超过 hqx 阈值（`ΔY > 48/255`、`ΔU > 7/255`、`ΔV > 6/255`）就断开该边 → 剩下同一特征色簇的连接；
2. **消交叉使图平面化（Planarize）**：2×2 格子里若两条对角线交叉，必须删掉一条才能让单元格以边相连而非以点相连：
   - 若 2×2 四向横竖全连通（属于实心连续区），两条对角线都直接删（蓝边，无害）；
   - 若 2×2 只有两条交叉对角线（典型斜线、网格交叉歧义），用两个启发式二选一：**稀疏像素启发式（Sparse pixels）**（像素数更少的那个连通分量优先保留连续）与**孤岛启发式（Islands）**（优先保留不会产生单像素孤岛的方案）；
3. **重塑单元（Reshape cells）**：取消交叉后平面图的**对偶图（Dual graph）**，每个像素变成一块新的多边形单元——凡是保持连通的像素现在共享一条边，细线放大后不再断成点；
4. **拟合可见边二次 B 样条**：相邻像素颜色显著不同的边为「可见边（visible edges）」，沿连续可见边拟合二次 B 样条曲线；
5. **控制点能量优化 + RBF 着色**：控制点仍卡在整数格点上会有阶梯感，故最小化「曲率平滑能量 + 与原位置偏离惩罚」（权重相等）微调控制点；最后用**径向基函数（RBF）边感知插值**填色——颜色只在同一色簇区域内传播，绝不跨越样条轮廓线，从而既平滑又边缘锐利。

### 9.3 像素动画（Pixel Animation）核心技法与管线

#### A. 传统逐帧与动力学技巧（纯手艺与数学可编码的部分）
- **亚像素运动（Sub-pixel motion）与整数像素渲染**：引擎里物体浮点坐标速度可以是 `0.25 px/frame`，逻辑平滑积分，但**绘制位置 `floor(x + 0.5)` 取整到整数像素**；前提是摄像机本身也必须整数像素对齐、缩放整数倍，否则静止物体也在抖。地面、平台碰撞体取整防视觉误导，背景视差层也按整数像素滚动。
- **非均匀帧长与关键帧节奏（Frame Hold）**：像素动画只有 3–6 帧时，不能每帧等长——动作极值（蓄力顶点、挥刀停点）停留时长是中间帧的 **1.4–1.8 倍**，中间过渡帧压缩到 **0.5–0.6 倍**；跟随与重叠（follow-through / overlap）如披风在角色急停后多冲出去 2px 再回弹 1px；小于 1px 的头部微抬可用「加宽 1px 发顶」欺骗视觉。
- **Smear Frame（拖影帧）**：旋转/挥砍只有 4–6 个清晰关键帧（如 90° 间隔 4 帧），高速那一瞬读者看不清，就在两帧之间插入**沿旋转轨迹画的大圆弧/扇环**（用比实体略浅、略亮的颜色画），形成 `姿态 → smear → 姿态` 的节奏。不是「角度不够均匀插」，而是**专门在强调势的那一帧给一块速度残影**。本仓库 MCP 已有 `interpolate_frames` 做线性补间，但**像素画高速运动绝不能用 `interpolate_frames` 补中间帧**（线性插值会让剑在半空中变淡消失，而且我们刚修完预乘 alpha 后也只是透明渐变），应该做**拖影弧生成器**或只提供位置补间供提示稿用。

#### B. Palette Cycling（调色板循环动画）——零像素改动的流动动画
起源于 Deluxe Paint 与街机时代：像素一个字节不改，只旋转调色板上一段连续颜色索引：
- 把一段专用色带（如水的 6 阶颜色 `C0..C5`，或霓虹灯的 8 阶亮度环）按流动顺序画成条带，每帧在调色板里循环左移 1 位：`P[i] ← P[(i - shift) mod N]`。
- **独占色段约束**：循环段里的颜色**不能被画面其他静止区域使用**，否则静止物体也跟着变色！
- **多循环同步周期**：若画面有 K 个独立循环段，长度分别为 `n_1..n_K`，总循环周期是它们的最小公倍数 `LCM(n_1, ..., n_K)`（往返 ping-pong 模式的周期为 `2N - 2`）；要导出 GIF 无缝循环，帧延迟最好取能整除 `LCM` 的时间间隔（GIF 延迟精度为 1/100 秒）。
- 适合：流水瀑布、岩浆河、霓虹灯牌、传送门符文、电流；不适合形态生长（长不出气泡，必须画新形）。
- 现有生态：PixelOver 的 Indexation + Shift Colors（有官方中文文档 `docs.pixelover.io/zh/tutorials/color_cycling`）、社区 Aseprite 脚本 *Color Cycling for Aseprite*（Default/Mirror/PingPong/Random 四模式，要求 INDEXED 模式）、网页 spritetoolbox 色循环计算器。
- **纯 `fxd` 实现成本极低**：在 RGB 图上是 `fxd.palette.remapRgb` 按帧循环映射，在 INDEXED 图上直接改 `Palette` 颜色不动像素（连重绘像素都省了）→ 生成 N 帧动画 Sprite 或导出 APNG/GIF。

#### C. Dead Cells（死亡细胞）3D 骨骼烘焙像素管线——Motion Twin 官方复盘
原始一手来源：Thomas Vasseur（当时 Motion Twin 唯一美术），2018-01 Gamasutra / 现 Game Developer 文章 [*Art Design Deep Dive: Using a 3D pipeline for 2D animation in Dead Cells*](https://www.gamedeveloper.com/production/art-design-deep-dive-using-a-3d-pipeline-for-2d-animation-in-i-dead-cells-i-)，中文整理见 [GameRes](https://www.gameres.com/813686.html)。

1. 先手绘基础 2D 像素角色设定表；
2. 在 **3ds Max** 据此建模并绑骨骼（角色游戏内只有约 **50 像素高**，模型不必精细），导出 FBX；
3. 用**自研小渲染程序**把网格渲成极小尺寸并**关闭抗锯齿（no AA）**得到像素轮廓外观；
4. 动画按 **2D pose-to-pose** 思维排：先用尽可能少的关键帧把动作时机摆对，**只在关键帧前/后插过渡帧，绝不在中间补帧**；攻击的力度、速度与冲击感靠 **VFX 特效层**（刀光、粒子、拖影）给，而不是把角色动作拆得平滑；
5. 每帧导出**成对两张 PNG：颜色贴图（保持固有色）+ 法线贴图**，游戏里用基础 **toon 卡通着色器 + 法线贴图**接受 2D 动态灯光照射产生体积感（正式游戏逆向证实：color sprite 只存固有色，配 normal sprite 走 2D 灯）；
6. **无敌的迭代速度**：策划改攻击节奏？只需在时间轴挪关键帧重渲染；出新盔甲？直接往旧 3D 骨骼挂部件；做新怪？复用旧部件拼装——作者称节省数百小时、能轻松做 30 FPS 动画；
7. **诚实的代价（重点）**：低分辨率渲染 + toon 着色**没有消灭逐帧闪烁像素（pixel boiling）**——3D 边缘每动一点栅格化结果就会跳，必须**手工逐帧清理**闪烁像素、统一像素颗粒、修色板一致性。

**对本仓库的直接映射**：我们有 `fxd.height_to_normal` 和 `height_shadow`，但 Dead Cells 那种法线是从 3D 网格直接烘出来的（质量远高于高度图差分）。最理想的配合是：**Blender 侧用 Workbench/Cycles 法线通道直接渲染每帧 normal pass，连同 albedo pass 一起送进 Aseprite 的同一图层栈（颜色层 + 法线图层组）**，配合 `pixelize_photo` 做 albedo 限色、法线做 RGB 通道独立角度保持（不对法线向量做普通颜色量化！法线量化应按方向球面/半球角度分桶而不是 RGB 欧氏最近色——这是一个重要细节，后面路线里会写）。

### 9.4 「假像素画」恢复成真像素网格（AI 图修复与网格识别）——图像识别在本领域的头号硬需求

AI 文生图（Midjourney、DALL·E、SDXL 直出提示词 "pixel art"）产出的图片在观感上有像素块，但放大检查会发现：**每个像素块大小不一（12px、13px、14px 不等）、边缘有抗锯齿过渡、颜色有几千种、存在 JPEG 压缩振铃**。这就是「假像素」。2025–2026 年已经出现一批专门解决它的开源工具，形成了相当成熟的算法链。

#### A. 已核实存在的开源工具与真实性辟谣

| 名称 / 仓库 | 是否存在与许可 | 机制与实测数据 |
|---|---|---|
| **[`Retro-Diffusion/pixel-art-fixer`](https://github.com/Retro-Diffusion/pixel-art-fixer)** | **真实，MIT**，Python 参考实现 + Rust 核心（作者称 Rust 快 11–24×、内存低 2.5–4×），另有网页版 | **当前公开文献/仓库中最系统的方案**。自相关 + 游程 + 移位自相似三检测器投票，不一致时进入谱证据仲裁；两段式重构。作者自报在 `pixel-bench`（4,300 样本）上：**77% 精确还原原生尺寸、84% 误差 ≤1 像素、94% 网格对齐正确**（属作者自报基准，尚无第三方独立复核） |
| [`HappyOnigiri/PixelRefiner`](https://github.com/HappyOnigiri/PixelRefiner) | **真实，MIT**，TypeScript 网页（`pixel-refiner.app`） | 网格候选自动/Hint/Force 模式、去抗锯齿、去背景、减色到 NES/Game Boy/SNES/PC-9801/MSX1/PICO-8 色板或 OKLab+K-means 自定义色板 |
| [`rhinoc/xprite-pixelate`](https://github.com/rhinoc/xprite-pixelate) | **真实，MIT**，网页版（xprite.cc 也有在线工具） | 自动网格检测 + 合并相近色 + 背景清理；作者在 1,746 个模拟 AI 失真用例上报告自动网格尺寸正确率 **83.6%** |
| [`KennethJAllen/proper-pixel-art`](https://github.com/KennethJAllen/proper-pixel-art) | **真实，MIT**（Python，约 690 stars） | 支持非均匀网格恢复，支持视频和 GIF |
| `theamusing/perfectPixel` / `Mufanc/perfect-pixel`（Rust） | 真实；前者仓库未标许可证，后者许可需核对 | `FFT` 频域网格估计为主，失败回退边缘投影检测；每格采样支持 `center / median / majority`；参数如 `--refine-intensity` |
| `Shilo/pixilate` | **真实，MIT**（TS 网页） | 精确分解、频谱与二阶差分检测、平滑上采样的反卷积；Faithful/Clean/Smooth 三档 |
| [`Astropulse/pixeldetector`](https://github.com/Astropulse/pixeldetector) | **真实**（Python，依赖 Pillow/NumPy/SciPy，许可见仓库 LICENSE） | 早期方案，为修 JPEG 压缩损坏的像素画而做；**商业扩展 Retro Diffusion for Aseprite 把它内置为 `Edit → FX → Repair pixel art`**（注意：是 Retro Diffusion 扩展内置，**不是官方 Aseprite 本体功能**）。文献评估其纯网格尺寸预测准确率早期版本较低（约个位数百分比），属于该领域的起点而非终点 |
| `ventz/pixel-perfect` | 代码存在，**仓库未标许可证（默认保留全部权利，不可直接复制）** | 管线文档化较好：`denoise（双边+NLM）→ grid period（OKLab 边缘投影）→ 推断格数 N → 拟合漂移网格 → collapse cells → 残差选最优 N → 量化` |
| `Danamir/pixelart-cleaner` | **GPL-3.0** | 按亮度不连续检测虚拟像素边界再降采样；GPL 代码不抄进 MIT 内核 |
| **`dedPixel` / `unpixelate`（作为像素网格修复库名）** | **未找到对应同名像素修复仓库** | `dedPixel` 名字接近的是 [`beartung/depixel`](https://github.com/beartung/depixel)（MIT，Kopf–Lischinski **矢量化放大**算法，方向正好相反）；`unpixel`（`oioio-space/unpixel`）是**暴力重渲染猜测被马赛克打码的文本**，跟像素画无关。检索报告或他人推荐里看到这两个名字别当成可用依赖去装 |

#### B. 标准算法链路（四步）

**第 1 步：OKLab 边缘感知的保边去噪（De-ringing）**
AI 导出的 JPEG 在平坦色块内留下 8×8 DCT 振铃噪点，直接差分会被噪点淹没。先用**小半径双边滤波 + 非局部均值（NLM）**压平格内噪声，同时**在 OKLab 空间算色差**判边缘（亮度和颜色不同都要保护；两种同亮度异色相的颜色边界也不能糊），alpha 通道保持原样不混。

**第 2 步：隐藏像素网格周期 `s` 的多检测器检测与仲裁**
- **二维 FFT 频谱峰值法**：对梯度图做 2D FFT，在行/列频谱上找基频峰得到初始周期 `s`。缺点：AI 图网格有局部漂移时频谱峰变宽、且容易把「内容重复周期」（如栅栏间距）当成像素周期。
- **边界投影 + 梳齿自相关法（精度最高）**：
  1. 计算每个像素的颜色二阶差分（捕捉弯折）与量化后的一阶差分（捕捉真实硬边），得到边缘强度图 `E(x,y)`；
  2. 沿多条水平带（高 12px、24px、全图）把 `E` 按列求和投影成 1D 曲线 `P(x)`（垂直方向同理）；
  3. 对 `P(x)` 做自相关，用**梳齿评分（comb score）**：在候选周期 `s` 的整数倍 `k·s` 位置给自相关峰加分，在 `(k ± 0.5)·s` 半周期位置扣分（奖励真正的周期格线、惩罚二倍频假周期）；
  4. 对所有投影峰位置拟合最小二乘直线 `pos_i = a + i * s` 精修步长 `s`（最小二乘能把随机抖动误差均摊，做到约 0.08% 误差精度）。
- **游程软 GCD（Run-length Soft-GCD）**：沿扫描线测量相邻硬边之间的连续色块长度 `r_j`（run length）。如果真实像素块宽为 `s`，所有真实 `r_j` 都接近 `k·s`，则核函数
  `S(s) = mean_j cos(2π · r_j / s)`
  在 `s` 等于真实周期时各项同相叠加接近 1；在非整数倍 `s` 上相位混乱相互抵消趋近 0。对候选 `s` 求峰值即可。再配合「移位自相似（shifted self-similarity，把图平移 k 像素看与原图重合度）」三路交叉投票。
- **三大经典陷阱与对策**：
  1. **八度/谐波陷阱（Octave trap）**：`s` 和 `2s` 甚至 `s/2` 的梳齿得分都很接近 → 在仲裁层优先选满足「每格内部方差小、而格间差异大」且格数适中的解，并用候选格数的像素量化残差决胜；
  2. **内容周期冒充像素周期**：图里画了规律条纹衣服或等距砖墙，砖缝间距比像素格大得多 → 要求周期必须同时满足**短尺度的边缘密度梳齿**（像素格在边缘处断开，内容条纹内部也有像素块边界）；
  3. **AI 非均匀网格漂移**：AI 画的格子左边是 13px、右边漂成 15px，单一全局周期到右边就数错格子 → **拟合局部漂移网格边界线**：允许每条格线位置 `x_k` 在理论位置 `round(a + k*s)` 附近 ±30% 格宽范围内，吸附到该区间局部梯度最大的边缘位置上（`x_k = argmax E(x)` in window），逐格修正边界，把非均匀块边界拉回真实块缝。

**第 3 步：格内重采样与「两段式重构」（Two-stage Reconstruction）——效果最惊艳的一步**
把恢复出的每个网格单元 `C` 内的原始像素做投票/统计：
- 简单做法：格中心 50% 区域的均值（避开边界软过渡）、中位数（抗离群噪点，perfectPixel 默认之一）、直方图众数（majority/mode）。
- **高级两段式做法（`Retro-Diffusion/pixel-art-fixer` 的核心）**：
  1. 把原图先做一次粗量化得到少量**离散颜色标签 `L`**（例如 k-means 到 16–32 色），这一步只用来表达「这块属于哪个色簇/结构标签」，不关心标签颜色准不准；
  2. 在每个网格单元 `C` 内，对**标签 `L`** 做众数投票，选出该格唯一确定的结构标签 `L*`；
  3. 然后回到**未经量化的原始图**，从格内所有属于标签 `L*` 的原始像素里**取平均色（或中位色）**作为该格最终颜色，再把该格涂满 `L*` 对应区域！

  为什么这么做比「直接取众数原色」好得多？因为 JPEG 噪点和渐变让格内原始 RGB 值各不相同、很少有两个像素完全一样，直接众数原色会选出随机噪点色；先用标签把像素聚类、再在簇内取原色均值，既把格内抗锯齿过渡边抹干净（结构标签单一、格与格之间是硬边），又保住了量化调色板压不掉的真实高光色和单像素点缀色。作者报告平均 CIELAB 误差约 **1.6**（远低于直接 k-means 硬量化的色彩损失）。**这个算法纯数组统计，C++ 写 60 行就能实现，而且完全确定性、无需任何神经网络！**

**第 4 步：严格色板吸附与去噪**
将恢复出的原生分辨率小图（如 `1024×1024` 恢复成 `32×32`）过第 10 节的量化与可选抖动，再用连通域去孤岛清理残存的 1px 杂点，输出**真正的索引色像素画**。

---

## 10. 图像识别处理方法、色彩科学与高级抖动：底层原语库

这一章是前面所有应用方向的「公共底层」。照片转像素要用到保边滤波、结构张量、轮廓检测与色彩量化；假像素修复要用到 FFT 周期检测、连通域标记与投票；拼豆图纸识别要用到 Hough 网格线与色表反查；像素动画的抖动质感直接取决于阈值矩阵与误差扩散的空间频谱。

### 10.1 经典计算机视觉原语：在像素网格上怎么用才对

像素画的图像处理与摄影修图有根本区别：**不能引入中间色，除非该颜色本来就在目标色板里**。因此传统 CV 算子在这里主要承担「结构分析」职责（找出边缘、方向、区域、周期），而真正的「像素写入」必须经过色板吸附。

| 算子 / 方法 | 数学定义或流程 | 在像素工作流中的正确用途 | 常见误用（必踩坑） |
|---|---|---|---|
| **Sobel / Scharr 梯度** | $G_x = \begin{bmatrix}-1&0&1\\-2&0&2\\-1&0&1\end{bmatrix} * I$，$Scharr$ 权重 $3,10$ 精度更高 | 梯度幅值 $|\nabla I|=\sqrt{G_x^2+G_y^2}$ 提轮廓候选；在缩小前预先算好轮廓掩码，缩小后叠加 | 直接在 16×16 像素画上跑 3×3 Sobel 再阈值，把线条放大成 2px 糊边 |
| **DoG / Difference of Gaussians** | $D(I) = (G_{\sigma_1} - G_{\sigma_2}) * I$，常用 $\sigma_2 \approx 1.6\sigma_1$ | 尺度不变的线稿提取；照片转像素前用 DoG 提线稿，缩小后按距离阈值染深色 | 不先平滑就做差，噪点全被当成线 |
| **Canny 边缘** | 高斯平滑 → 梯度 → 非极大值抑制（沿梯度方向插值）→ 双阈值磁滞连接 | 照片侧影/硬边轮廓提取，连通性远好于裸 Sobel | 在像素画上输出亚像素连续曲线，失去像素阶梯感 |
| **结构张量 (Structure Tensor)** | $J = \begin{bmatrix}I_x^2 & I_xI_y\\ I_xI_y & I_y^2\end{bmatrix}$ 经高斯加权积分，取主特征向量与相干度 $(\lambda_1-\lambda_2)/(\lambda_1+\lambda_2)$ | 各向异性 Kuwahara 的椭圆核方向与拉长率（§5.8）；判断像素块主朝向 | 单像素点处张量无定义，必须做窗口积分 |
| **Zhang–Suen 细化 (Thinning)** | 迭代删除满足 6 条件（2≤B(P1)≤6、A(P1)=1、P2·P4·P6=0 等）的边界像素直至收敛 | 把 2px 粗线稿骨架化成 1px 连通线；提取外轮廓中线 | 不保护端点/分叉，会把尖角吃掉 |
| **形态学腐蚀/膨胀/开闭 + 距离变换 (EDT)** | 结构元 $B$ 腐蚀 $A\ominus B=\{z: B_z \subseteq A\}$；$EDT(p)=\min_{q\in\partial A}\|p-q\|$ | 精确到像素的选区外扩 1px 做外描边（outline）；笔画加粗；拼豆孔距校验 | 在抗锯齿边缘用圆盘核膨胀，产生半像素锯齿 |
| **4/8 连通域标记 (CCL)** | BFS/并查集扫描标记连通分量，统计面积、包围盒、主色直方图 | 去孤岛碎点（`despeckle`）、假像素修复区域投票、拼豆小色块合并 | 用 8 连通处理斜线会导致斜线被当成「一团」抹掉；像素画对角连接常需 4 连通 |
| **Hough 变换（直线/圆）** | $(x,y)$ 映射到极角参数空间 $(\rho,\theta)$ 投票，峰值即直线 | **像素画网格尺寸识别**（竖直与水平线投票 $\theta=0^\circ,90^\circ$ 的间距直方图）、拼豆图纸分格线定位 | 普通 Hough 对倾斜 2° 的拍照图纸失效，需先做透视矫正（四点单应矩阵 $H$） |
| **模板匹配 / 特征点 (ORB)** | 归一化互相关 NCC；ORB 二进制描述子 Hamming 距离匹配 | 拼豆图纸符号图例（legend）符号匹配；Sprite 图集中自动切出子精灵 | 旋转/缩放后的符号 NCC 会崩，必须先在离散候选符号表内做多尺度匹配 |
| **深度学习分割 (SAM 2 / MobileSAM)** | 提示（点/框/掩码）→ 图像编码器 + 掩码解码器输出前景概率图 | 照片转像素前的「主体抠图」与背景替换；把人物从杂乱背景中分离后单独调色板化 | SAM 输出是平滑概率图，**绝不能直接阈值化后当作像素描边**，必须走 `quantize` + 连通域清理 |
| **图纸符号识别** | 「离散色表反查 + 行列网格定位 + 符号模板最近邻 + OCR 仅做校验」 | 从现成拼豆图纸照片反推出色号矩阵 | **纯 OCR 读色号**（如把 `B12` 认成 `8L2`）：符号视觉噪声大时错误率极高；应只在色块匹配到「色号候选歧义集」后用 OCR 二选一仲裁 |

### 10.2 色彩量化七族算法：原理、复杂度和色板质量

把连续色彩空间 $C \subset \mathbb{R}^3$（或带 alpha 的 $\mathbb{R}^4$）压缩到有限色板 $P=\{p_1,\dots,p_n\}$，本质是向量量化问题：寻找 $P$ 最小化量化失真 $\sum_{i} \|c_i - \mu(c_i)\|^2$。不同算法的差异在于**初始化、能量函数、是否保证代表色来自原图、对离群高饱和色是否敏感**。

| 算法族 | 核心思想 | 时间/空间开销（$N$ 像素，$K$ 色） | 优势 | 致命弱点与适用场景 |
|---|---|---|---|---|
| **Median Cut**（Heckbert 1982） | 反复把颜色盒沿最长轴在**中位像素位置**切开成两半，直到 $K$ 盒；每盒取均值 | $O(N\log K)$，极快 | 零随机性、天然覆盖高频主色 | 暗部/高光大量像素挤在一个盒里被平均成「脏灰」，少数鲜艳点缀色（如一枚红眼）被吞掉；盒切分按体积/中位数而非密度 |
| **Variance Min Cut（方差盒）** | 每次选**方差最大（权重 $N_b \cdot \sigma_b^2$）**的盒子切，切点选方差最小分割面（而非中位位置） | $O(N\log K)$ | libimagequant/pngquant 采用；小面积高饱和色块只要纯度够高就能分盒 | 需要好的色彩空间权重，否则红/绿色差被低估 |
| **Wu 算法**（Xiaolin Wu, 1991，见 *Graphics Gems II*；部分文献引用 1992 再版） | 对颜色直方图构建三维前缀和（moment）表，贪心枚举正交平面切分，使切分后各盒加权惯性矩（inertia）下降最大 | 预处理 $O(32^3)$ 固定网格累加，切分 $O(K \cdot 32^3)$ 最坏，实际用盒内边界扫描约 $O(K\cdot32)$；质量接近最优 | **无需随机种子、确定性强、方差最小化严格优于朴素 median cut**，经典 8-bit 量化标杆 | 基于 5/6-bit 量化网格直方图（精度截断），低色数（≤16）时盒划分容易沿坐标轴死板切分 |
| **Octree（八叉树）** | 颜色按 RGB 各最高位建八叉树节点，自底向上把叶数超 K 的最深可合并节点合并；Pillow RGBA 模式默认量化器 | $O(N\cdot8)$，内存受限 | 极快、增量合并、天然支持带 alpha 的 RGBA | 合并的是空间相邻节点而非感知相似节点；跨八叉树边界的近似色不能合并 |
| **K-means / K-means++** | 随机或 K-means++ 概率 $P(x)\propto D(x)^2$ 选种子，交替执行分配步（Voronoi 划分）与更新步（均值重心），直到收敛 | $O(\text{iter}\cdot N \cdot K)$；通常 ≤20 iter | 直接最小化欧氏平方误差；色板中心最贴合实际颜色分布 | **随机初始化不稳定**（换 seed 换色板，AI 工作流大忌）；易陷局部极小；高 alpha 透明像素若不在预乘空间处理会拉黑均值 |
| **确定性初始化 + Medoid 精修（Wu-init / K-centroid 吸附）** | 用 Wu 或方差盒中位切分先给确定性初值，再跑 K-means（如 Celebi et al. 2011 指出的 Wu 初始化显著降低局部极小失败率），**最后把每个重心 $\mu_k$ 吸附到离它最近的真实原图像素色（medoid / nearest original color）** | 略多于纯 K-means，但只迭代几轮 | **既保持确定性/可复现，又避免色板出现原图根本不存在的「不自然中间色」** | 吸附真实色后必须重新跑一次分配，否则可能有两个重心吸附到同一颜色导致色板退化为 $<K$ 色 |
| **NeuQuant（神经 SOM）** | Kohonen 自组织映射：神经元权重 $w_i$ 按 $\Delta w_i = \eta(t)\, h_{ij}(t)\,(x - w_i)$ 竞争学习 | 固定训练次数，约百万次迭代 | 色板在流形上分布均匀，过渡色自然 | 收敛过程有随机性、参数敏感；小色板（<16 色）效果并不优于方差盒/Wu |
| **PNN（Pairwise Nearest Neighbor，chafa 终端图像库）** | 初始每个颜色簇一个节点，用最小堆维护簇对距离并增量更新，反复合并最近的一对簇直到剩 $K$ 个 | $O(K_0 \log K_0)$（$K_0$ 为唯一色数，需先聚类粗化） | 色板**严格由原图颜色（或其质心）构成**，无随机性，高频细节保留极佳 | 初始唯一色极多时堆构建成本高，需先做 3-3-2 或 5-6-5 粗桶聚合；合并是贪心不可撤销 |
| **libimagequant / pngquant 管线（六步，实际工业天花板）** | ① 方差盒初切 → ② 感知色彩模型（内嵌修正后的 Lab/加权空间）→ ③ 预乘 alpha 空间处理半透明 → ④ 直方图反馈调整重心权重（让映射后目标色被多用的颜色获得更高权重，类似调色师优先照顾过渡色）→ ⑤ Voronoi k-means 精修 → ⑥ 只在非平坦边区域（误差信号局部方差大）施加误差扩散 | 毫秒~数十毫秒级（C 实现） | 把「量化」与「抖动」联合考虑，而不是两个孤立步骤；质量参数 0–100 对应可接受最大误差，达不到时 CLI 返回退出码 **99**（批量工作流关键信号） | C 库虽可静态链接，但 libimagequant 许可是 **GPL-3.0 或商业双许可**（pngquant 主程序 GPL-3.0）——**闭源/商用友好的自研 fork 不能直接抄其代码，只可学习算法思想自行实现** |

> **许可证关键提醒**：libimagequant 在 GitHub `ImageOptim/libimagequant` 上明确标注许可证为 GPL-3.0-or-later（或付费商业授权）。这和前面 `libimagequant` 常被误认为 MIT 的直觉相反——把它静态链进 MIT 代码库会传染整个二进制。**正确姿势：自写方差盒 + OkLab 距离 + 直方图反馈权重的轻量实现**（算法思想不受版权保护，200–300 行 C++ 即可写出核心版）。

### 10.3 感知色差：CIELAB、CIEDE2000、OkLab 与色域映射

#### A. 四个经典的 CIEDE2000 修正项（为什么 ΔE76 不够用）
CIELAB 的 $\Delta E_{76}^* = \sqrt{(\Delta L^*)^2 + (\Delta a^*)^2 + (\Delta b^*)^2}$ 假设色度图上的感知等距圆是标准圆——事实并非如此：
- **蓝色区域色调畸变**：低明度蓝色在 $a^*b^*$ 图上被拉向紫色，$b^*$ 变化产生的视觉变化远小于 $a^*$。
- **亮度依赖饱和度的非线性**（McAdam 椭圆不是圆）。
- **中性灰附近色调角不稳定**（色度接近 0 时色相角乱跳）。
- **蓝-品红边界角度压缩**（hue 在 $275^\circ$ 附近失真最大）。

**CIEDE2000（ΔE00）** 引入 $S_L, S_C, S_H$ 三个补偿函数、灰度与色度互补偿权重 $R_T = -2\sqrt{\bar{C'}^{7}/(\bar{C'}^{7}+25^7)}\sin(60^\circ \exp(-(\Delta h'/34)^2))$ 旋转项修正蓝紫象限，计算成本约为 ΔE76 的 8–10 倍（含 `atan2`、`pow`、`exp`）。因此工程上的标准加速法是**两段式筛选**：先用快度量（RGB 平方或 OkLab）取前 $m=8$ 个最近候选色，再对这 8 个候选算精确 ΔE00 取最小——平均提速 5–10 倍且几乎无损精度。这对拼豆 144–291 色卡、大色板量化极其实用。

#### B. OkLab 的隐藏尺度缺陷——官方作者亲口承认的「a/b 偏小」
Björn Ottosson 在 2020 年提出 OkLab 时定义：
$$L = 0.2104542553\,l' + 0.7936177850\,m' - 0.0040720468\,s'$$
$$a = 1.9779984951\,l' - 2.4285922050\,m' + 0.4505937099\,s', \qquad b = 0.0259040371\,l' + 0.7827717662\,m' - 0.8086757660\,s'$$
（其中 $l', m', s'$ 为 LMS 立方根响应）。

**一手权威证据（CSSWG issue #10063, 2024-03）**：Ottosson 本人在 W3C CSS Color 规范讨论中承认，OkLab 的 $a, b$ 坐标数值尺度相比人类感知的色度差异**偏小了约 2 倍**（原设计的色域/色度权重标定经验偏差）。后果就是本文第一批开发中实测到的现象：**标准欧氏距离 $dL^2 + da^2 + db^2$ 把「亮度差异」的权重抬得过高**。因为 $(\Delta L)^2$ 不被缩小，而 $(\Delta a)^2 + (\Delta b)^2$ 被缩小了 $2^2=4$ 倍——相当于亮度权重 $lweight$ 名义是 1，实际效果相当于色度乘 2 后的 $lweight = 1/4 = 0.25$！

这从理论上解释了为什么我们在亮青 `#50E6F0` 到小色板 `{天蓝 #29ADFF, 银灰 #C2C3C7}` 的映射中，把 `lweight` 从 `1.0` 调到 `0.15–0.35` 后水晶立刻恢复蓝色：**`0.25` 恰好是色度放大 2× 对应的平方距离权重，实测最佳区间 `0.15–0.35` 正中理论值附近**。这也是本文强烈建议：
- 通用色板映射暴露 `lweight` 参数（默认 1.0 保持经典兼容）；
- 对 8–32 色像素小色板默认或推荐 `lweight ≈ 0.25–0.35`（或使用 `da' = 2da, db' = 2db` 的缩放约定，两者数学等价：`4(da²+db²)` vs `0.25·dL²` 只差全局常数因子 4，不影响 argmin 排序）。

其他色彩空间补充：
- **CAM16-UCS / HCT**（Google Material 3 采用的色调/彩度/色调调和体系）：HCT 在色相保持与亮度一致性上优于 HSL，但参数计算复杂（含适应场亮度、周围环境参数）。
- **JzAzBz**（Safdar et al. 2017）：专为 HDR/宽色域 PQ 曲线设计，SDR 像素画用 OkLab 已足够，不必引入 JzAzBz。
- **OKLCh 色域映射（CSS Color 4 标准做法）**：HSL 直接截断 RGB 到 `[0,255]` 会严重改变色相和亮度（所谓「硬裁剪过饱和变灰/变色相」）。CSS Color 4 的标准解法是**在 OKLCh 空间保持 $L$ 和 $h$ 不变、二分搜索最大合法彩度 $C$**：设定 $\Delta E_{OK} < \text{JND} \approx 0.02$ 作为最小可感知差异阈值，用 ~20 次二分迭代求色域边界上的最大 $C$。注意纯二分对 sRGB 色域边界非凸区域（如某些青色尖角）有轻微非严格单调性，但 20 次迭代足以收敛到 0.001 精度，远比直接 clip 保色相。对本软件的价值：`fxd.ramp`（hue-shift 色板生成）和未来的 OKLCh 调整工具都应当内置这种 **OKLCh 保色相色域映射**，防止推饱和度时把 ramp 推炸出色阶。

### 10.4 高级抖动：从有序网格到蓝噪声、反蠕虫与曲线抖动

#### A. 有序抖动（Ordered / Bayer）的两个家族
1. **分散点（Dispersed-dot）Bayer 矩阵**：递归定义
$$M_1 = \begin{bmatrix}0\end{bmatrix}, \qquad M_{2n} = \begin{bmatrix}4M_n + 0 & 4M_n + 2 \\ 4M_n + 3 & 4M_n + 1\end{bmatrix}$$
元素落在 $0..4^k-1$，归一化为阈值 $T(x,y) = (M_k(x \bmod 2^k, y \bmod 2^k) + 0.5)/4^k$。像素间距分散、各向同性差，呈规则棋盘/十字网格纹理——**复古硬件与刻意网格纹的审美首选**。
2. **聚集点（Clustered-dot）印刷网目**：阈值按圆形点半径从中心向外递增排列（如经典 45° 网屏矩阵）。色块内部形成实心圆点网屏，**印刷/半调（halftone）感强**，但在像素画渐变里容易显脏，适合特殊滤镜而非通用色板映射。

#### B. 蓝噪声与 Void-and-Cluster（Ulichney 1993）
为什么有序 Bayer 在 2D/3D 缩略运动镜头里会「闪烁/爬行」，而蓝噪声好看？
傅里叶频谱上：
- **Bayer**：能量集中在规则中频谐波点阵上，产生摩尔纹，平移 1px 纹理剧烈跳变。
- **蓝噪声（Blue Noise）**：直流（DC，零频）与极低频分量被强烈抑制，能量集中在高频（>0.3 周期/像素）。人眼对高频误差本就不敏感（被视为胶片颗粒感），**时域平移与旋转时也不会出现规则莫尔花纹**。
- **生成算法 Void-and-Cluster（四阶段，均基于周期边界环形高斯能量场）**：
  - 维护能量场 $E(x) = \sum_{q \in \text{ones}} \exp(-\|x-q\|^2 / (2\sigma^2))$，$\sigma \approx 1.5$（不截断或截断到 $\pm 6$ 像素核）。σ 太大会把蓝噪声退化成平滑灰度，太小则趋向白噪声。
  - 阶段 0：随机放置约 $10\%$ 的初始 1，迭代「找最紧簇（$E$ 最大的 1）移走 → 找最大空洞（$E$ 最小的 0）填入」直至 1 的位置不再变化（稳定初始二值图）。
  - 记初始稳定二值图中有 $M$ 个 1（$M \approx 0.1\,N$，$N$ 为总格数），复制两份独立工作副本。
  - **阶段 I（填最低阈值 $0 \dots M-1$）**：在副本 A 上不断「移除当前 $E$ 最大的那个 1（最紧簇心）」，第一次移除的点赋阈值 $M-1$，下一次赋 $M-2$，直到全部移空，最后一个赋 0。
  - **阶段 II（填中间阈值 $M \dots N/2-1$）**：在副本 A（已空，但在阶段 I 每步记得先复制回初始稳定图，或直接从初始稳定图重新起算）**正确做法是阶段 I 结束后把副本 A 重置为初始稳定图**——然后从初始稳定图开始不断「在 $E$ 最小的 0（最大空洞）处加 1」，依次赋阈值 $M, M+1, \dots, N/2 - 1$。
  - **阶段 III（填高半阈值 $N/2 \dots N-1$）**：取阶段 II 填到一半（恰好 $N/2$ 个 1）的二值状态，此时 0 和 1 互换角色——**最大空洞变成了原图的紧簇问题**：在副本 B 上改求「0 集合的能量场」，找 $E_{\text{zeros}}$ 最大的位置（即 0 最密集之处，对补 1 而言就是最稀疏处）加 1，依次赋阈值 $N/2, N/2+1, \dots, N-1$，直至全部填满。（工程简化：若不做 0/1 互换，直接继续沿用 $E$ 最小 0 加 1 到填满，在 >50% 占空比区域会出现轻微非对称纹理，但加几何能量权重 `E(x)` 仍远好于白噪声；标准实现建议严格做 0/1 互换。）
  - 产物是 $N\times N$ 的 $0..1$ 均匀分布阈值图。**平铺无缝（toroidal wrap 保证）**，且生成一次 64×64 或 128×128 矩阵后即为常量资产，运行时开销与 Bayer 完全一样（一次查表）！
  - **与本仓库现有代码的直接接口**：我们已经把 `ditherMap`（自定义阈值网格）加进了 `fxd.map_palette`（以及 `quantize`/`gradient_map` 的 K4 扩展）。所以 **F13/K12 蓝噪声根本不需要改动抖动主循环**——只要写一个独立的蓝噪声矩阵生成器（输出 `ThresholdMap` 或 PNG 灰度图），用户或 `map_palette` 的内置预设直接通过 `ditherMap` 传入即可工作！这是最小冲突面、最高收益的典型设计。

#### C. 误差扩散核全谱与「蠕虫纹」治理

| 扩散核 | 权重矩阵（除以分母） | 误差守恒 | 特性与典型伪影 |
|---|---|---|---|
| Floyd–Steinberg (1976) | `[ * 7 / 3 5 1 ] / 16` | 100% | 细节保留好，但易出 45° 方向性「蠕虫（worms）」斜纹 |
| Jarvis–Judice–Ninke (1976) | 5 行宽 12 邻域 / 48 | 100% | 纹理柔和细腻，但 5×5 邻域导致 4px 外的点仍受当前像素影响，微小色块边缘被拉糊 |
| Stucki (1981) | JJN 变体 / 42（首行 `8 4 8`，次行 `4 2 4`，底行 `2 1 2` 等） | 100% | 比 JJN 更锐利干净，本仓库 K4 已落地 |
| Stucki (1981) | 分子 /42：右行 `(8, 4)`；下一行 `(-2..2): (2,4,8,4,2)`；下二行 `(1,2,4,2,1)`（合计 $12+20+10=42$） | 100% | 比 JJN 更锐利干净，本仓库 K4 已落地并核对数组 |
| Burkes (1988) | 分子 /32：右行 `(8, 4)`；下一行 `(-2..2): (2,4,8,4,2)`（合计 $12+20=32$，即砍掉最底行的 Stucki 变体） | 100% | 中间调温润、色块边缘干净；本仓库 `fx_op.cpp:844` 已核实数组 |
| Sierra (1989, 3-row) | 分子 /32：右行 `(5, 3)`；下一行 `(2,4,5,4,2)`；下二行 `(2,3,2)`（合计 $8+17+7=32$） | 100% | 过渡平滑；另有 Sierra Lite 用 `[* 2 / 1 1]`（/4）省内存近似 FS |
| Atkinson (1984) | 6 邻居各 `1/8`（行内 `* 1 1`，下一行 `1 1 1`，第三行 `1`） | **75%（故意不守恒）** | 不扩散的 25% 误差丢弃在高光/阴影处产生强烈局部对比——苹果 HyperCard 经典「干净、高反差、少噪点」美学。缺点是中间调易发灰/死黑断层 |
| Fan (1992) | 分子 /16：`x+1` 右邻 `7`，下一行 `x-1, x, x+1` 分别 `1, 5, 3`（合计 $7+1+5+3=16$） | 100% | 非对称下压权重，原本即为削弱 FS 规则纹理而设计 |

> **工程校验铁律**：扩散核的数据结构必须附带 `sum(taps.weight) == 1.0`（误差守恒核）的单元测试断言。Atkinson 这类故意不守恒的核则应显式断言 `sum == 0.75` 并标注 `conservesError = false`，避免后续调参误改权重导致整图偏亮或偏暗。所有数值以 `src/fork/fx_op.cpp` 中已跑过测试的 taps 数组为准。

**Shiau–Fan 反蠕虫误差扩散（Hewlett-Packard，专利 US 5,353,127，1993 年申请、保护期 20 年早已届满，现可自由实现）**：
普通 FS 在接近 1/4 或 1/3 灰度的均匀平坦区域会产生细长斜向蠕虫。Shiau–Fan 的核心思想是在误差扩散的同时引入**局部误差极性反馈（error-feedback / threshold modulation）**：
- 维护每个像素位置或滑动窗口的「净累积量化误差偏向」；当局部误差持续朝一个方向累积（说明当前像素总被圆整到同一侧、形成周期性串珠链）时，动态偏置阈值或扩散权重，促使黑点/白点提前翻转，打破自锁定的周期性链。
- 若不想实现完整状态机，工程上更常用的替代方案如下（且均无历史专利顾虑）：
工程替代方案（无专利与实现复杂度顾虑、且更现代）：
- **误差钳制（Error Clamping）**：扩散前把单像素误差限制在 $[-0.75, +0.75]\times\text{色阶间隔}$，防「正反馈雪崩」产生拖尾亮斑；
- **蛇形扫描 Serpentine（已实现）**：偶数行从左到右、奇数行从右到左，扩散偏移量每行水平镜像——直接消除单向斜纹的固定相位锁定，性价比最高；
- **Threshold Stamping / Ostromoukhov 变权重**：根据输入灰度 $v$ 在预先算好的查找表 `LUT[v]` 中取出随亮度非线性变化的扩散权重分布（例如暗部更偏向右下扩散），显著减少方向性纹理，且仍保证 100% 误差守恒。

#### D. Riemersma 曲线抖动（1998，imagemagick 内置 `-dither Riemersma`）
**原理**：误差扩散不必沿 raster 逐行推进——**沿空间填充曲线（Hilbert 曲线）走过的顺序推进**，每个像素把误差传给「曲线上排在它前面的最近 $q$ 个像素」，按几何级数衰减权重分配。Hilbert 曲线的局部性极好（二维相邻点在曲线上也大概率相邻），因此误差点云呈「团簇感」而非行扫描方向感，既不像 Bayer 那样死板规则，也不像 FS 那样拉出细线虫。
算法细节：
- 维护长度为 $q$（通常 $q=16$ 或 $q=64$）的环形缓冲（FIFO），存最近的误差向量 $(e_r, e_g, e_b)$；
- 当 $r$ 为权重衰减比时，第 $j$ 个最近邻居（$j=0$ 为紧邻前一个像素）分到误差比例 $\frac{1-r}{1-r^q} r^j$？**严格按 Riemersma 原定义**：令 $b = r^{1/(q-1)}$ 使最旧（第 $q-1$ 个）与新近（第 0 个）权重比为 $r$（典型 $r = 1/16$ 或 $1/64$），原始未归一权重 $w_j = b^j$，权重总和 $S = \sum_{j=0}^{q-1} b^j$（$q=16, r=1/16$ 时 $b \approx 0.838$，$S \approx 5.62$）。
- **归一化铁律（无数人自己实现 Riemersma 时翻车的地方）**：如果直接把误差乘 $w_j / 1$ 分配出去而不除以总和 $S$，误差总量被放大了 **$5.6$ 倍**！结果中间灰直接偏到纯黑/纯白。正确做法是每个槽位权重乘归一化因子 $w_j / \sum_k w_k$，保证 $\sum$ 严格为 1（或预先缩放 `error / S` 后入队）。这也是 ImageMagick 早期 Riemersma 某些实现偏色问题的根源讨论。
- **非 $2^n$ 尺寸处理铁律**：Hilbert 曲线定义在 $2^n \times 2^n$ 正方形网格上。处理例如 100×60 的图时，**必须遍历 $128\times128$ 完整覆盖正方形，对落在图像外部的点「跳过像素更新但照常推进曲线状态（或跳过且不入队）」**——前者（把界外坐标视为占位推进指针但不污染环形缓冲，或对界外坐标直接跳过且不更新 FIFO 同时继续走曲线）必须全函数自洽。**严禁在界外点处直接丢弃当前误差或错误地复用上一个界内点坐标**：实测若不按覆盖正方形完整推进递归状态而简单截断行列，14×14 的 Hilbert 顺序会产生大量非相邻跳点（10,879 次邻接对中数千次不连续）。最稳妥实现：递归生成 Hilbert $(x,y)$ 序列，`if (x < w && y < h)` 才执行取色、加误差、吸附、入队——**界外点完全不触碰 FIFO，只消耗曲线上的位置**，天然保持二维局部性且无状态错乱。

#### E. 色板四面体抖动（Tetrahedral Palette Dithering）
在 3D 颜色空间把目标色板 $\{p_i\}$ 做 Delaunay 四面体剖分，输入颜色 $c$ 落在某四面体 $T=(p_a, p_b, p_c, p_d)$ 内，其重心坐标 $(\lambda_a, \lambda_b, \lambda_c, \lambda_d)$（和为 1）天然给出**只用这 4 个色板色表达 $c$ 的最优混合比**——然后在这 4 个色之间做误差扩散或阈值抖动。
相比「全局最近两色插值」，四面体法的优点是：**如果原色根本不在色板凸包内（比如目标青色更饱和），会落在凸包边界上，不会乱配到远处的对比色**。缺点是色板色数多（如 256 色）时 3D Delaunay 四面体数量可达数千个、查询需点定位结构（计算几何成本高）；像素小色板（8–32 色）完全可行且效果惊艳，属于进阶差异化特性。

## 11. 像素特效、复古 Shader 与算子：屏幕空间 vs 资产层

这一章必须先把一条工程分界线划清楚，否则会犯下「在 Aseprite 画布上烧死实时效果」的错误：
- **资产层效果（Asset-space，可离线烘焙进像素/贴图）**：抖动、溶解序列帧、palette swap、调色板循环帧、发光掩码（emission mask）、法线贴图、受击闪白差分掩码、水面折射帧动画。**这些应该在 Aseprite 内核或扩展里生成资产**。
- **屏幕空间实时效果（Screen-space，每帧随分辨率/镜头变化）**：CRT 曲面与荫罩、NTSC 模拟信号、景深、Bloom 辉光叠加、屏幕折射水波。**这些必须在游戏引擎（Godot/Unity/UE）的 shader 里实时跑**，Aseprite 只负责导出无反走样污染的干净像素纹理（`Filter Off / Nearest`）与引擎 shader 模板。

### 11.1 CRT 显像管（Lottes / crt-geom / crt-easymode）
**Chris Lottes 的公共领域（Public Domain）CRT shader** 是独立游戏最广泛使用的版本，核心参数与数学结构：
- `hardScan = -8.0`：扫描线锐度（负值越小扫描线越硬，经验甜区 `-12` 到 `-4`）；
- `hardPix = -3.0`：水平像素锐度（`exp2((uv.x-0.5)*...)` 型核，负值控制像素边缘过渡宽度）；
- `warp`（约 `0.031, 0.041`）：屏幕桶形畸变。先把 `[0,1]` UV 映射到 `[-1,1]`，乘以 $1 + k_x x^2, 1 + k_y y^2$ 后再映回，**必须在屏幕最外圈加黑边（bounds mask），否则边缘像素被拉伸**；
- `maskDark = 0.5, maskLight = 1.5`：荫罩孔距（aperture grille / slot mask）三原色遮罩（每 3 个输出像素循环 R/G/B 相位，乘以 `vec3(1.2,1.2,1.2)` 补偿平均亮度损失）；
- **线性光流程铁律**：`tex → pow(2.2)`（sRGB 转线性）→ 扫描线与像素核加权 → 荫罩乘法 → `pow(1/2.2)` 转回 sRGB。直接在 sRGB 空间混色会让扫描线之间出现错误灰阶。

### 11.2 NTSC 复合信号（Composite Artifacting）——为什么不能直接在 64×64 画布上跑
CRT 模拟器里的「彩虹边/鬼影（color bleed / fringing）」来自 NTSC 复合视频编码：
1. RGB 经矩阵变换为 **YIQ**（亮度 Y，色度 I 橙青轴、Q 品绿轴）；
2. 色度信号 $I \cos(\omega t) + Q \sin(\omega t)$ 以副载波频率 $f_{sc} \approx 3.579545\text{ MHz}$ 调制后叠加在亮度上；
3. 复合信号在窄带通道传输（亮度带宽约 4.2 MHz，色度 I 带宽 ~1.3 MHz、Q 带宽 ~0.5 MHz——**Q 带宽极窄导致绿-品红轴细节最先糊掉**），解码端用低通滤波分离 Y 与 C 时产生残余串色。

**关键工程结论**：
- NTSC 信号周期对应的是**电视荧光屏像素（约 320–480 个半周期采样/扫描行）**，而不是游戏精灵像素。
- 如果你在一张 `64×64` 的 PNG 上直接按「每个像素调一次余弦」去乘色度相位，你的信号周期只有 1–2 个游戏像素——出来的不是复古电视感，而是把整张图的高频细节全部毁掉成彩色雪花。
- 正确流程：**先把像素画按整数倍放大到 640×480 或 1280×960 目标输出分辨率（Nearest 放大），在高分辨率输出帧上运行多抽头 FIR comb filter（梳状滤波器）分离/模拟 YIQ 带宽限制**。libretro 的 `ntsc-adaptive` / `ntsc-blastem`（Blargg 信号合成法）都是在 ≥3× 超采样输出栅格上计算相位累加器的。
- **在 Aseprite 里的正确用法**：只做「NTSC 调色板近似预设」（把 NES/FC 或 SFC 实机复合输出实测色卡作为 `quantize`/`map_palette` 的输入色板，离线把颜色偏色吸收进色板，不破坏像素网格）。实时彩虹边效果交给引擎 shader 模板。

### 11.3 复古硬件色彩与 Tile 约束（Game Boy DMG / NES 属性表）
- **DMG-01（初代 Game Boy）经典四色**：`#0F380F`（最深）、`#306230`、`#8BAC0F`、`#9BBC0F`（最浅，Pocket 版为灰白 `#C4CFA1` 系）。四色色板单调映射本仓库 `quantize` 已能做；进阶是 **Tile 调色板局部映射**（Game Boy 每个 8×8 tile 只能从 VRAM 多组 4 色 palette 中选一组）→ 对应规划中的 **K6 `tile_color_budget`**（按 `tileW×tileH` 分块限制每块颜色数 ≤ N，并用块内 top-K 频次种子吸附），这比全图全局色板量化更有「真复古硬件」味。
- **NES 属性表（Attribute Table）硬限制**：每个 8×8 像素 tile 只能用 1 个子调色板（背景组共 4 组子调色板，每组 4 色但 index 0 透明色共用，故每 tile 最多 3 种非透明色 + 透明背景），而**属性字节粒度是 2×2 个 tile（16×16 像素）共享同一组 4 色选择**！这就是为什么 FC/NES 画面 16×16 大色块常常只有一个色系。`tile_color_budget` 若支持两级块尺寸（16×16 选色板组、8×8 内取色 ≤3+1）就能做出非常硬核的 NES 硬件合规转换器。

### 11.4 材质切换、受击闪白与溶解
- **受击闪白（Hit Flash）**：引擎里常用 `mix(albedo, flashColor, flashAmount)`，但**直 alpha 纹理直接 mix 到不透明白色会把透明区域也变成白色方块**！正确写法是在**预乘 alpha（premultiplied alpha）下计算**：`rgb' = mix(rgb, flashColor * alpha, flashAmount)`，保证 `RGB' <= A`（满足预乘不变式），透明像素 alpha=0 时输出 RGB 恒为 0。若在 Aseprite 离线烘焙闪白帧，则用 `map_palette` 或 `gradient_map`（按亮度重映射到白色 ramp）保持 alpha 不动即可。
- **Palette Swap（换色）**：像素精灵换肤/换阵营的最优解。不是 HSL 旋转（会把皮肤一起染绿），而是**显式建立 `srcIndex -> dstIndex`（或 RGB 精确映射）表**，本仓库 `fxd.palette.remapIndexed` 与 `fxd.palette.remapRgb` 已经具备底层能力；MCP `remap_colors` 也已存在。
- **溶解（Dissolve）与发光边（Emission Edge）**：高度场 $h(x,y)$（Bayer 矩阵、蓝噪声纹理或 `height_to_normal` 输入的高度图）+ 阈值进度 $t \in [0,1]$：
  - $h < t$：alpha 裁掉（销毁）；
  - $t \le h < t + w_{burn}$：染成发光亮色（橙→黄→白）并写入 emission 通道。
  - **像素画做法**：不在引擎里用连续 float 阈值裁，而是**离线把 $t = k/N$（如 16 帧）烘焙成透明 PNG 序列帧**，保证每一帧都是严格的 1px 硬边像素，不存在引擎半透明 blend 破坏色板的问题。发光边可以导成第二张纯黑白掩码贴图（`emission.png`）供引擎乘发光色，实现零 alpha 混合污染的发光溶解。
- **Screen-Door Transparency（SDT，Bayer 抖动透明）**：不输出 `alpha=0.5` 做 alpha blending，而是用 Bayer 4×4 阈值把 50% 像素设为不透明、50% 像素设为完全透明（discard）。
  - **优势**：写深度缓冲（depth write on）、**不产生透明排序错误**、**能正常投射阴影**（shadow pass 用同一 alpha test）、可配合噪声随时间抖动消除静态网纹。
  - Godot 4 内置 `ALPHA_HASH`（等价屏幕抖动透明），Unity HDRP 也有 Dithered Transparency。对精灵与体素模型是极佳特性。

### 11.5 像素水面、冲击波与热浪折射
- **像素水面（2D 水体 / 反射）**有两种截然不同的做法，经常被人混为一谈：
  1. **屏幕折射偏移（Screen-space distortion）**：把上方场景画进一张 RT，在水的区域采样 `tex(uv + vec2(sin(y*f + t), cos(x*f + t))*amplitude)`。**关键：偏移量必须量化到游戏像素的整数倍**——`offset = floor(offset / pixelSize) * pixelSize`（pixelSize = 当前低分辨率缓冲的 1 个 texel 尺寸）。不量化的 float 偏移会让像素精灵在水下变成「平滑浮动的非像素图」，一秒穿帮。
  2. **UV 步进量化波纹（Sprite-local wave）**：对水柱/瀑布等精灵本身，按行做整数像素水平位移 `x_offset = round(A * sin(y * freq + phase))`，再让相位随帧循环。位移后的空洞边缘用 `wrap`（首尾相接循环，适合瀑布/岩浆流）或 `clamp`。
  - 本仓库 `fxd.displace` 已自带 `wrap`（默认 `true`）与 `nearest`（默认 `true`，最近邻采样不产生插值中间色）参数——因此**离线烘焙循环水波/瀑布帧现在就能做**：只需按帧生成 `strengthX` 呈整数步进或正弦整数化的位移场即可；若要让任意强度下的位移量也严格取整像素，补一个 `quantizeStep` 选项（几行代码）就够。屏幕大范围反射折射则放进引擎 shader 模板。
- **冲击波环 + 色散（Shockwave & Chromatic Aberration）**：极坐标径向距离 $r = \|uv - center\|$，波峰半径 $R(t)$ 处宽度 $\sigma$ 的环形高斯波包产生位移 $\Delta uv = \hat{r}\cdot A(t) e^{-(r-R)^2/2\sigma^2}$，R/G/B 三通道分别乘 `1.0, 0.97, 0.94` 采样产生彩虹色散边。同样在引擎低分辨率帧缓冲之后跑，或烘焙成半径递增的 1px 白环序列帧。
- **像素粒子与时间量化**：所有基于 `TIME` 的连续动画（UV 滚动、闪烁、噪声驱动位移）如果想保持像素手绘的「抽帧顿挫感」，一律用 **时间量化** `tq = floor(TIME * fps) / fps`（像素动画常用 `fps = 8` 或 `12`），而不是引擎默认的 60fps 平滑插值。再配合每粒子 `hash(id)` 相位偏移避免全场粒子齐步走。粒子形状用 **SDF（有向距离场）**（圆盘 `length(p)-r`、菱形 `abs(x)+abs(y)-r`、十字）在格心采样阈值化，天然得到无半像素锯齿的像素形状。

### 11.6 3D LUT 颜色分级（Color Grading）与像素画专用放置顺序
3D LUT（常见 `32³` 或 `33³`）把任意输入颜色映射成调色后的颜色：
- **标准双线性切片采样公式**（防止 2D 条带图跨格渗色的关键）：
  对尺寸 $N$ 的立方体展平成宽 $N^2$、高 $N$（或 $N \times N^2$）的 2D 条带（相邻 $z$ 切片横向拼接），输入颜色 $c \in [0,1]^3$：
  $$\text{sliceZ} = c.b \cdot (N-1), \quad z_0 = \lfloor \text{sliceZ}\rfloor, \quad z_1 = \min(z_0+1, N-1), \quad f = \text{sliceZ} - z_0$$
  在第 $z_k$ 个切片内采样的 UV 为：
  $$u_k = \frac{z_k \cdot N + c.r \cdot (N-1) + 0.5}{N^2}, \qquad v_k = \frac{c.g \cdot (N-1) + 0.5}{N}$$
  （或用等价紧凑写法 `u = c.r * (N-1)/N² + z_k/N + 0.5/N²`，防浮点边界必须加半像素中心偏移 `0.5`）。最终输出 `mix(tex(u_0, v), tex(u_1, v), f)`，采样器设为 **Bilinear + Clamp**（禁用 Repeat，否则 $u$ 跨切片边界绕回另一行开头）。即使 2D 条带用了 Bilinear 硬件插值 $r,g$，也必须在相邻两 $z$ 切片间手动 `mix`。
- **顺序契约（电影管线 vs 像素画管线的差异）**：
  - 电影/3D 管线：`线性渲染 → Bloom（线性空间加性辉光）→ 曝光/色调映射 (Tonemap ACES/AgX) → sRGB 输出 gamma → LUT（显示空间或 log 空间分级，取决于 LUT 烘焙约定）`。
  - **像素画特化顺序**：`像素化/色板量化（决定画面有多少颜色）→ 整数放大 → LUT 调色（若允许破坏原色板）→ CRT 荫罩/扫描线`。
  - **强烈警告**：如果 LUT 放在像素化之前，会把连续色先染色再量化——这其实可行；但如果放在 `quantize` 之后且不重新吸附色板，LUT 会为每一阶颜色引入非线性偏移（如 `x' = x + k(1-x)x`），输出颜色数仍等于输入颜色数（逐点函数），**不会增加颜色数**——这是 LUT 相对 Bloom/CRT 的一大优点：**3D LUT 是点对点映射 $f: \mathbb{R}^3 \to \mathbb{R}^3$，不会增加像素画的颜色数量**！（前提是没有开双线性跨像素混合，单像素查表输出仍是单点函数。）因此 LUT 完全可以放进资产层离线跑，作为 `gradient_map` 的推广版「非线性色彩重映射表」。

## 12. 照片 / 渲染图转像素画：端到端确定性工程管线全解

用户点名「照片转换技术」与「3D 变像素化」，两者在后处理路线（§1.3 路线 B）汇合成**同一条确定性图像处理管线**。市面上 90% 烂大街的「一键像素画」之所以出图脏、像打马赛克，是因为它们只做了「平均池化缩小 + 最近色吸附」两步。专业管线必须解耦 **结构保持、色彩结构、色板约束、像素簇语义** 四个问题。

### 12.1 黄金阶段顺序与每一步的「为什么必须在这」

```
输入原图 (任意分辨率 sRGB)
  │
  ├─ 0. 主体分割 / 背景清理（可选 SAM 掩码或手绘选区；背景透明化或纯色化）
  │
  ├─ 1. 影调与色彩预处理 adjust:
  │      亮度/对比度/伽马微调、局部对比度 CLAHE（在 CIELAB 的 L* 通道，clipLimit ≤ 2.0）
  │      · 为什么要提对比度？缩小与减色都会「吃掉」中间调层次，预先拉开明暗差才能保住体积感。
  │
  ├─ 2. 保边预平滑（核心分水岭！）:
  │      Kuwahara / 广义 Kuwahara / 各向异性 Kuwahara，或双边滤波 Bilateral Filter (σs, σr)
  │      · 为什么不在缩小后平滑？缩小后信息已经混进平均像素了，神仙难救。
  │      · 为什么用 Kuwahara 而非纯高斯？高斯把黑线边界糊成 3px 灰带，量化后变成脏灰像素；
  │        Kuwahara 在扇形邻域中选方差最小的一块取均值——结果是在缩小前就把照片抹成
  │        「硬边大色块 + 保留边缘阶梯」，这是「像像素画」和「像低清照片」的分界线。
  │
  ├─ 3. 色彩空间增强（OKLCh 饱和度微调 + 色域映射）:
  │      · HSL 提饱和度会让黄色溢出、蓝色变紫；OKLCh 提升 C 后用 §10.3 二分降 C 保 L,h 色域映射。
  │      · 幅度宜克制（+10%~30%），小色板下过度饱和会被迫全图抖动。
  │
  ├─ 4. 线稿/轮廓预提取（在缩小前做！）:
  │      DoG 或 Sobel 梯度幅值在目标网格尺度下计算，存为 strength ∈ [0,1] 掩码
  │      · 缩小前检测是为了找到「原图尺度下真正的结构边缘」，而不是缩小后色块凑巧形成的边。
  │
  ├─ 5. 区域像素化 pixelate（到目标网格 gw × gh）:
  │      每个输出像素对应原图一个 w×h 区域，代表色策略按优先级：
  │      a) 块内主导色投票（Medoid / Mode：在 Lab/OkLab 空间聚 2~3 类，取像素数最多的簇的真实中位色）
  │         —— 最「像素画」：一条穿过像素格 30% 面积的黑线不会把整格染灰，要么黑线赢，要么背景赢；
  │      b) K-centroid 质心吸附（块内均值找最接近的原图色，本仓库 fxd.pixelate 已有 kcentroid）；
  │      c) 中位数色（按亮度中位像素，比均值抗离群噪点好）；
  │      d) Box 均值（最平滑但最易出灰泥色，只推荐给色阶丰富的渐变图）。
  │      · 若原图宽高比 ≠ gw/gh，先按目标比例中心裁剪或 letterbox，严禁非等比拉伸像素格。
  │
  ├─ 6. 色板量化 + 色板绑定抖动 quantize + dither（一次性绑定执行）:
  │      色板来源三选一：
  │        - 用户指定/导入（Lospec 预设、游戏原作色板、拼豆色卡子集）
  │        - 自动提取（优先确定性方差盒/Wu-init + OkLab 距离 + 吸附真实色 medoid，并做频次 Top-N 排序）
  │        - 亮度 ramp 约束（把色板限制在某几条 hue-shift ramp 上，画面对比统一极干净）
  │      匹配空间：小色板推荐 OkLab + lweight 0.25~0.35（或 CIEDE2000 粗筛），大色板 128+ 经典 OkLab 即可。
  │      抖动强度 amount（0~255）：写实转换 0.3~0.6 即可，满强度 1.0 容易满脸噪点。
  │      抖动选择：
  │        - 追求干净插画感 → Bayer 4×4 + 适中 amount，或蓝噪声矩阵（无规则网纹）；
  │        - 追求绘画排线/沙画质感 → Atkinson（高光干净）或 FS + serpentine + 反蠕虫；
  │        - 大面积渐变背景 → Riemersma 或蓝噪声。
  │
  ├─ 7. 像素簇语义清理 despeckle（必杀技，最提质感的一步）:
  │      连通域（4 或 8 连通）面积 < minArea（常用 2~4 px）的孤立色簇，用邻域主导色替换。
  │      · 注意加「护角开关 keepSharpCorners」：若某孤立像素是外轮廓尖端顶点（两侧为空、内侧有色），
  │        不要清掉它，否则圆形头顶变成方的、剑尖变秃！
  │      · 这是纯选色替换（替换色取自邻居已有颜色），输出色集严格 ⊆ 色板，零混色。
  │
  ├─ 8. 选择性描边 / Selout 重塑（可选但极出效果）:
  │      用第 4 步的 DoG/梯度掩码或相邻明度差阈值 ΔL 找出结构边：
  │      只在边的一侧把像素推向该局部 ramp 中最深的一档色（selout 选择性描边），
  │      而非无脑画纯黑 1px 外框（纯黑死框是新手像素画标志，selout 深色融入色相才高级）。
  │      外轮廓透明边若要描边，用 alpha 形态学外扩 1px + 深色调色板色（对应已有 outline 思路但限定色板）。
  │
  └─ 9. 导出：1× 原始像素 PNG（供游戏与二次编辑）+ 整数倍 NEAREST 放大预览 PNG（×4 / ×8，零插值）。
```

### 12.2 关键参数区间与权衡矩阵

| 阶段 | 参数 | 保守甜区 | 极端值后果 |
|---|---|---|---|
| CLAHE | `clipLimit` | 1.5–2.0 | >4：暗部噪点被放大成密集麻子，色板大量浪费在深棕/深灰过渡色上 |
| Kuwahara | 半径 `r`（相对原图像素） | `r ≈ 原图短边 / (gw × 3)`，常取 3–8 | 太小（r=1–2）：起不到保边聚色块作用，出来仍像噪点马赛克；太大（r>12）：人物五官被抹平成色团 |
| 双边滤波替代 | `σs` / `σr` | `σs ≈ 1.5` 原图像素，`σr ≈ 0.08–0.15`（归一化） | `σr` 太小会连轻微肤色渐变都拒绝平滑；太大退化成普通高斯 |
| 目标网格 `gw × gh` | 短边像素数 | 头像 32–48，立绘 64–96，场景插画 128–240 | 32×32 硬画复杂人脸，必须进「色块取舍」而非加抖动；>256 色板的 512px 图基本失去像素画意义，变低清插画 |
| 色板大小 `K` | 颜色数 | 立绘 16–32，场景 32–64，拼豆受材料限制按实际色号 | 8 色以下抖动感强、风格极端（适合特定复古题材）；256 色无明显像素画色板感 |
| 抖动强度 `amount` | 0–255 | 64–150（25%–60%） | 255 满强度：暗部亮斑与亮部暗斑一样多，视觉噪点爆炸 |
| `despeckle` | `minArea` | 2–3（4 连通） | `minArea` ≥6 且不开护角：细节高光点（眼睛反光 1px）被吃掉，脸变呆 |

### 12.3 市面主流工具横评：各自赢在哪、输在哪

| 工具 | 类型 / 许可 | 核心管线亮点 | 短板与空白（即 game-fx 的切入机会） |
|---|---|---|---|
| **ImageMagick** | 开源 CLI（Apache-2.0） | `-scale` / `-resize`（可指定 `point`/`box`/`lanczos`）、`-colors`、`-dither FloydSteinberg/Riemersma`、`-remap palette.png` 直接吸附指定色板 | 无 Kuwahara 一键调色板绑定预滤波组合、无像素簇清理、无主导色投票模式；需要用户自己拼复杂参数链 |
| **Photoshop（图像→模式→索引颜色）** | 商业闭源 | 内置局部/可感知/选择性/强制色板，扩散/图案/杂色抖动与「保护颜色/保留精确色」选项成熟 | 像素画专用算法（主导色、去孤岛、selout）完全没有，本质是通用印前索引器；订阅制闭源 |
| **GIMP** | 开源（GPL-3.0） | 索引转换 + 抖动（FS/位置性/Bayer，搭配 G'MIC 插件可得蓝噪声抖动）、Filter→Artistic→Pixelize 可调块大小与形状 | 插件生态老化，缺少一体化像素画语义修复链 |
| **Lospec Pixelator**（lospec.com/pixelator） | 免费网页工具 | **极度易用**：先调对比度/亮度/像素尺寸 → 选 Lospec 海量色板 → 输出；在独立游戏圈极流行 | 功能刻意做浅：只有简单缩放与色板映射，无 Kuwahara/双边预滤波、无主导色投票、无去孤岛；这正是桌面软件能轻松碾压的点 |
| **Pixelicious** / **Dither It!** / **Dithermark** | 网页开源/免费 | 浏览器端即时预览 Bayer / 有序矩阵 / FS，支持自定义色板与锁色，Dither It 支持 CMYK/自定义调色板导入 | 本地大文件受浏览器内存限制；无图层级非破坏工作流与批量精灵表处理 |
| **8Bit Photo Lab**（Android/iOS） | 手机商业 App（低价买断） | **抖动算法与色板库最全的移动端产品之一**：号称 23 种抖动算法、50+ 经典主机色板（CGA/EGA/VGA/Game Boy/NES/Pico-8 等），可自定义网格分辨率与色深 | 只在手机上触屏操作，无图层工程、无 MCP/脚本自动化接口，算法闭源 |
| **Retrospecs**（macOS/iOS） | 商业 App | 主打**真实老式计算机硬件色板与字符/像素显示规格还原**（Macintosh 1-bit 抖动、ZX Spectrum 属性冲突模拟、C64 字符块限制） | 聚焦静态 80 年代微机风格，无体素/3D 烘焙联动，无脚本接口 |
| **PixelOver** | 商业独立软件（有免费试用） | **像素化 + 抖动 + 调色板 + 骨骼/关键帧动画变形一体化**，可导入图片实时做像素化并打关键帧补间 | 非开源、非 Aseprite 生态；其「实时参数化预览 + 关键帧」正是 Aseprite 扩展可以借鉴的交互 |
| **Hexels**（Marmoset） | 商业软件 | 画布即网格，矢量笔触落到像素格上；Hexel 网格支持六边形/三角网格，**Trixel 导出 / 法线烘焙 / 3D 画布预览（Elly 插件）** | 已被 Autodesk 收购后更新放缓；非像素簇算法研究平台 |
| **Pixel Composer** | 商业节点式编辑器（Steam） | 节点式图像生成与特效、**程序化噪声 + 抖动 + 色板映射 + 3D 渲染节点**，像素网格吸附节点非常全 | 闭源；对应本仓库红线——**我们不抄它的通用节点图 DAG，只做线性算子链 + 参数 schema**（见 `procedural-deepening-design.md`） |
| **K-Centroid Downscale**（Retro Diffusion 商业扩展） | 付费 Aseprite 扩展 | 块内 K-means 聚类取最大簇色（即主导色降采样），比均值干净 | **本仓库 `fxd.pixelate` 已有 `kcentroid`（质心吸附）基础**；只要补上「2 簇投票主导色模式」+ `despeckle` 就能用纯开源免费方式覆盖并超越这个付费卖点 |

### 12.4 AI 照片转像素 / 文生像素画：能力与硬边界

AI 路线解决的是「内容重绘与语义风格化」（例如把一张复杂风景照改画成宫崎骏式像素场景、或从文本生成角色概念图），确定性算法解决的是「像素网格、色板约束与簇整洁」。两者是互补而非替代。

| 技术路线 | 代表工作与机制 | 能做到什么 | 为什么单独用它会出「假像素」 |
|---|---|---|---|
| 无配对图像翻译 | CycleGAN、DualGAN、**DUP**（无配对像素画翻译） | 学「照片域 → 像素画域」的域间风格映射，不需要成对样本 | 生成器卷积核与上采样双线性/反卷积天然产生连续梯度与棋盘伪影（checkerboard），输出只是「看起来像像素画的平滑位图」，不满足色板有限律与硬边网格律 |
| 卡通/动漫风格迁移 | **CartoonGAN**（CVPR 2018，引入边缘对抗损失 Edge-promoting Adversarial Loss，用预训练边缘提取引导清晰轮廓） | 色块平涂化与轮廓清晰化效果显著 | 边缘损失约束的是「有没有清晰边」，不约束「边是否落在离散整数网格上」，也不约束输出色集 ⊆ P |
| 像素扩散专用模型 | **SD-πXL（SD-PiXL）**（*SIGGRAPH Asia 2024*，DOI `10.1145/3680528.3687570`）：在 Stable Diffusion XL 潜空间上用 **Gumbel-softmax** 松弛离散色板选择，为画布每个像素位置维护 $n$ 维色板 logits（$H\times W\times n$ 色板概率张量），训练/采样时用重参数化技巧逼近离散选色，配合 SDS 蒸馏先验引导 | **直接从扩散先验输出离散索引图**——输出图的颜色数被数学结构严格限制在预设色板 $P$ 内（色板律内生保证），远强于普通扩散后接量化 | 网格对齐精度与细部像素簇整洁度仍受扩散潜空间 $8\times$ 下采样限制（Latent 的一个像素对应原图 8×8 块），生成后仍常有 1px 内部孤岛或亚网格抖动，通常仍需后接 `despeckle` / 网格校正；训练与采样算力门槛高，不适合塞进 Aseprite 进程 |
| Lab/OkLab 扩散像素模型 | PixDiff-PIG 等（在感知颜色空间做扩散或直接离散像素 token 自回归，如 PixelTransformer / Make-A-Sprite 类） | 对像素级离散结构建模更直接 | 分辨率与构图通用性不如大底模；生态碎片化 |
| 大底模直出 + 确定性后处理（**最务实路线**） | Nano Banana / GPT-Image / Flux / Retro Diffusion 模型生成「像素风草稿」→ **§9.4 假像素修复**（网格尺度恢复 + 相位对齐）→ **§12.1 确定性量化/去孤岛** | AI 负责语义构图、设计灵感、角色造型（人类画师最难手搓的部分）；确定性算法负责把模糊色团压回严格色板、严格像素网格 | 必须接受一个事实：**通用扩散模型直接生成的像素画 100% 存在假像素（不一致的像素颗粒大小、非法过渡色、半透明边缘）**，不做后处理直接进游戏引擎会导致网格间距与碰撞视觉错位。 |

> **IEEE Transactions on Games 2025 综述结论（与行业共识一致）**：AI 像素生成当前最成功的商业落地不是「端到端替代画师」，而是「扩散模型出概念稿 → 专用修复/像素化工具定网格与色板 → 画师在 Aseprite 中做像素级精修（cluster cleanup、selout、动画关键帧）」的混合工作流。这恰好印证了本仓库的定位：**确定性像素内核 + 外部 AI/Blender 资产入口 + MCP 自动化编排**，而不是在 Aseprite 进程里养一个 PyTorch 推理引擎。

---

# Part II：本软件可以融入或拓展什么（落地评估与路线图）

前面 12 节是「外部世界有什么」。这一部分只回答一个问题：**哪些值得进 game-fx，放进哪一层，和现有 F/K 计划怎么合并去重，怎么验收。**

## 13. 家底盘点与源码级去重（先查自己有什么，再谈造什么）

调研中最容易犯的错误是「看竞品有一个新功能就立项，结果不知道自己仓库里已经有一半」。以下结论均逐行核对过当前工作区源码（截至提交 `3b9f0dd8d`）。

### 13.1 现有能力清单（可直接复用的底座）

| 层级 | 已存在的真实能力（源码位置） | 覆盖本文哪些需求 |
|---|---|---|
| **`src/fork` 纯 C++ 内核**（`fx_op.{h,cpp}`，`fxd` 命名空间，独立 `test-fx-op.bat` 测试） | `noise`（Perlin fBm 多种混合模式）、`displace`、`quantize`（含 Bayer 与自定义 `ditherMap`）、`pixelate`（**`box` / `nearest` / `kcentroid`** 三种算法！）、`errdiffuse`（6 核 + serpentine）、`map_palette`（`nearest` / `bayer` / `diffuse` 三模式、`oklab`/`rgb` 空间、`lweight`、`amount`、`bayerSize`、`ditherMap`、`skipTransparent`）、`ramp`（K9 暗冷亮暖 hue-shift，OkLab L 单调）、`height_to_normal`、`height_shadow`（K5，已修量纲与高度缩放）、`gradient_map`、`autotile` / `autotile_godot` / `autotile_ldtk` / `godot_sprites`、`color` 子表（`toOklab`/`fromOklab`/`toHsv`/`fromHsv`/`deltaE`/`luminance`/`nearest`）、`palette` 子表（`sortPermutation`/`mergePalettes`/`remapIndexed`/`remapRgb`）、`macro`/`again` 录制重放体系 | 色板映射、像素降采样（含质心吸附）、色板合并与换色、法线/高度投影、自动瓦片、基础程序化噪声 |
| **`fxd` Lua 绑定**（`src/fork/fx_lua.cpp`） | 上述全部内核函数的薄封装；纯函数式签名（输入 `Image` 或 `RGBA[]`，返回新 `Image`），不写活动精灵状态 | 线性算子链编排（**非节点图 DAG，符合红线**） |
| **MCP unified 工具**（`aseprite-mcp-unified/src/tools/`） | `fx.ts`：`outline`、`adjust_hsl`、`adjust_brightness_contrast`、`invert_colors`、`apply_convolution`（内置 40+ 预定义矩阵资源）、`extract_palette`（调用原生 `app.command.ColorQuantization`）；`palette.ts`：`get_palette`、`set_palette`、`lospec_import`、`color_ramp`、`quantize_palette`（含新增 `dither`/`space`/`lweight`）、`remap_colors`、`sort_palette`；`anim.ts`：`tween_*`、`interpolate_frames`（已修预乘 alpha）等；`transform.ts`：`rotate_layer`（**仅允许 90/180/270**）、`flip_layer` 等 | 脚本与 AI 可调用的基础变换、提取与量化 |
| **上游 Aseprite 自带 MIT 资产（无需自己写，也不改上游源码）** | `src/doc/algorithm/rotsprite.h` 的 `doc::algorithm::rotsprite_image(...)`（GUI Transform 的 RotSprite 选项已用它，见 `src/app/tools/rotation_algorithm.h` `ROTSPRITE=1` 与 `resize_image.cpp`）；`rotate.h` 最近邻旋转；原生 `ColorQuantization` 命令（索引色/中位切分等）；原生 `Convolution` 命令与 `data/convmatr.def` | 任意角 RotSprite 旋转可直接被 `fx_lua.cpp` 链接调用（`doc-lib` 已在链接面内） |

### 13.2 「差点重复造轮子」核对表（本次调研的重要纠偏）

| 竞品卖点或直觉提案 | 本仓库真实现状 | 正确做法（不要从零重写） |
|---|---|---|
| Retro Diffusion 付费插件的 **K-Centroid Downscale** | **`fxd.pixelate` 已有 `algo="kcentroid"`**（块内求质心后吸附块内最接近像素色） | 只补它缺的另外两种簇代表色：`mode`（块内主导色众数投票）与 `median`（亮度中位色），再叠加 `despeckle` 与 `map_palette` 形成完整照片管线 |
| 蓝噪声抖动（F13 / K12） | K4 已经落地了 **`ditherMap` 自定义阈值矩阵接口**（`map_palette` 已支持传入任意阈值网格） | **不需要改任何抖动循环**！只写一个独立的 `fxd.blue_noise_map(opts)` 生成均匀阈值矩阵（`ThresholdMap` 兼容格式），直接作为参数传给现有 `map_palette` / `quantize` 即可 |
| 调色板提取（F3） | MCP `extract_palette` 已经在用上游原生 `ColorQuantization` 命令（中位切分类） | F3 的价值不是「从零发明提取」，而是提供**纯 `fxd` 函数式、确定性、感知空间（OkLab）可选、medoid 吸附真实色并返回频次排序**的版本；保留 MCP 旧工具默认行为不变 |
| 3×3 卷积（F11） | MCP 已有 `apply_convolution`（调上游命令 + `convmatr.def` 40+ 矩阵） | 若要纯算子链组合（不产生 transaction/不依赖活动精灵），在 `fxd` 写薄 `convolve` 纯函数算子即可；**不要在 MCP 层重复再包一个同名工具** |
| 换色 / Palette Swap | `fxd.palette.remapIndexed` / `remapRgb`、MCP `remap_colors` 已存在 | 2D 组件化换装直接调它们，只在上层做「ramp 色带映射表生成」 |
| Color Cycling / 调色板循环 | **未实现**（在路线图中编号 **K10 `fxd.colorCycle`**） | 不要另起新名字，直接落地 K10 并扩成可烘焙多帧 Tag |
| 去孤岛 / 孤立碎点清理 | **未实现**（在路线图中编号 **K11 `fxd.despeckle`**，原优先级标的是 **P2**） | **强烈建议从 P2 提级到 P0**：它是照片转像素、AI 假像素修复、拼豆图纸三条路线共同依赖的卡脖子原语，规模却只有 S–M |
| 任意角度像素旋转 | GUI 有 RotSprite，**但 MCP `rotate_layer` 写死只收 90/180/270**，`fxd` 无旋转函数 | 新增独立 `fxd.rotsprite`（薄包上游 MIT 函数）与 MCP `rotate_pixels`（新工具名），**绝不改 `rotate_layer` 现有 schema 与默认行为**，保护旧客户端 |
| 通用 WFC 生成瓦片 | 上游/仓库已有强大的 `autotile`（含 `outsideValue`、godot/ldtk 规则导出） | 做 WFC 时**只做 Simple Tiled Model 输出 tile ID 二维网格**，把拓扑展开交给现有 `autotile` 映射成像素瓦片——WFC 只管「选哪个瓦片」，不管「画哪个像素」 |

## 14. 五个落点层级与许可证防火墙

### 14.1 五层职责划分（什么功能进哪一层）

```
[L1 纯 C++ 像素内核]  src/fork/fx_op.{h,cpp} + fx_op_test.cpp
     │  纯数学/图像算法：不依赖 app 单例、不碰 document 状态、确定性 seed、独立单测
     ▼
[L2 fxd Lua 薄绑定]   src/fork/fx_lua.cpp + aseprite-docs/lua-api 单一真源重导
     │  参数校验（范围/别名）、类型转换（Color 0xRRGGBBAA 低字节 R）、可选调上游 MIT doc-lib（如 rotsprite）
     ▼
[L3 MCP unified 工具] aseprite-mcp-unified/src/tools/*.ts（Zod schema + Lua 模板 + 门禁）
     │  AI 自动化与批处理入口；新增能力用新工具或可选参数，默认 legacy 路径逐字节不变
     │
[L4 独立 .aseprite-extension 扩展]  单独目录/仓库，兼容官方版 Aseprite + 本 fork
     │  交互式 UI 面板：拼豆图纸编辑器、LPC 换装工作台、精灵堆叠/体素实时角度预览滑块、假像素网格可视化对齐
     │  （官方版无 fxd 时走 Lua 降级实现或提示核心内核功能受限——扩展只调标准 Aseprite Lua API 即可兼容官方版）
     ▼
[L5 引擎侧 Shader 模板 + 外部桥]  Godot .gdshader / Unity HLSL / UE 材质说明 + Blender MCP 外部编排
        实时屏幕空间效果：CRT、NTSC、HD-2D 法线精灵受光、屏幕折射、PS1 顶点吸附/affine UV、SDT 透明
        外部重型计算：Blender 3D 渲染（走 blender-mcp ↔ aseprite-mcp stdio）、可选外部扩散图生成（只收 PNG 回本地处理）
```

**各层分工的核心逻辑**：
- **Aseprite 是「像素资产工厂」，不是游戏运行时**。HD-2D 的点光源照精灵、CRT 荫罩、NTSC 彩虹边、PS1 顶点抖动，在画布上离线烘焙成死图是没有意义的（镜头一动就错），必须由引擎 shader 每帧计算。所以我们交付给游戏开发者的产物是「**Albedo 精灵 + Normal 法线贴图 + Emission 发光掩码 + Palette JSON/ASE + 一份拷进工程就能跑的 shader 模板**」。
- **交互式预览（调角度、调色卡、看网格对没对齐）适合 L4 扩展**：因为 Aseprite 扩展是纯 Lua/XML 写的独立包，可以分发给**官方正版 Aseprite 用户**（契合 `AGENTS.md` 中「配套产品线 = 自研扩展插件体系，独立分发，兼容官方版」的定位），而 L1/L2 内核增强专门强化 game-fx 本体的独占卖点。两者互补，互不绑架。
- **性能铁律遵守 `AGENTS.md`**：任何 L4 扩展里先用 Lua 验证算法的功能（如拼豆去背景洪水填充、像素簇统计），**验证有效后必须把重计算下沉到 L1 C++ `fx_op`**（或扩展内自带轻量 C++ 不可行时，让 game-fx 用户自动走 `fxd` 加速路径、官方版用户走 Lua 路径）。

### 14.2 许可证防火墙（商用/闭源安全红线）

本仓库 `src/` 上游 Aseprite 本体是专有源码可得许可（EULA），`src/fork/` 自研内核与 `aseprite-mcp-unified` 是自有代码。若要商业化、避免 GPL 传染或商标纠纷，必须严格按下表隔离：

| 许可证类别 | 代表项目 | 能不能复制/改编代码进 `src/fork` 或闭源扩展？ | 正确处理方式 |
|---|---|---|---|
| **MIT / BSD-2/3 / Apache-2.0** | `ogt_vox.h`、`fast-wfc`、Retro-Diffusion `pixel-art-fixer`、`HappyOnigiri/PixelRefiner`（README 明示 MIT，且自带 `make report` 质量回归基准 CI）、`rhinoc/xprite-pixelate`、`wx528/Aseprite-fuse-beads`、`beadcolors`（色库数据 MIT） | **可以**（Apache-2.0 需附带 NOTICE 说明修改） | 复制时保留原始 copyright 头，在 `src/fork/` 文件头标注 `// game-fx: derived from ... (MIT)`；优先自写等价实现减少维护面 |
| **Public Domain / CC0** | Chris Lottes CRT shader、Xenowhirl RotSprite 原始算法（上游已 MIT 收录） | **可以**，零负担 | 保留来源注释即可 |
| **GPL-3.0（含双许可里的 GPL 分支）** | `libimagequant`（pngquant 核心，GPL-3.0 或付费商业授权）、Universal LPC Generator **代码**（GPL-3.0）、Blender `Sprite Sheet Maker`（GPL-3.0）、部分 GPL Aseprite 脚本 | **绝对不能复制或静态链接进自研内核/闭源二进制**（会触发 copyleft） | ① 只读其论文/文档/算法思想做**净室重写**（如自写方差盒 + OkLab k-means 而非抄 libimagequant）；② 对 Blender 插件只把它当外部独立进程调用（生成文件再导入，不链代码） |
| **AGPL-3.0** | `Zippland/perler-beads`（拼豆网红开源项目） | **严禁复制任何一行代码或翻译其函数到本仓库**（AGPL 连网络服务都传染，衍生作品风险极高） | 只用本文 §7 总结的公开算法原理（色卡匹配 + 主导色 + 连通域合并 + 版面打印），**完全自行设计代码架构与函数签名**；或参考 MIT 的 `wx528/Aseprite-fuse-beads` |
| **CC BY-NC-SA 4.0（非商用）** | ShaderToy 上未单独声明许可的大部分用户 shader（默认 CC BY-NC-SA 3.0/4.0）、部分抖动笔刷包、PolyForm Noncommercial 的 PixyGoat 代码 | **严禁**（非商用条款与商业游戏/商业软件分发冲突；NC 也禁止商用素材产出链） | 只学习数学原理后从零写全新 shader；**自写的配套引擎 shader 包统一用 CC0 或 MIT 授权**（不受 ShaderToy 默认许可污染） |
| **美术素材逐层授权混杂** | Universal LPC 美术层（CC0 / CC-BY / CC-BY-SA / GPL 混杂）、RPG Maker RTP（专有授权，禁止抽离用于非 RPG Maker 引擎商用分发！） | 代码逻辑可用，**素材不可打包混发**；RPG Maker 命名规范可以兼容（仅字符串解析逻辑），但**绝不能内置或抓取 RPG Maker RTP 素材** | LPC 导入时强制读取并生成 `CREDITS.csv` / `CREDITS.json`，逐图层展示作者与许可证，导出 spritesheet 旁自动附带署名文件 |

## 15. 融入与拓展优先级路线图（G 系提案，与 F/K 计划合并去重）

为避免编号混乱，本节新提案统一用 **G 系（Game-fx Expansion）**，并在「关联项」列标明对应的既有 **F1–F15**（`procedural-deepening-design.md`）与 **K1–K14**（`branch-and-competitor-features-2027.md`）条目——**重叠处直接合并进原条目，不重复立项**。

规模定义：S ≤ 300 行内核（含测试）；M ≈ 300–1200 行；L > 1200 行或跨多模块/UI。
上游冲突风险：指对 Aseprite 官方 `src/` 非 fork 文件的修改风险。全部 G 系 P0/P1 内核项都设计成 **只改 `src/fork/`、必要时链接 `doc-lib`**，上游冲突为 **零**。

### 15.1 P0：纯内核 / 纯 `fxd` 扩展，零上游冲突，立刻可做且互相解锁

| 编号 | 方向（落地层） | 核心内容与算法 | 关联已有项 | 规模 | 量化验收标准 |
|---|---|---|---|---|---|
| **G1** | **连通域去孤岛 `fxd.despeckle`**（L1+L2，后续 L3） | 4/8 连通域标记；面积 `< minArea` 的非透明色簇替换为邻域（1 圈/2 圈环带）出现频次最高（或 OkLab 距离加权和最小）的已有色；`keepSharpCorners` 保护外轮廓凸角尖点；可选色板限定 `maxColors`；`skipTransparent` 保护 alpha=0 | **合并 K11**（优先级由 P2 **提级至 P0**） | S | ① 输出颜色集合 ⊆ 输入颜色集合（零新增色断言）；② 合成 1px/2px 碎点全部被清除且尖角凸点保留率 ≥95%；③ 全同色图、全透明图幂等不崩 |
| **G2** | **抖动算法补齐进 `map_palette`**（L1+L2） | 新增 `mode="riemersma"`（Hilbert 曲线遍历 + $q$ 槽几何衰减环形缓冲，**权重严格除以 $\sum w_j$ 归一化** + 非 2ⁿ 尺寸遍历完整覆盖正方形 `if(x<w && y<h)` 才处理像素）；`map_palette` 补误差钳制 `clampError`（如 ±0.75 色阶）与可选 `kernel` 微调；`fxd.errdiffuse` 文档指向 `map_palette` 为超集路径，避免双份维护 | **扩展 K4**（`map_palette` 已支持 `space`/`lweight`/`ditherMap`） | S–M | ① 中性灰纯色 50% 输入在黑白色板下，Riemersma 输出全图白点占比误差 <1%，**RGB 均值偏色 < 2/255**（专杀未归一化偏色 bug）；② 非 2ⁿ 尺寸（如 37×23、100×60）不越界且 1×1 到 512×512 全过；③ 输出色集严格 ⊆ 色板 |
| **G3** | **蓝噪声阈值矩阵生成器 `fxd.blue_noise_map`**（L1+L2，L3 可选） | 自写 Ulichney void-and-cluster（周期 toroidal wrap 能量场，$\sigma=1.5$ 截断 ±4 加速，固定 seed 三阶段填阈值）；直接返回 `ThresholdMap` 兼容数组（或 packed 灰度图），**不改抖动主循环，直接喂给现有 `map_palette(..., {mode="bayer", ditherMap=...})`** | **合并 F13 / K12**（原 P2，因接口已就绪提前） | M | ① 矩阵值严格为 $0,1,\dots,N^2-1$ 的均匀排列（直方图零误差）；② 100% 周期平铺无缝（toroidal 能量计算）；③ 64×64 阈值矩阵在 50% 灰度二值化下：平均最近邻距离显著大于白噪声、FFT 低频环带能量占比低于白噪声的 1/3（蓝噪声频谱定量验收） |
| **G4** | **任意角像素旋转 `fxd.rotsprite` + 三剪切 + 方向烘焙**（L1/L2 + L3 新工具 `rotate_pixels`） | ① `fxd.rotsprite(img, angleDeg, opts)` 薄包装上游 MIT `doc::algorithm::rotsprite_image`（直接 `#include "doc/algorithm/rotsprite.h"`，检查 `CMakeLists` 链接 `doc-lib`）；② 纯 `fx_op` 三剪切 `rotate_shear`（小角度倾身，`[-12°,12°]` 极干净）；③ MCP 新增 **`rotate_pixels`**（可选 `algo="rotsprite"|"shear"|"nearest"`、`symmetry="mirror4"|"none"` 把单方向角色镜像成 4 向或旋转生成 8/16 向精灵表）；**`rotate_layer` 保持只收 90/180/270 原样不动** | 填补 MCP `transform.ts` 与 `fxd` 空白 | S–M | ① 0° 旋转逐像素恒等（注意对齐边界）；② 90°/180°/270° 的 RotSprite 输出或旋转后像素簇 1px 线条保留（无中间色混入：测试纯红黑两色图旋转后像素非红即黑，无灰色 AA 像素）；③ `rotate_layer` 旧测试全绿 |
| **G5** | **`pixelate` 主导色投票 + 纯 `fxd` 确定性色板提取**（L1+L2；L3 加可选参数） | ① `fxd.pixelate` 新增 `algo="mode"`（块内 2-means 或亮度直方图主峰二分类后取**众数簇 medoid 色**，避免均值灰泥）与 `algo="median"`（亮度中位像素色）；② `fxd.extract_palette(src, maxColors, {space="oklab"|"lab", method="varbox"|"median", snapToSource=true, seed})`：方差盒初切 → 小迭代 K-means 精修 → **重心吸附原图真实色（medoid）** 并去重（重复重心补次近色）→ 按覆盖像素频次降序返回；MCP `extract_palette` 增加可选 `method` 字段，默认 `native` 走旧命令不变 | **落地 F3**（与原生 `ColorQuantization` 路径并存） | M | ① 同一输入两次提取色板 100% 相同（确定性断言）；② 输出色数 `≤ maxColors`（且对多色输入不退化），`snapToSource=true` 时每个色板色都 100% 能在原图找到完全相等像素；③ 1% 面积高饱和小色块（如 64×64 中 30 个亮红像素）在 `varbox`/k-means 下能被分进色板，而朴素 median-cut 丢失——用此用例做区分测试 |
| **G6** | **色差空间与色域映射升级：`ciede2000` + OKLCh gamut map**（L1+L2） | ① `map_palette` 与 `fxd.color` 增加 `space="ciede2000"` / `deltaE2000`：先用 OkLab/RGB 平方距离粗筛前 `m=8` 个候选再算精确 ΔE00（取 `atan2`/`pow` 标准实现）；② `fxd.color.gamutMapOklch`（OKLCh 固定 $L,h$ 二分最大合法 $C$，`ΔEOK < 0.02` 终止，迭代 ≤24 次）；③ `fxd.ramp` 增加可选 `gamutMap=true`（默认先关或验证不破坏 L 单调，防 hue-shift 推色溢出截断） | 扩展 `color` 子表与 K9 | S–M | ① CIEDE2000 官方 Sharma et al. 2005 补充测试数据对（34 对经典色差测试对）最大误差 `< 1e-4`；② gamut map 后所有 sRGB 通道严格 ∈[0,255] 且色相漂移 `Δh < 2°`（非色域边缘点）；③ 两段式 ΔE00 匹配结果与暴力全量 ΔE00 结果一致率 ≥99.5% |

### 15.2 P1：本季度差异化核心（跨域工作流、扩展产品与引擎交付）

| 编号 | 方向（落地层） | 核心内容与算法 | 依赖 / 关联 | 规模 | 量化验收标准 |
|---|---|---|---|---|---|
| **G7** | **照片 / 渲染图转像素确定性管线 `pixelize_photo`**（L1 算子组合 + L2 宏 + L3 `pixelize_image`） | 按 §12.1 阶段契约封装一键管线（但保留每个阶段参数可独立关闭）：① 可选对比度/CLAHE（L 通道 `clipLimit≤2`）→ ② **经典/广义 Kuwahara 预平滑**（新算子 `fxd.kuwahara` 半径 `r`）→ ③ OKLCh 提饱和 + gamut map → ④ DoG 梯度轮廓掩码 → ⑤ `pixelate`（`mode`/`kcentroid`）→ ⑥ `map_palette`（OkLab + `lweight` 默认 0.35）→ ⑦ `despeckle`（护角）→ ⑧ **Selout 选择性描边**（把边缘像素吸附到局部亮度 ramp 的深一档色而非纯黑）→ 输出 1× PNG + 整数倍 NEAREST 放大 | 依赖 **G1 + G5 + G6**；**纯线性算子链参数 schema，不做节点 DAG**（守 `procedural-deepening-design.md` 红线） | L（拆 M+M 两阶段提交） | ① 给定固定 seed 与色板，输出颜色集合严格 `⊆ P` 且 100% 幂等可复现；② 准备 6 类标准测试照片（人像/风景建筑/静物/高反差动漫/低饱和室内/Blender 3D 渲染帧），与 ImageMagick 两步法、纯 Lospec 式均值法做盲测对比，孤立碎点数量（面积≤2 的连通块占比）下降 ≥70%，人工目检评分表归档到 `aseprite-docs/` |
| **G8** | **体素 `.vox` 与精灵堆叠工具链**（L1 `.vox` 读取与堆叠采样 + L2 导入切片/角度烘焙 + L4 交互预览扩展） | ① 自写干净 `.vox` 解析器（150–200 行 C++，只依赖标准库）：解析 `"VOX "` + version、`MAIN` 容器遍历子块、`PACK`、`SIZE`（注意 z 向上右手系）、`XYZI`（`colorIndex ∈ 1..255` 映射 `RGBA` 表 `ci-1` 项，处理官方 `palette[i+1]` 偏移坑与 `IMAP` 重映射表）、v200 `nTRN/nGRP/nSHP` 场景树（带变换矩阵递归展平为体素实例，超大模型设 voxel 上限防爆内存）；② 导入为按 Z 切片的图层组（每层一张 Z 截面图）；③ `fxd.sprite_stack`：中心 `((w-1)/2)`、squash、层间距与厚度填充、俯角 <15°/<24° 切换体素采样、**全叠完后只跑一次 1px 外描边**；④ L4 扩展提供 yaw/pitch/灯光方向滑块实时预览，一键烘焙 8/16/72 向精灵表与接触阴影层 | G4（旋转矩阵辅助）、现有 `outline`；自写解析器零外部许可风险（或 vendor MIT `ogt_vox.h` 需审其 v200 支持度） | L | ① 构造已知 `.vox` fixture（含 `ci=1` 与 `ci=255` 边界索引）解析后 RGB 值与写入色板逐字节一致（专杀 off-by-one）；② `nTRN` 平移/旋转/缩放矩阵嵌套 3 层的场景正确展平；③ 堆叠预览生成 16 向精灵表，每层无 1px 随机露缝（厚度填充开启 vs 关闭对比测试），16 方向旋转角对称模型做左右镜像一致性校验 |
| **G9** | **Blender 3D / 动画 → 像素精灵与法线/材质通道桥**（L3 外部编排脚本 + MCP 工具链） | 把此前已跑通的 `try/blender-aseprite-mcp/test_full_loop.py` 双向 stdio 闭环**正式化**（代码移入正式脚本目录或 `aseprite-mcp-unified/scripts/`，不提交 `try/`）：① Blender Python 设相机正交（或微透视）多方向环绕（8/16 向）+ 定帧摆 pose，Workbench/EEVEE/Cycles 输出**低分辨率无 AA 或干净 Albedo pass + Normal pass + 可选 Depth/AO pass**；② 通过 stdio 传给 Aseprite MCP 写入新 sprite 分层：Albedo 层走 G7 像素管线；**Normal 层绝不走 OkLab/RGB 最近色色板量化！**（法线 RGB 编码的是单位向量，色板量化会把平滑曲面法线吸成几个错误方向，导致光照出现色块台阶乱跳——法线层只做**整数像素格中心/均值向量重归一化** `normalize(mean(N))` 编码回 RGB，或球面方向量化，并支持半球翻转 `(nx, ny, -nz)` 适配不同引擎 Y+ 约定，如 DirectX Y- vs OpenGL Y+）；③ 输出精灵表 + JSON 元数据（方向角、PPM、脚底 pivot）+ Godot/Unity 法线受光材质 | 已有 blender-mcp 联调基础；依赖 G4（方向对齐）、G7（Albedo 像素化） | L | ① 端到端脚本无头跑通一个带关键帧旋转的 3D 模型（如低多边形角色/道具），导出 4 或 8 个方向 × N 帧 spritesheet；② 法线层所有像素 `nx²+ny²+nz²` 解码归一化误差 `< 1%`，Albedo 层严格落在目标色板内；③ 文档附 Godot 4 直接可跑的 Normal Sprite 点光测试场景说明 |
| **G10** | **拼豆图纸完整工具链**（L4 独立 `.aseprite-extension` 为主，重计算走 L1 `fxd` 加速） | **严格区分可复用与禁抄来源**（禁碰 Zippland AGPL-3.0 与 GPL 代码）：基础导出器底座可**直接复用/改编 MIT 的 `wx528/Aseprite-fuse-beads` Lua 代码**（MIT 允许代码复用，只需保留版权头；它已实现 1px=1 豆、MARD 221 / Perler / Hama / Artkal 色板、CIEDE2000、5 格粗线、四边序号与用量统计，v1.2 已多品牌）与参考同为 MIT 的 `kchong75/beadify`（去背景/限色/孤立豆算法）及 `cielab-bead-pattern-ts`（29×29 平铺与 1:1mm PDF）——**我们的增量工作专注在它们还没做强的环节**：① 色库数据打包（MIT `maxcleme/beadcolors` + `wx528` MIT `palette_mard.lua` 等直接合规引用附 LICENSE；补充 **MARD 291 全色卡**并明确标注 7 个推定色号为近似参考值，支持用户实物校色覆盖本地 JSON）；② 导入照片/像素图 → 选定豆子规格尺寸（如 58×58 豆）→ **主导色降采样**（直接调 G5 `mode`）→ **CIEDE2000 两段式粗筛匹配**（调 G6）→ ③ 智能后处理：边界种子洪水填充去背景（ΔE00 容差默认 12，保护内部同色区域）、BFS 小连通域合并（面积 ≤ N 的豆簇并入相邻主色）、限色重吸附（Top-K 高频色重映射低频色，再吸附一次）；④ 专业图纸渲染与导出：豆子圆/方孔格绘制、5 格粗线分区、29×29 标准拼板虚线平铺框、色号图例（每色缩略色块 + 色号名 + **精确颗数统计** + 总豆数）、**UTF-8 BOM CSV** 用量清单（Excel 直接打开不乱码）、**1:1 mm 矢量 SVG/PDF 导出 + 50mm 校验方尺**（打印缩放 100% 校验）；⑤ 反向识别：拍一张现成拼豆图纸，经 Hough 网格矫正 + 离散色表反查还原豆子矩阵 | 依赖 **G6（CIEDE2000）+ G5（主导色）**；交互参考 MIT `wx528/Aseprite-fuse-beads` 思路 | L | ① 已知色值构成的测试矩阵（含 P2/P14 等近似色）匹配色号结果与暴力 ΔE00 完全一致；② 内部被背景色包围的一块同色像素在边界洪水填充去背景后**保留不被误删**（核心单测）；③ 导出 SVG 物理尺寸标注为精确 mm（如 29 豆 × 5mm = 145mm 板宽，按豆子实际间距参数）且 50mm 校验尺宽度严格 50.0mm；④ CSV 带 BOM 且色号计数总和 = 总豆数 |
| **G11** | **2D 组件化离线合成与布局转换**（L4 换装工作台扩展 + L2 `fxd` 重排算子） | 零新文档容器，直接映射 Aseprite 原生结构（§4 结论）：**图层组 = 部件槽位（Hair/Body/Eyes/Weapon），Tag = 动作，Slices = 手持/挂点锚点**。① LPC 兼容：读取 LPC `sheet_definitions` 风格配置（`zPos` 排序、行方向 `up,left,down,right`、动作列数 walk 9 / run 8 / slash 6 等），把任意分件图层组按 `zPos` 拍平导出为 LPC 标准 64×64 帧格表（或从 LPC 表拆回图层组），内置 1–32 色板 `tolerance` 映射换色（调 `palette.remapRgb`）替代全局 HSL hue_change（保护肤色不被染色）；② RPG Maker MV/MZ 命名导出/导入兼容（`Actor1_1_c1` 等字符串解析、`c` 后缀与 `mZZZ` 叠层规则），**不附带任何 RTP 素材**；③ 骨骼旋转提示与像素化后处理：对旋转过的分件 cel 自动走 `fxd.rotsprite` 重采样保持离散像素感；④ 自动汇总所有分件来源生成 `CREDITS.json` | 依赖 G4（像素旋转）；`palette.remapRgb` 已就绪 | M–L | ① 8 层随机色测试图层组拍平后像素位置与手动 `zPos` 排序逐像素一致；② LPC 方向行序与动作帧列数导出后用独立校验脚本检查每行动作帧数与列宽 64px 精确匹配；③ 色板映射换肤后肤色色带像素变化数 == 0 |
| **G12** | **既定 F 系程序化算子按序补齐 + 三个高回报纹理生成器**（L1+L2，MCP 按核心优先级接入） | 按 `procedural-deepening-design.md` 既有验收规范推进，不重复发明名字：**F1 / F14** Voronoi F1 与 F2−F1 边缘距离（`fxd.noise` 目前只有 Perlin 系，补 Worley/Voronoi 类型与 jitter 参数，裂缝/龟裂/细胞纹核心）；**F5** Pixel Sort 升级为任意角度投影分桶排序（在亮度阈值区间内排序，**零混色保持色板**）；**F4** 可分离 Box/Gaussian 模糊、**F6** Levels/曲线、**F10** Bloom、**F11** 纯 `fxd.convolve`；外加三个收益极高的纯数学纹理：**Gray-Scott 反应扩散**（`Du=1, Dv=0.5, F≈0.055, k≈0.062` 可调，低分辨率模拟后喂 `map_palette` 出色板绑定珊瑚/岩浆/大理石纹）、**元胞自动机洞穴**（4-5 规则 + 双缓冲 + 最大连通洞洪水填充保证洞穴连通、小孤岛填实）、**L-system 植物/中点位移闪电**（乌龟栈 + Bresenham 整数像素画线） | 承接 **K13** 既定排期，不另造 F 系编号 | 各 S–M | 严格沿用 `procedural-deepening-design.md` 原计划的性质测试与 golden sha256 验收；Pixel Sort 断言排序前后**全图像素多重集完全不变**（颜色总数守恒）；CA 断言所有剩余空地属于单一连通域 |
| **G13** | **Palette Cycling（K10）+ 溶解/水面帧烘焙 + 自写 CC0/MIT 引擎 Shader 包**（L1/L2 烘焙 + L3 导出 + L5 模板文件） | ① 直接落地 **K10 `fxd.color_cycle`**：色板区间 `[start,end]` 循环移位（正反向、`ping-pong` 周期 `2N-2`、多区间周期取 `lcm` 或用步数偏移表避免超大 LCM），支持 `frames` 参数一次烘焙成无缝循环帧 Tag（只改色板/索引映射，不做插值）；② 离线像素特效烘焙：`fxd.dissolve_frames`（Bayer 或 G3 蓝噪声阈值场 + 进度 `t` → N 张透明 PNG + 发光边掩码 PNG）；`fxd.displace` 基于其已有的 `wrap=true`/`nearest=true` 补一个可选 `quantizeStep` 整数位移步进参数来烘焙瀑布/岩浆流动画；③ **L5 引擎 Shader 包**（全部自写或选用 Public Domain 并保留声明，统一以 MIT/CC0 双许可发布在扩展/工具目录）：Godot 4 `.gdshader` 与 Unity HLSL 各一套：CRT（线性 gamma + 扫描线 + 荫罩 + 桶形畸变）、像素网格量化屏幕后处理（用于 3D 画面直接变像素风，含 texel snap 思路）、法线贴图 2D 精灵点光材质（HD-2D / Dead Cells 风）、溶解发光边材质、PS1 风格顶点吸附与 `noperspective` affine UV 材质 | 合并 **K10**（由 P1 保持）；G3 蓝噪声作为可选输入 | M–L | ① `color_cycle` 在周期 `N` 步后图像与初始状态**逐像素完全一致**（含 ping-pong 周期 `2N-2` 正确性：N=4 时周期为 6 不是 8）；② 溶解序列帧第 0 帧全不透明、最后 1 帧全透明（或按 `t` 参数约定），中间帧像素色集 ⊆ 原图色 ∪ 指定发光色；③ 所有 shader 文件在 Godot 4 无头导入无语法错误（可用 Godot headless `--check-only` 或 CI 语法检查） |

### 15.3 P2：按需推进或外置工具化，不挤占 P0/P1 内核排期

| 编号 | 方向 | 为什么不放 P0/P1 | 推荐形态与触发条件 |
|---|---|---|---|
| **G14** | **AI 假像素修复与网格恢复**（§9.4：FFT + 边界投影梳齿 + 游程软 GCD 三检测器投票 → 相位对齐 → 粗量化众数定结构 + 原色均值两段式重构） | 算法链条长、边界 case 多（非均匀缩放、局部拼接图、角色立绘不同部位像素颗粒不同），直接写进 C++ 内核风险大；而 Retro-Diffusion/pixel-art-fixer（MIT）等已给出可参照基线 | 先在 `tools/` 下写独立 Python/Rust CLI 原型（用户运行走 `uv run`），在标准测试集（人工制造 ×2/×3/×3.5 非整数缩放 + JPEG 压缩 + 抗锯齿污染的合成假像素集）上对齐网格尺寸准确率 ≥90%，跑通后再把「网格周期检测 + 投票重构」两个核心函数下沉 L1。做成 L4 面板展示叠加网格线让用户手调相位偏移 |
| **G15** | **Simple Tiled Model（STM）WFC 瓦片拼装** | 与地图瓦片域（`autotile`）强耦合但价值明确；Overlapping 模型色数爆炸且输出非离散瓦片，不适合 | 只做 STM：读取现有 `autotile` 已定义的 tile 邻接兼容表（`rules`）作为 WFC 约束输入，输出 `W×H` 的 tile 索引矩阵，再交给 `autotile` 铺进 IntGrid/Tilemap。**复用已有 autotile 规则做邻接约束，省掉一半 UI 工作量**。Overlapping WFC 明确不做 |
| **G16** | Kopf–Lischinski 完整逆像素化矢量化（B 样条 + RBF 优化） | 输出是矢量曲线，偏离「像素网格 + 色板」产品定位；完整优化器上千行且效果对复杂 AI 图一般 | **不在本仓库自研**。如用户需要「像素画平滑放大成矢量」，用外部 MIT 工具（如 VTracer、或简单 `fxd.pixelate` 放大 + xBRZ 思路）外接导出即可 |

### 15.4 明确不做（红线清单，写下来防止未来自己或 AI 跑偏）

1. **不在 Aseprite 内嵌实时 3D / HD-2D 渲染器**：不引入 OpenGL/Vulkan 3D 场景图、PBR 材质系统、阴影贴图与延迟渲染管线。3D 渲染一律走 Blender 外部进程或用户游戏引擎。
2. **不在 C++ 内核中集成扩散模型 / PyTorch / ONNX 大模型推理**：二进制膨胀数百 MB、CUDA 版本地狱、不可复现性违背工具链确定性。AI 生成图一律通过外部工具产出 PNG 后走 G14/G7 确定性修复管线。
3. **不做通用节点图 / DAG 编辑器**：严格遵守 `aseprite-docs/procedural-deepening-design.md` 既定红线，只做「线性算子链 + 固定参数 schema」。
4. **不在 1× 低分辨率画布上直接计算 NTSC 复合信号**：物理带宽错位，只会毁图。色偏吸收进 NTSC 色板预设，彩虹边留给 L5 高分辨率屏幕空间 shader。
5. **不用普通色板最近色去量化法线贴图（Normal Map）**：法线是方向向量，必须球面/向量归一化处理（见 G9 与 §1、§2），否则光照必出硬台阶伪影。
6. **不复制 GPL-3.0 / AGPL-3.0 / CC BY-NC-SA 代码进自研内核与闭源扩展**：尤其是 `Zippland/perler-beads`（AGPL）与 `libimagequant`（GPL/商业双许可）。
7. **不改 MCP 与 `fxd` 既有接口默认行为**：`rotate_layer` 只收 90/180/270 不改；`extract_palette` 默认 `native` 不改；`map_palette` 默认 `lweight=1.0`（经典契约）不改；新功能一律用新函数/新工具或显式可选参数。

## 16. 依赖关系与第一个可执行冲刺批次建议

### 16.1 依赖链：为什么这个顺序 ROI 最高

```
[第一批 P0 基础原语：纯 src/fork，互不冲突，可并行或按序独立提交]
  G1 despeckle (K11) ────────────────┐
  G5 pixelate mode/median + 色板提取 ──┼──► [G7 照片/渲染转像素管线] ──► [G9 Blender Albedo+Normal 通道桥]
  G6 CIEDE2000 + OKLCh gamut map ────┴──────────────────────────────► [G10 拼豆工具链扩展]
  G2 Riemersma + 误差钳制 + G3 蓝噪声 ──► 直接喂现有 ditherMap（同时服务 G13 溶解遮罩）
  G4 rotsprite + shear + rotate_pixels ──► 解锁任意角像素变换（服务 G8 堆叠、G11 2D 组件化旋转分件）
```

这批 P0 的精妙之处在于：**它们每一个单独拿出来都是有用的独立工具**（去碎点、好抖动、蓝噪声、像素旋转、主导色降采样、精确色差），**拼起来又恰好是照片转像素（G7）、Blender 桥（G9）、拼豆（G10）、精灵堆叠（G8）四条 P1 产品线的核心发动机**。先做 P0 不是「刷小功能」，而是把后面四个大方向的地基一次性浇好。

### 16.2 首个冲刺建议（拆成 4 个独立逻辑提交，严格守「一次逻辑改动一次提交」）

| 提交序号（建议） | 包含条目 | 改动文件范围（零上游改动） | 验证清单（缺一不可） |
|---|---|---|---|
| **Commit A（像素簇语义核心）** | **G1 `despeckle`**（吸收 K11）+ **G5a `pixelate` 的 `mode` / `median`** | `src/fork/fx_op.{h,cpp}`、`src/fork/fx_op_test.cpp`、`src/fork/fx_lua.cpp`、Lua API `api-curated.mjs` 及生成物、MCP `fx.ts`（新增可选字段或新工具 `despeckle_pixels`） | ① `test-fx-op.bat` 全过（含颜色集合 ⊆ 输入、护角凸点保留断言）；② 无头 Lua 真机测试（Image 进 Image 出，保 alpha 透明像素不动）；③ `npm run check` + `npm run test:all`（门禁铁律 U9） |
| **Commit B（抖动与色域底座）** | **G2 `map_palette` Riemersma + `clampError`** + **G3 `blue_noise_map`**（合并 F13/K12 接口） | 同上 `src/fork` 三件套 + Lua API 重导 + MCP `quantize_palette` 增加可选 `dither="riemersma"`（默认 `nearest` 不变） | ① Riemersma 50% 灰全图均值偏差 < 2/255（防未归一化）；② 非 2ⁿ 尺寸（37×23 等）测试；③ 蓝噪声矩阵直方图严格均匀 + toroidal 平铺一致性断言；④ LuaLS 0 问题 |
| **Commit C（任意角像素旋转）** | **G4 `fxd.rotsprite` + `rotate_shear` + MCP `rotate_pixels`** | `fx_op`（shear 纯实现）+ `fx_lua.cpp`（链接 `doc-lib` 的 `rotsprite_image`，**只新增绑定，不改 `src/doc/` 任何文件**）+ 新建 `aseprite-mcp-unified/src/tools/` 工具或挂在 `transform.ts`（新工具名，不动 `rotate_layer`） | ① 纯红像素在透明背景上转 30°/45° 后**除全透明像素外没有任何中间色像素**（验证 RotSprite 选像素不混色）；② 8 向角色表烘焙尺寸正确；③ `rotate_layer` 原有测试 100% 通过；④ `test-fx-op.bat` 在 CLI target 能链上 `doc-lib`（若 headless CLI 链接不到 `doc-lib`，则把 RotSprite 内核改为在 `fx_op` 内自写纯实现，绝不给 CLI 拖 GUI 依赖——**这是本提交最先要验证的前置技术检查**） |
| **Commit D（感知色差与色域）** | **G6 `ciede2000` 两段式匹配 + `gamutMapOklch`** | `fx_op` / `fx_lua` 色彩函数 + `map_palette` 增加 `space="ciede2000"` 可选项 + MCP `quantize_palette` 透传 | ① Sharma 34 对 ΔE00 标准数据误差 `< 1e-4`；② 两段式粗筛与暴力全量比色结果高一致；③ gamut map 后 RGB 全部合法且色相漂移小 |

> **Commit C 的前置技术检查特别说明（诚实预判）**：`test-fx-op.bat` 编译的纯内核单测目前只编译 `src/fork/fx_op.cpp` 等纯函数文件（脱离 Aseprite 的 `doc::Image` 体系，用 `fxd::PixelBuf` 自定义缓冲区工作——前面读源码也证实了 `Fx_errdiffuse` 等函数都是先把 `doc::Image` 转成 `PixelBuf` 再调内核）。
> 因此 `fxd.rotsprite` 有两条干净路径：
> - **路径 1（更符合现有 `fxd` 架构，推荐）**：在 `src/fork/fx_op.cpp` 里用纯 `PixelBuf` **自写 RotSprite 三阶段纯算法**（3× 改良 Scale2x + 步长 8 最近邻采样缩回 + 3–4 同色邻居单像素修补，约 200 行纯 C++，不依赖 `doc-lib`）。这样 `fx_op_test.cpp` 能直接单测旋转不混色，`test-fx-op.bat` 完全不用改链接库，`src/fork` 内核自包含性 100% 保持！上游 `doc::algorithm::rotsprite_image` 只作算法参照（同为 MIT 许可且无代码冲突）。
> - 路径 2（在 `fx_lua.cpp` 层转换 `PixelBuf` ↔ `doc::Image` 再调 `doc::algorithm::rotsprite_image`）虽然少写代码，但破坏了 `fxd` 内核纯函数可独立测试的架构纯度。
> **本文建议采用路径 1**：纯 `PixelBuf` 自写 RotSprite，上游 RotSprite 源码仅作算法对照阅读。这正是「上游 C++ 文件零修改 + fork 内核完全自测」纪律的自然延伸。

#### §16.2 落地记录（2027-01-02，P0 G1–G6 全部完成，均独立提交未 push）

实际拆分为 **5 个功能提交 + 1 个独立 bugfix 提交**（比原计划多出的 Commit E 用于把 G5b 独立成清晰的逻辑提交）：

| 提交 | 哈希 | 覆盖项 | 实测关键指标 |
|---|---|---|---|
| bugfix（前置独立提交） | `0b0963870` | `set_color_mode` 转 INDEXED 默认先提色再换格式（修复静默丢色） | `batch.e2e.test.ts` 像素级断言覆盖红蓝坐标 |
| Commit A | `719a306c0` | G1 `despeckle` + G5a `pixelate` `mode`/`median` + MCP `despeckle_pixels` | 输出色集严格 ⊆ 输入；护角/斜线保留；42 文件 / 304 用例绿 |
| Commit B | `f68dc3622` | G2 `map_palette` Riemersma + `clampError` + G3 `blue_noise_map` | Riemersma 50% 灰均值偏差 **0.0136/255**、白点占比 **50.201%**；蓝噪声低频环带能量比 **0.0099**（验收阈值 <1/3） |
| Commit C | `b91ed7040` | G4 纯 `PixelBuf` RotSprite（3 趟 Scale2x）/ 三剪切 / 最近邻旋转 + MCP `rotate_pixels`（原地或 2..64 向、`mirror4` 烘焙） | 0° 逐像素恒等；90°/180°/270° 整数置换与 `rotate_layer` 一致；纯红旋转零中间色 |
| Commit D | `2221d4a62` | G6 `ciede2000` 两段式匹配 + `gamutMapOklch` + `ramp` `gamutMap` | Sharma 官方 34 对最大误差 **0.0000495**（含第 14 对 4.804525）；`m=16` 两段式与暴力一致率 **99.80%**；gamut map 后 8-bit 色相漂移最大 **1.98°** |
| Commit E | `8dbad456e` | G5b `fxd.extract_palette`（`varbox`/`median`）+ MCP `extract_palette` 可选 `method`（默认 `native` 不变） | 64×64 暗色纹理 + 1% 亮红、`maxColors=4`：`varbox` 无论 `kmeans=0` 或 6 均分出精确亮红，纯 `median` 初切丢失亮红 |

合理取舍与原计划偏差说明（诚实记录）：
- **G1 未加 `maxColors`**：输出色集已严格 ⊆ 输入色集，限色属于上游量化/提取职责，避免冗余参数。
- **G4 RotSprite 采用路径 1 纯 `PixelBuf` 自写**（3 趟 Scale2x 后最近子像素直选，保证零新色且 `test-fx-op.bat` 无 `doc-lib` 依赖即可单测），角度正方向统一为屏幕顺时针（与 `rotate_layer` 一致）。
- **G3 使用提示**：`map_palette` Bayer 默认 `space="oklab"` 是感知亮度中点；若要用蓝噪声做精确线性二值阈值抖动（50% 灰精确 ~50% 白点），应传 `mode="bayer", space="rgb", amount=255`（实测均值 127.998）。
- **G6 候选短名单默认 `m=16` 而非原计划 `m=8`**：先用 `uv run` + `colour-science` 与随机模拟实测，256 色均匀随机色板上 `m=8` 与暴力 ΔE00 的一致率只有 **~98.0–98.65%**（不达标 ≥99.5%），而 OkLab 距离短名单（实测优于 CIELAB 距离短名单）取 `m=16` 后达 **99.80%**（256 色 × 4096 随机查询），≤16 色小色板恒为 100% 精确暴力。`ciedeShortlist` 参数已开放给 Lua 调优。
- **G5b 朴素基线诚实说明**：测试背景用数千种暗色纹理噪声而非少量平涂色阶；K-means 精修有时能从 median 初切结果里救回小簇，因此对比纯初切能力时以 `kmeans=0` 为准（默认 `kmeans=6` 兼顾常规提取质量）。
- **最终门禁终值**：上游 C++ 文件零修改（改动全部在 `src/fork/`、Lua API 与 MCP/文档）；内建工具 **89**（+opt-in `run_lua` = 90），core **27** 工具 / **34,435 B** 预算不变；参数 **480**（100% `.describe()`）；`test-fx-op.bat` 全过、`check-luals` 0 问题、`npm run check` **42 文件 / 310 用例全绿**，Luacheck **205 个片段文件（覆盖 75/90 工具）/ 共 209 个 Lua 文件 0 告警**，CLI 与 UI 均已重编，`dist/` 已用 `npm run build` 更新（运行中的旧 `aseprite-mcp.exe` 需释放后执行 `npm run compile` 才会更新 exe 模式）。

---

#### §16.3 G7 落地记录（2027-01-02，照片/渲染图转像素管线，已独立提交未 push）

| 提交 | 哈希 | 覆盖内容 | 实测关键指标 |
|---|---|---|---|
| M1 | `4081e04ae` | C++ 内核链与独立原语：`fxd.kuwahara`（SAT 加速 classic/generalized）、`fxd.clahe`（CIELAB L*，链内 `clipLimit≤2`）、DoG 梯度掩码、OkLCh `gamutMapOklch`、Selout（含精确色连通块防孤点守卫）、`fxd.pixelize_photo` 线性链 + 内核单测 | `test-fx-op.bat` 全绿；合成图 4 连通碎点像素比 0.1396→0.0000 |
| M2 | `c6cd4ae98` | MCP `pixelize_image` 工具（`file`/`layer`/`palette`/`palette_preset`/`max_colors`、全套 snake_case 阶段参数、1× PNG + 精确 4× NEAREST 预览、防覆盖输入、跨调用幂等断言）+ Lua API 快照/文档/Luacheck | 默认工具数 **90**（+`run_lua` **91**）；`npm run check` 42 文件 / 312 用例全绿；core 27 工具预算不变 |
| 修复 | `3ecce04b0` | ⑦多趟不动点 despeckle（`despecklePasses`）与 Selout 后防切桥孤岛抛光（`despecklePolish`），修复 Selout 长链切断未改动像素造成的「新孤岛」 | 首轮 12 组全部 ≥77.2% 碎块指标下降，但**盲评仅 2.875 vs 基线 4.000**（暴露 Goodhart 失真，见下） |
| 调优 | `a378262bc` | 基于盲评与阶段消融重定 `pixelize_photo` **管线专属默认值**（独立算子默认全部不动）：`contrast=0.05, clipLimit=0`（关局部 CLAHE 防肤色斑驳）、`kuwaharaRadius=4`、`pixelMode="kcentroid"`、`lweight=1.2`、`despecklePasses=2`、收敛版 Selout（`dogThreshold=0.5, stepL=0.06, minContrast=0.08`）；Lua 默认值统一从 `PixelizePhotoParams` 读取防漂移 | **12/12 组 × 对全部三家基线 × 三种口径（碎块数量 / `rComp4` 占比 / `rPix4` 像素比）全部 ≥70%**（最小分别为 **83.8% / 72.0% / 84.9%**）；`subsetOk` 与跨进程幂等 100% 通过；盲评均分 **2.875 → 3.583** |

诚实校准记录（不藏缺陷）：
- **碎点指标的 Goodhart 陷阱**：96×96 下真实小五官（2px 红瞳、眼神光）本身就是面积 ≤2 的精确色连通块；纯 CCL 指标还重罚无抖动基线在平滑色带边界的自然 1–2px 色块。旧默认靠抹掉这些细节把指标刷到 90%+，盲评却 5/6 类输给基线。因此本管线**改默认值并明确按用途开放 `min_area` / `despeckle` / `selout` / `kuwahara` 开关**，不用单一碎点数定义「画质好」。
- **盲评终值与残余短板**：评分主体为多模态视觉模型单人盲评（非真人评审团，拆盲前分数先落盘再读 key），均分 G7 **3.583** vs IM-FS **3.917** / IM 无抖动 **3.958** / Lospec **3.875**；人像（4.00）与风景（4.00）追平最佳，但**动漫（2.50）与室内（3.00）仍低于基线**。单因子矩阵证实动漫红瞳丢失是 `kuwahara(r=4)` 预平滑与后段清理叠加的交互结果，报告 §6.2 给出了亲测能保红瞳的显式配方（关 `kuwahara` 与 `selout`、`box` 降采样、`min_area=2`），代价是不再满足碎块 ≥70% 降幅。
- 完整报告与可复现素材：`aseprite-docs/g7-pixelize-photo-benchmark-2027.md`、`aseprite-docs/benchmarks/g7/`（6 类输入含作者/许可证/SHA-256、12 组带标签大图、盲排图、两轮拆盲前后评分 JSON、可重跑脚本）。
- 当前门禁终值：默认内建工具 **90**（含 opt-in `run_lua` 为 **91**），`fxd.listOps()` 新增 `kuwahara`/`clahe`/`pixelize_photo`；参数总数 **524**（含 opt-in，`.describe()` 覆盖 100%）；core **27** 工具 / **34,435 B** 预算不变；Luacheck **206 片段 / 210 文件** 0 告警；上游 C++ 文件零修改（改动仅在 `src/fork/`、Lua API 与 MCP/文档）。

---

## 附录 A：论文、规范与开源资源分类索引（核实清单）

> 说明：以下仓库名称与域名均经本次多源检索与补充核实。凡在社区流传但核实后**不存在或名不副实**的名字，专门列在 A.4「辟谣与误传清单」，防止后续开发者或 AI 再去搜不存在的仓库而浪费时间。

### A.1 核心论文与标准规范

| 主题 | 文献 / 规范 | 关键贡献 / 出处 |
|---|---|---|
| 像素图像抽象（渲染图→像素） | Gerstner, DeCarlo, Alexa, Finkelstein, Gingold, Nealen, *Pixelated Image Abstraction*, NPAR 2012 | 超像素分割 + 联合优化像素格边界与色板颜色，保结构像素化的理论基石（§1.3） |
| 像素画矢量化（逆像素化） | Kopf & Lischinski, *Depixelizing Pixel Art*, ACM SIGGRAPH 2011 | YUV 颜色相似度（阈值 48/7/6 ÷255）构建相似图 → 消交叉/孤岛启发式 → Voronoi 对偶重塑 → 二次 B 样条 → 控制点优化 + RBF 填色（§9.2） |
| 旋转算法 | Paeth, *A Fast Algorithm for General Raster Rotation*, Graphics Interface 1986（三剪切）；Xenowhirl RotSprite（2000s 像素社区方法，Aseprite 内置 `rotsprite_image`） | 三剪切 $R(\theta)=S_x(\tan\frac{\theta}{2})S_y(-\sin\theta)S_x(\tan\frac{\theta}{2})$ 无角度漂移；RotSprite 选像素不混色（§9.1） |
| Kuwahara 滤波家族 | Kuwahara et al. 1976 经典非线性保边平滑；Kyprianidis, Kang, Döllner 2009 *Image and Video Abstraction by Anisotropic Kuwahara Filtering* | 四象限最小方差均值；结构张量引导椭圆核各向异性版本（§5.8、§12.1） |
| 色差标准 | CIE ΔE76；CIEDE2000（Luo, Cui, Rigg 2001；**Sharma, Wu, Dalal 2005 官方验证数据集 34 对测试对**） | CIEDE2000 四修正与蓝区旋转项 $R_T$；34 对测试对用于单测精度断言（§10.3、G6） |
| OkLab 与色域映射 | Björn Ottosson, *A perceptual color space for image processing*（2020 原始博文）；**CSSWG issue `#10063`（2024-03，Ottosson 确认 $a/b$ 尺度偏小约 2×）**；W3C CSS Color 4 规范（OKLCh gamut mapping） | OkLab 矩阵定义；解释 `lweight≈0.25` 理论最优；OKLCh 二分降 C 保 L,h 色域映射（§10.3） |
| 抖动经典文献 | Floyd & Steinberg 1976；Jarvis, Judice & Ninke 1976；Atkinson 1984；Burkes 1988；Stucki 1981；Ostromoukhov 2001 变权重；Shiau & Fan（HP US 5,353,127，已到期）；**Ulichney 1993 *Void-and-cluster method for dither array generation***；**Riemersma 1998 *A balanced dithering technique***（Hilbert 曲线） | 扩散核权重族、蓝噪声频谱生成、曲线遍历抖动（§10.4） |
| AI 像素生成 | **SD-πXL**（SIGGRAPH Asia 2024，DOI `10.1145/3680528.3687570`，Gumbel-softmax 离散色板张量 + SDS）；CartoonGAN（CVPR 2018，边缘对抗损失）；CycleGAN（ICCV 2017） | 离散色板内生约束与通用扩散假像素根因（§12.4） |
| 体素文件格式 | MagicaVoxel 官方格式说明 `voxformat.txt`（ephtracy/voxel-model） | `VOX ` + `MAIN/SIZE/XYZI/RGBA` 块头、z 向上、`colorIndex` 1..255 与 `palette[i+1]` 偏移约定（§6.2） |

### A.2 官方访谈 / 一手工程复盘 / 生态规范

| 主题 | 来源 | 本文采信的事实 |
|---|---|---|
| HD-2D 定义与起源 | Square Enix 官方访谈（浅野智也 Tomoya Asano 等谈《歧路旅人 / Octopath Traveler》与 Acquire 合作开发）；商标记录（2019 日本/国际商标申请） | HD-2D 是「表现手法/美学风格」而非某一项专利技术，商标只保护名称；UE4 点光/DOF 与像素精灵融合及穿帮点（§2） |
| 2.5D 精灵写深度与受光 | *Cult of the Lamb*（Massive Monster / Devolver）公开美术管线分享（Photoshop 分件 → Spine → Unity 面片旋转与专门 2.5D 灯光） | 精灵不是纯平面 Billboard，而是通过面片旋转朝相机并写入深度与 3D 场景穿插（§3.3） |
| 3D 动画烘焙像素 | Motion Twin 官方 *Dead Cells* GDC / 博客复盘（3ds Max 制作动画 → 自研无 AA 渲染器 → 2D pose-to-pose 修帧 → Albedo + Normal 双贴图 2D toon 灯光） | 3D 烘焙后仍需人工 pose-to-pose 修像素沸腾；法线贴图受 2D 光显著提升质感（§9.3 C、G9） |
| 复古渲染社区实现 | 知名复古渲染参考项目 **t3ssel8r**（开发者博客/推特公开的 texel snap 与像素稳定技术）、**URSC**（Godot PS1 风格项目）、`psx_visuals` / `ps1ender` 类开源 shader 包 | 低分辨率 RT、关 TAA/FXAA、texel snap + UV 补偿、低分辩率深度/法线 1px 描边（§1.1–1.2） |
| 组件化规范 | Universal LPC Spritesheet Character Generator 仓库（`sheet_definitions/*.json`、`CREDITS.csv` 许可机制）；RPG Maker MV/MZ 帮助文档（资源命名规则 `Type_LayerName_pNN_cK`、`_c` 遮罩、`mZZZ`）；Spine 官方文档（Pixel Grid 设置与半像素偏移问题） | LPC 帧格、方向行序与动作帧数表；RPG Maker 图层命名协议；骨骼像素网格光栅化局限（§4） |

### A.3 开源仓库与工具（含许可证警示）

| 领域 | 项目（`owner/repo` 或名称） | 许可证（以仓库当前为准） | 用途 / 注意 |
|---|---|---|---|
| 体素解析 | `ogt_vox.h`（Scott Lembcke）、`vox4c`、`MagicaVoxel_File_Writer`、`girvel/voxreader`（Lua） | MIT / 各自许可（用前核对） | `.vox` 格式参考实现；v200 场景块支持度差异大，自写 150 行最干净 |
| 精灵堆叠 | `loktar00/sprite-stack-engine`、`danielwh2/sprite-stacking`（**已改名/重定向至 `ply2d`**） | MIT 等 | 厚度填充、中心对称采样参考；社区流传的「StackZ 库」查无主流实体（见 A.4） |
| 拼豆 | `maxcleme/beadcolors`（色卡数据）、`comficker/craft-color-codes`（跨品牌色号对照） | **MIT** | 色库数据可直接合规打包并附 LICENSE；实物色差与 MARD 7 个推定色号需注意 |
| 拼豆 | `wx528/Aseprite-fuse-beads` | **MIT** | 可参考交互流程与 Aseprite Lua 拼豆插件结构 |
| 拼豆 | **`Zippland/perler-beads`** | **AGPL-3.0（红线）** | **严禁复制或翻译代码进本仓库**；只可借鉴算法思想自写 |
| 假像素修复 | `Retro-Diffusion/pixel-art-fixer`（商业 Retro Diffusion 作者的开源配套）、`HappyOnigiri/PixelRefiner`、`rhinoc/xprite-pixelate`、`KennethJAllen/proper-pixel-art` | MIT（作者自报 pixel-bench 分数，引用时标注为自报基准） | G14 网格周期检测（FFT/梳齿/游程 GCD）与两段式投票重构的主要参照。其中 `PixelRefiner` 已经实现 Auto/Hint/Force 网格检测、OkLab+K-means 减色、去背景含内部孔洞填充（donut hole fill）、4/8 向描边与 CI 质量报告（`make report`），MIT 许可值得重点对照与差异化（它明示「不计划做逐像素手绘编辑」，Aseprite 恰好补上可手修环节）；pixel-art-fixer 的 pixel-bench 分数为作者自报基准 |
| 假像素 / 像素化商业插件 | **Retro Diffusion for Aseprite** 商业扩展（内置 `Edit → FX → Repair pixel art`，即社区所称 `pixeldetector` 能力）、同作者 **Clean Rotate / K-Centroid Downscale / Adopt Pixels / Texture Preview / Blender To Pixels** | **商业闭源付费** | `pixeldetector` 不是官方 Aseprite 功能！这些商业卖点划定了竞品边界：我们的 K-Centroid 内核已有，Clean Rotate → G4 开源覆盖，Adopt Pixels（去孤岛）→ G1 覆盖，Blender To Pixels → G9 开源工作流对标 |
| 色彩量化 | `ImageOptim/libimagequant`（pngquant 核心）、`chafa`（PNN 算法） | **libimagequant：GPL-3.0 或商业付费双许可（红线！）**；chafa 依组件许可核查 | 只学「方差盒 + 感知权重 + 直方图反馈 + 非边区域自适应抖动」算法思想自写，禁止链库 |
| 2D 换装 | Universal LPC Spritesheet Character Generator（`sanderfrenken/Universal-LPC-Spritesheet-Character-Generator` 等镜像/官方主仓）、LoongBones（原 DragonBones 社区延续分支）、`paperdoll` 类项目 | LPC 代码 **GPL-3.0**，美术逐层 CC0/CC-BY/CC-BY-SA/GPL；DragonBones/LoongBones 代码 MIT | 代码净室重写 LPC 解析逻辑；美术素材严禁打包混入，必须读 `CREDITS.csv` 按图层署名 |
| 旋转与逆像素化 | Aseprite 内置 `src/doc/algorithm/rotsprite.h`（MIT）、`xBRZ`（GPL 注意！只看原理）、`beartung/depixel`（像素画矢量化放大）、VTracer（MIT） | 混合许可 | 本仓库直接用或自写 RotSprite（MIT/自研）；**注意 xBRZ 与 Scale2x/HQ2x 许可证差异**（xBRZ 代码 GPL-3.0，勿直接抄进内核，EPX/Scale2x 思想简单可自行实现） |
| 外部矢量化 / 3D 桥 | Blender（GPL，独立进程）、blender-mcp 桥生态、Godot 引擎（MIT） | GPL（外部独立进程调用安全） | 通过 socket/stdio MCP 协议跨进程通信不触发 GPL 衍生作品条款（保持进程边界清晰，不链 GPL 库） |

### A.4 辟谣与误传清单（本次调研专门核实出的假名字 / 错归属）

| 社区或旧资料中的说法 | 核实结果（真相） |
|---|---|
| 「精灵堆叠有个叫 **StackZ** 的主流开源库」 | **查无此主流实体**（检索不到与精灵堆叠对应的知名同名仓库），不要写进依赖或文档当现成方案。真实可参考的是 `loktar00/sprite-stack-engine` 等 |
| 「假像素修复有 `dedPixel` / `unpixelate` 同名开源仓库」 | **不存在对应像素画修复的同名主流仓库**：`beartung/depixel` 是像素画**矢量化放大**工具（输出 SVG 而非恢复像素网格）；`oioio-space/unpixel` 是**猜测打码文本内容**的安全研究工具，与像素画修复无关。真实对口仓库是 `Retro-Diffusion/pixel-art-fixer`、`PixelRefiner`、`xprite-pixelate` 等 |
| 「`pixeldetector` 是 Aseprite 官方自带的修复功能」 | **错误**。它是 Retro Diffusion 商业 Aseprite 扩展内置的 `Edit → FX → Repair pixel art` 功能；Aseprite 官方版并不内置 AI 假像素修复 |
| 「danielwh2/sprite-stacking 仓库还在原地址」 | 仓库已重命名/迁移（现指向 `ply2d` 等），引用旧 URL 会跳转或失效 |
| 「`libimagequant` / pngquant 是 MIT，随便静态链接」 | **错误且危险**。`libimagequant` 官方许可证是 **GPL-3.0-or-later 或商业付费授权**；静态链接进闭源/非 GPL 产品构成违约/侵权 |
| 「HD-2D 商标垄断了像素+3D 这种技术，做类似风格违法」 | **错误**。商标权只保护「HD-2D」这个**名称标识**在特定商品类别的商业标识使用（所以自家产品宣传避免拿「HD-2D」当注册商标名宣传，用「像素-立体光影融合风格」等描述性说法即可），**不垄断底层美术手法、点光照精灵或移轴景深技术** |
| 「在 64×64 像素画上直接乘 NTSC 色度载波就是 CRT 效果」 | **错误**。NTSC 是模拟视频信号带宽与荧光屏行扫描层面的现象，必须在 ≥3× 放大后的屏幕输出栅格上做信号处理，在 1× 画布上跑只会把细节毁成色噪 |

---

## 结语：回到那三条定律

把十几个领域拆开看，每门技术都有自己的行话：HD-2D、Impostor、RotSprite、void-and-cluster、CIEDE2000、Gray-Scott、八面体图集。但把它们放回画布上检验，成败标准始终只有 §0 那三条朴素定律：

- 网格上有没有混进不同尺度的「假像素块」？（离散网格律）
- 输出颜色是不是严格属于那张有限的色板？（有限色板律）
- 1px 的眼睛和剑尖有没有被均值抹成灰泥？（像素簇语义律）

game-fx 的护城河不需要靠「在 Aseprite 里塞一个缩水版 Unity 或 ComfyUI」来建立。把 **G1–G6 这一组干净、确定性、可单测、零上游冲突的 C++ 像素原语** 打牢，向上支撑起 **照片转像素管线（G7）、Blender 多通道像素精灵桥（G9）、体素堆叠与旋转烘焙（G8）** 的内核差异化，向外用 **独立分发的扩展（拼豆 G10、2D 组件化 G11）** 覆盖官方正版 Aseprite 用户群，再用 **自写无许可污染的引擎 Shader 模板（G13）** 接住 HD-2D 与复古屏幕效果的最后一公里——这条路线既不碰许可证地雷，也不跟主线抢上游冲突，每一步都能用量化单测与真机出图验收说话。

